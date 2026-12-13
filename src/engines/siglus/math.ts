/**
 * Anemoi 1.1.141.3 math dispatcher 0x55eed0, jump table 0x55f714.
 * 0x55f111 reads float32 at 0xa86b44. The inverse paths at 0x55f1d6
 * and 0x55f305 read the widened float at 0xa86d50. Rounding pi before
 * dividing matters at half-tenth boundaries.
 */
const PI_OVER_180_F32 = Math.fround(Math.PI / 180);
const RAD_TO_DEG_F32 = Math.fround(180 / Math.fround(Math.PI));

export function siglusTruncateInt32(value: number): number {
  const integer = Math.trunc(value);
  return integer >= -0x80000000 && integer <= 0x7fffffff ? integer || 0 : -0x80000000;
}

/** Native 1.1.141.3 0x55eea0: round-half-away-from-zero to int32. */
function siglusRoundHalfAway(value: number): number {
  if (value > 0) return Math.trunc(value + 0.5) | 0;
  if (value < 0) return Math.trunc(value - 0.5) | 0;
  return 0;
}

function siglusScaledTrig(deg10: number, scale: number, trig: (radians: number) => number): number {
  // 0x55f106 and 0x55f143 use mulss, divss and mulss before truncating.
  const scaledRadians = Math.fround(Math.fround(deg10 | 0) * PI_OVER_180_F32);
  const radians = Math.fround(scaledRadians / 10);
  const scaled = Math.fround(Math.fround(trig(radians)) * Math.fround(scale | 0));
  return siglusTruncateInt32(scaled);
}

export function siglusSin(deg10: number, scale: number): number {
  return siglusScaledTrig(deg10, scale, Math.sin);
}

export function siglusCos(deg10: number, scale: number): number {
  return siglusScaledTrig(deg10, scale, Math.cos);
}

/** Native 1.1.141.3 0x55f165 -> 0x562eb0 (math.tan) -> shared tail 0x55f126:
 * angle in tenths of a degree; uses the exact same mulss, divss, mulss, and
 * cvttss2si sequence as sin/cos. */
export function siglusTan(deg10: number, scale: number): number {
  return siglusScaledTrig(deg10, scale, Math.tan);
}

/** Native 1.1.141.3 0x55f333 subtracts in int32 before evaluating the interpolation as doubles. */
export function siglusLinear(
  x: number,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): number {
  const span = (endX - startX) | 0;
  if (span === 0) return startY | 0;
  const dx = (x - startX) | 0;
  const dy = (endY - startY) | 0;
  return siglusTruncateInt32((startY | 0) + (dy * dx) / span);
}

/** Native 1.1.141.3 0x55f033..0x55f101: log2 divides by the float result of logf(2). */
export function siglusLog(value: number, scale: number, base: 'e' | 2 | 10): number {
  const input = Math.max(1, value | 0);
  const logarithm =
    base === 10
      ? Math.log10(input)
      : base === 2
        ? Math.log(input) / Math.fround(Math.log(2))
        : Math.log(input);
  return siglusTruncateInt32(logarithm * (scale | 0));
}

/** Native 1.1.141.3 0x55f187 (math.asin): returns angle in tenths of a degree. */
export function siglusAsin(num: number, den: number): number {
  const d = den | 0;
  if (d === 0) return 0;
  const ratio = Math.max(-1, Math.min(1, (num | 0) / d));
  return siglusRoundHalfAway(Math.asin(ratio) * RAD_TO_DEG_F32 * 10);
}

/** Native 1.1.141.3 0x55f1f7 (math.acos): returns angle in tenths of a degree. */
export function siglusAcos(num: number, den: number): number {
  const d = den | 0;
  if (d === 0) return 0;
  const ratio = Math.max(-1, Math.min(1, (num | 0) / d));
  return siglusRoundHalfAway(Math.acos(ratio) * RAD_TO_DEG_F32 * 10);
}

/** Native 1.1.141.3 0x55f23a (math.atan): returns angle in tenths of a degree. */
export function siglusAtan(num: number, den: number): number {
  const d = den | 0;
  if (d === 0) return 0;
  return siglusRoundHalfAway(Math.atan((num | 0) / d) * RAD_TO_DEG_F32 * 10);
}

/** Native 1.1.141.3 0x55f2c0 (math.angle / atan2): returns [0..3599] tenths of a degree. */
export function siglusAngle(x1: number, y1: number, x2: number, y2: number): number {
  const dx = ((x2 | 0) - (x1 | 0)) | 0;
  const dy = ((y2 | 0) - (y1 | 0)) | 0;
  const rounded = siglusRoundHalfAway(Math.atan2(dy, dx) * RAD_TO_DEG_F32 * 10);
  return ((rounded + 3600) % 3600) | 0;
}

/**
 * Native 1.1.141.3 helper 0x55e8a0 (math dispatcher 0x55eed0, jump table
 * 0x55f714: [1]=0x55f4de tostr, [11]=0x55f54e tostr_zero, [12]=0x55f570
 * tostr_zen, [13]=0x55f60c tostr_zen_zero): signed int32 formatted as
 * '-' + padChar * (width - digitCount(value) - 1) + digits for negatives
 * (literal '-' at 0xa5129c concatenated at 0x54d660/0x536130/0x539b20), or
 * padChar * (width - digitCount(value)) + digits for value >= 0. The digit
 * count comes from leaf 0x6c31f0 (abs value; INT32_MIN abs overflows int32 so
 * the signed `jle` at 0x6c3208 returns 0) and the pad string from the repeat
 * loop 0x5630b0, which appends while count > 0 (`jle` at 0x56310b) with no
 * upper width clamp. Digits are swprintf("%I32d", negated) at 0x5ddb30 with
 * format 0xa7a79c, so a padded INT32_MIN prints a second '-' from "%I32d";
 * the 1-arg forms that bypass this helper (0x6baac0) print a single '-'.
 */
export function siglusTostrPad(value: number, width: number, padChar: ' ' | '0'): string {
  const n = value | 0;
  const w = width | 0;
  if (n < 0) {
    const negated = -n | 0;
    const digitCount = n === -0x80000000 ? 0 : String(negated).length;
    const padCount = Math.max(0, w - digitCount - 1);
    return '-' + padChar.repeat(padCount) + String(negated);
  }
  const digits = String(n);
  const padCount = Math.max(0, w - digits.length);
  return padChar.repeat(padCount) + digits;
}

function toZenkaku(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x20) out += '\u3000';
    else if (code >= 0x21 && code <= 0x7e) out += String.fromCharCode(code + 0xfee0);
    else out += text[i]!;
  }
  return out;
}

/**
 * Native 1.1.141.3 math.tostr_zen (member 12 -> 0x55f570): the 1-arg form
 * formats with 0x6baac0 then converts via 0x6bbb40, while the 2-arg form goes
 * through the padded helper 0x55e8a0 with padChar ' ' (0x20) first, so pads
 * follow the '-' sign. Over the reachable alphabet (space, '-', digits) the
 * 0x6bbb40 table at 0xa7a846 is exactly code + 0xfee0.
 */
export function siglusTostrZen(value: number, width?: number): string {
  if (width === undefined) return toZenkaku(String(value | 0));
  return toZenkaku(siglusTostrPad(value, width, ' '));
}

/** Native 1.1.141.3 0x55eed0 case 13 (math.tostr_zen_zero): 0x55e8a0('0') + 0x6bbb40. */
export function siglusTostrZenZero(value: number, width = 0): string {
  return toZenkaku(siglusTostrPad(value, width, '0'));
}
