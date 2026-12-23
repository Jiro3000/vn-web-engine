import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_BROWSER,
  DEFAULT_OBSERVED_PATH,
  DEFAULT_SITE_DIR,
  MOUNTED_GAMES,
  OBSERVED_SCHEMA,
  WAVE4_MODE,
  assertObservationPreservation,
  mergeWave4Observations,
  parseWave4Args,
  runWave4,
} from '../tools/siglus-browser-wave4.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OBSERVED_PATH = path.join(REPO_ROOT, 'docs/siglus/browser-observed.json');
const WAVE4_TOOL = path.join(REPO_ROOT, 'tools/siglus-browser-wave4.mjs');
const MOUNTED_KEYS = [
  'anemoi',
  'hoshiori-pe',
  'hoshiori-rikka',
  'ginharu',
  'tsukikana',
  'sunnyside',
];

// Runs that existed before Wave 3 (25) plus the five Wave 3 playthroughs.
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
  'anemoi:wave3-playthrough',
  'hoshiori-pe:wave3-playthrough',
  'hoshiori-rikka:wave3-playthrough',
  'ginharu:wave3-playthrough',
  'tsukikana:wave3-playthrough',
];
const WAVE3_RUNS = MOUNTED_KEYS.map((game) => `${game}:wave3-playthrough`);
// Monotonic baseline recorded immediately before Wave 4.
const WAVE3_BASELINE = {runs: 30, commands: 1028, properties: 382, gameexe: 253};

const EXTRAS_GAMES = ['anemoi', 'hoshiori-pe', 'ginharu', 'tsukikana', 'sunnyside'];
const EXTRAS_TAB_COUNTS = {
  anemoi: 1,
  'hoshiori-pe': 3,
  ginharu: 2,
  tsukikana: 2,
  sunnyside: 1,
};
const BACKLOG_JUMP_GAMES = ['anemoi', 'hoshiori-pe', 'sunnyside'];
const EXTRAS_BGM_GAMES = ['anemoi', 'sunnyside'];
const SLIDER_GAMES = ['anemoi', 'sunnyside'];

function readObserved() {
  return JSON.parse(fs.readFileSync(OBSERVED_PATH, 'utf8'));
}

test('browser-observed.json keeps schema validity and preserves all 30 prior runs', () => {
  const doc = readObserved();
  assert.equal(doc.schema, OBSERVED_SCHEMA);
  assert.equal(typeof doc.generatedAt, 'string');
  assert.ok(!Number.isNaN(Date.parse(doc.generatedAt)));
  for (const bucket of ['runs', 'commands', 'properties', 'gameexe']) {
    assert.ok(doc[bucket] && typeof doc[bucket] === 'object' && !Array.isArray(doc[bucket]));
  }
  assert.equal(PRIOR_RUNS.length, 30);
  for (const runKey of PRIOR_RUNS) {
    const run = doc.runs[runKey];
    assert.ok(run, `prior run ${runKey} must be preserved`);
    assert.equal(run.game, runKey.slice(0, runKey.indexOf(':')));
    assert.equal(run.mode, runKey.slice(runKey.indexOf(':') + 1));
    assert.ok(!Number.isNaN(Date.parse(run.recordedAt)));
    assert.ok(Number.isInteger(run.commandsCount) && run.commandsCount > 0);
    assert.ok(Number.isInteger(run.propertiesCount) && run.propertiesCount > 0);
    assert.ok(Number.isInteger(run.gameexeCount) && run.gameexeCount > 0);
    if (WAVE3_RUNS.includes(runKey)) {
      assert.equal(run.consoleErrors, 0, `${runKey} prior console errors intact`);
      assert.equal(run.pageErrors, 0, `${runKey} prior page errors intact`);
      assert.equal(run.webgl2, true, `${runKey} prior WebGL2 result intact`);
      assert.equal(run.canvasNonEmpty, true, `${runKey} prior canvas result intact`);
    }
  }
});

test('browser-observed.json grows monotonically and has all five wave4 deep runs', () => {
  const doc = readObserved();
  assert.ok(Object.keys(doc.runs).length >= WAVE3_BASELINE.runs + MOUNTED_KEYS.length);
  assert.ok(Object.keys(doc.commands).length >= WAVE3_BASELINE.commands);
  assert.ok(Object.keys(doc.properties).length >= WAVE3_BASELINE.properties);
  assert.ok(Object.keys(doc.gameexe).length >= WAVE3_BASELINE.gameexe);
  const baselineTotal =
    WAVE3_BASELINE.commands + WAVE3_BASELINE.properties + WAVE3_BASELINE.gameexe;
  const observedTotal =
    Object.keys(doc.commands).length +
    Object.keys(doc.properties).length +
    Object.keys(doc.gameexe).length;
  assert.ok(
    observedTotal > baselineTotal,
    `total observed keys must grow (${baselineTotal} -> ${observedTotal})`,
  );
  for (const bucket of ['commands', 'properties', 'gameexe']) {
    for (const [key, games] of Object.entries(doc[bucket])) {
      assert.ok(Array.isArray(games) && games.length > 0, `${bucket}:${key} must list games`);
      assert.equal(new Set(games).size, games.length, `${bucket}:${key} must not duplicate games`);
      for (const game of games) assert.equal(typeof game, 'string');
    }
  }
  for (const game of MOUNTED_KEYS) {
    const runKey = `${game}:${WAVE4_MODE}`;
    const run = doc.runs[runKey];
    assert.ok(run, `missing new run ${runKey}`);
    assert.equal(run.game, game);
    assert.equal(run.mode, WAVE4_MODE);
    assert.ok(!Number.isNaN(Date.parse(run.recordedAt)));
    assert.equal(run.consoleErrors, 0, `${runKey} must record zero console errors`);
    assert.equal(run.pageErrors, 0, `${runKey} must record zero page errors`);
    assert.equal(run.webgl2, true, `${runKey} must verify live WebGL2`);
    assert.equal(run.canvasNonEmpty, true, `${runKey} must verify a non-empty rendered canvas`);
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

    const extrasExpected = EXTRAS_GAMES.includes(game);
    assert.equal(run.extrasConfigured, extrasExpected, `${runKey} extras config presence`);
    assert.equal(run.extrasVerified, extrasExpected, `${runKey} extras deep verification`);
    assert.equal(run.extrasClosed, extrasExpected, `${runKey} extras returned to title`);
    if (extrasExpected) {
      assert.equal(
        run.extrasTabsVisited,
        EXTRAS_TAB_COUNTS[game],
        `${runKey} visited every configured extras tab`,
      );
      assert.equal(
        run.extrasBgmPlayed,
        EXTRAS_BGM_GAMES.includes(game),
        `${runKey} playback config`,
      );
    }
    if (game === 'hoshiori-pe') assert.equal(run.extrasDragTested, true, `${runKey} list drag`);
    if (SLIDER_GAMES.includes(game)) {
      assert.equal(run.configSliderConfigured, true, `${runKey} volume slider configured`);
      assert.equal(run.configSliderVerified, true, `${runKey} volume slider drag verified`);
      assert.equal(run.configSliderChannel, 'ALL');
      assert.ok(run.configSliderMeasured < run.configSliderInitial);
    } else {
      assert.equal(run.configSliderConfigured, false, `${runKey} no volume slider config`);
      assert.equal(run.configSliderVerified, null, `${runKey} no volume slider verification`);
    }
    assert.equal(run.autoToggleVerified, true, `${runKey} Auto toggle`);
    assert.equal(run.skipToggleVerified, true, `${runKey} Read Skip toggle`);
    assert.equal(run.fastForwardVerified, true, `${runKey} Ctrl fast-forward`);
    assert.equal(run.saveWroteSlot, true, `${runKey} save wrote slot`);
    assert.equal(run.saveLoadRoundTrip, true, `${runKey} save -> advance -> load round-trip`);
    assert.equal(run.loadRestored, true, `${runKey} loaded dialogue restored`);
    assert.equal(run.saveSlot, 1, `${runKey} slot 1`);
    assert.ok(
      Number.isInteger(run.linesAdvancedAfterSave) && run.linesAdvancedAfterSave >= 3,
      `${runKey} advanced 3+ lines before load`,
    );
    assert.equal(typeof run.restoredScene, 'string');
    assert.ok(Number.isInteger(run.restoredLine) && run.restoredLine >= 0);
    assert.equal(run.backlogOpened, true, `${runKey} backlog opened`);
    assert.equal(run.backlogWheelScrolled, true, `${runKey} backlog wheel scroll`);
    assert.equal(run.backlogClosed, true, `${runKey} backlog closed`);
    assert.equal(run.backlogVoiceReplayed, game !== 'hoshiori-rikka', `${runKey} voice replay`);
    assert.equal(
      run.backlogJumped,
      BACKLOG_JUMP_GAMES.includes(game),
      `${runKey} backlog jump matches configured profile`,
    );
    assert.ok(Number.isInteger(run.storyLines) && run.storyLines > 0);
    assert.ok(Number.isInteger(run.scenesVisited) && run.scenesVisited > 1);
  }
  assert.ok(doc.commands['4']?.includes('anemoi'));
  assert.ok(doc.commands['4']?.includes('hoshiori-rikka'));
  assert.ok(doc.gameexe['CANCEL_SCENE']?.includes('tsukikana'));
});

test('mergeWave4Observations unions telemetry while preserving every prior run and key', () => {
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
      'anemoi:wave3-playthrough': {
        game: 'anemoi',
        mode: 'wave3-playthrough',
        recordedAt: '2026-12-19T00:00:00.000Z',
        commandsCount: 11,
        propertiesCount: 7,
        gameexeCount: 5,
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
      },
    },
    commands: {4: ['anemoi', 'ssr'], 42.1: ['anemoi']},
    properties: {'37.2.-1.*.1': ['anemoi']},
    gameexe: {MENU_SCENE: ['anemoi']},
  };
  const before = structuredClone(existing);
  const merged = mergeWave4Observations(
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
      mode: WAVE4_MODE,
      recordedAt: '2026-12-20T00:00:00.000Z',
      telemetry: {
        warnings: 0,
        unhandledCommands: 0,
        unhandledProperties: 0,
        webgl2: true,
        canvasNonEmpty: true,
        storyLines: 12,
        choicesTaken: 2,
        scenesVisited: 5,
        extrasConfigured: false,
        extrasVerified: false,
        saveLoadRoundTrip: true,
        linesAdvancedAfterSave: 3,
        backlogOpened: true,
        backlogWheelScrolled: true,
        backlogVoiceReplayed: false,
        backlogJumped: false,
        backlogClosed: true,
        autoToggleVerified: true,
        skipToggleVerified: true,
        fastForwardVerified: true,
        saveSlot: 1,
      },
    },
  );
  assert.deepEqual(existing, before, 'merge must not mutate its input');
  assert.deepEqual(merged.runs['anemoi:systems'], existing.runs['anemoi:systems']);
  assert.deepEqual(
    merged.runs['anemoi:wave3-playthrough'],
    existing.runs['anemoi:wave3-playthrough'],
  );
  assert.deepEqual(merged.commands['4'], ['anemoi', 'ssr']);
  assert.deepEqual(merged.commands['42.1'], ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.commands['51'], ['hoshiori-rikka']);
  assert.deepEqual(merged.properties['37.2.-1.*.1'], ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.properties['38.2.-1.*.1'], ['hoshiori-rikka']);
  assert.deepEqual(merged.gameexe.MENU_SCENE, ['anemoi', 'hoshiori-rikka']);
  assert.deepEqual(merged.gameexe.SAVE_SCENE, ['hoshiori-rikka']);
  assert.equal(merged.generatedAt, '2026-12-20T00:00:00.000Z');
  const run = merged.runs[`hoshiori-rikka:${WAVE4_MODE}`];
  assert.equal(run.game, 'hoshiori-rikka');
  assert.equal(run.mode, 'wave4-deep');
  assert.equal(run.recordedAt, '2026-12-20T00:00:00.000Z');
  assert.equal(run.commandsCount, 2);
  assert.equal(run.propertiesCount, 2);
  assert.equal(run.gameexeCount, 2);
  assert.equal(run.consoleErrors, 0);
  assert.equal(run.pageErrors, 0);
  assert.equal(run.webgl2, true);
  assert.equal(run.canvasNonEmpty, true);
  assert.equal(run.extrasConfigured, false);
  assert.equal(run.extrasVerified, false);
  assert.equal(run.saveLoadRoundTrip, true);
  assert.equal(run.linesAdvancedAfterSave, 3);
  assert.equal(run.backlogJumped, false);
  assert.equal(run.autoToggleVerified, true);
  assert.equal(run.saveSlot, 1);
  assert.doesNotThrow(() => assertObservationPreservation(existing, merged));
  assert.throws(
    () => assertObservationPreservation(existing, {...merged, commands: {}}),
    /Refusing to remove prior commands key/,
  );
  assert.throws(
    () =>
      assertObservationPreservation(existing, {
        ...merged,
        runs: {
          ...merged.runs,
          'anemoi:systems': {...existing.runs['anemoi:systems'], commandsCount: 9},
        },
      }),
    /Refusing to alter prior run anemoi:systems/,
  );
  assert.throws(
    () => mergeWave4Observations(existing, {}, {mode: WAVE4_MODE}),
    /requires a gameKey/,
  );
  // A minimal wave3-shaped telemetry payload keeps the base schema fields only.
  const minimal = mergeWave4Observations(
    null,
    {commands: [], properties: [], gameexe: []},
    {
      gameKey: 'anemoi',
      recordedAt: '2026-12-21T00:00:00.000Z',
    },
  );
  assert.equal(minimal.runs['anemoi:wave4-deep'].extrasVerified, undefined);
  assert.deepEqual(Object.keys(minimal.runs['anemoi:wave4-deep']), [
    'game',
    'mode',
    'recordedAt',
    'commandsCount',
    'propertiesCount',
    'gameexeCount',
    'consoleErrors',
    'pageErrors',
    'warnings',
    'unhandledCommands',
    'unhandledProperties',
    'webgl2',
    'canvasNonEmpty',
    'storyLines',
    'choicesTaken',
    'scenesVisited',
  ]);
});

test('parseWave4Args validates options and CLI surfaces usage + rejections', () => {
  assert.equal(typeof runWave4, 'function');
  assert.equal(typeof mergeWave4Observations, 'function');
  assert.equal(typeof assertObservationPreservation, 'function');
  assert.equal(typeof parseWave4Args, 'function');
  assert.equal(WAVE4_MODE, 'wave4-deep');
  assert.equal(OBSERVED_SCHEMA, 'siglus-browser-observed/v1');
  assert.equal(DEFAULT_OBSERVED_PATH, OBSERVED_PATH);
  assert.equal(DEFAULT_SITE_DIR, path.join(REPO_ROOT, 'site'));
  assert.deepEqual(
    MOUNTED_GAMES.map((game) => game.key),
    MOUNTED_KEYS,
  );
  assert.deepEqual(parseWave4Args(['--game=anemoi', '--no-write'], {}), {
    games: ['anemoi'],
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: DEFAULT_SITE_DIR,
    browser: DEFAULT_BROWSER,
    write: false,
    help: false,
  });
  assert.deepEqual(parseWave4Args(['--game', 'anemoi,ginharu']).games, ['anemoi', 'ginharu']);
  assert.deepEqual(parseWave4Args(['--game=anemoi,anemoi']).games, ['anemoi']);
  assert.equal(parseWave4Args([], {BROWSER_BIN: '/custom/browser'}).browser, '/custom/browser');
  assert.equal(parseWave4Args(['--browser=/bin/true']).browser, '/bin/true');
  assert.equal(parseWave4Args(['--observed=foo.json']).observedPath, path.resolve('foo.json'));
  assert.equal(parseWave4Args(['--site', 'bar']).siteDir, path.resolve('bar'));
  assert.equal(parseWave4Args(['--help']).help, true);
  assert.equal(parseWave4Args(['-h']).help, true);
  assert.throws(() => parseWave4Args(['--game=nope']), /Unknown game key: nope/);
  assert.throws(() => parseWave4Args(['--game=']), /requires at least one game key/);
  assert.throws(() => parseWave4Args(['--game']), /--game requires a value/);
  assert.throws(() => parseWave4Args(['--observed']), /--observed requires a value/);
  assert.throws(() => parseWave4Args(['--unknown']), /Unknown option: --unknown/);

  const run = (args) =>
    spawnSync(process.execPath, [WAVE4_TOOL, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: node tools\/siglus-browser-wave4\.mjs/);
  assert.match(help.stdout, /--game=<key>/);
  assert.match(help.stdout, /--no-write/);
  for (const key of MOUNTED_KEYS) assert.ok(help.stdout.includes(key), `help lists ${key}`);
  const badGame = run(['--game=not-a-game']);
  assert.notEqual(badGame.status, 0);
  assert.match(badGame.stderr, /Unknown game key: not-a-game/);
  const badOption = run(['--bogus']);
  assert.notEqual(badOption.status, 0);
  assert.match(badOption.stderr, /Unknown option: --bogus/);
  const missingValue = run(['--game']);
  assert.notEqual(missingValue.status, 0);
  assert.match(missingValue.stderr, /--game requires a value/);
});
