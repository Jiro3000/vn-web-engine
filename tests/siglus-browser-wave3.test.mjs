import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_OBSERVED_PATH,
  MOUNTED_GAMES,
  OBSERVED_SCHEMA,
  WAVE3_MODE,
  assertObservationPreservation,
  mergeWave3Observations,
  parseWave3Args,
} from '../tools/siglus-browser-wave3.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OBSERVED_PATH = path.join(REPO_ROOT, 'docs/siglus/browser-observed.json');
const WAVE3_TOOL = path.join(REPO_ROOT, 'tools/siglus-browser-wave3.mjs');
const MOUNTED_KEYS = [
  'anemoi',
  'hoshiori-pe',
  'hoshiori-rikka',
  'ginharu',
  'tsukikana',
  'sunnyside',
];

// Runs that existed before Wave 3 and must survive every telemetry merge.
const PRIOR_RUNS = [
  'anemoi:systems',
  'angel-beats:systems',
  'fortune-world:systems',
  'ginharu:systems',
  'hoshiori-pe:systems',
  'hoshiori-rikka:systems',
  'ssr:systems',
  'tsukikana:systems',
  'anemoi:extras',
  'angel-beats:extras',
  'ginharu:extras',
  'hoshiori-pe:extras',
  'ssr:extras',
  'tsukikana:extras',
  'anemoi:crawl',
  'angel-beats:crawl',
  'ginharu:crawl',
  'hoshiori-pe:crawl',
  'hoshiori-rikka:crawl',
  'ssr:crawl',
  'tsukikana:crawl',
  'fortune-world:crawl',
  'anemoi:minigame:hhp',
  'anemoi:minigame:urace',
  'anemoi:minigame:kyplay',
];
const PRIOR_COUNTS = {runs: 25, commands: 1018, properties: 376, gameexe: 180};

function readObserved() {
  return JSON.parse(fs.readFileSync(OBSERVED_PATH, 'utf8'));
}

test('browser-observed.json keeps schema validity and preserves every prior run', () => {
  const doc = readObserved();
  assert.equal(doc.schema, OBSERVED_SCHEMA);
  assert.equal(typeof doc.generatedAt, 'string');
  assert.ok(!Number.isNaN(Date.parse(doc.generatedAt)));
  for (const bucket of ['runs', 'commands', 'properties', 'gameexe']) {
    assert.ok(doc[bucket] && typeof doc[bucket] === 'object' && !Array.isArray(doc[bucket]));
  }
  for (const runKey of PRIOR_RUNS) {
    const run = doc.runs[runKey];
    assert.ok(run, `prior run ${runKey} must be preserved`);
    assert.equal(run.game, runKey.slice(0, runKey.indexOf(':')));
    assert.equal(run.mode, runKey.slice(runKey.indexOf(':') + 1));
    assert.ok(!Number.isNaN(Date.parse(run.recordedAt)));
    assert.ok(Number.isInteger(run.commandsCount) && run.commandsCount > 0);
    assert.ok(Number.isInteger(run.propertiesCount) && run.propertiesCount > 0);
    assert.ok(Number.isInteger(run.gameexeCount) && run.gameexeCount > 0);
  }
});

test('browser-observed.json grows monotonically and has all five wave3 playthrough runs', () => {
  const doc = readObserved();
  assert.ok(Object.keys(doc.runs).length >= PRIOR_COUNTS.runs + MOUNTED_KEYS.length);
  assert.ok(Object.keys(doc.commands).length > PRIOR_COUNTS.commands);
  assert.ok(Object.keys(doc.properties).length > PRIOR_COUNTS.properties);
  assert.ok(Object.keys(doc.gameexe).length > PRIOR_COUNTS.gameexe);
  for (const bucket of ['commands', 'properties', 'gameexe']) {
    for (const [key, games] of Object.entries(doc[bucket])) {
      assert.ok(Array.isArray(games) && games.length > 0, `${bucket}:${key} must list games`);
      assert.equal(new Set(games).size, games.length, `${bucket}:${key} must not duplicate games`);
      for (const game of games) assert.equal(typeof game, 'string');
    }
  }
  for (const game of MOUNTED_KEYS) {
    const runKey = `${game}:${WAVE3_MODE}`;
    const run = doc.runs[runKey];
    assert.ok(run, `missing new run ${runKey}`);
    assert.equal(run.game, game);
    assert.equal(run.mode, WAVE3_MODE);
    assert.ok(!Number.isNaN(Date.parse(run.recordedAt)));
    assert.equal(run.consoleErrors, 0, `${runKey} must record zero console errors`);
    assert.equal(run.pageErrors, 0, `${runKey} must record zero page errors`);
    assert.equal(run.webgl2, true, `${runKey} must verify live WebGL2`);
    assert.equal(run.canvasNonEmpty, true, `${runKey} must verify a non-empty rendered canvas`);
    assert.ok(run.storyLines >= 15 && run.storyLines <= 25, `${runKey} advances 15-25 story lines`);
    assert.ok(Number.isInteger(run.commandsCount) && run.commandsCount > 0);
    assert.ok(Number.isInteger(run.propertiesCount) && run.propertiesCount > 0);
    assert.ok(Number.isInteger(run.gameexeCount) && run.gameexeCount > 0);
    assert.ok(
      Object.values(doc.commands).some((games) => games.includes(game)),
      `${runKey} must contribute observed commands`,
    );
    assert.ok(
      Object.values(doc.properties).some((games) => games.includes(game)),
      `${runKey} must contribute observed properties`,
    );
    assert.ok(
      Object.values(doc.gameexe).some((games) => games.includes(game)),
      `${runKey} must contribute observed Gameexe keys`,
    );
  }
  // Existing keys keep older game labels when a new game observes the same key.
  assert.ok(doc.commands['4']?.includes('anemoi'));
  assert.ok(doc.commands['4']?.includes('hoshiori-rikka'));
  assert.ok(doc.gameexe['CANCEL_SCENE']?.includes('tsukikana'));
});

test('mergeWave3Observations unions new telemetry without losing existing entries', () => {
  const existing = {
    schema: OBSERVED_SCHEMA,
    generatedAt: '2026-11-27T00:00:00.000Z',
    runs: {
      'anemoi:systems': {
        game: 'anemoi',
        mode: 'systems',
        recordedAt: '2026-11-27T00:00:00.000Z',
        commandsCount: 1,
        propertiesCount: 1,
        gameexeCount: 1,
      },
    },
    commands: {4: ['anemoi', 'ssr'], 42.1: ['anemoi']},
    properties: {'37.2.-1.*.1': ['anemoi']},
    gameexe: {MENU_SCENE: ['anemoi']},
  };
  const merged = mergeWave3Observations(
    existing,
    {
      commands: ['42.1', '51', '51'],
      properties: ['37.2.-1.*.1', '38.2.-1.*.1'],
      gameexe: ['MENU_SCENE', 'SAVE_SCENE'],
      consoleErrors: [],
      pageErrors: [],
    },
    {
      gameKey: 'hoshiori-rikka',
      mode: WAVE3_MODE,
      recordedAt: '2026-12-20T00:00:00.000Z',
      telemetry: {
        warnings: 0,
        unhandledCommands: 0,
        unhandledProperties: 0,
        webgl2: true,
        canvasNonEmpty: true,
        storyLines: 20,
        choicesTaken: 1,
        scenesVisited: 4,
      },
    },
  );
  assert.deepEqual(merged.runs['anemoi:systems'], existing.runs['anemoi:systems']);
  assert.deepEqual(merged.commands['4'], ['anemoi', 'ssr']);
  assert.deepEqual(merged.commands['42.1'], ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.commands['51'], ['hoshiori-rikka']);
  assert.deepEqual(merged.properties['37.2.-1.*.1'], ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.properties['38.2.-1.*.1'], ['hoshiori-rikka']);
  assert.deepEqual(merged.gameexe.MENU_SCENE, ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.gameexe.SAVE_SCENE, ['hoshiori-rikka']);
  assert.equal(merged.generatedAt, '2026-12-20T00:00:00.000Z');
  const run = merged.runs[`hoshiori-rikka:${WAVE3_MODE}`];
  assert.deepEqual(run, {
    game: 'hoshiori-rikka',
    mode: WAVE3_MODE,
    recordedAt: '2026-12-20T00:00:00.000Z',
    commandsCount: 2,
    propertiesCount: 2,
    gameexeCount: 2,
    consoleErrors: 0,
    pageErrors: 0,
    warnings: 0,
    unhandledCommands: 0,
    unhandledProperties: 0,
    webgl2: true,
    canvasNonEmpty: true,
    storyLines: 20,
    choicesTaken: 1,
    scenesVisited: 4,
  });
  assert.equal(existing.runs[`hoshiori-rikka:${WAVE3_MODE}`], undefined);
  assert.doesNotThrow(() => assertObservationPreservation(existing, merged));
  assert.throws(
    () => assertObservationPreservation(existing, {...merged, commands: {}}),
    /Refusing to remove prior commands key/,
  );
});

test('parseWave3Args validates options and CLI surfaces usage + rejections', () => {
  assert.equal(typeof mergeWave3Observations, 'function');
  assert.equal(typeof assertObservationPreservation, 'function');
  assert.equal(typeof parseWave3Args, 'function');
  assert.equal(WAVE3_MODE, 'wave3-playthrough');
  assert.equal(OBSERVED_SCHEMA, 'siglus-browser-observed/v1');
  assert.equal(DEFAULT_OBSERVED_PATH, OBSERVED_PATH);
  assert.deepEqual(
    MOUNTED_GAMES.map((game) => game.key),
    MOUNTED_KEYS,
  );
  assert.deepEqual(parseWave3Args(['--game=anemoi', '--no-write']), {
    games: ['anemoi'],
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: path.join(REPO_ROOT, 'site'),
    browser:
      process.env.BROWSER_BIN || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    storyLines: 20,
    write: false,
    help: false,
  });
  assert.deepEqual(parseWave3Args(['--game', 'anemoi,ginharu', '--story-lines=15']).games, [
    'anemoi',
    'ginharu',
  ]);
  assert.equal(parseWave3Args(['--story-lines=25']).storyLines, 25);
  assert.throws(() => parseWave3Args(['--game=nope']), /Unknown game key: nope/);
  assert.throws(() => parseWave3Args(['--story-lines=14']), /between 15 and 25/);
  assert.throws(() => parseWave3Args(['--story-lines=26']), /between 15 and 25/);
  assert.throws(() => parseWave3Args(['--unknown']), /Unknown option: --unknown/);

  const run = (args) =>
    spawnSync(process.execPath, [WAVE3_TOOL, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: node tools\/siglus-browser-wave3\.mjs/);
  for (const key of MOUNTED_KEYS) assert.ok(help.stdout.includes(key), `help lists ${key}`);
  const badGame = run(['--game=not-a-game']);
  assert.notEqual(badGame.status, 0);
  assert.match(badGame.stderr, /Unknown game key: not-a-game/);
  const badLines = run(['--story-lines=99']);
  assert.notEqual(badLines.status, 0);
  assert.match(badLines.stderr, /between 15 and 25/);
  const badOption = run(['--bogus']);
  assert.notEqual(badOption.status, 0);
  assert.match(badOption.stderr, /Unknown option: --bogus/);
});
