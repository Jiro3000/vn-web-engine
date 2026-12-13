import type {DrawObject, Graphic} from './object-events.js';
import {siglusNode} from './display-graphics.js';

type Weather = NonNullable<DrawObject['weather']>;
type Params = Weather['params'];
type Host = {
  width: number;
  height: number;
  objectGraphic(name: string, cut: number): Promise<Graphic | undefined>;
  graphicCutCount(name: string): Promise<number>;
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
  return divisor ? Math.trunc(Math.fround(Math.fround(1000 / divisor) * Math.fround(t))) : 0;
}

function wrap(value: number, size: number) {
  return value > 0 ? value % size : size - (-value % size);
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
  const travel = Math.trunc((speed * distance) / 1000);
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
      const acceleration = a.dx ? f(f(f(f(1000 / a.dx) / a.dx) * t) * t) : 0;
      const radius = a.radius + acceleration + sy;
      const theta = (a.angle / 10 + ((a.twist / 10) * radius) / 1000) * f(Math.PI / 180);
      const sin = Math.sin(theta),
        cos = Math.cos(theta);
      x = cx + Math.trunc(sin * radius - cos * sx);
      y = cy + Math.trunc(sin * sx + cos * radius);
      const from = p[14] ?? 1000,
        to = p[15] ?? 1000;
      scaleX = scaleY =
        (from + Math.trunc(((to - from) * Math.trunc((t * 1000) / duration)) / 1000)) / 1000;
    }
    return {x, y, scaleX, scaleY, opacity: opacity / 255, cut: weatherCut(p, t, seed)};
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

export async function renderWeather(
  host: Host,
  name: string,
  weather: Weather,
  signal?: AbortSignal,
) {
  const {width, height} = host,
    p = weather.params;
  const count = p[0] ?? 0;
  if (!name || count <= 0 || width <= 0 || height <= 0) return;
  const cuts = new Map<number, Graphic>();
  let first = weatherCut(p, 0, 0),
    last = first;
  if ((p[1] === 1 && (p[4] ?? 0) > 0) || p[1] === 2) {
    first = Math.max(0, Math.min(p[2] ?? 0, p[3] ?? 0));
    last = Math.min((await host.graphicCutCount(name)) - 1, Math.max(p[2] ?? 0, p[3] ?? 0));
  }
  for (let cut = Math.max(first, 0); cut <= last; cut++) {
    const frame = await host.objectGraphic(name, cut);
    if (frame) cuts.set(cut, frame);
  }
  if (!cuts.size) return;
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
  const tick = () => {
    if (signal?.aborted) return;
    if (layer.isConnected) attached = true;
    else if (attached || ++pending > 8) return;
    const elapsed = Math.max(0, Math.trunc(performance.now() - weather.started));
    for (const draw of particles) draw(elapsed);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
  };
  tick();
  return layer;
}
