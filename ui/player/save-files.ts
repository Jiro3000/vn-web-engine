export interface SaveFileEntry {
  readonly id: string;
  readonly label: string;
}

/**
 * The save files of one game as the save file controls manage them. Each player supplies
 * one for the game that is open or chosen.
 */
export interface SaveFilesAdapter {
  /** File types the import picker offers. */
  readonly accept: string;
  /** Why no files can be managed yet, or null when they can. */
  readonly unavailable: string | null;
  /** Whether the list can be empty; fixed file sets always list every file. */
  readonly emptyLabel: string | null;
  list(): Promise<readonly SaveFileEntry[]>;
  read(id: string): Promise<{name: string; bytes: Uint8Array}>;
  /** Stores an imported file; `selected` is the entry chosen in the list. */
  import(
    name: string,
    bytes: Uint8Array,
    selected: string | null,
  ): Promise<{id: string | null; message: string}>;
}

/** Largest save file accepted from the import picker or through an adapter. */
export const SAVE_IMPORT_MAX_BYTES = 64 * 1024 * 1024;

/** Why `bytes` cannot be imported as a save file, or null when it can. */
export function saveImportIssue(bytes: Uint8Array): string | null {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)
    return 'The selected file is empty.';
  if (bytes.byteLength > SAVE_IMPORT_MAX_BYTES) return 'Import exceeds 64 MiB.';
  return null;
}

export function assertSaveImportBytes(bytes: Uint8Array): void {
  const issue = saveImportIssue(bytes);
  if (issue !== null) throw new Error(issue);
}

/**
 * Drops malformed, empty-id and duplicate entries from an adapter's list and gives
 * unlabelled entries their id, so a corrupt store record cannot create an unnamed,
 * unselectable or duplicate option.
 */
export function sanitizeSaveEntries(entries: readonly SaveFileEntry[]): SaveFileEntry[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const clean: SaveFileEntry[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue;
    const {id, label} = entry as Partial<SaveFileEntry>;
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    clean.push({
      id,
      label: typeof label === 'string' && label.trim().length > 0 ? label : id,
    });
  }
  return clean;
}

/**
 * The selection after a list refresh: a valid preferred entry (for example the id
 * returned by an import), otherwise the current entry if still present, otherwise the
 * first entry, or '' for an empty list. A preferred id missing from the list never
 * leaves a dangling selection.
 */
export function resolveSaveSelection(
  entries: readonly SaveFileEntry[],
  current: string,
  preferred: string | null | undefined = null,
): string {
  if (preferred && entries.some((entry) => entry.id === preferred)) return preferred;
  if (current && entries.some((entry) => entry.id === current)) return current;
  return entries[0]?.id ?? '';
}
