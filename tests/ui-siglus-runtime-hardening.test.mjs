// Pure-Node hardening tests for UI install detection, the player registry and
// the Siglus runtime lifecycle. No browser is launched and no game assets are
// read: installations are synthetic byte fixtures.
//
// The ui/*.ts modules are transpiled into a temporary mirror tree with `src/*`
// imports rewritten to the built dist files, matching the other UI suites.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {pathToFileURL} from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(import.meta.dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(REPO, 'tests', '.ui-siglus-runtime-'));
after(() => fs.rmSync(tmpRoot, {recursive: true, force: true}));

const transpiled = new Map();
function transpileUi(relTs) {
  const sourceAbs = path.join(REPO, relTs);
  if (transpiled.has(sourceAbs)) return transpiled.get(sourceAbs);
  const tmpAbs = path.join(tmpRoot, relTs.replace(/\.ts$/, '.js'));
  transpiled.set(sourceAbs, tmpAbs);
  const source = fs.readFileSync(sourceAbs, 'utf8');
  let code = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText;
  code = code.replace(/(from\s+|import\s+|import\s*\(\s*)['"]([^'"]+)['"]/g, (match, pre, spec) => {
    if (!spec.startsWith('.')) return match;
    const resolved = path.resolve(path.dirname(sourceAbs), spec);
    const srcPrefix = path.join(REPO, 'src') + path.sep;
    if (resolved.startsWith(srcPrefix)) {
      const distAbs = path.join(REPO, 'dist', path.relative(srcPrefix, resolved));
      let rel = path.relative(path.dirname(tmpAbs), distAbs).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}'${rel}'`;
    }
    const candidate = resolved.replace(/\.js$/, '.ts');
    if (candidate.startsWith(path.join(REPO, 'ui')) && fs.existsSync(candidate)) {
      const depTmp = transpileUi(path.relative(REPO, candidate));
      let rel = path.relative(path.dirname(tmpAbs), depTmp).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}'${rel}'`;
    }
    return match;
  });
  fs.mkdirSync(path.dirname(tmpAbs), {recursive: true});
  fs.writeFileSync(tmpAbs, code);
  return tmpAbs;
}
const importUi = (relTs) => import(pathToFileURL(transpileUi(relTs)).href);

class FakeStorage {
  constructor() {
    this.map = new Map();
    this.throwOnGet = false;
    this.throwOnSet = false;
  }
  getItem(key) {
    if (this.throwOnGet) throw new Error('storage denied');
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    if (this.throwOnSet) throw new Error('quota exceeded');
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}
const storage = new FakeStorage();
globalThis.localStorage = storage;

const registry = await importUi('ui/players/registry.ts');
const detect = await importUi('ui/players/detect.ts');
const siglus = await importUi('ui/runtimes/siglus.ts');
const saveFiles = await importUi('ui/player/save-files.ts');
const directoryStore = await import('../dist/platform/installation-directory-store.js');
const {SiglusPlayer} = await import('../dist/engines/siglus/player.js');
const {openSiglusGame} = await import('../dist/engines/siglus/player-bootstrap.js');
const {configXor} = await import('../dist/formats/siglus/tables.js');
const {xorCycle} = await import('../dist/formats/siglus/compression.js');

const bytesSource = (bytes) => ({
  size: bytes.byteLength,
  read: async (offset, length) => bytes.subarray(offset, offset + length),
});

/** Minimal Gameexe.dat container (xorCycle(configXor) LZ payload). */
function gameexeContainer(text) {
  const plain = Buffer.from(text, 'utf16le');
  const stream = [];
  for (let i = 0; i < plain.length; i += 8) stream.push(0xff, ...plain.subarray(i, i + 8));
  const lz = new Uint8Array(8 + stream.length);
  const view = new DataView(lz.buffer);
  view.setUint32(0, lz.length, true);
  view.setUint32(4, plain.length, true);
  lz.set(stream, 8);
  const container = new Uint8Array(8 + lz.length);
  container.set(lz, 8);
  xorCycle(container.subarray(8), configXor);
  return container;
}

function minimalScenePack() {
  const header = new Uint8Array(92);
  new DataView(header.buffer).setUint32(0, 92, true);
  return header;
}

function probeFile(path, bytes) {
  return {path, file: new File([bytes], path.split(/[\\/]/).at(-1) || 'file')};
}

function selection(pathsAndBytes) {
  return {
    files: pathsAndBytes.map(([p, bytes]) => probeFile(p, bytes)),
    directories: [],
    directory: true,
  };
}

const sceneBytes = minimalScenePack();
const gameexeBytes = gameexeContainer(
  '#GAMENAME="Runtime Test Game"\r\n#GAMEID="runtime-test"\r\n#SCREEN_SIZE=1280,720\r\n',
);
const selectBytes = new TextEncoder().encode('1ST_BEAT\tData Name\r\n');

// ------------------------------------------------------------ registry lookups
test('registry exposes unique ids, keys and routes and resolves every player', () => {
  assert.equal(registry.PLAYERS.length, 6);
  const ids = new Set();
  const keys = new Set();
  const routes = new Set();
  for (const entry of registry.PLAYERS) {
    assert.equal(registry.playerEntry(entry.id), entry);
    assert.ok(entry.title && entry.engine && entry.engineName && entry.initials);
    assert.ok(entry.installationFiles);
    assert.match(entry.route, /^\.\/[a-z-]+\.html$/);
    assert.equal(ids.has(entry.id), false, `duplicate player id ${entry.id}`);
    assert.equal(keys.has(entry.installationKey), false, `duplicate key ${entry.installationKey}`);
    assert.equal(routes.has(entry.route), false, `duplicate route ${entry.route}`);
    ids.add(entry.id);
    keys.add(entry.installationKey);
    routes.add(entry.route);
  }
  assert.equal(registry.playerEntry('chaos-head-noah').installationKey, 'chaos-head-noah-gog');
});

test('registry rejects unknown, empty and differently-cased player ids', () => {
  for (const id of ['', 'missing', 'SIGLUS', '__proto__', 'constructor']) {
    assert.throws(() => registry.playerEntry(id), new RegExp(`Unknown player ${id}`), id);
  }
});

// -------------------------------------------------------- selection-mode store
test('player selection mode defaults safely and normalizes stored values', () => {
  storage.map.clear();
  storage.throwOnGet = storage.throwOnSet = false;
  assert.equal(detect.playerSelectionMode(), 'auto');
  detect.setPlayerSelectionMode('manual');
  assert.equal(storage.map.get('vn-web-engine.player-selection'), 'manual');
  assert.equal(detect.playerSelectionMode(), 'manual');
  detect.setPlayerSelectionMode('unexpected');
  assert.equal(
    storage.map.get('vn-web-engine.player-selection'),
    'auto',
    'invalid values normalize to auto',
  );
  assert.equal(detect.playerSelectionMode(), 'auto');
  storage.map.set('vn-web-engine.player-selection', 'junk');
  assert.equal(detect.playerSelectionMode(), 'auto');
  storage.throwOnGet = true;
  assert.equal(detect.playerSelectionMode(), 'auto');
  storage.throwOnGet = false;
  storage.throwOnSet = true;
  assert.doesNotThrow(() => detect.setPlayerSelectionMode('manual'));
  storage.throwOnSet = false;
});

// -------------------------------------------------------------- installation detect
test('detectPlayers recognizes mixed-case nested Siglus markers with backslash paths', async () => {
  const found = await detect.detectPlayers(
    selection([
      ['\\Game\\SIGLUSENGINE.EXE', Uint8Array.of(0x4d, 0x5a)],
      ['\\Game\\Select.INI', selectBytes],
      ['\\Game\\1ST_BEAT\\Scene.PCK', sceneBytes],
      ['\\Game\\1ST_BEAT\\Gameexe.DAT', gameexeBytes],
    ]),
  );
  assert.deepEqual(
    found.map((entry) => entry.id),
    ['siglus'],
    'detection uses path markers, not the game display name',
  );
});

test('detectPlayers skips AppleDouble and host metadata before the probe limit', async () => {
  const files = [];
  for (let i = 0; i < 24; i++) {
    files.push([`Game/._Data${i}.arc`, Uint8Array.of(0, 5, 22, 7)]);
  }
  files.push(['Game/.DS_Store', Uint8Array.of(0, 0, 0, 1)]);
  files.push(['Game/Data.arc', new TextEncoder().encode('PackFile    ')]);
  const found = await detect.detectPlayers(selection(files));
  assert.deepEqual(
    found.map((entry) => entry.id),
    ['buriko'],
    'more than 16 metadata sidecars cannot exhaust the probe window',
  );
});

test('detectPlayers rejects missing markers and wrong archive signatures', async () => {
  assert.deepEqual(await detect.detectPlayers(selection([])), []);
  assert.deepEqual(
    await detect.detectPlayers(
      selection([
        ['Game/Scene.pck', sceneBytes],
        ['Game/gameexe.dat', gameexeBytes],
      ]),
    ),
    [],
    'a nested layout without the parent executable is not a Siglus installation',
  );
  assert.deepEqual(
    await detect.detectPlayers(
      selection([
        ['/SiglusEngine.exe', Uint8Array.of(0x4d, 0x5a)],
        ['/Scene.pck', new Uint8Array(92)],
        ['/gameexe.dat', gameexeBytes],
      ]),
    ),
    [],
    'scene.pck requires its 92-byte little-endian header signature',
  );
  assert.deepEqual(await detect.detectPlayers(selection([['Game/._Scene.pck', sceneBytes]])), []);
});

test('detectPlayers returns every matching engine in registry order without duplicates', async () => {
  const found = await detect.detectPlayers(
    selection([
      ['/Data/arc.pfs', new TextEncoder().encode('pf8')],
      ['/Data/Game.arc', new TextEncoder().encode('PackFile    ')],
      ['/Game/1st/scene.pck', sceneBytes],
      ['/Game/1st/gameexe.dat', gameexeBytes],
      ['/Game/SiglusEngine.exe', Uint8Array.of(0x4d, 0x5a)],
    ]),
  );
  assert.deepEqual(
    found.map((entry) => entry.id),
    ['siglus', 'buriko', 'artemis'],
  );
});

test('detectPlayers normalizes unrooted backslash paths for MAGES and YU-RIS', async () => {
  const found = await detect.detectPlayers(
    selection([
      ['Data\\script.cpk', new TextEncoder().encode('CPK ')],
      ['Data\\mes00.cpk', Uint8Array.of(1, 2, 3)],
      ['pac\\game.ypf', new TextEncoder().encode('YPF\0')],
    ]),
  );
  assert.deepEqual(
    found.map((entry) => entry.id),
    ['yuris', 'chaos-head-noah'],
  );
});

test('a throwing engine recognizer does not hide another engine installation', async () => {
  const original = registry.PLAYERS[0].recognize;
  registry.PLAYERS[0].recognize = async () => {
    throw new Error('probe exploded');
  };
  try {
    const found = await detect.detectPlayers(
      selection([['/Game/art.pfs', new TextEncoder().encode('pf8')]]),
    );
    assert.deepEqual(
      found.map((entry) => entry.id),
      ['artemis'],
    );
  } finally {
    registry.PLAYERS[0].recognize = original;
  }
});

// ------------------------------------------------------------- handoff and message
test('detectionMessage distinguishes none, single handoff and multiple matches', () => {
  const siglusEntry = registry.playerEntry('siglus');
  const burikoEntry = registry.playerEntry('buriko');
  assert.equal(detect.detectionMessage([]), 'No supported engine was recognized in this folder.');
  assert.equal(
    detect.detectionMessage([siglusEntry]),
    'This folder belongs to the SiglusEngine player. Open it and choose the folder there.',
  );
  assert.equal(detect.detectionMessage([siglusEntry], true), 'Opening the SiglusEngine player…');
  assert.equal(
    detect.detectionMessage([siglusEntry, burikoEntry]),
    'This folder matches SiglusEngine or BGI / Ethornell. Choose a player.',
  );
});

test('openInPlayer refuses missing handles and storage failures without navigating', async () => {
  const previousWindow = globalThis.window;
  const previousIndexedDB = globalThis.indexedDB;
  const previousSet = directoryStore.BrowserInstallationDirectoryStore.prototype.set;
  const assigned = [];
  globalThis.window = {
    location: {
      href: 'https://example.test/players/siglus.html',
      assign(url) {
        assigned.push(String(url));
      },
    },
  };
  try {
    const entry = registry.playerEntry('buriko');
    assert.equal(
      await detect.openInPlayer(entry, {files: [], directories: [], directory: true}),
      false,
      'no directory handle means no handoff',
    );
    globalThis.indexedDB = {open() {}};
    directoryStore.BrowserInstallationDirectoryStore.prototype.set = async () => {
      throw new Error('quota exceeded');
    };
    assert.equal(
      await detect.openInPlayer(entry, {
        files: [],
        directories: [],
        directory: true,
        directoryHandle: {kind: 'directory'},
      }),
      false,
      'storage failure falls back to asking the user to open the player',
    );
    assert.deepEqual(assigned, []);

    directoryStore.BrowserInstallationDirectoryStore.prototype.set = async (key) => {
      assigned.push(`stored:${key}`);
    };
    assert.equal(
      await detect.openInPlayer(entry, {
        files: [],
        directories: [],
        directory: true,
        directoryHandle: {kind: 'directory'},
      }),
      true,
    );
    assert.deepEqual(assigned, ['stored:buriko', 'https://example.test/players/buriko.html']);
  } finally {
    globalThis.window = previousWindow;
    if (previousWindow === undefined) delete globalThis.window;
    globalThis.indexedDB = previousIndexedDB;
    if (previousIndexedDB === undefined) delete globalThis.indexedDB;
    directoryStore.BrowserInstallationDirectoryStore.prototype.set = previousSet;
  }
});

test('openInPlayer reports no handoff when navigation cannot be started', async () => {
  const previousWindow = globalThis.window;
  const previousIndexedDB = globalThis.indexedDB;
  const previousSet = directoryStore.BrowserInstallationDirectoryStore.prototype.set;
  globalThis.indexedDB = {open() {}};
  directoryStore.BrowserInstallationDirectoryStore.prototype.set = async () => {};
  globalThis.window = {
    location: {
      href: 'https://example.test/players/siglus.html',
      assign() {
        throw new Error('navigation denied');
      },
    },
  };
  try {
    const entry = registry.playerEntry('buriko');
    assert.equal(
      await detect.openInPlayer(entry, {
        files: [],
        directories: [],
        directory: true,
        directoryHandle: {kind: 'directory'},
      }),
      false,
    );
  } finally {
    globalThis.window = previousWindow;
    if (previousWindow === undefined) delete globalThis.window;
    globalThis.indexedDB = previousIndexedDB;
    if (previousIndexedDB === undefined) delete globalThis.indexedDB;
    directoryStore.BrowserInstallationDirectoryStore.prototype.set = previousSet;
  }
});

// ------------------------------------------------------- Siglus installation tree
test('siglusInstallationContents maps nested mixed-case files and recovers appendDir casing', async () => {
  const contents = siglus.siglusInstallationContents({
    files: [
      {path: '\\Game\\SIGLUSENGINE.EXE', source: bytesSource(Uint8Array.of(0x4d, 0x5a))},
      {path: '\\Game\\Select.INI', source: bytesSource(selectBytes)},
      {path: '\\Game\\1ST_BEAT\\Scene.PCK', source: bytesSource(sceneBytes)},
      {path: '\\Game\\1ST_BEAT\\Gameexe.DAT', source: bytesSource(gameexeBytes)},
      {path: '\\Game\\1ST_BEAT\\Extra.Bin', source: bytesSource(Uint8Array.of(7))},
      {path: '\\Game\\1ST_BEAT\\._Scene.pck', source: bytesSource(Uint8Array.of(0, 5, 22, 7))},
      {path: '\\Game\\1ST_BEAT\\.DS_Store', source: bytesSource(Uint8Array.of(1))},
      {path: '\\Other\\escape.bin', source: bytesSource(Uint8Array.of(9))},
    ],
  });
  assert.ok(contents);
  assert.equal(contents.appendDir, '1ST_BEAT');
  assert.deepEqual([...contents.files.keys()].sort(), [
    'extra.bin',
    'gameexe.dat',
    'scene.pck',
    'select.ini',
    'siglusengine.exe',
  ]);
  const game = await openSiglusGame(
    contents.files,
    contents.appendDir ? {appendDir: contents.appendDir} : undefined,
  );
  assert.equal(game.title, 'Runtime Test Game');
  assert.equal(game.appendDir, '1ST_BEAT');
  assert.equal(game.appendName, 'Data Name');
});

test('siglusInstallationContents keeps root layouts flat and excludes metadata', () => {
  const contents = siglus.siglusInstallationContents({
    files: [
      {path: '/Scene.PCK', source: bytesSource(sceneBytes)},
      {path: '/Gameexe.DAT', source: bytesSource(gameexeBytes)},
      {path: '/SiglusEngine.EXE', source: bytesSource(Uint8Array.of(1))},
      {path: '/Select.INI', source: bytesSource(selectBytes)},
      {path: '/Sub/Asset.bin', source: bytesSource(Uint8Array.of(2))},
      {path: '/._Scene.PCK', source: bytesSource(Uint8Array.of(3))},
    ],
  });
  assert.ok(contents);
  assert.equal(contents.appendDir, '');
  assert.deepEqual([...contents.files.keys()].sort(), [
    'gameexe.dat',
    'scene.pck',
    'select.ini',
    'siglusengine.exe',
    'sub/asset.bin',
  ]);
});

test('siglusInstallationContents rejects missing scene, gameexe and executable markers', () => {
  const exe = bytesSource(Uint8Array.of(0x4d, 0x5a));
  assert.equal(siglus.siglusInstallationContents({files: []}), undefined);
  assert.equal(
    siglus.siglusInstallationContents({
      files: [
        {path: '/Scene.pck', source: bytesSource(sceneBytes)},
        {path: '/SiglusEngine.exe', source: exe},
      ],
    }),
    undefined,
    'gameexe.dat is required',
  );
  assert.equal(
    siglus.siglusInstallationContents({
      files: [
        {path: '/Scene.pck', source: bytesSource(sceneBytes)},
        {path: '/gameexe.dat', source: bytesSource(gameexeBytes)},
      ],
    }),
    undefined,
    'an executable marker is required',
  );
  assert.equal(
    siglus.siglusInstallationContents({
      files: [
        {path: '/Game/Data/Scene.pck', source: bytesSource(sceneBytes)},
        {path: '/Game/Data/gameexe.dat', source: bytesSource(gameexeBytes)},
      ],
    }),
    undefined,
    'a nested layout without a parent executable is rejected',
  );
});

// --------------------------------------------------------------- runtime lifecycle
test('runSiglusSession starts synchronously, disposes and finishes in order', async () => {
  const calls = [];
  let started = false;
  const promise = siglus.runSiglusSession(
    () => {
      started = true;
      calls.push('start');
      return Promise.resolve();
    },
    async () => {
      calls.push('dispose');
    },
    {
      onError: () => calls.push('error'),
      onDone: () => calls.push('done'),
    },
  );
  assert.equal(started, true, 'start runs during the click gesture for audio unlock');
  await promise;
  assert.deepEqual(calls, ['start', 'dispose', 'done']);
});

test('runSiglusSession reports real errors, suppresses aborts and always cleans up', async () => {
  for (const [error, expectError] of [
    [new Error('boot failed'), true],
    [new DOMException('cancelled', 'AbortError'), false],
    [{name: 'AbortError'}, false],
  ]) {
    const calls = [];
    await siglus.runSiglusSession(
      async () => {
        calls.push('start');
        throw error;
      },
      async () => {
        calls.push('dispose');
      },
      {
        onError: (value) => calls.push(['error', value]),
        onDone: () => calls.push('done'),
      },
    );
    if (expectError) assert.deepEqual(calls, ['start', ['error', error], 'dispose', 'done']);
    else assert.deepEqual(calls, ['start', 'dispose', 'done']);
  }
});

test('runSiglusSession still finishes cleanup when dispose rejects', async () => {
  const calls = [];
  await siglus.runSiglusSession(
    async () => {
      calls.push('start');
      throw new Error('start failed');
    },
    async () => {
      calls.push('dispose');
      throw new Error('dispose failed');
    },
    {
      onError: (error) => calls.push(`error:${error.message}`),
      onDisposeError: (error) => calls.push(`disposeError:${error.message}`),
      onDone: () => calls.push('done'),
    },
  );
  assert.deepEqual(calls, [
    'start',
    'error:start failed',
    'dispose',
    'disposeError:dispose failed',
    'done',
  ]);
});

test('disposeOnce shares one disposal call and preserves its rejection', async () => {
  let calls = 0;
  const dispose = siglus.disposeOnce(async () => {
    calls++;
  });
  const first = dispose();
  const second = dispose();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(calls, 1);

  let failingCalls = 0;
  const failure = new Error('dispose failed');
  const failing = siglus.disposeOnce(async () => {
    failingCalls++;
    throw failure;
  });
  const a = failing();
  const b = failing();
  assert.equal(a, b);
  await assert.rejects(a, (error) => error === failure);
  await assert.rejects(b, (error) => error === failure);
  assert.equal(failingCalls, 1);
});

test('isAbortError recognizes DOMException, named errors and ignores other values', () => {
  assert.equal(siglus.isAbortError(new DOMException('stop', 'AbortError')), true);
  assert.equal(siglus.isAbortError(Object.assign(new Error('stop'), {name: 'AbortError'})), true);
  assert.equal(siglus.isAbortError({name: 'AbortError'}), true);
  assert.equal(siglus.isAbortError(new Error('stop')), false);
  assert.equal(siglus.isAbortError(null), false);
  assert.equal(siglus.isAbortError(undefined), false);
  assert.equal(siglus.isAbortError('AbortError'), false);
});

test('SiglusPlayer.start resumes audio synchronously and honors cancellation', async () => {
  const controller = new AbortController();
  let resumed = 0;
  const player = {
    controller,
    audio: {
      resume() {
        resumed++;
        controller.abort();
        return Promise.resolve();
      },
    },
    openSaveStore: async () => {},
    display: {prepare: async () => {}},
  };
  const pending = SiglusPlayer.prototype.start.call(player);
  assert.equal(resumed, 1, 'audio resume is invoked while the click activation is live');
  await assert.rejects(pending, (error) => error?.name === 'AbortError');
});

test('SiglusPlayer.dispose is idempotent and clears runtime state only once', async () => {
  let flushed = 0;
  let persisted = 0;
  let cancelled = 0;
  let audioDisposed = 0;
  let moviesClosed = 0;
  let savesClosed = 0;
  let displayDisposed = 0;
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    controller: new AbortController(),
    pcmEvents: new Map([[1, {cancel: () => cancelled++}]]),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    movies: {close: () => moviesClosed++},
    saveStore: {close: () => savesClosed++},
    display: {dispose: () => displayDisposed++},
    root: {dataset: {phase: 'x', bgm: 'y', audioState: 'z', keep: 'yes'}},
    audio: {dispose: async () => audioDisposed++},
    flushReadFlags: () => flushed++,
    persistPlayTime: () => persisted++,
  });
  await player.dispose();
  await player.dispose();
  assert.deepEqual(
    {
      flushed,
      persisted,
      cancelled,
      audioDisposed,
      moviesClosed,
      savesClosed,
      displayDisposed,
    },
    {
      flushed: 1,
      persisted: 1,
      cancelled: 1,
      audioDisposed: 1,
      moviesClosed: 1,
      savesClosed: 1,
      displayDisposed: 1,
    },
  );
  assert.deepEqual(player.root.dataset, {keep: 'yes'});
});

// ----------------------------------------------------------- save import validation
test('save import validation rejects empty, non-byte and oversized data', () => {
  assert.equal(saveFiles.SAVE_IMPORT_MAX_BYTES, 64 * 1024 * 1024);
  assert.equal(saveFiles.saveImportIssue(new Uint8Array([1])), null);
  assert.equal(saveFiles.saveImportIssue(new Uint8Array(saveFiles.SAVE_IMPORT_MAX_BYTES)), null);
  assert.match(saveFiles.saveImportIssue(new Uint8Array(0)), /empty/i);
  assert.match(saveFiles.saveImportIssue({length: 4}), /empty/i);
  assert.match(
    saveFiles.saveImportIssue(new Uint8Array(saveFiles.SAVE_IMPORT_MAX_BYTES + 1)),
    /64 MiB/,
  );
  assert.doesNotThrow(() => saveFiles.assertSaveImportBytes(new Uint8Array([1])));
  assert.throws(() => saveFiles.assertSaveImportBytes(new Uint8Array(0)), /empty/i);
  assert.throws(
    () => saveFiles.assertSaveImportBytes(new Uint8Array(saveFiles.SAVE_IMPORT_MAX_BYTES + 1)),
    /64 MiB/,
  );
});

test('save entries sanitize corrupt records and selection never dangles', () => {
  const entries = saveFiles.sanitizeSaveEntries([
    {id: 'a', label: 'A'},
    null,
    {id: '', label: 'empty'},
    {id: 'a', label: 'duplicate'},
    {id: 'b', label: '   '},
    {id: 5, label: 'numeric'},
  ]);
  assert.deepEqual(entries, [
    {id: 'a', label: 'A'},
    {id: 'b', label: 'b'},
  ]);
  assert.deepEqual(saveFiles.sanitizeSaveEntries(null), []);
  assert.equal(saveFiles.resolveSaveSelection(entries, 'a', 'b'), 'b');
  assert.equal(saveFiles.resolveSaveSelection(entries, 'a', 'missing'), 'a');
  assert.equal(saveFiles.resolveSaveSelection(entries, 'missing', 'missing'), 'a');
  assert.equal(saveFiles.resolveSaveSelection([], 'a', 'b'), '');
});
