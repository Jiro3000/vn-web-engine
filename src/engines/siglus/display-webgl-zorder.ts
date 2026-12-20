/**
 * Hybrid DOM/GL z-order barrier classification and barrier-aware
 * scene rendering for the Siglus WebGL2 presenter, extracted from
 * display-webgl.ts (which re-exports every symbol here, so existing
 * display-webgl.js / display.js imports are unchanged).
 *
 * The GL canvas is inserted below every DOM layer, so a DOM-owned
 * stage object (movie, DOM text, DOM button, pattern cycle without decoded cuts,
 * unresolved GAN/mask, ...) would otherwise paint over every GL
 * sprite regardless of native draw order. `partitionSiglusHybridZOrder`
 * walks the stage in native draw order (order, layer, slot —
 * comparator 0x6143c0, verified at 0x6143c0 with objdump) and finds
 * the first visible DOM-owned object: GL-owned sprites strictly
 * below that barrier keep drawing in the GL canvas behind the DOM
 * stage, while sprites at or above it cleanly fall back to DOM
 * (the presenter withholds their texture, the DOM builders paint
 * their canvases), so a background movie/button can never cover a
 * foreground character. `siglusIsWebGlOwnedSprite` is the single
 * ownership predicate both sides consult; sprites below a
 * scaled/rotated parent are eligible because the frame clock folds
 * the ancestor chain (compose-B leaf 0x638350 at 0x638350) into
 * every descendant quad's corners.
 *
 * This leaf also owns the (name, pattern) graphic index the
 * ownership gate evaluates, the texture-cache uploads for owned
 * sprites/masks, the synthetic background quad, the barrier-aware
 * scene renderer (`renderWebGlSceneInternal`, shared with the GPU
 * wipe page captures), and the recursive `[order, layer]` capture
 * prune. The native capture writer at 0x66ce20 composites one
 * top-down frame; `siglusCaptureWebGlCanvas` in display-webgl.ts
 * re-renders only objects at or below its limit (then restores the
 * live frame) so PNG/BMP/thumbnail captures match the screen in
 * hybrid scenes.
 */

import type {DrawObject, Graphic} from './object-events.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import type {SiglusWebGlPresenter} from './display-webgl.js';
import {
  siglusWebGlLiveAssetsFor as siglusResolveWebGlLiveAssets,
  siglusWebGlLiveMaskSources,
  siglusWebGlMaskGraphicFor,
  type SiglusWebGlLiveAssetState,
  type SiglusWebGlSpriteAssets,
} from './display-webgl-masks-gan.js';
import {evaluateSiglusSceneFrame} from './webgl/frame-clock.js';
import {siglusQuakeProjectStagePoint} from './webgl/wipes.js';
import type {SiglusComposerMaskRef} from './webgl/composer.js';
import type {SiglusTextureHandle} from './webgl/texture-cache.js';
import type {
  SiglusFrameQuakeSpec,
  SiglusMaskSource,
  SiglusRenderQuad,
  SiglusRenderScene,
} from './webgl/types.js';
import {
  SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
  siglusResolveWebGlLiveQuakes,
  type SiglusWebGlLiveQuakes,
} from './display-webgl-quakes.js';
import {
  siglusResolveWebGlLiveStageEffects,
  type SiglusWebGlLiveStageEffects,
} from './display-webgl-effects.js';

/** Quad name reserved for the synthetic background quad in GL presents. */
export const SIGLUS_WEBGL_BACKGROUND_NAME = '__siglus_webgl_background__';

/**
 * Shared WebGL-ownership eligibility for one plain sprite: the single
 * predicate both the DOM compositor (`siglusAppendObjects`, which may
 * skip creating/painting the sprite canvas) and this presenter
 * (`siglusPresentWebGlScene` texture resolution, which may draw the
 * sprite quad) consult, so the two sides can never disagree about who
 * owns a sprite. It is deliberately conservative: anything the GL
 * pass cannot draw exactly like the DOM path (buttons, movies, text,
 * tone curves with no uploaded LUT, missing/zero-size frames)
 * returns false and stays DOM-owned. Masked sprites, GAN objects and
 * pattern-animated sprites (`patternCycle` / `ch:90` intEvents) are
 * eligible only when the matching live asset is reported available
 * (`assets`): a decoded mask graphic for the object's mask slot, a
 * loaded GAN frame table for its sequence, or decoded per-cut
 * `Graphic`s for every pattern the animation can select — otherwise
 * they stay DOM-owned and the graceful DOM fallback paints them
 * (CSS mask viewport / WAAPI GAN layer / DOM pattern-cycle WAAPI).
 * When those cut frames ARE available the frame clock selects the cut
 * on the unified GPU timestamp and the presenter uploads that cut's
 * texture, so a pattern-animated sprite no longer forms a hybrid
 * z-order DOM barrier. Sprites below a
 * scaled/rotated parent ARE eligible: the frame clock folds the
 * full ancestor chain (compose-B leaf 0x638350 called from draw
 * preparation at 0x5fc875) into every child quad's corners, so GL
 * draws the whole hierarchy at the native stage positions. The
 * `underTransformedParent` parameter is retained for call-site
 * compatibility and no longer gates ownership.
 *
 * `frame` is the object's resolved graphic for the pattern being
 * drawn; a movie's synthesized frame (no `image`) is never eligible.
 * `toneCurveAvailable` reports whether `object.tonecurveNo` resolves
 * to an uploaded curve in the live state; a tone-curved sprite with
 * unknown/missing availability stays DOM-owned (its SVG filter path
 * draws it identically). `assets` reports the live mask/GAN/pattern
 * asset availability for this object (see `siglusWebGlLiveAssetsFor`);
 * `patternFramesAvailable` unlocks `patternCycle` / `ch:90` ownership
 * only when the presenter has every decoded cut graphic (valid image
 * plus positive dimensions, each cut a distinct Graphic instance so a
 * missing/aliased cut keeps the DOM WAAPI fallback). The
 * presenter passes the evaluated quad's GAN frame resolution, so a
 * GAN whose frame table was not supplied to the frame clock
 * (frameIndex -1) stays DOM-owned even when a stale table exists.
 */
export interface SiglusWebGlPatternSpriteAssets extends SiglusWebGlSpriteAssets {
  readonly patternFramesAvailable?: boolean;
}

export function siglusIsWebGlOwnedSprite(
  object: DrawObject | null | undefined,
  frame: Graphic | null | undefined,
  // Retained for call-site compatibility: ancestor transforms are
  // folded into child corners by the frame clock, so a transformed
  // parent no longer makes a sprite DOM-owned.
  _underTransformedParent = false,
  toneCurveAvailable?: boolean,
  assets?: SiglusWebGlPatternSpriteAssets,
): boolean {
  if (!object || !frame) return false;
  if (object.visible === false) return false;
  if (!object.name) return false;
  if (object.text) return false;
  if (object.movie) return false;
  if (object.button !== undefined) return false;
  const patternFramesAvailable = assets?.patternFramesAvailable === true;
  if (object.patternCycle || object.intEvents?.has('ch:90')) {
    // The DOM compositor's marker-only fast path only covers childless
    // leaves; a pattern-animated parent still builds a full DOM canvas
    // subtree, so keep it DOM-owned rather than creating a mixed path.
    if (object.children?.size) return false;
    if (!patternFramesAvailable) {
      if (object.patternCycle) return false;
      if (object.intEvents?.has('ch:90')) return false;
    }
  }
  if ((object.gan?.file || object.gan?.sequence !== undefined) && assets?.ganAvailable !== true)
    return false;
  if (object.mask !== undefined && assets?.maskAvailable !== true) return false;
  if (object.tonecurveNo !== undefined && object.tonecurveNo >= 0 && toneCurveAvailable !== true)
    return false;
  if (!('image' in frame) || !frame.image) return false;
  if (!(frame.width > 0) || !(frame.height > 0)) return false;
  return true;
}

/**
 * Conservative availability check for a pattern-animated sprite's
 * decoded cut graphics. Every cut the animation can select must be a
 * decoded `Graphic` with a live image and positive dimensions, and
 * each cut must be its own Graphic instance: a missing, zero-size or
 * aliased cut stays on the DOM WAAPI path so the DOM builder can load
 * the missing cut and never collapses two cut placements into one.
 */
export function siglusPatternFramesAvailableFor(object: DrawObject): boolean {
  if (!object || typeof object !== 'object') return false;
  const cutValid = (frame: Graphic | undefined, seen: Set<Graphic>): frame is Graphic =>
    !!frame &&
    'image' in frame &&
    !!frame.image &&
    frame.width > 0 &&
    frame.height > 0 &&
    !seen.has(frame);
  if (object.patternCycle) {
    const count = Math.trunc(Number(object.patternCycle.count));
    if (!Number.isFinite(count) || count <= 0 || count > 4096) return false;
    const seen = new Set<Graphic>();
    for (let index = 0; index < count; index++) {
      const frame = object.frames?.[index];
      if (!cutValid(frame, seen)) return false;
      seen.add(frame);
    }
    return true;
  }
  if (!object.intEvents?.has('ch:90')) return false;
  const event = object.intEvents.get('ch:90');
  if (!event) return false;
  const from = Math.trunc(Number(event.from));
  const target = Math.trunc(Number(event.target));
  if (!Number.isFinite(from) || !Number.isFinite(target)) return false;
  // Native 0x5d3d40 evaluates the integer pattern current; negative
  // cuts hide the quad and every non-negative cut between from/target
  // can be selected (loop idiv 0x5d3d8c, turn reflection 0x5d3d9b..).
  const lo = Math.max(0, Math.min(from, target));
  const hi = Math.max(from, target);
  if (!(hi >= lo) || hi - lo + 1 > 4096) return false;
  const seen = new Set<Graphic>();
  for (let pattern = lo; pattern <= hi; pattern++) {
    const frame = object.frames?.[pattern];
    if (!cutValid(frame, seen)) return false;
    seen.add(frame);
  }
  return true;
}

/**
 * Live-asset availability for one object, extending the base
 * mask/GAN resolution with `patternFramesAvailable` for
 * `patternCycle` / `ch:90` sprites. Objects without pattern animation
 * keep the exact base shape (maskAvailable/ganAvailable).
 */
export function siglusWebGlLiveSpriteAssets(
  state: SiglusWebGlLiveAssetState | null | undefined,
  object: DrawObject,
): SiglusWebGlPatternSpriteAssets {
  const base = siglusResolveWebGlLiveAssets(state, object);
  if (!object.patternCycle && !object.intEvents?.has('ch:90')) return base;
  return {...base, patternFramesAvailable: siglusPatternFramesAvailableFor(object)};
}

/**
 * True when `object` carries a non-identity own scale or rotation
 * (base fields only). Informational since ancestor folding landed:
 * the frame clock composes this transform into every descendant's
 * corners (compose-B leaf 0x638350), so descendants of such a
 * parent are WebGL-owned like any other plain sprite. Retained
 * for callers that reason about the hierarchy shape.
 */
export function siglusObjectIsTransformedParent(object: DrawObject): boolean {
  const [scaleX, scaleY] = object.scale ?? [1000, 1000];
  return (
    scaleX !== 1000 ||
    scaleY !== 1000 ||
    (object.rotateZ ?? 0) !== 0 ||
    (object.rotateX ?? 0) !== 0 ||
    (object.rotateY ?? 0) !== 0
  );
}

/**
 * True when a visible stage object can paint something on its own
 * (as opposed to an empty grouping wrapper that only carries
 * children). Used to decide whether a non-GL-owned object is a real
 * DOM layer that must act as a hybrid z-order barrier: invisible
 * objects and empty wrappers never paint, so they never block GL
 * sprites behind them.
 */
export function siglusStageObjectHasVisualContent(object: DrawObject | null | undefined): boolean {
  if (!object || object.visible === false) return false;
  if (object.movie || object.text || object.button !== undefined) return true;
  if (object.patternCycle || object.intEvents?.has('ch:90')) return true;
  if ((object.weather?.mode ?? 0) > 0) return true;
  if (object.gan?.file || object.gan?.sequence !== undefined) return true;
  if (object.number || object.rect) return true;
  if (object.name && (object.frames?.length ?? 0) > 0) return true;
  return false;
}

/**
 * Structural GL-ownership fallback used when
 * {@link partitionSiglusHybridZOrder} is called without a classifier:
 * plain named sprites count as GL-owned; movies, DOM text, buttons,
 * pattern cycles, `ch:90` step sequences, GAN objects and masked
 * sprites count as DOM-owned. Live callers pass the exact
 * {@link siglusIsWebGlOwnedSprite} predicate (with frame/tone/mask/
 * GAN availability) through {@link siglusIsGlOwnedForHybridBarrier}
 * instead.
 */
function defaultHybridIsGlOwned(object: DrawObject): boolean {
  return !(
    object.movie ||
    object.text ||
    object.button !== undefined ||
    object.patternCycle ||
    object.intEvents?.has('ch:90') ||
    object.gan?.file ||
    object.gan?.sequence !== undefined ||
    object.mask !== undefined
  );
}

/**
 * Barrier-aware ownership classifier shared by the GL presenter and
 * the DOM compositor: true when the object may draw in the WebGL2
 * canvas (the exact {@link siglusIsWebGlOwnedSprite} predicate with
 * live tone/mask/GAN availability), or when the object paints
 * nothing on its own (an empty wrapper — neither GL nor a barrier).
 * A visible object with visual content that the predicate rejects
 * (movie, DOM text, button, pattern cycle, unresolved GAN/mask,
 * missing tone curve, ...) returns false and is DOM-owned.
 */
export function siglusIsGlOwnedForHybridBarrier(
  state:
    | (SiglusWebGlLiveAssetState & {
        readonly toneCurves?: ReadonlyMap<number, unknown>;
      })
    | null
    | undefined,
  object: DrawObject,
  frame?: Graphic | null,
): boolean {
  const toneAvailable =
    object.tonecurveNo === undefined || object.tonecurveNo < 0
      ? true
      : state?.toneCurves?.has(object.tonecurveNo) === true;
  let ownershipFrame = frame;
  if (
    (object.patternCycle || object.intEvents?.has('ch:90')) &&
    !(
      ownershipFrame &&
      'image' in ownershipFrame &&
      ownershipFrame.image &&
      ownershipFrame.width > 0 &&
      ownershipFrame.height > 0
    )
  ) {
    ownershipFrame = object.frames?.find(
      (graphic): graphic is Graphic =>
        !!graphic &&
        'image' in graphic &&
        !!graphic.image &&
        graphic.width > 0 &&
        graphic.height > 0,
    );
  }
  if (
    siglusIsWebGlOwnedSprite(
      object,
      ownershipFrame,
      false,
      toneAvailable,
      siglusWebGlLiveSpriteAssets(state, object),
    )
  )
    return true;
  return !siglusStageObjectHasVisualContent(object);
}

/** One visible stage object placed in native draw order. */
export interface SiglusHybridZOrderEntry {
  readonly object: DrawObject;
  /** Slot id (map key, `slotId`, or input position) — the final tie-break. */
  readonly slotId: number;
  readonly order: number;
  readonly layer: number;
  /** Nesting depth: 0 for stage roots, +1 per ancestor level. */
  readonly depth: number;
  readonly glOwned: boolean;
}

/**
 * Deterministic hybrid DOM/GL z-order partition (see the file-level
 * barrier note). `glBelowBarrier` sprites are safe in the GL canvas
 * behind the DOM stage; `glAtOrAboveBarrier` sprites must fall back
 * to DOM (or an overlay pass) so no DOM layer ever covers them.
 */
export interface SiglusHybridZOrderPartition {
  /** Visible objects flattened in native draw order (parents before children). */
  readonly ordered: readonly DrawObject[];
  readonly entries: readonly SiglusHybridZOrderEntry[];
  /** `(order, layer)` of the lowest visible DOM-owned object, when one exists. */
  readonly barrier?: readonly [number, number];
  /** Index of the barrier object in `ordered`, or -1 when there is no barrier. */
  readonly barrierIndex: number;
  readonly hasBarrier: boolean;
  readonly glOwned: readonly DrawObject[];
  readonly domOwned: readonly DrawObject[];
  readonly glBelowBarrier: readonly DrawObject[];
  readonly glAtOrAboveBarrier: readonly DrawObject[];
}

interface HybridSibling {
  readonly slot: number;
  readonly object: DrawObject;
}

function hybridSiblings(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | null | undefined,
): HybridSibling[] {
  if (!objects) return [];
  const out: HybridSibling[] = [];
  if (Array.isArray(objects)) {
    objects.forEach((object, index) => {
      if (object) out.push({slot: object.slotId ?? index, object});
    });
    return out;
  }
  if (objects instanceof Map) {
    objects.forEach((object, slot) => {
      if (object)
        out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
    });
    return out;
  }
  if (typeof objects[Symbol.iterator] === 'function') {
    let index = 0;
    for (const object of objects as Iterable<DrawObject>) {
      if (object) out.push({slot: object.slotId ?? index, object});
      index++;
    }
    return out;
  }
  const maybeMap = objects as unknown as {
    forEach?: (callback: (object: DrawObject, slot: number) => void) => void;
  };
  if (typeof maybeMap.forEach === 'function') {
    maybeMap.forEach((object, slot) => {
      if (object)
        out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
    });
  }
  return out;
}

/**
 * Partition stage objects into GL-safe and DOM-fallback sets around
 * the lowest visible DOM-owned object.
 *
 * Objects are walked in native draw order — siblings sorted by
 * `(order, layer, slot)` (comparator 0x6143c0; children of a
 * `childSortType === 1` parent sort by descending z first, exactly
 * like `orderedObjects`) — flattened depth-first so a subtree stays
 * contiguous. Only visible objects participate (an invisible parent
 * hides its whole subtree, matching the DOM builders). The barrier
 * is the first DOM-owned object in that sequence; a GL-owned sprite
 * draws in the GL canvas only when it is strictly below the barrier
 * both in sequence position and in `(order, layer)` tuple — every
 * other GL-owned sprite is reported in `glAtOrAboveBarrier` for DOM
 * fallback. The tuple arm keeps same-`(order, layer)` sprites
 * conservative (DOM paints above the GL canvas, so an earlier-slot
 * tie is only safe by position, never by tuple), and the sequence
 * arm keeps nested subtrees behind a lower DOM root safe.
 *
 * `isGlOwned` decides GL vs DOM ownership per object; omit it for
 * the structural fallback (see `defaultHybridIsGlOwned`). Inputs may
 * be an array/iterable of stage objects or a slot-keyed map (the
 * children shape). The result is frozen; inputs are never mutated.
 */
export function partitionSiglusHybridZOrder(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | null | undefined,
  isGlOwned?: (object: DrawObject) => boolean,
): SiglusHybridZOrderPartition {
  const owned = isGlOwned ?? defaultHybridIsGlOwned;
  const entries: SiglusHybridZOrderEntry[] = [];
  const visit = (siblings: HybridSibling[], depth: number, childSortType: number): void => {
    const sorted = siblings
      .filter((sibling) => sibling.object.visible !== false)
      .sort(
        (a, b) =>
          (childSortType === 1 ? (b.object.z ?? 0) - (a.object.z ?? 0) : 0) ||
          (a.object.order ?? 0) - (b.object.order ?? 0) ||
          (a.object.layer ?? 0) - (b.object.layer ?? 0) ||
          a.slot - b.slot,
      );
    for (const {slot, object} of sorted) {
      entries.push(
        Object.freeze({
          object,
          slotId: slot,
          order: object.order ?? 0,
          layer: object.layer ?? 0,
          depth,
          glOwned: Boolean(owned(object)),
        }),
      );
      if (object.children?.size) {
        visit(hybridSiblings(object.children), depth + 1, object.childSortType ?? 0);
      }
    }
  };
  visit(hybridSiblings(objects), 0, 0);
  const barrierIndex = entries.findIndex((entry) => !entry.glOwned);
  const barrierEntry = barrierIndex >= 0 ? entries[barrierIndex]! : undefined;
  const barrier: readonly [number, number] | undefined = barrierEntry
    ? Object.freeze([barrierEntry.order, barrierEntry.layer] as const)
    : undefined;
  const glOwned: DrawObject[] = [];
  const domOwned: DrawObject[] = [];
  const glBelowBarrier: DrawObject[] = [];
  const glAtOrAboveBarrier: DrawObject[] = [];
  entries.forEach((entry, index) => {
    if (!entry.glOwned) {
      domOwned.push(entry.object);
      return;
    }
    glOwned.push(entry.object);
    if (!barrierEntry) {
      glBelowBarrier.push(entry.object);
      return;
    }
    const tupleCmp =
      entry.order !== barrierEntry.order
        ? entry.order - barrierEntry.order
        : entry.layer - barrierEntry.layer;
    if (index < barrierIndex && tupleCmp < 0) glBelowBarrier.push(entry.object);
    else glAtOrAboveBarrier.push(entry.object);
  });
  return Object.freeze({
    ordered: Object.freeze(entries.map((entry) => entry.object)),
    entries: Object.freeze(entries),
    ...(barrier ? {barrier} : {}),
    barrierIndex,
    hasBarrier: barrierIndex >= 0,
    glOwned: Object.freeze(glOwned),
    domOwned: Object.freeze(domOwned),
    glBelowBarrier: Object.freeze(glBelowBarrier),
    glAtOrAboveBarrier: Object.freeze(glAtOrAboveBarrier),
  });
}

/**
 * True when `quad` sits at or above the hybrid barrier tuple
 * `(order, layer)`: exactly at the barrier counts as above (the
 * DOM layer would paint over the GL canvas there), matching the
 * partition's strict-below rule.
 */
export function siglusQuadAboveHybridBarrier(
  quad: SiglusRenderQuad,
  barrier: readonly [number, number] | undefined,
): boolean {
  if (!barrier) return false;
  const order = quad.order ?? 0;
  const layer = quad.layer ?? 0;
  return order > barrier[0] || (order === barrier[0] && layer >= barrier[1]);
}

export interface GraphicIndex {
  readonly byName: Map<string, Map<number, Graphic>>;
  /**
   * First object contributing each (name, pattern) cut, with its
   * transformed-ancestor flag: the texture gate evaluates the shared
   * `siglusIsWebGlOwnedSprite` predicate on it so GL draws exactly
   * the sprites the DOM compositor skips. There is no name skip set
   * any more: the frame clock folds ancestor transforms into child
   * corners, so children below transformed parents draw in GL.
   */
  readonly entries: ReadonlyMap<
    string,
    {object: DrawObject; graphic: Graphic; underTransformedParent: boolean}
  >;
  /** First object contributing each sprite name (hidden-cut ownership check). */
  readonly objectsByName: ReadonlyMap<string, DrawObject>;
}

function graphicEntryKey(name: string, pattern: number): string {
  return `${name}\u0000${pattern}`;
}

function buildGraphicIndex(objects: readonly DrawObject[]): GraphicIndex {
  const byName = new Map<string, Map<number, Graphic>>();
  const entries = new Map<
    string,
    {object: DrawObject; graphic: Graphic; underTransformedParent: boolean}
  >();
  const objectsByName = new Map<string, DrawObject>();
  const visit = (object: DrawObject, underTransformedParent: boolean): void => {
    const transformed = underTransformedParent || siglusObjectIsTransformedParent(object);
    if (object.name && !object.text && !object.movie) {
      if (!objectsByName.has(object.name)) objectsByName.set(object.name, object);
      let cuts = byName.get(object.name);
      if (!cuts) byName.set(object.name, (cuts = new Map()));
      object.frames?.forEach((graphic, pattern) => {
        if (graphic && 'image' in graphic && !cuts!.has(pattern)) cuts!.set(pattern, graphic);
        if (graphic && 'image' in graphic) {
          const key = graphicEntryKey(object.name, pattern);
          if (!entries.has(key)) entries.set(key, {object, graphic, underTransformedParent});
        }
      });
    }
    for (const child of object.children?.values() ?? []) visit(child, transformed);
  };
  for (const object of objects) visit(object, false);
  return {byName, entries, objectsByName};
}

export function textureKey(name: string, pattern: number, graphic: Graphic): string {
  return `graphic:${name.length}:${name}:${pattern}:${graphic.width}x${graphic.height}`;
}

export function graphicUploadSource(graphic: Graphic):
  | {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    }
  | (TexImageSource & {width: number; height: number}) {
  return graphic.pixels
    ? {width: graphic.width, height: graphic.height, data: graphic.pixels}
    : (graphic.image as unknown as TexImageSource & {width: number; height: number});
}

export function uploadGraphic(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  name: string,
  pattern: number,
  graphic: Graphic,
): SiglusTextureHandle | undefined {
  if (!graphic.width || !graphic.height) return undefined;
  const key = textureKey(name, pattern, graphic);
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  try {
    return presenter.textureCache.upload(key, 'graphic', graphicUploadSource(graphic));
  } catch {
    return undefined;
  }
}

/**
 * Upload one decoded mask graphic through the texture cache (kind
 * `'mask'`, nearest sampling for the shader mask stage — shaders.ts
 * uMask unit). The cache key carries the lowercase mask name, so
 * repeated presents of the same mask reuse one GPU texture and
 * animated mask offsets never re-upload (only uv offsets change).
 */
export function uploadMaskGraphic(
  presenter: SiglusWebGlPresenter,
  loweredName: string,
  graphic: Graphic,
): SiglusTextureHandle | undefined {
  if (!graphic.width || !graphic.height) return undefined;
  const key = `mask:${loweredName.length}:${loweredName}:${graphic.width}x${graphic.height}`;
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  try {
    return presenter.textureCache.upload(key, 'mask', graphicUploadSource(graphic));
  } catch {
    return undefined;
  }
}

export function backgroundQuad(
  state: SiglusDisplayWebGlState,
  graphic: Graphic,
  quake: SiglusWebGlLiveQuakes['quake'] = SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
  zoomCenterOffset: readonly [number, number] = [0, 0],
): SiglusRenderQuad {
  const color = {
    mono: 0,
    reverse: 0,
    bright: 0,
    dark: 0,
    colorR: 0,
    colorG: 0,
    colorB: 0,
    colorRate: 0,
    addR: 0,
    addG: 0,
    addB: 0,
  };
  const disabledClip = {enabled: false, left: 0, top: 0, right: 0, bottom: 0};
  // The background is stage content like every sprite quad: the live
  // quake projects its corners (zoom about the stage centre plus
  // offset, then translate — the forward form of the wipe shader's
  // inverse sampling in wipes.ts) so the backdrop shakes with the
  // foreground instead of sitting still behind moving sprites.
  const baseCorners: readonly (readonly [number, number])[] = [
    [graphic.x - graphic.centerX, graphic.y - graphic.centerY],
    [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY],
    [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY + graphic.height],
    [graphic.x - graphic.centerX, graphic.y - graphic.centerY + graphic.height],
  ];
  const shakes =
    state.width > 0 &&
    state.height > 0 &&
    (quake.dx !== 0 || quake.dy !== 0 || quake.zoomPermille !== 1000);
  const project = (point: readonly [number, number]): readonly [number, number] =>
    shakes
      ? siglusQuakeProjectStagePoint(
          point,
          quake,
          {width: state.width, height: state.height},
          zoomCenterOffset,
        )
      : point;
  return {
    name: SIGLUS_WEBGL_BACKGROUND_NAME,
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [graphic.centerX, graphic.centerY],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color,
    clip: disabledClip,
    sourceClip: disabledClip,
    quake,
    width: graphic.width,
    height: graphic.height,
    placedX: graphic.x - graphic.centerX,
    placedY: graphic.y - graphic.centerY,
    pivot: project([graphic.centerX, graphic.centerY]),
    corners: baseCorners.map(project),
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    events: {},
    children: [],
  };
}

/**
 * Prune stage objects to those at or below the capture `limit`
 * `[order, layer]` (limit tuple inclusive, mirroring the DOM
 * include in `captureStage` and the capture writer order at
 * 0x66ce20). The prune is recursive — a child above the limit is
 * excluded with its subtree even under a below-limit parent —
 * without mutating the live objects (kept objects keep identity
 * unless a descendant was pruned). Returns the filtered roots, or
 * undefined when every object (children included) is within the
 * limit and the plain framebuffer snapshot can be used instead.
 */
export function siglusPruneObjectsForCaptureLimit(
  objects: readonly DrawObject[],
  limit: readonly [number, number],
): readonly DrawObject[] | undefined {
  const withinLimit = (object: DrawObject): boolean => {
    const order = object.order ?? 0;
    const layer = object.layer ?? 0;
    return order < limit[0] || (order === limit[0] && layer <= limit[1]);
  };
  // Recursive prune mirroring the DOM capture include: excluded
  // objects drop their whole subtree; kept objects keep identity
  // unless a descendant was pruned (shallow copy, live tree intact).
  let prunedAny = false;
  const pruneForLimit = (object: DrawObject): DrawObject | undefined => {
    if (!withinLimit(object)) {
      prunedAny = true;
      return undefined;
    }
    if (!object.children?.size) return object;
    let changed = false;
    const children = new Map<number, DrawObject>();
    for (const [slot, child] of object.children) {
      const kept = pruneForLimit(child);
      if (kept === undefined) changed = true;
      else {
        children.set(slot, kept);
        if (kept !== child) changed = true;
      }
    }
    if (!changed) return object;
    prunedAny = true;
    return {...object, children};
  };
  const filtered: DrawObject[] = [];
  for (const object of objects) {
    const kept = pruneForLimit(object);
    if (kept !== undefined) filtered.push(kept);
  }
  return prunedAny ? filtered : undefined;
}

/** Result of rendering one evaluated scene through the compositor. */
export interface SiglusWebGlSceneRenderResult {
  readonly scene: SiglusRenderScene;
  readonly drawn: Set<string>;
  readonly liveQuakes: SiglusWebGlLiveQuakes;
  readonly liveEffects: SiglusWebGlLiveStageEffects;
  readonly liveMasks: ReadonlyMap<number, SiglusMaskSource> | undefined;
  readonly gpuQuakeSpecs: readonly SiglusFrameQuakeSpec[];
}

/**
 * Evaluate `list` at `now` and draw it (plus `background`) into the
 * compositor target (`framebuffer` null = the canvas, otherwise a
 * wipe-presenter stage FBO). Shared by the steady present and by the
 * live-wipe page captures; touches no presenter bookkeeping beyond
 * texture-cache uploads and the hybrid-barrier snapshot, so captures
 * never perturb visibility or the frame loop. GL-eligible sprites
 * at or above the hybrid DOM barrier are withheld here (their DOM
 * canvases/placeholders stay the visible surface), exactly like
 * sprites the ownership predicate rejects.
 */
// Exported for display-webgl-wipes.ts, whose page captures render
// stage pages through this same internal path into wipe FBOs.
export function renderWebGlSceneInternal(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  list: readonly DrawObject[],
  background: {name: string; graphic: Graphic} | undefined,
  now: number,
  framebuffer: WebGLFramebuffer | null,
): SiglusWebGlSceneRenderResult {
  const index = buildGraphicIndex(list);
  const objectMap = new Map<number, DrawObject>();
  list.forEach((object, position) => {
    objectMap.set(object.slotId ?? position, object);
  });
  // Hybrid z-order barrier: the GL canvas sits behind every DOM
  // layer, so GL-eligible sprites at or above the lowest visible
  // DOM-owned stage object must not draw here — they fall back to
  // their DOM canvases (painted by the DOM builders, or restored
  // into skipped placeholders by the visibility sync when their
  // name is absent from `drawn`). Sprites strictly below the
  // barrier draw in GL behind the DOM stage, which is exactly
  // their native position.
  const hybridPartition = partitionSiglusHybridZOrder(list, (object) =>
    siglusIsGlOwnedForHybridBarrier(
      state,
      object,
      object.frames?.[object.pattern] ?? index.byName.get(object.name)?.get(object.pattern),
    ),
  );
  const hybridFallbackObjects = new Set(hybridPartition.glAtOrAboveBarrier);
  state.webglHybridBarrier = hybridPartition.barrier;
  state.webglHybridFallbackCount = hybridPartition.glAtOrAboveBarrier.filter((object) =>
    siglusStageObjectHasVisualContent(object),
  ).length;
  const aboveHybridBarrier = (quad: SiglusRenderQuad): boolean =>
    siglusQuadAboveHybridBarrier(quad, hybridPartition.barrier);
  // Live stage/screen effects: raw slots (or synthesized aggregates)
  // fold into per-quad `effect` and the scene screen effect at this
  // one timestamp (gate 0x61fe60, compose 0x637ef0); predicate-only
  // resolved ranged effects ride into the compositor below.
  const liveEffects = siglusResolveWebGlLiveStageEffects(state, now);
  // Live masks + GAN frame tables feed the same unified-clock
  // evaluation: mask x/y currents (eval leaf 0x5d3d40) land on
  // `quad.mask`, and the GAN tick (0x69243c) selects the frame
  // pattern/geometry for `quad.pattern`/`quad.placedX/Y`.
  const liveMasks = siglusWebGlLiveMaskSources(state);
  // Live quakes: spec-carrying entries evaluate in the shader at
  // this same timestamp (calc 0x60a3a0). An unsupported entry
  // (stub/custom/paused/bad mode) withholds every spec: the
  // visibility sync below then hides the canvas behind the DOM
  // quake instead of half-shaking the stage.
  const liveQuakes = siglusResolveWebGlLiveQuakes(state, now);
  const gpuQuakeSpecs = liveQuakes.hasUnsupportedQuake ? [] : liveQuakes.specs;
  const scene = evaluateSiglusSceneFrame(objectMap, now, {
    width: state.width,
    height: state.height,
    ...(liveEffects.slots ? {stageEffects: liveEffects.slots} : {}),
    ...(state.excallAllocated !== undefined ? {excallAllocated: state.excallAllocated} : {}),
    ...(liveEffects.messageOrderLayer ? {messageOrderLayer: liveEffects.messageOrderLayer} : {}),
    ...(liveMasks ? {masks: liveMasks} : {}),
    ...(state.ganSequences ? {ganSequences: state.ganSequences} : {}),
    ...(gpuQuakeSpecs.length ? {quakes: gpuQuakeSpecs} : {}),
  });
  const drawn = new Set<string>();
  // Pin every cache texture referenced by this frame until the
  // compositor has flushed it. With a tight texture budget, uploading
  // a later mask/weather/tone/dynamic texture mid-frame would
  // otherwise evict and delete a texture still queued in the pending
  // batch (or bound to the current scene), leaving a dangling GL
  // handle or letting a re-upload under the same key replace it.
  // Unpinning the last reference re-drains the budget immediately.
  const pinnedKeys = new Set<string>();
  const pinHandle = <T extends {readonly key?: string} | undefined>(handle: T): T => {
    if (handle?.key !== undefined) {
      presenter.textureCache.pin(handle.key);
      pinnedKeys.add(handle.key);
    }
    return handle;
  };
  const toneForQuad = (quad: SiglusRenderQuad) => {
    if (quad.tonecurveNo === undefined || quad.tonecurveNo < 0) return undefined;
    const curve = state.toneCurves?.get(quad.tonecurveNo);
    if (!curve) return undefined;
    const handle = pinHandle(presenter.textureCache.uploadToneCurve(quad.tonecurveNo, curve));
    return {...handle, monochrome: 0};
  };
  // One ownership gate for every sprite kind, consulted with the
  // same live-asset availability the DOM builders use, so a sprite
  // is never skipped on both sides or drawn on both: plain sprites
  // always; masked sprites only with a decoded mask graphic (the
  // shader mask stage then draws them — `maskForQuad` below);
  // GAN sprites only when the frame clock resolved a frame from a
  // loaded sequence table (frameIndex >= 0), with the cut graphic
  // taken at the GAN-selected pattern. Anything unresolved returns
  // undefined here and stays DOM-owned (CSS mask / WAAPI GAN).
  const ownedAssets = (
    quad: SiglusRenderQuad,
    entryObject: DrawObject,
  ): SiglusWebGlPatternSpriteAssets => {
    const liveAssets = siglusWebGlLiveSpriteAssets(state, entryObject);
    return quad.gan ? {...liveAssets, ganAvailable: quad.gan.frameIndex >= 0} : liveAssets;
  };
  const textureForQuad = (quad: SiglusRenderQuad) => {
    if (quad.name === SIGLUS_WEBGL_BACKGROUND_NAME) {
      if (!background) return undefined;
      const handle = pinHandle(
        uploadGraphic(state, presenter, background.name, 0, background.graphic),
      );
      if (handle) drawn.add(SIGLUS_WEBGL_BACKGROUND_NAME);
      return handle;
    }
    const entry = index.entries.get(graphicEntryKey(quad.name, quad.pattern));
    if (!entry) {
      // A pattern-animated sprite whose resolved cut is negative,
      // out of range or undecoded has no quad geometry this frame (the
      // frame clock hid it). It is still GL-owned for visibility
      // purposes: record the name as drawn so the visibility sync
      // hides its DOM placeholder instead of restoring a stale base
      // frame over the hidden GPU cut.
      const hiddenObject = index.objectsByName.get(quad.name);
      if (
        hiddenObject &&
        (hiddenObject.patternCycle || hiddenObject.intEvents?.has('ch:90')) &&
        siglusPatternFramesAvailableFor(hiddenObject) &&
        hybridPartition.glOwned.includes(hiddenObject) &&
        !hybridFallbackObjects.has(hiddenObject) &&
        !aboveHybridBarrier(quad)
      ) {
        drawn.add(quad.name);
      }
      return undefined;
    }
    // The shared predicate decides GL ownership here exactly as the
    // DOM compositor does when it skips the canvas paint, so a
    // sprite is never skipped on both sides or drawn on both.
    if (
      !siglusIsWebGlOwnedSprite(
        entry.object,
        entry.graphic,
        entry.underTransformedParent,
        entry.object.tonecurveNo === undefined || entry.object.tonecurveNo < 0
          ? true
          : state.toneCurves?.has(entry.object.tonecurveNo) === true,
        ownedAssets(quad, entry.object),
      )
    )
      return undefined;
    // Hybrid barrier: a GL-eligible sprite at/above the lowest
    // DOM-owned stage object stays DOM-owned (its canvas paints
    // above the GL canvas in native order); the tuple arm also
    // catches same-name instances the entry lookup resolved to a
    // below-barrier contributor.
    if (hybridFallbackObjects.has(entry.object) || aboveHybridBarrier(quad)) return undefined;
    const graphic = entry.graphic;
    const handle = pinHandle(uploadGraphic(state, presenter, quad.name, quad.pattern, graphic));
    if (handle) drawn.add(quad.name);
    return handle;
  };
  const maskForQuad = (quad: SiglusRenderQuad): SiglusComposerMaskRef | undefined => {
    const evaluated = quad.mask;
    if (!evaluated) return undefined;
    const source = liveMasks?.get(evaluated.slot);
    const name = evaluated.name ?? source?.name;
    if (!name) return undefined;
    const graphic = siglusWebGlMaskGraphicFor(state, name);
    if (!graphic) return undefined;
    const handle = pinHandle(uploadMaskGraphic(presenter, name.toLowerCase(), graphic));
    if (!handle) return undefined;
    // Evaluated x/y (intEvent currents included) ride along for the
    // raw item API; `renderScene` recomputes the uv transform from
    // `quad.mask` against the quad's placed origin.
    return {...handle, x: evaluated.x, y: evaluated.y};
  };
  const weatherTextureForCut = (quad: SiglusRenderQuad, cut: number) => {
    const entry = index.entries.get(graphicEntryKey(quad.name, cut));
    const graphic = entry?.graphic ?? index.byName.get(quad.name)?.get(cut);
    if (!graphic) return undefined;
    if (
      entry &&
      !siglusIsWebGlOwnedSprite(
        entry.object,
        entry.graphic,
        entry.underTransformedParent,
        entry.object.tonecurveNo === undefined || entry.object.tonecurveNo < 0
          ? true
          : state.toneCurves?.has(entry.object.tonecurveNo) === true,
        ownedAssets(quad, entry.object),
      )
    )
      return undefined;
    if (
      (entry !== undefined && hybridFallbackObjects.has(entry.object)) ||
      aboveHybridBarrier(quad)
    )
      return undefined;
    const handle = pinHandle(uploadGraphic(state, presenter, quad.name, cut, graphic));
    if (!handle) return undefined;
    drawn.add(quad.name);
    return {
      ...handle,
      width: graphic.width,
      height: graphic.height,
      x: graphic.x,
      y: graphic.y,
      centerX: graphic.centerX,
      centerY: graphic.centerY,
    };
  };
  const fullScene: SiglusRenderScene = background
    ? {
        ...scene,
        quads: [
          backgroundQuad(
            state,
            background.graphic,
            gpuQuakeSpecs.length ? liveQuakes.quake : SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
            liveQuakes.zoomCenterOffset,
          ),
          ...scene.quads,
        ],
      }
    : scene;
  try {
    presenter.compositor.renderScene(
      fullScene,
      {
        textureForQuad,
        maskForQuad,
        toneForQuad,
        weatherTextureForCut,
      },
      {
        ...(liveEffects.rangedEffects?.length ? {rangedEffects: liveEffects.rangedEffects} : {}),
        framebuffer,
        width: state.width,
        height: state.height,
      },
    );
  } finally {
    for (const key of pinnedKeys) presenter.textureCache.unpin(key);
  }
  return {scene, drawn, liveQuakes, liveEffects, liveMasks, gpuQuakeSpecs};
}
