import type {BrowserFullscreenMode} from '../../src/platform/browser-window-display.js';
import type {BrowserFullscreenScaling} from '../../src/platform/browser-fullscreen.js';

export interface PlayerFullscreenHost {
  readonly mode: BrowserFullscreenMode;
  readonly scaling: BrowserFullscreenScaling;
  readonly isExpanded: boolean;
  readonly isScreenFullscreen: boolean;
  readonly screenFullscreenAvailable: boolean;
  setMode(mode: BrowserFullscreenMode): void;
  setScaling(scaling: BrowserFullscreenScaling): void;
  toggleFullscreen(): void;
}

/** Shared controls leave native fullscreen transitions with the host that owns them. */
export function mountFullscreenControls(host: PlayerFullscreenHost): {
  refresh(): void;
  destroy(): void;
} {
  const mode = document.querySelector<HTMLSelectElement>('#fullscreen-mode');
  const button = document.querySelector<HTMLButtonElement>('#fullscreen');
  const stretch = document.querySelector<HTMLInputElement>('#fullscreen-stretch');
  const help = document.querySelector<HTMLElement>('#fullscreen-help');
  // A shell without the sidebar controls simply has no fullscreen controls to sync;
  // wiring must never brick the player boot over missing presentational elements.
  if (!mode || !button || !stretch || !help) return {refresh() {}, destroy() {}};
  const modeEl: HTMLSelectElement = mode;
  const buttonEl: HTMLButtonElement = button;
  const stretchEl: HTMLInputElement = stretch;
  const helpEl: HTMLElement = help;
  let destroyed = false;
  function refresh(): void {
    if (destroyed) return;
    modeEl.value = host.mode;
    stretchEl.checked = host.scaling === 'stretch';
    buttonEl.textContent =
      host.mode === 'screen'
        ? host.isScreenFullscreen
          ? 'Exit fullscreen'
          : 'Enter fullscreen'
        : host.isExpanded
          ? 'Exit page view'
          : 'Fill page';
    // Pressed mirrors the state the button acts on: true screen fullscreen in
    // screen mode (page-filling fallback is not pressed), expansion in page mode.
    buttonEl.setAttribute(
      'aria-pressed',
      String(host.mode === 'screen' ? host.isScreenFullscreen : host.isExpanded),
    );
    helpEl.hidden = host.mode !== 'screen' || host.isScreenFullscreen;
    helpEl.textContent = host.screenFullscreenAvailable
      ? 'If the game cannot enter fullscreen automatically, press Enter fullscreen.'
      : 'This browser does not offer fullscreen. The game will fill the page.';
  }
  const setMode = () => host.setMode(modeEl.value === 'screen' ? 'screen' : 'page');
  const setScaling = () => host.setScaling(stretchEl.checked ? 'stretch' : 'fit');
  const toggle = () => host.toggleFullscreen();
  modeEl.addEventListener('change', setMode);
  stretchEl.addEventListener('change', setScaling);
  buttonEl.addEventListener('click', toggle);
  refresh();
  return {
    refresh,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      modeEl.removeEventListener('change', setMode);
      stretchEl.removeEventListener('change', setScaling);
      buttonEl.removeEventListener('click', toggle);
    },
  };
}
