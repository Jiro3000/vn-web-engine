import {IndexedDbStore} from '../../platform/store.js';
import type {WindowsMessageBoxHost} from '../../platform/windows-message-box.js';
import {scheduleFrameDeadline} from '../../core/frame-deadline.js';
import {BlobSource, type ByteSource} from '../../core/source.js';
import {parseCgTable} from '../../formats/siglus/cgtable.js';
import {SiglusDbs} from '../../formats/siglus/dbs.js';
import {SiglusScenePack} from '../../formats/siglus/scene-pack.js';
import {BrowserFullscreenMoviePlayer} from '../../video/fullscreen-movie.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {
  MissingSiglusVoiceError,
  SiglusAudio,
  type SiglusAudioKind,
  type SiglusBgmCheckpoint,
  type SiglusPcmCheckpoint,
} from './audio.js';
import {readCaptureBmpFlags} from './capture.js';
import {measureSiglusFlick, siglusFlickScene} from './flick.js';
import {SiglusJoypad} from './joypad.js';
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
  siglusTruncateInt32,
  siglusTostrPad,
  siglusTostrZen,
  siglusTostrZenZero,
} from './math.js';
import {
  parseButtonSe,
  parseChrkoeNotLookName,
  parseDefaultSelMwndNo,
  parseLoadWipeConfig,
  parseLayerOrders,
  parseMwndAnimation,
  parseMwndColors,
  parseMwndLayout,
  parseNoSaveObjectIds,
  parseWakuConfig,
  type MwndAnimation,
} from './mwnd.js';
import {
  SiglusConfiguration,
  type SiglusFontSettings,
  type SiglusMoviePlayer,
  type SiglusScreenSettings,
} from './configuration.js';
import {
  SiglusDisplay,
  evalObjectIntEvent,
  orderedObjects,
  serializeDrawObject,
  type DrawObject,
  type ObjectIntEvent,
  type ScreenEffectState,
  type SerializedDrawObject,
  type SiglusBackground,
  type SiglusCaptureOptions,
  type SiglusCastPlacement,
  type SiglusFrameAction,
  type SiglusGanCheckpoint,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
  type SiglusHistoryEntry,
  type WipeSpec,
  splitSiglusEmojiTokens,
} from './display.js';
import {parseSelbtnArgs, selbtnPresentation} from './selbtn.js';
import {eventEasing, timetable} from './timing.js';
import {proceduralWipeMask, selectPcmEventIndex, wipeSoftness} from './wipe.js';
import {
  SiglusVm,
  parseSiglusFlagCounts,
  type Argument,
  type SiglusCheckpoint,
  type SiglusCommand,
  type SiglusLineAsset,
  type SiglusTag,
  type Value,
} from './vm.js';

// Native 1.1.141.3 0x55d587..0x55d629: 3=bit(1), 4=bit2(2), 5=bit4(4), 6=bit16(16), 7=bit8(8).
const INTLIST_BIT_WIDTH: Readonly<Record<number, number>> = {3: 1, 4: 2, 5: 4, 6: 16, 7: 8};

interface SiglusAuditObserver {
  commands: Set<string>;
  properties: Set<string>;
  gameexe: Set<string>;
}

interface WipeRange {
  startOrder: number;
  endOrder: number;
  startLayer: number;
  endLayer: number;
}

const fadeTimes = [
  250, 100, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000,
  14000, 16000, 18000, 20000,
];
const spriteActor = (name: string): string => name.replace(/^bs\d_/i, '').slice(0, 2);
const isEmptyStageSlot = (name: string): boolean =>
  !name || name.startsWith('none') || name === 'nothing' || name.startsWith('nothing');
const emptyDrawObject = (): DrawObject => ({
  name: '',
  frames: [],
  x: 0,
  y: 0,
  pattern: 0,
  visible: false,
});
const systemFlags = new Set([6, 7, 133, 134]);
const syscomMenuFirstMember = {
  MSG_BACK: 194,
  READ_SKIP: 202,
  AUTO_SKIP: 209,
  AUTO_MODE: 216,
  HIDE_MWND: 223,
  RETURN_SEL: 230,
  RETURN_MENU: 237,
  GAME_END: 244,
  SAVE: 251,
  LOAD: 258,
};
type SyscomMenu = keyof typeof syscomMenuFirstMember | 'CONFIG';
type SyscomMenuFlags = readonly [exists: boolean, enabled: boolean];
type SyscomMenus = Partial<Record<SyscomMenu, SyscomMenuFlags>>;
// In 1.1.102.1, members 30/31 set the flag read by the script diagnostics panel at 0x573b42.
const scriptFlags = new Set([
  30, 31, 12, 13, 32, 33, 48, 51, 54, 55,
]);
const messageFrameWatchers = [
  {flag: 1010, slot: 2, command: '$msg_btn_watch01'},
  {flag: 1011, slot: 3, command: '$msg_btn_watch02'},
] as const;
// syscom's set, reset, and get opcodes for each configured volume.
const soundLevels: ReadonlyArray<[SiglusAudioKind | 'ALL' | 'MOV', number, number, number]> = [
  ['ALL', 39, 40, 41],
  ['BGM', 21, 24, 25],
  ['KOE', 26, 27, 28],
  ['PCM', 29, 30, 31],
  ['SE', 32, 33, 34],
  ['MOV', 263, 264, 265],
];
const soundSwitches: ReadonlyArray<[SiglusAudioKind | 'ALL' | 'MOV', number, number, number]> = [
  ['ALL', 60, 101, 61],
  ['BGM', 35, 102, 42],
  ['KOE', 36, 103, 43],
  ['PCM', 37, 104, 44],
  ['SE', 38, 105, 45],
  ['MOV', 266, 267, 268],
];
const systemOptions = [
  ['SLEEP_ONOFF', 110, 111, 112],
  ['NO_WIPE_ANIME_ONOFF', 113, 114, 115],
  ['NO_MWND_ANIME_ONOFF', 8, 109, 81],
  ['SKIP_WIPE_ANIME_ONOFF', 116, 117, 118],
  ['WHEEL_NEXT_MESSAGE_ONOFF', 119, 120, 121],
  ['KOE_DONT_STOP_ONOFF', 122, 123, 124],
  ['SKIP_UNREAD_MESSAGE_ONOFF', 125, 126, 127],
  ['PLAY_SILENT_SOUND_ONOFF', 250, 257, 243],
  ['MESSAGE_CHRCOLOR_ONOFF', -1, -1, -1],
] as const;
type SystemOption = (typeof systemOptions)[number][0];

const playbackLimits = {
  // 1.1.141.3 syscom 0x569f60 clamps: case 46 [0..100], case 51 [0..500], case 54 [0..5000], case 94 [0..255].
  messageSpeed: 100,
  autoCharacterWait: 500,
  autoMinimumWait: 5000,
  voiceDuckLevel: 255,
} as const;
const playbackSwitches = ['messageNowait', 'voiceDuckEnabled'] as const;
type PlaybackSettings = Record<keyof typeof playbackLimits, number> &
  Record<(typeof playbackSwitches)[number], boolean>;

// 1.1.141.3 0x54d970 (screen): direct screen effect props alias screen.effect[0] ([screen+0x144]).
const SCREEN_PROP_TO_EFFECT: Record<number, number> = {
  10: 0, // x (+0xa4)
  26: 1, // y (+0xd0)
  27: 2, // z (+0xfc)
  0: 3, // mono (+0x128)
  2: 4, // reverse (+0x154)
  3: 5, // bright (+0x180)
  4: 6, // dark (+0x1ac)
  5: 7, // color_r (+0x1d8)
  6: 8, // color_g (+0x204)
  7: 9, // color_b (+0x230)
  8: 10, // color_rate (+0x25c)
  19: 11, // add_r (+0x288)
  20: 12, // add_g (+0x2b4)
  21: 13, // add_b (+0x2e0)
};
// 1.1.141.3 0x54d970 (screen): direct screen intEvent channels alias screen.effect[0] channels 14..27.
const SCREEN_EVENT_TO_EFFECT: Record<number, number> = {
  28: 14, // x_eve (+0xa0)
  29: 15, // y_eve (+0xcc)
  30: 16, // z_eve (+0xf8)
  11: 17, // mono_eve (+0x124)
  12: 18, // reverse_eve (+0x150)
  13: 19, // bright_eve (+0x17c)
  14: 20, // dark_eve (+0x1a8)
  15: 21, // color_r_eve (+0x1d4)
  16: 22, // color_g_eve (+0x200)
  17: 23, // color_b_eve (+0x22c)
  18: 24, // color_rate_eve (+0x258)
  22: 25, // add_r_eve (+0x284)
  23: 26, // add_g_eve (+0x2b0)
  24: 27, // add_b_eve (+0x2dc)
};

interface RealCounter {
  start: number;
  from: number;
  pausedAt?: number;
  range?: {to: number; duration: number; loop?: boolean};
}

interface ActiveFrameAction {
  readonly path: readonly number[];
  readonly scene: string;
  readonly command: string;
  readonly args: readonly Argument[];
  readonly endTime: number;
  readonly realTime: boolean;
  readonly started: number;
  readonly modalFront: boolean;
}

type SavedFrameAction = Omit<ActiveFrameAction, 'started' | 'modalFront'> & {
  elapsed: number;
  counter?: RealCounter;
};

interface ScriptFontOverride {
  name?: string;
  bold?: number;
  shadow?: number;
}

const filterCommands = [
  [82, 83, 84],
  [85, 88, 91],
  [86, 89, 92],
  [87, 90, 93],
] as const;

export interface SiglusGame {
  files: ReadonlyMap<string, ByteSource>;
  pack: SiglusScenePack;
  config: ReadonlyMap<string, string> & {readonly nameEntries?: readonly string[]};
  title: string;
  gameId?: string;
  saveKey: string;
  appendDir?: string;
  appendName?: string;
}

/**
 * Native vector resize counts are unsigned size_t in the resize callees:
 * negative script counts wrap huge and take the grow path into the
 * length_error throw (562350 cmp $0x3fffffff/ja at 0x562399 for int32
 * elements, 0x56297b cmp $0x5d1745d for 44-byte elements, 0x5627dd
 * cmp $0x5b87dd for 716-byte elements). No clamp exists in the leaves;
 * throw before mutating so the target size stays unchanged (Pillar2
 * #88/#89/#91).
 */
function siglusResizeCount(value: number, max: number, what: string): number {
  const size = value | 0;
  if (size < 0 || size > max) throw new Error(`Siglus vector too long: ${what} resize ${size}`);
  return size;
}

/** C "%0<width>d" formatting (zero-padded to width, sign counts) for native 0x68d160 / 0x637d10. */
function formatNumberedStem(value: number, width = 4): string {
  const size = value | 0;
  const sign = size < 0 ? '-' : '';
  return sign + String(Math.abs(size)).padStart(Math.max(0, width - sign.length), '0');
}

/**
 * External-movie source resolution (native 0x61e010): try `<name>.wmv`
 * (code 3 at 0x61e25f), then `<name>.mpg` (2 at 0x61e408), then
 * `<name>.avi` (1); never extensionless or .mp4 (Pillar2 #319).
 */
export function resolveSiglusMovieSource(
  files: ReadonlyMap<string, ByteSource>,
  name: string,
): ByteSource | null {
  const base = 'mov/' + name.toLowerCase();
  return files.get(base + '.wmv') ?? files.get(base + '.mpg') ?? files.get(base + '.avi') ?? null;
}

/** sscanf %d prefix grammar (sign, digit prefix, int32 wrap); fallback when no digits. */
function configIntPrefix(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const match = /^\s*([+-]?)(\d+)/.exec(raw);
  if (!match) return fallback;
  let value = 0;
  for (const ch of match[2]!) value = (Math.imul(value, 10) + (ch.charCodeAt(0) - 48)) | 0;
  return match[1] === '-' ? (-value) | 0 : value;
}

export function siglusInitDefaults(config: ReadonlyMap<string, string>) {
  // Native loader defaults (initializer 0x6957c8-0x695844) and %d reads:
  // FONT.SHADOW unsigned range 0..3 else preset 2 (0x69b182 ja), FUTOKU
  // setne, WINDOW_MODE ==1, MESSAGE_SPEED raw store preset 20 (0x69b254),
  // NOWAIT byte preset 0 setne, BGMFADE_VOLUME preset 192 raw, ONOFF byte
  // preset 1 setne, auto waits 70/300 ([+0xf840/+0xf844]).
  const shadowValue = configIntPrefix(config.get('CONFIG.FONT.SHADOW'), 2);
  return {
    fontBold: configIntPrefix(config.get('CONFIG.FONT.FUTOKU'), 0) !== 0,
    fontShadow: shadowValue >= 0 && shadowValue <= 3 ? shadowValue : 2,
    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1,
    playbackDefaults: {
      messageSpeed: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 20),
      messageNowait: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF'), 0) !== 0,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: configIntPrefix(config.get('CONFIG.BGMFADE_VOLUME'), 192),
      voiceDuckEnabled: configIntPrefix(config.get('CONFIG.BGMFADE_ONOFF'), 1) !== 0,
    },
  };
}

function parseSelectIniEntry(
  bytes: Uint8Array,
  preferredDir?: string,
): {appendDir: string; appendName: string} | undefined {
  const text =
    bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
      ? new TextDecoder('utf-16le').decode(bytes.subarray(2))
      : new TextDecoder('shift_jis').decode(bytes);
  const rows: {appendDir: string; appendName: string}[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const [dirCol = '', nameCol = ''] = line.split('\t');
    const appendDir = dirCol.trim();
    if (appendDir) rows.push({appendDir, appendName: nameCol.trim()});
  }
  if (!rows.length) return undefined;
  if (preferredDir) {
    const match = rows.find((r) => r.appendDir.toLowerCase() === preferredDir.toLowerCase());
    if (match) return match;
  }
  return rows[0];
}

export async function openSiglusGame(
  files: ReadonlyMap<string, ByteSource>,
  options?: {appendDir?: string; appendName?: string},
): Promise<SiglusGame> {
  const scenes = files.get('scene.pck');
  const configuration = files.get('gameexe.dat');
  if (!scenes || !configuration) throw new Error('Choose the Siglus game folder.');
  const selectSource = files.get('select.ini');
  const [sceneBytes, configBytes, selectBytes] = await Promise.all([
    scenes.read(0, scenes.size),
    configuration.read(0, configuration.size),
    selectSource?.read(0, selectSource.size),
  ]);
  const pack = new SiglusScenePack(sceneBytes);
  const config = pack.configuration(configBytes);
  const title = config.get('GAMENAME')?.split('"')[1]?.normalize('NFKC') ?? 'SiglusEngine';
  const gameId = config.get('GAMEID')?.split('"')[1];
  const selectEntry = selectBytes && parseSelectIniEntry(selectBytes, options?.appendDir);
  const appendDir = options?.appendDir ?? selectEntry?.appendDir;
  const appendName = options?.appendName ?? selectEntry?.appendName;
  const hashBytes = sceneBytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(sceneBytes.buffer, sceneBytes.byteOffset, sceneBytes.byteLength)
    : sceneBytes.slice();
  const hash = await crypto.subtle.digest('SHA-256', hashBytes);
  const saveKey =
    'siglus:' +
    Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return {files, pack, config, title, gameId, saveKey, appendDir, appendName};
}

type HistoryPoint = Omit<PlayerSave, 'history' | 'historyPoints'>;

interface SiglusWorld {
  values: number[];
  extra234: number;
  extra238: number;
  flags: boolean[];
  view240: number;
  view244: number;
  view24c: number;
  extraBc: number;
  extraC4: number;
  extra114: number;
  extra11c: number;
  id0: number;
  intEvents: Map<string, ObjectIntEvent>;
}

interface SiglusWorldSave {
  values: number[];
  extra234: number;
  extra238: number;
  flags: boolean[];
  view240: number;
  view244: number;
  view24c: number;
  extraBc: number;
  extraC4: number;
  extra114: number;
  extra11c: number;
  id0: number;
  intEvents?: [string, {mode: number; from: number; target: number; duration: number; delay: number; easing: number; elapsed: number}][];
}

interface PlayerSave {
  version: 1;
  vm: SiglusCheckpoint;
  stage: [string, Value][];
  message: ReturnType<SiglusDisplay['saveMessage']>;
  background?: string;
  bgm?: string;
  bgmPlayback?: SiglusBgmCheckpoint;
  bgmLevel?: number;
  pcmPlayback?: SiglusPcmCheckpoint[];
  voiceLevel?: number;
  seLevel?: number;
  cast: string[];
  castCostumes?: (string | null)[];
  gan?: SiglusGanCheckpoint;
  gans?: SiglusGanCheckpoint[];
  movieEffects?: SiglusMovieEffectCheckpoint[];
  rectangleEffects?: SiglusRectangleEffectCheckpoint[];
  sceneCovered?: boolean;
  speed: number;
  timestamp?: number;
  title?: string;
  comment?: string;
  thumbnail?: string;
  customValues?: number[];
  waitsForInput?: boolean;
  messagePause?: {
    readFlags: {scene: string; flag: number}[];
    voices: SiglusHistoryEntry['voices'];
  };
  history?: SiglusHistoryEntry[];
  historyNext?: boolean;
  historyPoints?: [number, HistoryPoint][];
  worlds?: [number, SiglusWorldSave[]][];
  btnSelItems?: [number, {name: string; objects?: [number, SerializedDrawObject][]}[]][];
  messageFaces?: [number, [number, SerializedDrawObject][]][];
  messageObjects?: [number, [number, SerializedDrawObject][]][];
  messageOpenAnimations?: [number, {type?: number; time?: number}][];
  messageCloseAnimations?: [number, {type?: number; time?: number}][];
  controls?: {
    systemMenu: boolean;
    messageButtons: boolean;
    returnMenu?: [enabled: boolean, visible: boolean];
    disabledButtons: number[];
    save?: boolean;
    load?: boolean;
    selectionReturnFlags?: [boolean, boolean];
    controlSkip: boolean;
    skipUnread?: boolean;
    messageAnimationsOff?: boolean;
    localExtraSwitches?: [number, number][];
    localExtraSwitchEnable?: [number, number][];
    localExtraSwitchExist?: [number, number][];
    localExtraModeValues?: [number, number][];
    localExtraModeEnable?: [number, number][];
    localExtraModeExist?: [number, number][];
    msgBackEnabled?: boolean;
    scriptMsgBackDisabled?: boolean;
    scriptHistoryRecordingDisabled?: boolean;
    scriptAutoSavePointDisabled?: boolean;
    shortcutDisabled?: boolean;
    syscomMenus?: SyscomMenus;
    hideMwndEnabled?: boolean;
    scriptHideMwndDisabled?: boolean;
    mwndBtnTouchEnabled?: boolean;
    endMsgByKeyDisabled?: boolean;
    scriptMessageNowait?: boolean;
    messageSpeedOverride?: number;
    joypadModeOverride?: number;
    scriptFlag96?: boolean;
    mouseCursorNo?: number;
    scriptFont?: ScriptFontOverride;
    backButtonGroups?: [number, boolean][];
    systemSkipDisabled?: boolean;
    quakeStopped?: boolean;
    cgTableDisabled?: boolean;
    scriptKoeDontStopOn?: boolean;
    scriptKoeDontStopOff?: boolean;
    scriptBgmFade?: boolean;
    scriptMsgBackDispOff?: boolean;
    scriptFlag68?: boolean;
    scriptFlag69?: boolean;
    scriptFlag70?: boolean;
    scriptMouseCursorHideOnoff?: number;
    scriptMouseCursorHideTime?: number;
    lastKoeNo?: number;
    lastKoeChar?: number;
  };
  mwndWindowOverrides?: [
    number,
    {pos?: [number, number]; size?: [number, number]; mojiCnt?: [number, number]; layer?: number; order?: number},
  ][];
  stageObjects?: [[number, SerializedDrawObject][], [number, SerializedDrawObject][]];
  frameActions?: SavedFrameAction[];
  stageEffects?: [string, [number, number][]][];
  stageEffectEvents?: [
    string,
    [
      number,
      {
        mode: 0 | 1 | 2;
        from: number;
        target: number;
        duration: number;
        delay: number;
        easing: number;
        elapsed: number;
      },
    ][],
  ][];
  maskEvents?: [
    string,
    {
      mode: 0 | 1 | 2;
      from: number;
      target: number;
      duration: number;
      delay: number;
      easing: number;
      elapsed: number;
    },
  ][];
  excallFlags?: [number, number][];
  pcmEvents?: [
    number,
    {
      mode?: 'oneshot' | 'loop' | 'random';
      pcmchNo: number;
      entries: {file: string; minTime: number; maxTime: number; probability: number}[];
      options: {
        volumeType?: number;
        bgmFadeTarget?: boolean;
        bgmFadeSource?: boolean;
        addClipDuration?: boolean;
        character?: number;
      };
    },
  ][];
  namaeValues?: [number, string][];
  namaeIds?: [string, number][];
  messageFilterFiles?: [number, string][];
  messageFrameFiles?: [number, string][];
  messageButtonOffsets?: [string, number[]][];
  objectMasks?: [number, {name?: string; x: number; y: number}][];
  messagePointerAction?: {channel: number; scene: string; command: string};
  appendDir?: string;
  appendName?: string;
}

export class SiglusPlayer {
  private readonly controller = new AbortController();
  private readonly display: SiglusDisplay;
  private readonly audio: SiglusAudio;
  private readonly objects = [new Map<number, DrawObject>(), new Map<number, DrawObject>()];
  private readonly messageObjects = new Map<number, Map<number, DrawObject>>();
  private readonly messageFaces = new Map<number, Map<number, DrawObject>>();
  private readonly messageButtonOffsets = new Map<string, number[]>();
  private readonly messageCloseAnimations = new Map<number, {type?: number; time?: number}>();
  private readonly messageOpenAnimations = new Map<number, {type?: number; time?: number}>();
  private readonly messageFilterFiles = new Map<number, string>();
  private readonly messageFrameFiles = new Map<number, string>();
  private readonly mwndWindowOverrides = new Map<
    number,
    {pos?: [number, number]; size?: [number, number]; mojiCnt?: [number, number]; layer?: number; order?: number}
  >();
  private readonly stageEffects = new Map<string, {props: Map<number, number>; events: Map<number, ObjectIntEvent>}>();
  private readonly maskEvents = new Map<string, ObjectIntEvent>();
  private anchoredOpacities?: WeakSet<NonNullable<DrawObject['opacity']>>;
  private anchoredMovements?: WeakSet<NonNullable<DrawObject['movement']>>;
  private messageObjectsDirty = false;
  private systemObjects?: Map<number, DrawObject>;
  private systemBackObjects?: Map<number, DrawObject>;
  private systemObjectsDirty = false;
  private systemObjectMoves?: Set<DrawObject>;
  private excallAllocated = false;
  private readonly excallFlags = new Map<number, number>();
  private excallFlagSize?: number;
  private readonly groupProps = new Map<string, number>();
  private readonly selectionSaves: PlayerSave[] = [];
  private stagedSelectionSave?: PlayerSave;
  private lastKoeNo = -1;
  private lastKoeChar = -1;
  private scriptMsgBackDisabled = false;
  private scriptHistoryRecordingDisabled = false;
  private scriptAutoSavePointDisabled = false;
  private shortcutDisabled = false;
  private scriptHideMwndDisabled = false;
  private mwndBtnTouchEnabled = true;
  private endMsgByKeyDisabled = false;
  private scriptMessageNowait = false;
  private scriptKoeDontStopOn = false;
  private scriptKoeDontStopOff = false;
  private scriptMwndOpenAnimeForce = false;
  private keyWaitDisabled = false;
  private scriptFlag10 = false;
  private skipTriggerArmed = false;
  private skipTriggerFired = false;
  private msgAsyncMode = false;
  private msgAsyncModeOnce = false;
  private asyncReveal?: Promise<void>;
  private finishAsyncReveal?: () => void;
  private scriptAutoMode = false;
  private scriptAutoModeMojiWait = -1;
  private scriptAutoModeMinWait = -1;
  private captureBuffer?: Uint8Array;
  private captureSize?: readonly [number, number];
  private shareCapture?: Uint8Array;
  private autoSkipEnabled = false;
  private mouseMoveByKeyDisabled = false;
  private autoModeMojiCnt = 0;
  private pendingWipe?: Promise<void>;
  private wipeKeyWaitMode = -1;
  private systemFrontObjects?: Map<number, DrawObject>;
  private systemFrontObjectsDirty = false;
  private systemFont?: ScriptFontOverride;
  private scriptFont?: ScriptFontOverride;
  private messageHidden = false;
  private quakeStopped = false;
  private timeStopped = false;
  private readonly joypad = new SiglusJoypad();
  private joypadModeOverride = -1;
  private excallJoypadModeOverride = -1;
  private pendingSystemShortcut?: string;
  private scriptFlag96 = false;
  private scriptBgmFade = false;
  private scriptMsgBackDispOff = false;
  private scriptFlag68 = false;
  private scriptFlag69 = false;
  private scriptFlag70 = false;
  private scriptMouseCursorHideOnoff = -1;
  private scriptMouseCursorHideTime = -1;
  private mouseCursorNo = 0;
  private mouseCursorTable?: {count: number; def: number; entries: Map<number, string>};
  private mouseCursorLastMoveAt?: number;
  private mouseCursorLastPointer?: readonly [number, number];
  private mouseCursorUrls = new Map<number, Promise<string>>();
  private systemSkipDisabled = false;
  private systemCallDepth = 0;
  private get systemCallActive(): boolean {
    return this.systemCallDepth > 0;
  }
  private readSkipEnabled = false;
  private playTimeBase = 0n;
  private playTimeStartedAt?: number;
  private requestedFrameAction?: SiglusFrameAction;
  private readonly globalExtraSwitches = new Map<number, boolean>();
  private readonly localExtraSwitches = new Map<number, number>();
  private readonly localExtraSwitchEnable = new Map<number, number>();
  private readonly localExtraSwitchExist = new Map<number, number>();
  private readonly localExtraModeValues = new Map<number, number>();
  private readonly localExtraModeEnable = new Map<number, number>();
  private readonly localExtraModeExist = new Map<number, number>();
  private readonly pendingFrameWatchers = new Set<(typeof messageFrameWatchers)[number]>();
  private messagePointerAction?: {channel: number; scene: string; command: string};
  private messagePointerChanged = false;
  private skipUnreadOverride?: boolean;
  private scriptMessageAnimationsDisabled = false;
  private pageReadFlags: {scene: string; flag: number}[] = [];
  private readonly readFlags = new Map<string, Set<number>>();
  private pageAlreadyRead = false;
  private autoEnabled = false;
  private pageCharacters = 0;
  private voiceMode = 0;
  private readonly playbackDefaults: PlaybackSettings;
  private readonly playback: PlaybackSettings;
  private readonly options = new Map<SystemOption, boolean>();
  private messageFont: SiglusFontSettings;
  private readonly defaultMessageFont: SiglusFontSettings;
  private screenSettings: SiglusScreenSettings;
  private readonly defaultScreenSettings: SiglusScreenSettings;
  private moviePlayer: SiglusMoviePlayer = 'wmp';
  private readonly configuration: SiglusConfiguration;
  private readonly systemCounters = new Map<number, RealCounter>();
  private readonly sceneCounters = new Map<number, RealCounter>();
  private waitingForPage = false;
  private systemMenuEnabled = true;
  private userMessageHidden = false;
  private inputSampled = false;
  private readonly pointerFlicks = [undefined, undefined] as (ReturnType<typeof measureSiglusFlick> | undefined)[];
  private readonly pointerFlickPending = [false, false];
  private readonly pointerFlickActive = [false, false];

  private sampleJoypad(): void {
    const navigator = this.root.ownerDocument.defaultView?.navigator;
    let gamepad: Gamepad | undefined;
    try {
      gamepad = navigator?.getGamepads?.().find((pad): pad is Gamepad =>
        Boolean(pad?.connected && pad.mapping === 'standard'),
      );
    } catch {
      // Gamepad access may be disabled by the document's permissions policy.
    }
    this.joypad.sample(gamepad);
  }

  private joypadModeActive(): boolean {
    const config = this.game.config;
    const defaultMode = Number(config.get('JOYPAD.ALLOW_JOYPAD_MODE') ?? 0);
    const storyMode = this.joypadModeOverride;
    const excallMode = this.excallJoypadModeOverride;
    const historyMode = Number(config.get('JOYPAD.MSGBK_ALLOW_JOYPAD_MODE') ?? -1);
    // 1.1.141.3 0x62f510–0x62f574: both EXCALL and story mode fall back to ALLOW_JOYPAD_MODE when override is -1.
    const allowed = this.systemCallActive
      ? excallMode === 1 || (excallMode !== 0 && defaultMode !== 0)
      : this.historyOpen
        ? (historyMode === -1 ? defaultMode : historyMode) !== 0
        : storyMode === 1 || (storyMode !== 0 && defaultMode !== 0);
    return allowed && this.joypad.active;
  }

  private joypadDirectionState(direction: number, command: number): number {
    const config = this.game.config;
    const mode = (key: string): number => {
      const normal = Number(config.get(`JOYPAD.${key}`) ?? 1);
      const history = Number(config.get(`JOYPAD.MSGBK_${key}`) ?? -1);
      const resolved = this.historyOpen && !this.systemCallActive && history !== -1 ? history : normal;
      // Native 1.1.141.3 0x62f450/0x62f4b0 tails (0x62f499-0x62f4a0 /
      // 0x62f4f9-0x62f500): a resolved mode of exactly 0 is rewritten to 1
      // (cmovel) before the caller's ==1 test, so an explicit config value
      // of 0 enables the pad instead of disabling it. Absent keys coincide:
      // the native ctor stores 0 (0x694ebf) and takes the same 0->1 tail.
      return resolved === 0 ? 1 : resolved;
    };
    // The virtual arrow group adds these inputs only in mode 1 (0x645be2–0x645d68).
    const dpad = mode('DPAD_CONTROL_MODE') === 1;
    const stick = mode('LEFT_STICK_CONTROL_MODE') === 1;
    if (!dpad && !stick) return 0;
    // 0x645a20 appends every enabled pad code to the direction list and 0x645280 ORs the matches.
    return Number(
      [dpad ? this.joypad.state(direction, command) : undefined,
        stick ? this.joypad.state(16 + direction, command) : undefined].some(
        (state) => state === 1,
      ),
    );
  }

  /** Consuming twin of joypadDirectionState for operation 16 (leaf 0x6c09b0). */
  private joypadDirectionConsume(direction: number): number {
    const config = this.game.config;
    const mode = (key: string): number => {
      const normal = Number(config.get(`JOYPAD.${key}`) ?? 1);
      const history = Number(config.get(`JOYPAD.MSGBK_${key}`) ?? -1);
      const resolved = this.historyOpen && !this.systemCallActive && history !== -1 ? history : normal;
      // Native 1.1.141.3 0x62f450/0x62f4b0 tails (0x62f499-0x62f4a0 /
      // 0x62f4f9-0x62f500): a resolved mode of exactly 0 is rewritten to 1
      // (cmovel) before the caller's ==1 test, so an explicit config value
      // of 0 enables the pad instead of disabling it. Absent keys coincide:
      // the native ctor stores 0 (0x694ebf) and takes the same 0->1 tail.
      return resolved === 0 ? 1 : resolved;
    };
    const dpad = mode('DPAD_CONTROL_MODE') === 1;
    const stick = mode('LEFT_STICK_CONTROL_MODE') === 1;
    if (!dpad && !stick) return 0;
    return Number(
      (dpad && this.joypad.consumeHold(direction) === 1) ||
        (stick && this.joypad.consumeHold(16 + direction) === 1),
    );
  }

  private sampleInputNow(): void {
    this.display.sampleInput();
    this.sampleJoypad();
    for (const button of [0, 1]) {
      this.pointerFlickActive[button] = this.pointerFlickPending[button]!;
      this.pointerFlickPending[button] = false;
    }
  }
  private readonly filterDefaults: [number, number, number, number];
  private readonly filterColor: [number, number, number, number];
  private wait?: (value: number) => void;
  private readonly activeGroups = new Set<number>();
  private readonly cancelGroups = new Set<number>();
  private readonly groupCancelSe = new Map<number, number>();
  private readonly backButtonGroups = new Map<number, boolean>();
  private readonly decisions = new Map<number, number>();
  private readonly lastGroupResults = new Map<number, number>();
  private readonly lastGroupActions = new Map<number, number>();
  // Sticky get_hit_no/get_pushed_no fields (+0x1cc/+0x1d0): written only on
  // hit/push transitions (0x602976/0x602a00), cleared only by init/start/
  // decide/cancel — never by hover-leave, release, or end.
  private groupHitNos = new Map<number, number>();
  private groupPushedNos = new Map<number, number>();
  private decisionReady?: () => void;
  private objectsDirty = false;
  private objectMoves?: Set<DrawObject>;
  private pages = 0;
  private pendingText = false;
  private pendingLoadSound = false;
  private pendingLoadWipe = false;
  private printing = false;
  private revealWholePage = false;
  private speed = -1;
  private readonly startScene: string;
  private readonly movies: BrowserFullscreenMoviePlayer;
  private readonly objectMovies = new Set<SiglusOmvPlayback>();
  private vm!: SiglusVm;
  private linePreload?: Promise<void>;
  private messageButtonsEnabled = true;
  private syscomMenus?: SyscomMenus;
  private readonly disabledMessageButtons = new Set<number>();
  private saveStore?: IndexedDbStore;
  private readonly saves = new Map<number, PlayerSave>();
  private readonly quickSaves = new Map<number, PlayerSave>();
  private readonly endSaves = new Map<number, PlayerSave>();
  private readonly innerSaves = new Map<number, PlayerSave>();
  private readonly saveHistory: HistoryPoint[] = [];
  private lastSaveHistoryTime = -Infinity;
  private savePoint?: PlayerSave;
  private dayStage = false;
  private selectedSave?: PlayerSave;
  private lastSelectionMessage = '';
  private voiceSpeedSwitches: [boolean, boolean, boolean] = [false, false, false];
  private voiceSpeedRate = 100;
  private localExtraModes?: Map<number, number>;
  private objectDispFlags?: Map<number, number>;
  private mouseCursorHideEnabled?: boolean;
  private mouseCursorHideTime?: number;
  private dialogConfirmEnabled = true;
  /**
   * Host overwrite-confirm hook for syscom save/quick_save. Native leaves
   * 0x66bc70/0x66bf30 show a MessageBoxW (leaf 0x61ab30) when arg1 and the
   * confirmation-dialog flag (+0x19b) are set and the target file exists;
   * IDNO (7) aborts without writing. Undefined (headless/host without a
   * dialog) proceeds, equivalent to IDYES. The browser runtime wires
   * window.confirm here (Pillar2 #58).
   */
  saveOverwriteConfirm?: (slot: number) => boolean | Promise<boolean>;
  /**
   * Host MessageBox hook for global.message_box. Native 0x61aae0 shows
   * MessageBoxW (caption = window-title wstring at [0xae1abc]+0x1c) and the
   * caller at 0x5692e0 normalizes the raw ID (IDOK/IDYES→0, IDCANCEL→1,
   * IDNO→1, YESNOCANCEL IDCANCEL→2). Undefined (headless) returns the OK
   * normalization 0 without a dialog. The browser runtime wires
   * BrowserWindowsMessageBoxHost (Pillar2 #246).
   */
  messageBox?: WindowsMessageBoxHost;
  private readonly system = new Map<number, number>();
  private readonly galleryFlags = new Map<number, number>();
  private readonly unhandledCommands = new Map<string, {count: number; scene: string; line: number}>();
  private readonly unhandledProperties = new Map<string, {count: number; scene: string; line: number}>();
  private readonly auditObserve?: SiglusAuditObserver;
  private movieError?: Error;
  private skip = false;
  private skipAllowed = true;
  private readonly stageProperties = new Map<string, Value>();
  private readonly castAnchors = new Map<string, Value>();
  private readonly usesLegacyIncludes: boolean;
  private readonly databases = new Map<number, Promise<SiglusDbs | undefined>>();
  private readonly bgmListened = new Set<string>();
  private readonly cgTable = new Map<string, number>();
  private readonly cgNameByFlag = new Map<number, string>();
  // Raw flag values by flagNo (native stores/returns full dwords via bound
  // leaf 0x560da0; viewed iff value == 1). Persisted as [flagNo, value] pairs;
  // legacy bare-number arrays load as value 1.
  private readonly cgFlags = new Map<number, number>();
  private worldsByPage = new Map<number, SiglusWorld[]>();
  private btnSelItemsByPage = new Map<number, {name: string; objects?: Map<number, DrawObject>}[]>();
  private readonly cgFlagLimit: number;
  private cgEntryFlags?: readonly (number | undefined)[];
  private cgTableLoaded = false;
  private cgTableDisabled = false;
  private readonly noSaveObjectIds: ReadonlySet<number>;
  private readonly namaeIds = new Map<string, number>();
  private readonly namaeValues = new Map<number, string>();
  private readonly namaeAliases = new Map<string, string>();
  private readonly frameActions = new Map<string, ActiveFrameAction>();
  private readonly frameActionCounters = new Map<string, RealCounter>();
  private readonly endingFrameActions = new Set<string>();
  private readonly pendingButtonCalls: {scene: string; command: string}[] = [];
  private flushingButtonCalls = false;
  private mainFrameActionDepth?: number;
  private tickingFrameActions = false;
  private readonly pcmEvents = new Map<
    number,
    {
      cancel: (stopSound?: boolean) => void;
      config: {
        mode: 'oneshot' | 'loop' | 'random';
        pcmchNo: number;
        entries: {file: string; minTime: number; maxTime: number; probability: number}[];
        options: {
        volumeType?: number;
        bgmFadeTarget?: boolean;
        bgmFadeSource?: boolean;
        addClipDuration?: boolean;
        character?: number;
      };
      };
    }
  >();
  private currentCast: string[] = [];
  private currentCastCostumes: (string | null)[] = [];
  private pendingBackground?: SiglusBackground;
  private stagedBackground?: SiglusBackground;

  private get skipping(): boolean {
    // 1.1.141.3 0x62f0a0 (tnm_is_skipping): ctrl_disable (+0x351) blocks all skipping,
    // Ctrl/ReadSkip bypass skip_disable (+0x350), and skip_trigger_fired (+0x1a5) only
    // triggers when the user actually pressed advance while 64.48 (+0x378) was armed.
    if (!this.skipAllowed) return false;
    if (this.skip || this.readSkipEnabled) return true;
    return !this.systemSkipDisabled && this.skipTriggerFired;
  }

  private get skipUnread(): boolean {
    return this.skipUnreadOverride ?? this.systemOption('SKIP_UNREAD_MESSAGE_ONOFF');
  }

  private cachedGlobalFlagCount?: number;

  /** GLOBAL_FLAG.CNT (default 1000): Z/G vector size used by bound leaf 0x560da0. */
  private get globalFlagCount(): number {
    if (this.cachedGlobalFlagCount === undefined)
      this.cachedGlobalFlagCount = parseSiglusFlagCounts(this.game.config).globalFlag;
    return this.cachedGlobalFlagCount;
  }

  constructor(
    private readonly root: HTMLElement,
    private readonly game: SiglusGame,
    windowOptions: ConstructorParameters<typeof SiglusDisplay>[7],
    private readonly trace?: (tag: SiglusTag) => void,
  ) {
    const {files, config} = game;
    const observe = (
      root.ownerDocument?.defaultView as (Window & {__siglusObserve?: SiglusAuditObserver}) | null
    )?.__siglusObserve;
    if (observe) {
      this.auditObserve = observe;
      const rawConfig: unknown = config;
      if (rawConfig instanceof Map) {
        const cfgMap = rawConfig as Map<string, string>;
        const origGet = cfgMap.get.bind(cfgMap);
        const origHas = cfgMap.has.bind(cfgMap);
        const normKey = (k: string) => k.replace(/\.\d+(?=\.|$)/g, '.NNN');
        cfgMap.get = (k: string) => {
          observe.gameexe.add(normKey(k));
          return origGet(k);
        };
        cfgMap.has = (k: string) => {
          observe.gameexe.add(normKey(k));
          return origHas(k);
        };
      }
    }
    const [width, height] = (config.get('SCREEN_SIZE') ?? '1920,1080').split(',').map(Number);
    if (
      !width ||
      !height ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > 16_777_216
    )
      throw new Error('Invalid Siglus screen size');
    this.startScene = config.get('START_SCENE')?.split('"')[1] ?? '_start';
    this.usesLegacyIncludes =
      game.pack.commandNames.includes('$bs_disp_in') &&
      game.pack.commandNames.includes('$check_file_exist');
    this.noSaveObjectIds = parseNoSaveObjectIds(config);
    for (const value of config.nameEntries ?? []) {
      const match = /^"([^"]*)"\s*,\s*"([^"]*)"/.exec(value);
      if (match) this.namaeAliases.set(match[1]!.toLowerCase(), match[2]!);
    }
    this.cgFlagLimit = Math.max(0, Number(config.get('CGTABLE_FLAG_CNT') ?? 10000) | 0);
    this.audio = new SiglusAudio(files, config, root, game.saveKey + ':audio');
    const initDefaults = siglusInitDefaults(config);
    this.defaultMessageFont = {
      name: config.get('CONFIG.FONT.NAME')?.split('"')[1] ?? '',
      bold: initDefaults.fontBold,
      shadow: initDefaults.fontShadow,
      showProportional: false,
    };
    this.messageFont = {...this.defaultMessageFont};
    this.defaultScreenSettings = {
      fullscreen: initDefaults.fullscreen,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    };
    this.screenSettings = {...this.defaultScreenSettings};
    this.configuration = new SiglusConfiguration(
      root,
      files.get('siglusengine.exe'),
      this.controller.signal,
    );
    const color = config.get('CONFIG.FILTER_COLOR')?.split(',').map(Number) ?? [];
    this.filterDefaults = [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0, color[3] ?? 255];
    this.filterColor = [...this.filterDefaults];
    this.playbackDefaults = initDefaults.playbackDefaults;
    this.playback = {...this.playbackDefaults};
    const savedOptions = localStorage.getItem(game.saveKey + ':options');
    if (savedOptions) {
      try {
        const values = JSON.parse(savedOptions);
        this.joypad.settings = {
          swapAB: values?.joypad?.swapAB === true,
          swapXY: values?.joypad?.swapXY === true,
        };
        const playback = values?.playback;
        for (const key of Object.keys(playbackLimits) as (keyof typeof playbackLimits)[]) {
          const value = playback?.[key];
          if (Number.isInteger(value) && value >= 0 && value <= playbackLimits[key])
            this.playback[key] = value;
        }
        for (const key of playbackSwitches)
          if (typeof playback?.[key] === 'boolean') this.playback[key] = playback[key];
        if (
          Array.isArray(values?.filter) &&
          values.filter.length === 4 &&
          values.filter.every(
            (value: unknown) =>
              typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255,
          )
        )
          this.filterColor.splice(0, 4, ...(values.filter as number[]));
        for (const [option] of systemOptions)
          if (typeof values?.[option] === 'boolean') this.options.set(option, values[option]);
        for (const [slot, enabled] of Object.entries(values?.globalExtraSwitches ?? {}))
          if (typeof enabled === 'boolean' && /^\d+$/.test(slot))
            this.globalExtraSwitches.set(Number(slot), enabled);
        if (typeof values?.font === 'string') this.messageFont.name = values.font;
        if (typeof values?.fontBold === 'boolean') this.messageFont.bold = values.fontBold;
        if ([0, 1, 2, 3].includes(values?.fontShadow)) this.messageFont.shadow = values.fontShadow;
        if (typeof values?.fontShowProportional === 'boolean')
          this.messageFont.showProportional = values.fontShowProportional;
        if (typeof values?.fullscreen === 'boolean')
          this.screenSettings.fullscreen = values.fullscreen;
        const screen = values?.screen;
        if (screen) {
          if ([0.5, 0.75, 1, 1.5, 2].includes(screen.windowScale))
            this.screenSettings.windowScale = screen.windowScale;
          if (
            ['native', 'stretch', 'fit', 'height', 'width', 'custom'].includes(
              screen.fullscreenLayout,
            )
          )
            this.screenSettings.fullscreenLayout = screen.fullscreenLayout;
          for (const axis of ['scaleX', 'scaleY'] as const)
            if (typeof screen[axis] === 'number' && screen[axis] >= 0.5 && screen[axis] <= 3)
              this.screenSettings[axis] = screen[axis];
          for (const axis of ['offsetX', 'offsetY'] as const)
            if (typeof screen[axis] === 'number' && Math.abs(screen[axis]) <= 1)
              this.screenSettings[axis] = screen[axis];
          if (typeof screen.syncScale === 'boolean')
            this.screenSettings.syncScale = screen.syncScale;
        }
        if (values?.moviePlayer === 'mci' || values?.moviePlayer === 'wmp')
          this.moviePlayer = values.moviePlayer;
        if (
          Array.isArray(values?.voiceSpeedSwitches) &&
          values.voiceSpeedSwitches.length === 3 &&
          values.voiceSpeedSwitches.every((v: unknown) => typeof v === 'boolean')
        )
          this.voiceSpeedSwitches = [...values.voiceSpeedSwitches] as [boolean, boolean, boolean];
        if (
          typeof values?.voiceSpeedRate === 'number' &&
          Number.isInteger(values.voiceSpeedRate) &&
          values.voiceSpeedRate >= 100 &&
          values.voiceSpeedRate <= 300
        )
          this.voiceSpeedRate = values.voiceSpeedRate;
      } catch {
        // An unreadable settings record falls back to the installation defaults.
      }
    }
    this.applyVoiceDuck();
    this.display = new SiglusDisplay(
      root,
      files,
      config,
      width,
      height,
      this.controller.signal,
      () => {
        if (this.canSkipWipe() && this.display.finishWipe()) return;
        if (this.systemCallActive) return;
        if (this.userMessageHidden) {
          this.revealMessage();
          return;
        }
        if (this.printing) {
          // 1.1.141.3 0x67d3dc: script.set_key_disable (64.54, +0x353) blocks key/click reveal skip.
          if (this.endMsgByKeyDisabled) return;
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
          this.wait?.(1);
          return;
        }
        // 1.1.141.3 0x630392..0x630575: user advance input while 64.48 (+0x378) is armed
        // sets skip_trigger_fired (+0x1a5) to fast-forward async animations before page wait.
        if (this.skipTriggerArmed && !this.waitingForPage) {
          this.skipTriggerFired = true;
        }
        this.wait?.(1);
      },
      windowOptions,
      (active) => {
        this.skip = active;
        if (active && this.skipping && this.pendingText) {
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
          this.wait?.(1);
        }
      },
      () => {
        if (this.cancelGroups.size && (!this.waitingForPage || this.systemCallActive)) {
          let cancelled = false;
          for (const group of this.cancelGroups) {
            if (!this.systemCallActive || group >= 100_000) {
              const cancelSe = this.groupCancelSe.get(group) ?? -1;
              if (cancelSe >= 0) void this.playSystemSound(cancelSe);
              this.choose({id: -1, group}, true);
              cancelled = true;
            }
          }
          if (cancelled) return true;
        }
        if (!this.waitingForPage || !this.systemMenuEnabled || this.systemCallActive) return false;
        if (this.userMessageHidden) this.revealMessage();
        else this.wait?.(3);
        return true;
      },
      (seNo, kind) => {
        void this.playButtonSound(seNo, kind);
      },
      () => {
        // Native SiglusEngine 0x623b80: VK_SPACE (0x20) toggles hide_mwnd during message display
        // without advancing dialogue; pressing Space while hidden restores the message window.
        if (this.systemCallActive) return false;
        if (this.userMessageHidden) {
          this.revealMessage();
          return true;
        }
        if ((this.waitingForPage || this.printing) && this.hideMwndAvailable() && !this.messageHidden) {
          this.setUserMessageHidden(true);
          return true;
        }
        return false;
      },
      () => Boolean(
        this.waitingForPage && this.wait && this.pendingText && !this.printing &&
        !this.userMessageHidden && !this.messageHidden && !this.systemCallActive,
      ),
    );
    this.display.stage.addEventListener(
      'wheel',
      (event) => {
        if (
          event.deltaY < 0 &&
          this.waitingForPage &&
          !this.systemCallActive &&
          !this.userMessageHidden &&
          this.msgBackAvailable()
        ) {
          event.preventDefault();
          this.wait?.(5);
          return;
        }
        if (
          event.deltaY <= 0 ||
          this.userMessageHidden ||
          (!this.waitingForPage && !this.printing && !this.skipTriggerArmed) ||
          this.systemCallActive ||
          !this.systemOption('WHEEL_NEXT_MESSAGE_ONOFF')
        )
          return;
        event.preventDefault();
        if (this.printing) {
          if (this.endMsgByKeyDisabled) return;
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
        } else if (this.skipTriggerArmed && !this.waitingForPage) {
          this.skipTriggerFired = true;
        }
        this.wait?.(1);
      },
      {passive: false, signal: this.controller.signal},
    );
    // Native SiglusEngine: VK_PRIOR (PageUp) opens backlog during message wait just like wheel-up.
    this.display.stage.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key === 'PageUp' &&
          !event.repeat &&
          this.waitingForPage &&
          !this.systemCallActive &&
          !this.userMessageHidden &&
          this.msgBackAvailable()
        ) {
          event.preventDefault();
          this.wait?.(5);
        }
      },
      {signal: this.controller.signal},
    );
    const refreshFrameInput = () => {
      this.queueMessageFrameInput();
      if (
        this.waitingForPage &&
        (this.pendingFrameWatchers.size || this.messagePointerChanged || this.frameActions.size)
      )
        this.wait?.(6);
    };
    const frameInputOptions = {signal: this.controller.signal};
    for (const type of ['pointerenter', 'pointermove', 'pointerleave', 'pointerdown'] as const)
      this.display.stage.addEventListener(type, refreshFrameInput, frameInputOptions);
    for (const type of ['pointerdown', 'keydown'] as const)
      this.display.stage.addEventListener(type, () => (this.joypad.active = false), frameInputOptions);
    if (
      config.has('X_MENU_SCENE') ||
      config.has('JOYPAD.SHORTCUT.CNT') ||
      config.has('SHORTCUT.CNT')
    ) {
      const pollShortcuts = () => {
        if (this.controller.signal.aborted) return;
        if (this.waitingForPage && this.wait && !this.systemCallActive && !this.historyOpen) {
          this.sampleJoypad();
          if (this.systemMenuEnabled && !this.userMessageHidden) {
            // Pillar2 #905 (0x632ce0): the keyboard SHORTCUT bank is scanned
            // before the joypad bank under the shared head gates; it is not
            // gated on joypad mode.
            const shortcut =
              this.keyboardShortcut() ??
              (this.joypadModeActive() ? this.joypadShortcut() : undefined);
            if (shortcut) {
              this.pendingSystemShortcut = shortcut;
              this.wait(7);
            }
          }
        }
        requestAnimationFrame(pollShortcuts);
      };
      requestAnimationFrame(pollShortcuts);
    }
    this.installFlickInput();
    const document = root.ownerDocument;
    for (const type of ['focus', 'blur'] as const)
      document.defaultView?.addEventListener(type, refreshFrameInput, frameInputOptions);
    document.addEventListener('visibilitychange', refreshFrameInput, frameInputOptions);
    document.defaultView?.addEventListener('pagehide', () => this.persistPlayTime(), frameInputOptions);
    this.movies = new BrowserFullscreenMoviePlayer({
      document: root.ownerDocument,
      container: this.display.stage,
      open: async (name) => resolveSiglusMovieSource(files, name),
      unsupported: (name, reason) => {
        this.movieError = new Error('Siglus movie ' + name + ': ' + reason);
      },
    });
    const read = localStorage.getItem(game.saveKey + ':read');
    if (read)
      for (const [scene, flags] of JSON.parse(read) as [string, number[]][])
        this.readFlags.set(scene, new Set(flags));
    const system = localStorage.getItem(game.saveKey + ':system');
    if (system)
      for (const [index, value] of JSON.parse(system) as [number, number][])
        this.system.set(index, value);
    const gallery = localStorage.getItem(game.saveKey + ':gallery');
    if (gallery)
      for (const [index, value] of JSON.parse(gallery) as [number, number][])
        this.galleryFlags.set(index, value);
    const bgmtable = localStorage.getItem(game.saveKey + ':bgmtable');
    if (bgmtable) {
      try {
        for (const name of JSON.parse(bgmtable) as string[])
          if (typeof name === 'string' && this.audio.hasBgmTrack(name))
            this.bgmListened.add(name.toLowerCase());
      } catch {
        // Ignore malformed bgmtable record
      }
    }
    const cgtable = localStorage.getItem(game.saveKey + ':cgtable');
    if (cgtable) {
      try {
        for (const entry of JSON.parse(cgtable) as unknown[]) {
          // Legacy format: bare flag numbers (value 1). Current: [flagNo, value].
          const [flag, value] = Array.isArray(entry) ? entry : [entry, 1];
          if (Number.isInteger(flag) && (flag as number) >= 0)
            this.cgFlags.set(flag as number, (Number(value) | 0) || 0);
        }
      } catch {
        // Ignore malformed cgtable record
      }
    }
    if (this.trace) {
      const win = root.ownerDocument.defaultView as
        | (Window & {__siglusDebug?: {snapshot: () => unknown}})
        | null;
      if (win) {
        win.__siglusDebug = {snapshot: () => this.debugSnapshot()};
      }
    }
  }

  private debugSnapshot(): Record<string, unknown> {
    const now = performance.now();
    return {
      gameId: this.game.gameId,
      vm: this.vm.checkpoint(),
      mwnd: this.display.messageWindow,
      bgm: this.audio.bgmName(),
      stageObjects: [
        [...this.objects[0]!]
          .filter(([id]) => this.objectPersisted(id))
          .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
        [...this.objects[1]!]
          .filter(([id]) => this.objectPersisted(id))
          .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
      ],
      stageEffects: [...this.stageEffects].map(([k, v]) => [k, [...v.props]]),
      excallFlags: [...this.excallFlags],
      namaeValues: [...this.namaeValues],
      messageFilterFiles: [...this.messageFilterFiles],
      messageFrameFiles: [...this.messageFrameFiles],
      messageButtonOffsets: [...this.messageButtonOffsets],
      pcmEvents: [...this.pcmEvents].map(([slot, ev]) => [slot, ev.config]),
      objectMasks: this.display.saveObjectMasks(),
      bgmListened: [...this.bgmListened],
      cgFlags: [...this.cgFlags.entries()],
      systemFlags: [...this.system],
      galleryFlags: [...this.galleryFlags],
      saveHistory: this.saveHistory.map(({vm}) => {
        const frame = vm.frames.at(-1);
        return frame && {scene: frame.scene, line: frame.line, pc: frame.pc};
      }),
      unhandledCommands: [...this.unhandledCommands],
      unhandledProperties: [...this.unhandledProperties],
      mouseMoveByKeyDisabled: this.mouseMoveByKeyDisabled,
      messageChrColor: this.systemOption('MESSAGE_CHRCOLOR_ONOFF'),
      chrkoeNotLookName: parseChrkoeNotLookName(this.game.config),
      defaultSelMwndNo: parseDefaultSelMwndNo(this.game.config),
    };
  }

  private normalizePathKey(path: readonly number[]): string {
    const out: string[] = [];
    for (let i = 0; i < path.length; i++) {
      out.push(i > 0 && path[i - 1] === -1 ? '*' : String(path[i]));
    }
    return out.join('.');
  }

  private recordUnhandled(
    bucket: Map<string, {count: number; scene: string; line: number}>,
    path: readonly number[],
    scene?: string,
    line?: number,
  ): void {
    const key = this.normalizePathKey(path);
    const existing = bucket.get(key);
    if (existing) {
      existing.count++;
      return;
    }
    if (bucket.size >= 256) return;
    const pos = this.vm?.currentPosition();
    bucket.set(key, {
      count: 1,
      scene: scene ?? pos?.scene ?? '',
      line: line ?? pos?.line ?? -1,
    });
  }

  private isBuiltinPropertyRoot(root: number | undefined): boolean {
    if (root === undefined || root < 0 || root >= 0x10000) return false;
    if (root >= 23 && root <= 35) return false;
    if (root === 83 || root === 106 || root === 107 || root === 108) return false;
    return true;
  }

  get windowDisplay(): SiglusDisplay['windowDisplay'] {
    return this.display.windowDisplay;
  }

  setTextMode(mode: 'native' | 'dom'): void {
    this.display.setTextMode(mode);
  }

  async start(): Promise<void> {
    await Promise.all([this.audio.resume(), this.openSaveStore(), this.display.prepare()]);
    this.controller.signal.throwIfAborted();
    this.applyMessageFont();
    this.applyScreenSettings();
    this.display.setMessageFilter(this.filterColor);
    this.startPlayTime();
    const [menu, entry] = (this.game.config.get('MENU_SCENE') ?? '"_titlemenu", 0').split(',');
    const canWarmCast = () => !this.skipping && !this.systemCallActive;
    this.vm = new SiglusVm(
      this.game.pack,
      {
        command: (command) =>
          command.name && !this.usesLegacyIncludes ? undefined : this.command(command),
        property: (path, value) => this.property(path, value),
        trace:
          this.trace || this.auditObserve
            ? (tag) => {
                if (
                  this.auditObserve &&
                  tag.tag === 'command' &&
                  tag.path.length > 0 &&
                  tag.path[0]! >= 0 &&
                  tag.path[0]! < 0x10000
                ) {
                  this.auditObserve.commands.add(this.normalizePathKey(tag.path));
                }
                this.trace?.(tag);
              }
            : undefined,
        resetStageForMenu: () => this.resetStageForMenu(),
        sceneEntered: (scene) => this.display.warmSceneCastAtlases(scene.strings, 0, canWarmCast),
        sceneStringUsed: (scene, index) => this.display.warmSceneCastAtlases(scene.strings, index, canWarmCast),
        yieldDelay: () => (this.systemOption('SLEEP_ONOFF') ? 16 : 0),
        message: (tag) => {
          this.beginMessage();
          if (tag.tag === 'name') {
            const name = this.namaeAliases.get(tag.value.toLowerCase()) ?? tag.value;
            this.display.name(this.expandNamae(name));
          } else {
            if (tag.readFlag !== undefined && tag.readFlag >= 0) {
              this.pageReadFlags.push({scene: tag.scene, flag: tag.readFlag});
              if (!this.skipUnread && !this.readFlags.get(tag.scene)?.has(tag.readFlag))
                this.readSkipEnabled = false;
            }
            return this.printMessage(tag.value);
          }
        },
      },
      this.controller.signal,
      {scene: menu!.split('"')[1] ?? '_titlemenu', entry: Number(entry ?? 0)},
      parseSiglusFlagCounts(this.game.config),
    );
    await this.loadCgTable();
    await this.vm.run(this.startScene);
  }

  private async callSystemScene(key: string): Promise<void> {
    const [scene, label] = this.game.config.get(key)?.split(',') ?? [];
    const name = scene?.split('"')[1];
    if (!name) throw new Error(`Missing Siglus ${key}`);
    await this.runSystemScene(name, label?.split('"')[1] ?? Number(label ?? 0));
  }

  // Pillar2 #905 (0x632ce0 bank 1, loader 0x69a560): keyboard SHORTCUT scan.
  // Count clamped to 0x100 by the loader (69a64a); KEY>c0xff entries are
  // skipped (ja at 632d59); COND 0 queries pressed (645a20 arg 0 at
  // 632d6c-632d75), COND 1 queries released/click (arg 2 at 632d88-632d92),
  // any other COND is skipped. SCENE forms (name / name,label / name,int)
  // are all resolved by callSystemScene's "scene",entry split.
  private keyboardShortcut(): string | undefined {
    if (this.shortcutDisabled) return undefined;
    const config = this.game.config;
    const count = Number(config.get('SHORTCUT.CNT') ?? 0);
    for (let index = 0; index < Math.min(count, 256); index++) {
      const prefix = `SHORTCUT.${String(index).padStart(3, '0')}`;
      const key = Number(config.get(`${prefix}.KEY`) ?? -1);
      if (!(key >= 0 && key <= 255)) continue;
      const condition = Number(config.get(`${prefix}.COND`) ?? 0);
      const scene = `${prefix}.SCENE`;
      if (
        (condition === 0 || condition === 1) &&
        config.has(scene) &&
        this.display.virtualKeyState(key, condition === 0 ? 1 : 5)
      )
        return scene;
    }
    return undefined;
  }

  private joypadShortcut(): string | undefined {
    if (this.shortcutDisabled) return undefined;
    const config = this.game.config;
    // 1.1.141.3 at 0x632e24 selects a press or a completed click by condition.
    const count = Number(config.get('JOYPAD.SHORTCUT.CNT') ?? 0);
    for (let index = 0; index < Math.min(count, 256); index++) {
      const prefix = `JOYPAD.SHORTCUT.${String(index).padStart(3, '0')}`;
      const button = Number(config.get(`${prefix}.KEY`) ?? -1);
      const condition = Number(config.get(`${prefix}.COND`) ?? 0);
      const scene = `${prefix}.SCENE`;
      if ((condition === 0 || condition === 1) && config.has(scene) &&
          this.joypad.state(button, condition === 0 ? 1 : 5)) return scene;
    }
    // The standard X-button release calls the configured scene at 0x634037.
    if (config.has('X_MENU_SCENE') && this.joypad.state(6, 5)) return 'X_MENU_SCENE';
  }

  private installFlickInput(): void {
    const {stage} = this.display;
    const {signal} = this.controller;
    type Sample = {x: number; y: number; time: number};
    let pointerId: number | undefined;
    let buttonIndex: number | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let previous: Sample | undefined;
    let latest: Sample | undefined;
    let position: {x: number; y: number} | undefined;
    let suppressClick = false;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
      pointerId = undefined;
      buttonIndex = undefined;
      previous = undefined;
      latest = undefined;
      position = undefined;
    };
    const sample = () => {
      if (!position) return;
      previous = latest;
      latest = {...position, time: performance.now()};
    };
    stage.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
      stop();
      pointerId = event.pointerId;
      buttonIndex = event.button === 0 ? 0 : 1;
      this.pointerFlicks[buttonIndex] = undefined;
      position = {x: event.clientX, y: event.clientY};
      sample();
      timer = setInterval(sample, 10);
    }, {signal});
    stage.addEventListener('pointermove', (event) => {
      if (event.pointerId === pointerId) position = {x: event.clientX, y: event.clientY};
    }, {signal});
    stage.addEventListener('pointercancel', stop, {signal});
    stage.addEventListener('pointerleave', stop, {signal});
    stage.addEventListener('pointerup', (event) => {
      if (event.pointerId !== pointerId || buttonIndex === undefined) return;
      const origin = previous ?? latest;
      // Native 0x6c0770 measures physical pointer deltas against screen DC DPI
      // (LOGPIXELSX/Y). Browser clientX/Y are in 96-DPI CSS pixels, so scale
      // both deltas and DPI by devicePixelRatio to match physical px/s and
      // keep mm/s invariant across HiDPI/Retina displays.
      const view = stage.ownerDocument.defaultView;
      const ratio = view && Number.isFinite(view.devicePixelRatio) && view.devicePixelRatio > 0
        ? view.devicePixelRatio
        : 1;
      const measurement = origin && measureSiglusFlick(
        (event.clientX - origin.x) * ratio,
        (event.clientY - origin.y) * ratio,
        performance.now() - origin.time,
        96 * ratio,
        96 * ratio,
      );
      this.pointerFlicks[buttonIndex] = measurement;
      this.pointerFlickPending[buttonIndex] = (measurement?.millimetresPerSecond ?? 0) >= 180;
      const scene = buttonIndex === 0 && measurement && siglusFlickScene(this.game.config, measurement);
      stop();
      if (!scene || !this.waitingForPage || !this.wait || !this.systemMenuEnabled ||
          this.systemCallActive || this.userMessageHidden ||
          (event.target as Element).closest('button, input, textarea') ||
          stage.ownerDocument.getSelection()?.isCollapsed === false) return;
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      this.pendingSystemShortcut = scene;
      this.wait(7);
    }, {signal});
    stage.addEventListener('click', (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.stopImmediatePropagation();
      event.preventDefault();
    }, {capture: true, signal});
    signal.addEventListener('abort', stop, {once: true});
  }

  private async runSystemScene(
    scene: string,
    entry: number | string,
    parameters: Argument[] = [],
  ): Promise<void> {
    const outermost = this.systemCallDepth === 0;
    const previous = [
      this.timeStopped,
      this.systemSkipDisabled,
      this.messageHidden,
      this.quakeStopped,
    ] as const;
    const savedCursor = outermost ? this.display.stage.style.cursor : undefined;
    this.systemCallDepth++;
    if (outermost) {
      this.systemFrontObjects = new Map();
      this.inputSampled = false;
      this.display.setSystemInput(true);
      // Native 0x621ec0: mouse cursor is always visible while EXCALL is active.
      this.display.stage.style.cursor = '';
    }
    try {
      await this.vm.callScene(scene, entry, parameters);
    } finally {
      this.systemCallDepth--;
      if (outermost) {
        this.systemFrontObjects = undefined;
        this.systemFrontObjectsDirty = false;
        this.display.clearSystemFrontObjects();
        for (const [key, action] of [...this.frameActions])
          if (action.modalFront) {
            this.frameActions.delete(key);
            this.frameActionCounters.delete(key);
          }
        await this.releaseSystemObjects();
        this.display.clearEdits();
        this.display.setSystemInput(false);
        this.display.stage.style.cursor = savedCursor ?? '';
      }
      [this.timeStopped, this.systemSkipDisabled, this.messageHidden, this.quakeStopped] = previous;
      this.display.setScenePaused(this.timeStopped);
      this.display.setMessageDisplayed(!this.messageHidden && !this.userMessageHidden);
    }
    if (outermost) {
      const selected = this.selectedSave;
      this.selectedSave = undefined;
      if (selected) this.loadSave(selected);
      if (this.objectsDirty && !this.timeStopped) await this.renderObjects();
    } else if (this.selectedSave) {
      this.vm.returnFromHostScene();
    }
  }

  private systemOption(option: SystemOption): boolean {
    // 1.1.141.3 0x699d00 & 0x6198b0: Gameexe.dat uses dot-form CONFIG.<NAME>.ONOFF.
    const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
    return (
      this.options.get(option) ??
      (this.game.config.get(configKey) ?? this.game.config.get('CONFIG.' + option)) === '1'
    );
  }

  private setSystemOption(option: SystemOption, value?: boolean): void {
    if (value === undefined) this.options.delete(option);
    else this.options.set(option, value);
    this.persistOptions();
  }

  private startPlayTime(): number {
    if (this.playTimeStartedAt === undefined) {
      const stored = globalThis.localStorage?.getItem(this.game.saveKey + ':play-time');
      this.playTimeBase = stored && /^-?\d{1,19}$/.test(stored) ? BigInt.asIntN(64, BigInt(stored)) : 0n;
      this.playTimeStartedAt = Math.trunc(performance.now());
    }
    return this.playTimeStartedAt;
  }

  private totalPlayTime(): bigint {
    const startedAt = this.startPlayTime();
    return BigInt.asIntN(64, this.playTimeBase + BigInt(Math.trunc(performance.now()) - startedAt));
  }

  private persistPlayTime(): void {
    if (this.playTimeStartedAt === undefined) return;
    try {
      globalThis.localStorage?.setItem(this.game.saveKey + ':play-time', this.totalPlayTime().toString());
    } catch (error) {
      console.warn('Could not save Siglus play time', error);
    }
  }

  private persistOptions(): void {
    localStorage.setItem(
      this.game.saveKey + ':options',
      JSON.stringify({
        ...Object.fromEntries(this.options),
        globalExtraSwitches: Object.fromEntries(this.globalExtraSwitches),
        font: this.messageFont.name,
        fontBold: this.messageFont.bold,
        fontShadow: this.messageFont.shadow,
        fontShowProportional: this.messageFont.showProportional,
        fullscreen: this.screenSettings.fullscreen,
        screen: this.screenSettings,
        moviePlayer: this.moviePlayer,
        playback: this.playback,
        joypad: this.joypad.settings,
        filter: this.filterColor,
        voiceSpeedSwitches: this.voiceSpeedSwitches,
        voiceSpeedRate: this.voiceSpeedRate,
      }),
    );
  }

  private setPlaybackOption<K extends keyof PlaybackSettings>(
    key: K,
    value: PlaybackSettings[K],
  ): void {
    if (this.playback[key] === value) return;
    this.playback[key] = value;
    this.persistOptions();
  }

  private applyVoiceDuck(): void {
    this.audio.setVoiceDuck(this.playback.voiceDuckEnabled ? this.playback.voiceDuckLevel : 255);
  }

  private applyMessageFont(): void {
    const {name, bold, shadow} = this.storyFont();
    this.display.setMessageFont(name, bold, shadow);
  }

  private resolveFont(overrides?: ScriptFontOverride): SiglusFontSettings {
    if (!overrides) return this.messageFont;
    const {name, bold = -1, shadow = -1} = overrides;
    return {
      ...this.messageFont,
      name: name || this.messageFont.name,
      bold: bold >= 0 ? Boolean(bold) : this.messageFont.bold,
      shadow: shadow >= 0 ? shadow : this.messageFont.shadow,
    };
  }

  private storyFont(): SiglusFontSettings {
    return this.resolveFont(this.scriptFont);
  }

  private applyScreenSettings(): void {
    this.windowDisplay.setPresentation(this.screenSettings);
    if (this.windowDisplay.isExpanded !== this.screenSettings.fullscreen)
      this.windowDisplay.setFullscreen(this.screenSettings.fullscreen);
  }

  private counter<K>(
    counters: Map<K, RealCounter>,
    id: K,
    member: number,
    args: SiglusCommand['args'],
  ): Value | undefined {
    const counter = counters.get(id);
    const now = performance.now();
    const elapsed = counter ? (counter.pausedAt ?? now) - counter.start : 0;
    switch (member) {
      case 0: {
        // set (1.1.141.3 0x5c9290..0x5c9306): in frame_mode (+0xa2 != 0), preserves range and inverse-maps value to elapsed.
        const val = Number(args[0] ?? 0) | 0;
        if (counter?.range) {
          const {from, range} = counter;
          let nextElapsed = 0;
          if (range.to !== from) {
            // Native 0x5c9290: duration*(val-from) wraps int32 (imul at
            // 0x5c92cc) before signed idiv (0x5c92d0) — replicate the wrap.
            const raw = Math.trunc(Math.imul(range.duration, val - from) / (range.to - from));
            const maxElapsed = range.loop ? range.duration - 1 : range.duration;
            nextElapsed = Math.max(0, Math.min(maxElapsed, raw));
          }
          const refTime = counter.pausedAt ?? now;
          counters.set(id, {
            ...counter,
            start: refTime - nextElapsed,
          });
        } else {
          counters.set(id, {
            start: now,
            from: val,
            ...(!counter || counter.pausedAt !== undefined ? {pausedAt: now} : {}),
          });
        }
        return 0;
      }
      case 1: {
        // get
        return this.counterValue(counter, elapsed);
      }
      case 7: {
        // 1.1.141.3 0x560090 case 7 (check_value): returns 1 iff current counter value >= target.
        const target = Number(args[0] ?? 0) | 0;
        return Number(this.counterValue(counter, elapsed) >= target);
      }
      case 2: // reset
        counters.delete(id);
        return 0;
      case 3: // start
      case 9: // start_real
        counters.set(id, {start: now, from: 0});
        return 0;
      case 4: // 1.1.102.1 0x533b7b pauses the counter without resetting its value.
        if (counter) counter.pausedAt ??= now;
        return 0;
      case 5: // 1.1.102.1 0x533b8c resumes the counter at its retained value.
        if (!counter) counters.set(id, {start: now, from: 0});
        else if (counter.pausedAt !== undefined) {
          counter.start += now - counter.pausedAt;
          delete counter.pausedAt;
        }
        return 0;
      case 10: // start_frame (1.1.141.3 0x560090 case 10)
      case 11: // start_frame_real
        counters.set(id, {
          start: now,
          from: Number(args[0] ?? 0) | 0,
          range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},
        });
        return 0;
      case 12: // start_frame_loop (1.1.141.3 0x560090 case 12)
      case 13: // start_frame_loop_real
        counters.set(id, {
          start: now,
          from: Number(args[0] ?? 0) | 0,
          // Duration stored raw int32 (0x5601f5..0x560201): get leaf 0x5c91e0
          // returns `to` for duration <= 0 before any loop handling.
          range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0, loop: true},
        });
        return 0;
      case 14: // check_active
        return Number(
          Boolean(counter && counter.pausedAt === undefined &&
            (!counter.range || counter.range.loop || elapsed < counter.range.duration)),
        );
    }
  }

  private counterCount(): number {
    // Native 1.1.141.3 0x696431 (preset 16) & 0x69d627..0x69d659 (#COUNTER . CNT = %d,
    // validator 0x6a2d80 [0, 256]; invalid/OOB retains preset 16).
    const raw = this.game?.config?.get('COUNTER.CNT');
    const parsed = configIntPrefix(raw, 16);
    return parsed >= 0 && parsed <= 256 ? parsed : 16;
  }

  private editboxCount(): number {
    // Native 1.1.141.3 0x697e8c (preset 4) & 0x6a1035..0x6a106e (#EDITBOX . CNT = %d,
    // validator 0x6a2d80 [0, 256]; invalid/OOB retains preset 4).
    const raw = this.game?.config?.get('EDITBOX.CNT');
    const parsed = configIntPrefix(raw, 4);
    return parsed >= 0 && parsed <= 256 ? parsed : 4;
  }

  private defaultFlagCount(key: 'FLAG.CNT' | 'GLOBAL_FLAG.CNT' = 'FLAG.CNT'): number {
    // Native 1.1.141.3 0x6963e0/0x6963f0 (preset 1000) & 0x69d47c..0x69d498 ([0, 10000]).
    const raw = this.game?.config?.get(key);
    const parsed = configIntPrefix(raw, 1000);
    return parsed >= 0 && parsed <= 10000 ? parsed : 1000;
  }

  private excallFlagCount(): number {
    return this.excallFlagSize ?? this.defaultFlagCount('FLAG.CNT');
  }

  private counterValue(counter: RealCounter | undefined, elapsed: number): number {
    if (!counter) return 0;
    const {from, range} = counter;
    if (!range) return (from + Math.trunc(elapsed)) | 0;
    // Native get leaf 0x5c91e0: frame-mode duration <= 0 returns `to`
    // (signed jg at 0x5c91f5) BEFORE the loop/turn byte test at 0x5c9220;
    // check_value case 7 takes the same jle shortcut (0x5602fc -> 0x5603a6).
    if (range.duration <= 0) return range.to | 0;
    // Native 0x5c91e0 loads the elapsed field as int32 (movd + cvtdq2pd at
    // 0x5c9213/0x5c9227): range math sees whole milliseconds only. Truncate
    // the float caller elapsed so loop-remainder and clamp paths match
    // (e.g. 1096.7ms loop from=0,to=3,dur=10: native q=328, 328%3=1).
    const e = Math.trunc(elapsed);
    if (range.loop) {
      const duration = range.duration;
      const pos = ((e % duration) + duration) % duration;
      return (from + Math.trunc(((range.to - from) * pos) / duration)) | 0;
    }
    if (e >= range.duration) return range.to | 0;
    return (from + Math.trunc(((range.to - from) * e) / range.duration)) | 0;
  }

  private async releaseSystemObjects(): Promise<void> {
    // Native free leaf 0x5cb710 first ends every EXCALL frame_action with
    // its end callback (helper 0x5cb590: global, channels, then stage
    // objects children-first) before clearing any container. Always finish
    // clearing EXCALL containers even if an end callback aborts or unwinds.
    try {
      for (const [key, action] of [...this.frameActions]) {
        if (action.path[0] === 65) await this.runFrameActionEnd(key, action);
      }
    } finally {
      for (const [key, action] of [...this.frameActions]) {
        if (action.path[0] === 65) {
          this.frameActions.delete(key);
          this.frameActionCounters.delete(key);
        }
      }
      this.excallAllocated = false;
      this.systemObjects = undefined;
      this.systemBackObjects = undefined;
      this.systemFrontObjects = undefined;
      this.systemFrontObjectsDirty = false;
      this.systemObjectsDirty = false;
      this.systemObjectMoves = undefined;
      this.excallFlags.clear();
      this.excallFlagSize = undefined;
      this.systemCounters.clear();
      this.systemFont = undefined;
      this.excallJoypadModeOverride = -1;
      for (const group of [...this.activeGroups]) {
        if (group >= 100_000) {
          this.activeGroups.delete(group);
          this.cancelGroups.delete(group);
          this.groupCancelSe.delete(group);
          this.decisions.delete(group);
        }
      }
      for (const map of [this.groupCancelSe, this.decisions, this.lastGroupResults, this.lastGroupActions, this.groupHitNos ??= new Map(), this.groupPushedNos ??= new Map()]) {
        for (const group of [...map.keys()]) {
          if (group >= 100_000) map.delete(group);
        }
      }
      for (const group of [...this.backButtonGroups.keys()]) {
        if (group >= 100_000) this.backButtonGroups.delete(group);
      }
      for (const key of [...this.groupProps.keys()]) {
        if (key.startsWith('65.')) this.groupProps.delete(key);
      }
      this.worldsByPage?.delete(651);
      this.worldsByPage?.delete(652);
      for (const key of [...(this.stageEffects?.keys() ?? [])]) {
        if (key.startsWith('65.')) this.stageEffects.delete(key);
      }
      this.display.clearSystemObjects();
      this.display.syncObjectButtonGroups(this.activeGroups);
      this.releaseUnusedObjectMovies();
    }
  }

  private objectAddress(
    path: readonly number[],
  ): {
    page: Map<number, DrawObject>;
    index: number;
    parent?: DrawObject;
    missingParent?: boolean;
  } | undefined {
    let page: Map<number, DrawObject>;
    let index: number;
    if (path[0] === 65 && (path[1] === 1 || path[1] === 2) && path[2] === 2) {
      if (!this.excallAllocated && !this.systemCallActive && !this.systemObjects) return;
      if (path[1] === 1) page = this.systemObjects ??= new Map();
      else page = this.systemBackObjects ??= new Map();
      index = 3;
    } else if (
      (path[0] === 37 || path[0] === 38) &&
      path[1] === 5 &&
      path[2] === -1 &&
      path[4] === 0
    ) {
      // Native stage member 5 is btnselitem_list (+0x4cc, receiver
      // 0x5556e0; error string tagged "(btnselitem)" at 0xa50e6c) —
      // separate from world_list (member 8, +0x6d4). Element 0 delegates
      // to the object receiver on item+0xa0 (0x55576d).
      const item = this.btnSelItemsByPage?.get(path[0])?.[path[3]!];
      if (!item) return {page: new Map(), index: 5, missingParent: true};
      page = (item.objects ??= new Map());
      index = 5;
    } else if ((path[0] === 37 || path[0] === 38) && path[1] === 2) {
      page =
        path[0] === 37
          ? this.objects[1]!
          : (this.modalFrontObjects ?? this.objects[0]!);
      index = 2;
    } else if (
      path[0] === 38 &&
      path[1] === 3 &&
      path[2] === -1 &&
      (path[4] === 30 || path[4] === 53)
    ) {
      const window = path[3]!;
      const windows = path[4] === 30 ? this.messageObjects : this.messageFaces;
      page = windows.get(window) ?? new Map();
      windows.set(window, page);
      index = 5;
    } else return;
    let parent: DrawObject | undefined;
    while (path[index] === -1 && path[index + 2] === 93) {
      const id = path[index + 1]!;
      parent = page.get(id);
      if (!parent && path[index + 3] === 4 && path.length === index + 4) {
        parent = emptyDrawObject();
        page.set(id, parent);
      }
      if (!parent) return {page, index, missingParent: true};
      page = parent.children ??= new Map();
      index += 3;
    }
    return {page, index, parent};
  }

  private markObjectsDirty([root, member]: readonly number[], moved?: DrawObject): void {
    if (root === 38 && member === 3) this.messageObjectsDirty = true;
    else if (root === 38 && this.modalFrontObjects)
      this.systemFrontObjectsDirty = true;
    else if (root === 38) {
      if (!moved) this.objectMoves = undefined;
      else if (!this.objectsDirty) this.objectMoves = new Set([moved]);
      else this.objectMoves?.add(moved);
      this.objectsDirty = true;
    }
    if (root === 65 && member === 1) {
      if (!moved) this.systemObjectMoves = undefined;
      else if (!this.systemObjectsDirty) this.systemObjectMoves = new Set([moved]);
      else this.systemObjectMoves?.add(moved);
      this.systemObjectsDirty = true;
    }
  }

  private invalidateMainObjects(): void {
    this.objectMoves = undefined;
    this.objectsDirty = true;
  }

  private get modalFrontObjects(): Map<number, DrawObject> | undefined {
    if (!this.excallAllocated && this.mainFrameActionDepth !== this.systemCallDepth)
      return this.systemFrontObjects;
  }

  private messageButtonList(path: readonly number[]): number[] | undefined {
    const [root, windows, windowArray, window, buttons, buttonArray, button, axis] = path;
    if (
      root !== 38 ||
      windows !== 3 ||
      windowArray !== -1 ||
      buttons !== 32 ||
      buttonArray !== -1 ||
      (axis !== 54 && axis !== 63)
    )
      return;
    const key = `${window}.${button}.${axis}`;
    let list = this.messageButtonOffsets.get(key);
    if (!list) this.messageButtonOffsets.set(key, (list = []));
    return list;
  }

  private updateMessageButton(
    path: readonly number[],
    list: readonly number[],
    timing?: KeyframeAnimationOptions,
  ): void {
    this.display.offsetMessageButton(
      path[3]!,
      path[6]!,
      path[7] === 54 ? 'x' : 'y',
      list.reduce((sum, value) => sum + value, 0),
      timing,
      'rep',
    );
  }

  private object(path: readonly number[]): DrawObject | undefined {
    const address = this.objectAddress(path);
    if (!address || address.missingParent) return undefined;
    return address.page.get(path[address.index + 1]!);
  }

  private property(path: number[], value?: Value): Value | undefined {
    const root = path[0];
    if (this.auditObserve && root !== undefined && root >= 0 && root < 0x10000) {
      this.auditObserve.properties.add(this.normalizePathKey(path));
    }
    // Call locals, story integers/strings and modern includes are owned by the VM.
    if (
      root === undefined ||
      root === 83 ||
      (root >= 25 && root <= 30) ||
      root === 34 || root === 35 ||
      (root >= 0x10000 && !this.usesLegacyIncludes)
    ) return undefined;
    path = this.stagePath(path);
    const page = path[0];
    const list = path[1];
    const array = path[2];
    if (page === 108 && list !== undefined && path.length === 2) {
      if (value !== undefined) this.namaeValues.set(2000 + list, String(value));
      return this.namaeValues.get(2000 + list) ?? '';
    }
    // Native strlists 106 (％) / 107 (＊): 702 pre-sized entries; bound leaf
    // 0x5610b0 signed (idx<0 or idx>=count -> get '' / set skipped).
    if ((page === 106 || page === 107) && path.length === 2) {
      const key = this.namaeKey(page, list!);
      if (value !== undefined) this.namaeValues.set(key, String(value));
      return this.namaeValues.get(key) ?? '';
    }
    if ((page === 106 || page === 107) && list === -1 && path.length === 3) {
      const idx = path[2]!;
      if (idx < 0 || idx >= 702) return '';
      const key = this.namaeKey(page, idx);
      if (value !== undefined) this.namaeValues.set(key, String(value));
      return this.namaeValues.get(key) ?? '';
    }
    // Native intlist bit views (dispatcher 0x55d587: members 3/4/5/7/6 ->
    // widths 1/2/4/8/16): logical element i packs into dword (i*w)>>5 at
    // shift (i*w)&31 (get leaf 0x5d2ea0: word idx>>5, sar, and mask).
    if (page === 78 && list === 0 && path.length === 5 && path[3] === -1) {
      const bw = ({3: 1, 4: 2, 5: 4, 6: 16, 7: 8} as Record<number, number>)[array!];
      if (bw !== undefined) {
        const idx = path[4]!;
        // Native bit leaves form bitPos=idx*bw in int32 and test its sign
        // (0x5d2893 `js`); the multiply wraps (Pillar2 #390-#394).
        const bitPos = Math.imul(idx, bw);
        if (bitPos < 0) return 0;
        const word = bitPos >> 5;
        if (word >= this.cgFlagCount()) return 0;
        const shift = bitPos & 31;
        const mask = (1 << bw) - 1;
        if (value !== undefined) {
          const cur = this.cgFlags.get(word) ?? 0;
          this.cgFlags.set(word, ((cur & ~(mask << shift)) | ((Number(value) << shift) & (mask << shift))) | 0);
          localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
        }
        return ((this.cgFlags.get(word) ?? 0) >> shift) & mask;
      }
    }
    // Native cgtable member 0 delegates to the intlist dispatcher on the
    // embedded flag vector (0x55f7d2 lea ecx,[esi+0x38] -> 0x55d3d0):
    // [78,0,-1,idx] is the raw flag element (bound leaf 0x560da0).
    if (page === 78 && list === 0 && array === -1 && path.length === 4) {
      const idx = path[3]!;
      if (idx < 0 || idx >= this.cgFlagCount()) return 0;
      if (value !== undefined) {
        this.cgFlags.set(idx, Number(value) | 0);
        localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
      }
      return this.cgFlags.get(idx) ?? 0;
    }
    // Stage worlds (member 8 -> receiver 0x56e560; also excall.back/front via 0x54d195..0x54d1f7 -> 0x566580):
    // raw dwords 0..8, +0x234 (13), clamped byte +0x238 (17), intevent chans 18..26 and bool fields 28..31 (+0x250..).
    const isMainWorldProp = (page === 37 || page === 38) && list === 8 && array === -1 && path.length === 5;
    const isExcallWorldProp =
      page === 65 && (list === 1 || list === 2) && path[2] === 8 && path[3] === -1 && path.length === 6;
    if (isMainWorldProp || isExcallWorldProp) {
      const worldPage = isExcallWorldProp ? 650 + list! : page;
      const worldIndex = isExcallWorldProp ? path[4]! : path[3]!;
      const sub = isExcallWorldProp ? path[5]! : path[4]!;
      const world = this.worldsByPage?.get(worldPage)?.[worldIndex];
      if (!world) return 0;
      if (sub >= 0 && sub <= 8) {
        if (value !== undefined) world.values[sub] = Number(value) | 0;
        return this.evalWorldValue(world, sub);
      }
      if (sub === 13) {
        if (value !== undefined) world.extra234 = Number(value) | 0;
        return world.extra234;
      }
      if (sub === 14) return world.id0;
      if (sub === 17) {
        if (value !== undefined) {
          const v = Number(value) | 0;
          world.extra238 = v < 0 ? 0 : v > 255 ? 255 : v;
        }
        return world.extra238;
      }
      if (sub >= 18 && sub <= 26) {
        if (value !== undefined) world.values[sub - 18] = Number(value) | 0;
        return this.evalWorldValue(world, sub - 18);
      }
      if (sub >= 28 && sub <= 31) {
        if (value !== undefined) world.flags[sub - 28] = Number(value) !== 0;
        return Number(world.flags[sub - 28]!);
      }
      return 0;
    }
    // global.mask[].x (4) / .y (5) (0x55be20)
    if (
      page === 135 &&
      list === -1 &&
      path.length === 4 &&
      (path[3] === 4 || path[3] === 5)
    ) {
      const slot = path[2]!;
      if (slot < 0 || slot >= this.maskCnt()) return 0;
      const axis = path[3] === 4 ? 'x' : 'y';
      if (value !== undefined) {
        this.display.setObjectMaskOffset(slot, axis, Number(value) | 0);
        this.invalidateMainObjects();
      }
      return this.display.getObjectMaskOffset(slot, axis);
    }
    if (page === 65 && list === 7 && array === -1 && path.length === 4) {
      // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 -> 0x560da0: excall.f bounded to [0, excallFlagCount()).
      const slot = path[3]! | 0;
      const limit = typeof this.excallFlagCount === 'function' ? this.excallFlagCount() : 1000;
      if (slot < 0 || slot >= limit) return 0;
      if (value !== undefined) this.excallFlags.set(slot, Number(value) | 0);
      return this.excallFlags.get(slot) ?? 0;
    }
    if (
      page === 65 &&
      list === 7 &&
      array !== undefined &&
      INTLIST_BIT_WIDTH[array] &&
      path[3] === -1 &&
      path.length === 5
    ) {
      // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 (0x55d587..0x55d629): excall.f bit views.
      const width = INTLIST_BIT_WIDTH[array]!;
      const idx = path[4]! | 0;
      // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
      // (Pillar2 #390-#394).
      const bitPos = Math.imul(idx, width);
      if (bitPos < 0) return 0;
      const wordIdx = bitPos >> 5;
      const limit = typeof this.excallFlagCount === 'function' ? this.excallFlagCount() : 1000;
      if (wordIdx >= limit) return 0;
      const mask = (1 << width) - 1;
      const shift = bitPos & 31;
      if (value !== undefined) {
        const cur = this.excallFlags.get(wordIdx) ?? 0;
        const next = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
        this.excallFlags.set(wordIdx, next);
      }
      return ((this.excallFlags.get(wordIdx) ?? 0) >>> shift) & mask;
    }
    if (page === 32 && list !== undefined && INTLIST_BIT_WIDTH[list] && array === -1 && path[3] !== undefined) {
      // 1.1.141.3 0x55d587..0x55d629: G.bit/bit2/bit4/bit16(6)/bit8(7) views alias galleryFlags.
      const width = INTLIST_BIT_WIDTH[list]!;
      const mask = (1 << width) - 1;
      const idx = path[3];
      // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
      // (Pillar2 #390-#394).
      const bitPos = Math.imul(idx, width);
      if (bitPos < 0) return 0;
      const wordIdx = bitPos >> 5;
      // Bound leaf 0x560da0: wordIdx >= GLOBAL_FLAG.CNT word count -> 0/no-op.
      if (wordIdx >= this.globalFlagCount) return 0;
      const shift = bitPos & 31;
      if (value !== undefined) {
        const cur = this.galleryFlags.get(wordIdx) ?? 0;
        const next = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
        if (next !== cur) {
          this.galleryFlags.set(wordIdx, next);
          this.persistGalleryFlags();
        }
      }
      return ((this.galleryFlags.get(wordIdx) ?? 0) >>> shift) & mask;
    }
    if (page === 32 && list === -1 && array !== undefined && path.length === 3) {
      // Both G[] and the G bit view address the same list (1.1.141.3 at 0x54fe1f).
      // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op.
      if (array < 0 || array >= this.globalFlagCount) return 0;
      if (value !== undefined && this.galleryFlags.get(array) !== (Number(value) | 0)) {
        this.galleryFlags.set(array, Number(value) | 0);
        this.persistGalleryFlags();
      }
      return this.galleryFlags.get(array) ?? 0;
    }
    if (page === 31 && list !== undefined && INTLIST_BIT_WIDTH[list] && array === -1 && path[3] !== undefined) {
      // 1.1.141.3 0x55d587..0x55d629: Z.bit/bit2/bit4/bit16(6)/bit8(7) views alias this.system.
      const width = INTLIST_BIT_WIDTH[list]!;
      const mask = (1 << width) - 1;
      const idx = path[3];
      // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
      // (Pillar2 #390-#394).
      const bitPos = Math.imul(idx, width);
      if (bitPos < 0) return 0;
      const wordIdx = bitPos >> 5;
      // Bound leaf 0x560da0: wordIdx >= GLOBAL_FLAG.CNT word count -> 0/no-op.
      if (wordIdx >= this.globalFlagCount) return 0;
      const shift = bitPos & 31;
      const previous = this.system.get(wordIdx) ?? 0;
      if (value !== undefined) {
        const next = (previous & ~(mask << shift)) | ((Number(value) & mask) << shift);
        this.property([31, -1, wordIdx], next);
      }
      return ((this.system.get(wordIdx) ?? 0) >>> shift) & mask;
    }
    if (page === 31 && list === -1 && array !== undefined) {
      // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op.
      if (path.length === 3 && (array < 0 || array >= this.globalFlagCount)) return 0;
      if (value !== undefined && this.system.get(array) !== (Number(value) | 0)) {
        this.system.set(array, Number(value) | 0);
        localStorage.setItem(this.game.saveKey + ':system', JSON.stringify([...this.system]));
      }
      return this.system.get(array) ?? 0;
    }
    if (this.usesLegacyIncludes && page !== undefined && page >>> 24 === 127) {
      const name = this.game.pack.propertyNames[page & 0xffff];
      if (name && /^\$pos_(fl|l|hl|nl|c|nr|hr|r|fr|m)$/.test(name)) {
        if (value !== undefined) this.castAnchors.set(name, value);
        return this.castAnchors.get(name) ?? 0;
      }
      if (
        name &&
        /^\$(bg_(?:name|name_prev|wipe|set_ready|type|file_exist)|bs_(?:name|name_info|dress_info|wipe_set|exist_decide|size_info|posx_next|posy_next|cha_num)|cha_dress|chara_layer_next)$/.test(
          name,
        )
      ) {
        const key = [name, ...path.slice(1)].join('.');
        if (value !== undefined) this.stageProperties.set(key, value);
        return this.stageProperties.get(key) ?? (name.includes('name') ? '' : 0);
      }
    }
    // 1.1.102.1 MWND member 32 uses object properties (0x528e74 -> 0x52d600).
    // The entries expose the object's display flag, image pattern, and position.
    if (
      path.length === 8 &&
      path[0] === 38 &&
      path[1] === 3 &&
      path[2] === -1 &&
      path[4] === 32 &&
      path[5] === -1 &&
      (path[7] === 0 || path[7] === 1 || path[7] === 3 || path[7] === 4)
    ) {
      return this.display.setMessageButtonProperty(
        path[3]!,
        path[6]!,
        path[7],
        value !== undefined ? Number(value) : undefined,
      );
    }
    if (path.length === 10 && path[8] === -1) {
      const offsets = this.messageButtonList(path);
      if (offsets) {
        const index = path[9]!;
        if (value !== undefined && index >= 0 && index < offsets.length) {
          offsets[index] = Number(value);
          this.updateMessageButton(path, offsets);
        }
        return offsets[index] ?? 0;
      }
    }
    if (
      ((path[0] === 37 || path[0] === 38) && path[1] === 4 && path[2] === -1 && path.length === 5) ||
      (path[0] === 70 && path[1] === 31 && path[2] === -1 && path.length === 5)
    ) {
      return this.effectProperty(`${path[0]}.${path[3]}`, path[4]!, value);
    }
    if (
      path[0] === 65 &&
      (path[1] === 1 || path[1] === 2) &&
      path[2] === 4 &&
      path[3] === -1 &&
      path.length === 6
    ) {
      return this.effectProperty(`65.${path[1]}.${path[4]}`, path[5]!, value);
    }
    if (path[0] === 70 && path.length === 2) {
      // 1.1.141.3 0x54d970 (screen): direct screen props alias screen.effect[0] ([screen+0x144]).
      const mappedProp = SCREEN_PROP_TO_EFFECT[path[1]!];
      if (mappedProp !== undefined) return this.effectProperty('70.0', mappedProp, value);
    }
    // objbtngroup properties (0x562970): 8=order, 13=layer (e.g. excall[i].front.objbtngroup[g].order/layer)
    if (
      (path[0] === 65 && path[1] === -1 && path[3] === 1 && path[4] === 6 && path[5] === -1 && path.length === 8) ||
      (path[0] === 65 && (path[1] === 1 || path[1] === 2) && path[2] === 6 && path[3] === -1 && path.length === 6) ||
      ((path[0] === 37 || path[0] === 38) && path[1] === 6 && path[2] === -1 && path.length === 5)
    ) {
      const key = path.join('.');
      if (value !== undefined) this.groupProps.set(key, Number(value) | 0);
      return this.groupProps.get(key) ?? 0;
    }
    const address = this.objectAddress(path);
    if (address?.missingParent) return value === undefined ? 0 : value;
    if (!address || path[address.index] !== -1) {
      if (this.isBuiltinPropertyRoot(page)) this.recordUnhandled(this.unhandledProperties, path);
      return;
    }
    const property = path[address.index + 2];
    const id = path[address.index + 1]!;
    let object = address.page.get(id);
    if (!object) {
      if (value === undefined) return 0;
      object = emptyDrawObject();
      address.page.set(id, object);
    }
    if (property === 0) {
      if (value !== undefined && object.visible !== Boolean(value)) {
        object.visible = Boolean(value);
        this.markObjectsDirty(path);
      }
      return Number(object.visible);
    }
    if (property === 56) {
      if (value !== undefined) object.wipeCopy = Boolean(value);
      return Number(Boolean(object.wipeCopy));
    }
    if (property === 92) {
      // object.wipe_erase (+0x1b4, 0x5594b6)
      if (value !== undefined) object.wipeErase = Boolean(value);
      return Number(Boolean(object.wipeErase));
    }
    if (property === 139) {
      // object.click_disable (+0x1b8, 0x5594ef)
      if (value !== undefined) {
        const next = Boolean(value);
        if (Boolean(object.clickDisable) !== next) {
          object.clickDisable = next;
          this.markObjectsDirty(path);
        }
      }
      return Number(Boolean(object.clickDisable));
    }
    if (property === 44) {
      // object.world (+0x3a4, default -1, 0x559596)
      if (value !== undefined && object.world !== (Number(value) | 0)) {
        object.world = Number(value) | 0;
        this.markObjectsDirty(path);
      }
      return object.world ?? -1;
    }
    if (property === 5) {
      // object.z (+0x408, 0x55969a)
      if (value !== undefined) object.z = Number(value) | 0;
      return object.z ?? 0;
    }
    if (property === 8) {
      // object.center_z (+0x48c, 0x5597f5)
      if (value !== undefined) object.centerZ = Number(value) | 0;
      return object.centerZ ?? 0;
    }
    if (property === 11) {
      // object.center_rep_z (+0x510, 0x5598f3)
      if (value !== undefined) object.centerRepZ = Number(value) | 0;
      return object.centerRepZ ?? 0;
    }
    if (property === 14) {
      // object.scale_z (+0x594, default 1000, 0x5599f1)
      if (value !== undefined) object.scaleZ = Number(value) | 0;
      return object.scaleZ ?? 1000;
    }
    if (property === 144) {
      // object.fog_use (+0x9c4, 0x55a25e)
      if (value !== undefined) object.fogUse = Boolean(value);
      return Number(Boolean(object.fogUse));
    }
    if (property === 146) {
      // object.culling (+0x9c8, 0x55a14a)
      if (value !== undefined) object.culling = Boolean(value);
      return Number(Boolean(object.culling));
    }
    if (property === 147) {
      // object.alpha_test (+0x9cc, default 1, 0x55a183)
      if (value !== undefined) object.alphaTest3d = Boolean(value);
      return Number(object.alphaTest3d ?? true);
    }
    if (property === 148) {
      // object.alpha_blend (+0x9d0, default 1, 0x55a1bc)
      if (value !== undefined) object.alphaBlend3d = Boolean(value);
      return Number(object.alphaBlend3d ?? true);
    }
    if (property === 168) {
      // object.light_no (+0x9c0, default -1, 0x55a22a)
      if (value !== undefined) object.lightNo = Number(value) | 0;
      return object.lightNo ?? -1;
    }
    if (property === 186) {
      // object.emote_rep_x (+0x294, default -1, 0x55c83e)
      if (value !== undefined) object.emoteRepX = Number(value) | 0;
      return object.emoteRepX ?? -1;
    }
    if (property === 187) {
      // object.emote_rep_y (+0x298, default 0, 0x55c872)
      if (value !== undefined) object.emoteRepY = Number(value) | 0;
      return object.emoteRepY ?? 0;
    }
    if (property === 145) {
      // Native 1.1.141.3 0x55a0e2: object.mask stores raw int32 slot index.
      const next = Number(value) | 0;
      if (value !== undefined && object.mask !== next) {
        object.mask = next;
        this.markObjectsDirty(path);
      }
      return object.mask ?? -1;
    }
    if (property === 111 && path[address.index + 3] === -1) {
      // object.f[] (0x55ab9e -> 0x55d3d0, ecx=object+0xccc): per-object intlist.
      // Bound leaf 0x560da0 rejects idx<0 or idx>=vector size (NULL -> 0/no-op).
      const idx = path[address.index + 4]!;
      const flags = (object.flags ??= []);
      if (idx < 0 || idx >= flags.length) return 0;
      if (value !== undefined) flags[idx] = Number(value) | 0;
      return flags[idx] ?? 0;
    }
    if (
      property === 111 &&
      path[address.index + 3] !== undefined &&
      INTLIST_BIT_WIDTH[path[address.index + 3]!] &&
      path[address.index + 4] === -1
    ) {
      // object.f.bit/bit2/bit4/bit16(6)/bit8(7)[idx] (0x55d587..0x55d629)
      const width = INTLIST_BIT_WIDTH[path[address.index + 3]!]!;
      const mask = (1 << width) - 1;
      const perWord = 32 / width;
      const idx = path[address.index + 5]!;
      // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
      // (Pillar2 #390-#394).
      const bitPos = Math.imul(idx, width);
      if (bitPos < 0) return 0;
      const wordIdx = bitPos >> 5;
      const shift = bitPos & 31;
      const flags = (object.flags ??= []);
      if (wordIdx >= flags.length) return 0;
      const cur = flags[wordIdx] ?? 0;
      if (value !== undefined) {
        flags[wordIdx] = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
      }
      return ((flags[wordIdx] ?? 0) >>> shift) & mask;
    }
    if (property === 141 && path[address.index + 3] === -1) {
      // object.tr_rep[] (1.1.141.3 jump table 0x55ca08[141]=0x559e7c -> 0x55d9f0):
      // indexed element resolves through leaf 0x561710, which returns NULL for
      // idx < 0 or idx >= count (0x5618a1). The caller pushes 0 for an int get
      // (0x55dab1) and stores nothing for a set, so out-of-range accesses never
      // expand the vector; only resized slots read back their stored value.
      const idx = path[address.index + 4]!;
      const trs = (object.trOffsets ??= []);
      if (value !== undefined && idx >= 0 && idx < trs.length) {
        const next = Number(value) | 0;
        if (trs[idx] !== next) {
          trs[idx] = next;
          this.markObjectsDirty(path);
        }
      }
      return idx >= 0 && idx < trs.length ? (trs[idx] ?? 255) : 0;
    }
    if (property === 12 || property === 13) {
      const cur = object.scale ?? [1000, 1000];
      if (value !== undefined) {
        const next = Number(value) | 0;
        if (cur[property === 12 ? 0 : 1] !== next) {
          object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];
          this.markObjectsDirty(path);
        }
      }
      return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];
    }
    if (property === 15 || property === 16 || property === 17) {
      const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';
      if (value !== undefined && object[rk] !== (Number(value) | 0)) {
        object[rk] = Number(value) | 0;
        this.markObjectsDirty(path);
      }
      return object[rk] ?? 0;
    }
    if (property === 55) {
      if (value !== undefined && object.order !== (Number(value) | 0)) {
        object.order = Number(value) | 0;
        this.markObjectsDirty(path);
      }
      return object.order ?? 0;
    }
    if (property === 6 || property === 7) {
      // object.center_x (6) / center_y (7) (0x5553c0)
      const cur = object.center ?? [0, 0];
      if (value !== undefined) {
        const next = Number(value) | 0;
        if (cur[property === 6 ? 0 : 1] !== next) {
          object.center = property === 6 ? [next, cur[1]] : [cur[0], next];
          this.markObjectsDirty(path);
        }
      }
      return (object.center ?? [0, 0])[property === 6 ? 0 : 1];
    }
    if (property === 9 || property === 10) {
      // object.center_rep_x (9) / center_rep_y (10) (0x5553c0)
      const cur = object.centerRep ?? [0, 0];
      if (value !== undefined) {
        const next = Number(value) | 0;
        if (cur[property === 9 ? 0 : 1] !== next) {
          object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];
          this.markObjectsDirty(path);
        }
      }
      return (object.centerRep ?? [0, 0])[property === 9 ? 0 : 1];
    }
    if (property === 23) {
      // object.color_rate (0x55a00e -> FUN_00558c50: clamps [0, 255])
      const cp = (object.colorProps ??= {});
      if (value !== undefined) {
        const next = Math.min(255, Math.max(0, Number(value) | 0));
        if ((cp.colorRate ?? 0) !== next) {
          cp.colorRate = next;
          this.markObjectsDirty(path);
        }
      }
      return cp.colorRate ?? 0;
    }
    if (property === 109) {
      // object.tonecurve_no (0x5553c0)
      if (value !== undefined && object.tonecurveNo !== (Number(value) | 0)) {
        object.tonecurveNo = Number(value) | 0;
        this.markObjectsDirty(path);
      }
      return object.tonecurveNo ?? -1;
    }
    if (property === 149) {
      if (value !== undefined && Boolean(object.sourceClipEnabled) !== Boolean(value)) {
        object.sourceClipEnabled = Boolean(value);
        this.markObjectsDirty(path);
      }
      return Number(Boolean(object.sourceClipEnabled));
    }
    if (property !== undefined && property >= 150 && property <= 153) {
      const bounds = (object.sourceClipBounds ??= [0, 0, 0, 0]);
      const idx = property - 150;
      if (value !== undefined && bounds[idx] !== (Number(value) | 0)) {
        bounds[idx] = Number(value) | 0;
        this.markObjectsDirty(path);
      }
      return bounds[idx];
    }
    if (property !== undefined && ((property >= 28 && property <= 34) || (property >= 57 && property <= 59))) {
      const cp = (object.colorProps ??= {});
      const map: Record<number, keyof NonNullable<DrawObject['colorProps']>> = {
        28: 'mono',
        29: 'reverse',
        30: 'bright',
        31: 'dark',
        32: 'colorR',
        33: 'colorG',
        34: 'colorB',
        57: 'addR',
        58: 'addG',
        59: 'addB',
      };
      const k = map[property];
      if (k) {
        if (value !== undefined) {
          // Native FUN_00558b00..FUN_00558ce0 clamp all 10 color fields to [0, 255].
          const next = Math.min(255, Math.max(0, Number(value) | 0));
          if ((cp[k] ?? 0) !== next) {
            cp[k] = next;
            this.markObjectsDirty(path);
          }
        }
        return cp[k] ?? 0;
      }
    }
    if ((property === 54 || property === 63 || property === 110) && path[address.index + 3] === -1) {
      const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';
      const index = path[address.index + 4]!;
      const offsets = object.positionOffsets?.[axis];
      if (value !== undefined && offsets && index >= 0 && index < offsets.length) {
        const next = Number(value) | 0;
        const hadEvent = axis !== 'z' && Boolean(object.offsetEvents?.[axis]?.delete(index));
        if ((offsets[index] ?? 0) !== next || hadEvent) {
          offsets[index] = next;
          if (axis !== 'z') this.markObjectsDirty(path, object);
        }
      }
      return offsets?.[index] ?? 0;
    }
    if (property !== undefined && property >= 18 && property <= 22) {
      const clip = (object.clip ??= [0, 0, 0, 0, 0]);
      const index = property - 18;
      // 1.1.141.3 0x559b85: clip_use (property 18) normalizes non-zero values to 1 (setne cl).
      const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;
      if (value !== undefined && clip[index] !== next) {
        clip[index] = next;
        this.markObjectsDirty(path);
      }
      return clip[index];
    }
    const field =
      property === 1
        ? 'pattern'
        : property === 2
          ? 'layer'
          : property === 3
            ? 'x'
            : property === 4
              ? 'y'
              : property === 27
                ? 'transparency'
                : property === 46
                  ? 'blend'
                  : undefined;
    if (!field) {
      this.recordUnhandled(this.unhandledProperties, path);
      return;
    }
    if (value !== undefined) {
      const raw = Number(value);
      const next =
        field === 'blend'
          ? Math.min(4, Math.max(0, raw))
          : field === 'transparency'
            ? Math.min(255, Math.max(0, raw | 0))
            : raw;
      if (object[field] !== next) {
        object[field] = next;
        this.markObjectsDirty(path, field === 'x' || field === 'y' ? object : undefined);
      }
    }
    return object[field] ?? (field === 'transparency' ? 255 : 0);
  }

  private setGalleryFlag(bit: number, value: number): boolean {
    if (bit < 0) return false;
    const index = bit >>> 5;
    const mask = 1 << (bit & 31);
    const previous = this.galleryFlags.get(index) ?? 0;
    const next = value & 1 ? previous | mask : previous & ~mask;
    if (previous === next) return false;
    this.galleryFlags.set(index, next);
    return true;
  }

  private persistGalleryFlags(): void {
    localStorage.setItem(this.game.saveKey + ':gallery', JSON.stringify([...this.galleryFlags]));
  }

  private readFlagsDirty = false;
  private readFlagsTimer?: ReturnType<typeof setTimeout>;

  private scheduleReadFlagsFlush(): void {
    this.readFlagsDirty = true;
    if (this.readFlagsTimer !== undefined) return;
    this.readFlagsTimer = setTimeout(() => {
      this.readFlagsTimer = undefined;
      this.flushReadFlags();
    }, 1500);
  }

  private flushReadFlags(): void {
    if (this.readFlagsTimer !== undefined) {
      clearTimeout(this.readFlagsTimer);
      this.readFlagsTimer = undefined;
    }
    if (!this.readFlagsDirty) return;
    this.readFlagsDirty = false;
    localStorage.setItem(
      this.game.saveKey + ':read',
      JSON.stringify(Array.from(this.readFlags, ([scene, flags]) => [scene, [...flags]])),
    );
  }

  private delay(time?: number, skippable = false, skipImmediately = true): Promise<number> {
    const signal = this.controller.signal;
    signal.throwIfAborted();
    if (skipImmediately && skippable && this.skipping) return Promise.resolve(1);
    return new Promise((resolve, reject) => {
      let cancelTimer: (() => void) | undefined;
      const finish = (value: number): void => {
        cancelTimer?.();
        signal.removeEventListener('abort', cancel);
        if (this.wait === finish) this.wait = undefined;
        resolve(value);
      };
      const cancel = (): void => {
        cancelTimer?.();
        if (this.wait === finish) this.wait = undefined;
        reject(signal.reason);
      };
      signal.addEventListener('abort', cancel, {once: true});
      if (skippable) this.wait = finish;
      if (time !== undefined) cancelTimer = scheduleFrameDeadline(time, () => finish(0));
    });
  }

  private async pageInput(continuesMessage = false): Promise<void> {
    // 0x67d6b7 disarms skip_trigger (+0x378); 0x650980/0x650bd0 always pause for key wait.
    this.skipTriggerArmed = false;
    if (this.asyncReveal) await this.finishRevealWithPreload(this.asyncReveal, 'async');
    if (this.objectsDirty) await this.renderObjects();
    const messageWindow = this.display.messageWindow;
    const hadPendingText = this.pendingText;
    this.revealWholePage = false;
    this.pageAlreadyRead =
      this.pageReadFlags.length > 0 &&
      this.pageReadFlags.every(({scene, flag}) => this.readFlags.get(scene)?.has(flag));
    if (!this.pageAlreadyRead && !this.skipUnread) this.readSkipEnabled = false;
    if (hadPendingText) this.display.finishMessageSlide();
    if (continuesMessage) {
      // Mid-box continuation pause advances past the previous backlog checkpoint
      // (Pillar2 #407: msgbackCurrentPoint must not remain pinned to the earlier page).
      this.msgbackCurrentPoint = undefined;
      this.root.dataset.page = String(++this.pages);
      this.tracePage();
      if (!this.skipping && this.syscomMenuFlags('SAVE')[1] && !this.scriptAutoSavePointDisabled) {
        this.savePoint = {
          ...this.captureSave(),
          messagePause: {readFlags: [...this.pageReadFlags], voices: this.pageVoices},
        };
      }
      if (!this.keyWaitDisabled) await this.waitAtPage();
      this.autoModeMojiCnt = 0;
      return;
    }
    let changed = false;
    for (const {scene, flag} of this.pageReadFlags) {
      let flags = this.readFlags.get(scene);
      if (!flags) this.readFlags.set(scene, (flags = new Set()));
      if (flags.has(flag)) continue;
      flags.add(flag);
      changed = true;
    }
    if (changed) this.scheduleReadFlagsFlush();
    this.pageReadFlags = [];
    const history = hadPendingText && !this.scriptHistoryRecordingDisabled
      ? {...this.display.saveMessage(), voices: this.pageVoices}
      : undefined;
    if (history) this.addHistory(history);
    const makeSavePoint = this.syscomMenuFlags('SAVE')[1] && !this.scriptAutoSavePointDisabled;
    const needHistoryPoint = makeSavePoint && this.syscomMenuFlags('LOAD')[1];
    const needSavePoint = makeSavePoint && !this.skipping;
    const baseSnapshot = needHistoryPoint || needSavePoint ? this.captureSave(true, false) : undefined;
    if (needHistoryPoint && baseSnapshot) {
      this.msgbackCurrentPoint = baseSnapshot;
      const targetEntry = this.backlog.at(-1);
      if (targetEntry && !this.historyPoints.has(targetEntry)) {
        this.historyPoints.set(targetEntry, baseSnapshot);
      }
    }
    this.pageVoices = [];
    this.root.dataset.page = String(++this.pages);
    this.tracePage();
    if (needSavePoint && baseSnapshot) {
      this.savePoint = this.attachHistoryToSave(baseSnapshot);
      if (this.trace) this.recordSaveHistory(baseSnapshot);
    }
    // 1.1.141.3 0x65c105 / 0x67d650: 64.51 (async_msg_mode_once) only makes text reveal
    // non-blocking (0x65a79e); key-wait still runs unless 64.49 (+0x499) disabled it.
    if (!this.keyWaitDisabled) {
      await this.waitAtPage();
    }
    this.clearMessageWaitState(messageWindow);
    // 1.1.141.3 0x55424e lines 304-309: stop voice (100ms fade, 0x612760) unless script_koe_dont_stop_on (+0x379),
    // or when script_koe_dont_stop_off (+0x37a) overrides config KOE_DONT_STOP_ONOFF (+0x199).
    if (this.shouldStopVoiceOnClear()) {
      this.replayGeneration++;
      this.audio.stop('voice', 100);
      this.audio.stop('history-voice');
    }
    // The next page can set its face before its first name or text command.
    this.messageFaces.delete(messageWindow);
    this.pendingText = false;
  }

  private clearMessageWaitState(window: number): void {
    // 1.1.141.3 0x55424e resets the skip trigger, one-shot async mode and auto character count.
    this.skipTriggerFired = false;
    if (this.msgAsyncModeOnce) {
      this.msgAsyncMode = false;
      this.msgAsyncModeOnce = false;
    }
    this.autoModeMojiCnt = 0;
    if (this.voiceAutoWaitBypassWindow === window) this.voiceAutoWaitBypassWindow = undefined;
    // 1.1.141.3 0x5542e0/0x5542ea: clear latest replayable koe (+0x338/+0x33c) on message clear.
    this.lastKoeNo = -1;
    this.lastKoeChar = -1;
  }

  private shouldStopVoiceOnClear(): boolean {
    // 1.1.141.3 0x55424e lines 304-309: (!+0x379) && (+0x37a || !config+0x199)
    return (
      !this.scriptKoeDontStopOn &&
      (this.scriptKoeDontStopOff || !this.systemOption('KOE_DONT_STOP_ONOFF'))
    );
  }

  private messageAnimation(
    kind: 'open' | 'close',
    index = this.display.messageWindow,
  ): MwndAnimation {
    const forceOpen = kind === 'open' && this.scriptMwndOpenAnimeForce;
    if (
      this.skipping ||
      (!forceOpen &&
        (this.scriptMessageAnimationsDisabled || this.systemOption('NO_MWND_ANIME_ONOFF')))
    ) {
      return {type: 0, time: 0};
    }
    const override =
      kind === 'open'
        ? this.messageOpenAnimations.get(index)
        : this.messageCloseAnimations.get(index);
    return parseMwndAnimation(this.game.config, index, kind, override);
  }

  private beginMessage(): void {
    if (this.pendingText) return;
    this.requestedFrameAction = undefined;
    this.pageReadFlags = [];
    // 1.1.141.3 0x6a1f20: MWND.nnn.NOVEL_MODE=1 preserves prior page text until explicit clear.
    if (!parseMwndLayout(this.game.config, this.display.messageWindow).novelMode) {
      this.display.clearText();
    }
    this.display.prepareOpenAnimation(this.messageAnimation('open'));
    this.pendingText = true;
    this.pageCharacters = 0;
    this.revealWholePage = false;
  }

  private queueMessageAction(action: () => void): void {
    const previous = this.asyncReveal;
    if (!previous) {
      action();
      return;
    }
    this.trackAsyncReveal(previous.then(() => {
      action();
    }));
  }

  private trackAsyncReveal(task: Promise<void>): void {
    const pending = task.finally(() => {
      if (this.asyncReveal === pending) this.asyncReveal = undefined;
    });
    this.asyncReveal = pending;
  }

  private print(value: string): void | Promise<void> {
    // Emoji tokens (0x65b390) reveal as single glyph steps, not per code point.
    const characters = splitSiglusEmojiTokens(value).map((segment) => segment.text);
    this.pageCharacters += characters.length;
    const speed = this.speed !== -1 ? this.speed : (this.playback.messageNowait ? 0 : this.playback.messageSpeed);
    if (this.scriptMessageNowait || speed <= 0 || !characters.length || this.skipping || this.revealWholePage) {
      this.queueMessageAction(() => this.display.append(value));
      return;
    }
    if (this.msgAsyncMode) {
      // 1.1.141.3 0x65a79e: async_msg_mode (+0x375) reveals text without blocking the VM.
      const previous = this.asyncReveal;
      this.trackAsyncReveal((previous ?? Promise.resolve()).then(() =>
        this.revealRun(value, characters, speed, true),
      ));
      return;
    }
    return this.revealRun(value, characters, speed, false);
  }

  private async printMessage(value: string): Promise<void> {
    if (this.objectsDirty) await this.renderObjects();
    const faces = this.messageFaces.get(this.display.messageWindow);
    if (faces?.size) await this.display.showMessageFaces(orderedObjects(faces));
    const printing = this.print(this.expandNamae(value));
    if (printing) await this.finishRevealWithPreload(printing, 'sync');
  }

  private async finishRevealWithPreload(printing: Promise<void>, reveal: 'async' | 'sync'): Promise<void> {
    const preload = this.keyWaitDisabled ? undefined : this.queueLinePreload(reveal);
    try {
      await printing;
    } finally {
      preload?.abort();
    }
  }

  private async revealRun(
    value: string,
    characters: string[],
    speed: number,
    asyncMode: boolean,
  ): Promise<void> {
    const first = characters.length > 0 && !this.display.hasPendingRuby ? characters[0]! : '';
    const run = this.display.appendRun(first);
    const started = performance.now();
    let visible = first && !run.ruby ? 1 : 0;
    const trackMessageFrame = !asyncMode && this.messageButtonsEnabled;
    this.printing = true;
    try {
      this.showMessageControls(false, false);
      if (trackMessageFrame) this.queueMessageFrameInput();
      while (visible < characters.length) {
        if (trackMessageFrame && (this.pendingFrameWatchers.size || this.messagePointerChanged))
          await this.refreshMessageFrame();
        if (this.skipping || this.revealWholePage) {
          this.revealWholePage = true;
          run.reveal(value);
          return;
        }
        const next = run.ruby ? characters.length : visible + 1;
        const remaining = Math.max((run.ruby ? 1 : visible) * speed - (performance.now() - started), 0);
        if (asyncMode) {
          const skipped = await new Promise<boolean>((resolve, reject) => {
            const signal = this.controller.signal;
            if (signal.aborted) {
              reject(signal.reason);
              return;
            }
            let cancelTimer: (() => void) | undefined;
            const done = (instant: boolean): void => {
              cancelTimer?.();
              signal.removeEventListener('abort', onAbort);
              if (this.finishAsyncReveal === wake) this.finishAsyncReveal = undefined;
              resolve(instant);
            };
            const wake = (): void => done(true);
            const onAbort = (): void => {
              cancelTimer?.();
              if (this.finishAsyncReveal === wake) this.finishAsyncReveal = undefined;
              reject(signal.reason);
            };
            signal.addEventListener('abort', onAbort, {once: true});
            this.finishAsyncReveal = wake;
            cancelTimer = scheduleFrameDeadline(remaining, () => done(false));
          });
          if (skipped) {
            this.revealWholePage = true;
            run.reveal(value);
            return;
          }
        } else if (await this.delay(remaining, true)) {
          this.revealWholePage = true;
          run.reveal(value);
          return;
        }
        visible = Math.min(
          characters.length,
          Math.max(next, 1 + Math.floor((performance.now() - started) / speed)),
        );
        run.reveal(visible === characters.length ? value : characters.slice(0, visible).join(''));
      }
    } finally {
      this.printing = false;
    }
  }

  private revealMessage(): void {
    this.setUserMessageHidden(false);
    if (this.waitingForPage) this.wait?.(4);
  }

  private tracePage(): void {
    if (!this.trace) return;
    this.root.dispatchEvent(new CustomEvent('siglus-page', {detail: {skipping: this.skipping}}));
  }

  private syscomMenuFlags(menu: SyscomMenu): SyscomMenuFlags {
    const menus = (this.syscomMenus ??= {});
    if (menus[menu]) return menus[menu];
    // 1.1.141.3 Gameexe (0x695023..0x695047, 0x69b61d..0x69b782) and runtime defaults (0x66b460).
    const [exists = '1', enabled = '1'] = this.game?.config?.get(`SYSCOMMENU.${menu}`)?.split(',') ?? [];
    return (menus[menu] = [Number(exists) !== 0, Number(enabled) !== 0]);
  }

  private msgBackAvailable(): boolean {
    // 1.1.141.3 0x66b8d0: MSG_BACK requires exist (+0xe), enable (+0xf), backlog > 0, and !scriptMsgBackDisabled.
    const [exists, enabled] = this.syscomMenuFlags('MSG_BACK');
    return exists && enabled && !this.scriptMsgBackDisabled && this.backlog.length > 0;
  }

  private saveAvailable(): boolean {
    // 1.1.141.3 0x66bad0: SAVE requires exist (+0x10), enable (+0x11), and an available save checkpoint.
    const [exists, enabled] = this.syscomMenuFlags('SAVE');
    return exists && enabled && Boolean(this.savePoint);
  }

  private loadAvailable(): boolean {
    // 1.1.141.3 0x66bc50: LOAD requires exist (+0x12) and enable (+0x13) independently of save slots.
    const [exists, enabled] = this.syscomMenuFlags('LOAD');
    return exists && enabled;
  }

  private hideMwndAvailable(): boolean {
    const [exists, enabled] = this.syscomMenuFlags('HIDE_MWND');
    return exists && enabled && !this.scriptHideMwndDisabled;
  }

  private returnSelAvailable(): boolean {
    // 1.1.141.3 0x56a790 -> 0x66c970: RETURN_SEL requires exist (+0x1a), enable (+0x1b), and a selection checkpoint.
    const [exists, enabled] = this.syscomMenuFlags('RETURN_SEL');
    return exists && enabled && this.selectionSaves.length > 0;
  }

  private readSkipAvailable(): boolean {
    const [exists, enabled] = this.syscomMenuFlags('READ_SKIP');
    return (
      exists && enabled &&
      (this.pageAlreadyRead || Boolean(this.skipUnreadOverride) || this.systemOption('SKIP_UNREAD_MESSAGE_ONOFF'))
    );
  }

  private setUserMessageHidden(hidden: boolean): void {
    if (hidden && !this.syscomMenuFlags('HIDE_MWND')[1]) return;
    if (hidden) this.readSkipEnabled = this.autoEnabled = false;
    this.userMessageHidden = hidden;
    this.display.setMessageDisplayed(!hidden && !this.messageHidden);
    if (hidden && this.waitingForPage) this.wait?.(4);
  }

  private frameActionState(
    {id, type, state, slot, call}: SiglusFrameAction,
    readSkipping: boolean,
  ): 'hidden' | 'disabled' | 'enabled' {
    if (type === 'auto_mode' && state !== Number(this.autoEnabled)) return 'hidden';
    if (type === 'read_skip' && state !== Number(this.readSkipEnabled)) return 'hidden';
    if (slot !== undefined && state !== Number(this.globalExtraSwitch(slot))) return 'hidden';
    if (
      !this.mwndBtnTouchEnabled ||
      this.disabledMessageButtons.has(id) ||
      (readSkipping && type !== 'read_skip')
    )
      return 'disabled';
    let enabled: boolean;
    switch (type) {
      case 'auto_mode':
        enabled = this.syscomMenuFlags('AUTO_MODE').every(Boolean);
        break;
      case 'global_switch':
      case 'none':
        enabled = Boolean(call);
        break;
      case 'read_skip':
        enabled = this.readSkipAvailable();
        break;
      case 'config':
        // 1.1.141.3 0x602670 case 0xb: CONFIG button requires CONFIG_SCENE plus SYSCOMMENU.CONFIG (+0x16/+0x17).
        enabled = this.game.config.has('CONFIG_SCENE') && this.syscomMenuFlags('CONFIG').every(Boolean);
        break;
      case 'msg_log':
        enabled = this.msgBackAvailable();
        break;
      case 'koe_play':
        // 1.1.141.3 0x602670: koe_play button checks latest voice ID ([0xae1a84 + 0x338] >= 0).
        enabled = this.lastKoeNo >= 0;
        break;
      case 'close_mwnd':
        enabled = this.hideMwndAvailable();
        break;
      case 'return_sel':
        enabled = this.returnSelAvailable();
        break;
      case 'save':
        enabled = this.saveAvailable();
        break;
      case 'qsave':
        // 1.1.141.3 0x602670 case 7: qsave also requires QUICK_SAVE.CNT > 0.
        enabled = this.saveAvailable() && this.saveCount('QUICK_SAVE.CNT', 3, 10000) > 0;
        break;
      case 'load':
        enabled = this.loadAvailable();
        break;
      case 'qload':
        // 1.1.141.3 0x602670 case 8: qload also requires QUICK_SAVE.CNT > 0 and an existing quick save.
        enabled =
          this.loadAvailable() &&
          this.saveCount('QUICK_SAVE.CNT', 3, 10000) > 0 &&
          this.quickSaves.size > 0;
        break;
      default:
        enabled = false;
    }
    return enabled ? 'enabled' : 'disabled';
  }

  private globalExtraSwitch(slot: number): boolean {
    return (
      this.globalExtraSwitches.get(slot) ??
      this.game.config.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`) ===
        '1'
    );
  }

  private queueMessageFrameInput(): void {
    this.messagePointerChanged = Boolean(this.messagePointerAction);
    for (const watcher of messageFrameWatchers)
      if (
        this.system.get(watcher.flag) === 0 &&
        this.game.pack.commandNames.includes(watcher.command)
      )
        this.pendingFrameWatchers.add(watcher);
  }

  private async refreshMessageFrame(): Promise<void> {
    const queued = [...this.pendingFrameWatchers];
    this.pendingFrameWatchers.clear();
    for (const {command} of queued) await this.runOriginalCommand(command);
    if (this.messagePointerChanged && this.messagePointerAction) {
      this.messagePointerChanged = false;
      const {channel, scene, command} = this.messagePointerAction;
      await this.vm.callScene(scene, command, [[53, -1, channel]]);
    }
    if (queued.length) await this.renderMessageObjects();
  }

  private async runOriginalCommand(command: string, parameters: Argument[] = []): Promise<void> {
    const index = this.game.pack.commandNames.indexOf(command);
    const scene = this.game.pack.sceneNames[this.game.pack.commandScenes[index * 2]!];
    if (scene) await this.vm.callScene(scene, command, parameters);
  }

  private showMessageControls(pageWait: boolean, readSkipping: boolean): void {
    if (!this.messageButtonsEnabled || (this.skipping && !readSkipping)) {
      this.display.pageControls();
      return;
    }
    this.display.pageControls(
      (action) => {
        if (this.requestedFrameAction) return;
        if (this.waitingForPage) {
          this.requestedFrameAction = action;
          this.wait?.(1);
        } else if (this.printing && !this.keyWaitDisabled) {
          // Dispatch through the page wait so saves use the completed page checkpoint.
          this.requestedFrameAction = action;
          this.revealWholePage = true;
          if (this.finishAsyncReveal) this.finishAsyncReveal();
          else this.wait?.(1);
        }
      },
      (action) => this.frameActionState(action, readSkipping),
      pageWait,
    );
  }

  private queueLinePreload(reveal?: 'async' | 'sync'): AbortController | undefined {
    if (this.systemCallActive || this.skipping || !this.vm) return;
    const upcoming = this.vm.peekNextLineAssets?.(8, 384, reveal === 'sync') ?? [];
    // During a reveal, stage only compressed cast data. The page wait still
    // handles audio, movies and the other normal next-line assets.
    const assets = reveal ? upcoming.filter((asset) => asset.kind === 'cast') : upcoming;
    const preload = new AbortController();
    const {signal} = preload;
    if (assets.length) {
      this.linePreload = Promise.resolve(this.linePreload)
        .then(() => {
          if (!signal.aborted) return this.preloadNextLine(signal, assets);
        })
        .catch(() => {});
    }
    return preload;
  }

  private async preloadNextLine(
    signal: AbortSignal,
    assets: readonly SiglusLineAsset[] = this.vm.peekNextLineAssets?.() ?? [],
  ): Promise<void> {
    const audio: SiglusLineAsset[] = [];
    const visuals: SiglusLineAsset[] = [];
    const cast: string[] = [];
    for (const asset of assets) {
      switch (asset.kind) {
        case 'voice':
        case 'music':
        case 'sound':
          audio.push(asset);
          break;
        case 'cast':
          cast.push(asset.name);
          break;
        default:
          visuals.push(asset);
      }
    }
    // One job per lane bounds speculative work while a slow read or decoder in
    // one lane can overlap the other lane's I/O and decoding.
    const preload = async (assets: readonly SiglusLineAsset[]) => {
      for (const asset of assets) {
        if (signal.aborted || this.skipping || this.systemCallActive) break;
        try {
          switch (asset.kind) {
            case 'voice':
              if (this.voiceMode !== 1) await this.audio.prefetchVoice(asset.id);
              break;
            case 'graphic':
              await this.display.preloadGraphic(asset.name, asset.pattern);
              break;
            case 'background':
              if (!asset.name.includes('none') && !isEmptyStageSlot(asset.name))
                await this.display.graphic(this.backgroundName(asset.name));
              break;
            case 'portrait':
              await this.display.preloadPortrait(asset.name);
              break;
            case 'movie':
              await this.display.preloadMovie(asset.name, asset.loop);
              break;
            case 'music':
            case 'sound':
              await this.audio.prefetchSound(asset.name, asset.kind === 'music');
              break;
          }
        } catch {
          // Speculation leaves errors and retries to the real command.
        }
      }
    };
    await Promise.all([
      preload(visuals),
      preload(audio),
      cast.length && this.display.preloadCastFaces(cast, signal).catch(() => {}),
    ]);
  }

  private sharedCastPreloadStarted = false;

  private preloadSharedCastAtPage(): void {
    if (this.sharedCastPreloadStarted) return;
    this.sharedCastPreloadStarted = true;
    // The library's shared graphics do not need to appear in the calling scene.
    const pack = this.game?.pack;
    const library = pack?.sceneNames.find((name) => name.toLowerCase() === '__lib_bs');
    if (library && pack) {
      void Promise.resolve()
        .then(() => this.display.preloadSharedCastGraphics(pack.scene(library).strings))
        .catch(() => {});
    }
  }

  private async waitAtPage(): Promise<void> {
    this.display.clearPreloadedMovie?.();
    if (!this.systemCallActive) this.pruneDeadButtonGroups(true);
    for (;;) {
      const readSkipping = this.skipping && this.readSkipEnabled && !this.skip;
      const showControls = this.messageButtonsEnabled && (!this.skipping || readSkipping);
      if (showControls) {
        this.queueMessageFrameInput();
      }
      this.showMessageControls(true, readSkipping);
      let result = 1;
      let preload: AbortController | undefined;
      try {
        const autoActive = (this.autoEnabled || this.scriptAutoMode) && !this.userMessageHidden;
        // 1.1.141.3 0x62f130 / 0x62f160: script auto mode overrides apply only while 64.0 (+0x355) is active.
        const autoCharWait = autoActive
          ? this.scriptAutoMode && this.scriptAutoModeMojiWait >= 0
            ? this.scriptAutoModeMojiWait
            : this.playback.autoCharacterWait
          : 0;
        const autoMinWait = autoActive
          ? this.scriptAutoMode && this.scriptAutoModeMinWait >= 0
            ? this.scriptAutoModeMinWait
            : this.playback.autoMinimumWait
          : 0;
        const autoChars = this.autoModeMojiCnt || this.pageCharacters;
        let waitingForVoice =
          autoActive &&
          this.voiceAutoWaitBypassWindow !== this.display.messageWindow &&
          this.audio?.channelState?.('voice') === 1;
        let deadline =
          !autoActive || waitingForVoice
            ? undefined
            : performance.now() + autoMinWait + autoCharWait * autoChars;
        do {
          this.waitingForPage = false;
          if (this.frameActions.size && !this.skipping) {
            await this.tickFrameActions();
            await this.renderObjects();
          }
          while (this.pendingFrameWatchers.size || this.messagePointerChanged)
            await this.refreshMessageFrame();
          this.waitingForPage = true;
          if (this.requestedFrameAction) {
            result = 1;
            break;
          }
          if (!preload && !this.systemCallActive && !this.skipping && this.vm) {
            this.preloadSharedCastAtPage();
            preload = this.queueLinePreload();
          }
          // 1.1.141.3 0x67daa1..0x67daf2: auto mode waits for active voice playback to end
          // before starting the minimum wait timer.
          if (waitingForVoice && this.audio.channelState('voice') !== 1) {
            waitingForVoice = false;
            deadline = performance.now() + autoMinWait;
          }
          // Give Read Skip a browser frame and keep its button between consecutive pages.
          result =
            readSkipping && showControls
              ? await this.delay(16, true, false)
              : await this.delay(
                  waitingForVoice
                    ? 100
                    : deadline === undefined
                      ? undefined
                      : deadline - performance.now(),
                  true,
                );
          if (result === 0 && waitingForVoice) result = 6;
        } while (result === 6);
      } finally {
        preload?.abort();
        this.waitingForPage = false;
        if (this.requestedFrameAction || result === 3 || result === 5 || result === 7) {
          this.display.pageControls();
        } else if (!readSkipping || result !== 0) {
          this.showMessageControls(false, readSkipping);
        }
      }
      const menu = this.requestedFrameAction;
      this.requestedFrameAction = undefined;
      if (result === 5) {
        await this.openHistory();
        continue;
      }
      if (result === 4) continue;
      if (result === 7) {
        const shortcut = this.pendingSystemShortcut;
        this.pendingSystemShortcut = undefined;
        this.readSkipEnabled = this.autoEnabled = false;
        if (shortcut) await this.callSystemScene(shortcut);
        continue;
      }
      if (result === 3) {
        this.readSkipEnabled = this.autoEnabled = false;
        await this.callSystemScene('CANCEL_SCENE');
        continue;
      }
      if (!menu) return;
      const {type, sound, call} = menu;
      await this.playButtonSound(sound, 'decide');
      if (call) await this.callSystemScene(call);
      else if (type === 'msg_log') await this.openHistory();
      else if (type === 'close_mwnd') this.setUserMessageHidden(true);
      else if (type === 'koe_play') {
        if (this.lastKoeNo >= 0) {
          const rate = this.voiceSpeedSwitches[2] ? this.voiceSpeedRate / 100 : 1;
          this.audio.voiceStart(
            this.lastKoeNo,
            'voice',
            this.lastKoeChar >= 0 ? this.lastKoeChar : undefined,
            undefined,
            rate,
          );
        }
      }
      else if (type === 'save') await this.callSystemScene('SAVE_SCENE');
      else if (type === 'load') await this.callSystemScene('LOAD_SCENE');
      else if (type === 'qsave') {
        if (this.saveAvailable() && this.saveStore) {
          const snapshot: PlayerSave = {
            ...this.attachHistoryToSave(this.savePoint!),
            timestamp: Date.now(),
            thumbnail: this.display.captureThumbnail(),
          };
          await this.updateSlots(this.quickSaves, [[0, snapshot]]);
          await this.playSystemSound(4);
        }
      } else if (type === 'qload') {
        if (this.loadAvailable()) {
          const slot = this.newestSlot(this.quickSaves, 0, Infinity, this.saveCount('SAVE.CNT', 10, 10000));
          const target = slot >= 0 ? this.quickSaves.get(slot) : undefined;
          if (target) {
            this.pendingLoadSound = true;
            this.loadSave(target);
          }
        }
      } else if (type === 'config') await this.callSystemScene('CONFIG_SCENE');
      else if (type === 'auto_mode') this.autoEnabled = !this.autoEnabled;
      else if (type === 'read_skip') this.readSkipEnabled = !this.readSkipEnabled;
      else if (type === 'return_sel') {
        const target = this.selectionSaves.pop();
        if (target) {
          await this.playSystemSound(7);
          this.loadSave(target);
        }
      }
    }
  }

  private attachHistoryToSave(base: PlayerSave): PlayerSave {
    const history = this.backlog.slice(
      Math.max(
        0,
        this.backlog.length - this.saveCount('MESSAGE_BACK_SAVE.CNT', 0, 10000),
      ),
    );
    const historyPoints: [number, HistoryPoint][] = [];
    for (const [index, entry] of history.entries()) {
      const point = this.historyPoints.get(entry);
      if (point) historyPoints.push([index, point]);
    }
    return {...base, history, historyPoints, historyNext: this.historyNext || undefined};
  }

  private captureSave(waitsForInput = true, includeHistory = true, commandResult = 0): PlayerSave {
    const now = performance.now();
    const {background} = this.root.dataset;
    const bgmPlayback = this.audio.bgmCheckpoint();
    const history = includeHistory
      ? this.backlog.slice(
          Math.max(
            0,
            this.backlog.length - this.saveCount('MESSAGE_BACK_SAVE.CNT', 0, 10000),
          ),
        )
      : undefined;
    const historyPoints: [number, HistoryPoint][] = [];
    for (const [index, entry] of history?.entries() ?? []) {
      const point = this.historyPoints.get(entry);
      if (point) historyPoints.push([index, point]);
    }
    return {
      version: 1,
      vm: this.vm.checkpoint(commandResult),
      stage: [...this.stageProperties],
      message: this.display.saveMessage(),
      worlds: this.worldsByPage?.size
        ? [...this.worldsByPage].map(
            ([page, worlds]) =>
              [
                page,
                worlds.map((w) => ({
                  values: [...w.values],
                  extra234: w.extra234,
                  extra238: w.extra238,
                  flags: [...w.flags],
                  view240: w.view240,
                  view244: w.view244,
                  view24c: w.view24c,
                  extraBc: w.extraBc,
                  extraC4: w.extraC4,
                  extra114: w.extra114,
                  extra11c: w.extra11c,
                  id0: w.id0,
                  intEvents: (() => {
                    const out: NonNullable<SiglusWorldSave['intEvents']> = [];
                    for (const [k, ev] of w.intEvents) {
                      const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
                      if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
                      out.push([k, {mode: ev.mode, from: ev.from, target: ev.target, duration: ev.duration, delay: ev.delay, easing: ev.easing, elapsed}]);
                    }
                    return out.length ? out : undefined;
                  })(),
                })),
              ] as [number, SiglusWorldSave[]],
          )
        : undefined,
      btnSelItems: this.btnSelItemsByPage?.size
        ? [...this.btnSelItemsByPage].map(
            ([page, items]) =>
              [
                page,
                items.map((item) => ({
                  name: item.name,
                  objects: item.objects?.size
                    ? [...item.objects].map(([id, obj]) => [id, serializeDrawObject(obj, now)] as [number, SerializedDrawObject])
                    : undefined,
                })),
              ] as [number, {name: string; objects?: [number, SerializedDrawObject][]}[]],
          )
        : undefined,
      messageFaces: this.messageFaces?.size
        ? [...this.messageFaces].map(([window, faces]) => [
            window,
            [...faces].map(([id, face]) => [id, serializeDrawObject(face, now)]),
          ])
        : undefined,
      messageObjects: this.messageObjects?.size
        ? [...this.messageObjects].map(([window, objects]) => [
            window,
            [...objects].map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
          ])
        : undefined,
      messageOpenAnimations: this.messageOpenAnimations?.size
        ? [...this.messageOpenAnimations].map(([k, v]) => [k, {...v}])
        : undefined,
      messageCloseAnimations: this.messageCloseAnimations?.size
        ? [...this.messageCloseAnimations].map(([k, v]) => [k, {...v}])
        : undefined,
      background,
      bgm: bgmPlayback?.name,
      bgmPlayback,
      bgmLevel: this.audio.channelLevel('bgm'),
      pcmPlayback: this.audio.pcmCheckpoint(),
      voiceLevel: this.audio.channelLevel('voice'),
      seLevel: this.audio.channelLevel('se'),
      cast: [...this.currentCast],
      castCostumes: [...this.currentCastCostumes],
      gans: this.display.saveGans(),
      movieEffects: this.display.saveMovieEffects(),
      rectangleEffects: this.display.saveRectangleEffects(),
      sceneCovered: this.display.sceneCovered || undefined,
      speed: this.speed === -1 ? 0 : this.speed,
      title: this.saveTitle,
      waitsForInput,
      history,
      historyNext: this.historyNext || undefined,
      historyPoints: history ? historyPoints : undefined,
      controls: {
        systemMenu: this.systemMenuEnabled,
        messageButtons: this.messageButtonsEnabled,
        disabledButtons: [...this.disabledMessageButtons],
        controlSkip: this.skipAllowed,
        skipUnread: this.skipUnreadOverride,
        messageAnimationsOff: this.scriptMessageAnimationsDisabled || undefined,
        localExtraSwitches: this.localExtraSwitches.size ? [...this.localExtraSwitches] : undefined,
        localExtraSwitchEnable: this.localExtraSwitchEnable.size ? [...this.localExtraSwitchEnable] : undefined,
        localExtraSwitchExist: this.localExtraSwitchExist.size ? [...this.localExtraSwitchExist] : undefined,
        localExtraModeValues: this.localExtraModeValues.size ? [...this.localExtraModeValues] : undefined,
        localExtraModeEnable: this.localExtraModeEnable.size ? [...this.localExtraModeEnable] : undefined,
        localExtraModeExist: this.localExtraModeExist.size ? [...this.localExtraModeExist] : undefined,
        scriptMsgBackDisabled: this.scriptMsgBackDisabled || undefined,
        scriptHistoryRecordingDisabled: this.scriptHistoryRecordingDisabled || undefined,
        scriptAutoSavePointDisabled: this.scriptAutoSavePointDisabled || undefined,
        shortcutDisabled: this.shortcutDisabled || undefined,
        syscomMenus: this.syscomMenus && {...this.syscomMenus},
        scriptHideMwndDisabled: this.scriptHideMwndDisabled || undefined,
        mwndBtnTouchEnabled: this.mwndBtnTouchEnabled,
        endMsgByKeyDisabled: this.endMsgByKeyDisabled || undefined,
        scriptMessageNowait: this.scriptMessageNowait || undefined,
        joypadModeOverride: this.joypadModeOverride === -1 ? undefined : this.joypadModeOverride,
        scriptFlag96: this.scriptFlag96 || undefined,
        mouseCursorNo: this.mouseCursorNo || undefined,
        scriptFont: this.scriptFont && {...this.scriptFont},
        backButtonGroups: this.backButtonGroups.size ? [...this.backButtonGroups] : undefined,
        messageSpeedOverride: this.speed !== -1 ? this.speed : undefined,
        systemSkipDisabled: this.systemSkipDisabled || undefined,
        quakeStopped: this.quakeStopped || undefined,
        cgTableDisabled: this.cgTableDisabled || undefined,
        scriptKoeDontStopOn: this.scriptKoeDontStopOn || undefined,
        scriptKoeDontStopOff: this.scriptKoeDontStopOff || undefined,
        scriptBgmFade: this.scriptBgmFade || undefined,
        scriptMsgBackDispOff: this.scriptMsgBackDispOff || undefined,
        scriptFlag68: this.scriptFlag68 || undefined,
        scriptFlag69: this.scriptFlag69 || undefined,
        scriptFlag70: this.scriptFlag70 || undefined,
        scriptMouseCursorHideOnoff:
          this.scriptMouseCursorHideOnoff === -1 ? undefined : this.scriptMouseCursorHideOnoff,
        scriptMouseCursorHideTime:
          this.scriptMouseCursorHideTime === -1 ? undefined : this.scriptMouseCursorHideTime,
        lastKoeNo: this.lastKoeNo >= 0 ? this.lastKoeNo : undefined,
        lastKoeChar: this.lastKoeNo >= 0 ? this.lastKoeChar : undefined,
      },
      mwndWindowOverrides: this.mwndWindowOverrides?.size
        ? [...this.mwndWindowOverrides].map(([k, v]) => [
            k,
            {
              ...(v.pos ? {pos: [v.pos[0], v.pos[1]] as [number, number]} : {}),
              ...(v.size ? {size: [v.size[0], v.size[1]] as [number, number]} : {}),
              ...(v.mojiCnt ? {mojiCnt: [v.mojiCnt[0], v.mojiCnt[1]] as [number, number]} : {}),
              ...(v.layer !== undefined ? {layer: v.layer} : {}),
              ...(v.order !== undefined ? {order: v.order} : {}),
            },
          ])
        : undefined,
      stageObjects:
        this.objects[0]!.size || this.objects[1]!.size
          ? [
              [...this.objects[0]!]
                .filter(([id]) => !this.noSaveObjectIds.has(id) && this.objectPersisted(id))
                .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
              [...this.objects[1]!]
                .filter(([id]) => !this.noSaveObjectIds.has(id) && this.objectPersisted(id))
                .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
            ]
          : undefined,
      frameActions: this.captureFrameActions(now),
      stageEffects: this.stageEffects.size
        ? [...this.stageEffects].map(([k, v]) => [k, [...v.props]])
        : undefined,
      stageEffectEvents: (() => {
        const out: NonNullable<PlayerSave['stageEffectEvents']> = [];
        for (const [k, v] of this.stageEffects) {
          const evs: NonNullable<PlayerSave['stageEffectEvents']>[number][1] = [];
          for (const [prop, ev] of v.events) {
            const elapsed = Math.max(0, now - ev.started);
            if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
            evs.push([
              prop,
              {
                mode: ev.mode,
                from: ev.from,
                target: ev.target,
                duration: ev.duration,
                delay: ev.delay,
                easing: ev.easing,
                elapsed,
              },
            ]);
          }
          if (evs.length) out.push([k, evs]);
        }
        return out.length ? out : undefined;
      })(),
      maskEvents: (() => {
        const out: NonNullable<PlayerSave['maskEvents']> = [];
        for (const [k, ev] of this.maskEvents) {
          const elapsed = Math.max(0, now - ev.started);
          if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
          out.push([
            k,
            {
              mode: ev.mode,
              from: ev.from,
              target: ev.target,
              duration: ev.duration,
              delay: ev.delay,
              easing: ev.easing,
              elapsed,
            },
          ]);
        }
        return out.length ? out : undefined;
      })(),
      excallFlags: this.excallFlags.size ? [...this.excallFlags] : undefined,
      pcmEvents: this.pcmEvents.size
        ? [...this.pcmEvents].map(([slot, ev]) => [
            slot,
            {
              mode: ev.config.mode,
              pcmchNo: ev.config.pcmchNo,
              entries: ev.config.entries.map((e) => ({...e})),
              options: {...ev.config.options},
            },
          ])
        : undefined,
      namaeValues: this.namaeValues.size ? [...this.namaeValues] : undefined,
      namaeIds: this.namaeIds.size ? [...this.namaeIds] : undefined,
      messageFilterFiles: this.messageFilterFiles.size ? [...this.messageFilterFiles] : undefined,
      messageFrameFiles: this.messageFrameFiles.size ? [...this.messageFrameFiles] : undefined,
      messageButtonOffsets: this.messageButtonOffsets.size
        ? [...this.messageButtonOffsets].map(([k, v]) => [k, v.slice()])
        : undefined,
      objectMasks: (() => {
        const masks = this.display.saveObjectMasks();
        return masks.length ? masks : undefined;
      })(),
      messagePointerAction: this.messagePointerAction
        ? {...this.messagePointerAction}
        : undefined,
      appendDir: this.game.appendDir,
      appendName: this.game.appendName,
    };
  }

  private async deserializeDrawObject(
    saved: SerializedDrawObject,
    anchored = false,
  ): Promise<DrawObject> {
    const now = performance.now();
    const sourceClipBounds = saved.sourceClip ?? saved.sourceClipBounds;
    const restoreAxisEvents = (
      savedEvents?: SerializedDrawObject['positionEvents'],
    ): DrawObject['positionEvents'] => {
      if (!savedEvents) return undefined;
      const out: NonNullable<DrawObject['positionEvents']> = {};
      for (const axis of ['x', 'y'] as const) {
        const ev = savedEvents[axis];
        if (ev)
          out[axis] = {
            from: ev.from,
            started: now - ev.elapsed,
            time: {...ev.time},
            savedElapsed: ev.elapsed,
            ...(anchored ? {anchored: true} : {}),
          };
      }
      return out.x || out.y ? out : undefined;
    };
    const offsetEvents: NonNullable<DrawObject['offsetEvents']> = {};
    if (saved.offsetEvents) {
      for (const axis of ['x', 'y'] as const) {
        const events = saved.offsetEvents[axis];
        if (events?.length) offsetEvents[axis] = new Map(events.map(([index, event]) => [index, {
          from: event.from,
          ...(event.to !== undefined ? {to: event.to} : {}),
          started: now - event.elapsed,
          time: {...event.time},
          ...(anchored ? {anchored: true} : {}),
        }]));
      }
    }
    const intEvents = saved.intEvents?.length
      ? new Map(
          saved.intEvents.map(([key, ev]) => {
            const started = now - ev.elapsed;
            return [
              key,
              {
                mode: ev.mode,
                from: ev.from,
                target: ev.target,
                duration: ev.duration,
                delay: ev.delay,
                easing: ev.easing,
                started,
                endAt: ev.mode === 0 ? started + ev.duration + ev.delay : Infinity,
                savedElapsed: ev.elapsed,
                ...(anchored ? {anchored: true} : {}),
              },
            ] as [string, ObjectIntEvent];
          }),
        )
      : undefined;
    const restoredOpacity = saved.opacity ? ([...saved.opacity.values] as NonNullable<DrawObject['opacity']>) : undefined;
    if (anchored && restoredOpacity) (this.anchoredOpacities ??= new WeakSet()).add(restoredOpacity);
    const restoredMovement = saved.movement ? ([...saved.movement.values] as NonNullable<DrawObject['movement']>) : undefined;
    if (anchored && restoredMovement) (this.anchoredMovements ??= new WeakSet()).add(restoredMovement);
    const object: DrawObject = {
      type: saved.type,
      name: saved.name,
      frames: [],
      x: saved.x,
      y: saved.y,
      z: saved.z,
      visible: saved.visible,
      layer: saved.layer,
      order: saved.order,
      world: saved.world,
      transparency: saved.transparency,
      opacity: restoredOpacity,
      opacityElapsed: saved.opacity?.elapsed,
      trOffsets: saved.trOffsets?.slice(),
      flags: saved.flags?.slice(),
      pattern: saved.pattern,
      scale: saved.scale ? [saved.scale[0], saved.scale[1]] : undefined,
      scaleZ: saved.scaleZ,
      scaleEvents: restoreAxisEvents(saved.scaleEvents),
      rotateX: saved.rotateX,
      rotateY: saved.rotateY,
      rotateZ: saved.rotateZ,
      center: saved.center ? [saved.center[0], saved.center[1]] : undefined,
      centerZ: saved.centerZ,
      centerRep: saved.centerRep ? [saved.centerRep[0], saved.centerRep[1]] : undefined,
      centerRepZ: saved.centerRepZ,
      colorProps: saved.colorProps ? {...saved.colorProps} : undefined,
      intEvents: intEvents,
      mask: saved.mask,
      blend: saved.blend,
      tonecurveNo: saved.tonecurveNo,
      wipeCopy: saved.wipeCopy,
      wipeErase: saved.wipeErase,
      clickDisable: saved.clickDisable,
      fogUse: saved.fogUse,
      culling: saved.culling,
      alphaTest3d: saved.alphaTest3d,
      alphaBlend3d: saved.alphaBlend3d,
      lightNo: saved.lightNo,
      childSortType: saved.childSortType,
      emoteRepX: saved.emoteRepX,
      emoteRepY: saved.emoteRepY,
      emote: saved.emote
        ? {...saved.emote, slots: saved.emote.slots.map((slot) => ({...slot}))}
        : undefined,
      rect: saved.rect ? {...saved.rect} : undefined,
      positionEvents: restoreAxisEvents(saved.positionEvents),
      positionOffsets: saved.positionOffsets
        ? {
            x: saved.positionOffsets.x?.slice(),
            y: saved.positionOffsets.y?.slice(),
            ...(saved.positionOffsets.z ? {z: saved.positionOffsets.z.slice()} : {}),
          }
        : undefined,
      offsetEventCounts: saved.offsetEventCounts && {...saved.offsetEventCounts},
      offsetEvents: offsetEvents.x || offsetEvents.y ? offsetEvents : undefined,
      patternCycle: saved.patternCycle
        ? {
            count: saved.patternCycle.count,
            duration: saved.patternCycle.duration,
            started: now - saved.patternCycle.elapsed,
            savedElapsed: saved.patternCycle.elapsed,
            ...(anchored ? {anchored: true} : {}),
          }
        : undefined,
      frameActionChannelCount: saved.frameActionChannelCount,
      button: saved.button ? {...saved.button} : undefined,
      buttonCall: saved.buttonCall ? {...saved.buttonCall} : undefined,
      childCount: saved.childCount,
      movieMeta: saved.movieMeta ? {...saved.movieMeta} : undefined,
      text: saved.text ? {...saved.text} : undefined,
      weather: saved.weather
        ? {mode: saved.weather.mode, params: {...saved.weather.params}, started: now}
        : undefined,
      gan: saved.gan ? {...saved.gan} : undefined,
      number: saved.number ? {...saved.number} : undefined,
      clip: saved.clip ? [...saved.clip] : undefined,
      sourceClipEnabled: saved.sourceClip ? true : saved.sourceClipEnabled,
      sourceClipBounds: sourceClipBounds ? [...sourceClipBounds] : undefined,
      renderFlags: saved.renderFlags,
      // Older saves stored these button flags as booleans; Number() maps them to 1/0.
      pushKeep: saved.pushKeep === undefined ? undefined : Number(saved.pushKeep),
      alphaTest: saved.alphaTest === undefined ? undefined : Number(saved.alphaTest),
      disabled: saved.disabled,
      buttonState: saved.buttonState,
      horizontalMotion: saved.horizontalMotion
        ? {
            from: saved.horizontalMotion.from,
            duration: saved.horizontalMotion.duration,
            delay: saved.horizontalMotion.delay,
            easing: saved.horizontalMotion.easing,
            started: now - saved.horizontalMotion.elapsed,
            savedElapsed: saved.horizontalMotion.elapsed,
            ...(anchored ? {anchored: true} : {}),
          }
        : undefined,
      movement: restoredMovement,
      movementStarted: saved.movement ? now - saved.movement.elapsed : undefined,
      movementElapsed: saved.movement?.elapsed,
    };
    if (saved.rect) {
      const {left, top, right, bottom, r, g, b, a} = saved.rect;
      object.frames = [
        this.display.rectangle(
          Math.max(0, right - left),
          Math.max(0, bottom - top),
          r,
          g,
          b,
          a,
          left,
          top,
        ),
      ];
    } else if (saved.number && saved.name) {
      const frame = await this.display.numberGraphic(saved.name, saved.number);
      if (frame) object.frames = [frame];
    } else if (saved.movieMeta && saved.name) {
      const basename = 'mov/' + saved.name.toLowerCase();
      // Native OMV resolver 0x61db90: only '<name>.omv' (Pillar2 #186).
      const source = this.game.files.get(basename + '.omv');
      if (source) {
        const movie = await SiglusOmvPlayback.open(
          source,
          this.controller.signal,
          saved.movieMeta.loop,
        );
        this.objectMovies.add(movie);
        object.movie = movie;
        if (!saved.movieMeta.readyOnly) movie.play();
      }
    } else if (saved.type === 11) {
      const frame = await this.localCaptureGraphic(saved.name);
      if (frame) object.frames = [frame];
    } else if (saved.name && !saved.weather && !saved.text) {
      const pat = Math.max(0, saved.pattern);
      object.frames[pat] = await this.display.objectGraphic(saved.name, pat);
    }
    if (saved.children?.length) {
      const children = new Map<number, DrawObject>();
      for (const [childId, childSaved] of saved.children) {
        children.set(childId, await this.deserializeDrawObject(childSaved, anchored));
      }
      object.children = children;
    }
    return object;
  }

  /**
   * Native Gameexe save-count fields (loader 0x69cc29…): `%d` parse via leaf
   * 0x6be110 (digit prefix, int32 wrap), then signed range validation via
   * 0x6a2d80; parse/validation failure retains the preset default
   * (SAVE 10, QUICK 3, END 0, INNER 0, HISTORY 100, MSG_BACK 0, SEL 1).
   */
  private saveCount(key: string, preset: number, max: number, min = 0): number {
    const raw = this.game?.config?.get(key);
    if (raw === undefined) return preset;
    let i = 0;
    while (i < raw.length && ' \t\n\v\f\r'.includes(raw[i]!)) i++;
    let sign = 1;
    if (raw[i] === '+') i++;
    else if (raw[i] === '-') {
      sign = -1;
      i++;
    }
    let acc = 0;
    let digits = 0;
    while (i < raw.length) {
      const digit = raw.charCodeAt(i) - 0x30;
      if (digit < 0 || digit > 9) break;
      acc = (Math.imul(acc, 10) + digit) | 0;
      digits++;
      i++;
    }
    if (!digits) return preset;
    const val = Math.imul(acc, sign);
    return val >= min && val <= max ? val : preset;
  }

  /**
   * OBJECT.nnn.USE / OBJECT.nnn.SAVE gates (parser 0x69e43a: 'USE = %d' at
   * 0xa766f0 -> byte +0x22420, 'SAVE = %d' at 0xa77104 -> byte +0x22421,
   * setne on the parsed value). Save/restore serialization loops
   * (0x600cc9/0x600d39) skip objects whose USE or SAVE byte is zero.
   * Only explicitly configured keys gate inclusion.
   */
  private objectPersisted(id: number): boolean {
    const config = this.game?.config;
    if (!config) return true;
    const enabled = (suffix: string): boolean => {
      const raw = config.get(`OBJECT.${String(id).padStart(3, '0')}.${suffix}`);
      if (raw === undefined) return true;
      const match = /^\s*([+-]?\d+)/.exec(raw);
      return match !== null && Number.parseInt(match[1]!, 10) !== 0;
    };
    return enabled('USE') && enabled('SAVE');
  }

  private saveSlotAddress(number: number): [Map<number, PlayerSave>, number] {
    // The slot browser addresses quick saves and end saves directly after ordinary saves.
    const count = this.saveCount('SAVE.CNT', 10, 10000);
    const quickCount = this.saveCount('QUICK_SAVE.CNT', 3, 10000);
    const endCount = this.saveCount('END_SAVE.CNT', 0, 1);
    if (number >= count && number < count + quickCount) return [this.quickSaves, number - count];
    if (number >= count + quickCount && number < count + quickCount + endCount)
      return [this.endSaves, number - count - quickCount];
    return [this.saves, number];
  }

  private rememberSelection(save: PlayerSave): void {
    // 1.1.141.3 evicts the oldest selection checkpoint at the configured limit (0x65caf5).
    const count = this.saveCount('SEL_SAVE.CNT', 1, 100, 1);
    if (count <= 0) return;
    this.selectionSaves.push(save);
    this.selectionSaves.splice(0, Math.max(0, this.selectionSaves.length - count));
  }

  private recordSaveHistory(save: HistoryPoint): void {
    // 0x666309–0x6663ec records debug checkpoints at least three seconds apart.
    const capacity = this.saveCount('SAVE_HISTORY.CNT', 100, 10000);
    const now = performance.now();
    if (capacity < 1 || now - this.lastSaveHistoryTime < 3000) return;
    this.lastSaveHistoryTime = now;
    this.saveHistory.push(save);
    if (this.saveHistory.length > capacity) this.saveHistory.shift();
  }

  private saveSlot(number: number): PlayerSave | undefined {
    const abs = number | 0;
    const total =
      this.saveCount('SAVE.CNT', 10, 10000) +
      this.saveCount('QUICK_SAVE.CNT', 3, 10000) +
      this.saveCount('END_SAVE.CNT', 0, 1);
    if (abs < 0 || abs >= total) return undefined;
    const [slots, slot] = this.saveSlotAddress(abs);
    return slots.get(slot);
  }

  private async openSaveStore(): Promise<void> {
    const store = await IndexedDbStore.open([this.game.saveKey, 'slots']);
    if (this.controller.signal.aborted) {
      store.close();
      this.controller.signal.throwIfAborted();
    }
    this.saveStore = store;
    const {saveKey} = this.game;
    const regular = localStorage.getItem(saveKey + ':saves');
    const quick = localStorage.getItem(saveKey + ':quick-saves');
    const legacy = localStorage.getItem(saveKey + ':slot');
    const encoder = new TextEncoder();
    if (regular !== null || quick !== null || legacy !== null) {
      await store.update((records) => {
        if (records.has('migrated')) return;
        for (const [prefix, stored] of [
          ['saves', regular],
          ['quick-saves', quick],
        ] as const) {
          const slots: [number, PlayerSave][] = stored
            ? JSON.parse(stored)
            : prefix === 'saves' && regular === null && legacy
              ? [[0, JSON.parse(legacy)]]
              : [];
          for (const [index, save] of slots)
            if (save.version === 1)
              records.set(prefix + ':' + index, encoder.encode(JSON.stringify(save)));
        }
        records.set('migrated', new Uint8Array());
      });
      for (const suffix of [':saves', ':quick-saves', ':slot'])
        localStorage.removeItem(saveKey + suffix);
    }
    const decoder = new TextDecoder();
    for (const [key, value] of await store.snapshot()) {
      const match = /^(saves|quick-saves|end-saves):(\d+)$/.exec(key);
      if (!match) continue;
      const save: PlayerSave = JSON.parse(decoder.decode(value));
      if (save.version === 1) {
        const target =
          match[1] === 'saves'
            ? this.saves
            : match[1] === 'quick-saves'
              ? this.quickSaves
              : this.endSaves;
        target.set(Number(match[2]), save);
      }
    }
  }

  private writeSlot(slots: Map<number, PlayerSave>, slot: number, save: PlayerSave): Promise<void> {
    return this.updateSlots(slots, [[slot, save]]);
  }

  private captureFileKey(name: string): string | undefined {
    const path = name.replaceAll('\\', '/').toLowerCase();
    if (/[<>:"|?*\u0000-\u001f]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..'))
      return;
    return `capture:${path}`;
  }

  private async storeCapture(
    name: string,
    x: number,
    y: number,
    options?: SiglusCaptureOptions,
  ): Promise<Uint8Array | undefined> {
    const key = this.captureFileKey(name);
    const store = this.saveStore;
    if (!key || !store) return;
    if (this.objectsDirty) await this.renderObjects();
    const png = options ? await this.display.capturePng(x, y, options) : await this.display.capturePng(x, y);
    if (!png || this.controller.signal.aborted) return;
    await store.update((records) => { records.set(key, png); });
    return png;
  }

  private async localCaptureGraphic(name: string) {
    const key = this.captureFileKey(name);
    const bytes = key && (await this.saveStore?.snapshot())?.get(key);
    // Member-314 bmp captures store BMP bytes (footer included); decode by
    // the key's extension (native 0x637d10/0x636220 stem load, Pillar2 #1295).
    return bytes
      ? this.display.capturedGraphic(bytes, name.toLowerCase().endsWith('.bmp'))
      : undefined;
  }

  private async captureFileCommand(member: number, args: Argument[], named: readonly number[]): Promise<number> {
    const options = new Map(named.map((id, index) => [id, args[args.length - named.length + index]]));
    const format = String(args[1] ?? '').toLowerCase();
    if (format !== 'bmp' && format !== 'png') return 0;
    const bmp = format === 'bmp';
    const withDialog = Boolean(options.get(0));
    const caption = String(options.get(1) ?? '');
    const reference = options.get(2);
    const start = Number(options.get(3) ?? 0) | 0;
    const offset = Math.max(0, start);
    const requested = Number(options.get(4) ?? 0) | 0;
    // Native 1.1.141.3 0x56d510->0x66ce20 / 0x56d6a0->0x66d950 (0x66de1c..0x66de7f):
    // requested <= 0 skips; otherwise clamp [max(0,start), min(start+requested, listSize)).
    let limit = Infinity;
    if (Array.isArray(reference) && reference.length > 0) {
      const refPath = typeof this.stagePath === 'function' ? this.stagePath([...reference]) : reference;
      if (refPath.length === 2 && refPath[0] === 65 && refPath[1] === 7) {
        limit = typeof this.excallFlagCount === 'function' ? this.excallFlagCount() : 1000;
      } else {
        const vmSize = (this.vm as {intListSize?: (p: readonly number[]) => number | undefined})?.intListSize?.(refPath);
        if (vmSize !== undefined) {
          limit = vmSize;
        } else if (refPath.length === 1 && refPath[0]! >= 25 && refPath[0]! <= 30) {
          limit = typeof this.defaultFlagCount === 'function' ? this.defaultFlagCount('FLAG.CNT') : 1000;
        } else if (refPath.length === 1 && (refPath[0] === 31 || refPath[0] === 32)) {
          limit = typeof this.defaultFlagCount === 'function' ? this.defaultFlagCount('GLOBAL_FLAG.CNT') : 1000;
        } else if (refPath.length === 2 && refPath[0] === 83 && refPath[1] === 0) {
          const parsed = configIntPrefix(this.game?.config?.get('CALL_FLAG.CNT'), 50);
          limit = parsed >= 0 && parsed <= 256 ? parsed : 50;
        }
      }
    }
    const count = requested <= 0 ? 0 : Math.max(0, Math.min(start + requested, limit) - offset);
    const name = String(args[0] || 'siglus-capture');
    const filename = name.toLowerCase().endsWith('.' + format) ? name : name + '.' + format;
    const key = this.captureFileKey(filename);
    if (member === 315) {
      // 1.1.102.1 0x636440 reads the integer trailer from a BMP into the referenced list.
      if (!bmp || !Array.isArray(reference) || !count) return 0;
      let source: ByteSource | undefined;
      if (withDialog) {
        const file = await this.configuration.pickCaptureBmp(caption);
        this.display.stage.focus({preventScroll: true});
        if (file) source = new BlobSource(file, 0);
      } else if (key) {
        const stored = (await this.saveStore?.snapshot())?.get(key);
        source = stored
          ? new BlobSource(new Blob([new Uint8Array(stored)]), 0)
          : this.game.files.get(filename.replaceAll('\\', '/').toLowerCase());
      }
      if (!source) return 0;
      const flags = await readCaptureBmpFlags(source, count, this.controller.signal);
      if (!flags.length) return 0;
      this.vm.writeIntList(reference as readonly number[], offset, flags);
      return 1;
    }
    const png = this.captureBuffer;
    if (!png || (!bmp && count)) return 0;
    const flags = bmp && Array.isArray(reference) && count
      ? this.vm.readIntList(reference as readonly number[], offset, count)
      : [];
    const bytes = bmp ? await this.display.captureBmp(png, flags) : png;
    if (withDialog) {
      const basename = filename.split(/[\\/]/).at(-1) || 'siglus-capture.' + format;
      const file = new File([new Uint8Array(bytes)], basename, {type: 'image/' + format});
      const exported = await this.configuration.shareCapture(png, undefined, file, caption);
      this.display.stage.focus({preventScroll: true});
      return Number(exported);
    }
    if (!key || !this.saveStore) return 0;
    await this.saveStore.update((records) => { records.set(key, bytes); });
    return 1;
  }

  private async updateSlots(
    slots: Map<number, PlayerSave>,
    changes: [number, PlayerSave | undefined][],
  ): Promise<void> {
    const kind =
      slots === this.saves
        ? 'saves:'
        : slots === this.quickSaves
          ? 'quick-saves:'
          : 'end-saves:';
    const encoder = new TextEncoder();
    const stored = changes.map(
      ([slot, save]) =>
        [kind + slot, save ? encoder.encode(JSON.stringify(save)) : undefined] as const,
    );
    await this.saveStore!.update((records) => {
      for (const [key, value] of stored) {
        if (value) records.set(key, value);
        else records.delete(key);
      }
    });
    for (const [slot, save] of changes) {
      if (save) slots.set(slot, save);
      else slots.delete(slot);
    }
  }

  private newestSlot(
    slots: Map<number, PlayerSave>,
    start = 0,
    count = Infinity,
    base = 0,
  ): number {
    // Native scans (overall 0x6b2630 / ranged 0x65d040): iterate absolute
    // slots ascending from `start` for `count` steps (overall form scans
    // the whole range), skipping slot<0 and absolute>=bound and missing
    // saves; ranged count<=0 -> -1. Accept candidate iff (time,title) >=
    // best (compare 0x65c760: time fields +8..+0x24 lexicographic, then
    // UTF-16 title at +0x428; exact tie accepts the later slot).
    if (count <= 0) return -1;
    const saveCnt = this.saveCount('SAVE.CNT', 10, 10000);
    const bound =
      base === 0 ? saveCnt : saveCnt + this.saveCount('QUICK_SAVE.CNT', 3, 10000) + this.saveCount('END_SAVE.CNT', 0, 1);
    const steps = count === Infinity ? bound - base : count;
    let newest = -1;
    let bestTimestamp = -Infinity;
    let bestTitle = '';
    for (let i = 0; i < steps; i++) {
      const slot = start + i;
      if (slot < 0) continue;
      const absolute = base + slot;
      if (absolute < 0 || absolute >= bound) continue;
      const save = slots.get(slot);
      if (!save) continue;
      const timestamp = save.timestamp ?? 0;
      const title = save.title ?? '';
      if (newest < 0 || timestamp > bestTimestamp || (timestamp === bestTimestamp && title >= bestTitle)) {
        newest = slot;
        bestTimestamp = timestamp;
        bestTitle = title;
      }
    }
    return newest;
  }

  private saveTitle = '';

  private loadSave(save: PlayerSave): never {
    return this.vm.requestLoad(save.vm, () => this.restoreSave(save));
  }

  private async restoreSave(save: PlayerSave): Promise<void> {
    this.display.clearPreloadedMovie?.();
    this.skip = false;
    this.readSkipEnabled = false;
    this.autoSkipEnabled = false;
    this.autoEnabled = false;
    // Native 0x6321f0 -> 0x5bb740: game load/reset reinitializes G_excall and modal state.
    await this.releaseSystemObjects();
    this.display.clearEdits?.();
    if (this.selectionSaves) this.selectionSaves.length = 0;
    this.stagedSelectionSave = undefined;
    this.activeGroups.clear();
    this.cancelGroups.clear();
    this.groupCancelSe?.clear();
    this.decisions.clear();
    this.lastGroupResults?.clear();
    this.lastGroupActions?.clear();
    this.groupHitNos?.clear();
    this.groupPushedNos?.clear();
    this.display.syncObjectButtonGroups(this.activeGroups);
    this.timeStopped = false;
    this.userMessageHidden = false;
    this.messageHidden = false;
    this.systemSkipDisabled = save.controls?.systemSkipDisabled ?? false;
    this.quakeStopped = save.controls?.quakeStopped ?? false;
    this.display.setScenePaused(false);
    this.display.setMessageDisplayed(true);
    this.display.stage.style.cursor = '';
    this.savePoint = save;
    this.sceneCounters.clear();
    this.clearDayObjects();
    if (save.vm.frames.at(-1)?.scene === '__sys_day_change') this.beginDayObjects();
    const savedHistory = save.history ?? [];
    const historyStart = Math.max(0, savedHistory.length - this.historyCapacity());
    this.backlog.splice(0, this.backlog.length, ...savedHistory.slice(historyStart));
    this.historyNext = save.historyNext ?? false;
    let restoredCurrent: HistoryPoint | undefined;
    for (const [index, point] of save.historyPoints ?? []) {
      const entry = this.backlog[index - historyStart];
      if (entry) {
        this.historyPoints.set(entry, point);
        restoredCurrent = point;
      }
    }
    if (restoredCurrent) this.msgbackCurrentPoint = restoredCurrent;
    this.pageVoices = [...(save.messagePause?.voices ?? [])];
    this.voiceAutoWaitBypassWindow = undefined;
    this.pageReadFlags = [...(save.messagePause?.readFlags ?? [])];
    this.revealWholePage = false;
    this.systemMenuEnabled = save.controls?.systemMenu ?? true;
    this.messageButtonsEnabled = save.controls?.messageButtons ?? true;
    this.disabledMessageButtons.clear();
    for (const id of save.controls?.disabledButtons ?? []) this.disabledMessageButtons.add(id);
    this.skipAllowed = save.controls?.controlSkip ?? true;
    this.skipUnreadOverride = save.controls?.skipUnread;
    this.joypadModeOverride = save.controls?.joypadModeOverride ?? -1;
    this.scriptFlag96 = save.controls?.scriptFlag96 ?? false;
    this.mouseCursorNo = save.controls?.mouseCursorNo ?? 0;
    if (this.scriptFont || save.controls?.scriptFont) {
      this.scriptFont = save.controls?.scriptFont && {...save.controls.scriptFont};
      this.applyMessageFont();
    }
    this.backButtonGroups.clear();
    for (const [group, cancel] of save.controls?.backButtonGroups ?? [])
      this.backButtonGroups.set(group, cancel);
    this.scriptMessageAnimationsDisabled = save.controls?.messageAnimationsOff ?? false;
    this.scriptMsgBackDisabled = save.controls?.scriptMsgBackDisabled ?? false;
    this.scriptHistoryRecordingDisabled = save.controls?.scriptHistoryRecordingDisabled ?? false;
    this.scriptAutoSavePointDisabled = save.controls?.scriptAutoSavePointDisabled ?? false;
    this.shortcutDisabled = save.controls?.shortcutDisabled ?? false;
    this.syscomMenus = save.controls?.syscomMenus && {...save.controls.syscomMenus};
    for (const [menu, legacy] of [
      ['HIDE_MWND', save.controls?.hideMwndEnabled],
      ['MSG_BACK', save.controls?.msgBackEnabled],
      ['SAVE', save.controls?.save],
      ['LOAD', save.controls?.load],
    ] as const) {
      if (!this.syscomMenus?.[menu] && legacy !== undefined) {
        const [exists] = this.syscomMenuFlags(menu);
        this.syscomMenus = {...this.syscomMenus, [menu]: [exists, legacy]};
      }
    }
    if (!this.syscomMenus?.RETURN_SEL && save.controls?.selectionReturnFlags) {
      const [enabled, exists] = save.controls.selectionReturnFlags;
      this.syscomMenus = {...this.syscomMenus, RETURN_SEL: [exists, enabled]};
    }
    if (!this.syscomMenus?.RETURN_MENU && save.controls?.returnMenu) {
      const [enabled, visible] = save.controls.returnMenu;
      this.syscomMenus = {...this.syscomMenus, RETURN_MENU: [visible, enabled]};
    }
    this.lastKoeNo = save.controls?.lastKoeNo ?? -1;
    this.lastKoeChar = save.controls?.lastKoeChar ?? -1;
    this.scriptHideMwndDisabled = save.controls?.scriptHideMwndDisabled ?? false;
    this.mwndBtnTouchEnabled = save.controls?.mwndBtnTouchEnabled ?? true;
    this.endMsgByKeyDisabled = save.controls?.endMsgByKeyDisabled ?? false;
    this.scriptMessageNowait = save.controls?.scriptMessageNowait ?? false;
    this.cgTableDisabled = save.controls?.cgTableDisabled ?? false;
    this.scriptKoeDontStopOn = save.controls?.scriptKoeDontStopOn ?? false;
    this.scriptKoeDontStopOff = save.controls?.scriptKoeDontStopOff ?? false;
    this.scriptBgmFade = save.controls?.scriptBgmFade ?? false;
    this.audio.setScriptBgmFade?.(this.scriptBgmFade);
    this.scriptMsgBackDispOff = save.controls?.scriptMsgBackDispOff ?? false;
    this.scriptFlag68 = save.controls?.scriptFlag68 ?? false;
    this.scriptFlag69 = save.controls?.scriptFlag69 ?? false;
    this.scriptFlag70 = save.controls?.scriptFlag70 ?? false;
    this.scriptMouseCursorHideOnoff = save.controls?.scriptMouseCursorHideOnoff ?? -1;
    this.scriptMouseCursorHideTime = save.controls?.scriptMouseCursorHideTime ?? -1;
    this.mwndWindowOverrides?.clear();
    for (const [win, ov] of save.mwndWindowOverrides ?? []) {
      this.mwndWindowOverrides?.set(win, {
        ...(ov.pos ? {pos: [ov.pos[0], ov.pos[1]] as [number, number]} : {}),
        ...(ov.size ? {size: [ov.size[0], ov.size[1]] as [number, number]} : {}),
        ...(ov.mojiCnt ? {mojiCnt: [ov.mojiCnt[0], ov.mojiCnt[1]] as [number, number]} : {}),
        ...(ov.layer !== undefined ? {layer: ov.layer} : {}),
        ...(ov.order !== undefined ? {order: ov.order} : {}),
      });
    }
    this.skipTriggerArmed = false;
    this.skipTriggerFired = false;
    this.msgAsyncMode = false;
    this.msgAsyncModeOnce = false;
    this.scriptAutoMode = false;
    this.scriptAutoModeMojiWait = -1;
    this.scriptAutoModeMinWait = -1;
    this.scriptMwndOpenAnimeForce = false;
    this.keyWaitDisabled = false;
    this.localExtraSwitches.clear();
    for (const [index, value] of save.controls?.localExtraSwitches ?? [])
      this.localExtraSwitches.set(index, value);
    this.localExtraSwitchEnable.clear();
    for (const [index, value] of save.controls?.localExtraSwitchEnable ?? [])
      this.localExtraSwitchEnable.set(index, value);
    this.localExtraSwitchExist.clear();
    for (const [index, value] of save.controls?.localExtraSwitchExist ?? [])
      this.localExtraSwitchExist.set(index, value);
    this.localExtraModeValues.clear();
    for (const [index, value] of save.controls?.localExtraModeValues ?? [])
      this.localExtraModeValues.set(index, value);
    this.localExtraModeEnable.clear();
    for (const [index, value] of save.controls?.localExtraModeEnable ?? [])
      this.localExtraModeEnable.set(index, value);
    this.localExtraModeExist.clear();
    for (const [index, value] of save.controls?.localExtraModeExist ?? [])
      this.localExtraModeExist.set(index, value);
    this.excallFlags.clear();
    this.excallFlagSize = undefined;
    for (const [slot, val] of save.excallFlags ?? []) this.excallFlags.set(slot, val);
    (this.worldsByPage ??= new Map()).clear();
    for (const [page, worlds] of save.worlds ?? []) {
      const restored: SiglusWorld[] = [];
      for (const w of worlds) {
        restored.push({
          ...w,
          values: [...w.values],
          flags: [...w.flags],
          intEvents: new Map(
            (w.intEvents ?? []).map(([k, ev]) => {
              const started = performance.now() - ev.elapsed;
              return [
                k,
                {
                  mode: ev.mode,
                  from: ev.from,
                  target: ev.target,
                  duration: ev.duration,
                  delay: ev.delay,
                  easing: ev.easing,
                  started,
                  endAt: started + Math.max(0, ev.duration + ev.delay),
                },
              ] as [string, ObjectIntEvent];
            }),
          ),
        });
      }
      this.worldsByPage.set(page, restored);
    }
    (this.btnSelItemsByPage ??= new Map()).clear();
    for (const [page, items] of save.btnSelItems ?? []) {
      const restored: {name: string; objects?: Map<number, DrawObject>}[] = [];
      for (const item of items) {
        restored.push({
          name: item.name,
          objects: item.objects
            ? new Map(
                await Promise.all(
                  item.objects.map(async ([id, obj]) => [id, await this.deserializeDrawObject(obj)] as [number, DrawObject]),
                ),
              )
            : undefined,
        });
      }
      this.btnSelItemsByPage.set(page, restored);
    }
    this.namaeValues.clear();
    for (const [slot, val] of save.namaeValues ?? []) this.namaeValues.set(slot, val);
    if (save.namaeIds) {
      this.namaeIds.clear();
      for (const [key, id] of save.namaeIds) this.namaeIds.set(key, id);
    }
    this.messageFilterFiles.clear();
    this.display.clearMessageFilterFiles();
    for (const [mwIdx, file] of save.messageFilterFiles ?? []) {
      this.messageFilterFiles.set(mwIdx, file);
      await this.display.setMessageFilterFile(mwIdx, file);
    }
    this.messageFrameFiles.clear();
    this.display.clearMessageFrameFiles();
    for (const [mwIdx, file] of save.messageFrameFiles ?? []) {
      this.messageFrameFiles.set(mwIdx, file);
      await this.display.setMessageFrameFile(mwIdx, file);
    }
    const savedOffsets = new Map(save.messageButtonOffsets);
    const offsetKeys = new Set([...this.messageButtonOffsets.keys(), ...savedOffsets.keys()]);
    this.messageButtonOffsets.clear();
    for (const key of offsetKeys) {
      const offsets = savedOffsets.get(key);
      if (offsets) this.messageButtonOffsets.set(key, offsets.slice());
      const [mwStr, btnStr, axisStr] = key.split('.');
      const axis = Number(axisStr) === 54 ? 'x' : 'y';
      this.display.offsetMessageButton(
        Number(mwStr),
        Number(btnStr),
        axis,
        offsets?.reduce((sum, v) => sum + v, 0) ?? 0,
        undefined,
        'rep',
      );
    }
    await this.display.restoreObjectMasks(save.objectMasks);
    for (const active of this.pcmEvents.values()) active.cancel();
    this.pcmEvents.clear();
    const restoreNow = performance.now();
    this.frameActions.clear();
    this.frameActionCounters.clear();
    for (const {elapsed, counter, ...action} of save.frameActions ?? []) {
      const key = action.path.join('.');
      this.frameActions.set(key, {...action, started: restoreNow - elapsed, modalFront: false});
      if (counter) {
        this.frameActionCounters.set(key, {
          ...counter,
          start: restoreNow + counter.start,
          pausedAt: counter.pausedAt === undefined ? undefined : restoreNow + counter.pausedAt,
          range: counter.range && {...counter.range},
        });
      }
    }
    this.pendingButtonCalls.length = 0;
    this.messagePointerAction = save.messagePointerAction
      ? {...save.messagePointerAction}
      : undefined;
    this.messagePointerChanged = false;
    this.maskEvents.clear();
    for (const [key, savedEv] of save.maskEvents ?? []) {
      const started = restoreNow - savedEv.elapsed;
      const ev: ObjectIntEvent = {
        mode: savedEv.mode,
        from: savedEv.from,
        target: savedEv.target,
        duration: savedEv.duration,
        delay: savedEv.delay,
        easing: savedEv.easing,
        started,
        endAt: savedEv.mode === 0 ? started + savedEv.duration + savedEv.delay : Infinity,
      };
      this.maskEvents.set(key, ev);
      const dot = key.lastIndexOf('.');
      const slot = Number(key.slice(0, dot));
      const axis = key.slice(dot + 1) as 'x' | 'y';
      if (Number.isInteger(slot) && (axis === 'x' || axis === 'y')) {
        this.display.setObjectMaskEvent?.(slot, axis, ev);
      }
    }
    this.stageEffects.clear();
    const savedEffectEvents = new Map(save.stageEffectEvents ?? []);
    for (const [key, entries] of save.stageEffects ?? []) {
      const props = new Map(entries);
      const events = new Map<number, ObjectIntEvent>();
      for (const [prop, savedEv] of savedEffectEvents.get(key) ?? []) {
        const started = restoreNow - savedEv.elapsed;
        events.set(prop, {
          mode: savedEv.mode,
          from: savedEv.from,
          target: savedEv.target,
          duration: savedEv.duration,
          delay: savedEv.delay,
          easing: savedEv.easing,
          started,
          endAt: savedEv.mode === 0 ? started + savedEv.duration + savedEv.delay : Infinity,
        });
      }
      this.stageEffects.set(key, {props, events});
    }
    this.applyScreenEffects();
    this.display.finishWipe();
    this.pendingWipe = undefined;
    this.objects[0]!.clear();
    this.objects[1]!.clear();
    if (save.stageObjects) {
      for (const [id, savedObj] of save.stageObjects[0]) {
        this.objects[0]!.set(id, await this.deserializeDrawObject(savedObj, true));
      }
      for (const [id, savedObj] of save.stageObjects[1]) {
        this.objects[1]!.set(id, await this.deserializeDrawObject(savedObj, false));
      }
      this.invalidateMainObjects();
    }
    this.releaseUnusedObjectMovies?.();
    this.messageObjects?.clear();
    for (const [window, savedObjects] of save.messageObjects ?? []) {
      const objs = new Map<number, DrawObject>();
      for (const [id, obj] of savedObjects) objs.set(id, await this.deserializeDrawObject(obj));
      this.messageObjects?.set(window, objs);
    }
    this.messageOpenAnimations?.clear();
    for (const [window, cfg] of save.messageOpenAnimations ?? []) {
      this.messageOpenAnimations?.set(window, {...cfg});
    }
    this.messageCloseAnimations?.clear();
    for (const [window, cfg] of save.messageCloseAnimations ?? []) {
      this.messageCloseAnimations?.set(window, {...cfg});
    }
    this.audio.resetPlayback();
    if (this.pendingLoadSound) {
      this.pendingLoadSound = false;
      void this.playSystemSound(5);
    }
    this.display.endEffect();
    this.stageProperties.clear();
    for (const [key, value] of save.stage) this.stageProperties.set(key, value);
    await this.restoreCastCostumes(save);
    this.pendingBackground = undefined;
    this.stagedBackground = undefined;
    const loadWipeDuration = this.pendingLoadWipe
      ? this.wipeDuration(parseLoadWipeConfig(this.game.config).time)
      : 0;
    this.pendingLoadWipe = false;
    if (save.background) {
      await this.display.setBackground(
        save.background,
        loadWipeDuration,
        undefined,
        false,
        save.sceneCovered,
      );
    } else {
      // A checkpoint can have an empty object page, even if the current scene does not.
      await this.display.show(
        orderedObjects(this.objects[0]!, true),
        loadWipeDuration,
        (button) => this.choose(button),
      );
      this.objectsDirty = false;
      this.objectMoves = undefined;
    }
    await this.cast(save.cast, -1, save.castCostumes);
    await this.display.loadStageEffects(
      save.gans ?? (save.gan ? [save.gan] : []),
      save.movieEffects ?? [],
      save.rectangleEffects ?? [],
    );
    const music = save.bgmPlayback ?? (save.bgm ? {name: save.bgm, loop: true} : undefined);
    await this.audio.restoreBgm(music, save.bgmLevel);
    this.audio.setChannelLevel('voice', save.voiceLevel ?? 255, 0);
    this.audio.setChannelLevel('se', save.seLevel ?? 255, 0);
    await this.audio.restorePcm(save.pcmPlayback ?? []);
    for (const [slot, ev] of save.pcmEvents ?? []) {
      if (ev.mode === 'oneshot' || ev.mode === 'loop') {
        this.startPcmEventSequence(slot, ev.pcmchNo, ev.entries, ev.options, ev.mode === 'loop');
      } else {
        this.startPcmEventRandom(slot, ev.pcmchNo, ev.entries, ev.options);
      }
    }
    this.speed = save.controls?.messageSpeedOverride ?? (save.speed || -1);
    this.saveTitle = save.title ?? '';
    this.messageFaces.clear();
    for (const [window, savedFaces] of save.messageFaces ?? []) {
      const faces = new Map<number, DrawObject>();
      for (const [id, face] of savedFaces) faces.set(id, await this.deserializeDrawObject(face));
      this.messageFaces.set(window, faces);
    }
    const waitsForInput = save.waitsForInput ?? true;
    if (waitsForInput) {
      const message = save.message;
      const faceCostume = message.face
        ? (message.faceCostume ?? (await this.spriteCostume(message.face, 0, 1)))
        : undefined;
      await this.display.loadMessage({...message, faceCostume});
      const faces = this.messageFaces.get(message.index);
      if (faces?.size) await this.display.showMessageFaces(orderedObjects(faces));
      this.pageCharacters = save.message.text.reduce(
        (count, {text}) => count + Array.from(text.replaceAll('\n', '')).length,
        0,
      );
      this.pageAlreadyRead =
        !save.messagePause ||
        this.pageReadFlags.every(({scene, flag}) => this.readFlags.get(scene)?.has(flag));
    } else {
      this.display.closeMessage();
      this.display.restoreMessageTextColors(save.message.textColors);
      this.display.repPosition(...(save.message.position ?? [0, 0]));
      this.display.setMessageSlide(save.message.slideTime);
    }
    this.pendingText = waitsForInput;
    this.messageObjectsDirty = true;
    const loadAfter = this.game.config.get('LOAD_AFTER_CALL');
    if (loadAfter) {
      const [, scene, entry] = loadAfter.split('"');
      if (scene) {
        const label = entry?.replace(/^\s*,\s*/, '').trim();
        await this.vm.callScene(scene, Number(label || 0));
      }
    }
    await this.renderObjects();
    await this.renderMessageObjects();
    this.savePoint = {...save, vm: this.vm.checkpoint()};
    this.root.dataset.loaded = 'true';
    if (waitsForInput) {
      this.root.dataset.page = String(++this.pages);
      this.tracePage();
      await this.waitAtPage();
      if (!save.messagePause) this.messageFaces.delete(save.message.index);
    }
    this.pendingText = Boolean(save.messagePause);
  }

  // Sticky hit fields (+0x1cc/+0x1d0): updated only when the live button
  // state hits this group (writes at 0x602976/0x602a00 during input update).
  private stickyHitNo(group: number): number {
    const live = this.display.buttonState(group, false);
    if (live >= 0) (this.groupHitNos ??= new Map()).set(group, live);
    return this.groupHitNos?.get(group) ?? -1;
  }

  private stickyPushedNo(group: number): number {
    const live = this.display.buttonState(group, true);
    if (live >= 0) (this.groupPushedNos ??= new Map()).set(group, live);
    return this.groupPushedNos?.get(group) ?? -1;
  }

  private choose(target: NonNullable<DrawObject['button']>, cancelled = false): void {
    const {id, group, seNo, buttonCall} = target;
    // disc-121: anemoi 1.1.141.3 0x602a55..0x602a82 and 0x5d19ac..0x5d19e9
    // deactivate the group as part of deciding and keep the decision readable.
    if (!this.activeGroups.delete(group)) return;
    // Cancel copies the sticky last-hit field (+0x1cc -> +0x13c at 0x5d19e9),
    // then decide/cancel blocks reset both sticky fields to -1.
    const resultButton = cancelled ? this.stickyHitNo(group) : id;
    this.cancelGroups.delete(group);
    this.skip = false;
    if (seNo !== undefined && seNo >= 0) void this.playButtonSound(seNo, 'decide');
    this.decisions.set(group, id);
    // disc-122: 0x602a78 and 0x5d19df write the result code; the adjacent
    // field holds the decided button or the button under the pointer on cancel.
    this.lastGroupResults.set(group, cancelled ? -1 : 1);
    this.lastGroupActions.set(group, resultButton);
    this.groupHitNos?.delete(group);
    this.groupPushedNos?.delete(group);
    this.display.syncObjectButtonGroups(this.activeGroups);
    if (buttonCall) this.pendingButtonCalls.push(buttonCall);
    this.decisionReady?.();
    if (this.waitingForPage && this.frameActions.size) this.wait?.(6);
  }

  private groupCommand(
    group: number,
    command: number,
    args: readonly Argument[] = [],
    propKeyPrefix?: string,
  ): Value | undefined {
    const baseGroup = group >= 100_000 ? group - 100_000 : group;
    switch (command) {
      case 2: // start (1.1.141.3 0x5668e0 -> 0x5d1900: clears cancel flag and resets decided = -2)
      case 10: // start_cancel (0x5668e0: sets cancel flag +0x143=1, cancel_se_no +0x130, and resets decided = -2)
        this.activeGroups.add(group);
        if (command === 10) {
          this.cancelGroups.add(group);
          const cancelSe = args.length >= 1 ? Number(args[0]) | 0 : -1;
          if (cancelSe >= 0) this.groupCancelSe.set(group, cancelSe);
          else this.groupCancelSe.delete(group);
        } else {
          this.cancelGroups.delete(group);
          this.groupCancelSe.delete(group);
        }
        this.decisions.delete(group);
        this.lastGroupResults.delete(group);
        this.lastGroupActions.delete(group);
        // Start leaf 0x5d193c/0x5d1946 resets sticky hit/pushed fields to -1;
        // 0x5d1900 resets only cancel_priority (+0x12c), order/layer persist.
        this.groupHitNos?.delete(group);
        this.groupPushedNos?.delete(group);
        if (propKeyPrefix) this.groupProps?.delete(`${propKeyPrefix}.14`);
        this.display.syncObjectButtonGroups(this.activeGroups);
        return 0;
      case 3: // get_decided_no (0x566ab4)
        return this.decisions.get(group) ?? -2;
      case 15:
        // get_result (0x566ac4, +0x138)
        return this.lastGroupResults.get(group) ?? 0;
      case 16:
        // get_result_button_action (0x566ad4, +0x13c)
        return this.lastGroupActions.get(group) ?? 0;
      case 4: // init (1.1.141.3 0x5668e0 -> 0x5d1860: also resets order/layer/cancel_priority +0x124..+0x12c)
      case 5: // end
        // disc-123: anemoi 1.1.141.3 0x566a7e only clears the active flag and decision.
        this.activeGroups.delete(group);
        this.cancelGroups.delete(group);
        this.groupCancelSe.delete(group);
        this.decisions.delete(group);
        if (command === 4) {
          this.lastGroupResults.delete(group);
          this.lastGroupActions.delete(group);
          // Init leaf 0x5d18c8/0x5d18d2 resets sticky hit/pushed fields.
          this.groupHitNos?.delete(group);
          this.groupPushedNos?.delete(group);
          for (const key of [...this.groupProps.keys()]) {
            const isEx = group >= 100_000;
            if (isEx ? key.startsWith('65.') && key.includes(`.6.-1.${baseGroup}.`) : !key.startsWith('65.') && key.includes(`.6.-1.${baseGroup}.`)) {
              this.groupProps.delete(key);
            }
          }
        }
        this.display.syncObjectButtonGroups(this.activeGroups);
        return 0;
      case 6: // get_hit_no (+0x1cc sticky field read at 0x566a94)
        return this.stickyHitNo(group);
      case 7: // get_pushed_no (+0x1d0 sticky field read at 0x566aa4)
        return this.stickyPushedNo(group);
      case 8: // order (+0x124): al_id 0=get / 1=set elem0 (0x566ae4)
      case 13: // layer (+0x128): (0x566b12)
      case 14: { // cancel_priority (+0x12c): (0x566b39)
        if (!propKeyPrefix) return undefined;
        const key = `${propKeyPrefix}.${command}`;
        if (args.length === 0) return this.groupProps.get(key) ?? 0;
        if (args.length === 1) {
          this.groupProps.set(key, Number(args[0]) | 0);
          return undefined;
        }
        return undefined;
      }
    }
    return undefined;
  }

  private async selectGroup(
    group: number,
    cancel: boolean,
    args: readonly Argument[] = [],
    propKeyPrefix?: string,
  ): Promise<number> {
    this.groupCommand(group, cancel ? 10 : 2, args, propKeyPrefix);
    try {
      await this.renderObjects();
      for (;;) {
        const result = this.groupCommand(group, 3);
        if (typeof result === 'number' && result !== -2) return result;
        await this.nextInput();
      }
    } finally {
      this.groupCommand(group, 5);
    }
  }

  private resetButtonGroups(excall: boolean): void {
    // anemoi 1.1.141.3 0x566580 -> 0x566ce0 frees the group list, including
    // decisions retained by groups that have already deactivated.
    const groups = new Set([...this.activeGroups, ...this.decisions.keys(), ...this.lastGroupResults.keys()]);
    for (const group of groups) {
      if ((group >= 100_000) === excall) this.groupCommand(group, 4);
    }
  }

  private async flushButtonCalls(): Promise<void> {
    if (this.flushingButtonCalls || !this.pendingButtonCalls.length) return;
    this.flushingButtonCalls = true;
    try {
      while (this.pendingButtonCalls.length) {
        const call = this.pendingButtonCalls.shift()!;
        await this.vm.callScene(call.scene, call.command, []);
      }
    } finally {
      this.flushingButtonCalls = false;
    }
  }

  private async nextInput(forceYield = false): Promise<number> {
    if (this.pendingButtonCalls.length) await this.flushButtonCalls();
    if (!forceYield && !this.systemCallActive && !this.activeGroups.size)
      return 0;
    // The script polls group state, then calls input.next to yield between samples.
    // Wake on a decision or on the next frame so polling scripts can keep animating.
    const signal = this.controller.signal;
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const finish = (): void => {
        cancelTimer();
        signal.removeEventListener('abort', abort);
        this.decisionReady = undefined;
        resolve();
      };
      const abort = (): void => {
        cancelTimer();
        this.decisionReady = undefined;
        reject(signal.reason);
      };
      const cancelTimer = scheduleFrameDeadline(16, finish);
      this.decisionReady = finish;
      signal.addEventListener('abort', abort, {once: true});
    });
    if (this.pendingButtonCalls.length) await this.flushButtonCalls();
    return 0;
  }

  private wipeDuration(ms: number): number {
    return this.skipping || this.systemOption('NO_WIPE_ANIME_ONOFF') ? 0 : ms;
  }

  private proceduralWipeMasks?: Map<string, NonNullable<ReturnType<typeof proceduralWipeMask>>>;

  private proceduralWipe(
    type: number,
    options: readonly number[],
  ): ReturnType<typeof proceduralWipeMask> {
    const masks = (this.proceduralWipeMasks ??= new Map());
    const key = `${type}:${options.map((value) => value | 0).join(',')}`;
    const cached = masks.get(key);
    if (cached) return cached;
    const mask = proceduralWipeMask(type, 256, 144, options);
    if (mask) {
      masks.set(key, mask);
      if (masks.size > 32) masks.delete(masks.keys().next().value!);
    }
    return mask;
  }

  private canSkipWipe(): boolean {
    // 1.1.141.3 0x6b3800 lines 87-90: key_wait_mode 0 disables skip, 1 forces skip,
    // any other value (default -1) uses system config SKIP_WIPE_ANIME_ONOFF (+0x196).
    if (this.wipeKeyWaitMode === 0) return false;
    if (this.wipeKeyWaitMode === 1) return true;
    return this.systemOption('SKIP_WIPE_ANIME_ONOFF');
  }

  private async runWipeCommand(
    duration: number,
    spec: WipeSpec | undefined,
    waitFlag: boolean,
    speedMode = 0,
    range?: WipeRange,
    keyWaitMode = -1,
    startTime = 0,
  ): Promise<void> {
    this.wipeKeyWaitMode = keyWaitMode;
    // disc-125: anemoi 1.1.141.3 0x630f54..0x630f78 copies the signed start_time
    // to the elapsed clock while retaining the authored total duration.
    const run = this.wipe(duration, spec, speedMode, range, startTime);
    this.pendingWipe = run;
    if (waitFlag) {
      await run;
      if (this.pendingWipe === run) {
        this.pendingWipe = undefined;
        this.wipeKeyWaitMode = -1;
      }
      return;
    }
    void run
      .catch((error) => {
        if (!this.controller.signal.aborted) console.error(error);
      })
      .finally(() => {
        if (this.pendingWipe === run) {
          this.pendingWipe = undefined;
          this.wipeKeyWaitMode = -1;
        }
      });
  }

  private isBackStagePath(path: readonly number[]): boolean {
    return path[0] === 37 || (path[0] === 65 && path[1] === 2);
  }

  private pruneExpiredObjectEvents(object: DrawObject, now: number): void {
    // Native 1.1.141.3 0x5d3d40: completed one-shot events (loop_type==0, cur_time-delay>=duration)
    // transition to loop_type=-1 so create_copy_from and subsequent wipes never replay them.
    if (object.opacity && this.anchoredOpacities?.has(object.opacity)) {
      const elapsed =
        object.opacityElapsed ??
        (object.opacityStarted !== undefined ? Math.max(0, now - object.opacityStarted) : 0);
      if (elapsed >= object.opacity[1] + object.opacity[2]) {
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
      }
    }
    if (object.movement && this.anchoredMovements?.has(object.movement)) {
      const elapsed =
        object.movementElapsed ??
        (object.movementStarted !== undefined ? Math.max(0, now - object.movementStarted) : 0);
      if (elapsed >= object.movement[1] + object.movement[2]) {
        object.movement = undefined;
        object.movementStarted = undefined;
        object.movementElapsed = undefined;
      }
    }
    if (object.horizontalMotion?.anchored) {
      const elapsed =
        object.horizontalMotion.savedElapsed ?? Math.max(0, now - object.horizontalMotion.started);
      if (elapsed >= object.horizontalMotion.duration + object.horizontalMotion.delay) {
        object.horizontalMotion = undefined;
      }
    }
    for (const [field, map] of [
      ['positionEvents', object.positionEvents],
      ['scaleEvents', object.scaleEvents],
    ] as const) {
      if (!map) continue;
      for (const axis of ['x', 'y'] as const) {
        const ev = map[axis];
        if (!ev?.anchored || ev.time.iterations === Infinity) continue;
        const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
        const total = Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0);
        if (elapsed >= total) delete map[axis];
      }
      if (!map.x && !map.y) object[field] = undefined;
    }
    if (object.offsetEvents) {
      for (const axis of ['x', 'y'] as const) {
        const map = object.offsetEvents[axis];
        if (!map) continue;
        for (const [idx, ev] of [...map]) {
          if (!ev.anchored || ev.time.iterations === Infinity) continue;
          const elapsed = Math.max(0, now - ev.started);
          const total = Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0);
          if (elapsed >= total) map.delete(idx);
        }
        if (!map.size) delete object.offsetEvents[axis];
      }
      if (!object.offsetEvents.x && !object.offsetEvents.y) object.offsetEvents = undefined;
    }
    if (object.intEvents) {
      for (const [key, ev] of [...object.intEvents]) {
        if (ev.mode !== 0 || !ev.anchored) continue;
        const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
        if (elapsed >= ev.duration + ev.delay) object.intEvents.delete(key);
      }
    }
    if (object.children) {
      for (const child of object.children.values()) this.pruneExpiredObjectEvents(child, now);
    }
  }

  private reanchorObjectEvents(object: DrawObject, now: number): void {
    // Only unanchored back-stage events start at t=0 on wipe and become anchored.
    // Already-anchored events (copied from front via create_copy_from or wipeCopy) keep their live clock.
    if (object.opacityStarted !== undefined && (!object.opacity || !this.anchoredOpacities?.has(object.opacity))) {
      object.opacityStarted = now;
      object.opacityElapsed = undefined;
      if (object.opacity) (this.anchoredOpacities ??= new WeakSet()).add(object.opacity);
    }
    if (object.movementStarted !== undefined && (!object.movement || !this.anchoredMovements?.has(object.movement))) {
      object.movementStarted = now;
      object.movementElapsed = undefined;
      if (object.movement) (this.anchoredMovements ??= new WeakSet()).add(object.movement);
    }
    if (object.horizontalMotion && !object.horizontalMotion.anchored) {
      object.horizontalMotion.started = now;
      object.horizontalMotion.savedElapsed = undefined;
      object.horizontalMotion.anchored = true;
    }
    if (object.patternCycle && !object.patternCycle.anchored) {
      object.patternCycle.started = now;
      object.patternCycle.savedElapsed = undefined;
      object.patternCycle.anchored = true;
    }
    for (const ev of [
      object.positionEvents?.x,
      object.positionEvents?.y,
      object.scaleEvents?.x,
      object.scaleEvents?.y,
    ]) {
      if (ev && !ev.anchored) {
        ev.started = now;
        ev.savedElapsed = undefined;
        ev.anchored = true;
      }
    }
    for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
      for (const ev of map?.values() ?? []) {
        if (!ev.anchored) {
          ev.started = now;
          ev.anchored = true;
        }
      }
    }
    for (const ev of object.intEvents?.values() ?? []) {
      if (!ev.anchored) {
        ev.started = now;
        ev.savedElapsed = undefined;
        ev.anchored = true;
        if (ev.mode === 0) ev.endAt = now + ev.duration + ev.delay;
      }
    }
    if (object.children) {
      for (const child of object.children.values()) this.reanchorObjectEvents(child, now);
    }
  }

  private async wipe(
    ms: number,
    fan?: WipeSpec,
    speedMode = 0,
    range?: WipeRange,
    startTime = 0,
  ): Promise<void> {
    const wipeNow = performance.now();
    if (this.excallAllocated && this.systemBackObjects) {
      // Native 0x6a7cd0 (C_tnm_wipe::start): when EXCALL is allocated (target=1),
      // wipe exclusively updates G_excall.m_stage_list (systemBackObjects -> systemObjects)
      // without touching the underlying main stage, cast, or message window.
      const back = this.systemBackObjects;
      const copiedIds = new Set<number>();
      if (this.systemObjects) {
        for (const [id, object] of this.systemObjects) {
          if (object.wipeCopy && !back.has(id)) {
            back.set(id, this.copyObject(object));
            copiedIds.add(id);
          }
        }
      }
      this.systemObjects = this.copyObjects(back);
      for (const obj of this.systemObjects.values()) {
        this.reanchorObjectEvents(obj, wipeNow);
        this.pruneExpiredObjectEvents(obj, wipeNow);
      }
      back.clear();
      this.promoteStageEffectsOnWipe(wipeNow, '65.2.', '65.1.');
      this.systemObjectsDirty = false;
    this.systemObjectMoves = undefined;
      if (this.activeGroups.size || this.cancelGroups.size) {
        const liveGroups = new Set<number>();
        const collectGroups = (map?: ReadonlyMap<number, DrawObject>) => {
          if (!map) return;
          for (const obj of map.values()) {
            if (obj.button) liveGroups.add(obj.button.group);
            if (obj.children) collectGroups(obj.children);
          }
        };
        collectGroups(this.systemObjects);
        for (const group of [...this.activeGroups]) {
          if (group >= 100_000 && !liveGroups.has(group)) {
            this.activeGroups.delete(group);
            this.cancelGroups.delete(group);
            this.decisions.delete(group);
          }
        }
      }
      // Promote EXCALL back-stage object frame_actions (65.2.2.-1.<id>...) to front (65.1.2.-1.<id>...)
      if (this.frameActions.size) {
        const promoted: [string, ActiveFrameAction, RealCounter | undefined][] = [];
        for (const [key, action] of [...this.frameActions]) {
          if (action.path[0] === 65 && action.path[1] === 1 && action.path[2] === 2 && action.path[3] === -1) {
            const objId = action.path[4];
            if (objId !== undefined && !copiedIds.has(objId)) {
              this.frameActions.delete(key);
              this.frameActionCounters.delete(key);
            }
          } else if (action.path[0] === 65 && action.path[1] === 2 && action.path[2] === 2 && action.path[3] === -1) {
            this.frameActions.delete(key);
            const counter = this.frameActionCounters.get(key);
            this.frameActionCounters.delete(key);
            const frontPath = [65, 1, ...action.path.slice(2)];
            promoted.push([frontPath.join('.'), {...action, path: frontPath}, counter]);
          }
        }
        for (const [k, a, c] of promoted) {
          this.frameActions.set(k, a);
          if (c) this.frameActionCounters.set(k, c);
        }
      }
      await this.display.showSystemObjects(
        orderedObjects(this.systemObjects),
        (button) => this.choose(button),
        false,
        this.wipeDuration(ms),
        speedMode,
        startTime,
      );
      this.releaseUnusedObjectMovies();
      return;
    }
    this.display.finishWipe();
    const back = this.objects[1]!;
    const copiedIds = new Set<number>();
    // 1.1.141.3 0x616060 lines 203-219: front objects outside (startOrder, startLayer)..(endOrder, endLayer)
    // or marked wipe_copy=1 survive the wipe unless overwritten/erased by an entry in back.
    for (const [id, object] of this.objects[0]!) {
      const order = object.order ?? 0;
      const layer = object.layer ?? 0;
      const inRange =
        !range ||
        ((range.startOrder < order || (range.startOrder === order && range.startLayer <= layer)) &&
          (order < range.endOrder || (order === range.endOrder && layer <= range.endLayer)));
      if ((object.wipeCopy || !inRange) && !back.has(id)) {
        back.set(id, this.copyObject(object));
        copiedIds.add(id);
      }
    }
    // 1.1.141.3 0x616060 lines 210-218: back.wipe_erase (prop 92) clears the slot on front
    // without preserving a front object that had wipe_copy=1.
    for (const [id, backObj] of [...back]) {
      if (backObj.wipeErase && backObj.type === undefined && !backObj.name && !backObj.children?.size) {
        back.delete(id);
      } else if (backObj.wipeErase) {
        backObj.wipeErase = false;
      }
    }
    // Commit front/back swap and frame_action promotion atomically before yielding
    // so wait=0 wipes and subsequent restore/wipe calls never corrupt objects[0].
    const nextFront = this.copyObjects(back);
    for (const obj of nextFront.values()) {
      this.reanchorObjectEvents(obj, wipeNow);
      this.pruneExpiredObjectEvents(obj, wipeNow);
    }
    this.objects[0] = nextFront;
    // 1.1.141.3 0x616060 consumes the prepared back page even if no script has set wipe_copy.
    back.clear();
    this.promoteStageEffectsOnWipe(wipeNow);
    this.objectsDirty = false;
    this.objectMoves = undefined;
    const pendingGroups = this.backButtonGroups.size;
    for (const [group, cancel] of this.backButtonGroups) {
      this.activeGroups.add(group);
      if (cancel) this.cancelGroups.add(group);
      else this.cancelGroups.delete(group);
      this.decisions.delete(group);
      this.lastGroupResults.delete(group);
      this.lastGroupActions.delete(group);
      this.groupHitNos?.delete(group);
      this.groupPushedNos?.delete(group);
    }
    this.backButtonGroups.clear();
    this.pruneDeadButtonGroups();
    if (pendingGroups) this.display.syncObjectButtonGroups(this.activeGroups);
    // Promote back-stage object frame_actions (37.2.-1.<id>...) to front-stage (38.2.-1.<id>...)
    // and drop overwritten front-stage object frame_actions unless preserved via wipeCopy.
    if (this.frameActions.size) {
      const promoted: [string, ActiveFrameAction, RealCounter | undefined][] = [];
      for (const [key, action] of [...this.frameActions]) {
        if (action.modalFront) continue;
        if (action.path[0] === 38 && action.path[1] === 2 && action.path[2] === -1) {
          const objId = action.path[3];
          if (objId !== undefined && !copiedIds.has(objId)) {
            this.frameActions.delete(key);
            this.frameActionCounters.delete(key);
          }
        } else if (action.path[0] === 37 && action.path[1] === 2 && action.path[2] === -1) {
          this.frameActions.delete(key);
          const counter = this.frameActionCounters.get(key);
          this.frameActionCounters.delete(key);
          const frontPath = [38, ...action.path.slice(1)];
          promoted.push([frontPath.join('.'), {...action, path: frontPath}, counter]);
        }
      }
      for (const [k, a, c] of promoted) {
        this.frameActions.set(k, a);
        if (c) this.frameActionCounters.set(k, c);
      }
    }
    // Native 1.1.141.3 0x616060 lines 225-240: stage wipe only swaps/closes a message
    // window when its (order, layer) falls inside (startOrder, startLayer)..(endOrder, endLayer).
    const mwndWindow = this.display.messageWindow;
    const mwndOverride = this.mwndWindowOverrides?.get(mwndWindow);
    const mwndOrder =
      mwndOverride?.order ??
      (this.game?.config ? parseLayerOrders(this.game.config).mwndOrder : 200);
    const mwndLayer = mwndOverride?.layer ?? 0;
    const mwndInRange =
      !range ||
      ((range.startOrder < mwndOrder ||
        (range.startOrder === mwndOrder && range.startLayer <= mwndLayer)) &&
        (mwndOrder < range.endOrder ||
          (mwndOrder === range.endOrder && mwndLayer <= range.endLayer)));
    if (mwndInRange) {
      this.display.closeMessage();
      this.messageFaces?.delete(mwndWindow);
      this.pendingText = false;
      this.pageVoices = [];
    }
    this.currentCast = [];
    this.currentCastCostumes = [];
    if (this.systemBackObjects && this.systemBackObjects.size) {
      if (this.systemObjects)
        for (const [id, object] of this.systemObjects)
          if (object.wipeCopy && !this.systemBackObjects.has(id))
            this.systemBackObjects.set(id, this.copyObject(object));
      this.systemObjects = this.copyObjects(this.systemBackObjects);
      this.systemBackObjects.clear();
      this.systemObjectMoves = undefined;
      this.systemObjectsDirty = true;
      await this.renderObjects();
    }
    await this.display.show(
      orderedObjects(nextFront, true),
      this.wipeDuration(ms),
      (id) => this.choose(id),
      fan,
      speedMode,
      startTime,
    );
    this.releaseUnusedObjectMovies();
  }

  private pruneDeadButtonGroups(visibleOnly = false): void {
    if (!this.activeGroups.size && !this.cancelGroups.size) return;
    const liveGroups = new Set<number>();
    const collectGroups = (map?: ReadonlyMap<number, DrawObject>) => {
      if (!map) return;
      for (const obj of map.values()) {
        if (obj.button && (!visibleOnly || obj.visible)) liveGroups.add(obj.button.group);
        if (obj.children) collectGroups(obj.children);
      }
    };
    collectGroups(this.objects[0]);
    for (const group of [...this.activeGroups]) {
      if (group < 100_000 && !liveGroups.has(group)) {
        this.activeGroups.delete(group);
        this.cancelGroups.delete(group);
        this.decisions.delete(group);
      }
    }
  }

  private clearStageObjectPages(): void {
    this.objects[0]!.clear();
    this.objects[1]!.clear();
    this.backButtonGroups.clear();
    this.objectsDirty = false;
    this.objectMoves = undefined;
    this.pruneDeadButtonGroups();
  }

  private beginDayObjects(): void {
    this.dayStage = true;
    this.clearStageObjectPages();
  }

  private clearDayObjects(): void {
    if (!this.dayStage) return;
    this.clearStageObjectPages();
    this.dayStage = false;
  }

  private resetStageForMenu(): void {
    // Perfect Edition 0x65f5eb -> 0x6321a0 resets both native stage object lists
    // before the menu script builds the next page.
    this.display.clearPreloadedMovie?.();
    this.display.finishWipe();
    this.display.clearEdits?.();
    this.clearStageObjectPages();
    if (this.stageEffects?.size) {
      this.stageEffects.clear();
      this.applyScreenEffects();
    }
    this.maskEvents?.clear();
    this.worldsByPage?.clear();
    this.btnSelItemsByPage?.clear();
    void this.display.restoreObjectMasks?.([]);
    this.display.endEffect?.();
    this.messageObjects?.clear();
    this.messageFaces?.clear();
    this.voiceAutoWaitBypassWindow = undefined;
    this.messageOpenAnimations?.clear();
    this.messageCloseAnimations?.clear();
    this.mwndWindowOverrides?.clear();
    if (this.selectionSaves) this.selectionSaves.length = 0;
    this.stagedSelectionSave = undefined;
    this.timeStopped = false;
    this.systemSkipDisabled = false;
    this.userMessageHidden = false;
    this.messageHidden = false;
    this.quakeStopped = false;
    this.display.setScenePaused?.(false);
    this.display.setMessageDisplayed?.(true);
    if (this.display.stage?.style) this.display.stage.style.cursor = '';
    this.dayStage = false;
    for (const [key, action] of this.frameActions) {
      if (action.path[0] === 37 || action.path[0] === 38) {
        this.frameActions.delete(key);
        this.frameActionCounters.delete(key);
      }
    }
    this.releaseUnusedObjectMovies();
  }

  private async renderObjects(): Promise<void> {
    await this.renderMessageObjects();
    if (this.systemFrontObjectsDirty && this.systemFrontObjects) {
      this.systemFrontObjectsDirty = false;
      await this.display.showSystemObjects(
        orderedObjects(this.systemFrontObjects),
        (button) => this.choose(button),
        true,
      );
    }
    if (this.systemObjectsDirty && this.systemObjects) {
      const moved = this.systemObjectMoves;
      this.systemObjectMoves = undefined;
      this.systemObjectsDirty = false;
      if (!moved || !this.display.updateSystemObjectPositions(moved))
        await this.display.showSystemObjects(orderedObjects(this.systemObjects), (button) =>
          this.choose(button),
        );
    }
    if (this.objectsDirty && !this.timeStopped) {
      const moved = this.objectMoves;
      this.objectMoves = undefined;
      this.objectsDirty = false;
      if (!moved || !this.display.updateStageObjectPositions(moved))
        await this.display.refreshObjects(orderedObjects(this.objects[0]!, true), (button) =>
          this.choose(button),
        );
    }
    this.releaseUnusedObjectMovies();
  }

  private releaseUnusedObjectMovies(): void {
    if (!this.objectMovies?.size) return;
    const used = new Set<SiglusOmvPlayback>();
    const visit = (page?: ReadonlyMap<number, DrawObject>) => {
      for (const object of page?.values() ?? []) {
        if (object.movie) used.add(object.movie);
        if (object.children) visit(object.children);
      }
    };
    for (const page of [
      ...this.objects,
      this.systemObjects,
      this.systemBackObjects,
      this.systemFrontObjects,
    ])
      visit(page);
    for (const movie of this.objectMovies) {
      if (used.has(movie)) continue;
      movie.close();
      this.objectMovies.delete(movie);
    }
  }

  private async renderMessageObjects(): Promise<void> {
    if (!this.messageObjectsDirty) return;
    this.messageObjectsDirty = false;
    const objects = this.messageObjects.get(this.display.messageWindow);
    await this.display.showMessageObjects(objects ? orderedObjects(objects) : []);
    const faces = this.messageFaces.get(this.display.messageWindow);
    await this.display.showMessageFaces(faces?.size ? orderedObjects(faces) : []);
  }

  private copyObjects(objects: Map<number, DrawObject>): Map<number, DrawObject> {
    return new Map([...objects].map(([id, object]) => [id, this.copyObject(object)]));
  }

  private copyObject(object: DrawObject): DrawObject {
    const copiedOpacity = object.opacity
      ? ([...object.opacity] as NonNullable<DrawObject['opacity']>)
      : undefined;
    if (copiedOpacity && object.opacity && this.anchoredOpacities?.has(object.opacity)) {
      (this.anchoredOpacities ??= new WeakSet()).add(copiedOpacity);
    }
    const copiedMovement = object.movement
      ? ([...object.movement] as NonNullable<DrawObject['movement']>)
      : undefined;
    if (copiedMovement && object.movement && this.anchoredMovements?.has(object.movement)) {
      (this.anchoredMovements ??= new WeakSet()).add(copiedMovement);
    }
    return {
      ...object,
      text: object.text && {...object.text},
      number: object.number && {...object.number},
      opacity: copiedOpacity,
      weather: object.weather && {...object.weather, params: {...object.weather.params}},
      gan: object.gan && {...object.gan},
      rect: object.rect && {...object.rect},
      movieMeta: object.movieMeta && {...object.movieMeta},
      button: object.button && {...object.button},
      buttonCall: object.buttonCall && {...object.buttonCall},
      flags: object.flags?.slice(),
      trOffsets: object.trOffsets?.slice(),
      scale: object.scale && ([...object.scale] as [number, number]),
      center: object.center && ([...object.center] as [number, number]),
      centerRep: object.centerRep && ([...object.centerRep] as [number, number]),
      sourceClipBounds: object.sourceClipBounds && ([...object.sourceClipBounds] as [number, number, number, number]),
      colorProps: object.colorProps && {...object.colorProps},
      intEvents: object.intEvents && new Map([...object.intEvents].map(([k, v]) => [k, {...v}])),
      clip: object.clip && [...object.clip],
      positionOffsets: object.positionOffsets && {
        x: object.positionOffsets.x?.slice(),
        y: object.positionOffsets.y?.slice(),
        ...(object.positionOffsets.z ? {z: object.positionOffsets.z.slice()} : {}),
      },
      offsetEventCounts: object.offsetEventCounts && {...object.offsetEventCounts},
      positionEvents: object.positionEvents && {
        x: object.positionEvents.x && {...object.positionEvents.x, time: {...object.positionEvents.x.time}},
        y: object.positionEvents.y && {...object.positionEvents.y, time: {...object.positionEvents.y.time}},
      },
      scaleEvents: object.scaleEvents && {
        x: object.scaleEvents.x && {...object.scaleEvents.x, time: {...object.scaleEvents.x.time}},
        y: object.scaleEvents.y && {...object.scaleEvents.y, time: {...object.scaleEvents.y.time}},
      },
      horizontalMotion: object.horizontalMotion && {...object.horizontalMotion},
      movement: copiedMovement,
      offsetEvents: object.offsetEvents && {
        x: object.offsetEvents.x && new Map([...object.offsetEvents.x].map(([k, v]) => [k, {...v, time: {...v.time}}])),
        y: object.offsetEvents.y && new Map([...object.offsetEvents.y].map(([k, v]) => [k, {...v, time: {...v.time}}])),
      },
      children: object.children && this.copyObjects(object.children),
    };
  }

  private backgroundName(name: string): string {
    const key = name.toLowerCase();
    return /^(?:b_)?bg\d\d$/.test(key) ? key + 'a' : key;
  }

  private clearMainButtonGroups(): void {
    const groups = new Set([...this.activeGroups, ...this.decisions.keys(), ...this.lastGroupResults.keys()]);
    for (const group of groups) {
      if (group < 100_000) {
        this.activeGroups.delete(group);
        this.cancelGroups.delete(group);
        this.groupCancelSe.delete(group);
        this.decisions.delete(group);
        this.lastGroupResults.delete(group);
        this.lastGroupActions.delete(group);
        this.groupHitNos?.delete(group);
        this.groupPushedNos?.delete(group);
      }
    }
    this.display.syncObjectButtonGroups(this.activeGroups);
  }

  private async fade(name: string, transition: number): Promise<void> {
    this.clearDayObjects();
    this.clearMainButtonGroups();
    this.pendingText = false;
    this.display.closeMessage();
    this.display.fadeStageEffects();
    this.stageProperties.set('$bg_name.-1.0', 'none');
    this.stageProperties.set('$bg_set_ready', 0);
    this.stageProperties.set('$bs_name.-1.0', 'none');
    this.pendingBackground = undefined;
    this.stagedBackground = undefined;
    await this.display.setBackground(
      name,
      this.wipeDuration(fadeTimes[transition] ?? 0),
      undefined,
      true,
      true,
    );
    await this.cast([], -1);
  }

  private async background(
    name: string,
    fade: number,
    pan?: SiglusBackground['pan'],
    clearCast = false,
  ): Promise<void> {
    this.clearDayObjects();
    this.clearMainButtonGroups();
    this.pendingText = false;
    this.display.closeMessage();
    this.stageProperties.set('$bg_name.-1.0', name);
    this.stageProperties.set('$bg_name_prev.-1.0', name);
    this.stagedBackground = undefined;
    const resolvedName = this.backgroundName(name);
    this.recordCgSeen(name);
    this.recordCgSeen(resolvedName);
    await this.display.setBackground(
      resolvedName,
      this.wipeDuration(fadeTimes[fade] ?? 0),
      pan,
      clearCast,
    );
  }

  private async restoreCastCostumes(save: PlayerSave): Promise<void> {
    const dressId = this.game.pack.propertyNames.indexOf('$cha_dress');
    if (dressId < 0 || save.stage.some(([key]) => key.startsWith('$cha_dress.'))) return;
    // Older saves kept costume globals in the VM and did not run the costume initializer.
    await this.runOriginalCommand('$bs_dress_init');
    const prefix = (0x7f000000 | dressId) + '.';
    for (const [key, value] of save.vm.globals) {
      if (key.startsWith(prefix)) {
        this.stageProperties.set('$cha_dress.' + key.slice(prefix.length), value);
      }
    }
  }

  private async cast(
    names: string[],
    fade: number,
    costumes?: readonly (string | null)[],
    publish = false,
  ): Promise<void> {
    const resolved = names.map((name) =>
      /^[a-z][a-z0-9]$/i.test(name)
        ? (this.currentCast.find((previous) => spriteActor(previous) === name) ?? 'none')
        : name,
    );
    this.currentCast = resolved;
    this.currentCastCostumes = resolved.map(() => null);
    const placements = resolved.some((name) => !isEmptyStageSlot(name))
      ? await this.castPlacements(resolved)
      : undefined;
    const sprites = [];
    for (const [slot, name] of resolved.entries()) {
      if (isEmptyStageSlot(name)) continue;
      const costume = costumes?.[slot] ?? (await this.spriteCostume(name, slot, 0));
      this.currentCastCostumes[slot] = costume;
      sprites.push({name, costume, ...placements?.[slot]});
    }
    const backdrop = publish ? this.stagedBackground : undefined;
    if (backdrop) this.recordCgSeen(backdrop.name);
    await this.display.showCast(
      sprites,
      this.wipeDuration(fadeTimes[fade] ?? 0),
      publish,
      backdrop,
    );
    if (publish) this.stagedBackground = undefined;
  }

  private async castPlacements(
    names: readonly string[],
  ): Promise<SiglusCastPlacement[] | undefined> {
    const exportIndex = this.game.pack.commandNames.indexOf('$bs_disp_in');
    const scene = this.game.pack.sceneNames[this.game.pack.commandScenes[exportIndex * 2]!];
    if (!this.castAnchors.size || !scene) return;
    const commands = this.game.pack.scene(scene).commandNames;
    const formation = '$$bs_wipe_ready01';
    if (!commands.includes(formation)) return;
    const identifyCast = ['$$bs_far_decide', '$$bs_repeat_decide'];
    const hasLayerCommands = identifyCast.every((command) => commands.includes(command));
    for (let slot = 0; slot < 6; slot++) {
      const name = names[slot] || 'none';
      this.stageProperties.set('$bs_exist_decide.-1.' + slot, isEmptyStageSlot(name) ? 0 : -1);
      this.stageProperties.set('$bs_size_info.-1.' + slot, /^bs([123])_/.exec(name)?.[1] ?? '2');
    }
    if (hasLayerCommands) {
      // Loading and face-only updates can supply a resolved cast independently
      // of the scenario's pending slot names.
      const previous = new Map<string, Value | undefined>();
      for (let slot = 0; slot < 6; slot++) {
        const key = '$bs_name.-1.' + slot;
        previous.set(key, this.stageProperties.get(key));
        this.stageProperties.set(key, names[slot] || 'none');
      }
      try {
        for (const command of identifyCast) await this.vm.callScene(scene, command);
      } finally {
        for (const [key, name] of previous) {
          if (name === undefined) this.stageProperties.delete(key);
          else this.stageProperties.set(key, name);
        }
      }
    }
    await this.vm.callScene(scene, formation);
    return names.map((_, slot) => {
      const objectId = Number(this.stageProperties.get('$bs_cha_num.-1.' + slot) ?? 0);
      const layer = this.stageProperties.get('$chara_layer_next.-1.' + objectId);
      return {
        position: [
          Number(this.stageProperties.get('$bs_posx_next.-1.' + slot) ?? 0),
          Number(this.stageProperties.get('$bs_posy_next.-1.' + slot) ?? 0),
        ],
        drawOrder:
          hasLayerCommands && objectId && layer !== undefined
            ? [Number(layer), objectId]
            : undefined,
      };
    });
  }

  private async spriteCostume(name: string, slot: number, portrait: number): Promise<string> {
    this.stageProperties.set('$bs_name_info.-1.' + slot, spriteActor(name));
    const index = this.game.pack.commandNames.indexOf('$dress_control');
    const scene =
      index >= 0 ? this.game.pack.sceneNames[this.game.pack.commandScenes[index * 2]!] : undefined;
    const arity = scene ? this.vm.commandArity(scene, '$dress_control') : undefined;
    const all: Argument[] = [slot, portrait];
    const params = arity !== undefined && arity < all.length ? all.slice(0, arity) : all;
    await this.runOriginalCommand('$dress_control', params);
    return String(this.stageProperties.get('$bs_dress_info.-1.' + slot) || '01');
  }

  // Native 1.1.141.3 0x5db3f0 sends the premultiplied MOV slot (0..255)
  // linearly: MCI mode trunc(slot*1000/255) on the 0..1000 setaudio scale
  // (0x5db419), WMP mode trunc(slot*100/255) percent via COM slot+0x64
  // (0x5db4fc-0x5db50f) — not the DirectSound dB curve used for BGM/SE.
  // Returns hundredths of a decibel for the shared movie interface.
  private movieAttenuation(): number {
    const slot = Math.max(0, Math.min(255, Math.round(this.audio.volume('MOV') * 255)));
    const gain =
      this.moviePlayer === 'mci'
        ? Math.trunc((slot * 1000) / 255) / 1000
        : Math.trunc((slot * 100) / 255) / 100;
    return gain > 0 ? 2000 * Math.log10(gain) : -10000;
  }

  private applyMovieVolume(): void {
    if (this.movies.playing) this.movies.setVolume?.(this.movieAttenuation());
  }

  private async startMovie(name: string): Promise<void> {
    // 1.1.141.3 0x565100 case 0 (mov.play): starts non-blocking movie playback (0x5daee0).
    this.movieError = undefined;
    this.root.dataset.movie = name;
    this.display.pageControls();
    const attenuation = this.movieAttenuation();
    if (!(await this.movies.play({path: name, attenuation, renderer: 0}))) {
      delete this.root.dataset.movie;
      throw new Error('Missing Siglus movie ' + name);
    }
  }

  private stopMovie(): void {
    // 1.1.141.3 0x565100 case 1 (mov.stop): stops active fullscreen movie (0x5daf30).
    this.movies.close();
    delete this.root.dataset.movie;
  }

  private async movie(name: string, skippable: boolean): Promise<number> {
    this.skip = false;
    this.readSkipEnabled = false;
    this.movieError = undefined;
    this.root.dataset.movie = name;
    this.display.pageControls();
    const attenuation = this.movieAttenuation();
    try {
      // The Windows modes share the browser's container-based player.
      if (!(await this.movies.play({path: name, attenuation, renderer: 0})))
        throw new Error('Missing Siglus movie ' + name);
      let progress: typeof this.movies.progress = null;
      while (this.movies.playing) {
        progress = this.movies.progress ?? progress;
        if (await this.delay(40, skippable)) return 1;
      }
      if (this.movieError) throw this.movieError;
      this.root.dispatchEvent(new CustomEvent('siglus-movie-ended', {detail: {name, ...progress}}));
      return 0;
    } finally {
      this.movies.close();
      delete this.root.dataset.movie;
    }
  }

  private async include(command: SiglusCommand): Promise<Value | undefined> {
    const args = command.args;
    const n = (i: number) => Number(args[i] ?? 0);
    const s = (i: number) => String(args[i] ?? '');
    switch (command.name) {
      case '$sys_set_gsd':
        await this.runOriginalCommand('$sys_set_gsd');
        // Earlier browser profiles may have an initialization flag without this setting.
        if (!this.system.has(1330)) this.property([31, -1, 1330], 1);
        for (const watcher of messageFrameWatchers) {
          const {flag, slot} = watcher;
          if (!this.system.has(flag)) this.property([31, -1, flag], 1);
          if (!this.globalExtraSwitches.has(slot))
            this.globalExtraSwitches.set(slot, Boolean(this.system.get(flag)));
          if (this.system.get(flag) === 0 && this.game.pack.commandNames.includes(watcher.command))
            this.pendingFrameWatchers.add(watcher);
        }
        return 0;
      case '$bg_disp_in':
        await this.background(s(0), n(1), undefined, !n(4));
        if (!n(4)) await this.cast([], -1);
        break;
      case '$bg_set':
        this.stageProperties.set('$bg_name.-1.0', s(0));
        this.pendingBackground = {
          name: s(0),
          pan: {from: [n(2), n(3)], to: [n(2), n(3)], time: 0, scale: [n(6), n(6)]},
        };
        this.stageProperties.set('$bg_set_ready', 1);
        break;
      case '$bg_disp_set':
        if (this.pendingBackground) {
          const {name, pan} = this.pendingBackground;
          // The script uses both "none" and names containing it (for example
          // "b_none" from the blur macro) as empty background slots.
          if (!name.includes('none') && !isEmptyStageSlot(name)) {
            if (this.display.hasStageEffectChanges) {
              this.stagedBackground = {name: this.backgroundName(name), pan};
              this.stageProperties.set('$bg_name_prev.-1.0', name);
            } else await this.background(name, 0, pan);
          }
          this.pendingBackground = undefined;
          this.stageProperties.set('$bg_set_ready', 0);
        }
        break;
      case '$bs_disp_in':
        await this.cast(
          Array.from({length: 6}, (_, i) =>
            String(this.stageProperties.get('$bs_name.-1.' + i) ?? 'none'),
          ),
          Number(this.stageProperties.get('$bs_wipe_set') ?? 0),
          undefined,
          true,
        );
        break;
      case '$$change_bs_only_face': {
        const names = [...this.currentCast];
        for (const [i, value] of args.entries()) {
          const face = String(value);
          if (isEmptyStageSlot(face)) break;
          const index = names.findIndex((name) => spriteActor(name) === spriteActor(face));
          const prefix = index < 0 ? undefined : /^bs\d_/.exec(names[index]!)?.[0];
          names[index < 0 ? i : index] = prefix && !face.startsWith('bs') ? prefix + face : face;
        }
        await this.cast(names, 0, undefined, true);
        break;
      }
      case '$bg_pan':
        await this.background(s(0), n(1), {
          from: [n(2), n(4)],
          to: [n(3), n(5)],
          time: n(8),
          scale: [n(6), n(7)],
        });
        await this.cast([], -1);
        break;
      case '$check_file_exist': {
        const exists = this.game.files.has('g00/' + s(0).toLowerCase() + '.g00');
        this.stageProperties.set('$bg_file_exist', Number(exists));
        this.stageProperties.set('$bg_type', exists ? 1 : 2);
        break;
      }
      case '$auto_save_disp':
        await this.display.autosaveNotice();
        break;
      case '$scene_fade':
        this.audio.stop('bgm', n(3));
        this.audio.stopEffects();
        await this.fade('bg_kuro', n(0));
        await this.delay(n(2), true);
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
        await this.background(s(1), n(0), {from, to, time: n(2)});
        await this.cast([], -1);
        break;
      }
      case '$pcmch_play':
      case '$pcmch_play_loop':
        await this.audio.pcm(
          n(0),
          {resource: s(1), loop: command.name === '$pcmch_play_loop'},
          false,
          Math.max(0, n(2)),
        );
        break;
      case '$pcmch_stop':
        this.audio.stop(`pcm${n(0)}`, Math.max(0, n(1)));
        break;
      case '$bgm_play':
        await this.playBgm(s(0), Math.max(0, n(1)), Math.max(0, n(2)));
        break;
      case '$pcm_stop':
        this.audio.stop('pcm');
        break;
      case '$pcmch_stop_all':
        this.audio.stopPcmChannels();
        break;
      case '$bgm_stop':
        this.audio.stop('bgm', Math.max(0, n(0)));
        break;
      case '$ef_throb_start':
        this.display.throb(n(2));
        break;
      case '$set_face':
        if (!this.pendingText) {
          this.display.clearText();
          this.pageCharacters = 0;
          this.revealWholePage = false;
        }
        await this.display.face(s(0), await this.spriteCostume(s(0), 0, 1));
        this.pendingText = true;
        break;
      case '$sc_recollect':
        // _effect creates a looping child in the requested back-page slot,
        // with the 1024 × 512 frame scaled in thousandths by the scene.
        await this.display.stageMovieEffect({
          slot: n(1),
          name: s(0) === '白' ? 'ef_rec_white00' : 'ef_rec_black00',
          layer: 5000,
          loop: true,
          scale: [
            Math.trunc((this.display.width * 1000) / 1024),
            Math.trunc((this.display.height * 1000) / 512),
          ],
          elapsed: 0,
        });
        break;
      case '$ef_end':
        this.display.retireStageEffects(n(0), n(1));
        this.display.endLayerEffects();
        break;
      case '$sc_sepia':
        this.display.sepia(Boolean(n(0)));
        break;
      case '$fade':
        await this.fade(s(1), n(0));
        break;
      case '$sc_cinemascope': {
        const {width, height} = this.display;
        const thickness = n(0);
        const vertical = n(2) !== 0;
        this.display.stageRectangleEffect({
          slot: vertical ? 164 : 163,
          layer: vertical ? -20 : n(6),
          rectangles: vertical
            ? [[0, 0, thickness, height], [width - thickness, 0, thickness, height]]
            : [[0, 0, width, thickness], [0, height - thickness, width, thickness]],
          rgba: [n(3), n(4), n(5), n(1)],
        });
        break;
      }
      case '$sc_cinemascope_off':
        this.display.retireStageEffects(163, 2);
        break;
      case '$screen_shake':
        // Let the scene select the original parameters for translation quakes.
        if (!n(1) && [0, 1, 3, 4].includes(n(0))) return undefined;
        if (!this.skipping) this.display.shake(n(0));
        if (n(2)) await this.delay(350, true);
        break;
      case '$ef_line_start1':
        await this.display.stageGan({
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
        this.display.dizzy(n(1), n(2));
        break;
      case '$$auto_centering':
        this.display.centerText(Boolean(n(1)));
        break;
      case '$$add_msgback':
        this.addHistory({
          name: s(2),
          text: [{text: s(3)}],
          voices: n(0) < 0 ? [] : [{id: n(0), character: n(1)}],
        });
        break;
      case '$wait_bs_face_change_time':
        await this.delay(n(0), true);
        break;
      case '$wipe':
        if (n(0) === 121) await this.runOriginalCommand('$wipe', [...args]);
        else await this.wipe(fadeTimes[n(0)] ?? 0);
        break;
      default:
        return undefined;
    }
    return 0;
  }

  private readonly backlog: SiglusHistoryEntry[] = [];
  private historyNext = false;
  private readonly historyPoints = new WeakMap<SiglusHistoryEntry, HistoryPoint>();
  private historyTarget?: PlayerSave;
  // Native msgback current snapshot identity (0x66ac50 compares the
  // resolved node against [0xae19e8] current): the last-created or
  // last-loaded history point (Pillar2 #407).
  private historyTargetPoint?: HistoryPoint;
  private msgbackCurrentPoint?: HistoryPoint;
  private historyOpen = false;
  private pageVoices: SiglusHistoryEntry['voices'] = [];
  private voiceAutoWaitBypassWindow?: number;

  private historyCapacity(): number {
    // disc-132: anemoi 1.1.141.3 0x6979b1 defaults HISTORY_CNT to 256.
    // 0x69f2e7..0x69f320 parses %d (0x6be460) and accepts [0, 1024] (else retains 256).
    const count = configIntPrefix(this.game.config.get('MSGBK.HISTORY_CNT'), 256);
    return count >= 0 && count <= 1024 ? count : 256;
  }

  private appendHistory(entry: SiglusHistoryEntry): void {
    this.backlog.push(entry);
    this.historyNext = false;
    // 0x5e3ca0 rotates the oldest entry on every insertion into a full ring.
    const excess = this.backlog.length - this.historyCapacity();
    if (excess > 0) this.backlog.splice(0, excess);
  }

  private clearHistory(): void {
    this.backlog.length = 0;
    this.historyNext = false;
  }

  private addHistory(entry: SiglusHistoryEntry): void {
    if (!entry.text.length) return;
    // 1.1.141.3 0x6a1f20: MWND.nnn.MSG_BACK_INSERT_NL controls whether a new entry opens a
    // separate backlog line or appends to the current backlog entry.
    const insertNl = parseMwndLayout(this.game.config, this.display.messageWindow).msgBackInsertNl;
    const last = this.backlog.at(-1);
    if (!this.historyNext && !insertNl && last && last.name === entry.name) {
      last.text = [...last.text, ...entry.text];
      last.voices = [...last.voices, ...entry.voices];
      return;
    }
    this.appendHistory(entry);
  }

  private replayGeneration = 0;

  private voicePlaybackRate(): number {
    // 1.1.141.3 0x659930: apply voiceSpeedRate (+0x158) when jitan switch matches current mode
    // (switch[1] in auto mode, switch[0] in normal mode); otherwise 100 (1.0x).
    const auto = this.autoEnabled || this.scriptAutoMode;
    return this.voiceSpeedSwitches[auto ? 1 : 0] ? this.voiceSpeedRate / 100 : 1;
  }

  private async messageVoice(command: SiglusCommand, op: 9 | 26 | 27, window: number): Promise<number> {
    const {args, named, readFlag, scene} = command;
    const positional = args.length - named.length;
    const id = Number(positional > 0 ? args[0] : 0);
    const character = positional > 1 ? Number(args[1]) : undefined;
    const namedFlag = (key: number): boolean => {
      const index = named.indexOf(key);
      return index >= 0 && Boolean(Number(args[positional + index]));
    };
    // 1.1.141.3 0x65995e checks the cue's read flag before deciding whether to skip it.
    if (readFlag !== undefined && readFlag >= 0) {
      if (!this.skipUnread && !this.readFlags.get(scene)?.has(readFlag)) this.readSkipEnabled = false;
      this.pageReadFlags.push({scene, flag: readFlag});
    }
    this.pageVoices = [...this.pageVoices, {id, character}];
    // 1.1.141.3 0x659930 lines 470-471: always record latest koe (+0x338/+0x33c) even when skipped or muted.
    this.lastKoeNo = id | 0;
    this.lastKoeChar = character !== undefined ? character | 0 : -1;
    // 0x659976: koe named(1) bypasses skip suppression. named(0) is saved at +0x1fd
    // and bypasses the voice portion of a subsequent auto page wait (0x67da98).
    if (this.voiceMode === 1 || (this.skipping && !(op === 9 && namedFlag(1)))) return 0;
    this.voiceAutoWaitBypassWindow = op === 9 && namedFlag(0) ? window : undefined;
    const rate = this.voicePlaybackRate();
    if (op === 9) {
      this.audio.voiceStart(id, 'voice', character, undefined, rate);
      return 0;
    }
    if (!(await this.playVoiceSafe(id, 'voice', character, rate))) return 0;
    return this.waitAudio('voice', op === 27);
  }

  private async playVoiceSafe(
    id: number,
    channel: string,
    character?: number,
    playbackRate?: number,
  ): Promise<boolean> {
    // 1.1.141.3 0x62f190: koe_mode == 1 (text-only) suppresses voice playback.
    if (this.voiceMode === 1) return false;
    try {
      await this.audio.voice(id, channel, character, undefined, playbackRate);
      return true;
    } catch (error) {
      if (error instanceof MissingSiglusVoiceError) return false;
      throw error;
    }
  }

  private async replayHistoryVoice(entry?: SiglusHistoryEntry): Promise<void> {
    const generation = ++this.replayGeneration;
    if (entry?.voices.length) this.audio.stop('voice');
    for (const {id, character} of entry?.voices ?? []) {
      if (generation !== this.replayGeneration) break;
      if (!(await this.playVoiceSafe(id, 'history-voice', character))) continue;
      await this.audio.waitForEnd('history-voice');
    }
  }

  private async openHistory(): Promise<void> {
    // Native 1.1.102.1 0x6348d4 tests the script's history access flag when opening the log.
    if (this.scriptMsgBackDisabled || !this.backlog.length) return;
    this.readSkipEnabled = false;
    this.autoEnabled = false;
    let focus: SiglusHistoryEntry | undefined;
    for (;;) {
      this.display.setScenePaused(true);
      const savedCursor = this.display.stage.style.cursor;
      // Native 0x621ec0: mouse cursor is always visible while backlog is open.
      this.display.stage.style.cursor = '';
      let selected: SiglusHistoryEntry | undefined;
      try {
        this.historyOpen = true;
        selected = await this.display.showHistory(
          this.backlog,
          (entry, sound) => {
            void (async () => {
              if (sound !== undefined) await this.playButtonSound(sound, 'decide');
              if (entry) await this.replayHistoryVoice(entry);
            })().catch((error) => {
              if (!this.controller.signal.aborted) console.error(error);
            });
          },
          (entry) => this.loadAvailable() && this.historyPoints.has(entry),
          focus,
        );
      } finally {
        this.historyOpen = false;
        this.replayGeneration++;
        this.audio.stop('history-voice');
        this.display.stage.style.cursor = savedCursor;
        this.display.setScenePaused(this.timeStopped);
      }
      if (!selected) return;
      const point = this.historyPoints.get(selected);
      if (!point) return;
      focus = selected;
      const slicedHistory = this.backlog.slice(0, this.backlog.indexOf(selected) + 1);
      const slicedPoints: [number, HistoryPoint][] = [];
      for (const [index, entry] of slicedHistory.entries()) {
        const entryPoint = this.historyPoints.get(entry);
        if (entryPoint) slicedPoints.push([index, entryPoint]);
      }
      this.historyTarget = {
        ...point,
        history: slicedHistory,
        historyPoints: slicedPoints,
      };
      this.historyTargetPoint = point;
      try {
        await this.callSystemScene('MSGBK.LOAD_CALL');
      } finally {
        this.historyTarget = undefined;
        this.historyTargetPoint = undefined;
      }
    }
  }

  private recordBgmListened(name: string): void {
    const key = name.toLowerCase();
    if (this.bgmListened.has(key) || !this.audio.hasBgmTrack(key)) return;
    this.bgmListened.add(key);
    localStorage.setItem(this.game.saveKey + ':bgmtable', JSON.stringify([...this.bgmListened]));
  }

  private async loadCgTable(): Promise<void> {
    if (this.cgTableLoaded) return;
    this.cgTableLoaded = true;
    const raw = this.game.config.get('CGTABLE_FILE')?.split('"')[1];
    if (!raw) return;
    const lower = raw.toLowerCase();
    const file = this.game.files.get(`dat/${lower}`) ?? this.game.files.get(lower);
    if (!file) return;
    const parsed = parseCgTable(new Uint8Array(await file.read(0, file.size)));
    const flags: (number | undefined)[] = [];
    for (const {name, flagNo} of parsed.entries) {
      const valid = flagNo >= 0 && (!this.cgFlagLimit || flagNo < this.cgFlagLimit);
      flags.push(valid ? flagNo : undefined);
      if (valid && name) {
        // Native 0x68a4d0 is insert-if-absent: first entry wins (Pillar2 #339).
        if (!this.cgTable.has(name.toLowerCase())) this.cgTable.set(name.toLowerCase(), flagNo);
        if (!this.cgNameByFlag.has(flagNo)) this.cgNameByFlag.set(flagNo, name);
      }
    }
    this.cgEntryFlags = flags;
  }

  private maskCnt(): number {
    // Native MASK.CNT (preset 16 at 0x69654c; parser 0x69d8c5 %d via
    // 0x6be460, validator 0x6a2d80 signed [0,256] else preset retained).
    const parsed = configIntPrefix(this.game?.config?.get('MASK.CNT'), 16);
    return parsed >= 0 && parsed <= 256 ? parsed : 16;
  }

  private cgFlagCount(): number {
    // Native CGTABLE_FLAG_CNT (preset 1000 at 0x696532, validated [0,10000] at
    // 0x69d7ed, sizes cgtable flag intlist [esi+0x38] at 0x689879).
    const parsed = configIntPrefix(this.game?.config?.get('CGTABLE_FLAG_CNT'), 1000);
    return parsed >= 0 && parsed <= 10000 ? parsed : 1000;
  }

  private freshWorld(): SiglusWorld {
    const world: SiglusWorld = {
      values: [0, 0, -1000, 0, 0, 0, 0, 1, 0],
      extra234: 0,
      extra238: 0,
      flags: [false, false, false, false],
      view240: 0,
      view244: 0,
      view24c: 0,
      extraBc: 0,
      extraC4: 0,
      extra114: 0,
      extra11c: 0,
      id0: 0,
      intEvents: new Map(),
    };
    return world;
  }

  private resetWorld(world: SiglusWorld): void {
    // Native reset leaf 0x617ad0: raw fields zeroed except member2 (-1000
    // at +0x104) and member7 (+0x1e0 = 1); chan structs cleared.
    world.values = [0, 0, -1000, 0, 0, 0, 0, 1, 0];
    world.extra234 = 0;
    world.extra238 = 0;
    world.flags = [false, false, false, false];
    world.view240 = 0;
    world.view244 = 0;
    world.view24c = 0;
    world.extraBc = 0;
    world.extraC4 = 0;
    world.extra114 = 0;
    world.extra11c = 0;
    world.intEvents.clear();
  }

  private evalWorldValue(world: SiglusWorld, chan: number): number {
    const key = `w:${chan}`;
    const ev = world.intEvents.get(key);
    if (ev) {
      const now = performance.now();
      const v = evalObjectIntEvent(ev, now);
      if (v !== undefined) {
        world.values[chan] = siglusTruncateInt32(v);
        if (ev.mode === 0 && now >= ev.endAt) world.intEvents.delete(key);
      }
    }
    return world.values[chan]!;
  }

  private btnSelCommand(
    page: number,
    path: number[],
    args: readonly Argument[],
    command: SiglusCommand,
  ): Promise<Value | undefined> | Value | undefined {
    const n = (i: number) => Number(args[i] ?? 0);
    let items = (this.btnSelItemsByPage ??= new Map()).get(page);
    if (!items) this.btnSelItemsByPage.set(page, (items = []));
    if (path.length === 3) {
      // Receiver 0x5556e0 elem 1: clear-all (0x5560b0) + resize-to-arg0
      // (0x555fe0, grow-only after clear); elem 2: clear-all only.
      if (path[2] === 1) {
        const count = Math.max(0, n(0) | 0);
        this.btnSelItemsByPage.set(
          page,
          Array.from({length: count}, () => ({name: ''})),
        );
        this.releaseUnusedObjectMovies();
        return 0;
      }
      if (path[2] === 2) {
        this.btnSelItemsByPage.set(page, []);
        this.releaseUnusedObjectMovies();
        return 0;
      }
      return undefined;
    }
    if (path[2] !== -1 || path.length < 5) return undefined;
    const item = items[path[3]!];
    if (!item) return path[4] === 0 ? this.objectCommand({...command, path}) : 0;
    if (path[4] !== 0) return undefined;
    return this.objectCommand({...command, path});
  }

  private worldCommand(
    page: number,
    member: number,
    path: number[],
    args: readonly Argument[],
  ): Promise<Value | undefined> | Value | undefined {
    const n = (i: number) => Number(args[i] ?? 0);
    let worlds = (this.worldsByPage ??= new Map()).get(page);
    if (!worlds) this.worldsByPage.set(page, (worlds = []));
    if (member === 8) {
      if (path.length === 3) {
        if (path[2] === 1) {
          // Native 0x566771..0x566782: pushes old count (0-based index of new world).
          const index = worlds.length;
          worlds.push(this.freshWorld());
          return index;
        }
        if (path[2] === 2) {
          if (worlds.length) worlds.pop();
          return 0;
        }
        return undefined;
      }
      if (path[2] !== -1 || path.length < 5) return undefined;
      const world = worlds[path[3]!];
      if (!world) return 0;
      const sub = path[4]!;
      if (sub >= 0 && sub <= 8) {
        if (path.length === 5) {
          if (args.length) {
            world.values[sub] = n(0) | 0;
            return 0;
          }
          return this.evalWorldValue(world, sub);
        }
        return undefined;
      }
      if (sub === 9 || sub === 16) {
        // Spherical recompute (0x56e92c / 0x56ea47): angles are decNow-degrees
        // converted as (arg/10) * [0xa86bf8] in f64, dist arg0 re-multiplied
        // per component; stores via cvttsd2si.
        const dist = n(0);
        const a1 = (n(1) / 10) * 0.01745329238474369;
        const a2 = (n(2) / 10) * 0.01745329238474369;
        const cosA2 = Math.cos(a2);
        const sinA1 = Math.sin(a1);
        const cosA1 = Math.cos(a1);
        const sinA2 = Math.sin(a2);
        if (sub === 9) {
          world.values[0] = siglusTruncateInt32(world.values[3]! - sinA1 * dist * cosA2);
          world.values[1] = siglusTruncateInt32(world.values[4]! + sinA2 * dist);
          world.values[2] = siglusTruncateInt32(world.values[5]! - cosA1 * dist * cosA2);
        } else {
          world.values[3] = siglusTruncateInt32(world.values[0]! + sinA1 * dist * cosA2);
          world.values[4] = siglusTruncateInt32(world.values[1]! + sinA2 * dist);
          world.values[5] = siglusTruncateInt32(world.values[2]! + cosA1 * dist * cosA2);
        }
        return 0;
      }
      if (sub >= 10 && sub <= 12) {
        const base = (sub - 10) * 3;
        world.values[base] = n(0) | 0;
        world.values[base + 1] = n(1) | 0;
        world.values[base + 2] = n(2) | 0;
        return 0;
      }
      if (sub === 13) {
        if (args.length) world.extra234 = n(0) | 0;
        return args.length ? 0 : world.extra234;
      }
      if (sub === 14) return world.id0;
      if (sub === 15) {
        this.resetWorld(world);
        return 0;
      }
      if (sub === 17) {
        if (args.length) {
          const v = n(0) | 0;
          world.extra238 = v < 0 ? 0 : v > 255 ? 255 : v;
          return 0;
        }
        return world.extra238;
      }
      if (sub >= 18 && sub <= 26) {
        const chan = sub - 18;
        if (path.length === 5) return this.evalWorldValue(world, chan);
        const op = path[5]!;
        return this.runObjectIntEvent(
          world as unknown as DrawObject,
          `w:${chan}`,
          op,
          args,
          () => this.evalWorldValue(world, chan),
          (v) => {
            world.values[chan] = v | 0;
          },
        );
      }
      if (sub === 27) {
        world.extraBc = world.values[0]!;
        world.extra114 = world.values[2]!;
        world.view240 = n(2) | 0;
        world.view244 = n(3) | 0;
        world.view24c = n(4) | 0;
        world.values[0] = n(0) | 0;
        world.extraC4 = world.values[0]!;
        world.values[2] = n(1) | 0;
        world.extra11c = world.values[2]!;
        return 0;
      }
      if (sub >= 28 && sub <= 31) {
        if (args.length) world.flags[sub - 28] = n(0) !== 0;
        return args.length ? 0 : Number(world.flags[sub - 28]!);
      }
      return undefined;
    }
    return undefined;
  }

  private recordCgSeen(name: string): void {
    if (this.cgTableDisabled || !name || !this.cgTable.size) return;
    let changed = false;
    const mark = (candidate: string) => {
      const flagNo = this.cgTable.get(candidate.toLowerCase());
      if (flagNo !== undefined && !this.cgFlags.has(flagNo)) {
        this.cgFlags.set(flagNo, 1);
        changed = true;
      }
    };
    mark(name);
    if (name.includes('|')) {
      for (const segment of name.split('|')) {
        const trimmed = segment.trim();
        if (!trimmed) continue;
        const comma = trimmed.indexOf(',');
        const partName = comma >= 0 ? trimmed.slice(0, comma).trim() : trimmed;
        if (partName && !partName.startsWith('(')) mark(partName);
      }
    }
    if (changed) {
      localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
    }
  }

  private async playBgm(name: string, fade = 0, crossfade = 0): Promise<void> {
    this.recordBgmListened(name);
    if (this.audio.isLoopingBgm(name)) return;
    this.audio.bgmStart(name, true, fade, crossfade);
  }

  private async waitAudio(channel: string, skippable: boolean): Promise<number> {
    while (this.audio.channelState(channel) === 1) {
      const remaining = this.audio.channelRemainingMs(channel);
      if (remaining <= 0) {
        if (!this.audio.isPending(channel)) break;
        if (await this.delay(16, skippable)) return 1;
        continue;
      }
      if (await this.delay(Math.min(200, Math.max(16, remaining)), skippable)) return 1;
    }
    return 0;
  }

  private async loadDatabase(index: number): Promise<SiglusDbs | undefined> {
    let pending = this.databases.get(index);
    if (!pending) {
      pending = (async () => {
        const entry = this.game.config.get(`DATABASE.${String(index).padStart(3, '0')}`);
        const name = entry?.split('"')[1];
        if (!name) return undefined;
        const lower = name.toLowerCase();
        const file =
          this.game.files.get(`dat/${lower}.dbs`) ??
          this.game.files.get(`dat/${lower}`) ??
          this.game.files.get(`${lower}.dbs`);
        if (!file) return undefined;
        return new SiglusDbs(new Uint8Array(await file.read(0, file.size)));
      })();
      this.databases.set(index, pending);
    }
    return pending;
  }

  // Native namae resolve (leaf 0x5ce060): word0 0xFF0A (＊) -> root 107
  // (+0xa10), 0xFF05 (％) -> root 106 (+0xac8); 1 letter id = letter-0xFF21
  // (uppercase fullwidth only, unsigned <= 0x19 via leaf 0x5cdf40), 2 letters
  // id = (l1+1)*26 + l2 (26..701). Miss -> sev7 log + return 0.
  private parseNamaeToken(key: string): {root: number; id: number} | undefined {
    const chars = Array.from(key);
    if (chars.length < 2 || chars.length > 3) return undefined;
    const first = chars[0]!.charCodeAt(0);
    const root = first === 0xff0a ? 107 : first === 0xff05 ? 106 : undefined;
    if (root === undefined) return undefined;
    const letters = chars.slice(1).map((ch) => ch.charCodeAt(0) - 0xff21);
    if (letters.some((v) => v < 0 || v > 25)) return undefined;
    const id = letters.length === 1 ? letters[0]! : (letters[0]! + 1) * 26 + letters[1]!;
    return {root, id};
  }

  private namaeKey(root: number, id: number): number {
    return (root === 107 ? 1000 : 0) + id;
  }

  private resolveNamae(key: string): number[] {
    const parsed = this.parseNamaeToken(key);
    return parsed ? [parsed.root, parsed.id] : [108, 0];
  }

  private expandNamae(text: string): string {
    // Text-display leaf 0x5ce390: same letter lookup; miss -> empty string
    // (tables are pre-sized 702 empties), no prefix fallback, uppercase only.
    return text.replace(/[％＊][Ａ-Ｚ]{1,2}/gu, (token) => {
      const parsed = this.parseNamaeToken(token);
      return parsed ? (this.namaeValues.get(this.namaeKey(parsed.root, parsed.id)) ?? '') : token;
    });
  }

  private async startFrameAction(
    faPath: readonly number[],
    scene: string,
    endTime: number,
    command: string,
    extraArgs: readonly Argument[],
    realTime: boolean,
  ): Promise<void> {
    const key = this.frameActionKey(faPath);
    // Native start gate (0x5605d7/0x5606da -> lookup 0x6a4f70 at 0x56064f,
    // signed test/jns at 0x560654): the command name is resolved (global
    // table, then current scene; ASCII-only fold via 0x6bbaf0) BEFORE the
    // start leaf 0x5d0450 runs. A miss logs severity 9 and returns — the
    // previous action and its counter are completely untouched.
    const name = command.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    const pack = this.game.pack;
    const exported = pack.commandNames.indexOf(name);
    let callbackScene: string | undefined;
    if (exported >= 0) callbackScene = pack.sceneNames[pack.commandScenes[exported * 2]!];
    else if (pack.scene?.(scene)?.commandNames?.includes(name)) callbackScene = scene;
    else {
      if (this.unhandledCommands) this.recordUnhandled(this.unhandledCommands, faPath, scene);
      return;
    }
    // 1.1.141.3 0x5d0454 -> 0x5cfff0(1) -> 0x5d0090: overwriting an active frame_action runs end_action first.
    const previous = this.frameActions.get(key);
    if (previous) await this.runFrameActionEnd(key, previous);
    const now = performance.now();
    this.frameActions.set(key, {
      path: [...faPath],
      scene: callbackScene ?? scene,
      command: name,
      args: [...extraArgs],
      endTime,
      realTime,
      started: now,
      modalFront: key.startsWith('modal:'),
    });
    this.frameActionCounters.set(key, {start: now, from: 0});
  }

  private captureFrameActions(now: number): SavedFrameAction[] | undefined {
    // disc-124: anemoi 1.1.141.3 0x5d0130 / 0x5d0250 serialize the
    // callback, arguments and current clocks for story frame actions.
    const saved: SavedFrameAction[] = [];
    for (const [key, {modalFront, started, ...action}] of this.frameActions) {
      const path = action.path;
      if (modalFront || path[0] === 65) continue;
      if ((path[0] === 37 || path[0] === 38) && path[1] === 2 && path[2] === -1 &&
          this.noSaveObjectIds.has(path[3]!)) continue;
      const counter = this.frameActionCounters.get(key);
      saved.push({
        ...action,
        elapsed: now - started,
        counter: counter && {
          ...counter,
          start: counter.start - now,
          pausedAt: counter.pausedAt === undefined ? undefined : counter.pausedAt - now,
          range: counter.range && {...counter.range},
        },
      });
    }
    return saved.length ? saved : undefined;
  }

  private async endFrameAction(faPath: readonly number[]): Promise<void> {
    const key = this.frameActionKey(faPath);
    // 1.1.141.3 0x5607c4 -> 0x5cfff0(1) -> 0x5d0090: end() triggers final callback with is_end_action=1.
    const active = this.frameActions.get(key);
    if (active) {
      await this.runFrameActionEnd(key, active);
    } else {
      this.frameActions.delete(key);
      this.frameActionCounters.delete(key);
    }
  }

  private async runFrameActionEnd(key: string, action: ActiveFrameAction): Promise<void> {
    // 1.1.141.3 0x5d0090: clear active slot, set is_end_action=1 ([esi+0x2c8]), pin counter to
    // (end_time === -1 ? 0 : end_time) via 0x5c9290, invoke callback once, then clear is_end_action=0.
    this.frameActions.delete(key);
    const pack = this.game?.pack;
    const vmCanSuspend =
      !this.controller?.signal?.aborted &&
      (this.vm?.canSuspend === undefined || this.vm.canSuspend);
    const canRun = Boolean(
      vmCanSuspend &&
        typeof this.vm?.callScene === 'function' &&
        pack &&
        (pack.commandNames.includes(action.command) ||
          pack.scene(action.scene).commandNames.includes(action.command)),
    );
    if (!canRun) {
      this.frameActionCounters.delete(key);
      return;
    }
    const now = performance.now();
    const endCounter = action.endTime === -1 ? 0 : action.endTime;
    this.frameActionCounters.set(key, {start: now, from: endCounter, pausedAt: now});
    const ending = this.endingFrameActions;
    ending?.add(key);
    const previousDepth = this.mainFrameActionDepth;
    try {
      const p = action.path;
      const isExcallAction = p[0] === 65;
      const ownerPath =
        p.length >= 2 && p.at(-1) === 52
          ? p.slice(0, -1)
          : p.length >= 4 && p.at(-3) === 115 && p.at(-2) === -1
            ? p.slice(0, -3)
            : undefined;
      const params: Argument[] = ownerPath
        ? [action.path, ownerPath, ...action.args]
        : [action.path, ...action.args];
      this.mainFrameActionDepth = !isExcallAction && !action.modalFront ? this.systemCallDepth : undefined;
      await this.vm.callScene(action.scene, action.command, params);
    } finally {
      this.mainFrameActionDepth = previousDepth;
      ending?.delete(key);
      if (!this.frameActions.has(key)) this.frameActionCounters.delete(key);
    }
  }

  private isFrameActionEnding(faPath: readonly number[]): number {
    // 1.1.141.3 0x5607e9..0x5607fe: case 4 (is_end_action) returns byte ptr [esi + 0x2c8] != 0.
    return Number(Boolean(this.endingFrameActions?.has(this.frameActionKey(faPath))));
  }

  private frameActionKey(path: readonly number[]): string {
    const modal = (path[0] === 38 || path[0] === 53 || path[0] === 79) && this.modalFrontObjects;
    return (modal ? 'modal:' : '') + path.join('.');
  }

  private effectSlot(key: string): {
    props: Map<number, number>;
    events: Map<number, ObjectIntEvent>;
  } {
    let slot = this.stageEffects.get(key);
    if (!slot) {
      slot = {props: new Map(), events: new Map()};
      this.stageEffects.set(key, slot);
    }
    return slot;
  }

  private effectProperty(key: string, prop: number, value?: Value): number {
    const slot = this.effectSlot(key);
    if (value !== undefined) {
      const raw = Number(value) | 0;
      // 1.1.141.3 0x54e240 (FUN_0054d750..FUN_0054d930): props 3..13 clamp to [0, 255]; 31/32 are booleans.
      const clamped =
        prop >= 3 && prop <= 13
          ? Math.min(255, Math.max(0, raw))
          : prop === 31 || prop === 32
            ? Number(Boolean(raw))
            : raw;
      slot.props.set(prop, clamped);
      this.applyScreenEffects();
    }
    const existing = slot.props.get(prop);
    if (existing !== undefined) return existing;
    // 1.1.141.3 0x609350 (effect.init): begin_layer (33, +0x30c) = INT32_MIN, end_layer (34, +0x314) = INT32_MAX.
    if (prop === 33) return -2147483648;
    if (prop === 34) return 2147483647;
    return 0;
  }

  private promoteStageEffectsOnWipe(
    now = performance.now(),
    backPrefix = '37.',
    frontPrefix = '38.',
  ): void {
    // 1.1.141.3 0x616060 lines 321-347: for each effect slot, if front.wipe_copy (31) == 0
    // or back.wipe_erase (32) == 1, copy back to front and re-init back (0x609350).
    if (!this.stageEffects?.size) return;
    const indices = new Set<string>();
    for (const key of this.stageEffects.keys()) {
      if (key.startsWith(backPrefix)) indices.add(key.slice(backPrefix.length));
      else if (key.startsWith(frontPrefix)) indices.add(key.slice(frontPrefix.length));
    }
    if (!indices.size) return;
    for (const idx of indices) {
      const backKey = `${backPrefix}${idx}`;
      const frontKey = `${frontPrefix}${idx}`;
      const front = this.stageEffects.get(frontKey);
      const back = this.stageEffects.get(backKey);
      const frontWipeCopy = (front?.props.get(31) ?? 0) !== 0;
      const backWipeErase = (back?.props.get(32) ?? 0) !== 0;
      if (!frontWipeCopy || backWipeErase) {
        if (back && (back.props.size > 0 || back.events.size > 0)) {
          const events = new Map<number, ObjectIntEvent>();
          for (const [ch, ev] of back.events) {
            const started = ev.anchored ? ev.started : now;
            events.set(ch, {
              ...ev,
              started,
              endAt: ev.mode === 0 ? started + ev.duration + ev.delay : Infinity,
              anchored: true,
            });
          }
          this.stageEffects.set(frontKey, {
            props: new Map(back.props),
            events,
          });
        } else {
          this.stageEffects.delete(frontKey);
        }
        this.stageEffects.delete(backKey);
      }
    }
    this.applyScreenEffects();
  }

  private async effectCommand(
    key: string,
    tail: readonly number[],
    args: readonly Argument[],
  ): Promise<number | undefined> {
    const slot = this.effectSlot(key);
    if (tail.length === 1 && tail[0] === 30) {
      slot.props.clear();
      slot.events.clear();
      this.applyScreenEffects();
      return 0;
    }
    if (tail.length === 2) {
      const channel = tail[0]!;
      const op = tail[1]!;
      // 1.1.141.3 0x54e240 + 0x609bb0 + 0x5d3d40: intevent channels 14..27 (0xe..0x1b) map to props 0..13.
      const prop = channel >= 14 && channel <= 27 ? channel - 14 : -1;
      if (prop < 0) return undefined;
      // Intevent ingestion stores raw signed dwords natively (leaf 0x55db90
      // op0/7 at 0x55dc06: [edi+c]=arg1, [edi+10]=arg2 delay, [edi+1c]=arg0
      // target — no cmp/cmov clamp). The [0,255] clamp applies only to direct
      // property setters (e.g. 0x54d750), not to intevent set/loop ingestion.
      if (op === 0 || op === 7) {
        // set / set_real: (target, time, delay, speed_mode[, start])
        const target = Number(args[0] ?? 0) | 0;
        const duration = Number(args[1] ?? 0);
        const waitDelay = Number(args[2] ?? 0);
        const easing = Number(args[3] ?? 0) | 0;
        const from = args.length >= 5 ? Number(args[4] ?? 0) | 0 : (slot.props.get(prop) ?? 0);
        const now = performance.now();
        const anchored = !(key.startsWith('37.') || key.startsWith('65.2.'));
        slot.props.set(prop, target);
        if (duration + waitDelay > 0 && !this.skipping) {
          slot.events.set(channel, {
            mode: 0,
            from,
            target,
            duration,
            delay: waitDelay,
            easing,
            started: now,
            endAt: now + duration + waitDelay,
            ...(anchored ? {anchored: true} : {}),
          });
        } else {
          slot.events.delete(channel);
        }
        this.applyScreenEffects();
        return 0;
      }
      if (op === 1 || op === 8 || op === 2 || op === 9) {
        // loop / loop_real (0x5d2100, mode=1) & turn / turn_real (0x5d2140, mode=2):
        // preserves base prop value (+0x04) rather than overwriting with target.
        const from = Number(args[0] ?? 0) | 0;
        const target = Number(args[1] ?? 0) | 0;
        const duration = Number(args[2] ?? 0);
        const waitDelay = Number(args[3] ?? 0);
        const easing = Number(args[4] ?? 0) | 0;
        const now = performance.now();
        const anchored = !(key.startsWith('37.') || key.startsWith('65.2.'));
        if (duration !== 0) {
          slot.events.set(channel, {
            mode: op === 1 || op === 8 ? 1 : 2,
            from,
            target,
            duration,
            delay: waitDelay,
            easing,
            started: now,
            endAt: Infinity,
            ...(anchored ? {anchored: true} : {}),
          });
        } else {
          slot.events.delete(channel);
        }
        this.applyScreenEffects();
        return 0;
      }
      if (op === 3) {
        // Native 1.1.141.3 0x55db90 case 3: stops active event so cur_value restores to base prop (+0x04).
        slot.events.delete(channel);
        this.applyScreenEffects();
        return 0;
      }
      if (op === 4 || op === 10) {
        // 1.1.141.3 0x55db90 cases 4/10 (0x55dd41/0x55dd9d) only build a wait
        // request (0x5521b0/0x681370); loop_type (+0x20) is untouched, so
        // loop/turn events survive wait/wait_key — only one-shot mode-0
        // events clear, mirroring the mask path.
        const ev = slot.events.get(channel);
        if (ev && ev.mode === 0 && !this.skipping) {
          const remaining = Math.ceil(ev.endAt - performance.now());
          if (remaining > 0) {
            const skipped = await this.delay(remaining, op === 10);
            slot.events.delete(channel);
            this.applyScreenEffects();
            return op === 10 ? Number(skipped) : 0;
          }
        }
        if (ev && ev.mode === 0) {
          slot.events.delete(channel);
          this.applyScreenEffects();
        }
        return 0;
      }
      if (op === 5) {
        const ev = slot.events.get(channel);
        if (!ev) return 0;
        if (!ev.anchored && (key.startsWith('37.') || key.startsWith('65.2.'))) {
          return Number(ev.mode !== 0 || ev.duration + ev.delay > 0);
        }
        if (ev.mode === 0 && performance.now() >= ev.endAt) {
          slot.events.delete(channel);
          return 0;
        }
        return 1;
      }
    }
    return undefined;
  }

  private applyScreenEffects(): void {
    const now = performance.now();
    const mwndOrder = Number(this.game?.config?.get('MWND.ORDER') ?? 200) | 0;
    const activeEvents = new Map<number, ObjectIntEvent>();
    let affectAll = false;
    const agg: ScreenEffectState = {
      x: 0,
      y: 0,
      z: 0,
      mono: 0,
      reverse: 0,
      bright: 0,
      dark: 0,
      colorR: 0,
      colorG: 0,
      colorB: 0,
      colorRate: 0,
      addR: 0,
      addG: 0,
      addB: 0,
    };
    for (const [key, {props, events}] of this.stageEffects) {
      // Only front (38.*) and screen (70.*) effects affect the visible stage
      if (!key.startsWith('38.') && !key.startsWith('70.')) continue;
      let hasActive = false;
      const x = props.get(0) ?? 0;
      const y = props.get(1) ?? 0;
      const z = props.get(2) ?? 0;
      if (x || y || z) {
        agg.x = (agg.x ?? 0) + x;
        agg.y = (agg.y ?? 0) + y;
        agg.z = (agg.z ?? 0) + z;
        hasActive = true;
      }
      const mono = props.get(3) ?? 0;
      const reverse = props.get(4) ?? 0;
      const bright = props.get(5) ?? 0;
      const dark = props.get(6) ?? 0;
      const rate = props.get(10) ?? 0;
      const addR = props.get(11) ?? 0;
      const addG = props.get(12) ?? 0;
      const addB = props.get(13) ?? 0;
      if (mono || reverse || bright || dark || rate || addR || addG || addB) hasActive = true;
      agg.mono = Math.max(agg.mono, mono);
      agg.reverse = Math.max(agg.reverse, reverse);
      agg.bright = Math.max(agg.bright, bright);
      agg.dark = Math.max(agg.dark, dark);
      if (rate > agg.colorRate) {
        agg.colorRate = rate;
        agg.colorR = props.get(7) ?? 0;
        agg.colorG = props.get(8) ?? 0;
        agg.colorB = props.get(9) ?? 0;
      }
      agg.addR = Math.max(agg.addR, addR);
      agg.addG = Math.max(agg.addG, addG);
      agg.addB = Math.max(agg.addB, addB);
      for (const [channel, ev] of events) {
        if (ev.mode === 0 && now >= ev.endAt) continue;
        const prop = channel - 14;
        if (prop >= 0 && prop <= 13) {
          activeEvents.set(prop, ev);
          hasActive = true;
        }
      }
      if (hasActive) {
        const endOrder = props.get(29) ?? 0;
        if (key.startsWith('70.') || endOrder >= mwndOrder) affectAll = true;
      }
    }
    agg.affectAll = affectAll;
    if (activeEvents.size) agg.events = activeEvents;
    this.display.setScreenEffect(agg);
  }

  private frameActionCounter(
    faPath: readonly number[],
    member: number,
    args: SiglusCommand['args'] = [],
  ): Value | undefined {
    const key = this.frameActionKey(faPath);
    const value = this.counter(this.frameActionCounters, key, member, args);
    if (member === 14) return Number(Boolean(this.frameActions.get(key)) && Boolean(value));
    return value;
  }

  // Native object-advance leaf 0x5fb290 movie tail (0x5fb9d6): at end of
  // non-looping playback, auto_free objects are freed (0x5f5100) and
  // others pause (+0x26b=1). Runs every frame tick regardless of waits.
  private effectiveMouseCursor(): number {
    const table = this.mouseCursorTable;
    if (!table) return -1;
    return this.mouseCursorNo >= 0 && this.mouseCursorNo < table.count
      ? this.mouseCursorNo
      : table.def;
  }

  // Native cursor updater (0x68cd60): the script cursor number is bounded
  // at use (signed js / CNT jle -> DEFAULT entry at 0x68cf29-0x68cf3f);
  // the table comes from MOUSE_CURSOR.CNT/DEFAULT/.%d Gameexe lines
  // (parser 0x69ac18, validator [0,256], entries idx<CNT via 0x6a2fc0).
  // Hide-timer application (bc/c0 paths at 0x68cee9+) not yet mirrored.
  private mouseCursorHidden(now: number): boolean {
    // Updater tail (0x68cee9+): script mode [mgr+0x364]: 1 = timed hide
    // after hide_time idle; 0 = never; other nonzero = hide iff main
    // onoff ([cfg+0x14c]). Unset script mode falls back to timed hide
    // under the main onoff.
    const mainEnabled =
      this.mouseCursorHideEnabled ??
      this.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF') === '1';
    if (!mainEnabled && this.scriptMouseCursorHideOnoff !== 1) return false;
    const mode = this.scriptMouseCursorHideOnoff;
    if (mode === 0) return false;
    if (mode > 1) return mainEnabled;
    const hideTime =
      this.scriptMouseCursorHideTime >= 0
        ? this.scriptMouseCursorHideTime
        : (this.mouseCursorHideTime ??
          (Number.parseInt(this.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_TIME') ?? '0', 10) || 0));
    return now - (this.mouseCursorLastMoveAt ?? now) >= hideTime;
  }

  private updateMouseCursor(): void {
    const stage = this.display?.stage as HTMLElement | undefined;
    if (!stage?.style) return;
    const now = performance.now();
    let px: number | undefined;
    let py: number | undefined;
    try {
      px = this.display.pointerPosition?.(0);
      py = this.display.pointerPosition?.(1);
    } catch {
      px = py = undefined;
    }
    if (px !== undefined && py !== undefined) {
      const last = this.mouseCursorLastPointer;
      if (!last || last[0] !== px || last[1] !== py) {
        this.mouseCursorLastPointer = [px, py];
        this.mouseCursorLastMoveAt = now;
      }
    }
    this.mouseCursorLastMoveAt ??= now;
    if (this.mouseCursorHidden(now)) {
      stage.style.cursor = 'none';
      return;
    }
    if (!this.mouseCursorTable) {
      const cntRaw = configIntPrefix(this.game?.config?.get('MOUSE_CURSOR.CNT'), 0);
      const count = cntRaw >= 0 && cntRaw <= 256 ? cntRaw : 0;
      const defRaw = configIntPrefix(this.game?.config?.get('MOUSE_CURSOR.DEFAULT'), 0);
      const entries = new Map<number, string>();
      for (const [key, value] of this.game?.config ?? []) {
        const m = /^MOUSE_CURSOR\.(\d+)$/.exec(key);
        if (!m) continue;
        const idx = Number(m[1]);
        if (idx >= count) continue;
        const file = value.split('"')[1] ?? value.trim();
        if (file) entries.set(idx, file);
      }
      this.mouseCursorTable = {count, def: defRaw >= 0 && defRaw < count ? defRaw : -1, entries};
    }
    const eff = this.effectiveMouseCursor();
    if (eff < 0 || !this.mouseCursorTable.entries.has(eff)) {
      stage.style.cursor = '';
      return;
    }
    let pending = (this.mouseCursorUrls ??= new Map()).get(eff);
    if (!pending) {
      const file = this.mouseCursorTable.entries.get(eff)!;
      const lower = file.toLowerCase();
      const source = this.game?.files?.get(`dat/${lower}`) ?? this.game?.files?.get(lower);
      if (!source) {
        stage.style.cursor = '';
        return;
      }
      pending = (async () => {
        try {
          const bytes = new Uint8Array(await source.read(0, source.size));
          if (typeof URL.createObjectURL !== 'function') return '';
          const url = URL.createObjectURL(new Blob([bytes]));
          let hx = 0;
          let hy = 0;
          if (bytes.byteLength >= 10) {
            const v = new DataView(bytes.buffer, bytes.byteOffset, 10);
            hx = v.getUint16(6, true);
            hy = v.getUint16(8, true);
          }
          return `url(${url}) ${hx} ${hy}, auto`;
        } catch {
          return '';
        }
      })();
      this.mouseCursorUrls.set(eff, pending);
    }
    void pending.then((url) => {
      if (url && this.effectiveMouseCursor() === eff) stage.style.cursor = url;
    });
  }

  private sweepEndedMovies(): void {
    this.updateMouseCursor();
    this.audio?.processPendingBgmResume?.();
    const pages: Map<number, DrawObject>[] = [];
    if (this.objects?.[0]) pages.push(this.objects[0]);
    if (this.objects?.[1]) pages.push(this.objects[1]);
    if (this.systemObjects) pages.push(this.systemObjects);
    if (this.systemBackObjects) pages.push(this.systemBackObjects);
    if (this.messageObjects) for (const p of this.messageObjects.values()) pages.push(p);
    if (this.messageFaces) for (const p of this.messageFaces.values()) pages.push(p);
    for (const page of pages) {
      for (const [id, object] of [...page]) {
        const movie = object.movie;
        if (!movie || !object.movieMeta || object.movieMeta.loop) continue;
        const duration = movie.duration | 0;
        if (duration <= 0 || movie.rawTime < duration) continue;
        if (object.movieMeta.autoFree) {
          if (page.get(id) !== object) continue;
          page.delete(id);
          this.markObjectsDirty([38, 2, -1, id]);
          this.releaseUnusedObjectMovies();
        } else if (movie.playing) {
          movie.pause();
        }
      }
    }
  }

  private async tickFrameActions(): Promise<void> {
    this.sweepEndedMovies();
    if (this.pendingButtonCalls.length) await this.flushButtonCalls();
    if (this.tickingFrameActions || !this.frameActions.size) return;
    this.tickingFrameActions = true;
    const previousDepth = this.mainFrameActionDepth;
    try {
      const now = performance.now();
      for (const [key, action] of [...this.frameActions]) {
        if (this.frameActions.get(key) !== action) continue;
        const isExcallAction = action.path[0] === 65;
        // Native 0x622e70 / 0x625c10: time_stop freezes normal-stage frame_actions,
        // while G_excall.is_ready (excallAllocated) frame_actions continue ticking.
        // Real-time actions accumulate the real delta even under time_stop
        // (accumulation loops 0x63088b cmovne selects real delta by +0x2b5).
        if (isExcallAction ? !this.excallAllocated : this.timeStopped && !action.realTime) continue;
        // Native expiry (0x6311cc): compare the counter-get leaf 0x5c91e0 value
        // against endTime (signed jl skip), not wall-clock since start — pause,
        // set-value, and frame-mode interpolation all move the expiry point.
        const counter = this.frameActionCounters.get(key);
        const counterElapsed = counter ? (counter.pausedAt ?? now) - counter.start : 0;
        if (action.endTime >= 0 && this.counterValue(counter, counterElapsed) >= action.endTime) {
          await this.runFrameActionEnd(key, action);
          continue;
        }
        const canRun =
          this.game.pack.commandNames.includes(action.command) ||
          this.game.pack.scene(action.scene).commandNames.includes(action.command);
        if (!canRun) continue;
        // Native Siglus passes (frame_action_ref, owner_object_ref, ...extra_args)
        // for object.frame_action (52) and object.frame_action_ch (115.-1.<ch>),
        // and (frame_action_ref, ...extra_args) for global frame_action (79 / 53.-1.<ch>).
        const p = action.path;
        const ownerPath =
          p.length >= 2 && p.at(-1) === 52
            ? p.slice(0, -1)
            : p.length >= 4 && p.at(-3) === 115 && p.at(-2) === -1
              ? p.slice(0, -3)
              : undefined;
        const params: Argument[] = ownerPath
          ? [action.path, ownerPath, ...action.args]
          : [action.path, ...action.args];
        // Native 0x5c8080 -> 0x598300 runs the callback on its owning object page.
        this.mainFrameActionDepth = !isExcallAction && !action.modalFront ? this.systemCallDepth : undefined;
        await this.vm.callScene(action.scene, action.command, params);
      }
    } finally {
      this.mainFrameActionDepth = previousDepth;
      this.tickingFrameActions = false;
    }
  }

  private stopPcmEvent(slot: number, stopSound = true): void {
    const active = this.pcmEvents.get(slot);
    if (active) {
      active.cancel(stopSound);
      this.pcmEvents.delete(slot);
    }
  }

  private startPcmEventRandom(
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
    options: {
        volumeType?: number;
        bgmFadeTarget?: boolean;
        bgmFadeSource?: boolean;
        addClipDuration?: boolean;
        character?: number;
      },
  ): void {
    // 1.1.141.3 0x5652f0 line 472 -> 0x607130: resets prior event state without fading unrelated SE.
    this.stopPcmEvent(slot, false);
    if (!entries.length) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previousIndex = -1;
    const cancel = (stopSound = true): void => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (stopSound) {
        this.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 100);
      }
    };
    this.pcmEvents.set(slot, {
      cancel,
      config: {
        mode: 'random',
        pcmchNo,
        entries: entries.map((e) => ({...e})),
        options: {...options},
      },
    });

    const step = async (): Promise<void> => {
      if (cancelled || this.controller.signal.aborted) return;
      const idx = selectPcmEventIndex(
        entries.map((e) => e.probability),
        previousIndex,
      );
      if (idx < 0) return;
      previousIndex = idx;
      const chosen = entries[idx]!;
      try {
        if (pcmchNo >= 0) {
          await this.audio.pcm(
            pcmchNo,
            {
              resource: chosen.file,
              loop: false,
              volumeType: options.volumeType,
              character: options.character,
              bgmFadeTarget: options.bgmFadeTarget,
              bgmFadeSource: options.bgmFadeSource,
            },
            false,
            0,
          );
        } else {
          await this.audio.effect('se', chosen.file);
        }
      } catch {
        // Missing optional BGV clip should not crash background ambient loop.
      }
      if (cancelled || this.controller.signal.aborted) return;
      // Tick 0x607760: signed lo/hi swap (cmovl at 0x607993/0x60799f), offset
      // lo + rand % (hi-lo) via signed idiv (0x6079b3), no >=0 clamp; clip
      // duration (leaf 0x612b00) added only when event byte +0xb4 (named11)
      // is set (cmovne at 0x60798f) and a pcmch channel is loaded.
      const lo = Math.min(chosen.minTime, chosen.maxTime);
      const hi = Math.max(chosen.minTime, chosen.maxTime);
      const gap = hi > lo ? lo + Math.floor(Math.random() * (hi - lo)) : lo;
      const clipMs =
        options.addClipDuration && pcmchNo >= 0 ? await this.audio.effectDurationMs(chosen.file) : 0;
      if (cancelled || this.controller.signal.aborted) return;
      timer = setTimeout(() => void step(), Math.max(16, clipMs + gap));
    };
    void step();
  }

  private startPcmEventSequence(
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number}[],
    options: {
        volumeType?: number;
        bgmFadeTarget?: boolean;
        bgmFadeSource?: boolean;
        addClipDuration?: boolean;
        character?: number;
      },
    loop: boolean,
  ): void {
    // Native 0x5652f0 modes 0 (start_oneshot) and 1 (start_loop); line 472 resets prior state without fading SE.
    this.stopPcmEvent(slot, false);
    if (!entries.length) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let index = 0;
    const cancel = (stopSound = true): void => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (stopSound) {
        this.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 100);
      }
    };
    const entry = {
      cancel,
      config: {
        mode: (loop ? 'loop' : 'oneshot') as 'loop' | 'oneshot',
        pcmchNo,
        entries: entries.map((e) => ({...e, probability: 1})),
        options: {...options},
      },
    };
    this.pcmEvents.set(slot, entry);

    const step = async (): Promise<void> => {
      if (cancelled || this.controller.signal.aborted) return;
      if (index >= entries.length) {
        if (!loop) {
          if (this.pcmEvents.get(slot) === entry) this.pcmEvents.delete(slot);
          return;
        }
        index = 0;
      }
      const chosen = entries[index++]!;
      try {
        if (pcmchNo >= 0) {
          await this.audio.pcm(
            pcmchNo,
            {
              resource: chosen.file,
              loop: false,
              volumeType: options.volumeType,
              character: options.character,
              bgmFadeTarget: options.bgmFadeTarget,
              bgmFadeSource: options.bgmFadeSource,
            },
            false,
            0,
          );
        } else {
          await this.audio.effect('se', chosen.file);
        }
      } catch {
        // Ignore missing optional clip
      }
      if (cancelled || this.controller.signal.aborted) return;
      // Same tick formula as random mode (0x607760 site 2 @0x607bc7-0x607bf3):
      // signed gap, clip duration only when named(11) (+0xb4) is set.
      const lo = Math.min(chosen.minTime, chosen.maxTime);
      const hi = Math.max(chosen.minTime, chosen.maxTime);
      const gap = hi > lo ? lo + Math.floor(Math.random() * (hi - lo)) : lo;
      const clipMs =
        options.addClipDuration && pcmchNo >= 0 ? await this.audio.effectDurationMs(chosen.file) : 0;
      if (cancelled || this.controller.signal.aborted) return;
      if (!loop && index >= entries.length) {
        timer = setTimeout(() => {
          if (this.pcmEvents.get(slot) === entry) this.pcmEvents.delete(slot);
        }, Math.max(16, clipMs + gap));
        return;
      }
      timer = setTimeout(() => void step(), Math.max(16, clipMs + gap));
    };
    void step();
  }

  private async runSelbtn(command: SiglusCommand, cancelable: boolean): Promise<number> {
    await this.renderObjects();
    const rawCall = parseSelbtnArgs(command.args, command.named);
    const call = {
      ...rawCall,
      items: rawCall.items.map((item) => ({...item, text: this.expandNamae(item.text)})),
    };
    const hasEnabled = call.items.some((item) => selbtnPresentation(item.dispFlag) === 'enabled');
    const hasVisible = call.items.some((item) => selbtnPresentation(item.dispFlag) !== 'hidden');
    if (!hasVisible || (!hasEnabled && !cancelable)) return -1;
    const signal = this.controller.signal;
    signal.throwIfAborted();
    this.skip = false;
    const animate =
      !this.scriptMessageAnimationsDisabled && !this.systemOption('NO_MWND_ANIME_ONOFF');
    const chosen = await new Promise<number>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        settled = true;
        signal.removeEventListener('abort', abort);
        window.removeEventListener('keydown', onKey);
        this.display.stage.removeEventListener('contextmenu', onContextMenu, true);
      };
      const finish = (index: number): void => {
        if (settled) return;
        cleanup();
        // Decision tick 0x5c1ae2: SE index = (ebx sar 31 & 1) + 1, so a real
        // choice plays system SE 1 and a cancel (-1) plays SE 2 (0x60efe0).
        void this.playSystemSound(index >= 0 ? 1 : 2);
        resolve(index);
      };
      const fail = (error: unknown): void => {
        if (settled) return;
        cleanup();
        this.display.clearSelectionButtons();
        reject(error);
      };
      const abort = (): void => fail(signal.reason);
      const onKey = (event: KeyboardEvent): void => {
        if (this.display.selectionInputReady?.() === false) return;
        if (cancelable && (event.key === 'Escape' || event.key === 'Backspace')) {
          event.preventDefault();
          finish(-1);
        }
      };
      const onContextMenu = (event: MouseEvent): void => {
        if (this.display.selectionInputReady?.() === false) return;
        if (!cancelable) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(-1);
      };
      signal.addEventListener('abort', abort, {once: true});
      window.addEventListener('keydown', onKey);
      this.display.stage.addEventListener('contextmenu', onContextMenu, true);
      void this.display
        .showSelectionButtons(
          call,
          (index) => finish(index),
          () => void this.playSystemSound(0),
          animate,
        )
        .catch(fail);
    });
    await this.display.finishSelectionButtons(chosen, animate && !this.skipping);
    if (command.readFlag !== undefined && command.readFlag >= 0) {
      let flags = this.readFlags.get(command.scene);
      if (!flags) this.readFlags.set(command.scene, (flags = new Set()));
      if (!flags.has(command.readFlag)) {
        flags.add(command.readFlag);
        localStorage.setItem(
          this.game.saveKey + ':read',
          JSON.stringify([...this.readFlags].map(([scene, set]) => [scene, [...set]])),
        );
      }
    }
    this.lastSelectionMessage = chosen >= 0 ? (call.items[chosen]?.text ?? '') : '';
    return chosen;
  }

  private async command(command: SiglusCommand): Promise<Argument | undefined> {
    if (command.name) return this.usesLegacyIncludes ? this.include(command) : undefined;
    const {args} = command;
    const path = this.stagePath(command.path);
    const [root, member] = path;
    const n = (i: number) => Number(args[i] ?? 0);
    const s = (i: number) => String(args[i] ?? '');
    if (
      path.length >= 3 &&
      path.at(-2) === 0 &&
      (path.at(-3) === 79 ||
        path.at(-3) === 52 ||
        (path.length >= 5 &&
          (path.at(-5) === 53 || path.at(-5) === 115) &&
          path.at(-4) === -1))
    ) {
      return this.frameActionCounter(path.slice(0, -2), path.at(-1)!, args);
    }
    if (root === 32 && member === 3 && path.length === 3 && path[2] === 8) {
      const first = n(0);
      const last = n(1);
      const value = n(2);
      if (first < 0 || last < first || last - first > 1_000_000)
        throw new Error('Invalid Siglus gallery flag range');
      let changed = false;
      for (let bit = first; bit <= last; bit++)
        changed = this.setGalleryFlag(bit, value) || changed;
      if (changed) this.persistGalleryFlags();
      return 0;
    }
    if (path.length === 1) {
      switch (root) {
        case 57: // The 1.1.141.3 MWND receiver closes the active message (0x5540df).
          this.display.closeMessage();
          this.messageFaces.delete(this.display.messageWindow);
          this.pendingText = false;
          this.pageVoices = [];
          return 0;
        case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.
          return 0;
        case 1: // global.selpoint (0x54cdbc)
          if (this.syscomMenuFlags('SAVE')[1]) this.rememberSelection(this.captureSave());
          break;
        case 149: // 1.1.141.3 at 0x550ec3 copies the current checkpoint to a temporary slot.
          this.stagedSelectionSave = this.savePoint;
          break;
        case 150: // Commit the staged checkpoint to the selection history, then empty it.
          if (this.stagedSelectionSave) this.rememberSelection(this.stagedSelectionSave);
          this.stagedSelectionSave = undefined;
          break;
        case 80: // capture
          if (this.savePoint && !this.systemCallActive) {
            this.savePoint.thumbnail = this.display.captureThumbnail();
          } else if (this.savePoint) {
            const bgmPlayback = this.audio.bgmCheckpoint();
            this.savePoint = {
              ...this.savePoint,
              thumbnail: this.display.captureThumbnail(),
              gans: this.display.saveGans(),
              movieEffects: this.display.saveMovieEffects(),
              rectangleEffects: this.display.saveRectangleEffects(),
              sceneCovered: this.display.sceneCovered || undefined,
              bgm: bgmPlayback?.name,
              bgmPlayback,
              bgmLevel: this.audio.channelLevel('bgm'),
              pcmPlayback: this.audio.pcmCheckpoint(),
              voiceLevel: this.audio.channelLevel('voice'),
            };
          }
          return 0;
        case 81: // capture_free
          return 0;
        case 6: // disp
        case 96: // frame
          await this.tickFrameActions();
          await this.renderObjects();
          if (root === 6 && !this.inputSampled) {
            if (this.systemCallActive || this.activeGroups.size) await this.nextInput();
            this.sampleInputNow();
          }
          this.inputSampled = false;
          break;
        case 7:
        case 23: {
          // global.wipe (7) / global.wipe_all (23) (0x56e0d0 -> 0x6b3640):
          // named IDs: 0=type, 1=time, 2=speed_mode, 3=option[], 4=start_order, 5=end_order,
          // 6=start_layer, 7=end_layer, 8=wait (default 1), 9=key_wait_mode (default -1),
          // 10=real_time_flag, 11=start_time (ms, default 0)
          const positional = args.length - command.named.length;
          const parameter = (id: number) => {
            const index = command.named.indexOf(id);
            return index >= 0 ? args[positional + index] : id < positional ? args[id] : undefined;
          };
          const named = (id: number) => {
            const index = command.named.indexOf(id);
            return index >= 0 ? args[positional + index] : undefined;
          };
          const wipeType = Number(parameter(0) ?? 0);
          // 1.1.141.3 0x56e0d0 line 137: default wipe duration is 500ms (instant 0ms for type 1).
          const duration = wipeType === 1 ? 0 : Number(parameter(1) ?? 500);
          const speedMode = Number(parameter(2) ?? 0);
          const rawOptions = parameter(3);
          const options = Array.isArray(rawOptions) ? rawOptions.map((v) => Number(v)) : [];
          const waitFlag = parameter(8) === undefined ? true : Boolean(Number(parameter(8)));
          const keyWaitMode = named(9) === undefined ? -1 : Number(named(9)) | 0;
          const startTime = Number(named(11) ?? 0) | 0;
          const range: WipeRange = {
            startOrder: Number(named(4) ?? 0) | 0,
            endOrder: Number(named(5) ?? (root === 23 ? 2147483647 : 0)) | 0,
            startLayer: Number(named(6) ?? -2147483648) | 0,
            endLayer: Number(named(7) ?? 2147483647) | 0,
          };
          let spec: Parameters<SiglusPlayer['wipe']>[1];
          // disc-130: anemoi 1.1.141.3 0x56e0d0 zero-fills omitted options.
          // Type 60 uses the stage dimensions at 0x627d9d..0x627db9 in either case.
          if (wipeType === 60) {
            const softness = Number(options[0] ?? 0);
            const quadrant = Number(options[1] ?? 0);
            const reverse = Boolean(options[2] ?? 0);
            spec = {
              // 1.1.141.3 0x61c210: negative softness maps to 0 (sharp edge), not 1.
              softness: wipeSoftness(softness),
              quadrant: quadrant >= 0 && quadrant < 4 ? quadrant : 0,
              reverse,
            };
          } else if (wipeType !== 0 && wipeType !== 1) {
            spec = this.proceduralWipe(wipeType, options);
          }
          await this.runWipeCommand(duration, spec, waitFlag, speedMode, range, keyWaitMode, startTime);
          break;
        }
        case 8:
          this.display.selectMessageWindow(n(0));
          this.messageObjectsDirty = true;
          await this.renderMessageObjects();
          break;
        case 10: {
          const anime = this.messageAnimation('close');
          if (anime.type > 0 && anime.time > 0) {
            await this.display.closeMessageWithAnimation(anime);
          } else this.display.closeMessage();
          this.messageFaces.delete(this.display.messageWindow);
          this.pageVoices = [];
          this.pendingText = false;
          break;
        }
        case 11: // clear (1.1.141.3 0x55424e lines 289-314)
          this.display.clearText();
          this.messageFaces.delete(this.display.messageWindow);
          this.pageVoices = [];
          this.pendingText = false;
          this.clearMessageWaitState(this.display.messageWindow);
          if (this.shouldStopVoiceOnClear()) this.audio?.stop('voice', 100);
          break;
        case 12:
          this.beginMessage();
          if (command.readFlag !== undefined && command.readFlag >= 0) {
            if (!this.readFlags.get(command.scene)?.has(command.readFlag) && !this.skipUnread)
              this.readSkipEnabled = false;
            this.pageReadFlags.push({scene: command.scene, flag: command.readFlag});
          }
          await this.printMessage(s(0));
          break;
        case 13:
        case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)
          await this.pageInput(true);
          break;
        case 15:
        case 62:
          this.queueMessageAction(() => this.display.newline());
          break;
        case 14:
          await this.pageInput();
          break;
        case 16: {
          const textSize = args.length ? n(0) : undefined;
          this.queueMessageAction(() => this.display.setTextSize(textSize));
          break;
        }
        case 17: {
          // Native 1.1.141.3 at 0x554d7a/0x554dcc stores the per-window layer text color override.
          const color = args.length ? n(0) : -1;
          this.queueMessageAction(() => this.display.setMessageTextColor(color));
          break;
        }
        case 18:
          return this.messageVoice(command, 9, this.display.messageWindow);
        case 2: // global.owari: end script cleanly and return to title menu
          return this.vm.returnToMenu();
        case 138: // 1.1.141.3 0x54fc20 case 0x8a -> 0x5c71f0: del_call_stack(n)
          if (n(0) > 0) this.vm?.delCallStack(n(0) | 0);
          return 0;
        case 139: // 1.1.141.3 0x54fc20 case 0x8b: get_call_stack_cnt()
          return this.vm?.callStackCount() ?? 1;
        case 140: // 1.1.141.3 0x54fc20 case 0x8c -> 0x5c71f0: set_call_stack_cnt(n)
          this.vm?.setCallStackCount(n(0) | 0);
          return 0;
        case 141: // 1.1.141.3 0x54fc20 case 0x8d -> 0x5c71f0(1): clear_call_stack()
          this.vm?.clearCallStack();
          return 0;
        case 22:
          this.display.setMessageFrame(n(0));
          break;
        case 33: // global.wipe_end (0x6a7ff0)
          this.display.finishWipe();
          if (this.pendingWipe) {
            await this.pendingWipe;
            this.pendingWipe = undefined;
          }
          break;
        case 50: // global.mask_wipe_all (0x56e0d0 -> 0x6b3730)
        case 51: {
          // 1.1.141.3 0x56e0d0 lines 189-268:
          // positional: (mask_name, wipe_type?, time?, speed_mode?, options[]?)
          // named IDs: 0=type, 1=time, 2=speed_mode, 3=option[], 4=start_order, 5=end_order,
          // 6=start_layer, 7=end_layer, 8=wait (default 1), 9=key_wait_mode (default -1),
          // 10=real_time_flag, 11=start_time (ms, default 0)
          const positional = args.length - command.named.length;
          const named = (id: number) => {
            const index = command.named.indexOf(id);
            return index >= 0 ? args[positional + index] : undefined;
          };
          const maskName = s(0);
          const wipeType = Number(named(0) ?? (positional >= 2 ? args[1] : 0));
          const rawTime = Number(named(1) ?? (positional >= 3 ? args[2] : 500));
          const duration = wipeType === 1 ? 0 : rawTime;
          const speedMode = Number(named(2) ?? (positional >= 4 ? args[3] : 0));
          const rawOptions =
            named(3) ??
            (positional >= 5 && Array.isArray(args[4]) ? args[4] : args.find(Array.isArray));
          const options = Array.isArray(rawOptions) ? rawOptions.map((v) => Number(v)) : [];
          const waitFlag = named(8) === undefined ? true : Boolean(Number(named(8)));
          const keyWaitMode = named(9) === undefined ? -1 : Number(named(9)) | 0;
          const startTime = Number(named(11) ?? 0) | 0;
          const range: WipeRange = {
            startOrder: Number(named(4) ?? 0) | 0,
            endOrder: Number(named(5) ?? (root === 50 ? 2147483647 : 0)) | 0,
            startLayer: Number(named(6) ?? -2147483648) | 0,
            endLayer: Number(named(7) ?? 2147483647) | 0,
          };
          const softness = wipeSoftness(Number(options[0] ?? 0));
          const reverse = Boolean(options[1] ?? 0);
          const mask =
            wipeType === 1 || !maskName
              ? undefined
              : await this.display.loadMaskWipe(maskName, softness, reverse);
          await this.runWipeCommand(duration, mask, waitFlag, speedMode, range, keyWaitMode, startTime);
          break;
        }
        case 54:
          if (this.objectsDirty) await this.renderObjects();
          if (!this.skipping) await this.delay(n(0));
          break;
        case 55:
          if (this.objectsDirty) await this.renderObjects();
          return this.delay(n(0), true);
        case 61: {
          const ruby = s(0);
          if (ruby) this.beginMessage();
          this.queueMessageAction(() => this.display.annotate(ruby));
          break;
        }
        case 76:
        case 77:
          return this.runSelbtn(command, root === 77);
        case 90:
          return this.messageVoice(command, 26, this.display.messageWindow);
        case 91:
          return this.messageVoice(command, 27, this.display.messageWindow);
        case 93: // global.next_msg (0x5da150: multi-message sub-block advance)
          break;
        case 108: // global.namae (0x5bee20 -> 0x6791b0, ret=strref(23))
          return this.resolveNamae(s(0));
        case 158: // global.get_line_no (0x54cd14)
          return command.line;
        case 41: {
          const [slot, name] = typeof args[0] === 'number' ? [n(0), s(1)] : [0, s(0)];
          const window = this.display.messageWindow;
          let faces = this.messageFaces.get(window);
          if (!faces) this.messageFaces.set(window, (faces = new Map()));
          const object = emptyDrawObject();
          object.name = name;
          object.visible = Boolean(name);
          // Native draw adds the per-slot FACE.nnn.POS offset to the window
          // position per face (0x5f36c0 float adds); bake it into the object.
          if (this.game?.config) {
            const wakuNo = parseMwndLayout(this.game.config, window).wakuNo;
            const facePos =
              wakuNo >= 0 ? parseWakuConfig(this.game.config, wakuNo).facePosList[slot] : undefined;
            if (facePos) {
              object.x = facePos[0];
              object.y = facePos[1];
            }
          }
          if (name) object.frames[0] = await this.display.objectGraphic(name, 0);
          faces.set(slot, object);
          await this.display.showMessageFaces?.(orderedObjects(faces));
          return 0;
        }
        case 68: // global.koe_stop (1.1.141.3 0x54fc20 case 0x44 -> 0x612760: default fade 100ms)
          this.audio.stop('voice', args.length ? Math.max(0, n(0)) : 100);
          break;
        case 69: // global.koe_check
          return this.audio.channelState('voice');
        case 85: // global.koe_wait
          await this.waitAudio('voice', false);
          return 0;
        case 99: // global.koe_wait_key
          return this.waitAudio('voice', true);
        case 87:
        case 88:
        case 89: {
          // 1.1.141.3 0x54fc20 cases 0x57..0x59 -> 0x60e7a0:
          // named IDs: 0=koe_no, 1=chara_no, 2=wait_flag, 3=key_wait_flag, 4=play_speed_flag
          const positional = args.length - command.named.length;
          const namedNumber = (id: number): number | undefined => {
            const idx = command.named.indexOf(id);
            return idx >= 0 ? n(positional + idx) : undefined;
          };
          const koeNo = namedNumber(0) ?? (positional >= 1 ? n(0) : 0);
          const charaRaw = namedNumber(1) ?? (positional >= 2 ? n(1) : undefined);
          const charaNo = charaRaw !== undefined && charaRaw >= 0 ? charaRaw : undefined;
          const waitFlag =
            namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 88 || root === 89;
          const keyWaitFlag =
            namedNumber(3) !== undefined ? Boolean(namedNumber(3)) : root === 89;
          const playbackRate = Boolean(namedNumber(4)) ? this.voiceSpeedRate / 100 : 1;
          if (this.skipping) return 0;
          this.voiceAutoWaitBypassWindow = undefined;
          if (!waitFlag) {
            this.audio.voiceStart(koeNo, 'voice', charaNo, undefined, playbackRate);
            return 0;
          }
          if (!(await this.playVoiceSafe(koeNo, 'voice', charaNo, playbackRate))) return 0;
          return this.waitAudio('voice', keyWaitFlag);
        }
        case 72:
          this.messageFaces.delete(this.display.messageWindow);
          this.display.clearFace();
          break;
        case 74:
          this.saveTitle = s(0);
          break;
        case 75:
          return this.saveTitle;
        case 103: {
          // 1.1.141.3 0x54fc20 case 0x67 -> 0x6b3800: named(0) = key_wait_mode (default -1).
          const positional = args.length - command.named.length;
          const idx0 = command.named.indexOf(0);
          const keyWaitMode = idx0 >= 0 ? n(positional + idx0) | 0 : -1;
          if (this.pendingWipe) {
            const prevMode = this.wipeKeyWaitMode;
            this.wipeKeyWaitMode = keyWaitMode;
            try {
              await this.pendingWipe;
            } finally {
              this.pendingWipe = undefined;
              this.wipeKeyWaitMode = prevMode === keyWaitMode ? -1 : prevMode;
            }
          }
          return 0;
        }
        case 131:
          return command.scene;
        case 84:
          break; // Message-block boundaries delimit CD_NAME / CD_TEXT.
        case 95:
          break; // Subsequent message blocks share the active message window.
        case 120:
          this.display.setMessageSlide(
            this.scriptMessageAnimationsDisabled || this.systemOption('NO_MWND_ANIME_ONOFF')
              ? 0
              : n(0),
          );
          break;
        case 122:
          this.display.setMessageSlide();
          break;
        case 151:
          this.display.repPosition(n(0), n(1));
          break;
        case 152:
        case 153:
        case 154:
          this.audio.setChannelLevel(
            'voice',
            root === 152 ? n(0) : root === 153 ? 255 : 0,
            n(root === 152 ? 1 : 0),
          );
          break;
        case 155:
          return this.audio.channelLevel('voice');
        case 110: // global.check_selpoint (0x54cdd9)
          return Number(this.selectionSaves.length > 0);
        case 111: // global.clear_selpoint (0x54cdcf)
          this.selectionSaves.length = 0;
          this.stagedSelectionSave = undefined;
          break;
        case 144: {
          // 1.1.141.3 0x54fc20 case 0x90 (1.1.102.1 0x52579b -> 0x635c10 -> 0x5e7ca0):
          // named IDs: 0=end_order, 1=end_layer, 2=disp_flag (default 1), 3=width, 4=height.
          const named = command.named ?? [];
          const positional = args.length - named.length;
          const namedNum = (id: number, fallback: number): number => {
            const index = named.indexOf(id);
            return index < 0 ? fallback : n(positional + index) | 0;
          };
          const limit: [number, number] = [namedNum(0, 0x7fffffff), namedNum(1, 0x7fffffff)];
          const width = Math.max(0, namedNum(3, 0));
          const height = Math.max(0, namedNum(4, 0));
          const timestamp = Math.floor(Date.now() / 1000);
          return (await this.storeCapture(`${timestamp}.png`, width, height, {limit}))
            ? timestamp | 0
            : 0;
        }
        case 113:
          this.savePoint = undefined;
          break;
        case 116:
          return this.display.messageWindow;
        case 36:
          if (command.scene === '__sys_day_change') this.beginDayObjects();
          this.savePoint = this.captureSave(false, true, 1);
          return 0;
        case 112:
          return Number(Boolean(this.savePoint));
        case 0: { // global.message_box (native 0x5692e0 -> 0x61aae0 MessageBoxW)
          // Text is arg0: int args go through the %d formatter leaf 0x6baac0
          // (push $0xa at 0x569881/0x569906), string args verbatim. The raw
          // MessageBox ID is normalized by the caller (IDOK→0 at 0x5698a8,
          // IDCANCEL→1); with no host the OK normalization 0 stands.
          if (this.messageBox) {
            const text = typeof args[0] === 'number' ? String(n(0)) : s(0);
            const raw = await this.messageBox.messageBox(text, this.game.title, 0);
            return raw === 2 ? 1 : 0;
          }
          break;
        }
        case 114: // global.insert_msgbk_img (0x54cf60): (filename, x)
          this.appendHistory({name: '', text: [{text: `[image:${s(0)}]`}], voices: []});
          break;
        case 164: // 1.1.102.1 mode 5 (0x635b00 -> 0x5ec770) includes the configured overlay.
          if (this.objectsDirty) await this.renderObjects();
          this.shareCapture = await this.display.capturePng(0, 0, {
            overlay: this.game.config.get('TWITTER.OVERLAP_IMAGE')?.split('"')[1],
          });
          break;
        case 165: // 1.1.102.1 (0x635b30) frees the separate mode-5 capture.
          this.shareCapture = undefined;
          break;
        case 118:
          this.clearHistory();
          break;
        case 162:
          return this.lastSelectionMessage;
        default:
          return undefined;
      }
      return 0;
    }
    if (root === 40 && member === 1 && path.length === 2) {
      // Native 1.1.141.3 C_elm_counter_list (0x55fff9..0x560018): get_size.
      return typeof this.counterCount === 'function' ? this.counterCount() : 16;
    }
    if (root === 40 && member === -1 && path.length === 4) {
      const id = path[2]! | 0;
      const operation = path[3]!;
      const limit = typeof this.counterCount === 'function' ? this.counterCount() : 16;
      if (id < 0 || id >= limit) return 0;
      if (operation === 6 || operation === 8) {
        // 1.1.102.1 (0x533c17 -> 0x64b4f0) yields to the frame loop while waiting.
        // A newly enabled object, such as the staff roll, must be drawn first.
        await this.renderObjects();
        const elapsed = this.counter(this.sceneCounters, id, 1, []) ?? 0;
        return this.delay(n(0) - Number(elapsed), operation === 8);
      }
      return this.counter(this.sceneCounters, id, operation, args);
    }
    if ((root === 37 || root === 38) && member === 8)
      return this.worldCommand(root, member, path, args);
    if ((root === 37 || root === 38) && member === 5)
      return this.btnSelCommand(root, path, args, command);
    if ((root === 37 || root === 38) && member === 2) return this.objectCommand({...command, path});
    if (root === 38 && member === 3) {
      // Native 1.1.141.3 0x553e80 (jump table 0x555520): stage.mwnd[idx].*
      if (path[2] === -1 && path.length === 5) {
        const idx = path[3]!;
        const op = path[4]!;
        if (op === 1 || op === 15 || op === 16) {
          // 1 and 15 queue the animation wait. 16 starts the same animation without waiting.
          if (idx === this.display.messageWindow) {
            const opening = this.display.openMessage(this.messageAnimation('open', idx));
            if (op !== 16) await opening;
          }
          return 0;
        }
        if (op === 2 || op === 13 || op === 14 || op === 22) {
          // 2=close / 13=close_wait (0x5540d1), 14=end_close (0x5540df), 22=close_nowait (0x554fe8)
          this.messageFaces.delete(idx);
          if (idx !== this.display.messageWindow) return 0;
          if (op === 14 && !this.display.isMessageOpen()) return 0;
          if (op === 2 || op === 13) {
            const anime = this.messageAnimation('close', idx);
            if (anime.type > 0 && anime.time > 0) {
              await this.display.closeMessageWithAnimation(anime);
            } else this.display.closeMessage();
          } else {
            this.display.closeMessage();
          }
          this.pageVoices = [];
          this.pendingText = false;
          return 0;
        }
        if (op === 3) {
          // clear (0x55424e lines 289-314)
          this.messageFaces.delete(idx);
          this.clearMessageWaitState(idx);
          if (idx === this.display.messageWindow) {
            this.display.clearText();
            this.pageVoices = [];
            this.pendingText = false;
          }
          if (this.shouldStopVoiceOnClear()) this.audio?.stop('voice', 100);
          return 0;
        }
        if (op === 7) {
          // size([n]) (0x554cae)
          if (idx === this.display.messageWindow) {
            const textSize = args.length ? n(0) : undefined;
            this.queueMessageAction(() => this.display.setTextSize(textSize));
          }
          return 0;
        }
        if (op === 8) {
          this.display.setMessageTextColor(args.length ? n(0) : -1, idx);
          return 0;
        }
        if (op === 84) {
          // pen offset ([layer+0xe8/+0xec], 0x554c3c): () resets to the
          // layer defaults, (x,y) sets the pen base for subsequent text.
          if (idx === this.display.messageWindow) {
            if (args.length === 0) this.display.resetMwndPenOffset();
            else if (args.length === 2) this.display.setMwndPenOffset(n(0) | 0, n(1) | 0);
          }
          return 0;
        }
        if (op === 86) {
          // layer tuple (+0x194..+0x1a0, flag +0x1a7; leaf 0x5ea0d0):
          // () clears only the flag; (a..) stores tuple + sets flag.
          if (idx === this.display.messageWindow) {
            if (args.length === 0) this.display.clearMwndLayerTupleFlag();
            else if (args.length <= 4) this.display.setMwndLayerTuple([n(0), n(1), n(2), n(3)]);
          }
          return 0;
        }
        if (op === 9 || op === 26 || op === 27) return this.messageVoice(command, op, idx);
        if (op === 10 || op === 11) {
          // 10=layer (+0x128, 0x5550c6), 11=order (+0x12c, 0x5550f4)
          const cur = this.mwndWindowOverrides.get(idx);
          if (!args.length) {
            if (op === 10) return cur?.layer ?? 0;
            return cur?.order ?? (Number(this.game.config.get('MWND.ORDER') ?? 200) | 0);
          }
          const next = cur ?? {};
          if (op === 10) next.layer = n(0) | 0;
          else next.order = n(0) | 0;
          this.mwndWindowOverrides.set(idx, next);
          return 0;
        }
        if (op === 65) {
          // check_open (0x5540bc -> [esi + 0x1d6])
          return idx === this.display.messageWindow ? Number(this.display.isMessageOpen()) : 0;
        }
        if (op >= 66 && op <= 77) {
          // 66..77 (0x42..0x4d, 0x55518e..0x555315): window_pos, window_size, window_moji_cnt.
          // Note native x86: 76 (0x4c -> 0x55530f) reads [esi+0x164] (cnt_y); 77 (0x4d -> 0x5552ff) reads [esi+0x160] (cnt_x).
          const layout = parseMwndLayout(this.game.config, idx);
          const ov = this.mwndWindowOverrides.get(idx);
          if (op === 66) {
            if (ov) delete ov.pos;
            return 0;
          }
          if (op === 67) {
            if (ov) delete ov.size;
            return 0;
          }
          if (op === 68) {
            const next = ov ?? {};
            next.pos = [n(0) | 0, n(1) | 0];
            this.mwndWindowOverrides.set(idx, next);
            return 0;
          }
          if (op === 69) {
            const next = ov ?? {};
            next.size = [n(0) | 0, n(1) | 0];
            this.mwndWindowOverrides.set(idx, next);
            return 0;
          }
          if (op === 70) return (ov?.pos ?? layout.windowPos)[0];
          if (op === 71) return (ov?.pos ?? layout.windowPos)[1];
          if (op === 72) return (ov?.size ?? layout.windowSize)[0];
          if (op === 73) return (ov?.size ?? layout.windowSize)[1];
          if (op === 74) {
            if (ov) delete ov.mojiCnt;
            return 0;
          }
          if (op === 75) {
            const next = ov ?? {};
            next.mojiCnt = [n(0) | 0, n(1) | 0];
            this.mwndWindowOverrides.set(idx, next);
            return 0;
          }
          if (op === 76) return ov?.mojiCnt ? ov.mojiCnt[1] : layout.rows;
          if (op === 77) return ov?.mojiCnt ? ov.mojiCnt[0] : layout.columns;
        }
        if (op === 33 || op === 36 || op === 39 || op === 40) {
          // 1.1.141.3 0x555427..0x55549e: default open/close anime type & time from Gameexe.
          const cfg = parseMwndAnimation(this.game.config, idx, op === 33 || op === 36 ? 'open' : 'close');
          return op === 36 || op === 40 ? cfg.type : cfg.time;
        }
        if (op === 38 || op === 46 || op === 47 || op === 48) {
          // 1.1.141.3 0x5553e7..0x55541d: active (overridden or default) open/close anime type & time.
          const isOpen = op === 47 || op === 48;
          const base = parseMwndAnimation(this.game.config, idx, isOpen ? 'open' : 'close');
          const ov = isOpen ? this.messageOpenAnimations.get(idx) : this.messageCloseAnimations.get(idx);
          return op === 38 || op === 48 ? (ov?.type ?? base.type) : (ov?.time ?? base.time);
        }
        if (op === 34 || op === 37 || op === 41 || op === 42) {
          // 34=set_open_anime_time, 37=set_open_anime_type, 41=init_open_anime_type, 42=init_open_anime_time
          const settings = this.messageOpenAnimations.get(idx) ?? {};
          if (op === 34) settings.time = n(0) | 0;
          if (op === 37) settings.type = n(0) | 0;
          if (op === 41) delete settings.type;
          if (op === 42) delete settings.time;
          if (settings.type === undefined && settings.time === undefined)
            this.messageOpenAnimations.delete(idx);
          else this.messageOpenAnimations.set(idx, settings);
          return 0;
        }
        if (op === 35 || op === 43 || op === 44 || op === 45) {
          // 35=set_close_anime_time, 43=init_close_anime_type, 44=init_close_anime_time, 45=set_close_anime_type
          const settings = this.messageCloseAnimations.get(idx) ?? {};
          if (op === 35) settings.time = n(0) | 0;
          if (op === 44) delete settings.time;
          if (op === 45) settings.type = n(0) | 0;
          if (op === 43) delete settings.type;
          if (settings.type === undefined && settings.time === undefined)
            this.messageCloseAnimations.delete(idx);
          else this.messageCloseAnimations.set(idx, settings);
          return 0;
        }
        if (op === 78 || op === 79) {
          // 78=set_waku_file (0x553f8c -> 0x5f3f50), 79=init_waku_file (0x553f7c -> 0x5f3e50)
          const file = op === 78 ? s(0) : '';
          if (file) this.messageFrameFiles.set(idx, file);
          else this.messageFrameFiles.delete(idx);
          await this.display.setMessageFrameFile(idx, file);
          return 0;
        }
        if (op === 80 || op === 83) {
          // 80=get_waku_file (0x553fb6), 83=get_filter_file (0x554013)
          const override = op === 80 ? this.messageFrameFiles.get(idx) : this.messageFilterFiles.get(idx);
          if (override !== undefined) return override;
          const wakuNo = parseMwndLayout(this.game.config, idx).wakuNo;
          const waku = wakuNo >= 0 ? parseWakuConfig(this.game.config, wakuNo) : undefined;
          return (op === 80 ? waku?.wakuFile : waku?.filterFile) ?? '';
        }
        if (op === 81 || op === 82) {
          // 81=set_filter_file (0x553fe9 -> 0x5f42d0), 82=init_filter_file (0x553fd9 -> 0x5f41d0)
          const file = op === 81 ? s(0) : '';
          if (file) this.messageFilterFiles.set(idx, file);
          else this.messageFilterFiles.delete(idx);
          await this.display.setMessageFilterFile(idx, file);
          return 0;
        }
      }
      if (path[4] === 30 || path[4] === 53) return this.objectCommand(command);
      if (path.length === 6 && path[2] === -1 && path[4] === 32 && path[5] === 3) {
        // 1.1.141.3 0x555122 -> 0x559200 @ 0x559315 returns the configured button count for this MWND.
        return this.display.messageButtonCount(path[3]!);
      }
      if (path.length === 8 && path[2] === -1 && path[4] === 32 && path[5] === -1 && path[7] === 124) {
        return this.display.messageButtonPointerState(path[3]!, path[6]!);
      }
      if (path.length === 9 && path[2] === -1 && path[4] === 32 && path[5] === -1 &&
          (path[7] === 51 || path[7] === 64)) {
        // The MWND button receiver delegates X/Y to object integer events (0x555122).
        const window = path[3]!;
        const button = path[6]!;
        const axis = path[7] === 51 ? 'x' : 'y';
        if (path[8] === 5) return Number(this.display.messageButtonPositionEventActive(window, button, axis));
        if (path[8] === 3) {
          this.display.endMessageButtonPositionEvent?.(window, button, axis);
          return 0;
        }
        if (path[8] === 0 || path[8] === 7) {
          // Delay is stored raw signed natively (0x55db90 op0 [edi+0x10]=arg2
          // via delegation 0x555133 -> 0x559200 -> 0x55a2bc); the active
          // window ends at duration+delay (possibly already past). Duration
          // stays clamped only because the WAAPI consumer rejects negatives.
          this.display.offsetMessageButton(window, button, axis, n(0) | 0, {
            duration: Math.max(0, n(1) | 0),
            delay: n(2) | 0,
            easing: eventEasing(n(3) | 0),
            fill: 'backwards',
          });
          return 0;
        }
      }
      if (path.length === 9 && path[8] === 2) {
        const offsets = this.messageButtonList(path);
        if (offsets) {
          offsets.length = Math.max(0, n(0));
          this.updateMessageButton(path, offsets);
          return 0;
        }
      }
      if (
        path.length === 11 &&
        path[8] === -1 &&
        path[10] === 0 &&
        (path[7] === 112 || path[7] === 113)
      ) {
        const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 54 : 63];
        const offsets = this.messageButtonList(offsetPath);
        if (offsets) {
          offsets[path[9]!] = n(0);
          const duration = Math.max(0, n(1));
          this.updateMessageButton(
            offsetPath,
            offsets,
            duration > 0
              ? {
                  duration,
                  delay: n(2),
                  easing: eventEasing(n(3)),
                  fill: 'backwards',
                }
              : undefined,
          );
          return 0;
        }
      }
    }
    if (root === 65) {
      if (member === 13 && path.length === 3) {
        const operation = path[2];
        if (operation === 98 || operation === 99) {
          // The EXCALL override belongs to its own native context (0x54d31e–0x54d348).
          this.excallJoypadModeOverride = operation === 98 ? n(0) | 0 : -1;
          return 0;
        }
        if (operation === 100) return this.excallJoypadModeOverride;
        // Native 1.1.141.3 0x54d24e (jump table 0x54d42c, excall.script font overrides):
        // 0x57=set_font_name, 0x58=get_font_name, 0x59=init_font_name,
        // 0x5a=set_font_futoku, 0x5b=init_font_futoku, 0x5c=get_font_futoku,
        // 0x5d=set_font_shadow, 0x5e=init_font_shadow, 0x5f=get_font_shadow
        const font = (this.systemFont ??= {});
        switch (path[2]) {
          case 87:
            font.name = s(0);
            return 0;
          case 88:
            return font.name ?? '';
          case 89:
            font.name = undefined;
            return 0;
          case 90:
            font.bold = n(0) | 0;
            return 0;
          case 91:
            font.bold = undefined;
            return 0;
          case 92:
            return font.bold ?? -1;
          case 93:
            font.shadow = n(0) | 0;
            return 0;
          case 94:
            font.shadow = undefined;
            return 0;
          case 95:
            return font.shadow ?? -1;
        }
      }
      if (member === 7 && (path.length === 3 || (path.length === 4 && INTLIST_BIT_WIDTH[path[2]!])) ) {
        // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0: excall.f full C_elm_int_list + bit-view commands.
        const bitWidth = path.length === 4 ? INTLIST_BIT_WIDTH[path[2]!]! : 32;
        const op = path[path.length - 1]!;
        const limit = typeof this.excallFlagCount === 'function' ? this.excallFlagCount() : 1000;
        const viewLimit = limit * (32 / bitWidth);
        const writeBit = (idx: number, val: number): void => {
          if (bitWidth === 32) {
            if (idx < 0 || idx >= limit) return;
            this.excallFlags.set(idx, val | 0);
            return;
          }
          // Native bit leaves form bitPos=idx*w in int32 (0x5d288a `leal
          // (,%eax,4)`) and bounds-check bitPos>>5; the multiply wraps
          // (Pillar2 #390-#394).
          const bitPos = Math.imul(idx, bitWidth);
          if (bitPos < 0) return;
          const wordIdx = bitPos >> 5;
          if (wordIdx >= limit) return;
          const mask = (1 << bitWidth) - 1;
          const shift = bitPos & 31;
          const cur = this.excallFlags.get(wordIdx) ?? 0;
          this.excallFlags.set(wordIdx, (cur & ~(mask << shift)) | ((val & mask) << shift));
        };
        if (op === 1) {
          const start = n(0) | 0;
          for (let i = 1; i < args.length; i++) writeBit((start + i - 1) | 0, Number(args[i]) | 0);
          return 0;
        }
        if (op === 2) {
          // Native 0x55d64f -> 0x560cd0: excall.f is resizable (excall.alloc calls 0x560cd0).
          const next = Math.max(0, n(0) | 0);
          this.excallFlagSize = next;
          for (const key of [...this.excallFlags.keys()]) {
            if (key >= next) this.excallFlags.delete(key);
          }
          return 0;
        }
        if (op === 8) {
          const first = n(0) | 0;
          const last = n(1) | 0;
          const fill = args.length >= 3 ? n(2) | 0 : 0;
          const lo = Math.max(0, first);
          const hi = Math.min(viewLimit - 1, last);
          for (let i = lo; i <= hi; i++) writeBit(i, fill);
          return 0;
        }
        if (op === 9) return viewLimit;
        if (op === 10) {
          this.excallFlags.clear();
          return 0;
        }
      }
      if (member === 6 && path.length === 3 && path[2] === 1) {
        return typeof this.counterCount === 'function' ? this.counterCount() : 16;
      }
      if (member === 6 && path.length === 5 && path[2] === -1) {
        const id = path[3]! | 0;
        const operation = path[4]!;
        const limit = typeof this.counterCount === 'function' ? this.counterCount() : 16;
        if (id < 0 || id >= limit) return 0;
        if (operation === 6 || operation === 8) {
          await this.renderObjects();
          const elapsed = this.counter(this.systemCounters, id, 1, []) ?? 0;
          return this.delay(n(0) - Number(elapsed), operation === 8);
        }
        return this.counter(this.systemCounters, id, operation, args);
      }
      if ((member === 1 || member === 2) && path[2] === 6 && path.length === 4 && (path[3] === 1 || path[3] === 2)) {
        // 1.1.141.3 0x566580 lines 2258-2270: excall stage.objbtngroup.alloc(1)/free(2) resets EXCALL groups.
        this.resetButtonGroups(true);
        return 0;
      }
      if ((member === 1 || member === 2) && path[2] === 6 && path.length === 6 && path[3] === -1) {
        const group = 100_000 + path[4]!;
        const propKeyPrefix = `${path[0]}.${member}.6.-1.${path[4]}`;
        if (path[5] === 0 || path[5] === 1)
          return this.selectGroup(group, path[5] === 1, args, propKeyPrefix);
        return this.groupCommand(group, path[5]!, args, propKeyPrefix);
      }
      if ((member === 1 || member === 2) && path[2] === 8) {
        // 1.1.141.3 0x54d195/0x54d1c7 -> 0x566580 (member 8 = world_list -> 0x56e560)
        return this.worldCommand(650 + member, 8, [650 + member, ...path.slice(2)], args);
      }
      if ((member === 1 || member === 2) && path[2] === 4 && path[3] === -1 && path.length >= 6) {
        // 1.1.141.3 0x54d195/0x54d1c7 -> 0x566580 (member 4 = effect_list -> 0x54e140)
        return this.effectCommand(`65.${member}.${path[4]}`, path.slice(5), args);
      }
      if (path.length === 3 && (member === 1 || member === 2) && path[2] === 2) return undefined;
      if ((member === 1 || member === 2) && path[2] === 2)
        return this.objectCommand({...command, path});
      if (path.length === 2 && member === 8) return Number(this.excallAllocated);
      if (path.length === 2 && member === 12) {
        // 1.1.102.1 (0x522300): the system-call flag differs from EXCALL allocation.
        return Number(this.systemCallActive);
      }
      if (path.length === 2 && member === 4) {
        this.excallAllocated = true;
        this.systemObjects = new Map();
        this.systemBackObjects = new Map();
        this.excallFlags.clear();
        this.excallFlagSize = undefined;
        this.worldsByPage?.delete(651);
        this.worldsByPage?.delete(652);
        for (const key of [...(this.stageEffects?.keys() ?? [])]) {
          if (key.startsWith('65.')) this.stageEffects.delete(key);
        }
        return 0;
      }
      if (path.length === 2 && member === 5) {
        await this.releaseSystemObjects();
        this.systemFont = undefined;
        return 0;
      }
    }
    if ((root === 37 || root === 38) && member === 6 && path.length === 3 && (path[2] === 1 || path[2] === 2)) {
      // 1.1.141.3 0x566580 lines 2258-2270: stage.objbtngroup.alloc(1)/free(2).
      if (root === 37) {
        for (const group of [...this.backButtonGroups.keys()]) {
          if (group < 100_000) this.backButtonGroups.delete(group);
        }
      } else {
        this.resetButtonGroups(false);
      }
      return 0;
    }
    if (root === 38 && member === 6 && path.length === 5 && path[2] === -1) {
      const propKeyPrefix = `38.6.-1.${path[3]}`;
      if (path[4] === 0 || path[4] === 1)
        return this.selectGroup(path[3]!, path[4] === 1, args, propKeyPrefix);
      return this.groupCommand(path[3]!, path[4]!, args, propKeyPrefix);
    }
    if (root === 37 && member === 6 && path.length === 5 && path[2] === -1) {
      // Both pages use 0x566580 and 0x5668e0. The back page has independent groups.
      const group = path[3]!;
      const operation = path[4];
      if (operation === 2 || operation === 10) {
        this.backButtonGroups.set(group, operation === 10);
        this.groupProps?.delete(`37.6.-1.${group}.14`);
        return 0;
      }
      if (operation === 4 || operation === 5) {
        this.backButtonGroups.delete(group);
        return 0;
      }
      if (operation === 3) return -2;
      if (operation === 6 || operation === 7) return -1;
      if (operation === 8 || operation === 13 || operation === 14)
        return this.groupCommand(group, operation, args, `37.6.-1.${group}`);
    }
    if (root === 63) {
      // 1.1.141.3 reads the configured normal and quick slot counts directly.
      if (member === 68) return this.saveCount('SAVE.CNT', 10, 10000);
      if (member === 168) return this.saveCount('QUICK_SAVE.CNT', 3, 10000);
      if (member === 208) return Number(this.autoSkipEnabled);
      if (member === 5) {
        // 1.1.141.3 0x66b460: reset runtime toggles (*DAT_00ae19e0 = 0: readSkip, autoSkip, hideMwnd),
        // all SYSCOMMENU exist/enable flags, and local_extra switch/mode state back to Gameexe defaults.
        this.readSkipEnabled = false;
        this.autoSkipEnabled = false;
        if (this.userMessageHidden) this.setUserMessageHidden(false);
        this.syscomMenus = undefined;
        this.localExtraSwitches?.clear();
        this.localExtraSwitchEnable?.clear();
        this.localExtraSwitchExist?.clear();
        this.localExtraModeValues?.clear();
        this.localExtraModeEnable?.clear();
        this.localExtraModeExist?.clear();
        return 0;
      }
      if (member !== undefined) {
        const menuEntry = (Object.entries(syscomMenuFirstMember) as [keyof typeof syscomMenuFirstMember, number][]).find(
          ([, first]) => member >= first && member <= first + 4,
        );
        if (menuEntry) {
          const [menu, first] = menuEntry;
          const operation = member - first;
          // 1.1.141.3 0x56a67d..0x56ad83: set/get enable, set/get exist, then check availability.
          const [exists, enabled] = this.syscomMenuFlags(menu);
          if (operation === 1) return Number(enabled);
          if (operation === 3) return Number(exists);
          if (operation === 4) {
            if (menu === 'MSG_BACK') return Number(this.msgBackAvailable());
            if (menu === 'READ_SKIP') return Number(this.readSkipAvailable());
            if (menu === 'HIDE_MWND') return Number(this.hideMwndAvailable());
            if (menu === 'RETURN_SEL') return Number(this.returnSelAvailable());
            if (menu === 'SAVE') return Number(this.saveAvailable());
            if (menu === 'LOAD') return Number(this.loadAvailable());
            return Number(exists && enabled);
          }
          const flags: SyscomMenuFlags = operation === 0 ? [exists, Boolean(n(0))] : [Boolean(n(0)), enabled];
          this.syscomMenus = {...this.syscomMenus, [menu]: flags};
          return 0;
        }
      }
      if (member === 329) return Number(this.historyOpen);
      // Native 0x62f510 tests the input mode in the current context.
      if (member === 333) return Number(this.joypadModeActive());
      if (member === 334) {
        // 1.1.141.3 opens cfg_wnd_solo_joypad, resource 302 (0x56c1da, 0x54c760).
        await this.configuration.joypad(this.joypad.settings, (settings) => {
          this.joypad.settings = settings;
          this.persistOptions();
        });
        this.display.stage.focus({preventScroll: true});
        return 0;
      }
      if (member !== undefined && member >= 300 && member <= 306) {
        // 1.1.141.3 0x56a461..0x56a54c & 0x699d00:
        // SYSCOMMENU.LOCAL_EXTRA_SWITCH.%03d = exist, enable, default_onoff, label (idx in 0..3).
        const idx = n(0) | 0;
        const cfgField = (field: number): number => {
          if (idx < 0 || idx > 3) return 0;
          const raw = this.game.config.get(
            `SYSCOMMENU.LOCAL_EXTRA_SWITCH.${String(idx).padStart(3, '0')}`,
          );
          const parts = raw?.split(',');
          return parts && parts.length > field ? Number(Number.parseInt(parts[field]!, 10) !== 0) : 0;
        };
        if (member === 300) {
          if (idx >= 0 && idx <= 3) this.localExtraSwitches.set(idx, Number(Boolean(n(1))));
          return 0;
        }
        if (member === 301) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraSwitches.get(idx) ?? cfgField(2);
        }
        if (member === 302) {
          if (idx >= 0 && idx <= 3) this.localExtraSwitchEnable.set(idx, Number(Boolean(n(1))));
          return 0;
        }
        if (member === 303) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraSwitchEnable.get(idx) ?? cfgField(1);
        }
        if (member === 304) {
          if (idx >= 0 && idx <= 3) this.localExtraSwitchExist.set(idx, Number(Boolean(n(1))));
          return 0;
        }
        if (member === 305) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraSwitchExist.get(idx) ?? cfgField(0);
        }
        // member === 306: check_local_extra_switch_enable (0x66cc20: exist && enable)
        if (idx < 0 || idx > 3) return 0;
        const exist = this.localExtraSwitchExist.get(idx) ?? cfgField(0);
        const enable = this.localExtraSwitchEnable.get(idx) ?? cfgField(1);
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
          const raw = this.game.config.get(
            `SYSCOMMENU.LOCAL_EXTRA_MODE.${String(idx).padStart(3, '0')}`,
          );
          const parts = raw?.split(',');
          if (!parts || parts.length <= field) return 0;
          const v = Number.parseInt(parts[field]!, 10) || 0;
          return field === 2 ? v : Number(v !== 0);
        };
        if (member === 23) {
          if (idx >= 0 && idx <= 3) this.localExtraModeValues.set(idx, n(1) | 0);
          return 0;
        }
        if (member === 57) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraModeValues.get(idx) ?? cfgField(2);
        }
        if (member === 58) {
          if (idx >= 0 && idx <= 3) this.localExtraModeEnable.set(idx, Number(Boolean(n(1))));
          return 0;
        }
        if (member === 59) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraModeEnable.get(idx) ?? cfgField(1);
        }
        if (member === 62) {
          if (idx >= 0 && idx <= 3) this.localExtraModeExist.set(idx, Number(Boolean(n(1))));
          return 0;
        }
        if (member === 63) {
          if (idx < 0 || idx > 3) return 0;
          return this.localExtraModeExist.get(idx) ?? cfgField(0);
        }
        // member === 64: check_local_extra_mode_enable (0x66cc50: exist && enable)
        if (idx < 0 || idx > 3) return 0;
        const exist = this.localExtraModeExist.get(idx) ?? cfgField(0);
        const enable = this.localExtraModeEnable.get(idx) ?? cfgField(1);
        return Number(Boolean(exist && enable));
      }
      if (member === 14 || member === 15 || member === 17) {
        const slot = n(0);
        if (member === 17) return Number(this.globalExtraSwitch(slot));
        if (member === 15) this.globalExtraSwitches.delete(slot);
        else this.globalExtraSwitches.set(slot, Boolean(n(1)));
        this.persistOptions();
        for (const watcher of messageFrameWatchers)
          if (watcher.slot === slot && this.game.pack.commandNames.includes(watcher.command))
            this.pendingFrameWatchers.add(watcher);
        return 0;
      }
      const sceneKeys = ['CANCEL_SCENE', 'SAVE_SCENE', 'LOAD_SCENE', 'CONFIG_SCENE'] as const;
      const sceneKey = member === undefined ? undefined : sceneKeys[member];
      if (sceneKey && (member !== 0 || this.game.config.has(sceneKey))) {
        // 1.1.141.3 system-menu dispatch reads CANCEL_SCENE at 0x66b719.
        await this.callSystemScene(sceneKey);
        return 0;
      }
      if (member === 4 || member === 99) {
        this.screenSettings.fullscreen =
          member === 4 ? Boolean(n(0)) : this.defaultScreenSettings.fullscreen;
        this.screenSettings.fullscreenLayout = this.windowDisplay.fullscreenLayout;
        this.applyScreenSettings();
        this.persistOptions();
        return 0;
      }
      if (member === 9) return Number(this.windowDisplay.isExpanded);
      if (member === 138) {
        await this.configuration.screen(
          {
            ...this.screenSettings,
            fullscreen: this.windowDisplay.isExpanded,
            fullscreenLayout: this.windowDisplay.fullscreenLayout,
          },
          this.defaultScreenSettings,
          (settings) => {
            this.screenSettings = settings;
            this.applyScreenSettings();
            this.persistOptions();
          },
        );
        this.display.stage.focus({preventScroll: true});
        return 0;
      }
      if (member === 140) {
        // 1.1.102.1 (0x540cf6): Ccfg_wnd_solo_automode opens dialog resource 115.
        await this.configuration.autoMode(this.playback, this.playbackDefaults, playbackLimits, (settings) => {
          this.playback.autoCharacterWait = settings.autoCharacterWait;
          this.playback.autoMinimumWait = settings.autoMinimumWait;
          this.persistOptions();
        });
        this.display.stage.focus({preventScroll: true});
        return 0;
      }
      if (member === 142) {
        await this.configuration.font(
          this.messageFont,
          this.defaultMessageFont,
          this.display.fontChoices,
          (settings) => {
            this.messageFont = settings;
            this.applyMessageFont();
            this.persistOptions();
          },
        );
        this.display.stage.focus({preventScroll: true});
        return 0;
      }
      if (member === 167) {
        this.moviePlayer = await this.configuration.moviePlayer(this.moviePlayer);
        this.persistOptions();
        this.display.stage.focus({preventScroll: true});
        return 0;
      }
      if (member === 283) {
        this.messageFont.name = s(0);
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 326) {
        // 1.1.141.3 0x56d34b: init_font_name resets font name to Gameexe default.
        this.messageFont.name = this.defaultMessageFont.name;
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 284) return this.messageFont.name;
      if (member === 285) {
        // 1.1.141.3 0x56d389: exact length + word search (0x53df10) of the
        // registered font list; returns 1 iff found else 0 (no throw).
        return Number(this.display.fontChoices?.some((font) => font.name === s(0)) ?? false);
      }
      if (member === 296) {
        // 1.1.141.3 0x56d3eb: set_font_bold (+0x134).
        this.messageFont.bold = Boolean(n(0));
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 297) {
        // 1.1.141.3 0x56d43a: set_font_shadow (+0x138).
        this.messageFont.shadow = n(0) | 0;
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 298) {
        this.messageFont.bold = this.defaultMessageFont.bold;
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 299) {
        this.messageFont.shadow = this.defaultMessageFont.shadow;
        this.applyMessageFont();
        this.persistOptions();
        return 0;
      }
      if (member === 307) return Number(this.messageFont.bold);
      if (member === 308) return this.messageFont.shadow;
      if (member === 10) return Number(this.dialogConfirmEnabled);
      if (member === 80 || member === 108) {
        // 1.1.141.3 0x56d073/0x56d08d: set/init confirmation dialog flag (+0x19b).
        this.dialogConfirmEnabled = member === 80 ? Boolean(n(0)) : true;
        return 0;
      }
      if (member === 189 || member === 190 || member === 191) {
        // 1.1.141.3 0x56ce7b..0x56cefc & 0x619820: object_disp_flag (+0x170), default CONFIG.OBJECT_DISP.%03d.ONOFF.
        const idx = n(0) | 0;
        const map = (this.objectDispFlags ??= new Map());
        if (member === 191) {
          if (idx < 0) return 0;
          return (
            map.get(idx) ??
            Number(this.game.config.get(`CONFIG.OBJECT_DISP.${String(idx).padStart(3, '0')}.ONOFF`) === '1')
          );
        }
        if (idx >= 0) {
          if (member === 189) map.set(idx, Number(Boolean(n(1))));
          else map.delete(idx);
        }
        return 0;
      }
      if (member === 164 || member === 165 || member === 166) {
        // 1.1.141.3 0x56cfba..0x56d03a & 0x619820: global_extra_mode (+0x188), default CONFIG.GLOBAL_EXTRA_MODE.%03d.MODE.
        const idx = n(0) | 0;
        const map = (this.localExtraModes ??= new Map());
        if (member === 166) {
          if (idx < 0) return 0;
          const configured = this.game.config.get(
            `CONFIG.GLOBAL_EXTRA_MODE.${String(idx).padStart(3, '0')}.MODE`,
          );
          return map.get(idx) ?? (Number.parseInt(configured ?? '0', 10) || 0);
        }
        if (idx >= 0) {
          if (member === 164) map.set(idx, n(1) | 0);
          else map.delete(idx);
        }
        return 0;
      }
      if (member === 311 || member === 312 || member === 313) {
        // 1.1.141.3 0x56cc89..0x56ccbe & 0x619720: mouse_cursor_hide_onoff (+0x14c), default CONFIG.MOUSE_CURSOR_HIDE_ONOFF.
        if (member === 313) {
          return Number(
            this.mouseCursorHideEnabled ??
              this.game.config.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF') === '1',
          );
        }
        this.mouseCursorHideEnabled = member === 311 ? Boolean(n(0)) : undefined;
        return 0;
      }
      if (member === 317 || member === 318 || member === 319) {
        // 1.1.141.3 0x56ccd8..0x56cd09 & 0x619720: mouse_cursor_hide_time (+0x150), default CONFIG.MOUSE_CURSOR_HIDE_TIME.
        if (member === 319) {
          return (
            this.mouseCursorHideTime ??
            (Number.parseInt(this.game.config.get('CONFIG.MOUSE_CURSOR_HIDE_TIME') ?? '0', 10) || 0)
          );
        }
        this.mouseCursorHideTime = member === 317 ? n(0) | 0 : undefined;
        return 0;
      }
      if (member === 330) {
        // 1.1.134.0 0x569351 / 1.1.141.3 0x56d9a5: get_system_extra_int_value(index).
        const idx = n(0) | 0;
        if (idx < 0) return 0;
        const cntRaw = this.game.config.get('SYSTEM.EXTRA_INT_VALUE.CNT');
        if (cntRaw !== undefined && idx >= (Number.parseInt(cntRaw, 10) || 0)) return 0;
        return (
          Number.parseInt(
            this.game.config.get(`SYSTEM.EXTRA_INT_VALUE.${String(idx).padStart(3, '0')}`) ?? '0',
            10,
          ) || 0
        );
      }
      if (member === 331) {
        // 1.1.134.0 0x569381 / 1.1.141.3 0x56d9d6: get_system_extra_str_value(index).
        const idx = n(0) | 0;
        if (idx < 0) return '';
        const cntRaw = this.game.config.get('SYSTEM.EXTRA_STR_VALUE.CNT');
        if (cntRaw !== undefined && idx >= (Number.parseInt(cntRaw, 10) || 0)) return '';
        const raw = this.game.config.get(`SYSTEM.EXTRA_STR_VALUE.${String(idx).padStart(3, '0')}`);
        return raw?.match(/"([^"]*)"/)?.[1] ?? '';
      }
      if (member !== undefined && member >= 336 && member <= 339) {
        // 1.1.141.3 0x56bef2..0x56c017: msg_back entry namae(336), msg(337), has_koe(338), has_load(339).
        const idx = n(0) | 0;
        const entry = idx >= 0 ? this.backlog[idx] : undefined;
        if (member === 336) return entry?.name ?? '';
        if (member === 337) return entry ? entry.text.map((f) => f.text).join('') : '';
        if (member === 338) return Number(Boolean(entry && entry.voices.length > 0));
        return Number(Boolean(entry && this.historyPoints.has(entry)));
      }
      const quickCountOf = (key: string, preset: number, max: number): number => {
        const parsed = configIntPrefix(this.game?.config?.get(key), preset);
        return parsed >= 0 && parsed <= max ? parsed : preset;
      };
      const unifiedSlot = (absRaw: number): [Map<number, PlayerSave>, number] | undefined => {
        const saveCnt = quickCountOf('SAVE.CNT', 10, 10000);
        const quickCnt = quickCountOf('QUICK_SAVE.CNT', 3, 10000);
        const total = saveCnt + quickCnt + quickCountOf('END_SAVE.CNT', 0, 1);
        const abs = absRaw | 0;
        if (abs < 0 || abs >= total) return undefined;
        if (abs < saveCnt) return [this.saves, abs];
        if (abs < saveCnt + quickCnt) return [this.quickSaves, abs - saveCnt];
        return [this.endSaves, abs - saveCnt - quickCnt];
      };
      const quickUnifiedSlot = (rel: number): [Map<number, PlayerSave>, number] | undefined =>
        unifiedSlot(((rel | 0) + quickCountOf('SAVE.CNT', 10, 10000)) | 0);
      const quickSlotAt = (rel: number): PlayerSave | undefined => {
        const addr = quickUnifiedSlot(rel);
        return addr ? addr[0]?.get(addr[1]) : undefined;
      };
      if (member === 69 || member === 169)
        return Number(Boolean(member === 69 ? this.saveSlot(n(0)) : quickSlotAt(n(0))));
      if (member === 79 || member === 170)
        return this.newestSlot(
          member === 79 ? this.saves : this.quickSaves,
          n(0),
          args.length > 1 ? n(1) : Infinity,
          member === 79 ? 0 : this.saveCount('SAVE.CNT', 10, 10000),
        );
      const slot = this.saveSlot(n(0));
      const quick = quickSlotAt(n(0));
      if (member === 78 || member === 179) return (member === 78 ? slot : quick)?.title ?? '';
      if (member === 320) return slot ? (slot.appendDir ?? this.game.appendDir ?? '') : '';
      if (member === 321) return slot ? (slot.appendName ?? this.game.appendName ?? '') : '';
      // 1.1.141.3 0x56bd71 / 0x56bdbe: quick-save append_dir (+0x28) / append_name (+0x228).
      if (member === 322) return quick ? (quick.appendDir ?? this.game.appendDir ?? '') : '';
      if (member === 323) return quick ? (quick.appendName ?? this.game.appendName ?? '') : '';
      if (member === 180 || member === 181) {
        const save = member === 180 ? slot : quick;
        if (save) {
          const addr =
            member === 180 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
          if (addr) await this.writeSlot(addr[0], addr[1], {...save, comment: s(1)});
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
        await this.updateSlots(slots, [[index, undefined]]);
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
        if (slots === other) {
          await this.updateSlots(slots, [
            [first, target],
            [second, source],
          ]);
        } else {
          await this.updateSlots(slots, [[first, target]]);
          await this.updateSlots(other, [[second, source]]);
        }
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
        await this.writeSlot(dstSlots, dstIndex, save);
        return 1;
      }
      if (member === 249 || member === 18) {
        if (!this.syscomMenuFlags('SAVE')[1] || !this.savePoint) return 0;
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
          this.dialogConfirmEnabled &&
          slots.get(index) &&
          this.saveOverwriteConfirm &&
          !(await this.saveOverwriteConfirm(index))
        )
          return 0;
        await this.writeSlot(slots, index, {
          ...this.savePoint,
          timestamp: Date.now(),
          comment: slots.get(index)?.comment,
        });
        this.root.dataset.savedPage = String(this.pages);
        // Both save commands play SE.004 when the sound flag is set.
        if (n(2)) await this.playSystemSound(4);
        return 1;
      }
      if (member === 256 || member === 20) {
        const save = member === 256 ? slot : quick;
        if (save && this.syscomMenuFlags('LOAD')[1]) {
          // Native tnm_syscom_load (0x66be60) & tnm_syscom_quick_load (0x66c150):
          // args[2] (se_flag) plays SE.005; args[3] (wipe_flag) queues LOAD.WIPE
          // (0x66beea / 0x66c1e9).
          this.pendingLoadSound = Boolean(n(2));
          this.pendingLoadWipe = args.length >= 4 && Boolean(n(3));
          if (this.systemCallActive) {
            this.selectedSave = save;
            this.vm.returnFromHostScene();
          } else this.loadSave(save);
        }
        return 0;
      }
      for (const [index, [set, reset, get]] of filterCommands.entries()) {
        if (member === get) return this.filterColor[index]!;
        if (member === set || member === reset) {
          const value =
            member === set ? Math.max(0, Math.min(255, n(0))) : this.filterDefaults[index]!;
          if (value !== this.filterColor[index]) {
            this.filterColor[index] = value;
            this.display.setMessageFilter(this.filterColor);
            this.persistOptions();
          }
          return 0;
        }
      }
      for (const [option, set, reset, get] of systemOptions) {
        if (member === get) return Number(this.systemOption(option));
        if (member === set || member === reset) {
          this.setSystemOption(option, member === set ? Boolean(n(0)) : undefined);
          return 0;
        }
      }
      if (member === 48) return this.playback.messageSpeed;
      if (member === 50) return Number(this.playback.messageNowait);
      if (member === 46 || member === 47) {
        this.setPlaybackOption(
          'messageSpeed',
          member === 46
            ? Math.max(0, Math.min(playbackLimits.messageSpeed, n(0)))
            : this.playbackDefaults.messageSpeed,
        );
        return 0;
      }
      if (member === 49 || member === 107) {
        this.setPlaybackOption(
          'messageNowait',
          member === 49 ? Boolean(n(0)) : this.playbackDefaults.messageNowait,
        );
        return 0;
      }
      for (const [kind, set, reset, get] of soundLevels) {
        if (member === get) return this.audio.level(kind);
        if (member === set || member === reset) {
          this.audio.setLevel(kind, member === set ? n(0) : undefined);
          // Native volume refresh 0x682050 re-sends the MOV slot to a
          // playing movie via 0x5db3f0 (Pillar2 #503).
          if (kind === 'ALL' || kind === 'MOV') this.applyMovieVolume();
          return 0;
        }
      }
      for (const [kind, set, reset, get] of soundSwitches) {
        if (member === get) return Number(this.audio.enabled(kind));
        if (member === set || member === reset) {
          this.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));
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
          const values = this.vm.readIntList(listRef as readonly number[], ofs, cnt);
          const custom = [...(existing.customValues ?? [])];
          for (let i = 0; i < values.length; i++) custom[i] = values[i]!;
          await this.writeSlot(slots, slotIndex, {...existing, customValues: custom});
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
          this.vm.writeIntList(listRef as readonly number[], ofs, out);
        }
        return 0;
      }
      if (member === 207) {
        this.autoSkipEnabled = Boolean(n(0));
        return 0;
      }
      if (member === 228) {
        // Native tnm_syscom_return_to_sel (0x56a705 -> 0x66c8f0):
        // arg0=warning_flag, arg1=se_flag (SE.007 @ 0x66c94f), arg2=wipe_flag (LOAD.WIPE @ 0x66c92a).
        const target = this.selectionSaves.pop();
        if (!target) return 0;
        this.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
        if (n(1)) await this.playSystemSound(7);
        if (this.systemCallActive) {
          this.selectedSave = target;
          this.vm.returnFromHostScene();
        } else {
          this.loadSave(target);
        }
        return 0;
      }
      if (member === 200) {
        this.readSkipEnabled = Boolean(n(0)) && this.readSkipAvailable();
        return 0;
      }
      if (member === 310) {
        // Native tnm_syscom_msg_back_load (0x56b0f7 -> 0x66c750):
        // arg1=se_flag (SE.005 @ 0x66c8a2), arg2=wipe_flag (LOAD.WIPE @ 0x66c87d).
        if (this.historyTarget) {
          // Native 1.1.141.3 0x66ac50: resolved snapshot == current
          // ([0xae19e8]) -> return without load/log (0x66ace6-0x66acf0);
          // dispatcher 0x6317c0 still returns 1 (0x632433) (Pillar2 #407).
          if (
            this.historyTargetPoint !== undefined &&
            this.historyTargetPoint === this.msgbackCurrentPoint
          ) {
            return 1;
          }
          this.pendingLoadSound = Boolean(n(1));
          this.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
          if (this.historyTargetPoint !== undefined) {
            this.msgbackCurrentPoint = this.historyTargetPoint;
          }
          if (this.systemCallActive) {
            this.selectedSave = this.historyTarget;
            this.vm.returnFromHostScene();
          } else {
            this.loadSave(this.historyTarget);
          }
          return 1;
        }
        return 0;
      }
      if (member === 192) {
        await this.openHistory();
        return 0;
      }
      if (member === 201) return Number(this.readSkipEnabled);
      if (member === 199) {
        // 1.1.141.3 0x56a9da converts signed accumulated milliseconds to five output refs.
        const time = this.totalPlayTime();
        const parts = [
          time / 86_400_000n,
          (time / 3_600_000n) % 24n,
          (time / 60_000n) % 60n,
          (time / 1000n) % 60n,
          time % 1000n,
        ];
        for (const [index, part] of parts.entries()) {
          const ref = args[index];
          if (Array.isArray(ref)) this.vm.assign(ref as readonly number[], Number(BigInt.asIntN(32, part)));
        }
        return 0;
      }
      if (member === 229) {
        // 1.1.141.3 0x56ac21 accepts day, hour, minute, second, and millisecond without clamping.
        this.playTimeBase =
          BigInt(n(0) | 0) * 86_400_000n +
          BigInt(n(1) | 0) * 3_600_000n +
          BigInt(n(2) | 0) * 60_000n +
          BigInt(n(3) | 0) * 1000n +
          BigInt(n(4) | 0);
        this.playTimeStartedAt = Math.trunc(performance.now());
        this.persistPlayTime();
        return 0;
      }
      if (member === 236) {
        // Native 0x649e80 resolves the scene name and starts a system call
        // at entry zero or the supplied index, with only int/string arguments.
        const scene = this.game.pack.sceneNames.find((name) => name.toLowerCase() === s(0).toLowerCase());
        if (!scene) return 0;
        const values = args[2];
        const parameters = Array.isArray(values)
          ? values.filter((value) => typeof value === 'number' || typeof value === 'string')
          : [];
        await this.runSystemScene(scene, n(1), parameters);
        return 1;
      }
      if (member === 288) {
        // 1.1.141.3 0x56a946 -> 0x66cb40: replay latest koe with replay jitan switch (+0x156 = voiceSpeedSwitches[2]).
        if (this.lastKoeNo >= 0) {
          const rate = this.voiceSpeedSwitches[2] ? this.voiceSpeedRate / 100 : 1;
          this.audio.voiceStart(
            this.lastKoeNo,
            'voice',
            this.lastKoeChar >= 0 ? this.lastKoeChar : undefined,
            undefined,
            rate,
          );
        }
        return 0;
      }
      // 1.1.141.3 0x56a950..0x56a9af: latest koe_no (+0x338), chara_no (+0x33c), check (>= 0), and clear (-1).
      if (member === 289) return this.lastKoeNo;
      if (member === 291) return this.lastKoeChar;
      if (member === 292) return Number(this.lastKoeNo >= 0);
      if (member === 293) {
        this.lastKoeNo = -1;
        this.lastKoeChar = -1;
        return 0;
      }
      // 1.1.141.3 0x56a9b4 / 0x56a9c7: current save-point title ([0xae1aa4]+0x40) and message ([0xae1aa4]+0x58).
      if (member === 294) return this.savePoint?.title ?? this.saveTitle ?? '';
      if (member === 295) {
        return (this.savePoint?.message?.text.map(({text}) => text).join('') ?? '').replace(/[\r\n]+/g, '');
      }
      if (member === 221) {
        this.setUserMessageHidden(Boolean(n(0)));
        return 0;
      }
      if (member === 222) return Number(this.userMessageHidden);
      if (member === 148 || member === 149) {
        // 1.1.141.3 0x56c7fd: set_koe_mode clamps any value outside {0, 1, 2} to 0.
        const mode = member === 148 ? n(0) | 0 : 0;
        this.voiceMode = mode === 0 || mode === 1 || mode === 2 ? mode : 0;
        return 0;
      }
      if (member === 150) return this.voiceMode;
      if (member === 277 || member === 278) {
        this.audio.setSoundLevel(n(0), member === 277 ? n(1) : undefined);
        this.applyMovieVolume();
        return 0;
      }
      if (member === 279) return this.audio.soundLevel(n(0));
      if (member === 280 || member === 281) {
        // 1.1.141.3 0x56c454/0x56c5d1: set/init sound_onoff(ch) for 0 <= ch < 32.
        this.audio.setSoundEnabled(n(0), member === 280 ? Boolean(n(1)) : true);
        return 0;
      }
      if (member === 282) return Number(this.audio.soundEnabled(n(0)));
      if (member === 145) return Number(this.audio.characterEnabled(n(0)));
      if (member === 188) return this.audio.characterLevel(n(0));
      if (member === 143 || member === 144) {
        this.audio.setCharacterEnabled(n(0), member === 143 ? Boolean(n(1)) : undefined);
        return 0;
      }
      if (member === 186 || member === 187) {
        this.audio.setCharacterLevel(n(0), member === 186 ? n(1) : undefined);
        return 0;
      }
      if (member === 96) return this.playback.voiceDuckLevel;
      if (member === 98) return Number(this.playback.voiceDuckEnabled);
      if (member === 94 || member === 95) {
        this.setPlaybackOption(
          'voiceDuckLevel',
          member === 94
            ? Math.max(0, Math.min(playbackLimits.voiceDuckLevel, n(0)))
            : this.playbackDefaults.voiceDuckLevel,
        );
        this.applyVoiceDuck();
        return 0;
      }
      if (member === 97 || member === 106) {
        this.setPlaybackOption(
          'voiceDuckEnabled',
          member === 97 ? Boolean(n(0)) : this.playbackDefaults.voiceDuckEnabled,
        );
        this.applyVoiceDuck();
        return 0;
      }
      if (member === 214) {
        this.autoEnabled = Boolean(n(0));
        return 0;
      }
      if (member === 215) return Number(this.autoEnabled);
      if (member === 53) return this.playback.autoCharacterWait;
      if (member === 56) return this.playback.autoMinimumWait;
      if (member === 51 || member === 52) {
        this.setPlaybackOption(
          'autoCharacterWait',
          member === 51
            ? Math.max(0, Math.min(playbackLimits.autoCharacterWait, n(0)))
            : this.playbackDefaults.autoCharacterWait,
        );
        return 0;
      }
      if (member === 54 || member === 55) {
        this.setPlaybackOption(
          'autoMinimumWait',
          member === 54
            ? Math.max(0, Math.min(playbackLimits.autoMinimumWait, n(0)))
            : this.playbackDefaults.autoMinimumWait,
        );
        return 0;
      }
      if (member === 152 || member === 162) {
        this.voiceSpeedRate = member === 152 ? Math.max(100, Math.min(300, n(0) | 0)) : 100;
        this.persistOptions();
        return 0;
      }
      if (member === 163) return this.voiceSpeedRate;
      if (member !== undefined && member >= 153 && member <= 161) {
        const index = Math.trunc((member - 153) / 3);
        const op = (member - 153) % 3;
        if (op === 2) return Number(this.voiceSpeedSwitches[index]);
        this.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : false;
        this.persistOptions();
        return 0;
      }
      if (member === 269) {
        const endCount = this.saveCount('END_SAVE.CNT', 0, 1);
        const endSave = endCount > 0 ? this.endSaves.get(0) : undefined;
        if (!endSave || !this.syscomMenuFlags('LOAD')[1]) return 0;
        // Native tnm_syscom_end_load (0x66c480): arg1=se_flag (0x66c529), arg2=wipe_flag (0x66c50f).
        this.pendingLoadSound = Boolean(n(1));
        this.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
        if (this.systemCallActive) {
          this.selectedSave = endSave;
          this.vm.returnFromHostScene();
        } else this.loadSave(endSave);
        return 0;
      }
      if (member === 270) {
        const endCount = this.saveCount('END_SAVE.CNT', 0, 1);
        const index = n(0) | 0;
        return Number(index >= 0 && index < endCount && this.endSaves.has(index));
      }
      if (member === 271) {
        const endCount = this.saveCount('END_SAVE.CNT', 0, 1);
        if (endCount <= 0 || !this.syscomMenuFlags('SAVE')[1] || !this.savePoint) return 0;
        await this.writeSlot(this.endSaves, 0, {...this.savePoint, timestamp: Date.now()});
        if (n(1)) await this.playSystemSound(4);
        return 1;
      }
      if (member !== undefined && member >= 272 && member <= 276) {
        // The inner-save receiver uses a separate, in-memory array (0x56aeaf–0x56b08b).
        const count = this.saveCount('INNER_SAVE.CNT', 0, 100);
        const index = n(0) | 0;
        const valid = index >= 0 && index < count;
        const save = valid ? this.innerSaves.get(index) : undefined;
        if (member === 272) {
          if (valid && this.savePoint) this.innerSaves.set(index, {...this.savePoint});
          return 1;
        }
        if (member === 273) {
          if (!save || !this.syscomMenuFlags('LOAD')[1]) return 0;
          // Native tnm_syscom_inner_load (0x66c560): arg2=se_flag, arg3=wipe_flag (0x66c5ec).
          this.pendingLoadSound = Boolean(n(2));
          this.pendingLoadWipe = args.length >= 4 && Boolean(n(3));
          if (this.systemCallActive) {
            this.selectedSave = save;
            this.vm.returnFromHostScene();
          } else this.loadSave(save);
          return 1;
        }
        if (member === 274) {
          const destination = n(1) | 0;
          if (valid && destination >= 0 && destination < count) {
            if (save) this.innerSaves.set(destination, save);
            else this.innerSaves.delete(destination);
          }
          return 1;
        }
        if (member === 275) return Number(Boolean(save));
        if (valid) this.innerSaves.delete(index);
        return 1;
      }
      if (member === 242) {
        void this.dispose();
        return 0;
      }
      if (member === 235) {
        // 1.1.102.1 plays SE.006 for Return to Title (0x63579d).
        if (n(1)) await this.playSystemSound(6);
        for (const active of this.pcmEvents.values()) active.cancel();
        this.pcmEvents.clear();
        this.frameActions.clear();
        this.frameActionCounters.clear();
        this.pendingButtonCalls.length = 0;
        this.lastSelectionMessage = '';
        // Native 0x6321f0 -> 0x5bb740: reinit G_excall and modal state on return_to_menu.
        await this.releaseSystemObjects();
        this.activeGroups.clear();
        this.cancelGroups.clear();
        this.groupCancelSe.clear();
        this.backButtonGroups.clear();
        this.decisions.clear();
        this.lastGroupResults.clear();
        this.groupHitNos.clear();
        this.groupPushedNos.clear();
        this.lastGroupActions.clear();
        this.display.syncObjectButtonGroups(this.activeGroups);
        this.timeStopped = false;
        this.userMessageHidden = false;
        this.messageHidden = false;
        this.mwndBtnTouchEnabled = true;
        this.mouseCursorNo = 0;
        this.display.setScenePaused(false);
        this.display.setMessageDisplayed(true);
        this.display.stage.style.cursor = '';
        this.messageFilterFiles.clear();
        this.display.clearMessageFilterFiles();
        this.messageFrameFiles.clear();
        this.display.clearMessageFrameFiles();
        this.mwndWindowOverrides.clear();
        this.display.closeMessage();
        this.pendingText = false;
        this.readSkipEnabled = this.autoSkipEnabled = this.autoEnabled = false;
        this.scriptMsgBackDisabled = false;
        this.scriptMsgBackDispOff = false;
        this.shortcutDisabled = false;
        this.scriptHideMwndDisabled = false;
        this.endMsgByKeyDisabled = false;
        this.scriptMessageNowait = false;
        this.scriptHistoryRecordingDisabled = this.scriptAutoSavePointDisabled = false;
        this.scriptKoeDontStopOn = this.scriptKoeDontStopOff = false;
        this.scriptMwndOpenAnimeForce = false;
        this.keyWaitDisabled = false;
        this.scriptFlag10 = false;
        this.skipTriggerArmed = this.skipTriggerFired = false;
        this.msgAsyncMode = this.msgAsyncModeOnce = false;
        this.scriptAutoMode = false;
        this.scriptAutoModeMojiWait = this.scriptAutoModeMinWait = -1;
        this.scriptFlag96 = false;
        this.scriptBgmFade = false;
        this.audio.setScriptBgmFade?.(false);
        this.scriptFlag68 = this.scriptFlag69 = this.scriptFlag70 = false;
        this.scriptMouseCursorHideOnoff = this.scriptMouseCursorHideTime = -1;
        this.scriptMessageAnimationsDisabled = false;
        this.skipUnreadOverride = undefined;
        this.skipAllowed = true;
        this.mouseMoveByKeyDisabled = false;
        this.scriptFont = undefined;
        this.joypadModeOverride = -1;
        if (this.stageEffects?.size) {
          this.stageEffects.clear();
          this.applyScreenEffects();
        }
        this.maskEvents?.clear();
        this.worldsByPage?.clear();
        this.btnSelItemsByPage?.clear();
        void this.display.restoreObjectMasks?.([]);
        this.display.endEffect?.();
        this.lastKoeNo = -1;
        this.lastKoeChar = -1;
        this.cgTableDisabled = false;
        this.savePoint = undefined;
        this.sceneCounters.clear();
        this.vm.returnToMenu();
      }
      if (member === 11 || member === 12) {
        // Native 0x56a10f/0x56a162: al_id selects the form (0=global byte,
        // 1=per-button signed-bounds-checked; >=2 no-op). The global toggle
        // never clears the per-button vector (gate reads both at 0x615f75).
        const positional = args.length - command.named.length;
        if (positional === 0) {
          this.messageButtonsEnabled = member === 11;
        } else if (positional === 1) {
          const id = n(0) | 0;
          if (id >= 0 && id < 256) {
            if (member === 11) this.disabledMessageButtons.delete(id);
            else this.disabledMessageButtons.add(id);
          }
        }
        return 0;
      }
      if (member === 286) {
        // 1.1.102.1 (0x5eddb0) allocates the mode-4 targets at the requested dimensions.
        const width = n(0) | 0;
        const height = n(1) | 0;
        this.captureSize = width > 0 && height > 0 && width * height <= 16_777_216 ? [width, height] : undefined;
        this.captureBuffer = undefined;
        return 0;
      }
      if (member === 287) {
        this.captureSize = undefined;
        this.captureBuffer = undefined;
        return 0;
      }
      if (member === 316) {
        if (this.objectsDirty) await this.renderObjects();
        this.captureBuffer = await this.display.capturePng(n(0) | 0, n(1) | 0, {size: this.captureSize});
        return 0;
      }
      if (member === 290) {
        // 1.1.102.1 (0x635c50 -> 0x5e7ca0) writes a translated stage PNG
        // to the capture folder. The browser owns that folder in game storage.
        const capture = await this.storeCapture(`${s(2)}.png`, n(0) | 0, n(1) | 0,
          this.captureSize ? {size: this.captureSize} : undefined);
        if (capture) this.captureBuffer = capture;
        return 0;
      }
      if (member === 327) {
        // 1.1.102.1 (0x63cd20) opens the host's picture-sharing dialog for this capture.
        if (this.shareCapture) {
          await this.configuration.shareCapture(
            this.shareCapture, this.game.config.get('TWITTER.INITIAL_TWEET_TEXT')?.split('"')[1] ?? '',
          );
          this.display.stage.focus({preventScroll: true});
        }
        return 0;
      }
      if (member === 314 || member === 315)
        return this.captureFileCommand(member, args, command.named ?? []);
      if (systemFlags.has(member!)) {
        if (member === 6 || member === 7) this.systemMenuEnabled = member === 6;
        if (member === 133 || member === 134) this.mwndBtnTouchEnabled = member === 133;
        return 0;
      }
    }
    if (root === 64 && (member === 0 || member === 1)) {
      // 1.1.141.3 0x563365/0x563376 & 0x62f100: script auto mode (+0x355) is independent of user autoEnabled (+0x141).
      this.scriptAutoMode = member === 0;
      return 0;
    }
    if (root === 64 && member !== undefined && member >= 60 && member <= 65) {
      // 1.1.141.3 0x563387..0x5633fd & 0x62f130/0x62f160: script auto_mode_moji_wait (+0x358) & min_wait (+0x35c).
      if (member === 60) this.scriptAutoModeMojiWait = n(0) | 0;
      else if (member === 62) this.scriptAutoModeMojiWait = -1;
      else if (member === 64) return this.scriptAutoModeMojiWait;
      else if (member === 61) this.scriptAutoModeMinWait = n(0) | 0;
      else if (member === 63) this.scriptAutoModeMinWait = -1;
      else if (member === 65) return this.scriptAutoModeMinWait;
      return 0;
    }
    if (root === 64 && (member === 4 || member === 16)) {
      // 1.1.141.3 0x563692/0x5636ac & 0x5e9d8f: force MWND open animation (+0x37d).
      if (member === 4) this.scriptMwndOpenAnimeForce = Boolean(n(0));
      else return Number(this.scriptMwndOpenAnimeForce);
      return 0;
    }
    if (root === 64 && (member === 10 || member === 24)) {
      // 1.1.141.3 0x56380e/0x563828: script flag at +0x49a.
      if (member === 10) this.scriptFlag10 = Boolean(n(0));
      else return Number(this.scriptFlag10);
      return 0;
    }
    if (root === 64 && (member === 49 || member === 50)) {
      // 1.1.141.3 0x563853/0x563864 & 0x65c105: key-wait disable flag (+0x499).
      this.keyWaitDisabled = member === 49;
      return 0;
    }
    if (root === 64 && (member === 21 || member === 22)) {
      // 1.1.141.3 0x563511/0x563537: start/end persistent async_msg_mode (+0x375/+0x376).
      this.msgAsyncMode = member === 21;
      this.msgAsyncModeOnce = false;
      return 0;
    }
    if (root === 64 && member === 18) {
      // 1.1.141.3 0x5632db -> leaf 0x62f000 exact chain: history-open (+0x168)
      // -> 0; ctrl-disable (+0x351) -> 0; skip (+0xcd) -> 1; skip-disable
      // (+0x350) -> 0; trigger fired (+0x1a5) -> 1; else raw read-skip byte.
      if (this.historyOpen) return 0;
      if (!this.skipAllowed) return 0;
      if (this.skip) return 1;
      if (this.systemSkipDisabled) return 0;
      return this.skipTriggerFired ? 1 : Number(this.readSkipEnabled);
    }
    if (root === 64 && member !== undefined && member >= 83 && member <= 86) {
      // 1.1.141.3 0x563251..0x5632c8: get/set skip_disable (+0x350) and ctrl_disable (+0x351).
      if (member === 83) return Number(this.systemSkipDisabled);
      if (member === 84) return Number(!this.skipAllowed);
      if (member === 85) this.systemSkipDisabled = Boolean(n(0));
      if (member === 86) this.skipAllowed = !Boolean(n(0));
      return 0;
    }
    if (root === 64 && (member === 34 || member === 35)) {
      // 1.1.102.1 0x6235d4 suppresses recording while still displaying the message.
      this.scriptHistoryRecordingDisabled = member === 34;
      return 0;
    }
    if (root === 64 && (member === 38 || member === 39)) {
      // 1.1.102.1 0x622bf5 gates the automatic page save point; the explicit command still works.
      this.scriptAutoSavePointDisabled = member === 38;
      return 0;
    }
    if (root === 64 && (member === 6 || member === 7)) {
      this.skipAllowed = member === 7;
      return 0;
    }
    if (root === 64 && member === 66) {
      this.timeStopped = Boolean(n(0));
      this.display.setScenePaused(this.timeStopped);
      return 0;
    }
    if (root === 64 && member === 67) return Number(this.timeStopped);
    if (root === 64 && member !== undefined && member >= 87 && member <= 95) {
      // These values belong to the story script. EXCALL resolves its own
      // overrides against configured defaults in the native font resolver.
      const font = (this.scriptFont ??= {});
      switch (member) {
        case 87: // 0x563971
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
      this.applyMessageFont();
      return 0;
    }
    if (root === 64 && member === 96) {
      // Native 0x5637c7 stores a boolean that member 97 reads at 0x5637d9.
      this.scriptFlag96 = Boolean(n(0));
      return 0;
    }
    if (root === 64 && member === 97) return Number(this.scriptFlag96);
    if (root === 64 && (member === 98 || member === 99)) {
      // 1.1.141.3 stores the override at 0x563a42 and resets it at 0x563a4f.
      // The joypad mode resolver at 0x62f510 uses -1 to defer to Gameexe.dat.
      this.joypadModeOverride = member === 98 ? n(0) | 0 : -1;
      return 0;
    }
    if (root === 64 && member === 100) return this.joypadModeOverride;
    if (root === 64 && member === 17) return Number(this.messageHidden);
    if (root === 64 && member === 8) {
      this.messageHidden = Boolean(n(0));
      this.display.setMessageDisplayed(!this.messageHidden && !this.userMessageHidden);
      return 0;
    }
    if (root === 64 && (member === 14 || member === 15)) {
      this.display.stage.style.cursor = member === 14 ? 'none' : '';
      return 0;
    }
    if (root === 64 && (member === 36 || member === 37)) {
      // 1.1.141.3 0x5637ec/0x5637fd -> 0x682379: persistent script.start_bgm_fade / end_bgm_fade (+0x497).
      this.scriptBgmFade = member === 36;
      this.audio.setScriptBgmFade?.(this.scriptBgmFade);
      return 0;
    }
    if (root === 64 && member === 9) {
      // 1.1.141.3 0x563678: get_mwnd_anime_off (+0x37e).
      return Number(this.scriptMessageAnimationsDisabled);
    }
    if (root === 64 && (member === 56 || member === 57)) {
      // 1.1.141.3 0x5635b0/0x5635c1 -> 0x620b6b: set/clear +0x381.
      this.scriptMsgBackDispOff = member === 56;
      return 0;
    }
    if (root === 64 && member !== undefined && member >= 68 && member <= 73) {
      // 1.1.141.3 0x5638d5..0x563957: set/get +0x49d (68/73), +0x49e (69/72), +0x49f (70/71).
      if (member === 68) this.scriptFlag68 = Boolean(n(0));
      else if (member === 73) return Number(this.scriptFlag68);
      else if (member === 69) this.scriptFlag69 = Boolean(n(0));
      else if (member === 72) return Number(this.scriptFlag69);
      else if (member === 70) this.scriptFlag70 = Boolean(n(0));
      else return Number(this.scriptFlag70);
      return 0;
    }
    if (root === 64 && member !== undefined && member >= 77 && member <= 82) {
      // 1.1.141.3 0x56341d..0x563487 -> 0x68cee9..0x68cf1e: mouse_cursor_hide_onoff (+0x364: 77/82/78) & hide_time (+0x368: 79/80/81).
      if (member === 77) this.scriptMouseCursorHideOnoff = n(0) | 0;
      else if (member === 82) this.scriptMouseCursorHideOnoff = -1;
      else if (member === 78) return this.scriptMouseCursorHideOnoff;
      else if (member === 79) this.scriptMouseCursorHideTime = n(0) | 0;
      else if (member === 80) this.scriptMouseCursorHideTime = -1;
      else return this.scriptMouseCursorHideTime;
      return 0;
    }
    if (root === 64 && member === 23) return Number(this.quakeStopped);
    if (root === 64 && member === 11) {
      this.quakeStopped = Boolean(n(0));
      return 0;
    }
    if (root === 64 && (member === 2 || member === 5)) {
      this.systemSkipDisabled = member === 2;
      return 0;
    }
    if (root === 64 && member === 3) {
      this.scriptMessageAnimationsDisabled = Boolean(n(0));
      return 0;
    }
    if (root === 20 && member === 0) {
      await this.startMovie(s(0));
      return 0;
    }
    if (root === 20 && member === 1) {
      this.stopMovie();
      return 0;
    }
    if (root === 20 && (member === 2 || member === 3)) return this.movie(s(0), member === 3);
    if (root === 64 && (member === 19 || member === 20)) {
      // 1.1.141.3 0x563... cases 0x13/0x14: set/clear +0x38d (mouse_move_by_key_disable).
      this.mouseMoveByKeyDisabled = member === 19;
      return 0;
    }
    if (root === 64 && member === 76) {
      this.autoModeMojiCnt = n(0) | 0;
      return 0;
    }
    if (root === 64 && member === 74) {
      this.skipUnreadOverride = Boolean(n(0));
      return 0;
    }
    if (root === 64 && member === 75) {
      // 1.1.141.3 0x56334b: reads script flag +0x354 only (independent of config skipUnread).
      return Number(Boolean(this.skipUnreadOverride));
    }
    if (root === 64 && (member === 25 || member === 27)) {
      // 1.1.102.1 (0x537091/0x5370a7) uses -1 to defer to the user's interval.
      this.speed = member === 25 ? n(0) | 0 : -1;
      return 0;
    }
    if (root === 64 && member === 26) return this.speed;
    if (root === 64 && member === 28) {
      // 1.1.102.1 (0x5370d1 -> 0x5f5df0) overrides the message reveal interval with zero.
      this.scriptMessageNowait = Boolean(n(0));
      return 0;
    }
    if (root === 64 && member === 29) return Number(this.scriptMessageNowait);
    if (root === 64 && (member === 40 || member === 41)) {
      // 1.1.102.1 writes the per-key suppression table at 0x537229/0x537255.
      // The input helper reads it only for calls that honor shortcut suppression.
      this.display.setShortcutKeyDisabled(n(0), member === 40);
      return 0;
    }
    if (root === 64 && member !== undefined && member >= 42 && member <= 45) {
      // 1.1.141.3 0x5631d0 cases 0x2a..0x2d: set/get koe_dont_stop_on (+0x379) and koe_dont_stop_off (+0x37a).
      if (member === 42) {
        this.scriptKoeDontStopOn = Boolean(n(0));
        return 0;
      }
      if (member === 43) return Number(this.scriptKoeDontStopOn);
      if (member === 44) {
        this.scriptKoeDontStopOff = Boolean(n(0));
        return 0;
      }
      return Number(this.scriptKoeDontStopOff);
    }
    if (root === 64 && (member === 46 || member === 47)) {
      // 1.1.141.3 0x56354f/0x563560 set and clear the script hide prohibition.
      this.scriptHideMwndDisabled = member === 46;
      return 0;
    }
    if (root === 64 && member === 52) {
      // 1.1.141.3 0x563875 stores script.cursor_no read by 0x68cf29.
      this.mouseCursorNo = n(0) | 0;
      return 0;
    }
    if (root === 64 && member === 53) return this.mouseCursorNo;
    if (root === 64 && scriptFlags.has(member!)) {
      if (member === 12 || member === 13) this.scriptMsgBackDisabled = member === 12;
      if (member === 32 || member === 33) this.shortcutDisabled = member === 32;
      if (member === 48) {
        // 1.1.141.3 0x563842: arms skip_trigger (+0x378); only user advance input fires it.
        this.skipTriggerArmed = true;
      }
      if (member === 51) {
        // 1.1.141.3 0x563524: sets async_msg_mode (+0x375) and async_msg_mode_once (+0x376).
        this.msgAsyncMode = true;
        this.msgAsyncModeOnce = true;
      }
      if (member === 54 || member === 55) this.endMsgByKeyDisabled = member === 54;
      return 0;
    }
    if (root === 97 && member === 1 && path.length === 2) {
      this.display.clearEditBoxInputs();
      return 0;
    }
    if (root === 97 && member === -1 && path.length === 4) {
      const idx = path[2]! | 0;
      return idx >= 0 && idx < (this.editboxCount?.() ?? 4) ? this.display.editBox(idx, path[3]!, n, s) : path[3] === 3 ? '' : 0;
    }
    if (root === 24) {
      // keylist (1.1.141.3 0x552ff0 -> 0x553230 / 0x6c0ba0 / 0x6c0c00)
      if (member === -1 && path.length === 4) {
        const key = path[2]!;
        const operation = path[3]!;
        // 1.1.141.3 0x552ff0 0x55302d–0x55304c rejects any key index above 0xFF; only the
        // input receiver (root 86) resolves 0x400..0x405 through 0x645a20.
        if (key < 0 || key >= 256) return 0;
        return this.display.virtualKeyState(key, operation);
      }
      if (member === 0 || member === 1) {
        // 1.1.141.3 0x552ff0 lines 463-491: 0=wait, 1=wait_key.
        await this.waitAtPage();
        return 0;
      }
      if (member === 3) {
        this.display.clearKeyInput();
        return 0;
      }
      if (member === 5) {
        this.display.sampleKeyInput();
        return 0;
      }
    }
    if (root === 145) {
      // msgbk (1.1.141.3 0x555b20 -> 0x555860 -> 0x65a830):
      // 1=insert_msg, 2=go_next_msg, 3=add_msg, 4=add_koe, 5=add_namae, 6=clear
      // 0x555860 named args: 0=scene_name (str), 1=line_no (int), 2=no_save_flag (int)
      const positional = args.length - command.named.length;
      const namedSceneIdx = command.named.indexOf(0);
      const namedNoSaveIdx = command.named.indexOf(2);
      const namedScene = namedSceneIdx >= 0 ? s(positional + namedSceneIdx) : undefined;
      const noSaveFlag = namedNoSaveIdx >= 0 ? Boolean(n(positional + namedNoSaveIdx)) : false;
      const hasValidScene = (): boolean => {
        if (!namedScene) return true;
        const names = this.game?.pack?.sceneNames;
        if (!names?.length) return true;
        const lower = namedScene.toLowerCase();
        return names.some((name) => name.toLowerCase() === lower);
      };
      const ensureLast = (): {
        name: string;
        text: {text: string; ruby?: string}[];
        voices: {id: number; character?: number}[];
      } => {
        const last = this.backlog.at(-1);
        if (last && !this.historyNext) {
          const mutable = {name: last.name, text: [...last.text], voices: [...last.voices]};
          const point = this.historyPoints.get(last);
          if (point && !noSaveFlag) this.historyPoints.set(mutable, point);
          this.backlog[this.backlog.length - 1] = mutable;
          return mutable;
        }
        const created = {name: '', text: [] as {text: string; ruby?: string}[], voices: [] as {id: number; character?: number}[]};
        this.appendHistory(created);
        return created;
      };
      if (member === 1) {
        // insert_msg (0x555bb6 -> go-next 0x680d40 -> add_msg 0x65a830):
        // advance only when the current slot is occupied (text present,
        // leaf 0x680d40), then append into the current slot; empty text
        // creates no entry (leaf length gate 0x65a85d).
        if (hasValidScene() && s(0)) {
          const last = this.backlog.at(-1);
          if (last && !this.historyNext && last.text.some((f) => f.text.length > 0))
            this.historyNext = true;
          ensureLast().text.push({text: s(0)});
        }
        return 0;
      }
      if (member === 2) {
        // Native leaf 0x680d40: advance only when the current slot is
        // occupied — kind byte [entry+0] != 0 OR message string length
        // [entry+0x14] != 0 (0x680d62/0x680d68). Name/voice-only entries
        // (add_namae 0x680e40 / add_koe 0x680d90 write neither field) do
        // not count, so following text stays in the same entry.
        const last = this.backlog.at(-1);
        if (last && last.text.some((fragment) => fragment.text.length > 0)) this.historyNext = true;
        return 0;
      }
      if (member === 3) {
        // add_msg leaf 0x65a830: empty message string skips entry creation.
        if (hasValidScene() && s(0)) ensureLast().text.push({text: s(0)});
        return 0;
      }
      if (member === 4) {
        // add_koe leaf 0x680d90: negative id is a total no-op (js at
        // 0x680da3); dispatcher al_id forms (0x555bd9): 1 positional ->
        // (id,-1), 2 positional -> (id,chara), >=3 -> (0,-1) regardless.
        if (hasValidScene()) {
          let id = 0;
          let character: number | undefined = -1;
          if (positional === 1) {
            id = n(0) | 0;
            character = undefined;
          } else if (positional === 2) {
            id = n(0) | 0;
            character = n(1) | 0;
          }
          if (id >= 0) ensureLast().voices.push({id, character});
        }
        return 0;
      }
      if (member === 5) {
        // add_namae leaf 0x680e40: empty name is a total no-op (0x680e50).
        if (hasValidScene() && s(0)) ensureLast().name = s(0);
        return 0;
      }
      if (member === 6) {
        // 1.1.141.3 0x555b20 case 6 (msgbk.clear): clears message history entries.
        this.clearHistory();
        return 0;
      }
    }
    if (root === 86 && member === 2) {
      this.display.clearInput();
      return 0;
    }
    if (root === 86 && member === 3) {
      await this.nextInput(true);
      this.sampleInputNow();
      this.inputSampled = true;
      return 0;
    }
    if (root === 86 && (member === 4 || member === 5)) {
      // 1.1.141.3 0x552c40: 4=input.wait, 5=input.wait_key.
      await this.waitAtPage();
      return 0;
    }
    if (root === 86 && (member === 0 || member === 1) && path.length === 3) {
      // 1.1.141.3 0x552c40 member 0/1 -> 0x553230(0x400/0x401) -> 0x645a20 -> 0x645280:
      // confirm = {VK_LBUTTON, VK_RETURN, 'X', pad A}, cancel = {VK_RBUTTON, VK_ESCAPE, 'Z', pad B}
      // (lists built at 0x645df4/0x645ebf from 0xa87540/0xa87550) matched as a disjunction.
      const operation = path[2]!;
      const keys = member === 0 ? [13, 88] : [27, 90];
      // Operation 16 routes to the consuming hold leaf 0x6c09b0 per source
      // (matcher 0x645280); other operations peek the sampled state.
      if (operation === 16) {
        return Number(
          this.display.consumeMouseHold(member) === 1 ||
            keys.some((vk) => this.display.consumeKeyHold(vk) === 1) ||
            this.joypad.consumeHold(member === 0 ? 4 : 5) === 1,
        );
      }
      // Native 1.1.80.7/1.1.102.x 0x530330: confirm/cancel is_up (op 7) requires
      // every bound source to be up (conjunction), so holding LMB makes decide.is_up()
      // return 0 even while Return/'X'/pad A remain unpressed (required by Angel Beats!,
      // Fortune World, SSR, Tsukikana menus that branch `if (decide.is_up) ... else if (decide.is_down)`).
      if (operation === 7) {
        return Number(
          this.display.inputState(member, 7) === 1 &&
            keys.every((vk) => this.display.virtualKeyState(vk, 7) === 1) &&
            this.joypad.state(member === 0 ? 4 : 5, 6) !== 1,
        );
      }
      return Number(
        this.display.inputState(member, operation) === 1 ||
          keys.some((vk) => this.display.virtualKeyState(vk, operation) === 1) ||
          this.joypad.state(member === 0 ? 4 : 5, operation) === 1,
      );
    }
    if (root === 86 && member !== undefined && member >= 6 && member <= 9 && path.length === 3) {
      // 1.1.141.3 0x552c40 -> 0x553230: 6=up(0x402), 7=down(0x403), 8=left(0x404), 9=right(0x405).
      // 0x645a20 adds VK_UP/DOWN/LEFT/RIGHT plus the enabled pad d-pad/stick codes and 0x645280
      // ORs every list entry for the requested state, including is_up (op 7).
      const direction = member - 6;
      const operation = path[2]!;
      if (operation === 16) {
        return Number(
          this.display.consumeKeyHold([38, 40, 37, 39][direction]!) === 1 ||
            this.joypadDirectionConsume(direction) === 1,
        );
      }
      const keyboard = this.display.virtualKeyState([38, 40, 37, 39][direction]!, operation);
      return Number(keyboard === 1 || this.joypadDirectionState(direction, operation) === 1);
    }
    if (root === 86 && member === 10) {
      // 1.1.141.3 0x552dc3: input.get_last_input_device (0 = keyboard/mouse).
      return 0;
    }
    if (
      ((root === 37 || root === 38) && member === 4 && path[2] === -1 && path.length >= 5) ||
      (root === 70 && member === 31 && path[2] === -1 && path.length >= 5)
    ) {
      return this.effectCommand(`${root}.${path[3]}`, path.slice(4), args);
    }
    if (root === 70 && path.length === 3) {
      // 1.1.141.3 0x54d970 (screen): direct screen intEvent channels alias screen.effect[0] (0x55db90).
      const mappedChannel = SCREEN_EVENT_TO_EFFECT[member!];
      if (mappedChannel !== undefined) return this.effectCommand('70.0', [mappedChannel, path[2]!], args);
    }
    if (root === 70 && member === 9) {
      const idx = n(0) | 0;
      if (idx < 0) return 0;
      // Native handler 0x54d9f7: signed gate `CNT <= idx` exits silently
      // (0x54da10); CNT defaults to 16 (ctor preset 0x697d57), %d-parsed
      // (prefix grammar, int32 wrap) and validator-clamped to [0,256].
      const cntMatch = /^\s*([+-]?)(\d+)/.exec(this.game.config.get('SHAKE.CNT') ?? '');
      let shakeCnt = 16;
      if (cntMatch) {
        let parsed = 0;
        for (const ch of cntMatch[2]!) parsed = (Math.imul(parsed, 10) + (ch.charCodeAt(0) - 48)) | 0;
        if (cntMatch[1] === '-') parsed = (-parsed) | 0;
        shakeCnt = Math.max(0, Math.min(256, parsed));
      }
      if (idx >= shakeCnt) return 0;
      const raw = this.game.config.get(`SHAKE.${String(idx).padStart(3, '0')}`) ?? '';
      const steps: [number, number, number][] = [];
      for (const m of raw.matchAll(/\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g)) {
        steps.push([Number(m[1]), Number(m[2]), Number(m[3])]);
      }
      if (steps.length && !this.skipping && !this.quakeStopped) {
        const dur = this.display.startShakeSteps(-1, steps);
        if (dur > 0) await this.delay(dur, false);
      }
      return 0;
    }
    // Quake containers share handler 0x54e8e0 -> 0x54ea00: screen (70.25,
    // container +0x168), stage back/front (37.7/38.7, +0x844 via 0x566580
    // segment 7), EXCALL back/front (65.1.7/65.2.7). Slot namespaces are
    // per-container natively; TS keys display quakes by container:slot.
    const quakeRoute =
      root === 70 && member === 25 && path[2] === -1 && path.length === 5
        ? {container: 'screen', slot: path[3]!, operation: path[4]!}
        : (root === 37 || root === 38) && member === 7 && path[2] === -1 && path.length === 5
          ? {container: root === 37 ? 'back' : 'front', slot: path[3]!, operation: path[4]!}
          : root === 65 &&
              (member === 1 || member === 2) &&
              path[2] === 7 &&
              path[3] === -1 &&
              path.length === 6
            ? {
                container: member === 1 ? 'excall-back' : 'excall-front',
                slot: path[4]!,
                operation: path[5]!,
              }
            : undefined;
    if (quakeRoute) {
      const {container: quakeContainer, slot, operation} = quakeRoute;
      if (operation === 8) {
        this.display.endShake(slot, n(0), quakeContainer);
        return 0;
      }
      if (operation === 9) return this.display.quakeCheck(slot, quakeContainer);
      if (operation === 10 || operation === 11) {
        const remaining = this.display.quakeRemainingMs(slot, quakeContainer);
        if (remaining > 0 && !this.skipping) await this.delay(remaining, operation === 11);
        return 0;
      }
      if (operation >= 0 && operation <= 7) {
        // Native 1.1.141.3 0x54ea00 (0x54ec6f..0x54ec9f): parameter list is the
        // last POSITIONAL argument (al_end), never a trailing named argument;
        // overload thresholds (4/5/7) likewise count positional args only.
        const positionalCount = args.length - command.named.length;
        const parameters = positionalCount > 0 ? args[positionalCount - 1] : undefined;
        if (!Array.isArray(parameters)) return undefined;
        const type = n(0) | 0;
        const period = n(1) | 0;
        const cycles = n(2) | 0;
        const decayCycles = positionalCount >= 5 ? n(3) | 0 : 0;
        // 1.1.141.3 0x54ea00 lines 89-134: ops 0..3 default order=[0, 0] (stage only);
        // ops 4..7 (start_all*) default order=[INT32_MIN, INT32_MAX] (all orders incl. mwnd);
        // overload 2+ (positionalCount >= 7) supplies explicit begin_order (arg4), end_order (arg5).
        const defaultAll = operation >= 4;
        const beginOrder = positionalCount >= 7 ? n(4) | 0 : defaultAll ? -2147483648 : 0;
        const endOrder = positionalCount >= 7 ? n(5) | 0 : defaultAll ? 2147483647 : 0;
        const mwndOrder = configIntPrefix(this.game?.config?.get('MWND.ORDER'), 200);
        const shakeAll = endOrder >= mwndOrder || beginOrder < 0;
        if (this.skipping || this.quakeStopped) return 0;
        let duration = 0;
        if (type === 0 || type === 1) {
          // 1.1.141.3 0x54ea00 & 0x60a3a0: both type 0 (one-sided) and type 1 (centered bidirectional)
          // take [power, dir_idx] with 8-way compass table 0..7 (out-of-range -> [0, 0]).
          const directions = [
            [0, -1],
            [1, -1],
            [1, 0],
            [1, 1],
            [0, 1],
            [-1, 1],
            [-1, 0],
            [-1, -1],
          ] as const;
          const dirIdx = Number(parameters[1] ?? 0) | 0;
          const direction: readonly [number, number] =
            dirIdx >= 0 && dirIdx <= 7 ? directions[dirIdx]! : [0, 0];
          duration = this.display.startQuake(
            slot,
            period,
            cycles,
            decayCycles,
            Number(parameters[0] ?? 0) | 0,
            direction,
            type === 1,
            shakeAll,
            quakeContainer,
          );
        } else if (type === 2) {
          // 0x54ea00 & 0x60a3a0 start_zoom: [power, center_x, center_y]
          duration = this.display.startZoomQuake(
            slot,
            period,
            cycles,
            decayCycles,
            Number(parameters[0] ?? 0) | 0,
            Number(parameters[1] ?? 0) | 0,
            Number(parameters[2] ?? 0) | 0,
            shakeAll,
            quakeContainer,
          );
        } else {
          return 0;
        }
        const waitFlag = operation === 1 || operation === 2 || operation === 5 || operation === 6;
        const keyFlag = operation === 2 || operation === 6;
        if (waitFlag && duration > 0) await this.delay(duration, keyFlag);
        return 0;
      }
    }
    if (root === 79 && path.length === 2) {
      if (member === 2) {
        await this.endFrameAction([79]);
        return 0;
      }
      if (member === 4) return this.isFrameActionEnding([79]);
      if (member === 1 || member === 3) {
        await this.startFrameAction([79], command.scene, n(0), s(1), args.slice(2), member === 3);
        return 0;
      }
    }
    if (root === 53 && member === -1 && path.length === 4) {
      const faPath = path.slice(0, 3);
      if (path[3] === 2) {
        await this.endFrameAction(faPath);
        if (path[2] === this.messagePointerAction?.channel) {
          this.messagePointerAction = undefined;
          this.messagePointerChanged = false;
        }
        return 0;
      }
      if (path[3] === 4) return this.isFrameActionEnding(faPath);
      if (
        path[3] === 1 &&
        n(0) === -1 &&
        s(1).toLowerCase() === 't_mwnd_btn_check' &&
        this.game.pack.scene(command.scene).commandNames.includes('t_mwnd_btn_check')
      ) {
        this.messagePointerAction = {
          channel: path[2]!,
          scene: command.scene,
          command: 't_mwnd_btn_check',
        };
        this.messagePointerChanged = true;
        return 0;
      }
      // Input events drive the frame watchers. The release player has no debug shortcuts.
      if (
        path[3] === 1 &&
        n(0) === -1 &&
        (messageFrameWatchers.some(({command}) => command === s(1)) ||
          s(1) === '$debug_key_shortcut')
      )
        return 0;
      if (path[3] === 1 || path[3] === 3) {
        await this.startFrameAction(faPath, command.scene, n(0), s(1), args.slice(2), path[3] === 3);
        return 0;
      }
    }
    if (root === 92 && member === 0)
      return Number(!this.root.ownerDocument.hidden && this.root.ownerDocument.hasFocus());
    if (root === 92 && member === 6)
      return Number(
        this.game.files.has(
          s(0)
            .replace(/[\\/]+/g, '/')
            .toLowerCase(),
        ),
      );
    if (root === 92 && member === 12) {
      // 0x53e312 checks for a regular file relative to the capture folder.
      const key = this.captureFileKey(s(0));
      return key && this.saveStore ? Number((await this.saveStore.snapshot()).has(key)) : 0;
    }
    if (root === 92 && (member === 7 || member === 11 || member === 13 || member === 2)) return 0;
    if (root === 92 && member === 14 && args.length >= 8) {
      // Native 0x565925 GetLocalTime SYSTEMTIME order: (year, month, day, dayOfWeek, hour, min, sec, ms)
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
        if (Array.isArray(ref)) this.vm.assign(ref as readonly number[], values[i]!);
      }
      return 0;
    }
    // 1.1.141.3 converts FILETIME to Unix seconds at 0x763c74 and returns the low word.
    if (root === 92 && member === 15) return Math.floor(Date.now() / 1000) | 0;
    // 1.1.141.3 0x5692e0 case 0x10 (system.get_language): returns literal "ja" (0xa5166c).
    if (root === 92 && member === 16) return 'ja';
    // 1.1.141.3 0x5692e0 cases 0x11..0x14 (msgbox_ok/okcancel/yesno/yesnocancel):
    // MB flags: 17->0 (MB_OK), 18->1 (MB_OKCANCEL), 19->4 (MB_YESNO), 20->3 (MB_YESNOCANCEL).
    // Native normalization (0x5698a8 / 0x56992d): IDOK(1)/IDYES(6)->0,
    // IDCANCEL(2) on ok/okcancel or IDNO(7) on yesno/yesnocancel->1,
    // IDCANCEL(2) on yesno/yesnocancel->2. Headless (no host) returns OK/Yes (0).
    if (root === 92 && member !== undefined && member >= 17 && member <= 20) {
      if (!this.messageBox) return 0;
      const text = typeof args[0] === 'number' ? String(n(0)) : s(0);
      const flags = member === 17 ? 0 : member === 18 ? 1 : member === 19 ? 4 : 3;
      const raw = await this.messageBox.messageBox(text, this.game.title, flags);
      if (member <= 18) return raw === 2 ? 1 : 0;
      return raw === 2 ? 2 : raw === 7 ? 1 : 0;
    }
    // 1.1.141.3 0x5692e0 case 0x15: clears debug log flag (+0xb80).
    if (root === 92 && member === 21) return 0;
    // 1.1.141.3 0x54fc20 case 0x69 member 1 (database.cnt) and 0x55fb30 (database[n]):
    // 0=get_num, 1=get_str, 3=check_item_no, 4=check_column_no, 5=find_num,
    // 6=find_str (case-insensitive), 7=find_str_real (exact).
    // Native DATABASE.CNT (parser 0x69d561): %d parse, signed validator
    // [0,256] (0x6a2d80) else preset 0 retained; the slot vector is resized
    // to it at init (0x619b90). Member 1 returns the vector size
    // ((bytes>>3)*0xc28f5c29 at 0x55010b); indexed lookup 0x5612a0 fails
    // signed (idx<0 or idx>=count, jle at 0x5612ec) pushing nothing.
    const databaseCnt = (): number => {
      const value = configIntPrefix(this.game.config.get('DATABASE.CNT'), 0);
      return value >= 0 && value <= 256 ? value : 0;
    };
    if (root === 105 && member === 1 && path.length === 2) {
      return databaseCnt();
    }
    if (root === 105 && member === -1 && path.length === 4) {
      const dbIndex = path[2]!;
      if (dbIndex < 0 || dbIndex >= databaseCnt()) return undefined;
      const db = await this.loadDatabase(dbIndex);
      if (path[3] === 0) return db ? db.getNum(n(0), n(1)) : 0;
      if (path[3] === 1) return db ? db.getStr(n(0), n(1)) : '';
      if (path[3] === 3) return db ? Number(db.hasRow(n(0))) : 0;
      if (path[3] === 4) return db ? db.checkColumn(n(0)) : 0;
      if (path[3] === 5) return db ? db.findNum(n(0), n(1)) : -1;
      if (path[3] === 6) return db ? db.findStr(n(0), s(1), false) : -1;
      if (path[3] === 7) return db ? db.findStr(n(0), s(1), true) : -1;
    }
    // Native strlist dispatcher 0x55dfe0 for 106/107: member 3 init clears
    // the 702 entries (leaf 0x560f70), member 4 get_size = 702
    // (((end-begin)>>3)*0xaaaaaaab at 0x55e0c0).
    if ((root === 106 || root === 107) && path.length === 2 && (member === 3 || member === 4)) {
      if (member === 4) return 702;
      const base = root === 107 ? 1000 : 0;
      for (const key of [...this.namaeValues.keys()])
        if (key >= base && key < base + 702) this.namaeValues.delete(key);
      return 0;
    }
    if (root === 78) {
      // cgtable (CGTABLE / CGTABLE2, native 1.1.141.3 0x55f780)
      await this.loadCgTable();
      if (member === 0) {
        // Native member 0 delegates to the intlist dispatcher 0x55d3d0 on
        // the embedded flag vector (0x55f7d2), including recursive bit views
        // (3..7 at 0x55d587..0x55d624) with sets/get_size/clear/init and locked resize.
        const sub = path[2];
        const count = this.cgFlagCount();
        if (path.length === 4 && sub === -1) {
          const idx = path[3]!;
          if (idx < 0 || idx >= count) return args.length ? undefined : 0;
          if (args.length) {
            this.cgFlags.set(idx, n(0) | 0);
            localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
            return undefined;
          }
          return this.cgFlags.get(idx) ?? 0;
        }
        if (path.length === 3 && sub === 1) {
          const start = n(0) | 0;
          for (let i = 1; i < args.length; i++) {
            const idx = start + i - 1;
            if (idx >= 0 && idx < count) this.cgFlags.set(idx, Number(args[i]) | 0);
          }
          localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
          return 0;
        }
        if (path.length === 3 && sub === 2) return 0;
        if (path.length === 3 && sub === 8 && (args.length === 2 || args.length === 3)) {
          const first = Math.max(0, n(0) | 0);
          const last = n(1) | 0;
          const fill = args.length >= 3 ? n(2) | 0 : 0;
          if (last >= first) {
            for (let idx = first; idx <= last && idx < count; idx++) this.cgFlags.set(idx, fill);
            localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
          }
          return 0;
        }
        if (path.length === 3 && sub === 9) return count;
        if (path.length === 3 && sub === 10) {
          this.cgFlags.clear();
          localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
          return 0;
        }
        const bitWidth = ({3: 1, 4: 2, 5: 4, 6: 16, 7: 8} as Record<number, number>)[sub!];
        if (bitWidth !== undefined) {
          const getBit = (idx: number): number => {
            if (idx < 0) return 0;
            const word = Math.floor((idx * bitWidth) / 32);
            if (word >= count) return 0;
            return ((this.cgFlags.get(word) ?? 0) >> ((idx * bitWidth) & 31)) & ((1 << bitWidth) - 1);
          };
          const setBit = (idx: number, val: number): void => {
            if (idx < 0) return;
            const word = Math.floor((idx * bitWidth) / 32);
            if (word >= count) return;
            const shift = (idx * bitWidth) & 31;
            const mask = ((1 << bitWidth) - 1) << shift;
            const cur = this.cgFlags.get(word) ?? 0;
            this.cgFlags.set(word, ((cur & ~mask) | ((val << shift) & mask)) | 0);
          };
          const persist = () =>
            localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
          if (path.length === 5 && path[3] === -1) {
            const idx = path[4]!;
            if (args.length) {
              setBit(idx, n(0) | 0);
              persist();
              return undefined;
            }
            return getBit(idx);
          }
          if (path.length === 4 && path[3] === 1) {
            const start = n(0) | 0;
            for (let i = 1; i < args.length; i++) setBit(start + i - 1, Number(args[i]) | 0);
            persist();
            return 0;
          }
          if (path.length === 4 && path[3] === 2) return 0;
          if (path.length === 4 && path[3] === 8 && (args.length === 2 || args.length === 3)) {
            const first = Math.max(0, n(0) | 0);
            const last = n(1) | 0;
            const fill = args.length >= 3 ? n(2) | 0 : 0;
            if (last >= first) {
              for (let idx = first; idx <= last; idx++) setBit(idx, fill);
              persist();
            }
            return 0;
          }
          if (path.length === 4 && path[3] === 9) return (count * (32 / bitWidth)) | 0;
          if (path.length === 4 && path[3] === 10) {
            this.cgFlags.clear();
            persist();
            return 0;
          }
        }
        this.recordUnhandled(this.unhandledCommands, path, command.scene, command.line);
        return 0;
      }
      if (member === 1) {
        return this.cgTable.get(s(0).toLowerCase()) ?? -1;
      }
      if (member === 2) {
        // Native 0x55f950..0x55f99f: missing name -> -1; found name routes
        // through bound leaf 0x560da0 (OOB -> 0, in-bounds -> raw stored dword).
        const flagNo = this.cgTable.get(s(0).toLowerCase());
        if (flagNo === undefined) return -1;
        if (flagNo < 0 || flagNo >= this.cgFlagCount()) return 0;
        return this.cgFlags.get(flagNo) ?? 0;
      }
      if (member === 3) {
        // cgtable.set_flag_value_by_name (0x6899b0): bound leaf 0x560da0 skips
        // OOB writes; in-bounds stores raw arg1 dword ([eax] = arg1 at 0x6899fc).
        const flagNo = this.cgTable.get(s(0).toLowerCase());
        if (flagNo !== undefined && flagNo >= 0 && flagNo < this.cgFlagCount()) {
          this.cgFlags.set(flagNo, n(1) | 0);
          localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
        }
        return 0;
      }
      // 0x55f889 and 0x689930 count rows. Several rows can refer to the same flag.
      if (member === 4) return this.cgEntryFlags?.length ?? 0;
      if (member === 5 || member === 6) {
        const flags = this.cgEntryFlags;
        if (!flags?.length) return 0;
        const count = this.cgFlagCount();
        let viewed = 0;
        // Native counter leaf 0x689930: bound leaf 0x560da0 rejects OOB flags;
        // in-bounds entry counts iff stored value == 1 exactly (cmp dword [eax],1 at 0x689992).
        for (const flag of flags)
          if (flag !== undefined && flag >= 0 && flag < count && this.cgFlags.get(flag) === 1) viewed++;
        if (member === 5 || viewed === 0) return viewed;
        return Math.max(1, Math.trunc((viewed * 100) / flags.length));
      }
      if (member === 7) {
        // 1.1.141.3 0x55f780: cgtable.set_disable (+0x496 = 1)
        this.cgTableDisabled = true;
        return 0;
      }
      if (member === 8) {
        // 1.1.141.3 0x55f780: cgtable.set_enable (+0x496 = 0)
        this.cgTableDisabled = false;
        return 0;
      }
      if (member === 9) {
        // Native set_all (0x55f864..0x55f876): bound leaf 0x560da0 skips OOB
        // flag indices; in-bounds entries store the raw arg0 dword.
        const count = this.cgFlagCount();
        const value = n(0) | 0;
        for (const flagNo of this.cgTable.values()) {
          if (flagNo >= 0 && flagNo < count) this.cgFlags.set(flagNo, value);
        }
        localStorage.setItem(this.game.saveKey + ':cgtable', JSON.stringify([...this.cgFlags.entries()]));
        return 0;
      }
      if (member === 10) {
        // 1.1.141.3 0x55f9cb..0x55fa00: cgtable.get_name_by_flag_no (int32 key).
        return this.cgNameByFlag.get(n(0) | 0) ?? '';
      }
    }
    if (root === 123) {
      if (member === 0) {
        let count = 0;
        for (const key of this.game.config.keys()) if (/^BGM\.\d+$/.test(key)) count++;
        return count;
      }
      if (member === 1) {
        // 0x550247 returns -1 when the Gameexe track lookup fails.
        const key = s(0).toLowerCase();
        return this.audio.hasBgmTrack(key) ? Number(this.bgmListened.has(key)) : -1;
      }
      if (member === 2) {
        const key = s(0).toLowerCase();
        if (!this.audio.hasBgmTrack(key)) return 0;
        if (n(1)) this.bgmListened.add(key);
        else this.bgmListened.delete(key);
        localStorage.setItem(this.game.saveKey + ':bgmtable', JSON.stringify([...this.bgmListened]));
        return 0;
      }
      if (member === 4) {
        // 1.1.141.3 at 0x5501e6 applies the listened flag to all declared tracks.
        const listened = Boolean(n(0));
        for (const [key, value] of this.game.config) {
          if (!/^BGM\.\d+$/.test(key)) continue;
          const track = value.split('"')[1]?.toLowerCase();
          if (!track) continue;
          if (listened) this.bgmListened.add(track);
          else this.bgmListened.delete(track);
        }
        localStorage.setItem(this.game.saveKey + ':bgmtable', JSON.stringify([...this.bgmListened]));
        return 0;
      }
    }
    if (root === 124) {
      if (path.length === 2 && member === 0) {
        this.display.clearG00Buffers();
        return 0;
      }
      // 1.1.141.3 0x696542 initializes G00BUF.CNT to 16.
      const configuredCount = Number(this.game.config.get('G00BUF.CNT') ?? 16);
      const count = Number.isInteger(configuredCount) && configuredCount >= 0 && configuredCount <= 256
        ? configuredCount
        : 16;
      if (path.length === 2 && member === 2) return count;
      if (member === -1 && path.length === 4) {
        const slot = path[2]!;
        const op = path[3];
        if (op === 0 || op === 1) {
          // 0x561bb2 checks the configured buffer array before loading or releasing anything.
          if (slot >= 0 && slot < count) await this.display.setG00Buffer(slot, op === 0 ? s(0) : undefined);
          return 0;
        }
      }
    }
    if (root === 52 && member === -1 && path.length === 4) {
      // pcmevent[slot] (native 1.1.141.3 0x5652f0)
      const slot = path[2]!;
      const op = path[3];
      if (op === 3) {
        // 1.1.141.3 0x5652f0 case 3: stop(wait_flag) fades out channel (100ms) only when arg0 != 0.
        this.stopPcmEvent(slot, args.length > 0 ? Boolean(n(0)) : false);
        return 0;
      }
      if (op === 5) return Number(this.pcmEvents.has(slot));
      if (op === 4 || op === 6) {
        while (!this.skipping) {
          const active = this.pcmEvents.get(slot);
          if (!active || active.config.mode !== 'oneshot') break;
          if (await this.delay(32, op === 6)) return 1;
        }
        return 0;
      }
      if (op === 0 || op === 1 || op === 2) {
        const positional = args.length - command.named.length;
        const namedNumber = (id: number): number | undefined => {
          const idx = command.named.indexOf(id);
          return idx < 0 ? undefined : n(positional + idx);
        };
        const hasChannel = positional > 0 && typeof args[0] === 'number';
        const pcmchNo = hasChannel ? n(0) : -1;
        const startIdx = hasChannel ? 1 : 0;
        // 1.1.141.3 0x5652f0 named loop (table 0x565cb8): volumeType (3) validated
        // to [-1..31] else 2; named4 -> +0xb0, named5 -> +0xb1, chara (6) -> +0xac.
        // Leaf trace supersedes disc-067's handler-level mapping: named12 -> var
        // [ebp-0x1b8] -> event +0xb2 (0x565c3e), which tick 0x607760 pushes as
        // arg8 to play leaf 0x60f820 -> byte [pcmch+0xef], the same slot pcmch.play
        // fills from its named(11) (table 0x564d94[11]=0x564644, push at 0x56468e)
        // — i.e. bgm_fade_source is named(12) here. Named11 -> +0xb4 (0x565c61)
        // instead gates clip-duration addition in the tick (cmovne 0x60798f).
        const rawVol = namedNumber(3);
        const volumeType =
          rawVol === undefined ? undefined : rawVol >= -1 && rawVol <= 31 ? rawVol | 0 : 2;
        const opts = {
          volumeType,
          bgmFadeTarget: Boolean(namedNumber(4)) || Boolean(namedNumber(5)),
          bgmFadeSource: Boolean(namedNumber(12)),
          addClipDuration: Boolean(namedNumber(11)),
          character: namedNumber(6),
        };
        if (op === 2) {
          // 1.1.141.3 0x5652f0 lines 1288-1320: random tuple layout is [file, prob?, minTime?, maxTime?].
          const entries: {file: string; minTime: number; maxTime: number; probability: number}[] =
            [];
          for (let i = startIdx; i < positional; i++) {
            const entry = args[i];
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              const probability = entry.length >= 2 ? Number(entry[1] ?? 1) : 1;
              const minTime = entry.length >= 3 ? Number(entry[2] ?? 0) : 0;
              const maxTime = entry.length >= 4 ? Number(entry[3] ?? minTime) : minTime;
              entries.push({file: entry[0], minTime, maxTime, probability});
            }
          }
          this.startPcmEventRandom(slot, pcmchNo, entries, opts);
        } else {
          const entries: {file: string; minTime: number; maxTime: number}[] = [];
          for (let i = startIdx; i < positional; i++) {
            const entry = args[i];
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              const minTime = entry.length >= 2 ? Number(entry[1] ?? 0) : 0;
              const maxTime = entry.length >= 3 ? Number(entry[2] ?? minTime) : minTime;
              entries.push({file: entry[0], minTime, maxTime});
            }
          }
          this.startPcmEventSequence(slot, pcmchNo, entries, opts, op === 1);
        }
        return 0;
      }
    }
    if (root === 135 && member === 1 && path.length === 2) return this.maskCnt();
    if (root === 135 && member === -1 && path.length === 4 && (path[3] === 0 || path[3] === 1)) {
      const slot = path[2]!;
      if (slot < 0 || slot >= this.maskCnt()) return 0;
      await this.display.setObjectMask(slot, path[3] === 0 ? s(0) : undefined);
      if (path[3] === 1) {
        this.maskEvents.delete(`${slot}.x`);
        this.maskEvents.delete(`${slot}.y`);
      }
      this.invalidateMainObjects();
      return 0;
    }
    // global.mask[].x_eve (2) / y_eve (3) intevent commands (0x55be20 -> 0x5590e0 -> 0x5d3d40)
    if (
      root === 135 &&
      member === -1 &&
      path.length === 5 &&
      (path[3] === 2 || path[3] === 3)
    ) {
      const slot = path[2]!;
      if (slot < 0 || slot >= this.maskCnt()) return 0;
      const axis = path[3] === 2 ? 'x' : 'y';
      const op = path[4]!;
      const evKey = `${slot}.${axis}`;
      if (op === 0 || op === 7) {
        const target = n(0) | 0;
        const duration = n(1) | 0;
        // Raw signed delay: native leaf 0x55db90 stores arg2 to [chan+0x10]
        // unclamped; eval 0x5d3d40 subtracts it (negative delay pre-advances).
        const waitDelay = n(2) | 0;
        const easing = n(3) | 0;
        const from =
          args.length >= 5 ? n(4) | 0 : (this.display.getObjectMaskOffset?.(slot, axis) ?? 0);
        const now = performance.now();
        this.display.setObjectMaskOffset(slot, axis, target);
        if (duration + waitDelay > 0 && !this.skipping) {
          const ev: ObjectIntEvent = {
            mode: 0,
            from,
            target,
            duration,
            delay: waitDelay,
            easing,
            started: now,
            endAt: now + duration + waitDelay,
          };
          this.maskEvents.set(evKey, ev);
          this.display.setObjectMaskEvent?.(slot, axis, ev);
        } else {
          this.maskEvents.delete(evKey);
          this.display.setObjectMaskEvent?.(slot, axis, undefined);
        }
        this.invalidateMainObjects();
        return 0;
      }
      if (op === 1 || op === 8 || op === 2 || op === 9) {
        // Native 1.1.141.3 0x5d2100/0x5d2140: loop/turn preserves base offset (+0x04);
        // delay stored raw signed (no clamp in the leaves).
        const from = n(0) | 0;
        const target = n(1) | 0;
        const duration = n(2) | 0;
        const waitDelay = n(3) | 0;
        const easing = n(4) | 0;
        const now = performance.now();
        if (duration !== 0) {
          const ev: ObjectIntEvent = {
            mode: op === 1 || op === 8 ? 1 : 2,
            from,
            target,
            duration,
            delay: waitDelay,
            easing,
            started: now,
            endAt: Infinity,
          };
          this.maskEvents.set(evKey, ev);
          this.display.setObjectMaskEvent?.(slot, axis, ev);
        } else {
          this.maskEvents.delete(evKey);
          this.display.setObjectMaskEvent?.(slot, axis, undefined);
        }
        this.invalidateMainObjects();
        return 0;
      }
      if (op === 3) {
        // Native 1.1.141.3 0x55db90 case 3: stops event and restores base offset (+0x04).
        this.maskEvents.delete(evKey);
        this.display.setObjectMaskEvent?.(slot, axis, undefined);
        this.invalidateMainObjects();
        return 0;
      }
      if (op === 4 || op === 10) {
        // 1.1.141.3 0x55db90 / 0x67dd50: wait/wait_key only waits/clears one-shot (mode=0) events;
        // wait_key (10) returns 1 when interrupted by skip/key (0x67de37), 0 otherwise.
        if (this.objectsDirty) await this.renderObjects();
        const ev = this.maskEvents.get(evKey);
        if (ev && ev.mode === 0) {
          const rem = Math.ceil(ev.endAt - performance.now());
          let skipped = 0;
          if (rem > 0) {
            skipped = this.skipping ? (op === 10 ? 1 : 0) : await this.delay(rem, op === 10);
          }
          this.maskEvents.delete(evKey);
          this.display.setObjectMaskEvent?.(slot, axis, undefined);
          return op === 10 ? Number(Boolean(skipped)) : 0;
        }
        return 0;
      }
      if (op === 5) {
        const ev = this.maskEvents.get(evKey);
        if (!ev) return 0;
        if (ev.mode === 0 && performance.now() >= ev.endAt) {
          this.maskEvents.delete(evKey);
          this.display.setObjectMaskEvent?.(slot, axis, undefined);
          return 0;
        }
        return 1;
      }
    }
    if (root === 46 && member !== undefined && member >= 0 && member <= 3)
      return this.display.pointerPosition(member % 2);
    if (root === 46 && member === 5) return this.display.inputWheel();
    if (root === 46 && member === 9) {
      // 1.1.102.1 (0x527576) writes the same stage coordinates as mouse.x/y.
      for (const axis of [0, 1]) {
        const ref = args[axis];
        if (Array.isArray(ref)) this.vm.assign(ref as readonly number[], this.display.pointerPosition(axis));
      }
      return 0;
    }
    if (root === 46 && (member === 6 || member === 7) && path.length === 3) {
      const button = member === 6 ? 1 : 0;
      const operation = path[2];
      // 0x553389–0x5533fb exposes the sampled release gesture without consuming it.
      const flick = this.pointerFlicks?.[button];
      if (operation === 10) return Number(this.pointerFlickActive?.[button] ?? false);
      // 1.1.141.3 0x5533a5–0x5533ca: cvttsd2si((180.0 - (angle / float(pi)) * 180.0) * 10.0)
      if (operation === 0) return Math.trunc((180 - ((flick?.angle ?? 0) / Math.fround(Math.PI)) * 180) * 10);
      // Native cvttsd2si (0x6c08f4/0x6c08e1 stored doubles read as ints):
      // out-of-range/Inf/NaN velocities convert to INT32_MIN, not 0.
      const cvttsd2si = (v: number): number => {
        const t = Math.trunc(v);
        return Number.isFinite(t) && t >= -2147483648 && t <= 2147483647 ? t : -2147483648;
      };
      if (operation === 14) return cvttsd2si(flick?.pixelsPerSecond ?? 0);
      if (operation === 15) return cvttsd2si(flick?.millimetresPerSecond ?? 0);
      return this.display.inputState(button, operation!);
    }
    if (root === 46 && member === 4) {
      // 1.1.141.3 0x552e20 case 4 -> 0x6c0a10: mouse.clear
      this.display.clearMouseInput();
      return 0;
    }
    if (root === 46 && member === 8) {
      // 1.1.141.3 0x552e20 case 8 -> 0x6c0b60: mouse.next
      this.display.sampleMouseInput();
      return 0;
    }
    if (root === 46 && member === 10) {
      // 1.1.141.3 0x552ef6: int32 logical coordinates converted to native window cursor position.
      this.display.movePointer(n(0) | 0, n(1) | 0);
      return 0;
    }
    if (root === 188 && member === 0 && path.length === 5 && path[2] === -1)
      return this.joypad.state(path[3]!, path[4]!);
    if (root === 188 && path.length === 3 && member! >= 1 && member! <= 4) {
      // Native 0x550875: members 1/2 -> axis leaf 0x5534c0 (selector
      // member-1), members 3/4 -> trigger leaf 0x553580 (selector member-3).
      return member! <= 2
        ? this.joypad.axisValue(member! - 1, path[2]!)
        : this.joypad.triggerValue(member! - 3, path[2]!);
    }
    if (root === 39 && member === 0) {
      // 1.1.141.3 0x55efb6..0x55efe7 (math.rand): swaps [a, b] when a > b.
      const a = n(0) | 0;
      const b = n(1) | 0;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      return (lo + Math.floor(Math.random() * (hi - lo + 1))) | 0;
    }
    if (root === 39 && member === 1) {
      if (args.length === 1) return String(n(0));
      if (args.length === 2) return siglusTostrPad(n(0), n(1), ' ');
    }
    if (root === 39 && member === 3) return Math.max(n(0) | 0, n(1) | 0); // 1.1.102.1 0x532986
    if (root === 39 && member === 4) return Math.min(n(0) | 0, n(1) | 0); // 1.1.141.3 at 0x55ef40
    if (root === 39 && member === 5) return Math.abs(n(0)) | 0;
    if (root === 39 && member === 2 && args.length >= 3) {
      const segments = args.slice(3);
      if (segments.every(Array.isArray))
        return timetable(n(0) - n(1), n(2), segments as readonly (readonly number[])[]);
    }
    if (root === 39 && member === 9) return siglusLinear(n(0), n(1), n(2), n(3), n(4));
    if (root === 39 && member === 11) {
      return siglusTostrPad(n(0), n(1), '0');
    }
    if (root === 39 && member === 6) return siglusSin(n(0), n(1));
    if (root === 39 && member === 7) return siglusCos(n(0), n(1));
    if (root === 39 && member === 8) return siglusTan(n(0), n(1));
    if (root === 39 && member === 12)
      return siglusTostrZen(n(0), args.length > 1 ? n(1) : undefined);
    if (root === 39 && member === 13) return siglusTostrZenZero(n(0), n(1));
    if (root === 39 && member === 14) {
      // 1.1.141.3 0x55efec..0x55f02e (math.sqrt): clamps val >= 0, multiplies sqrt(val) by scale (arg1), truncates to int32.
      const v = n(0) | 0;
      const scale = args.length >= 2 ? (n(1) | 0) : 1;
      return v <= 0 ? 0 : siglusTruncateInt32(Math.sqrt(v) * scale);
    }
    if (root === 39 && member === 15) {
      // 1.1.141.3 math dispatch at 0x55f26a squares signed int32 deltas before sqrt.
      const dx = (n(2) - n(0)) | 0;
      const dy = (n(3) - n(1)) | 0;
      const squared = (Math.imul(dx, dx) + Math.imul(dy, dy)) | 0;
      return squared < 0 ? -0x80000000 : Math.trunc(Math.sqrt(squared));
    }
    if (root === 39 && member === 16) return siglusAsin(n(0), n(1));
    if (root === 39 && member === 17) return siglusAcos(n(0), n(1));
    if (root === 39 && member === 18) return siglusAtan(n(0), n(1));
    if (root === 39 && (member === 19 || member === 20 || member === 21))
      return siglusLog(n(0), args.length >= 2 ? n(1) : 1, member === 20 ? 2 : member === 21 ? 10 : 'e');
    if (root === 39 && member === 22) return siglusAngle(n(0), n(1), n(2), n(3));
    if (root === 39 && member === 23) {
      // 1.1.141.3 0x55f657 -> 0x6bace0 (math.tochar): swprintf("%c", code & 0xffff).
      const code = n(0) & 0xffff;
      return code === 0 ? '' : String.fromCharCode(code);
    }
    if (root === 39 && member === 10) {
      // 1.1.141.3 0x55ef5b..0x55ef9a (math.limit): swaps [min, max] when min > max before clamping val.
      const a = n(0) | 0;
      const val = n(1) | 0;
      const b = n(2) | 0;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      return Math.min(Math.max(val, lo), hi) | 0;
    }
    if (root === 42) {
      const positional = args.length - command.named.length;
      const named = (id: number) => {
        const index = command.named.indexOf(id);
        return index < 0 ? undefined : args[positional + index];
      };
      if (member === 13) return this.audio.bgmPlayPosition();
      if (member === 19) return this.audio.bgmName();
      if (member === 18) return this.audio.channelState('bgm');
      if (member === 3 || member === 14) return this.waitAudio('bgm', member === 14);
      if (member === 5 || member === 15)
        return this.delay(this.audio.fadeRemaining('bgm'), member === 15);
      if (member === 4 || member === 10) {
        // 1.1.102.1 (0x537d00/0x537d32) defaults both operations to a 100 ms fade.
        const fade = positional ? Math.max(0, n(0)) : 100;
        if (member === 4) this.audio.stop('bgm', fade);
        else this.audio.pauseBgm(fade);
        return 0;
      }
      if (member === 11) {
        // Native 0x5641a0: named scan ignores ids != 0, last id-0 wins,
        // negative delay clamps to 0 (cmovns at 0x5641c1).
        let delay = 0;
        for (let i = command.named.length - 1; i >= 0; i--) {
          if (command.named[i] === 0) {
            const raw = Number(args[positional + i] ?? 0) | 0;
            delay = raw < 0 ? 0 : raw;
            break;
          }
        }
        const name = this.audio.bgmName?.();
        if (name) this.recordBgmListened(name);
        this.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0, delay);
        return 0;
      }
      if (member === 12) {
        const name = this.audio.bgmName?.();
        if (name) this.recordBgmListened(name);
        this.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0);
        return this.waitAudio('bgm', false);
      }
      if (member === 0 && positional === 1 && !command.named.length) {
        await this.playBgm(s(0));
        return 0;
      }
      if (member === 2 && positional >= 1 && !command.named.length) {
        const name = s(0);
        const fadeIn = positional > 1 ? Math.max(0, n(1)) : 0;
        const fadeOut = positional > 2 ? Math.max(0, n(2)) : 0;
        this.recordBgmListened(name);
        this.audio.bgmStart(name, false, fadeIn, fadeOut);
        return this.waitAudio('bgm', false);
      }
      if (member === 0 || member === 1 || member === 16 || member === 17) {
        const ready = member === 16 || member === 17;
        // 1.1.141.3 0x563ce0: named arg 2 is wait_flag on bgm.play/play_oneshot.
        if (command.named.every((id) => [0, 1, 3, 5, ...(ready ? [] : [2, 4, 6])].includes(id))) {
          const name = String(named(0) ?? s(0));
          const waitFlag = !ready && Boolean(named(2));
          // 1.1.141.3 0x563ce0 lines 431-455: wait_flag=1 forces loop=false so playback finishes.
          const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));
          const start = Number(named(3) ?? -1);
          // Old-track fade slot B (leaf 0x60dba0 arg4 -> branch-stop 0x612760
          // at 0x60dc3f): member16 defaults B=100 (0x563fee) overwritten by
          // positional arg1 (0x56400c) or named5 (0x564066); member17 is
          // positional-only with B=arg2 / 0 (0x564103). A (fade-in) is arg1.
          const fadeOut = Math.max(
            0,
            Number(
              named(5) ??
                (member === 16
                  ? positional > 1
                    ? n(1)
                    : 100
                  : positional > 2
                    ? n(2)
                    : 0),
            ),
          );
          if (ready) await this.audio.readyBgm(name, loop, fadeOut, start);
          else {
            const fadeIn = Math.max(0, Number(named(4) ?? (positional > 1 ? n(1) : 0)));
            this.recordBgmListened(name);
            // 1.1.141.3 0x60dba0 lines 157-173: same track with both old and new loop=true is a no-op.
            if (loop && this.audio.isLoopingBgm?.(name)) return 0;
            this.audio.bgmStart(name, loop, fadeIn, fadeOut, Number(named(6) ?? 0), start);
            if (waitFlag) return this.waitAudio('bgm', false);
          }
          return 0;
        }
      }
      if (member === 9) return this.audio.channelLevel('bgm');
      if (member === 6 || member === 7 || member === 8) {
        // Fade follows the positional form (al_id), not raw args[]:
        // member6 al1 fade=arg1, members7/8 al1 fade=arg0, al0 fade=0.
        this.audio.setChannelLevel(
          'bgm',
          member === 6 ? n(0) : member === 7 ? 255 : 0,
          member === 6 ? (positional > 1 ? n(1) : 0) : positional > 0 ? n(0) : 0,
        );
        return 0;
      }
    }
    if (root === 43) {
      if (member === 0) {
        this.audio.effectStart('pcm', s(0));
        return 0;
      }
      if (member === 1) {
        this.audio.stop('pcm', 100);
        return 0;
      }
    }
    if (root === 44 && member === -1 && path.length === 4) {
      const channel = path[2]!;
      const key = `pcm${channel}`;
      const opcode = path[3];
      const positionalCount = args.length - command.named.length;
      if (opcode === 3 || opcode === 6) return this.waitAudio(key, opcode === 6);
      if (opcode === 4) return this.audio.channelState(key);
      if (opcode === 7 || opcode === 8)
        return this.delay(this.audio.fadeRemaining(key), opcode === 7);
      if (opcode === 5) {
        // 1.1.141.3 0x5644d0: pcmch.stop() al0 overload defaults fade to
        // 100ms (0x564ab2); al1 fade = arg0. Named values are not positional.
        this.audio.stop(key, positionalCount >= 1 ? Math.max(0, n(0)) : 100);
        return 0;
      }
      if (opcode === 10) {
        this.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 100);
        return 0;
      }
      if (opcode === 9 && command.named.every((id) => id === 0)) {
        const positional = args.length - command.named.length;
        const delayed = command.named.includes(0);
        this.audio.resumePcm(
          channel,
          positional ? Math.max(0, n(0)) : 0,
          delayed ? n(positional) : 0,
        );
        return 0;
      }
      if (opcode === 1 && !command.named.length) {
        const fade = positionalCount > 1 ? Math.max(0, n(1)) : 0;
        this.audio.pcmStart(channel, {resource: s(0), loop: false}, false, fade);
        return this.waitAudio(key, false);
      }
      if (opcode === 17 && !command.named.length) {
        this.audio.resumePcm(channel, args.length ? Math.max(0, n(0)) : 0);
        return this.waitAudio(key, false);
      }
      if (opcode === 12) return this.audio.channelLevel(key);
      if (opcode === 13 || opcode === 14 || opcode === 15) {
        // Fade by form: 13 al1 -> arg1 else 0; 14/15 al1 -> arg0 else 0.
        this.audio.setChannelLevel(
          key,
          opcode === 13 ? n(0) : opcode === 14 ? 255 : 0,
          opcode === 13 ? (positionalCount > 1 ? n(1) : 0) : positionalCount > 0 ? n(0) : 0,
        );
        return 0;
      }
      if (
        (opcode === 0 || opcode === 2 || opcode === 11 || opcode === 16) &&
        command.named.every((id) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(id))
      ) {
        const positional = args.length - command.named.length;
        const namedNumber = (id: number): number | undefined => {
          const index = command.named.indexOf(id);
          return index < 0 ? undefined : n(positional + index);
        };
        const namedValue = (id: number): Argument | undefined => {
          const index = command.named.indexOf(id);
          return index < 0 ? undefined : args[positional + index];
        };
        const voice = namedNumber(8);
        const seNo = namedNumber(9);
        const seFile =
          seNo !== undefined && seNo >= 0
            ? this.game.config.get(`SE.${String(seNo | 0).padStart(3, '0')}`)?.split('"')[1]
            : undefined;
        const bgmNameVal = namedValue(10);
        const bgmName = typeof bgmNameVal === 'string' ? bgmNameVal : undefined;
        const fileIndex = command.named.indexOf(7);
        // 1.1.141.3 0x5644d0 lines 546-645: file (positional or named(7)) > bgm_name (10) > koe_no (8) > se_no (9).
        const file =
          fileIndex >= 0
            ? args[positional + fileIndex]
            : positional > 0
              ? args[0]
              : undefined;
        const resource =
          (typeof file === 'string' && file ? file : undefined) ??
          bgmName ??
          voice ??
          seFile;
        if (typeof resource === 'string' || typeof resource === 'number') {
          const isReady = opcode === 11 || opcode === 16;
          // 1.1.141.3 0x5644d0: clamp named(3) volumeType to [-1..31], else default 2 (0x564551/0x5645b7/0x5645ee).
          const rawVolumeType = namedNumber(3);
          const volumeType =
            rawVolumeType === undefined
              ? undefined
              : rawVolumeType >= -1 && rawVolumeType <= 31
                ? rawVolumeType | 0
                : 2;
          const pcmSource = {
            resource,
            bgmName,
            loop: opcode === 2 || opcode === 16 || Boolean(namedNumber(0)),
            volumeType,
            character: namedNumber(6),
            // Branch flag bytes (0x60f8e0): named(4) -> +0xed duck stage 1
            // ([mgr+0x140] at 0x681e31), named(5) -> +0xee duck stage 2
            // ([mgr+0x150] at 0x681e5b), named(11) -> +0xef fade-source.
            // (ALL volume is pre-multiplied into mix slots at 0x682070.)
            applyAllVolume: Boolean(namedNumber(4)),
            bgmFadeTarget: Boolean(namedNumber(5)),
            bgmFadeSource: Boolean(namedNumber(11)),
          };
          const fade = Math.max(0, namedNumber(2) ?? (positional > 1 ? n(1) : 0));
          const waitFlag = !isReady && Boolean(namedNumber(1));
          if (bgmName && !isReady) this.recordBgmListened(bgmName);
          if (isReady) await this.audio.pcm(channel, pcmSource, true, fade);
          else {
            this.audio.pcmStart(channel, pcmSource, false, fade);
            if (waitFlag) return this.waitAudio(key, false);
          }
          return 0;
        }
      }
    }
    if (root === 45) {
      if (member === 0 || member === 9) {
        await this.playSystemSound(n(0));
        return 0;
      }
      if (member === 1 || member === 2 || member === 3) {
        const sePositional = args.length - command.named.length;
        this.audio.setChannelLevel(
          'se',
          member === 1 ? n(0) : member === 2 ? 255 : 0,
          member === 1 ? (sePositional > 1 ? n(1) : 0) : sePositional > 0 ? n(0) : 0,
        );
        return 0;
      }
      if (member === 4) return this.audio.channelLevel('se');
      if (member === 5) {
        this.audio.effectStart('se', s(0));
        return 0;
      }
      if (member === 6) {
        this.audio.voiceStart(n(0), 'se');
        return 0;
      }
      if (member === 7) {
        // SE stop al0 overload uses a 100 ms fade (0x564f98); named-only
        // args are not positional (al0).
        const sePositional = args.length - command.named.length;
        this.audio.stop('se', sePositional >= 1 ? Math.max(0, n(0)) : 100);
        return 0;
      }
      if (member === 8 || member === 10) return this.waitAudio('se', member === 10);
      if (member === 11) return this.audio.channelState('se');
    }
    if (root === 31 && member === 10) {
      if (this.system.size) {
        this.system.clear();
        localStorage.setItem(this.game.saveKey + ':system', '[]');
      }
      return 0;
    }
    if (root === 32 && member === 10) {
      // 1.1.141.3 0x55d3d0 line 522 -> 0x560c70: G.init clears global gallery flags.
      if (this.galleryFlags.size) {
        this.galleryFlags.clear();
        this.persistGalleryFlags();
      }
      return 0;
    }
    this.recordUnhandled(this.unhandledCommands, path, command.scene, command.line);
    return undefined;
  }

  private async playSystemSound(id: number): Promise<void> {
    if (id < 0) return;
    const name = this.game.config.get(`SE.${String(id).padStart(3, '0')}`)?.split('"')[1];
    if (name) this.audio.effectStart('se', name);
  }

  private async playButtonSound(seNo: number, kind: 'hit' | 'push' | 'decide'): Promise<void> {
    const resolved = parseButtonSe(this.game.config, seNo)[kind];
    if (resolved >= 0) await this.playSystemSound(resolved);
  }

  private stagePath(path: number[]): number[] {
    if (path[0] === 65) {
      if (path[1] === -1) {
        const index = path[2]!;
        const rest = path.slice(3);
        if (index === 0) {
          if (rest[0] === 0 && rest[1] === -1) {
            if (rest[2] === 0) return [37, ...rest.slice(3)];
            if (rest[2] === 1) return [38, ...rest.slice(3)];
          }
          if (rest[0] === 1) return [38, ...rest.slice(1)];
          if (rest[0] === 2) return [37, ...rest.slice(1)];
          // 1.1.141.3 0x54d0cc & 0x54d102: excall[0] routes f[] (7 -> [0xae1a50]+0x398 = F, root 30) and counter[] (6) to story state.
          if (rest[0] === 6) return [40, ...rest.slice(1)];
          if (rest[0] === 7) return [30, ...rest.slice(1)];
          return [65, ...rest];
        }
        return this.stagePath([65, ...rest]);
      }
      if (path[1] === 0 && path[2] === -1) {
        if (path[3] === 0) return [65, 2, ...path.slice(4)];
        if (path[3] === 1) return [65, 1, ...path.slice(4)];
      }
      return path;
    }
    if (path[0] !== 49 || path[1] !== -1) return path;
    if (path[2] === 0) return [37, ...path.slice(3)];
    if (path[2] === 1) return [38, ...path.slice(3)];
    return path;
  }

  private buttonActionCountCache?: number;

  private buttonActionCount(): number {
    if (this.buttonActionCountCache !== undefined) return this.buttonActionCountCache;
    const cfg = this.game?.config as Map<string, string> | undefined;
    let count = 0;
    if (cfg?.keys) {
      for (const key of cfg.keys()) if (/^BUTTON_ACTION\.\d+$/.test(key)) count++;
    }
    this.buttonActionCountCache = count;
    return count;
  }

  private clearObjectFrameActions(objectPath: readonly number[]): void {
    const prefix = this.frameActionKey(objectPath) + '.';
    for (const key of [...(this.frameActions?.keys() ?? [])]) {
      if (key.startsWith(prefix)) {
        this.frameActions.delete(key);
        this.frameActionCounters?.delete(key);
      }
    }
  }

  private async objectCommand({path, args, named, scene}: SiglusCommand): Promise<Value | undefined> {
    const address = this.objectAddress(path);
    if (address?.missingParent) {
      // Native 1.1.80.8 0x641df0 / 0x641fb0: child access on an unallocated/freed parent
      // returns "" for get_file_name (62), 0 for queries, and no-ops safely.
      return path.at(-1) === 62 ? '' : 0;
    }
    if (!address) return path.at(-2) === 93 && path.at(-1) === 3 ? 0 : undefined;
    const {page, index, parent} = address;
    const [array, id, command] = path.slice(index);
    if (array === 3 && id === undefined) {
      // 1.1.102.1 0x5dd431 allocates the stage vector to OBJECT.CNT (default 256).
      if (index === 2) {
        const count = Number.parseInt(this.game.config.get('OBJECT.CNT') ?? '', 10);
        return Number.isFinite(count) ? count : 256;
      }
      return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;
    }
    if (array === 4 && id === undefined) {
      const length = Math.max(0, Number(args[0] ?? 0));
      if (parent) parent.childCount = length;
      // Native shrink destroys removed elements (dtor 0x556bb0 incl. the
      // +0xea4/+0x1170 frame-action storage); purge their frame actions.
      for (const key of page.keys())
        if (key >= length) {
          this.clearObjectFrameActions([...path.slice(0, index), -1, key]);
          page.delete(key);
        }
      this.markObjectsDirty(path);
      return 0;
    }
    if (command === 174) {
      // Siglus 1.1.134.0 tests the type field with SETNZ at 0x557448.
      const existing = page.get(id!);
      if (!existing) return 0;
      if (existing.type !== undefined) return Number(existing.type !== 0);
      // Some browser save records omit the type field.
      const drawable =
        existing.text || existing.number || existing.movie || existing.frames.length || existing.name;
      return drawable ? 1 : 0;
    }
    if (command === 177 || command === 178 || command === 179) {
      // JT 177 create_emote (0x55b5d1), 178 set slot (0x55c66f -> 0x6005a0),
      // 179 clear slots (0x55c6cb). Native objects are pre-allocated, so
      // slot ops materialize the TS record like other creates.
      const en = (i: number) => Number(args[i] ?? 0);
      let object = page.get(id!);
      if (!object) {
        object = emptyDrawObject();
        page.set(id!, object);
      }
      const blankSlots = () => Array.from({length: 8}, () => ({name: '', value: 0}));
      if (command === 177) {
        const positional = args.length - named.length;
        const namedVal = (i: number): number => {
          const at = named.indexOf(i);
          return at >= 0 ? Number(args[positional + at] ?? 0) : 0;
        };
        object.emote = {
          arg0: en(0) | 0,
          arg1: en(1) | 0,
          named0: namedVal(0) | 0,
          named1: namedVal(1) | 0,
          slots: blankSlots(),
        };
        const name = String(args[2] ?? '');
        if (!name) return 0;
        object.type = 12;
        object.name = name;
        if (args.length > 3) object.visible = en(3) !== 0;
        // Native 0x55b716..0x55b72b: arg4 (+0x598) -> [esi+0x3b0] (x), arg5 (+0x6fc) -> [esi+0x3dc] (y).
        object.x = en(4) | 0;
        object.y = en(5) | 0;
        return 0;
      }
      const emote = (object.emote ??= {
        arg0: 0,
        arg1: 0,
        named0: 0,
        named1: 0,
        slots: blankSlots(),
      });
      if (command === 178) {
        const idx = en(0) | 0;
        if (idx < 0 || idx > 7) return 0;
        emote.slots[idx] = {
          name: String(args[1] ?? ''),
          value: args.length - named.length >= 3 ? en(2) | 0 : 0,
        };
        return 0;
      }
      if (args.length === 0) {
        emote.slots = blankSlots();
      } else {
        const idx = en(0) | 0;
        if (idx >= 0 && idx <= 7) emote.slots[idx] = {name: '', value: 0};
      }
      return 0;
    }
    if (command === 123) {
      // 1.1.141.3: 0x55c529 -> 0x689020 returns 0 (normal), 1 (hit/hover), or 2 (push/pressed).
      const existing = page.get(id!);
      const btn = existing?.button;
      if (
        !existing?.visible ||
        !btn ||
        btn.group < 0 ||
        existing.disabled ||
        !this.activeGroups.has(btn.group)
      ) {
        return 0;
      }
      if (this.display.buttonState(btn.group, true) === btn.id) return 2;
      if (this.display.buttonState(btn.group, false) === btn.id) return 1;
      return 0;
    }
    if (command === 188) {
      // 1.1.141.3: 0x55c45b reads the base button number set by 0x602460.
      return page.get(id!)?.button?.id ?? 0;
    }
    if (command === 189) {
      // 1.1.141.3: 0x55c46b -> 0x602570: count dword (+0x344) == 0 -> -1,
      // else the raw stored group_no (negative arg1 to set_button clears
      // the count in leaf 0x6024d0, so it reads -1; never modulo).
      const btn = page.get(id!)?.button;
      if (!btn) return -1;
      const raw = btn.groupNo ?? (btn.group >= 100_000 ? btn.group - 100_000 : btn.group);
      return raw < 0 ? -1 : raw;
    }
    if (command === 190) {
      // 1.1.141.3: 0x55c47e reads button action_no (+0x2bc, default -1 in 0x602380).
      return page.get(id!)?.button?.actionNo ?? -1;
    }
    if (command === 191) {
      // 1.1.141.3: 0x55c48e reads button se_no (+0x2c0, default -1 in 0x602380).
      return page.get(id!)?.button?.seNo ?? -1;
    }
    if (command === 119) {
      // 1.1.141.3: 0x55c4b5 reads button push_keep (+0x348) as the raw stored int.
      return page.get(id!)?.pushKeep ?? 0;
    }
    if (command === 176) {
      // 1.1.141.3: 0x55c4dc reads button alpha_test (+0x368) as the raw stored int.
      return page.get(id!)?.alphaTest ?? 0;
    }
    if (command === 135) {
      // 1.1.141.3: 0x55bb82 get_string (+0xd9c).
      return page.get(id!)?.text?.value ?? '';
    }
    if (command === 136) {
      // 1.1.141.3: 0x55bd4d get_number (+0x1f0).
      return page.get(id!)?.number?.value ?? 0;
    }
    if (command === 47) {
      // 1.1.141.3: 0x55aa1f -> 0x5ff7e0 get_size_z (0 for 2D object types).
      return 0;
    }
    const isReadOnlyObjectCommand =
      command === 24 ||
      command === 25 ||
      command === 47 ||
      command === 52 ||
      command === 62 ||
      command === 100 ||
      command === 101 ||
      command === 102 ||
      command === 103 ||
      command === 111 ||
      command === 115 ||
      command === 118 ||
      command === 119 ||
      command === 124 ||
      command === 127 ||
      command === 133 ||
      command === 134 ||
      command === 135 ||
      command === 136 ||
      command === 138 ||
      command === 169 ||
      command === 176 ||
      command === 189 ||
      command === 190 ||
      command === 191 ||
      (command === 91 && (path[index + 3] === 1 || path[index + 3] === 2)) ||
      ((command === 51 ||
        command === 64 ||
        command === 72 ||
        (command !== undefined && command >= 67 && command <= 90) ||
        (command !== undefined && command >= 105 && command <= 108) ||
        (command !== undefined && command >= 154 && command <= 157)) &&
        (path[index + 3] === 4 || path[index + 3] === 5 || path[index + 3] === 10)) ||
      ((command === 112 || command === 113 || command === 140) &&
        path[index + 3] === -1 &&
        (path[index + 5] === 4 || path[index + 5] === 5 || path[index + 5] === 10));
    if (command !== 175 && command !== 48 && !isReadOnlyObjectCommand)
      this.markObjectsDirty(path);
    const n = (index: number) => Number(args[index] ?? 0);
    const objectPath = path.slice(0, index + 2);
    if (command === 35 || command === 36) {
      page.delete(id!);
      this.clearObjectFrameActions(objectPath);
      return 0;
    }
    if (command === 37) {
      // object.init_param (0x55abdf -> FUN_005f5730(1)): resets transform/color/clip/button/events
      // WITHOUT freeing graphic/type/name/text/number/movie or wipeCopy/wipeErase.
      const existing = page.get(id!);
      if (existing) {
        existing.visible = false;
        existing.pattern = 0;
        existing.order = 0;
        existing.layer = 0;
        existing.world = -1;
        existing.x = 0;
        existing.y = 0;
        existing.z = 0;
        existing.center = undefined;
        existing.centerZ = undefined;
        existing.centerRep = undefined;
        existing.centerRepZ = undefined;
        existing.scale = undefined;
        existing.scaleZ = undefined;
        existing.rotateX = undefined;
        existing.rotateY = undefined;
        existing.rotateZ = undefined;
        existing.clip = undefined;
        existing.sourceClipEnabled = undefined;
        existing.sourceClipBounds = undefined;
        existing.transparency = 255;
        existing.opacity = undefined;
        existing.opacityStarted = undefined;
        existing.opacityElapsed = undefined;
        existing.colorProps = undefined;
        existing.mask = -1;
        existing.tonecurveNo = -1;
        existing.lightNo = -1;
        existing.fogUse = false;
        existing.culling = false;
        existing.alphaTest3d = true;
        existing.alphaBlend3d = true;
        existing.blend = 0;
        existing.clickDisable = false;
        existing.childSortType = 0;
        existing.positionOffsets = undefined;
        existing.trOffsets = undefined;
        existing.offsetEventCounts = undefined;
        existing.positionEvents = undefined;
        existing.scaleEvents = undefined;
        existing.offsetEvents = undefined;
        existing.horizontalMotion = undefined;
        existing.patternCycle = undefined;
        existing.movement = undefined;
        existing.movementStarted = undefined;
        existing.movementElapsed = undefined;
        existing.intEvents?.clear();
        existing.button = undefined;
        existing.buttonCall = undefined;
        existing.buttonState = undefined;
        existing.disabled = undefined;
        existing.pushKeep = undefined;
        existing.alphaTest = undefined;
        // Native 1.1.141.3 0x5f5730 lines 2156-2165: also resets renderFlags (+0x9d8), f[] (0x560c70), frame_action/ch (0x5cfff0/0x5d06c0), and GAN (0x691ea0).
        existing.renderFlags = undefined;
        existing.flags?.fill(0);
        existing.gan = undefined;
        existing.frameActionChannelCount = undefined;
        this.clearObjectFrameActions(objectPath);
      }
      return 0;
    }
    if (command === 41) {
      const source = args[0];
      if (!Array.isArray(source)) throw new Error('Invalid Siglus source object reference');
      this.clearObjectFrameActions(objectPath);
      const object = this.object(this.stagePath([...source]));
      if (object) {
        const copy = this.copyObject(object);
        this.pruneExpiredObjectEvents(copy, performance.now());
        page.set(id!, copy);
      } else page.delete(id!);
      return 0;
    }
    if (command === 38) {
      // Native 1.1.141.3 0x55abed..0x55ac4a: calls object.init(1) first; empty filename logs error and leaves slot empty.
      this.clearObjectFrameActions(objectPath);
      const name = String(args[0] ?? '');
      if (!name) {
        page.delete(id!);
        return 0;
      }
      this.recordCgSeen(name);
      const pattern = n(4);
      const frames = [];
      frames[pattern] = await this.display.objectGraphic(name, pattern);
      page.set(id!, {
        type: 2,
        name,
        frames,
        x: n(2),
        y: n(3),
        visible: args.length >= 2 ? Boolean(n(1)) : false,
        pattern,
      });
      return 0;
    }
    if (command === 45) {
      // Native 1.1.141.3 0x55b1f1 (JT 45 of dispatcher 0x5593a0): create_billboard.
      // A non-empty string name creates a kind-7 g00 object (0x55b310: kind=7,
      // name at +0xd84, load 0x5fb0a0), skipping the reload when the slot already
      // holds kind 7 with the same name (compare at 0x55b2bd-0x55b302). An int or
      // empty name logs the empty-filename error (string 0xa51098 at 0x55b223,
      // sev 10) and creates a kind-8 object (0x5fa910: kind=8 at 0x5fa926) that
      // loads the numbered loose file built by 0x68d160 ("%04d" + ".png"/".bmp")
      // via 0x5fa950/0x636220. Shared tails copy
      // arg2->x (+0x3b0), arg3->y (+0x3dc) and arg1->visible (+0x36c).
      this.clearObjectFrameActions(objectPath);
      const rawName = typeof args[0] === 'string' ? args[0] : '';
      const visible = args.length >= 2 ? Boolean(n(1)) : false;
      if (rawName) {
        const existing = page.get(id!);
        if (existing?.type === 7 && existing.name === rawName) {
          existing.x = n(2);
          existing.y = n(3);
          existing.visible = visible;
          return 0;
        }
        this.recordCgSeen(rawName);
        const frame = await this.display.objectGraphic(rawName, 0);
        page.set(id!, {
          type: 7,
          name: rawName,
          frames: frame ? [frame] : [],
          x: n(2),
          y: n(3),
          visible,
          pattern: 0,
        });
        return 0;
      }
      // Native 0x68d160 formats "%04d" (PE wide string @0xa73f94) plus ".png"
      // iff [0xae1abc]+0x14868==1 else ".bmp" (@0xa6dfd0/@0xa72924); 0x5fa950
      // loads that loose root file (0x636220), never a g00 asset (Pillar2 #1004).
      const stem = formatNumberedStem(n(0) | 0);
      const loaded = await this.display.numberedLooseGraphic(stem);
      page.set(id!, {
        type: 8,
        name: loaded?.filename ?? stem,
        frames: loaded ? [loaded.graphic] : [],
        x: n(2),
        y: n(3),
        visible,
        pattern: 0,
      });
      return 0;
    }
    if (command === 120 || command === 121 || command === 122 || command === 143) {
      this.clearObjectFrameActions(objectPath);
      const name = String(args[0]);
      const movie = await this.display.openMovie(name, command === 121);
      this.objectMovies.add(movie);
      const positional = args.length - named.length;
      // 1.1.141.3 0x55b415..0x55b551: named(0)=auto_free (default 1), named(1)=real_time_flag (default 1), named(2)=ready_only (default 0)
      const autoFreeIdx = named.indexOf(0);
      const realTimeIdx = named.indexOf(1);
      const readyIdx = named.indexOf(2);
      const autoFree = autoFreeIdx >= 0 ? Boolean(n(positional + autoFreeIdx)) : true;
      const realTime = realTimeIdx >= 0 ? Boolean(n(positional + realTimeIdx)) : true;
      const readyOnly = readyIdx >= 0 ? Boolean(n(positional + readyIdx)) : false;
      const object: DrawObject = {
        ...emptyDrawObject(),
        type: 9,
        name,
        visible: positional >= 2 ? Boolean(n(1)) : false,
        x: positional >= 4 ? n(2) : 0,
        y: positional >= 4 ? n(3) : 0,
        movie,
        movieMeta: {loop: command === 121, autoFree, readyOnly, realTime},
      };
      page.set(id!, object);
      if (!readyOnly) movie.play();
      if (command === 122 || command === 143) {
        const result = await this.waitObjectMovie(movie, command === 143);
        if (autoFree && page.get(id!) === object) {
          page.delete(id!);
          this.markObjectsDirty(path);
          this.releaseUnusedObjectMovies();
        }
        return result;
      }
      return 0;
    }
    if (command === 116) {
      this.clearObjectFrameActions(objectPath);
      const save = this.saveSlot(n(0));
      const thumbnail = save?.thumbnail;
      const frames = thumbnail ? [await this.display.savedThumbnail(thumbnail)] : [];
      page.set(id!, {
        type: 10,
        name: '',
        frames,
        x: n(2),
        y: n(3),
        visible: frames.length > 0 && args.length >= 2 && Boolean(n(1)),
        pattern: 0,
      });
      return 0;
    }
    if (command === 170) {
      this.clearObjectFrameActions(objectPath);
      // 1.1.141.3 0x637d10 (via 0x5fab80): stem "%010d" @0xa73fa0 plus the
      // TYPE-selected ext (".png" @0xa6dfd0 iff [0xae1abc]+0x14868==1 else
      // ".bmp" @0xa72924; cmp @637d5d), then 0x6c36f0 @637e06 strips the ext
      // and 0x636220 @637e67 loads the stem from the root, probing loose
      // bmp/png. Session captures written by member 314 keep the script
      // format in their store key, so probe .png then .bmp in the store,
      // then the loose numbered root files (Pillar2 #1004/#1295).
      const stem = formatNumberedStem(n(0), 10);
      let name = `${stem}.png`;
      let frame = await this.localCaptureGraphic(name);
      if (!frame) {
        name = `${stem}.bmp`;
        frame = await this.localCaptureGraphic(name);
      }
      if (!frame) {
        const loose = await this.display.numberedLooseGraphic?.(stem);
        if (loose) {
          name = loose.filename;
          frame = loose.graphic;
        }
      }
      page.set(id!, {
        type: 11,
        name,
        frames: frame ? [frame] : [],
        x: n(2),
        y: n(3),
        visible: args.length >= 2 && Boolean(n(1)),
        pattern: 0,
      });
      return 0;
    }
    if (command === 39) {
      this.clearObjectFrameActions(objectPath);
      // Native 1.1.141.3 0x55ae7a -> 0x5f5100 (0x5f5131..0x5f5195):
      // moji_size=12, space=(0,0), moji_cnt=0, colors=MWND.{MOJI,SHADOW,FUCHI}_COLOR, shadowMode=-1.
      const inExcall = this.systemCallActive || path[0] === 65;
      const resolved = inExcall ? this.resolveFont(this.systemFont) : this.storyFont();
      const defaults = parseMwndColors(this.game?.config ?? new Map(), -1);
      page.set(id!, {
        type: 3,
        name: '',
        frames: [],
        x: n(2),
        y: n(3),
        visible: args.length >= 2 ? Boolean(n(1)) : false,
        pattern: 0,
        text: {
          value: String(args[0]),
          font: resolved.name,
          bold: resolved.bold,
          shadow: resolved.shadow,
          size: 12,
          spaceX: 0,
          spaceY: 0,
          maxChars: 0,
          color: defaults.mojiColor,
          shadowColor: defaults.shadowColor,
          outlineColor: defaults.fuchiColor,
          shadowMode: -1,
        },
      });
      return 0;
    }
    if (command === 129) {
      this.clearObjectFrameActions(objectPath);
      // object.create_weather (0x55b03c -> 0x6055c0): type=4 weather particle object
      const name = String(args[0] ?? '');
      page.set(id!, {
        type: 4,
        name,
        frames: [],
        x: n(2),
        y: n(3),
        visible: args.length >= 2 ? Boolean(n(1)) : false,
        pattern: 0,
        weather: {mode: 0, params: {}, started: performance.now()},
      });
      return 0;
    }
    if (command === 132) {
      this.clearObjectFrameActions(objectPath);
      // object.create_number (0x55af3e -> 0x603940): type=5 bitmap-digit sprite sheet object
      const name = String(args[0]);
      const spec = {
        value: 0,
        ketaMax: 0,
        dispZero: 0,
        dispSign: 0,
        tumeruSign: 0,
        spaceMod: 0,
        space: 0,
      };
      const frame = await this.display.numberGraphic(name, spec);
      page.set(id!, {
        type: 5,
        name,
        frames: frame ? [frame] : [],
        x: n(2),
        y: n(3),
        visible: args.length >= 2 ? Boolean(n(1)) : false,
        pattern: 0,
        number: spec,
      });
      return 0;
    }
    if (command === 40) {
      this.clearObjectFrameActions(objectPath);
      // object.create_rect (0x556c90): al=0 (l,t,r,b,R,G,B,A), al=1 (+disp), al=2 (+disp,x,y)
      const left = n(0);
      const top = n(1);
      const right = n(2);
      const bottom = n(3);
      const r = n(4);
      const g = n(5);
      const b = n(6);
      const a = n(7);
      const width = Math.max(0, right - left);
      const height = Math.max(0, bottom - top);
      const visible = args.length >= 9 ? Boolean(n(8)) : false;
      const x = args.length >= 11 ? n(9) : 0;
      const y = args.length >= 11 ? n(10) : 0;
      page.set(id!, {
        type: 1,
        name: '',
        frames: [this.display.rectangle(width, height, r, g, b, a, left, top)],
        rect: {left, top, right, bottom, r, g, b, a},
        x,
        y,
        visible,
        pattern: 0,
      });
      return 0;
    }
    let object = page.get(id!);
    if (command === 62) return object?.name ?? '';
    if (
      !object &&
      (command === 26 ||
        command === 42 ||
        command === 48 ||
        command === 49 ||
        command === 50 ||
        command === 54 ||
        command === 60 ||
        command === 63 ||
        command === 95 ||
        command === 96 ||
        command === 97 ||
        command === 98 ||
        command === 99 ||
        command === 110 ||
        command === 111 ||
        command === 112 ||
        command === 113 ||
        command === 114 ||
        command === 130 ||
        command === 131 ||
        command === 133 ||
        command === 134 ||
        command === 140 ||
        command === 141 ||
        command === 158 ||
        command === 159 ||
        command === 160 ||
        command === 161 ||
        command === 162 ||
        command === 163 ||
        command === 166 ||
        command === 167 ||
        command === 172 ||
        command === 175 ||
        command === 0x1000000 ||
        command === 0x1000001)
    ) {
      object = emptyDrawObject();
      page.set(id!, object);
    }
    if (command === 24 || command === 25) {
      if (!object) return 0;
      // 1.1.102.1 0x52ebbf/0x52ebf5 query cel zero unless the caller supplies an index.
      const pattern = n(0) | 0;
      if (pattern < 0) return 0;
      if (object.movie) return command === 24 ? object.movie.width : object.movie.height;
      const frame =
        object.frames[pattern] ??
        (object.type === 2 && object.name
          ? (object.frames[pattern] = await this.display.objectGraphic(object.name, pattern))
          : undefined);
      return (command === 24 ? frame?.width : frame?.height) ?? 0;
    }
    if (
      !object &&
      (command === 51 ||
        command === 52 ||
        command === 54 ||
        command === 63 ||
        command === 64 ||
        command === 65 ||
        command === 66 ||
        command === 67 ||
        command === 68 ||
        (command !== undefined && command >= 69 && command <= 90) ||
        command === 91 ||
        command === 95 ||
        command === 96 ||
        command === 97 ||
        command === 98 ||
        (command !== undefined && command >= 100 && command <= 103) ||
        (command !== undefined && command >= 105 && command <= 108) ||
        command === 110 ||
        command === 112 ||
        command === 113 ||
        command === 114 ||
        command === 115 ||
        command === 124 ||
        command === 127 ||
        command === 138 ||
        command === 140 ||
        (command !== undefined && command >= 154 && command <= 157) ||
        command === 160 ||
        command === 161 ||
        command === 162 ||
        command === 163 ||
        command === 172 ||
        command === 175)
    )
      return 0;
    if (command === 169) {
      // 1.1.141.3 0x55a94f returns the cut count for both PCT (type=2) and number (type=5) objects.
      return object?.type === 2 || object?.type === 5 ? this.display.graphicCutCount(object.name) : 0;
    }
    if (command === 118) {
      // 1.1.141.3 reads the script-set button state at 0x55c519.
      if (object?.disabled || object?.buttonState === 'disable') return 4;
      return object?.buttonState === 'select' ? 3 : 0;
    }
    if (!object) throw new Error(`Missing Siglus object ${id}`);
    if (command === 26) {
      const cmdName = String(args[0] ?? '');
      object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;
      return 0;
    }
    if (command === 124) {
      // 1.1.141.3 0x55c570 -> 0x602670 exact order: (1) signed action_no
      // bounds (js / count jle -> 0) before any state; (2) availability
      // switch (script sprites type 0 skip it); test al/je -> 4;
      // (3) script state +0x34c: 3 -> 3, 4 -> 4; (4) touch gate -> 0;
      // (5) group resolver null -> rect fallback; (6) decided -> 2;
      // (7) sticky hit -> 1; (8) sticky pushed -> 2; (9) rect fallback.
      const btn = object.button;
      if (!btn) return 0;
      const actionNo = btn.actionNo ?? -1;
      if (actionNo < 0 || actionNo >= this.buttonActionCount()) return 0;
      if (object.buttonState === 'select') return 3;
      if (object.disabled || object.buttonState === 'disable') return 4;
      if (!this.mwndBtnTouchEnabled) return 0;
      if (this.decisions?.get(btn.group) === btn.id) return 2;
      if (!object.visible) return 0;
      if (this.display.buttonState(btn.group, false) === btn.id) return 1;
      if (this.display.buttonState(btn.group, true) === btn.id) return 2;
      return 0;
    }
    if (command === 172) {
      (object.movieMeta ??= {loop: false, autoFree: false, readyOnly: false}).autoFree = Boolean(
        n(0),
      );
      return 0;
    }
    if (command === 130 || command === 131) {
      // object.set_weather_param_type_a (130, 0x5f7b60) / type_b (131, 0x5f7c20)
      const weather =
        object.weather ?? (object.weather = {mode: 0, params: {}, started: performance.now()});
      weather.mode = command === 130 ? 1 : 2;
      const positional = args.length - named.length;
      for (let i = 0; i < named.length; i++) {
        weather.params[named[i]!] = Number(args[positional + i] ?? 0) | 0;
      }
      return 0;
    }
    if (command === 0x1000000) {
      // object.load_gan (0x557cbd)
      object.gan = {file: String(args[0] ?? '')};
      return 0;
    }
    if (command === 0x1000001) {
      // object.start_gan (0x557d45): (sequence, loop)
      object.gan = {
        file: object.gan?.file || object.name,
        sequence: n(0),
        loop: Boolean(n(1)),
        started: performance.now(),
      };
      return 0;
    }
    if (command === 133 || command === 134) {
      // object.set_number (133) / object.set_number_param (134) (0x5f5b60)
      const hadSpec = Boolean(object.number);
      const spec =
        object.number ??
        (object.number = {
          value: 0,
          ketaMax: 0,
          dispZero: 0,
          dispSign: 0,
          tumeruSign: 0,
          spaceMod: 0,
          space: 0,
        });
      let changed = !hadSpec || !object.frames.length || object.pattern !== 0;
      if (command === 133) {
        const nextVal = n(0) | 0;
        if (spec.value !== nextVal) {
          spec.value = nextVal;
          changed = true;
        }
      } else {
        const nextKeta = n(0) | 0;
        const nextZero = n(1) | 0;
        const nextSign = n(2) | 0;
        const nextTumeru = n(3) | 0;
        const nextMod = n(4) | 0;
        const nextSpace = n(5) | 0;
        if (
          spec.ketaMax !== nextKeta ||
          spec.dispZero !== nextZero ||
          spec.dispSign !== nextSign ||
          spec.tumeruSign !== nextTumeru ||
          spec.spaceMod !== nextMod ||
          spec.space !== nextSpace
        ) {
          spec.ketaMax = nextKeta;
          spec.dispZero = nextZero;
          spec.dispSign = nextSign;
          spec.tumeruSign = nextTumeru;
          spec.spaceMod = nextMod;
          spec.space = nextSpace;
          changed = true;
        }
      }
      if (changed) {
        const frame = await this.display.numberGraphic(object.name, spec);
        object.frames = frame ? [frame] : [];
        object.pattern = 0;
        this.markObjectsDirty(path);
      }
      return 0;
    }
    if (command === 127) return Number(object.movie?.active ?? false);
    if (command === 138) {
      // Native jt[138] (0x55c2ae): null movie or duration <= 0 -> 0; else
      // signed remainder of the raw seek position by duration (idiv edx).
      const movie = object?.movie;
      if (!movie) return 0;
      const duration = movie.duration | 0;
      if (duration <= 0) return 0;
      return (movie.rawTime | 0) % duration;
    }
    if (object.movie) {
      if (command === 128 || command === 142) {
        const result = await this.waitObjectMovie(object.movie, command === 142);
        if (object.movieMeta?.autoFree && page.get(id!) === object) {
          page.delete(id!);
          this.markObjectsDirty(path);
          this.releaseUnusedObjectMovies();
        }
        return result;
      }
      if (command === 125 || command === 126 || command === 137 || command === 171) {
        if (command === 125) object.movie.pause();
        if (command === 126) object.movie.play();
        if (command === 137) object.movie.seek(n(0));
        if (command === 171) object.movie.endLoop();
        return 0;
      }
    }
    if (command === 111 && path[index + 3] === 1) {
      // object.f.sets(start, v0, v1, ...) (0x55d3d0): bound leaf 0x560da0
      // skips negative and >= size indices without expanding the vector.
      const flags = (object.flags ??= []);
      const start = n(0) | 0;
      for (let i = 1; i < args.length; i++) {
        const idx = start + i - 1;
        if (idx >= 0 && idx < flags.length) flags[idx] = n(i) | 0;
      }
      return 0;
    }
    if (command === 111 && path[index + 3] === 2) {
      // object.f.resize(n) (0x55d3d0 -> 0x560cd0 -> 0x562350): unsigned
      // count, >0x3fffffff throws length_error (Pillar2 #91).
      const flags = (object.flags ??= []);
      const size = siglusResizeCount(n(0), 0x3fffffff, 'object.f');
      while (flags.length < size) flags.push(0);
      flags.length = size;
      return 0;
    }
    if (command === 111 && path[index + 3] === 8) {
      // object.f.clear(start, end[, value]) (0x55d3d0)
      const flags = (object.flags ??= []);
      const start = Math.max(0, n(0) | 0);
      const end = args.length >= 2 ? Math.min(flags.length - 1, n(1) | 0) : flags.length - 1;
      const fill = args.length >= 3 ? n(2) | 0 : 0;
      for (let i = start; i <= end; i++) flags[i] = fill;
      return 0;
    }
    if (command === 111 && path[index + 3] === 9) {
      return (object.flags ?? []).length;
    }
    if (command === 111 && path[index + 3] === 10) {
      // object.f.init() (0x55d3d0): zero-fills all elements
      const flags = (object.flags ??= []);
      flags.fill(0);
      return 0;
    }
    if (
      command === 111 &&
      path[index + 3] !== undefined &&
      INTLIST_BIT_WIDTH[path[index + 3]!] &&
      path.length === index + 5
    ) {
      // object.f.bit/bit2/bit4/bit16(6)/bit8(7) commands (0x55abb6 -> 0x55d3d0): 1=sets, 2=resize, 8=clear, 9=get_size, 10=init
      const width = INTLIST_BIT_WIDTH[path[index + 3]!]!;
      const op = path[index + 4]!;
      const flags = (object.flags ??= []);
      const perWord = 32 / width;
      const mask = (1 << width) - 1;
      const viewLimit = (flags.length * perWord) | 0;
      const writeBit = (idx: number, val: number): void => {
        // Bulk ops loop through the setter leaves in 0x55d3d0 (0x55d769+
        // op8, 0x55d811+ op1), which form bitPos=idx*w in int32 and test
        // its sign (Pillar2 #390-#394 residual, found via #415/#430).
        const bitPos = Math.imul(idx | 0, width);
        if (bitPos < 0) return;
        const wordIdx = bitPos >> 5;
        if (wordIdx >= flags.length) return;
        const shift = bitPos & 31;
        const cur = flags[wordIdx] ?? 0;
        flags[wordIdx] = (cur & ~(mask << shift)) | ((val & mask) << shift);
      };
      if (op === 1) {
        const start = n(0) | 0;
        for (let i = 1; i < args.length; i++) writeBit((start + i - 1) | 0, n(i) | 0);
        return 0;
      }
      if (op === 2) {
        // Bit-view resize shares leaf 0x560cd0 (unsigned count, Pillar2 #91).
        const size = siglusResizeCount(n(0), 0x3fffffff, 'object.f bit-view');
        while (flags.length < size) flags.push(0);
        flags.length = size;
        return 0;
      }
      if (op === 8 && (args.length === 2 || args.length === 3)) {
        const first = n(0) | 0;
        const last = n(1) | 0;
        const fill = args.length >= 3 ? n(2) | 0 : 0;
        // Native 0x55d720 loops ebx=first..last (signed, int32 incl at
        // 0x55d774) calling the setter leaf per index; the leaf bounds-
        // checks after the int32 bitPos wrap, so no viewLimit clamp here.
        // The iteration cap only guards pathological ranges (native would
        // spin through the negative-bitPos desert the same way); every
        // word is fully covered within 64*len steps of valid indices.
        if (first > last) return 0;
        const count = last - first + 1;
        const steps = Math.min(count, Math.max(1 << 22, flags.length * 64 + 1024));
        for (let k = 0; k < steps; k++) writeBit((first + k) | 0, fill);
        return 0;
      }
      if (op === 9) return viewLimit;
      if (op === 10) {
        flags.fill(0);
        return 0;
      }
    }
    if (command === 141 && path[index + 3] === 2) {
      // object.tr_rep.resize(n) (0x55d9f0 -> 0x561640 -> 0x562970):
      // unsigned count, >0x5d1745d throws length_error (Pillar2 #88).
      const trs = (object.trOffsets ??= []);
      const size = siglusResizeCount(n(0), 0x5d1745d, 'object.tr_rep');
      while (trs.length < size) trs.push(255);
      trs.length = size;
      return 0;
    }
    if (command === 141 && path[index + 3] === 8) {
      // object.tr_rep.clear(start, end[, value]) (0x55d9f0)
      const trs = (object.trOffsets ??= []);
      const start = Math.max(0, n(0) | 0);
      const end = args.length >= 2 ? Math.min(trs.length - 1, n(1) | 0) : trs.length - 1;
      const fill = args.length >= 3 ? n(2) | 0 : 0;
      for (let i = start; i <= end; i++) trs[i] = fill;
      return 0;
    }
    if (command === 91 && path.length === index + 4) {
      // object.all_eve: 0=end (0x5fff20), 1=wait (0x67de60), 2=check (0x600170) (1.1.141.3 at 0x55a85f).
      const op = path[index + 3];
      if (op === 0) {
        object.positionEvents = undefined;
        object.scaleEvents = undefined;
        object.offsetEvents = undefined;
        object.horizontalMotion = undefined;
        object.movement = undefined;
        object.movementStarted = undefined;
        object.movementElapsed = undefined;
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
        object.intEvents?.clear();
        return 0;
      }
      if (op === 1 || op === 2) {
        if (op === 1) await this.renderObjects();
        const now = performance.now();
        const backStage = this.isBackStagePath(path);
        let maxRem = 0;
        const consider = (rem: number) => {
          if (rem > maxRem) maxRem = rem;
        };
        if (object.opacity && object.opacityStarted !== undefined) {
          const unanchoredBack = backStage && !this.anchoredOpacities?.has(object.opacity);
          consider(
            object.opacity[1] +
              object.opacity[2] -
              (unanchoredBack ? 0 : now - object.opacityStarted),
          );
        }
        if (object.movement && object.movementStarted !== undefined) {
          const unanchoredBack = backStage && !this.anchoredMovements?.has(object.movement);
          consider(
            object.movement[1] +
              object.movement[2] -
              (unanchoredBack ? 0 : now - object.movementStarted),
          );
        }
        if (object.horizontalMotion) {
          const unanchoredBack = backStage && !object.horizontalMotion.anchored;
          consider(
            object.horizontalMotion.duration +
              object.horizontalMotion.delay -
              (unanchoredBack ? 0 : now - object.horizontalMotion.started),
          );
        }
        for (const ev of [
          object.positionEvents?.x,
          object.positionEvents?.y,
          object.scaleEvents?.x,
          object.scaleEvents?.y,
        ]) {
          if (ev) {
            const unanchoredBack = backStage && !ev.anchored;
            consider(
              Number(ev.time.duration ?? 0) +
                Number(ev.time.delay ?? 0) -
                (unanchoredBack ? 0 : now - ev.started),
            );
          }
        }
        for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
          for (const ev of map?.values() ?? []) {
            if (ev.time.iterations === Infinity) {
              if (op === 2) return 1;
              continue;
            }
            const unanchoredBack = backStage && !ev.anchored;
            consider(
              Number(ev.time.duration ?? 0) +
                Number(ev.time.delay ?? 0) -
                (unanchoredBack ? 0 : now - ev.started),
            );
          }
        }
        for (const ev of object.intEvents?.values() ?? []) {
          if (ev.mode === 0) {
            const unanchoredBack = backStage && !ev.anchored;
            consider(unanchoredBack ? ev.duration + ev.delay : ev.endAt - now);
          } else if (op === 2) return 1;
        }
        if (op === 2) return Number(maxRem > 0);
        if (maxRem > 0 && !this.skipping) await this.delay(maxRem, false);
        object.positionEvents = undefined;
        object.scaleEvents = undefined;
        object.horizontalMotion = undefined;
        object.movement = undefined;
        object.movementStarted = undefined;
        object.movementElapsed = undefined;
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
        for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
          for (const [k, ev] of map?.entries() ?? []) {
            if (ev.time.iterations !== Infinity) map!.delete(k);
          }
        }
        for (const [k, ev] of object.intEvents?.entries() ?? []) {
          if (ev.mode === 0) object.intEvents!.delete(k);
        }
        return 0;
      }
      return undefined;
    }
    if (command === 99) {
      // object.set_string (0x5575be -> 0x5f69d0)
      if (object.text) object.text.value = String(args[0] ?? '');
      return 0;
    }
    if (command === 158 || command === 159) {
      // 1.1.141.3 0x559829/0x559927: 2-arg (x, y) and 3-arg (x, y, z) overloads.
      const center: [number, number] = [n(0) | 0, n(1) | 0];
      if (command === 158) {
        object.center = center;
        if (args.length >= 3) object.centerZ = n(2) | 0;
      } else {
        object.centerRep = center;
        if (args.length >= 3) object.centerRepZ = n(2) | 0;
      }
      return 0;
    }
    if (command !== undefined && command >= 154 && command <= 157 && path.length === index + 4) {
      // 0x52e84d–0x52e8c4 dispatch integer events to the four source-clip edges.
      const edge = command - 154;
      const bounds = (object.sourceClipBounds ??= [0, 0, 0, 0]);
      return this.runObjectIntEvent(
        object,
        `sourceClip:${edge}`,
        path[index + 3]!,
        args,
        () => bounds[edge]!,
        (value) => { bounds[edge] = value; },
        this.isBackStagePath(path),
      );
    }
    if (command !== undefined && command >= 105 && command <= 108 && path.length === index + 4) {
      // 0x52ff18 105..108 dispatch dst_clip_left/top/right/bottom_eve to object.clip[1..4].
      const edge = command - 105;
      const clip = (object.clip ??= [0, 0, 0, 0, 0]);
      return this.runObjectIntEvent(
        object,
        `dstClip:${edge}`,
        path[index + 3]!,
        args,
        () => clip[edge + 1]!,
        (value) => {
          clip[edge + 1] = value;
        },
        this.isBackStagePath(path),
      );
    }
    if (command === 140 && path[index + 3] === 1 && path.length === index + 4) {
      // 1.1.141.3 resizes the transparency event vector at 0x561640
      // (unsigned count, >0x5d1745d throws; Pillar2 #88).
      const count = siglusResizeCount(n(0), 0x5d1745d, 'object.tr_rep_eve');
      (object.offsetEventCounts ??= {}).tr = count;
      for (const key of object.intEvents?.keys() ?? []) {
        if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= count)
          object.intEvents?.delete(key);
      }
      return 0;
    }
    if (command === 140 && path[index + 3] === -1 && path.length === index + 6) {
      // object.tr_rep_eve[slot].<op> (0x5590e0)
      const slot = path[index + 4]!;
      if (slot < 0 || slot >= (object.offsetEventCounts?.tr ?? Infinity)) return 0;
      const op = path[index + 5]!;
      const trs = (object.trOffsets ??= []);
      while (trs.length <= slot) trs.push(255);
      return this.runObjectIntEvent(
        object,
        `tr_rep:${slot}`,
        op,
        args,
        () => trs[slot] ?? 255,
        (v) => {
          trs[slot] = v;
        },
        this.isBackStagePath(path),
      );
    }
    if (
      (command === 51 ||
        command === 64 ||
        command === 65 ||
        command === 66 ||
        command === 67 ||
        command === 68 ||
        command === 69 ||
        command === 70 ||
        command === 71 ||
        command === 73 ||
        command === 74 ||
        command === 75 ||
        command === 76 ||
        command === 77 ||
        command === 78 ||
        command === 79 ||
        command === 80 ||
        command === 81 ||
        command === 82 ||
        command === 83 ||
        command === 84 ||
        command === 85 ||
        command === 86 ||
        command === 87 ||
        command === 88 ||
        command === 89 ||
        command === 90) &&
      path.length === index + 4
    ) {
      const op = path[index + 3]!;
      // Preserve specialized animated DOM events for 51/64/67/68 op=0 (set) and op=7 (set_real)
      if (
        (command === 51 || command === 64 || command === 67 || command === 68) &&
        (op === 0 || op === 7) &&
        (args.length === 4 || (args.length === 5 && (named.length === 0 || named[0] === 0)))
      ) {
        const started = performance.now();
        const anchored = !this.isBackStagePath(path);
        const target = n(0) | 0;
        const duration = n(1) | 0;
        // 1.1.141.3 0x55db90 line 716 & 0x5d3d40 line 98: signed delay_time allows negative pre-advance.
        const waitDelay = n(2) | 0;
        const easing = n(3) | 0;
        const endAt = started + Math.max(0, duration + waitDelay);
        if (path[0] === 65 && command === 51 && args.length >= 4) {
          const from = args.length === 5 ? n(4) | 0 : object.x;
          object.horizontalMotion = {
            from,
            duration,
            delay: waitDelay,
            easing,
            started,
            ...(anchored ? {anchored: true} : {}),
          };
          object.x = target;
          (object.intEvents ??= new Map()).set(`ch:${command}`, {
            mode: 0,
            from,
            target,
            duration,
            delay: waitDelay,
            easing,
            started,
            endAt,
            ...(anchored ? {anchored: true} : {}),
          });
          return 0;
        }
        const axis = command === 51 || command === 67 ? 'x' : 'y';
        const scale = command === 67 || command === 68;
        const axisIdx = axis === 'x' ? 0 : 1;
        const previousScale = object.scale ?? ([1000, 1000] as const);
        const event = {
          from: args.length === 5 ? n(4) | 0 : scale ? previousScale[axisIdx] : object[axis],
          started,
          time: {
            duration,
            delay: waitDelay,
            easing: eventEasing(easing),
            fill: 'backwards' as const,
          },
          ...(anchored ? {anchored: true} : {}),
        };
        if (scale) {
          object.scaleEvents = {...object.scaleEvents, [axis]: event};
          object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];
        } else {
          object.positionEvents = {...object.positionEvents, [axis]: event};
          object[axis] = target;
        }
        (object.intEvents ??= new Map()).set(`ch:${command}`, {
          mode: 0,
          from: event.from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started,
          endAt,
          ...(anchored ? {anchored: true} : {}),
        });
        return 0;
      }
      if (op === 3 || op === 1 || op === 2 || op === 8 || op === 9) {
        // Native 0x55db90: end/loop/turn replaces any prior one-shot event on the same channel.
        if (command === 51) {
          object.horizontalMotion = undefined;
          if (object.positionEvents) delete object.positionEvents.x;
        } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;
        else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;
        else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;
      }
      const getVal = (): number => {
        if (command === 51) return object.x;
        if (command === 64) return object.y;
        if (command === 65) return object.z ?? 0;
        if (command === 66) return object.scaleZ ?? 1000;
        if (command === 67) return (object.scale ?? [1000, 1000])[0];
        if (command === 68) return (object.scale ?? [1000, 1000])[1];
        if (command === 69) return object.rotateX ?? 0;
        if (command === 70) return object.rotateY ?? 0;
        if (command === 71) return object.rotateZ ?? 0;
        if (command === 73) return object.colorProps?.mono ?? 0;
        if (command === 74) return object.colorProps?.reverse ?? 0;
        if (command === 75) return object.colorProps?.bright ?? 0;
        if (command === 76) return object.colorProps?.dark ?? 0;
        if (command === 77) return (object.center ?? [0, 0])[0];
        if (command === 78) return (object.center ?? [0, 0])[1];
        if (command === 79) return object.centerZ ?? 0;
        if (command === 80) return (object.centerRep ?? [0, 0])[0];
        if (command === 81) return (object.centerRep ?? [0, 0])[1];
        if (command === 82) return object.centerRepZ ?? 0;
        if (command === 83) return object.colorProps?.colorRate ?? 0;
        if (command === 84) return object.colorProps?.addR ?? 0;
        if (command === 85) return object.colorProps?.addG ?? 0;
        if (command === 86) return object.colorProps?.addB ?? 0;
        if (command === 87) return object.colorProps?.colorR ?? 0;
        if (command === 88) return object.colorProps?.colorG ?? 0;
        if (command === 89) return object.colorProps?.colorB ?? 0;
        if (command === 90) return object.pattern;
        return 0;
      };
      const setVal = (v: number): void => {
        if (command === 51) object.x = v;
        else if (command === 64) object.y = v;
        else if (command === 65) object.z = v;
        else if (command === 66) object.scaleZ = v;
        else if (command === 67) object.scale = [v, (object.scale ?? [1000, 1000])[1]];
        else if (command === 68) object.scale = [(object.scale ?? [1000, 1000])[0], v];
        else if (command === 69) object.rotateX = v;
        else if (command === 70) object.rotateY = v;
        else if (command === 71) object.rotateZ = v;
        else if (command === 73) (object.colorProps ??= {}).mono = v;
        else if (command === 74) (object.colorProps ??= {}).reverse = v;
        else if (command === 75) (object.colorProps ??= {}).bright = v;
        else if (command === 76) (object.colorProps ??= {}).dark = v;
        else if (command === 77) object.center = [v, (object.center ?? [0, 0])[1]];
        else if (command === 78) object.center = [(object.center ?? [0, 0])[0], v];
        else if (command === 79) object.centerZ = v;
        else if (command === 80) object.centerRep = [v, (object.centerRep ?? [0, 0])[1]];
        else if (command === 81) object.centerRep = [(object.centerRep ?? [0, 0])[0], v];
        else if (command === 82) object.centerRepZ = v;
        else if (command === 83) (object.colorProps ??= {}).colorRate = v;
        else if (command === 84) (object.colorProps ??= {}).addR = v;
        else if (command === 85) (object.colorProps ??= {}).addG = v;
        else if (command === 86) (object.colorProps ??= {}).addB = v;
        else if (command === 87) (object.colorProps ??= {}).colorR = v;
        else if (command === 88) (object.colorProps ??= {}).colorG = v;
        else if (command === 89) (object.colorProps ??= {}).colorB = v;
        else if (command === 90) object.pattern = v;
      };
      return this.runObjectIntEvent(
        object,
        `ch:${command}`,
        op,
        args,
        getVal,
        setVal,
        this.isBackStagePath(path),
      );
    }
    if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {
      const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
      const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
      offsets.length = Math.max(0, n(0) | 0);
      if (axis !== 'z') {
        const events = object.offsetEvents?.[axis];
        for (const index of events?.keys() ?? []) if (index >= offsets.length) events?.delete(index);
      }
      return 0;
    }
    if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 8) {
      // x_rep/y_rep/z_rep.clear(start, end[, value]) (0x55d9f0)
      const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
      const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
      const start = Math.max(0, n(0) | 0);
      const end = args.length >= 2 ? Math.min(offsets.length - 1, n(1) | 0) : offsets.length - 1;
      const fill = args.length >= 3 ? n(2) | 0 : 0;
      for (let i = start; i <= end; i++) offsets[i] = fill;
      return 0;
    }
    if (command === 114 && path[index + 3] === 1 && path.length === index + 4) {
      // object.z_rep_eve.resize(n) (0x55a375 -> 0x55dea0)
      const count = Math.max(0, n(0) | 0);
      (object.offsetEventCounts ??= {}).z = count;
      return 0;
    }
    if (command === 114 && path[index + 3] === -1 && path.length === index + 6) {
      const slot = path[index + 4]!;
      if (slot < 0 || slot >= (object.offsetEventCounts?.z ?? Infinity)) return 0;
      const op = path[index + 5]!;
      const zs = ((object.positionOffsets ??= {}).z ??= []);
      return this.runObjectIntEvent(
        object,
        `z_rep:${slot}`,
        op,
        args,
        () => zs[slot] ?? 0,
        (v) => {
          zs[slot] = v;
        },
        this.isBackStagePath(path),
      );
    }
    if (command === 112 || command === 113) {
      const axis = command === 112 ? 'x' : 'y';
      const member = path[index + 3];
      if (member === 1) {
        // 1.1.102.1 0x531a80 -> 0x535600 resizes the event list independently
        // of the position offsets that the events animate.
        const count = Math.max(0, n(0) | 0);
        (object.offsetEventCounts ??= {})[axis] = count;
        const events = object.offsetEvents?.[axis];
        for (const index of events?.keys() ?? []) if (index >= count) events?.delete(index);
        return 0;
      }
      if (member !== -1) return undefined;
      const indexInList = path[index + 4]!;
      if (indexInList < 0 || indexInList >= (object.offsetEventCounts?.[axis] ?? Infinity)) return 0;
      const operation = path[index + 5];
      const event = object.offsetEvents?.[axis]?.get(indexInList);
      const remaining = event
        ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0) -
          (performance.now() - event.started)
        : 0;
      if (operation === 3) {
        object.offsetEvents?.[axis]?.delete(indexInList);
        return 0;
      }
      if (operation === 5) {
        if (!event) return 0;
        if (event.time.iterations === Infinity) return 1;
        if (!event.anchored && this.isBackStagePath(path)) {
          return Number(Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0) > 0);
        }
        if (remaining <= 0) {
          object.offsetEvents?.[axis]?.delete(indexInList);
          return 0;
        }
        return 1;
      }
      if (operation === 4 || operation === 10) {
        await this.renderObjects();
        if (!event || event.time.iterations === Infinity) return 0;
        let skipped = 0;
        if (remaining > 0) {
          skipped = this.skipping
            ? (operation === 10 ? 1 : 0)
            : await this.delay(remaining, operation === 10);
        }
        // Native 0x67dd50 / 0x67de41: marks loop_type = -1 when wait finishes or is key-skipped.
        object.offsetEvents?.[axis]?.delete(indexInList);
        return operation === 10 ? Number(Boolean(skipped)) : 0;
      }
      // 1.1.141.3 0x55dea0 -> 0x55db90: 0/7=set/set_real, 1/8=loop/loop_real (0x5d2100), 2/9=turn/turn_real (0x5d2140).
      const anchored = !this.isBackStagePath(path);
      if (operation === 1 || operation === 2 || operation === 8 || operation === 9) {
        const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
        const start = n(0) | 0;
        const target = n(1) | 0;
        const duration = n(2) | 0;
        // Raw signed delay, same leaf 0x55db90 as the (already raw) set path.
        const waitDelay = n(3) | 0;
        const easing = eventEasing(n(4) | 0);
        const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';
        events.set(indexInList, {
          from: start,
          to: target,
          started: performance.now(),
          time: {duration, delay: waitDelay, easing, fill: 'both', iterations: Infinity, direction},
          ...(anchored ? {anchored: true} : {}),
        });
        return 0;
      }
      if (operation !== 0 && operation !== 7) return undefined;
      const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
      const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
      const target = n(0) | 0;
      const duration = n(1) | 0;
      const waitDelay = n(2) | 0;
      const easing = eventEasing(n(3) | 0);
      events.set(indexInList, {
        from: args.length >= 5 ? n(4) | 0 : (offsets[indexInList] ?? 0),
        started: performance.now(),
        time: {duration, delay: waitDelay, easing, fill: 'backwards'},
        ...(anchored ? {anchored: true} : {}),
      });
      offsets[indexInList] = target;
      return 0;
    }
    if (command !== undefined && command >= 100 && command <= 103) {
      // 1.1.141.3 0x55aa4b..0x55ab72: 2-arg overload always pushes pat=0 (NOT object.pattern).
      const pattern = args.length >= 3 ? n(2) : 0;
      const frame =
        object.frames[pattern] ??
        (object.name
          ? (object.frames[pattern] = await this.display.objectGraphic(object.name, pattern))
          : undefined);
      const channel = (command === 100 ? 3 : command - 101) as 0 | 1 | 2 | 3;
      return frame ? this.display.graphicPixelChannel(frame, n(0), n(1), channel) : 0;
    }
    if (command === 72 && path.length === index + 4) {
      const event = path[index + 3];
      if ((event === 0 || event === 7) &&
          (args.length === 4 || (args.length === 5 && (named.length === 0 || named[0] === 0)))) {
        const started = performance.now();
        const anchored = !this.isBackStagePath(path);
        // Raw signed duration/delay: handler 0x55a67e (table 0x55ca08[72])
        // lea ecx,[esi+0x7a8] -> leaf 0x55db90 stores int32 args unclamped.
        const target = n(0) | 0;
        const duration = n(1) | 0;
        const waitDelay = n(2) | 0;
        const easing = n(3) | 0;
        const from = args.length === 5 ? n(4) | 0 : (object.transparency ?? 255);
        const opacityTuple: NonNullable<DrawObject['opacity']> = [target, duration, waitDelay, easing, from];
        if (anchored) (this.anchoredOpacities ??= new WeakSet()).add(opacityTuple);
        object.opacity = opacityTuple;
        object.opacityStarted = started;
        object.opacityElapsed = undefined;
        object.transparency = target;
        (object.intEvents ??= new Map()).set('ch:72', {
          mode: 0,
          from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started,
          endAt: started + duration + waitDelay,
          ...(anchored ? {anchored: true} : {}),
        });
        return 0;
      }
      if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {
        // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
      }
      if (event === 4 || event === 10) {
        await this.renderObjects();
        const animation = object.opacity;
        if (animation && object.opacityStarted !== undefined) {
          const rem = animation[1] + animation[2] - (performance.now() - object.opacityStarted);
          let skipped = 0;
          if (rem > 0) {
            skipped = this.skipping
              ? (event === 10 ? 1 : 0)
              : await this.delay(rem, event === 10);
          }
          object.opacity = undefined;
          object.opacityStarted = undefined;
          object.opacityElapsed = undefined;
          if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');
          return event === 10 ? Number(Boolean(skipped)) : 0;
        }
        return 0;
      }
      return this.runObjectIntEvent(
        object,
        'ch:72',
        event!,
        args,
        () => object.transparency ?? 255,
        (v) => {
          object.transparency = v;
        },
        this.isBackStagePath(path),
      );
    }
    if (command === 53) {
      // object.change_file (0x556c2a -> 0x5ec520): reload graphic preserving transform/children
      const name = String(args[0]);
      this.recordCgSeen(name);
      object.name = name;
      object.frames = [];
      const pattern = Math.max(0, object.pattern);
      object.frames[pattern] = await this.display.objectGraphic(name, pattern);
      return 0;
    }
    if (command === 115) {
      // object.frame_action_ch (0x55b6d0): resize(1) or channel start(1)/end(2)/start_real(3)
      if (path.length === index + 4 && path[index + 3] === 1) {
        // 0x5618d0 -> 0x5627b0: unsigned count, >0x5b87dd throws (Pillar2 #89).
        const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');
        object.frameActionChannelCount = size;
        const prefix = this.frameActionKey(path.slice(0, index + 3)) + '.-1.';
        for (const key of new Set([...this.frameActions.keys(), ...this.frameActionCounters.keys()])) {
          if (!key.startsWith(prefix)) continue;
          const ch = Number(key.slice(prefix.length));
          if (ch >= size) {
            this.frameActions.delete(key);
            this.frameActionCounters.delete(key);
          }
        }
        return 0;
      }
      if (path.length === index + 4 && path[index + 3] === 2) {
        // 1.1.141.3 reports allocated channels even when they have no running action (0x56051f).
        return object.frameActionChannelCount ?? 0;
      }
      if (path.length === index + 6 && path[index + 3] === -1) {
        const channel = path[index + 4]!;
        // Native 1.1.141.3 0x5619a0 returns NULL for idx >= count (empty
        // vector included) and caller 0x560440 never reaches the start
        // call 0x560590 on NULL (Pillar2 #436); unresized counts as 0,
        // matching the count query at 0x56051f above.
        if (channel < 0 || channel >= (object.frameActionChannelCount ?? 0)) return 0;
        const faPath = path.slice(0, index + 5);
        const op = path[index + 5];
        if (op === 2) {
          await this.endFrameAction(faPath);
          return 0;
        }
        if (op === 4) return this.isFrameActionEnding(faPath);
        if (op === 1 || op === 3) {
          await this.startFrameAction(faPath, scene, n(0), String(args[1] ?? ''), args.slice(2), op === 3);
          return 0;
        }
      }
      return undefined;
    }
    if (command === 52 && path.length === index + 4) {
      const faPath = path.slice(0, index + 3);
      const op = path[index + 3];
      if (op === 1 && args[1] === '$sys_change_mark') {
        object.patternCycle = {
          count: 11,
          duration: 1000,
          started: performance.now(),
          ...(!this.isBackStagePath(path) ? {anchored: true} : {}),
        };
        this.markObjectsDirty(path);
        return 0;
      }
      if (op === 2) {
        await this.endFrameAction(faPath);
        return 0;
      }
      if (op === 4) return this.isFrameActionEnding(faPath);
      if (op === 1 || op === 3) {
        await this.startFrameAction(faPath, scene, n(0), String(args[1] ?? ''), args.slice(2), op === 3);
        return 0;
      }
      return undefined;
    }
    if (command === 104 && object.text) {
      // Native 1.1.141.3 0x5593a0 case 0x68 (lines 1123-1163):
      // al=2 (4 args): (size, spaceX, spaceY, maxChars) -> colors default to MWND.{MOJI,SHADOW,FUCHI}_COLOR, shadowMode=-1.
      // al=0 (7 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode) -> outlineColor=MWND.FUCHI_COLOR.
      // al=1 (8 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode, outlineColor).
      const defaults = parseMwndColors(this.game.config, -1);
      object.text.size = n(0);
      if (args.length >= 2) object.text.spaceX = n(1);
      if (args.length >= 3) object.text.spaceY = n(2);
      if (args.length >= 4) object.text.maxChars = n(3);
      object.text.color = args.length >= 5 ? n(4) : defaults.mojiColor;
      object.text.shadowColor = args.length >= 6 ? n(5) : defaults.shadowColor;
      object.text.shadowMode = args.length >= 7 ? n(6) : -1;
      object.text.outlineColor = args.length >= 8 ? n(7) : defaults.fuchiColor;
    } else if (command === 60) {
      // object.clear_button_call (0x55c5d9 -> 0x602590)
      object.buttonCall = undefined;
    } else if (command === 61) {
      // Siglus 1.1.102.1 0x52fba4 -> 0x5ca740 resets the button fields on a live sprite.
      object.button = undefined;
      object.buttonCall = undefined;
      object.buttonState = undefined;
      object.disabled = undefined;
      object.pushKeep = undefined;
      object.alphaTest = undefined;
    } else if (command === 160)
      // 1.1.141.3 0x559c8e: set_clip normalizes clip_use to 0 | 1 (setne cl).
      object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];
    else if (command === 42) {
      // Handler 0x55c39c forms: 1-arg / 2-arg overloads leave the later
      // slots at their zero initializers (arg1=0/arg2=0/arg3=0), NOT the
      // -1 init defaults of leaf 0x602380 — the short forms overwrite
      // action_no/se_no with 0.
      const positional42 = args.length - named.length;
      object.button = {
        id: n(0),
        group: (path[0] === 65 ? 100_000 : 0) + n(1),
        groupNo: n(1) | 0,
        actionNo: positional42 >= 3 ? n(2) | 0 : 0,
        seNo: positional42 >= 4 ? n(3) | 0 : 0,
      };
    }
    // 1.1.141.3: setters 98 (0x55c49e, +0x348) and 175 (0x55c4c5, +0x368) store
    // the raw int argument; getters 119/176 push it back unnormalized.
    else if (command === 175) object.alphaTest = n(0) | 0;
    else if (command === 98) object.pushKeep = n(0) | 0;
    else if (command === 166) object.childSortType = 0;
    else if (command === 167) object.childSortType = 1;
    else if (command === 161) {
      // Native 0x555d2a writes the same enable flag and LTRB bounds as properties 149–153.
      object.sourceClipEnabled = Boolean(n(0));
      object.sourceClipBounds = [n(1), n(2), n(3), n(4)];
    } else if (command === 162 || command === 163) {
      // Native 1.1.141.3 0x5593a0 cases 0xa2 (162) & 0xa3 (163) @ 0x55c61f..0x55c66a:
      // 163 clears object+0x9d8; both apply named arg 0 to bit 0 of object+0x9d8.
      let flags = command === 163 ? 0 : (object.renderFlags ?? 0);
      const positional = args.length - named.length;
      const idx0 = named.indexOf(0);
      if (idx0 >= 0) flags = n(positional + idx0) ? flags | 1 : flags & ~1;
      object.renderFlags = flags;
    } else if (command === 48) {
      const nextX = n(0);
      const nextY = n(1);
      if (args.length >= 3) object.z = n(2) | 0;
      if (object.x !== nextX || object.y !== nextY) {
        object.x = nextX;
        object.y = nextY;
        this.markObjectsDirty(path, object);
      }
    } else if (command === 49) {
      object.scale = [n(0), n(1)];
      if (args.length >= 3) object.scaleZ = n(2) | 0;
    } else if (command === 50) {
      // object.set_rotate(rx, ry[, rz]) (0x559b23)
      object.rotateX = n(0) | 0;
      object.rotateY = n(1) | 0;
      if (args.length >= 3) object.rotateZ = n(2) | 0;
    }
    else if (command === 97) {
      object.disabled = true;
      object.buttonState = 'disable';
    } else if (command === 96) {
      object.disabled = false;
      object.buttonState = 'select';
    } else if (command === 95) {
      object.disabled = false;
      object.buttonState = 'normal';
    } else if (path.at(-1) === 0 && args.length === 5) {
      const animation: NonNullable<DrawObject['opacity']> = [n(0), n(1), n(2), n(3), n(4)];
      const anchored = !this.isBackStagePath(path);
      if (command === 72) {
        if (anchored) (this.anchoredOpacities ??= new WeakSet()).add(animation);
        object.opacity = animation;
        object.opacityStarted = performance.now();
        object.opacityElapsed = undefined;
      } else {
        if (anchored) (this.anchoredMovements ??= new WeakSet()).add(animation);
        object.movement = animation;
        object.movementStarted = performance.now();
        object.movementElapsed = undefined;
      }
    } else return undefined;
    return 0;
  }

  private async runObjectIntEvent(
    object: DrawObject,
    key: string,
    op: number,
    args: readonly Argument[],
    getVal: () => number,
    setVal: (value: number) => void,
    backStage = false,
  ): Promise<number | undefined> {
    const n = (i: number) => Number(args[i] ?? 0);
    const events = (object.intEvents ??= new Map());
    const clearDomAnim = (): void => {
      if (key === 'ch:51') {
        object.horizontalMotion = undefined;
        if (object.positionEvents) delete object.positionEvents.x;
      } else if (key === 'ch:64' && object.positionEvents) delete object.positionEvents.y;
      else if (key === 'ch:67' && object.scaleEvents) delete object.scaleEvents.x;
      else if (key === 'ch:68' && object.scaleEvents) delete object.scaleEvents.y;
      else if (key === 'ch:72') {
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
      }
    };
    if (op === 0 || op === 7) {
      // intevent.set / set_real (0x55db90): (target, time, delay, type[, start]); delay is signed (0x5d3d40).
      const target = n(0) | 0;
      const duration = n(1) | 0;
      const waitDelay = n(2) | 0;
      const easing = n(3) | 0;
      const from = args.length >= 5 ? n(4) | 0 : getVal();
      const now = performance.now();
      setVal(target);
      events.set(key, {
        mode: 0,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started: now,
        endAt: now + Math.max(0, duration + waitDelay),
        ...(!backStage ? {anchored: true} : {}),
      });
      return 0;
    }
    if (op === 1 || op === 8 || op === 2 || op === 9) {
      // intevent.loop / loop_real (0x5d2100, mode=1) & turn / turn_real (0x5d2140, mode=2):
      // (start, end, time, delay, type); preserves base_value (+0x04) rather than overwriting with target.
      const from = n(0) | 0;
      const target = n(1) | 0;
      const duration = n(2) | 0;
      const waitDelay = n(3) | 0;
      const easing = n(4) | 0;
      const now = performance.now();
      events.set(key, {
        mode: op === 1 || op === 8 ? 1 : 2,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started: now,
        endAt: Infinity,
        ...(!backStage ? {anchored: true} : {}),
      });
      return 0;
    }
    if (op === 3) {
      // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).
      events.delete(key);
      clearDomAnim();
      return 0;
    }
    if (op === 4 || op === 10) {
      // intevent.wait (4) / wait_key (10) (0x67dd50): only waits/clears one-shot (mode=0) events;
      // wait_key (10) returns 1 when interrupted by skip/key (0x67de37), 0 otherwise.
      await this.renderObjects();
      const ev = events.get(key);
      if (ev && ev.mode === 0) {
        const rem = Math.ceil(ev.endAt - performance.now());
        let skipped = 0;
        if (rem > 0) {
          skipped = this.skipping ? (op === 10 ? 1 : 0) : await this.delay(rem, op === 10);
        }
        events.delete(key);
        clearDomAnim();
        return op === 10 ? Number(Boolean(skipped)) : 0;
      }
      return 0;
    }
    if (op === 5) {
      // intevent.check (0x5590e0)
      const ev = events.get(key);
      if (!ev) return 0;
      if (!ev.anchored && backStage) return Number(ev.mode !== 0 || ev.duration + ev.delay > 0);
      if (ev.mode === 0 && performance.now() >= ev.endAt) {
        events.delete(key);
        clearDomAnim();
        return 0;
      }
      return 1;
    }
    return undefined;
  }

  async dispose(): Promise<void> {
    if (this.controller.signal.aborted) return;
    this.flushReadFlags();
    this.persistPlayTime();
    this.controller.abort();
    for (const active of this.pcmEvents.values()) active.cancel();
    this.pcmEvents.clear();
    this.frameActions.clear();
    this.frameActionCounters.clear();
    this.pendingButtonCalls.length = 0;
    this.movies.close();
    this.saveStore?.close();
    this.display.dispose();
    for (const key of [
      'phase',
      'audioState',
      'voice',
      'voiceDuration',
      'page',
      'background',
      'bgm',
      'sprite',
    ])
      delete this.root.dataset[key];
    await this.audio.dispose();
  }

  private async waitObjectMovie(movie: SiglusOmvPlayback, skippable: boolean): Promise<number> {
    await this.renderObjects();
    while (movie.playing) {
      if (await this.delay(16, skippable)) {
        movie.pause();
        return 1;
      }
    }
    return 0;
  }
}
