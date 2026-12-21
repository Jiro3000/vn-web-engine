/**
 * WebGL2 exact-pick element binding for SiglusDisplay, extracted
 * from display.ts following the display-*.ts leaf pattern:
 * SiglusDisplay keeps thin delegates and passes
 * `this as unknown as SiglusDisplayWebGlHitState`, so plain-object
 * `.call()` receivers keep working (own-property stubs for
 * `webglHitAt` on the receiver win over the extracted fallback in
 * `siglusDisplayWebglHitElementAt`).
 *
 * The pick itself (inverse quad mapping, texture pixel, alpha and
 * content-bounds rules) lives in webgl/hit-test.ts; this leaf owns
 * the display-side binding: readiness gates (live presenter, no DOM
 * wipe/quake owning the visible surface), presented-object lookup,
 * DOM button element resolution by id/group, and the one-time
 * alpha-test pixel sampling from the mounted button canvas (the
 * same readback the DOM clip-path builder performs at mount).
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Button hit/push state leaf 0x689020: mouse-manager id -1 at
 *   0x68902c (`cmp edx,-0x1`) returns 0; hit state 1
 *   (`cmp dword ptr [ecx+0xc],0x1` at 0x689038) returns 1; push
 *   state 2 (`cmp`/`cmove` at 0x689050/0x689053) returns 2. Picking
 *   feeds the same live hovered/pressed pair those reads use.
 * - Button alpha_test (+0x368) is copied into the snapshot record
 *   with `setne` at 0x5fe427 (`cmp dword ptr [esi+0x368],0`),
 *   stored at +0x15e5; any non-zero alpha byte is inside when the
 *   flag is set, matching the sampled-pixel rule below.
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); quads the
 *   presenter blended invisibly still hit-test by quad+alpha here,
 *   exactly as the DOM clip-path does.
 */
import type {DrawObject, Graphic} from './object-events.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
  type SiglusQuadHit,
} from './webgl/hit-test.js';

/** Pick result returned by `SiglusDisplay.webglHitAt`. */
export type SiglusDisplayWebglHit =
  (SiglusQuadHit & {readonly object: DrawObject; readonly element?: unknown}) | null;

export interface SiglusDisplayWebGlHitState extends SiglusDisplayWebGlState {
  stage?: HTMLElement;
  objectLayer?: HTMLElement;
  message?: HTMLElement;
  objectButtonGroups?: ReadonlySet<number>;
  /** Alpha-test pixel samples retained per graphic (button canvas readback). */
  webglHitPixels?: WeakMap<Graphic, Uint8ClampedArray>;
  /** Display-private seam; own-property stubs on plain receivers win. */
  webglHitAt?(x: number, y: number, now?: number): SiglusDisplayWebglHit;
}

function quakeCountOf(state: SiglusDisplayWebGlHitState): number {
  return (state.quakes as unknown as {size?: number} | undefined)?.size ?? 0;
}

function hitPixelsOf(state: SiglusDisplayWebGlHitState): WeakMap<Graphic, Uint8ClampedArray> {
  state.webglHitPixels ??= new WeakMap();
  return state.webglHitPixels;
}

/**
 * Exact WebGL2 pick for a stage point against the presented
 * objects (webgl/hit-test.ts): the evaluated button quad, its
 * texture pixel and alpha. Returns null in DOM mode, during a
 * wipe/quake (the DOM layers own the visible hit geometry then),
 * or when no button is under the point.
 */
export function siglusDisplayWebglHitAt(
  state: SiglusDisplayWebGlHitState,
  x: number,
  y: number,
  now?: number,
): SiglusDisplayWebglHit {
  if (
    !state.webglPresenter ||
    state.webglDisposed ||
    !state.webglPresented ||
    state.wipe ||
    quakeCountOf(state) > 0
  ) {
    return null;
  }
  const objects = state.webglObjects;
  if (!objects?.length) return null;
  const at = now ?? siglusGameNow(state as unknown as SiglusClockState);
  let buttonsByKey: Map<string, HTMLButtonElement> | undefined;
  const buttonFor = (id: number, group: number): HTMLButtonElement | undefined => {
    buttonsByKey ??= new Map();
    const key = `${group}:${id}`;
    if (!buttonsByKey.has(key)) {
      let found: HTMLButtonElement | undefined;
      const scope = state.objectLayer ?? state.stage;
      for (const el of scope?.querySelectorAll<HTMLButtonElement>('button[data-siglus-button]') ??
        []) {
        if (
          el.isConnected &&
          Number(el.dataset.siglusButton) === id &&
          Number(el.dataset.siglusGroup) === group &&
          !(el.dataset.siglusHoverKey ?? '').startsWith('obj:system') &&
          !state.message?.contains(el)
        ) {
          found = el;
          break;
        }
      }
      buttonsByKey.set(key, found as HTMLButtonElement);
      // The original stored the found element (possibly undefined in
      // the typed Map) under the same key so repeat lookups skip the
      // DOM scan; `has` above distinguishes a cached miss.
      if (!found) buttonsByKey.set(key, undefined as unknown as HTMLButtonElement);
    }
    return buttonsByKey.get(key);
  };
  return siglusHitTestDrawObjects(
    x,
    y,
    objects,
    at,
    (object, quad) => {
      const element = object.button ? buttonFor(object.button.id, object.button.group) : undefined;
      const info = siglusHitButtonInfoForObject(object, quad, {
        ...(state.objectButtonGroups ? {activeGroups: state.objectButtonGroups} : {}),
        ...(element ? {element} : {}),
      });
      if (!info || !info.alphaTest || info.pixels) return info;
      // Alpha-tested cut without retained pixels: sample the
      // mounted button canvas once per graphic object (the same
      // readback the DOM clip-path builder performs at mount).
      const frame = quad.pattern >= 0 ? object.frames?.[quad.pattern] : undefined;
      if (!frame || !element) return info;
      const hitPixels = hitPixelsOf(state);
      let pixels = hitPixels.get(frame);
      if (!pixels) {
        try {
          const canvas = element.querySelector<HTMLCanvasElement>('canvas');
          const data = canvas
            ?.getContext('2d', {willReadFrequently: true})
            ?.getImageData(0, 0, frame.width, frame.height).data;
          if (data) {
            pixels = data;
            hitPixels.set(frame, data);
          }
        } catch {
          // Unreadable canvas: the picker falls back to bounds only.
        }
      }
      return pixels ? {...info, pixels} : info;
    },
    {context: {width: state.width, height: state.height}},
  );
}

/**
 * Element binding for the pointer stream: the picked button element
 * when the GL surface is authoritative, null on an authoritative
 * GL miss, and undefined when the DOM surface owns hit geometry
 * (no presenter, wipe/quake live) or the pick throws.
 */
export function siglusDisplayWebglHitElementAt(
  state: SiglusDisplayWebGlHitState,
  x: number,
  y: number,
): Element | null | undefined {
  if (!state.webglPresenter || state.webglDisposed) return undefined;
  // During a wipe or quake the DOM layers are the visible surface
  // (the presenter shows them again) and own the hit geometry.
  if (state.wipe || quakeCountOf(state) > 0) return undefined;
  if (!state.webglPresented) return null;
  try {
    const hit =
      typeof state.webglHitAt === 'function'
        ? state.webglHitAt(x, y)
        : siglusDisplayWebglHitAt(state, x, y);
    const element = hit?.button.element ?? hit?.element;
    return element && typeof (element as Element).closest === 'function'
      ? (element as Element)
      : null;
  } catch {
    // A malformed live object must never break the pointer stream:
    // fall back to the DOM hit for this point.
    return undefined;
  }
}
