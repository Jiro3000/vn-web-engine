import {
  browserFullscreenAvailable,
  browserFullscreenElement,
  readBrowserFullscreenScaling,
  requestBrowserFullscreen,
  writeBrowserFullscreenScaling,
  type BrowserFullscreenElement,
  type BrowserFullscreenScaling,
} from './browser-fullscreen.js';
import type {BrowserFullscreenMode} from './browser-window-display.js';

/** Page fullscreen leaves renderer geometry and the game's display state untouched.
 * The root carries `data-stretch` while an expanded view should ignore native proportions.
 */
export class BrowserPageFullscreenHost {
  private modeValue: BrowserFullscreenMode = 'page';
  private scalingValue: BrowserFullscreenScaling;
  private expanded = false;
  private pending = false;
  private blocked = false;
  private disposed = false;

  constructor(
    readonly root: BrowserFullscreenElement,
    private readonly changed: () => void = () => {},
    private readonly report: (message: string) => void = () => {},
  ) {
    try {
      if (root.ownerDocument.defaultView?.localStorage.getItem('vn.fullscreen-mode') === 'screen')
        this.modeValue = 'screen';
    } catch {
      /* Optional preference. */
    }
    this.scalingValue = readBrowserFullscreenScaling(root.ownerDocument.defaultView);
    for (const name of ['fullscreenchange', 'webkitfullscreenchange'])
      root.ownerDocument.addEventListener(name, this.fullscreenChanged);
  }

  get mode(): BrowserFullscreenMode {
    return this.modeValue;
  }
  get scaling(): BrowserFullscreenScaling {
    return this.scalingValue;
  }
  get isExpanded(): boolean {
    return this.expanded;
  }
  get isScreenFullscreen(): boolean {
    return browserFullscreenElement(this.root.ownerDocument) === this.root;
  }
  get screenFullscreenAvailable(): boolean {
    return browserFullscreenAvailable(this.root);
  }

  setMode(mode: BrowserFullscreenMode): void {
    this.modeValue = mode;
    this.blocked = false;
    try {
      this.root.ownerDocument.defaultView?.localStorage.setItem('vn.fullscreen-mode', mode);
    } catch {
      /* Optional preference. */
    }
    this.synchronize();
    this.changed();
  }

  setScaling(scaling: BrowserFullscreenScaling): void {
    this.scalingValue = scaling;
    writeBrowserFullscreenScaling(this.root.ownerDocument.defaultView, scaling);
    this.root.toggleAttribute('data-stretch', this.expanded && scaling === 'stretch');
    this.changed();
  }

  setFullscreen(active: boolean): void {
    if (this.disposed && active) return;
    this.expanded = active;
    this.blocked = false;
    this.root.toggleAttribute('data-expanded', active);
    this.root.toggleAttribute('data-stretch', active && this.scalingValue === 'stretch');
    this.synchronize();
    this.changed();
  }

  toggleFullscreen(): void {
    this.setFullscreen(
      this.expanded && this.mode === 'screen' && !this.isScreenFullscreen ? true : !this.expanded,
    );
  }

  private readonly fullscreenChanged = (): void => {
    if (this.disposed) return;
    if (!this.isScreenFullscreen && this.expanded && this.mode === 'screen') this.blocked = true;
    this.changed();
  };

  private wantsScreen(): boolean {
    return !this.disposed && this.expanded && this.mode === 'screen';
  }

  private synchronize(): void {
    if (this.pending) return;
    const active = this.wantsScreen();
    if (active === this.isScreenFullscreen || (active && this.blocked)) return;
    let result: void | Promise<void>;
    this.pending = true;
    try {
      result = requestBrowserFullscreen(this.root, active);
    } catch {
      this.pending = false;
      this.failed(active);
      return;
    }
    void Promise.resolve(result)
      .catch(() => this.failed(active))
      .finally(() => {
        this.pending = false;
        if (active !== this.wantsScreen()) this.synchronize();
        if (!this.disposed) this.changed();
      });
  }

  private failed(entering: boolean): void {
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
    for (const name of ['fullscreenchange', 'webkitfullscreenchange'])
      this.root.ownerDocument.removeEventListener(name, this.fullscreenChanged);
    this.setFullscreen(false);
  }
}
