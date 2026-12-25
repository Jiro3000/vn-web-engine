import {siglusClockNow, type SiglusClockState} from './clock.js';
import {
  endSiglusFrameAction,
  siglusFrameActionKey,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  type ActiveFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
import type {DrawObject, SiglusEventAnchorSets} from './object-events.js';
import {siglusMarkObjectsDirty, type SiglusObjectPropertiesState} from './object-properties.js';
import {siglusResizeCount} from './syscom-state.js';
import {eventEasing} from './timing.js';
import type {Argument, Value} from './vm.js';
import {siglusIsBackStagePath} from './wipe-pipeline.js';
import type {RealCounter} from './world-state.js';

/**
 * Stage-object intEvent/offsetEvent/all_eve/frame-action command helpers
 * (`stage.object[-1][id].<command>`) extracted from object-commands.ts
 * (anemoi SiglusEngine.exe 1.1.141.3). The dispatcher in
 * object-commands.ts keeps the branch order and object materialization;
 * these helpers own the timed-event semantics.
 *
 * Raw-x86 evidence (objdump -d --x86-asm-syntax=intel, anemoi):
 * - Dispatcher 0x5593a0 / table 0x55ca08. Verified channels: patno
 *   0x55a297, x 0x55a2bc (lea ecx,[esi+0x3ac] -> 0x55db90), y 0x55a2e1,
 *   z 0x55a306, scale_x/y 0x55a478/0x55a49d, rotate 0x55a4e7.., dst_clip
 *   0x55a556.., source_clip 0x55a5ea.., tr 0x55a67e (lea ecx,[esi+0x7a8]
 *   -> 0x55db90), mono 0x55a6c8.., color 0x55a7cb.., all_eve 0x55a85f ->
 *   end 0x5fff20 (loop_type -1 stores at 0x5fff29/0x5fff33) / wait
 *   0x67de60 / check 0x600170 (cmp [ecx+0x390],-1 at 0x600174),
 *   x_rep/y_rep/z_rep/tr_rep list events through 0x55dea0 and the rep
 *   leaf 0x55d9f0. The shared intEvent leaf 0x55db90 stores args
 *   unclamped (signed delay), which is why the [0,255] clamp setters
 *   only apply to direct property writes, never to events. Loop/turn
 *   leaves 0x5d2100 (mode 1) / 0x5d2140 (mode 2) preserve base_value;
 *   wait leaf 0x67dd50 only waits on one-shot (mode 0) events.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument: the router passes
 * `state as unknown as SiglusObjectEventCommandsState` directly, and
 * own-property helper overrides on the state (`.call(plainObject)` test
 * stubs) are honored.
 */

export interface SiglusObjectEventCommandsState extends SiglusEventAnchorSets {
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  display?: {presenterNow?: () => number};
  skipping?: boolean;
  vm?: SiglusFrameActionState['vm'];
  controller?: SiglusFrameActionState['controller'];
  unhandledCommands?: SiglusFrameActionState['unhandledCommands'];
  renderObjects: () => Promise<void>;
  delay: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  // Optional SiglusPlayer helper overrides, honored only as OWN properties.
  markObjectsDirty?: (path: readonly number[], moved?: DrawObject) => void;
  isBackStagePath?: (path: readonly number[]) => boolean;
  frameActionKey?: (path: readonly number[]) => string;
  endFrameAction?: (faPath: readonly number[]) => Promise<void>;
  isFrameActionEnding?: (faPath: readonly number[]) => number;
  startFrameAction?: (
    faPath: readonly number[],
    scene: string,
    endTime: number,
    command: string,
    extraArgs: readonly Argument[],
    realTime: boolean,
  ) => Promise<void>;
}

/** Sentinel: the event helper did not handle this command. */
export const SIGLUS_OBJECT_EVENT_UNHANDLED = Symbol('siglusObjectEventUnhandled');

export interface SiglusObjectEventContext {
  object: DrawObject;
  command: number | undefined;
  index: number;
  path: readonly number[];
  args: readonly Argument[];
  named: readonly number[];
}

export interface SiglusObjectFrameActionContext {
  object: DrawObject;
  command: number | undefined;
  index: number;
  path: readonly number[];
  args: readonly Argument[];
  scene: string;
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function markObjectsDirtyOf(
  state: SiglusObjectEventCommandsState,
  path: readonly number[],
  moved?: DrawObject,
): void {
  if (hasOwnFunction(state, 'markObjectsDirty')) state.markObjectsDirty!(path, moved);
  else siglusMarkObjectsDirty(state as unknown as SiglusObjectPropertiesState, path, moved);
}

function isBackStagePathOf(
  state: SiglusObjectEventCommandsState,
  path: readonly number[],
): boolean {
  return hasOwnFunction(state, 'isBackStagePath')
    ? state.isBackStagePath!(path)
    : siglusIsBackStagePath(path);
}

/**
 * Clock domain for object events: EXCALL system-stage objects (root 65)
 * animate while the main stage is paused inside Config/Save/Load modals, so
 * they run on raw `performance.now()`. Main-stage objects (roots 37/38) run
 * on `display.presenterNow()` so `started`/`endAt` stay synchronized with the
 * WebGL2 frame clock (`siglusWebGlAdjustedNow`) after any modal pause.
 */
function objectEventNowOf(state: SiglusObjectEventCommandsState, excall = false): number {
  return siglusClockNow(state as unknown as SiglusClockState, excall);
}

/**
 * Parse native 1.1.141.3 `0x55db90` (`intevent.set`/`set_real`, ops 0/7)
 * arguments: positional `(target, duration[, delay[, easing[, start]]])` plus
 * optional named arg id `0` overriding the start value (`0x55dbf0..0x55dbf8`).
 */
function parseIntEventSetArgs(
  args: readonly Argument[],
  named: readonly number[],
  getCurrent: () => number,
): {target: number; duration: number; delay: number; easing: number; from: number} {
  const positionalCount = Math.max(0, args.length - named.length);
  const pos = (i: number): number => (i < positionalCount ? Number(args[i] ?? 0) | 0 : 0);
  let from = positionalCount >= 5 ? pos(4) : getCurrent();
  for (let i = 0; i < named.length; i++) {
    if (named[i] === 0) {
      from = Number(args[positionalCount + i] ?? 0) | 0;
    }
  }
  return {
    target: pos(0),
    duration: pos(1),
    delay: pos(2),
    easing: pos(3),
    from,
  };
}

function frameActionKeyOf(state: SiglusObjectEventCommandsState, path: readonly number[]): string {
  return hasOwnFunction(state, 'frameActionKey')
    ? state.frameActionKey!(path)
    : siglusFrameActionKey(state as unknown as SiglusFrameActionState, path);
}

function endFrameActionOf(
  state: SiglusObjectEventCommandsState,
  faPath: readonly number[],
): Promise<void> {
  return hasOwnFunction(state, 'endFrameAction')
    ? state.endFrameAction!(faPath)
    : endSiglusFrameAction(state as unknown as SiglusFrameActionState, faPath);
}

function isFrameActionEndingOf(
  state: SiglusObjectEventCommandsState,
  faPath: readonly number[],
): number {
  return hasOwnFunction(state, 'isFrameActionEnding')
    ? state.isFrameActionEnding!(faPath)
    : siglusIsFrameActionEnding(state as unknown as SiglusFrameActionState, faPath);
}

function startFrameActionOf(
  state: SiglusObjectEventCommandsState,
  faPath: readonly number[],
  scene: string,
  endTime: number,
  command: string,
  extraArgs: readonly Argument[],
  realTime: boolean,
): Promise<void> {
  return hasOwnFunction(state, 'startFrameAction')
    ? state.startFrameAction!(faPath, scene, endTime, command, extraArgs, realTime)
    : startSiglusFrameAction(
        state as unknown as SiglusFrameActionState,
        faPath,
        scene,
        endTime,
        command,
        extraArgs,
        realTime,
      );
}

/**
 * object.all_eve.end (91.0): JT[91] 0x55a85f -> 0x5fff20 sets every channel
 * loop_type (+0x20 per channel, e.g. patno 0x390 at 0x5fff29, x 0x3cc at
 * 0x5fff33) to -1 and ends the rep-list events. Base values are preserved.
 */
export function siglusEndAllObjectEvents(object: DrawObject): void {
  object.positionEvents = undefined;
  object.scaleEvents = undefined;
  object.offsetEvents = undefined;
  object.horizontalMotion = undefined;
  object.movement = undefined;
  object.movementStarted = undefined;
  object.movementElapsed = undefined;
  object.opacity = undefined;
  object.opacityStarted = undefined;
  object.opacityElapsed = undefined;
  object.intEvents?.clear();
}

export async function siglusObjectAllEveCommand(
  state: SiglusObjectEventCommandsState,
  ctx: SiglusObjectEventContext,
): Promise<Value | undefined | typeof SIGLUS_OBJECT_EVENT_UNHANDLED> {
  const {object, command, index, path} = ctx;

  if (command === 91 && path.length === index + 4) {
    // object.all_eve: 0=end (0x5fff20), 1=wait (0x67de60), 2=check (0x600170) (1.1.141.3 at 0x55a85f).
    const op = path[index + 3];
    if (op === 0) {
      siglusEndAllObjectEvents(object);
      return 0;
    }
    if (op === 1 || op === 2) {
      if (op === 1) await state.renderObjects();
      const now = objectEventNowOf(state, path[0] === 65);
      const backStage = isBackStagePathOf(state, path);
      let maxRem = 0;
      const consider = (rem: number) => {
        if (rem > maxRem) maxRem = rem;
      };
      if (object.opacity && object.opacityStarted !== undefined) {
        const unanchoredBack = backStage && !state.anchoredOpacities?.has(object.opacity);
        consider(
          object.opacity[1] +
            object.opacity[2] -
            (unanchoredBack ? 0 : now - object.opacityStarted),
        );
      }
      if (object.movement && object.movementStarted !== undefined) {
        const unanchoredBack = backStage && !state.anchoredMovements?.has(object.movement);
        consider(
          object.movement[1] +
            object.movement[2] -
            (unanchoredBack ? 0 : now - object.movementStarted),
        );
      }
      if (object.horizontalMotion) {
        const unanchoredBack = backStage && !object.horizontalMotion.anchored;
        consider(
          object.horizontalMotion.duration +
            object.horizontalMotion.delay -
            (unanchoredBack ? 0 : now - object.horizontalMotion.started),
        );
      }
      for (const ev of [
        object.positionEvents?.x,
        object.positionEvents?.y,
        object.scaleEvents?.x,
        object.scaleEvents?.y,
      ]) {
        if (ev) {
          const unanchoredBack = backStage && !ev.anchored;
          consider(
            Number(ev.time.duration ?? 0) +
              Number(ev.time.delay ?? 0) -
              (unanchoredBack ? 0 : now - ev.started),
          );
        }
      }
      for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
        for (const ev of map?.values() ?? []) {
          if (ev.time.iterations === Infinity) {
            if (op === 2) return 1;
            continue;
          }
          const unanchoredBack = backStage && !ev.anchored;
          consider(
            Number(ev.time.duration ?? 0) +
              Number(ev.time.delay ?? 0) -
              (unanchoredBack ? 0 : now - ev.started),
          );
        }
      }
      for (const ev of object.intEvents?.values() ?? []) {
        if (ev.mode === 0) {
          const unanchoredBack = backStage && !ev.anchored;
          consider(unanchoredBack ? ev.duration + ev.delay : ev.endAt - now);
        } else if (op === 2) return 1;
      }
      if (op === 2) return Number(maxRem > 0);
      if (maxRem > 0 && !state.skipping) await state.delay(maxRem, false);
      object.positionEvents = undefined;
      object.scaleEvents = undefined;
      object.horizontalMotion = undefined;
      object.movement = undefined;
      object.movementStarted = undefined;
      object.movementElapsed = undefined;
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
      for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
        for (const [k, ev] of map?.entries() ?? []) {
          if (ev.time.iterations !== Infinity) map!.delete(k);
        }
      }
      for (const [k, ev] of object.intEvents?.entries() ?? []) {
        if (ev.mode === 0) object.intEvents!.delete(k);
      }
      return 0;
    }
    return undefined;
  }
  return SIGLUS_OBJECT_EVENT_UNHANDLED;
}

export async function siglusObjectIntEventCommand(
  state: SiglusObjectEventCommandsState,
  ctx: SiglusObjectEventContext,
): Promise<Value | undefined | typeof SIGLUS_OBJECT_EVENT_UNHANDLED> {
  const {object, command, index, path, args, named} = ctx;
  const n = (i: number) => Number(args[i] ?? 0);

  if (command !== undefined && command >= 154 && command <= 157 && path.length === index + 4) {
    // 0x52e84d–0x52e8c4 dispatch integer events to the four source-clip edges.
    const edge = command - 154;
    const bounds = (object.sourceClipBounds ??= [0, 0, 0, 0]);
    return siglusRunObjectIntEvent(
      state,
      object,
      `sourceClip:${edge}`,
      path[index + 3]!,
      args,
      () => bounds[edge]!,
      (value) => {
        bounds[edge] = value;
      },
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  if (command !== undefined && command >= 105 && command <= 108 && path.length === index + 4) {
    // 0x52ff18 105..108 dispatch dst_clip_left/top/right/bottom_eve to object.clip[1..4].
    const edge = command - 105;
    const clip = (object.clip ??= [0, 0, 0, 0, 0]);
    return siglusRunObjectIntEvent(
      state,
      object,
      `dstClip:${edge}`,
      path[index + 3]!,
      args,
      () => clip[edge + 1]!,
      (value) => {
        clip[edge + 1] = value;
      },
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  if (command === 140 && path[index + 3] === 1 && path.length === index + 4) {
    // 1.1.141.3 resizes the transparency event vector at 0x561640
    // (unsigned count, >0x5d1745d throws; Pillar2 #88).
    const count = siglusResizeCount(n(0), 0x5d1745d, 'object.tr_rep_eve');
    (object.offsetEventCounts ??= {}).tr = count;
    const trs = (object.trOffsets ??= []);
    while (trs.length < count) trs.push(255);
    trs.length = count;
    for (const key of object.intEvents?.keys() ?? []) {
      if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= count) object.intEvents?.delete(key);
    }
    return 0;
  }
  if (command === 140 && path[index + 3] === -1 && path.length === index + 6) {
    // object.tr_rep_eve[slot].<op> (0x5590e0)
    const slot = path[index + 4]!;
    if (slot < 0 || slot >= (object.offsetEventCounts?.tr ?? Infinity)) return 0;
    const op = path[index + 5]!;
    const trs = (object.trOffsets ??= []);
    while (trs.length <= slot) trs.push(255);
    return siglusRunObjectIntEvent(
      state,
      object,
      `tr_rep:${slot}`,
      op,
      args,
      () => trs[slot] ?? 255,
      (v) => {
        trs[slot] = v;
      },
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  if (
    (command === 51 ||
      command === 64 ||
      command === 65 ||
      command === 66 ||
      command === 67 ||
      command === 68 ||
      command === 69 ||
      command === 70 ||
      command === 71 ||
      command === 73 ||
      command === 74 ||
      command === 75 ||
      command === 76 ||
      command === 77 ||
      command === 78 ||
      command === 79 ||
      command === 80 ||
      command === 81 ||
      command === 82 ||
      command === 83 ||
      command === 84 ||
      command === 85 ||
      command === 86 ||
      command === 87 ||
      command === 88 ||
      command === 89 ||
      command === 90) &&
    path.length === index + 4
  ) {
    const op = path[index + 3]!;
    // Preserve specialized animated DOM events for 51/64/67/68 op=0 (set) and op=7 (set_real)
    // across all native positional/named-start arities (2..5 args, 0x55db90).
    if (
      (command === 51 || command === 64 || command === 67 || command === 68) &&
      (op === 0 || op === 7) &&
      args.length >= 2 &&
      named.every((id) => id === 0)
    ) {
      const started = objectEventNowOf(state, path[0] === 65);
      const anchored = !isBackStagePathOf(state, path);
      const axis = command === 51 || command === 67 ? 'x' : 'y';
      const scale = command === 67 || command === 68;
      const axisIdx = axis === 'x' ? 0 : 1;
      const previousScale = object.scale ?? ([1000, 1000] as const);
      const {
        target,
        duration,
        delay: waitDelay,
        easing,
        from,
      } = parseIntEventSetArgs(args, named, () => (scale ? previousScale[axisIdx] : object[axis]));
      // 1.1.141.3 0x55db90 line 716 & 0x5d3d40 line 98: signed delay_time allows negative pre-advance.
      const endAt = started + Math.max(0, duration + waitDelay);
      if (path[0] === 65 && command === 51 && args.length >= 2) {
        object.horizontalMotion = {
          from,
          duration,
          delay: waitDelay,
          easing,
          started,
          ...(anchored ? {anchored: true} : {}),
        };
        object.x = target;
        (object.intEvents ??= new Map()).set(`ch:${command}`, {
          mode: 0,
          from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started,
          endAt,
          ...(anchored ? {anchored: true} : {}),
        });
        return 0;
      }
      const event = {
        from,
        started,
        time: {
          duration,
          delay: waitDelay,
          easing: eventEasing(easing),
          fill: 'backwards' as const,
        },
        ...(anchored ? {anchored: true} : {}),
      };
      if (scale) {
        object.scaleEvents = {...object.scaleEvents, [axis]: event};
        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];
      } else {
        object.positionEvents = {...object.positionEvents, [axis]: event};
        object[axis] = target;
      }
      (object.intEvents ??= new Map()).set(`ch:${command}`, {
        mode: 0,
        from: event.from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started,
        endAt,
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    if (op === 3 || op === 1 || op === 2 || op === 8 || op === 9) {
      // Native 0x55db90: end/loop/turn replaces any prior one-shot event on the same channel.
      if (command === 51) {
        object.horizontalMotion = undefined;
        if (object.positionEvents) delete object.positionEvents.x;
      } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;
      else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;
      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;
    }
    const getVal = (): number => {
      if (command === 51) return object.x;
      if (command === 64) return object.y;
      if (command === 65) return object.z ?? 0;
      if (command === 66) return object.scaleZ ?? 1000;
      if (command === 67) return (object.scale ?? [1000, 1000])[0];
      if (command === 68) return (object.scale ?? [1000, 1000])[1];
      if (command === 69) return object.rotateX ?? 0;
      if (command === 70) return object.rotateY ?? 0;
      if (command === 71) return object.rotateZ ?? 0;
      if (command === 73) return object.colorProps?.mono ?? 0;
      if (command === 74) return object.colorProps?.reverse ?? 0;
      if (command === 75) return object.colorProps?.bright ?? 0;
      if (command === 76) return object.colorProps?.dark ?? 0;
      if (command === 77) return (object.center ?? [0, 0])[0];
      if (command === 78) return (object.center ?? [0, 0])[1];
      if (command === 79) return object.centerZ ?? 0;
      if (command === 80) return (object.centerRep ?? [0, 0])[0];
      if (command === 81) return (object.centerRep ?? [0, 0])[1];
      if (command === 82) return object.centerRepZ ?? 0;
      if (command === 83) return object.colorProps?.colorRate ?? 0;
      if (command === 84) return object.colorProps?.addR ?? 0;
      if (command === 85) return object.colorProps?.addG ?? 0;
      if (command === 86) return object.colorProps?.addB ?? 0;
      if (command === 87) return object.colorProps?.colorR ?? 0;
      if (command === 88) return object.colorProps?.colorG ?? 0;
      if (command === 89) return object.colorProps?.colorB ?? 0;
      if (command === 90) return object.pattern;
      return 0;
    };
    const setVal = (v: number): void => {
      if (command === 51) object.x = v;
      else if (command === 64) object.y = v;
      else if (command === 65) object.z = v;
      else if (command === 66) object.scaleZ = v;
      else if (command === 67) object.scale = [v, (object.scale ?? [1000, 1000])[1]];
      else if (command === 68) object.scale = [(object.scale ?? [1000, 1000])[0], v];
      else if (command === 69) object.rotateX = v;
      else if (command === 70) object.rotateY = v;
      else if (command === 71) object.rotateZ = v;
      else if (command === 73) (object.colorProps ??= {}).mono = v;
      else if (command === 74) (object.colorProps ??= {}).reverse = v;
      else if (command === 75) (object.colorProps ??= {}).bright = v;
      else if (command === 76) (object.colorProps ??= {}).dark = v;
      else if (command === 77) object.center = [v, (object.center ?? [0, 0])[1]];
      else if (command === 78) object.center = [(object.center ?? [0, 0])[0], v];
      else if (command === 79) object.centerZ = v;
      else if (command === 80) object.centerRep = [v, (object.centerRep ?? [0, 0])[1]];
      else if (command === 81) object.centerRep = [(object.centerRep ?? [0, 0])[0], v];
      else if (command === 82) object.centerRepZ = v;
      else if (command === 83) (object.colorProps ??= {}).colorRate = v;
      else if (command === 84) (object.colorProps ??= {}).addR = v;
      else if (command === 85) (object.colorProps ??= {}).addG = v;
      else if (command === 86) (object.colorProps ??= {}).addB = v;
      else if (command === 87) (object.colorProps ??= {}).colorR = v;
      else if (command === 88) (object.colorProps ??= {}).colorG = v;
      else if (command === 89) (object.colorProps ??= {}).colorB = v;
      else if (command === 90) object.pattern = v;
    };
    return siglusRunObjectIntEvent(
      state,
      object,
      `ch:${command}`,
      op,
      args,
      getVal,
      setVal,
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {
    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    const length = Math.max(0, n(0) | 0);
    offsets.length = length;
    // Native 54/63/110 (0x55d9f0) and 112/113/114 (0x55dea0) address the
    // same per-axis rep-slot vector; keep the shared slot count in sync.
    (object.offsetEventCounts ??= {})[axis] = length;
    if (axis !== 'z') {
      const events = object.offsetEvents?.[axis];
      for (const index of events?.keys() ?? []) if (index >= offsets.length) events?.delete(index);
    } else {
      // z_rep events live in intEvents; truncating the shared native vector
      // (+0xb54) destroys their structs just like the x/y offsetEvents above.
      for (const key of object.intEvents?.keys() ?? [])
        if (key.startsWith('z_rep:') && Number(key.slice(6)) >= offsets.length)
          object.intEvents?.delete(key);
    }
    return 0;
  }
  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 8) {
    // x_rep/y_rep/z_rep.clear(start, end[, value]) (0x55d9f0)
    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    const start = Math.max(0, n(0) | 0);
    const end = args.length >= 2 ? Math.min(offsets.length - 1, n(1) | 0) : offsets.length - 1;
    const fill = args.length >= 3 ? n(2) | 0 : 0;
    for (let i = start; i <= end; i++) offsets[i] = fill;
    return 0;
  }
  if (command === 114 && path[index + 3] === 1 && path.length === index + 4) {
    // object.z_rep_eve.resize(n) (0x55a375 -> 0x55dea0)
    const count = Math.max(0, n(0) | 0);
    (object.offsetEventCounts ??= {}).z = count;
    // Native resize (0x561640 via 0x55dea0) destroys truncated elements;
    // drop stale z_rep slot events like the x/y resize (112/113) does.
    for (const key of object.intEvents?.keys() ?? [])
      if (key.startsWith('z_rep:') && Number(key.slice(6)) >= count) object.intEvents?.delete(key);
    return 0;
  }
  if (command === 114 && path[index + 3] === -1 && path.length === index + 6) {
    const slot = path[index + 4]!;
    if (slot < 0 || slot >= (object.offsetEventCounts?.z ?? Infinity)) return 0;
    const op = path[index + 5]!;
    const zs = ((object.positionOffsets ??= {}).z ??= []);
    return siglusRunObjectIntEvent(
      state,
      object,
      `z_rep:${slot}`,
      op,
      args,
      () => zs[slot] ?? 0,
      (v) => {
        zs[slot] = v;
      },
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  if (command === 112 || command === 113) {
    const axis = command === 112 ? 'x' : 'y';
    const member = path[index + 3];
    if (member === 1) {
      // 1.1.102.1 0x531a80 -> 0x535600 resizes the event list independently
      // of the position offsets that the events animate.
      const count = Math.max(0, n(0) | 0);
      (object.offsetEventCounts ??= {})[axis] = count;
      const events = object.offsetEvents?.[axis];
      for (const index of events?.keys() ?? []) if (index >= count) events?.delete(index);
      return 0;
    }
    if (member !== -1) return undefined;
    const indexInList = path[index + 4]!;
    if (indexInList < 0 || indexInList >= (object.offsetEventCounts?.[axis] ?? Infinity)) return 0;
    const operation = path[index + 5];
    const event = object.offsetEvents?.[axis]?.get(indexInList);
    const now112 = objectEventNowOf(state, path[0] === 65);
    const remaining = event
      ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0) - (now112 - event.started)
      : 0;
    if (operation === 3) {
      object.offsetEvents?.[axis]?.delete(indexInList);
      return 0;
    }
    if (operation === 5) {
      if (!event) return 0;
      if (event.time.iterations === Infinity) return 1;
      if (!event.anchored && isBackStagePathOf(state, path)) {
        return Number(Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0) > 0);
      }
      if (remaining <= 0) {
        object.offsetEvents?.[axis]?.delete(indexInList);
        return 0;
      }
      return 1;
    }
    if (operation === 4 || operation === 10) {
      await state.renderObjects();
      if (!event || event.time.iterations === Infinity) return 0;
      // Unanchored back-stage events run on the frozen stage clock (the
      // same conversion check op 5 above applies): their remaining time
      // is the full duration+delay, not wall-clock elapsed since set.
      // Native wait leaf 0x67dd50 evaluates against that stage clock.
      const effectiveRemaining =
        !event.anchored && isBackStagePathOf(state, path)
          ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)
          : remaining;
      let skipped = 0;
      if (effectiveRemaining > 0) {
        skipped = state.skipping
          ? operation === 10
            ? 1
            : 0
          : await state.delay(effectiveRemaining, operation === 10);
      }
      // Native 0x67dd50 / 0x67de41: marks loop_type = -1 when wait finishes or is key-skipped.
      object.offsetEvents?.[axis]?.delete(indexInList);
      return operation === 10 ? Number(Boolean(skipped)) : 0;
    }
    // 1.1.141.3 0x55dea0 -> 0x55db90: 0/7=set/set_real, 1/8=loop/loop_real (0x5d2100), 2/9=turn/turn_real (0x5d2140).
    const anchored = !isBackStagePathOf(state, path);
    if (operation === 1 || operation === 2 || operation === 8 || operation === 9) {
      const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
      const start = n(0) | 0;
      const target = n(1) | 0;
      const duration = n(2) | 0;
      // Raw signed delay, same leaf 0x55db90 as the (already raw) set path.
      const waitDelay = n(3) | 0;
      const easing = eventEasing(n(4) | 0);
      const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';
      events.set(indexInList, {
        from: start,
        to: target,
        started: now112,
        time: {duration, delay: waitDelay, easing, fill: 'both', iterations: Infinity, direction},
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    // Intevent leaf 0x55db90 default past the op-5 cmp (0x55de35):
    // sev-log (0x55de52) then success tail 0x55de77 with the result
    // slot untouched — unknown ops are handled no-ops (0).
    if (operation !== 0 && operation !== 7) return 0;
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
    const parsed112 = parseIntEventSetArgs(args, named, () => offsets[indexInList] ?? 0);
    const target = parsed112.target;
    const duration = parsed112.duration;
    const waitDelay = parsed112.delay;
    const easing = eventEasing(parsed112.easing);
    events.set(indexInList, {
      from: parsed112.from,
      started: now112,
      time: {duration, delay: waitDelay, easing, fill: 'backwards'},
      ...(anchored ? {anchored: true} : {}),
    });
    offsets[indexInList] = target;
    return 0;
  }
  if (command === 72 && path.length === index + 4) {
    const event = path[index + 3];
    if (
      (event === 0 || event === 7) &&
      (args.length === 4 || (args.length === 5 && (named.length === 0 || named[0] === 0)))
    ) {
      const started = objectEventNowOf(state, path[0] === 65);
      const anchored = !isBackStagePathOf(state, path);
      // Raw signed duration/delay: handler 0x55a67e (table 0x55ca08[72])
      // lea ecx,[esi+0x7a8] -> leaf 0x55db90 stores int32 args unclamped.
      const {
        target,
        duration,
        delay: waitDelay,
        easing,
        from,
      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);
      const opacityTuple: NonNullable<DrawObject['opacity']> = [
        target,
        duration,
        waitDelay,
        easing,
        from,
      ];
      if (anchored) (state.anchoredOpacities ??= new WeakSet()).add(opacityTuple);
      object.opacity = opacityTuple;
      object.opacityStarted = started;
      object.opacityElapsed = undefined;
      object.transparency = target;
      (object.intEvents ??= new Map()).set('ch:72', {
        mode: 0,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started,
        endAt: started + duration + waitDelay,
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {
      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
    }
    if (event === 4 || event === 10) {
      await state.renderObjects();
      const animation = object.opacity;
      if (animation && object.opacityStarted !== undefined) {
        // Unanchored back-stage opacity runs on the frozen stage clock:
        // remaining is the full duration+delay (mirrors all_eve above).
        const unanchoredBack =
          isBackStagePathOf(state, path) && !state.anchoredOpacities?.has(animation);
        const rem =
          animation[1] +
          animation[2] -
          (unanchoredBack ? 0 : objectEventNowOf(state, path[0] === 65) - object.opacityStarted);
        let skipped = 0;
        if (rem > 0) {
          skipped = state.skipping ? (event === 10 ? 1 : 0) : await state.delay(rem, event === 10);
        }
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
        if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');
        return event === 10 ? Number(Boolean(skipped)) : 0;
      }
      // Generic-path sets (non-canonical arg shapes) store only the
      // intEvent channel, not the opacity tuple: delegate the wait to
      // the shared leaf so it still delays and clears (0x67dd50).
      return siglusRunObjectIntEvent(
        state,
        object,
        'ch:72',
        event,
        args,
        () => object.transparency ?? 255,
        (v) => {
          object.transparency = v;
        },
        isBackStagePathOf(state, path),
        path[0] === 65,
        named,
      );
    }
    return siglusRunObjectIntEvent(
      state,
      object,
      'ch:72',
      event!,
      args,
      () => object.transparency ?? 255,
      (v) => {
        object.transparency = v;
      },
      isBackStagePathOf(state, path),
      path[0] === 65,
      named,
    );
  }
  return SIGLUS_OBJECT_EVENT_UNHANDLED;
}

export async function siglusObjectFrameActionCommand(
  state: SiglusObjectEventCommandsState,
  ctx: SiglusObjectFrameActionContext,
): Promise<Value | undefined | typeof SIGLUS_OBJECT_EVENT_UNHANDLED> {
  const {object, command, index, path, args, scene} = ctx;
  const n = (i: number) => Number(args[i] ?? 0);

  if (command === 115) {
    // object.frame_action_ch (0x55b6d0): resize(1) or channel start(1)/end(2)/start_real(3)
    if (path.length === index + 4 && path[index + 3] === 1) {
      // 0x5618d0 -> 0x5627b0: unsigned count, >0x5b87dd throws (Pillar2 #89).
      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');
      object.frameActionChannelCount = size;
      const prefix = frameActionKeyOf(state, path.slice(0, index + 3)) + '.-1.';
      for (const key of new Set([
        ...state.frameActions.keys(),
        ...state.frameActionCounters.keys(),
      ])) {
        if (!key.startsWith(prefix)) continue;
        const ch = Number(key.slice(prefix.length));
        if (ch >= size) {
          state.frameActions.delete(key);
          state.frameActionCounters.delete(key);
        }
      }
      return 0;
    }
    if (path.length === index + 4 && path[index + 3] === 2) {
      // 1.1.141.3 reports allocated channels even when they have no running action (0x56051f).
      return object.frameActionChannelCount ?? 0;
    }
    if (path.length === index + 6 && path[index + 3] === -1) {
      const channel = path[index + 4]!;
      // Native 1.1.141.3 0x5619a0 returns NULL for idx >= count (empty
      // vector included) and caller 0x560440 never reaches the start
      // call 0x560590 on NULL (Pillar2 #436); unresized counts as 0,
      // matching the count query at 0x56051f above.
      if (channel < 0 || channel >= (object.frameActionChannelCount ?? 0)) return 0;
      const faPath = path.slice(0, index + 5);
      const op = path[index + 5];
      if (op === 2) {
        await endFrameActionOf(state, faPath);
        return 0;
      }
      if (op === 4) return isFrameActionEndingOf(state, faPath);
      if (op === 1 || op === 3) {
        await startFrameActionOf(
          state,
          faPath,
          scene,
          n(0),
          String(args[1] ?? ''),
          args.slice(2),
          op === 3,
        );
        return 0;
      }
    }
    return undefined;
  }
  if (command === 52 && path.length === index + 4) {
    const faPath = path.slice(0, index + 3);
    const op = path[index + 3];
    if (op === 1 && args[1] === '$sys_change_mark') {
      object.patternCycle = {
        count: 11,
        duration: 1000,
        started: objectEventNowOf(state, path[0] === 65),
        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),
      };
      markObjectsDirtyOf(state, path);
      return 0;
    }
    if (op === 2) {
      await endFrameActionOf(state, faPath);
      return 0;
    }
    if (op === 4) return isFrameActionEndingOf(state, faPath);
    if (op === 1 || op === 3) {
      await startFrameActionOf(
        state,
        faPath,
        scene,
        n(0),
        String(args[1] ?? ''),
        args.slice(2),
        op === 3,
      );
      return 0;
    }
    return undefined;
  }
  return SIGLUS_OBJECT_EVENT_UNHANDLED;
}

export async function siglusRunObjectIntEvent(
  state: SiglusObjectEventCommandsState,
  object: DrawObject,
  key: string,
  op: number,
  args: readonly Argument[],
  getVal: () => number,
  setVal: (value: number) => void,
  backStage = false,
  excall = false,
  named: readonly number[] = [],
): Promise<number | undefined> {
  const n = (i: number) => Number(args[i] ?? 0);
  const events = (object.intEvents ??= new Map());
  const clearDomAnim = (): void => {
    if (key === 'ch:51') {
      object.horizontalMotion = undefined;
      if (object.positionEvents) delete object.positionEvents.x;
    } else if (key === 'ch:64' && object.positionEvents) delete object.positionEvents.y;
    else if (key === 'ch:67' && object.scaleEvents) delete object.scaleEvents.x;
    else if (key === 'ch:68' && object.scaleEvents) delete object.scaleEvents.y;
    else if (key === 'ch:72') {
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
    }
  };
  if (op === 0 || op === 7) {
    // intevent.set / set_real (0x55db90): (target, time, delay, type[, start]); delay is signed (0x5d3d40).
    const {
      target,
      duration,
      delay: waitDelay,
      easing,
      from,
    } = parseIntEventSetArgs(args, named, getVal);
    const now = objectEventNowOf(state, excall);
    setVal(target);
    events.set(key, {
      mode: 0,
      from,
      target,
      duration,
      delay: waitDelay,
      easing,
      started: now,
      endAt: now + Math.max(0, duration + waitDelay),
      ...(!backStage ? {anchored: true} : {}),
    });
    return 0;
  }
  if (op === 1 || op === 8 || op === 2 || op === 9) {
    // intevent.loop / loop_real (0x5d2100, mode=1) & turn / turn_real (0x5d2140, mode=2):
    // (start, end, time, delay, type); preserves base_value (+0x04) rather than overwriting with target.
    const from = n(0) | 0;
    const target = n(1) | 0;
    const duration = n(2) | 0;
    const waitDelay = n(3) | 0;
    const easing = n(4) | 0;
    const now = objectEventNowOf(state, excall);
    events.set(key, {
      mode: op === 1 || op === 8 ? 1 : 2,
      from,
      target,
      duration,
      delay: waitDelay,
      easing,
      started: now,
      endAt: Infinity,
      ...(!backStage ? {anchored: true} : {}),
    });
    return 0;
  }
  if (op === 3) {
    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).
    events.delete(key);
    clearDomAnim();
    return 0;
  }
  if (op === 4 || op === 10) {
    // intevent.wait (4) / wait_key (10) (0x67dd50): only waits/clears one-shot (mode=0) events;
    // wait_key (10) returns 1 when interrupted by skip/key (0x67de37), 0 otherwise.
    await state.renderObjects();
    const ev = events.get(key);
    if (ev && ev.mode === 0) {
      // Unanchored back-stage events run on the frozen stage clock (the
      // same conversion check op 5 below applies): remaining is the full
      // duration+delay, not wall-clock time since the set. Native wait
      // leaf 0x67dd50 evaluates against that stage clock.
      const rem =
        !ev.anchored && backStage
          ? ev.duration + ev.delay
          : Math.ceil(ev.endAt - objectEventNowOf(state, excall));
      let skipped = 0;
      if (rem > 0) {
        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);
      }
      events.delete(key);
      clearDomAnim();
      return op === 10 ? Number(Boolean(skipped)) : 0;
    }
    return 0;
  }
  if (op === 5) {
    // intevent.check (0x5590e0)
    const ev = events.get(key);
    if (!ev) return 0;
    if (!ev.anchored && backStage) return Number(ev.mode !== 0 || ev.duration + ev.delay > 0);
    if (ev.mode === 0 && objectEventNowOf(state, excall) >= ev.endAt) {
      events.delete(key);
      clearDomAnim();
      return 0;
    }
    return 1;
  }
  // Intevent leaf 0x55db90 default past the op-5 cmp at 0x55de35:
  // sev-log at 0x55de52..0x55de6a, then success tail 0x55de77 with the
  // result slot untouched. Unknown ops (e.g. 6) are handled no-ops (0),
  // never an unsupported throw.
  return 0;
}
