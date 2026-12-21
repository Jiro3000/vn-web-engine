import type {ByteSource} from '../../core/source.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {parseObjectFlags} from './mwnd.js';
import type {DrawObject, Graphic, ObjectIntEvent, SerializedDrawObject} from './object-events.js';
import type {SiglusHistoryEntry} from './text-layout.js';

/**
 * Save-slot addressing, bounds, newest-slot selection, history attachment and
 * DrawObject deserialization, extracted from player.ts.
 *
 * Native counterparts in SiglusEngine 1.1.141.3 (anemoi, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28):
 * Gameexe loader presets 0x696318 and validators 0x69cc29..0x69ce2b over
 * fields +0x1482c (SAVE.CNT), +0x14830 (QUICK_SAVE.CNT), +0x14834
 * (END_SAVE.CNT), +0x14838 (INNER_SAVE.CNT), +0x1483c (SAVE_HISTORY.CNT),
 * +0x14840 (MESSAGE_BACK_SAVE.CNT), +0x14848 (SEL_SAVE.CNT); %d leaf
 * 0x6be110; validator 0x6a2d80 (min <= val <= max); unified-slot getter
 * 0x6b2360 / bounds leaf 0x660cf0; newest scans 0x6b2630 (overall save),
 * 0x6b26e0 (overall quick), 0x65d040 (ranged save), 0x65d130 (ranged
 * quick), compare leaf 0x65c760; append_dir/name cases 0x56b721/0x56b763
 * (save, record +0x28/+0x228) and 0x56bd71/0x56bdbe (quick).
 *
 * All functions take the player state directly (plain-object `.call()`
 * compatible): they read/write fields on `state` and never invoke helper
 * methods through a receiver, except an own-property `localCaptureGraphic`
 * stub on a state double, which is honored (see siglusLocalCaptureGraphic).
 */

export type SiglusSlotChange<T> = [slots: Map<number, T>, index: number, save: T | undefined];

export interface SiglusSlotSave {
  timestamp?: number;
  title?: string;
  comment?: string;
  appendDir?: string;
  appendName?: string;
  history?: SiglusHistoryEntry[];
  historyPoints?: [number, unknown][];
  historyCurrentIndex?: number;
  historyNext?: boolean;
}

export interface SiglusSaveSlotDisplay {
  rectangle(
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    x?: number,
    y?: number,
  ): Graphic;
  numberGraphic(
    name: string,
    spec: NonNullable<DrawObject['number']>,
  ): Promise<Graphic | undefined>;
  objectGraphic(name: string, pattern: number): Promise<Graphic | undefined>;
  capturedGraphic(bytes: Uint8Array, bmp?: boolean): Promise<Graphic>;
}

export interface SiglusSaveSlotState<TSave = SiglusSlotSave, TPoint = unknown> {
  game?: {
    config?: ReadonlyMap<string, string>;
    files?: ReadonlyMap<string, ByteSource>;
    appendDir?: string;
    appendName?: string;
  };
  saves?: Map<number, TSave>;
  quickSaves?: Map<number, TSave>;
  endSaves?: Map<number, TSave>;
  innerSaves?: Map<number, TSave>;
  backlog?: SiglusHistoryEntry[];
  historyNext?: boolean;
  historyPoints?: WeakMap<SiglusHistoryEntry, TPoint>;
  msgbackCurrentPoint?: TPoint;
  display?: SiglusSaveSlotDisplay;
  controller?: {signal: AbortSignal};
  objectMovies?: Set<SiglusOmvPlayback>;
  anchoredOpacities?: WeakSet<NonNullable<DrawObject['opacity']>>;
  anchoredMovements?: WeakSet<NonNullable<DrawObject['movement']>>;
  saveStore?: {snapshot(): Promise<ReadonlyMap<string, Uint8Array>>};
  localCaptureGraphic?: (name: string) => Promise<Graphic | undefined>;
}

const EMPTY_SLOTS = new Map<number, never>();

/**
 * Native %d leaf 0x6be110: skip C whitespace, optional sign, ASCII digit
 * prefix accumulated in int32 (lea/imul at 0x6be24c..0x6be262 wraps).
 * Returns undefined when there is no digit (sscanf-style failure).
 */
export function siglusParseConfigInt32(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  let i = 0;
  while (i < raw.length && ' \t\n\v\f\r'.includes(raw[i]!)) i++;
  let sign = 1;
  if (raw[i] === '+') i++;
  else if (raw[i] === '-') {
    sign = -1;
    i++;
  }
  let acc = 0;
  let digits = 0;
  while (i < raw.length) {
    const digit = raw.charCodeAt(i) - 0x30;
    if (digit < 0 || digit > 9) break;
    acc = (Math.imul(acc, 10) + digit) | 0;
    digits++;
    i++;
  }
  if (!digits) return undefined;
  return Math.imul(acc, sign);
}

/**
 * Native Gameexe save-count fields (loader 0x69cc29..0x69ce2b, presets at
 * 0x696318: SAVE 10, QUICK 3, END 0, INNER 0, SAVE_HISTORY 100, MSG_BACK 0,
 * SEL 1): %d parse via 0x6be110, then signed range validation via 0x6a2d80
 * (0x6a2dcc cmp min>val, 0x6a2dd0 cmp val>max); parse/validation failure
 * retains the preset default.
 */
export function siglusSaveCount<TSave, TPoint>(
  state: SiglusSaveSlotState<TSave, TPoint>,
  key: string,
  preset: number,
  max: number,
  min = 0,
): number {
  const val = siglusParseConfigInt32(state.game?.config?.get(key));
  if (val === undefined) return preset;
  return val >= min && val <= max ? val : preset;
}

/**
 * OBJECT.nnn.USE / OBJECT.nnn.SAVE gates (init word 0x101 at 0x696b20:
 * both bytes preset 1 for 0x400 entries; loader 'USE = %d' at 0xa766f0 ->
 * byte +0x22420 and 'SAVE = %d' at 0xa77104 -> byte +0x22421, setne on the
 * 0x6be110-parsed int32 at 0x69e49b/0x69e4db, stored only when the scan
 * matches at 0x69e497/0x69e4d9). Save/restore serialization loops
 * (0x600cc9/0x600d39) skip objects whose USE or SAVE byte is zero. A
 * non-numeric value fails the scan and retains the preset 1, and digit
 * strings wrapping to int32 0 (e.g. 4294967296) store zero.
 */
export function siglusObjectPersisted<TSave, TPoint>(
  state: SiglusSaveSlotState<TSave, TPoint>,
  id: number,
): boolean {
  const config = state.game?.config;
  if (!config) return true;
  const {noUse, noSave} = parseObjectFlags(config);
  return !noUse.has(id) && !noSave.has(id);
}

/**
 * Unified slot addressing used by the slot browser and the bounded getter
 * 0x6b2360 (0x6b23ab..0x6b23bf: total = +0x14834 + +0x14830 + +0x1482c,
 * abs < 0 or abs >= total fails): ordinary saves occupy
 * [0, SAVE.CNT), quick saves [SAVE.CNT, SAVE.CNT+QUICK_SAVE.CNT), and the
 * end save [SAVE.CNT+QUICK_SAVE.CNT, total). siglusSaveSlotAddress keeps
 * the player fallback to the ordinary map for out-of-range numbers (only
 * reached by direct callers; siglusSaveSlot bounds-checks first, matching
 * the getter), while siglusUnifiedSlot returns undefined out of range.
 */
export function siglusSaveSlotAddress<TSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  number: number,
): [Map<number, TSave>, number] {
  const count = siglusSaveCount(state, 'SAVE.CNT', 10, 10000);
  const quickCount = siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000);
  const endCount = siglusSaveCount(state, 'END_SAVE.CNT', 0, 1);
  if (number >= count && number < count + quickCount)
    return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, number - count];
  if (number >= count + quickCount && number < count + quickCount + endCount)
    return [(state.endSaves ?? EMPTY_SLOTS) as Map<number, TSave>, number - count - quickCount];
  return [(state.saves ?? EMPTY_SLOTS) as Map<number, TSave>, number];
}

export function siglusUnifiedSlot<TSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  absRaw: number,
): [Map<number, TSave>, number] | undefined {
  // Native 0x660d5d..0x660d76 (save leaf 0x660cf0) and 0x65cf83..0x65cf97
  // (getter 0x65cf60): js fails, total <= abs fails (jle at 0x660d76).
  const saveCnt = siglusSaveCount(state, 'SAVE.CNT', 10, 10000);
  const quickCnt = siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000);
  const total = saveCnt + quickCnt + siglusSaveCount(state, 'END_SAVE.CNT', 0, 1);
  const abs = absRaw | 0;
  if (abs < 0 || abs >= total) return undefined;
  if (abs < saveCnt) return [(state.saves ?? EMPTY_SLOTS) as Map<number, TSave>, abs];
  if (abs < saveCnt + quickCnt)
    return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, abs - saveCnt];
  return [(state.endSaves ?? EMPTY_SLOTS) as Map<number, TSave>, abs - saveCnt - quickCnt];
}

export function siglusQuickUnifiedSlot<TSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  rel: number,
): [Map<number, TSave>, number] | undefined {
  // Native quick forms add SAVE.CNT to the relative quick index before the
  // unified bounds check (quick_save 0x66bf7f, quick append 0x56bd98).
  return siglusUnifiedSlot(state, ((rel | 0) + siglusSaveCount(state, 'SAVE.CNT', 10, 10000)) | 0);
}

export function siglusQuickSlotAt<TSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  rel: number,
): TSave | undefined {
  const addr = siglusQuickUnifiedSlot(state, rel);
  return addr ? addr[0].get(addr[1]) : undefined;
}

export function siglusSaveSlot<TSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  number: number,
): TSave | undefined {
  const abs = number | 0;
  const total =
    siglusSaveCount(state, 'SAVE.CNT', 10, 10000) +
    siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000) +
    siglusSaveCount(state, 'END_SAVE.CNT', 0, 1);
  if (abs < 0 || abs >= total) return undefined;
  const [slots, slot] = siglusSaveSlotAddress(state, abs);
  return slots.get(slot);
}

/**
 * Newest-slot scans. Native overall save 0x6b2630 and ranged save 0x65d040
 * bound by SAVE.CNT (+0x1482c at 0x6b2666/0x65d0b0) and visit
 * start..start+count-1, skipping slot<0 and slot>=SAVE.CNT; overall quick
 * 0x6b26e0 bounds by QUICK_SAVE.CNT (+0x14830 at 0x6b2716), visiting
 * SAVE.CNT+slot through the unified getter 0x6b2360. Ranged quick
 * 0x65d130 offsets by SAVE.CNT (0x65d1c0) through the same getter, but its
 * found test is inverted: getter success (al!=0) jumps straight to the
 * next slot at 0x65d1d8, while missing/OOB slots compare the zeroed
 * candidate record and accept on >= (equal accepts the later slot at
 * 0x65d2b5, after signed fields +8..+0x24 at 0x65d1e7..0x65d261 and the
 * UTF-16 title at +0x428 via 0x65d26c..0x65d2b3). The finite-count quick
 * form therefore returns the last missing relative slot, or -1 when none
 * in range is missing; corpus scripts only use the overall quick form
 * (syscom 170 with 0 args). Accept rule for the sane scans matches the
 * compare leaf 0x65c760 (fields +8,+0xc,+0x10,+0x18,+0x1c,+0x20,+0x24
 * lexicographic, then UTF-16 title at +0x428; exact tie accepts later).
 */
export function siglusNewestSlot<TSave extends SiglusSlotSave>(
  state: SiglusSaveSlotState<TSave, unknown>,
  slots: Map<number, TSave>,
  start = 0,
  count = Infinity,
  base = 0,
): number {
  if (count <= 0) return -1;
  const saveCnt = siglusSaveCount(state, 'SAVE.CNT', 10, 10000);
  if (base !== 0 && count !== Infinity) {
    let newest = -1;
    for (let i = 0; i < count; i++) {
      const slot = start + i;
      const addr = siglusUnifiedSlot(state, (base + slot) | 0);
      if (addr && addr[0].get(addr[1])) continue;
      newest = slot;
    }
    return newest;
  }
  const bound = base === 0 ? saveCnt : saveCnt + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000);
  const steps = count === Infinity ? bound - base : count;
  let newest = -1;
  let bestTimestamp = -Infinity;
  let bestTitle = '';
  for (let i = 0; i < steps; i++) {
    const slot = start + i;
    if (slot < 0) continue;
    const absolute = base + slot;
    if (absolute < 0 || absolute >= bound) continue;
    const save = slots.get(slot);
    if (!save) continue;
    const timestamp = save.timestamp ?? 0;
    const title = save.title ?? '';
    if (
      newest < 0 ||
      timestamp > bestTimestamp ||
      (timestamp === bestTimestamp && title >= bestTitle)
    ) {
      newest = slot;
      bestTimestamp = timestamp;
      bestTitle = title;
    }
  }
  return newest;
}

/**
 * History slice attached to a save checkpoint: the last
 * MESSAGE_BACK_SAVE.CNT backlog rows (loader 0x69cd56 over +0x14840,
 * preset 0 at 0x696346; the snapshot recorder at 0x65a905 skips history
 * entirely when the count is <= 0), with checkpoint points re-indexed
 * from 0 over the slice.
 */
export function siglusSaveHistorySlice<TPoint>(state: SiglusSaveSlotState<unknown, TPoint>): {
  history: SiglusHistoryEntry[];
  historyPoints: [number, TPoint][];
  historyCurrentIndex: number;
} {
  const backlog = state.backlog ?? [];
  const history = backlog.slice(
    Math.max(0, backlog.length - siglusSaveCount(state, 'MESSAGE_BACK_SAVE.CNT', 0, 10000)),
  );
  const historyPoints: [number, TPoint][] = [];
  // A continuation pause can be ahead of every recorded backlog point.
  // Preserve point identity across JSON and re-index it within the saved slice.
  let historyCurrentIndex = -1;
  for (const [index, entry] of history.entries()) {
    const point = state.historyPoints?.get(entry);
    if (point === undefined) continue;
    historyPoints.push([index, point]);
    if (point === state.msgbackCurrentPoint) historyCurrentIndex = index;
  }
  return {history, historyPoints, historyCurrentIndex};
}

export function siglusAttachHistoryToSave<TSave extends SiglusSlotSave, TPoint>(
  state: SiglusSaveSlotState<TSave, TPoint>,
  base: TSave,
): TSave & {
  history: SiglusHistoryEntry[];
  historyPoints: [number, TPoint][];
  historyCurrentIndex: number;
  historyNext: boolean | undefined;
} {
  return {...base, ...siglusSaveHistorySlice(state), historyNext: state.historyNext || undefined};
}

export function siglusCaptureFileKey(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const path = name.replaceAll('\\', '/').toLowerCase();
  if (
    /[<>:"|?*\u0000-\u001f]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return;
  return `capture:${path}`;
}

export async function siglusDeserializeDrawObject<TSave, TPoint>(
  state: SiglusSaveSlotState<TSave, TPoint>,
  saved: SerializedDrawObject,
  anchored = false,
): Promise<DrawObject> {
  const now = siglusGameNow(state as unknown as SiglusClockState);
  // Front-stage clocks run from now - elapsed. Only staged events retain
  // a fixed elapsed value while waiting for the next wipe to start them.
  const sourceClipBounds = saved.sourceClip ?? saved.sourceClipBounds;
  const restoreAxisEvents = (
    savedEvents?: SerializedDrawObject['positionEvents'],
  ): DrawObject['positionEvents'] => {
    if (!savedEvents) return undefined;
    const out: NonNullable<DrawObject['positionEvents']> = {};
    for (const axis of ['x', 'y'] as const) {
      const ev = savedEvents[axis];
      if (ev)
        out[axis] = {
          from: ev.from,
          started: now - ev.elapsed,
          // Version 1 slots used JSON null for an infinite iteration count.
          time:
            ev.loop || ev.time.iterations === null
              ? {...ev.time, iterations: Infinity}
              : {...ev.time},
          ...(anchored ? {anchored: true} : {savedElapsed: ev.elapsed}),
        };
    }
    return out.x || out.y ? out : undefined;
  };
  const offsetEvents: NonNullable<DrawObject['offsetEvents']> = {};
  if (saved.offsetEvents) {
    for (const axis of ['x', 'y'] as const) {
      const events = saved.offsetEvents[axis];
      if (events?.length)
        offsetEvents[axis] = new Map(
          events.map(([index, event]) => [
            index,
            {
              from: event.from,
              ...(event.to !== undefined ? {to: event.to} : {}),
              started: now - event.elapsed,
              // Version 1 slots used JSON null for an infinite iteration count.
              time:
                event.loop || event.time.iterations === null
                  ? {...event.time, iterations: Infinity}
                  : {...event.time},
              ...(anchored ? {anchored: true} : {}),
            },
          ]),
        );
    }
  }
  const intEvents = saved.intEvents?.length
    ? new Map(
        saved.intEvents.map(([key, ev]) => {
          const started = now - ev.elapsed;
          return [
            key,
            {
              mode: ev.mode,
              from: ev.from,
              target: ev.target,
              duration: ev.duration,
              delay: ev.delay,
              easing: ev.easing,
              started,
              endAt: ev.mode === 0 ? started + ev.duration + ev.delay : Infinity,
              ...(anchored ? {anchored: true} : {savedElapsed: ev.elapsed}),
            },
          ] as [string, ObjectIntEvent];
        }),
      )
    : undefined;
  const restoredOpacity = saved.opacity
    ? ([...saved.opacity.values] as NonNullable<DrawObject['opacity']>)
    : undefined;
  if (anchored && restoredOpacity) (state.anchoredOpacities ??= new WeakSet()).add(restoredOpacity);
  const restoredMovement = saved.movement
    ? ([...saved.movement.values] as NonNullable<DrawObject['movement']>)
    : undefined;
  if (anchored && restoredMovement)
    (state.anchoredMovements ??= new WeakSet()).add(restoredMovement);
  const object: DrawObject = {
    type: saved.type,
    name: saved.name,
    frames: [],
    x: saved.x,
    y: saved.y,
    z: saved.z,
    visible: saved.visible,
    layer: saved.layer,
    order: saved.order,
    world: saved.world,
    transparency: saved.transparency,
    opacity: restoredOpacity,
    // Anchored (front-stage) clocks run from now - elapsed, mirroring
    // movementStarted below; staged events keep a frozen elapsed until the
    // next wipe reanchors them. The native save leaf 0x5f67e0 copies the
    // 20-byte transparency event block at object +0x1bc verbatim (0x5f6936),
    // so the clock must survive the JSON round trip on both pages.
    opacityStarted: anchored && saved.opacity ? now - saved.opacity.elapsed : undefined,
    opacityElapsed: anchored ? undefined : saved.opacity?.elapsed,
    trOffsets: saved.trOffsets?.slice(),
    flags: saved.flags?.slice(),
    pattern: saved.pattern,
    scale: saved.scale ? [saved.scale[0], saved.scale[1]] : undefined,
    scaleZ: saved.scaleZ,
    scaleEvents: restoreAxisEvents(saved.scaleEvents),
    rotateX: saved.rotateX,
    rotateY: saved.rotateY,
    rotateZ: saved.rotateZ,
    center: saved.center ? [saved.center[0], saved.center[1]] : undefined,
    centerZ: saved.centerZ,
    centerRep: saved.centerRep ? [saved.centerRep[0], saved.centerRep[1]] : undefined,
    centerRepZ: saved.centerRepZ,
    colorProps: saved.colorProps ? {...saved.colorProps} : undefined,
    intEvents: intEvents,
    mask: saved.mask,
    blend: saved.blend,
    tonecurveNo: saved.tonecurveNo,
    wipeCopy: saved.wipeCopy,
    wipeErase: saved.wipeErase,
    clickDisable: saved.clickDisable,
    fogUse: saved.fogUse,
    culling: saved.culling,
    alphaTest3d: saved.alphaTest3d,
    alphaBlend3d: saved.alphaBlend3d,
    lightNo: saved.lightNo,
    childSortType: saved.childSortType,
    emoteRepX: saved.emoteRepX,
    emoteRepY: saved.emoteRepY,
    emote: saved.emote
      ? {...saved.emote, slots: saved.emote.slots.map((slot) => ({...slot}))}
      : undefined,
    rect: saved.rect ? {...saved.rect} : undefined,
    positionEvents: restoreAxisEvents(saved.positionEvents),
    positionOffsets: saved.positionOffsets
      ? {
          x: saved.positionOffsets.x?.slice(),
          y: saved.positionOffsets.y?.slice(),
          ...(saved.positionOffsets.z ? {z: saved.positionOffsets.z.slice()} : {}),
        }
      : undefined,
    offsetEventCounts: saved.offsetEventCounts && {...saved.offsetEventCounts},
    offsetEvents: offsetEvents.x || offsetEvents.y ? offsetEvents : undefined,
    patternCycle: saved.patternCycle
      ? {
          count: saved.patternCycle.count,
          duration: saved.patternCycle.duration,
          started: now - saved.patternCycle.elapsed,
          ...(anchored ? {anchored: true} : {savedElapsed: saved.patternCycle.elapsed}),
        }
      : undefined,
    frameActionChannelCount: saved.frameActionChannelCount,
    button: saved.button ? {...saved.button} : undefined,
    buttonCall: saved.buttonCall ? {...saved.buttonCall} : undefined,
    childCount: saved.childCount,
    movieMeta: saved.movieMeta ? {...saved.movieMeta} : undefined,
    text: saved.text ? {...saved.text} : undefined,
    weather: saved.weather
      ? {
          mode: saved.weather.mode,
          params: {...saved.weather.params},
          // Rebase the emitter clock so the restored particles resume
          // at the saved phase; legacy blobs without elapsed restart.
          started: now - Math.max(0, saved.weather.elapsed ?? 0),
        }
      : undefined,
    gan: saved.gan ? {...saved.gan, started: anchored ? now : undefined} : undefined,
    number: saved.number ? {...saved.number} : undefined,
    clip: saved.clip ? [...saved.clip] : undefined,
    sourceClipEnabled: saved.sourceClip ? true : saved.sourceClipEnabled,
    sourceClipBounds: sourceClipBounds ? [...sourceClipBounds] : undefined,
    renderFlags: saved.renderFlags,
    // Older saves stored these button flags as booleans; Number() maps them to 1/0.
    pushKeep: saved.pushKeep === undefined ? undefined : Number(saved.pushKeep),
    alphaTest: saved.alphaTest === undefined ? undefined : Number(saved.alphaTest),
    disabled: saved.disabled,
    buttonState: saved.buttonState,
    horizontalMotion: saved.horizontalMotion
      ? {
          from: saved.horizontalMotion.from,
          duration: saved.horizontalMotion.duration,
          delay: saved.horizontalMotion.delay,
          easing: saved.horizontalMotion.easing,
          started: now - saved.horizontalMotion.elapsed,
          ...(anchored ? {anchored: true} : {savedElapsed: saved.horizontalMotion.elapsed}),
        }
      : undefined,
    movement: restoredMovement,
    movementStarted: saved.movement ? now - saved.movement.elapsed : undefined,
    movementElapsed: anchored ? undefined : saved.movement?.elapsed,
  };
  if (saved.rect) {
    const {left, top, right, bottom, r, g, b, a} = saved.rect;
    if (state.display?.rectangle) {
      object.frames = [
        state.display.rectangle(
          Math.max(0, right - left),
          Math.max(0, bottom - top),
          r,
          g,
          b,
          a,
          left,
          top,
        ),
      ];
    }
  } else if (saved.number && saved.name) {
    const frame = await state.display?.numberGraphic(saved.name, saved.number);
    if (frame) object.frames = [frame];
  } else if (saved.movieMeta && saved.name) {
    const basename = 'mov/' + saved.name.toLowerCase();
    // Native OMV resolver 0x61db90: only '<name>.omv' (Pillar2 #186).
    const source = state.game?.files?.get(basename + '.omv');
    if (source) {
      const signal = state.controller?.signal ?? new AbortController().signal;
      const movie = await SiglusOmvPlayback.open(source, signal, saved.movieMeta.loop);
      try {
        // Older saves only recorded whether the movie was initially prepared.
        if (saved.moviePlayback) await movie.restoreFrame(saved.moviePlayback.rawTime);
        if (saved.moviePlayback?.playing ?? !saved.movieMeta.readyOnly) movie.play();
      } catch (error) {
        movie.close();
        throw error;
      }
      state.objectMovies?.add(movie);
      object.movie = movie;
    }
  } else if (saved.type === 11) {
    const frame = saved.name ? await siglusLocalCaptureGraphic(state, saved.name) : undefined;
    if (frame) object.frames = [frame];
  } else if (saved.name && !saved.weather && !saved.text) {
    const pat = Math.max(0, saved.pattern);
    object.frames[pat] = await state.display?.objectGraphic(saved.name, pat);
  }
  if (saved.children?.length) {
    const children = new Map<number, DrawObject>();
    for (const [childId, childSaved] of saved.children) {
      children.set(childId, await siglusDeserializeDrawObject(state, childSaved, anchored));
    }
    object.children = children;
  }
  return object;
}

const localCaptureStubsActive = new WeakSet<object>();

export function siglusLocalCaptureGraphic<TSave, TPoint>(
  state: SiglusSaveSlotState<TSave, TPoint>,
  name: string,
): Promise<Graphic | undefined> {
  const stub = state.localCaptureGraphic;
  if (
    stub &&
    Object.prototype.hasOwnProperty.call(state, 'localCaptureGraphic') &&
    !localCaptureStubsActive.has(state as object)
  ) {
    localCaptureStubsActive.add(state as object);
    return Promise.resolve()
      .then(() => stub.call(state, name))
      .finally(() => localCaptureStubsActive.delete(state as object));
  }
  return (async () => {
    const key = siglusCaptureFileKey(name);
    const bytes = key && (await state.saveStore?.snapshot())?.get(key);
    // Member-314 bmp captures store BMP bytes (footer included); decode by
    // the key's extension (native 0x637d10/0x636220 stem load, Pillar2 #1295).
    return bytes && state.display?.capturedGraphic
      ? state.display.capturedGraphic(bytes, name.toLowerCase().endsWith('.bmp'))
      : undefined;
  })();
}
