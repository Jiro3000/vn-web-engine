import {parseNativeInt} from './mwnd.js';

interface ObjectTextRun {
  text: string;
  x: number;
  y: number;
  size: number;
  color?: number;
}

interface ObjectTextLayout {
  size: number;
  spaceX?: number;
  spaceY?: number;
  maxChars?: number;
  color?: number;
}

/** Lay out object strings using the control codes in 1.1.102.1 at 0x5ccde0. */
export function layoutObjectText(value: string, format: ObjectTextLayout): ObjectTextRun[] {
  const runs: ObjectTextRun[] = [];
  const maxUnits = 2 * (format.maxChars ?? 0);
  const spaceX = format.spaceX ?? 0;
  const spaceY = format.spaceY ?? 0;
  let size = format.size;
  let color = format.color;
  let x = 0;
  let y = 0;
  let units = 0;
  let run: ObjectTextRun | undefined;
  const nextLine = () => {
    x = units = 0;
    y += size + spaceY;
    run = undefined;
  };
  for (const [token, number, control, bare] of value.matchAll(
    /##|#D|#([+-]?\d+)(RX|RY|[CSXY])|#([SC])|\r\n?|\n|[\s\S]/gu,
  )) {
    if (token === '#D' || token === '\n' || token.startsWith('\r')) {
      nextLine();
      continue;
    }
    if (bare) {
      // Native 1.1.141.3 0x5efd60: bare #S -> code 2, bare #C -> code 4;
      // caller 0x5eff20 resets to the object defaults ([edi+0x34] size at
      // 0x5effec, [edi+0x48] color at 0x5f0012) (Pillar2 #446).
      if (bare === 'S') size = format.size;
      else color = format.color;
      run = undefined;
      continue;
    }
    if (control) {
      // Native 1.1.141.3 0x6047bb -> 0x6bd940: digit-by-digit 32-bit signed integer wrap.
      const argument = parseNativeInt(number, 0);
      if (control === 'C') color = argument;
      else if (control === 'S') size = argument;
      else if (control === 'RX') x += argument;
      else if (control === 'RY') y += argument;
      else if (control === 'X') x = argument;
      else y = argument;
      run = undefined;
      continue;
    }
    const character = token === '##' ? '#' : token;
    const cp = character.codePointAt(0)!;
    const advance = cp <= 0x7f || (cp >= 0xff61 && cp <= 0xff9f) ? 1 : 2;
    if (maxUnits > 0 && units > 0 && units + advance > maxUnits) nextLine();
    if (!run) {
      run = {text: '', x, y, size, color};
      runs.push(run);
    }
    run.text += character;
    units += advance;
    // Native 1.1.141.3 0x604aeb..0x604af7 (inc eax; cdq; sub eax, edx; sar eax):
    // halfwidth glyphs advance by Math.trunc((size + 1) / 2) + spaceX.
    x += (advance === 1 ? Math.trunc((size + 1) / 2) : size) + spaceX;
  }
  return runs;
}
