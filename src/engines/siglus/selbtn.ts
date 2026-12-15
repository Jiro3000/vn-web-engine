import {parseNativeInt, parseNumbers} from './mwnd.js';
import type {Argument} from './vm.js';

export interface SelbtnItem {
  readonly index: number;
  readonly text: string;
  readonly dispFlag: number;
  readonly colorMode: number;
}

export interface SelbtnCall {
  readonly templateNo: number;
  readonly items: readonly SelbtnItem[];
  readonly captureFlag?: boolean;
  readonly selStartCallScene?: string;
  readonly selStartCallZNo?: number;
  readonly syncType?: number;
}

export interface SelbtnTemplate {
  readonly baseFile: string;
  readonly backFile: string;
  readonly baseX: number;
  readonly baseY: number;
  readonly repX: number;
  readonly repY: number;
  readonly maxYCount: number;
  readonly xRep: number;
  readonly lineWidth: number;
  readonly alignX: number;
  readonly alignY: number;
  readonly fontSize: number;
  readonly textX: number;
  readonly textY: number;
  readonly textAlignX: number;
  readonly textAlignY: number;
  readonly textColor: number;
  readonly textShadowColor: number;
  readonly textFuchiColor: number;
  readonly textHitColor: number;
  readonly textHitShadowColor: number;
  readonly textHitFuchiColor: number;
  readonly btnAction: number;
  readonly openAnime: readonly [type: number, time: number];
  readonly closeAnime: readonly [type: number, time: number];
  readonly decideAnime: readonly [type: number, time: number];
}

export interface SelbtnPlacement {
  readonly item: SelbtnItem;
  readonly x: number;
  readonly y: number;
}

export function selbtnPresentation(dispFlag: number): 'enabled' | 'disabled' | 'hidden' {
  // 1.1.102.1 draws flags 1 and 2 (0x58b520) and only hit-tests flag 1 (0x5882db).
  return dispFlag === 1 ? 'enabled' : dispFlag === 2 ? 'disabled' : 'hidden';
}

/**
 * Native 0x54da44..0x54db18 global.selbtn / selbtn_cancel argument parser.
 * Accepts optional leading int template index, then repeats of (str[, int disp=1[, int color=-1]]).
 */
export function parseSelbtnArgs(args: readonly Argument[], named: readonly number[]): SelbtnCall {
  const positionalCount = args.length - named.length;
  let templateNo = 0;
  let pos = 0;
  if (positionalCount > 0 && typeof args[0] === 'number') {
    // Argstruct int slots are int32 dwords (0x54da44 dispatcher reads [entry+8]
    // raw); truncate like the named-arg reads below instead of keeping doubles.
    templateNo = args[0] | 0;
    pos = 1;
  }
  const items: SelbtnItem[] = [];
  while (pos < positionalCount) {
    const entry = args[pos++];
    if (typeof entry !== 'string') continue;
    let dispFlag = 1;
    let colorMode = -1;
    if (pos < positionalCount && typeof args[pos] === 'number') {
      dispFlag = Number(args[pos++]) | 0;
      if (pos < positionalCount && typeof args[pos] === 'number') {
        colorMode = Number(args[pos++]) | 0;
      }
    }
    items.push({index: items.length, text: entry, dispFlag, colorMode});
  }
  // Native 1.1.141.3 0x54fc20 case 0x4c -> 0x65b990/0x65bc20:
  // named(1)=capture_flag, named(2)=sel_start_call_scn, named(3)=sel_start_call_z_no, named(4)=sync_type
  let captureFlag: boolean | undefined;
  let selStartCallScene: string | undefined;
  let selStartCallZNo: number | undefined;
  let syncType: number | undefined;
  for (let i = 0; i < named.length; i++) {
    const id = named[i]!;
    const value = args[positionalCount + i];
    if (id === 1 && typeof value === 'number') captureFlag = value !== 0;
    else if (id === 2 && typeof value === 'string') selStartCallScene = value;
    else if (id === 3 && typeof value === 'number') selStartCallZNo = value | 0;
    else if (id === 4 && typeof value === 'number') syncType = value | 0;
  }
  return {templateNo, items, captureFlag, selStartCallScene, selStartCallZNo, syncType};
}

function parseSiglusIntPrefix(raw: string | undefined, fallback: number): number {
  // Native %d leaf 0x6be110 skips only the ASCII whitespace charset handed to
  // skip leaf 0x6bd7c0 (' \t\n\v\f\r') — the JS \s class also skips U+00A0 and
  // other Unicode spaces the native scanner would reject as non-digits.
  return parseNativeInt(raw, fallback);
}

export function readSelbtnTemplate(
  config: ReadonlyMap<string, string>,
  templateNo: number,
): SelbtnTemplate {
  // Native 1.1.141.3: presets in C_tnm_gameexe_ini ctor (0x6989a0) & init_default (0x69783f..0x697994);
  // Gameexe parser (0x69ec05..0x69f288) uses %d prefix integer grammar.
  const prefix = `SELBTN.${String(Math.max(0, templateNo | 0)).padStart(3, '0')}.`;
  // Native formats are "%d , %d" (e.g. BASE_POS at 0xa77588) scanned by the
  // 0x6be460 engine; the store is gated on its boolean success (`test al,al`
  // at 0x69ed4d), so a missing comma or failed second %d retains BOTH
  // defaults instead of applying the first value alone (parseNumbers).
  const pair = (key: string, fallback: [number, number]): [number, number] =>
    parseNumbers(config, prefix + key, fallback) as [number, number];
  const intOpt = (key: string, fallback: number): number =>
    parseSiglusIntPrefix(config.get(prefix + key), fallback);
  const baseFile = config.get(prefix + 'BASE_FILE')?.split('"')[1] ?? '';
  const backFileRaw = config.get(prefix + 'BACK_FILE');
  const backFile = backFileRaw?.split('"')[1] ?? backFileRaw?.trim() ?? '';
  const [baseX, baseY] = pair('BASE_POS', [0, 0]);
  const [repX, repY] = pair('REP_POS', [0, 0]);
  const [alignX, alignY] = pair('ALIGN', [0, 0]);
  const [textX, textY] = pair('MOJI_POS', [0, 0]);
  const [textAlignX, textAlignY] = pair('MOJI_ALIGN', [0, 0]);
  // SELBTN MOJI_SIZE uses the quad "%d , %d , %d , %d" format (0xa7767c,
  // gated store at 0x69eedf): a short value fails the whole parse and the
  // preset 25 stands, unlike MWND's single-%d MOJI_SIZE (0xa779a8).
  const fontSize = parseNumbers(config, prefix + 'MOJI_SIZE', [25, 0, 0, 0])[0]!;
  const maxYCount = intOpt('MAX_Y_CNT', 0);
  // No X_REP format exists in the native parser string table; the field is
  // retained for interface compatibility and always 0 (stride is LINE_WIDTH).
  const xRep = 0;
  // Native store is raw %d (0x69eeab, no clamp): negative strides step
  // columns left in layoutSelbtnItems, matching the native add at 0x5c1de0.
  const lineWidth = intOpt('LINE_WIDTH', 100);
  const textColor = intOpt('MOJI_COLOR', 0);
  const textShadowColor = intOpt('MOJI_SHADOW_COLOR', -1);
  const textFuchiColor = intOpt('MOJI_FUCHI_COLOR', -1);
  const textHitColor = intOpt('MOJI_HIT_COLOR', 5);
  const textHitShadowColor = intOpt('MOJI_HIT_SHADOW_COLOR', -1);
  const textHitFuchiColor = intOpt('MOJI_HIT_FUCHI_COLOR', -1);
  const btnAction = intOpt('BTN_ACTION', 0);
  const openAnime = pair('OPEN_ANIME', [1, 500]);
  const closeAnime = pair('CLOSE_ANIME', [1, 500]);
  const decideAnime = pair('DECIDE_ANIME', [1, 500]);
  return {
    baseFile,
    backFile,
    baseX,
    baseY,
    repX,
    repY,
    maxYCount,
    xRep,
    lineWidth,
    alignX,
    alignY,
    fontSize,
    textX,
    textY,
    textAlignX,
    textAlignY,
    textColor,
    textShadowColor,
    textFuchiColor,
    textHitColor,
    textHitShadowColor,
    textHitFuchiColor,
    btnAction,
    // 1.1.141.3 parser stores the raw %d pairs gated only on sscanf success
    // (stores at 0x69f1d3/0x69f1dd, 0x69f221/0x69f22b, 0x69f273/0x69f27d);
    // consumers gate on type/time > 0 themselves.
    openAnime: [openAnime[0] | 0, openAnime[1] | 0],
    closeAnime: [closeAnime[0] | 0, closeAnime[1] | 0],
    decideAnime: [decideAnime[0] | 0, decideAnime[1] | 0],
  };
}

/**
 * Native 1.1.141.3 layout leaf 0x5c1d10 (C_elm_selbtn::set_pos; the VA
 * 0x5b0d60 cited for older revisions is the string-init push operand
 * inside the initializer at 0x5b0070 in this build):
 * Nonzero flags reserve a position, including hidden spacers. Wraps at maxYCount > 0;
 * aligns total bounding box by alignX/alignY (0=left/top, 1=-trunc(total/2), 2=-total).
 * Cursor/max/total arithmetic is signed 32-bit (adds at 0x5c1d96/0x5c1da2,
 * column stride at 0x5c1de0, totalbox at 0x5c1e1d..0x5c1e29, neg at
 * 0x5c1e82/0x5c1ea5), so extreme REP_POS/LINE_WIDTH values wrap like x86.
 */
export function layoutSelbtnItems(
  items: readonly SelbtnItem[],
  template: SelbtnTemplate,
  itemWidth: number,
  itemHeight: number,
): SelbtnPlacement[] {
  const positioned = items.filter((item) => item.dispFlag !== 0);
  if (!positioned.length) return [];
  const raw: {item: SelbtnItem; x: number; y: number}[] = [];
  let colBaseX = 0;
  let x = 0;
  let y = 0;
  let rowInCol = 0;
  let maxX = 0;
  let maxY = 0;
  for (const item of positioned) {
    raw.push({item, x, y});
    x = (x + template.repX) | 0;
    y = (y + template.repY) | 0;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    rowInCol++;
    if (template.maxYCount > 0 && rowInCol >= template.maxYCount) {
      rowInCol = 0;
      // Native 1.1.141.3 0x5c1dc7..0x5c1df6: multi-column X-stride adds SELBTN.nnn.LINE_WIDTH (+0x150),
      // not word-wrap width. There is no native X_REP key (no format string).
      colBaseX = (colBaseX + template.lineWidth) | 0;
      x = colBaseX;
      y = 0;
    }
  }
  const totalWidth = (itemWidth - template.repX + maxX) | 0;
  const totalHeight = (itemHeight - template.repY + maxY) | 0;
  const offsetX =
    template.alignX === 1
      ? (-Math.trunc(totalWidth / 2)) | 0
      : template.alignX === 2
        ? (-totalWidth) | 0
        : 0;
  const offsetY =
    template.alignY === 1
      ? (-Math.trunc(totalHeight / 2)) | 0
      : template.alignY === 2
        ? (-totalHeight) | 0
        : 0;
  return raw.map(({item, x: px, y: py}) => ({
    item,
    x: (template.baseX + offsetX + px) | 0,
    y: (template.baseY + offsetY + py) | 0,
  }));
}
