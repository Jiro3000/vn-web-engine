export type NameAlign = 0 | 1 | 2;

export interface ButtonActionState {
  cutOffset: number;
  dx: number;
  dy: number;
  alpha: number;
  bright: number;
  dark: number;
}

export interface ButtonActionSet {
  normal: ButtonActionState;
  hit: ButtonActionState;
  push: ButtonActionState;
  disable: ButtonActionState;
  select: ButtonActionState;
}

export interface ButtonSeSet {
  hit: number;
  push: number;
  decide: number;
}

export interface MwndColors {
  mojiColor: number;
  shadowColor: number;
  fuchiColor: number;
  nameMojiColor: number;
  nameShadowColor: number;
  nameFuchiColor: number;
}

export interface MwndAnimation {
  type: number;
  time: number;
}

export interface MwndLayout {
  index: number;
  novelMode: boolean;
  extendType: number;
  windowPos: [number, number];
  windowSize: [number, number];
  textX: number;
  textY: number;
  textWidth: number;
  textHeight: number;
  vertical: boolean;
  columns: number;
  rows: number;
  mojiSize: number;
  mojiSpace: [number, number];
  rubySize: number;
  rubySpace: number;
  wakuNo: number;
  nameWakuNo: number;
  nameDispMode: number;
  nameNewline: boolean;
  nameBracket: boolean;
  nameExtendType: number;
  nameAlign: NameAlign;
  nameWindowPos: [number, number];
  nameWindowSize: [number, number];
  nameMessageMargin: [number, number, number, number];
  nameAnchorX: number;
  nameAnchorY: number;
  nameMojiSize: number;
  nameMojiSpace: [number, number];
  nameMojiCnt: number;
  faceHideName: boolean;
  msgBackInsertNl: boolean;
  talkMargin: [number, number, number, number];
  overflowCheckSize: number;
}

export interface WakuConfig {
  index: number;
  filterFile?: string;
  wakuFile?: string;
  filterConfigColor: boolean;
  filterConfigTr: boolean;
  /** WAKU.nnn.EXTEND_TYPE raw %d (loader store 0x6a12fa, preset 0 at 0x696b82). */
  extendType: number;
  /** WAKU.nnn.FILTER_MARGIN quad (loader stores 0x6a13e1, preset [0,0,0,0] at 0x696f7f). */
  filterMargin: readonly number[];
  /** WAKU.nnn.FILTER_COLOR written quad, each component byte-truncated by
   * the loader pack (0x6a1433..0x6a146a); preset dword 0x800000ff
   * (0x696f6f) decodes ARGB as written quad [0,0,255,128]. */
  filterColor: readonly number[];
  facePos: [number, number];
  /** Per-slot face offsets from `FACE.nnn.POS` (native parser 0x6a1e34, 16 slots, default (0,0)). */
  facePosList: readonly (readonly [number, number])[];
  iconNo: number;
  pageIconNo: number;
  iconPosType: number;
  iconPos: [anchor: number, x: number, y: number];
}

export interface IconConfig {
  index: number;
  file?: string;
  speed: number;
  count: number;
}

export interface ObjectPlacement {
  originX: number;
  originY: number;
  placedX: number;
  placedY: number;
  pivotX: number;
  pivotY: number;
}

export interface ObjectColorProps {
  bright?: number;
  dark?: number;
  mono?: number;
  reverse?: number;
  colorR?: number;
  colorG?: number;
  colorB?: number;
  colorRate?: number;
  addR?: number;
  addG?: number;
  addB?: number;
}

export function parseNumbers(
  config: ReadonlyMap<string, string>,
  key: string,
  defaults: readonly number[],
): number[] {
  const raw = config.get(key);
  if (raw === undefined) return [...defaults];
  // Native multi-%d formats ("WINDOW_POS = %d , %d" at 0xa77918 etc.) are
  // all-or-nothing: sscanf engine 0x6be460 only reports success at format
  // EOF (0x6be75a); a failed conversion (leaf 0x6be110 no digits) or a
  // literal ',' mismatch (leaf 0x6be000 via 0x6be739) fails the whole parse
  // and the caller stores nothing, retaining every default. Trailing junk
  // after the final %d is ignored.
  const out: number[] = [];
  let i = 0;
  const skipWs = (): void => {
    while (i < raw.length && ' \t\n\v\f\r'.includes(raw[i]!)) i++;
  };
  for (let c = 0; c < defaults.length; c++) {
    skipWs();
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
    if (!digits) return [...defaults];
    out.push(Math.imul(acc, sign));
    if (c < defaults.length - 1) {
      skipWs();
      if (raw[i] !== ',') return [...defaults];
      i++;
    }
  }
  return out;
}

function parseQuoted(config: ReadonlyMap<string, string>, key: string): string | undefined {
  const value = config.get(key)?.split('"')[1];
  return value || undefined;
}

/**
 * Parses Siglus Gameexe `MWND.nnn.*` layout parameters following native
 * `SiglusEngine.exe` (`0x696990`, `0x5d7780`, `0x5d7c20`).
 */
/**
 * Native Gameexe `%d` grammar (sscanf leaf 0x6be110): skip ASCII whitespace,
 * optional +/- sign, then a digit prefix accumulated with 32-bit wrap
 * (`imul` at 0x6be262); trailing junk is ignored. No digits (or missing key)
 * leaves the destination unwritten, so the caller's default is retained.
 * `Number()` diverges on all of these: '38abc' -> NaN, '38.9' -> 38.9,
 * '4294967334' -> 4294967334 instead of wrapped 38.
 */
export function parseNativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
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
  if (!digits) return fallback;
  return Math.imul(acc, sign);
}

/**
 * Wraps a config-key digit run the way the native %d leaf does (imul at
 * 0x6be262): `4294967297` indexes slot 1, `2147483648` goes negative and is
 * rejected by the signed index validator (0x6a2fc0: `js` at 0x6a300e,
 * `jge` vs CNT at 0x6a3012). Callers skip negative results.
 */
function wrapConfigIndex(digits: string): number {
  let value = 0;
  for (let i = 0; i < digits.length; i++)
    value = (Math.imul(value, 10) + (digits.charCodeAt(i) - 0x30)) | 0;
  return value;
}

// Frame and filter queries run in per-frame script callbacks. Avoid
// parsing text layout, face offsets and the icon table on those paths.
export function parseMwndWakus(config: ReadonlyMap<string, string>, index: number) {
  const prefix = `MWND.${String(index).padStart(3, '0')}.`;
  const wakuNo = parseNativeInt(config.get(prefix + 'WAKU_NO'), -1);
  const nameWakuNo = parseNativeInt(config.get(prefix + 'NAME_WAKU_NO'), -1);
  return {wakuNo, nameWakuNo};
}

export function parseMwndLayout(config: ReadonlyMap<string, string>, index: number): MwndLayout {
  const prefix = `MWND.${String(index).padStart(3, '0')}.`;
  // 1.1.141.3 0x6a1f20 lines 2174-2287: NOVEL_MODE, NAME_WINDOW_SIZE, TALK_MARGIN,
  // OVERFLOW_CHECK_SIZE, MSG_BACK_INSERT_NL, FACE_HIDE_NAME.
  const novelMode = parseNativeInt(config.get(prefix + 'NOVEL_MODE'), 0) !== 0;
  const extendType = parseNativeInt(config.get(prefix + 'EXTEND_TYPE'), 0) | 0;
  const [screenW, screenH] = parseNumbers(config, 'SCREEN_SIZE', [1920, 1080]) as [number, number];
  const [wx, wy] = parseNumbers(config, prefix + 'WINDOW_POS', [7, 727]) as [number, number];
  const defaultWindowSize: [number, number] =
    extendType === 1 ? [Math.max(0, screenW - wx), Math.max(0, screenH - wy)] : [1906, 353];
  const [ww, wh] = parseNumbers(config, prefix + 'WINDOW_SIZE', defaultWindowSize) as [
    number,
    number,
  ];
  const mojiSize = parseNativeInt(config.get(prefix + 'MOJI_SIZE'), 38);
  const margin = parseNumbers(
    config,
    prefix + 'MESSAGE_MARGIN',
    index === 0 ? [32, 32, 0, 0] : [0, 0, 0, 0],
  );
  const defaultMsgPos: [number, number] = extendType === 1 ? [0, 0] : [362, 124];
  const [msgX, msgY] = parseNumbers(config, prefix + 'MESSAGE_POS', defaultMsgPos) as [
    number,
    number,
  ];
  const [columns, rows] = parseNumbers(config, prefix + 'MOJI_CNT', [32, 3]) as [number, number];
  const [spacing, lineSpace] = parseNumbers(config, prefix + 'MOJI_SPACE', [0, 18]) as [
    number,
    number,
  ];
  // Anemoi 1.1.141.3 tests EXTEND_TYPE at 0x5e83a4. Fixed windows
  // read MESSAGE_POS (+0x148/+0x14c at 0x5e841d), extending windows
  // use MESSAGE_MARGIN (+0x150 at 0x5e856a) instead.
  const textX = extendType === 0 ? msgX : margin[0]!;
  const textY = extendType === 0 ? msgY : margin[1]!;
  // 1.1.141.3 uses mode 1 for vertical flow (0x5df63b, 0x5df83c).
  const vertical = parseNativeInt(config.get('TATEYOKO_MODE'), 0) === 1;
  const inlineSize = columns * (mojiSize + spacing);
  const blockSize = rows * (mojiSize + lineSpace);
  const textWidth = vertical ? blockSize : inlineSize;
  const textHeight = vertical ? inlineSize : blockSize;

  const {wakuNo, nameWakuNo} = parseMwndWakus(config, index);
  const nameDispMode = parseNativeInt(config.get(prefix + 'NAME_DISP_MODE'), 0) | 0;
  const nameNewline = parseNativeInt(config.get(prefix + 'NAME_NEWLINE'), 0) !== 0;
  const nameBracket = parseNativeInt(config.get(prefix + 'NAME_BRACKET'), 0) !== 0;

  const nameExtendType = parseNativeInt(config.get(prefix + 'NAME_EXTEND_TYPE'), 0) | 0;
  const rawAlign = parseNativeInt(config.get(prefix + 'NAME_WINDOW_ALIGN'), 0) | 0;
  const nameAlign: NameAlign = rawAlign === 1 || rawAlign === 2 ? rawAlign : 0;
  const hasNameWindowPos = config.has(prefix + 'NAME_WINDOW_POS');
  const [nameWinX, nameWinY] = parseNumbers(config, prefix + 'NAME_WINDOW_POS', [0, 0]) as [
    number,
    number,
  ];
  const [nameMsgX, nameMsgY] = parseNumbers(
    config,
    prefix + 'NAME_MESSAGE_POS',
    hasNameWindowPos ? [0, 0] : [msgX, msgY - mojiSize],
  ) as [number, number];
  const [nameRepX, nameRepY] = parseNumbers(config, prefix + 'NAME_MESSAGE_POS_REP', [0, 0]) as [
    number,
    number,
  ];
  const nameMargin = parseNumbers(
    config,
    prefix + 'NAME_MESSAGE_MARGIN',
    [0, 0, 0, 0],
  ) as MwndLayout['nameMessageMargin'];
  const nameMojiSize = parseNativeInt(config.get(prefix + 'NAME_MOJI_SIZE'), 36);
  const nameMojiSpace = parseNumbers(config, prefix + 'NAME_MOJI_SPACE', [0, 0]) as [
    number,
    number,
  ];
  const nameMojiCnt = parseNativeInt(config.get(prefix + 'NAME_MOJI_CNT'), 0);

  // anemoi 1.1.141.3 0x5e8733..0x5e899f:
  // Name window origin relative to MWND WINDOW_POS is NAME_WINDOW_POS + NAME_MESSAGE_POS_REP.
  // For NAME_EXTEND_TYPE == 0: align 0 adds NAME_MESSAGE_POS.x, align 1 adds 0,
  // align 2 subtracts NAME_MESSAGE_POS.x; Y adds NAME_MESSAGE_POS.y.
  // For NAME_EXTEND_TYPE != 0: align 0 adds NAME_MESSAGE_MARGIN.left, align 1 adds 0,
  // align 2 subtracts NAME_MESSAGE_MARGIN.right; Y adds NAME_MESSAGE_MARGIN.top.
  const originX = nameWinX + nameRepX;
  const originY = nameWinY + nameRepY;
  let nameAnchorX: number;
  let nameAnchorY: number;
  if (nameExtendType === 0) {
    nameAnchorX =
      nameAlign === 0 ? originX + nameMsgX : nameAlign === 2 ? originX - nameMsgX : originX;
    nameAnchorY = originY + nameMsgY;
  } else {
    nameAnchorX =
      nameAlign === 0
        ? originX + nameMargin[0]!
        : nameAlign === 2
          ? originX - nameMargin[2]!
          : originX;
    nameAnchorY = originY + nameMargin[1]!;
  }

  const nameWindowSize = parseNumbers(config, prefix + 'NAME_WINDOW_SIZE', [0, 0]) as [
    number,
    number,
  ];
  const faceHideName = parseNativeInt(config.get(prefix + 'FACE_HIDE_NAME'), 0) !== 0;
  const msgBackInsertNlRaw = config.get(prefix + 'MSG_BACK_INSERT_NL');
  const msgBackInsertNl =
    msgBackInsertNlRaw === undefined ? true : parseNativeInt(msgBackInsertNlRaw, 0) !== 0;
  const talkMargin = parseNumbers(config, prefix + 'TALK_MARGIN', [0, 0, 0, 0]) as [
    number,
    number,
    number,
    number,
  ];
  const overflowCheckSize = parseNativeInt(config.get(prefix + 'OVERFLOW_CHECK_SIZE'), 0) | 0;

  return {
    index,
    novelMode,
    extendType,
    windowPos: [wx, wy],
    windowSize: [ww, wh],
    textX,
    textY,
    textWidth,
    textHeight,
    vertical,
    columns,
    rows,
    mojiSize,
    mojiSpace: [spacing, lineSpace],
    rubySize: parseNativeInt(config.get(prefix + 'RUBY_SIZE'), 13),
    rubySpace: parseNativeInt(config.get(prefix + 'RUBY_SPACE'), 2),
    wakuNo,
    nameWakuNo,
    nameDispMode,
    nameNewline,
    nameBracket,
    nameExtendType,
    nameAlign,
    nameWindowPos: [nameWinX, nameWinY],
    nameWindowSize,
    nameMessageMargin: nameMargin,
    nameAnchorX,
    nameAnchorY,
    nameMojiSize,
    nameMojiSpace,
    nameMojiCnt,
    faceHideName,
    msgBackInsertNl,
    talkMargin,
    overflowCheckSize,
  };
}

/**
 * Computes the left X coordinate for a rendered speaker name of width `textWidth`,
 * matching native anemoi 1.1.141.3 `0x5f0249..0x5f03b5`.
 */
export function computeAlignedNameLeft(
  anchorX: number,
  align: NameAlign,
  textWidth: number,
): number {
  if (align === 1) return anchorX - Math.trunc(textWidth / 2);
  if (align === 2) return anchorX - textWidth;
  return anchorX;
}

/**
 * Computes sprite placement with G00 pivot (`centerX`, `centerY`) subtracted,
 * matching standard Siglus sprite/WAKU blitting.
 */
export function computeSpriteOffset(
  posX: number,
  posY: number,
  frame: {x: number; y: number; centerX: number; centerY: number},
): {left: number; top: number} {
  return {
    left: posX + frame.x - frame.centerX,
    top: posY + frame.y - frame.centerY,
  };
}

/**
 * Computes stage-space (left, top) for a `WAKU.nnn.BTN.mmm` element,
 * matching native `C_elm_mwnd_waku::disp_proc` (`0x5e44da..0x5e4563`):
 * anchor 0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right of the MWND rect,
 * followed by G00 pivot `(centerX, centerY)` subtraction.
 */
export function computeWakuButtonOrigin(
  anchor: number,
  windowPos: readonly [number, number],
  windowSize: readonly [number, number],
  posX: number,
  posY: number,
  frame: {x: number; y: number; centerX: number; centerY: number},
): {left: number; top: number} {
  const [wx, wy] = windowPos;
  const [ww, wh] = windowSize;
  const anchorX = anchor === 1 || anchor === 3 ? wx + ww - posX : wx + posX;
  const anchorY = anchor === 2 || anchor === 3 ? wy + wh - posY : wy + posY;
  return computeSpriteOffset(anchorX, anchorY, frame);
}

/**
 * Computes native `C_d3d_sprite` object placement and transform pivot matching
 * `SiglusEngine.exe` `0x6f1865..0x6f1921` and `0x62a170`:
 *   totalCenter = frame.center + object.center + object.centerRep
 *   placedPos   = object.pos + sum(posRep) + frame.xy - frame.center - object.center
 * (`centerRep` adds to both render pos and center, shifting only the scale/rotate pivot.)
 */
export function computeObjectPlacement(
  object: {
    x: number;
    y: number;
    center?: readonly [number, number];
    centerRep?: readonly [number, number];
    positionOffsets?: {x?: readonly number[]; y?: readonly number[]};
  },
  frame?: {x: number; y: number; centerX: number; centerY: number},
): ObjectPlacement {
  const fx = frame?.x ?? 0;
  const fy = frame?.y ?? 0;
  const fcx = frame?.centerX ?? 0;
  const fcy = frame?.centerY ?? 0;
  const ocx = object.center?.[0] ?? 0;
  const ocy = object.center?.[1] ?? 0;
  const rx = object.centerRep?.[0] ?? 0;
  const ry = object.centerRep?.[1] ?? 0;
  const repX = object.positionOffsets?.x?.reduce((sum, v) => sum + v, 0) ?? 0;
  const repY = object.positionOffsets?.y?.reduce((sum, v) => sum + v, 0) ?? 0;
  const originX = fx - fcx - ocx;
  const originY = fy - fcy - ocy;
  return {
    originX,
    originY,
    placedX: object.x + repX + originX,
    placedY: object.y + repY + originY,
    pivotX: fcx + ocx + rx,
    pivotY: fcy + ocy + ry,
  };
}

/**
 * Computes a 20-element SVG `<feColorMatrix type="matrix">` matching Siglus
 * Direct3D pixel color operations (shaders 0xa83fa0/0xa840c0): reverse ->
 * mono (from original) -> bright+ -> dark- -> tint -> add.
 * Returns `undefined` if all color properties are neutral.
 */
export function computeColorMatrix(cp?: ObjectColorProps): string | undefined {
  if (!cp) return undefined;
  const mono = Math.max(0, Math.min(255, cp.mono ?? 0)) / 255;
  const rev = Math.max(0, Math.min(255, cp.reverse ?? 0)) / 255;
  const cRate = Math.max(0, Math.min(255, cp.colorRate ?? 0)) / 255;
  const cR = Math.max(0, Math.min(255, cp.colorR ?? 0)) / 255;
  const cG = Math.max(0, Math.min(255, cp.colorG ?? 0)) / 255;
  const cB = Math.max(0, Math.min(255, cp.colorB ?? 0)) / 255;
  const bright = Math.max(0, Math.min(255, cp.bright ?? 0)) / 255;
  const dark = Math.max(0, Math.min(255, cp.dark ?? 0)) / 255;
  // All eleven color fields clamp to [0, 255] in the native setters
  // (0x558b00..0x558d09: `cmp edx,0xff`/`cmovg` at 0x558cfd for +0x990),
  // including the stage-B adds (`color += g_C2`, HLSL VA 0xa840c0).
  const addR = Math.max(0, Math.min(255, cp.addR ?? 0)) / 255;
  const addG = Math.max(0, Math.min(255, cp.addG ?? 0)) / 255;
  const addB = Math.max(0, Math.min(255, cp.addB ?? 0)) / 255;
  if (!mono && !rev && !cRate && !bright && !dark && !addR && !addG && !addB) return undefined;

  // Native shader composition (1.1.141.3): stage A (0xa83fa0) —
  // reverse lerp toward 1-org by g_C0.y, mono lerp toward dot(g_Mono, org)
  // by g_C0.x (mono from the ORIGINAL color, not the reversed one), then
  // +g_C0.z (bright, additive) and -g_C0.w (dark, subtractive); stage B
  // (0xa840c0) — tint lerp toward g_C1 by g_C1.w, then += g_C2 adds.
  // g_Mono weights are the f32 literals (0.2989, 0.5886, 0.1145).
  const lum = [0.2989, 0.5886, 0.1145];
  const target = [cR, cG, cB];
  const add = [addR, addG, addB];
  const m = [0, 1, 2].map((ch) => {
    const row = [mono * lum[0]!, mono * lum[1]!, mono * lum[2]!];
    row[ch]! += (1 - mono) * (1 - 2 * rev);
    let bias = (1 - mono) * rev + bright - dark;
    const scaled = row.map((v) => v * (1 - cRate));
    bias = bias * (1 - cRate) + cRate * target[ch]! + add[ch]!;
    return [...scaled, bias];
  });
  const fmt = (v: number) => (Math.abs(v) < 1e-5 ? '0' : Number(v.toFixed(4)).toString());
  return [
    `${fmt(m[0]![0]!)} ${fmt(m[0]![1]!)} ${fmt(m[0]![2]!)} 0 ${fmt(m[0]![3]!)}`,
    `${fmt(m[1]![0]!)} ${fmt(m[1]![1]!)} ${fmt(m[1]![2]!)} 0 ${fmt(m[1]![3]!)}`,
    `${fmt(m[2]![0]!)} ${fmt(m[2]![1]!)} ${fmt(m[2]![2]!)} 0 ${fmt(m[2]![3]!)}`,
    '0 0 0 1 0',
  ].join(' ');
}

export function parseWakuFiles(config: ReadonlyMap<string, string>, index: number) {
  const prefix = `WAKU.${String(index).padStart(3, '0')}.`;
  return {
    filterFile: parseQuoted(config, prefix + 'FILTER_FILE'),
    wakuFile: parseQuoted(config, prefix + 'WAKU_FILE'),
  };
}

/**
 * Parses `WAKU.nnn.*` configuration (filter file, waku file, filter config flags, face pos, wait icon).
 */
export function parseWakuConfig(config: ReadonlyMap<string, string>, index: number): WakuConfig {
  const id = String(index).padStart(3, '0');
  const prefix = `WAKU.${id}.`;
  const facePosList: [number, number][] = [];
  for (let slot = 0; slot < 16; slot++) {
    const slotKey = `${prefix}FACE.${String(slot).padStart(3, '0')}.POS`;
    const key =
      slot === 0 && !config.has(slotKey) && config.has('WAKU.000.FACE.000.POS')
        ? 'WAKU.000.FACE.000.POS'
        : slotKey;
    facePosList.push(parseNumbers(config, key, [0, 0]) as [number, number]);
  }
  const [faceX, faceY] = facePosList[0]!;
  const iconNo = parseNativeInt(config.get(prefix + 'ICON_NO'), -1);
  // 1.1.141.3 0x6a1210 lines 2706-2718: PAGE_ICON_NO (+0x24478) & ICON_POS_TYPE (+0x2447c).
  const pageIconNo = parseNativeInt(config.get(prefix + 'PAGE_ICON_NO'), -1);
  const iconPosType = parseNativeInt(config.get(prefix + 'ICON_POS_TYPE'), 0);
  const iconPos = parseNumbers(config, prefix + 'ICON_POS', [0, 0, 0]) as [number, number, number];
  return {
    index,
    ...parseWakuFiles(config, index),
    filterConfigColor: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_COLOR'), 1) !== 0,
    filterConfigTr: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_TR'), 1) !== 0,
    extendType: parseNativeInt(config.get(prefix + 'EXTEND_TYPE'), 0) | 0,
    filterMargin: parseNumbers(config, prefix + 'FILTER_MARGIN', [0, 0, 0, 0]),
    filterColor: parseNumbers(config, prefix + 'FILTER_COLOR', [0, 0, 255, 128]).map(
      (v) => v & 0xff,
    ),
    facePos: [faceX, faceY],
    facePosList,
    iconNo: Number.isFinite(iconNo) ? iconNo | 0 : -1,
    pageIconNo: Number.isFinite(pageIconNo) ? pageIconNo | 0 : -1,
    iconPosType: Number.isFinite(iconPosType) ? iconPosType | 0 : 0,
    iconPos,
  };
}

/**
 * Parses `ICON.nnn.{FILE,SPEED,CNT}` for message-window wait icons.
 */
export function parseIconConfig(config: ReadonlyMap<string, string>, index: number): IconConfig {
  const prefix = `ICON.${String(Math.max(0, index)).padStart(3, '0')}.`;
  const speed = parseNativeInt(config.get(prefix + 'SPEED'), 120);
  const count = parseNativeInt(config.get(prefix + 'CNT'), 1);
  return {
    index,
    file: parseQuoted(config, prefix + 'FILE'),
    speed: Number.isFinite(speed) && speed > 0 ? speed : 120,
    count: Number.isFinite(count) && count > 0 ? count | 0 : 1,
  };
}

/**
 * Returns every unique `WAKU.nnn` index configured in Gameexe.
 */
export function listConfiguredWakuIndices(config: ReadonlyMap<string, string>): number[] {
  const indices = new Set<number>();
  for (const key of config.keys()) {
    const match = /^WAKU\.(\d+)\./.exec(key);
    if (!match) continue;
    const index = wrapConfigIndex(match[1]!);
    if (index >= 0) indices.add(index);
  }
  return [...indices].sort((a, b) => a - b);
}

/**
 * Parses `BUTTON.ACTION.nnn.{NORMAL,HIT,PUSH,DISABLE}` template states.
 * Falls back to legacy sequential cuts (0, 1, 2, 3) when no template is defined.
 */
export function parseButtonActionStates(
  config: ReadonlyMap<string, string>,
  actionIndex?: number,
): ButtonActionSet {
  const parseState = (
    suffix: string,
    defaultCut: number,
    hasTemplate: boolean,
  ): ButtonActionState => {
    const actionPrefix =
      actionIndex !== undefined && actionIndex >= 0
        ? `BUTTON.ACTION.${String(actionIndex).padStart(3, '0')}.`
        : '';
    const key = actionPrefix ? `${actionPrefix}${suffix}` : '';
    // Native loader 0x69dc08..0x69e05d parses each state line independently
    // into the pre-initialized 256-entry table, so HIT/PUSH/SELECT/DISABLE
    // lines are honored even when NORMAL is absent.
    const hasPartialTemplate =
      Boolean(actionPrefix) &&
      (config.has(actionPrefix + 'HIT') ||
        config.has(actionPrefix + 'PUSH') ||
        config.has(actionPrefix + 'DISABLE') ||
        config.has(actionPrefix + 'SELECT'));
    if ((!hasTemplate && !hasPartialTemplate) || !key || !config.has(key)) {
      return {cutOffset: defaultCut, dx: 0, dy: 0, alpha: 255, bright: 0, dark: 0};
    }
    const [cutOffset, dx, dy, alpha, bright, dark] = parseNumbers(config, key, [
      defaultCut,
      0,
      0,
      255,
      0,
      0,
    ]);
    return {
      cutOffset: cutOffset! | 0,
      dx: dx! | 0,
      dy: dy! | 0,
      alpha: Math.max(0, Math.min(255, alpha! | 0)),
      bright: Math.max(0, Math.min(255, bright! | 0)),
      dark: Math.max(0, Math.min(255, dark! | 0)),
    };
  };
  const hasTemplate =
    actionIndex !== undefined &&
    actionIndex >= 0 &&
    config.has(`BUTTON.ACTION.${String(actionIndex).padStart(3, '0')}.NORMAL`);
  const normal = parseState('NORMAL', 0, hasTemplate);
  const selectKey =
    actionIndex !== undefined && actionIndex >= 0
      ? `BUTTON.ACTION.${String(actionIndex).padStart(3, '0')}.SELECT`
      : '';
  const select =
    hasTemplate && selectKey && config.has(selectKey) ? parseState('SELECT', 0, true) : {...normal};
  return {
    normal,
    hit: parseState('HIT', 1, hasTemplate),
    push: parseState('PUSH', 2, hasTemplate),
    disable: parseState('DISABLE', 3, hasTemplate),
    select,
  };
}

/**
 * Resolves `BUTTON.SE.nnn.{HIT,PUSH,DECIDE}` sound-effect indices into `SE.mmm` slots.
 * Returns `-1` for silent events. If the config defines no `BUTTON.SE.*` table at all
 * (minimal legacy fixture), falls back to treating `seIndex` directly as the decide SE.
 */
export function parseButtonSe(config: ReadonlyMap<string, string>, seIndex?: number): ButtonSeSet {
  if (seIndex === undefined || !Number.isFinite(seIndex) || seIndex < 0) {
    return {hit: -1, push: -1, decide: -1};
  }
  const index = seIndex | 0;
  const prefix = `BUTTON.SE.${String(index).padStart(3, '0')}.`;
  const hasEntry =
    config.has(prefix + 'HIT') || config.has(prefix + 'PUSH') || config.has(prefix + 'DECIDE');
  const hasTable = hasEntry || config.has('BUTTON.SE.CNT');
  if (!hasTable) {
    let anyButtonSe = false;
    for (const key of config.keys()) {
      if (key.startsWith('BUTTON.SE.')) {
        anyButtonSe = true;
        break;
      }
    }
    if (!anyButtonSe) return {hit: -1, push: -1, decide: index};
  }
  const read = (suffix: string): number => parseNativeInt(config.get(prefix + suffix), -1);
  return {
    hit: read('HIT'),
    push: read('PUSH'),
    decide: read('DECIDE'),
  };
}

type ObjectEntries = readonly (readonly [string, string])[];
interface ObjectFlags {
  readonly noUse: ReadonlySet<number>;
  readonly noSave: ReadonlySet<number>;
  readonly spaceHide: ReadonlySet<number>;
}

// Only cache the original declaration stream. Callers may edit plain Maps.
const objectFlags = new WeakMap<ObjectEntries, ObjectFlags>();

/**
 * Anemoi 0x696b00 presets 256 slots and USE/SAVE/SPACE_HIDE = 1/1/0.
 * The scalar and range loaders share the same bytes at +0x22420..22.
 * Both range endpoints must pass 0x6a2fc0 before the inclusive loops at
 * 0x69e640, 0x69e6a7 and 0x69e710 can write any slot.
 */
export function parseObjectFlags(
  config: ReadonlyMap<string, string> & {readonly objectEntries?: ObjectEntries},
): ObjectFlags {
  const entries = config.objectEntries;
  const cached = entries && objectFlags.get(entries);
  if (cached) return cached;

  const flags = {noUse: new Set<number>(), noSave: new Set<number>(), spaceHide: new Set<number>()};
  let count = 256;
  for (const [key, raw] of entries ?? config) {
    if (!key.startsWith('OBJECT.')) continue;
    const value = parseNativeInt(raw, NaN);
    if (Number.isNaN(value)) continue;
    if (key === 'OBJECT.CNT') {
      if (value >= 0 && value <= 1024) count = value;
      continue;
    }
    const match = /^OBJECT\.([+-]?\d+)(?:\s*-\s*([+-]?\d+))?\.(USE|SAVE|SPACE_HIDE)$/.exec(key);
    if (!match) continue;
    const first = parseNativeInt(match[1], -1);
    const last = parseNativeInt(match[2], first);
    if (first < 0 || last < first || last >= count) continue;
    const field = match[3];
    const ids = field === 'USE' ? flags.noUse : field === 'SAVE' ? flags.noSave : flags.spaceHide;
    const active = field === 'SPACE_HIDE' ? value !== 0 : value === 0;
    for (let id = first; id <= last; id++) {
      if (active) ids.add(id);
      else ids.delete(id);
    }
  }
  if (entries) objectFlags.set(entries, flags);
  return flags;
}

export function parseSpaceHideObjectIds(config: ReadonlyMap<string, string>): ReadonlySet<number> {
  return parseObjectFlags(config).spaceHide;
}

export function parseNoSaveObjectIds(config: ReadonlyMap<string, string>): ReadonlySet<number> {
  return parseObjectFlags(config).noSave;
}

/**
 * Resolves dialogue and separate-name palette indices. anemoi 1.1.141.3
 * 0x5efc0d..0x5efc44 (disc-119) falls back from NAME_*_COLOR directly to
 * the global MWND palette. Returns -1 when unset.
 */
export function parseMwndColors(
  config: ReadonlyMap<string, string>,
  mwndIndex: number,
): MwndColors {
  const prefix = `MWND.${String(Math.max(0, mwndIndex)).padStart(3, '0')}.`;
  const readInt = (key: string): number => parseNativeInt(config.get(key), -1);
  const read = (suffix: string): number => {
    const perWin = readInt(prefix + suffix);
    return perWin >= 0 ? perWin : readInt('MWND.' + suffix);
  };
  const mojiColor = read('MOJI_COLOR');
  const shadowColor = read('SHADOW_COLOR');
  const fuchiColor = read('FUCHI_COLOR');
  const readName = (nameKey: string, suffix: string): number => {
    const v = readInt(prefix + nameKey);
    return v >= 0 ? v : readInt('MWND.' + suffix);
  };
  return {
    mojiColor,
    shadowColor,
    fuchiColor,
    nameMojiColor: readName('NAME_MOJI_COLOR', 'MOJI_COLOR'),
    nameShadowColor: readName('NAME_SHADOW_COLOR', 'SHADOW_COLOR'),
    nameFuchiColor: readName('NAME_FUCHI_COLOR', 'FUCHI_COLOR'),
  };
}

/**
 * Parses `MWND.DEFAULT_MWND_NO` and `MWND.DEFAULT_SEL_MWND_NO` (`1.1.141.3 0x69d250`).
 */
export function parseDefaultMwndNo(config: ReadonlyMap<string, string>): number {
  const n = parseNativeInt(config.get('MWND.DEFAULT_MWND_NO'), 0);
  return Number.isFinite(n) && n >= 0 ? n | 0 : 0;
}

export function parseDefaultSelMwndNo(config: ReadonlyMap<string, string>): number {
  const n = parseNativeInt(config.get('MWND.DEFAULT_SEL_MWND_NO'), 0);
  return Number.isFinite(n) && n >= 0 ? n | 0 : 0;
}

/**
 * Parses `LOAD.WIPE = type, time` (`1.1.141.3 0x699d00` line 3422).
 */
export function parseLoadWipeConfig(config: ReadonlyMap<string, string>): {
  type: number;
  time: number;
} {
  const [type, time] = parseNumbers(config, 'LOAD.WIPE', [0, 0]);
  return {type: Math.max(0, type! | 0), time: Math.max(0, time! | 0)};
}

/**
 * Parses `CHRKOE.NOT_LOOK_NAME_STR` (`1.1.141.3 0x699d00`, default "？？？").
 */
export function parseChrkoeNotLookName(config: ReadonlyMap<string, string>): string {
  return parseQuoted(config, 'CHRKOE.NOT_LOOK_NAME_STR') ?? '？？？';
}

export interface SiglusLayerOrders {
  mwndOrder: number;
  msgbkOrder: number;
  excallOrder: number;
  filterLayerRep: number;
  wakuLayerRep: number;
  faceLayerRep: number;
  shadowLayerRep: number;
  fuchiLayerRep: number;
  mojiLayerRep: number;
}

/**
 * Parses native stage/overlay order & MWND sub-layer rep offsets (`1.1.141.3 0x69d250`).
 */
export function parseLayerOrders(config: ReadonlyMap<string, string>): SiglusLayerOrders {
  const num = (key: string, fallback: number): number => parseNativeInt(config.get(key), fallback);
  return {
    mwndOrder: num('MWND.ORDER', 200),
    msgbkOrder: num('MSGBK.ORDER', 90),
    excallOrder: num('EXCALL.ORDER', 100),
    filterLayerRep: num('MWND.FILTER_LAYER_REP', 0),
    wakuLayerRep: num('MWND.WAKU_LAYER_REP', 10),
    faceLayerRep: num('MWND.FACE_LAYER_REP', 20),
    shadowLayerRep: num('MWND.SHADOW_LAYER_REP', 30),
    fuchiLayerRep: num('MWND.FUCHI_LAYER_REP', 40),
    mojiLayerRep: num('MWND.MOJI_LAYER_REP', 50),
  };
}

export interface EmojiSpec {
  readonly index: number;
  readonly file: string;
  readonly size: number;
}

/**
 * Parses `EMOJI.nnn = "file", size` (`1.1.141.3 0x69d250`).
 */
export function parseEmojiTable(
  config: ReadonlyMap<string, string>,
): ReadonlyMap<number, EmojiSpec> {
  const table = new Map<number, EmojiSpec>();
  // Native EMOJI.CNT (format at 0xa76b9c) is preset to 16 (init store
  // 0x696556) and validated to [0, 256] by 0x6a2d80 at 0x69d93c; a failed
  // validation (or a missing/malformed key) retains the preset 16, it does
  // not zero the count. The index validator 0x6a2fc0 at 0x69d99f requires
  // signed 0 <= idx < CNT (js at 0x6a300e, jge at 0x6a3010).
  const parsedCount = parseNativeInt(config.get('EMOJI.CNT'), 16) | 0;
  const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 16;
  for (const [key, value] of config) {
    const match = /^EMOJI\.(\d+)$/.exec(key);
    if (!match) continue;
    const index = wrapConfigIndex(match[1]!);
    if (index < 0 || index >= count) continue;
    // Entry format '#EMOJI . %d = %s , %d' (0xa76b70): the store at
    // 0x69d9c8/0x69d9e3 is gated on the full sscanf success (test al,al at
    // 0x69d98b), so a missing/non-numeric size drops the whole entry.
    const openQuote = value.indexOf('"');
    const closeQuote = openQuote >= 0 ? value.indexOf('"', openQuote + 1) : -1;
    if (closeQuote < 0) continue;
    const file = value.slice(openQuote + 1, closeQuote).trim();
    const afterQuote = value.slice(closeQuote + 1).trimStart();
    if (!afterQuote.startsWith(',')) continue;
    const size = parseNativeInt(afterQuote.slice(1), NaN);
    if (file && !Number.isNaN(size)) table.set(index, {index, file, size: size | 0});
  }
  return table;
}

/**
 * Resolves `MWND.nnn.{OPEN,CLOSE}_ANIME_{TYPE,TIME}` with optional runtime script overrides.
 */
export function parseMwndAnimation(
  config: ReadonlyMap<string, string>,
  mwndIndex: number,
  kind: 'open' | 'close',
  override?: {type?: number; time?: number},
): MwndAnimation {
  const prefix = `MWND.${String(Math.max(0, mwndIndex)).padStart(3, '0')}.${kind === 'open' ? 'OPEN' : 'CLOSE'}_ANIME_`;
  const configType = parseNativeInt(config.get(prefix + 'TYPE'), 0);
  const configTime = parseNativeInt(config.get(prefix + 'TIME'), 0);
  const type = override?.type ?? (Number.isFinite(configType) ? configType : 0);
  const time = override?.time ?? (Number.isFinite(configTime) ? configTime : 0);
  // 1.1.141.3 config parser stores the raw %d pair gated only on sscanf
  // success (stores at 0x6a2a2a/0x6a2a68/0x6a2aa6/0x6a2ae1, `test al,al` at
  // 0x6a2a16/0x6a2a54/0x6a2a92/0x6a2acd) with no >=0 clamp; animation
  // consumers gate on type/time > 0 themselves.
  return {
    type: type | 0,
    time: time | 0,
  };
}
