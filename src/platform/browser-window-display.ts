import type {
  ViewportScreenMapping,
  WindowDisplayGeometry,
  WindowDisplayHost,
} from './window-display.js';
import {BrowserWindowCoordinatesHost} from './browser-window-coordinates.js';
import {
  browserFullscreenElement,
  browserFullscreenAvailable,
  readBrowserFullscreenScaling,
  requestBrowserFullscreen,
  writeBrowserFullscreenScaling,
  type BrowserFullscreenDocument,
  type BrowserFullscreenScaling,
  type BrowserFullscreenElement,
} from './browser-fullscreen.js';

export type BrowserFullscreenMode = 'page' | 'screen';
export type ViewportFullscreenLayout = 'native' | 'stretch' | 'fit' | 'height' | 'width' | 'custom';

const positiveFinite = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
export interface ViewportPresentation {
  windowScale: number;
  fullscreenLayout: ViewportFullscreenLayout;
  scaleX: number;
  scaleY: number;
  /** Fractions of the available output area, measured from the centered viewport. */
  offsetX: number;
  offsetY: number;
}
/** Browser screen dimensions are CSS pixels; native display queries use device pixels. */
export function browserDesktopSize(
  view: Pick<Window, 'screen' | 'devicePixelRatio'>,
): readonly [number, number] {
  const ratio = positiveFinite(view.devicePixelRatio, 1);
  const width = positiveFinite(view.screen?.width, 800);
  const height = positiveFinite(view.screen?.height, 600);
  const scaledWidth = Math.round(width * ratio);
  const scaledHeight = Math.round(height * ratio);
  return [
    Math.max(800, Number.isFinite(scaledWidth) ? scaledWidth : 800),
    Math.max(600, Number.isFinite(scaledHeight) ? scaledHeight : 600),
  ];
}

/** Presents a native window within a page, retaining native geometry for input and child controls.
 * The entire window is scaled together; canvas storage and the engine's display mode are untouched.
 * Browser fullscreen denial leaves a usable page-filling view and an explicit retry control.
 */
export class BrowserWindowDisplayHost implements WindowDisplayHost {
  readonly coordinates: BrowserWindowCoordinatesHost;
  private readonly document: BrowserFullscreenDocument;
  private readonly view: Window;
  private geometry: WindowDisplayGeometry = {width: 800, height: 600, fullscreen: false};
  private x = 0;
  private y = 0;
  private scaleX = 1;
  private scaleY = 1;
  private expanded = false;
  private modeValue: BrowserFullscreenMode = 'page';
  private scalingValue: BrowserFullscreenScaling;
  private presentation?: ViewportPresentation;
  private pending = false;
  private blocked = false;
  private disposed = false;
  private observer: ResizeObserver | null = null;

  constructor(
    readonly root: BrowserFullscreenElement,
    readonly viewport: HTMLElement,
    readonly windowElement: HTMLElement,
    private readonly changed: () => void = () => {},
    private readonly report: (message: string) => void = () => {},
    readonly auxiliaryLayer: HTMLElement = windowElement,
    private readonly resizeViewport = true,
  ) {
    this.document = root.ownerDocument;
    this.view = this.document.defaultView!;
    this.coordinates = new BrowserWindowCoordinatesHost(auxiliaryLayer, () =>
      this.readViewportScreenMapping(),
    );
    try {
      if (this.view.localStorage.getItem('vn.fullscreen-mode') === 'screen')
        this.modeValue = 'screen';
    } catch {
      /* Browser storage can be disabled independently of presentation. */
    }
    this.scalingValue = readBrowserFullscreenScaling(this.view);
    for (const name of ['fullscreenchange', 'webkitfullscreenchange'])
      this.document.addEventListener(name, this.fullscreenChanged);
    this.view.addEventListener('resize', this.layout);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.layout);
      this.observer.observe(viewport);
    }
    windowElement.style.width = '800px';
    windowElement.style.height = '600px';
    this.layout();
  }

  get mode(): BrowserFullscreenMode {
    return this.modeValue;
  }
  get scaling(): BrowserFullscreenScaling {
    return this.scalingValue;
  }
  get fullscreenLayout(): ViewportFullscreenLayout {
    return this.presentation?.fullscreenLayout ?? this.scalingValue;
  }
  get isExpanded(): boolean {
    return this.expanded;
  }
  get isScreenFullscreen(): boolean {
    return browserFullscreenElement(this.document) === this.root;
  }
  get screenFullscreenAvailable(): boolean {
    return browserFullscreenAvailable(this.root);
  }

  setMode(mode: BrowserFullscreenMode): void {
    this.modeValue = mode;
    this.blocked = false;
    try {
      this.view.localStorage.setItem('vn.fullscreen-mode', mode);
    } catch {
      /* Optional preference. */
    }
    this.synchronizeFullscreen();
    this.changed();
  }

  setScaling(scaling: BrowserFullscreenScaling): void {
    this.scalingValue = scaling;
    if (this.presentation) this.presentation = {...this.presentation, fullscreenLayout: scaling};
    writeBrowserFullscreenScaling(this.view, scaling);
    this.layout();
    this.changed();
  }

  setPresentation(presentation: ViewportPresentation): void {
    this.presentation = {...presentation};
    this.layout();
    this.changed();
  }

  setFullscreen(active: boolean): void {
    if (this.disposed && active) return;
    this.expanded = active;
    this.blocked = false;
    this.root.toggleAttribute('data-expanded', active);
    this.layout();
    this.synchronizeFullscreen();
    this.changed();
  }

  /** Also serves as a user-activation retry after a deferred native fullscreen request. */
  toggleFullscreen(): void {
    this.setFullscreen(
      this.expanded && this.mode === 'screen' && !this.isScreenFullscreen ? true : !this.expanded,
    );
  }

  configure(geometry: WindowDisplayGeometry): void {
    const modeChanged = geometry.fullscreen !== this.geometry.fullscreen;
    this.geometry = {...geometry};
    if (modeChanged) this.setFullscreen(geometry.fullscreen);
    else this.layout();
  }

  /** A page has a virtual desktop; moving its window changes native coordinates, not page scroll. */
  setPosition(x: number, y: number): void {
    this.x = finiteOr(x, 0);
    this.y = finiteOr(y, 0);
    this.coordinates.refresh();
  }

  readViewportScreenMapping(): ViewportScreenMapping {
    const rect = this.windowElement.getBoundingClientRect();
    const left = finiteOr(rect.left, 0);
    const top = finiteOr(rect.top, 0);
    const scaleX = positiveFinite(this.scaleX, 1);
    const scaleY = positiveFinite(this.scaleY, 1);
    return {
      originX: finiteOr(this.x, 0) - left / scaleX,
      originY: finiteOr(this.y, 0) - top / scaleY,
      nativePixelsPerCssX: 1 / scaleX,
      nativePixelsPerCssY: 1 / scaleY,
    };
  }

  private readonly layout = (): void => {
    if (this.disposed) return;
    const width = positiveFinite(this.geometry.width, 800);
    const height = positiveFinite(this.geometry.height, 600);
    const availableWidth = Math.max(1, positiveFinite(this.viewport.clientWidth, 0));
    const availableHeight = Math.max(1, positiveFinite(this.viewport.clientHeight, 0));
    const ratio = positiveFinite(this.view.devicePixelRatio, 1);
    // Native window dimensions are device pixels. Preserve their physical extent on
    // high-DPI screens; page/screen expansion is the separate user-controlled policy.
    // Expansion letterboxes to native proportions unless stretching was chosen.
    const widthScale = availableWidth / width;
    const heightScale = availableHeight / height;
    const containScale = Math.min(widthScale, heightScale);
    const layout = this.fullscreenLayout;
    let offsetX = 0;
    let offsetY = 0;
    if (!this.expanded) {
      this.scaleX = this.scaleY = positiveFinite(
        Math.min(containScale, positiveFinite(this.presentation?.windowScale, 1) / ratio),
        containScale,
      );
    } else if (layout === 'stretch') {
      this.scaleX = positiveFinite(widthScale, 1);
      this.scaleY = positiveFinite(heightScale, 1);
    } else if (layout === 'custom' && this.presentation) {
      this.scaleX = positiveFinite(positiveFinite(this.presentation.scaleX, 1) / ratio, 1);
      this.scaleY = positiveFinite(positiveFinite(this.presentation.scaleY, 1) / ratio, 1);
      offsetX = finiteOr(this.presentation.offsetX, 0) * availableWidth;
      offsetY = finiteOr(this.presentation.offsetY, 0) * availableHeight;
    } else {
      this.scaleX = this.scaleY = positiveFinite(
        layout === 'native'
          ? 1 / ratio
          : layout === 'width'
            ? widthScale
            : layout === 'height'
              ? heightScale
              : containScale,
        1,
      );
    }
    if (this.resizeViewport)
      this.viewport.style.height = this.expanded ? '' : `${height * this.scaleY}px`;
    for (const element of new Set([this.windowElement, this.auxiliaryLayer])) {
      const style = element.style;
      style.width = `${width}px`;
      style.height = `${height}px`;
      style.position = 'absolute';
      style.transformOrigin = 'top left';
      style.transform =
        this.scaleX === this.scaleY
          ? `scale(${this.scaleX})`
          : `scale(${this.scaleX}, ${this.scaleY})`;
      style.left = `${(availableWidth - width * this.scaleX) / 2 + offsetX}px`;
      style.top = `${(availableHeight - height * this.scaleY) / 2 + offsetY}px`;
    }
    this.coordinates.refresh();
  };

  private readonly fullscreenChanged = (): void => {
    if (this.disposed) return;
    // Escape retains native fullscreen's page-filling presentation. Browser policy is separate.
    if (!this.isScreenFullscreen && this.expanded && this.mode === 'screen') this.blocked = true;
    this.layout();
    this.changed();
  };

  private synchronizeFullscreen(): void {
    if (this.pending || (this.disposed && !this.isScreenFullscreen)) return;
    const wantsScreen = this.wantsScreen();
    if (wantsScreen === this.isScreenFullscreen || (wantsScreen && this.blocked)) return;
    let result: void | Promise<void>;
    this.pending = true;
    try {
      // Invoke synchronously so clicks retain their transient user activation.
      result = requestBrowserFullscreen(this.root, wantsScreen);
    } catch {
      this.pending = false;
      this.fullscreenFailed(wantsScreen);
      return;
    }
    void Promise.resolve(result)
      .catch(() => this.fullscreenFailed(wantsScreen))
      .finally(() => {
        this.pending = false;
        // A preference or native mode may have changed while the browser request was pending.
        if (wantsScreen !== this.wantsScreen()) this.synchronizeFullscreen();
        this.layout();
        if (!this.disposed) this.changed();
      });
  }

  private wantsScreen(): boolean {
    return !this.disposed && this.expanded && this.mode === 'screen';
  }

  private fullscreenFailed(entering: boolean): void {
    this.blocked = true;
    if (this.disposed) return;
    this.report(
      entering
        ? 'Using the page-filling view. Press Enter fullscreen to request browser fullscreen, or select Fill browser page.'
        : 'The browser could not exit fullscreen. Use its fullscreen exit control.',
    );
    this.changed();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.observer?.disconnect();
    this.observer = null;
    this.view.removeEventListener('resize', this.layout);
    for (const name of ['fullscreenchange', 'webkitfullscreenchange'])
      this.document.removeEventListener(name, this.fullscreenChanged);
    this.setFullscreen(false);
  }
}
