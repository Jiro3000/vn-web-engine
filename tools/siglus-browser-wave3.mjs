#!/usr/bin/env node
/**
 * Wave 3 reusable real-browser SiglusEngine telemetry runner.
 *
 * Launches headless Brave/Chrome (WebGL2 enabled, muted audio) against
 * `createStaticServer()` and drives each mounted SiglusEngine game through:
 *   boot -> skip logos/prompts -> title -> CONFIG (tabs) -> close ->
 *   New Game -> 15-25 story lines (choices included) -> backlog (wheel up) ->
 *   quick menu (right click) -> Save screen -> Load screen -> close.
 *
 * Collects every `siglus-tag` event plus commands/properties/Gameexe keys
 * observed via the runtime audit observer, verifies WebGL2 + non-empty
 * rendered canvas and zero console/page errors, then merges the newly
 * observed entries into docs/siglus/browser-observed.json while preserving
 * every prior run and observed key.
 *
 * Usage:
 *   node tools/siglus-browser-wave3.mjs [options]
 * Options:
 *   --game=<key>[,<key>...]   Mounted game key(s) to run (default: all 5)
 *   --observed=<path>         browser-observed.json path
 *   --site=<path>             Built static site directory
 *   --browser=<path>          Brave/Chrome executable
 *   --story-lines=<15..25>    Story page advances per game (default 20)
 *   --no-write                Collect/report without modifying the JSON file
 *   --help                    Print this usage
 *
 * Environment:
 *   BROWSER_BIN               Overrides the Brave executable path
 */
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {DevToolsConnection} from './capture-browser-trace.mjs';
import {createStaticServer} from './serve-static.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const OBSERVED_SCHEMA = 'siglus-browser-observed/v1';
export const WAVE3_MODE = 'wave3-playthrough';
export const DEFAULT_BROWSER = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
export const DEFAULT_OBSERVED_PATH = join(REPO_ROOT, 'docs/siglus/browser-observed.json');
export const DEFAULT_SITE_DIR = join(REPO_ROOT, 'site');
export const DEFAULT_STORY_LINES = 20;

export const MOUNTED_GAMES = [
  {
    key: 'anemoi',
    title: 'anemoi',
    gameDir: '/Volumes/Transcend/Torrents/1GAMES/anemoi',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/anemoi.json'),
  },
  {
    key: 'hoshiori-pe',
    title: 'Hoshi Ori Yume Mirai - Perfect Edition',
    gameDir: '/Volumes/Transcend/Torrents/1GAMES/Hoshi Ori Yume Mirai - Perfect Edition',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/hoshiori-pe.json'),
  },
  {
    key: 'hoshiori-rikka',
    title: 'Hoshi Ori Yume Mirai - Rikka to Anata',
    gameDir: '/Volumes/Transcend/Torrents/1GAMES/Hoshi Ori Yume Mirai - Rikka to Anata',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/hoshiori-rikka.json'),
  },
  {
    key: 'ginharu',
    title: 'GinHaru',
    gameDir: '/Volumes/Transcend/Torrents/1GAMES/GinHaru',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/ginharu.json'),
  },
  {
    key: 'tsukikana',
    title: 'Tsuki no Kanata de Aimashou',
    gameDir: '/Volumes/Transcend/Torrents/1GAMES/Tsuki no Kanata de Aimashou',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/tsukikana.json'),
  },
  {
    key: 'sunnyside',
    title: 'Summer Pockets Sunnyside Stories',
    gameDir:
      '/Volumes/Transcend/Torrents/[261218] [Key] Summer Pockets Sunnyside Stories/(一般ゲーム) [261218] [Key] Summer Pockets Sunnyside Stories/StartData/GameData',
    profile: join(REPO_ROOT, 'tools/siglus-profiles/sunnyside.json'),
  },
];

const USAGE = `Usage: node tools/siglus-browser-wave3.mjs [options]
Options:
  --game=<key>[,<key>...]   Mounted game key(s) to run (default: all 5)
  --observed=<path>         browser-observed.json path
  --site=<path>             Built static site directory
  --browser=<path>          Brave/Chrome executable
  --story-lines=<15..25>    Story page advances per game (default 20)
  --no-write                Collect/report without modifying the JSON file
  --help                    Print this usage
Games: ${MOUNTED_GAMES.map((game) => game.key).join(', ')}`;

function normalizeKeyList(value) {
  const keys = value
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  if (keys.length === 0) throw new Error('--game requires at least one game key');
  const known = new Set(MOUNTED_GAMES.map((game) => game.key));
  for (const key of keys) {
    if (!known.has(key)) throw new Error(`Unknown game key: ${key}`);
  }
  return [...new Set(keys)];
}

export function parseWave3Args(argv = process.argv.slice(2), env = process.env) {
  const options = {
    games: MOUNTED_GAMES.map((game) => game.key),
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: DEFAULT_SITE_DIR,
    browser: env.BROWSER_BIN || DEFAULT_BROWSER,
    storyLines: DEFAULT_STORY_LINES,
    write: true,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--no-write') {
      options.write = false;
      continue;
    }
    const takeValue = (name) => {
      const prefix = `--${name}=`;
      if (arg.startsWith(prefix)) return arg.slice(prefix.length);
      if (arg === `--${name}`) {
        const next = argv[++i];
        if (next === undefined || next.startsWith('--'))
          throw new Error(`--${name} requires a value`);
        return next;
      }
      return undefined;
    };
    const gameValue = takeValue('game');
    if (gameValue !== undefined) {
      options.games = normalizeKeyList(gameValue);
      continue;
    }
    const observedValue = takeValue('observed');
    if (observedValue !== undefined) {
      options.observedPath = resolve(observedValue);
      continue;
    }
    const siteValue = takeValue('site');
    if (siteValue !== undefined) {
      options.siteDir = resolve(siteValue);
      continue;
    }
    const browserValue = takeValue('browser');
    if (browserValue !== undefined) {
      options.browser = resolve(browserValue);
      continue;
    }
    const storyValue = takeValue('story-lines');
    if (storyValue !== undefined) {
      const lines = Number(storyValue);
      if (!Number.isInteger(lines) || lines < 15 || lines > 25)
        throw new Error('--story-lines must be an integer between 15 and 25');
      options.storyLines = lines;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function emptyObservedDoc() {
  return {
    schema: OBSERVED_SCHEMA,
    generatedAt: null,
    runs: {},
    commands: {},
    properties: {},
    gameexe: {},
  };
}

function uniqueSorted(values) {
  return [
    ...new Set(values.filter((value) => typeof value === 'string' && value.length > 0)),
  ].sort();
}

/**
 * Pure merge of one observed game run into a browser-observed document.
 * Existing runs and command/property/gameexe entries are never removed or
 * overwritten; the new game key is unioned into each observed bucket.
 */
export function mergeWave3Observations(
  existing,
  observation,
  {gameKey, mode = WAVE3_MODE, recordedAt = new Date().toISOString(), telemetry = {}} = {},
) {
  if (!gameKey || typeof gameKey !== 'string')
    throw new Error('mergeWave3Observations requires a gameKey');
  const base = existing ? structuredClone(existing) : emptyObservedDoc();
  if (base.schema !== OBSERVED_SCHEMA)
    throw new Error(`Unexpected browser-observed schema: ${String(base.schema)}`);
  base.runs ??= {};
  base.commands ??= {};
  base.properties ??= {};
  base.gameexe ??= {};
  const commands = uniqueSorted(observation?.commands ?? []);
  const properties = uniqueSorted(observation?.properties ?? []);
  const gameexe = uniqueSorted(observation?.gameexe ?? []);
  base.generatedAt = recordedAt;
  base.runs[`${gameKey}:${mode}`] = {
    game: gameKey,
    mode,
    recordedAt,
    commandsCount: commands.length,
    propertiesCount: properties.length,
    gameexeCount: gameexe.length,
    consoleErrors: observation?.consoleErrors?.length ?? 0,
    pageErrors: observation?.pageErrors?.length ?? 0,
    warnings: telemetry.warnings ?? observation?.warnings?.length ?? 0,
    unhandledCommands: telemetry.unhandledCommands ?? 0,
    unhandledProperties: telemetry.unhandledProperties ?? 0,
    webgl2: telemetry.webgl2 ?? null,
    canvasNonEmpty: telemetry.canvasNonEmpty ?? null,
    storyLines: telemetry.storyLines ?? 0,
    choicesTaken: telemetry.choicesTaken ?? 0,
    scenesVisited: telemetry.scenesVisited ?? 0,
  };
  const mergeBucket = (bucket, keys) => {
    for (const key of keys) {
      const values = new Set(Array.isArray(bucket[key]) ? bucket[key] : []);
      values.add(gameKey);
      bucket[key] = [...values].sort();
    }
  };
  mergeBucket(base.commands, commands);
  mergeBucket(base.properties, properties);
  mergeBucket(base.gameexe, gameexe);
  return base;
}

export function assertObservationPreservation(previous, next) {
  if (!previous) return;
  for (const [runKey, run] of Object.entries(previous.runs ?? {})) {
    if (JSON.stringify(next.runs?.[runKey]) !== JSON.stringify(run))
      throw new Error(`Refusing to alter prior run ${runKey}`);
  }
  for (const bucket of ['commands', 'properties', 'gameexe']) {
    for (const [key, games] of Object.entries(previous[bucket] ?? {})) {
      if (!Array.isArray(next[bucket]?.[key]))
        throw new Error(`Refusing to remove prior ${bucket} key ${key}`);
      for (const game of games ?? []) {
        if (!next[bucket][key].includes(game))
          throw new Error(`Refusing to remove ${game} from ${bucket}:${key}`);
      }
    }
  }
}

async function readObserved(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return emptyObservedDoc();
    throw error;
  }
}

async function writeObserved(path, doc) {
  await mkdir(dirname(path), {recursive: true});
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(doc, null, 2) + '\n');
  await rename(tmp, path);
}

function findSiglusRuntimeAsset(siteDir) {
  const assetsDir = join(siteDir, 'assets');
  return (async () => {
    for (const name of await readdir(assetsDir)) {
      if (!name.startsWith('siglus-') || !name.endsWith('.js')) continue;
      const text = await readFile(join(assetsDir, name), 'utf8');
      if (/export\s*\{[^}]*\bcurrentPlayer\b/.test(text)) return '/assets/' + name;
    }
    throw new Error('Could not find siglus runtime chunk exporting currentPlayer');
  })();
}

function findFileCI(dir, targetLower, depth = 0) {
  let entries;
  try {
    entries = fs.readdirSync(dir, {withFileTypes: true});
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('._') || entry.name.startsWith('.')) continue;
    if (entry.isFile() && entry.name.toLowerCase() === targetLower) return join(dir, entry.name);
  }
  if (depth >= 3) return undefined;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const hit = findFileCI(join(dir, entry.name), targetLower, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function saveKeyForGame(gameDir) {
  const scenePath = findFileCI(gameDir, 'scene.pck');
  if (!scenePath) throw new Error(`Missing Scene.pck under ${gameDir}`);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(scenePath)).digest('hex');
  return 'siglus:' + digest;
}

function parseSceneName(raw, fallback = null) {
  if (raw === undefined || raw === null) return fallback;
  const text = String(raw).trim();
  const quoted = /^\s*"([^"]*)"/.exec(text);
  if (quoted) return quoted[1];
  const first = text.split(',')[0]?.trim().replace(/^"|"$/g, '');
  return first || fallback;
}

async function launchBrowser(browserPath, profileDir) {
  const child = spawn(
    browserPath,
    [
      '--headless=new',
      '--window-size=1280,800',
      '--incognito',
      '--mute-audio',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profileDir,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    {stdio: ['ignore', 'ignore', 'pipe']},
  );
  const endpoint = await new Promise((done, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Browser startup timed out')), 25000);
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-8192);
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        done(match[1]);
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited ${code}\n${stderr}`));
    });
  });
  return {child, endpoint};
}

async function runGameSession({
  game,
  profile,
  origin,
  runtimeAsset,
  siteDir,
  browserPath,
  storyLines,
}) {
  const startedAt = Date.now();
  const tmpProfile = await mkdtemp(join(tmpdir(), `siglus-wave3-${game.key}-`));
  const consoleErrors = [];
  const pageErrors = [];
  const warningLog = [];
  const warnings = [];
  const anomalies = [];
  const timeline = [];
  const mark = (label, details = {}) => {
    timeline.push({at: Date.now() - startedAt, label, ...details});
  };
  let child;
  let cdp;
  let product = null;
  const failSoft = async (label, fn, fallback = false) => {
    try {
      const value = await fn();
      return value === undefined ? true : value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      anomalies.push(`[${label}] ${message}`);
      mark(label, {error: message});
      return fallback;
    }
  };

  try {
    const launched = await launchBrowser(browserPath, tmpProfile);
    child = launched.child;
    cdp = await DevToolsConnection.connect(launched.endpoint);
    const {targetId} = await cdp.command('Target.createTarget', {
      url: `${origin}/siglus.html?siglus-trace`,
    });
    const {sessionId} = await cdp.command('Target.attachToTarget', {targetId, flatten: true});
    const send = (method, params) => cdp.command(method, params, sessionId);
    await send('Page.bringToFront');

    cdp.on('event', ({method, params}) => {
      if (method === 'Runtime.exceptionThrown') {
        pageErrors.push(
          params.exceptionDetails.exception?.description ??
            params.exceptionDetails.text ??
            'Runtime exception',
        );
      } else if (method === 'Runtime.consoleAPICalled') {
        const msg = params.args.map((arg) => arg.description ?? arg.value ?? '').join(' ');
        if (params.type === 'error' || params.type === 'assert') {
          consoleErrors.push(`[console.${params.type}] ${msg}`);
        } else if (params.type === 'warning') {
          warningLog.push(`[warn] ${msg}`);
          warnings.push(`[warn] ${msg}`);
        }
      } else if (method === 'Log.entryAdded') {
        if (params.entry.level === 'error') consoleErrors.push(`[log.error] ${params.entry.text}`);
        else if (params.entry.level === 'warning') {
          warningLog.push(`[log.warn] ${params.entry.text}`);
          warnings.push(`[log.warn] ${params.entry.text}`);
        }
      }
    });

    for (const domain of ['Page', 'DOM', 'Runtime', 'Log']) await send(domain + '.enable');
    await send('Emulation.setFocusEmulationEnabled', {enabled: true});

    const evaluate = async (expression) => {
      const {result, exceptionDetails} = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails) {
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text ?? 'Evaluation failed',
        );
      }
      return result.value;
    };

    const moveMouse = async (x, y, buttons = 0) =>
      send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(x),
        y: Math.round(y),
        buttons,
      });
    const clickAt = async (x, y) => {
      const hold = profile.pointerPolledMenus ? 45 : 25;
      const rx = Math.round(x);
      const ry = Math.round(y);
      await moveMouse(rx, ry);
      await delay(hold);
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
      await delay(hold);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
    };
    const pressKey = async (key, code, vk) => {
      await send('Input.dispatchKeyEvent', {type: 'keyDown', key, code, windowsVirtualKeyCode: vk});
      await delay(30);
      await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, windowsVirtualKeyCode: vk});
    };
    const rightClickStage = async () => {
      if (profile.pointerPolledMenus) {
        const pt = await evaluate(`(() => {
          const stage = document.getElementById('siglus-surface')?.firstElementChild;
          if (!stage) throw new Error('No stage for contextmenu');
          const r = stage.getBoundingClientRect();
          return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
        })()`);
        await moveMouse(pt.x, pt.y);
        await delay(30);
        await send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: pt.x,
          y: pt.y,
          button: 'right',
          clickCount: 1,
        });
        await delay(45);
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: pt.x,
          y: pt.y,
          button: 'right',
          clickCount: 1,
        });
        return;
      }
      await evaluate(`(() => {
        const stage = document.getElementById('siglus-surface')?.firstElementChild;
        if (!stage) throw new Error('No stage for contextmenu');
        const r = stage.getBoundingClientRect();
        stage.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: Math.round(r.left + r.width / 2),
          clientY: Math.round(r.top + r.height / 2),
        }));
      })()`);
    };
    const wheelStage = async (deltaY) => {
      const pt = await evaluate(`(() => {
        const r = document.getElementById('siglus-surface').firstElementChild.getBoundingClientRect();
        return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
      })()`);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: pt.x,
        y: pt.y,
        deltaX: 0,
        deltaY,
      });
    };

    const waitFor = async (expr, timeoutMs = 30000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evaluate(`Boolean(${expr})`)) return true;
        const fatal = await evaluate(`(() => {
          const banner = document.getElementById('fatal-error');
          return banner && !banner.hidden ? banner.textContent : '';
        })()`);
        if (fatal) throw new Error(fatal);
        await delay(100);
      }
      return false;
    };

    if (
      !(await waitFor(
        "typeof document.querySelector('#files')?.onchange === 'function' && Boolean(document.getElementById('siglus-surface'))",
        30000,
      ))
    )
      throw new Error('Installation input handler did not initialize');

    await evaluate(`(() => {
      const surface = document.getElementById('siglus-surface');
      window.__siglusObserve = {commands: new Set(), properties: new Set(), gameexe: new Set()};
      window.__wave3 = {
        tags: [], tagEvents: 0, commandEvents: 0, textEvents: 0, nameEvents: 0,
        uniqueCommands: new Set(), uniqueScenes: new Set(),
      };
      const observe = window.__siglusObserve;
      if (!window.__wave3MapPatched) {
        const proto = Map.prototype;
        const origGet = proto.get;
        const origHas = proto.has;
        const isConfig = (map) =>
          Boolean(map) && typeof map === 'object' && 'nameEntries' in map && 'objectEntries' in map;
        const norm = (key) => String(key).replace(/\\.\\d+(?=\\.|$)/g, '.NNN');
        proto.get = function(key) {
          if (isConfig(this) && typeof key === 'string') observe.gameexe.add(norm(key));
          return origGet.call(this, key);
        };
        proto.has = function(key) {
          if (isConfig(this) && typeof key === 'string') observe.gameexe.add(norm(key));
          return origHas.call(this, key);
        };
        window.__wave3MapPatched = true;
      }
      surface.addEventListener('siglus-tag', ({detail: tag}) => {
        if (!tag) return;
        const state = window.__wave3;
        state.tagEvents++;
        if (tag.tag === 'command') {
          state.commandEvents++;
          const path = (tag.path ?? []).join('.');
          state.uniqueCommands.add(path);
          state.tags.push({
            tag: 'command', scene: tag.scene, line: tag.line, pc: tag.pc, path,
          });
        } else {
          if (tag.tag === 'text') state.textEvents++;
          else state.nameEvents++;
          state.tags.push({
            tag: tag.tag, scene: tag.scene, line: tag.line, pc: tag.pc,
            value: tag.value, readFlag: tag.readFlag,
          });
        }
        if (tag.scene) state.uniqueScenes.add(tag.scene);
      });
    })()`);

    await evaluate(`import(${JSON.stringify(origin + runtimeAsset)}).then((m) => {
      window.__runtime = m;
    })`);

    const {root: docRoot} = await send('DOM.getDocument', {depth: -1, pierce: true});
    const {nodeId} = await send('DOM.querySelector', {
      nodeId: docRoot.nodeId,
      selector: '#files',
    });
    await send('DOM.setFileInputFiles', {nodeId, files: [game.gameDir]});
    if (!(await waitFor("document.querySelector('#play')?.disabled === false", 180000))) {
      const status = await evaluate("document.querySelector('#status')?.textContent");
      throw new Error(`Play button never enabled: ${status ?? ''}`);
    }
    await evaluate(`(() => {
      const select = document.getElementById('text-mode');
      if (select) {
        select.value = 'dom';
        select.dispatchEvent(new Event('change'));
      }
    })()`);
    const saveKey = saveKeyForGame(game.gameDir);
    const systemFlags = profile.title?.systemFlags;
    const galleryFlags = profile.title?.galleryFlags;
    if (systemFlags?.length || galleryFlags?.length) {
      await evaluate(`(() => {
        const k = ${JSON.stringify(saveKey)};
        const systemFlags = ${JSON.stringify(systemFlags ?? null)};
        const galleryFlags = ${JSON.stringify(galleryFlags ?? null)};
        if (systemFlags?.length) localStorage.setItem(k + ':system', JSON.stringify(systemFlags));
        if (galleryFlags?.length) localStorage.setItem(k + ':gallery', JSON.stringify(galleryFlags));
      })()`);
    }
    if (profile.title?.skipPrologue) {
      await evaluate(`localStorage.setItem(${JSON.stringify(saveKey + ':options')}, JSON.stringify({
        SKIP_UNREAD_MESSAGE_ONOFF: true,
      }))`);
    }
    const playPt = await evaluate(`(() => {
      const r = document.getElementById('play').getBoundingClientRect();
      return {x: r.left + r.width / 2, y: r.top + r.height / 2};
    })()`);
    await clickAt(playPt.x, playPt.y);
    if (!(await waitFor('Boolean(window.__runtime?.currentPlayer?.vm)', 90000))) {
      const status = await evaluate("document.querySelector('#status')?.textContent");
      throw new Error(`currentPlayer.vm did not initialize (${status ?? ''})`);
    }
    await evaluate(`(() => {
      const p = window.__runtime.currentPlayer;
      if (typeof p.sampleInputNow === 'function') {
        const original = p.sampleInputNow.bind(p);
        p.sampleInputNow = function(...args) {
          const result = original(...args);
          const vm = p.vm;
          const frame = vm?.frames?.at(-1);
          const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
          p.lastInputSampleAt = performance.now();
          p.lastInputSampleScene = top?.scene?.name;
          return result;
        };
      }
    })()`);
    mark('player-ready');

    const inspectState = () =>
      evaluate(`(() => {
        const p = window.__runtime?.currentPlayer;
        const vm = p?.vm;
        const frame = vm?.frames?.at(-1);
        const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
        const surface = document.getElementById('siglus-surface');
        const stage = surface?.firstElementChild;
        const sr = stage?.getBoundingClientRect();
        const buttons = [];
        if (stage) {
          for (const b of stage.querySelectorAll('button')) {
            const r = b.getBoundingClientRect();
            const cs = getComputedStyle(b);
            if (b.disabled || b.hidden || b.inert || cs.display === 'none' ||
                cs.visibility === 'hidden' || Number(cs.opacity) <= 0.05 || r.width <= 0 || r.height <= 0)
              continue;
            let hidden = false;
            let cur = b.parentElement;
            while (cur && cur !== stage) {
              const pcs = getComputedStyle(cur);
              if (cur.hidden || cur.inert || pcs.display === 'none' ||
                  pcs.visibility === 'hidden' || Number(pcs.opacity) <= 0.05) {
                hidden = true;
                break;
              }
              cur = cur.parentElement;
            }
            if (hidden) continue;
            const x = Math.round(r.left + r.width / 2);
            const y = Math.round(r.top + r.height / 2);
            if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
            const hit = document.elementFromPoint(x, y);
            const hitButton = hit?.closest?.('button');
            const hitOk = Boolean(
              (hit && (b.contains(hit) || hit === b)) ||
                (b.dataset.siglusButton !== undefined &&
                  b.dataset.siglusButton === hitButton?.dataset.siglusButton &&
                  b.dataset.siglusGroup === hitButton?.dataset.siglusGroup),
            );
            buttons.push({
              aria: b.getAttribute('aria-label') ?? '',
              text: (b.textContent ?? '').trim().slice(0, 60),
              dataset: {...b.dataset},
              rect: {x, y, left: r.left, top: r.top, width: r.width, height: r.height},
              hitOk,
            });
          }
        }
        const sprites = [];
        if (stage) {
          for (const el of stage.querySelectorAll('[data-siglus-object]')) {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            if (el.hidden || el.inert || cs.display === 'none' || cs.visibility === 'hidden' ||
                Number(cs.opacity) <= 0.05 || r.width <= 0 || r.height <= 0)
              continue;
            const x = r.left + r.width / 2;
            const y = r.top + r.height / 2;
            const hit = document.elementFromPoint(x, y);
            sprites.push({
              objectName: el.dataset.siglusObject ?? '',
              rect: {x: Math.round(x), y: Math.round(y), left: r.left, top: r.top, width: r.width, height: r.height},
              hitOk: Boolean(hit && stage.contains(hit)),
            });
          }
        }
        const historyEl = stage?.querySelector('[data-siglus-history]');
        const errBanner = document.getElementById('fatal-error')?.hidden === false
          ? document.getElementById('fatal-error').textContent
          : '';
        const spEl = stage?.querySelector('[data-siglus-speaker]');
        const dlgEl = stage?.querySelector('[data-siglus-dialogue]');
        const sceneName = top?.scene?.name ?? null;
        return {
          hasPlayer: Boolean(p),
          hasVm: Boolean(vm),
          scene: sceneName,
          line: top?.line ?? -1,
          pc: top?.pc ?? -1,
          pages: p?.pages ?? 0,
          waitingForPage: Boolean(p?.waitingForPage),
          systemCallActive: Boolean(p?.systemCallActive),
          savePoint: Boolean(p?.savePoint),
          selectionReady: p?.display?.selectionInputReady?.() !== false,
          activeGroups: p?.activeGroups ? [...p.activeGroups] : [],
          cancelGroups: p?.cancelGroups ? [...p.cancelGroups] : [],
          inputSampled: Boolean(
            p?.inputSampled ||
              (p?.lastInputSampleAt >= 0 &&
                p?.lastInputSampleScene === sceneName &&
                performance.now() - p.lastInputSampleAt < 2000),
          ),
          lastInputSampleScene: p?.lastInputSampleScene ?? null,
          bgm: p?.audio?.bgmName?.() ?? surface?.dataset?.bgm ?? '',
          speaker: spEl?.textContent?.trim() ?? '',
          dialogue: dlgEl?.textContent?.trim() ?? '',
          buttons,
          sprites,
          backlogOpen: Boolean(historyEl),
          errBanner,
          autoDialogOpen: Boolean(
            document.querySelector('[data-siglus-configuration="auto-mode"]')?.open,
          ),
          skipping: Boolean(p?.skipping || p?.readSkipEnabled),
          autoMode: Boolean(p?.autoEnabled),
          pendingText: Boolean(p?.pendingText),
          excallAllocated: Boolean(p?.excallAllocated),
          unhandledCommands: [...(p?.unhandledCommands ?? [])].map(([path, info]) => ({
            path, ...info,
          })),
          unhandledProperties: [...(p?.unhandledProperties ?? [])].map(([path, info]) => ({
            path, ...info,
          })),
          stageRect: sr
            ? {left: sr.left, top: sr.top, width: sr.width, height: sr.height}
            : null,
        };
      })()`);

    const config = await evaluate(`(() => {
      const cfg = window.__runtime.currentPlayer.game.config;
      const out = {};
      for (const key of [
        'SCREEN_SIZE', 'MENU_SCENE', 'START_SCENE', 'CANCEL_SCENE', 'SAVE_SCENE',
        'LOAD_SCENE', 'CONFIG_SCENE',
      ]) out[key] = cfg.get(key);
      return out;
    })()`);
    const scenes = {
      title: profile.title?.scene ?? parseSceneName(config.MENU_SCENE, '_titlemenu'),
      config: profile.title?.configScene ?? parseSceneName(config.CONFIG_SCENE, '_config'),
      configEntry: profile.title?.configEntryScene ?? parseSceneName(config.CONFIG_SCENE, null),
      cancel: profile.quickMenu?.scene ?? parseSceneName(config.CANCEL_SCENE, '_cancel'),
      save:
        profile.quickMenu?.saveScene ??
        profile.messageMenu?.saveScene ??
        parseSceneName(config.SAVE_SCENE, '_save'),
      load:
        profile.quickMenu?.loadScene ??
        profile.messageMenu?.loadScene ??
        parseSceneName(config.LOAD_SCENE, '_load'),
    };
    mark('scenes-resolved', scenes);

    const matchButton = (button, spec) => {
      if (!spec) return false;
      if (spec.group !== undefined && button.dataset.siglusGroup !== String(spec.group))
        return false;
      if (spec.id !== undefined && button.dataset.siglusButton !== String(spec.id)) return false;
      if (spec.frameId !== undefined && button.dataset.siglusBtnId !== String(spec.frameId))
        return false;
      if (spec.action !== undefined && button.dataset.siglusAction !== spec.action) return false;
      if (spec.aria !== undefined && button.aria !== spec.aria) return false;
      return true;
    };
    const matchControl = (state, spec, onlyClickable = true) => {
      if (!spec) return undefined;
      if (spec.objectName !== undefined) {
        const target = spec.objectName.toLowerCase();
        const buttons = state.buttons.filter(
          (button) => (button.dataset.siglusObject ?? '').toLowerCase() === target,
        );
        const candidates = buttons.length
          ? buttons
          : (state.sprites ?? []).filter((sprite) => sprite.objectName.toLowerCase() === target);
        return candidates.find((candidate) => {
          if (onlyClickable && !candidate.hitOk) return false;
          return true;
        });
      }
      const pool = onlyClickable ? state.buttons.filter((button) => button.hitOk) : state.buttons;
      return pool.find((button) => matchButton(button, spec));
    };
    const matchesScene = (state, targetScene) =>
      Boolean(targetScene) &&
      (state.scene === targetScene ||
        (profile.pointerPolledMenus &&
          state.inputSampled &&
          state.lastInputSampleScene === targetScene));
    const revealMessageBar = async () => {
      const state = await inspectState();
      const rect = state.stageRect;
      if (!rect) return;
      await moveMouse(rect.left + rect.width * 0.5, rect.top + rect.height * 0.97);
      await delay(450);
    };
    const clickControl = async (label, spec) => {
      if (spec.frameId !== undefined && profile.gameplay?.mwndAutoHideBar) {
        await revealMessageBar();
      }
      let state = await inspectState();
      let control = matchControl(state, spec, true);
      if (!control && spec.frameId !== undefined && profile.gameplay?.mwndAutoHideBar) {
        await revealMessageBar();
        state = await inspectState();
        control = matchControl(state, spec, true);
      }
      if (!control) {
        const available =
          spec.objectName !== undefined
            ? [...new Set((state.sprites ?? []).map((sprite) => sprite.objectName))]
            : state.buttons.map((button) => ({
                aria: button.aria,
                ...button.dataset,
                hitOk: button.hitOk,
              }));
        throw new Error(
          `No clickable control at ${state.scene}:${state.line} matching ${JSON.stringify(spec)}; available=${JSON.stringify(available).slice(0, 800)}`,
        );
      }
      // Hover may reposition animated title/config controls; re-resolve once
      // after moving the pointer so the press lands on the current rect.
      await moveMouse(control.rect.x, control.rect.y);
      await delay(140);
      const freshState = await inspectState();
      const freshControl = matchControl(freshState, spec, true);
      if (freshControl) control = freshControl;
      await clickAt(control.rect.x, control.rect.y);
      return control;
    };
    const quickControl = (state, specOrId) => {
      if (typeof specOrId === 'object' && specOrId !== null)
        return matchControl(state, specOrId, true);
      return matchControl(state, {group: profile.quickMenu?.group, id: specOrId}, true);
    };

    const sampleRender = () =>
      evaluate(`(() => {
        const p = window.__runtime?.currentPlayer;
        const display = p?.display;
        const stats = display?.compositorStats?.() ?? null;
        const resolvedMode = display?.resolvedCompositorMode ?? null;
        const glCanvas = display?.webGlCanvas ?? null;
        let gl = null;
        try {
          gl = glCanvas?.getContext?.('webgl2') ?? null;
        } catch {}
        let capture = null;
        let captureError = null;
        try {
          const canvas = display?.captureStage?.(0, 0);
          if (canvas && canvas.width > 0 && canvas.height > 0) {
            const ctx = canvas.getContext('2d');
            const data = ctx?.getImageData(0, 0, canvas.width, canvas.height)?.data;
            let alphaPixels = 0;
            let colorPixels = 0;
            let sampled = 0;
            if (data) {
              const step = Math.max(4, Math.floor(data.length / 4 / 40000) * 4);
              for (let i = 0; i < data.length; i += step) {
                sampled++;
                const r = data[i];
                const g = data[i + 1];
                const b = data[i + 2];
                const a = data[i + 3];
                if (a > 8) alphaPixels++;
                if ((r | g | b) > 8) colorPixels++;
              }
            }
            capture = {
              width: canvas.width,
              height: canvas.height,
              alphaPixels,
              colorPixels,
              sampled,
            };
          }
        } catch (error) {
          captureError = error instanceof Error ? error.message : String(error);
        }
        let domCanvases = 0;
        let domCanvasPixels = 0;
        const stage = display?.layers;
        if (stage) {
          for (const canvas of stage.querySelectorAll('canvas')) {
            if (canvas.width <= 0 || canvas.height <= 0) continue;
            const ctx = canvas.getContext?.('2d');
            if (!ctx) continue;
            domCanvases++;
            try {
              const data = ctx.getImageData(0, 0, Math.min(canvas.width, 64), Math.min(canvas.height, 64)).data;
              for (let i = 3; i < data.length; i += 4) if (data[i] > 8) domCanvasPixels++;
            } catch {}
          }
        }
        const contextLost = Boolean(gl?.isContextLost?.());
        const webgl2 = Boolean(
          resolvedMode === 'webgl2' &&
            glCanvas &&
            glCanvas.width > 0 &&
            glCanvas.height > 0 &&
            gl &&
            !contextLost,
        );
        const nonEmpty = Boolean(
          (capture && (capture.alphaPixels > 0 || capture.colorPixels > 0)) ||
            domCanvasPixels > 0,
        );
        return {
          requestedMode: display?.compositorMode ?? null,
          resolvedMode,
          webgl2,
          canvasWidth: glCanvas?.width ?? 0,
          canvasHeight: glCanvas?.height ?? 0,
          contextLost,
          presentCount: stats?.presentCount ?? 0,
          presentFailures: stats?.presentFailures ?? 0,
          presented: Boolean(stats?.presented),
          fallbackReason: stats?.fallbackReason ?? '',
          capture,
          captureError,
          domCanvases,
          domCanvasPixels,
          nonEmpty,
        };
      })()`);

    const waitRender = async (label, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        last = await sampleRender();
        if (last.webgl2 && last.nonEmpty && last.presentCount > 0) {
          mark(`render-${label}`, {
            resolvedMode: last.resolvedMode,
            presentCount: last.presentCount,
            alphaPixels: last.capture?.alphaPixels ?? 0,
          });
          return last;
        }
        await delay(250);
      }
      mark(`render-${label}-incomplete`, {
        resolvedMode: last?.resolvedMode,
        presentCount: last?.presentCount,
        nonEmpty: last?.nonEmpty,
        fallbackReason: last?.fallbackReason,
      });
      return last;
    };

    const isTitleState = (state) => {
      if (!matchesScene(state, scenes.title)) return false;
      const startSpec = profile.title?.startButton;
      const start = startSpec ? matchControl(state, startSpec, true) : state.buttons[0];
      const readyLine = profile.title?.readyLine;
      if (readyLine !== undefined && state.line !== readyLine) return false;
      if (profile.pointerPolledMenus && !state.inputSampled) return false;
      if (profile.title?.configButton && !matchControl(state, profile.title.configButton, true))
        return false;
      return Boolean(start);
    };

    const waitUntilTitle = async () => {
      const dlgCfg = profile.title?.dismissDialog;
      let dismissed = false;
      let ctrlHeld = false;
      const setCtrl = async (down) => {
        if (down === ctrlHeld) return;
        ctrlHeld = down;
        await send('Input.dispatchKeyEvent', {
          type: down ? 'keyDown' : 'keyUp',
          key: 'Control',
          code: 'ControlLeft',
          windowsVirtualKeyCode: 17,
        });
      };
      const timeout = Number(
        process.env.WAVE3_TITLE_TIMEOUT ??
          profile.title?.startupTimeoutMs ??
          (profile.title?.skipPrologue ? 480000 : 90000),
      );
      const deadline = Date.now() + timeout;
      let polls = 0;
      let lastState = null;
      while (Date.now() < deadline) {
        await delay(180);
        polls++;
        const state = await inspectState();
        lastState = state;
        if (state.errBanner) throw new Error(state.errBanner);
        if (process.env.WAVE3_DEBUG && polls % 15 === 0) {
          const extra = await evaluate(`(() => {
            const p = window.__runtime?.currentPlayer;
            const active = document.activeElement;
            return {
              activeTag: active?.tagName, activeId: active?.id,
              skip: p?.skip, skipping: p?.skipping, readSkipEnabled: p?.readSkipEnabled,
              skipUnread: p?.skipUnread, saveKey: p?.game?.saveKey,
              options: p?.game?.saveKey ? localStorage.getItem(p.game.saveKey + ':options') : null,
            };
          })()`);
          console.error(
            '[debug] boot=' +
              JSON.stringify({
                scene: state.scene,
                line: state.line,
                pages: state.pages,
                modal: state.systemCallActive,
                waiting: state.waitingForPage,
                buttons: state.buttons.length,
                inputSampled: state.inputSampled,
                ...extra,
              }),
          );
        }
        if (dlgCfg && state.scene === dlgCfg.scene && !dismissed) {
          await setCtrl(false);
          const okButton = state.buttons.find(
            (button) => button.dataset.siglusButton === String(dlgCfg.confirmButtonId),
          );
          if (okButton) {
            await clickAt(okButton.rect.x, okButton.rect.y);
            dismissed = true;
            continue;
          }
        }
        if (matchesScene(state, scenes.title)) {
          await setCtrl(false);
          if (profile.pointerPolledMenus && !state.inputSampled && state.stageRect) {
            await moveMouse(
              state.stageRect.left + state.stageRect.width * 0.5,
              state.stageRect.top + state.stageRect.height * 0.5,
            );
            await delay(80);
            continue;
          }
          if (isTitleState(state)) {
            const settleScene = state.scene;
            const settleLine = state.line;
            await delay(500);
            const settled = await inspectState();
            if (
              isTitleState(settled) &&
              settled.scene === settleScene &&
              settled.line === settleLine
            ) {
              return settled;
            }
            continue;
          }
          await delay(200);
          continue;
        }
        const choice = profile.title?.prologueChoices?.find(
          (entry) => entry.scene === state.scene && entry.line === state.line,
        );
        if (choice && state.selectionReady) {
          const button = state.buttons.find(
            (item) => item.hitOk && item.dataset.siglusChoice === String(choice.index),
          );
          if (button) {
            await setCtrl(false);
            await clickAt(button.rect.x, button.rect.y);
            continue;
          }
        }
        if (profile.title?.skipPrologue) {
          await setCtrl(true);
          if (polls % 10 === 0) {
            await setCtrl(false);
            await pressKey('Enter', 'Enter', 13);
          }
        } else if (state.scene !== scenes.title && polls > 3 && polls % 4 === 0) {
          await setCtrl(false);
          await pressKey('Enter', 'Enter', 13);
        }
      }
      await setCtrl(false);
      throw new Error(
        `Never reached title ${scenes.title} (last ${lastState?.scene}:${lastState?.line}@${lastState?.pc})`,
      );
    };

    const waitForDialogue = async (label, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        last = await inspectState();
        if (last.waitingForPage && !last.systemCallActive) {
          return last;
        }
        if (last.autoDialogOpen) {
          await evaluate(
            'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
          );
          continue;
        }
        await delay(120);
      }
      throw new Error(
        `No dialogue checkpoint for ${label} at ${last?.scene}:${last?.line} (modal=${last?.systemCallActive}, waiting=${last?.waitingForPage})`,
      );
    };

    const closeModal = async (label, targetScene = null) => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (targetScene !== null) {
          if (matchesScene(state, targetScene) && !state.systemCallActive) {
            await delay(250);
            const settled = await inspectState();
            if (matchesScene(settled, targetScene) && !settled.systemCallActive) return settled;
          }
        } else if (!state.systemCallActive && state.waitingForPage && !state.backlogOpen) {
          return state;
        }
        if (state.backlogOpen) {
          await pressKey('Escape', 'Escape', 27);
          await delay(250);
          continue;
        }
        if (attempt % 3 === 2) await pressKey('Escape', 'Escape', 27);
        else await rightClickStage();
        await delay(300);
      }
      const state = await inspectState();
      if (targetScene !== null && matchesScene(state, targetScene) && !state.systemCallActive)
        return state;
      if (targetScene === null && !state.systemCallActive && state.waitingForPage) return state;
      throw new Error(
        `Could not close modal for ${label} at ${state.scene}:${state.line} (modal=${state.systemCallActive}, active=${JSON.stringify(state.activeGroups)})`,
      );
    };

    const runPrompt = async (prompt, label) => {
      const deadline = Date.now() + 20000;
      let state = null;
      let control = undefined;
      while (Date.now() < deadline) {
        state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (state.scene === prompt.scene) {
          if (prompt.advancePage && state.waitingForPage) break;
          control = prompt.button
            ? matchControl(state, prompt.button, true)
            : prompt.choice !== undefined && state.selectionReady
              ? state.buttons.find(
                  (button) => button.hitOk && button.dataset.siglusChoice === String(prompt.choice),
                )
              : undefined;
          if (control?.hitOk) break;
        }
        await delay(100);
      }
      if (prompt.advancePage && state?.scene === prompt.scene && state.waitingForPage) {
        const before = await evaluate(`(() => {
          const p = window.__runtime.currentPlayer;
          const vm = p?.vm;
          const frame = vm?.frames?.at(-1);
          const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
          return {
            scene: top?.scene?.name ?? null, line: top?.line ?? -1, pc: top?.pc ?? -1,
            pages: p?.pages ?? 0, textEvents: window.__wave3.textEvents,
          };
        })()`);
        await pressKey('Enter', 'Enter', 13);
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          await delay(80);
          const after = await evaluate(`(() => {
            const p = window.__runtime.currentPlayer;
            const vm = p?.vm;
            const frame = vm?.frames?.at(-1);
            const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
            return {
              scene: top?.scene?.name ?? null, line: top?.line ?? -1, pc: top?.pc ?? -1,
              pages: p?.pages ?? 0, textEvents: window.__wave3.textEvents,
            };
          })()`);
          if (
            after.scene !== before.scene ||
            after.line !== before.line ||
            after.pc !== before.pc ||
            after.pages !== before.pages ||
            after.textEvents !== before.textEvents
          )
            break;
        }
        await delay(120);
        return;
      }
      if (!control?.hitOk) {
        throw new Error(
          `Prompt control missing for ${label} at ${state?.scene}:${state?.line} (${JSON.stringify(prompt)})`,
        );
      }
      if (prompt.editValues) {
        const selector = '#siglus-surface input[type="text"]';
        if (
          !(await waitFor(
            `document.querySelectorAll(${JSON.stringify(selector)}).length === ${prompt.editValues.length}`,
            8000,
          ))
        )
          throw new Error(`Name inputs did not appear in ${prompt.scene}`);
        for (const [index, value] of prompt.editValues.entries()) {
          await evaluate(`(() => {
            const input = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
            input.focus();
            input.select();
          })()`);
          await send('Input.insertText', {text: value});
        }
      }
      await clickAt(control.rect.x, control.rect.y);
      await delay(220);
    };

    const runNewGamePrompts = async () => {
      const prompts = profile.title?.newGamePrompts ?? [];
      for (const [index, prompt] of prompts.entries()) {
        await runPrompt(prompt, `new-game-${index}`);
      }
    };

    const toggleConfigTabs = async () => {
      const tabs = profile.title?.configTabs ?? [];
      let toggled = 0;
      if (tabs.length > 0) {
        for (const [index, tab] of tabs.entries()) {
          await failSoft(`config-tab-${index}`, async () => {
            await clickControl(`config-tab-${index}`, tab.button);
            if (tab.scene) {
              const deadline = Date.now() + 12000;
              while (Date.now() < deadline) {
                const state = await inspectState();
                if (matchesScene(state, tab.scene)) break;
                await delay(120);
              }
            }
            await delay(350);
            toggled++;
          });
        }
        return toggled;
      }
      const state = await inspectState();
      const named = [
        ...state.sprites.map((sprite) => ({
          objectName: sprite.objectName,
          hitOk: sprite.hitOk,
          rect: sprite.rect,
        })),
        ...state.buttons.map((button) => ({
          objectName: button.dataset.siglusObject ?? '',
          aria: button.aria,
          hitOk: button.hitOk,
          rect: button.rect,
        })),
      ].filter(
        (item) =>
          item.hitOk &&
          item.objectName &&
          /(?:header|tab|mode|config_.*(?:text|sound|system|voice)|category)/i.test(
            item.objectName,
          ) &&
          !/(?:back|close|return|default|decide|cancel|ok|yes|no)/i.test(item.objectName),
      );
      const seen = new Set();
      for (const item of named) {
        const key = item.objectName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (toggled >= 4) break;
        await failSoft(`config-control-${toggled}`, async () => {
          await clickAt(item.rect.x, item.rect.y);
          await delay(400);
          toggled++;
        });
      }
      if (toggled === 0) {
        mark('config-tabs-none', {
          controls: state.buttons
            .filter((button) => button.hitOk)
            .map((button) => button.dataset.siglusObject || button.aria || button.text),
        });
      }
      return toggled;
    };

    const titleState = await waitUntilTitle();
    mark('title', {scene: titleState.scene, line: titleState.line, bgm: titleState.bgm});
    if (process.env.WAVE3_DEBUG) {
      console.error(
        '[debug] title=' +
          JSON.stringify({
            scene: titleState.scene,
            line: titleState.line,
            buttons: titleState.buttons.map((b) => ({ds: b.dataset, aria: b.aria, hit: b.hitOk})),
          }),
      );
    }
    const titleRender = await waitRender('title');

    let configOpened = false;
    let configTabsToggled = 0;
    let configClosed = false;
    const configButton = profile.title?.configButton;
    if (configButton) {
      const opened = await failSoft('title-config-open', async () => {
        const wanted = new Set([scenes.config, scenes.configEntry].filter(Boolean));
        const deadline = Date.now() + (profile.title?.configTimeoutMs ?? 40000);
        let lastClick = 0;
        let clicks = 0;
        let surfaceState = null;
        while (Date.now() < deadline) {
          const state = await inspectState();
          surfaceState = state;
          if ([...wanted].some((scene) => matchesScene(state, scene))) {
            if (matchesScene(state, scenes.config)) return true;
            const settle = Date.now() + 5000;
            while (Date.now() < settle) {
              const next = await inspectState();
              if (matchesScene(next, scenes.config)) return true;
              await delay(120);
            }
            return true;
          }
          const stillOnTitle = matchesScene(state, scenes.title) && !state.systemCallActive;
          if (clicks < 4 && stillOnTitle && Date.now() - lastClick > 1300) {
            await clickControl('title-config-open', configButton);
            lastClick = Date.now();
            clicks++;
          }
          await delay(120);
        }
        throw new Error(
          `CONFIG scene ${scenes.config} did not open (last ${surfaceState?.scene}:${surfaceState?.line})`,
        );
      });
      configOpened = Boolean(opened);
      if (configOpened) {
        await delay(450);
        configTabsToggled = await toggleConfigTabs();
        configClosed = await failSoft('title-config-close', async () => {
          await closeModal('title-config-close', scenes.title);
          return true;
        });
        if (configClosed) {
          const after = await inspectState();
          if (!isTitleState(after)) {
            await delay(500);
          }
        }
      }
    }

    // Start New Game and handle any configured prologue/name prompts.
    let newGameStarted = false;
    await failSoft('new-game-start', async () => {
      const state = await inspectState();
      const startButton = profile.title?.startButton
        ? matchControl(state, profile.title.startButton, true)
        : state.buttons.find((button) => button.hitOk);
      if (!startButton) {
        throw new Error(
          `No clickable start button in ${state.scene}:${state.line} (${JSON.stringify(profile.title?.startButton)})`,
        );
      }
      await clickAt(startButton.rect.x, startButton.rect.y);
      await delay(250);
      newGameStarted = true;
    });
    await failSoft('new-game-prompts', async () => {
      await runNewGamePrompts();
    });
    mark('new-game-started', {newGameStarted});
    if (process.env.WAVE3_DEBUG) {
      const dbg = await inspectState();
      console.error(
        '[debug] after start click=' +
          JSON.stringify({
            scene: dbg.scene,
            line: dbg.line,
            modal: dbg.systemCallActive,
            waiting: dbg.waitingForPage,
            buttons: dbg.buttons.map((b) => ({ds: b.dataset, aria: b.aria, hit: b.hitOk})),
            sprites: dbg.sprites.slice(0, 10),
          }),
      );
    }

    // Reach the first live story dialogue.
    let storyReady = false;
    const readyDeadline = Date.now() + Math.max(45000, profile.gameplay?.waitTimeoutMs ?? 45000);
    let lastReadyState = null;
    let readyChoices = 0;
    let readyStall = 0;
    while (Date.now() < readyDeadline) {
      const state = await inspectState();
      lastReadyState = state;
      if (state.errBanner) throw new Error(state.errBanner);
      if (state.autoDialogOpen) {
        await evaluate(
          'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
        );
        readyStall = 0;
        continue;
      }
      const choiceButton = state.buttons.find(
        (button) => button.hitOk && button.dataset.siglusChoice !== undefined,
      );
      if (state.selectionReady && choiceButton) {
        await clickAt(choiceButton.rect.x, choiceButton.rect.y);
        readyChoices++;
        readyStall = 0;
        await delay(250);
        continue;
      }
      if (
        state.scene &&
        state.scene !== scenes.title &&
        state.waitingForPage &&
        state.dialogue.length > 0
      ) {
        storyReady = true;
        break;
      }
      await delay(150);
      readyStall++;
      if (!state.waitingForPage && readyStall >= 14) {
        await pressKey('Enter', 'Enter', 13);
        readyStall = 0;
      }
    }
    if (process.env.WAVE3_DEBUG) {
      console.error(
        '[debug] after title=' +
          JSON.stringify({
            scene: titleState.scene,
            line: titleState.line,
            buttons: titleState.buttons.map((b) => ({ds: b.dataset, aria: b.aria})),
          }),
      );
      console.error('[debug] config state=' + JSON.stringify(await inspectState()));
    }
    if (!storyReady) {
      anomalies.push(
        `[story] Never reached live dialogue (last ${lastReadyState?.scene}:${lastReadyState?.line})`,
      );
    }
    mark('story-ready', {
      scene: lastReadyState?.scene,
      line: lastReadyState?.line,
      dialogue: Boolean(lastReadyState?.dialogue),
    });

    // Advance 15-25 story lines, clicking choices where reachable.
    let storyAdvances = 0;
    let choicesTaken = 0;
    const textEventsBeforeStory = await evaluate('window.__wave3.textEvents');
    const storyDeadline = Date.now() + Math.max(60000, profile.gameplay?.waitTimeoutMs ?? 90000);
    let stall = 0;
    let lastStoryState = null;
    while (storyAdvances < storyLines && Date.now() < storyDeadline) {
      const state = await inspectState();
      lastStoryState = state;
      if (state.errBanner) throw new Error(state.errBanner);
      if (state.autoDialogOpen) {
        await evaluate(
          'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
        );
        continue;
      }
      const choiceButton = state.buttons.find(
        (button) => button.hitOk && button.dataset.siglusChoice !== undefined,
      );
      if (state.selectionReady && choiceButton) {
        await clickAt(choiceButton.rect.x, choiceButton.rect.y);
        choicesTaken++;
        await delay(250);
        stall = 0;
        continue;
      }
      if (state.waitingForPage) {
        const before = await evaluate(`(() => {
          const p = window.__runtime.currentPlayer;
          const vm = p.vm;
          const frame = vm.frames.at(-1);
          const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
          return {
            scene: top?.scene?.name ?? null,
            line: top?.line ?? -1,
            pc: top?.pc ?? -1,
            pages: p.pages ?? 0,
            textEvents: window.__wave3.textEvents,
          };
        })()`);
        await pressKey('Enter', 'Enter', 13);
        const changedDeadline = Date.now() + 8000;
        let changed = false;
        while (Date.now() < changedDeadline) {
          await delay(80);
          const after = await evaluate(`(() => {
            const p = window.__runtime.currentPlayer;
            if (!p) return null;
            const vm = p.vm;
            const frame = vm?.frames?.at(-1);
            const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
            return {
              scene: top?.scene?.name ?? null,
              line: top?.line ?? -1,
              pc: top?.pc ?? -1,
              pages: p.pages ?? 0,
              textEvents: window.__wave3.textEvents,
              waiting: Boolean(p.waitingForPage),
              modal: Boolean(p.systemCallActive),
              choice: Boolean(document.querySelector('#siglus-surface button[data-siglus-choice]')),
            };
          })()`);
          if (!after) continue;
          if (
            after.scene !== before.scene ||
            after.line !== before.line ||
            after.pc !== before.pc ||
            after.pages !== before.pages ||
            after.textEvents !== before.textEvents ||
            after.modal ||
            after.choice
          ) {
            changed = true;
            break;
          }
        }
        if (changed) storyAdvances++;
        stall = 0;
        await delay(80);
        continue;
      }
      await delay(150);
      stall++;
      if (stall >= 16) {
        await pressKey('Enter', 'Enter', 13);
        stall = 0;
      }
    }
    if (storyAdvances < 15) {
      anomalies.push(
        `[story] Only advanced ${storyAdvances} lines (expected 15-25) at ${lastStoryState?.scene}:${lastStoryState?.line}`,
      );
    }
    const textEventsAfterStory = await evaluate('window.__wave3.textEvents');
    mark('story-advanced', {
      advances: storyAdvances,
      choicesTaken,
      textEvents: textEventsAfterStory - textEventsBeforeStory,
    });

    const ensureDialogue = async (label) => {
      let state = await inspectState();
      if (state.autoDialogOpen) {
        await evaluate(
          'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
        );
        await delay(120);
        state = await inspectState();
      }
      if (state.systemCallActive || state.backlogOpen || !state.waitingForPage) {
        state = await closeModal(label);
      }
      if (!state.waitingForPage) {
        await pressKey('Enter', 'Enter', 13);
        state = await waitForDialogue(label);
      }
      return state;
    };

    // Backlog: wheel up -> verify history -> close with Escape.
    let backlogOpened = false;
    let backlogClosed = false;
    await failSoft('backlog', async () => {
      await ensureDialogue('backlog-prep');
      await wheelStage(-120);
      if (!(await waitFor("Boolean(document.querySelector('[data-siglus-history]'))", 6000))) {
        await wheelStage(-120);
      }
      if (!(await waitFor("Boolean(document.querySelector('[data-siglus-history]'))", 5000))) {
        throw new Error('Mouse wheel up did not open the backlog');
      }
      backlogOpened = true;
      await delay(350);
      await pressKey('Escape', 'Escape', 27);
      if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 6000))) {
        await rightClickStage();
        if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 4000)))
          throw new Error('Escape did not close the backlog');
      }
      backlogClosed = true;
      await delay(250);
    });
    mark('backlog', {backlogOpened, backlogClosed});

    const quickMenuReady = (state, beforeScene) => {
      if (!state.systemCallActive && state.scene === beforeScene) return false;
      if (!state.systemCallActive && state.activeGroups.length === 0)
        return state.scene !== beforeScene;
      const group = profile.quickMenu?.group;
      if (state.activeGroups.length > 0 || state.cancelGroups.length > 0) return true;
      if (profile.pointerPolledMenus && state.inputSampled) return true;
      if (
        group !== undefined &&
        state.buttons.some((button) => button.hitOk && button.dataset.siglusGroup === String(group))
      )
        return true;
      return state.buttons.some((button) => button.hitOk);
    };
    const openQuickMenu = async (label) => {
      const before = await ensureDialogue(`${label}-prep`);
      await rightClickStage();
      const deadline = Date.now() + 8000;
      let last = null;
      while (Date.now() < deadline) {
        last = await inspectState();
        if (quickMenuReady(last, before.scene)) {
          await delay(400);
          const settled = await inspectState();
          if (process.env.WAVE3_DEBUG) {
            console.error(
              '[debug] quick-menu=' +
                JSON.stringify({
                  scene: settled.scene,
                  line: settled.line,
                  modal: settled.systemCallActive,
                  groups: settled.activeGroups,
                  cancel: settled.cancelGroups,
                  buttons: settled.buttons.map((b) => ({
                    ds: b.dataset,
                    aria: b.aria,
                    hit: b.hitOk,
                  })),
                  sprites: settled.sprites.slice(0, 12).map((s) => s.objectName),
                }),
            );
          }
          return settled;
        }
        await delay(100);
      }
      throw new Error(
        `Quick menu did not open for ${label} (last ${last?.scene}:${last?.line}, modal=${last?.systemCallActive}, groups=${JSON.stringify(last?.activeGroups)})`,
      );
    };

    // Right-click quick menu -> close.
    let quickMenuOpened = false;
    let quickMenuClosed = false;
    await failSoft('quick-menu', async () => {
      await openQuickMenu('quick-menu');
      quickMenuOpened = true;
      await closeModal('quick-menu-close');
      quickMenuClosed = true;
    });
    mark('quick-menu', {quickMenuOpened, quickMenuClosed});

    const waitForSceneState = async (sceneName, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        last = await inspectState();
        if (matchesScene(last, sceneName)) return last;
        await delay(120);
      }
      return last;
    };

    let saveOpened = false;
    let saveClosed = false;
    let loadOpened = false;
    let loadClosed = false;
    let saveLoadMode = 'none';

    const openScreen = async (action) => {
      const qm = profile.quickMenu;
      const mm = profile.messageMenu;
      const sceneName = action === 'save' ? scenes.save : scenes.load;
      if (mm?.[action]) {
        saveLoadMode = 'message-menu';
        await ensureDialogue(`${action}-prep`);
        await clickControl(`${action}-control`, mm[action]);
        const state = await waitForSceneState(sceneName, 10000);
        if (!matchesScene(state, sceneName) && !state?.systemCallActive)
          throw new Error(`Expected ${sceneName} for ${action}, reached ${state?.scene}`);
        await delay(450);
        return true;
      }
      if (qm) {
        saveLoadMode = 'quick-menu';
        const specOrId =
          action === 'save'
            ? (qm.saveButton ?? qm.saveButtonId)
            : (qm.loadButton ?? qm.loadButtonId);
        if (specOrId !== undefined) {
          await openQuickMenu(`${action}-quick`);
          const controlDeadline = Date.now() + 8000;
          let state = await inspectState();
          let control = quickControl(state, specOrId);
          while (!control && Date.now() < controlDeadline) {
            await delay(120);
            state = await inspectState();
            control = quickControl(state, specOrId);
          }
          if (!control) {
            const available = state.buttons
              .filter((button) => button.hitOk)
              .map((button) => ({...button.dataset, aria: button.aria}));
            throw new Error(
              `Missing clickable ${action} quick-menu control ${JSON.stringify(specOrId)}; available=${JSON.stringify(available).slice(0, 600)}`,
            );
          }
          await clickAt(control.rect.x, control.rect.y);
          const next = await waitForSceneState(sceneName, 10000);
          if (!matchesScene(next, sceneName) && !next?.systemCallActive)
            throw new Error(`Expected ${sceneName} for ${action}, reached ${next?.scene}`);
          await delay(450);
          return true;
        }
      }
      saveLoadMode = 'mwnd-action';
      await ensureDialogue(`${action}-prep`);
      await revealMessageBar();
      const clicked = await evaluate(`(() => {
        const button = document.querySelector('#siglus-surface button[data-siglus-action=${JSON.stringify(action)}]');
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`No ${action} control found`);
      await delay(500);
      return true;
    };

    await failSoft('save-screen', async () => {
      const opened = await openScreen('save');
      saveOpened = Boolean(opened);
      if (saveOpened) {
        await delay(200);
        await closeModal('save-close');
        saveClosed = true;
        await delay(200);
      }
    });
    await failSoft('load-screen', async () => {
      const opened = await openScreen('load');
      loadOpened = Boolean(opened);
      if (loadOpened) {
        await delay(200);
        await closeModal('load-close');
        loadClosed = true;
        await delay(200);
      }
    });
    mark('save-load', {
      saveLoadMode,
      saveOpened,
      saveClosed,
      loadOpened,
      loadClosed,
    });

    const storyRender = await waitRender('story', 8000);
    const telemetry = await evaluate(`(() => {
      const observe = window.__siglusObserve;
      const state = window.__wave3;
      const p = window.__runtime?.currentPlayer;
      return {
        commands: [...(observe?.commands ?? [])].sort(),
        properties: [...(observe?.properties ?? [])].sort(),
        gameexe: [...(observe?.gameexe ?? [])].sort(),
        tagEvents: state?.tagEvents ?? 0,
        commandEvents: state?.commandEvents ?? 0,
        textEvents: state?.textEvents ?? 0,
        nameEvents: state?.nameEvents ?? 0,
        tagsStored: state?.tags?.length ?? 0,
        scenes: [...(state?.uniqueScenes ?? [])].sort(),
        tagCommands: [...(state?.uniqueCommands ?? [])].sort(),
        unhandledCommands: [...(p?.unhandledCommands ?? [])].map(([path, info]) => ({
          path, ...info,
        })),
        unhandledProperties: [...(p?.unhandledProperties ?? [])].map(([path, info]) => ({
          path, ...info,
        })),
      };
    })()`);

    const renderOk = Boolean(titleRender?.webgl2 && storyRender?.webgl2);
    const canvasNonEmpty = Boolean(titleRender?.nonEmpty || storyRender?.nonEmpty);
    if (!titleRender?.webgl2) {
      anomalies.push(
        `[render] Expected WebGL2 title render, resolved=${titleRender?.resolvedMode ?? 'none'} fallback=${titleRender?.fallbackReason ?? ''}`,
      );
    }
    if (!storyRender?.webgl2) {
      anomalies.push(
        `[render] Expected WebGL2 story render, resolved=${storyRender?.resolvedMode ?? 'none'} fallback=${storyRender?.fallbackReason ?? ''}`,
      );
    }
    if (!canvasNonEmpty) {
      anomalies.push('[render] Stage canvas capture was empty at title and story');
    }
    if (!storyReady) anomalies.push('[story] Did not reach story dialogue');

    const uniqueWarnings = [...new Set(warnings)];
    product = {
      gameKey: game.key,
      gameTitle: game.title,
      elapsedMs: Date.now() - startedAt,
      titleReached: true,
      titleScene: titleState.scene,
      scenesResolved: scenes,
      storyReady,
      storyLines: storyAdvances,
      storyTextEvents: textEventsAfterStory - textEventsBeforeStory,
      choicesTaken: choicesTaken + readyChoices,
      configOpened,
      configTabsToggled,
      configClosed,
      backlogOpened,
      backlogClosed,
      quickMenuOpened,
      quickMenuClosed,
      saveLoadMode,
      saveOpened,
      saveClosed,
      loadOpened,
      loadClosed,
      commands: telemetry.commands,
      properties: telemetry.properties,
      gameexe: telemetry.gameexe,
      tagEvents: telemetry.tagEvents,
      commandEvents: telemetry.commandEvents,
      textEvents: telemetry.textEvents,
      nameEvents: telemetry.nameEvents,
      tagsStored: telemetry.tagsStored,
      scenes: telemetry.scenes,
      tagCommands: telemetry.tagCommands,
      unhandledCommands: telemetry.unhandledCommands,
      unhandledProperties: telemetry.unhandledProperties,
      consoleErrors,
      pageErrors,
      warnings: uniqueWarnings,
      warningCount: warningLog.length,
      anomalies,
      render: {
        title: titleRender,
        story: storyRender,
        renderOk,
        canvasNonEmpty,
        webgl2: Boolean(titleRender?.webgl2 && storyRender?.webgl2),
      },
      timeline,
    };
  } finally {
    if (cdp) {
      try {
        cdp.socket.close();
      } catch {}
    }
    if (child) {
      try {
        const exited = new Promise((done) => child.once('exit', done));
        child.kill('SIGTERM');
        await Promise.race([exited, delay(2000)]);
      } catch {}
    }
    await rm(tmpProfile, {recursive: true, force: true}).catch(() => {});
  }
  return product;
}

function printGameReport(result, added) {
  if (!result) {
    console.log('[wave3] Game session failed before producing telemetry.');
    return;
  }
  const render = result.render ?? {};
  console.log(
    `[wave3] ${result.gameKey}: ${result.titleReached ? 'title ok' : 'no title'} | ` +
      `story=${result.storyLines} lines, choices=${result.choicesTaken}, scenes=${result.scenes?.length ?? 0} | ` +
      `config=${result.configOpened ? 'open' : 'fail'} tabs=${result.configTabsToggled} close=${result.configClosed} | ` +
      `backlog=${result.backlogOpened ? 'open' : 'fail'}/${result.backlogClosed} | ` +
      `quick=${result.quickMenuOpened ? 'open' : 'fail'}/${result.quickMenuClosed} | ` +
      `save=${result.saveOpened ? 'open' : 'fail'}/${result.saveClosed} load=${result.loadOpened ? 'open' : 'fail'}/${result.loadClosed}`,
  );
  console.log(
    `[wave3] ${result.gameKey}: webgl2=${Boolean(render.webgl2)} nonEmpty=${Boolean(render.canvasNonEmpty)} ` +
      `present=${render.story?.presentCount ?? render.title?.presentCount ?? 0} pixels=${render.story?.capture?.alphaPixels ?? render.title?.capture?.alphaPixels ?? 0} | ` +
      `consoleErrors=${result.consoleErrors.length} pageErrors=${result.pageErrors.length} ` +
      `warnings=${result.warnings.length} anomalies=${result.anomalies.length} unhandledCmd=${result.unhandledCommands.length} unhandledProp=${result.unhandledProperties.length}`,
  );
  console.log(
    `[wave3] ${result.gameKey}: tags=${result.tagEvents} (cmd=${result.commandEvents} text=${result.textEvents} name=${result.nameEvents}) ` +
      `observed commands=${result.commands.length} properties=${result.properties.length} gameexe=${result.gameexe.length}` +
      (added
        ? ` -> new commands=+${added.commands.length} properties=+${added.properties.length} gameexe=+${added.gameexe.length}`
        : ''),
  );
  if (result.consoleErrors?.length) {
    console.log(
      `[wave3] ${result.gameKey} consoleErrors: ${result.consoleErrors.slice(0, 6).join(' | ')}`,
    );
  }
  if (result.pageErrors?.length) {
    console.log(
      `[wave3] ${result.gameKey} pageErrors: ${result.pageErrors.slice(0, 6).join(' | ')}`,
    );
  }
  if (result.warnings.length) {
    console.log(
      `[wave3] ${result.gameKey} warnings: ${result.warnings.slice(0, 8).join(' | ')}${result.warnings.length > 8 ? ` (+${result.warnings.length - 8} more)` : ''}`,
    );
  }
  if (result.anomalies.length) {
    console.log(`[wave3] ${result.gameKey} anomalies:`);
    for (const anomaly of result.anomalies) console.log(`  - ${anomaly}`);
  }
  if (result.unhandledCommands.length) {
    console.log(
      `[wave3] ${result.gameKey} unhandled commands: ` +
        result.unhandledCommands
          .slice(0, 12)
          .map(
            (entry) =>
              `${entry.path}@${entry.scene}:${entry.line}${entry.count > 1 ? `x${entry.count}` : ''}`,
          )
          .join(', ') +
        (result.unhandledCommands.length > 12
          ? ` (+${result.unhandledCommands.length - 12} more)`
          : ''),
    );
  }
  if (result.unhandledProperties.length) {
    console.log(
      `[wave3] ${result.gameKey} unhandled properties: ` +
        result.unhandledProperties
          .slice(0, 12)
          .map(
            (entry) =>
              `${entry.path}@${entry.scene}:${entry.line}${entry.count > 1 ? `x${entry.count}` : ''}`,
          )
          .join(', ') +
        (result.unhandledProperties.length > 12
          ? ` (+${result.unhandledProperties.length - 12} more)`
          : ''),
    );
  }
}

export async function runWave3(options = {}) {
  const config = {
    games: MOUNTED_GAMES.map((game) => game.key),
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: DEFAULT_SITE_DIR,
    browser: process.env.BROWSER_BIN || DEFAULT_BROWSER,
    storyLines: DEFAULT_STORY_LINES,
    write: true,
    ...options,
  };
  if (!Number.isInteger(config.storyLines) || config.storyLines < 15 || config.storyLines > 25)
    throw new Error('storyLines must be an integer between 15 and 25');
  if (!fs.existsSync(config.browser))
    throw new Error(`Browser executable not found: ${config.browser}`);
  if (!fs.existsSync(join(config.siteDir, 'siglus.html')))
    throw new Error(
      `Built site is missing siglus.html in ${config.siteDir}; run npm run build first`,
    );
  const selected = config.games.map((key) => {
    const game = MOUNTED_GAMES.find((entry) => entry.key === key);
    if (!game) throw new Error(`Unknown game key: ${key}`);
    if (!fs.existsSync(game.gameDir))
      throw new Error(`Mounted game directory not found: ${game.gameDir}`);
    const profile = JSON.parse(fs.readFileSync(game.profile, 'utf8'));
    return {...game, profile};
  });

  const runtimeAsset = await findSiglusRuntimeAsset(config.siteDir);
  const baseline = await readObserved(config.observedPath);
  let observed = baseline;
  const server = await createStaticServer({root: config.siteDir});
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const results = [];
  try {
    for (const game of selected) {
      console.log(`\n=== [wave3] ${game.key} (${game.title}) ===`);
      let result;
      try {
        result = await runGameSession({
          game,
          profile: game.profile,
          origin,
          runtimeAsset,
          siteDir: config.siteDir,
          browserPath: config.browser,
          storyLines: config.storyLines,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result = {
          gameKey: game.key,
          gameTitle: game.title,
          elapsedMs: 0,
          titleReached: false,
          fatalError: message,
          titleScene: null,
          storyReady: false,
          storyLines: 0,
          storyTextEvents: 0,
          choicesTaken: 0,
          configOpened: false,
          configTabsToggled: 0,
          configClosed: false,
          backlogOpened: false,
          backlogClosed: false,
          quickMenuOpened: false,
          quickMenuClosed: false,
          saveOpened: false,
          saveClosed: false,
          loadOpened: false,
          loadClosed: false,
          tagEvents: 0,
          commandEvents: 0,
          textEvents: 0,
          nameEvents: 0,
          scenes: [],
          tagCommands: [],
          commands: [],
          properties: [],
          gameexe: [],
          consoleErrors: [],
          pageErrors: [],
          warnings: [],
          warningCount: 0,
          anomalies: [message],
          unhandledCommands: [],
          unhandledProperties: [],
          render: {webgl2: false, canvasNonEmpty: false, renderOk: false},
        };
      }
      const passing =
        !result.fatalError &&
        result.consoleErrors.length === 0 &&
        result.pageErrors.length === 0 &&
        result.render?.webgl2 === true &&
        result.render?.canvasNonEmpty === true;
      let added = null;
      if (passing) {
        const current = await readObserved(config.observedPath);
        const addedCommands = result.commands.filter((key) => !(key in (current.commands ?? {})));
        const addedProperties = result.properties.filter(
          (key) => !(key in (current.properties ?? {})),
        );
        const addedGameexe = result.gameexe.filter((key) => !(key in (current.gameexe ?? {})));
        added = {
          commands: addedCommands,
          properties: addedProperties,
          gameexe: addedGameexe,
        };
        const recordedAt = new Date().toISOString();
        const merged = mergeWave3Observations(current, result, {
          gameKey: game.key,
          mode: WAVE3_MODE,
          recordedAt,
          telemetry: {
            warnings: result.warningCount ?? result.warnings.length,
            unhandledCommands: result.unhandledCommands.length,
            unhandledProperties: result.unhandledProperties.length,
            webgl2: result.render?.webgl2 === true,
            canvasNonEmpty: result.render?.canvasNonEmpty === true,
            storyLines: result.storyLines,
            choicesTaken: result.choicesTaken,
            scenesVisited: result.scenes.length,
          },
        });
        assertObservationPreservation(current, merged);
        if (config.write) {
          await writeObserved(config.observedPath, merged);
          observed = merged;
          console.log(
            `[observe] Recorded ${result.commands.length} cmds, ${result.properties.length} props, ${result.gameexe.length} gameexe keys -> ${config.observedPath} (${game.key}:${WAVE3_MODE})`,
          );
        } else {
          observed = merged;
          console.log(`[observe] Dry run (not written) for ${game.key}:${WAVE3_MODE}`);
        }
      } else {
        console.log(
          `[observe] Skipped telemetry merge for ${game.key}: ` +
            `consoleErrors=${result.consoleErrors.length} pageErrors=${result.pageErrors.length} ` +
            `webgl2=${result.render?.webgl2} canvasNonEmpty=${result.render?.canvasNonEmpty}`,
        );
      }
      printGameReport(result, added);
      results.push({...result, added, passed: passing});
    }
  } finally {
    server.close();
  }
  return {results, observed, baseline};
}

async function main() {
  let options;
  try {
    options = parseWave3Args(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  try {
    const report = await runWave3(options);
    const failed = report.results.filter((result) => !result.passed);
    console.log(
      `\n[wave3] SUMMARY: ${report.results.length - failed.length}/${report.results.length} games passed; ` +
        `baseline commands=${Object.keys(report.baseline.commands ?? {}).length} properties=${Object.keys(report.baseline.properties ?? {}).length} gameexe=${Object.keys(report.baseline.gameexe ?? {}).length}; ` +
        `observed commands=${Object.keys(report.observed.commands ?? {}).length} properties=${Object.keys(report.observed.properties ?? {}).length} gameexe=${Object.keys(report.observed.gameexe ?? {}).length} runs=${Object.keys(report.observed.runs ?? {}).length}`,
    );
    if (failed.length) {
      console.error(`[wave3] Failed games: ${failed.map((result) => result.gameKey).join(', ')}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
