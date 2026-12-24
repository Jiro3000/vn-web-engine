/**
 * sscanf %d leaf grammar (0x6be110): skip ASCII whitespace only (the
 * skip leaf 0x6bd7c0 charset ' \t\n\v\f\r', not JS `\s` which also
 * admits NBSP/BOM), optional sign, digit prefix, int32 wrap accumulation.
 */
function flickInt(raw: string | undefined): number {
  if (raw === undefined) return 0;
  const match = /^[ \t\n\v\f\r]*([+-]?)(\d+)/.exec(raw);
  if (!match) return 0;
  let value = 0;
  for (const ch of match[2]!) value = (Math.imul(value, 10) + (ch.charCodeAt(0) - 48)) | 0;
  return match[1] === '-' ? -value | 0 : value;
}

export function measureSiglusFlick(
  dx: number,
  dy: number,
  milliseconds: number,
  dpiX = 96,
  dpiY = 96,
) {
  // Native leaf 0x6c0770 divides by the signed elapsed f64 as-is: elapsed 0
  // yields +/-Infinity (scene fires), negative elapsed yields negative
  // velocities. No zero guard.
  // 0x6c081e..0x6c0885 uses a widened float32 inch conversion,
  // stored as a double at 0xa86c00. Preserve the SSE operation order.
  const metresPerInch = Math.fround(0.0254);
  const x = (dx / dpiX) * metresPerInch * 1000;
  const y = (dy / dpiY) * metresPerInch * 1000;
  const millimetresPerSecond = (Math.sqrt(x * x + y * y) * 1000) / milliseconds;
  const pixelsPerSecond = (Math.sqrt(dx * dx + dy * dy) * 1000) / milliseconds;
  return {angle: Math.atan2(x, y), pixelsPerSecond, millimetresPerSecond};
}

/** Matches the configured angle regions and 180 mm/s threshold in 1.1.141.3. */
export function siglusFlickScene(
  config: ReadonlyMap<string, string>,
  {angle, millimetresPerSecond}: ReturnType<typeof measureSiglusFlick>,
): string | undefined {
  // Native gate (0x6c08ec comisd + jb): fires only when vel >= 180 ordered —
  // NaN (unordered) skips, +Infinity fires.
  if (!(millimetresPerSecond >= 180)) return;
  const quarter = Math.fround(Math.PI / 4);
  const half = Math.fround(Math.PI / 2);
  const threeQuarters = Math.fround((3 * Math.PI) / 4);
  // 1.1.141.3 0x633e57–0x633f3b: 5=up, 6=right (+pi/4..+3pi/4), 7=down (-pi/4..+pi/4), 8=left.
  const regions: readonly (readonly [number, number, boolean?])[] = [
    [-half, half, true],
    [-half, half],
    [0, Infinity],
    [-Infinity, 0],
    [-threeQuarters, threeQuarters, true],
    [quarter, threeQuarters],
    [-quarter, quarter],
    [-threeQuarters, -quarter],
  ];
  // Handler 0x633d90 scans the full signed CNT and fires EVERY matching
  // entry (loop falls through after the start call at 0x633f98) — the last
  // match wins because each start discards prior frames. The loader CNT
  // is validated to [0, 256] (0x6a2d80 at 0x69a547) with preset 0, so an
  // out-of-range CNT scans nothing (it does not clamp to 256).
  const parsedCount = flickInt(config.get('FLICK_SCENE.CNT'));
  const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 0;
  let result: string | undefined;
  for (let index = 0; index < count; index++) {
    const prefix = `FLICK_SCENE.${String(index).padStart(3, '0')}`;
    const region = regions[flickInt(config.get(`${prefix}.ANGLE`)) - 1];
    const key = `${prefix}.SCENE`;
    if (!region || !config.has(key)) continue;
    const [start, end, outside = false] = region;
    // Native 0x633e58..0x633f3b uses ordered COMISD branches; NaN skips
    // every comparison (for finite angles the predicate is unchanged).
    if (Number.isNaN(angle)) continue;
    if ((angle >= start && angle < end) !== outside) result = key;
  }
  return result;
}

/** 0x6c0670 rotates two positions at least ten signed tick milliseconds apart.
 * 0x6c0770 reads the last completed pair, never the release coordinates.
 */
export class SiglusFlickSampler {
  private previous?: {x: number; y: number; tick: number};
  private latest?: {x: number; y: number; tick: number};

  sample(x: number, y: number, now: number): void {
    const tick = now >>> 0;
    if (this.latest?.tick && ((tick - this.latest.tick) | 0) < 10) return;
    this.previous = this.latest;
    this.latest = {x, y, tick};
  }

  release(ratio = 1) {
    const {previous, latest} = this;
    if (!previous?.tick || !latest) return;
    // Browser positions are CSS pixels. Scale deltas and DPI together.
    const scale = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    return measureSiglusFlick(
      (latest.x - previous.x) * scale,
      (latest.y - previous.y) * scale,
      (latest.tick - previous.tick) | 0,
      96 * scale,
      96 * scale,
    );
  }
}
