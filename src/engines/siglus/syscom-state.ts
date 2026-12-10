import type {ByteSource} from '../../core/source.js';
import type {SiglusAudioKind} from './audio.js';

/** Native 1.1.141.3 0x55d587..0x55d629: 3=bit(1), 4=bit2(2), 5=bit4(4), 6=bit16(16), 7=bit8(8). */
export const INTLIST_BIT_WIDTH: Readonly<Record<number, number>> = {3: 1, 4: 2, 5: 4, 6: 16, 7: 8};

export interface SiglusAuditObserver {
  commands: Set<string>;
  properties: Set<string>;
  gameexe: Set<string>;
}

export interface WipeRange {
  startOrder: number;
  endOrder: number;
  startLayer: number;
  endLayer: number;
}

export const fadeTimes = [
  250, 100, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000,
  14000, 16000, 18000, 20000,
];

export const spriteActor = (name: string): string => name.replace(/^bs\d_/i, '').slice(0, 2);

export const isEmptyStageSlot = (name: string): boolean =>
  !name || name.startsWith('none') || name === 'nothing' || name.startsWith('nothing');

export const systemFlags = new Set([6, 7, 133, 134]);

export const syscomMenuFirstMember = {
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

export type SyscomMenu = keyof typeof syscomMenuFirstMember | 'CONFIG';
export type SyscomMenuFlags = readonly [exists: boolean, enabled: boolean];
export type SyscomMenus = Partial<Record<SyscomMenu, SyscomMenuFlags>>;

/** In 1.1.102.1, members 30/31 set the flag read by the script diagnostics panel at 0x573b42. */
export const scriptFlags = new Set([30, 31, 12, 13, 32, 33, 48, 51, 54, 55]);

export const messageFrameWatchers = [
  {flag: 1010, slot: 2, command: '$msg_btn_watch01'},
  {flag: 1011, slot: 3, command: '$msg_btn_watch02'},
] as const;

/** syscom's set, reset, and get opcodes for each configured volume. */
export const soundLevels: ReadonlyArray<[SiglusAudioKind | 'ALL' | 'MOV', number, number, number]> =
  [
    ['ALL', 39, 40, 41],
    ['BGM', 21, 24, 25],
    ['KOE', 26, 27, 28],
    ['PCM', 29, 30, 31],
    ['SE', 32, 33, 34],
    ['MOV', 263, 264, 265],
  ];

export const soundSwitches: ReadonlyArray<
  [SiglusAudioKind | 'ALL' | 'MOV', number, number, number]
> = [
  ['ALL', 60, 101, 61],
  ['BGM', 35, 102, 42],
  ['KOE', 36, 103, 43],
  ['PCM', 37, 104, 44],
  ['SE', 38, 105, 45],
  ['MOV', 266, 267, 268],
];

export const systemOptions = [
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

export type SystemOption = (typeof systemOptions)[number][0];

export const playbackLimits = {
  // 1.1.141.3 syscom 0x569f60 clamps: case 46 [0..100], case 51 [0..500], case 54 [0..5000], case 94 [0..255].
  messageSpeed: 100,
  autoCharacterWait: 500,
  autoMinimumWait: 5000,
  voiceDuckLevel: 255,
} as const;

export const playbackSwitches = ['messageNowait', 'voiceDuckEnabled'] as const;

export type PlaybackSettings = Record<keyof typeof playbackLimits, number> &
  Record<(typeof playbackSwitches)[number], boolean>;

/** 1.1.141.3 0x54d970 (screen): direct screen effect props alias screen.effect[0] ([screen+0x144]). */
export const SCREEN_PROP_TO_EFFECT: Record<number, number> = {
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

/** 1.1.141.3 0x54d970 (screen): direct screen intEvent channels alias screen.effect[0] channels 14..27. */
export const SCREEN_EVENT_TO_EFFECT: Record<number, number> = {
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

export interface ScriptFontOverride {
  name?: string;
  bold?: number;
  shadow?: number;
}

export const filterCommands = [
  [82, 83, 84],
  [85, 88, 91],
  [86, 89, 92],
  [87, 90, 93],
] as const;

/**
 * Native vector resize counts are unsigned size_t in the resize callees:
 * negative script counts wrap huge and take the grow path into length_error
 * (0x562399 / 0x56297b / 0x5627dd). Throw before mutating (Pillar2 #88/#89/#91).
 */
export function siglusResizeCount(value: number, max: number, what: string): number {
  const size = value | 0;
  if (size < 0 || size > max) throw new Error(`Siglus vector too long: ${what} resize ${size}`);
  return size;
}

/** C "%0<width>d" formatting (zero-padded to width, sign counts) for native 0x68d160 / 0x637d10. */
export function formatNumberedStem(value: number, width = 4): string {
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

/**
 * sscanf %d prefix grammar (sign, digit prefix, int32 wrap); fallback when no
 * digits. Native 1.1.141.3 leaf 0x6be110 skips only the ASCII whitespace set
 * handed to 0x6bd7c0 (' ', \t, \n, \v, \f, \r) and accumulates with 32-bit
 * wrap (imul at 0x6be262), so a JS `\s` (which also matches NBSP/BOM/etc.)
 * would accept inputs the native %d rejects and then retain the preset.
 */
export function configIntPrefix(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  let i = 0;
  while (i < raw.length && ' \t\n\v\f\r'.includes(raw[i]!)) i++;
  let sign = 1;
  if (raw[i] === '+') i++;
  else if (raw[i] === '-') {
    sign = -1;
    i++;
  }
  let value = 0;
  let digits = 0;
  while (i < raw.length) {
    const digit = raw.charCodeAt(i) - 0x30;
    if (digit < 0 || digit > 9) break;
    value = (Math.imul(value, 10) + digit) | 0;
    digits++;
    i++;
  }
  if (!digits) return fallback;
  return Math.imul(value, sign);
}

/** Native 1.1.141.3 0x56c7fd / 0x56c823: CONFIG.KOE_MODE default (clamped to {0, 1, 2}, else 0). */
export function resolveSiglusKoeModeDefault(
  config: ReadonlyMap<string, string> | undefined,
): number {
  const mode = configIntPrefix(config?.get('CONFIG.KOE_MODE'), 0);
  return mode === 0 || mode === 1 || mode === 2 ? mode : 0;
}

export function siglusInitDefaults(config: ReadonlyMap<string, string>) {
  // Native loader defaults (initializer 0x6957c8-0x695844) and %d reads:
  // FONT.SHADOW unsigned range 0..3 else preset 2 (0x69b182 ja), FUTOKU
  // setne, WINDOW_MODE ==1, MESSAGE_SPEED raw store preset 20 (0x69b254),
  // NOWAIT byte preset 0 setne, BGMFADE_VOLUME preset 192 validated to
  // unsigned 0..255 (store at 0x69afdc only after validator 0x6a2b40,
  // cmp 0xff/ja at 0x6a2b82, called at 0x69afc0; failure retains preset),
  // ONOFF byte preset 1 setne, auto waits 70/300 ([+0xf840/+0xf844]).
  const shadowValue = configIntPrefix(config.get('CONFIG.FONT.SHADOW'), 2);
  const bgmFadeVolume = configIntPrefix(config.get('CONFIG.BGMFADE_VOLUME'), 192);
  return {
    fontBold: configIntPrefix(config.get('CONFIG.FONT.FUTOKU'), 0) !== 0,
    fontShadow: shadowValue >= 0 && shadowValue <= 3 ? shadowValue : 2,
    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1,
    playbackDefaults: {
      messageSpeed: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 20),
      messageNowait: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF'), 0) !== 0,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: bgmFadeVolume >= 0 && bgmFadeVolume <= 255 ? bgmFadeVolume : 192,
      voiceDuckEnabled: configIntPrefix(config.get('CONFIG.BGMFADE_ONOFF'), 1) !== 0,
    },
  };
}

export function parseSelectIniEntry(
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
    const lower = preferredDir.toLowerCase();
    const exact = rows.find((row) => row.appendDir.toLowerCase() === lower);
    if (exact) return exact;
  }
  return rows[0];
}

/**
 * Native 1.1.141.3 Gameexe (preset words 0x101 at 0x695023..0x695098, stores
 * at 0x69b61d..0x69b782) & runtime defaults (0x66b460): each SYSCOMMENU field
 * is a %d (leaf 0x6be110) reduced with setne (cmp 0 / setne at e.g.
 * 0x69b616/0x69b623 for READ_SKIP), so '2', '01' and '-1' enable while a
 * digit prefix wrapping to int32 0 disables; `Number()` diverges on all of
 * those ('0x10' -> 16, '4294967296' -> nonzero, '0abc' -> NaN).
 */
export function readSyscomMenuFlags(
  menus: SyscomMenus,
  config: ReadonlyMap<string, string> | undefined,
  menu: SyscomMenu,
): SyscomMenuFlags {
  if (menus[menu]) return menus[menu]!;
  const [exists = '1', enabled = '1'] = config?.get(`SYSCOMMENU.${menu}`)?.split(',') ?? [];
  return (menus[menu] = [configIntPrefix(exists, 1) !== 0, configIntPrefix(enabled, 1) !== 0]);
}

/** Native 1.1.141.3 0x66b8d0: MSG_BACK requires exist (+0xe), enable (+0xf), backlog > 0, and !scriptMsgBackDisabled. */
export function isSyscomMsgBackAvailable(
  flags: SyscomMenuFlags,
  scriptMsgBackDisabled: boolean,
  backlogLength: number,
): boolean {
  return flags[0] && flags[1] && !scriptMsgBackDisabled && backlogLength > 0;
}

/** Native 1.1.141.3 0x66bad0: SAVE requires exist (+0x10), enable (+0x11), and an active save checkpoint. */
export function isSyscomSaveAvailable(flags: SyscomMenuFlags, hasSavePoint: boolean): boolean {
  return flags[0] && flags[1] && hasSavePoint;
}

/** Native 1.1.141.3 0x66bc50: LOAD requires exist (+0x12) and enable (+0x13) independently of save slots. */
export function isSyscomLoadAvailable(flags: SyscomMenuFlags): boolean {
  return flags[0] && flags[1];
}

/** Native 1.1.141.3 HIDE_MWND requires exist, enable, and !scriptHideMwndDisabled. */
export function isSyscomHideMwndAvailable(
  flags: SyscomMenuFlags,
  scriptHideMwndDisabled: boolean,
): boolean {
  return flags[0] && flags[1] && !scriptHideMwndDisabled;
}

/** Native 1.1.141.3 0x66c970: RETURN_SEL requires exist (+0x14), enable (+0x15), and a selection checkpoint. */
export function isSyscomReturnSelAvailable(
  flags: SyscomMenuFlags,
  selectionCount: number,
): boolean {
  return flags[0] && flags[1] && selectionCount > 0;
}

/** Native 1.1.141.3 READ_SKIP requires exist, enable, and (read page || skipUnreadOverride || SKIP_UNREAD_MESSAGE_ONOFF). */
export function isSyscomReadSkipAvailable(
  flags: SyscomMenuFlags,
  pageAlreadyRead: boolean,
  skipUnreadOverride: boolean,
  skipUnreadOption: boolean,
): boolean {
  return flags[0] && flags[1] && (pageAlreadyRead || skipUnreadOverride || skipUnreadOption);
}
