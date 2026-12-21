import type {G00Frame} from '../../formats/siglus/g00.js';
import {siglusRawNow} from './clock.js';
import type {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {siglusTruncateInt32} from './math.js';

export interface Graphic {
  image: CanvasImageSource;
  width: number;
  height: number;
  x: number;
  y: number;
  centerX: number;
  centerY: number;
  contentBounds?: G00Frame['contentBounds'];
  pixels?: Uint8ClampedArray;
}

export interface SiglusCaptureOptions {
  limit?: readonly [order: number, layer: number];
  overlay?: string;
  size?: readonly [width: number, height: number];
}

export interface ObjectIntEvent {
  mode: 0 | 1 | 2;
  from: number;
  target: number;
  duration: number;
  delay: number;
  easing: number;
  started: number;
  endAt: number;
  savedElapsed?: number;
  anchored?: boolean;
}

export interface ScreenEffectState {
  x?: number;
  y?: number;
  z?: number;
  mono: number;
  reverse: number;
  bright: number;
  dark: number;
  colorR: number;
  colorG: number;
  colorB: number;
  colorRate: number;
  addR: number;
  addG: number;
  addB: number;
  /** True when effect covers message/overlays (screen.effect 70.31.* or endOrder >= mwndOrder). */
  affectAll?: boolean;
  /** Active animated intEvent channels keyed by effect prop index 0..13. */
  events?: ReadonlyMap<number, ObjectIntEvent>;
}

export interface ObjectGanCheckpoint {
  file: string;
  sequence?: number;
  loop?: boolean;
  real?: boolean;
  elapsed?: number;
}

export interface DrawObject {
  type?: number;
  name: string;
  frames: (Graphic | undefined)[];
  x: number;
  y: number;
  z?: number;
  visible: boolean;
  layer?: number;
  order?: number;
  world?: number;
  transparency?: number;
  trOffsets?: number[];
  flags?: number[];
  pattern: number;
  scale?: readonly [number, number];
  scaleZ?: number;
  scaleEvents?: DrawObject['positionEvents'];
  rotateX?: number;
  rotateY?: number;
  rotateZ?: number;
  center?: readonly [number, number];
  centerZ?: number;
  centerRep?: readonly [number, number];
  centerRepZ?: number;
  colorProps?: {
    bright?: number;
    dark?: number;
    mono?: number;
    reverse?: number;
    colorR?: number;
    colorG?: number;
    colorB?: number;
    colorRate?: number;
    addR?: number;
    addG?: number;
    addB?: number;
  };
  intEvents?: Map<string, ObjectIntEvent>;
  mask?: number;
  blend?: number;
  tonecurveNo?: number;
  wipeCopy?: boolean;
  wipeErase?: boolean;
  clickDisable?: boolean;
  fogUse?: boolean;
  culling?: boolean;
  alphaTest3d?: boolean;
  alphaBlend3d?: boolean;
  lightNo?: number;
  childSortType?: number;
  emoteRepX?: number;
  emoteRepY?: number;
  emote?: {
    arg0: number;
    arg1: number;
    named0: number;
    named1: number;
    slots: {name: string; value: number}[];
  };
  rect?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    r: number;
    g: number;
    b: number;
    a: number;
  };
  positionEvents?: Partial<
    Record<
      'x' | 'y',
      {
        from: number;
        started: number;
        time: KeyframeAnimationOptions;
        savedElapsed?: number;
        anchored?: boolean;
      }
    >
  >;
  positionOffsets?: Partial<Record<'x' | 'y' | 'z', number[]>>;
  offsetEventCounts?: Partial<Record<'x' | 'y' | 'z' | 'tr', number>>;
  frameActionChannelCount?: number;
  offsetEvents?: Partial<
    Record<
      'x' | 'y',
      Map<
        number,
        {
          from: number;
          to?: number;
          started: number;
          time: KeyframeAnimationOptions;
          anchored?: boolean;
        }
      >
    >
  >;
  patternCycle?: {
    count: number;
    duration: number;
    started: number;
    savedElapsed?: number;
    anchored?: boolean;
  };
  button?: {
    id: number;
    group: number;
    groupNo?: number;
    actionNo?: number;
    seNo?: number;
    buttonCall?: {scene: string; command: string};
  };
  buttonCall?: {scene: string; command: string};
  children?: Map<number, DrawObject>;
  childCount?: number;
  movie?: SiglusOmvPlayback;
  movieMeta?: {loop: boolean; autoFree: boolean; readyOnly: boolean; realTime?: boolean};
  text?: {
    value: string;
    font?: string;
    size: number;
    bold: boolean;
    shadow: number;
    spaceX?: number;
    spaceY?: number;
    maxChars?: number;
    color?: number;
    shadowColor?: number;
    outlineColor?: number;
    shadowMode?: number;
  };
  weather?: {mode: 0 | 1 | 2; params: Record<number, number>; started: number};
  gan?: ObjectGanCheckpoint & {started?: number};
  number?: {
    value: number;
    ketaMax: number;
    dispZero: number;
    dispSign: number;
    tumeruSign: number;
    spaceMod: number;
    space: number;
  };
  clip?: [number, number, number, number, number];
  sourceClipEnabled?: boolean;
  sourceClipBounds?: [number, number, number, number];
  renderFlags?: number;
  pushKeep?: number;
  alphaTest?: number;
  disabled?: boolean;
  buttonState?: 'normal' | 'select' | 'disable';
  slotId?: number;
  opacity?: [target: number, duration: number, delay: number, easing: number, start: number];
  opacityStarted?: number;
  opacityElapsed?: number;
  horizontalMotion?: {
    from: number;
    duration: number;
    delay: number;
    easing: number;
    started: number;
    savedElapsed?: number;
    anchored?: boolean;
  };
  movement?: [target: number, duration: number, delay: number, easing: number, start: number];
  movementStarted?: number;
  movementElapsed?: number;
}

export interface SiglusGanCheckpoint {
  slot?: number;
  name: string;
  sequence: number;
  loop: boolean;
  x: number;
  y: number;
  elapsed: number;
}

export interface SiglusMovieEffectCheckpoint {
  slot: number;
  name: string;
  layer: number;
  scale: readonly [number, number];
  loop: boolean;
  elapsed: number;
}

export interface SiglusRectangleEffectCheckpoint {
  slot: number;
  layer: number;
  rectangles: readonly (readonly [x: number, y: number, width: number, height: number])[];
  rgba: readonly [number, number, number, number];
  retire?: boolean;
}

export type BackgroundPan = {
  from: [number, number];
  to: [number, number];
  time: number;
  scale?: [number, number];
};

export type SiglusBackground = {name: string; pan?: BackgroundPan};

export interface SiglusCastPlacement {
  position: [x: number, y: number];
  drawOrder?: [layer: number, objectId: number];
}

export interface SiglusFrameAction {
  id: number;
  type: string;
  state: number | undefined;
  slot: number | undefined;
  sound: number;
  call: string | undefined;
}

export interface SerializedDrawObject {
  type?: number;
  name: string;
  x: number;
  y: number;
  z?: number;
  visible: boolean;
  layer?: number;
  order?: number;
  world?: number;
  transparency?: number;
  opacity?: {values: NonNullable<DrawObject['opacity']>; elapsed: number};
  trOffsets?: number[];
  flags?: number[];
  pattern: number;
  scale?: [number, number];
  scaleZ?: number;
  scaleEvents?: Partial<
    Record<'x' | 'y', {from: number; elapsed: number; loop?: true; time: KeyframeAnimationOptions}>
  >;
  rotateX?: number;
  rotateY?: number;
  rotateZ?: number;
  center?: [number, number];
  centerZ?: number;
  centerRep?: [number, number];
  centerRepZ?: number;
  colorProps?: DrawObject['colorProps'];
  intEvents?: [
    string,
    {
      mode: 0 | 1 | 2;
      from: number;
      target: number;
      duration: number;
      delay: number;
      easing: number;
      elapsed: number;
    },
  ][];
  mask?: number;
  blend?: number;
  tonecurveNo?: number;
  wipeCopy?: boolean;
  wipeErase?: boolean;
  clickDisable?: boolean;
  fogUse?: boolean;
  culling?: boolean;
  alphaTest3d?: boolean;
  alphaBlend3d?: boolean;
  lightNo?: number;
  childSortType?: number;
  emoteRepX?: number;
  emoteRepY?: number;
  emote?: DrawObject['emote'];
  rect?: DrawObject['rect'];
  positionEvents?: Partial<
    Record<'x' | 'y', {from: number; elapsed: number; loop?: true; time: KeyframeAnimationOptions}>
  >;
  positionOffsets?: DrawObject['positionOffsets'];
  offsetEventCounts?: DrawObject['offsetEventCounts'];
  offsetEvents?: Partial<
    Record<
      'x' | 'y',
      [
        number,
        {
          from: number;
          to?: number;
          loop?: true;
          elapsed: number;
          time: KeyframeAnimationOptions;
        },
      ][]
    >
  >;
  patternCycle?: {count: number; duration: number; elapsed: number};
  frameActionChannelCount?: number;
  button?: DrawObject['button'];
  buttonCall?: {scene: string; command: string};
  childCount?: number;
  children?: [number, SerializedDrawObject][];
  movieMeta?: DrawObject['movieMeta'];
  moviePlayback?: {rawTime: number; playing: boolean};
  text?: DrawObject['text'];
  weather?: {mode: 0 | 1 | 2; params: Record<number, number>; elapsed?: number};
  gan?: ObjectGanCheckpoint;
  number?: DrawObject['number'];
  clip?: [number, number, number, number, number];
  /** Bounds saved by older browser builds before the clip command shared the property fields. */
  sourceClip?: [number, number, number, number];
  sourceClipEnabled?: boolean;
  sourceClipBounds?: [number, number, number, number];
  renderFlags?: number;
  pushKeep?: number;
  alphaTest?: number;
  disabled?: boolean;
  buttonState?: 'normal' | 'select' | 'disable';
  horizontalMotion?: {
    from: number;
    duration: number;
    delay: number;
    easing: number;
    elapsed: number;
  };
  movement?: {values: NonNullable<DrawObject['movement']>; elapsed: number};
}

// Script-driven particles change several properties per tick. Only patch
// independent sprites whose styles are not also controlled by an animation.
export function canPatchSprite(object: DrawObject): boolean {
  return Boolean(
    object.pattern >= 0 &&
    (object.frames?.[object.pattern] || (object.type === 2 && object.name)) &&
    !object.children &&
    !object.button &&
    !object.text &&
    !object.movie &&
    !object.gan &&
    !object.weather &&
    !object.patternCycle &&
    object.mask === undefined &&
    !object.clip?.[0] &&
    !object.positionEvents &&
    !object.offsetEvents &&
    !object.scaleEvents &&
    !object.movement &&
    !object.horizontalMotion &&
    !object.opacity &&
    !object.intEvents?.size,
  );
}

export function emptyDrawObject(): DrawObject {
  return {
    name: '',
    frames: [],
    x: 0,
    y: 0,
    pattern: 0,
    visible: false,
  };
}

/**
 * Pixel-exact D3D9 D3DBLENDOP_REVSUBTRACT (blend mode 2) for composite G00 layers:
 * dstRGB = max(0, dstRGB - trunc(srcRGB * srcA / 255)), preserving dstA.
 */
export function compositeReverseSubtract(
  dstData: Uint8ClampedArray,
  dstWidth: number,
  dstHeight: number,
  srcData: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  drawX: number,
  drawY: number,
): void {
  const ox = Math.trunc(drawX);
  const oy = Math.trunc(drawY);
  const x0 = Math.max(0, ox);
  const y0 = Math.max(0, oy);
  const x1 = Math.min(dstWidth, ox + srcWidth);
  const y1 = Math.min(dstHeight, oy + srcHeight);
  for (let y = y0; y < y1; y++) {
    const sy = y - oy;
    for (let x = x0; x < x1; x++) {
      const sx = x - ox;
      const si = (sy * srcWidth + sx) * 4;
      const sa = srcData[si + 3]!;
      if (sa === 0) continue;
      const di = (y * dstWidth + x) * 4;
      dstData[di] = Math.max(0, dstData[di]! - Math.trunc((srcData[si]! * sa) / 255));
      dstData[di + 1] = Math.max(0, dstData[di + 1]! - Math.trunc((srcData[si + 1]! * sa) / 255));
      dstData[di + 2] = Math.max(0, dstData[di + 2]! - Math.trunc((srcData[si + 2]! * sa) / 255));
    }
  }
}

/**
 * Evaluates a Siglus object intEvent at timestamp `now`, returning undefined once a one-shot event finishes.
 * Matches native 1.1.141.3 0x5d3d40: signed elapsed = (now - started) - delay, integer truncation via Math.trunc.
 */
export function evalObjectIntEvent(ev: ObjectIntEvent, now: number): number | undefined {
  // Native 0x5d3d53..0x5d3d56: cur_time and delay are int32 milliseconds (mov edx,[ecx+8]; sub edx,[ecx+10]).
  let t = (Math.trunc(now - ev.started) - (ev.delay | 0)) | 0;
  if (ev.mode === 0 && t >= ev.duration) return undefined;
  if (t <= 0) return ev.from;
  // Native 0x5d3d40: mode1/2 take signed idiv remainders (0x5d3d8c/0x5d3d9b).
  if (ev.duration === 0) return ev.target;
  if (ev.mode === 1) {
    t = t % ev.duration;
  } else if (ev.mode === 2) {
    // 0x5d3d97..0x5d3da7 doubles in 32 bits before signed IDIV and
    // tests the sign of the wrapped difference before reflecting the phase.
    const period = (ev.duration * 2) | 0;
    if (period === 0) return ev.target; // Same safe fallback as a zero duration.
    t %= period;
    if (((t - ev.duration) | 0) > 0) t = (period - t) | 0;
  }
  const delta = (ev.target - ev.from) | 0;
  if (ev.easing === 0) return siglusTruncateInt32((delta * t) / ev.duration + ev.from);
  if (ev.easing === 1)
    return siglusTruncateInt32((delta * t * t) / ev.duration / ev.duration + ev.from);
  if (ev.easing === 2) {
    const rem = (t - ev.duration) | 0;
    return siglusTruncateInt32(ev.target - (delta * rem * rem) / ev.duration / ev.duration);
  }
  return undefined;
}

export function objectGanElapsed(gan: NonNullable<DrawObject['gan']>, now: number): number {
  return (gan.elapsed ?? 0) + (gan.started === undefined ? 0 : Math.max(0, now - gan.started));
}

export function serializeDrawObject(
  object: DrawObject,
  now = siglusRawNow(),
): SerializedDrawObject {
  const opacityElapsed =
    object.opacityStarted === undefined
      ? (object.opacityElapsed ?? 0)
      : Math.max(0, now - object.opacityStarted);
  const offsetEvents: NonNullable<SerializedDrawObject['offsetEvents']> = {};
  for (const axis of ['x', 'y'] as const) {
    const events = object.offsetEvents?.[axis];
    if (!events?.size) continue;
    for (const [index, event] of events) {
      const elapsed = Math.max(0, now - event.started);
      const infinite = event.time.iterations === Infinity;
      if (
        !infinite &&
        elapsed + 1e-6 >= Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)
      )
        continue;
      (offsetEvents[axis] ??= []).push([
        index,
        {
          from: event.from,
          ...(event.to !== undefined ? {to: event.to} : {}),
          elapsed,
          // JSON encodes Infinity as null. Keep the loop flag outside WAAPI options.
          ...(infinite ? {loop: true as const} : {}),
          time: infinite ? {...event.time, iterations: undefined} : {...event.time},
        },
      ]);
    }
  }
  const serializeAxisEvents = (
    events?: DrawObject['positionEvents'],
  ): SerializedDrawObject['positionEvents'] => {
    if (!events) return undefined;
    const out: NonNullable<SerializedDrawObject['positionEvents']> = {};
    for (const axis of ['x', 'y'] as const) {
      const ev = events[axis];
      if (!ev) continue;
      const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
      const infinite = ev.time.iterations === Infinity;
      if (!infinite && elapsed + 1e-6 >= Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0))
        continue;
      // JSON encodes Infinity as null. Keep the loop flag outside WAAPI
      // options, mirroring offsetEvents above: the native per-object save
      // leaf 0x5f67e0 copies whole event blocks (loop/clock fields intact),
      // and the evaluator at 0x5d3d40 never expires perpetual events.
      out[axis] = infinite
        ? {from: ev.from, elapsed, loop: true as const, time: {...ev.time, iterations: undefined}}
        : {from: ev.from, elapsed, time: {...ev.time}};
    }
    return out.x || out.y ? out : undefined;
  };
  const intEvents: NonNullable<SerializedDrawObject['intEvents']> = [];
  for (const [key, ev] of object.intEvents ?? []) {
    const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
    if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
    intEvents.push([
      key,
      {
        mode: ev.mode,
        from: ev.from,
        target: ev.target,
        duration: ev.duration,
        delay: ev.delay,
        easing: ev.easing,
        elapsed,
      },
    ]);
  }
  const horizontalElapsed = object.horizontalMotion
    ? (object.horizontalMotion.savedElapsed ?? Math.max(0, now - object.horizontalMotion.started))
    : 0;
  const movementElapsed = object.movement
    ? (object.movementElapsed ??
      (object.movementStarted === undefined ? 0 : Math.max(0, now - object.movementStarted)))
    : 0;
  return {
    type: object.type,
    name: object.name,
    x: object.x,
    y: object.y,
    z: object.z,
    visible: object.visible,
    layer: object.layer,
    order: object.order,
    world: object.world,
    transparency: object.transparency,
    // 1.1.137.0 saves and restores the active transparency event at 0x5e90a2 and 0x5ea941.
    opacity:
      object.opacity && opacityElapsed < object.opacity[1] + object.opacity[2]
        ? {values: [...object.opacity], elapsed: opacityElapsed}
        : undefined,
    trOffsets: object.trOffsets?.slice(),
    flags: object.flags?.slice(),
    pattern: object.pattern,
    scale: object.scale ? [object.scale[0], object.scale[1]] : undefined,
    scaleZ: object.scaleZ,
    scaleEvents: serializeAxisEvents(object.scaleEvents),
    rotateX: object.rotateX,
    rotateY: object.rotateY,
    rotateZ: object.rotateZ,
    center: object.center ? [object.center[0], object.center[1]] : undefined,
    centerZ: object.centerZ,
    centerRep: object.centerRep ? [object.centerRep[0], object.centerRep[1]] : undefined,
    centerRepZ: object.centerRepZ,
    colorProps: object.colorProps ? {...object.colorProps} : undefined,
    intEvents: intEvents.length ? intEvents : undefined,
    mask: object.mask,
    blend: object.blend,
    tonecurveNo: object.tonecurveNo,
    wipeCopy: object.wipeCopy,
    wipeErase: object.wipeErase,
    clickDisable: object.clickDisable,
    fogUse: object.fogUse,
    culling: object.culling,
    alphaTest3d: object.alphaTest3d,
    alphaBlend3d: object.alphaBlend3d,
    lightNo: object.lightNo,
    childSortType: object.childSortType,
    emoteRepX: object.emoteRepX,
    emoteRepY: object.emoteRepY,
    emote: object.emote
      ? {...object.emote, slots: object.emote.slots.map((slot) => ({...slot}))}
      : undefined,
    rect: object.rect ? {...object.rect} : undefined,
    positionEvents: serializeAxisEvents(object.positionEvents),
    positionOffsets: object.positionOffsets
      ? {
          x: object.positionOffsets.x?.slice(),
          y: object.positionOffsets.y?.slice(),
          ...(object.positionOffsets.z ? {z: object.positionOffsets.z.slice()} : {}),
        }
      : undefined,
    offsetEventCounts: object.offsetEventCounts && {...object.offsetEventCounts},
    offsetEvents: offsetEvents.x || offsetEvents.y ? offsetEvents : undefined,
    patternCycle: object.patternCycle
      ? {
          count: object.patternCycle.count,
          duration: object.patternCycle.duration,
          elapsed:
            object.patternCycle.savedElapsed ?? Math.max(0, now - object.patternCycle.started),
        }
      : undefined,
    frameActionChannelCount: object.frameActionChannelCount,
    button: object.button ? {...object.button} : undefined,
    buttonCall: object.buttonCall ? {...object.buttonCall} : undefined,
    childCount: object.childCount,
    children: object.children?.size
      ? [...object.children].map(([id, child]) => [id, serializeDrawObject(child, now)])
      : undefined,
    movieMeta: object.movieMeta ? {...object.movieMeta} : undefined,
    moviePlayback: object.movie
      ? {rawTime: object.movie.rawTime, playing: object.movie.playing}
      : undefined,
    text: object.text ? {...object.text} : undefined,
    // The emitter clock rides along (elapsed since `started`): the
    // particle sampler is a pure function of elapsed (0x605e10 phase
    // advance), so rebasing `started` on load reproduces the exact
    // mid-emission particle field instead of restarting it.
    weather: object.weather
      ? {
          mode: object.weather.mode,
          params: {...object.weather.params},
          elapsed: Math.max(0, now - (object.weather.started ?? now)),
        }
      : undefined,
    gan: object.gan
      ? {
          file: object.gan.file,
          sequence: object.gan.sequence,
          loop: object.gan.loop,
          real: object.gan.real,
          // Siglus 1.1.134.0 saves and restores the GAN clock at 0x68801d and 0x688242.
          elapsed:
            object.gan.sequence === undefined
              ? undefined
              : Math.floor(objectGanElapsed(object.gan, now)),
        }
      : undefined,
    number: object.number ? {...object.number} : undefined,
    clip: object.clip ? [...object.clip] : undefined,
    sourceClipEnabled: object.sourceClipEnabled,
    sourceClipBounds: object.sourceClipBounds ? [...object.sourceClipBounds] : undefined,
    renderFlags: object.renderFlags,
    pushKeep: object.pushKeep,
    alphaTest: object.alphaTest,
    disabled: object.disabled,
    buttonState: object.buttonState,
    horizontalMotion:
      object.horizontalMotion &&
      horizontalElapsed + 1e-6 < object.horizontalMotion.duration + object.horizontalMotion.delay
        ? {
            from: object.horizontalMotion.from,
            duration: object.horizontalMotion.duration,
            delay: object.horizontalMotion.delay,
            easing: object.horizontalMotion.easing,
            elapsed: horizontalElapsed,
          }
        : undefined,
    movement:
      object.movement && movementElapsed + 1e-6 < object.movement[1] + object.movement[2]
        ? {values: [...object.movement], elapsed: movementElapsed}
        : undefined,
  };
}

export function orderedObjects(
  objects: ReadonlyMap<number, DrawObject>,
  assignSlotId = false,
  childSortType = 0,
  includeHidden?: (object: DrawObject) => boolean,
): DrawObject[] {
  const visible: [number, DrawObject][] = [];
  objects.forEach((object, slot) => {
    if (object.visible || includeHidden?.(object)) visible.push([slot, object]);
  });
  return visible
    .sort(
      ([a, first], [b, second]) =>
        (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||
        (first.order ?? 0) - (second.order ?? 0) ||
        (first.layer ?? 0) - (second.layer ?? 0) ||
        a - b,
    )
    .map(([id, object]) => {
      if (assignSlotId) object.slotId = id;
      return object;
    });
}

export interface SiglusEventAnchorSets {
  anchoredOpacities?: WeakSet<NonNullable<DrawObject['opacity']>>;
  anchoredMovements?: WeakSet<NonNullable<DrawObject['movement']>>;
}

/**
 * Native 1.1.141.3 0x5d3d40: completed one-shot events (loop_type==0, cur_time-delay>=duration)
 * transition to loop_type=-1 so create_copy_from and subsequent wipes never replay them.
 */
export function pruneExpiredSiglusObjectEvents(
  anchors: SiglusEventAnchorSets,
  object: DrawObject,
  now: number,
): void {
  if (object.opacity && anchors.anchoredOpacities?.has(object.opacity)) {
    const elapsed =
      object.opacityElapsed ??
      (object.opacityStarted !== undefined ? Math.max(0, now - object.opacityStarted) : 0);
    if (elapsed >= object.opacity[1] + object.opacity[2]) {
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
    }
  }
  if (object.movement && anchors.anchoredMovements?.has(object.movement)) {
    const elapsed =
      object.movementElapsed ??
      (object.movementStarted !== undefined ? Math.max(0, now - object.movementStarted) : 0);
    if (elapsed >= object.movement[1] + object.movement[2]) {
      object.movement = undefined;
      object.movementStarted = undefined;
      object.movementElapsed = undefined;
    }
  }
  if (object.horizontalMotion?.anchored) {
    const elapsed =
      object.horizontalMotion.savedElapsed ?? Math.max(0, now - object.horizontalMotion.started);
    if (elapsed >= object.horizontalMotion.duration + object.horizontalMotion.delay) {
      object.horizontalMotion = undefined;
    }
  }
  for (const [field, map] of [
    ['positionEvents', object.positionEvents],
    ['scaleEvents', object.scaleEvents],
  ] as const) {
    if (!map) continue;
    for (const axis of ['x', 'y'] as const) {
      const ev = map[axis];
      if (!ev?.anchored || ev.time.iterations === Infinity) continue;
      const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
      const total = Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0);
      if (elapsed >= total) delete map[axis];
    }
    if (!map.x && !map.y) object[field] = undefined;
  }
  if (object.offsetEvents) {
    for (const axis of ['x', 'y'] as const) {
      const map = object.offsetEvents[axis];
      if (!map) continue;
      for (const [idx, ev] of [...map]) {
        if (!ev.anchored || ev.time.iterations === Infinity) continue;
        const elapsed = Math.max(0, now - ev.started);
        const total = Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0);
        if (elapsed >= total) map.delete(idx);
      }
      if (!map.size) delete object.offsetEvents[axis];
    }
    if (!object.offsetEvents.x && !object.offsetEvents.y) object.offsetEvents = undefined;
  }
  if (object.intEvents) {
    for (const [key, ev] of [...object.intEvents]) {
      if (ev.mode !== 0 || !ev.anchored) continue;
      const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
      if (elapsed >= ev.duration + ev.delay) object.intEvents.delete(key);
    }
  }
  if (object.children) {
    for (const child of object.children.values())
      pruneExpiredSiglusObjectEvents(anchors, child, now);
  }
}

/**
 * Anchors unanchored back-stage events to `now` on wipe while keeping already-anchored
 * front-stage events (copied via create_copy_from or wipeCopy) on their live clock.
 */
export function reanchorSiglusObjectEvents(
  anchors: SiglusEventAnchorSets,
  object: DrawObject,
  now: number,
): void {
  if (
    (object.opacityStarted !== undefined ||
      (object.opacityElapsed !== undefined && object.opacity)) &&
    (!object.opacity || !anchors.anchoredOpacities?.has(object.opacity))
  ) {
    // A staged (unanchored) restore carries only opacityElapsed; like the
    // axis events below it starts fresh when the wipe promotes the object.
    object.opacityStarted = now;
    object.opacityElapsed = undefined;
    if (object.opacity) (anchors.anchoredOpacities ??= new WeakSet()).add(object.opacity);
  }
  if (
    object.movementStarted !== undefined &&
    (!object.movement || !anchors.anchoredMovements?.has(object.movement))
  ) {
    object.movementStarted = now;
    object.movementElapsed = undefined;
    if (object.movement) (anchors.anchoredMovements ??= new WeakSet()).add(object.movement);
  }
  if (object.horizontalMotion && !object.horizontalMotion.anchored) {
    object.horizontalMotion.started = now;
    object.horizontalMotion.savedElapsed = undefined;
    object.horizontalMotion.anchored = true;
  }
  if (object.patternCycle && !object.patternCycle.anchored) {
    object.patternCycle.started = now;
    object.patternCycle.savedElapsed = undefined;
    object.patternCycle.anchored = true;
  }
  for (const ev of [
    object.positionEvents?.x,
    object.positionEvents?.y,
    object.scaleEvents?.x,
    object.scaleEvents?.y,
  ]) {
    if (ev && !ev.anchored) {
      ev.started = now;
      ev.savedElapsed = undefined;
      ev.anchored = true;
    }
  }
  for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
    for (const ev of map?.values() ?? []) {
      if (!ev.anchored) {
        ev.started = now;
        ev.anchored = true;
      }
    }
  }
  for (const ev of object.intEvents?.values() ?? []) {
    if (!ev.anchored) {
      ev.started = now;
      ev.savedElapsed = undefined;
      ev.anchored = true;
      if (ev.mode === 0) ev.endAt = now + ev.duration + ev.delay;
    }
  }
  if (object.children) {
    for (const child of object.children.values()) reanchorSiglusObjectEvents(anchors, child, now);
  }
}

export function copySiglusDrawObject(
  anchors: SiglusEventAnchorSets,
  object: DrawObject,
): DrawObject {
  const copiedOpacity = object.opacity
    ? ([...object.opacity] as NonNullable<DrawObject['opacity']>)
    : undefined;
  if (copiedOpacity && object.opacity && anchors.anchoredOpacities?.has(object.opacity)) {
    (anchors.anchoredOpacities ??= new WeakSet()).add(copiedOpacity);
  }
  const copiedMovement = object.movement
    ? ([...object.movement] as NonNullable<DrawObject['movement']>)
    : undefined;
  if (copiedMovement && object.movement && anchors.anchoredMovements?.has(object.movement)) {
    (anchors.anchoredMovements ??= new WeakSet()).add(copiedMovement);
  }
  return {
    ...object,
    text: object.text && {...object.text},
    number: object.number && {...object.number},
    opacity: copiedOpacity,
    weather: object.weather && {...object.weather, params: {...object.weather.params}},
    gan: object.gan && {...object.gan},
    rect: object.rect && {...object.rect},
    movieMeta: object.movieMeta && {...object.movieMeta},
    button: object.button && {...object.button},
    buttonCall: object.buttonCall && {...object.buttonCall},
    flags: object.flags?.slice(),
    trOffsets: object.trOffsets?.slice(),
    scale: object.scale && ([...object.scale] as [number, number]),
    center: object.center && ([...object.center] as [number, number]),
    centerRep: object.centerRep && ([...object.centerRep] as [number, number]),
    sourceClipBounds:
      object.sourceClipBounds && ([...object.sourceClipBounds] as [number, number, number, number]),
    colorProps: object.colorProps && {...object.colorProps},
    intEvents: object.intEvents && new Map([...object.intEvents].map(([k, v]) => [k, {...v}])),
    clip: object.clip && [...object.clip],
    positionOffsets: object.positionOffsets && {
      x: object.positionOffsets.x?.slice(),
      y: object.positionOffsets.y?.slice(),
      ...(object.positionOffsets.z ? {z: object.positionOffsets.z.slice()} : {}),
    },
    offsetEventCounts: object.offsetEventCounts && {...object.offsetEventCounts},
    positionEvents: object.positionEvents && {
      x: object.positionEvents.x && {
        ...object.positionEvents.x,
        time: {...object.positionEvents.x.time},
      },
      y: object.positionEvents.y && {
        ...object.positionEvents.y,
        time: {...object.positionEvents.y.time},
      },
    },
    scaleEvents: object.scaleEvents && {
      x: object.scaleEvents.x && {...object.scaleEvents.x, time: {...object.scaleEvents.x.time}},
      y: object.scaleEvents.y && {...object.scaleEvents.y, time: {...object.scaleEvents.y.time}},
    },
    horizontalMotion: object.horizontalMotion && {...object.horizontalMotion},
    movement: copiedMovement,
    offsetEvents: object.offsetEvents && {
      x:
        object.offsetEvents.x &&
        new Map([...object.offsetEvents.x].map(([k, v]) => [k, {...v, time: {...v.time}}])),
      y:
        object.offsetEvents.y &&
        new Map([...object.offsetEvents.y].map(([k, v]) => [k, {...v, time: {...v.time}}])),
    },
    children: object.children && copySiglusDrawObjects(anchors, object.children),
  };
}

export function copySiglusDrawObjects(
  anchors: SiglusEventAnchorSets,
  objects: ReadonlyMap<number, DrawObject>,
): Map<number, DrawObject> {
  return new Map([...objects].map(([id, object]) => [id, copySiglusDrawObject(anchors, object)]));
}
