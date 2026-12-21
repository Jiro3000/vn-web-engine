import type {DrawObject, Graphic} from './object-events.js';
import {siglusNode} from './display-graphics.js';
import {
  siglusClockNow,
  siglusHasAnimationFrame,
  siglusSubscribeFrame,
  type SiglusClockState,
} from './clock.js';

type Weather = NonNullable<DrawObject['weather']>;
type Params = Weather['params'];
type Host = {
  width: number;
  height: number;
  objectGraphic(name: string, cut: number): Promise<Graphic | undefined>;
  graphicCutCount(name: string): Promise<number>;
  /**
   * Clock source in the same timestamp domain as `weather.started`.
   * `realTime` selects the second native tick clock delta: Type A id 11
   * (+0x260 byte, setne at 0x55bfc5 from local -0x2b4 at 0x55bf2a) and
   * Type B id 17 (+0x260 byte, setne at 0x55bfc5 from local -0x26c at
   * 0x55c1ae). Non-real emitters advance on the game clock, which the
   * display freezes while a scene is paused (tick leaf 0x605e10 picks
   * `[ebp+8]` vs `[ebp+0xc]` at 0x605e7d..0x605e84).
   */
  now?(realTime: boolean): number;
  clockHost?: SiglusClockState;
};

// The CRT stream also supplies non-weather draws. Use an independent repeatable
// stream per particle so rebuilding a layer doesn't move it or consume VM RNG.
function particleRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 214013) + 2531011) | 0;
    return (seed >>> 16) & 32767;
  };
}

function sway(t: number, period: number, amplitude: number) {
  return period > 0 && amplitude > 0
    ? Math.sin(((t % period) * Math.fround(2 * Math.PI)) / period) * amplitude
    : 0;
}

function drift(t: number, divisor: number) {
  // Native mode-1 draw 0x606186..0x6061bb / 0x6061bd..0x6061f5:
  // f32(1000.0f / f32(divisor)) * f32(clock), truncated by cvttss2si.
  return divisor
    ? Math.trunc(Math.fround(Math.fround(1000 / Math.fround(divisor)) * Math.fround(t)))
    : 0;
}

function wrap(value: number, size: number) {
  return value > 0 ? value % size : size - (-value % size);
}

const weatherDisposers = new WeakMap<HTMLElement, () => void>();

/** Cancel one weather layer's RAF loop and release its particle canvases. */
export function siglusDisposeWeatherLayer(layer: HTMLElement | null | undefined): void {
  if (!layer) return;
  weatherDisposers.get(layer)?.();
}

/**
 * Native weather layout picker (0x605f80 cut selector):
 * mode 0 returns pat_no lo (0x605ff4..0x60600c), mode 1 cycles the
 * inclusive range over pat_time using unsigned division (0x606023..0x60604f;
 * zero/negative period falls back to cut 0), and mode 2 samples the range
 * randomly per draw (0x606059..0x60608f). Type A real-time flag is id 11
 * (obj +0x260 selected at 0x55bf2a); Type B uses id 17 (0x55c1ae).
 */
export function weatherRealTime(weather: Pick<Weather, 'mode' | 'params'>): boolean {
  const params = weather.params ?? {};
  const flag = weather.mode === 1 ? params[11] : weather.mode === 2 ? params[17] : 0;
  return (flag ?? 0) !== 0;
}

// 1.1.141.3 0x605930 initializes each 0x58-byte particle. 0x605e10
// advances wait, fade-in, steady and fade-out phases, carrying excess time
// across boundaries. The first wait is randomized, later cycles start visible
// at zero alpha. Phase 1 resets the motion clock but leaves sway running.
export function weatherParticle(weather: Weather, width: number, height: number, seed: number) {
  const p = weather.params;
  const radial = weather.mode === 2;
  const random = particleRandom(seed);
  const vary = (value: number, spread = 10) =>
    Math.trunc(Math.imul(value, 100 - spread + (random() % (spread * 2))) / 100);
  const cx = p[11] ?? 0,
    cy = p[12] ?? 0;
  const distance = Math.max(
    1,
    Math.trunc(Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy))),
  );
  const speed = Math.abs(p[5] ?? 1000);
  const travel = Math.trunc(Math.imul(speed, distance) / 1000);
  let start = 0;
  function spawn(first: boolean) {
    const x = radial ? 0 : random() % width,
      y = radial ? 0 : random() % height;
    const radius = radial ? Math.trunc(((p[13] ?? 100) * (random() % distance)) / 100) : 0;
    const angle = radial ? Math.trunc((random() / 32767) * 3600) : 0;
    const dx = radial ? vary(speed, 20) : vary(p[5] ?? 0);
    const dy = radial ? vary(speed, 20) : vary(p[6] ?? 0);
    if (!radial) random();
    const periodX = vary(p[7] ?? 0),
      periodY = vary(p[9] ?? 0);
    const amplitudeX = vary(p[8] ?? 0),
      amplitudeY = vary(p[10] ?? 0);
    const phase = random();
    const twist = radial ? vary(p[16] ?? 0) : 0;
    const hold = radial ? travel - 1000 : Math.max(-1000, vary(p[14] ?? 45000, 20));
    if (first) start = random() % (radial ? travel + 1000 : 3000);
    return {
      x,
      y,
      radius,
      angle,
      dx,
      dy,
      periodX,
      periodY,
      amplitudeX,
      amplitudeY,
      phase,
      twist,
      hold,
    };
  }
  let a = spawn(true);
  const initialDelay = start;
  return (elapsed: number) => {
    while (elapsed - start > a.hold + 2000) {
      start += a.hold + 2000;
      a = spawn(false);
    }
    const t = Math.max(0, elapsed - start),
      duration = a.hold + 2000;
    const opacity =
      t <= 1000
        ? Math.trunc((t * 255) / 1000)
        : 255 - Math.trunc((Math.max(0, t - a.hold - 1000) * 255) / 1000);
    const alpha = Math.max(0, Math.min(255, opacity));
    const clock = a.phase + (start === initialDelay ? elapsed : t);
    const sx = sway(clock, a.periodX, a.amplitudeX),
      sy = sway(clock, a.periodY, a.amplitudeY);
    // Draw leaf 0x605f80. A wraps Cartesian motion at the stage edges.
    // B accelerates radially from the script origin and turns with radius.
    let x, y, scaleX, scaleY;
    if (!radial) {
      x = wrap(a.x + drift(t, a.dx) + Math.trunc(sx), width);
      y = wrap(a.y + drift(t, a.dy) + Math.trunc(sy), height);
      scaleX = (p[12] ?? 1000) / 1000;
      scaleY = (p[13] ?? 1000) / 1000;
    } else {
      const f = Math.fround;
      // Native mode-2 draw 0x606c29..0x606c84: a nonpositive speed divisor
      // reverses the radio clock used for growth progress (the zero-speed
      // path at 0x606c31..0x606c3f also skips the quadratic acceleration).
      const motionClock = a.dx <= 0 ? duration - t : t;
      const acceleration = a.dx ? f(f(f(f(1000 / a.dx) / a.dx) * motionClock) * motionClock) : 0;
      const radius = a.radius + acceleration + sy;
      const theta =
        (a.angle / 10) * f(Math.PI / 180) + (((a.twist / 10) * radius) / 1000) * f(Math.PI / 180);
      const sin = Math.sin(theta),
        cos = Math.cos(theta);
      // Native radial draw 0x606d56..0x606df9 calls cos (0x9cc150) at
      // 0x606d9e and sin (0x9cd3d0) at 0x606dad: x = cos*r - sin*sx,
      // y = sin*r + cos*sx, then adds the center origin screen offsets
      // p[11]/p[12] ([esi+0x23c]/[esi+0x240] at 0x606de6/0x606df3).
      x = cx + Math.trunc(cos * radius - sin * sx);
      y = cy + Math.trunc(cos * sx + sin * radius);
      const from = p[14] ?? 1000,
        to = p[15] ?? 1000;
      scaleX = scaleY =
        (from +
          Math.trunc(Math.imul(to - from, Math.trunc((motionClock * 1000) / duration)) / 1000)) /
        1000;
    }
    return {x, y, scaleX, scaleY, opacity: alpha / 255, cut: weatherCut(p, t, seed)};
  };
}

function weatherCut(p: Params, t: number, seed: number) {
  const a = p[2] ?? 0,
    b = p[3] ?? 0;
  const lo = Math.min(a, b),
    count = Math.abs(a - b) + 1;
  switch (p[1] ?? 0) {
    case 0:
      return a;
    case 1: {
      const period = p[4] ?? 0;
      return period > 0 ? lo + Math.trunc((count * (t % period)) / period) : 0;
    }
    case 2:
      return lo + (particleRandom(seed ^ Math.imul(t, 2654435761))() % count);
    default:
      return 0;
  }
}

/**
 * Returns the exact G00 cut indices a weather emitter can sample
 * (mirroring `renderWeather` / native 0x605f80). When `cutCount` is
 * supplied for range modes (`p[1] === 1` with positive period or
 * `p[1] === 2`), the upper bound is clamped to `cutCount - 1`.
 */
export function siglusWeatherRequiredCuts(
  weather: Pick<Weather, 'mode' | 'params'>,
  cutCount?: number,
): number[] {
  if (weather.mode !== 1 && weather.mode !== 2) return [];
  const p = weather.params ?? {};
  const count = p[0] ?? 0;
  if (!Number.isFinite(count) || Math.trunc(count) <= 0) return [];
  let first = weatherCut(p, 0, 0);
  let last = first;
  if ((p[1] === 1 && (p[4] ?? 0) > 0) || p[1] === 2) {
    first = Math.max(0, Math.min(p[2] ?? 0, p[3] ?? 0));
    const rawLast = Math.max(p[2] ?? 0, p[3] ?? 0);
    last =
      cutCount !== undefined && Number.isFinite(cutCount)
        ? Math.min(Math.trunc(cutCount) - 1, rawLast)
        : Math.min(first + 64, rawLast);
  }
  const cuts: number[] = [];
  for (let cut = Math.max(first, 0); cut <= last; cut++) {
    cuts.push(cut);
  }
  return cuts;
}

export async function renderWeather(
  host: Host,
  name: string,
  weather: Weather,
  signal?: AbortSignal,
) {
  const {width, height} = host,
    p = weather.params;
  const rawCount = p[0] ?? 0;
  const count = Number.isFinite(rawCount) ? Math.max(0, Math.trunc(rawCount)) : 0;
  if (
    !name ||
    (weather.mode !== 1 && weather.mode !== 2) ||
    count <= 0 ||
    width <= 0 ||
    height <= 0 ||
    signal?.aborted
  )
    return;
  const cuts = new Map<number, Graphic>();
  let first = weatherCut(p, 0, 0),
    last = first;
  if ((p[1] === 1 && (p[4] ?? 0) > 0) || p[1] === 2) {
    first = Math.max(0, Math.min(p[2] ?? 0, p[3] ?? 0));
    last = Math.min((await host.graphicCutCount(name)) - 1, Math.max(p[2] ?? 0, p[3] ?? 0));
  }
  for (let cut = Math.max(first, 0); cut <= last; cut++) {
    if (signal?.aborted) return;
    const frame = await host.objectGraphic(name, cut);
    if (frame) cuts.set(cut, frame);
  }
  if (!cuts.size || signal?.aborted) return;
  const layer = document.createElement('div');
  layer.dataset.siglusWeather = name;
  layer.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;pointer-events:none;overflow:hidden`;
  let seed = weather.mode as number;
  for (const value of Object.values(p)) seed = Math.imul(seed ^ value, 16777619);
  const particles = Array.from({length: count}, (_, i) => {
    const sample = weatherParticle(weather, width, height, seed ^ Math.imul(i + 1, 0x9e3779b1));
    const node = document.createElement('div');
    node.style.cssText =
      'position:absolute;left:0px;top:0px;transform-origin:0 0;pointer-events:none';
    layer.append(node);
    let previous: Graphic | undefined;
    const copies: HTMLCanvasElement[] = [];
    return (elapsed: number) => {
      const {x, y, scaleX, scaleY, opacity, cut} = sample(elapsed);
      const frame = cuts.get(cut);
      node.style.opacity = String(frame ? opacity : 0);
      node.style.transform = `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;
      if (!frame) return;
      if (previous !== frame) {
        if (previous) node.replaceChildren();
        previous = frame;
        copies.length = 0;
      }
      // Type A emits up to four copies for a sprite straddling both seams.
      const left = frame.x - frame.centerX,
        top = frame.y - frame.centerY;
      const shift = (pos: number, offset: number, size: number, scale: number, limit: number) =>
        weather.mode !== 1 || !scale
          ? 0
          : pos + offset * scale < 0
            ? limit / scale
            : pos + (offset + size) * scale >= limit
              ? -limit / scale
              : 0;
      const sx = shift(x, left, frame.width, scaleX, width),
        sy = shift(y, top, frame.height, scaleY, height);
      let used = 0;
      for (let j = 0; j <= (sy ? 1 : 0); j++)
        for (let k = 0; k <= (sx ? 1 : 0); k++) {
          let canvas = copies[used++];
          if (!canvas) {
            canvas = siglusNode({...frame, x: left, y: top});
            canvas.style.pointerEvents = 'none';
            copies.push(canvas);
            node.append(canvas);
          }
          canvas.style.display = '';
          canvas.style.transform = `translate(${k * sx}px, ${j * sy}px)`;
        }
      for (; used < copies.length; used++) copies[used]!.style.display = 'none';
    };
  });
  let attached = false;
  let pending = 0;
  let stopLoop: (() => void) | undefined;
  let stopped = false;
  const clearParticleNodes = () => {
    if (typeof layer.replaceChildren === 'function') {
      layer.replaceChildren();
      return;
    }
    const children = (layer as unknown as {children?: unknown[]}).children;
    if (!Array.isArray(children)) return;
    for (const child of children) {
      const removable = child as {remove?: () => void; parent?: unknown};
      if (typeof removable?.remove === 'function') removable.remove();
      else if (removable && 'parent' in removable) removable.parent = null;
    }
    children.length = 0;
  };
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    stopLoop?.();
    stopLoop = undefined;
    signal?.removeEventListener?.('abort', onAbort);
    weatherDisposers.delete(layer);
    clearParticleNodes();
  };
  const onAbort = () => cleanup();
  weatherDisposers.set(layer, cleanup);
  signal?.addEventListener?.('abort', onAbort, {once: true});
  const nativeRemove = layer.remove;
  if (typeof nativeRemove === 'function') {
    layer.remove = () => {
      // Fake DOM helper append() calls remove() on unparented nodes; only a
      // real detach of a mounted layer should tear the emitter down early.
      if (layer.parentElement || layer.isConnected) cleanup();
      nativeRemove.call(layer);
    };
  }
  const realTime = weatherRealTime(weather);
  const nowOf = host.now ?? ((rt: boolean) => siglusClockNow(host.clockHost, rt));
  const step = (): boolean => {
    if (stopped) return false;
    if (signal?.aborted) {
      cleanup();
      return false;
    }
    if (layer.hidden) {
      cleanup();
      return false;
    }
    if (layer.isConnected) attached = true;
    else if (attached || ++pending > 8) {
      cleanup();
      return false;
    }
    const elapsed = Math.max(0, Math.trunc(nowOf(realTime) - weather.started));
    for (const draw of particles) draw(elapsed);
    return !stopped;
  };
  if (step() && siglusHasAnimationFrame(host.clockHost)) {
    stopLoop = siglusSubscribeFrame(host.clockHost, () => step(), {pauseWithGame: !realTime});
  }
  return layer;
}
