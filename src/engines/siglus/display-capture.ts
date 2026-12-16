/**
 * Hybrid stage capture composition for SiglusDisplay, extracted
 * from display.ts following the display-*.ts leaf pattern:
 * SiglusDisplay keeps a thin `captureStage` delegate and passes
 * `this as unknown as SiglusDisplayCaptureState`, so plain-object
 * `.call()` receivers (and the `captureStageOf` seam in
 * display-graphics.ts) keep working. The PNG/BMP/thumbnail encoders
 * themselves live in display-graphics.ts / capture.ts; this leaf
 * owns only the composition: plain GL snapshot fast path for pure
 * GL scenes, otherwise the GL framebuffer beneath the visible DOM
 * layers (honoring the capture limit for both), with the native
 * DOM-text substitute painted when the message layer is live.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Capture writer 0x66ce20 writes a top-down 32-bit BMP with the
 *   28-byte flag footer (writer fields at 0x66d6a1/0x66d6e0 in
 *   capture.ts `readCaptureBmpFlags`); the compositor snapshot row
 *   flip mirrors that orientation.
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016) for the D3D9
 *   states the GL base framebuffer was drawn with; DOM overlays
 *   composite above it in draw order, like the native backbuffer.
 */
import {captureLayers} from './capture.js';
import {siglusCaptureWebGlCanvas, siglusWebGlSurfaceLive} from './display-webgl.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import {siglusDrawNativeMessage, type SiglusDisplayMwndState} from './display-mwnd.js';

export interface SiglusDisplayCaptureState {
  width: number;
  height: number;
  stage?: HTMLElement;
  sceneLayers?: HTMLElement;
  stageContent?: HTMLElement;
  layers?: HTMLElement;
  cast?: HTMLElement;
  effect?: HTMLElement;
  message?: HTMLElement;
  controls?: HTMLElement;
  textMode?: 'native' | 'dom';
  nativeText?: HTMLCanvasElement;
  nativeTextTop?: number;
  slideOffset?: number;
  config?: ReadonlyMap<string, string>;
  /** Display-private seam; own-property stubs on plain receivers win. */
  drawNativeMessage?(canvas: HTMLCanvasElement, slideOffset?: number): void;
}

function drawNativeMessageOf(
  state: SiglusDisplayCaptureState,
  canvas: HTMLCanvasElement,
  slideOffset?: number,
): void {
  if (typeof state.drawNativeMessage === 'function') {
    state.drawNativeMessage(canvas, slideOffset);
  } else {
    siglusDrawNativeMessage(state as unknown as SiglusDisplayMwndState, canvas, slideOffset);
  }
}

/**
 * True when any capture layer subtree carries a visible painted
 * element (canvas, button, video/image, DOM text object) above
 * the GL canvas. GL-owned sprites appear here only as hidden
 * placeholders, so a pure-GL scene takes the plain snapshot fast
 * path; hybrid scenes composite instead of dropping these overlays
 * from PNG/BMP/thumbnail captures.
 */
function hasVisibleDomOverlay(roots: readonly HTMLElement[]): boolean {
  const visit = (element: HTMLElement, inheritedVisible: boolean): boolean => {
    const style = element.style;
    const visible =
      inheritedVisible &&
      !element.hidden &&
      style?.display !== 'none' &&
      style?.visibility !== 'hidden' &&
      style?.opacity !== '0';
    if (!visible) return false;
    const tag = element.tagName;
    if (
      (tag === 'CANVAS' &&
        (element as HTMLCanvasElement).width > 0 &&
        (element as HTMLCanvasElement).height > 0) ||
      tag === 'BUTTON' ||
      tag === 'VIDEO' ||
      tag === 'IMG' ||
      (element.dataset !== undefined && 'siglusObjectText' in element.dataset)
    )
      return true;
    for (const child of element.children ?? []) {
      if (visit(child as HTMLElement, visible)) return true;
    }
    return false;
  };
  return roots.some((root) => visit(root, true));
}

/**
 * Composite stage capture: the GL framebuffer snapshot goes beneath
 * the visible DOM layers (honoring `limit` for the GL objects too,
 * via the filtered re-render in `siglusCaptureWebGlCanvas`).
 * Without a live GL surface the DOM layers carry every sprite
 * paint themselves and `captureLayers` keeps its black backing.
 */
export function siglusCaptureStage(
  state: SiglusDisplayCaptureState,
  x = 0,
  y = 0,
  limit?: readonly [number, number],
): HTMLCanvasElement | undefined {
  const webglState = state as unknown as SiglusDisplayWebGlState;
  const stageLayers = [
    state.layers,
    state.cast,
    state.effect,
    state.message,
    state.controls,
  ].filter(
    (layer): layer is HTMLElement =>
      !!layer &&
      (layer.parentElement === state.sceneLayers || layer.parentElement === state.stageContent),
  );
  const glSurfaceLive = siglusWebGlSurfaceLive(webglState);
  if (glSurfaceLive && !limit && x === 0 && y === 0 && !hasVisibleDomOverlay(stageLayers)) {
    const glCanvas = siglusCaptureWebGlCanvas(webglState);
    if (glCanvas) return glCanvas;
  }
  const stage = state.stage;
  if (!stage) return undefined;
  const bounds = stage.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return undefined;
  let substitute: Parameters<typeof captureLayers>[4];
  if (
    state.textMode === 'dom' &&
    state.message &&
    state.nativeText &&
    !state.message.hidden &&
    getComputedStyle(state.message).visibility !== 'hidden'
  ) {
    const image = document.createElement('canvas');
    image.width = state.nativeText.width;
    image.height = state.nativeText.height;
    drawNativeMessageOf(state, image, state.slideOffset);
    const message = state.message.getBoundingClientRect();
    const nativeTextTop = state.nativeTextTop ?? 0;
    const scale = message.height / (image.height + nativeTextTop);
    substitute = {
      target: state.nativeText,
      image,
      bounds: new DOMRect(
        message.left,
        message.top + nativeTextTop * scale,
        message.width,
        image.height * scale,
      ),
    };
  }
  const include =
    limit &&
    ((element: HTMLElement) => {
      const value =
        element === state.message || element === state.controls
          ? (state.config?.get('MWND.ORDER') ?? '200')
          : element.dataset.siglusDrawOrder;
      if (value === undefined) return true;
      const order = Number(value);
      const layer = Number(element.dataset.siglusDrawLayer ?? 0);
      return order < limit[0] || (order === limit[0] && layer <= limit[1]);
    });
  const glBase = glSurfaceLive ? siglusCaptureWebGlCanvas(webglState, undefined, limit) : undefined;
  return captureLayers(
    state.width,
    state.height,
    bounds,
    stageLayers,
    substitute,
    x,
    y,
    include,
    glBase,
  );
}
