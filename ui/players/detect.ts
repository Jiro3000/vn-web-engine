import {BlobSource} from '../../src/core/source.js';
import type {InstallationProbeFile} from '../../src/platform/installation-detection.js';
import {BrowserInstallationDirectoryStore} from '../../src/platform/installation-directory-store.js';
import {isInstallationMetadata} from '../../src/platform/installation-path.js';
import type {InstallationSelection} from '../../src/platform/installation-picker.js';
import {PLAYERS, type PlayerEntry} from './registry.js';

const MODE_KEY = 'vn-web-engine.player-selection';

/** `auto` opens a chosen folder in the player of its engine; `manual` keeps the open player. */
export type PlayerSelectionMode = 'auto' | 'manual';

export function playerSelectionMode(): PlayerSelectionMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'manual' ? 'manual' : 'auto';
  } catch {
    return 'auto';
  }
}

export function setPlayerSelectionMode(mode: PlayerSelectionMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode === 'manual' ? 'manual' : 'auto');
  } catch {
    // The mode then lasts for this page only.
  }
}

/**
 * Engine probes see forward-slashed, rooted paths without host metadata sidecars.
 * Normalizing here keeps mixed-case, nested and backslash selections detectable.
 */
export function detectionFiles(selection: InstallationSelection): InstallationProbeFile[] {
  const files: InstallationProbeFile[] = [];
  for (const {path, file} of selection.files) {
    const slashed = path.replaceAll('\\', '/');
    if (!slashed || slashed === '/') continue;
    const normalized = slashed.startsWith('/') ? slashed : '/' + slashed;
    if (isInstallationMetadata(normalized)) continue;
    files.push({path: normalized, source: new BlobSource(file)});
  }
  return files;
}

/** The players whose engine markers the selected folder carries. */
export async function detectPlayers(selection: InstallationSelection): Promise<PlayerEntry[]> {
  const files = detectionFiles(selection);
  if (!files.length) return [];
  const found: PlayerEntry[] = [];
  for (const entry of PLAYERS) {
    try {
      if (await entry.recognize(files)) found.push(entry);
    } catch {
      // A broken or unsupported engine probe must not hide another engine's markers.
    }
  }
  return found;
}

/**
 * Opens the selection in another player: its folder becomes that player's remembered folder,
 * which the player reopens on load. Selections without a folder handle cannot be passed on.
 */
export async function openInPlayer(
  entry: PlayerEntry,
  selection: InstallationSelection,
): Promise<boolean> {
  const handle = selection.directoryHandle;
  if (!handle) return false;
  const directories = new BrowserInstallationDirectoryStore();
  if (!directories.available()) return false;
  try {
    await directories.set(entry.installationKey, handle);
  } catch {
    return false;
  }
  try {
    window.location.assign(new URL(entry.route, window.location.href));
  } catch {
    return false;
  }
  return true;
}

/** Why a selection could not be opened in its player automatically. */
export function detectionMessage(found: readonly PlayerEntry[], handedOff = false): string {
  if (!found.length) return 'No supported engine was recognized in this folder.';
  const names = found.map((entry) => entry.title).join(' or ');
  if (found.length > 1) return `This folder matches ${names}. Choose a player.`;
  return handedOff
    ? `Opening the ${names} player…`
    : `This folder belongs to the ${names} player. Open it and choose the folder there.`;
}
