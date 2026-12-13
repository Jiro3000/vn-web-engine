import type {SaveFilesAdapter} from '../../player/save-files.js';
import {
  listArtemisSaves,
  readArtemisSave,
  writeArtemisSave,
  type ArtemisActiveGame,
} from '../../player/artemis-library.js';

const UNAVAILABLE = 'Open the game folder in the player to manage its saves.';

/** The save files of the Artemis game open in the player. */
export function artemisSaveFiles(game: ArtemisActiveGame | null): SaveFilesAdapter {
  // Callers normally check `unavailable` first; a direct call reports it instead of
  // dereferencing a missing game.
  const requireGame = (): ArtemisActiveGame => {
    if (!game) throw new Error(UNAVAILABLE);
    return game;
  };
  return {
    accept: '.dat',
    unavailable: game ? null : UNAVAILABLE,
    emptyLabel: 'No browser saves yet',
    async list() {
      return (await listArtemisSaves(requireGame())).map((name) => ({id: name, label: name}));
    },
    async read(id) {
      return {name: id, bytes: await readArtemisSave(requireGame(), id)};
    },
    async import(name, bytes) {
      await writeArtemisSave(requireGame(), name, bytes);
      return {id: name, message: `${name} imported.`};
    },
  };
}
