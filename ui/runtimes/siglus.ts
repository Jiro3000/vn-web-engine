import {BlobSource, type ByteSource} from '../../src/core/source.js';
import type {CachedInstallation} from '../../src/platform/installation-cache.js';
import type {InstallationSelection} from '../../src/platform/installation-picker.js';
import {isInstallationMetadata} from '../../src/platform/installation-path.js';
import {siglusDirectory} from '../../src/engines/siglus/installation-markers.js';
import {openSiglusGame, SiglusPlayer, type SiglusGame} from '../../src/engines/siglus/player.js';
import type {SiglusTag} from '../../src/engines/siglus/vm.js';
import {mountInstallationControls} from '../player/installation-controls.js';
import {mountFullscreenControls} from '../player/fullscreen.js';
import {mountGameViewer} from '../player/game-viewer.js';
import {BrowserWindowsMessageBoxHost} from '../../src/platform/windows-message-box.js';
import {BrowserWindowsProcessHost} from '../../src/platform/browser-windows-process.js';
import {rememberLastPlayed} from '../player/last-played.js';
import {setRuntimeState} from '../player/runtime-state.js';

export interface SiglusInstallationContents {
  /** Files relative to the detected data directory, lowercased as the engine expects. */
  readonly files: Map<string, ByteSource>;
  /** Actual-case data directory name for nested select.ini installations. */
  readonly appendDir: string;
}

/**
 * Maps a selected installation to the relative file map `openSiglusGame` reads.
 * Detection uses only installation markers and paths, never game display names.
 */
export function siglusInstallationContents(
  selected: Pick<CachedInstallation, 'files'>,
): SiglusInstallationContents | undefined {
  const dir = siglusDirectory(selected.files);
  if (dir === undefined) return undefined;
  const parent = dir.replace(/[^/]+\/$/, '');
  const normalized = selected.files.map(({path, source}) => {
    const slashed = path.replaceAll('\\', '/');
    return {path: slashed, key: slashed.toLowerCase(), source};
  });
  // Host sidecars keep their spelling; check the lowercased alias too so
  // `.DS_Store` cannot slip through after path normalization.
  const isMetadata = (entry: {path: string; key: string}): boolean =>
    isInstallationMetadata(entry.path) || isInstallationMetadata(entry.key);
  const files = new Map<string, ByteSource>();
  let sample: string | undefined;
  for (const entry of normalized) {
    if (!entry.key.startsWith(dir) || isMetadata(entry)) continue;
    const relative = entry.key.slice(dir.length);
    if (!relative) continue;
    files.set(relative, entry.source);
    sample ??= entry.path;
  }
  if (parent !== dir) {
    const parentFile = (name: string) => {
      const expected = parent + name;
      return normalized.find((entry) => entry.key === expected && !isMetadata(entry));
    };
    // A nested game keeps its executable and select.ini one level above the data folder.
    if (!files.has('siglusengine.exe')) {
      const executable = parentFile('siglusengine.exe');
      if (executable) files.set('siglusengine.exe', executable.source);
    }
    if (!files.has('select.ini')) {
      const ini = parentFile('select.ini');
      if (ini) files.set('select.ini', ini.source);
    }
  }
  let appendDir = '';
  if (parent !== dir) {
    if (sample) {
      // The last named segment of `dir` is the data folder; recover its selected
      // casing from the path rather than passing the lowercased probe spelling.
      const index = dir.split('/').length - 2;
      appendDir = sample.split('/')[index] ?? '';
    }
    if (!appendDir) appendDir = dir.split('/').filter(Boolean).at(-1) ?? '';
  }
  return {files, appendDir};
}

/** Missing DOMException constructors or plain objects still identify aborts by name. */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as {name?: unknown}).name === 'AbortError'
  );
}

/** Shares one disposal call between page teardown and a finishing session. */
export function disposeOnce(dispose: () => Promise<void> | void): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => {
    pending ??= Promise.resolve().then(dispose);
    return pending;
  };
}

export interface SiglusSessionHooks {
  onError(error: unknown): void;
  onDone(): void;
  onDisposeError?(error: unknown): void;
}

/**
 * Runs one player session. `start` is invoked synchronously so a click handler's
 * activation reaches the browser audio unlock, and cleanup runs even if disposal fails.
 */
export async function runSiglusSession(
  start: () => Promise<void>,
  dispose: () => Promise<void>,
  hooks: SiglusSessionHooks,
): Promise<void> {
  try {
    await start();
  } catch (error) {
    if (!isAbortError(error)) hooks.onError(error);
  } finally {
    try {
      await dispose();
    } catch (error) {
      if (hooks.onDisposeError) hooks.onDisposeError(error);
      else console.error(error);
    } finally {
      hooks.onDone();
    }
  }
}

export let currentPlayer: SiglusPlayer | null = null;

export function bootSiglusRuntime(): void {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const play = el<HTMLButtonElement>('play');
  const surface = el('siglus-surface');
  const textMode = el<HTMLSelectElement>('text-mode');
  const fullscreen = el<HTMLButtonElement>('fullscreen');
  let fullscreenControls: ReturnType<typeof mountFullscreenControls> | undefined;
  const viewer = mountGameViewer('siglus');
  const traceEnabled = new URLSearchParams(location.search).has('siglus-trace');
  let cached: CachedInstallation | null = null;
  let game: SiglusGame | null = null;
  let player: SiglusPlayer | undefined;
  let activeDispose: (() => Promise<void>) | undefined;
  let busy = false;

  function report(message: string): void {
    el('status').textContent = message;
  }

  function showFatal(error: unknown): void {
    console.error(error);
    const fatal = el('fatal-error');
    fatal.textContent = error instanceof Error ? error.message : String(error);
    fatal.hidden = false;
    report(fatal.textContent);
  }

  function refresh(): void {
    setRuntimeState({busy, running: Boolean(player)});
    play.disabled = busy || !game || Boolean(player);
    controls.refresh();
  }

  async function load(selected: CachedInstallation): Promise<void> {
    const contents = siglusInstallationContents(selected);
    if (contents === undefined)
      throw new Error('Choose the folder containing the SiglusEngine installation.');
    const next = await openSiglusGame(
      contents.files,
      contents.appendDir ? {appendDir: contents.appendDir} : undefined,
    );
    cached = selected;
    game = next;
    el('game-title').textContent = next.title;
    el('prompt').textContent = 'Ready to play.';
  }

  function select(selection: InstallationSelection): Promise<void> {
    return load({
      files: selection.files.map(({path, file}) => ({
        path,
        source: new BlobSource(file),
        lastModifiedMs: file.lastModified,
      })),
      directories: selection.directories,
      metadata: {},
      attachments: {},
    });
  }

  const controls = mountInstallationControls({
    player: 'siglus',
    choose: el('choose'),
    input: el('files'),
    current: () => cached,
    busy: () => busy || Boolean(player),
    setBusy(value) {
      busy = value;
      refresh();
    },
    report,
    select,
    load,
    clear() {
      cached = null;
      game = null;
      el('game-title').textContent = 'SiglusEngine';
      el('prompt').textContent =
        'Choose your game folder or open game files saved in this browser.';
    },
  });

  textMode.onchange = () => player?.setTextMode(textMode.value === 'dom' ? 'dom' : 'native');
  fullscreen.disabled = true;

  function emit(tag: SiglusTag): void {
    surface.dispatchEvent(new CustomEvent('siglus-tag', {detail: tag}));
  }

  play.onclick = () => {
    if (!game || player || busy) return;
    const loadedGame = game;
    let active: SiglusPlayer | undefined;
    try {
      active = new SiglusPlayer(
        surface,
        loadedGame,
        {
          root: el('display'),
          changed: () => fullscreenControls?.refresh(),
          report,
        },
        traceEnabled ? emit : undefined,
      );
      // Native save/quick_save overwrite confirmation (MessageBoxW leaf
      // 0x61ab30, Pillar2 #58); the browser host substitutes window.confirm.
      active.saveOverwriteConfirm = () =>
        surface.ownerDocument.defaultView?.confirm('Overwrite the existing save data?') ?? true;
      // Native syscom load-family / return confirmations (MessageBoxW leaf
      // 0x61ab30: load 0x1476c, return_sel 0x147fc, return_menu 0x147e4).
      active.loadConfirm = () =>
        surface.ownerDocument.defaultView?.confirm('Load the selected save data?') ?? true;
      active.returnSelConfirm = () =>
        surface.ownerDocument.defaultView?.confirm('Return to the selection screen?') ?? true;
      active.returnMenuConfirm = () =>
        surface.ownerDocument.defaultView?.confirm('Return to the title screen?') ?? true;
      // Native global.message_box (MessageBoxW leaf 0x61aae0, Pillar2 #246).
      active.messageBox = new BrowserWindowsMessageBoxHost(el('display'), () =>
        el('siglus-surface').focus(),
      );
      // Native system.shell_open_web (92.5, ShellExecuteExW leaf 0x6c4900).
      active.shellExecuteHost = new BrowserWindowsProcessHost();
      active.setTextMode(textMode.value === 'dom' ? 'dom' : 'native');
      fullscreenControls = mountFullscreenControls(active.windowDisplay);
      fullscreen.disabled = false;
    } catch (error) {
      if (active) void active.dispose().catch(() => {});
      fullscreenControls?.destroy();
      fullscreenControls = undefined;
      fullscreen.disabled = true;
      showFatal(error);
      refresh();
      return;
    }
    const activePlayer = active;
    const dispose = disposeOnce(() => activePlayer.dispose());
    activeDispose = dispose;
    player = activePlayer;
    currentPlayer = activePlayer;
    el('welcome').hidden = true;
    const fatal = el('fatal-error');
    fatal.hidden = true;
    fatal.textContent = '';
    viewer.collapseOptions(true);
    rememberLastPlayed('siglus', loadedGame.title);
    report('Playing ' + loadedGame.title);
    refresh();
    void runSiglusSession(() => activePlayer.start(), dispose, {
      onError: showFatal,
      onDisposeError(error) {
        console.error(error);
      },
      onDone() {
        if (activeDispose === dispose) activeDispose = undefined;
        if (player !== activePlayer) return;
        player = undefined;
        currentPlayer = null;
        fullscreenControls?.destroy();
        fullscreenControls = undefined;
        fullscreen.disabled = true;
        el('welcome').hidden = false;
        refresh();
      },
    });
  };
  window.addEventListener('pagehide', (event) => {
    // A page entering the back/forward cache keeps its player alive.
    if (event.persisted) return;
    void activeDispose?.().catch((error) => console.error(error));
  });
  refresh();
}

if (typeof document !== 'undefined') bootSiglusRuntime();
