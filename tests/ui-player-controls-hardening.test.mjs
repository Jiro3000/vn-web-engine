// Pure-Node hardening tests for the save-file and DOM text style UI controls:
// corrupt/empty save entries, import validation, selection state, DOM style
// persistence and stored reader-font handling.
//
// Like tests/ui-player-controls.test.mjs, ui/*.ts modules are transpiled into a
// temporary mirror tree and their src/* imports rewritten to the built dist files.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {pathToFileURL} from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(import.meta.dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(REPO, 'tests', '.ui-player-controls-hardening-'));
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

const saveFiles = await importUi('ui/player/save-files.ts');
const yurisSaves = await importUi('ui/runtimes/yuris-saves.ts');
const artemisSaveFilesMod = await importUi('ui/players/artemis/save-files.ts');
const artemisLibrary = await importUi('ui/player/artemis-library.ts');
const rscriptSaveFilesMod = await importUi('ui/players/rscript/save-files.ts');
const rscriptLibrary = await importUi('ui/player/rscript-library.ts');
const domSettings = await importUi('ui/player/dom-text-style-settings.ts');
const domStyle = await import(pathToFileURL(path.join(REPO, 'dist/text/dom-text-style.js')).href);

function fakeRecordStore(initial = new Map()) {
  const records = new Map(initial);
  return {
    records,
    async snapshot() {
      return new Map(records);
    },
    async update(fn) {
      const draft = new Map(records);
      await fn(draft);
      records.clear();
      for (const [key, value] of draft) records.set(key, value);
    },
  };
}
function currentYurisAdapter() {
  let adapter;
  const unsubscribe = yurisSaves.yurisSaveAdapter.subscribe((value) => (adapter = value));
  unsubscribe();
  return adapter;
}

const oversizedSave = new Uint8Array(saveFiles.SAVE_IMPORT_MAX_BYTES + 1);

test('sanitizeSaveEntries drops corrupt records and repairs empty labels', () => {
  const entries = saveFiles.sanitizeSaveEntries([
    {id: 'a', label: 'A'},
    null,
    'junk',
    {id: '', label: 'empty id'},
    {id: 'a', label: 'duplicate'},
    {id: 'b', label: '   '},
    {id: 'c'},
    {id: 4, label: 'numeric id'},
  ]);
  assert.deepEqual(entries, [
    {id: 'a', label: 'A'},
    {id: 'b', label: 'b'},
    {id: 'c', label: 'c'},
  ]);
  assert.deepEqual(saveFiles.sanitizeSaveEntries(null), []);
  assert.deepEqual(saveFiles.sanitizeSaveEntries(undefined), []);
  assert.deepEqual(saveFiles.sanitizeSaveEntries({}), []);
});

test('resolveSaveSelection never leaves a dangling selection after refresh', () => {
  const entries = [
    {id: 'a', label: 'A'},
    {id: 'b', label: 'B'},
  ];
  assert.equal(saveFiles.resolveSaveSelection(entries, 'a', 'b'), 'b');
  assert.equal(
    saveFiles.resolveSaveSelection(entries, 'a', 'missing'),
    'a',
    'a preferred id absent from the list keeps the current valid entry',
  );
  assert.equal(saveFiles.resolveSaveSelection(entries, 'missing', 'missing'), 'a');
  assert.equal(saveFiles.resolveSaveSelection(entries, 'b', null), 'b');
  assert.equal(saveFiles.resolveSaveSelection(entries, '', ''), 'a');
  assert.equal(saveFiles.resolveSaveSelection([], 'a', 'b'), '');
});

test('save import validation rejects empty, non-byte and oversized data at the boundary', () => {
  assert.equal(saveFiles.SAVE_IMPORT_MAX_BYTES, 64 * 1024 * 1024);
  assert.equal(saveFiles.saveImportIssue(new Uint8Array([1])), null);
  assert.equal(
    saveFiles.saveImportIssue(new Uint8Array(saveFiles.SAVE_IMPORT_MAX_BYTES)),
    null,
    'exactly 64 MiB is accepted',
  );
  assert.match(saveFiles.saveImportIssue(new Uint8Array(0)), /empty/i);
  assert.match(saveFiles.saveImportIssue({length: 1}), /empty/i);
  assert.match(saveFiles.saveImportIssue(oversizedSave), /64 MiB/);
  assert.throws(() => saveFiles.assertSaveImportBytes(new Uint8Array(0)), /empty/i);
  assert.throws(() => saveFiles.assertSaveImportBytes(oversizedSave), /64 MiB/);
  assert.doesNotThrow(() => saveFiles.assertSaveImportBytes(new Uint8Array([1])));
});

test('yuris adapter ignores empty/corrupt/foreign records and rejects unreadable ids', async () => {
  const store = fakeRecordStore(
    new Map([
      ['file:/good.dat', new Uint8Array([1])],
      ['file:/empty.dat', new Uint8Array(0)],
      ['file:', new Uint8Array([2])],
      ['other:key', new Uint8Array([3])],
      ['file:/corrupt.dat', 'not bytes'],
    ]),
  );
  yurisSaves.setYurisSaveStore(store);
  try {
    const adapter = currentYurisAdapter();
    assert.deepEqual(await adapter.list(), [{id: 'file:/good.dat', label: 'good.dat'}]);
    for (const id of ['file:/empty.dat', 'file:', 'other:key', 'file:/missing.dat']) {
      await assert.rejects(adapter.read(id), {message: 'Save file not found'}, id);
    }
    const read = await adapter.read('file:/good.dat');
    assert.equal(read.name, 'good.dat');
    assert.deepEqual([...read.bytes], [1]);
  } finally {
    yurisSaves.setYurisSaveStore(null);
  }
});

test('yuris adapter rejects empty/oversized imports without storing anything', async () => {
  const store = fakeRecordStore();
  yurisSaves.setYurisSaveStore(store);
  try {
    const adapter = currentYurisAdapter();
    await assert.rejects(adapter.import('empty.dat', new Uint8Array(0)), {
      message: 'The selected file is empty.',
    });
    await assert.rejects(adapter.import('huge.dat', oversizedSave), {
      message: 'Import exceeds 64 MiB.',
    });
    await assert.rejects(adapter.import('bad.dat', {slice: () => new Uint8Array([1])}), {
      message: 'The selected file is empty.',
    });
    assert.equal(store.records.size, 0);
    const bytes = new Uint8Array([9, 8]);
    const result = await adapter.import('OK.DAT', bytes);
    bytes[0] = 0;
    assert.deepEqual(result, {id: 'file:/ok.dat', message: 'OK.DAT imported.'});
    assert.deepEqual([...store.records.get('file:/ok.dat')], [9, 8]);
  } finally {
    yurisSaves.setYurisSaveStore(null);
  }
});

test('artemis and rscript save writes validate names and bytes before storage access', async () => {
  const artemisAdapter = artemisSaveFilesMod.artemisSaveFiles({
    title: 'T',
    namespace: ['artemis', 'hardening-test'],
  });
  await assert.rejects(artemisAdapter.import('save.dat', new Uint8Array(0)), {
    message: 'The selected file is empty.',
  });
  await assert.rejects(artemisAdapter.import('save.dat', oversizedSave), {
    message: 'Import exceeds 64 MiB.',
  });
  await assert.rejects(artemisAdapter.import('../escape.dat', new Uint8Array([1])), {
    message: 'Choose a save file from the game save folder.',
  });
  const artemisGame = {title: 'T', namespace: ['artemis', 'hardening-test']};
  await assert.rejects(
    artemisLibrary.writeArtemisSave(artemisGame, 'save.dat', new Uint8Array(0)),
    {
      message: 'The selected file is empty.',
    },
  );

  const rscriptAdapter = rscriptSaveFilesMod.rscriptSaveFiles({
    title: 'T',
    savePrefix: 'SYS',
    namespace: ['rscript', 'hardening-test'],
  });
  await assert.rejects(rscriptAdapter.import('SYS.DAT', new Uint8Array(0)), {
    message: 'The selected file is empty.',
  });
  await assert.rejects(rscriptAdapter.import('SYS.DAT', oversizedSave), {
    message: 'Import exceeds 64 MiB.',
  });
  await assert.rejects(rscriptAdapter.import('OTHER.DAT', new Uint8Array([1])), /Choose SYS\.dat/);
  const rscriptGame = {title: 'T', savePrefix: 'SYS', namespace: ['rscript', 'hardening-test']};
  await assert.rejects(rscriptLibrary.writeRScriptSave(rscriptGame, 'SYS.DAT', new Uint8Array(0)), {
    message: 'The selected file is empty.',
  });
});

test('parseStoredDomTextStyle rejects corrupt JSON and normalizes valid styles', () => {
  assert.equal(domSettings.parseStoredDomTextStyle(null), null);
  assert.equal(domSettings.parseStoredDomTextStyle('{not json'), null);
  const parsed = domSettings.parseStoredDomTextStyle(
    JSON.stringify({
      enabled: true,
      family: '  "A"  ',
      scale: 99,
      weight: 0,
      effects: false,
      layout: 'natural',
      css: 'color: red',
    }),
  );
  assert.deepEqual(parsed, {
    enabled: true,
    family: '"A"',
    scale: 3,
    weight: 1,
    effects: false,
    layout: 'natural',
    css: 'color: red',
  });
  assert.deepEqual(domSettings.parseStoredDomTextStyle('null'), domStyle.defaultDomTextStyle);
  assert.deepEqual(domSettings.parseStoredDomTextStyle('"junk"'), domStyle.defaultDomTextStyle);
  const junkFields = domSettings.parseStoredDomTextStyle(
    JSON.stringify({scale: '2', weight: '700', layout: 'FIT', enabled: 1, css: 5}),
  );
  assert.deepEqual(junkFields, domStyle.defaultDomTextStyle);
  assert.deepEqual(
    domSettings.parseStoredDomTextStyle(domSettings.serializeDomTextStyle(parsed)),
    parsed,
  );
});

test('storedFontRecord skips corrupt values and picks the first usable font', () => {
  const records = new Map([
    ['', new Uint8Array([1])],
    ['bad', 'not bytes'],
    ['empty', new Uint8Array(0)],
    ['good', new Uint8Array([2, 3])],
    ['later', new Uint8Array([4])],
  ]);
  const found = domSettings.storedFontRecord(records);
  assert.equal(found.name, 'good');
  assert.deepEqual([...found.bytes], [2, 3]);
  assert.equal(domSettings.storedFontRecord(new Map()), null);
  assert.equal(domSettings.storedFontRecord(new Map([['zero', new Uint8Array(0)]])), null);
});

test('font file and weight helpers reject empty/oversized fonts and surface custom weights', () => {
  assert.equal(domSettings.fontFileProblem('a.ttf', 12), null);
  assert.match(domSettings.fontFileProblem('a.ttf', 0), /empty/i);
  assert.match(domSettings.fontFileProblem('a.ttf', Number.NaN), /empty/i);
  assert.match(domSettings.fontFileProblem('a.ttf', domSettings.domTextFontMaxBytes + 1), /64 MiB/);
  assert.equal(domSettings.fontFileProblem('a.ttf', domSettings.domTextFontMaxBytes), null);
  assert.equal(domSettings.customWeightOption(null), null);
  assert.equal(domSettings.customWeightOption(400), null);
  assert.equal(domSettings.customWeightOption(600), 600);
});

test('SaveFiles component clears stale adapter state and validates imports', () => {
  const source = fs.readFileSync(path.join(REPO, 'ui/player/SaveFiles.svelte'), 'utf8');
  assert.match(source, /entries = \[\];\s*selection = '';\s*message = '';/);
  assert.match(source, /sanitizeSaveEntries\(/);
  assert.match(source, /resolveSaveSelection\(/);
  assert.match(source, /assertSaveImportBytes\(bytes\)/);
  assert.match(source, /file\.size === 0/);
  assert.match(source, /disabled=\{locked \|\| entries\.length === 0\}/);
  assert.match(source, /target !== adapter/, 'late refreshes from a replaced adapter are dropped');
  assert.match(source, /aria-describedby=\{adapter\.unavailable !== null/);
});

test('DomTextStyle component guards async font work and keeps status announcements mounted', () => {
  const source = fs.readFileSync(path.join(REPO, 'ui/player/DomTextStyle.svelte'), 'utf8');
  assert.match(source, /parseStoredDomTextStyle\(/);
  assert.match(source, /serializeDomTextStyle\(/);
  assert.match(source, /storedFontRecord\(/);
  assert.match(source, /let fontRequest = 0/);
  assert.match(source, /if \(request !== fontRequest\) return/);
  assert.match(source, /function persistFont\(/);
  assert.match(source, /storedName = stored\.name/);
  assert.match(source, /could not be forgotten/);
  assert.match(source, /<p id="dom-text-font-status" role="status" aria-live="polite">/);
  assert.doesNotMatch(source, /\{#if fontMessage\}/);
  assert.match(source, /Custom \(\{style\.weight\}\)/);
  assert.match(source, /min="25"/);
  assert.match(source, /max="300"/);
});
