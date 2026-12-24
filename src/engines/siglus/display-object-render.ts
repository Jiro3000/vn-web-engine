/**
 * Display-object visual property application, extracted from display.ts:
 * clip (destination/source), leaf/group opacity, position, scale/rotate/
 * color, destination-clip layering, and the fast-path layer position
 * updater. SiglusDisplay passes `this as unknown as
 * SiglusDisplayObjectRenderState` so plain-object `.call()` invocation of
 * the prototype delegates keeps working; own-property color-filter seams
 * on plain receivers are honoured through display-masks.ts.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3, verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Object compose tick 0x5fe5b0 snapshots the evaluated channels:
 *   position floats x/y/z (channel cur at plain+0x14, e.g. x cur
 *   [esi+0x3c4] -> +0x12f4) plus the sum of every x_rep/y_rep/z_rep
 *   channel cur (+0x18 of each 0x2c-stride entry, accumulated at
 *   0x5fe922/0x5fe9d0/0x5fea90), center x/y/z (+0x1300/+0x1304/+0x1308),
 *   and center_rep x/y/z (+0x130c/+0x1310/+0x1314). Draw preparation
 *   (0x5fc8e2) folds center_rep into both the position and center
 *   floats, so the stage pivot is pos + posRep + frame.xy + centerRep
 *   while untransformed placement subtracts frame.center + center:
 *   centerRep shifts only the scale/rotate pivot (see
 *   computeObjectPlacement in mwnd.ts).
 * - Scale x/y/z snapshot floats are the evaluated permille values
 *   divided by 1000.0 (`divss` by [0xa86e1c] at 0x5fe6f8/0x5fe70f/
 *   0x5fe726); rotate x/y/z are divided by 10.0 ([0xa86ddc]) and
 *   multiplied by deg2rad [0xa86b44] at 0x5fe745. scale_z/center_z/
 *   center_rep_z participate only in the 3D matrix for world objects:
 *   a flat sprite quad has local z == 0, so scale_z cannot change its
 *   orthographic projection and stays unrendered in 2D (contract
 *   audit INTENTIONAL_NON_RENDER_DRAW_FIELDS).
 * - Transparency: the plain setter 0x558ad0 clamps [0, 255]
 *   (`cmp edx,0xff`/`cmovg` at 0x558aef, negative -> 0 at 0x558ad8),
 *   but the compose loop at 0x5feb3f multiplies the running
 *   transparency by each tr_rep channel cur with truncating
 *   division by 255 (imul magic 0x80808081, `sar` 7 at 0x5feb5a)
 *   with NO clamp, then by the parent byte or 255 (0x5febfb). The
 *   sprite-parameter copy at 0x6388e6 keeps only the low byte. The
 *   WAAPI-carried animated endpoints below therefore pass through
 *   unclamped /255 like the native integer math, while directly
 *   tick-evaluated alphas (negative-duration loops, which WAAPI
 *   cannot carry) keep the established [0, 255] saturation.
 * - Clips: snapshot destination-clip edges (+0x1334..+0x1340 from
 *   0x5fe628) are stage-space and source-clip edges (+0x1348..) are
 *   texture-space; the copy at 0x638800 keeps dst edges at sprite
 *   +0x58.. and src edges at +0x68... The destination viewport layer
 *   here stays outside the object transform while the source clip is
 *   a local inset, matching that split. Clip edge events tick through
 *   eval leaf 0x5d3d40 (signed remainders for loop modes at
 *   0x5d3d8c/0x5d3d9b), so negative-duration loop edges are evaluated
 *   directly instead of being handed to WAAPI, which rejects them.
 * - Int-event tick/eval leaf 0x5d3d40: mode -1 leaves cur at the
 *   plain value ([ecx+0x4] stored to [ecx+0x18] at 0x5d3d47), one-shot
 *   finishing sets mode -1 (0x5d3d70), loops take signed idiv
 *   remainders, and every result truncates via cvttsd2si (0x5d3de4).
 */
import {computeColorMatrix, computeObjectPlacement} from './mwnd.js';
import {
  canPatchSprite,
  evalObjectIntEvent,
  type DrawObject,
  type ObjectIntEvent,
} from './object-events.js';
import {siglusClockNow, siglusSubscribeFrame, type SiglusClockState} from './clock.js';
import {eventEasing} from './timing.js';
import {
  siglusAppendColorMatrix,
  siglusApplyObjectMask,
  siglusColorFilterUrl,
  siglusReverseSubtractFilterUrl,
  siglusToneCurveFilterUrl,
  type SiglusDisplayMaskState,
} from './display-masks.js';

const svgNamespace = 'http://www.w3.org/2000/svg';

export interface SiglusDisplayObjectRenderState {
  width: number;
  height: number;
  stage: {ownerDocument: Document; append(...nodes: unknown[]): void};
  signal?: AbortSignal;
  objectMasks?: SiglusDisplayMaskState['objectMasks'];
  positionTargets?: WeakMap<
    HTMLElement,
    {
      object: DrawObject;
      originX: number;
      originY: number;
      opacityProperty?: string;
      mount?: () => Promise<boolean>;
    }
  >;
  colorFilterSvg?: SVGSVGElement;
  dynamicColorFilterId?: number;
  presenterNow?: () => number;
  webglNow?: () => number;
  webglPausedAt?: number;
  webglPauseOffset?: number;
}

/**
 * Clock domain matching object-event-commands.ts (`objectEventNowOf`):
 * main-stage objects (roots 37/38) stamp `started`/`endAt` with the pause-frozen
 * presenter clock (`presenterNow()`), while EXCALL system layers (root 65) run
 * on raw `performance.now()`. Plain test receivers with no presenter clock fall
 * back to `performance.now()`.
 */
function objectRenderNow(state: SiglusDisplayObjectRenderState, systemLayer = false): number {
  return siglusClockNow(state as unknown as SiglusClockState, systemLayer);
}

const registeredNumberProperties = new Set<string>();

export function siglusRegisterAnimatedNumber(name: string): void {
  if (registeredNumberProperties.has(name)) return;
  CSS.registerProperty({name, syntax: '<number>', inherits: true, initialValue: '1'});
  registeredNumberProperties.add(name);
}

function additiveTranslation(axis: 'x' | 'y', delta: number): Keyframe {
  return {translate: axis === 'x' ? `${delta}px 0px` : `0px ${delta}px`, composite: 'add'};
}

export function siglusUpdateLayerObjectPositions(
  state: SiglusDisplayObjectRenderState,
  layer: HTMLElement | null | undefined,
  moved: ReadonlySet<DrawObject>,
  systemLayer = false,
): boolean | Promise<boolean> {
  if (!layer?.isConnected || !state.positionTargets) return false;
  const now = objectRenderNow(state, systemLayer);
  const axisEventActive = (ev?: NonNullable<DrawObject['positionEvents']>['x']): boolean => {
    if (!ev) return false;
    if (ev.time.iterations === Infinity) return true;
    return (
      Math.max(0, now - ev.started) < Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0)
    );
  };
  const intEventActive = (ev?: ObjectIntEvent): boolean => {
    if (!ev) return false;
    if (ev.mode !== 0) return true;
    return now < ev.endAt;
  };
  const offsetMapActive = (map?: NonNullable<DrawObject['offsetEvents']>['x']): boolean => {
    if (!map?.size) return false;
    for (const ev of map.values()) {
      if (ev.time.iterations === Infinity) return true;
      if (
        Math.max(0, now - ev.started) <
        Number(ev.time.duration ?? 0) + Number(ev.time.delay ?? 0)
      )
        return true;
    }
    return false;
  };
  const unmatched = new Set<DrawObject>();
  for (const object of moved) {
    if (
      object.mask !== undefined ||
      axisEventActive(object.positionEvents?.x) ||
      axisEventActive(object.positionEvents?.y) ||
      offsetMapActive(object.offsetEvents?.x) ||
      offsetMapActive(object.offsetEvents?.y) ||
      (object.horizontalMotion &&
        Math.max(0, now - object.horizontalMotion.started) <
          object.horizontalMotion.duration + object.horizontalMotion.delay) ||
      intEventActive(object.intEvents?.get('ch:51')) ||
      intEventActive(object.intEvents?.get('ch:64'))
    )
      return false;
    if (object.visible) unmatched.add(object);
  }
  const changes = [];
  for (const element of layer.querySelectorAll<HTMLElement>('[data-siglus-positioned]')) {
    const target = state.positionTargets.get(element);
    if (!target || !moved.has(target.object)) continue;
    // A descendant's destination crop or stage-space mask is positioned in stage coordinates.
    if (element.querySelector('[data-siglus-dst-clip], [data-siglus-masked]')) return false;
    changes.push({element, ...target});
    unmatched.delete(target.object);
  }
  if (unmatched.size) return false;
  const mounts: Promise<boolean>[] = [];
  for (const {element, object, originX, originY, opacityProperty, mount} of changes) {
    if (mount) {
      if (object.visible) mounts.push(mount());
      continue;
    }
    siglusApplyObjectPosition(state, element, object, originX, originY, systemLayer);
    if (!canPatchSprite(object)) continue;
    // Reuse the mounted bitmap. An unmounted sprite becoming visible was
    // rejected above so it will be inserted in the correct draw order.
    element.style.display = object.visible ? '' : 'none';
    if (object.scale || object.rotateZ !== undefined) {
      const {pivotX, pivotY} = computeObjectPlacement(object, object.frames[object.pattern]);
      element.style.transformOrigin = `${pivotX}px ${pivotY}px`;
      element.style.rotate = object.rotateZ ? `${object.rotateZ / 10}deg` : '';
      if (object.scale) element.style.scale = spriteScale(object.scale);
    }
    siglusApplyObjectOpacity(
      state,
      element,
      object,
      false,
      opacityProperty ?? 'opacity',
      systemLayer,
    );
  }
  return mounts.length ? Promise.all(mounts).then((results) => results.every(Boolean)) : true;
}

export function siglusApplyObjectClip(
  state: SiglusDisplayObjectRenderState,
  element: HTMLElement,
  object: DrawObject,
  key: 'dstClip' | 'sourceClip',
  [left, top, right, bottom]: readonly [number, number, number, number],
  width: number,
  height: number,
  systemLayer = false,
): void {
  const now = objectRenderNow(state, systemLayer);
  const active = [0, 1, 2, 3].map((edge) => {
    const ev = object.intEvents?.get(`${key}:${edge}`);
    return ev && (ev.mode !== 0 || now - ev.started < ev.duration + ev.delay) ? ev : undefined;
  });
  if (active.every((ev) => !ev)) {
    if (right <= left || bottom <= top) {
      element.style.clipPath = 'inset(100%)';
      return;
    }
    element.style.clipPath = `inset(${Math.max(0, top)}px ${Math.max(0, width - right)}px ${Math.max(0, height - bottom)}px ${Math.max(0, left)}px)`;
    return;
  }
  const edgePx = (edge: 0 | 1 | 2 | 3, fallback: number): string => {
    const ev = active[edge];
    if (!ev) return `${fallback}px`;
    if (ev.duration < 0 || (ev.mode !== 0 && ev.duration === 0)) {
      // WAAPI rejects negative durations and zero-length infinite loops;
      // native tick-eval 0x5d3d40 evaluates the signed-remainder edge
      // directly (loop remainders at 0x5d3d8c/0x5d3d9b).
      const v = evalObjectIntEvent(ev, now);
      return `${v !== undefined ? v : fallback}px`;
    }
    const property = `--siglus-${key === 'dstClip' ? 'dst' : 'source'}-clip-${edge}`;
    siglusRegisterAnimatedNumber(property);
    element.style.setProperty(property, String(fallback));
    const animation = element.animate(
      {[property]: [String(ev.from), String(ev.target)]},
      {
        duration: ev.duration,
        delay: ev.delay,
        easing: eventEasing(ev.easing),
        fill: 'both',
        iterations: ev.mode === 0 ? 1 : Infinity,
        direction: ev.mode === 2 ? 'alternate' : 'normal',
      },
    );
    animation.currentTime = Math.max(0, now - ev.started);
    return `calc(var(${property}) * 1px)`;
  };
  const leftPx = edgePx(0, left);
  const topPx = edgePx(1, top);
  const rightPx = edgePx(2, right);
  const bottomPx = edgePx(3, bottom);
  element.style.clipPath = `inset(max(0px, ${topPx}) max(0px, ${width}px - ${rightPx}) max(0px, ${height}px - ${bottomPx}) max(0px, ${leftPx}))`;
}

export function siglusDestinationClipLayer(
  state: SiglusDisplayObjectRenderState,
  object: DrawObject,
  [x, y]: readonly [number, number],
  systemLayer = false,
): {viewport: HTMLElement; content: HTMLElement} | undefined {
  const mask = object.mask === undefined ? undefined : state.objectMasks?.get(object.mask);
  if (!object.clip?.[0] && !mask?.url) return;
  // Native combines destination rectangles in stage coordinates before drawing the
  // transformed sprite. Keep the viewport outside the object's animated transform.
  const document = state.stage.ownerDocument;
  const viewport = document.createElement('div');
  viewport.dataset.siglusDstClip = '';
  viewport.style.cssText = `position:absolute;left:${-x}px;top:${-y}px;width:${state.width}px;height:${state.height}px;pointer-events:none`;
  // A scroll row owns its labels and number sprites. Mask the entire subtree once,
  // outside the moving object's transform, so the viewport stays fixed on stage.
  if (mask?.url) siglusApplyObjectMask(state, viewport, mask, 0, 0, systemLayer);
  if (object.clip?.[0]) {
    const [, left, top, right, bottom] = object.clip;
    siglusApplyObjectClip(
      state,
      viewport,
      object,
      'dstClip',
      [left, top, right, bottom],
      state.width,
      state.height,
      systemLayer,
    );
  }
  if (!x && !y) return {viewport, content: viewport};
  const content = document.createElement('div');
  content.style.cssText = `position:absolute;left:${x}px;top:${y}px;pointer-events:none`;
  viewport.append(content);
  return {viewport, content};
}

export function siglusApplyLeafOpacity(
  state: SiglusDisplayObjectRenderState,
  element: HTMLElement,
  object: DrawObject,
  animate: boolean,
  parentOpacity: readonly string[],
  systemLayer = false,
): void {
  let property = 'opacity';
  if (parentOpacity.length) {
    property = '--siglus-object-opacity';
    const target = state.positionTargets?.get(element);
    if (target) target.opacityProperty = property;
    siglusRegisterAnimatedNumber(property);
    const factor = [property, ...parentOpacity].map((name) => `var(${name})`).join(' * ');
    element.style.opacity = `calc(${factor})`;
  }
  siglusApplyObjectOpacity(state, element, object, animate, property, systemLayer);
}

export function siglusApplyObjectOpacity(
  state: SiglusDisplayObjectRenderState,
  element: HTMLElement,
  object: DrawObject,
  animate: boolean,
  property: string,
  systemLayer = false,
): void {
  const now = objectRenderNow(state, systemLayer);
  if (element.dataset && 'siglusZeroOpacity' in element.dataset) {
    delete element.dataset.siglusZeroOpacity;
  }
  const disableZeroAlphaButtons = (el: HTMLElement): void => {
    // Native 0x5fc8d5: composed tr == 0 exits C_elm_object::disp_proc before
    // button hit registration, so a faded-out overlay button must not swallow
    // pointer hits on buttons behind it.
    if (el.dataset) el.dataset.siglusZeroOpacity = '1';
    if (
      typeof HTMLButtonElement !== 'undefined' &&
      el instanceof HTMLButtonElement &&
      el.dataset?.siglusButton !== undefined
    ) {
      el.style.pointerEvents = 'none';
    } else if (typeof el.querySelectorAll === 'function') {
      for (const btn of el.querySelectorAll<HTMLButtonElement>('button[data-siglus-button]')) {
        btn.style.pointerEvents = 'none';
      }
    }
  };
  if (object.opacityElapsed !== undefined) {
    object.opacityStarted = now - object.opacityElapsed;
    object.opacityElapsed = undefined;
  }
  // Native compose (0x5feb3f): each rep multiplies the running integer
  // transparency with trunc-by-255 (int32 imul magic), rep curs unclamped.
  const trunc255Mul = (a: number, b: number) => Math.trunc(Math.imul(a, b) / 255);
  let staticTr = object.transparency ?? 255;
  const animatedFactors: string[] = [];
  for (const [slot, factor] of (object.trOffsets ?? []).entries()) {
    const ev = object.intEvents?.get(`tr_rep:${slot}`);
    if (ev && (ev.mode !== 0 || now - ev.started < ev.duration + ev.delay)) {
      if (ev.duration < 0 || (ev.mode !== 0 && ev.duration === 0)) {
        // WAAPI rejects negative durations and zero-length infinite loops;
        // native tick-eval (0x5d3d40) evaluates the value directly.
        const v = evalObjectIntEvent(ev, now);
        if (v !== undefined) animatedFactors.push(String(v / 255));
        else staticTr = trunc255Mul(staticTr, factor);
        continue;
      }
      const trProp = `--siglus-tr-rep-${slot}`;
      siglusRegisterAnimatedNumber(trProp);
      element.style.setProperty(trProp, String(factor / 255));
      const animation = element.animate(
        {
          [trProp]: [String(ev.from / 255), String(ev.target / 255)],
        },
        {
          duration: ev.duration,
          delay: ev.delay,
          easing: eventEasing(ev.easing),
          fill: 'both',
          iterations: ev.mode === 0 ? 1 : Infinity,
          direction: ev.mode === 2 ? 'alternate' : 'normal',
        },
      );
      animation.currentTime = Math.max(0, now - ev.started);
      animatedFactors.push(`var(${trProp})`);
    } else {
      staticTr = trunc255Mul(staticTr, factor);
    }
  }
  const transparencyValue = object.transparency ?? 255;
  const staticRepScale = transparencyValue !== 0 ? staticTr / transparencyValue : 1;
  const baseOpacity = animatedFactors.length
    ? (transparencyValue / 255) * staticRepScale
    : staticTr / 255;
  const trLoopEv = object.intEvents?.get('ch:72');
  const hasTrLoop = Boolean(trLoopEv && trLoopEv.mode !== 0 && trLoopEv.duration > 0);
  const hasTrLoopNeg = Boolean(trLoopEv && trLoopEv.mode !== 0 && trLoopEv.duration < 0);
  const effectiveOpacity: DrawObject['opacity'] =
    object.opacity ??
    (trLoopEv && trLoopEv.mode === 0
      ? [trLoopEv.target, trLoopEv.duration, trLoopEv.delay, trLoopEv.easing, trLoopEv.from]
      : undefined);
  const effectiveOpacityStarted =
    object.opacity !== undefined ? object.opacityStarted : trLoopEv?.started;
  const fadeElapsed =
    effectiveOpacityStarted === undefined ? 0 : Math.max(0, now - effectiveOpacityStarted);
  const hasFade = Boolean(
    !hasTrLoop &&
    !hasTrLoopNeg &&
    effectiveOpacity &&
    (animate || effectiveOpacityStarted !== undefined) &&
    effectiveOpacity[1] + effectiveOpacity[2] > fadeElapsed,
  );
  if (animatedFactors.length) {
    if (hasTrLoop && trLoopEv) {
      const fadeProp = '--siglus-fade-opacity';
      siglusRegisterAnimatedNumber(fadeProp);
      element.style.setProperty(fadeProp, String(trLoopEv.target / 255));
      const animation = element.animate(
        {
          [fadeProp]: [String(trLoopEv.from / 255), String(trLoopEv.target / 255)],
        },
        {
          duration: trLoopEv.duration,
          delay: trLoopEv.delay,
          easing: eventEasing(trLoopEv.easing),
          fill: 'both',
          iterations: Infinity,
          direction: trLoopEv.mode === 2 ? 'alternate' : 'normal',
        },
      );
      animation.currentTime = Math.max(0, now - trLoopEv.started);
      animatedFactors.push(`var(${fadeProp})`);
      if (staticRepScale !== 1) animatedFactors.push(String(staticRepScale));
    } else if (hasTrLoopNeg && trLoopEv) {
      const fadeProp = '--siglus-fade-opacity';
      siglusRegisterAnimatedNumber(fadeProp);
      const v = evalObjectIntEvent(trLoopEv, now);
      // Directly evaluated alphas saturate to [0, 255] (#37 tick-eval
      // rendering); WAAPI-carried endpoints below stay unclamped.
      element.style.setProperty(
        fadeProp,
        String(Math.max(0, Math.min(255, v ?? trLoopEv.from)) / 255),
      );
      animatedFactors.push(`var(${fadeProp})`);
      if (staticRepScale !== 1) animatedFactors.push(String(staticRepScale));
    } else if (hasFade && effectiveOpacity) {
      const [target, duration, delay, mode, start] = effectiveOpacity;
      const fadeProp = '--siglus-fade-opacity';
      siglusRegisterAnimatedNumber(fadeProp);
      element.style.setProperty(fadeProp, String(target / 255));
      // WAAPI rejects negative durations (native tick-eval handles them);
      // the static target value above already applies.
      if (duration >= 0) {
        const animation = element.animate(
          {[fadeProp]: [String(start / 255), String(target / 255)]},
          {duration, delay, easing: eventEasing(mode), fill: 'both'},
        );
        animation.currentTime = Math.max(0, fadeElapsed);
        if (target === 0) {
          if (start === 0) disableZeroAlphaButtons(element);
          else
            animation.finished?.then(
              () => {
                if (element.isConnected) disableZeroAlphaButtons(element);
              },
              () => {},
            );
        }
      } else if (target === 0) {
        disableZeroAlphaButtons(element);
      }
      animatedFactors.push(`var(${fadeProp})`);
      if (staticRepScale !== 1) animatedFactors.push(String(staticRepScale));
    } else if (baseOpacity !== 1) {
      animatedFactors.push(String(baseOpacity));
      if (staticTr === 0) disableZeroAlphaButtons(element);
    }
    element.style.setProperty(
      property,
      animatedFactors.length === 1 ? animatedFactors[0]! : `calc(${animatedFactors.join(' * ')})`,
    );
    return;
  }
  if (object.transparency !== undefined || object.trOffsets?.length)
    element.style.setProperty(property, String(baseOpacity));
  if (hasTrLoopNeg && trLoopEv) {
    const v = evalObjectIntEvent(trLoopEv, now);
    const resolved = Math.max(0, Math.min(255, v ?? trLoopEv.from)) * staticRepScale;
    const value = String(resolved / 255);
    if (property.startsWith('--')) element.style.setProperty(property, value);
    else (element.style as unknown as Record<string, string>)[property] = value;
    if (resolved <= 0) disableZeroAlphaButtons(element);
    return;
  }
  if (hasTrLoop && trLoopEv) {
    const animation = element.animate(
      {
        [property]: [
          String((trLoopEv.from / 255) * staticRepScale),
          String((trLoopEv.target / 255) * staticRepScale),
        ],
      },
      {
        duration: trLoopEv.duration,
        delay: trLoopEv.delay,
        easing: eventEasing(trLoopEv.easing),
        fill: 'both',
        iterations: Infinity,
        direction: trLoopEv.mode === 2 ? 'alternate' : 'normal',
      },
    );
    animation.currentTime = Math.max(0, now - trLoopEv.started);
    return;
  }
  if (!hasFade || !effectiveOpacity) {
    if (staticTr === 0) disableZeroAlphaButtons(element);
    return;
  }
  const [target, duration, delay, mode, start] = effectiveOpacity;
  if (duration >= 0) {
    const animation = element.animate(
      {
        [property]: [
          String((start / 255) * staticRepScale),
          String((target / 255) * staticRepScale),
        ],
      },
      {duration, delay, easing: eventEasing(mode), fill: 'both'},
    );
    animation.currentTime = Math.max(0, fadeElapsed);
    if (target * staticRepScale <= 0) {
      if (start * staticRepScale <= 0) disableZeroAlphaButtons(element);
      else
        animation.finished?.then(
          () => {
            if (element.isConnected) disableZeroAlphaButtons(element);
          },
          () => {},
        );
    }
  } else if (target * staticRepScale <= 0) {
    disableZeroAlphaButtons(element);
  }
}

export function siglusApplyObjectPosition(
  state: SiglusDisplayObjectRenderState,
  element: HTMLElement,
  object: DrawObject,
  originX = 0,
  originY = 0,
  systemLayer = false,
): void {
  const targets = (state.positionTargets ??= new WeakMap());
  if (!targets.has(element)) {
    targets.set(element, {object, originX, originY});
    element.dataset.siglusPositioned = '';
  }
  // A flat sprite can move through compositor transforms without laying out
  // its stage on every tick. Groups and stage-space effects keep layout motion.
  const useTranslation =
    !object.children && !object.blend && !object.clip?.[0] && object.mask === undefined;
  const now = objectRenderNow(state, systemLayer);
  for (const axis of ['x', 'y'] as const) {
    const property = axis === 'x' ? 'left' : 'top';
    const offsets = object.positionOffsets?.[axis];
    const baseOriginRaw = axis === 'x' ? originX : originY;
    const baseOrigin = Number.isFinite(baseOriginRaw) ? baseOriginRaw : 0;
    const offsetSum = (offsets ?? []).reduce(
      (sum, value) => sum + (value === undefined || value === null ? 0 : value),
      0,
    );
    const origin = baseOrigin + offsetSum;
    const rawPosition = object[axis];
    const position = rawPosition === undefined || rawPosition === null ? 0 : rawPosition;
    element.style[property] = `${position + origin}px`;
    const loopEv = object.intEvents?.get(axis === 'x' ? 'ch:51' : 'ch:64');
    if (loopEv && loopEv.mode !== 0 && loopEv.duration > 0) {
      const animation = element.animate(
        useTranslation
          ? [
              additiveTranslation(axis, loopEv.from - position),
              additiveTranslation(axis, loopEv.target - position),
            ]
          : {[property]: [`${loopEv.from + origin}px`, `${loopEv.target + origin}px`]},
        {
          duration: loopEv.duration,
          delay: loopEv.delay,
          easing: eventEasing(loopEv.easing),
          fill: 'both',
          iterations: Infinity,
          direction: loopEv.mode === 2 ? 'alternate' : 'normal',
        },
      );
      animation.currentTime = Math.max(0, now - loopEv.started);
    } else if (loopEv && loopEv.mode !== 0 && loopEv.duration < 0) {
      // WAAPI rejects negative durations; native tick-eval 0x5d3d40
      // evaluates the signed-remainder position directly each render.
      const v = evalObjectIntEvent(loopEv, now);
      if (v !== undefined) element.style[property] = `${Math.trunc(v) + origin}px`;
    } else {
      const event = object.positionEvents?.[axis];
      if (event) {
        const elapsed = Math.max(0, now - event.started);
        const duration = Number(event.time.duration ?? 0);
        const total = duration + Number(event.time.delay ?? 0);
        if (duration >= 0 && elapsed < total) {
          const animation = element.animate(
            useTranslation
              ? [additiveTranslation(axis, event.from - position), additiveTranslation(axis, 0)]
              : {[property]: [`${event.from + origin}px`, element.style[property]]},
            event.time,
          );
          animation.currentTime = elapsed;
        }
      }
    }
    for (const [index, offset] of object.offsetEvents?.[axis] ?? []) {
      const elapsed = Math.max(0, now - offset.started);
      const total = Number(offset.time.duration ?? 0) + Number(offset.time.delay ?? 0);
      const isInfinite = offset.time.iterations === Infinity;
      if (!isInfinite && elapsed >= total) continue;
      if (isInfinite && Number(offset.time.duration ?? 0) <= 0) continue;
      const base = offsets?.[index] ?? 0;
      const startDelta = offset.from - base;
      const endDelta = (offset.to ?? base) - base;
      const animation = element.animate(
        [additiveTranslation(axis, startDelta), additiveTranslation(axis, endDelta)],
        offset.time,
      );
      animation.currentTime = elapsed;
    }
  }
}

function spriteScale([x, y]: readonly [number, number]): string {
  const sx = x === undefined || x === null ? 1000 : x;
  const sy = y === undefined || y === null ? 1000 : y;
  return `${sx / 1000} ${sy / 1000}`;
}

export function siglusApplyObjectScale(
  state: SiglusDisplayObjectRenderState,
  element: HTMLElement,
  object: DrawObject,
  origin: readonly [number, number],
  systemLayer = false,
): void {
  const now = objectRenderNow(state, systemLayer);
  const activeEvent = (key: string): ObjectIntEvent | undefined => {
    const ev = object.intEvents?.get(key);
    return ev && ev.duration > 0 && (ev.mode !== 0 || now < ev.endAt) ? ev : undefined;
  };
  const rotXEv = activeEvent('ch:69');
  const rotYEv = activeEvent('ch:70');
  const rotZEv = activeEvent('ch:71');
  const scaleXLoop = activeEvent('ch:67');
  const scaleYLoop = activeEvent('ch:68');
  const hasTransform =
    Boolean(object.scale) ||
    Boolean(object.rotateX) ||
    Boolean(object.rotateY) ||
    Boolean(object.rotateZ) ||
    Boolean(rotXEv || rotYEv || rotZEv || scaleXLoop || scaleYLoop);
  if (hasTransform) element.style.transformOrigin = `${origin[0]}px ${origin[1]}px`;
  if (rotZEv) {
    element.style.rotate = `${rotZEv.target / 10}deg`;
    const anim = element.animate(
      {rotate: [`${rotZEv.from / 10}deg`, `${rotZEv.target / 10}deg`]},
      {
        duration: rotZEv.duration,
        delay: rotZEv.delay,
        easing: eventEasing(rotZEv.easing),
        fill: 'both',
        iterations: rotZEv.mode === 0 ? 1 : Infinity,
        direction: rotZEv.mode === 2 ? 'alternate' : 'normal',
      },
    );
    anim.currentTime = Math.max(0, now - rotZEv.started);
  } else if (object.rotateZ) {
    element.style.rotate = `${object.rotateZ / 10}deg`;
  }
  if (rotXEv || rotYEv) {
    const parts: string[] = [];
    for (const [ev, prop, fn, fallback] of [
      [rotXEv, '--siglus-rot-x', 'rotateX', object.rotateX ?? 0],
      [rotYEv, '--siglus-rot-y', 'rotateY', object.rotateY ?? 0],
    ] as const) {
      if (ev) {
        siglusRegisterAnimatedNumber(prop);
        element.style.setProperty(prop, String(ev.target / 10));
        const anim = element.animate(
          {[prop]: [String(ev.from / 10), String(ev.target / 10)]},
          {
            duration: ev.duration,
            delay: ev.delay,
            easing: eventEasing(ev.easing),
            fill: 'both',
            iterations: ev.mode === 0 ? 1 : Infinity,
            direction: ev.mode === 2 ? 'alternate' : 'normal',
          },
        );
        anim.currentTime = Math.max(0, now - ev.started);
        parts.push(`${fn}(calc(var(${prop}) * 1deg))`);
      } else if (fallback) {
        parts.push(`${fn}(${fallback / 10}deg)`);
      }
    }
    if (parts.length) element.style.transform = parts.join(' ');
  } else if (object.rotateX || object.rotateY) {
    const parts: string[] = [];
    if (object.rotateX) parts.push(`rotateX(${object.rotateX / 10}deg)`);
    if (object.rotateY) parts.push(`rotateY(${object.rotateY / 10}deg)`);
    element.style.transform = parts.join(' ');
  }
  const toneFilter =
    object.tonecurveNo !== undefined
      ? siglusToneCurveFilterUrl(state as unknown as SiglusDisplayMaskState, object.tonecurveNo)
      : undefined;
  const subFilter =
    object.blend === 2
      ? siglusReverseSubtractFilterUrl(state as unknown as SiglusDisplayMaskState)
      : undefined;
  const staticColorFilter = (cp: DrawObject['colorProps']): string => {
    if (!cp) return '';
    // Shader 0xa83fa0 samples the original RGB for mono and subtracts
    // dark per channel. CSS grayscale and brightness use different math.
    const matrix = computeColorMatrix(cp);
    return matrix
      ? siglusColorFilterUrl(state as unknown as SiglusDisplayMaskState, matrix, (filter) =>
          siglusAppendColorMatrix(filter, matrix),
        )
      : '';
  };
  const colorChannelMap: ReadonlyArray<[string, keyof NonNullable<DrawObject['colorProps']>]> = [
    ['ch:73', 'mono'],
    ['ch:74', 'reverse'],
    ['ch:75', 'bright'],
    ['ch:76', 'dark'],
    ['ch:83', 'colorRate'],
    ['ch:84', 'addR'],
    ['ch:85', 'addG'],
    ['ch:86', 'addB'],
    ['ch:87', 'colorR'],
    ['ch:88', 'colorG'],
    ['ch:89', 'colorB'],
  ];
  const activeColorEvents = colorChannelMap.flatMap(([ch, prop]) => {
    const ev = object.intEvents?.get(ch);
    if (ev && (ev.mode === 0 ? now >= ev.endAt : ev.duration === 0)) return [];
    return ev ? [[prop, ev] as const] : [];
  });
  if (activeColorEvents.length) {
    const baseCp = {...(object.colorProps ?? {})};
    if (!state.colorFilterSvg) {
      const svg = document.createElementNS(svgNamespace, 'svg');
      svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      svg.append(document.createElementNS(svgNamespace, 'defs'));
      state.stage.append(svg);
      state.colorFilterSvg = svg;
    }
    const filterId = `siglus-cm-dyn-${(state.dynamicColorFilterId = (state.dynamicColorFilterId ?? 0) + 1)}`;
    const filterEl = document.createElementNS(svgNamespace, 'filter');
    filterEl.id = filterId;
    filterEl.setAttribute('color-interpolation-filters', 'sRGB');
    const matrixEl = document.createElementNS(svgNamespace, 'feColorMatrix');
    matrixEl.setAttribute('type', 'matrix');
    filterEl.append(matrixEl);
    state.colorFilterSvg!.firstElementChild!.append(filterEl);
    const dynUrl = `url(#${filterId})`;
    element.style.filter = [dynUrl, toneFilter, subFilter].filter(Boolean).join(' ');
    const identityMatrix = '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0';
    const sample = (t: number): boolean => {
      let running = false;
      const cur = {...baseCp};
      for (const [prop, ev] of activeColorEvents) {
        const v = evalObjectIntEvent(ev, t);
        if (v !== undefined) {
          cur[prop] = v;
          running = true;
        }
      }
      matrixEl.setAttribute('values', computeColorMatrix(cur) ?? identityMatrix);
      return running;
    };
    const stillRunning = sample(now);
    if (!stillRunning) {
      filterEl.remove();
      element.style.filter = [staticColorFilter(object.colorProps), toneFilter, subFilter]
        .filter(Boolean)
        .join(' ');
    } else {
      let mounted = false;
      let unmountedTicks = 0;
      const cleanup = () => filterEl.remove();
      siglusSubscribeFrame(
        state as unknown as SiglusClockState,
        (tick) => {
          if (state.signal?.aborted) {
            cleanup();
            return false;
          }
          if (element.isConnected) mounted = true;
          else if (mounted || ++unmountedTicks > 8) {
            cleanup();
            return false;
          }
          const frameNow = systemLayer ? tick.realNow : tick.gameNow;
          if (!sample(frameNow)) {
            cleanup();
            element.style.filter = [staticColorFilter(object.colorProps), toneFilter, subFilter]
              .filter(Boolean)
              .join(' ');
            return false;
          }
          return true;
        },
        {pauseWithGame: !systemLayer},
      );
    }
  } else {
    const staticFilter = [staticColorFilter(object.colorProps), toneFilter, subFilter]
      .filter(Boolean)
      .join(' ');
    if (staticFilter) element.style.filter = staticFilter;
  }
  const hasLoopScale = Boolean(
    (scaleXLoop && scaleXLoop.mode !== 0) || (scaleYLoop && scaleYLoop.mode !== 0),
  );
  if (!object.scale && !hasLoopScale) return;
  if (!object.scaleEvents && !hasLoopScale) {
    element.style.scale = spriteScale(object.scale!);
    return;
  }
  const scaleBase = object.scale ?? ([1000, 1000] as const);
  const properties = ['--siglus-scale-x', '--siglus-scale-y'] as const;
  element.style.scale = properties.map((property) => `var(${property})`).join(' ');
  for (const [index, axis] of (['x', 'y'] as const).entries()) {
    const property = properties[index]!;
    siglusRegisterAnimatedNumber(property);
    const to = String(scaleBase[index]! / 1000);
    element.style.setProperty(property, to);
    const loopEv = axis === 'x' ? scaleXLoop : scaleYLoop;
    if (loopEv && loopEv.mode !== 0) {
      const anim = element.animate(
        {[property]: [String(loopEv.from / 1000), String(loopEv.target / 1000)]},
        {
          duration: loopEv.duration,
          delay: loopEv.delay,
          easing: eventEasing(loopEv.easing),
          fill: 'both',
          iterations: Infinity,
          direction: loopEv.mode === 2 ? 'alternate' : 'normal',
        },
      );
      anim.currentTime = Math.max(0, now - loopEv.started);
      continue;
    }
    const event = object.scaleEvents?.[axis];
    if (event) {
      const elapsed = Math.max(0, now - event.started);
      const duration = Number(event.time.duration ?? 0);
      const total = duration + Number(event.time.delay ?? 0);
      if (duration >= 0 && elapsed < total) {
        const animation = element.animate(
          {[property]: [String(event.from / 1000), to]},
          event.time,
        );
        animation.currentTime = elapsed;
      }
    }
  }
}
