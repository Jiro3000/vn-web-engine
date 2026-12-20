/**
 * Display object-mask management and SVG color-filter builders, extracted
 * from display.ts. SiglusDisplay passes `this as unknown as
 * SiglusDisplayMaskState` so plain-object `.call()` invocation of the
 * prototype delegates keeps working (own-property stubs for
 * `colorFilterUrl` / `graphic` on plain receivers are honoured).
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3), verified
 * with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Color stage HLSL at VA 0xa83fa0 (stage A: reverse lerp toward
 *   `1.0f - org`, mono lerp toward `dot(g_Mono, org)`, `+g_C0.z`,
 *   `-g_C0.w`, alpha restored) and VA 0xa840c0 (stage B: tint lerp by
 *   `g_C1.w`, then `+= g_C2`); shader-name constructors push those VAs at
 *   0x7250af / 0x72514f. All eleven int color fields are clamped to
 *   [0, 255] by the setters at 0x558b00..0x558d09 (`test eax,eax` / `jns`
 *   plus `cmp edx,0xff` / `cmovg` at e.g. 0x558cfd). The /255 constant
 *   builders divide by 255.0 [0xa86e08] (`divss` at 0x70e829) and by the
 *   float4 255 at [0xa876d0] (`divps` at 0x70e922).
 * - Tonecurve lookup lives in the compiled ps_2_0 blobs in .rsrc
 *   (sampler `my_sampler_tonecurve`; the `mono` constant-table default
 *   float4 (0.2989, 0.5886, 0.1145, 0) recurs at file offset 0x7e15fc):
 *   luminance is mixed by that constant before the per-channel lookup
 *   and the sprite alpha is retained.
 * - Mask x/y offsets are int-event channels: the base offset is the
 *   channel dword at +0x04, the evaluated current value lands at +0x18
 *   via `cvttsd2si` in eval leaf 0x5d3d40 (truncation at 0x5d3de4,
 *   saturating out-of-range doubles to INT32_MIN), so offsets stored
 *   here go through the same saturating truncation.
 * - Blend mode 2 is D3DBLENDOP_REVSUBTRACT; the web pairing inverts RGB
 *   with feColorMatrix and keeps alpha, then multiplies against the
 *   backdrop (pixel-exact subtract for composite layers lives in
 *   `compositeReverseSubtract` in object-events.ts).
 */
import type {SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import {
  siglusMarkWebGlMasksDirty,
  type SiglusDisplayWebGlState,
} from './display-webgl.js';
import {evalObjectIntEvent, type Graphic, type ObjectIntEvent} from './object-events.js';
import {siglusTruncateInt32} from './math.js';
import {eventEasing} from './timing.js';

const svgNamespace = 'http://www.w3.org/2000/svg';

/** Thrown by the display resource lookup for a missing image file. */
export class MissingSiglusImageError extends Error {}

export interface SiglusObjectMaskEntry {
  name?: string;
  url?: string;
  x: number;
  y: number;
  xEvent?: ObjectIntEvent;
  yEvent?: ObjectIntEvent;
}

export interface SiglusDisplayMaskState {
  objectMasks: Map<number, SiglusObjectMaskEntry>;
  pendingObjectMasks: Map<number, object>;
  objectMaskRestoreGeneration: number;
  maskUrlCache: Map<string, string>;
  /**
   * Decoded mask graphics by lowercase mask name, stashed by
   * `siglusSetObjectMask` alongside the data-URL cache so the WebGL2
   * presenter can upload the same graphic as a `'mask'` texture
   * (display-webgl.ts `maskForQuad`). Absent on plain receivers that
   * never load a graphic; created on first successful load.
   */
  maskGraphics?: Map<string, Graphic>;
  colorFilterSvg?: SVGSVGElement;
  colorFilterCache: Map<string, string>;
  toneCurves?: ReadonlyMap<number, SiglusToneCurve>;
  stage: {append(...nodes: unknown[]): void};
  signal?: AbortSignal;
  graphic(name: string, pattern?: number): Promise<Graphic>;
  node(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
}

function maskMap(state: SiglusDisplayMaskState): Map<number, SiglusObjectMaskEntry> {
  state.objectMasks ??= new Map();
  return state.objectMasks;
}

function pendingMaskMap(state: SiglusDisplayMaskState): Map<number, object> {
  state.pendingObjectMasks ??= new Map();
  return state.pendingObjectMasks;
}

function maskUrlCacheOf(state: SiglusDisplayMaskState): Map<string, string> {
  state.maskUrlCache ??= new Map();
  return state.maskUrlCache;
}

function colorFilterCacheOf(state: SiglusDisplayMaskState): Map<string, string> {
  state.colorFilterCache ??= new Map();
  return state.colorFilterCache;
}

/**
 * Re-present through the WebGL2 presenter after a mask mutation
 * (entry set/cleared, x/y offset, x/y intEvent) so the GPU mask
 * stage picks the change up immediately; a no-op for plain-object
 * receivers without a live presenter (display-webgl.ts guards).
 */
function markWebGlMasksDirty(state: SiglusDisplayMaskState): void {
  siglusMarkWebGlMasksDirty(state as unknown as SiglusDisplayWebGlState);
}

type ColorFilterSetup = (filter: SVGFilterElement) => void;
type ColorFilterUrlFn = (key: string, setup: ColorFilterSetup) => string;

// Plain-object receivers may carry an own `colorFilterUrl` stub (the
// prototype method itself is not an own property, so real instances
// always take the field-based path). The WeakSet guards the case where
// the own property is the prototype wrapper, which re-enters here.
const delegatingColorFilter = new WeakSet<object>();

function ownColorFilterUrl(state: SiglusDisplayMaskState): ColorFilterUrlFn | undefined {
  if (!Object.prototype.hasOwnProperty.call(state, 'colorFilterUrl')) return undefined;
  const fn = (state as unknown as {colorFilterUrl?: unknown}).colorFilterUrl;
  return typeof fn === 'function' ? (fn as ColorFilterUrlFn) : undefined;
}

function callOwnColorFilterUrl(
  state: SiglusDisplayMaskState,
  own: ColorFilterUrlFn,
  key: string,
  setup: ColorFilterSetup,
): string {
  delegatingColorFilter.add(state);
  try {
    return own.call(state, key, setup);
  } finally {
    delegatingColorFilter.delete(state);
  }
}

export function siglusSetObjectMask(
  state: SiglusDisplayMaskState,
  slot: number,
  name?: string,
): Promise<void> {
  const masks = maskMap(state);
  const pending = pendingMaskMap(state);
  const maskUrlCache = maskUrlCacheOf(state);
  pending.delete(slot);
  if (name === undefined) {
    masks.delete(slot);
    markWebGlMasksDirty(state);
    return Promise.resolve();
  }
  const existing = masks.get(slot);
  if (existing?.name === name && existing.url) return Promise.resolve();
  const update = {};
  pending.set(slot, update);
  const key = name.toLowerCase();
  return (async (): Promise<void> => {
    try {
      let url = maskUrlCache.get(key);
      if (url) {
        maskUrlCache.delete(key);
        maskUrlCache.set(key, url);
      } else {
        let graphic: Graphic;
        try {
          graphic = await state.graphic(name);
        } catch (error) {
          if (error instanceof MissingSiglusImageError) {
            if (pending.get(slot) !== update) return;
            const prev = masks.get(slot);
            masks.set(slot, {
              name,
              x: prev?.x ?? 0,
              y: prev?.y ?? 0,
              ...(prev?.xEvent ? {xEvent: prev.xEvent} : {}),
              ...(prev?.yEvent ? {yEvent: prev.yEvent} : {}),
            });
            // No decoded graphic: the sprite stays DOM-owned, but a
            // previously GPU-drawn masked sprite must re-present so
            // the DOM fallback becomes the visible surface again.
            markWebGlMasksDirty(state);
            return;
          }
          throw error;
        }
        if (pending.get(slot) !== update) return;
        // Keep the decoded graphic for the WebGL2 presenter's mask
        // texture upload (same lowercase key as the data-URL cache),
        // so a masked sprite can move from the CSS-mask DOM path to
        // the GPU mask stage without a second decode.
        (state.maskGraphics ??= new Map()).set(key, graphic);
        const canvas =
          typeof HTMLCanvasElement !== 'undefined' && graphic.image instanceof HTMLCanvasElement
            ? graphic.image
            : state.node(graphic);
        url = canvas.toDataURL();
        maskUrlCache.set(key, url);
        if (maskUrlCache.size > 32) {
          maskUrlCache.delete(maskUrlCache.keys().next().value!);
        }
      }
      const prev = masks.get(slot);
      masks.set(slot, {
        name,
        url,
        x: prev?.x ?? 0,
        y: prev?.y ?? 0,
        ...(prev?.xEvent ? {xEvent: prev.xEvent} : {}),
        ...(prev?.yEvent ? {yEvent: prev.yEvent} : {}),
      });
      markWebGlMasksDirty(state);
    } finally {
      if (pending.get(slot) === update) pending.delete(slot);
    }
  })();
}

export function siglusSetObjectMaskOffset(
  state: SiglusDisplayMaskState,
  slot: number,
  axis: 'x' | 'y',
  value: number,
): number {
  const masks = maskMap(state);
  let entry = masks.get(slot);
  if (!entry) {
    entry = {x: 0, y: 0};
    masks.set(slot, entry);
  }
  // Native eval leaf 0x5d3d40 stores via cvttsd2si (0x5d3de4): truncation
  // toward zero, saturating to INT32_MIN out of range.
  entry[axis] = siglusTruncateInt32(value);
  markWebGlMasksDirty(state);
  return entry[axis];
}

export function siglusSetObjectMaskEvent(
  state: SiglusDisplayMaskState,
  slot: number,
  axis: 'x' | 'y',
  event?: ObjectIntEvent,
): void {
  const masks = maskMap(state);
  let entry = masks.get(slot);
  if (!entry) {
    if (!event) return;
    entry = {x: 0, y: 0};
    masks.set(slot, entry);
  }
  if (axis === 'x') entry.xEvent = event;
  else entry.yEvent = event;
  markWebGlMasksDirty(state);
}

function maskClockNow(
  state: {
    presenterNow?: () => number;
    webglNow?: () => number;
    webglPausedAt?: number;
    webglPauseOffset?: number;
  },
  systemLayer = false,
): number {
  if (systemLayer) return performance.now();
  if (typeof state.presenterNow === 'function') return state.presenterNow();
  if (state.webglNow || state.webglPausedAt !== undefined || (state.webglPauseOffset ?? 0) !== 0) {
    const raw = typeof state.webglNow === 'function' ? state.webglNow() : performance.now();
    const offset = state.webglPauseOffset ?? 0;
    return state.webglPausedAt === undefined ? raw - offset : state.webglPausedAt - offset;
  }
  return performance.now();
}

export function siglusApplyObjectMask(
  state: Pick<SiglusDisplayMaskState, 'signal'> & {
    presenterNow?: () => number;
    webglNow?: () => number;
    webglPausedAt?: number;
    webglPauseOffset?: number;
  },
  element: HTMLElement,
  mask: {url?: string; x: number; y: number; xEvent?: ObjectIntEvent; yEvent?: ObjectIntEvent},
  baseOffsetX: number,
  baseOffsetY: number,
  systemLayer = false,
): void {
  if (!mask.url) return;
  element.dataset.siglusMasked = '1';
  element.style.maskImage = `url("${mask.url}")`;
  element.style.maskMode = 'luminance';
  element.style.maskRepeat = 'no-repeat';
  const staticPos = `${mask.x - baseOffsetX}px ${mask.y - baseOffsetY}px`;
  element.style.maskPosition = staticPos;
  const now = maskClockNow(state, systemLayer);
  const active = (ev?: ObjectIntEvent) =>
    ev && (ev.mode === 0 ? now < ev.endAt : ev.duration !== 0) ? ev : undefined;
  const xEv = active(mask.xEvent);
  const yEv = active(mask.yEvent);
  if (!xEv && !yEv) return;
  // 0x5d3de4/0x5d3e29/0x5d3e6b truncate the absolute offset before
  // viewport translation. Use the same frame sampler for one and two axes.
  // WAAPI can represent a delayed step exactly and provides a fallback
  // for hosts with animation support but no frame clock.
  const ev = xEv && yEv ? undefined : (xEv ?? yEv);
  // WAAPI cannot express the wrapped turn period (0x5d3d97) or the
  // return to the channel base after an unknown easing's delay (0x5d3e34).
  if (
    ev &&
    (ev.duration === 0 || typeof requestAnimationFrame !== 'function') &&
    ev.duration >= 0 &&
    (ev.mode !== 2 || ev.duration <= 0x3fffffff) &&
    (ev.easing === 0 || ev.easing === 1 || ev.easing === 2) &&
    typeof element.animate === 'function'
  ) {
    const fromX = (xEv ? xEv.from : mask.x) - baseOffsetX;
    const fromY = (yEv ? yEv.from : mask.y) - baseOffsetY;
    const toX = (xEv ? xEv.target : mask.x) - baseOffsetX;
    const toY = (yEv ? yEv.target : mask.y) - baseOffsetY;
    const anim = element.animate(
      {maskPosition: [`${fromX}px ${fromY}px`, `${toX}px ${toY}px`]},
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
    return;
  }
  // Sample until finished or unmounted.
  const sample = (t: number): boolean => {
    const vx = xEv ? evalObjectIntEvent(xEv, t) : undefined;
    const vy = yEv ? evalObjectIntEvent(yEv, t) : undefined;
    const cx = (vx ?? mask.x) - baseOffsetX;
    const cy = (vy ?? mask.y) - baseOffsetY;
    element.style.maskPosition = `${cx}px ${cy}px`;
    return vx !== undefined || vy !== undefined;
  };
  if (!sample(now) || typeof requestAnimationFrame !== 'function') {
    element.style.maskPosition = staticPos;
    return;
  }
  let mounted = false;
  let unmountedTicks = 0;
  const tick = () => {
    if (state.signal?.aborted) return;
    if (element.isConnected) mounted = true;
    else if (mounted || ++unmountedTicks > 8) return;
    if (!sample(maskClockNow(state, systemLayer))) {
      element.style.maskPosition = staticPos;
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export function siglusGetObjectMaskOffset(
  state: SiglusDisplayMaskState,
  slot: number,
  axis: 'x' | 'y',
): number {
  return maskMap(state).get(slot)?.[axis] ?? 0;
}

export function siglusSaveObjectMasks(
  state: SiglusDisplayMaskState,
): [number, {name?: string; x: number; y: number}][] {
  return [...maskMap(state)].map(([slot, m]) => [slot, {name: m.name, x: m.x, y: m.y}]);
}

export async function siglusRestoreObjectMasks(
  state: SiglusDisplayMaskState,
  saved?: readonly [number, {name?: string; x: number; y: number}][],
): Promise<void> {
  const generation = (state.objectMaskRestoreGeneration =
    (state.objectMaskRestoreGeneration | 0) + 1);
  const masks = maskMap(state);
  pendingMaskMap(state).clear();
  masks.clear();
  for (const [slot, m] of saved ?? []) {
    if (generation !== state.objectMaskRestoreGeneration) return;
    masks.set(slot, {x: siglusTruncateInt32(m.x), y: siglusTruncateInt32(m.y)});
    if (m.name) await siglusSetObjectMask(state, slot, m.name);
  }
}

export function siglusColorFilterUrl(
  state: SiglusDisplayMaskState,
  key: string,
  setup: ColorFilterSetup,
): string {
  const own = ownColorFilterUrl(state);
  if (own && !delegatingColorFilter.has(state)) {
    return callOwnColorFilterUrl(state, own, key, setup);
  }
  const cache = colorFilterCacheOf(state);
  const cached = cache.get(key);
  if (cached) return cached;
  if (!state.colorFilterSvg) {
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    const defs = document.createElementNS(svgNamespace, 'defs');
    svg.append(defs);
    state.stage.append(svg);
    state.colorFilterSvg = svg;
  }
  const id = 'siglus-cm-' + cache.size;
  const filter = document.createElementNS(svgNamespace, 'filter');
  filter.id = id;
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  setup(filter);
  state.colorFilterSvg.firstChild!.appendChild(filter);
  const url = `url(#${id})`;
  cache.set(key, url);
  return url;
}

export function siglusAppendColorMatrix(filter: SVGFilterElement, matrix: string): void {
  const transform = document.createElementNS(svgNamespace, 'feColorMatrix');
  transform.setAttribute('type', 'matrix');
  transform.setAttribute('values', matrix);
  filter.append(transform);
}

export function siglusReverseSubtractFilterUrl(state: SiglusDisplayMaskState): string {
  // Native D3D9 blend mode 2 (D3DBLENDOP_REVSUBTRACT): invert RGB while keeping alpha,
  // paired with mix-blend-mode: multiply -> out = dst * (1 - srcA * srcRGB).
  const setup: ColorFilterSetup = (filter) => {
    siglusAppendColorMatrix(filter, '-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0');
  };
  const own = ownColorFilterUrl(state);
  if (own && !delegatingColorFilter.has(state)) {
    return callOwnColorFilterUrl(state, own, 'blend:revsub', setup);
  }
  return siglusColorFilterUrl(state, 'blend:revsub', setup);
}

export function siglusToneCurveFilterUrl(
  state: SiglusDisplayMaskState,
  index: number,
): string | undefined {
  const curve = state.toneCurves?.get(index);
  if (!curve) return undefined;
  const setup: ColorFilterSetup = (filter) => {
    // The compiled tonecurve pixel shaders (.rsrc ps_2_0 blobs, sampler
    // my_sampler_tonecurve) mix luminance before looking up the three
    // channels, and retain the sprite's alpha. The loader keeps the
    // monochrome factor in [0, 1] (tonecurve.ts, native 0x5c50ab clamp);
    // clamp again here so a hand-built curve cannot extrapolate.
    const monochrome = Math.max(0, Math.min(1, curve.monochrome));
    if (monochrome) {
      const weights = [0.2989, 0.5886, 0.1145];
      const rows = weights.map((_, channel) => [
        ...weights.map(
          (weight, component) => monochrome * weight + (component === channel ? 1 - monochrome : 0),
        ),
        0,
        0,
      ]);
      siglusAppendColorMatrix(filter, [...rows.flat(), 0, 0, 0, 1, 0].join(' '));
    }
    const transfer = document.createElementNS(svgNamespace, 'feComponentTransfer');
    for (const [channel, name] of ['feFuncR', 'feFuncG', 'feFuncB'].entries()) {
      const component = document.createElementNS(svgNamespace, name);
      component.setAttribute('type', 'table');
      component.setAttribute(
        'tableValues',
        Array.from(curve.channels[channel]!, (byte) => byte / 255).join(' '),
      );
      transfer.append(component);
    }
    filter.append(transfer);
  };
  const own = ownColorFilterUrl(state);
  if (own && !delegatingColorFilter.has(state)) {
    return callOwnColorFilterUrl(state, own, `tone:${index}`, setup);
  }
  return siglusColorFilterUrl(state, `tone:${index}`, setup);
}
