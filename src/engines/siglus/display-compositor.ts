/**
 * Object compositing for the stage/system layers, extracted from
 * display.ts (Phase 4 slice 10): appendObjects/appendChildren build
 * the DOM subtree for a DrawObject page, drawObjects/preloadObjectGraphics
 * prepare it, show/showSystemObjects publish it, and SiglusLayerRedraw
 * (commit) reuses static bitmaps across redraws. SiglusDisplay keeps
 * thin delegates with the original method names and passes
 * `this as unknown as SiglusDisplayCompositorState`, so plain-object
 * `.call()` receivers (prototype delegates and bare-object test stubs
 * alike) keep working: cross-method calls inside these leaves dispatch
 * through the receiver when it carries the method (own-property stub
 * or prototype delegate) and fall back to the extracted leaf for bare
 * plain-object states. Compositor-internal recursion
 * (appendObjects <-> appendChildren, drawObjects -> appendObjects)
 * honours own-property stubs only, so prototype delegates cannot
 * recurse into themselves.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Object compose tick 0x5fe5b0 snapshots the evaluated channels the
 *   DOM builders below consume (position/center/scale/rotate/clips);
 *   the string-sprite builder 0x604e89..0x60514a resolves shadowMode
 *   -1 to the system font shadow, modes 1 & 3 to a drop shadow
 *   (0x604ea5) and modes 2 & 3 to the outline (0x605120).
 * - Stage transition 0x616060 loops objects, cast and stage effects
 *   in order before the wipe wait, matching show() publishing the
 *   drawn page through presentStage/replaceLayer.
 * - Button selected state is checked before pointer hit/push at
 *   0x6027f7 (disc-136).
 * - Hybrid DOM/GL z-order (display-webgl.ts): at the stage root the
 *   builders partition the scene with `partitionSiglusHybridZOrder`
 *   (native draw order, comparator 0x6143c0) and paint real canvases
 *   for GL-eligible sprites at/above the lowest DOM-owned object,
 *   because those sprites would otherwise hide behind a background
 *   DOM movie/button/text layer.
 * SiglusLayerRedraw.commit() has no native counterpart: it is the
 * browser-only static-bitmap reuse deferred swap (the old layer stays
 * intact until the caller checks its generation and swaps
 * synchronously), preserving the pre-extraction behaviour verbatim.
 */
import type {GanFrame} from '../../formats/siglus/gan.js';
import {computeObjectPlacement, parseButtonActionStates, type ButtonActionState} from './mwnd.js';
import {canPatchSprite, orderedObjects, type DrawObject, type Graphic} from './object-events.js';
import {layoutObjectText} from './object-text.js';
import {siglusClockNow, type SiglusClockState} from './clock.js';
import {eventEasing} from './timing.js';
import {
  siglusReverseSubtractFilterUrl,
  type SiglusDisplayMaskState,
  type SiglusObjectMaskEntry,
} from './display-masks.js';
import {
  siglusCacheNumberCut,
  siglusCacheWeatherCut,
  siglusGraphicCutCount,
  siglusNode,
  siglusNumberRequiredCuts,
  siglusObjectGraphic,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import {siglusDisposeWeatherLayer, siglusWeatherRequiredCuts} from './weather.js';
import {
  siglusApplyLeafOpacity,
  siglusApplyObjectClip,
  siglusApplyObjectOpacity,
  siglusApplyObjectPosition,
  siglusApplyObjectScale,
  siglusDestinationClipLayer,
  siglusRegisterAnimatedNumber,
  type SiglusDisplayObjectRenderState,
} from './display-object-render.js';
import {
  siglusDisplayButtonHitPath,
  siglusPreserveStageFocus,
  siglusSyncHoverAfterDomUpdate,
  siglusTrackHoveredButton,
  type SiglusDisplayInputState,
} from './display-input.js';
import {
  siglusClearStageEffects,
  siglusDisposeObjectLayers,
  siglusFinishCastTransition,
  siglusObjectGanLayer,
  siglusPlaceStageRectangles,
  siglusPresentStage,
  siglusReplaceLayer,
  siglusWeatherLayer,
  type SiglusDisplayStageState,
  type SiglusStageWipeSpec,
} from './display-stage.js';
import {
  partitionSiglusHybridZOrder,
  siglusIsGlOwnedForHybridBarrier,
  siglusIsWebGlOwnedSprite,
  siglusObjectIsTransformedParent,
  siglusPresentWebGlScene,
  siglusRegisterWebGlSkippedGraphic,
  siglusWebGlDomSkipLive,
  siglusWebGlLiveAssetsFor,
  siglusWebGlMovieMarkerToken,
  siglusWebGlTextGraphic,
  siglusWebGlTextMarkerToken,
  type SiglusDisplayWebGlState,
  type SiglusWebGlStageAssetState,
} from './display-webgl.js';

export interface SiglusObjectButtonView {
  seNo?: number;
  paint?: (state: 'rest' | 'hit' | 'push') => Promise<void>;
}
// Backwards-compatible short name for the pre-extraction private type.
export type ObjectButtonView = SiglusObjectButtonView;

// Message sprites share the story clock, but only stage sprites are
// submitted to the WebGL compositor. The message window paints its own DOM.
export type SiglusObjectLayerScope = 'stage' | 'message' | 'system' | 'systemFront';

export interface SiglusDisplayCompositorState {
  width: number;
  height: number;
  stage: HTMLElement;
  layers: HTMLElement;
  cast: HTMLElement;
  stageContent: HTMLElement;
  systemLayer: HTMLElement;
  systemFrontLayer: HTMLElement;
  root: {dataset: Record<string, string | undefined>};
  signal?: AbortSignal;
  config?: ReadonlyMap<string, string>;
  spaceHideIds?: ReadonlySet<number>;
  messageDisplayed?: boolean;
  messageShadow?: number;
  fontNames?: ReadonlyMap<string, string>;
  loadedFonts?: ReadonlyArray<{family: string}>;
  positionTargets?: SiglusDisplayObjectRenderState['positionTargets'];
  objectButtonGroups?: ReadonlySet<number>;
  objectButtonViews?: WeakMap<HTMLButtonElement, SiglusObjectButtonView>;
  hoveredObjectButton?: HTMLButtonElement | null;
  pressed?: {id: number; group: number};
  heldButton?: {
    pointerId: number;
    pushKeep: number;
    element: HTMLButtonElement;
    target: {id: number; group: number};
    release: () => void;
    webglSyntheticHit?: boolean;
  };
  onButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => void;
  objectLayer?: HTMLElement;
  /** Live WebGL2 presenter (display-webgl.ts), when GL is active. */
  webglPresenter?: unknown;
  /** WebGL2 liveness for DOM-skip gating (display-webgl.ts state). */
  webglDisposed?: boolean;
  /** True after a failed present until one succeeds (DOM owns stage). */
  webglFailed?: boolean;
  webglDomSkipped?: boolean;
  webglDomSkippedCount?: number;
  webglDomRestoredCount?: number;
  /** Uploaded tone curves by number, for the GL-ownership predicate. */
  toneCurves?: ReadonlyMap<number, unknown>;
  /** Live object-mask entries by slot, for mask GL-ownership gating. */
  objectMasks?: ReadonlyMap<number, SiglusObjectMaskEntry>;
  /** Decoded mask graphics by (lowercase) mask name, for mask GL gating. */
  maskGraphics?: ReadonlyMap<string, Graphic>;
  /** Loaded GAN frame tables by `siglusGanSequenceKey(file, sequence)`. */
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
  stageGeneration: number;
  pendingWipeMount?: Promise<void>;
  resolvePendingWipeMount?: () => void;
  pendingEffects?: {size: number};
  systemLayerDraws?: WeakMap<HTMLElement, object>;
  wipe?: Animation;
  wipeAnimations?: Animation[];
  // Optional receiver methods carried by SiglusDisplay (prototype
  // delegates) or by plain-object test receivers (own-property stubs).
  // Cross-method dispatch below prefers them so `.call()` receivers
  // keep working.
  tableColor?(index: number): string | undefined;
  fontFamily?(name?: string): string;
  /** Resolved G00 cut counts (`name`) for weather range-mode clamping. */
  weatherCutCounts?: Map<string, number>;
  /** Small non-BG-evicted digit cuts (`name#cut`) for GPU-native number objects. */
  numberCutCache?: Map<string, Graphic>;
  /** Small non-BG-evicted weather particle cuts (`name#cut`) for GPU-native weather. */
  weatherCutCache?: Map<string, Graphic>;
  graphicCache?: Map<string, {graphic: Graphic; bytes: number; cuts: number}>;
  graphicCutCount?(name: string): Promise<number>;
  objectGraphic?(
    name: string,
    pattern: number,
    compositeLayer?: boolean,
  ): Promise<Graphic | undefined>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  buttonHitPath?(frame: Graphic, canvas: HTMLCanvasElement, object: DrawObject): string;
  weatherLayer?(object: DrawObject): Promise<HTMLElement | undefined>;
  objectGanLayer?(object: DrawObject): Promise<HTMLElement | undefined>;
  applyObjectClip(
    element: HTMLElement,
    object: DrawObject,
    key: 'dstClip' | 'sourceClip',
    bounds: readonly [number, number, number, number],
    width: number,
    height: number,
    systemLayer?: boolean,
  ): void;
  destinationClipLayer(
    object: DrawObject,
    origin: readonly [number, number],
    systemLayer?: boolean,
  ): {viewport: HTMLElement; content: HTMLElement} | undefined;
  applyObjectPosition(
    element: HTMLElement,
    object: DrawObject,
    originX?: number,
    originY?: number,
    systemLayer?: boolean,
  ): void;
  applyObjectScale(
    element: HTMLElement,
    object: DrawObject,
    origin: readonly [number, number],
    systemLayer?: boolean,
  ): void;
  applyLeafOpacity(
    element: HTMLElement,
    object: DrawObject,
    animate: boolean,
    parentOpacity: readonly string[],
    systemLayer?: boolean,
  ): void;
  applyObjectOpacity(
    element: HTMLElement,
    object: DrawObject,
    animate: boolean,
    property: string,
    systemLayer?: boolean,
  ): void;
  trackHoveredButton?(target: Element | null): void;
  preserveStageFocus?(mutate: () => void): void;
  syncHoverAfterDomUpdate?(): void;
  finishCastTransition?(): Promise<void>;
  clearStageEffects?(): void;
  presentStage?(
    next: HTMLElement,
    characters: readonly Element[],
    duration: number,
    fan?: SiglusStageWipeSpec,
    speedMode?: number,
    startTime?: number,
  ): Promise<void>;
  placeStageRectangles?(page: HTMLElement, cast?: HTMLElement): void;
  replaceLayer?(
    next: HTMLElement,
    duration: number,
    fan?: SiglusStageWipeSpec,
    speedMode?: number,
    startTime?: number,
    onWipeMounted?: () => void,
  ): Promise<void>;
  // Compositor-internal seams: honoured when present as own
  // properties on the receiver (bare-object stubs), never through the
  // SiglusDisplay prototype delegates, which would recurse.
  drawObjects?(...args: any[]): Promise<HTMLElement>;
  preloadObjectGraphics?(...args: any[]): Promise<void>;
  appendObjects?(...args: any[]): Promise<void>;
  appendChildren?(...args: any[]): Promise<HTMLElement>;
}

type StateMethod = (...args: any[]) => any;

function methodOf(state: SiglusDisplayCompositorState, name: string): StateMethod | undefined {
  const fn = (state as unknown as Record<string, unknown>)[name];
  return typeof fn === 'function' ? (fn as StateMethod) : undefined;
}

function ownMethodOf(state: SiglusDisplayCompositorState, name: string): StateMethod | undefined {
  if (!Object.prototype.hasOwnProperty.call(state, name)) return undefined;
  return methodOf(state, name);
}

function configOf(state: SiglusDisplayCompositorState): ReadonlyMap<string, string> {
  return state.config ?? new Map();
}

/**
 * True when a DOM node (or any ancestor) is marked transparent by the
 * leaf/group opacity applier (composed transparency 0, 0x5fc8d5).
 * Walks parentElement as well as closest so minimal test hosts without
 * selector support behave like the browser.
 */
function hasSiglusZeroOpacityMarker(node: unknown): boolean {
  let current = node as
    | {
        dataset?: Record<string, string>;
        parentElement?: unknown;
        closest?: (selector: string) => unknown;
      }
    | null
    | undefined;
  if (!current) return false;
  if (typeof current.closest === 'function') {
    try {
      if (current.closest('[data-siglus-zero-opacity]')) return true;
    } catch {
      // Fall through to the parent walk.
    }
  }
  for (let depth = 0; current && depth < 4096; depth++) {
    if (current.dataset && 'siglusZeroOpacity' in current.dataset) return true;
    current = current.parentElement as typeof current;
  }
  return false;
}

interface CompositorAffine2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const IDENTITY_AFFINE_2D: CompositorAffine2D = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};

interface CompositorContainerContext {
  readonly affine: CompositorAffine2D;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotateZ: number;
}

const IDENTITY_CONTAINER_CONTEXT: CompositorContainerContext = {
  affine: IDENTITY_AFFINE_2D,
  scaleX: 1,
  scaleY: 1,
  rotateZ: 0,
};
const containerContexts = new WeakMap<object, CompositorContainerContext>();

function contextOfContainer(node: unknown): CompositorContainerContext {
  return node && typeof node === 'object'
    ? (containerContexts.get(node as object) ?? IDENTITY_CONTAINER_CONTEXT)
    : IDENTITY_CONTAINER_CONTEXT;
}

function setContainerContext(node: unknown, context: CompositorContainerContext): void {
  if (node && typeof node === 'object') containerContexts.set(node as object, context);
}

function affineOfContainer(node: unknown): CompositorAffine2D {
  return contextOfContainer(node).affine;
}

function composeAffine2D(
  outer: CompositorAffine2D,
  inner: CompositorAffine2D,
): CompositorAffine2D {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

function invertAffine2D(m: CompositorAffine2D): CompositorAffine2D | undefined {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) return undefined;
  const a = m.d / det;
  const b = -m.b / det;
  const c = -m.c / det;
  const d = m.a / det;
  const e = -(a * m.e + c * m.f);
  const f = -(b * m.e + d * m.f);
  const out = {a, b, c, d, e, f};
  return Object.values(out).every((v) => Number.isFinite(v)) ? out : undefined;
}

function linearIsIdentity(m: CompositorAffine2D): boolean {
  return (
    Math.abs(m.a - 1) <= 1e-9 &&
    Math.abs(m.b) <= 1e-9 &&
    Math.abs(m.c) <= 1e-9 &&
    Math.abs(m.d - 1) <= 1e-9
  );
}

function affineIsTranslation(m: CompositorAffine2D): boolean {
  return linearIsIdentity(m);
}

function contextNeedsCompositionCorrection(context: CompositorContainerContext): boolean {
  return (
    !linearIsIdentity(context.affine) ||
    Math.abs(context.scaleX - 1) > 1e-9 ||
    Math.abs(context.scaleY - 1) > 1e-9 ||
    Math.abs(context.rotateZ) > 1e-9
  );
}

function applyLinear2D(m: CompositorAffine2D, x: number, y: number): readonly [number, number] {
  return [m.a * x + m.c * y, m.b * x + m.d * y];
}

function applyAffine2D(m: CompositorAffine2D, x: number, y: number): readonly [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

/**
 * Native draw record totals: scales multiply component-wise and
 * rotations add (compose leaves 0x637ef0/0x638350 at 0x6384bd/0x6384ea),
 * and the final sprite transform applies its own scale before its total
 * Z rotation (M = Rz(total) * S(total), matching CSS `rotate` then
 * `scale` individual properties for a single node). Nested CSS wrapper
 * transforms multiply as (Rz_p Sp)(Rz_c Sc), which differs from the
 * native (Rz_p Rz_c)(Sp Sc); the helpers below emit the corrected
 * per-node matrix and placement whenever an ancestor contributes a
 * transform total or container affine.
 */
function composeRotateScale2D(
  scaleX: number,
  scaleY: number,
  rotateTenths: number,
): CompositorAffine2D {
  const radians = (rotateTenths / 10) * (Math.PI / 180);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    a: cos * scaleX,
    b: sin * scaleX,
    c: -sin * scaleY,
    d: cos * scaleY,
    e: 0,
    f: 0,
  };
}

interface CompositorOwnTransform {
  readonly rawX: number;
  readonly rawY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotateZ: number;
}

function ownTransformOf(object: DrawObject): CompositorOwnTransform {
  const repX = (object.positionOffsets?.x ?? []).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? value : 0),
    0,
  );
  const repY = (object.positionOffsets?.y ?? []).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? value : 0),
    0,
  );
  return {
    rawX: (Number.isFinite(object.x) ? object.x : 0) + repX,
    rawY: (Number.isFinite(object.y) ? object.y : 0) + repY,
    scaleX: Number.isFinite(object.scale?.[0]) ? object.scale![0]! / 1000 : 1,
    scaleY: Number.isFinite(object.scale?.[1]) ? object.scale![1]! / 1000 : 1,
    rotateZ: Number.isFinite(object.rotateZ) ? object.rotateZ! : 0,
  };
}

function clearScaleAndRotate(style: CSSStyleDeclaration): void {
  if (typeof style.removeProperty === 'function') {
    style.removeProperty('scale');
    style.removeProperty('rotate');
  } else {
    (style as unknown as Record<string, string>).scale = '';
    (style as unknown as Record<string, string>).rotate = '';
  }
}

function applyComposedElementTransform(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  context: CompositorContainerContext,
  placement: {
    readonly placedX: number;
    readonly placedY: number;
    readonly originX: number;
    readonly originY: number;
    readonly pivotX: number;
    readonly pivotY: number;
  },
): void {
  if (!contextNeedsCompositionCorrection(context)) return;
  const own = ownTransformOf(object);
  const totalScaleX = context.scaleX * own.scaleX;
  const totalScaleY = context.scaleY * own.scaleY;
  const totalRotateZ = context.rotateZ + own.rotateZ;
  const total = composeRotateScale2D(totalScaleX, totalScaleY, totalRotateZ);
  const inverse = invertAffine2D({...context.affine, e: 0, f: 0});
  if (!inverse) return;
  const local = composeAffine2D(inverse, total);
  const pivotX = placement.pivotX;
  const pivotY = placement.pivotY;
  const originX = placement.originX;
  const originY = placement.originY;
  const rawX = placement.placedX - originX;
  const rawY = placement.placedY - originY;
  const [ix, iy] = applyLinear2D(inverse, originX + pivotX, originY + pivotY);
  const left = rawX - pivotX + ix;
  const top = rawY - pivotY + iy;
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
  element.style.transformOrigin = `${pivotX}px ${pivotY}px`;
  clearScaleAndRotate(element.style);
  element.style.transform = `matrix(${local.a},${local.b},${local.c},${local.d},0,0)`;
  if (element.dataset) delete element.dataset.siglusPositioned;
  state.positionTargets?.delete(element);
}

function applyComposedChildrenTransform(
  state: SiglusDisplayCompositorState,
  children: HTMLElement,
  object: DrawObject,
  context: CompositorContainerContext,
): CompositorContainerContext {
  const own = ownTransformOf(object);
  const totalScaleX = context.scaleX * own.scaleX;
  const totalScaleY = context.scaleY * own.scaleY;
  const totalRotateZ = context.rotateZ + own.rotateZ;
  const total = composeRotateScale2D(totalScaleX, totalScaleY, totalRotateZ);
  const pivotX = object.centerRep?.[0] ?? 0;
  const pivotY = object.centerRep?.[1] ?? 0;
  const [foldedX, foldedY] = applyAffine2D(context.affine, own.rawX, own.rawY);
  const affine: CompositorAffine2D = {
    a: total.a,
    b: total.b,
    c: total.c,
    d: total.d,
    e: foldedX + pivotX - (total.a * pivotX + total.c * pivotY),
    f: foldedY + pivotY - (total.b * pivotX + total.d * pivotY),
  };
  if (contextNeedsCompositionCorrection(context)) {
    const inverse = invertAffine2D({...context.affine, e: 0, f: 0});
    if (inverse) {
      const local = composeAffine2D(inverse, total);
      const [ix, iy] = applyLinear2D(inverse, pivotX, pivotY);
      const left = own.rawX - pivotX + ix;
      const top = own.rawY - pivotY + iy;
      children.style.left = `${left}px`;
      children.style.top = `${top}px`;
      children.style.transformOrigin = `${pivotX}px ${pivotY}px`;
      clearScaleAndRotate(children.style);
      children.style.transform = `matrix(${local.a},${local.b},${local.c},${local.d},0,0)`;
      if (children.dataset) delete children.dataset.siglusPositioned;
      state.positionTargets?.delete(children);
    }
  }
  return {affine, scaleX: totalScaleX, scaleY: totalScaleY, rotateZ: totalRotateZ};
}

/**
 * Keep a destination-clip viewport in stage coordinates even when an
 * ancestor object wrapper is scaled/rotated/translated (native clips
 * are folded in stage space by 0x638350 and never inherit the object
 * transform). For pure-translation containers the existing
 * left=-origin / content left=+origin layout is already exact and is
 * left untouched (shared DOM tests); otherwise the viewport gets the
 * inverse ancestor affine and its content the ancestor affine so the
 * clip rectangle stays stage-axis-aligned while descendants render at
 * their folded positions.
 */
function applyContainerAffineToClipLayer(
  state: SiglusDisplayCompositorState,
  layer: {viewport: HTMLElement; content: HTMLElement},
  containerAffine: CompositorAffine2D,
): void {
  if (affineIsTranslation(containerAffine)) return;
  const inverse = invertAffine2D(containerAffine);
  if (!inverse) return;
  if (layer.content === layer.viewport) {
    const content = document.createElement('div');
    content.style.cssText = 'position:absolute;left:0px;top:0px;pointer-events:none';
    layer.viewport.append(content);
    layer.content = content;
  }
  const {viewport, content} = layer;
  viewport.style.left = '0px';
  viewport.style.top = '0px';
  viewport.style.width = `${state.width}px`;
  viewport.style.height = `${state.height}px`;
  viewport.style.transformOrigin = '0px 0px';
  viewport.style.transform = `matrix(${inverse.a},${inverse.b},${inverse.c},${inverse.d},${inverse.e},${inverse.f})`;
  content.style.left = '0px';
  content.style.top = '0px';
  content.style.transformOrigin = '0px 0px';
  content.style.transform = `matrix(${containerAffine.a},${containerAffine.b},${containerAffine.c},${containerAffine.d},${containerAffine.e},${containerAffine.f})`;
}

function signalOf(state: SiglusDisplayCompositorState): AbortSignal {
  return state.signal ?? new AbortController().signal;
}

function systemLayerDrawsOf(state: SiglusDisplayCompositorState): WeakMap<HTMLElement, object> {
  state.systemLayerDraws ??= new WeakMap();
  return state.systemLayerDraws;
}

function tableColorOf(state: SiglusDisplayCompositorState, index: number): string | undefined {
  const method = methodOf(state, 'tableColor');
  if (method) return method.call(state, index);
  if (index < 0) return undefined;
  const config = configOf(state);
  const raw =
    config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
    config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

function fontFamilyOf(state: SiglusDisplayCompositorState, name?: string): string {
  const method = methodOf(state, 'fontFamily');
  if (method) return method.call(state, name);
  const family = name && state.fontNames?.get(name.toLowerCase());
  return family ? family + ', sans-serif' : (state.loadedFonts?.[0]?.family ?? 'sans-serif');
}

function objectGraphicOf(
  state: SiglusDisplayCompositorState,
  name: string,
  pattern: number,
  compositeLayer = false,
): Promise<Graphic | undefined> {
  const method = methodOf(state, 'objectGraphic');
  return method
    ? method.call(state, name, pattern, compositeLayer)
    : siglusObjectGraphic(
        state as unknown as SiglusDisplayGraphicsState,
        name,
        pattern,
        compositeLayer,
      );
}

function nodeOf(
  state: SiglusDisplayCompositorState,
  graphic: Graphic,
  readFrequently = false,
): HTMLCanvasElement {
  const method = methodOf(state, 'node');
  return method ? method.call(state, graphic, readFrequently) : siglusNode(graphic, readFrequently);
}

function buttonHitPathOf(
  state: SiglusDisplayCompositorState,
  frame: Graphic,
  canvas: HTMLCanvasElement,
  object: DrawObject,
): string {
  const method = methodOf(state, 'buttonHitPath');
  return method
    ? method.call(state, frame, canvas, object)
    : siglusDisplayButtonHitPath(
        state as unknown as SiglusDisplayInputState,
        frame,
        canvas,
        object,
      );
}

function weatherLayerOf(
  state: SiglusDisplayCompositorState,
  object: DrawObject,
): Promise<HTMLElement | undefined> {
  const method = methodOf(state, 'weatherLayer');
  return method
    ? method.call(state, object)
    : siglusWeatherLayer(state as unknown as SiglusDisplayStageState, object);
}

function objectGanLayerOf(
  state: SiglusDisplayCompositorState,
  object: DrawObject,
): Promise<HTMLElement | undefined> {
  const method = methodOf(state, 'objectGanLayer');
  return method
    ? method.call(state, object)
    : siglusObjectGanLayer(state as unknown as SiglusDisplayStageState, object);
}

function compositorClockNow(state: SiglusDisplayCompositorState, systemLayer = false): number {
  return siglusClockNow(state as unknown as SiglusClockState, systemLayer);
}

function applyObjectClipOf(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  key: 'dstClip' | 'sourceClip',
  bounds: readonly [number, number, number, number],
  width: number,
  height: number,
  systemLayer = false,
): void {
  const method = methodOf(state, 'applyObjectClip');
  if (method) method.call(state, element, object, key, bounds, width, height, systemLayer);
  else
    siglusApplyObjectClip(
      state as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      key,
      bounds,
      width,
      height,
      systemLayer,
    );
}

function destinationClipLayerOf(
  state: SiglusDisplayCompositorState,
  object: DrawObject,
  origin: readonly [number, number],
  systemLayer = false,
): {viewport: HTMLElement; content: HTMLElement} | undefined {
  const method = methodOf(state, 'destinationClipLayer');
  return method
    ? method.call(state, object, origin, systemLayer)
    : siglusDestinationClipLayer(
        state as unknown as SiglusDisplayObjectRenderState,
        object,
        origin,
        systemLayer,
      );
}

function applyObjectPositionOf(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  originX = 0,
  originY = 0,
  systemLayer = false,
): void {
  const method = methodOf(state, 'applyObjectPosition');
  if (method) method.call(state, element, object, originX, originY, systemLayer);
  else
    siglusApplyObjectPosition(
      state as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      originX,
      originY,
      systemLayer,
    );
}

function applyObjectScaleOf(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  origin: readonly [number, number],
  systemLayer = false,
): void {
  const method = methodOf(state, 'applyObjectScale');
  if (method) method.call(state, element, object, origin, systemLayer);
  else
    siglusApplyObjectScale(
      state as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      origin,
      systemLayer,
    );
}

function applyLeafOpacityOf(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  animate: boolean,
  parentOpacity: readonly string[],
  systemLayer = false,
): void {
  const method = methodOf(state, 'applyLeafOpacity');
  if (method) method.call(state, element, object, animate, parentOpacity, systemLayer);
  else
    siglusApplyLeafOpacity(
      state as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      parentOpacity,
      systemLayer,
    );
}

function applyObjectOpacityOf(
  state: SiglusDisplayCompositorState,
  element: HTMLElement,
  object: DrawObject,
  animate: boolean,
  property: string,
  systemLayer = false,
): void {
  const method = methodOf(state, 'applyObjectOpacity');
  if (method) method.call(state, element, object, animate, property, systemLayer);
  else
    siglusApplyObjectOpacity(
      state as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      property,
      systemLayer,
    );
}

function trackHoveredButtonOf(state: SiglusDisplayCompositorState, target: Element | null): void {
  const method = methodOf(state, 'trackHoveredButton');
  if (method) method.call(state, target);
  else siglusTrackHoveredButton(state as unknown as SiglusDisplayInputState, target);
}

function preserveFocusOf(state: SiglusDisplayCompositorState, mutate: () => void): void {
  const method = methodOf(state, 'preserveStageFocus');
  if (method) method.call(state, mutate);
  else siglusPreserveStageFocus(state as unknown as SiglusDisplayInputState, mutate);
}

function syncHoverOf(state: SiglusDisplayCompositorState): void {
  const method = methodOf(state, 'syncHoverAfterDomUpdate');
  if (method) method.call(state);
  else siglusSyncHoverAfterDomUpdate(state as unknown as SiglusDisplayInputState);
}

function finishCastTransitionOf(state: SiglusDisplayCompositorState): Promise<void> {
  const method = methodOf(state, 'finishCastTransition');
  return method
    ? method.call(state)
    : siglusFinishCastTransition(state as unknown as SiglusDisplayStageState);
}

function clearStageEffectsOf(state: SiglusDisplayCompositorState): void {
  const method = methodOf(state, 'clearStageEffects');
  if (method) method.call(state);
  else siglusClearStageEffects(state as unknown as SiglusDisplayStageState);
}

function presentStageOf(
  state: SiglusDisplayCompositorState,
  next: HTMLElement,
  characters: readonly Element[],
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const method = methodOf(state, 'presentStage');
  return method
    ? method.call(state, next, characters, duration, fan, speedMode, startTime)
    : siglusPresentStage(
        state as unknown as SiglusDisplayStageState,
        next,
        characters,
        duration,
        fan,
        speedMode,
        startTime,
      );
}

function placeStageRectanglesOf(
  state: SiglusDisplayCompositorState,
  page: HTMLElement,
  cast?: HTMLElement,
): void {
  const method = methodOf(state, 'placeStageRectangles');
  if (method) method.call(state, page, cast);
  else siglusPlaceStageRectangles(state as unknown as SiglusDisplayStageState, page, cast);
}

function replaceLayerOf(
  state: SiglusDisplayCompositorState,
  next: HTMLElement,
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
  onWipeMounted?: () => void,
): Promise<void> {
  const method = methodOf(state, 'replaceLayer');
  return method
    ? method.call(state, next, duration, fan, speedMode, startTime, onWipeMounted)
    : siglusReplaceLayer(
        state as unknown as SiglusDisplayStageState,
        next,
        duration,
        fan,
        speedMode,
        startTime,
        onWipeMounted,
      );
}

function drawObjectsOf(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate?: boolean,
  layerScope?: SiglusObjectLayerScope,
  redraw?: SiglusLayerRedraw,
): Promise<HTMLElement> {
  const method = ownMethodOf(state, 'drawObjects');
  return method
    ? method.call(state, objects, button, animate, layerScope, redraw)
    : siglusDrawObjects(state, objects, button, animate, layerScope, redraw);
}

function preloadObjectGraphicsOf(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
): Promise<void> {
  const method = ownMethodOf(state, 'preloadObjectGraphics');
  return method ? method.call(state, objects) : siglusPreloadObjectGraphics(state, objects);
}

function appendObjectsOf(
  state: SiglusDisplayCompositorState,
  parent: HTMLElement,
  objects: Iterable<DrawObject>,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate: boolean,
  parentOpacity?: readonly string[],
  isRootStage?: boolean,
  parentOrigin?: readonly [number, number],
  layerScope?: SiglusObjectLayerScope,
  redraw?: SiglusLayerRedraw,
  underTransformedParent?: boolean,
  hybridFallback?: ReadonlySet<DrawObject>,
): Promise<void> {
  const method = ownMethodOf(state, 'appendObjects');
  return method
    ? method.call(
        state,
        parent,
        objects,
        button,
        animate,
        parentOpacity,
        isRootStage,
        parentOrigin,
        layerScope,
        redraw,
        underTransformedParent,
        hybridFallback,
      )
    : siglusAppendObjects(
        state,
        parent,
        objects,
        button,
        animate,
        parentOpacity,
        isRootStage,
        parentOrigin,
        layerScope,
        redraw,
        underTransformedParent,
        hybridFallback,
      );
}

function appendChildrenOf(
  state: SiglusDisplayCompositorState,
  parent: HTMLElement,
  object: DrawObject,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate: boolean,
  parentOpacity: readonly string[],
  parentOrigin?: readonly [number, number],
  layerScope?: SiglusObjectLayerScope,
  redraw?: SiglusLayerRedraw,
  underTransformedParent?: boolean,
  hybridFallback?: ReadonlySet<DrawObject>,
): Promise<HTMLElement> {
  const method = ownMethodOf(state, 'appendChildren');
  return method
    ? method.call(
        state,
        parent,
        object,
        button,
        animate,
        parentOpacity,
        parentOrigin,
        layerScope,
        redraw,
        underTransformedParent,
        hybridFallback,
      )
    : siglusAppendChildren(
        state,
        parent,
        object,
        button,
        animate,
        parentOpacity,
        parentOrigin,
        layerScope,
        redraw,
        underTransformedParent,
        hybridFallback,
      );
}

// Only the wrapper of a static bitmap changes when a script moves, clips or
// fades it. Never share canvases with buttons, movies or animated patterns.
const staticBitmaps = new WeakMap<HTMLCanvasElement, ImageBitmap>();

export class SiglusLayerRedraw {
  private readonly available = new Map<ImageBitmap, HTMLCanvasElement[]>();
  private readonly moves: [HTMLElement, HTMLCanvasElement][] = [];

  constructor(layer: Element | null | undefined) {
    for (const canvas of layer?.querySelectorAll?.('canvas') ?? []) {
      const bitmap = staticBitmaps.get(canvas);
      if (!bitmap) continue;
      const copies = this.available.get(bitmap);
      if (copies) copies.push(canvas);
      else this.available.set(bitmap, [canvas]);
    }
  }

  take(bitmap: ImageBitmap, parent: HTMLElement): HTMLCanvasElement | undefined {
    const canvas = this.available.get(bitmap)?.pop();
    if (canvas) this.moves.push([parent, canvas]);
    return canvas;
  }

  // Drawing can await assets or be superseded. Keep the old layer intact
  // until the caller has checked its generation and can swap synchronously.
  commit(): void {
    for (const [parent, canvas] of this.moves) parent.append(canvas);
  }
}

// Backwards-compatible short name for the pre-extraction private class.
export const LayerRedraw = SiglusLayerRedraw;

export async function siglusShowSystemObjects(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
  button: (target: NonNullable<DrawObject['button']>) => void,
  front = false,
  duration = 0,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const container = front ? state.systemFrontLayer : state.systemLayer;
  const draw = {};
  systemLayerDrawsOf(state).set(container, draw);
  const redraw =
    duration > 0 && startTime < duration
      ? undefined
      : new SiglusLayerRedraw(container.firstElementChild);
  const next = await drawObjectsOf(
    state,
    objects,
    button,
    true,
    front ? 'systemFront' : 'system',
    redraw,
  );
  let committed = false;
  try {
    signalOf(state).throwIfAborted();
    if (systemLayerDrawsOf(state).get(container) !== draw) return;
    if (duration > 0 && startTime < duration && typeof next.animate === 'function') {
      const easing = eventEasing(speedMode);
      const previous = [...container.children] as HTMLElement[];
      preserveFocusOf(state, () => {
        for (const child of previous) child.inert = true;
        if (next.childElementCount > 0) container.append(next);
      });
      const animations: Animation[] = [];
      if (next.childElementCount > 0) {
        animations.push(next.animate({opacity: [0, 1]}, {duration, easing, fill: 'backwards'}));
      }
      if (previous.length > 0) {
        for (const child of previous) {
          animations.push(child.animate({opacity: [1, 0]}, {duration, easing, fill: 'forwards'}));
        }
      }
      if (animations.length > 0) {
        for (const animation of animations) animation.currentTime = startTime;
        const primary = animations[0]!;
        state.wipe = primary;
        state.wipeAnimations = animations;
        const stop = () => {
          for (const animation of animations) animation.cancel();
        };
        signalOf(state).addEventListener('abort', stop, {once: true});
        try {
          await Promise.all(animations.map((a) => a.finished));
        } catch (error) {
          for (const animation of animations) animation.cancel();
          if (next.parentElement === container) next.remove();
          preserveFocusOf(state, () => {
            for (const child of previous) child.inert = false;
          });
          throw error;
        } finally {
          signalOf(state).removeEventListener('abort', stop);
          if (state.wipe === primary) {
            state.wipe = undefined;
            state.wipeAnimations = [];
          }
        }
      }
      preserveFocusOf(state, () => {
        for (const child of previous) {
          siglusDisposeObjectLayers(child);
          child.remove();
        }
      });
      committed = true;
      syncHoverOf(state);
      return;
    }
    preserveFocusOf(state, () => {
      for (const child of container.children) {
        (child as HTMLElement).inert = true;
        siglusDisposeObjectLayers(child);
      }
      redraw?.commit();
      container.replaceChildren(next);
    });
    committed = true;
    syncHoverOf(state);
  } finally {
    if (!committed) siglusDisposeObjectLayers(next);
  }
}

export async function siglusShow(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
  duration: number,
  button: (target: NonNullable<DrawObject['button']>) => void,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const generation = ++state.stageGeneration;
  let releaseMount: (() => void) | undefined;
  if (duration > 0 && startTime < duration) {
    state.resolvePendingWipeMount?.();
    const mountPromise = new Promise<void>((resolve) => {
      releaseMount = () => {
        if (state.pendingWipeMount === mountPromise) {
          state.pendingWipeMount = undefined;
          state.resolvePendingWipeMount = undefined;
        }
        resolve();
      };
    });
    state.pendingWipeMount = mountPromise;
    state.resolvePendingWipeMount = releaseMount;
  }
  try {
    await finishCastTransitionOf(state);
    if (generation !== state.stageGeneration) return;
    const next = await drawObjectsOf(state, objects, button);
    if (generation !== state.stageGeneration) {
      siglusDisposeObjectLayers(next);
      return;
    }
    const title = next.querySelector('[aria-label="New Game"]');
    if (title) clearStageEffectsOf(state);
    let published = false;
    try {
      if (state.pendingEffects?.size) {
        releaseMount?.();
        await presentStageOf(state, next, [], duration, fan, speedMode, startTime);
      } else {
        placeStageRectanglesOf(state, next);
        if (fan && duration > 0) state.layers.append(state.cast);
        try {
          await replaceLayerOf(state, next, duration, fan, speedMode, startTime, releaseMount);
        } finally {
          if (
            fan &&
            duration > 0 &&
            state.cast.parentElement !== state.stageContent &&
            (generation === state.stageGeneration || state.cast.parentElement !== state.layers)
          ) {
            state.cast.inert = false;
            state.layers.after(state.cast);
          }
        }
      }
      published = true;
    } catch (error) {
      if (!published) siglusDisposeObjectLayers(next);
      throw error;
    }
    if (generation !== state.stageGeneration) return;
    state.objectLayer = next;
    state.cast.replaceChildren();
    delete state.root.dataset.cast;
    delete state.root.dataset.background;
    state.root.dataset.phase = title ? 'title' : 'scene';
  } finally {
    releaseMount?.();
  }
}

export async function siglusPreloadObjectGraphics(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  const now = compositorClockNow(state, false);
  const queueFrame = (object: DrawObject, pattern: number) => {
    const frames = object.frames;
    // An explicit undefined is a resolved missing cut. A sparse slot still needs lookup.
    if (pattern in frames) return;
    jobs.push(
      objectGraphicOf(state, object.name, pattern)
        .then((graphic) => {
          frames[pattern] = graphic;
        })
        .catch(() => {}),
    );
  };
  const visit = (list: Iterable<DrawObject>) => {
    for (const object of list) {
      if (!object.visible) continue;
      if (
        !object.text &&
        !object.number &&
        !(object.weather && object.weather.mode > 0) &&
        object.gan?.sequence === undefined &&
        !object.movie &&
        object.name &&
        object.type !== 11 &&
        object.pattern >= 0
      ) {
        queueFrame(object, object.pattern);
        const patEv = object.intEvents?.get('ch:90');
        if (
          patEv &&
          patEv.duration > 0 &&
          patEv.from !== patEv.target &&
          (patEv.mode !== 0 || now < patEv.endAt)
        ) {
          const lo = Math.max(0, Math.min(patEv.from, patEv.target));
          const hi = Math.min(lo + 64, Math.max(patEv.from, patEv.target));
          for (let p = lo; p <= hi; p++) {
            if (p !== object.pattern) queueFrame(object, p);
          }
        }
      } else if (object.number && object.name && siglusWebGlDomSkipLive(state)) {
        const lower = object.name.toLowerCase();
        const cuts = siglusNumberRequiredCuts(object.number);
        for (const cut of cuts) {
          const key = `${lower}#${cut}`;
          const existing = state.graphicCache?.get(key)?.graphic ?? state.numberCutCache?.get(key);
          if (existing) {
            siglusCacheNumberCut(
              state as unknown as SiglusDisplayGraphicsState,
              object.name,
              cut,
              existing,
            );
            continue;
          }
          jobs.push(
            objectGraphicOf(state, object.name, cut)
              .then((graphic) => {
                if (graphic) {
                  siglusCacheNumberCut(
                    state as unknown as SiglusDisplayGraphicsState,
                    object.name,
                    cut,
                    graphic,
                  );
                }
              })
              .catch(() => {}),
          );
        }
      } else if (
        object.weather &&
        (object.weather.mode === 1 || object.weather.mode === 2) &&
        object.name &&
        (object.weather.params?.[0] ?? 0) > 0 &&
        siglusWebGlDomSkipLive(state)
      ) {
        const weather = object.weather;
        const name = object.name;
        const lower = name.toLowerCase();
        const needsCount =
          (weather.params[1] === 1 && (weather.params[4] ?? 0) > 0) || weather.params[1] === 2;
        const loadWeatherCuts = async () => {
          let cutCount = state.weatherCutCounts?.get(lower);
          if (needsCount && cutCount === undefined) {
            const cutCountFn = methodOf(state, 'graphicCutCount');
            cutCount = cutCountFn
              ? await cutCountFn.call(state, name)
              : await siglusGraphicCutCount(state as unknown as SiglusDisplayGraphicsState, name);
            (state.weatherCutCounts ??= new Map()).set(lower, cutCount);
          }
          const cuts = siglusWeatherRequiredCuts(weather, cutCount);
          await Promise.all(
            cuts.map(async (cut) => {
              const key = `${lower}#${cut}`;
              const existing =
                state.graphicCache?.get(key)?.graphic ?? state.weatherCutCache?.get(key);
              if (existing) {
                siglusCacheWeatherCut(
                  state as unknown as SiglusDisplayGraphicsState,
                  name,
                  cut,
                  existing,
                );
                return;
              }
              const graphic = await objectGraphicOf(state, name, cut);
              if (graphic) {
                siglusCacheWeatherCut(
                  state as unknown as SiglusDisplayGraphicsState,
                  name,
                  cut,
                  graphic,
                );
              }
            }),
          );
        };
        jobs.push(loadWeatherCuts().catch(() => {}));
      }
      if (object.children) visit(object.children.values());
    }
  };
  visit(objects);
  if (jobs.length) await Promise.all(jobs);
}

export async function siglusDrawObjects(
  state: SiglusDisplayCompositorState,
  objects: Iterable<DrawObject>,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate = true,
  layerScope: SiglusObjectLayerScope = 'stage',
  redraw?: SiglusLayerRedraw,
): Promise<HTMLElement> {
  const list = Array.isArray(objects) ? objects : [...objects];
  await preloadObjectGraphicsOf(state, list);
  const next = document.createElement('div');
  next.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  await appendObjectsOf(state, next, list, button, animate, [], true, [0, 0], layerScope, redraw);
  return next;
}

export async function siglusAppendObjects(
  state: SiglusDisplayCompositorState,
  parent: HTMLElement,
  objects: Iterable<DrawObject>,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate: boolean,
  parentOpacity: readonly string[] = [],
  isRootStage = false,
  parentOrigin: readonly [number, number] = [0, 0],
  layerScope: SiglusObjectLayerScope = 'stage',
  redraw?: SiglusLayerRedraw,
  underTransformedParent = false,
  hybridFallback?: ReadonlySet<DrawObject>,
): Promise<void> {
  // Hybrid z-order barrier (display-webgl.ts): at the stage root,
  // partition the whole scene once. GL-eligible sprites at or above
  // the lowest visible DOM-owned object must paint real DOM
  // canvases here — the presenter withholds their GL quads, and
  // DOM layers always composite above the GL canvas, so skipping
  // their paint would invert the native order. Nested appends reuse
  // this set (threaded as `hybridFallbackSet`); plain-object stubs
  // that call the leaf directly without a root compute no barrier
  // and keep the legacy predicate-only skip.
  let stageObjects: DrawObject[] | undefined;
  let hybridFallbackSet = hybridFallback;
  if (isRootStage && layerScope === 'stage' && siglusWebGlDomSkipLive(state)) {
    stageObjects = [...objects];
    hybridFallbackSet = new Set(
      partitionSiglusHybridZOrder(stageObjects, (object) =>
        siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[object.pattern]),
      ).glAtOrAboveBarrier,
    );
  }
  const tagStageSlot = (el: HTMLElement, object: DrawObject, deferStyle = false): boolean => {
    if (!isRootStage) return false;
    el.dataset.siglusDrawOrder = String(object.order ?? 0);
    el.dataset.siglusDrawLayer = String(object.layer ?? 0);
    if (object.slotId === undefined) return false;
    el.dataset.siglusObjectId = String(object.slotId);
    if (state.spaceHideIds?.has(object.slotId)) {
      el.dataset.siglusSpaceHide = '1';
      if (!state.messageDisplayed) {
        if (!deferStyle) el.style.visibility = 'hidden';
        return true;
      }
    }
    return false;
  };
  for (const object of stageObjects ?? objects) {
    if (!object.visible) {
      // Reserve the child's sorted position without decoding hidden cuts or
      // allocating canvases until the script actually shows the sprite.
      if (!isRootStage && canPatchSprite(object)) {
        const slot = document.createElement('div');
        slot.hidden = true;
        slot.dataset.siglusPositioned = '';
        const targets = (state.positionTargets ??= new WeakMap());
        targets.set(slot, {
          object,
          originX: 0,
          originY: 0,
          mount: async () => {
            if (!canPatchSprite(object)) return false;
            const staging = document.createElement('div');
            // The patch mount loses the ancestor chain in staging;
            // the mounted element is inserted into the in-place slot
            // inside the wrapper hierarchy, and the position-patch
            // caller re-presents GL right after the mount promise
            // resolves, so a GL placeholder here is drawn by the
            // presenter (which evaluates the full live hierarchy)
            // and restored to a painted canvas on any GL failure.
            await appendObjectsOf(
              state,
              staging,
              [object],
              () => {},
              false,
              parentOpacity,
              false,
              [0, 0],
              'stage',
              undefined,
              true,
              hybridFallbackSet,
            );
            if (!slot.isConnected || !staging.firstElementChild) return false;
            slot.replaceWith(staging.firstElementChild);
            return true;
          },
        });
        parent.append(slot);
      }
      continue;
    }
    const systemLayer = layerScope === 'system' || layerScope === 'systemFront';
    let clip: {viewport: HTMLElement; content: HTMLElement} | undefined;
    let clipResolved = false;
    let targetParent = parent;
    const containerContext = contextOfContainer(parent);
    const containerAffine = containerContext.affine;
    const ensureClip = (): {viewport: HTMLElement; content: HTMLElement} | undefined => {
      if (!clipResolved) {
        clipResolved = true;
        clip = destinationClipLayerOf(state, object, parentOrigin, systemLayer);
        if (clip) {
          applyContainerAffineToClipLayer(state, clip, containerAffine);
          parent.append(clip.viewport);
          targetParent = clip.content;
          setContainerContext(clip.content, containerContext);
        }
      }
      return clip;
    };
    if (object.text) {
      const textGraphic =
        layerScope === 'stage' && siglusWebGlDomSkipLive(state) && !hybridFallbackSet?.has(object)
          ? siglusWebGlTextGraphic(state as unknown as SiglusWebGlStageAssetState, object)
          : undefined;
      const textWebglOwned = Boolean(
        textGraphic &&
        siglusIsWebGlOwnedSprite(
          object,
          textGraphic,
          underTransformedParent,
          object.tonecurveNo === undefined || object.tonecurveNo < 0
            ? true
            : state.toneCurves?.has(object.tonecurveNo) === true,
          siglusWebGlLiveAssetsFor(state, object),
        ),
      );
      if (textWebglOwned && textGraphic) {
        ensureClip();
        const textPlacement = computeObjectPlacement(object, textGraphic);
        const placeholder = document.createElement('div');
        placeholder.dataset.siglusWebglSprite = '';
        placeholder.dataset.siglusWebglRectToken = siglusWebGlTextMarkerToken(object);
        placeholder.dataset.siglusObjectText = '';
        placeholder.style.cssText = `position:absolute;left:${textPlacement.placedX}px;top:${textPlacement.placedY}px;width:${textGraphic.width}px;height:${textGraphic.height}px;pointer-events:none`;
        applyObjectScaleOf(
          state,
          placeholder,
          object,
          [textPlacement.pivotX, textPlacement.pivotY],
          systemLayer,
        );
        applyObjectPositionOf(
          state,
          placeholder,
          object,
          textPlacement.originX,
          textPlacement.originY,
          systemLayer,
        );
        applyComposedElementTransform(
          state,
          placeholder,
          object,
          contextOfContainer(parent),
          textPlacement,
        );
        applyLeafOpacityOf(state, placeholder, object, animate, parentOpacity, systemLayer);
        tagStageSlot(clip?.viewport ?? placeholder, object);
        siglusRegisterWebGlSkippedGraphic(placeholder, textGraphic);
        state.webglDomSkipped = true;
        state.webglDomSkippedCount = (state.webglDomSkippedCount ?? 0) + 1;
        targetParent.append(placeholder);
        if (object.children)
          await appendChildrenOf(
            state,
            targetParent,
            object,
            button,
            animate,
            parentOpacity,
            parentOrigin,
            layerScope,
            redraw,
            underTransformedParent,
            hybridFallbackSet,
          );
        continue;
      }
      ensureClip();
      const text = document.createElement('div');
      const {
        value,
        font,
        size,
        bold,
        shadow,
        spaceX,
        maxChars,
        color,
        shadowColor,
        outlineColor,
        shadowMode,
      } = object.text;
      const fillCss = color !== undefined ? (tableColorOf(state, color) ?? 'white') : 'white';
      const textPlacement = computeObjectPlacement(object);
      const maxWidth =
        maxChars && maxChars > 0 ? Math.max(size, maxChars * (size + (spaceX ?? 0))) : state.width;
      text.style.cssText = `position:absolute;left:${textPlacement.placedX}px;top:${textPlacement.placedY}px;width:${maxWidth}px;height:${state.height}px;font-size:${size}px;color:${fillCss};white-space:pre;pointer-events:none`;
      text.dataset.siglusObjectText = '';
      text.style.fontFamily = fontFamilyOf(state, font);
      text.style.fontWeight = bold ? 'bold' : 'normal';
      if (spaceX) text.style.letterSpacing = `${spaceX}px`;
      for (const run of layoutObjectText(value, object.text)) {
        const span = document.createElement('span');
        span.textContent = run.text;
        span.style.cssText = `position:absolute;left:${run.x}px;top:${run.y}px;font-size:${run.size}px;line-height:1`;
        if (run.color !== color) span.style.color = tableColorOf(state, run.color ?? -1) ?? fillCss;
        text.append(span);
      }
      const shadowCss =
        shadowColor !== undefined && shadowColor >= 0
          ? (tableColorOf(state, shadowColor) ?? 'black')
          : 'black';
      const outlineCss =
        outlineColor !== undefined && outlineColor >= 0
          ? (tableColorOf(state, outlineColor) ?? 'black')
          : 'black';
      // Native 1.1.141.3 C_elm_object string sprite builder (0x604e89..0x60514a):
      // shadowMode == -1 inherits system font shadow ([config+0x194] = state.messageShadow);
      // modes 1 & 3 draw drop shadow (0x604ea5), modes 2 & 3 draw outline/fuchi (0x605120).
      const resolvedShadowMode =
        shadowMode === -1
          ? state.messageShadow
          : shadowMode !== undefined
            ? shadowMode
            : outlineColor !== undefined && outlineColor >= 0
              ? 2
              : shadow
                ? 1
                : 0;
      const outlineShadow = `1px 0 0 ${outlineCss},-1px 0 0 ${outlineCss},0 1px 0 ${outlineCss},0 -1px 0 ${outlineCss}`;
      if (resolvedShadowMode === 3) {
        text.style.textShadow = `${outlineShadow},1px 1px 2px ${shadowCss}`;
      } else if (resolvedShadowMode === 2) {
        text.style.textShadow = outlineShadow;
      } else if (resolvedShadowMode === 1) {
        text.style.textShadow = `1px 1px 2px ${shadowCss}`;
      }
      applyObjectScaleOf(
        state,
        text,
        object,
        [textPlacement.pivotX, textPlacement.pivotY],
        systemLayer,
      );
      applyObjectPositionOf(
        state,
        text,
        object,
        textPlacement.originX,
        textPlacement.originY,
        systemLayer,
      );
      applyComposedElementTransform(
        state,
        text,
        object,
        contextOfContainer(parent),
        textPlacement,
      );
      applyLeafOpacityOf(state, text, object, animate, parentOpacity, systemLayer);
      const textBlendTarget = clip && !object.children ? clip.viewport : text;
      if (object.blend === 1) textBlendTarget.style.mixBlendMode = 'plus-lighter';
      if (object.blend === 2) textBlendTarget.style.mixBlendMode = 'multiply';
      if (object.blend === 3) textBlendTarget.style.mixBlendMode = 'multiply';
      if (object.blend === 4) textBlendTarget.style.mixBlendMode = 'screen';
      if (object.sourceClipEnabled && object.sourceClipBounds)
        applyObjectClipOf(
          state,
          text,
          object,
          'sourceClip',
          object.sourceClipBounds,
          maxWidth,
          state.height,
          systemLayer,
        );
      tagStageSlot(clip?.viewport ?? text, object);
      targetParent.append(text);
      if (object.children)
        await appendChildrenOf(
          state,
          targetParent,
          object,
          button,
          animate,
          parentOpacity,
          parentOrigin,
          layerScope,
          redraw,
          underTransformedParent,
          hybridFallbackSet,
        );
      continue;
    }
    if (object.weather && object.weather.mode > 0) {
      ensureClip();
      const weatherWebglOwned = Boolean(
        layerScope === 'stage' &&
        siglusWebGlDomSkipLive(state) &&
        !hybridFallbackSet?.has(object) &&
        siglusIsWebGlOwnedSprite(
          object,
          undefined,
          underTransformedParent,
          object.tonecurveNo === undefined || object.tonecurveNo < 0
            ? true
            : state.toneCurves?.has(object.tonecurveNo) === true,
          siglusWebGlLiveAssetsFor(state, object),
        ),
      );
      if (weatherWebglOwned && object.name) {
        const placeholder = document.createElement('div');
        placeholder.dataset.siglusWebglSprite = object.name;
        placeholder.style.cssText = 'position:absolute;inset:0;pointer-events:none';
        const weatherObj = object;
        siglusRegisterWebGlSkippedGraphic(
          placeholder,
          {
            image: placeholder as unknown as HTMLCanvasElement,
            width: 1,
            height: 1,
            x: 0,
            y: 0,
            centerX: 0,
            centerY: 0,
          },
          () => {
            placeholder.dataset.siglusWebglCustomRestore = '1';
            void weatherLayerOf(state, weatherObj).then((restored) => {
              if (!restored) return;
              if (placeholder.isConnected) placeholder.append(restored);
              else siglusDisposeWeatherLayer(restored);
            });
          },
        );
        applyLeafOpacityOf(state, placeholder, object, animate, parentOpacity, systemLayer);
        tagStageSlot(clip?.viewport ?? placeholder, object);
        state.webglDomSkipped = true;
        state.webglDomSkippedCount = (state.webglDomSkippedCount ?? 0) + 1;
        targetParent.append(placeholder);
      } else {
        const layer = await weatherLayerOf(state, object);
        if (layer && state.webglPresenter && object.name) {
          layer.dataset.siglusWebglSprite = object.name;
        }
        if (layer) {
          applyLeafOpacityOf(state, layer, object, animate, parentOpacity, systemLayer);
          const weatherBlendTarget = clip && !object.children ? clip.viewport : layer;
          if (object.blend === 1) weatherBlendTarget.style.mixBlendMode = 'plus-lighter';
          if (object.blend === 2) {
            weatherBlendTarget.style.mixBlendMode = 'multiply';
            layer.style.filter = siglusReverseSubtractFilterUrl(
              state as unknown as SiglusDisplayMaskState,
            );
          }
          if (object.blend === 3) weatherBlendTarget.style.mixBlendMode = 'multiply';
          if (object.blend === 4) weatherBlendTarget.style.mixBlendMode = 'screen';
          tagStageSlot(clip?.viewport ?? layer, object);
          targetParent.append(layer);
        }
      }
      if (object.children)
        await appendChildrenOf(
          state,
          targetParent,
          object,
          button,
          animate,
          parentOpacity,
          parentOrigin,
          layerScope,
          redraw,
          underTransformedParent,
          hybridFallbackSet,
        );
      continue;
    }
    if (object.gan?.sequence !== undefined) {
      ensureClip();
      const ganLayer = await objectGanLayerOf(state, object);
      if (ganLayer) {
        // Mark the DOM GAN layer like the weather layer below: while
        // the WebGL2 presenter draws this GAN quad (its sequence
        // table is now cached on the state for the frame clock), the
        // visibility sync hides the layer; until then — or after a
        // GL failure — the WAAPI layer stays the visible surface.
        if (state.webglPresenter && object.name) {
          ganLayer.dataset.siglusWebglSprite = object.name;
        }
        applyObjectScaleOf(
          state,
          ganLayer,
          object,
          [object.centerRep?.[0] ?? 0, object.centerRep?.[1] ?? 0],
          systemLayer,
        );
        const ganBlendTarget = clip && !object.children ? clip.viewport : ganLayer;
        if (object.blend === 1) ganBlendTarget.style.mixBlendMode = 'plus-lighter';
        if (object.blend === 2) {
          ganBlendTarget.style.mixBlendMode = 'multiply';
          ganLayer.style.filter = siglusReverseSubtractFilterUrl(
            state as unknown as SiglusDisplayMaskState,
          );
        }
        if (object.blend === 3) ganBlendTarget.style.mixBlendMode = 'multiply';
        if (object.blend === 4) ganBlendTarget.style.mixBlendMode = 'screen';
        applyObjectPositionOf(state, ganLayer, object, 0, 0, systemLayer);
        applyLeafOpacityOf(state, ganLayer, object, animate, parentOpacity, systemLayer);
        if (object.sourceClipEnabled && object.sourceClipBounds) {
          // Native source clip is texture-space on each drawn GAN frame
          // graphic; apply it to the frame canvases (and to a childless
          // stub layer fallback) rather than the zero-size wrapper div.
          const frame = object.frames?.[object.pattern];
          let clippedNode = false;
          for (const child of Array.from(ganLayer.children ?? [])) {
            const canvas = child as HTMLCanvasElement;
            applyObjectClipOf(
              state,
              child as HTMLElement,
              object,
              'sourceClip',
              object.sourceClipBounds,
              canvas.width || frame?.width || state.width,
              canvas.height || frame?.height || state.height,
              systemLayer,
            );
            clippedNode = true;
          }
          if (!clippedNode)
            applyObjectClipOf(
              state,
              ganLayer,
              object,
              'sourceClip',
              object.sourceClipBounds,
              frame?.width ?? state.width,
              frame?.height ?? state.height,
              systemLayer,
            );
        }
        tagStageSlot(clip?.viewport ?? ganLayer, object);
        targetParent.append(ganLayer);
        if (object.children)
          await appendChildrenOf(
            state,
            targetParent,
            object,
            button,
            animate,
            parentOpacity,
            parentOrigin,
            layerScope,
            redraw,
            underTransformedParent,
            hybridFallbackSet,
          );
        continue;
      }
    }
    if (!object.movie && !object.name && !object.frames.length && !object.rect) {
      ensureClip();
      if (object.children) {
        const wrapper = await appendChildrenOf(
          state,
          targetParent,
          object,
          button,
          animate,
          parentOpacity,
          parentOrigin,
          layerScope,
          redraw,
          underTransformedParent,
          hybridFallbackSet,
        );
        tagStageSlot(clip?.viewport ?? wrapper, object);
      } else {
        clip?.viewport.remove();
      }
      continue;
    }
    if (object.pattern < 0) {
      ensureClip();
      if (object.children) {
        const wrapper = await appendChildrenOf(
          state,
          targetParent,
          object,
          button,
          animate,
          parentOpacity,
          parentOrigin,
          layerScope,
          redraw,
          underTransformedParent,
          hybridFallbackSet,
        );
        tagStageSlot(clip?.viewport ?? wrapper, object);
      } else {
        clip?.viewport.remove();
      }
      continue;
    }
    let frame = object.movie
      ? {
          width: object.movie.width,
          height: object.movie.height,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
          contentBounds: undefined,
        }
      : object.rect || object.number || object.type === 11 || object.pattern in object.frames
        ? object.frames[object.pattern]
        : (object.frames[object.pattern] = await objectGraphicOf(
            state,
            object.name,
            object.pattern,
          ));
    if (!frame && object.rect) {
      // Rect-only records (for example a cleared graphic vector that kept
      // the +0xa4 rect block) still draw their solid fill and bounds.
      const {left, top, right, bottom, r, g, b, a} = object.rect;
      const width = Math.max(0, right - left);
      const height = Math.max(0, bottom - top);
      const image = document.createElement('canvas');
      image.width = width;
      image.height = height;
      const context = image.getContext?.('2d');
      if (context && width > 0 && height > 0) {
        context.fillStyle = `rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`;
        context.fillRect(0, 0, width, height);
      }
      frame = {image, width, height, x: left, y: top, centerX: 0, centerY: 0};
    }
    if (!frame) {
      ensureClip();
      if (object.children) {
        const wrapper = await appendChildrenOf(
          state,
          targetParent,
          object,
          button,
          animate,
          parentOpacity,
          parentOrigin,
          layerScope,
          redraw,
          underTransformedParent,
          hybridFallbackSet,
        );
        tagStageSlot(clip?.viewport ?? wrapper, object);
      } else {
        clip?.viewport.remove();
      }
      continue;
    }
    const sourceBounds = object.sourceClipEnabled ? object.sourceClipBounds : undefined;
    // Plain sprites the live WebGL2 presenter owns — decided by the
    // shared predicate the presenter itself gates its texture draws
    // with (display-webgl.ts) — skip the canvas entirely: no <canvas>
    // node, no 2D drawImage/putImageData and no static-bitmap reuse,
    // just a lightweight marked placeholder. The visibility sync
    // hides the placeholder while GL draws the sprite and paints its
    // canvas on demand if GL ever stops owning it (failed present,
    // context loss, active wipe/quake), so skipping never loses the
    // visual. Buttons, movies, text, pattern-cycle and ch:90 step
    // sequences are never predicate-eligible and stay DOM-owned, as
    // do masked sprites whose mask graphic is not decoded yet and
    // the system/message layers (only the stage layer is presented
    // through GL).
    const webglOwned =
      layerScope === 'stage' &&
      siglusWebGlDomSkipLive(state) &&
      // Hybrid barrier: sprites at/above the lowest DOM-owned stage
      // object paint real DOM canvases (the presenter withholds
      // their GL quads), even though the predicate alone would
      // skip them for a GL canvas behind the DOM layers.
      !hybridFallbackSet?.has(object) &&
      siglusIsWebGlOwnedSprite(
        object,
        frame as Graphic,
        underTransformedParent,
        object.tonecurveNo === undefined || object.tonecurveNo < 0
          ? true
          : state.toneCurves?.has(object.tonecurveNo) === true,
        // Masked sprites skip their DOM canvas only when the decoded
        // mask graphic is available for the GPU mask stage (the CSS
        // mask viewport above still wraps the placeholder, so a GL
        // failure restores a correctly masked paint); GAN objects
        // reach this path only when their DOM layer was not built.
        siglusWebGlLiveAssetsFor(state, object),
      );
    if (webglOwned && !object.children && object.button === undefined && !object.movie) {
      // Pure GL-owned leaf sprite: while the GPU draws it, the DOM only
      // needs a lightweight marker (dataset + position-patch entry) so
      // the visibility sync can hide it and the context-loss/failure
      // fallback can paint it back. Every wrapper style/filter/clip/
      // WAAPI/transform write is deferred into a one-shot fallback
      // descriptor that rebuilds the identical DOM surface only when
      // GL stops owning the sprite.
      const marker = document.createElement('div');
      marker.dataset.siglusWebglSprite = object.name;
      const placement = computeObjectPlacement(object, frame);
      const targets = (state.positionTargets ??= new WeakMap());
      targets.set(marker, {object, originX: placement.originX, originY: placement.originY});
      marker.dataset.siglusPositioned = '';
      const spaceHidden = tagStageSlot(marker, object, true);
      const deferredParentOpacity = [...parentOpacity];
      const deferredOrigin = [parentOrigin[0], parentOrigin[1]] as const;
      let prepared = false;
      const prepareFallback = () => {
        if (prepared) return;
        prepared = true;
        const clipLayer = destinationClipLayerOf(state, object, deferredOrigin);
        if (clipLayer) {
          const host = marker.parentElement;
          if (host) {
            if (typeof host.insertBefore === 'function') {
              host.insertBefore(clipLayer.viewport, marker);
            } else if (typeof marker.replaceWith === 'function') {
              marker.replaceWith(clipLayer.viewport);
            } else {
              host.append(clipLayer.viewport);
            }
          }
          clipLayer.content.append(marker);
          // The clip viewport is outside the object transform and carries
          // the root stage-slot tags/space-hide visibility, exactly like
          // the DOM-mode path where tagStageSlot targets clip.viewport.
          for (const key of [
            'siglusDrawOrder',
            'siglusDrawLayer',
            'siglusObjectId',
            'siglusSpaceHide',
          ]) {
            if (!(key in marker.dataset)) continue;
            clipLayer.viewport.dataset[key] = marker.dataset[key];
            delete marker.dataset[key];
          }
        }
        const fresh = computeObjectPlacement(object, frame);
        marker.style.cssText = `position:absolute;left:${fresh.placedX}px;top:${fresh.placedY}px;width:${frame.width}px;height:${frame.height}px;border:0;padding:0;background:none;pointer-events:none`;
        applyObjectScaleOf(state, marker, object, [fresh.pivotX, fresh.pivotY]);
        if (object.name) marker.dataset.siglusObject = object.name;
        if (spaceHidden) (clipLayer ? clipLayer.viewport : marker).style.visibility = 'hidden';
        const blendTarget = clipLayer && !object.children ? clipLayer.viewport : marker;
        if (object.blend === 1) blendTarget.style.mixBlendMode = 'plus-lighter';
        if (object.blend === 2) blendTarget.style.mixBlendMode = 'multiply';
        if (object.blend === 3) blendTarget.style.mixBlendMode = 'multiply';
        if (object.blend === 4) blendTarget.style.mixBlendMode = 'screen';
        applyObjectPositionOf(state, marker, object, fresh.originX, fresh.originY);
        if (sourceBounds)
          applyObjectClipOf(
            state,
            marker,
            object,
            'sourceClip',
            sourceBounds,
            frame.width,
            frame.height,
          );
        if (object.horizontalMotion) {
          const {from, duration, delay, easing, started} = object.horizontalMotion;
          const elapsed = Math.max(0, compositorClockNow(state, false) - started);
          if (duration >= 0 && elapsed < duration + delay) {
            const animation = marker.animate(
              [
                {translate: `${from - object.x}px 0px`, composite: 'add'},
                {translate: '0px 0px', composite: 'add'},
              ],
              {duration, delay, easing: eventEasing(easing), fill: 'both'},
            );
            animation.currentTime = elapsed;
          }
        }
        applyLeafOpacityOf(state, marker, object, animate, deferredParentOpacity);
        if (object.movement) {
          const [target, time, delay, mode, start] = object.movement;
          const elapsed =
            object.movementStarted === undefined
              ? 0
              : Math.max(0, compositorClockNow(state, false) - object.movementStarted);
          if (
            (animate || object.movementStarted !== undefined) &&
            time >= 0 &&
            elapsed < time + delay
          ) {
            const animation = marker.animate(
              [
                {translate: `0px ${start}px`, composite: 'add'},
                {translate: `0px ${target}px`, composite: 'add'},
              ],
              {duration: time, delay, easing: eventEasing(mode), fill: 'both'},
            );
            animation.currentTime = elapsed;
          }
        }
      };
      siglusRegisterWebGlSkippedGraphic(marker, frame as Graphic, prepareFallback);
      state.webglDomSkipped = true;
      state.webglDomSkippedCount = (state.webglDomSkippedCount ?? 0) + 1;
      parent.append(marker);
      continue;
    }
    ensureClip();
    const content =
      object.button === undefined
        ? document.createElement('div')
        : document.createElement('button');
    // The outer crop applies to every pattern and intersects the button's alpha hit path.
    const element = sourceBounds && object.button ? document.createElement('div') : content;
    if (element !== content) {
      content.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;border:0;padding:0;background:none;pointer-events:none';
      element.append(content);
    }
    let canvas: HTMLCanvasElement | undefined;
    let placeholder: HTMLElement | undefined;
    let reused: HTMLCanvasElement | undefined;
    if (webglOwned) {
      placeholder = document.createElement('div');
      placeholder.dataset.siglusWebglSprite = object.name;
      if (object.movie) {
        placeholder.dataset.siglusWebglRectToken = siglusWebGlMovieMarkerToken(object.movie);
      }
      placeholder.style.cssText = `position:absolute;left:0;top:0;width:${frame.width}px;height:${frame.height}px;pointer-events:none`;
      if (object.movie) {
        const movieRef = object.movie;
        siglusRegisterWebGlSkippedGraphic(placeholder, frame as Graphic, () => {
          const fallbackCanvas = document.createElement('canvas');
          fallbackCanvas.width = frame.width;
          fallbackCanvas.height = frame.height;
          fallbackCanvas.style.position = 'absolute';
          fallbackCanvas.style.left = '0';
          fallbackCanvas.style.top = '0';
          fallbackCanvas.style.pointerEvents = 'none';
          movieRef.connect(fallbackCanvas);
          placeholder!.dataset.siglusWebglCustomRestore = '1';
          placeholder!.append(fallbackCanvas);
        });
      } else {
        siglusRegisterWebGlSkippedGraphic(placeholder, frame as Graphic);
      }
      state.webglDomSkipped = true;
      state.webglDomSkippedCount = (state.webglDomSkippedCount ?? 0) + 1;
    } else if ('image' in frame) {
      const bitmap =
        !object.button &&
        !object.patternCycle &&
        !object.intEvents?.has('ch:90') &&
        typeof ImageBitmap !== 'undefined' &&
        frame.image instanceof ImageBitmap &&
        frame.width === frame.image.width &&
        frame.height === frame.image.height
          ? frame.image
          : undefined;
      if (bitmap) reused = redraw?.take(bitmap, content);
      canvas = reused ?? nodeOf(state, frame, object.button !== undefined);
      if (bitmap && !reused) staticBitmaps.set(canvas, bitmap);
    } else {
      canvas = document.createElement('canvas');
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.style.position = 'absolute';
      object.movie!.connect(canvas);
    }
    if (canvas && !reused) {
      canvas.style.left = '0';
      canvas.style.top = '0';
      canvas.style.pointerEvents = 'none';
    }
    const placement = computeObjectPlacement(object, frame);
    element.style.cssText = `position:absolute;left:${placement.placedX}px;top:${placement.placedY}px;width:${frame.width}px;height:${frame.height}px;border:0;padding:0;background:none;pointer-events:none`;
    applyObjectScaleOf(state, element, object, [placement.pivotX, placement.pivotY], systemLayer);
    if (object.name) content.dataset.siglusObject = object.name;
    tagStageSlot(clip?.viewport ?? element, object);
    const blendTarget = clip && !object.children ? clip.viewport : element;
    if (object.blend === 1) blendTarget.style.mixBlendMode = 'plus-lighter';
    if (object.blend === 2) blendTarget.style.mixBlendMode = 'multiply';
    if (object.blend === 3) blendTarget.style.mixBlendMode = 'multiply';
    if (object.blend === 4) blendTarget.style.mixBlendMode = 'screen';
    applyObjectPositionOf(
      state,
      element,
      object,
      placement.originX,
      placement.originY,
      systemLayer,
    );
    applyComposedElementTransform(
      state,
      element,
      object,
      contextOfContainer(parent),
      placement,
    );
    if (placeholder) content.append(placeholder);
    else if (canvas && !reused) content.append(canvas);
    // Pattern-cycle / ch:90 / button canvases below are only built on
    // the non-skipped path (the predicate excludes them), so `canvas`
    // is always set there; the assertions keep that invariant explicit.
    if (object.patternCycle) {
      const {count, duration, started} = object.patternCycle;
      const elapsed = compositorClockNow(state, systemLayer) - started;
      if (object.pattern < 0 || object.pattern >= count) canvas!.style.opacity = '0';
      for (let index = 0; index < count; index++) {
        const graphic =
          index in object.frames
            ? object.frames[index]
            : (object.frames[index] = await objectGraphicOf(state, object.name, index));
        if (!graphic) continue;
        const image = index === object.pattern ? canvas! : nodeOf(state, graphic);
        if (image !== canvas) content.append(image);
        image.style.left = `${graphic.x - graphic.centerX - (frame.x - frame.centerX)}px`;
        image.style.top = `${graphic.y - graphic.centerY - (frame.y - frame.centerY)}px`;
        image.style.opacity = '0';
        const animation = image.animate(
          [
            {opacity: 1, easing: 'steps(1, jump-end)'},
            {opacity: 0, offset: 1 / count},
            {opacity: 0},
          ],
          {duration, delay: (index * duration) / count, iterations: Infinity},
        );
        animation.currentTime = elapsed + duration;
      }
    } else if (!object.movie && object.name && object.intEvents?.has('ch:90')) {
      const patEv = object.intEvents.get('ch:90')!;
      const now = compositorClockNow(state, systemLayer);
      if (
        patEv.duration > 0 &&
        patEv.from !== patEv.target &&
        (patEv.mode !== 0 || now < patEv.endAt)
      ) {
        const step = patEv.target >= patEv.from ? 1 : -1;
        const seq: number[] = [];
        for (let p = patEv.from; seq.length < 64; p += step) {
          if (p >= 0) seq.push(p);
          if (p === patEv.target) break;
        }
        if (patEv.mode === 2 && seq.length > 2) {
          for (let i = seq.length - 2; i >= 1; i--) seq.push(seq[i]!);
        }
        const totalDur = patEv.mode === 2 ? patEv.duration * 2 : patEv.duration;
        const count = seq.length;
        if (count > 1 && totalDur > 0) {
          const elapsed = Math.max(0, now - patEv.started);
          const seen = new Map<number, HTMLCanvasElement>();
          for (const p of seq) {
            if (seen.has(p)) continue;
            const g =
              p in object.frames
                ? object.frames[p]
                : await objectGraphicOf(state, object.name, p)
                    .then((graphic) => (object.frames[p] = graphic))
                    .catch(() => undefined);
            if (!g) continue;
            const img = p === object.pattern ? canvas! : nodeOf(state, g);
            if (img !== canvas) {
              img.style.left = `${g.x - g.centerX - (frame.x - frame.centerX)}px`;
              img.style.top = `${g.y - g.centerY - (frame.y - frame.centerY)}px`;
              img.style.pointerEvents = 'none';
              content.append(img);
            }
            seen.set(p, img);
          }
          if (seen.size > 0 && !seen.has(object.pattern)) canvas!.style.opacity = '0';
          for (const [pat, img] of seen) {
            const frames: Keyframe[] = [];
            for (let idx = 0; idx < count; idx++) {
              frames.push({
                offset: idx / count,
                opacity: seq[idx] === pat ? 1 : 0,
                easing: 'steps(1, end)',
              });
            }
            frames.push({offset: 1, opacity: seq[count - 1] === pat ? 1 : 0});
            const animation = img.animate(frames, {
              duration: totalDur,
              delay: patEv.delay,
              iterations: patEv.mode === 0 ? 1 : Infinity,
              fill: 'both',
            });
            animation.currentTime = elapsed;
          }
        }
      }
    }
    targetParent.append(element);
    if (sourceBounds)
      applyObjectClipOf(
        state,
        element,
        object,
        'sourceClip',
        sourceBounds,
        frame.width,
        frame.height,
        systemLayer,
      );
    if (content instanceof HTMLButtonElement) {
      const target = object.buttonCall
        ? {...object.button!, buttonCall: object.buttonCall}
        : object.button!;
      if ('image' in frame) content.style.clipPath = buttonHitPathOf(state, frame, canvas!, object);
      const role = object.name.split('_').at(-1);
      const supported =
        !object.name.startsWith('__sys_title_btn_') ||
        role === 'start' ||
        role === 'prol' ||
        role === 'exit' ||
        role === 'load' ||
        role === 'music' ||
        role === 'config';
      const clickDisabled = Boolean(object.clickDisable);
      const ancestorZeroOpacity =
        hasSiglusZeroOpacityMarker(content) || hasSiglusZeroOpacityMarker(parent);
      content.disabled = !supported || Boolean(object.disabled) || clickDisabled;
      content.style.pointerEvents =
        supported && !clickDisabled && !ancestorZeroOpacity ? 'auto' : 'none';
      content.style.cursor = 'pointer';
      content.setAttribute(
        'aria-label',
        role === 'start'
          ? 'New Game'
          : role === 'prol'
            ? 'Prologue'
            : role === 'load'
              ? 'Load Game'
              : role === 'exit'
                ? 'Exit'
                : role === 'music'
                  ? 'Music'
                  : role === 'config'
                    ? 'Configuration'
                    : object.name,
      );
      content.dataset.siglusButton = String(target.id);
      content.dataset.siglusGroup = String(target.group);
      const hoverKey = `obj:${layerScope}:${target.group}:${target.id}`;
      content.dataset.siglusHoverKey = hoverKey;
      content.inert = state.objectButtonGroups?.has(target.group) === false;
      if (object.buttonState) content.dataset.siglusButtonState = object.buttonState;
      const view: ObjectButtonView = {seNo: target.seNo};
      state.objectButtonViews?.set(content, view);
      content.addEventListener('pointerenter', () => {
        if (content.isConnected && !content.closest('[inert]'))
          trackHoveredButtonOf(state, content);
      });
      content.addEventListener('pointerleave', () => {
        if (
          content.isConnected &&
          !content.closest('[inert]') &&
          state.hoveredObjectButton === content
        )
          trackHoveredButtonOf(state, null);
      });
      if (
        target.actionNo !== undefined &&
        target.actionNo >= 0 &&
        object.name &&
        'image' in frame
      ) {
        const actionStates = parseButtonActionStates(configOf(state), target.actionNo);
        const changesGraphic = ({cutOffset, dx, dy, alpha, bright, dark}: ButtonActionState) =>
          cutOffset !== 0 || dx !== 0 || dy !== 0 || alpha !== 255 || bright !== 0 || dark !== 0;
        if (Object.values(actionStates).some(changesGraphic)) {
          let paintGen = 0;
          const applyBtnState = async (spec: ButtonActionState): Promise<void> => {
            const gen = ++paintGen;
            const cut = object.pattern + spec.cutOffset;
            // Native object draw skips a negative pattern (e.g. BUTTON.ACTION
            // cut offset -1); hide the whole button rather than clamping cut 0.
            const hiddenCut = cut < 0;
            let graphic: Graphic | undefined;
            if (!hiddenCut) {
              graphic = object.frames[cut];
              if (!graphic) {
                graphic = await objectGraphicOf(state, object.name, cut).catch(() => undefined);
                if (graphic) object.frames[cut] = graphic;
              }
              if (gen !== paintGen) return;
              graphic ??= frame;
            } else if (gen !== paintGen) {
              return;
            }
            content.hidden = hiddenCut;
            const zeroOpacityNow =
              hasSiglusZeroOpacityMarker(content) || hasSiglusZeroOpacityMarker(parent);
            if (hiddenCut) content.style.pointerEvents = 'none';
            else
              content.style.pointerEvents =
                supported && !clickDisabled && !zeroOpacityNow ? 'auto' : 'none';
            if (canvas) {
              const ctx = canvas.getContext('2d');
              ctx?.clearRect(0, 0, canvas.width, canvas.height);
              canvas.hidden = hiddenCut;
              if (!hiddenCut && graphic) {
                if (graphic.width > 0 && graphic.height > 0)
                  ctx?.drawImage(graphic.image, 0, 0);
              }
              canvas.style.translate = spec.dx || spec.dy ? `${spec.dx}px ${spec.dy}px` : '';
              canvas.style.opacity = hiddenCut ? '0' : spec.alpha < 255 ? String(spec.alpha / 255) : '';
              const br = 1 + spec.bright / 255 - spec.dark / 255;
              canvas.style.filter =
                Math.abs(br - 1) > 0.005 ? `brightness(${Math.max(0, br).toFixed(3)})` : '';
            }
            if (webglOwned) {
              const glState = state as unknown as SiglusDisplayWebGlState;
              if (glState.webglPresenter && glState.webglObjects) {
                siglusPresentWebGlScene(glState, glState.webglObjects);
              }
            }
          };
          const restingState = () =>
            content.disabled
              ? actionStates.disable
              : object.buttonState === 'select'
                ? actionStates.select
                : actionStates.normal;
          // disc-136: anemoi 1.1.141.3 0x6027f7 checks the selected state
          // before consulting the pointer's hit or push state.
          view.paint = (state) =>
            applyBtnState(
              state === 'rest' || object.buttonState === 'select'
                ? restingState()
                : actionStates[state],
            );
          const initial = restingState();
          if (changesGraphic(initial)) await applyBtnState(initial);
        }
      }
      content.addEventListener('pointerup', () => {
        if (!content.disabled) {
          void view.paint?.(state.hoveredObjectButton === content ? 'hit' : 'rest');
          if (webglOwned) {
            const glState = state as unknown as SiglusDisplayWebGlState;
            if (glState.webglPresenter && glState.webglObjects) {
              siglusPresentWebGlScene(glState, glState.webglObjects);
            }
          }
        }
      });
      content.addEventListener('click', (event) => {
        event.stopPropagation();
        state.stage?.focus({preventScroll: true});
        if (!object.pushKeep || event.detail === 0) button(target);
      });
      content.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || content.disabled || content.closest('[inert]')) return;
        if (target.seNo !== undefined && target.seNo >= 0)
          state.onButtonSound?.(target.seNo, 'push');
        state.pressed = target;
        void view.paint?.('push');
        if (webglOwned) {
          const glState = state as unknown as SiglusDisplayWebGlState;
          if (glState.webglPresenter && glState.webglObjects) {
            siglusPresentWebGlScene(glState, glState.webglObjects);
          }
        }
        state.heldButton = {
          pointerId: event.pointerId,
          pushKeep: object.pushKeep ?? 0,
          element: content,
          target,
          release: () => button(target),
        };
        if (object.pushKeep) {
          state.stage?.setPointerCapture(event.pointerId);
        }
      });
    }
    if (object.horizontalMotion) {
      const {from, duration, delay, easing, started} = object.horizontalMotion;
      const elapsed = Math.max(0, compositorClockNow(state, systemLayer) - started);
      if (duration >= 0 && elapsed < duration + delay) {
        const animation = element.animate(
          [
            {translate: `${from - object.x}px 0px`, composite: 'add'},
            {translate: '0px 0px', composite: 'add'},
          ],
          {duration, delay, easing: eventEasing(easing), fill: 'both'},
        );
        animation.currentTime = elapsed;
      }
    }
    applyLeafOpacityOf(state, element, object, animate, parentOpacity, systemLayer);
    if (object.movement) {
      const [target, time, delay, mode, start] = object.movement;
      const elapsed =
        object.movementStarted === undefined
          ? 0
          : Math.max(0, compositorClockNow(state, systemLayer) - object.movementStarted);
      if (
        (animate || object.movementStarted !== undefined) &&
        time >= 0 &&
        elapsed < time + delay
      ) {
        const animation = element.animate(
          [
            {translate: `0px ${start}px`, composite: 'add'},
            {translate: `0px ${target}px`, composite: 'add'},
          ],
          {duration: time, delay, easing: eventEasing(mode), fill: 'both'},
        );
        animation.currentTime = elapsed;
      }
    }
    if (object.children)
      await appendChildrenOf(
        state,
        targetParent,
        object,
        button,
        animate,
        parentOpacity,
        parentOrigin,
        layerScope,
        redraw,
        underTransformedParent,
        hybridFallbackSet,
      );
  }
}

export async function siglusAppendChildren(
  state: SiglusDisplayCompositorState,
  parent: HTMLElement,
  object: DrawObject,
  button: (target: NonNullable<DrawObject['button']>) => void,
  animate: boolean,
  parentOpacity: readonly string[],
  parentOrigin: readonly [number, number] = [0, 0],
  layerScope: SiglusObjectLayerScope = 'stage',
  redraw?: SiglusLayerRedraw,
  underTransformedParent = false,
  hybridFallback?: ReadonlySet<DrawObject>,
): Promise<HTMLElement> {
  // Children of a scaled/rotated parent are WebGL-owned like any
  // plain sprite: the frame clock folds this wrapper's transform
  // into child corners (compose-B leaf 0x638350), so the flag below
  // is now informational only (see siglusIsWebGlOwnedSprite).
  const childUnderTransformedParent =
    underTransformedParent || siglusObjectIsTransformedParent(object);
  // Applying the group alpha to its leaves keeps blending in the stage's backdrop.
  const children = document.createElement('div');
  children.style.cssText = 'position:absolute;pointer-events:none';
  if (
    object.slotId !== undefined &&
    state.spaceHideIds?.has(object.slotId) &&
    !state.messageDisplayed
  ) {
    children.style.visibility = 'hidden';
  }
  const childSystemLayer = layerScope === 'system' || layerScope === 'systemFront';
  applyObjectPositionOf(state, children, object, 0, 0, childSystemLayer);
  const childPivot: [number, number] = [object.centerRep?.[0] ?? 0, object.centerRep?.[1] ?? 0];
  applyObjectScaleOf(state, children, object, childPivot, childSystemLayer);
  if (
    (object.transparency ?? 255) !== 255 ||
    object.opacity ||
    object.trOffsets?.length ||
    object.intEvents?.has('ch:72')
  ) {
    const property = '--siglus-group-opacity-' + parentOpacity.length;
    siglusRegisterAnimatedNumber(property);
    applyObjectOpacityOf(state, children, object, animate, property, childSystemLayer);
    parentOpacity = [...parentOpacity, property];
  }
  setContainerContext(
    children,
    applyComposedChildrenTransform(state, children, object, contextOfContainer(parent)),
  );
  parent.append(children);
  const childOffsetX = object.positionOffsets?.x?.reduce((sum, value) => sum + value, 0) ?? 0;
  const childOffsetY = object.positionOffsets?.y?.reduce((sum, value) => sum + value, 0) ?? 0;
  const childOrigin: readonly [number, number] = [
    parentOrigin[0] + object.x + childOffsetX,
    parentOrigin[1] + object.y + childOffsetY,
  ];
  await appendObjectsOf(
    state,
    children,
    orderedObjects(object.children!, false, object.childSortType ?? 0, canPatchSprite),
    button,
    animate,
    parentOpacity,
    false,
    childOrigin,
    layerScope,
    redraw,
    childUnderTransformedParent,
    hybridFallback,
  );
  return children;
}

// Short-name aliases matching the original SiglusDisplay method names,
// mirroring the alias block in display-stage.ts (slice 20).
export const show = siglusShow;
export const showSystemObjects = siglusShowSystemObjects;
export const preloadObjectGraphics = siglusPreloadObjectGraphics;
export const drawObjects = siglusDrawObjects;
export const appendObjects = siglusAppendObjects;
export const appendChildren = siglusAppendChildren;
