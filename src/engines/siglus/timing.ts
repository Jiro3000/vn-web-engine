// A third and two thirds along the x axis give the Bézier a linear time parameter.
export function eventEasing(mode: number): string {
  if (mode === 1) return 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)';
  if (mode === 2) return 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)';
  return mode === 0 ? 'linear' : 'steps(1, end)';
}

/** The native timetable consumes a separate list for each segment. */
export function timetable(
  elapsed: number,
  initial: number,
  segments: readonly (readonly number[])[],
): number {
  let previous = initial;
  for (const [start = 0, end = 0, target = 0, mode = 0] of segments) {
    if (elapsed < start) break;
    if (elapsed >= end) {
      previous = target;
      continue;
    }
    const sinceStart = elapsed - start;
    const sinceEnd = elapsed - end;
    const duration = end - start;
    const distance = target - previous;
    let value = previous;
    // 0x55f431 multiplies by the time offsets before dividing by the duration.
    if (mode === 0) value += (distance * sinceStart) / duration;
    else if (mode === 1) value += (distance * sinceStart * sinceStart) / duration / duration;
    else if (mode === 2) value = target - (distance * sinceEnd * sinceEnd) / duration / duration;
    // Native rounding tail at 0x55f4a8..0x55f4d4: add/subtract 0.5 then
    // cvttsd2si, which saturates out-of-range results to INT32_MIN.
    const rounded = Math.trunc(value + (value < 0 ? -0.5 : 0.5));
    return rounded >= -0x80000000 && rounded <= 0x7fffffff ? rounded || 0 : -0x80000000;
  }
  return previous;
}
