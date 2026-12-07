/** sscanf %d leaf grammar (0x6be110): sign, digit prefix, int32 wrap accumulation. */
function flickInt(raw: string | undefined): number {
  if (raw === undefined) return 0;
  const match = /^\s*([+-]?)(\d+)/.exec(raw);
  if (!match) return 0;
  let value = 0;
  for (const ch of match[2]!) value = (Math.imul(value, 10) + (ch.charCodeAt(0) - 48)) | 0;
  return match[1] === '-' ? (-value) | 0 : value;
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
  const pixelsPerSecond = (Math.hypot(dx, dy) * 1000) / milliseconds;
  // Native 0x6c0770 converts per axis with the screen DC device DPI:
  // GetDeviceCaps(88)=LOGPIXELSX for dx, GetDeviceCaps(90)=LOGPIXELSY for
  // dy (0x6c07ce/0x6c07e1), then *0.0254*1000 per component at
  // 0x6c081e-0x6c0844 before the hypot and /elapsed. Fixed 96 DPI here
  // overstated mm/s on high-DPI displays (Pillar2 #65).
  const millimetresPerSecond =
    (Math.hypot((dx * 25.4) / dpiX, (dy * 25.4) / dpiY) * 1000) / milliseconds;
  return {angle: Math.atan2(dx, dy), pixelsPerSecond, millimetresPerSecond};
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
  const threeQuarters = Math.fround(3 * Math.PI / 4);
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
  // Handler 0x633d90 scans the full signed CNT (no cap) and fires EVERY
  // matching entry (loop falls through after the start call at 0x633f98) —
  // the last match wins because each start discards prior frames.
  const count = flickInt(config.get('FLICK_SCENE.CNT'));
  let result: string | undefined;
  for (let index = 0; index < count; index++) {
    const prefix = `FLICK_SCENE.${String(index).padStart(3, '0')}`;
    const region = regions[flickInt(config.get(`${prefix}.ANGLE`)) - 1];
    const key = `${prefix}.SCENE`;
    if (!region || !config.has(key)) continue;
    const [start, end, outside = false] = region;
    if ((angle >= start && angle < end) !== outside) result = key;
  }
  return result;
}
