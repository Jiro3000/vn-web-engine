import type {GdiEnumeratedFamily} from '../../text/gdi-font-families.js';
import type {SiglusFontChoice} from './configuration.js';

export interface SiglusTextFragment {
  text: string;
  /** Backlog image entry (global.insert_msgbk_img): graphic name; text stays ''. */
  image?: string;
  /** Backlog image x offset (native entry dword at +0x20c, default 0). */
  imageX?: number;
  ruby?: string;
  color?: number;
  /** Active layer font size at append time (native layer +0xf0); absence = window default. */
  size?: number;
  /** Pen shift relative to the text base at append time (op84 layer +0xe8/+0xec). */
  penShift?: {x: number; y: number};
  emoji?: {index: number; flag: number; size: number};
}

export interface SiglusHistoryEntry {
  name: string;
  text: readonly SiglusTextFragment[];
  voices: readonly {id: number; character?: number}[];
}

export interface SiglusMessageSnapshot extends Omit<SiglusHistoryEntry, 'voices'> {
  face?: string;
  faceCostume?: string;
  index: number;
  size?: number;
  slideTime?: number;
  position?: readonly [number, number];
  textColors?: [number, number][];
  penOffset?: {x: number; y: number};
  layerTuple?: {values: number[]; enabled: boolean};
}

/** A parsed layer entry inside a Siglus composite graphic specification. */
export interface SiglusCompositeLayerSpec {
  part: string;
  name: string;
  dx: number;
  dy: number;
  pattern: number;
  blend?: string;
}

export interface SiglusEmojiSegment {
  text: string;
  emoji?: {index: number; flag: number};
}

const explicitCompositeDimPattern = /^\(\s*([+-]?\d+)\s*,\s*([+-]?\d+)\s*\)$/;
const compositeLayerPattern =
  /^([^()]+?)(?:\(\s*([+-]?\d+)\s*,\s*([+-]?\d+)(?:\s*,\s*([+-]?\d+))?(?:\s*,\s*blend\s*=\s*([+-]?\d+))?\s*\))?$/;

/**
 * Kinsoku line-start prohibition set (predicate leaf 0x5ee0e0: 76 exact
 * UTF-16 compares — mov-edx chain, cmp-cx immediates, final 0xff6e sete).
 */
export const SIGLUS_KINSOKU_CODES: ReadonlySet<number> = new Set([
  0x3002, 0x3001, 0xff01, 0xff1f, 0xff1a, 0xff1b, 0x300d, 0x300f, 0xff09, 0x3011, 0xff5d, 0xff3d,
  0x3009, 0x300b, 0x201d, 0x2019, 0x301f, 0xff5e, 0x30fc, 0x2026, 0x2025, 0x30fb, 0xff0e, 0xff0c,
  0x309b, 0x309c, 0x3041, 0x3043, 0x3045, 0x3047, 0x3049, 0x3063, 0x3083, 0x3085, 0x3087, 0x308e,
  0x30a1, 0x30a3, 0x30a5, 0x30a7, 0x30a9, 0x30c3, 0x30e3, 0x30e5, 0x30e7, 0x30ee, 0x30f5, 0x30f6,
  0xff9e, 0xff9f, 0xff61, 0xff64, 0x0021, 0x003f, 0x003a, 0x003b, 0xff63, 0x0029, 0x005d, 0x003e,
  0x007d, 0x0027, 0x0022, 0xff70, 0xff65, 0x002e, 0x002c, 0xff67, 0xff68, 0xff69, 0xff6a, 0xff6b,
  0xff6f, 0xff6c, 0xff6d, 0xff6e,
]);

/**
 * Native 1.1.141.3 0x5ee9aa..0x5eeadf hanging quote indent state machine:
 * tracks line-leading 「 (0x300C), 『 (0x300E), and （ (0xFF08) with matched nesting depth.
 */
export interface SiglusHangingIndentState {
  indentPos: number;
  indentMoji: number;
  indentCnt: number;
  lineHead: boolean;
}

export function createSiglusHangingIndentState(): SiglusHangingIndentState {
  return {indentPos: 0, indentMoji: 0, indentCnt: 0, lineHead: true};
}

export function stepSiglusHangingIndent(
  state: SiglusHangingIndentState,
  code: number,
  penAfterChar: number,
): void {
  if (code === 0x300c || code === 0x300e || code === 0xff08) {
    if (state.lineHead) {
      state.indentPos = penAfterChar;
      state.indentMoji = code;
      state.indentCnt = 1;
    } else if (state.indentMoji === code) {
      state.indentCnt++;
    }
  }
  state.lineHead = false;
  if (state.indentCnt > 0) {
    if (
      (state.indentMoji === 0x300c && code === 0x300d) ||
      (state.indentMoji === 0x300e && code === 0x300f) ||
      (state.indentMoji === 0xff08 && code === 0xff09)
    ) {
      state.indentCnt--;
      if (state.indentCnt === 0) {
        state.indentPos = 0;
        state.indentMoji = 0;
      }
    }
  }
}

export interface SiglusHistoryLinePiece {
  text: string;
  ruby?: string;
  image?: string;
  imageX?: number;
  emoji?: {index: number; flag: number; size: number};
}

export interface SiglusHistoryLine {
  indent: number;
  pieces: SiglusHistoryLinePiece[];
}

/**
 * Lays out a backlog entry with the same character advances, kinsoku holds,
 * and hanging-quote indentation as the native message layout (0x5ee9aa
 * state machine). Continuation lines after a line-leading 「/『/（ start at
 * the opening bracket's advance until the matching closer is consumed.
 */
export function layoutSiglusHistoryLines(
  fragments: readonly SiglusTextFragment[],
  width: number,
  size: number,
  spacing: number,
): SiglusHistoryLine[] {
  const indentState = createSiglusHangingIndentState();
  const lines: SiglusHistoryLine[] = [];
  let line = {indent: 0, width: 0, cells: 0, pieces: [] as SiglusHistoryLinePiece[]};
  const nextLine = () => {
    lines.push({indent: line.indent, pieces: line.pieces});
    line = {
      indent: indentState.indentPos,
      width: indentState.indentPos,
      cells: 0,
      pieces: [],
    };
    indentState.lineHead = indentState.indentCnt === 0;
  };
  const pushPiece = (piece: SiglusHistoryLinePiece) => {
    const last = line.pieces.at(-1);
    if (
      last &&
      last.ruby === piece.ruby &&
      !last.image &&
      !last.emoji &&
      !piece.image &&
      !piece.emoji
    ) {
      last.text += piece.text;
      return;
    }
    line.pieces.push(piece);
  };
  const advance = (character: string, fragSize: number) => {
    const unit = character.codePointAt(0)!;
    return (
      (unit <= 0x7f || (unit >= 0xff61 && unit <= 0xff9f) ? Math.trunc(fragSize / 2) : fragSize) +
      spacing
    );
  };
  for (const frag of fragments) {
    if (frag.image) {
      line.pieces.push({text: '', image: frag.image, imageX: frag.imageX});
      line.cells++;
      indentState.lineHead = false;
      continue;
    }
    const fragSize = frag.size ?? size;
    if (frag.emoji) {
      const cellWidth = fragSize + spacing;
      if (line.cells && line.width + cellWidth > width) nextLine();
      line.pieces.push({text: frag.text, emoji: frag.emoji});
      line.cells++;
      line.width += cellWidth;
      indentState.lineHead = false;
      continue;
    }
    for (const character of frag.text) {
      if (character === '\n') {
        nextLine();
        continue;
      }
      const cellWidth = advance(character, fragSize);
      if (line.cells && line.width + cellWidth > width) {
        const code = character.codePointAt(0)!;
        const prohibited = SIGLUS_KINSOKU_CODES.has(code & 0xffff);
        if (!(prohibited && line.width + cellWidth <= width + fragSize + spacing)) {
          nextLine();
          if (character === ' ' || character === '\u3000') continue;
        }
      }
      const pen = line.width + cellWidth;
      pushPiece({text: character, ruby: frag.ruby});
      line.cells++;
      line.width = pen;
      stepSiglusHangingIndent(indentState, character.codePointAt(0)!, pen);
    }
  }
  nextLine();
  return lines;
}

/**
 * Merges enumerated system fonts into the registered choices, mirroring
 * native 0x6beb80's final list: SHIFTJIS (0x80) charsets only, no '@'
 * vertical faces, deduped by name (bundled FONT_FILE entries win), sorted
 * by name (Pillar2 #348).
 */
export function mergeSiglusSystemFontChoices(
  choices: SiglusFontChoice[],
  families: readonly GdiEnumeratedFamily[],
): void {
  const system = families
    .filter(({name, charset}) => charset === 128 && !name.startsWith('@'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const known = new Set(choices.map(({name}) => name));
  for (const {name, fixedPitch} of system) {
    if (known.has(name)) continue;
    known.add(name);
    choices.push({name, family: name, proportional: !fixedPitch});
  }
}

/**
 * Pillar2 #837 (0x5c0c60 open triple at [this+0x1ac]): per-item open-anime
 * keyframes. Type 1 is alpha-only; types 2-6 also slide from a full stage
 * dimension away with quadratic ease-out.
 */
export function selectionOpenAnimation(
  type: number,
  index: number,
  count: number,
  width: number,
  height: number,
): {keyframes: {opacity: number; transform?: string}[]; delay: number} {
  const from =
    type === 2
      ? `translateX(${-width}px)`
      : type === 3
        ? `translateX(${width}px)`
        : type === 4
          ? `translateY(${-height}px)`
          : type === 5
            ? `translateY(${height}px)`
            : type === 6
              ? index % 2 === 0
                ? `translateY(${height}px)`
                : `translateY(${-height}px)`
              : undefined;
  if (!from) return {keyframes: [{opacity: 0}, {opacity: 1}], delay: 0};
  const to = from.startsWith('translateX') ? 'translateX(0px)' : 'translateY(0px)';
  const rem = count > 0 ? index % count : 0;
  const delay = (type === 2 ? count - rem : rem) * 50;
  return {
    keyframes: [
      {opacity: 0, transform: from},
      {opacity: 1, transform: to},
    ],
    delay,
  };
}

/** Parses a Siglus composite image string into optional canvas size and ordered layer specs. */
export function parseSiglusCompositeSpec(specification: string): {
  explicitDim?: {width: number; height: number};
  layers: SiglusCompositeLayerSpec[];
} {
  // Pillar2 #911 (0x6bc150): native removes every U+0020 before splitting on '|'.
  const tokens = specification
    .replaceAll(' ', '')
    .split('|')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const explicitMatch = explicitCompositeDimPattern.exec(tokens[0] ?? '');
  const explicitDim = explicitMatch
    ? {width: Number(explicitMatch[1]), height: Number(explicitMatch[2])}
    : undefined;
  const partTokens = explicitDim ? tokens.slice(1) : tokens;
  const layers = partTokens.map((part) => {
    const layer = compositeLayerPattern.exec(part);
    if (!layer) throw new Error('Invalid Siglus composite image component ' + part);
    return {
      part,
      name: layer[1]!.trim(),
      dx: Number(layer[2] ?? 0),
      dy: Number(layer[3] ?? 0),
      pattern: Number(layer[4] ?? 0),
      blend: layer[5],
    };
  });
  return {explicitDim, layers};
}

/** Computes composite surface dimensions, base center pivot, and per-layer blit coordinates. */
export function layoutSiglusCompositeLayers(
  layers: ReadonlyArray<{
    frame: {width: number; height: number; x: number; y: number; centerX: number; centerY: number};
    dx: number;
    dy: number;
  }>,
  explicitDim?: {width: number; height: number},
): {
  width: number;
  height: number;
  baseX: number;
  baseY: number;
  baseCenterX: number;
  baseCenterY: number;
  placements: Array<{drawX: number; drawY: number}>;
} {
  let width = explicitDim ? explicitDim.width : 0;
  let height = explicitDim ? explicitDim.height : 0;
  let baseX = 0;
  let baseY = 0;
  let baseCenterX = 0;
  let baseCenterY = 0;
  if (!explicitDim && layers.length > 0) {
    const first = layers[0]!;
    baseX = first.frame.x;
    baseY = first.frame.y;
    baseCenterX = first.frame.centerX;
    baseCenterY = first.frame.centerY;
    width = first.frame.width;
    height = first.frame.height;
    for (const [idx, {frame, dx, dy}] of layers.entries()) {
      if (idx === 0) continue;
      const right = dx + baseCenterX + frame.x - frame.centerX + frame.width;
      const bottom = dy + baseCenterY + frame.y - frame.centerY + frame.height;
      if (right > width) width = right;
      if (bottom > height) height = bottom;
    }
  }
  const placements = layers.map(({frame, dx, dy}, idx) => ({
    drawX: !explicitDim && idx === 0 ? dx : dx + baseCenterX + frame.x - frame.centerX,
    drawY: !explicitDim && idx === 0 ? dy : dy + baseCenterY + frame.y - frame.centerY,
  }));
  return {width, height, baseX, baseY, baseCenterX, baseCenterY, placements};
}

export function isCompositeGraphic(name: string): boolean {
  const trimmed = name.trim();
  return (
    trimmed.includes('|') ||
    /\(\s*[+-]?\d+\s*,\s*[+-]?\d+(?:\s*,\s*[+-]?\d+)?(?:\s*,\s*blend\s*=\s*[+-]?\d+)?\s*\)$/.test(
      trimmed,
    )
  );
}

export function embeddedCut(
  files: ReadonlyMap<string, unknown>,
  name: string,
): [string, number] | undefined {
  if (files.has(`g00/${name.toLowerCase()}.g00`)) return;
  const cut = /^(.*?)___(\d+)$/.exec(name);
  if (cut) return [cut[1]!, Number(cut[2])];
}

/**
 * Emoji token splitter mirroring token parser 0x65b390: '＃'(FF03) followed
 * by 'Ａ'(FF21, flag 1) or 'Ｂ'(FF22, flag 2) and one or more fullwidth
 * digits (FF10–FF19), accumulated int32-wrapped (ebx = digit + 10*ebx);
 * signed-negative overflow or digit-less sequences leave '＃' as normal text.
 */
export function splitSiglusEmojiTokens(value: string): SiglusEmojiSegment[] {
  const segments: SiglusEmojiSegment[] = [];
  let text = '';
  const flush = () => {
    if (text) {
      segments.push({text});
      text = '';
    }
  };
  let i = 0;
  while (i < value.length) {
    const ch = value[i]!;
    if (ch === '\uFF03' && (value[i + 1] === '\uFF21' || value[i + 1] === '\uFF22')) {
      const flag = value[i + 1] === '\uFF21' ? 1 : 2;
      let j = i + 2;
      let num = 0;
      let digits = 0;
      while (j < value.length) {
        const code = value.charCodeAt(j);
        if (code < 0xff10 || code > 0xff19) break;
        num = (Math.imul(num, 10) + (code - 0xff10)) | 0;
        digits++;
        j++;
      }
      if (digits > 0 && num >= 0) {
        flush();
        segments.push({text: value.slice(i, j), emoji: {index: num, flag}});
        i = j;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return segments;
}
