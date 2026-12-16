/**
 * Display media helpers for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates and passes
 * `this as unknown as SiglusDisplayMediaState`, so plain-object
 * `.call()` receivers keep working (own-property stubs for
 * `resource` / `graphic` / `node` / `objectGraphic` / `spriteFace`
 * win over the extracted fallbacks). This leaf owns the loose
 * remaining media paths that never fit the G00 graphics leaf:
 * mask-wipe loading (grouped luma for composite masks, raw mask
 * values otherwise), the autosave notice sprite, portrait face
 * compositing, and the shared-cast preload retention.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Custom mask wipe values come from the mask graphic's alpha/
 *   luma rows (wipe leaf `g00MaskValues`); type-3 (composite)
 *   masks group RGB to luma with the 77/150/29 weights below,
 *   matching the native `/256` fixed-point luma in the wipe
 *   preparation path.
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); mask wipes
 *   composite the incoming page through that blend on the GPU.
 */
import type {ByteSource} from '../../core/source.js';
import {eventEasing} from './timing.js';
import {g00MaskValues, type CustomMaskWipe} from './wipe.js';
import {
  siglusGraphic,
  siglusNode,
  siglusObjectGraphic,
  siglusResource,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import {isCompositeGraphic, parseSiglusCompositeSpec} from './text-layout.js';
import type {Graphic} from './object-events.js';
import type {G00Image} from '../../formats/siglus/g00.js';

export interface SiglusDisplayMediaState {
  files?: ReadonlyMap<string, ByteSource>;
  signal?: AbortSignal;
  stage?: HTMLElement;
  portrait?: HTMLElement;
  maskWipeCache?: Map<string, CustomMaskWipe>;
  sharedCastGraphics?: Map<ByteSource, Promise<Uint8Array>>;
  currentFace?: string;
  currentFaceCostume?: string;
  /** Display-private seams; own-property stubs on plain receivers win. */
  resource?(name: string): Promise<G00Image>;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  objectGraphic?(
    name: string,
    pattern: number,
    compositeLayer?: boolean,
  ): Promise<Graphic | undefined>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  spriteFace?(prefix: string, actor: string, pose: string, expression: string): Promise<Graphic>;
}

function maskWipeCacheOf(state: SiglusDisplayMediaState): Map<string, CustomMaskWipe> {
  state.maskWipeCache ??= new Map();
  return state.maskWipeCache;
}

function sharedCastGraphicsOf(
  state: SiglusDisplayMediaState,
): Map<ByteSource, Promise<Uint8Array>> {
  state.sharedCastGraphics ??= new Map();
  return state.sharedCastGraphics;
}

function resourceOf(state: SiglusDisplayMediaState, name: string): Promise<G00Image> {
  return typeof state.resource === 'function'
    ? state.resource(name)
    : siglusResource(state as unknown as SiglusDisplayGraphicsState, name);
}

function graphicOf(state: SiglusDisplayMediaState, name: string, pattern = 0): Promise<Graphic> {
  return typeof state.graphic === 'function'
    ? state.graphic(name, pattern)
    : siglusGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function objectGraphicOf(
  state: SiglusDisplayMediaState,
  name: string,
  pattern: number,
): Promise<Graphic | undefined> {
  return typeof state.objectGraphic === 'function'
    ? state.objectGraphic(name, pattern)
    : siglusObjectGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function nodeOf(
  state: SiglusDisplayMediaState,
  graphic: Graphic,
  readFrequently = false,
): HTMLCanvasElement {
  return typeof state.node === 'function'
    ? state.node(graphic, readFrequently)
    : siglusNode(graphic, readFrequently);
}

function spriteFaceOf(
  state: SiglusDisplayMediaState,
  prefix: string,
  actor: string,
  pose: string,
  expression: string,
): Promise<Graphic> {
  return typeof state.spriteFace === 'function'
    ? state.spriteFace(prefix, actor, pose, expression)
    : siglusDisplaySpriteFace(state, prefix, actor, pose, expression);
}

/**
 * Load (and LRU-cache) a custom mask wipe: type-3 composite masks
 * are read back through a canvas and grouped to luma; plain G00
 * masks use the raw `g00MaskValues` rows. Missing files load as
 * undefined (the transition falls back to a plain fade).
 */
export async function siglusDisplayLoadMaskWipe(
  state: SiglusDisplayMediaState,
  name: string,
  softness: number,
  reverse = false,
): Promise<CustomMaskWipe | undefined> {
  const cache = maskWipeCacheOf(state);
  const key = `${name.toLowerCase()}|${softness}|${reverse ? 1 : 0}`;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const path = `g00/${name.toLowerCase()}.g00`;
  if (!state.files?.has(path)) return undefined;
  const image = await resourceOf(state, name);
  let result: CustomMaskWipe;
  if (image.type === 3) {
    const graphic = await graphicOf(state, name, 0);
    const canvas = document.createElement('canvas');
    canvas.width = graphic.width;
    canvas.height = graphic.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(graphic.image, 0, 0);
    const rgba = ctx.getImageData(0, 0, graphic.width, graphic.height).data;
    const values = new Uint8Array(graphic.width * graphic.height);
    for (let i = 0; i < values.length; i++) {
      const luma = Math.round(
        (rgba[i * 4]! * 77 + rgba[i * 4 + 1]! * 150 + rgba[i * 4 + 2]! * 29) / 256,
      );
      values[i] = reverse ? 255 - luma : luma;
    }
    result = {softness, width: graphic.width, height: graphic.height, values};
  } else {
    const frame = image.frame(0);
    result = {
      softness,
      width: frame.width,
      height: frame.height,
      values: g00MaskValues(frame.bgra, frame.width, frame.height, reverse),
    };
  }
  cache.set(key, result);
  if (cache.size > 32) {
    cache.delete(cache.keys().next().value!);
  }
  return result;
}

/** Flash the `__sys_mw_info00` autosave notice sprite (2500 ms fade+slide). */
export async function siglusDisplayAutosaveNotice(state: SiglusDisplayMediaState): Promise<void> {
  const graphic = await graphicOf(state, '__sys_mw_info00', 1);
  const node = nodeOf(state, graphic);
  node.style.left = `${1678 + graphic.x}px`;
  node.style.top = `${783 + graphic.y}px`;
  state.stage?.append(node);
  node.animate(
    [
      {opacity: 0, offset: 0, easing: eventEasing(2)},
      {opacity: 1, offset: 0.12},
      {opacity: 1, offset: 0.32, easing: eventEasing(2)},
      {opacity: 0, offset: 0.44},
      {opacity: 0, offset: 1},
    ],
    {duration: 2500, fill: 'both'},
  );
  const animation = node.animate(
    [
      {translate: '0px', offset: 0, easing: eventEasing(2)},
      {translate: '-50px', offset: 0.2},
      {translate: '-50px', offset: 0.8, easing: eventEasing(2)},
      {translate: '0px', offset: 1},
    ],
    {duration: 2500},
  );
  void animation.finished.then(
    () => node.remove(),
    () => node.remove(),
  );
}

/** Resolve a face cut: the specific pose file when present, else the f01 generic. */
export function siglusDisplaySpriteFace(
  state: SiglusDisplayMediaState,
  prefix: string,
  actor: string,
  pose: string,
  expression: string,
): Promise<Graphic> {
  const specific = `${prefix}${actor}_f${pose.charAt(0)}1_${expression}`;
  const generic = `${prefix}${actor}_f01_${expression}`;
  return graphicOf(state, state.files?.has(`g00/${specific}.g00`) ? specific : generic);
}

/** Composite the standing body + face cuts into the portrait layer. */
export async function siglusDisplayFace(
  state: SiglusDisplayMediaState,
  code: string,
  costume = '01',
): Promise<void> {
  const [actor, pose, expression] = code.match(/../g) ?? [];
  const body = await graphicOf(state, `bs2_${actor}${costume}${pose}01`);
  const face = await spriteFaceOf(state, 'bs2_', actor!, pose!, expression!);
  const composite = document.createElement('div');
  composite.style.cssText =
    'position:absolute;left:100px;top:100px;transform:scale(.7);transform-origin:0 0';
  for (const graphic of [body, face])
    composite.append(nodeOf(state, {...graphic, x: -graphic.centerX, y: -graphic.centerY}));
  state.portrait?.replaceChildren(composite);
  state.currentFace = code;
  state.currentFaceCostume = costume;
}

/** Warm one portrait face cut without mounting it. */
export async function siglusDisplayPreloadPortrait(
  state: SiglusDisplayMediaState,
  code: string,
): Promise<void> {
  const parts = /^([a-z][a-z0-9])(\d\d)(\d\d)$/i.exec(code);
  if (parts) await spriteFaceOf(state, 'bs2_', parts[1]!, parts[2]!, parts[3]!);
}

/** Warm a graphic unless it is a wide composite (already warmed layer-wise). */
export async function siglusDisplayPreloadGraphic(
  state: SiglusDisplayMediaState,
  name: string,
  pattern: number,
): Promise<void> {
  if (isCompositeGraphic(name) && parseSiglusCompositeSpec(name).layers.length > 4) return;
  await objectGraphicOf(state, name, pattern);
}

/**
 * Retain compressed bytes for up to four shared cast graphics for
 * the lifetime of the player (intro/menu graphics can evict a
 * decoded entry before the scenario uses it).
 */
export async function siglusDisplayPreloadSharedCastGraphics(
  state: SiglusDisplayMediaState,
  literals: readonly string[],
): Promise<void> {
  const shared = sharedCastGraphicsOf(state);
  for (const literal of literals) {
    if (state.signal?.aborted || shared.size === 4) break;
    const name = literal.toLowerCase();
    const file = state.files?.get(`g00/${name}.g00`);
    if (!file || file.size > 512 * 1024 || shared.has(file)) continue;
    const bytes = file.read(0, file.size, state.signal!);
    shared.set(file, bytes);
    try {
      await bytes;
    } catch {
      shared.delete(file);
    }
  }
}
