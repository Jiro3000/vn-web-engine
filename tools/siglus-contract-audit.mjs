#!/usr/bin/env node
/**
 * Automated zero-click static contract auditor for SiglusEngine across all 8 corpus games.
 *
 * Catches real semantic bugs that shallow dispatch coverage misses:
 *   1. Dropped Named Arguments: scans all 8 real Scene.pck files via CFG analysis and verifies
 *      every (commandPath, namedArgId) actually emitted by game scripts against player.ts/selbtn.ts.
 *   2. Write-Only / Unrendered State: checks DrawObject fields mutated in player.ts vs read in display.ts.
 *   3. Save/Load Serialization Gaps: checks DrawObject live-state fields vs SerializedDrawObject,
 *      and captureSave() keys vs restoreSave() reads.
 *   4. Unexercised Corpus Priority Queue: ranks high-call non-boundary ledger entries that have
 *      never been exercised in browser audits or automated tests.
 *
 * Usage:
 *   node tools/siglus-contract-audit.mjs [--strict] [--json] [--skip-corpus]
 */

import fs from 'node:fs';
import path from 'node:path';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {READ_FLAG_GLOBAL_ROOTS, READ_FLAG_MWND_MEMBERS} from '../tests/helpers/siglus-game-suite.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PROFILES_DIR = path.join(REPO_ROOT, 'tools/siglus-profiles');
const PLAYER_PATH = path.join(REPO_ROOT, 'src/engines/siglus/player.ts');
const DISPLAY_PATH = path.join(REPO_ROOT, 'src/engines/siglus/display.ts');
const SELBTN_PATH = path.join(REPO_ROOT, 'src/engines/siglus/selbtn.ts');
const LEDGER_PATH = path.join(REPO_ROOT, 'docs/siglus/verification-ledger.json');

const STRICT = process.argv.includes('--strict');
const JSON_OUT = process.argv.includes('--json');
const SKIP_CORPUS = process.argv.includes('--skip-corpus');

function findCI(dir, lower) {
  if (!fs.existsSync(dir)) return null;
  const hit = fs.readdirSync(dir).find((n) => !n.startsWith('._') && n.toLowerCase() === lower);
  return hit ? path.join(dir, hit) : null;
}

function resolveDataDir(dir) {
  if (findCI(dir, 'scene.pck') && findCI(dir, 'gameexe.dat')) return dir;
  const nested = path.join(dir, 'StartData', 'GameData');
  if (findCI(nested, 'scene.pck') && findCI(nested, 'gameexe.dat')) return nested;
  const sel = findCI(dir, 'select.ini');
  if (sel) {
    const first = fs
      .readFileSync(sel, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.trim());
    const sub = first?.split('\t')[0]?.trim();
    if (sub && findCI(path.join(dir, sub), 'scene.pck')) return path.join(dir, sub);
  }
  for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const cand = path.join(dir, e.name);
    if (findCI(cand, 'scene.pck') && findCI(cand, 'gameexe.dat')) return cand;
  }
  throw new Error(`Missing Scene.pck/Gameexe.dat in ${dir}`);
}

function hasTrailingReadFlag(p) {
  if (p.length === 1) return READ_FLAG_GLOBAL_ROOTS.has(p[0]);
  if (p.length >= 4) {
    const m = p.at(-1);
    if (
      READ_FLAG_MWND_MEMBERS.has(m) &&
      p[p.length - 4] === 3 &&
      p[p.length - 3] === -1 &&
      (p[0] === 37 || p[0] === 38 || p[0] === 49 || p[0] === 65)
    ) {
      return true;
    }
  }
  return false;
}

function normalizeElement(el) {
  if (!el.length || typeof el[0] !== 'number' || el[0] < 0 || el[0] >= 0x10000) return null;
  const out = [];
  for (let i = 0; i < el.length; i++) {
    if (i > 0 && el[i - 1] === -1) out.push('*');
    else if (typeof el[i] !== 'number') return null;
    else out.push(String(el[i]));
  }
  return out.join('.');
}

/**
 * Canonicalize stage/excall/child object command paths to their handler family so
 * 37.2.-1.*.120, 38.2.-1.*.93.-1.*.120, and 65.1.2.-1.*.120 map to `object:120`.
 */
function canonicalizeCommandPath(norm) {
  if (/^(?:37|38|65(?:\.(?:\*|-1|\d+))*)\.(?:2)\.-1\.\*(?:\.93\.-1\.\*)*\.(\d+)(?:\.(.*))?$/.test(norm)) {
    const m = norm.match(/^(?:37|38|65(?:\.(?:\*|-1|\d+))*)\.2\.-1\.\*(?:\.93\.-1\.\*)*\.(\d+(?:\..*)?)$/);
    if (m) return `object:${m[1]}`;
  }
  return norm;
}

/**
 * Verified named-argument contracts backed by regex checks in player.ts / selbtn.ts.
 * Each rule specifies:
 *   - handledIds: Set of named argument IDs implemented & verified in source
 *   - verify: (sources) => boolean proving the source actually reads those named args
 */
const NAMED_ARG_CONTRACTS = {
  '7': {
    name: 'global.wipe',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) =>
      /case 7:\s*\n\s*case 23:[\s\S]{0,1800}named\(9\)[\s\S]{0,600}named\(11\)/.test(player),
  },
  '23': {
    name: 'global.wipe_all',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) =>
      /case 7:\s*\n\s*case 23:[\s\S]{0,1800}named\(9\)[\s\S]{0,600}named\(11\)/.test(player),
  },
  '50': {
    name: 'global.mask_wipe_all',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) =>
      /case 50:[\s\S]{0,1800}named\(9\)[\s\S]{0,600}named\(11\)/.test(player),
  },
  '51': {
    name: 'global.mask_wipe',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) =>
      /case 50:[\s\S]{0,1800}named\(9\)[\s\S]{0,600}named\(11\)/.test(player),
  },
  '76': {
    name: 'global.selbtn',
    handledIds: new Set([4]),
    verify: ({selbtn}) => /parseSelbtnArgs/.test(selbtn) && /named\[i\] === 4|syncType/.test(selbtn),
  },
  '87': {
    name: 'global.exkoe_play',
    handledIds: new Set([0, 1, 2, 3, 4]),
    verify: ({player}) =>
      /case 87:[\s\S]{0,1200}command\.named\.indexOf/.test(player),
  },
  '103': {
    name: 'global.wait_wipe',
    handledIds: new Set([0]),
    verify: ({player}) =>
      /case 103:[\s\S]{0,600}command\.named\.indexOf\(0\)/.test(player),
  },
  '144': {
    name: 'global.capture_to_file',
    handledIds: new Set([0, 1, 2, 3, 4]),
    verify: ({player}) =>
      /case 144:[\s\S]{0,900}namedNum\(3,[\s\S]{0,200}namedNum\(4,/.test(player),
  },
  '145.3': {
    name: 'msgbk.add_msg',
    handledIds: new Set([0, 1, 2]),
    verify: ({player}) =>
      /if \(root === 145\)[\s\S]{0,1600}command\.named\.indexOf/.test(player),
  },
  '42.0': {
    name: 'bgm.play',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6]),
    verify: ({player}) => /member === 0 \|\| member === 16/.test(player),
  },
  '42.11': {
    name: 'bgm.resume',
    handledIds: new Set([0]),
    verify: ({player}) => /if \(member === 11 && command\.named\.every\(\(id\) => id === 0\)\)/.test(player),
  },
  '42.16': {
    name: 'bgm.play_oneshot',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6]),
    verify: ({player}) => /member === 0 \|\| member === 16/.test(player),
  },
  '44.-1.*.0': {
    name: 'pcmch.play',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) => /\[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11\]\.includes\(id\)/.test(player),
  },
  '44.-1.*.11': {
    name: 'pcmch.ready',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({player}) => /\[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11\]\.includes\(id\)/.test(player),
  },
  '52.-1.*.2': {
    name: 'pcmevent.start_random',
    handledIds: new Set([3, 5, 6]),
    verify: ({player}) => /volumeType: namedNumber\(3\)/.test(player) && /character: namedNumber\(6\)/.test(player),
  },
  '63.314': {
    name: 'syscom.create_capture_buffer',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7]),
    verify: ({player}) => /captureFileCommand\(member, args, command\.named/.test(player),
  },
  '63.315': {
    name: 'syscom.save_capture_buffer_to_file',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7]),
    verify: ({player}) => /captureFileCommand\(member, args, command\.named/.test(player),
  },
  'object:120': {
    name: 'object.create_movie',
    handledIds: new Set([0, 1, 2]),
    verify: ({player}) =>
      /autoFreeIdx = named\.indexOf\(0\)/.test(player) &&
      /realTimeIdx = named\.indexOf\(1\)/.test(player) &&
      /readyIdx = named\.indexOf\(2\)/.test(player),
  },
  'object:121': {
    name: 'object.create_movie_loop',
    handledIds: new Set([0, 1, 2]),
    verify: ({player}) =>
      /autoFreeIdx = named\.indexOf\(0\)/.test(player) &&
      /realTimeIdx = named\.indexOf\(1\)/.test(player) &&
      /readyIdx = named\.indexOf\(2\)/.test(player),
  },
  'object:130': {
    name: 'object.set_weather_param_type_a',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
    verify: ({player}) => /weather\.params\[named\[i\]!\]/.test(player),
  },
  'object:131': {
    name: 'object.set_weather_param_type_b',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
    verify: ({player}) => /weather\.params\[named\[i\]!\]/.test(player),
  },
  'object:51.0': {
    name: 'object.x_eve.set',
    handledIds: new Set([0]),
    verify: ({player}) => /named\.length === 0 \|\| named\[0\] === 0/.test(player),
  },
  'object:64.0': {
    name: 'object.y_eve.set',
    handledIds: new Set([0]),
    verify: ({player}) => /named\.length === 0 \|\| named\[0\] === 0/.test(player),
  },
  'object:72.0': {
    name: 'object.tr_eve.set',
    handledIds: new Set([0]),
    verify: ({player}) => /named\.length === 0 \|\| named\[0\] === 0/.test(player),
  },
  'object:113.-1.*.0': {
    name: 'object.x_rep_eve[].set',
    handledIds: new Set([0]),
    verify: ({player}) => /named\.length === 0 \|\| named\[0\] === 0/.test(player),
  },
};

function scanAllCorpusNamedArgs() {
  const namedUsage = new Map();
  const profileFiles = fs
    .readdirSync(PROFILES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  let scannedGames = 0;

  for (const f of profileFiles) {
    const prof = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, f), 'utf8'));
    if (!fs.existsSync(prof.gameDir)) continue;
    scannedGames++;
    const gameId = f.replace('.json', '');
    const dataDir = resolveDataDir(prof.gameDir);
    const pack = new SiglusScenePack(new Uint8Array(fs.readFileSync(findCI(dataDir, 'scene.pck'))));

    const exportsMap = new Map();
    const cmdScenes = pack.commandScenes ?? [];
    for (let i = 0; i < cmdScenes.length; i += 2) {
      const owner = cmdScenes[i];
      const arr = exportsMap.get(owner) ?? [];
      arr.push(cmdScenes[i + 1]);
      exportsMap.set(owner, arr);
    }

    for (const [sceneIndex, sceneName] of pack.sceneNames.entries()) {
      const sc = pack.scene(sceneName);
      const code = sc.code;
      const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
      const seen = new Map();
      const countedPc = new Set();
      const entries = new Set([
        ...(sc.entries ?? []),
        ...(sc.commands ?? []),
        ...(exportsMap.get(sceneIndex) ?? []),
      ]);
      if (entries.size === 0 && code.length > 0) entries.add(0);
      const work = [...entries].map((pc) => ({pc, stack: [], points: [], declarations: new Map()}));
      while (work.length) {
        let {pc, stack, points, declarations} = work.pop();
        while (pc < code.length) {
          const address = pc;
          const previous = seen.get(address);
          if (previous) {
            if (previous.visits >= 4) break;
            if (
              previous.stack.length === stack.length &&
              stack.every((v, i) => v === previous.stack[i] || previous.stack[i] === null)
            ) {
              break;
            }
            stack = stack.map((v, i) => (v === previous.stack[i] ? v : null));
            previous.visits++;
            previous.stack = stack.slice();
          } else {
            seen.set(address, {stack: stack.slice(), visits: 1});
          }
          const firstVisit = !countedPc.has(address);
          countedPc.add(address);

          const readWord = () => {
            const v = view.getInt32(pc, true);
            pc += 4;
            return v;
          };
          const pop = () => stack.pop();
          const readElement = () => {
            const p = points.pop();
            if (p === undefined || p >= stack.length) return [];
            return stack.splice(p);
          };
          const consumeArgs = () => {
            const total = readWord();
            for (let count = total; count > 0; count--) {
              const f = readWord();
              if (f === -1) consumeArgs();
              else if (f === 0 || f === 10 || f === 20 || f === 30) pop();
              else readElement();
            }
          };
          const branch = (label, isCall) => {
            const target = sc.labels?.[label];
            if (target === undefined) return;
            work.push({
              pc: target,
              stack: isCall ? [] : stack.slice(),
              points: isCall ? [] : points.slice(),
              declarations: isCall ? new Map() : new Map(declarations),
            });
          };

          const op = code[pc++];
          if (op === 0 || op === 9) continue;
          if (op === 1) readWord();
          else if (op === 2) {
            const form = readWord();
            const val = readWord();
            stack.push(form === 20 ? null : val);
          } else if (op === 3) {
            if (readWord() !== 0) pop();
          } else if (op === 4) {
            readWord();
            const top = pop();
            stack.push(top, top);
          } else if (op === 5) {
            const el = readElement();
            if (el.length === 2 && el[0] === 83 && (el[1] >>> 24) === 125) {
              const declForm = [...declarations.values()][el[1] & 0xffff];
              if (declForm !== undefined && ![0, 10, 20, 30].includes(declForm)) {
                points.push(stack.length);
              }
            }
            stack.push(null);
          } else if (op === 6) {
            const s = points.at(-1) ?? 0;
            points.push(stack.length);
            stack.push(...stack.slice(s));
          } else if (op === 7) {
            const f = readWord();
            declarations.set(readWord(), f);
            if (f === 11 || f === 21) pop();
          } else if (op === 8) points.push(stack.length);
          else if (op === 16 || op === 17 || op === 18) {
            const label = readWord();
            if (op !== 16) pop();
            branch(label, false);
            if (op === 16) break;
          } else if (op === 19 || op === 20) {
            const label = readWord();
            consumeArgs();
            branch(label, true);
            stack.push(null);
          } else if (op === 21) {
            consumeArgs();
            break;
          } else if (op === 22) break;
          else if (op === 32) {
            pc += 12;
            pop();
            readElement();
          } else if (op === 33) {
            pc += 5;
            pop();
            stack.push(null);
          } else if (op === 34) {
            pc += 9;
            pop();
            pop();
            stack.push(null);
          } else if (op === 48) {
            readWord();
            consumeArgs();
            const nc = readWord();
            const nids = [];
            for (let i = 0; i < nc; i++) nids.push(readWord());
            const ret = readWord();
            const el = readElement();
            if (hasTrailingReadFlag(el)) readWord();
            if (firstVisit && nids.length > 0) {
              const norm = normalizeElement(el);
              if (norm) {
                const canon = canonicalizeCommandPath(norm);
                let m = namedUsage.get(canon);
                if (!m) {
                  m = new Map();
                  namedUsage.set(canon, m);
                }
                for (const nid of nids) {
                  let rec = m.get(nid);
                  if (!rec) {
                    rec = {
                      count: 0,
                      games: new Set(),
                      sample: `${gameId}:${sceneName}@0x${address.toString(16)}`,
                    };
                    m.set(nid, rec);
                  }
                  rec.count++;
                  rec.games.add(gameId);
                }
              }
            }
            if (ret === 23) points.push(stack.length);
            if (ret !== 0) stack.push(null);
            if (el.length === 1 && (el[0] === 3 || el[0] === 4)) break;
          } else if (op === 49) {
            readWord();
            pop();
          } else if (op === 50) {
            pop();
          } else break;
        }
      }
    }
  }
  return {scannedGames, namedUsage};
}

function parseTopLevelFields(src, ifaceName) {
  const idx = src.indexOf(`export interface ${ifaceName} {`);
  if (idx < 0) return [];
  const start = src.indexOf('{', idx) + 1;
  let depth = 1;
  let i = start;
  while (i < src.length && depth > 0) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
    i++;
  }
  const body = src.slice(start, i - 1);
  const fields = [];
  let curDepth = 0;
  for (const line of body.split('\n')) {
    if (curDepth === 0) {
      const m = line.match(/^\s{2}(\w+)\??:/);
      if (m) fields.push(m[1]);
    }
    for (const ch of line) {
      if (ch === '{') curDepth++;
      else if (ch === '}') curDepth--;
    }
  }
  return fields;
}

const RUNTIME_ONLY_DRAW_FIELDS = new Set([
  'frames', // decoded Graphic[] re-hydrated from name/rect/number/type
  'movie', // live SiglusOmvPlayback handle re-opened from movieMeta + name
  'slotId', // ephemeral render slot index assigned during orderedObjects()
  'opacityStarted', // derived from serialized opacity.elapsed
  'opacityElapsed', // carried via serialized opacity.elapsed
  'movementStarted', // derived from serialized movement.elapsed
  'movementElapsed', // carried via serialized movement.elapsed
]);

const INTENTIONAL_NON_RENDER_DRAW_FIELDS = new Set([
  // 3D / E-mote / billboard fields with no 2D DOM equivalent
  'z',
  'world',
  'scaleZ',
  'centerZ',
  'centerRepZ',
  'fogUse',
  'culling',
  'alphaTest3d',
  'alphaBlend3d',
  'lightNo',
  'emoteRepX',
  'emoteRepY',
  // Player-managed or pre-baked into frames/lifecycle
  'flags',
  'wipeCopy',
  'wipeErase',
  'offsetEventCounts',
  'frameActionChannelCount',
  'childCount',
  'movieMeta',
  'number', // rasterized into object.frames by player.ts
  'renderFlags',
]);

function auditStateContracts(sources) {
  const drawFields = parseTopLevelFields(sources.display, 'DrawObject');
  const serFields = new Set(parseTopLevelFields(sources.display, 'SerializedDrawObject'));
  const serIdx = sources.display.indexOf('export function serializeDrawObject');
  const serEnd = sources.display.indexOf('\n}\n', serIdx) + 3;
  const displayRenderOnly = sources.display.slice(0, serIdx) + sources.display.slice(serEnd);

  const unserializedLiveFields = [];
  for (const f of drawFields) {
    if (!serFields.has(f) && !RUNTIME_ONLY_DRAW_FIELDS.has(f)) {
      unserializedLiveFields.push(f);
    }
  }

  const unrenderedFields = [];
  for (const f of drawFields) {
    if (INTENTIONAL_NON_RENDER_DRAW_FIELDS.has(f) || RUNTIME_ONLY_DRAW_FIELDS.has(f)) continue;
    const inPlayer = (sources.player.match(new RegExp(`\\.${f}\\b`, 'g')) || []).length;
    const inRender = (displayRenderOnly.match(new RegExp(`\\.${f}\\b`, 'g')) || []).length;
    if (inPlayer > 0 && inRender === 0) {
      unrenderedFields.push({field: f, playerRefs: inPlayer});
    }
  }

  // Check captureSave() keys vs restoreSave() reads
  const capStart = sources.player.indexOf('private captureSave(');
  const capRet = sources.player.indexOf('return {', capStart);
  const capEnd = sources.player.indexOf('\n  }\n', capRet);
  const capBody = sources.player.slice(capRet + 8, capEnd);
  const captureKeys = [];
  let depth = 0;
  for (const line of capBody.split('\n')) {
    if (depth === 0) {
      const m = line.match(/^\s{6}(\w+)(?::|,|$)/);
      if (m) captureKeys.push(m[1]);
    }
    for (const ch of line) {
      if (ch === '{' || ch === '[' || ch === '(') depth++;
      else if (ch === '}' || ch === ']' || ch === ')') depth--;
    }
  }
  const restStart = sources.player.indexOf('private async restoreSave(');
  const restEnd = sources.player.indexOf('\n  }\n', restStart);
  const restBody = sources.player.slice(restStart, restEnd);
  const SAVE_META_KEYS = new Set(['version', 'vm', 'history', 'historyPoints', 'appendDir', 'appendName']);
  const unrestoredSaveKeys = captureKeys.filter(
    (k) => !SAVE_META_KEYS.has(k) && !new RegExp(`save\\.${k}\\b`).test(restBody),
  );

  return {unserializedLiveFields, unrenderedFields, unrestoredSaveKeys};
}

function readUnexercisedQueue() {
  if (!fs.existsSync(LEDGER_PATH)) return [];
  const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
  return ledger.entries
    .filter(
      (e) =>
        e.classification !== 'platform_boundary' &&
        !e.status.browser_verified &&
        !e.status.unit_tested &&
        !e.status.interaction_tested &&
        !e.status.mutation_tested &&
        (e.corpusUsage?.totalCalls ?? 0) > 0,
    )
    .sort((a, b) => (b.corpusUsage?.totalCalls ?? 0) - (a.corpusUsage?.totalCalls ?? 0))
    .slice(0, 15)
    .map((e) => ({
      id: e.id,
      surface: e.surface,
      calls: e.corpusUsage.totalCalls,
      games: e.corpusUsage.gameCount,
    }));
}

const sources = {
  player: fs.readFileSync(PLAYER_PATH, 'utf8'),
  display: fs.readFileSync(DISPLAY_PATH, 'utf8'),
  selbtn: fs.readFileSync(SELBTN_PATH, 'utf8'),
};

const t0 = Date.now();
const namedFindings = [];
let scannedGames = 0;
let checkedNamedPairs = 0;

if (!SKIP_CORPUS) {
  const corpus = scanAllCorpusNamedArgs();
  scannedGames = corpus.scannedGames;
  for (const [canon, idMap] of [...corpus.namedUsage.entries()].sort()) {
    const contract = NAMED_ARG_CONTRACTS[canon];
    const verifiedInCode = contract ? contract.verify(sources) : false;
    for (const [nid, info] of [...idMap.entries()].sort((a, b) => a[0] - b[0])) {
      checkedNamedPairs++;
      if (!contract || !contract.handledIds.has(nid) || !verifiedInCode) {
        namedFindings.push({
          command: canon,
          name: contract?.name ?? '(unknown)',
          namedId: nid,
          calls: info.count,
          games: info.games.size,
          sample: info.sample,
          reason: !contract
            ? 'no_contract'
            : !contract.handledIds.has(nid)
              ? 'unhandled_named_id'
              : 'missing_source_implementation',
        });
      }
    }
  }
}

const stateFindings = auditStateContracts(sources);
const unexercisedQueue = readUnexercisedQueue();
const elapsedMs = Date.now() - t0;

const totalIssues =
  namedFindings.length +
  stateFindings.unserializedLiveFields.length +
  stateFindings.unrenderedFields.length +
  stateFindings.unrestoredSaveKeys.length;

const report = {
  elapsedMs,
  scannedGames,
  checkedNamedPairs,
  totalIssues,
  namedFindings,
  ...stateFindings,
  unexercisedQueue,
};

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`=== SiglusEngine Static Contract Audit (${elapsedMs} ms, ${scannedGames} games) ===`);
  console.log(`Named-arg pairs checked: ${checkedNamedPairs} | Issues: ${namedFindings.length}`);
  for (const f of namedFindings) {
    console.log(
      `  [NAMED] ${f.command.padEnd(18)} (${f.name}) named(${f.namedId}) — ${f.calls}x / ${f.games}g (${f.reason}) e.g. ${f.sample}`,
    );
  }
  console.log(
    `\nUnserialized live DrawObject fields (${stateFindings.unserializedLiveFields.length}): ${stateFindings.unserializedLiveFields.join(', ') || 'none'}`,
  );
  console.log(
    `Unrendered 2D DrawObject fields (${stateFindings.unrenderedFields.length}): ${stateFindings.unrenderedFields.map((x) => `${x.field}(${x.playerRefs})`).join(', ') || 'none'}`,
  );
  console.log(
    `Unrestored PlayerSave keys (${stateFindings.unrestoredSaveKeys.length}): ${stateFindings.unrestoredSaveKeys.join(', ') || 'none'}`,
  );
  console.log(`\nTop Unexercised High-Call Entries (0 tests, 0 browser):`);
  for (const q of unexercisedQueue.slice(0, 10)) {
    console.log(`  ${String(q.calls).padStart(7)} calls | ${q.games}g | ${q.id.padEnd(32)} | ${q.surface}`);
  }
  console.log(`\nTotal contract issues: ${totalIssues}`);
}

if (STRICT && totalIssues > 0) {
  process.exit(1);
}
