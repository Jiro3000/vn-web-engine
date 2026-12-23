/**
 * Virtual frame clock for the headless Siglus sweep driver
 * (`tools/siglus-anemoi-sweep.mjs`).
 *
 * The sweep replaces the player's frame-slice wait (`delay`) with an
 * instant stub so scenes run without wall-clock waits. Returning
 * immediately is not enough on its own: several engine waits are
 * deadline loops over `performance.now()` that tick frame actions once
 * per slice, e.g. `siglusTimewaitCommand` (native 1.1.141.3 global
 * `timewait` at 0x54ffec and `timewait_key` at 0x550057: descriptor
 * type 0x14 stored at 0x550007, deadline = int32 arg0 + base tick count
 * at 0x550011..0x550019, skippable byte at 0x550069):
 *
 *   deadline = performance.now() + ms
 *   do { tickFrameActions(); await delay(min(16, remaining)); }
 *   while (performance.now() < deadline);
 *
 * In the browser each `delay` slice really sleeps (~16 ms), so an
 * 1833 ms wait (`__lib_bs` line 1429, hit before page 50 of
 * `010_プロローグ0709`) ticks frame actions about 115 times. An
 * instant-return stub keeps `performance.now()` frozen, so the loop
 * busy-spins thousands of ticks inside the same wall-clock window and
 * exhausts the sweep's poll budget long before the deadline. Advancing
 * a virtual clock by exactly the slice each stubbed wait simulates
 * restores the native cadence (115 ticks) without spending wall time.
 * The sweep's poll cap still guards scenes stuck polling without
 * reaching a page wait; it is not raised by this clock.
 */
export const SWEEP_FRAME_SLICE_MS = 16;

/** A `performance.now()` that can be fast-forwarded slice by slice. */
export function createSweepFrameClock(perf = globalThis.performance, {startMs} = {}) {
  const realNow = perf.now.bind(perf);
  let offset = 0;
  // A fixed origin keeps CPU load and file I/O out of deterministic replays.
  const now = () => (startMs ?? realNow()) + offset;
  const clock = {
    now,
    get offset() {
      return offset;
    },
    /** Simulate one waited slice: time passes, nothing else changes. */
    advance(milliseconds) {
      if (Number.isFinite(milliseconds) && milliseconds > 0) offset += milliseconds;
      return now();
    },
    install() {
      perf.now = now;
      return clock;
    },
    restore() {
      perf.now = realNow;
      return clock;
    },
  };
  return clock;
}

/**
 * Build a `player.delay` stub backed by a sweep frame clock. Every
 * call advances the clock by the requested slice (the time the real
 * framed wait would have slept) and then reports the poll tick, so
 * deadline loops terminate after the same number of frame ticks the
 * native/browser loop would run. Returns 0 (wait completed, not
 * skipped), matching the previous stub's contract.
 */
export function makeSweepDelay(clock, onPollTick) {
  return async (milliseconds) => {
    clock.advance(milliseconds);
    onPollTick?.();
    return 0;
  };
}
