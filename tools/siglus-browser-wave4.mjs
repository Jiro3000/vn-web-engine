#!/usr/bin/env node
/**
 * Wave 4 reusable real-browser SiglusEngine deep E2E verification runner.
 *
 * Drives a headless Brave/Chrome (WebGL2 enabled, muted audio) against
 * `createStaticServer()` for each mounted SiglusEngine game and verifies:
 *   - Extras / Gallery screens (CG viewer landing, configured tabs, BGM
 *     sound-player playback, gallery list drag, return to title) using the
 *     game's `tools/siglus-profiles/*.json` extras config and seeded unlock
 *     flags/cgtable/bgmtable localStorage entries.
 *   - Config volume slider replay (where configured in `crawlReplays`).
 *   - New Game -> live dialogue -> Auto toggle -> Read Skip toggle ->
 *     Ctrl fast-forward -> real Save to slot 1 -> advance 3+ lines ->
 *     real Load slot 1 -> restore snapshot verification -> Backlog open,
 *     wheel scroll, voice replay, optional backlog jump, close.
 *   - Zero console/page errors, live WebGL2, non-empty rendered canvas.
 *
 * Collected commands/properties/Gameexe keys are merged into
 * docs/siglus/browser-observed.json under `<game>:wave4-deep` while preserving
 * every prior run and observed key.
 *
 * Usage:
 *   node tools/siglus-browser-wave4.mjs [options]
 * Options:
 *   --game=<key>[,<key>...]   Mounted game key(s) to run (default: all 5)
 *   --observed=<path>         browser-observed.json path
 *   --site=<path>             Built static site directory
 *   --browser=<path>          Brave/Chrome executable
 *   --no-write                Collect/report without modifying the JSON file
 *   --help                    Print this usage
 *
 * Environment:
 *   BROWSER_BIN               Overrides the Brave executable path
 *   WAVE4_DEBUG               Log detailed UI controls/transitions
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
import {
  DEFAULT_BROWSER,
  DEFAULT_OBSERVED_PATH,
  DEFAULT_SITE_DIR,
  MOUNTED_GAMES,
  OBSERVED_SCHEMA,
  assertObservationPreservation,
} from './siglus-browser-wave3.mjs';

export {
  DEFAULT_BROWSER,
  DEFAULT_OBSERVED_PATH,
  DEFAULT_SITE_DIR,
  MOUNTED_GAMES,
  OBSERVED_SCHEMA,
  assertObservationPreservation,
};

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const WAVE4_MODE = 'wave4-deep';

const WAVE4_EXTRA_KEYS = [
  'extrasConfigured',
  'extrasVerified',
  'extrasLandingScene',
  'extrasTabsVisited',
  'extrasBgmPlayed',
  'extrasDragTested',
  'extrasClosed',
  'configSliderConfigured',
  'configSliderVerified',
  'configSliderChannel',
  'configSliderInitial',
  'configSliderMeasured',
  'autoToggleVerified',
  'skipToggleVerified',
  'fastForwardVerified',
  'saveWroteSlot',
  'saveSlot',
  'saveSlotButtonId',
  'saveLoadRoundTrip',
  'loadRestored',
  'restoredScene',
  'restoredLine',
  'linesAdvancedAfterSave',
  'backlogOpened',
  'backlogWheelScrolled',
  'backlogWheelScrollBefore',
  'backlogWheelScrollAfter',
  'backlogVoiceReplayed',
  'backlogJumped',
  'backlogClosed',
];

const USAGE = `Usage: node tools/siglus-browser-wave4.mjs [options]
Options:
  --game=<key>[,<key>...]   Mounted game key(s) to run (default: all 5)
  --observed=<path>         browser-observed.json path
  --site=<path>             Built static site directory
  --browser=<path>          Brave/Chrome executable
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

export function parseWave4Args(argv = process.argv.slice(2), env = process.env) {
  const options = {
    games: MOUNTED_GAMES.map((game) => game.key),
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: DEFAULT_SITE_DIR,
    browser: env.BROWSER_BIN || DEFAULT_BROWSER,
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
 * Pure merge of one observed deep run into a browser-observed document.
 * Existing runs and command/property/gameexe entries are never removed or
 * overwritten; the new game key is unioned into each observed bucket.
 */
export function mergeWave4Observations(
  existing,
  observation,
  {gameKey, mode = WAVE4_MODE, recordedAt = new Date().toISOString(), telemetry = {}} = {},
) {
  if (!gameKey || typeof gameKey !== 'string')
    throw new Error('mergeWave4Observations requires a gameKey');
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
  const run = {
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
  for (const key of WAVE4_EXTRA_KEYS) {
    if (telemetry[key] !== undefined) run[key] = telemetry[key];
  }
  base.runs[`${gameKey}:${mode}`] = run;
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

function mergedFlagPairs(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const pair of list ?? []) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const index = Number(pair[0]);
      const value = Number(pair[1]);
      if (Number.isFinite(index) && Number.isFinite(value)) map.set(index, value);
    }
  }
  return [...map.entries()];
}

async function runGameSession({game, profile, origin, runtimeAsset, browserPath}) {
  const startedAt = Date.now();
  const tmpProfile = await mkdtemp(join(tmpdir(), `siglus-wave4-${game.key}-`));
  const consoleErrors = [];
  const pageErrors = [];
  const warnings = [];
  const warningLog = [];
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
      if (process.env.WAVE4_DEBUG) console.error(`[debug] failSoft ${label}: ${message}`);
      anomalies.push(`[${label}] ${message}`);
      mark(label, {error: message});
      return fallback;
    }
  };

  const deep = {
    extrasConfigured: Boolean(profile.extras && profile.title?.extraButton),
    extrasVerified: false,
    extrasLandingScene: null,
    extrasTabsVisited: 0,
    extrasBgmPlayed: false,
    extrasDragTested: false,
    extrasClosed: false,
    configSliderConfigured: false,
    configSliderVerified: null,
    configSliderChannel: null,
    configSliderInitial: null,
    configSliderMeasured: null,
    autoToggleVerified: false,
    skipToggleVerified: false,
    fastForwardVerified: false,
    saveWroteSlot: false,
    saveSlot: null,
    saveSlotButtonId: null,
    saveLoadRoundTrip: false,
    loadRestored: false,
    restoredScene: null,
    restoredLine: null,
    linesAdvancedAfterSave: 0,
    backlogOpened: false,
    backlogWheelScrolled: false,
    backlogWheelScrollBefore: null,
    backlogWheelScrollAfter: null,
    backlogVoiceReplayed: false,
    backlogJumped: false,
    backlogClosed: false,
  };
  let storyLines = 0;
  let choicesTaken = 0;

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
      } else if (method === 'Page.javascriptDialogOpening') {
        // Native overwrite/load prompts are hosted via window.confirm in the
        // browser runtime; accept them so CDP input is never blocked.
        void send('Page.handleJavaScriptDialog', {accept: true}).catch(() => {});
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
    const tapAt = async (x, y) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
      await delay(10);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
    };
    const dragFrom = async ({x, y}, dx, dy) => {
      const sx = Math.round(x);
      const sy = Math.round(y);
      await moveMouse(sx, sy);
      await delay(50);
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: sx,
        y: sy,
        button: 'left',
        clickCount: 1,
      });
      try {
        await delay(100);
        for (let step = 1; step <= 8; step++) {
          await delay(35);
          await send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: Math.round(sx + (dx * step) / 8),
            y: Math.round(sy + (dy * step) / 8),
            buttons: 1,
          });
        }
      } finally {
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: Math.round(sx + dx),
          y: Math.round(sy + dy),
          button: 'left',
          clickCount: 1,
        });
      }
    };
    const pressKey = async (key, code, vk) => {
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code,
        windowsVirtualKeyCode: vk,
      });
      await delay(30);
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code,
        windowsVirtualKeyCode: vk,
      });
    };
    const setCtrl = async (down) =>
      send('Input.dispatchKeyEvent', {
        type: down ? 'keyDown' : 'keyUp',
        key: 'Control',
        code: 'ControlLeft',
        windowsVirtualKeyCode: 17,
        modifiers: down ? 2 : 0,
      });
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
        "document.readyState === 'complete' && typeof document.querySelector('#files')?.onchange === 'function' && Boolean(document.getElementById('siglus-surface'))",
        30000,
      ))
    )
      throw new Error('Installation input handler did not initialize');

    await evaluate(`(() => {
      const surface = document.getElementById('siglus-surface');
      window.__siglusObserve = {commands: new Set(), properties: new Set(), gameexe: new Set()};
      window.__wave4 = {
        tags: [], tagEvents: 0, commandEvents: 0, textEvents: 0, nameEvents: 0,
        uniqueCommands: new Set(), uniqueScenes: new Set(),
        audio: {bgm: null, bgmPlaybacks: [], historyVoices: [], voices: [], effects: []},
        historyCalls: [], galleryGroups: new Map(),
      };
      const observe = window.__siglusObserve;
      if (!window.__wave4MapPatched) {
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
        window.__wave4MapPatched = true;
      }
      surface.addEventListener('siglus-tag', ({detail: tag}) => {
        if (!tag) return;
        const state = window.__wave4;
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
      surface.addEventListener('siglus-audio', ({detail}) => {
        if (!detail || typeof detail !== 'object') return;
        const audio = window.__wave4.audio;
        const record = {...detail};
        if (record.channel === 'bgm') {
          audio.bgm = record;
          audio.bgmPlaybacks.push(record);
          if (audio.bgmPlaybacks.length > 48) audio.bgmPlaybacks.shift();
        } else if (record.channel === 'history-voice') {
          audio.historyVoices.push(record);
        } else if (record.channel === 'voice') {
          audio.voices.push(record);
          if (audio.voices.length > 48) audio.voices.shift();
        } else if (record.channel === 'se' && record.frames > 0) {
          audio.effects.push(record.resource);
          if (audio.effects.length > 96) audio.effects.shift();
        }
      });
    })()`);

    await evaluate(`import(${JSON.stringify(origin + runtimeAsset)}).then((m) => {
      window.__runtime = m;
    })`);

    const setGameFolder = async () => {
      const {root: docRoot} = await send('DOM.getDocument', {depth: -1, pierce: true});
      const {nodeId} = await send('DOM.querySelector', {
        nodeId: docRoot.nodeId,
        selector: '#files',
      });
      await send('DOM.setFileInputFiles', {nodeId, files: [game.gameDir]});
    };
    await setGameFolder();
    let playEnabled = false;
    const playDeadline = Date.now() + 180000;
    let nextFolderRetry = Date.now() + 15000;
    while (Date.now() < playDeadline) {
      if (await evaluate("document.querySelector('#play')?.disabled === false")) {
        playEnabled = true;
        break;
      }
      if (Date.now() >= nextFolderRetry) {
        const inputInfo = await evaluate(`(() => {
          const input = document.getElementById('files');
          return {
            files: input?.files?.length ?? 0,
            status: document.getElementById('status')?.textContent ?? '',
          };
        })()`);
        if (inputInfo.files === 0) {
          await setGameFolder().catch(() => {});
        } else if (/No game loaded/i.test(inputInfo.status)) {
          await evaluate(
            'document.getElementById("files")?.dispatchEvent(new Event("change", {bubbles: true}))',
          ).catch(() => {});
        }
        nextFolderRetry = Date.now() + 15000;
      }
      await delay(150);
    }
    if (!playEnabled) {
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
    const extras = profile.extras;
    const systemFlags = mergedFlagPairs(profile.title?.systemFlags, extras?.systemFlags);
    const galleryFlags = mergedFlagPairs(profile.title?.galleryFlags, extras?.galleryFlags);
    await evaluate(`(() => {
      const k = ${JSON.stringify(saveKey)};
      const systemFlags = ${JSON.stringify(systemFlags)};
      const galleryFlags = ${JSON.stringify(galleryFlags)};
      const ex = ${JSON.stringify(extras ?? {})};
      if (systemFlags.length) localStorage.setItem(k + ':system', JSON.stringify(systemFlags));
      if (galleryFlags.length) localStorage.setItem(k + ':gallery', JSON.stringify(galleryFlags));
      if (ex.cgFlags) localStorage.setItem(k + ':cgtable', JSON.stringify(ex.cgFlags));
      if (ex.bgmListened) localStorage.setItem(k + ':bgmtable', JSON.stringify(ex.bgmListened));
      const options = {};
      try {
        const existing = localStorage.getItem(k + ':options');
        if (existing) Object.assign(options, JSON.parse(existing));
      } catch {}
      options.SKIP_UNREAD_MESSAGE_ONOFF = true;
      localStorage.setItem(k + ':options', JSON.stringify(options));
    })()`);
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
      window.__wave4.frame = () => {
        const vm = p.vm;
        const frame = vm?.frames?.at(-1);
        return frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
      };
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
      if (typeof p.groupCommand === 'function') {
        const original = p.groupCommand.bind(p);
        p.groupCommand = function(group, command) {
          const frame = window.__wave4.frame();
          const result = original(group, command);
          if (command === 2 || command === 10) {
            window.__wave4.galleryGroups.set(group, frame?.scene?.name);
          }
          if (command === 4 || command === 5) window.__wave4.galleryGroups.delete(group);
          return result;
        };
      }
      if (typeof p.vm?.callScene === 'function') {
        const original = p.vm.callScene.bind(p.vm);
        p.vm.callScene = function(scene, entry, ...args) {
          if (p.historyTarget) window.__wave4.historyCalls.push([scene, entry]);
          return original(scene, entry, ...args);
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
              ariaPressed: b.getAttribute('aria-pressed') ?? '',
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
            const x = Math.round(r.left + r.width / 2);
            const y = Math.round(r.top + r.height / 2);
            const hit = document.elementFromPoint(x, y);
            sprites.push({
              objectName: el.dataset.siglusObject ?? '',
              rect: {x, y, left: r.left, top: r.top, width: r.width, height: r.height},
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
        const activeGroups = p?.activeGroups ? [...p.activeGroups] : [];
        const galleryScenes = activeGroups
          .map((group) => window.__wave4?.galleryGroups?.get(group))
          .filter((name) => typeof name === 'string');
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
          loaded: p?.root?.dataset?.loaded === 'true',
          savesSize: p?.saves?.size ?? 0,
          selectionReady: p?.display?.selectionInputReady?.() !== false,
          activeGroups,
          cancelGroups: p?.cancelGroups ? [...p.cancelGroups] : [],
          galleryScenes,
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
          skipping: Boolean(p?.skipping || p?.readSkipEnabled || p?.skip),
          ctrlSkip: Boolean(p?.skip),
          autoMode: Boolean(p?.autoEnabled),
          readSkipEnabled: Boolean(p?.readSkipEnabled),
          pendingText: Boolean(p?.pendingText),
          excallAllocated: Boolean(p?.excallAllocated),
          stageRect: sr
            ? {left: sr.left, top: sr.top, width: sr.width, height: sr.height}
            : null,
        };
      })()`);

    const runtimeConfig = await evaluate(`(() => {
      const cfg = window.__runtime.currentPlayer.game.config;
      const out = {};
      for (const key of [
        'SCREEN_SIZE', 'MENU_SCENE', 'START_SCENE', 'CANCEL_SCENE', 'SAVE_SCENE',
        'LOAD_SCENE', 'CONFIG_SCENE', 'MSGBK.LOAD_CALL',
      ]) out[key] = cfg.get(key);
      return out;
    })()`);
    const scenes = {
      title: profile.title?.scene ?? parseSceneName(runtimeConfig.MENU_SCENE, '_titlemenu'),
      config: profile.title?.configScene ?? parseSceneName(runtimeConfig.CONFIG_SCENE, '_config'),
      configEntry:
        profile.title?.configEntryScene ?? parseSceneName(runtimeConfig.CONFIG_SCENE, null),
      cancel: profile.quickMenu?.scene ?? parseSceneName(runtimeConfig.CANCEL_SCENE, '_cancel'),
      save:
        profile.quickMenu?.saveScene ??
        profile.messageMenu?.saveScene ??
        parseSceneName(runtimeConfig.SAVE_SCENE, '_save'),
      load:
        profile.quickMenu?.loadScene ??
        profile.messageMenu?.loadScene ??
        parseSceneName(runtimeConfig.LOAD_SCENE, '_load'),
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
        return candidates.find((candidate) => !onlyClickable || candidate.hitOk);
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
    const matchesExtrasScene = (state, targetScene) =>
      Boolean(targetScene) &&
      (matchesScene(state, targetScene) || (state.galleryScenes ?? []).includes(targetScene));
    const revealMessageBar = async () => {
      const state = await inspectState();
      const rect = state.stageRect;
      if (!rect) return;
      await moveMouse(rect.left + rect.width * 0.5, rect.top + rect.height * 0.97);
      await delay(420);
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
            ? [...new Set(state.sprites.map((sprite) => sprite.objectName))]
            : state.buttons.map((button) => ({
                aria: button.aria,
                ...button.dataset,
                hitOk: button.hitOk,
              }));
        throw new Error(
          `No clickable control for ${label} at ${state.scene}:${state.line} matching ${JSON.stringify(spec)}; available=${JSON.stringify(available).slice(0, 800)}`,
        );
      }
      await moveMouse(control.rect.x, control.rect.y);
      await delay(120);
      const freshState = await inspectState();
      const freshControl = matchControl(freshState, spec, true);
      if (freshControl) control = freshControl;
      await clickAt(control.rect.x, control.rect.y);
      return control;
    };
    const waitControl = async (spec, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        const control = matchControl(state, spec, true);
        if (control) return control;
        await delay(120);
      }
      return undefined;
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
      const readyLine = profile.title?.readyLine;
      if (readyLine !== undefined && state.line !== readyLine) return false;
      if (profile.pointerPolledMenus && !state.inputSampled) return false;
      const startSpec = profile.title?.startButton;
      const start = startSpec
        ? matchControl(state, startSpec, true)
        : state.buttons.find((button) => button.hitOk);
      if (!start) return false;
      if (profile.title?.configButton && !matchControl(state, profile.title.configButton, true))
        return false;
      return true;
    };

    const waitForTitleReady = async (timeoutMs = 20000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (isTitleState(state)) return state;
        if (
          matchesScene(state, scenes.title) &&
          profile.pointerPolledMenus &&
          !state.inputSampled &&
          state.stageRect
        ) {
          await moveMouse(
            state.stageRect.left + state.stageRect.width * 0.5,
            state.stageRect.top + state.stageRect.height * 0.5,
          );
        }
        await delay(120);
      }
      return null;
    };

    const waitUntilTitle = async () => {
      const dlgCfg = profile.title?.dismissDialog;
      let dismissed = false;
      let ctrlHeld = false;
      const setTitleCtrl = async (down) => {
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
        process.env.WAVE4_TITLE_TIMEOUT ??
          profile.title?.startupTimeoutMs ??
          (profile.title?.skipPrologue ? 480000 : 120000),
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
        if (process.env.WAVE4_DEBUG && polls % 20 === 0) {
          console.error(
            '[debug] title-wait=' +
              JSON.stringify({
                scene: state.scene,
                line: state.line,
                pages: state.pages,
                modal: state.systemCallActive,
                waiting: state.waitingForPage,
                buttons: state.buttons.length,
                inputSampled: state.inputSampled,
              }),
          );
        }
        if (dlgCfg && state.scene === dlgCfg.scene && !dismissed) {
          await setTitleCtrl(false);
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
          await setTitleCtrl(false);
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
            await setTitleCtrl(false);
            await clickAt(button.rect.x, button.rect.y);
            continue;
          }
        }
        if (profile.title?.skipPrologue) {
          await setTitleCtrl(true);
          if (polls % 10 === 0) {
            await setTitleCtrl(false);
            await pressKey('Enter', 'Enter', 13);
          }
        } else if (state.scene !== scenes.title && polls > 3 && polls % 4 === 0) {
          await setTitleCtrl(false);
          await pressKey('Enter', 'Enter', 13);
        }
      }
      await setTitleCtrl(false);
      throw new Error(
        `Never reached title ${scenes.title} (last ${lastState?.scene}:${lastState?.line}@${lastState?.pc})`,
      );
    };

    const waitForDialogueReady = async (label, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        const state = await inspectState();
        last = state;
        if (state.errBanner) throw new Error(state.errBanner);
        if (state.autoDialogOpen) {
          await evaluate(
            'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
          );
          continue;
        }
        if (state.waitingForPage && !state.systemCallActive && !state.backlogOpen) return state;
        await delay(120);
      }
      throw new Error(
        `No dialogue checkpoint for ${label} at ${last?.scene}:${last?.line} (modal=${last?.systemCallActive}, waiting=${last?.waitingForPage}, backlog=${last?.backlogOpen})`,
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

    const ensureDialogue = async (label) => {
      const deadline = Date.now() + 12000;
      let stall = 0;
      while (Date.now() < deadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (state.autoDialogOpen) {
          await evaluate(
            'document.querySelector(\'[data-siglus-configuration="auto-mode"]\')?.close()',
          );
          await delay(120);
          continue;
        }
        if (state.backlogOpen) {
          await pressKey('Escape', 'Escape', 27);
          await delay(250);
          continue;
        }
        if (state.systemCallActive) {
          await closeModal(label);
          continue;
        }
        if (state.waitingForPage && !state.systemCallActive && !state.backlogOpen) return state;
        if (state.selectionReady) {
          const choice = state.buttons.find(
            (button) => button.hitOk && button.dataset.siglusChoice !== undefined,
          );
          if (choice) {
            await clickAt(choice.rect.x, choice.rect.y);
            choicesTaken++;
            await delay(250);
            stall = 0;
            continue;
          }
        }
        stall++;
        if (stall % 12 === 0) await pressKey('Enter', 'Enter', 13);
        else await delay(120);
      }
      return waitForDialogueReady(label);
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
            pages: p?.pages ?? 0, textEvents: window.__wave4.textEvents,
          };
        })()`);
        await pressKey('Enter', 'Enter', 13);
        const changedDeadline = Date.now() + 4000;
        while (Date.now() < changedDeadline) {
          await delay(80);
          const after = await evaluate(`(() => {
            const p = window.__runtime.currentPlayer;
            if (!p) return null;
            const vm = p.vm;
            const frame = vm?.frames?.at(-1);
            const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
            return {
              scene: top?.scene?.name ?? null, line: top?.line ?? -1, pc: top?.pc ?? -1,
              pages: p.pages ?? 0, textEvents: window.__wave4.textEvents,
            };
          })()`);
          if (
            after &&
            (after.scene !== before.scene ||
              after.line !== before.line ||
              after.pc !== before.pc ||
              after.pages !== before.pages ||
              after.textEvents !== before.textEvents)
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
      for (const [index, prompt] of (profile.title?.newGamePrompts ?? []).entries()) {
        await runPrompt(prompt, `new-game-${index}`);
      }
    };

    const tabSpec = (item) =>
      item
        ? {
            ...(item.group !== undefined ? {group: item.group} : {}),
            ...(item.buttonId !== undefined ? {id: item.buttonId} : {}),
            ...(item.id !== undefined ? {id: item.id} : {}),
            ...(item.objectName !== undefined ? {objectName: item.objectName} : {}),
          }
        : undefined;

    const waitForExtrasScene = async (targetScene, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (matchesExtrasScene(state, targetScene)) return state;
        await delay(120);
      }
      return null;
    };
    const waitForExtrasStable = async (tab, index, tabs, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        const state = await inspectState();
        last = state;
        if (state.errBanner) throw new Error(state.errBanner);
        const sceneOk = !tab.expectedScene || matchesExtrasScene(state, tab.expectedScene);
        if (sceneOk) {
          if (tab.playback) {
            if (matchControl(state, tab.playback.button, true)) return state;
          } else if (tab.drag) {
            const thumb = matchControl(state, tab.drag.thumb, true);
            const start = matchControl(state, tab.drag.start, true);
            const rows = state.buttons.some((button) => {
              const id = Number(button.dataset.siglusButton);
              return (
                button.hitOk &&
                button.dataset.siglusGroup === String(tab.drag.rows.group) &&
                id >= tab.drag.rows.min &&
                id <= tab.drag.rows.max
              );
            });
            if (thumb && start && rows) return state;
          } else {
            const nextSpec = tabSpec(tabs[index + 1]) ?? tabSpec(profile.extras?.exitButton);
            if (nextSpec) {
              if (matchControl(state, nextSpec, true)) return state;
            } else if (state.buttons.some((button) => button.hitOk)) {
              return state;
            }
          }
        }
        await delay(150);
      }
      return last;
    };

    const titleState = await waitUntilTitle();
    mark('title', {scene: titleState.scene, line: titleState.line, bgm: titleState.bgm});
    if (process.env.WAVE4_DEBUG) {
      console.error(
        '[debug] title=' +
          JSON.stringify({
            scene: titleState.scene,
            line: titleState.line,
            buttons: titleState.buttons.map((b) => ({ds: b.dataset, aria: b.aria, hit: b.hitOk})),
            sprites: titleState.sprites.slice(0, 12).map((s) => s.objectName),
          }),
      );
    }
    const titleRender = await waitRender('title');

    // ---------------------------------------------------------------------
    // Extras / Gallery flow
    // ---------------------------------------------------------------------
    if (profile.extras && profile.title?.extraButton) {
      await failSoft('extras', async () => {
        const ex = profile.extras;
        deep.extrasConfigured = true;
        let state = (await waitForTitleReady(15000)) ?? (await inspectState());
        const extraButton = await waitControl(profile.title.extraButton, 15000);
        if (!extraButton) {
          throw new Error(
            `Extra button unreachable at ${state.scene}:${state.line}; sprites=${JSON.stringify([...new Set(state.sprites.map((s) => s.objectName))])}`,
          );
        }
        await clickAt(extraButton.rect.x, extraButton.rect.y);
        let landingState = null;
        if (ex.expectedScene) {
          let landing = null;
          let lastClick = Date.now();
          let clicks = 1;
          const landingDeadline = Date.now() + 12000;
          while (Date.now() < landingDeadline) {
            const current = await inspectState();
            if (matchesExtrasScene(current, ex.expectedScene)) {
              landing = current;
              break;
            }
            if (
              clicks < 4 &&
              Date.now() - lastClick > 1400 &&
              matchesScene(current, scenes.title)
            ) {
              const retryButton = matchControl(current, profile.title.extraButton, true);
              if (retryButton) {
                if (process.env.WAVE4_DEBUG) {
                  console.error(
                    `[debug] extras-extra-retry=${clicks} state=${JSON.stringify({
                      scene: current.scene,
                      line: current.line,
                      buttons: current.buttons.map((b) => ({
                        ds: b.dataset,
                        aria: b.aria,
                        hit: b.hitOk,
                      })),
                    })}`,
                  );
                }
                await clickAt(retryButton.rect.x, retryButton.rect.y);
                clicks++;
                lastClick = Date.now();
              }
            }
            await delay(150);
          }
          if (!landing) {
            const last = await inspectState();
            throw new Error(
              `Expected extras landing ${ex.expectedScene}, reached ${last.scene}:${last.line} (groups=${JSON.stringify(last.activeGroups)}) buttons=${JSON.stringify(last.buttons.map((b) => ({ds: b.dataset, aria: b.aria, hit: b.hitOk}))).slice(0, 700)}`,
            );
          }
          landingState = landing;
        } else {
          await delay(700);
          landingState = await inspectState();
        }
        deep.extrasLandingScene = landingState.scene;
        if (process.env.WAVE4_DEBUG) {
          console.error(
            '[debug] extras-landing=' +
              JSON.stringify({
                scene: landingState.scene,
                line: landingState.line,
                gallery: landingState.galleryScenes,
                buttons: landingState.buttons.map((b) => ({ds: b.dataset, aria: b.aria})),
                sprites: [...new Set(landingState.sprites.map((s) => s.objectName))],
              }),
          );
        }
        let entryOk = true;
        if (ex.entryScene) {
          entryOk = await evaluate(`(() => {
            const vm = window.__runtime?.currentPlayer?.vm;
            return Boolean(vm?.frames.some((frame) =>
              (vm.sceneJumps.get(frame) ?? frame).scene.name === ${JSON.stringify(ex.entryScene)}));
          })()`);
        }
        const readySpec = tabSpec(ex.tabs?.[0]) ?? tabSpec(ex.exitButton);
        {
          const deadline = Date.now() + 20000;
          let ready = false;
          let last = null;
          while (Date.now() < deadline) {
            last = await inspectState();
            const ok = readySpec
              ? Boolean(matchControl(last, readySpec, true))
              : last.buttons.some((button) => button.hitOk);
            if (ok) {
              ready = true;
              break;
            }
            await delay(200);
          }
          if (!ready) {
            throw new Error(
              `Timed out waiting for extras controls: ${JSON.stringify({
                scene: last?.scene,
                line: last?.line,
                groups: last?.activeGroups,
                buttons: last?.buttons?.length ?? 0,
                sprites: [...new Set((last?.sprites ?? []).map((s) => s.objectName))],
              })}`,
            );
          }
          await delay(300);
        }
        let tabsVisited = 0;
        const tabs = ex.tabs ?? [];
        for (const [tabIndex, tab] of tabs.entries()) {
          const tabLabel = tab.expectedScene ?? tab.expectedObject ?? 'tab';
          const spec = tabSpec(tab);
          await failSoft(`extras-tab-${tabLabel}`, async () => {
            if (process.env.WAVE4_DEBUG) {
              const beforeTab = await inspectState();
              console.error(
                '[debug] extras-tab-start=' +
                  JSON.stringify({
                    tabLabel,
                    spec,
                    scene: beforeTab.scene,
                    gallery: beforeTab.galleryScenes,
                    buttons: beforeTab.buttons.map((b) => ({ds: b.dataset, aria: b.aria})),
                  }),
              );
            }
            if (!(await waitControl(spec, 12000))) {
              const waiting = await inspectState();
              throw new Error(
                `Extras tab control unreachable at ${waiting.scene}:${waiting.line} matching ${JSON.stringify(spec)}; sprites=${JSON.stringify([...new Set(waiting.sprites.map((s) => s.objectName))])}`,
              );
            }
            await clickControl(`extras-${tabLabel}`, spec);
            if (tab.expectedObject) {
              const target = tab.expectedObject.toLowerCase();
              const ok = await waitFor(
                `Boolean([...document.querySelectorAll('#siglus-surface [data-siglus-object]')].find((el) => el.dataset.siglusObject?.toLowerCase() === ${JSON.stringify(target)} && getComputedStyle(el).display !== 'none' && Number(getComputedStyle(el).opacity) > 0.05))`,
                10000,
              );
              if (!ok) throw new Error(`Expected object ${tab.expectedObject}`);
            } else if (tab.expectedScene && !(await waitForExtrasScene(tab.expectedScene, 12000))) {
              const reached = await inspectState();
              throw new Error(
                `Expected ${tab.expectedScene}, reached ${reached.scene}:${reached.line} (groups=${JSON.stringify(reached.activeGroups)}, gallery=${JSON.stringify(reached.galleryScenes)})`,
              );
            }
            const settledTab = await waitForExtrasStable(tab, tabIndex, tabs, 15000);
            await delay(250);
            if (process.env.WAVE4_DEBUG) {
              const afterTab = await inspectState();
              console.error(
                '[debug] extras-tab-after=' +
                  JSON.stringify({
                    tabLabel,
                    scene: afterTab.scene,
                    line: afterTab.line,
                    gallery: afterTab.galleryScenes,
                    buttons: afterTab.buttons.map((b) => ({ds: b.dataset, aria: b.aria})),
                    sprites: [...new Set(afterTab.sprites.map((s) => s.objectName))],
                  }),
              );
            }
            tabsVisited++;
            if (tab.playback) {
              const {button, resource} = tab.playback;
              await clickControl(`extras-${tabLabel}-playback`, button);
              const played = `(() => {
                const list = window.__wave4.audio.bgmPlaybacks ?? [];
                return list.some((entry) => entry.resource === ${JSON.stringify(resource)} && entry.frames > 0);
              })()`;
              if (!(await waitFor(played, 10000)))
                throw new Error(`BGM ${resource} did not play from ${tabLabel}`);
              deep.extrasBgmPlayed = true;
            }
            if (tab.drag) {
              const dragDeadline = Date.now() + 8000;
              let before = await inspectState();
              let thumb = matchControl(before, tab.drag.thumb, true);
              let start = matchControl(before, tab.drag.start, true);
              while (Date.now() < dragDeadline && (!thumb || !start)) {
                await delay(200);
                before = await inspectState();
                thumb = matchControl(before, tab.drag.thumb, true);
                start = matchControl(before, tab.drag.start, true);
              }
              const visibleRows = (stateArg) =>
                stateArg.buttons.flatMap((button) => {
                  const id = Number(button.dataset.siglusButton);
                  return button.hitOk &&
                    button.dataset.siglusGroup === String(tab.drag.rows.group) &&
                    id >= tab.drag.rows.min &&
                    id <= tab.drag.rows.max
                    ? [id]
                    : [];
                });
              const rowsBefore = visibleRows(before);
              if (!thumb || !start || rowsBefore.length === 0) {
                throw new Error(
                  `Slider or list is unreachable for ${tabLabel}: scene=${before.scene} thumb=${Boolean(thumb)} start=${Boolean(start)} rows=${JSON.stringify(rowsBefore)} buttons=${JSON.stringify(before.buttons.map((b) => ({ds: b.dataset, aria: b.aria, hit: b.hitOk}))).slice(0, 900)}`,
                );
              }
              const dy = (tab.drag.deltaY * before.stageRect.height) / 1080;
              await dragFrom(start.rect, 0, dy);
              await delay(450);
              const after = await inspectState();
              const rowsAfter = visibleRows(after);
              const moved = matchControl(after, tab.drag.thumb, true);
              if (
                !moved ||
                moved.rect.top <= thumb.rect.top ||
                !rowsAfter.some((id) => !rowsBefore.includes(id))
              ) {
                throw new Error(
                  `Drag did not move the slider and reveal later rows (${JSON.stringify(rowsBefore)} -> ${JSON.stringify(rowsAfter)})`,
                );
              }
              deep.extrasDragTested = true;
            }
            if (tab.returnToScene) {
              if (tab.returnButton)
                await clickControl(`extras-${tabLabel}-return`, tab.returnButton);
              else await rightClickStage();
              if (!(await waitForExtrasScene(tab.returnToScene, 12000))) {
                const reached = await inspectState();
                throw new Error(
                  `${tabLabel} did not return to ${tab.returnToScene} (at ${reached.scene}:${reached.line})`,
                );
              }
              await delay(250);
            }
          });
        }
        if (ex.exitButton) {
          if (!(await waitControl(ex.exitButton, 12000))) {
            const waiting = await inspectState();
            throw new Error(
              `Extras exit unreachable at ${waiting.scene}:${waiting.line} matching ${JSON.stringify(ex.exitButton)}; sprites=${JSON.stringify([...new Set(waiting.sprites.map((s) => s.objectName))])}`,
            );
          }
          await clickControl('extras-exit', ex.exitButton);
        } else await rightClickStage();
        if (!(await waitForExtrasScene(scenes.title, 20000))) {
          const end = await inspectState();
          throw new Error(`Extras did not return to ${scenes.title} (at ${end.scene}:${end.line})`);
        }
        deep.extrasClosed = true;
        deep.extrasTabsVisited = tabsVisited;
        const landingOk = !ex.expectedScene || matchesExtrasScene(landingState, ex.expectedScene);
        deep.extrasVerified =
          landingOk && entryOk && tabsVisited === (ex.tabs?.length ?? 0) && deep.extrasClosed;
        await delay(250);
        await waitForTitleReady(15000);
        mark('extras', {
          landing: deep.extrasLandingScene,
          tabs: tabsVisited,
          bgm: deep.extrasBgmPlayed,
          drag: deep.extrasDragTested,
          verified: deep.extrasVerified,
        });
      });
      if (!deep.extrasClosed) {
        await failSoft('extras-recover', async () => {
          await pressKey('Escape', 'Escape', 27);
          await delay(250);
          await rightClickStage();
          await delay(400);
          const recovered = await waitForTitleReady(10000);
          if (!recovered) throw new Error('Could not recover to title after extras');
        });
      }
    }

    // ---------------------------------------------------------------------
    // Config volume slider replay (where configured)
    // ---------------------------------------------------------------------
    const volumeReplay = Object.values(profile.crawlReplays ?? {}).find(
      (entry) =>
        Array.isArray(entry?.interactions) &&
        entry.interactions.some((interaction) => interaction.volumeSlider),
    );
    deep.configSliderConfigured = Boolean(volumeReplay);
    if (volumeReplay) {
      await failSoft('config-slider', async () => {
        if (!(await waitForTitleReady(15000))) throw new Error('Title not ready for config slider');
        const openSpec = volumeReplay.startButton ?? profile.title?.configButton;
        if (openSpec) await clickControl('config-slider-open', openSpec);
        const first = volumeReplay.interactions[0];
        if (
          first?.scene &&
          !(await (async () => {
            const deadline = Date.now() + (profile.title?.configTimeoutMs ?? 40000);
            while (Date.now() < deadline) {
              const state = await inspectState();
              if (matchesScene(state, first.scene)) return true;
              await delay(150);
            }
            return false;
          })())
        ) {
          const last = await inspectState();
          throw new Error(
            `Config scene ${first.scene} did not open (last ${last.scene}:${last.line})`,
          );
        }
        for (const [index, interaction] of volumeReplay.interactions.entries()) {
          if (interaction.scene) {
            const deadline = Date.now() + 15000;
            let matched = false;
            while (Date.now() < deadline) {
              const state = await inspectState();
              if (matchesScene(state, interaction.scene)) {
                matched = true;
                break;
              }
              await delay(120);
            }
            if (!matched)
              throw new Error(`Config interaction ${index} scene ${interaction.scene} missing`);
          }
          const state = await inspectState();
          let control = interaction.button
            ? matchControl(state, interaction.button, true)
            : undefined;
          if (!control && interaction.objectName) {
            const target = interaction.objectName.toLowerCase();
            control =
              state.buttons.find(
                (button) =>
                  (button.dataset.siglusObject ?? '').toLowerCase() === target && button.hitOk,
              ) ?? state.sprites.find((sprite) => sprite.objectName.toLowerCase() === target);
          }
          if (interaction.volumeSlider) {
            if (!control) {
              throw new Error(
                `Missing volume slider control for interaction ${index}; available=${JSON.stringify(
                  state.buttons.map((button) => ({
                    ...button.dataset,
                    aria: button.aria,
                    hitOk: button.hitOk,
                  })),
                ).slice(0, 800)}`,
              );
            }
            const {channel, deltaX} = interaction.volumeSlider;
            const levelExpr = `window.__runtime.currentPlayer.audio.level(${JSON.stringify(channel)})`;
            const initial = await evaluate(levelExpr);
            const dx = (deltaX * state.stageRect.width) / 1920;
            await dragFrom(control.rect, dx, 0);
            if (!(await waitFor(`${levelExpr} !== ${JSON.stringify(initial)}`, 3000)))
              throw new Error(`${channel} volume stayed at ${initial} after slider drag`);
            const measured = await evaluate(levelExpr);
            if (!(deltaX < 0 ? measured < initial : measured > initial))
              throw new Error(
                `${channel} volume moved in the wrong direction (${initial} -> ${measured})`,
              );
            deep.configSliderChannel = channel;
            deep.configSliderInitial = initial;
            deep.configSliderMeasured = measured;
            deep.configSliderVerified = true;
            await delay(200);
          } else if (control) {
            await clickAt(control.rect.x, control.rect.y);
            await delay(350);
          } else if (interaction.rightClick) {
            await rightClickStage();
            await delay(350);
          } else {
            throw new Error(
              `No clickable control for config interaction ${index}: ${JSON.stringify(interaction)}`,
            );
          }
          if (interaction.nextScene) {
            const deadline = Date.now() + 10000;
            let reached = false;
            while (Date.now() < deadline) {
              const next = await inspectState();
              if (matchesScene(next, interaction.nextScene)) {
                reached = true;
                break;
              }
              await delay(120);
            }
            if (!reached)
              throw new Error(`Config interaction ${index} did not reach ${interaction.nextScene}`);
          } else {
            await delay(250);
          }
        }
        if (!(await waitForTitleReady(10000))) throw new Error('Title not restored after config');
        mark('config-slider', {
          channel: deep.configSliderChannel,
          initial: deep.configSliderInitial,
          measured: deep.configSliderMeasured,
          verified: deep.configSliderVerified,
        });
      });
      if (!deep.configSliderVerified) {
        await failSoft('config-slider-recover', async () => {
          await closeModal('config-slider-recover', scenes.title);
          const recovered = await waitForTitleReady(10000);
          if (!recovered) throw new Error('Could not recover to title after config slider');
        });
      }
    }

    // ---------------------------------------------------------------------
    // Deep gameplay: New Game -> live dialogue
    // ---------------------------------------------------------------------
    if (!(await waitForTitleReady(15000))) {
      const last = await inspectState();
      throw new Error(`Title not ready for New Game (at ${last.scene}:${last.line})`);
    }
    const startState = await inspectState();
    const startSpec = profile.title?.startButton;
    const startButton = startSpec
      ? matchControl(startState, startSpec, true)
      : startState.buttons.find((button) => button.hitOk);
    if (!startButton) {
      throw new Error(
        `No clickable start button at ${startState.scene}:${startState.line} (${JSON.stringify(startSpec)})`,
      );
    }
    await clickAt(startButton.rect.x, startButton.rect.y);
    await delay(250);
    await runNewGamePrompts();
    mark('new-game-started');

    let storyReady = false;
    let liveState = null;
    let readyChoices = 0;
    const readyDeadline = Date.now() + Math.max(45000, profile.gameplay?.waitTimeoutMs ?? 45000);
    let lastReadyState = null;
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
        choicesTaken++;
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
        liveState = state;
        break;
      }
      await delay(150);
      readyStall++;
      if (!state.waitingForPage && readyStall >= 14) {
        await pressKey('Enter', 'Enter', 13);
        readyStall = 0;
      }
    }
    if (!storyReady) {
      throw new Error(
        `Never reached live dialogue (last ${lastReadyState?.scene}:${lastReadyState?.line}@${lastReadyState?.pc})`,
      );
    }
    mark('story-ready', {
      scene: liveState.scene,
      line: liveState.line,
      pages: liveState.pages,
      dialogue: Boolean(liveState.dialogue),
    });
    if (process.env.WAVE4_DEBUG) {
      console.error(
        '[debug] live-state=' +
          JSON.stringify({
            scene: liveState.scene,
            line: liveState.line,
            speaker: liveState.speaker,
            bgm: liveState.bgm,
            buttons: liveState.buttons.map((b) => ({
              ds: b.dataset,
              aria: b.aria,
              pressed: b.ariaPressed,
              hit: b.hitOk,
            })),
          }),
      );
    }
    let lastPages = (await inspectState()).pages;
    const countPageAdvance = async (label) => {
      const state = await inspectState();
      if (state.pages > lastPages) {
        storyLines += state.pages - lastPages;
        lastPages = state.pages;
      } else if (state.pages < lastPages) {
        // Load resets/recounts page positions; resync the counter.
        lastPages = state.pages;
      }
      if (process.env.WAVE4_DEBUG) console.error(`[debug] ${label} pages=${state.pages}`);
      return state;
    };

    // ---------------------------------------------------------------------
    // Auto / Read Skip / Ctrl fast-forward toggles
    // ---------------------------------------------------------------------
    const waitActionButton = async (action, {pressed = null, timeoutMs = 4000} = {}) => {
      const deadline = Date.now() + timeoutMs;
      let lastMove = 0;
      while (Date.now() < deadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        const matching = state.buttons.filter(
          (button) =>
            button.dataset.siglusAction === action &&
            button.hitOk &&
            (pressed === null || button.ariaPressed === String(pressed)),
        );
        if (matching.length) return matching[0];
        if (state.stageRect && Date.now() - lastMove > 250) {
          await moveMouse(
            state.stageRect.left + state.stageRect.width * 0.5,
            state.stageRect.top + state.stageRect.height * 0.97,
          );
          lastMove = Date.now();
        }
        await delay(120);
      }
      return undefined;
    };

    await failSoft('auto-toggle', async () => {
      await ensureDialogue('auto-toggle-prep');
      const autoOnButton = await waitActionButton('auto_mode', {timeoutMs: 4000});
      if (!autoOnButton) throw new Error('No clickable auto_mode message button');
      await clickAt(autoOnButton.rect.x, autoOnButton.rect.y);
      if (!(await waitFor('window.__runtime.currentPlayer?.autoEnabled === true', 3000))) {
        throw new Error('Auto mode did not enable after message button click');
      }
      const autoOffButton =
        (await waitActionButton('auto_mode', {pressed: 'true', timeoutMs: 2500})) ??
        (await waitActionButton('auto_mode', {timeoutMs: 2500}));
      if (!autoOffButton) throw new Error('No clickable active auto_mode message button to stop');
      await clickAt(autoOffButton.rect.x, autoOffButton.rect.y);
      if (!(await waitFor('window.__runtime.currentPlayer?.autoEnabled === false', 3000))) {
        throw new Error('Auto mode did not stop after message button click');
      }
      deep.autoToggleVerified = true;
      await countPageAdvance('auto-toggle');
    });

    await failSoft('skip-toggle', async () => {
      await ensureDialogue('skip-toggle-prep');
      const skipOnButton = await waitActionButton('read_skip', {
        pressed: 'false',
        timeoutMs: 4000,
      });
      if (!skipOnButton) throw new Error('No clickable read_skip (off) message button');
      await clickAt(skipOnButton.rect.x, skipOnButton.rect.y);
      const enabled = await waitFor(
        `(() => {
          const p = window.__runtime.currentPlayer;
          return p?.readSkipEnabled === true || p?.skipping === true;
        })()`,
        3000,
      );
      if (!enabled) throw new Error('Read Skip did not enable after message button click');
      await delay(250);
      // Read Skip advances pages rapidly, so tap the active message button
      // without hover delays and re-check the player state after every tap.
      const stopDeadline = Date.now() + 8000;
      let stopped = false;
      let stopInfo = null;
      while (Date.now() < stopDeadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        const skipButtons = state.buttons.filter(
          (button) => button.dataset.siglusAction === 'read_skip' && button.hitOk,
        );
        const skipOffButton =
          skipButtons.find((button) => button.ariaPressed === 'true') ?? skipButtons[0];
        if (skipOffButton) {
          await tapAt(skipOffButton.rect.x, skipOffButton.rect.y);
        } else {
          await delay(40);
        }
        stopInfo = await evaluate(`(() => {
          const p = window.__runtime.currentPlayer;
          return {
            readSkip: Boolean(p?.readSkipEnabled),
            skipping: Boolean(p?.skipping),
            ctrl: Boolean(p?.skip),
            pages: p?.pages ?? 0,
          };
        })()`);
        if (!stopInfo.readSkip && !stopInfo.skipping && !stopInfo.ctrl) {
          stopped = true;
          break;
        }
        await delay(30);
      }
      if (!stopped)
        throw new Error(
          `Read Skip did not stop after active button tap: ${JSON.stringify(stopInfo)}`,
        );
      deep.skipToggleVerified = true;
      await countPageAdvance('skip-toggle');
      await ensureDialogue('skip-toggle-done');
    });

    await failSoft('fast-forward', async () => {
      await ensureDialogue('fast-forward-prep');
      await setCtrl(true);
      let active = false;
      try {
        active = await waitFor(
          `(() => {
            const p = window.__runtime.currentPlayer;
            return p?.skip === true || p?.skipping === true;
          })()`,
          2500,
        );
        await delay(350);
      } finally {
        await setCtrl(false);
      }
      const stopped = await waitFor(
        `(() => {
          const p = window.__runtime.currentPlayer;
          return !p?.skip && !p?.readSkipEnabled && !p?.skipping;
        })()`,
        5000,
      );
      if (!active) throw new Error('Control fast-forward did not activate');
      if (!stopped) throw new Error('Control fast-forward did not stop on key release');
      deep.fastForwardVerified = true;
      await countPageAdvance('fast-forward');
      await ensureDialogue('fast-forward-done');
    });

    // ---------------------------------------------------------------------
    // Save -> advance 3+ lines -> Load round-trip
    // ---------------------------------------------------------------------
    const quickMenuReady = (state, beforeScene) => {
      if (!state.systemCallActive && state.scene === beforeScene) return false;
      if (!state.systemCallActive && state.activeGroups.length === 0)
        return state.scene !== beforeScene;
      if (state.systemCallActive && state.scene !== beforeScene) return true;
      if (state.activeGroups.length > 0 || state.cancelGroups.length > 0) return true;
      if (profile.pointerPolledMenus && state.inputSampled) return true;
      const group = profile.quickMenu?.group;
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
          return await inspectState();
        }
        await delay(100);
      }
      throw new Error(
        `Quick menu did not open for ${label} (last ${last?.scene}:${last?.line}, modal=${last?.systemCallActive}, groups=${JSON.stringify(last?.activeGroups)})`,
      );
    };
    const quickControl = (state, specOrId) => {
      if (typeof specOrId === 'object' && specOrId !== null)
        return matchControl(state, specOrId, true);
      return matchControl(state, {group: profile.quickMenu?.group, id: specOrId}, true);
    };
    const waitForSceneState = async (sceneName, timeoutMs = 10000, group = undefined) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        last = await inspectState();
        if (last.errBanner) throw new Error(last.errBanner);
        if (
          matchesScene(last, sceneName) ||
          (group !== undefined && last.activeGroups.includes(Number(group)))
        )
          return last;
        await delay(120);
      }
      return last;
    };
    const openScreenForAction = async (action) => {
      const sceneName = action === 'save' ? scenes.save : scenes.load;
      const mm = profile.messageMenu;
      const qm = profile.quickMenu;
      if (mm?.[action]) {
        await ensureDialogue(`${action}-prep`);
        await clickControl(`${action}-open`, mm[action]);
        const opened = await waitForSceneState(sceneName, 12000);
        if (!matchesScene(opened, sceneName) && !opened?.systemCallActive) {
          throw new Error(`Expected ${sceneName} for ${action}, reached ${opened?.scene}`);
        }
        await delay(450);
        return {mode: 'message-menu'};
      }
      if (qm && (qm.saveButton ?? qm.saveButtonId) !== undefined) {
        await openQuickMenu(`${action}-quick`);
        const spec =
          action === 'save'
            ? (qm.saveButton ?? qm.saveButtonId)
            : (qm.loadButton ?? qm.loadButtonId);
        const controlDeadline = Date.now() + 8000;
        let state = await inspectState();
        let control = quickControl(state, spec);
        while (!control && Date.now() < controlDeadline) {
          await delay(120);
          state = await inspectState();
          control = quickControl(state, spec);
        }
        if (!control) {
          throw new Error(
            `Missing clickable ${action} quick-menu control ${JSON.stringify(spec)}; available=${JSON.stringify(
              state.buttons
                .filter((button) => button.hitOk)
                .map((button) => ({...button.dataset, aria: button.aria})),
            ).slice(0, 700)}`,
          );
        }
        await clickAt(control.rect.x, control.rect.y);
        const opened = await waitForSceneState(sceneName, 12000, qm.slotGroup);
        if (
          !matchesScene(opened, sceneName) &&
          !(qm.slotGroup !== undefined && opened.activeGroups.includes(Number(qm.slotGroup))) &&
          !opened?.systemCallActive
        ) {
          throw new Error(`Expected ${sceneName} for ${action}, reached ${opened?.scene}`);
        }
        await delay(450);
        return {mode: 'quick-menu'};
      }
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
      return {mode: 'mwnd-action'};
    };

    const dialogOpen = (state, dialog) => {
      if (!dialog) return false;
      if (dialog.objectName) {
        const target = dialog.objectName.toLowerCase();
        return Boolean(
          state.buttons.some(
            (button) =>
              (button.dataset.siglusObject ?? '').toLowerCase() === target && button.hitOk,
          ) || state.sprites.some((sprite) => sprite.objectName.toLowerCase() === target),
        );
      }
      if (dialog.scene && matchesScene(state, dialog.scene)) return true;
      if (dialog.group !== undefined && state.activeGroups.includes(Number(dialog.group)))
        return true;
      return false;
    };
    const confirmIfOpen = async (dialog, label, accept = true) => {
      if (!dialog) return false;
      const state = await inspectState();
      if (!dialogOpen(state, dialog)) return false;
      await delay(220);
      let targetSpec = accept ? dialog.yesButton : dialog.noButton;
      if (!targetSpec) {
        const aria = accept ? dialog.yesAria : dialog.noAria;
        targetSpec = {
          ...(dialog.group !== undefined ? {group: dialog.group} : {}),
          ...(aria !== undefined ? {aria} : {id: accept ? 1 : 2}),
        };
      }
      const control =
        (await waitControl(targetSpec, 6000)) ??
        matchControl(await inspectState(), targetSpec, true);
      if (!control) {
        const current = await inspectState();
        throw new Error(
          `No clickable ${accept ? 'yes' : 'no'} button for ${label} dialog; available=${JSON.stringify(
            current.buttons.map((button) => ({
              ...button.dataset,
              aria: button.aria,
              hitOk: button.hitOk,
            })),
          ).slice(0, 700)}`,
        );
      }
      await clickAt(control.rect.x, control.rect.y);
      await delay(200);
      return true;
    };

    const findSlotControl = (state, action, explicitSpec) => {
      if (explicitSpec) {
        const matched = matchControl(state, explicitSpec, true);
        if (matched) return matched;
      }
      const qm = profile.quickMenu;
      const mm = profile.messageMenu;
      const min = Number(qm?.slotButtonMin ?? mm?.slotButtonMin ?? 0);
      const max = Number(qm?.slotButtonMax ?? mm?.slotButtonMax ?? 15);
      const slotGroup = qm?.slotGroup;
      const candidates = state.buttons.filter((button) => {
        const id = Number(button.dataset.siglusButton);
        if (!button.hitOk || !Number.isInteger(id) || id < min || id > max) return false;
        if (slotGroup !== undefined && button.dataset.siglusGroup !== String(slotGroup))
          return false;
        if (button.dataset.siglusAction !== undefined) return false;
        return true;
      });
      candidates.sort(
        (left, right) => Number(left.dataset.siglusButton) - Number(right.dataset.siglusButton),
      );
      return (
        candidates.find((button) => Number(button.dataset.siglusButton) === 1) ?? candidates[0]
      );
    };
    const waitSlotControl = async (action, timeoutMs, explicitSpec) => {
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        last = await inspectState();
        if (last.errBanner) throw new Error(last.errBanner);
        const control = findSlotControl(last, action, explicitSpec);
        if (control) return {state: last, control};
        await delay(140);
      }
      return {state: last, control: undefined};
    };

    let beforeSave = null;
    let restoredState = null;
    let savedSlotSpec = null;
    await failSoft('save-load-roundtrip', async () => {
      await ensureDialogue('save-load-prep');
      beforeSave = await inspectState();
      if (!beforeSave.savePoint) beforeSave = await waitForDialogueReady('save-load-savepoint');
      const savesBefore = await evaluate('window.__runtime.currentPlayer.saves.size');
      const savedPageBefore = await evaluate(
        'window.__runtime.currentPlayer.root.dataset.savedPage ?? null',
      );
      await openScreenForAction('save');
      const qm = profile.quickMenu;
      const saveSpec = qm?.slotButton;
      const {state: saveState, control: slot} = await waitSlotControl('save', 15000, saveSpec);
      if (!slot) {
        throw new Error(
          `No clickable save slot at ${saveState?.scene}:${saveState?.line}; buttons=${JSON.stringify(
            (saveState?.buttons ?? []).map((button) => ({
              ...button.dataset,
              aria: button.aria,
              hitOk: button.hitOk,
            })),
          ).slice(0, 900)}`,
        );
      }
      deep.saveSlot = 1;
      deep.saveSlotButtonId =
        slot.dataset.siglusButton ?? slot.dataset.siglusObject ?? slot.aria ?? null;
      savedSlotSpec = saveSpec ?? {
        ...(slot.dataset.siglusGroup !== undefined ? {group: slot.dataset.siglusGroup} : {}),
        ...(slot.dataset.siglusButton !== undefined ? {id: slot.dataset.siglusButton} : {}),
      };
      const saveDialog = qm?.confirmDialog ?? profile.messageMenu?.confirmDialog ?? null;
      await clickAt(slot.rect.x, slot.rect.y);
      let saved = false;
      const saveDeadline = Date.now() + 12000;
      while (Date.now() < saveDeadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (dialogOpen(state, saveDialog)) {
          if (await confirmIfOpen(saveDialog, 'save-slot', true)) continue;
        }
        const progress = await evaluate(`(() => {
          const p = window.__runtime.currentPlayer;
          const savedPage = p?.root?.dataset?.savedPage ?? null;
          return {
            saves: p?.saves?.size ?? 0,
            savedPage,
          };
        })()`);
        if (progress.saves > savesBefore || progress.savedPage !== savedPageBefore) {
          saved = true;
          break;
        }
        await delay(120);
      }
      if (!saved) throw new Error('Save slot click did not write a checkpoint');
      deep.saveWroteSlot = true;
      await closeModal('save-close');
      await ensureDialogue('after-save');

      // Advance 3+ real dialogue lines.
      const advanceDeadline = Date.now() + 45000;
      let advances = 0;
      let lastCountedPages = beforeSave.pages ?? 0;
      while (advances < 3 && Date.now() < advanceDeadline) {
        let state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (
          state.waitingForPage &&
          !state.systemCallActive &&
          !state.backlogOpen &&
          (state.pages ?? 0) > lastCountedPages
        ) {
          const delta = state.pages - lastCountedPages;
          advances += delta;
          storyLines += delta;
          lastCountedPages = state.pages;
          if (advances >= 3) break;
        }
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
          continue;
        }
        if (!state.waitingForPage) {
          await pressKey('Enter', 'Enter', 13);
          await delay(180);
          continue;
        }
        const beforeKey = await evaluate(`(() => {
          const p = window.__runtime.currentPlayer;
          const vm = p.vm;
          const frame = vm.frames.at(-1);
          const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
          return {
            scene: top?.scene?.name ?? null,
            line: top?.line ?? -1,
            pc: top?.pc ?? -1,
            pages: p.pages ?? 0,
            textEvents: window.__wave4.textEvents,
          };
        })()`);
        await pressKey('Enter', 'Enter', 13);
        const keyDeadline = Date.now() + 8000;
        let changed = false;
        while (Date.now() < keyDeadline) {
          await delay(80);
          const after = await evaluate(`(() => {
            const p = window.__runtime.currentPlayer;
            if (!p) return null;
            const vm = p.vm;
            const frame = vm.frames.at(-1);
            const top = frame ? (vm.sceneJumps?.get(frame) ?? frame) : undefined;
            return {
              scene: top?.scene?.name ?? null,
              line: top?.line ?? -1,
              pc: top?.pc ?? -1,
              pages: p.pages ?? 0,
              textEvents: window.__wave4.textEvents,
              waiting: Boolean(p.waitingForPage),
              modal: Boolean(p.systemCallActive),
              choice: Boolean(document.querySelector('#siglus-surface button[data-siglus-choice]')),
            };
          })()`);
          if (!after) continue;
          if (
            after.scene !== beforeKey.scene ||
            after.line !== beforeKey.line ||
            after.pc !== beforeKey.pc ||
            after.pages !== beforeKey.pages ||
            after.textEvents !== beforeKey.textEvents ||
            after.modal ||
            after.choice
          ) {
            changed = true;
            state = await inspectState();
            if (state.waitingForPage && !state.systemCallActive && !state.backlogOpen) {
              const currentPages = state.pages ?? after.pages ?? lastCountedPages;
              const pageDelta = Math.max(1, currentPages - lastCountedPages);
              advances += pageDelta;
              storyLines += pageDelta;
              lastCountedPages = Math.max(lastCountedPages, currentPages);
            }
            break;
          }
        }
        if (!changed) {
          await pressKey('Enter', 'Enter', 13);
        }
        await delay(80);
      }
      if (advances < 3) {
        throw new Error(`Only advanced ${advances} lines after save (expected 3+)`);
      }
      deep.linesAdvancedAfterSave = advances;
      const advancedState = await countPageAdvance('after-advance');
      const advancedPosition = `${advancedState.scene}:${advancedState.line}@${advancedState.pc}`;
      const savedPosition = `${beforeSave.scene}:${beforeSave.line}@${beforeSave.pc}`;
      if (advancedPosition === savedPosition)
        throw new Error(`Script position did not move after save (${advances} advances)`);

      // Load slot 1 via UI.
      await ensureDialogue('load-prep');
      await openScreenForAction('load');
      const loadSpec = qm?.loadSlotButton ?? savedSlotSpec;
      const {state: loadState, control: loadSlot} = await waitSlotControl('load', 15000, loadSpec);
      if (!loadSlot) {
        throw new Error(
          `No clickable load slot at ${loadState?.scene}:${loadState?.line}; buttons=${JSON.stringify(
            (loadState?.buttons ?? []).map((button) => ({
              ...button.dataset,
              aria: button.aria,
              hitOk: button.hitOk,
            })),
          ).slice(0, 900)}`,
        );
      }
      const loadDialog = qm?.confirmDialog ?? profile.messageMenu?.confirmDialog ?? null;
      await evaluate('delete window.__runtime.currentPlayer.root.dataset.loaded');
      await clickAt(loadSlot.rect.x, loadSlot.rect.y);
      let loaded = false;
      const loadDeadline = Date.now() + 15000;
      while (Date.now() < loadDeadline) {
        const state = await inspectState();
        if (state.errBanner) throw new Error(state.errBanner);
        if (dialogOpen(state, loadDialog)) {
          if (await confirmIfOpen(loadDialog, 'load-slot', true)) continue;
        }
        if (
          state.loaded &&
          state.waitingForPage &&
          state.savePoint &&
          !state.systemCallActive &&
          !state.backlogOpen
        ) {
          loaded = true;
          break;
        }
        await delay(120);
      }
      if (!loaded) throw new Error('Load slot click did not restore a dialogue checkpoint');
      const waitRestoreDeadline = Date.now() + 5000;
      let restoreMatches = false;
      let lastRestored = null;
      while (Date.now() < waitRestoreDeadline) {
        restoredState = await inspectState();
        lastRestored = restoredState;
        if (
          !restoredState.systemCallActive &&
          !restoredState.backlogOpen &&
          restoredState.waitingForPage &&
          restoredState.scene === beforeSave.scene &&
          restoredState.line === beforeSave.line &&
          restoredState.pc === beforeSave.pc &&
          restoredState.dialogue === beforeSave.dialogue &&
          restoredState.speaker === beforeSave.speaker &&
          restoredState.bgm === beforeSave.bgm
        ) {
          restoreMatches = true;
          break;
        }
        await delay(120);
      }
      if (!restoreMatches) {
        const mismatch = [];
        for (const key of ['scene', 'line', 'pc', 'dialogue', 'speaker', 'bgm']) {
          if (lastRestored?.[key] !== beforeSave[key])
            mismatch.push(
              `${key}: ${JSON.stringify(beforeSave[key])} != ${JSON.stringify(lastRestored?.[key])}`,
            );
        }
        throw new Error(
          `Loaded state did not restore saved checkpoint (${mismatch.join('; ') || `at ${lastRestored?.scene}:${lastRestored?.line}`})`,
        );
      }
      deep.loadRestored = true;
      deep.restoredScene = restoredState.scene;
      deep.restoredLine = restoredState.line;
      deep.saveLoadRoundTrip = true;
      await delay(200);
      await countPageAdvance('load-restored');
      mark('save-load', {
        saveSlot: deep.saveSlot,
        linesAdvanced: advances,
        savedAt: savedPosition,
        restoredAt: `${restoredState.scene}:${restoredState.line}@${restoredState.pc}`,
      });
    });

    // ---------------------------------------------------------------------
    // Backlog: wheel scroll, voice replay, optional jump, close
    // ---------------------------------------------------------------------
    // Advance a few more dialogue lines so the backlog has enough entries for
    // wheel scrolling and voice replay.
    await failSoft('post-load-story', async () => {
      const deadline = Date.now() + 30000;
      let added = 0;
      while (added < 4 && Date.now() < deadline) {
        const state = await ensureDialogue('post-load-story');
        if (state.autoDialogOpen) continue;
        const choiceButton = state.buttons.find(
          (button) => button.hitOk && button.dataset.siglusChoice !== undefined,
        );
        if (state.selectionReady && choiceButton) {
          await clickAt(choiceButton.rect.x, choiceButton.rect.y);
          choicesTaken++;
          await delay(250);
          continue;
        }
        const pagesBefore = state.pages;
        const textBefore = await evaluate('window.__wave4.textEvents');
        await pressKey('Enter', 'Enter', 13);
        const stepDeadline = Date.now() + 7000;
        while (Date.now() < stepDeadline) {
          await delay(80);
          const next = await inspectState();
          if (next.errBanner) throw new Error(next.errBanner);
          if (
            next.pages > pagesBefore ||
            next.scene !== state.scene ||
            next.line !== state.line ||
            next.pc !== state.pc
          ) {
            if (next.pages > pagesBefore) {
              added += next.pages - pagesBefore;
              storyLines += next.pages - pagesBefore;
              lastPages = next.pages;
            } else if (next.waitingForPage) {
              added++;
              storyLines++;
            }
            break;
          }
          if (next.systemCallActive || next.autoDialogOpen) break;
          if ((await evaluate('window.__wave4.textEvents')) !== textBefore) break;
        }
      }
    });

    const jumpConfig = profile.gameplay?.backlogJump ?? null;
    await failSoft('backlog', async () => {
      await ensureDialogue('backlog-prep');
      await wheelStage(-120);
      if (!(await waitFor("Boolean(document.querySelector('[data-siglus-history]'))", 6000))) {
        await wheelStage(-120);
      }
      if (!(await waitFor("Boolean(document.querySelector('[data-siglus-history]'))", 6000))) {
        throw new Error('Mouse wheel up did not open the backlog');
      }
      deep.backlogOpened = true;
      await delay(350);
      const scrollInfo = await evaluate(`(() => {
        const clip = document.querySelector('[data-siglus-history-clip]');
        const scroll = clip?.firstElementChild;
        if (!scroll) return null;
        const before = scroll.scrollTop;
        return {before, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight};
      })()`);
      deep.backlogWheelScrollBefore = scrollInfo?.before ?? null;
      await wheelStage(-240);
      await delay(250);
      const scrollAfter = await evaluate(`(() => {
        const scroll = document.querySelector('[data-siglus-history-clip]')?.firstElementChild;
        return scroll ? scroll.scrollTop : null;
      })()`);
      deep.backlogWheelScrollAfter = scrollAfter;
      deep.backlogWheelScrolled = Boolean(
        scrollInfo && scrollAfter !== null && scrollAfter !== scrollInfo.before,
      );
      if (
        !deep.backlogWheelScrolled &&
        scrollInfo &&
        scrollInfo.scrollHeight > scrollInfo.clientHeight
      ) {
        // A second, larger upward wheel should move a scrollable history.
        await wheelStage(-720);
        await delay(250);
        const retryAfter = await evaluate(`(() => {
          const scroll = document.querySelector('[data-siglus-history-clip]')?.firstElementChild;
          return scroll ? scroll.scrollTop : null;
        })()`);
        deep.backlogWheelScrollAfter = retryAfter;
        deep.backlogWheelScrolled = Boolean(
          retryAfter !== null && retryAfter !== scrollInfo.before,
        );
      }

      // Backlog voice replay button.
      const voiceButton = await evaluate(`(() => {
        const buttons = [...document.querySelectorAll('[data-siglus-history] button[aria-label="Replay history voice"]')];
        if (!buttons.length) return null;
        const button = buttons[buttons.length - 1];
        button.scrollIntoView({block: 'center'});
        const r = button.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2);
        const y = Math.round(r.top + r.height / 2);
        return {x, y, hit: Boolean(button.contains(document.elementFromPoint(x, y)))};
      })()`);
      if (voiceButton?.hit) {
        const voiceBefore = await evaluate('window.__wave4.audio.historyVoices.length');
        await clickAt(voiceButton.x, voiceButton.y);
        const replayed = await waitFor(
          `window.__wave4.audio.historyVoices.length > ${voiceBefore}`,
          5000,
        );
        if (replayed) {
          deep.backlogVoiceReplayed = true;
        }
      } else if (voiceButton) {
        await evaluate(
          `document.querySelectorAll('[data-siglus-history] button[aria-label="Replay history voice"]').forEach((button) => button.scrollIntoView({block: 'center'}))`,
        );
        await delay(150);
        const retry = await evaluate(`(() => {
          const buttons = [...document.querySelectorAll('[data-siglus-history] button[aria-label="Replay history voice"]')];
          if (!buttons.length) return null;
          const button = buttons[buttons.length - 1];
          const r = button.getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          const y = Math.round(r.top + r.height / 2);
          return {x, y, hit: Boolean(button.contains(document.elementFromPoint(x, y)))};
        })()`);
        if (retry?.hit) {
          const voiceBefore = await evaluate('window.__wave4.audio.historyVoices.length');
          await clickAt(retry.x, retry.y);
          const replayed = await waitFor(
            `window.__wave4.audio.historyVoices.length > ${voiceBefore}`,
            5000,
          );
          if (replayed) deep.backlogVoiceReplayed = true;
        }
      }

      if (jumpConfig) {
        const jumpTarget = await evaluate(`(() => {
          const buttons = [...document.querySelectorAll('[data-siglus-history] button[aria-label="Resume from this message"]')];
          if (!buttons.length) return null;
          const index = buttons.length > 2 ? buttons.length - 3 : 0;
          const button = buttons[index];
          button.scrollIntoView({block: 'center'});
          const r = button.getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          const y = Math.round(r.top + r.height / 2);
          return {
            x,
            y,
            index,
            count: buttons.length,
            hit: Boolean(button.contains(document.elementFromPoint(x, y))),
          };
        })()`);
        if (!jumpTarget?.hit) {
          throw new Error(`Backlog jump button unavailable (${JSON.stringify(jumpTarget)})`);
        }
        const callsBefore = await evaluate('window.__wave4.historyCalls.length');
        const beforeJump = await inspectState();
        const callback = (() => {
          const [scene, rawEntry] = runtimeConfig['MSGBK.LOAD_CALL']?.split(',') ?? [];
          return [scene?.split('"')[1], rawEntry?.split('"')[1] ?? Number(rawEntry ?? 0)];
        })();
        await clickAt(jumpTarget.x, jumpTarget.y);
        const jumpDeadline = Date.now() + 15000;
        let jumpConfirmed = false;
        let jumpDone = false;
        while (Date.now() < jumpDeadline) {
          const state = await inspectState();
          if (state.errBanner) throw new Error(state.errBanner);
          if (jumpConfig.confirmDialog && !jumpConfirmed) {
            if (dialogOpen(state, jumpConfig.confirmDialog)) {
              if (await confirmIfOpen(jumpConfig.confirmDialog, 'backlog-jump', true)) {
                jumpConfirmed = true;
                continue;
              }
            }
          }
          const callInfo = await evaluate(`(() => ({
            calls: window.__wave4.historyCalls.slice(${callsBefore}),
            ready: Boolean(window.__runtime.currentPlayer?.waitingForPage &&
              window.__runtime.currentPlayer?.savePoint &&
              !window.__runtime.currentPlayer?.systemCallActive),
            overlay: Boolean(document.querySelector('[data-siglus-history]')),
          }))()`);
          const expectedCall = callback[0]
            ? callInfo.calls.some(
                ([scene, entry]) => scene === callback[0] && entry === callback[1],
              )
            : callInfo.calls.length > 0;
          if (expectedCall && callInfo.ready && !callInfo.overlay) {
            jumpDone = true;
            break;
          }
          await delay(120);
        }
        if (!jumpDone) {
          const callInfo = await evaluate(`(() => ({
            calls: window.__wave4.historyCalls.slice(${callsBefore}),
            state: {
              scene: window.__wave4.frame()?.scene?.name ?? null,
              waiting: Boolean(window.__runtime.currentPlayer?.waitingForPage),
              modal: Boolean(window.__runtime.currentPlayer?.systemCallActive),
              overlay: Boolean(document.querySelector('[data-siglus-history]')),
            },
          }))()`);
          throw new Error(
            `Backlog jump did not restore checkpoint: ${JSON.stringify({callback, ...callInfo})}`,
          );
        }
        deep.backlogJumped = true;
        const restoredJump = await inspectState();
        storyLines += 1;
        await delay(200);
        // Reopen and close the backlog explicitly to verify the close path.
        await ensureDialogue('backlog-close-prep');
        await wheelStage(-120);
        await waitFor("Boolean(document.querySelector('[data-siglus-history]'))", 6000);
        await delay(250);
        await pressKey('Escape', 'Escape', 27);
        if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 6000))) {
          await rightClickStage();
          if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 4000)))
            throw new Error('Escape did not close the backlog after jump');
        }
        deep.backlogClosed = true;
        await countPageAdvance('backlog-jump-restored');
        mark('backlog-jump', {
          callback,
          restoredAt: `${restoredJump.scene}:${restoredJump.line}@${restoredJump.pc}`,
          before: `${beforeJump.scene}:${beforeJump.line}@${beforeJump.pc}`,
        });
      } else {
        await pressKey('Escape', 'Escape', 27);
        if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 6000))) {
          await rightClickStage();
          if (!(await waitFor("!document.querySelector('[data-siglus-history]')", 4000)))
            throw new Error('Escape did not close the backlog');
        }
        deep.backlogClosed = true;
        await delay(250);
      }
      mark('backlog', {
        opened: deep.backlogOpened,
        wheel: deep.backlogWheelScrolled,
        voice: deep.backlogVoiceReplayed,
        jumped: deep.backlogJumped,
        closed: deep.backlogClosed,
      });
    });
    if (!deep.backlogClosed) {
      await failSoft('backlog-recover', async () => {
        if (await evaluate("Boolean(document.querySelector('[data-siglus-history]'))")) {
          await pressKey('Escape', 'Escape', 27);
          await delay(250);
          if (await evaluate("Boolean(document.querySelector('[data-siglus-history]'))")) {
            await rightClickStage();
            await delay(300);
          }
        }
        const closed = await evaluate("!document.querySelector('[data-siglus-history]')");
        if (closed) deep.backlogClosed = true;
        await ensureDialogue('backlog-recover');
      });
    }

    const storyRender = await waitRender('story', 8000);
    const telemetry = await evaluate(`(() => {
      const observe = window.__siglusObserve;
      const state = window.__wave4;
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
        historyCalls: state?.historyCalls ?? [],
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

    const uniqueWarnings = [...new Set(warnings)];
    product = {
      gameKey: game.key,
      gameTitle: game.title,
      elapsedMs: Date.now() - startedAt,
      titleReached: true,
      titleScene: titleState.scene,
      scenesResolved: scenes,
      storyReady,
      storyLines,
      storyTextEvents: telemetry.textEvents,
      choicesTaken,
      ...deep,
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
      historyCalls: telemetry.historyCalls,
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
    console.log('[wave4] Game session failed before producing telemetry.');
    return;
  }
  const render = result.render ?? {};
  console.log(
    `[wave4] ${result.gameKey}: ${result.titleReached ? 'title ok' : 'no title'} | ` +
      `extras=${result.extrasConfigured ? `${result.extrasVerified ? 'ok' : 'fail'} tabs=${result.extrasTabsVisited} bgm=${result.extrasBgmPlayed} drag=${result.extrasDragTested}` : 'n/a'} | ` +
      `configSlider=${result.configSliderConfigured ? `${result.configSliderVerified ? 'ok' : 'fail'} ${result.configSliderChannel ?? ''} ${result.configSliderInitial ?? ''}->${result.configSliderMeasured ?? ''}` : 'n/a'} | ` +
      `auto=${result.autoToggleVerified} skip=${result.skipToggleVerified} ff=${result.fastForwardVerified}`,
  );
  console.log(
    `[wave4] ${result.gameKey}: saveLoad=${result.saveLoadRoundTrip} lines=${result.linesAdvancedAfterSave} | ` +
      `backlog=${result.backlogOpened ? 'open' : 'fail'} wheel=${result.backlogWheelScrolled} voice=${result.backlogVoiceReplayed} jump=${result.backlogJumped} close=${result.backlogClosed} | ` +
      `storyLines=${result.storyLines} scenes=${result.scenes?.length ?? 0}`,
  );
  console.log(
    `[wave4] ${result.gameKey}: webgl2=${Boolean(render.webgl2)} nonEmpty=${Boolean(render.canvasNonEmpty)} ` +
      `present=${render.story?.presentCount ?? render.title?.presentCount ?? 0} pixels=${render.story?.capture?.alphaPixels ?? render.title?.capture?.alphaPixels ?? 0} | ` +
      `consoleErrors=${result.consoleErrors.length} pageErrors=${result.pageErrors.length} ` +
      `warnings=${result.warnings.length} anomalies=${result.anomalies.length} unhandledCmd=${result.unhandledCommands.length} unhandledProp=${result.unhandledProperties.length}`,
  );
  console.log(
    `[wave4] ${result.gameKey}: tags=${result.tagEvents} (cmd=${result.commandEvents} text=${result.textEvents} name=${result.nameEvents}) ` +
      `observed commands=${result.commands.length} properties=${result.properties.length} gameexe=${result.gameexe.length}` +
      (added
        ? ` -> new commands=+${added.commands.length} properties=+${added.properties.length} gameexe=+${added.gameexe.length}`
        : ''),
  );
  if (result.consoleErrors?.length) {
    console.log(
      `[wave4] ${result.gameKey} consoleErrors: ${result.consoleErrors.slice(0, 6).join(' | ')}`,
    );
  }
  if (result.pageErrors?.length) {
    console.log(
      `[wave4] ${result.gameKey} pageErrors: ${result.pageErrors.slice(0, 6).join(' | ')}`,
    );
  }
  if (result.warnings.length) {
    console.log(
      `[wave4] ${result.gameKey} warnings: ${result.warnings.slice(0, 8).join(' | ')}${result.warnings.length > 8 ? ` (+${result.warnings.length - 8} more)` : ''}`,
    );
  }
  if (result.anomalies.length) {
    console.log(`[wave4] ${result.gameKey} anomalies:`);
    for (const anomaly of result.anomalies) console.log(`  - ${anomaly}`);
  }
  if (result.unhandledCommands.length) {
    console.log(
      `[wave4] ${result.gameKey} unhandled commands: ` +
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
      `[wave4] ${result.gameKey} unhandled properties: ` +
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

export async function runWave4(options = {}) {
  const config = {
    games: MOUNTED_GAMES.map((game) => game.key),
    observedPath: DEFAULT_OBSERVED_PATH,
    siteDir: DEFAULT_SITE_DIR,
    browser: process.env.BROWSER_BIN || DEFAULT_BROWSER,
    write: true,
    ...options,
  };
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
      console.log(`\n=== [wave4] ${game.key} (${game.title}) ===`);
      let result;
      try {
        result = await runGameSession({
          game,
          profile: game.profile,
          origin,
          runtimeAsset,
          siteDir: config.siteDir,
          browserPath: config.browser,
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
          extrasConfigured: Boolean(game.profile.extras && game.profile.title?.extraButton),
          extrasVerified: false,
          configSliderConfigured: false,
          configSliderVerified: null,
          autoToggleVerified: false,
          skipToggleVerified: false,
          fastForwardVerified: false,
          saveWroteSlot: false,
          saveLoadRoundTrip: false,
          loadRestored: false,
          linesAdvancedAfterSave: 0,
          backlogOpened: false,
          backlogWheelScrolled: false,
          backlogVoiceReplayed: false,
          backlogJumped: false,
          backlogClosed: false,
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
        const telemetry = {
          warnings: result.warningCount ?? result.warnings.length,
          unhandledCommands: result.unhandledCommands.length,
          unhandledProperties: result.unhandledProperties.length,
          webgl2: result.render?.webgl2 === true,
          canvasNonEmpty: result.render?.canvasNonEmpty === true,
          storyLines: result.storyLines,
          choicesTaken: result.choicesTaken,
          scenesVisited: result.scenes.length,
        };
        for (const key of WAVE4_EXTRA_KEYS) {
          if (result[key] !== undefined) telemetry[key] = result[key];
        }
        const merged = mergeWave4Observations(current, result, {
          gameKey: game.key,
          mode: WAVE4_MODE,
          recordedAt,
          telemetry,
        });
        const runKey = `${game.key}:${WAVE4_MODE}`;
        const priorRunsWithoutCurrent = {...(current.runs ?? {})};
        delete priorRunsWithoutCurrent[runKey];
        assertObservationPreservation({...current, runs: priorRunsWithoutCurrent}, merged);
        if (config.write) {
          await writeObserved(config.observedPath, merged);
          observed = merged;
          console.log(
            `[observe] Recorded ${result.commands.length} cmds, ${result.properties.length} props, ${result.gameexe.length} gameexe keys -> ${config.observedPath} (${game.key}:${WAVE4_MODE})`,
          );
        } else {
          observed = merged;
          console.log(`[observe] Dry run (not written) for ${game.key}:${WAVE4_MODE}`);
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
    options = parseWave4Args(process.argv.slice(2));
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
    const report = await runWave4(options);
    const failed = report.results.filter((result) => !result.passed);
    console.log(
      `\n[wave4] SUMMARY: ${report.results.length - failed.length}/${report.results.length} games passed; ` +
        `baseline commands=${Object.keys(report.baseline.commands ?? {}).length} properties=${Object.keys(report.baseline.properties ?? {}).length} gameexe=${Object.keys(report.baseline.gameexe ?? {}).length}; ` +
        `observed commands=${Object.keys(report.observed.commands ?? {}).length} properties=${Object.keys(report.observed.properties ?? {}).length} gameexe=${Object.keys(report.observed.gameexe ?? {}).length} runs=${Object.keys(report.observed.runs ?? {}).length}`,
    );
    if (failed.length) {
      console.error(`[wave4] Failed games: ${failed.map((result) => result.gameKey).join(', ')}`);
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
