import {writable} from 'svelte/store';
import type {RecordStore} from '../../src/platform/store.js';
import {assertSaveImportBytes, type SaveFilesAdapter} from '../player/save-files.js';
export const yurisSaveAdapter = writable<SaveFilesAdapter>(adapter(null));
function adapter(store: RecordStore | null): SaveFilesAdapter {
  const unavailable = store ? null : 'Open a game folder to manage saves.';
  // Callers normally check `unavailable` first; a direct call reports it instead of
  // dereferencing a missing store.
  const requireStore = (): RecordStore => {
    if (!store) throw new Error(unavailable!);
    return store;
  };
  return {
    accept: '.dat,.sav',
    unavailable,
    emptyLabel: 'No browser saves yet',
    async list() {
      return [...(await requireStore().snapshot())]
        .filter(
          ([id, bytes]) =>
            id.startsWith('file:') &&
            id.length > 6 &&
            bytes instanceof Uint8Array &&
            bytes.length > 0,
        )
        .map(([id]) => ({id, label: id.slice(6)}));
    },
    async read(id) {
      const validId = typeof id === 'string' && id.startsWith('file:') && id.length > 6;
      const bytes = validId ? (await requireStore().snapshot()).get(id) : undefined;
      if (!(bytes instanceof Uint8Array) || bytes.length === 0)
        throw new Error('Save file not found');
      const slash = id.lastIndexOf('/');
      return {name: slash >= 0 ? id.slice(slash + 1) : id.slice(5), bytes};
    },
    async import(name, bytes) {
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..')
        throw new Error('Invalid save name');
      assertSaveImportBytes(bytes);
      const id = 'file:/' + name.toLowerCase();
      await requireStore().update((r) => {
        r.set(id, bytes.slice());
      });
      return {id, message: `${name} imported.`};
    },
  };
}
export function setYurisSaveStore(store: RecordStore | null): void {
  yurisSaveAdapter.set(adapter(store));
}
