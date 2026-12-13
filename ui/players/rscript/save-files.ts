import type {SaveFilesAdapter} from '../../player/save-files.js';
import {
  listRScriptSaves,
  readRScriptSave,
  writeRScriptSave,
  type RScriptActiveGame,
} from '../../player/rscript-library.js';

const UNAVAILABLE = 'Open the game folder in the player to manage its saves.';

/** The system save, slots and slot thumbnails of the RScript title open in the player. */
export function rscriptSaveFiles(game: RScriptActiveGame | null): SaveFilesAdapter {
  // Callers normally check `unavailable` first; a direct call reports it instead of
  // dereferencing a missing game.
  const requireGame = (): RScriptActiveGame => {
    if (!game) throw new Error(UNAVAILABLE);
    return game;
  };
  return {
    accept: '.dat,.wcg',
    unavailable: game ? null : UNAVAILABLE,
    emptyLabel: 'No browser saves yet',
    async list() {
      return (await listRScriptSaves(requireGame())).map((name) => ({id: name, label: name}));
    },
    async read(id) {
      return {name: id, bytes: await readRScriptSave(requireGame(), id)};
    },
    async import(name, bytes) {
      await writeRScriptSave(requireGame(), name, bytes);
      return {id: name.toUpperCase(), message: `${name} imported.`};
    },
  };
}
