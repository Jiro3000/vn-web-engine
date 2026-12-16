/**
 * Live mask/GAN asset resolution for the Siglus WebGL2 presenter,
 * extracted from display-webgl.ts (which re-exports every symbol
 * here, so existing display-webgl.js / display.js imports are
 * unchanged).
 *
 * This leaf answers, for one present, which mask sources are
 * effective (the explicit `masks` map, else the live
 * display-masks `objectMasks` entries), which decoded mask
 * graphic backs a mask name, and whether a masked or GAN sprite
 * has the live asset its GPU shader path needs. Both sides of
 * the GL/DOM ownership decision consult these helpers, so a
 * sprite is never skipped on both sides or drawn on both:
 * unresolved assets stay DOM-owned (CSS mask viewport / WAAPI
 * GAN layer) with the DOM canvas left visible.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Mask x/y coordinates are intEvent currents from the eval
 *   leaf 0x5d3d40 (mode-0 finish gate `mov dword ptr [ecx+0x20],
 *   -1` at 0x5d3d70 leaving the base current), carried verbatim
 *   by the live mask sources into the frame clock.
 * - The GAN tick at 0x69243c (`cmp dword ptr [esi+0xc], 0` /
 *   `jle` at 0x69243c..0x692440) still selects frame 0 for a
 *   nonpositive total; looping reduces modulo the total via
 *   `idiv` at 0x6924a7, and finite clocks clamp at the total —
 *   the loaded frame table keyed by
 *   `siglusGanSequenceKey(file, sequence)` is what lets the
 *   frame clock run that tick on the unified GPU clock.
 */

import type {GanFrame} from '../../formats/siglus/gan.js';
import type {SiglusObjectMaskEntry} from './display-masks.js';
import {siglusPresentWebGlScene, type SiglusDisplayWebGlState} from './display-webgl.js';
import type {DrawObject, Graphic} from './object-events.js';
import {siglusGanSequenceKey} from './webgl/frame-clock.js';
import type {SiglusMaskSource} from './webgl/types.js';

/**
 * Live-asset availability for the ownership predicate: whether the
 * object's mask graphic is decoded (so the shader mask stage can be
 * fed) and whether its GAN frame table is loaded (so the frame
 * clock can select frames on the unified GPU clock).
 */
export interface SiglusWebGlSpriteAssets {
  readonly maskAvailable?: boolean;
  readonly ganAvailable?: boolean;
}

/** Live mask/GAN asset sources a display state may carry. */
export interface SiglusWebGlLiveAssetState {
  readonly masks?: ReadonlyMap<number, SiglusMaskSource>;
  readonly objectMasks?: ReadonlyMap<number, SiglusObjectMaskEntry>;
  readonly maskGraphics?: ReadonlyMap<string, Graphic>;
  readonly ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
}

/**
 * Effective mask sources for one present: the explicit `masks` map
 * when the host carries one, else the live display-masks entries
 * (`objectMasks`, whose {name, x, y, xEvent, yEvent} shape feeds the
 * frame clock's mask evaluation verbatim — native mask intEvent
 * currents, eval leaf 0x5d3d40).
 */
export function siglusWebGlLiveMaskSources(
  state: SiglusWebGlLiveAssetState | null | undefined,
): ReadonlyMap<number, SiglusMaskSource> | undefined {
  return state?.masks ?? state?.objectMasks;
}

/**
 * Decoded mask graphic for one mask name from `maskGraphics`
 * (exact-name hit first, then the lowercase key the display-masks
 * loader stashes), or undefined when the mask graphic is not
 * decoded yet — the sprite then stays DOM-owned (CSS mask).
 */
export function siglusWebGlMaskGraphicFor(
  state: SiglusWebGlLiveAssetState | null | undefined,
  name: string,
): Graphic | undefined {
  if (!state?.maskGraphics || !name) return undefined;
  return state.maskGraphics.get(name) ?? state.maskGraphics.get(name.toLowerCase());
}

/**
 * Live-asset availability for one object on one state: a mask is
 * available when its slot entry names a decoded mask graphic; a GAN
 * is available when its sequence frame table is loaded (keyed by
 * `siglusGanSequenceKey(file, sequence)`). Both sides of the GL/DOM
 * ownership decision consult this helper so they can never disagree.
 */
export function siglusWebGlLiveAssetsFor(
  state: SiglusWebGlLiveAssetState | null | undefined,
  object: DrawObject,
): SiglusWebGlSpriteAssets {
  let maskAvailable = false;
  if (object.mask !== undefined) {
    const entry = siglusWebGlLiveMaskSources(state)?.get(object.mask);
    maskAvailable = !!entry?.name && !!siglusWebGlMaskGraphicFor(state, entry.name);
  }
  let ganAvailable = false;
  const gan = object.gan;
  if (gan?.file && gan.sequence !== undefined) {
    ganAvailable = !!state?.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence))?.length;
  }
  return {maskAvailable, ganAvailable};
}

/**
 * Mark the WebGL2 stage dirty after a live object-mask change (entry
 * set/cleared, static x/y offset, or x/y intEvent installed — the
 * display-masks setters call this) and re-present the last presented
 * objects immediately. The present re-evaluates the frame clock with
 * the live mask sources (coordinate currents from eval leaf
 * 0x5d3d40) and the continuous-frame predicate, so an animated mask
 * keeps rAF ticks scheduled while its intEvents run and a static
 * offset change presents once and settles. No-op without a live,
 * non-failed presenter or without presented objects; never throws.
 * Plain-object mask receivers without presenter fields simply skip.
 */
export function siglusMarkWebGlMasksDirty(state: SiglusDisplayWebGlState): boolean {
  if (!state || typeof state !== 'object') return false;
  if (!state.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  const objects = state.webglObjects;
  if (!objects) return false;
  try {
    return siglusPresentWebGlScene(state, objects);
  } catch {
    return false;
  }
}
