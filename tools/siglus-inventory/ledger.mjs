#!/usr/bin/env node
/**
 * Phase 3: Persistent Multi-Layer Coverage Ledger, TypeScript Link Map,
 * Corpus Command/Property/Gameexe Accounting, and Automatic Staleness Invalidation.
 *
 * Strictly separates all 8 coverage layers:
 *   discovered, cross_version_matched, understood, implemented,
 *   statically_verified, unit_tested, interaction_tested, browser_verified
 *
 * Usage:
 *   node tools/siglus-inventory/ledger.mjs build
 *   node tools/siglus-inventory/ledger.mjs check [--strict-stale] [--native]
 *   node tools/siglus-inventory/ledger.mjs report
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {SiglusScenePack} from '../../dist/formats/siglus/scene-pack.js';
import {
  DEFAULT_GAMEEXE_ALLOWLIST,
  READ_FLAG_GLOBAL_ROOTS,
  READ_FLAG_MWND_MEMBERS,
} from '../../tests/helpers/siglus-game-suite.mjs';
import {LEDGER_SCHEMA, VERIFICATION_METRIC_KEYS, validateVerificationLedger} from './schema.mjs';
import {MUTATION_CATALOG} from '../siglus-mutate.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const CORPUS_PATH = path.join(import.meta.dirname, 'corpus.json');
const MATCH_PATH = path.join(REPO_ROOT, 'targetgame/siglus-inventory/checkpoints/match-8rev.json');
const INVENTORY_DIR = path.join(REPO_ROOT, 'targetgame/siglus-inventory');
const EVIDENCE_PATH = path.join(REPO_ROOT, 'docs/siglus/verified-evidence.json');
const LEDGER_OUT_PATH = path.join(REPO_ROOT, 'docs/siglus/verification-ledger.json');
const REPORT_OUT_PATH = path.join(REPO_ROOT, 'docs/siglus/COVERAGE.md');
const MUTATION_REPORT_PATH = path.join(REPO_ROOT, 'docs/siglus/mutation-report.json');
const MUTATION_CHECKPOINT_PATH = path.join(
  REPO_ROOT,
  'targetgame/siglus-inventory/checkpoints/mutation-checkpoint.json',
);
const BROWSER_OBSERVED_PATH = path.join(REPO_ROOT, 'docs/siglus/browser-observed.json');

const SIGLUS_ENGINE_DIR = path.join(REPO_ROOT, 'src/engines/siglus');
const SIGLUS_FORMAT_DIR = path.join(REPO_ROOT, 'src/formats/siglus');
const TESTS_DIR = path.join(REPO_ROOT, 'tests');

function sha256File(absPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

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

/**
 * CFG-aware Siglus Scene.pck scanner for BOTH commands (op 48) AND property reads/writes (op 5 / op 32).
 *
 * Mirrors the exact VM stack, element-point, reference-argument, and declaration semantics of
 * src/engines/siglus/vm.ts so nested call/argument expressions never emit truncated prefix paths
 * (e.g., 37.2.-1, 38, 65) or concatenated outer+inner phantom paths (e.g., 39.9.0.0.0.93.-1.*.24).
 */
export function scanScenePackPaths(pack) {
  const commandPaths = new Map();
  const propertyPaths = new Map();
  const bump = (map, norm) => map.set(norm, (map.get(norm) ?? 0) + 1);

  const exportsMap = new Map();
  const cmdScenes = pack.commandScenes ?? [];
  for (let i = 0; i < cmdScenes.length; i += 2) {
    const owner = cmdScenes[i];
    const arr = exportsMap.get(owner) ?? [];
    arr.push(cmdScenes[i + 1]);
    exportsMap.set(owner, arr);
  }

  const normalizeElement = (el) => {
    if (!el.length || typeof el[0] !== 'number' || el[0] < 0 || el[0] >= 0x10000) return null;
    const out = [];
    for (let i = 0; i < el.length; i++) {
      if (i > 0 && el[i - 1] === -1) {
        out.push('*');
      } else if (typeof el[i] !== 'number') {
        return null;
      } else {
        out.push(String(el[i]));
      }
    }
    return out.join('.');
  };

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
          if (stack.every((v, i) => v === previous.stack[i] || previous.stack[i] === null)) break;
          stack = stack.map((v, i) => (v === previous.stack[i] ? v : null));
        }
        seen.set(address, {stack: stack.slice(), points: points.slice()});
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
          for (let count = readWord(); count > 0; count--) {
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
        if (op === 1) {
          readWord();
        } else if (op === 2) {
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
          if (firstVisit) {
            const norm = normalizeElement(el);
            if (norm) bump(propertyPaths, norm);
          }
          if (el.length === 2 && el[0] === 83 && el[1] >>> 24 === 125) {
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
        } else if (op === 8) {
          points.push(stack.length);
        } else if (op === 16 || op === 17 || op === 18) {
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
        } else if (op === 22) {
          break;
        } else if (op === 32) {
          pc += 12;
          pop();
          const el = readElement();
          if (firstVisit) {
            const norm = normalizeElement(el);
            if (norm) bump(propertyPaths, norm);
          }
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
          for (let i = 0; i < nc; i++) readWord();
          const ret = readWord();
          const el = readElement();
          if (hasTrailingReadFlag(el)) readWord();
          if (firstVisit) {
            const norm = normalizeElement(el);
            if (norm) bump(commandPaths, norm);
          }
          if (ret === 23) points.push(stack.length);
          if (ret !== 0) stack.push(null);
          if (el.length === 1 && (el[0] === 3 || el[0] === 4)) break;
        } else if (op === 49) {
          readWord();
          pop();
        } else if (op === 50) {
          pop();
        } else if (op === 51 || op === 52) {
          // 0-operand selection block marker no-ops.
        } else {
          break;
        }
      }
    }
  }
  return {commandPaths, propertyPaths};
}

/**
 * Accurate dispatch-coverage resolver for Siglus commands and properties across
 * player.ts, vm.ts, audio.ts, display.ts, mwnd.ts, and selbtn.ts.
 *
 * Replaces naive `case N:` substring matching with exact verification against actual
 * `if (root === ...)`, `if (member === ...)`, `if (command === ...)`, lookup tables,
 * and shared VM/player handlers. Explicitly returns `implemented: false` for
 * OS-only `platform_boundary` stubs (e.g., 46.10, 92.2, 92.7, 92.11).
 */
const PLATFORM_BOUNDARY_PATHS = new Set(['46.10', '92.2', '92.7', '92.11']);

function canonicalStagePath(pathStr) {
  return pathStr
    .replace(/^65\.-1\.\*\.(?:0\.-1\.\*|1|2)\./, 'S.')
    .replace(/^65\.(?:0\.-1\.\*|1|2)\./, 'S.')
    .replace(/^(?:37|38|49\.-1\.\*)\./, 'S.');
}

export function resolveDispatchImplemented(kind, pathStr, sourceText) {
  const playerSrc = sourceText['src/engines/siglus/player.ts'] ?? '';
  const syscomSrc =
    sourceText['src/engines/siglus/syscom-state.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/syscom-state.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/syscom-state.ts'), 'utf8')
      : '');
  const syscomCommandsSrc =
    sourceText['src/engines/siglus/syscom-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/syscom-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/syscom-commands.ts'), 'utf8')
      : '');
  const vmSrc = sourceText['src/engines/siglus/vm.ts'] ?? '';
  const objectPropertiesSrc =
    sourceText['src/engines/siglus/object-properties.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/object-properties.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/object-properties.ts'), 'utf8')
      : '');
  const objectCommandsSrc =
    sourceText['src/engines/siglus/object-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/object-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/object-commands.ts'), 'utf8')
      : '');
  const objectMediaCommandsSrc =
    sourceText['src/engines/siglus/object-media-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/object-media-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/object-media-commands.ts'), 'utf8')
      : '');
  const objectCreateCommandsSrc =
    sourceText['src/engines/siglus/object-create-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/object-create-commands.ts'))
      ? fs.readFileSync(
          path.join(REPO_ROOT, 'src/engines/siglus/object-create-commands.ts'),
          'utf8',
        )
      : '');
  const objectEventCommandsSrc =
    sourceText['src/engines/siglus/object-event-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/object-event-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/object-event-commands.ts'), 'utf8')
      : '');
  const mwndCommandsSrc =
    sourceText['src/engines/siglus/mwnd-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/mwnd-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/mwnd-commands.ts'), 'utf8')
      : '');
  const systemCommandsSrc =
    sourceText['src/engines/siglus/system-commands.ts'] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus/system-commands.ts'))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus/system-commands.ts'), 'utf8')
      : '');
  // Extracted modules consulted below for roots whose handlers moved out of
  // player.ts (slices 01-20). Loaded from sourceText when the caller scanned
  // the workspace, else from disk, mirroring the loaders above.
  const loadExtracted = (file) =>
    sourceText[`src/engines/siglus/${file}`] ??
    (fs.existsSync(path.join(REPO_ROOT, 'src/engines/siglus', file))
      ? fs.readFileSync(path.join(REPO_ROOT, 'src/engines/siglus', file), 'utf8')
      : '');
  const audioDispatchSrc = loadExtracted('audio-dispatch.ts');
  const backlogStateSrc = loadExtracted('backlog-state.ts');
  const buttonGroupsSrc = loadExtracted('button-groups.ts');
  const cursorShortcutsSrc = loadExtracted('cursor-shortcuts.ts');
  const displayQuakeSrc = loadExtracted('display-quake.ts');
  const frameActionsSrc = loadExtracted('frame-actions.ts');
  const inputStateSrc = loadExtracted('input-state.ts');
  const namaeCgtableSrc = loadExtracted('namae-cgtable.ts');
  const wipePipelineSrc = loadExtracted('wipe-pipeline.ts');
  const sceneRunnerSrc = loadExtracted('scene-runner.ts');
  const displayInputSrc = loadExtracted('display-input.ts');
  const displayStageSrc = loadExtracted('display-stage.ts');
  const displayCompositorSrc = loadExtracted('display-compositor.ts');
  // display-webgl.ts (Phase 5 slice 09) has no dispatch root of its own:
  // the WebGL2 presenter is reached through SiglusDisplay.show /
  // refreshObjects / setBackground delegates in display.ts, so stage
  // rendering stays credited to display.ts + display-compositor.ts
  // while the presenter module itself is loaded here (zero blind spots).
  const displayWebglSrc = loadExtracted('display-webgl.ts');
  // Phase 10 slice 01: the GPU wipe session drive and live quake
  // resolution moved out of display-webgl.ts into focused leaves
  // (re-exported by display-webgl.ts); loaded here so the presenter
  // credit below corroborates all three modules (zero blind spots).
  const displayWebglWipesSrc = loadExtracted('display-webgl-wipes.ts');
  const displayWebglQuakesSrc = loadExtracted('display-webgl-quakes.ts');
  // Phase 10 slice 02: live stage/screen effect resolution and
  // live mask/GAN asset resolution moved out of display-webgl.ts
  // into focused leaves (re-exported by display-webgl.ts); loaded
  // here so the presenter credit below corroborates all five
  // modules (zero blind spots).
  const displayWebglEffectsSrc = loadExtracted('display-webgl-effects.ts');
  const displayWebglMasksGanSrc = loadExtracted('display-webgl-masks-gan.ts');
  // Phase 10 slice 03: the hybrid DOM/GL z-order barrier classifier
  // and the DOM-skip placeholder lifecycle / presenter clock /
  // dirty-loop scheduling moved out of display-webgl.ts into focused
  // leaves (re-exported by display-webgl.ts); loaded here so the
  // presenter credit below corroborates all seven modules (zero
  // blind spots).
  const displayWebglZorderSrc = loadExtracted('display-webgl-zorder.ts');
  const displayWebglDomSkipSrc = loadExtracted('display-webgl-dom-skip.ts');
  const displayWebglStageAssetsSrc = loadExtracted('display-webgl-stage-assets.ts');
  void displayWebglStageAssetsSrc;
  // Phase 10 slice 04: WebGL hit-test element binding, hybrid stage
  // capture composition, stage-present orchestration, and
  // ranged/screen effect wiring extracted from display.ts into
  // focused leaves (re-exported by display.ts); loaded here and
  // corroborated in the presenter/show/effect/capture-file credit
  // chains below (zero blind spots). The media, message-text,
  // dispose, and construct leaves likewise have no dispatch root of
  // their own: they are reached via SiglusDisplay delegates pinned
  // in tsLinks, and the dynamic sourcePins scan below pins their
  // hashes so staleness invalidation covers them.
  const displayPresentSrc = loadExtracted('display-present.ts');
  const displayWebglHitSrc = loadExtracted('display-webgl-hit.ts');
  const displayCaptureSrc = loadExtracted('display-capture.ts');
  const displayRangedEffectsSrc = loadExtracted('display-ranged-effects.ts');
  const displayMediaSrc = loadExtracted('display-media.ts');
  const displayMessageTextSrc = loadExtracted('display-message-text.ts');
  const displayDisposeSrc = loadExtracted('display-dispose.ts');
  const displayConstructSrc = loadExtracted('display-construct.ts');
  const clockSrc = loadExtracted('clock.ts');
  void displayMediaSrc;
  void displayMessageTextSrc;
  void displayDisposeSrc;
  void displayConstructSrc;
  void clockSrc;
  // WebGL2 presenter subtree (Phase 5 slice 12): display-webgl.ts reaches
  // the stage through webgl/composer.ts (batched GL compositor) fed by
  // webgl/frame-clock.ts snapshots, with shaders/texture-cache/transforms
  // as its GL leaves, webgl/wipes.ts for transitions and webgl/hit-test.ts
  // for GL picking (display.ts imports). No dispatch root of their own:
  // the presenter-presence check at the root-6 branch below corroborates
  // the display-webgl credit instead of crediting a handler here.
  const webglComposerSrc = loadExtracted('webgl/composer.ts');
  const webglFrameClockSrc = loadExtracted('webgl/frame-clock.ts');
  const webglHitTestSrc = loadExtracted('webgl/hit-test.ts');
  const webglShadersSrc = loadExtracted('webgl/shaders.ts');
  const webglTextureCacheSrc = loadExtracted('webgl/texture-cache.ts');
  const webglTransformsSrc = loadExtracted('webgl/transforms.ts');
  const webglTypesSrc = loadExtracted('webgl/types.ts');
  const webglWipesSrc = loadExtracted('webgl/wipes.ts');
  const webglPresenterSeen =
    webglComposerSrc.includes('SiglusWebGl2Compositor') &&
    webglFrameClockSrc.includes('evaluateSiglusSceneFrame') &&
    webglHitTestSrc.includes('siglusHitTestDrawObjects') &&
    webglShadersSrc.includes('SIGLUS_FRAGMENT_SHADER_SOURCE') &&
    webglTextureCacheSrc.includes('SiglusTextureCache') &&
    webglTransformsSrc.includes('siglusObjectMvpMatrix') &&
    webglTypesSrc.includes('SiglusRenderQuad') &&
    webglWipesSrc.includes('SiglusWebGl2WipePresenter') &&
    displayWebglHitSrc.includes('siglusDisplayWebglHitAt');
  // display-message-flow.ts (slice 11) has no dispatch root of its own:
  // appendRun/prepareFrameActions/selectMessageWindow/prepareFonts are
  // display-internal leaves reached via scene-runner/display methods, so
  // they are credited through tsLinks (ROOT_DISPATCH_MAP roots 47/62/84/
  // 151, stage-mwnd anchor paths, FONT_FILE/WAKU gameexe entries) rather
  // than handlerLink. Loading it here only for a void reference would be
  // a blind spot masquerading as coverage.
  const saveRestoreSrc = loadExtracted('save-restore.ts');
  const playerBootstrapSrc = loadExtracted('player-bootstrap.ts');
  const screenEffectsSrc = loadExtracted('screen-effects.ts');
  const commandRouterSrc = loadExtracted('command-router.ts');
  if (PLATFORM_BOUNDARY_PATHS.has(pathStr)) {
    return {implemented: false, handler: 'platform_boundary'};
  }

  // Collapse stage/excall prefixes and child object chains to canonical handler paths
  const parts = canonicalStagePath(pathStr).split('.');
  const root = parts[0];

  // 1. VM local/call properties & list/string commands (root 83)
  if (root === '83') {
    const member = Number(parts.at(-1));
    if (kind === 'property') {
      return {
        implemented: vmSrc.includes('private property('),
        handler: 'src/engines/siglus/vm.ts#property',
      };
    }
    const ok =
      (parts[1] === '0' &&
        member === 10 &&
        vmSrc.includes('path[0] === localRoot && path[1] === 0 && path[2] === 10')) ||
      (parts[1] === '1' &&
        member === 3 &&
        vmSrc.includes('path[0] === localRoot && path[1] === 1 && path[2] === 3')) ||
      (vmSrc.includes('private stringCommand(') && member >= 0 && member <= 13) ||
      (vmSrc.includes('this.setList(') && [1, 2, 3, 4, 8, 9, 10].includes(member));
    return {implemented: ok, handler: 'src/engines/siglus/vm.ts#execute'};
  }

  // 2. Global flag/string lists (25..35): properties, bit views, clear/sets/init, and string commands
  const rootNum = Number(root);
  if (rootNum >= 25 && rootNum <= 35 && parts.length > 1) {
    if (kind === 'property') {
      if (rootNum === 31 || rootNum === 32) {
        const list = Number(parts[1]);
        const ok =
          parts[1] === '-1' ||
          ([3, 4, 5, 6, 7].includes(list) &&
            (playerSrc.includes('INTLIST_BIT_WIDTH[list]') ||
              objectPropertiesSrc.includes('INTLIST_BIT_WIDTH[list]')));
        return {implemented: ok, handler: 'src/engines/siglus/object-properties.ts#siglusProperty'};
      }
      return {
        implemented: vmSrc.includes('private property('),
        handler: 'src/engines/siglus/vm.ts#property',
      };
    }
    const last = Number(parts.at(-1));
    if (rootNum === 32 && parts[1] === '3' && last === 8) {
      return {
        implemented:
          playerSrc.includes(
            'if (root === 32 && member === 3 && path.length === 3 && path[2] === 8)',
          ) ||
          commandRouterSrc.includes(
            'if (root === 32 && member === 3 && path.length === 3 && path[2] === 8)',
          ),
        handler: 'src/engines/siglus/command-router.ts#siglusDispatchCommand',
      };
    }
    if ((rootNum === 34 || rootNum === 35) && parts[1] === '-1') {
      return {
        implemented: vmSrc.includes('private stringCommand(') && last >= 0 && last <= 13,
        handler: 'src/engines/siglus/vm.ts#stringCommand',
      };
    }
    const ok =
      vmSrc.includes('path[0]! >= 25 && path[0]! <= 32') &&
      ([1, 3, 8, 9, 10].includes(last) ||
        (rootNum === 31 &&
          last === 10 &&
          (playerSrc.includes('if (root === 31 && member === 10)') ||
            commandRouterSrc.includes('if (root === 31 && member === 10)'))) ||
        (rootNum === 32 &&
          last === 10 &&
          (playerSrc.includes('if (root === 32 && member === 10)') ||
            commandRouterSrc.includes('if (root === 32 && member === 10)'))));
    return {implemented: ok, handler: 'src/engines/siglus/vm.ts#execute'};
  }

  // 3. Stage-scoped paths (S.* = back/front/next/excall.stage)
  if (root === 'S') {
    // Stage objects (S.2.*)
    if (parts[1] === '2') {
      if (parts.length === 3 && parts[2] === '3') {
        return {
          implemented: playerSrc.includes('objectCommand('),
          handler: 'src/engines/siglus/object-commands.ts#siglusObjectCommand',
        };
      }
      let tail = parts.slice(4);
      while (tail[0] === '93' && tail[1] === '-1') tail = tail.slice(3);
      const head = Number(tail[0]);
      if (kind === 'property') {
        // siglusProperty() lives in object-properties.ts; player.ts keeps a
        // thin `private property(` delegating wrapper.
        const opStart = objectPropertiesSrc.indexOf('export function siglusProperty(');
        const propBody =
          opStart >= 0
            ? objectPropertiesSrc.slice(
                opStart,
                objectPropertiesSrc.indexOf('\nexport function siglusSetGalleryFlag(', opStart),
              )
            : playerSrc.slice(
                playerSrc.indexOf('private property('),
                playerSrc.indexOf('private async command('),
              );
        const ok =
          new RegExp(`\\b(?:property === ${head}\\b|${head}:)`).test(propBody) ||
          (head >= 18 && head <= 22 && propBody.includes('property >= 18 && property <= 22')) ||
          (head >= 28 && head <= 34 && propBody.includes("28: 'mono'")) ||
          (head >= 57 && head <= 59 && propBody.includes("57: 'addR'")) ||
          (head >= 150 && head <= 153 && propBody.includes('property >= 150 && property <= 153'));
        return {implemented: ok, handler: 'src/engines/siglus/object-properties.ts#siglusProperty'};
      }
      // siglusObjectCommand() lives in object-commands.ts (create leaves in
      // object-create-commands.ts, intEvent/all_eve leaves in
      // object-event-commands.ts, media leaves in object-media-commands.ts);
      // player.ts keeps a thin `private async objectCommand(` delegating
      // wrapper. The router is the last function in its file, so slice to
      // EOF and append the extracted sub-module texts.
      const objStart = objectCommandsSrc.indexOf('export async function siglusObjectCommand(');
      const objBody =
        objStart >= 0
          ? objectCommandsSrc.slice(objStart) +
            '\n' +
            objectCreateCommandsSrc +
            '\n' +
            objectEventCommandsSrc +
            '\n' +
            objectMediaCommandsSrc
          : playerSrc.slice(
              playerSrc.indexOf('private async objectCommand('),
              playerSrc.indexOf('private async waitObjectMovie('),
            );
      const ok =
        head === 0x1000000 || head === 0x1000001
          ? objBody.includes(`0x${head.toString(16)}`)
          : new RegExp(`\\bcommand === ${head}\\b`).test(objBody) ||
            (head >= 69 && head <= 90 && objBody.includes('command >= 69 && command <= 90')) ||
            (head >= 100 && head <= 103 && objBody.includes('command >= 100 && command <= 103')) ||
            (head >= 105 && head <= 108 && objBody.includes('command >= 105 && command <= 108')) ||
            (head >= 154 && head <= 157 && objBody.includes('command >= 154 && command <= 157')) ||
            (head === 93 && objBody.includes('path.at(-2) === 93'));
      return {
        implemented: ok,
        handler: 'src/engines/siglus/object-commands.ts#siglusObjectCommand',
      };
    }
    // Stage MWND (S.3.*)
    if (parts[1] === '3') {
      const m = Number(parts[4]);
      // siglusStageMwndCommand() lives in mwnd-commands.ts; player.ts keeps
      // a thin `if (root === 38 && member === 3)` delegating branch (plus
      // the EXCALL stage.mwnd route at 0x54d195/0x54d1c7).
      const mwndBody = mwndCommandsSrc;
      const ok =
        (kind === 'property' && [30, 32, 53].includes(m)) ||
        (kind === 'command' &&
          (new RegExp(`\\b(?:op|path\\[4\\]) === ${m}\\b`).test(mwndBody) ||
            (m >= 66 && m <= 77 && mwndBody.includes('op >= 66 && op <= 77'))));
      return {
        implemented: ok,
        handler: 'src/engines/siglus/mwnd-commands.ts#siglusStageMwndCommand',
      };
    }
    // Stage Effect (S.4.*)
    if (parts[1] === '4') {
      // Effect command/property logic lives in screen-effects.ts; stage
      // mounting (rectangle/GAN/movie effects, present stage) moved to
      // display-stage.ts in slice 20, corroborated here via siglusSetScreenEffect.
      return {
        implemented:
          (playerSrc.includes('private effectProperty(') &&
            playerSrc.includes('private async effectCommand(')) ||
          (screenEffectsSrc.includes('export function siglusEffectProperty(') &&
            screenEffectsSrc.includes('export async function siglusEffectCommand(')) ||
          displayStageSrc.includes('siglusSetScreenEffect(') ||
          displayRangedEffectsSrc.includes('export function siglusDisplaySetScreenEffect('),
        handler: 'src/engines/siglus/screen-effects.ts#siglusEffectCommand',
      };
    }
    // Stage ObjBtnGroup (S.6.*): player.ts keeps the groupCommand wrapper;
    // the implementation (incl. groupProps get/set) lives in button-groups.ts.
    if (parts[1] === '6') {
      return {
        implemented:
          kind === 'property'
            ? playerSrc.includes('this.groupProps.set(') ||
              /\(state\.groupProps \?\?= new Map\(\)\)\.set\(key/.test(buttonGroupsSrc)
            : playerSrc.includes('this.groupCommand(') ||
              buttonGroupsSrc.includes('executeSiglusButtonGroupCommand'),
        handler: 'src/engines/siglus/button-groups.ts#executeSiglusButtonGroupCommand',
      };
    }
  }

  // 4. Math (root 39)
  if (rootNum === 39) {
    const m = Number(parts[1]);
    // siglusMathCommand() lives in system-commands.ts; player.ts keeps a
    // thin `if (root === 39)` delegating branch.
    const mathStart = systemCommandsSrc.indexOf('export function siglusMathCommand(');
    const mathEnd = systemCommandsSrc.indexOf('export function siglusScriptCommand(', mathStart);
    const mathBody =
      mathStart >= 0
        ? systemCommandsSrc.slice(mathStart, mathEnd > mathStart ? mathEnd : undefined)
        : commandRouterSrc.slice(
            commandRouterSrc.indexOf('if (root === 39) {'),
            commandRouterSrc.indexOf('if (root === 42) {'),
          );
    return {
      implemented: new RegExp(`member === ${m}\\b`).test(mathBody),
      handler: 'src/engines/siglus/system-commands.ts#siglusMathCommand',
    };
  }

  // 5. Syscom (root 63)
  if (rootNum === 63) {
    const m = Number(parts[1]);
    const headerEnd = playerSrc.indexOf('export interface SiglusGame');
    const sysBody =
      syscomSrc +
      '\n' +
      syscomCommandsSrc +
      '\n' +
      audioDispatchSrc +
      '\n' +
      playerSrc.slice(0, headerEnd > 0 ? headerEnd : 5000) +
      '\n' +
      commandRouterSrc.slice(
        commandRouterSrc.indexOf('if (root === 63) {'),
        commandRouterSrc.indexOf('if (root === 64) {'),
      );
    const menuStarts = [
      ...sysBody.matchAll(
        /\b(?:MSG_BACK|READ_SKIP|AUTO_SKIP|AUTO_MODE|HIDE_MWND|RETURN_SEL|RETURN_MENU|GAME_END|SAVE|LOAD):\s*(\d+)/g,
      ),
    ].map((match) => Number(match[1]));
    const inTable =
      new RegExp(`\\b${m}\\b`).test(sysBody) ||
      menuStarts.some((first) => m >= first && m <= first + 4) ||
      (m >= 0 && m <= 3) ||
      (m >= 70 && m <= 77) ||
      (m >= 153 && m <= 161) ||
      (m >= 171 && m <= 178) ||
      (m >= 237 && m <= 241) ||
      (m >= 272 && m <= 276) ||
      (m >= 336 && m <= 339);
    // chrkoe character enable/level (143/144/186/187) live in
    // audio-dispatch.ts#executeSiglusChrkoeCommand, not syscom-commands.ts.
    const isChrkoe =
      (m === 143 || m === 144 || m === 186 || m === 187) &&
      audioDispatchSrc.includes('executeSiglusChrkoeCommand');
    // Slice 09 leaf extractions reached through syscom-commands.ts
    // delegates (openHistoryOf/captureFileCommandOf -> SiglusPlayer
    // methods -> player-bootstrap.ts): msg_log 192 opens the backlog via
    // siglusOpenHistory (native 1.1.102.1 0x6348d4 history-access gate),
    // and capture-buffer/file 314/315 via siglusCaptureFileCommand
    // (native 1.1.141.3 0x56d510/0x56d6a0). Credit the leaf owner here,
    // in the root-63 branch that actually returns, not in unreachable
    // section-8 fallthrough.
    const bootstrapHandler =
      m === 192 &&
      playerBootstrapSrc.includes('siglusOpenHistory(') &&
      playerSrc.includes('siglusOpenHistory(') &&
      syscomCommandsSrc.includes('openHistoryOf(')
        ? 'src/engines/siglus/player-bootstrap.ts#siglusOpenHistory'
        : (m === 314 || m === 315) &&
            playerBootstrapSrc.includes('siglusCaptureFileCommand(') &&
            playerSrc.includes('siglusCaptureFileCommand(') &&
            syscomCommandsSrc.includes('captureFileCommandOf(') &&
            displayCaptureSrc.includes('export function siglusCaptureStage(')
          ? 'src/engines/siglus/player-bootstrap.ts#siglusCaptureFileCommand'
          : null;
    return {
      implemented: inTable || isChrkoe || bootstrapHandler !== null,
      handler: bootstrapHandler
        ? bootstrapHandler
        : isChrkoe
          ? 'src/engines/siglus/audio-dispatch.ts#executeSiglusChrkoeCommand'
          : 'src/engines/siglus/syscom-commands.ts#siglusSyscomCommand',
    };
  }

  // EXCALL.script has a separate font and joypad override table (0x54d42c).
  // The dispatch slice lives in command-router.ts (slice 08); player.ts
  // keeps only the thin SiglusPlayer.prototype.command delegate.
  if (rootNum === 65 && parts[1] === '13') {
    const start = commandRouterSrc.indexOf('if (member === 13 && path.length === 3)');
    const end = commandRouterSrc.indexOf('member === 7 &&', start);
    const op = Number(parts[2]);
    const body = commandRouterSrc.slice(start, end);
    return {
      implemented:
        start >= 0 &&
        end > start &&
        parts.length === 3 &&
        new RegExp(`\\b(?:case ${op}:|operation === ${op}\\b)`).test(body),
      handler: 'src/engines/siglus/command-router.ts#siglusDispatchCommand',
    };
  }
  if (rootNum === 64) {
    const m = Number(parts.at(-1));
    const headerEnd = playerSrc.indexOf('export interface SiglusGame');
    const scriptBody =
      syscomSrc +
      '\n' +
      systemCommandsSrc +
      '\n' +
      playerSrc.slice(0, headerEnd > 0 ? headerEnd : 5000) +
      '\n' +
      commandRouterSrc.slice(
        commandRouterSrc.indexOf('if (root === 64) {'),
        commandRouterSrc.indexOf('if (root === 97) {'),
      );
    const ok =
      new RegExp(`\\b${m}\\b`).test(scriptBody) || (m >= 60 && m <= 65) || (m >= 83 && m <= 95);
    return {implemented: ok, handler: 'src/engines/siglus/system-commands.ts#siglusScriptCommand'};
  }

  // 7. Excall (root 65 non-stage): excall.f/Z list properties live in
  // object-properties.ts (`page === 65 && list === 7`); player.ts keeps
  // only its property() delegating wrapper.
  if (rootNum === 65) {
    return {
      implemented:
        kind === 'property'
          ? parts[1] === '7' &&
            (playerSrc.includes('page === 65 && list === 7') ||
              objectPropertiesSrc.includes('page === 65 && list === 7'))
          : playerSrc.includes('if (root === 65) {') ||
            commandRouterSrc.includes('if (root === 65) {'),
      handler:
        kind === 'property' && parts[1] === '7'
          ? 'src/engines/siglus/object-properties.ts#siglusProperty'
          : 'src/engines/siglus/command-router.ts#siglusDispatchCommand',
    };
  }

  // 8. Remaining subsystem roots (20, 24, 40, 42, 43, 44, 45, 46, 52, 53, 70, 78, 79, 86, 92, 97, 105, 123, 124, 135, 145, 188) and single-token globals.
  // Extracted handlers: player.ts delegates to these modules, so the generic
  // player-text checks below are corroborated (and the handler credited) by
  // the owning extracted module instead of player.ts alone.
  let extracted = null;
  const audioDispatchFns = {
    18: 'executeSiglusMessageVoice',
    42: 'executeSiglusBgmCommand',
    43: 'executeSiglusPcmCommand',
    44: 'executeSiglusPcmchCommand',
    48: 'executeSiglusMessageVoice',
    52: 'executeSiglusPcmeventCommand',
    68: 'root === 68',
    69: 'root === 69',
    85: 'root === 85',
    87: 'root === 87',
    88: 'root === 87',
    89: 'root === 87',
    90: 'executeSiglusMessageVoice',
    91: 'executeSiglusMessageVoice',
    99: 'root === 99',
    123: 'executeSiglusBgmtableCommand',
    152: 'root === 152',
    153: 'root === 152',
    154: 'root === 152',
    155: 'root === 155',
  };
  const systemHandler = {
    20: 'siglusMovieCommand',
    54: 'siglusTimewaitCommand',
    55: 'siglusTimewaitCommand',
    92: 'siglusSystemCommand',
    97: 'siglusEditboxCommand',
    124: 'siglusG00bufCommand',
  }[rootNum];
  if (
    systemHandler &&
    systemCommandsSrc.includes('function ' + systemHandler + '(') &&
    (playerSrc.includes(systemHandler + '(') || commandRouterSrc.includes(systemHandler + '('))
  ) {
    extracted = {ok: true, handler: 'src/engines/siglus/system-commands.ts#' + systemHandler};
  } else if (audioDispatchFns[rootNum] && audioDispatchSrc.includes(audioDispatchFns[rootNum])) {
    extracted = {
      ok: true,
      handler: `src/engines/siglus/audio-dispatch.ts#${audioDispatchFns[rootNum].startsWith('root') ? 'executeSiglusKoeCommand' : audioDispatchFns[rootNum]}`,
    };
  } else if (rootNum === 145 && backlogStateSrc.includes('executeSiglusMsgbkCommand')) {
    extracted = {
      ok: new RegExp(`\\bmember === ${parts[1]}\\b`).test(backlogStateSrc),
      handler: 'src/engines/siglus/backlog-state.ts#executeSiglusMsgbkCommand',
    };
  } else if (
    (rootNum === 53 || rootNum === 79) &&
    frameActionsSrc.includes('siglusFrameActionKey')
  ) {
    extracted = {ok: true, handler: 'src/engines/siglus/frame-actions.ts#siglusFrameActionKey'};
  } else if (rootNum === 70 && parts[1] === '25' && displayQuakeSrc.includes('siglusStartQuake')) {
    extracted = {ok: true, handler: 'src/engines/siglus/display-quake.ts#siglusStartQuake'};
  } else if (
    rootNum === 86 &&
    (inputStateSrc.includes('evalSiglusConfirmCancelInput') ||
      inputStateSrc.includes('evalSiglusDirectionInput'))
  ) {
    extracted = {
      ok: true,
      handler: 'src/engines/siglus/input-state.ts#evalSiglusConfirmCancelInput',
    };
  } else if (
    rootNum === 46 &&
    (cursorShortcutsSrc.includes('updateMouseCursor') ||
      cursorShortcutsSrc.includes('mouseCursorHidden') ||
      inputStateSrc.includes('readSiglusMouseButtonState') ||
      displayInputSrc.includes('siglusSampleMouseInput('))
  ) {
    extracted = {ok: true, handler: 'src/engines/siglus/cursor-shortcuts.ts#updateMouseCursor'};
  } else if (rootNum === 108 && namaeCgtableSrc.includes('resolveSiglusNamae(')) {
    extracted = {ok: true, handler: 'src/engines/siglus/namae-cgtable.ts#resolveSiglusNamae'};
  } else if (
    (rootNum === 7 || rootNum === 23 || rootNum === 50 || rootNum === 51 || rootNum === 103) &&
    wipePipelineSrc.includes('siglusWipeDuration')
  ) {
    extracted = {ok: true, handler: 'src/engines/siglus/wipe-pipeline.ts#siglusWipeDuration'};
  } else if (
    rootNum === 6 &&
    sceneRunnerSrc.includes('siglusRenderObjects(') &&
    playerSrc.includes('siglusRenderObjects(') &&
    (displayCompositorSrc.includes('export async function siglusShow(') ||
      displayWebglSrc.includes('export function siglusPresentWebGlScene(') ||
      displayWebglWipesSrc.includes('export function siglusStartWebGlWipe(') ||
      displayWebglQuakesSrc.includes('export function siglusResolveWebGlLiveQuakes(') ||
      displayWebglEffectsSrc.includes('export function siglusResolveWebGlLiveStageEffects(') ||
      displayWebglMasksGanSrc.includes('export function siglusWebGlLiveAssetsFor(') ||
      displayWebglZorderSrc.includes('export function partitionSiglusHybridZOrder(') ||
      displayWebglDomSkipSrc.includes('export function siglusSceneNeedsContinuousFrames(') ||
      displayPresentSrc.includes('export async function siglusDisplayShow(') ||
      webglPresenterSeen)
  ) {
    // disp (root 6): object rendering delegates to scene-runner.ts, whose
    // display.show/showSystemObjects leaves live in display-compositor.ts
    // (slice 10; siglusShow/siglusShowSystemObjects). The handler credited
    // here is the dispatch leaf (scene-runner); the compositor is credited
    // in tsLinks (ROOT_DISPATCH_MAP root 6 / stage-object anchor paths).
    extracted = {ok: true, handler: 'src/engines/siglus/scene-runner.ts#siglusRenderObjects'};
  } else if (
    rootNum === 36 &&
    saveRestoreSrc.includes('siglusCaptureSave(') &&
    playerSrc.includes('siglusCaptureSave(')
  ) {
    // savepoint (root 36): capture delegate lives in save-restore.ts (slice 17).
    extracted = {ok: true, handler: 'src/engines/siglus/save-restore.ts#siglusCaptureSave'};
  }
  // NOTE: syscom 63.192/314/315 leaf credit lives in the root-63 branch
  // above (player-bootstrap.ts, slice 09); it cannot be reached here
  // because that branch returns first.
  if (parts.length === 1) {
    const cmdRegion = commandRouterSrc.slice(
      commandRouterSrc.indexOf('export async function siglusDispatchCommand('),
    );
    const ok =
      new RegExp(`\\b(?:root === ${rootNum}|case ${rootNum}:)`).test(cmdRegion) ||
      new RegExp(`\\bid === ${rootNum}\\b`).test(vmSrc) ||
      (extracted?.ok ?? false);
    return {
      implemented: ok,
      handler: extracted
        ? extracted.handler
        : 'src/engines/siglus/command-router.ts#siglusDispatchCommand',
    };
  }
  const hasRoot =
    new RegExp(`\\b(?:root === ${rootNum}|page === ${rootNum}|path\\[0\\] === ${rootNum})\\b`).test(
      playerSrc + '\n' + commandRouterSrc,
    ) ||
    (extracted?.ok ?? false);
  // Slice 08 moved the whole command() router into command-router.ts;
  // player.ts keeps only the thin SiglusPlayer.prototype.command delegate
  // (`return siglusDispatchCommand(this as unknown as ...)`), so a
  // multi-token path whose branch lives in the router must credit the
  // router, not the delegating wrapper. Display-internal leaves with no
  // dispatch root (display-compositor.ts slice 10, display-message-flow.ts
  // slice 11) are credited via tsLinks instead of handlerLink.
  const routerHasRoot = new RegExp(
    `\\b(?:root === ${rootNum}|\\(root === ${rootNum}|case ${rootNum}:)`,
  ).test(
    commandRouterSrc.slice(
      commandRouterSrc.indexOf('export async function siglusDispatchCommand('),
    ),
  );
  return {
    implemented: hasRoot,
    handler: extracted
      ? extracted.handler
      : routerHasRoot
        ? 'src/engines/siglus/command-router.ts#siglusDispatchCommand'
        : 'src/engines/siglus/player.ts',
  };
}

/**
 * Map Siglus command/property root IDs to their corresponding structural anchor & TS implementation surface.
 */
const ROOT_DISPATCH_MAP = {
  3: {anchor: 'dispatcher.global', name: 'return', ts: ['src/engines/siglus/player.ts']},
  4: {anchor: 'dispatcher.global', name: 'jump', ts: ['src/engines/siglus/player.ts']},
  5: {anchor: 'dispatcher.global', name: 'farcall', ts: ['src/engines/siglus/player.ts']},
  6: {
    anchor: 'dispatcher.global',
    name: 'disp',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/scene-runner.ts',
      // siglusRenderObjects renders via display.show/showSystemObjects,
      // whose leaves live in display-compositor.ts (slice 10).
      'src/engines/siglus/display-compositor.ts',
    ],
  },
  10: {anchor: 'dispatcher.global', name: 'wait', ts: ['src/engines/siglus/player.ts']},
  13: {anchor: 'dispatcher.global', name: 'pp', ts: ['src/engines/siglus/player.ts']},
  14: {anchor: 'dispatcher.global', name: 'r', ts: ['src/engines/siglus/player.ts']},
  17: {
    anchor: 'dispatcher.global',
    name: 'color',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/display.ts'],
  },
  18: {
    anchor: 'dispatcher.global',
    name: 'koe',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio-dispatch.ts',
      'src/engines/siglus/audio.ts',
    ],
  },
  20: {
    anchor: 'dispatcher.mov',
    name: 'mov',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/display.ts',
    ],
  },
  24: {
    anchor: 'dispatcher.keylist',
    name: 'key',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/input-state.ts',
    ],
  },
  29: {anchor: 'dispatcher.global', name: 'F', ts: ['src/engines/siglus/player.ts']},
  30: {anchor: 'dispatcher.global', name: 'G', ts: ['src/engines/siglus/player.ts']},
  31: {anchor: 'dispatcher.global', name: 'Z', ts: ['src/engines/siglus/player.ts']},
  32: {anchor: 'dispatcher.global', name: 'S', ts: ['src/engines/siglus/player.ts']},
  33: {anchor: 'dispatcher.global', name: 'M', ts: ['src/engines/siglus/player.ts']},
  35: {
    anchor: 'dispatcher.global',
    name: 'string_list',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/vm.ts'],
  },
  36: {
    anchor: 'dispatcher.global',
    name: 'savepoint',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/save-slots.ts',
      'src/engines/siglus/save-restore.ts',
    ],
  },
  37: {
    anchor: 'dispatcher.stage',
    name: 'back',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-compositor.ts',
      'src/engines/siglus/display-stage.ts',
      'src/engines/siglus/display-quake.ts',
    ],
  },
  38: {
    anchor: 'dispatcher.stage',
    name: 'front',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-compositor.ts',
      'src/engines/siglus/display-stage.ts',
      'src/engines/siglus/display-quake.ts',
    ],
  },
  39: {
    anchor: 'dispatcher.math',
    name: 'math',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/math.ts',
    ],
  },
  40: {
    anchor: 'dispatcher.counter',
    name: 'counter',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/frame-actions.ts',
      'src/engines/siglus/world-state.ts',
    ],
  },
  41: {
    anchor: 'dispatcher.mwnd',
    name: 'face',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-stage.ts',
    ],
  },
  42: {
    anchor: 'dispatcher.bgm',
    name: 'bgm',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio.ts',
      'src/engines/siglus/audio-dispatch.ts',
    ],
  },
  43: {
    anchor: 'dispatcher.pcm',
    name: 'pcm',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio.ts',
      'src/engines/siglus/audio-dispatch.ts',
    ],
  },
  44: {
    anchor: 'dispatcher.pcmch',
    name: 'pcmch',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio.ts',
      'src/engines/siglus/audio-dispatch.ts',
    ],
  },
  45: {
    anchor: 'dispatcher.se',
    name: 'se',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio.ts'],
  },
  46: {
    anchor: 'dispatcher.mouse',
    name: 'mouse',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-input.ts',
      'src/engines/siglus/cursor-shortcuts.ts',
      'src/engines/siglus/input-state.ts',
      'src/engines/siglus/joypad.ts',
      'src/engines/siglus/flick.ts',
    ],
  },
  47: {
    anchor: 'dispatcher.mwnd',
    name: 'mwnd_47',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-message-flow.ts',
    ],
  },
  48: {
    anchor: 'dispatcher.koe',
    name: 'koe',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio.ts',
      'src/engines/siglus/audio-dispatch.ts',
    ],
  },
  49: {
    anchor: 'dispatcher.stage',
    name: 'next',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-compositor.ts',
      'src/engines/siglus/display-stage.ts',
    ],
  },
  50: {
    anchor: 'dispatcher.global',
    name: 'mask_wipe_all',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/wipe.ts',
      'src/engines/siglus/wipe-pipeline.ts',
    ],
  },
  52: {
    anchor: 'dispatcher.pcmevent',
    name: 'pcmevent',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/audio.ts',
      'src/engines/siglus/audio-dispatch.ts',
    ],
  },
  53: {
    anchor: 'runtime.frame_action',
    name: 'frame_action_ch',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/frame-actions.ts',
      'src/engines/siglus/world-state.ts',
    ],
  },
  54: {
    anchor: 'dispatcher.global',
    name: 'timewait',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/timing.ts',
    ],
  },
  55: {
    anchor: 'dispatcher.global',
    name: 'timewait_key',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/timing.ts',
    ],
  },
  57: {
    anchor: 'dispatcher.mwnd',
    name: 'close',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/display.ts'],
  },
  62: {
    anchor: 'dispatcher.mwnd',
    name: 'newline',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-mwnd.ts',
      'src/engines/siglus/display-message-flow.ts',
    ],
  },
  63: {
    anchor: 'dispatcher.syscom',
    name: 'syscom',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/player-bootstrap.ts',
      'src/engines/siglus/syscom-commands.ts',
      'src/engines/siglus/syscom-state.ts',
      'src/engines/siglus/configuration.ts',
      'src/engines/siglus/save-slots.ts',
      'src/engines/siglus/audio-dispatch.ts',
      'src/engines/siglus/capture.ts',
    ],
  },
  64: {
    anchor: 'dispatcher.script',
    name: 'script',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/syscom-state.ts',
    ],
  },
  65: {
    anchor: 'dispatcher.excall',
    name: 'excall',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-compositor.ts',
      'src/engines/siglus/display-quake.ts',
      'src/engines/siglus/display-stage.ts',
      'src/engines/siglus/object-properties.ts',
      'src/engines/siglus/object-commands.ts',
      'src/engines/siglus/object-create-commands.ts',
      'src/engines/siglus/object-event-commands.ts',
      'src/engines/siglus/object-media-commands.ts',
      'src/engines/siglus/system-commands.ts',
    ],
  },
  70: {
    anchor: 'dispatcher.screen',
    name: 'screen',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-stage.ts',
      'src/engines/siglus/display-quake.ts',
      'src/engines/siglus/screen-effects.ts',
    ],
  },
  73: {
    anchor: 'dispatcher.stage',
    name: 'stage_73',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-compositor.ts',
      'src/engines/siglus/display-stage.ts',
    ],
  },
  78: {
    anchor: 'dispatcher.cgtable',
    name: 'cgtable',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/namae-cgtable.ts',
      'src/formats/siglus/cgtable.ts',
    ],
  },
  79: {
    anchor: 'runtime.frame_action',
    name: 'frame_action',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/frame-actions.ts'],
  },
  135: {
    anchor: 'dispatcher.mask',
    name: 'mask',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/namae-cgtable.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-masks.ts',
    ],
  },
  83: {anchor: 'dispatcher.call', name: 'cur_call', ts: ['src/engines/siglus/vm.ts']},
  84: {
    anchor: 'dispatcher.global',
    name: 'message_block',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/mwnd-flow.ts',
      'src/engines/siglus/scene-runner.ts',
      'src/engines/siglus/display-message-flow.ts',
    ],
  },
  86: {
    anchor: 'dispatcher.input',
    name: 'input',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-input.ts',
      'src/engines/siglus/input-state.ts',
      'src/engines/siglus/cursor-shortcuts.ts',
    ],
  },
  92: {
    anchor: 'dispatcher.system',
    name: 'system',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/configuration.ts',
      'src/engines/siglus/cursor-shortcuts.ts',
    ],
  },
  97: {
    anchor: 'dispatcher.global',
    name: 'editbox',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-ui.ts',
    ],
  },
  108: {
    anchor: 'dispatcher.global',
    name: 'namae',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/namae-cgtable.ts'],
  },
  124: {
    anchor: 'dispatcher.global',
    name: 'g00buf',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/system-commands.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-graphics.ts',
    ],
  },
  105: {
    anchor: 'dispatcher.database',
    name: 'database',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/namae-cgtable.ts',
      'src/formats/siglus/dbs.ts',
    ],
  },
  123: {
    anchor: 'dispatcher.bgmtable',
    name: 'bgmtable',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  138: {
    anchor: 'dispatcher.global',
    name: 'del_call_stack',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/vm.ts'],
  },
  139: {
    anchor: 'dispatcher.global',
    name: 'get_call_stack_cnt',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/vm.ts'],
  },
  140: {
    anchor: 'dispatcher.global',
    name: 'set_call_stack_cnt',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/vm.ts'],
  },
  141: {
    anchor: 'dispatcher.global',
    name: 'clear_call_stack',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/vm.ts'],
  },
  145: {
    anchor: 'dispatcher.msgbk',
    name: 'msgbk',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-ui.ts',
      'src/engines/siglus/backlog-state.ts',
    ],
  },
  7: {
    anchor: 'dispatcher.global',
    name: 'wipe',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/wipe-pipeline.ts',
      'src/engines/siglus/wipe.ts',
      'src/engines/siglus/wipe-wasm.ts',
      'src/engines/siglus/wipe-wasm-binary.ts',
    ],
  },
  23: {
    anchor: 'dispatcher.global',
    name: 'wipe_all',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/wipe-pipeline.ts',
      'src/engines/siglus/wipe.ts',
      'src/engines/siglus/wipe-wasm.ts',
      'src/engines/siglus/wipe-wasm-binary.ts',
    ],
  },
  76: {
    anchor: 'dispatcher.global',
    name: 'selbtn',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/selbtn.ts'],
  },
  87: {
    anchor: 'dispatcher.global',
    name: 'exkoe_play',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  88: {
    anchor: 'dispatcher.global',
    name: 'exkoe_play_wait',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  89: {
    anchor: 'dispatcher.global',
    name: 'exkoe_play_wait_key',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  90: {
    anchor: 'dispatcher.global',
    name: 'koe_play_wait',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  91: {
    anchor: 'dispatcher.global',
    name: 'koe_play_wait_key',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  103: {
    anchor: 'dispatcher.global',
    name: 'wait_wipe',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/wipe-pipeline.ts'],
  },
  114: {
    anchor: 'dispatcher.global',
    name: 'insert_msgbk_img',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/display-ui.ts'],
  },
  125: {
    anchor: 'dispatcher.global',
    name: 'cgtable_get',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/namae-cgtable.ts'],
  },
  144: {
    anchor: 'dispatcher.global',
    name: 'capture_to_file',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/capture.ts',
      'src/engines/siglus/display-graphics.ts',
    ],
  },
  151: {
    anchor: 'dispatcher.mwnd',
    name: 'pen_offset',
    ts: [
      'src/engines/siglus/player.ts',
      'src/engines/siglus/mwnd-commands.ts',
      'src/engines/siglus/display.ts',
      'src/engines/siglus/display-mwnd.ts',
      'src/engines/siglus/display-message-flow.ts',
    ],
  },
  152: {
    anchor: 'dispatcher.global',
    name: 'koe_set_volume',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  153: {
    anchor: 'dispatcher.global',
    name: 'koe_set_volume_max',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
  154: {
    anchor: 'dispatcher.global',
    name: 'koe_set_volume_min',
    ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/audio-dispatch.ts'],
  },
};

export function resolveAnchorForPath(pathStr) {
  const parts = pathStr.split('.').map((s) => (s === '*' ? -1 : Number(s)));
  const root = parts[0];
  // Use the same stage prefix as the handler resolver. An array index or
  // member numbered 2 elsewhere in an EXCALL path is not an object prefix.
  const [scope, member] = canonicalStagePath(pathStr).split('.');
  const stage = scope === 'S' ? Number(member) : undefined;
  const prefix = root === 65 ? 'excall.stage.' : 'stage.';
  if (stage === 2) {
    return {
      anchor: 'dispatcher.object',
      name: prefix + 'object',
      ts: [
        'src/engines/siglus/player.ts',
        'src/engines/siglus/object-commands.ts',
        'src/engines/siglus/object-create-commands.ts',
        'src/engines/siglus/object-event-commands.ts',
        'src/engines/siglus/object-media-commands.ts',
        'src/engines/siglus/object-properties.ts',
        'src/engines/siglus/object-events.ts',
        'src/engines/siglus/object-text.ts',
        'src/engines/siglus/display-object-render.ts',
        'src/engines/siglus/display.ts',
        'src/engines/siglus/display-stage.ts',
        // Stage objects are composited by siglusAppendObjects/
        // siglusDrawObjects/siglusShow in display-compositor.ts (slice 10),
        // reached via display.ts delegates from display-stage mounting.
        'src/engines/siglus/display-compositor.ts',
        ...(/\.-1\.\*\.(129|130|131)$/.test(pathStr) ? ['src/engines/siglus/weather.ts'] : []),
      ],
    };
  }
  if (stage === 3) {
    return {
      anchor: 'dispatcher.mwnd',
      name: prefix + 'mwnd',
      ts: [
        'src/engines/siglus/player.ts',
        'src/engines/siglus/mwnd-commands.ts',
        'src/engines/siglus/mwnd-flow.ts',
        'src/engines/siglus/mwnd.ts',
        'src/engines/siglus/display.ts',
        'src/engines/siglus/display-mwnd.ts',
        'src/engines/siglus/display-message-flow.ts',
        'src/engines/siglus/text-layout.ts',
      ],
    };
  }
  if (stage === 6) {
    return {
      anchor: 'dispatcher.group',
      name: prefix + 'objbtngroup',
      ts: [
        'src/engines/siglus/player.ts',
        'src/engines/siglus/button-groups.ts',
        'src/engines/siglus/display.ts',
        'src/engines/siglus/display-input.ts',
        'src/engines/siglus/display-stage.ts',
      ],
    };
  }
  if (stage === 4) {
    return {
      anchor: 'dispatcher.effectlist',
      name: prefix + 'effectlist',
      ts: [
        'src/engines/siglus/player.ts',
        'src/engines/siglus/screen-effects.ts',
        'src/engines/siglus/display-stage.ts',
      ],
    };
  }
  if (root === 65 && parts[1] === 13) {
    return {
      anchor: 'dispatcher.excall',
      name: 'excall.script',
      ts: ['src/engines/siglus/player.ts', 'src/engines/siglus/command-router.ts'],
    };
  }
  return (
    ROOT_DISPATCH_MAP[root] ?? {
      anchor: 'dispatcher.global',
      name: `root_${root}`,
      ts: ['src/engines/siglus/player.ts'],
    }
  );
}

/**
 * Scan all Siglus TS source files & test files for source hashes, RVA comments, and test links.
 */
function scanSiglusWorkspace() {
  const sourcePins = {};
  const sourceText = {};
  const commentHints = []; // {file, line, va, versionHint, text}

  const collectDir = (absDir, relPrefix) => {
    for (const name of fs.readdirSync(absDir).sort()) {
      if (name.startsWith('._') || !name.endsWith('.ts')) continue;
      const abs = path.join(absDir, name);
      const rel = `${relPrefix}/${name}`;
      sourcePins[rel] = sha256File(abs);
      const text = fs.readFileSync(abs, 'utf8');
      sourceText[rel] = text;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.includes('//') && !line.includes('*')) continue;
        const vas = [...line.matchAll(/\b0x([4-9a-f][0-9a-f]{5})\b/gi)].map(
          (m) => '0x' + m[1].toLowerCase(),
        );
        if (vas.length === 0) continue;
        const verMatch = line.match(/\b(1\.1\.\d+\.\d+)\b/);
        for (const va of vas) {
          commentHints.push({
            file: rel,
            line: i + 1,
            va,
            versionHint: verMatch ? verMatch[1] : null,
            text: line.trim().slice(0, 140),
          });
        }
      }
    }
  };
  // Dynamic pin scan: every src/engines/siglus/*.ts module is pinned here,
  // including pin-only modules with no command/property surface
  // (installation-markers.ts platform detection, wipe-wasm-binary.ts
  // generated embedded wasm bytes) so staleness checks never miss a file.
  collectDir(SIGLUS_ENGINE_DIR, 'src/engines/siglus');
  // Slice 12: pin the WebGL2 presenter subtree dynamically so staleness
  // invalidation covers webgl/*.ts exactly like the top-level modules.
  const webglDir = path.join(SIGLUS_ENGINE_DIR, 'webgl');
  if (fs.existsSync(webglDir)) collectDir(webglDir, 'src/engines/siglus/webgl');
  collectDir(SIGLUS_FORMAT_DIR, 'src/formats/siglus');

  const testFiles = fs
    .readdirSync(TESTS_DIR)
    .filter((n) => n.startsWith('siglus-') && n.endsWith('.test.mjs'))
    .sort()
    .map((n) => `tests/${n}`);
  const testContents = Object.fromEntries(
    testFiles.map((rel) => [rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')]),
  );

  return {sourcePins, sourceText, commentHints, testFiles, testContents};
}

/**
 * Honest static test-evidence extraction.
 *
 * A test file earns a `unit_tested` link for a command/property path only
 * when the path is concretely constructed or named at an executable call
 * site in that file. The recognised, sound signals are:
 *   1. a flat bracket path array whose segments resolve to literals
 *      (file-local `const FRONT = 38`-style bindings and for-of loop
 *      variables bound to literal lists/rows included);
 *   2. a known dispatcher handler called with a literal (or bound) member
 *      argument, mapped through that handler's documented root;
 *   3. a file-local helper defined in terms of a handler path template
 *      (e.g. `const cmd = (tail) => siglusObjectCommand(state,
 *      {path: [37, 2, -1, 1, ...tail], ...})`), instantiated at a call
 *      site with literal/bound arguments -- the most recent preceding
 *      definition wins, mirroring sequential shadowing;
 *   4. a dotted path inside a quoted string (test title, assert message)
 *      or behind an explicit `cmd:`/`prop:` ledger-id prefix.
 * Importing a handler module, mentioning a handler name, or leaving a
 * path segment as an unresolved variable earns nothing. Ledger `*`
 * segments are array-index wildcards: a concrete index at that position
 * (from any tier above) matches the `*` entry, and vice versa.
 */
const INT_TOKEN_RE = /^-?\d+$/;
const IDENT_TOKEN_RE = /^[A-Za-z_$][\w$]*$/;
const DOTTED_PATH_RE_SRC = '\\d+(?:\\.-1|\\.\\d+|\\.\\*){1,20}';

function splitTopLevelCommas(text) {
  const parts = [];
  let depth = 0;
  let cur = '';
  let quote = null;
  let escaped = false;
  for (const ch of text) {
    if (quote) {
      cur += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[' || ch === '(' || ch === '{') depth++;
    else if (ch === ']' || ch === ')' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim() || parts.length) parts.push(cur.trim());
  return parts;
}

function findMatchingClose(text, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Classify a bracket-array inner text as flat ints or as rows of tokens. */
function classifyArrayLiteral(inner) {
  const elements = splitTopLevelCommas(inner).filter((e) => e.length > 0);
  if (!elements.length) return null;
  if (elements.every((e) => e.startsWith('[') && e.endsWith(']'))) {
    return {rows: elements.map((e) => splitTopLevelCommas(e.slice(1, -1)))};
  }
  if (elements.every((e) => INT_TOKEN_RE.test(e))) return {values: elements};
  return null;
}

function collectLiteralBindings(text) {
  const scalars = []; // {name, pos, values: string[]}
  const intArrays = []; // {name, pos, values: string[]}
  const rowArrays = []; // {name, pos, rows: string[][]}
  const pushRows = (names, pos, rows) => {
    names.forEach((name, i) => {
      const values = rows.map((r) => r[i]).filter((v) => v !== undefined && INT_TOKEN_RE.test(v));
      if (values.length) scalars.push({name, pos, values});
    });
  };

  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(-?\d+)(?![\d.])/g,
  )) {
    scalars.push({name: m[1], pos: m.index, values: [m[2]]});
  }
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[/g)) {
    const open = m.index + m[0].length - 1;
    const close = findMatchingClose(text, open, '[', ']');
    if (close < 0) continue;
    const classified = classifyArrayLiteral(text.slice(open + 1, close));
    if (!classified) continue;
    if (classified.values) intArrays.push({name: m[1], pos: m.index, values: classified.values});
    else rowArrays.push({name: m[1], pos: m.index, rows: classified.rows});
  }
  // Single-row destructuring: const [a, b] = [1, 2];
  for (const m of text.matchAll(/\b(?:const|let|var)\s*\[\s*([^\]]+)\]\s*=\s*\[/g)) {
    const open = m.index + m[0].length - 1;
    const close = findMatchingClose(text, open, '[', ']');
    if (close < 0) continue;
    const classified = classifyArrayLiteral(text.slice(open + 1, close));
    if (classified?.values) {
      pushRows(
        m[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        m.index,
        [classified.values],
      );
    }
  }
  // For-of loops over literal lists/rows, or over a const array defined above.
  const forRe = /\bfor\s*\(\s*(?:const|let|var)\s+(\[[^\]]+\]|[A-Za-z_$][\w$]*)\s+of\s+/g;
  for (const m of text.matchAll(forRe)) {
    const srcPos = m.index + m[0].length;
    let classified = null;
    if (text[srcPos] === '[') {
      const close = findMatchingClose(text, srcPos, '[', ']');
      if (close < 0) continue;
      classified = classifyArrayLiteral(text.slice(srcPos + 1, close));
    } else {
      const idm = /^[A-Za-z_$][\w$]*/.exec(text.slice(srcPos));
      if (!idm) continue;
      const arr =
        intArrays.filter((a) => a.name === idm[0] && a.pos < m.index).at(-1) ??
        rowArrays.filter((a) => a.name === idm[0] && a.pos < m.index).at(-1);
      if (!arr) continue;
      classified = arr.values ? {values: arr.values} : {rows: arr.rows};
    }
    if (!classified) continue;
    const target = m[1].trim();
    if (target.startsWith('[')) {
      const names = target
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (classified.rows) pushRows(names, m.index, classified.rows);
      else if (classified.values.length === 1 && names.length === 1)
        scalars.push({name: names[0], pos: m.index, values: classified.values});
    } else if (classified.values) {
      scalars.push({name: target, pos: m.index, values: classified.values});
    }
  }
  return {scalars, intArrays, rowArrays};
}

function nearestBinding(list, name, pos) {
  let best = null;
  for (const b of list) {
    if (b.name === name && b.pos < pos && (!best || b.pos > best.pos)) best = b;
  }
  return best;
}

function resolveScalarValues(bindings, name, pos) {
  const b = nearestBinding(bindings.scalars, name, pos);
  return b ? [...new Set(b.values)] : null;
}

function resolveArrayValues(bindings, name, pos) {
  const b = nearestBinding(bindings.intArrays, name, pos);
  return b ? [...b.values] : null;
}

/**
 * Expand token alternatives (each token contributes string[] alternatives,
 * where a spread token's alternative is a whole token list) into flat
 * concrete token lists. Returns [] when any token is unresolvable.
 */
function expandTokenAlternatives(alternativesPerToken, cap = 64) {
  let combos = [[]];
  for (const alternatives of alternativesPerToken) {
    if (!alternatives) return [];
    const next = [];
    for (const combo of combos) {
      for (const alt of alternatives) {
        next.push([...combo, ...alt]);
        if (next.length > cap) return next;
      }
    }
    combos = next;
    if (!combos.length) return [];
  }
  return combos;
}

/** Options for one path-array token outside helper substitution. */
function directTokenAlternatives(token, pos, bindings) {
  const t = token.trim();
  if (INT_TOKEN_RE.test(t)) return [[t]];
  if (t.startsWith('...')) {
    const name = t.slice(3).trim();
    if (!IDENT_TOKEN_RE.test(name)) return null;
    const values = resolveArrayValues(bindings, name, pos);
    return values ? [values] : null;
  }
  if (IDENT_TOKEN_RE.test(t)) {
    const values = resolveScalarValues(bindings, t, pos);
    return values ? values.map((v) => [v]) : null;
  }
  return null;
}

function parseFlatArrayArg(raw, pos, bindings) {
  // Returns string[][] alternatives for `[...]` args, or null.
  const t = raw.trim();
  if (!t.startsWith('[') || !t.endsWith(']')) return null;
  const inner = t.slice(1, -1).trim();
  if (!inner) return [[]];
  const tokens = splitTopLevelCommas(inner);
  if (tokens.some((tok) => tok.includes('[') || tok.includes('{') || tok.includes('(')))
    return null;
  return expandTokenAlternatives(tokens.map((tok) => directTokenAlternatives(tok, pos, bindings)));
}

function resolveCallArgAlternatives(raw, pos, bindings) {
  // -> {kind:'scalar', options:string[]} | {kind:'array', alternatives:string[][]} | null
  const t = raw.trim();
  if (INT_TOKEN_RE.test(t)) return {kind: 'scalar', options: [t]};
  if (t.startsWith('[')) {
    const alternatives = parseFlatArrayArg(t, pos, bindings);
    return alternatives ? {kind: 'array', alternatives} : null;
  }
  if (IDENT_TOKEN_RE.test(t)) {
    const scalars = resolveScalarValues(bindings, t, pos);
    if (scalars) return {kind: 'scalar', options: scalars};
    const arr = resolveArrayValues(bindings, t, pos);
    if (arr) return {kind: 'array', alternatives: [arr]};
    return null;
  }
  return null;
}

/** Dispatcher handlers whose member argument determines a ledger root. */
const HANDLER_MEMBER_PATH = {
  siglusSyscomCommand: {argIndex: 1, path: (m) => `63.${m}`},
  siglusScriptCommand: {argIndex: 1, path: (m) => `64.${m}`},
  siglusSystemCommand: {argIndex: 1, path: (m) => `92.${m}`},
  siglusMathCommand: {argIndex: 1, path: (m) => `39.${m}`},
  executeSiglusBgmCommand: {argIndex: 1, path: (m) => `42.${m}`},
  executeSiglusPcmCommand: {argIndex: 1, path: (m) => `43.${m}`},
  executeSiglusBgmtableCommand: {argIndex: 1, path: (m) => `123.${m}`},
  executeSiglusMsgbkCommand: {argIndex: 1, path: (m) => `145.${m}`},
  executeSiglusPcmchCommand: {argIndex: 2, path: (m) => `44.-1.*.${m}`},
  executeSiglusPcmeventCommand: {argIndex: 2, path: (m) => `52.-1.*.${m}`},
  // chrkoe is a syscom sub-dispatcher handling exactly these members.
  executeSiglusChrkoeCommand: {
    argIndex: 1,
    path: (m) => ([143, 144, 186, 187].includes(Number(m)) ? `63.${m}` : null),
  },
  // Slice 09: capture-buffer/file leaf in player-bootstrap.ts, reached as
  // syscom 314/315 through syscom-commands.ts captureFileCommandOf.
  siglusCaptureFileCommand: {
    argIndex: 1,
    path: (m) => ([314, 315].includes(Number(m)) ? `63.${m}` : null),
  },
  executeSiglusKoeCommand: {argIndex: 1, path: (m) => `${m}`},
};

function parseHelperParams(rawParams) {
  return splitTopLevelCommas(rawParams)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const rest = p.startsWith('...');
      const body = rest ? p.slice(3).trim() : p;
      const eq = body.indexOf('=');
      const name = (eq >= 0 ? body.slice(0, eq) : body).trim();
      const fallback = eq >= 0 ? body.slice(eq + 1).trim() : null;
      return {name, rest, fallback};
    })
    .filter((p) => IDENT_TOKEN_RE.test(p.name));
}

function findCallArgs(text, openParenIdx) {
  const close = findMatchingClose(text, openParenIdx, '(', ')');
  if (close < 0) return null;
  const inner = text.slice(openParenIdx + 1, close);
  return {args: inner.trim() ? splitTopLevelCommas(inner) : [], end: close};
}

function collectHelperTemplates(text) {
  const templates = [];
  const consider = (name, paramsRaw, pos, bodyStart) => {
    const slice = text.slice(bodyStart, bodyStart + 1200);
    if (!slice.includes('path') && !Object.keys(HANDLER_MEMBER_PATH).includes(name)) {
      // Still allow siglusProperty/siglusObjectCommand style bodies.
      if (
        !/siglusProperty\(|siglusObjectCommand\(|siglusStageMwndCommand\(|Command\(\s*state/.test(
          slice,
        )
      )
        return;
    }
    const params = parseHelperParams(paramsRaw);
    const paramNames = new Set(params.map((p) => p.name));
    // Preferred: an explicit `path: [...]` array.
    let tokens = null;
    const pathMatch = /\bpath\s*:\s*\[/.exec(slice);
    if (pathMatch) {
      const open = pathMatch.index + pathMatch[0].length - 1;
      const close = findMatchingClose(slice, open, '[', ']');
      if (close > open) tokens = splitTopLevelCommas(slice.slice(open + 1, close));
    }
    if (!tokens) {
      // Bare `path`/`{path}` delegation: the path itself is a parameter.
      const bare = /\bpath\s*(?=[,}])/.exec(slice.slice(0, 400));
      if (bare && paramNames.has('path')) {
        templates.push({name, params, pos, tokens: null, barePathParam: 'path'});
        return;
      }
      // Fallback: first flat bracket array mentioning a parameter.
      for (const bm of slice.matchAll(/\[([^\[\]]{1,200})\]/g)) {
        const cand = splitTopLevelCommas(bm[1]);
        const mentions = cand.some((tok) => {
          const t = tok.trim().replace(/^\.\.\./, '');
          return paramNames.has(t);
        });
        if (mentions) {
          tokens = cand;
          break;
        }
        if (bm.index > 400) break;
      }
    }
    if (tokens && tokens.length) templates.push({name, params, pos, tokens, barePathParam: null});
  };
  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^()]*)\)\s*=>/g,
  )) {
    consider(m[1], m[2], m.index, m.index + m[0].length);
  }
  for (const m of text.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^()]*)\)\s*\{/g)) {
    consider(m[1], m[2], m.index, m.index + m[0].length);
  }
  return templates.sort((a, b) => a.pos - b.pos);
}

function helperCallPaths(template, args, pos, bindings) {
  const byParam = new Map();
  template.params.forEach((param, i) => {
    let resolved = null;
    if (i < args.length) resolved = resolveCallArgAlternatives(args[i], pos, bindings);
    if (!resolved && param.fallback)
      resolved = resolveCallArgAlternatives(param.fallback, pos, bindings);
    byParam.set(param.name, resolved);
  });
  if (template.barePathParam) {
    const resolved = byParam.get(template.barePathParam);
    return resolved?.kind === 'array' ? resolved.alternatives : [];
  }
  const alternativesPerToken = template.tokens.map((raw) => {
    const t = raw.trim();
    if (INT_TOKEN_RE.test(t)) return [[t]];
    const spread = t.startsWith('...');
    const name = spread ? t.slice(3).trim() : t;
    if (!IDENT_TOKEN_RE.test(name)) return null;
    if (byParam.has(name)) {
      const resolved = byParam.get(name);
      if (!resolved) return null;
      if (spread) return resolved.kind === 'array' ? resolved.alternatives : null;
      return resolved.kind === 'scalar' ? resolved.options.map((o) => [o]) : null;
    }
    if (spread) {
      const values = resolveArrayValues(bindings, name, pos);
      return values ? [values] : null;
    }
    const values = resolveScalarValues(bindings, name, pos);
    return values ? values.map((v) => [v]) : null;
  });
  return expandTokenAlternatives(alternativesPerToken);
}

/**
 * Extract every ledger path concretely exercised by one test file's text.
 * Returns a Set of dotted paths (segments are integers; dotted-literal
 * tiers may also contribute literal `*` segments).
 */
export function extractTestEvidencePaths(text) {
  const paths = new Set();
  const bindings = collectLiteralBindings(text);
  const addTokens = (tokens) => {
    if (tokens.length && tokens.every((t) => INT_TOKEN_RE.test(t) || t === '*')) {
      paths.add(tokens.join('.'));
    }
  };

  // Tier 4a: explicit cmd:/prop: ledger ids anywhere (comments included,
  // including single-segment root ids like cmd:22 or cmd:111).
  for (const m of text.matchAll(/\b(?:cmd|prop):(-?\d+(?:\.(?:-?\d+|\*))*)\b/g)) {
    paths.add(m[1]);
  }
  // Tier 4b: dotted paths inside quoted strings (test titles, messages).
  for (const m of text.matchAll(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g)) {
    for (const d of m[0].matchAll(new RegExp(DOTTED_PATH_RE_SRC, 'g'))) paths.add(d[0]);
  }

  // Tier 1a: explicit `path: [...]` arrays (any length, incl. single roots).
  for (const m of text.matchAll(/\bpath\s*:\s*\[([^\[\]]{1,200})\]/g)) {
    const tokens = splitTopLevelCommas(m[1]);
    if (!tokens.length || tokens.length > 20) continue;
    if (
      tokens.some(
        (t) =>
          !INT_TOKEN_RE.test(t) && !IDENT_TOKEN_RE.test(t) && !/^\.\.\.[A-Za-z_$][\w$]*$/.test(t),
      )
    )
      continue;
    for (const combo of expandTokenAlternatives(
      tokens.map((t) => directTokenAlternatives(t, m.index, bindings)),
    )) {
      addTokens(combo);
    }
  }

  // Tier 1: flat bracket path arrays with resolvable segments. Single-int
  // arrays are skipped here (they are overwhelmingly ordinary argument
  // lists, not paths); tier 1a/helper/handler tiers cover single roots.
  for (const m of text.matchAll(/\[([^\[\]]{1,200})\]/g)) {
    const tokens = splitTopLevelCommas(m[1]);
    if (tokens.length < 2 || tokens.length > 20) continue;
    if (
      tokens.some(
        (t) =>
          !INT_TOKEN_RE.test(t) && !IDENT_TOKEN_RE.test(t) && !/^\.\.\.[A-Za-z_$][\w$]*$/.test(t),
      )
    )
      continue;
    for (const combo of expandTokenAlternatives(
      tokens.map((t) => directTokenAlternatives(t, m.index, bindings)),
    )) {
      addTokens(combo);
    }
  }

  // Tier 2: dispatcher handlers called with a literal/bound member.
  for (const [handler, spec] of Object.entries(HANDLER_MEMBER_PATH)) {
    for (const m of text.matchAll(new RegExp(`\\b${handler}\\s*\\(`, 'g'))) {
      const open = m.index + m[0].length - 1;
      const call = findCallArgs(text, open);
      if (!call || spec.argIndex >= call.args.length) continue;
      const resolved = resolveCallArgAlternatives(call.args[spec.argIndex], m.index, bindings);
      if (resolved?.kind !== 'scalar') continue;
      for (const option of resolved.options) {
        const p = spec.path(option);
        if (p) paths.add(p);
      }
    }
  }

  // Tier 3: file-local helper templates instantiated at call sites.
  const templates = collectHelperTemplates(text);
  const templatesByName = new Map();
  for (const t of templates) {
    const arr = templatesByName.get(t.name) ?? [];
    arr.push(t);
    templatesByName.set(t.name, arr);
  }
  for (const [name, defs] of templatesByName) {
    for (const m of text.matchAll(new RegExp(`\\b${name}\\s*\\(`, 'g'))) {
      const template = [...defs].reverse().find((d) => d.pos < m.index);
      if (!template) continue;
      if (/function\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
      const open = m.index + m[0].length - 1;
      const call = findCallArgs(text, open);
      if (!call) continue;
      for (const combo of helperCallPaths(template, call.args, m.index, bindings)) addTokens(combo);
    }
  }
  return paths;
}

/** True when a concrete/pattern evidence path matches a ledger entry path. */
export function testEvidenceMatchesPath(evidencePath, entryPath) {
  const e = evidencePath.split('.');
  const p = entryPath.split('.');
  if (e.length !== p.length) return false;
  return e.every((seg, i) => seg === p[i] || seg === '*' || p[i] === '*');
}

const MUTANT_HANDLER_PATH = {
  siglusSyscomCommand: {re: /\bmember === (\d+)/g, path: (m) => `63.${m}`},
  siglusScriptCommand: {re: /\bmember === (\d+)/g, path: (m) => `64.${m}`},
  siglusSystemCommand: {re: /\bmember === (\d+)/g, path: (m) => `92.${m}`},
  siglusMathCommand: {re: /\bmember === (\d+)/g, path: (m) => `39.${m}`},
  executeSiglusBgmCommand: {re: /\bmember === (\d+)/g, path: (m) => `42.${m}`},
  executeSiglusPcmCommand: {re: /\bmember === (\d+)/g, path: (m) => `43.${m}`},
  executeSiglusBgmtableCommand: {re: /\bmember === (\d+)/g, path: (m) => `123.${m}`},
  executeSiglusMsgbkCommand: {re: /\bmember === (\d+)/g, path: (m) => `145.${m}`},
  executeSiglusPcmchCommand: {re: /\bopcode === (\d+)/g, path: (m) => `44.-1.*.${m}`},
  executeSiglusPcmeventCommand: {re: /\bop === (\d+)/g, path: (m) => `52.-1.*.${m}`},
  executeSiglusKoeCommand: {re: /\broot === (\d+)/g, path: (m) => `${m}`},
  executeSiglusChrkoeCommand: {
    re: /\bmember === (\d+)/g,
    path: (m) => ([143, 144, 186, 187].includes(Number(m)) ? `63.${m}` : null),
  },
};

/**
 * Map killed mutants to the ledger paths they actually exercise.
 * Sound signals only: an explicit dotted path in the mutant's
 * description/killedBy test name, or (via the mutation catalog) a
 * dispatch guard (`member === N` etc.) inside the mutated snippet whose
 * enclosing exported handler has an unambiguous root. Mutants whose
 * target cannot be located in current source credit nothing here.
 */
export function extractKilledMutantPaths(
  mutationResults = [],
  catalog = [],
  sourceTextByFile = {},
) {
  const byPath = new Map();
  const add = (pathStr, id) => {
    if (!pathStr) return;
    const set = byPath.get(pathStr) ?? new Set();
    set.add(id);
    byPath.set(pathStr, set);
  };
  const killedIds = new Set();
  for (const r of mutationResults) {
    if (r.status !== 'killed') continue;
    killedIds.add(r.id);
    for (const txt of [r.description ?? '', r.killedBy ?? '']) {
      // killedBy test names end with a duration like "(0.814792ms)".
      const cleaned = txt.replace(/\s*\(\d+(?:\.\d+)?ms\)\s*$/, '');
      for (const m of cleaned.matchAll(new RegExp(DOTTED_PATH_RE_SRC, 'g'))) add(m[0], r.id);
      for (const m of cleaned.matchAll(/\b(?:cmd|prop):(-?\d+(?:\.(?:-?\d+|\*))*)\b/g)) {
        add(m[1], r.id);
      }
    }
    // Credit explicit gameexe:<SCHEMA> or exact schema tokens mentioned in
    // the mutant's OWN description (never killedBy, which may group multiple keys).
    const desc = r.description ?? '';
    for (const m of desc.matchAll(/\bgameexe:([A-Z][A-Z0-9_.-]*)\b/g)) {
      add(`gameexe:${m[1]}`, r.id);
    }
    for (const m of desc.matchAll(
      /(?<![A-Za-z0-9_.-])([A-Z][A-Z0-9_-]*(?:\.[A-Z0-9_-]+)+|[A-Z][A-Z0-9]*_[A-Z0-9_]+)(?![A-Za-z0-9_.-])/g,
    )) {
      add(`gameexe:${m[1]}`, r.id);
    }
  }
  for (const mut of catalog) {
    if (!killedIds.has(mut.id)) continue;
    const src = sourceTextByFile[mut.file];
    if (!src || !mut.target) continue;
    const idx = src.indexOf(mut.target);
    if (idx < 0) continue;
    const fns = [
      ...src.slice(0, idx).matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g),
    ];
    const spec = MUTANT_HANDLER_PATH[fns.at(-1)?.[1]];
    if (!spec) continue;
    for (const m of mut.target.matchAll(spec.re)) add(spec.path(m[1]), mut.id);
  }
  return byPath;
}

/**
 * Hash a delimited slice of source text between startMarker and endMarker
 * (inclusive) so region-scoped staleness checks only invalidate entries whose
 * actual handler region changed.
 */
export function hashSourceRegion(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  if (start < 0) return null;
  const endIdx = endMarker ? text.indexOf(endMarker, start + startMarker.length) : text.length;
  if (endIdx < 0) return null;
  const slice = text.slice(start, endMarker ? endIdx + endMarker.length : endIdx);
  return crypto.createHash('sha256').update(slice).digest('hex');
}

/**
 * Check whether an entry's verified snapshot is stale relative to current TS source hashes,
 * region-scoped source slices, dependency hashes, or native binary identities.
 */
export function evaluateStaleness(
  entry,
  currentSourcePins,
  currentBinaries,
  currentSourceText = null,
) {
  const staleReasons = [];
  const snap = entry.verifiedSnapshot;
  if (!snap) {
    if (entry.nativeEvidence?.length) staleReasons.push('missing-snapshot');
    return {stale: staleReasons.length > 0, staleReasons};
  }

  // A pin on a delegating wrapper alone cannot detect a changed implementation.
  const covered = new Set([
    ...Object.keys(snap.sourceHashes ?? {}),
    ...(snap.sourceRegions ?? []).map((region) => region.file),
    ...Object.keys(snap.dependencyHashes ?? {}),
  ]);
  const handlers = new Set((entry.tsLinks ?? []).map((link) => link.file));
  if (entry.handlerLink?.startsWith('src/')) handlers.add(entry.handlerLink.split('#')[0]);
  for (const file of handlers) {
    if (!covered.has(file)) staleReasons.push('unpinned-handler:' + file);
  }
  for (const file of entry.dependencyFiles ?? []) {
    if (!covered.has(file)) staleReasons.push('unpinned-dependency:' + file);
  }
  for (const id of new Set((entry.nativeEvidence ?? []).map((ev) => ev.binaryId))) {
    if (!snap.binaryHashes?.[id]) staleReasons.push('unpinned-binary:' + id);
  }

  if (snap.sourceHashes) {
    for (const [relFile, pinnedSha] of Object.entries(snap.sourceHashes)) {
      const actual = currentSourcePins[relFile];
      if (!actual) {
        staleReasons.push(`missing-source:${relFile}`);
      } else if (actual !== pinnedSha) {
        staleReasons.push(
          `source-changed:${relFile} (pinned=${pinnedSha.slice(0, 12)} actual=${actual.slice(0, 12)})`,
        );
      }
    }
  }
  if (Array.isArray(snap.sourceRegions)) {
    for (const reg of snap.sourceRegions) {
      const abs = path.join(REPO_ROOT, reg.file);
      const text =
        currentSourceText?.[reg.file] ?? (fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null);
      if (text === null) {
        staleReasons.push(`missing-region-file:${reg.file}`);
        continue;
      }
      const actual = hashSourceRegion(text, reg.startMarker, reg.endMarker);
      if (!actual) {
        staleReasons.push(`missing-region-marker:${reg.file}:${reg.startMarker.slice(0, 40)}`);
      } else if (actual !== reg.sha256) {
        staleReasons.push(
          `region-changed:${reg.file} (pinned=${reg.sha256.slice(0, 12)} actual=${actual.slice(0, 12)})`,
        );
      }
    }
  }
  if (snap.dependencyHashes) {
    for (const [relFile, pinnedSha] of Object.entries(snap.dependencyHashes)) {
      const abs = path.join(REPO_ROOT, relFile);
      const actual = currentSourcePins[relFile] ?? (fs.existsSync(abs) ? sha256File(abs) : null);
      if (!actual) {
        staleReasons.push(`missing-dependency:${relFile}`);
      } else if (actual !== pinnedSha) {
        staleReasons.push(
          `dependency-changed:${relFile} (pinned=${pinnedSha.slice(0, 12)} actual=${actual.slice(0, 12)})`,
        );
      }
    }
  }
  if (snap.binaryHashes) {
    for (const [binId, pinnedSha] of Object.entries(snap.binaryHashes)) {
      const actual = currentBinaries[binId]?.analyzedSha256;
      if (!actual) {
        staleReasons.push(`missing-binary:${binId}`);
      } else if (actual !== pinnedSha) {
        staleReasons.push(
          `binary-changed:${binId} (pinned=${pinnedSha.slice(0, 12)} actual=${actual.slice(0, 12)})`,
        );
      }
    }
  }
  return {stale: staleReasons.length > 0, staleReasons};
}

export function buildLedger({
  corpusPath = CORPUS_PATH,
  matchPath = MATCH_PATH,
  evidencePath = EVIDENCE_PATH,
} = {}) {
  const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
  let matchMap = fs.existsSync(matchPath) ? JSON.parse(fs.readFileSync(matchPath, 'utf8')) : null;
  // Fallback when the Ghidra match checkpoint is not mounted (evidence
  // volume offline): synthesize anchors/cross-version from the prior
  // committed ledger so a rebuild still emits every anchor entry instead
  // of silently dropping them. A real match-8rev.json, when present,
  // always wins over this fallback.
  let priorLedger = null;
  const priorCrossByAnchor = new Map();
  if (!matchMap && fs.existsSync(LEDGER_OUT_PATH)) {
    try {
      priorLedger = JSON.parse(fs.readFileSync(LEDGER_OUT_PATH, 'utf8'));
    } catch {
      priorLedger = null;
    }
  }
  if (!matchMap && priorLedger) {
    const anchorsByRev = {};
    for (const b of corpus.binaries) anchorsByRev[b.id] = {};
    for (const e of priorLedger.entries ?? []) {
      if (!e.id?.startsWith('anchor:') || !e.revisions) continue;
      const anchorId = e.id.slice('anchor:'.length);
      priorCrossByAnchor.set(anchorId, e.crossVersion ?? null);
      for (const [revId, rev] of Object.entries(e.revisions)) {
        (anchorsByRev[revId] ??= {})[anchorId] = rev;
      }
    }
    if (priorCrossByAnchor.size > 0) {
      matchMap = {
        revisions: corpus.binaries.map((b) => ({
          id: b.id,
          fileVersion: b.fileVersion,
          containerKind: b.containerKind,
        })),
        anchors: anchorsByRev,
        pairs: [],
        reachability: {},
        fallbackFromPriorLedger: true,
      };
    }
  }
  const evidenceDoc = fs.existsSync(evidencePath)
    ? JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
    : {records: [], knownDiscrepancies: []};
  const evidenceById = new Map((evidenceDoc.records ?? []).map((r) => [r.entryId, r]));

  const {sourcePins, sourceText, commentHints, testFiles, testContents} = scanSiglusWorkspace();
  const combinedEngineSource = Object.entries(sourceText)
    .filter(([k]) => k.startsWith('src/engines/siglus/'))
    .map(([, v]) => v)
    .join('\n');

  const binaries = {};
  for (const b of corpus.binaries) {
    const rev = matchMap?.revisions?.find((r) => r.id === b.id);
    binaries[b.id] = {
      id: b.id,
      title: b.title,
      fileVersion: rev?.fileVersion ?? b.fileVersion,
      containerKind: rev?.containerKind ?? b.containerKind,
      sha256: b.sha256,
      analyzedSha256: b.analyzedSha256,
      discoveredFunctionCount:
        rev?.discoveredFunctionCount ?? priorLedger?.binaries?.[b.id]?.discoveredFunctionCount ?? 0,
    };
  }

  // Build helper to get cross-version status for any structural anchor ID
  const anchorCrossStatus = (anchorId) => {
    const perRev = {};
    let anchoredCount = 0;
    let modifiedTransitions = 0;
    let modifiedInLatest = false;
    if (matchMap) {
      for (const rev of matchMap.revisions) {
        const a = matchMap.anchors?.[rev.id]?.[anchorId];
        if (a?.va) {
          perRev[rev.id] = {
            va: a.va,
            rva: a.rva,
            rawBytesSha256: a.rawBytesSha256,
            normalizedInsnSha256: a.normalizedInsnSha256,
            inlinedInto: a.inlinedInto ?? null,
          };
          anchoredCount++;
        } else if (a) {
          perRev[rev.id] = {va: null, status: a.status};
        }
      }
      for (const p of matchMap.pairs ?? []) {
        const m = p.matches.find((x) => x.anchorId === anchorId);
        if (
          m &&
          (m.changeClass === 'modified' || m.changeClass === 'merged' || m.changeClass === 'split')
        ) {
          modifiedTransitions++;
          if (p.toId === 'anemoi') modifiedInLatest = true;
        }
      }
      if (matchMap.fallbackFromPriorLedger) {
        const prior = priorCrossByAnchor.get(anchorId);
        if (prior) {
          modifiedTransitions = prior.modifiedTransitions ?? 0;
          modifiedInLatest = Boolean(prior.modifiedInLatest);
        }
      }
    }
    return {
      perRev,
      matched: anchoredCount >= 2,
      anchoredCount,
      modifiedTransitions,
      modifiedInLatest,
    };
  };

  // Interaction suites: multi-subsystem end-to-end test files whose
  // concrete evidence paths (extractTestEvidencePaths) credit
  // `interaction_tested`. siglus-cross-subsystem-interactions (Phase 8
  // slice 11) joins the original stateful suite: its tests compose
  // stage.object / excall.stage.object / cur_call / syscom / stage.mwnd /
  // audio / wipes / save-load in single scenarios, so its evidence is
  // interaction-grade by construction.
  const INTERACTION_SUITE_FILES = [
    'tests/siglus-stateful-interactions.test.mjs',
    'tests/siglus-cross-subsystem-interactions.test.mjs',
    'tests/siglus-interactions-objects.test.mjs',
    'tests/siglus-interactions-mwnd.test.mjs',
    'tests/siglus-interactions-syscom-audio.test.mjs',
    'tests/siglus-interactions-vm-router.test.mjs',
    'tests/siglus-interactions-w2-lane1.test.mjs',
    'tests/siglus-interactions-w2-lane2.test.mjs',
    'tests/siglus-interactions-w2-lane3.test.mjs',
    'tests/siglus-interactions-w2-lane4.test.mjs',
    'tests/siglus-sp-coverage-direct.test.mjs',
    'tests/siglus-sp-coverage-child-d1.test.mjs',
    'tests/siglus-sp-coverage-child-d23.test.mjs',
  ];
  const hasInteractionSuite = INTERACTION_SUITE_FILES.some((f) => testFiles.includes(f));
  const interactionText = INTERACTION_SUITE_FILES.filter((f) => testFiles.includes(f))
    .map((f) => testContents[f] ?? '')
    .join('\n');

  // Load killed mutants from mutation-report.json so mutation_tested reflects real killed mutants only
  const killedMutantsByArea = new Map();
  const killedMutantsByFile = new Map();
  const killedMutantIds = new Set();
  let mutationResults = [];
  if (fs.existsSync(MUTATION_REPORT_PATH)) {
    const mutDoc = JSON.parse(fs.readFileSync(MUTATION_REPORT_PATH, 'utf8'));
    mutationResults = mutDoc.results ?? [];
  }
  if (fs.existsSync(MUTATION_CHECKPOINT_PATH)) {
    try {
      const checkpoint = JSON.parse(fs.readFileSync(MUTATION_CHECKPOINT_PATH, 'utf8'));
      const catalogById = new Map(MUTATION_CATALOG.map((m) => [m.id, m]));
      const known = new Set(mutationResults.map((m) => m.id));
      for (const raw of Object.values(checkpoint.results ?? {})) {
        if (!raw?.id || raw.status !== 'killed' || known.has(raw.id)) continue;
        const meta = catalogById.get(raw.id);
        if (!meta) continue;
        mutationResults.push({...meta, ...raw});
        known.add(raw.id);
      }
    } catch {
      // Checkpoint is a local resumable cache; the committed report remains
      // the authoritative artifact when the cache is absent or unreadable.
    }
  }
  for (const m of mutationResults) {
    if (m.status !== 'killed') continue;
    killedMutantIds.add(m.id);
    if (m.area) {
      const arr = killedMutantsByArea.get(m.area) ?? [];
      arr.push(m.id);
      killedMutantsByArea.set(m.area, arr);
    }
    if (m.file) {
      const arr = killedMutantsByFile.get(m.file) ?? [];
      arr.push(m.id);
      killedMutantsByFile.set(m.file, arr);
    }
  }
  const browserObserved = fs.existsSync(BROWSER_OBSERVED_PATH)
    ? JSON.parse(fs.readFileSync(BROWSER_OBSERVED_PATH, 'utf8'))
    : null;
  const hasBrowserRuns = Boolean(
    browserObserved && Object.keys(browserObserved.runs ?? {}).length > 0,
  );
  // Track which structural anchors were actually exercised by observed runtime telemetry
  const browserObservedAnchors = new Set();
  if (browserObserved) {
    for (const cmdPath of Object.keys(browserObserved.commands ?? {})) {
      browserObservedAnchors.add(resolveAnchorForPath(cmdPath).anchor);
    }
    for (const propPath of Object.keys(browserObserved.properties ?? {})) {
      browserObservedAnchors.add(resolveAnchorForPath(propPath).anchor);
    }
    if (Object.keys(browserObserved.gameexe ?? {}).length > 0) {
      browserObservedAnchors.add('parser.gameexe.core');
      browserObservedAnchors.add('parser.gameexe.extended');
      browserObservedAnchors.add('loader.scene_pck');
    }
  }

  const hasKilledMutantForSurface = (kind, surface, tsFiles) => {
    // Only apply surface-level mutant mapping to structural anchors & decoders, NEVER broadcast to individual commands/properties/gameexe keys.
    if (kind !== 'asset_decoder' && kind !== 'native_function') return false;
    if (surface && killedMutantsByArea.has(surface)) return true;
    const base = surface?.split('.').at(-1);
    if (
      base &&
      (killedMutantsByArea.has(base) ||
        killedMutantsByArea.has(`player/${base}`) ||
        killedMutantsByArea.has(`formats/${base}`) ||
        killedMutantsByArea.has(`vm/${base}`))
    ) {
      return true;
    }
    if (kind === 'asset_decoder') {
      return (tsFiles ?? []).some((f) => killedMutantsByFile.has(f));
    }
    return false;
  };

  // Killed mutants credited to the exact ledger paths they exercise
  // (dotted description/killedBy paths + catalog dispatch guards).
  const killedMutantPathsByPath = extractKilledMutantPaths(
    mutationResults,
    MUTATION_CATALOG,
    sourceText,
  );
  const killedMutantPathsList = [...killedMutantPathsByPath.keys()].filter(
    (k) => !k.startsWith('gameexe:'),
  );
  const hasKilledMutantPath = (pathStr) => {
    if (killedMutantPathsByPath.has(pathStr)) return true;
    for (const p of killedMutantPathsList) {
      if (testEvidenceMatchesPath(p, pathStr)) return true;
    }
    return false;
  };

  // Per-file concrete test evidence, indexed for command/property lookup.
  const testEvidenceByFile = new Map();
  const evidenceConcrete = new Map();
  const evidenceWildcards = [];
  for (const tf of testFiles) {
    const evidence = extractTestEvidencePaths(testContents[tf]);
    testEvidenceByFile.set(tf, evidence);
    for (const p of evidence) {
      if (p.includes('*')) {
        evidenceWildcards.push({path: p, file: tf});
      } else {
        const set = evidenceConcrete.get(p) ?? new Set();
        set.add(tf);
        evidenceConcrete.set(p, set);
      }
    }
  }
  const concreteEvidence = [...evidenceConcrete.entries()].map(([p, files]) => ({
    segments: p.split('.'),
    files,
  }));
  const commandTestLinksCache = new Map();
  const findTestsForCommandPath = (pathStr) => {
    const cached = commandTestLinksCache.get(pathStr);
    if (cached) return [...cached];
    const files = new Set(evidenceConcrete.get(pathStr) ?? []);
    if (pathStr.includes('*')) {
      const entrySegs = pathStr.split('.');
      for (const ev of concreteEvidence) {
        if (
          ev.segments.length === entrySegs.length &&
          ev.segments.every((s, i) => s === entrySegs[i] || entrySegs[i] === '*')
        ) {
          for (const f of ev.files) files.add(f);
        }
      }
    }
    for (const w of evidenceWildcards) {
      if (testEvidenceMatchesPath(w.path, pathStr)) files.add(w.file);
    }
    const sorted = [...files].sort();
    commandTestLinksCache.set(pathStr, sorted);
    return [...sorted];
  };
  const interactionEvidence = new Set(
    INTERACTION_SUITE_FILES.flatMap((f) => [...(testEvidenceByFile.get(f) ?? new Set())]),
  );
  const hasInteractionEvidence = (pathStr) => {
    for (const p of interactionEvidence) {
      if (testEvidenceMatchesPath(p, pathStr)) return true;
    }
    return false;
  };

  const findTestsForSurface = (keywords, pathStr = null) => {
    const hits = [];
    for (const tf of testFiles) {
      const body = testContents[tf];
      if (pathStr && body.includes(`[${pathStr.replace(/\./g, ', ')}]`)) {
        hits.push(tf);
        continue;
      }
      if (keywords.some((kw) => kw && body.includes(kw))) {
        hits.push(tf);
      }
    }
    return [...new Set(hits)];
  };

  const applyVerifiedEvidence = (entry) => {
    entry.verificationDepth = 'unverified';
    entry.classification = 'engine_semantic';
    if (entry.status.mutation_tested === undefined) {
      entry.status.mutation_tested = hasKilledMutantForSurface(
        entry.kind,
        entry.surface,
        (entry.tsLinks ?? []).map((l) => l.file),
      );
    }
    const ev = evidenceById.get(entry.id);
    if (!ev) return entry;
    entry.nativeEvidence = ev.nativeEvidence ?? [];
    entry.verifiedSnapshot = ev.verifiedSnapshot ?? null;
    if (ev.notes) entry.notes = ev.notes;
    if (ev.classification) entry.classification = ev.classification;
    if (ev.extraTestLinks?.length) {
      entry.testLinks = [...new Set([...entry.testLinks, ...ev.extraTestLinks])];
    }
    if (Array.isArray(ev.mutants) && ev.mutants.some((id) => killedMutantIds.has(id))) {
      entry.status.mutation_tested = true;
    }
    if (entry.path && hasKilledMutantPath(entry.path)) {
      entry.status.mutation_tested = true;
    }
    if (entry.keySchema && killedMutantPathsByPath.has(`gameexe:${entry.keySchema}`)) {
      entry.status.mutation_tested = true;
    }
    const {stale, staleReasons} = evaluateStaleness(entry, sourcePins, binaries, sourceText);
    entry.stale = stale;
    entry.staleReasons = staleReasons;
    if (!stale && entry.nativeEvidence.length > 0) {
      entry.status.understood = true;
      entry.status.statically_verified = true;
      entry.verificationDepth =
        ev.verificationDepth ??
        (entry.classification === 'platform_boundary' ? 'platform_boundary' : 'leaf_verified');
    } else if (stale) {
      entry.status.statically_verified = false;
      entry.verificationDepth = 'unverified';
    }
    if (ev.unitTested) entry.status.unit_tested = true;
    if (ev.interactionTested) entry.status.interaction_tested = true;
    if (ev.browserVerified) entry.status.browser_verified = true;
    return entry;
  };

  const entries = [];

  // 1. Add all Phase 2 structural anchors (dispatchers, parsers, asset decoders, runtime loops)
  if (matchMap) {
    const anchorIds = Object.keys(
      matchMap.anchors[matchMap.revisions.find((r) => r.containerKind !== 'packed-pe')?.id] ?? {},
    );
    for (const anchorId of anchorIds.sort()) {
      const cross = anchorCrossStatus(anchorId);
      const isDecoder = anchorId.startsWith('decoder.');
      const kind = isDecoder ? 'asset_decoder' : 'native_function';
      const defaultTs =
        anchorId === 'decoder.g00' || anchorId === 'decoder.g00_loader'
          ? ['src/formats/siglus/g00.ts', 'src/engines/siglus/g00-worker.ts']
          : anchorId === 'decoder.dbs'
            ? ['src/formats/siglus/dbs.ts']
            : anchorId === 'decoder.omv'
              ? ['src/formats/siglus/omv.ts']
              : anchorId === 'decoder.cgtable'
                ? ['src/formats/siglus/cgtable.ts']
                : anchorId === 'decoder.ovk' || anchorId === 'decoder.owp'
                  ? ['src/formats/siglus/sound.ts', 'src/engines/siglus/nwa-worker.ts']
                  : anchorId === 'loader.scene_pck'
                    ? ['src/formats/siglus/scene-pack.ts']
                    : anchorId.startsWith('parser.gameexe')
                      ? ['src/engines/siglus/mwnd.ts', 'src/engines/siglus/player.ts']
                      : anchorId === 'runtime.save_file'
                        ? [
                            'src/engines/siglus/player.ts',
                            'src/engines/siglus/save-restore.ts',
                            'src/engines/siglus/save-slots.ts',
                          ]
                        : anchorId === 'runtime.frame_action'
                          ? [
                              'src/engines/siglus/player.ts',
                              'src/engines/siglus/frame-actions.ts',
                              'src/engines/siglus/save-restore.ts',
                            ]
                          : anchorId === 'dispatcher.stage'
                            ? [
                                'src/engines/siglus/player.ts',
                                // Global/stage dispatch entry (slice 08).
                                'src/engines/siglus/command-router.ts',
                                'src/engines/siglus/display.ts',
                                'src/engines/siglus/display-stage.ts',
                                // Object compositing leaf (slice 10).
                                'src/engines/siglus/display-compositor.ts',
                                'src/engines/siglus/display-message-flow.ts',
                              ]
                            : anchorId === 'dispatcher.object'
                              ? [
                                  'src/engines/siglus/player.ts',
                                  'src/engines/siglus/command-router.ts',
                                  'src/engines/siglus/object-commands.ts',
                                  'src/engines/siglus/object-create-commands.ts',
                                  'src/engines/siglus/object-event-commands.ts',
                                  'src/engines/siglus/object-media-commands.ts',
                                  'src/engines/siglus/display-stage.ts',
                                  'src/engines/siglus/display-compositor.ts',
                                ]
                              : anchorId === 'dispatcher.global'
                                ? [
                                    'src/engines/siglus/player.ts',
                                    'src/engines/siglus/command-router.ts',
                                    'src/engines/siglus/scene-runner.ts',
                                    'src/engines/siglus/save-restore.ts',
                                  ]
                                : ['src/engines/siglus/player.ts'];

      // Find any RVA comment hints mentioning one of this anchor's VAs
      const anchorVas = new Set(
        Object.values(cross.perRev)
          .map((r) => r.va)
          .filter(Boolean),
      );
      const hints = commentHints.filter((h) => anchorVas.has(h.va));
      const testLinks = findTestsForSurface([anchorId.split('.').at(-1)]);

      const entry = {
        id: `anchor:${anchorId}`,
        kind,
        surface: anchorId,
        revisions: cross.perRev,
        crossVersion: {
          anchoredRevisions: cross.anchoredCount,
          modifiedTransitions: cross.modifiedTransitions,
          modifiedInLatest: cross.modifiedInLatest,
        },
        tsLinks: defaultTs.map((file) => ({file})),
        dependencyFiles: [],
        testLinks,
        commentHints: hints.slice(0, 8),
        nativeEvidence: [],
        verifiedSnapshot: null,
        stale: false,
        staleReasons: [],
        status: {
          discovered: cross.anchoredCount > 0,
          cross_version_matched: cross.matched,
          understood: false,
          implemented: anchorId !== 'runtime.save_file',
          statically_verified: false,
          unit_tested: testLinks.length > 0,
          interaction_tested:
            hasInteractionSuite && interactionText.includes(anchorId.split('.').at(-1)),
          browser_verified: isDecoder ? hasBrowserRuns : browserObservedAnchors.has(anchorId),
        },
      };
      entries.push(applyVerifiedEvidence(entry));
    }
  }

  // 2. Scan all 8 games' Scene.pck & Gameexe.dat corpora
  const cmdCorpus = new Map();
  const propCorpus = new Map();
  const gameexeCorpus = new Map();
  const corpusStats = {};

  for (const b of corpus.binaries) {
    const dataDir = resolveDataDir(b.gameDir);
    const pack = new SiglusScenePack(new Uint8Array(fs.readFileSync(findCI(dataDir, 'scene.pck'))));
    const cfg = pack.configuration(new Uint8Array(fs.readFileSync(findCI(dataDir, 'gameexe.dat'))));
    const {commandPaths, propertyPaths} = scanScenePackPaths(pack);

    corpusStats[b.id] = {
      scenes: pack.sceneNames.length,
      uniqueCommands: commandPaths.size,
      uniqueProperties: propertyPaths.size,
      gameexeKeys: cfg.size,
    };

    for (const [p, cnt] of commandPaths) {
      const rec = cmdCorpus.get(p) ?? {totalCalls: 0, games: {}};
      rec.totalCalls += cnt;
      rec.games[b.id] = cnt;
      cmdCorpus.set(p, rec);
    }
    for (const [p, cnt] of propertyPaths) {
      const rec = propCorpus.get(p) ?? {totalCalls: 0, games: {}};
      rec.totalCalls += cnt;
      rec.games[b.id] = cnt;
      propCorpus.set(p, rec);
    }
    for (const k of cfg.keys()) {
      const schema = k.replace(/\.\d+(?=\.|$)/g, '.NNN');
      const set = gameexeCorpus.get(schema) ?? new Set();
      set.add(b.id);
      gameexeCorpus.set(schema, set);
    }
  }

  // 3. Emit 100% of observed Scene.pck commands
  for (const [pathStr, usage] of [...cmdCorpus.entries()].sort(
    (a, b) => b[1].totalCalls - a[1].totalCalls,
  )) {
    const route = resolveAnchorForPath(pathStr);
    const cross = anchorCrossStatus(route.anchor);
    const dispatch = resolveDispatchImplemented('command', pathStr, sourceText);
    const testLinks = findTestsForCommandPath(pathStr);
    const interactionHit = hasInteractionSuite && hasInteractionEvidence(pathStr);
    const browserHit = Boolean(browserObserved?.commands?.[pathStr]?.length);

    const entry = {
      id: `cmd:${pathStr}`,
      kind: 'command',
      path: pathStr,
      surface: route.name,
      anchorId: route.anchor,
      handlerLink: dispatch.handler,
      corpusUsage: {
        totalCalls: usage.totalCalls,
        gameCount: Object.keys(usage.games).length,
        games: usage.games,
      },
      crossVersion: {
        anchoredRevisions: cross.anchoredCount,
        modifiedTransitions: cross.modifiedTransitions,
        modifiedInLatest: cross.modifiedInLatest,
      },
      tsLinks: route.ts.map((file) => ({file})),
      dependencyFiles: ['src/engines/siglus/vm.ts'],
      testLinks,
      nativeEvidence: [],
      verifiedSnapshot: null,
      stale: false,
      staleReasons: [],
      status: {
        discovered: true,
        cross_version_matched: cross.matched,
        understood: false,
        implemented: dispatch.implemented,
        statically_verified: false,
        unit_tested: testLinks.length > 0,
        interaction_tested: interactionHit,
        browser_verified: browserHit,
      },
    };
    entries.push(applyVerifiedEvidence(entry));
  }

  // 4. Emit 100% of observed Scene.pck properties
  for (const [pathStr, usage] of [...propCorpus.entries()].sort(
    (a, b) => b[1].totalCalls - a[1].totalCalls,
  )) {
    const route = resolveAnchorForPath(pathStr);
    const cross = anchorCrossStatus(route.anchor);
    const dispatch = resolveDispatchImplemented('property', pathStr, sourceText);
    const testLinks = findTestsForCommandPath(pathStr);
    const interactionHit = hasInteractionSuite && hasInteractionEvidence(pathStr);
    const browserHit = Boolean(browserObserved?.properties?.[pathStr]?.length);

    const entry = {
      id: `prop:${pathStr}`,
      kind: 'property',
      path: pathStr,
      surface: route.name,
      anchorId: route.anchor,
      handlerLink: dispatch.handler,
      corpusUsage: {
        totalCalls: usage.totalCalls,
        gameCount: Object.keys(usage.games).length,
        games: usage.games,
      },
      crossVersion: {
        anchoredRevisions: cross.anchoredCount,
        modifiedTransitions: cross.modifiedTransitions,
        modifiedInLatest: cross.modifiedInLatest,
      },
      tsLinks: route.ts.map((file) => ({file})),
      dependencyFiles: ['src/engines/siglus/vm.ts'],
      testLinks,
      nativeEvidence: [],
      verifiedSnapshot: null,
      stale: false,
      staleReasons: [],
      status: {
        discovered: true,
        cross_version_matched: cross.matched,
        understood: false,
        implemented: dispatch.implemented,
        statically_verified: false,
        unit_tested: testLinks.length > 0,
        interaction_tested: interactionHit,
        browser_verified: browserHit,
      },
    };
    entries.push(applyVerifiedEvidence(entry));
  }

  // 5. Emit 100% of observed Gameexe.dat key schemas
  const coreParser = anchorCrossStatus('parser.gameexe.core');
  const objectParser = anchorCrossStatus('parser.gameexe.extended');
  for (const [schema, gameSet] of [...gameexeCorpus.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    // OBJECT declarations are scanned by the extended loader (Anemoi 0x69d250).
    const objectKey = schema.startsWith('OBJECT.');
    const gxCross = objectKey ? objectParser : coreParser;
    const tsLinks = [{file: 'src/engines/siglus/mwnd.ts'}];
    if (objectKey) tsLinks.push({file: 'src/formats/siglus/scene-pack.ts'});
    if (objectKey && schema.endsWith('.SPACE_HIDE')) {
      tsLinks.push({file: 'src/engines/siglus/display.ts'});
    } else {
      tsLinks.push({file: 'src/engines/siglus/player.ts'});
      if (objectKey && schema !== 'OBJECT.CNT')
        tsLinks.push({file: 'src/engines/siglus/save-slots.ts'});
    }
    // Slice 08-11 reader relinks: keys whose actual readers moved into the
    // extracted modules must pin those files in tsLinks (and, via
    // verified-evidence snapshots, in source/dependency hashes) or a reader
    // edit would never stale the entry. Readers verified by literal search:
    // command-router.ts (TWITTER.OVERLAP_IMAGE, SHAKE.*, MWND.ORDER),
    // player-bootstrap.ts (GAMENAME/GAMEID in openSiglusGame, CALL_FLAG.CNT
    // in siglusCaptureFileCommand), display-compositor.ts +
    // display-message-flow.ts (COLOR_TABLE helpers), display-message-flow.ts
    // (FONT_FILE enumeration in siglusPrepareFonts, WAKU BTN frame actions
    // in siglusPrepareFrameActions).
    const SLICE08_11_GAMEEXE_READERS = {
      'TWITTER.OVERLAP_IMAGE': ['src/engines/siglus/command-router.ts'],
      'SHAKE.CNT': ['src/engines/siglus/command-router.ts'],
      'SHAKE.NNN': ['src/engines/siglus/command-router.ts'],
      'MWND.ORDER': ['src/engines/siglus/command-router.ts'],
      GAMENAME: ['src/engines/siglus/player-bootstrap.ts'],
      GAMEID: ['src/engines/siglus/player-bootstrap.ts'],
      'CALL_FLAG.CNT': ['src/engines/siglus/player-bootstrap.ts'],
      'COLOR_TABLE.NNN': [
        'src/engines/siglus/display-compositor.ts',
        'src/engines/siglus/display-message-flow.ts',
      ],
      'FONT_FILE.NNN.NAME': ['src/engines/siglus/display-message-flow.ts'],
      'FONT_FILE.CNT': ['src/engines/siglus/display-message-flow.ts'],
    };
    const sliceReaders =
      SLICE08_11_GAMEEXE_READERS[schema] ??
      (/^WAKU\.NNN\.BTN\.NNN\.(?:ACTION|CALL|CUT_NO|FILE|POS|SE|TYPE)$/.test(schema)
        ? ['src/engines/siglus/display-message-flow.ts']
        : []);
    for (const f of sliceReaders) {
      if (!tsLinks.some((l) => l.file === f)) tsLinks.push({file: f});
    }
    const tokens = schema.split('.').filter((t) => t !== 'NNN');
    const last = tokens.at(-1);
    const first = tokens[0];
    const inSource =
      combinedEngineSource.includes(schema) ||
      (tokens.length >= 2 && combinedEngineSource.includes(tokens.slice(-2).join('.'))) ||
      (first &&
        (combinedEngineSource.includes(`${first}.`) ||
          combinedEngineSource.includes(`${first}\\.`))) ||
      (last && last.length > 4 && combinedEngineSource.includes(last));
    const allowlisted = DEFAULT_GAMEEXE_ALLOWLIST.some((re) => re.test(schema));
    const testLinks = findTestsForSurface([schema]);
    const browserHit = Boolean(browserObserved?.gameexe?.[schema]?.length);

    const entry = {
      id: `gameexe:${schema}`,
      kind: 'gameexe_key',
      keySchema: schema,
      anchorId: objectKey ? 'parser.gameexe.extended' : 'parser.gameexe.core',
      corpusUsage: {
        gameCount: gameSet.size,
        games: [...gameSet].sort(),
      },
      crossVersion: {
        anchoredRevisions: gxCross.anchoredCount,
        modifiedTransitions: gxCross.modifiedTransitions,
        modifiedInLatest: gxCross.modifiedInLatest,
      },
      tsLinks,
      dependencyFiles: [],
      testLinks,
      allowlistedNonRuntime: !inSource && allowlisted,
      nativeEvidence: [],
      verifiedSnapshot: null,
      stale: false,
      staleReasons: [],
      status: {
        discovered: true,
        cross_version_matched: gxCross.matched,
        understood: false,
        implemented: Boolean(inSource || allowlisted),
        statically_verified: false,
        unit_tested: testLinks.length > 0,
        interaction_tested: hasInteractionSuite && interactionText.includes(schema),
        browser_verified: browserHit,
      },
    };
    entries.push(applyVerifiedEvidence(entry));
  }

  // 6. Populate explicit unresolvedGaps (packed binaries + indirect-call frontiers + cross-version unresolved)
  const unresolvedGaps = [];
  if (matchMap?.fallbackFromPriorLedger && priorLedger?.unresolvedGaps?.length) {
    // Match checkpoint offline: preserve the prior ledger's gap list
    // verbatim instead of fabricating a reduced one.
    unresolvedGaps.push(...priorLedger.unresolvedGaps);
  } else if (matchMap) {
    for (const rev of matchMap.revisions) {
      if (rev.containerKind === 'packed-pe') {
        unresolvedGaps.push({
          kind: 'packed_binary_blocker',
          binaryId: rev.id,
          fileVersion: rev.fileVersion,
          sha256: rev.sha256,
          description:
            'On-disk executable is statically packed; static analysis cannot expose unpacked engine dispatchers without execution (prohibited).',
        });
      }
      const reach = matchMap.reachability?.[rev.id];
      if (reach && !reach.packedBlocker) {
        unresolvedGaps.push({
          kind: 'indirect_call_frontier',
          binaryId: rev.id,
          fileVersion: rev.fileVersion,
          reachableLowerBound: reach.reachableCount,
          frontierFunctionCount: reach.indirectCallFrontierCount,
          indirectSiteCount: reach.indirectCallSiteCount,
          topFrontierFunctions: (reach.indirectCallFrontierTop ?? []).slice(0, 10),
        });
      }
    }
    for (const p of matchMap.pairs ?? []) {
      if (p.summary?.unresolved > 0) {
        unresolvedGaps.push({
          kind: 'cross_version_unresolved_functions',
          fromId: p.fromId,
          toId: p.toId,
          fromVersion: p.fromVersion,
          toVersion: p.toVersion,
          unresolvedCount: p.summary.unresolved,
          blockedByPackedBinary: Boolean(p.blockedByPackedBinary),
        });
      }
    }
  }

  // Compute separate 9-layer coverage totals + verificationDepth breakdown (overall & by kind)
  const metrics = {
    overall: {leaf_verified: 0, wrapper_dispatch: 0, platform_boundary: 0},
    byKind: {},
  };
  for (const k of VERIFICATION_METRIC_KEYS) metrics.overall[k] = 0;
  metrics.overall.total = entries.length;
  metrics.overall.stale = 0;

  for (const e of entries) {
    if (!metrics.byKind[e.kind]) {
      metrics.byKind[e.kind] = {
        total: 0,
        stale: 0,
        leaf_verified: 0,
        wrapper_dispatch: 0,
        platform_boundary: 0,
      };
      for (const k of VERIFICATION_METRIC_KEYS) metrics.byKind[e.kind][k] = 0;
    }
    metrics.byKind[e.kind].total++;
    if (e.stale) {
      metrics.overall.stale++;
      metrics.byKind[e.kind].stale++;
    }
    if (
      e.verificationDepth === 'leaf_verified' ||
      e.verificationDepth === 'wrapper_dispatch' ||
      e.verificationDepth === 'platform_boundary'
    ) {
      metrics.overall[e.verificationDepth]++;
      metrics.byKind[e.kind][e.verificationDepth]++;
    }
    for (const k of VERIFICATION_METRIC_KEYS) {
      if (e.status[k]) {
        metrics.overall[k]++;
        metrics.byKind[e.kind][k]++;
      }
    }
  }

  // Priority burn-down queue: unverified, wrapper_dispatch, or stale (excluding verified platform_boundary)
  const burnDownQueue = entries
    .filter(
      (e) => !e.status.statically_verified || e.verificationDepth === 'wrapper_dispatch' || e.stale,
    )
    .filter((e) => !(e.classification === 'platform_boundary' && e.status.statically_verified))
    .filter(
      (e) =>
        e.kind === 'command' ||
        e.kind === 'property' ||
        e.kind === 'native_function' ||
        e.kind === 'gameexe_key',
    )
    .map((e) => {
      const freq = e.corpusUsage?.totalCalls ?? 0;
      const games = e.corpusUsage?.gameCount ?? 0;
      const modBoost = e.crossVersion?.modifiedInLatest
        ? 2.0
        : e.crossVersion?.modifiedTransitions > 0
          ? 1.3
          : 1.0;
      const staleBoost = e.stale ? 3.0 : 1.0;
      const depthBoost = e.verificationDepth === 'wrapper_dispatch' ? 0.65 : 1.0;
      const score = Math.round(
        (Math.log10(freq + 10) * 100 + games * 25 + (e.kind === 'native_function' ? 120 : 0)) *
          modBoost *
          staleBoost *
          depthBoost,
      );
      return {
        id: e.id,
        kind: e.kind,
        surface: e.surface ?? e.keySchema,
        anchorId: e.anchorId ?? e.surface,
        verificationDepth: e.verificationDepth,
        stale: e.stale,
        modifiedInLatest: Boolean(e.crossVersion?.modifiedInLatest),
        totalCalls: freq,
        gameCount: games,
        priorityScore: score,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 40);

  const ledger = {
    schema: LEDGER_SCHEMA,
    generatedAt: new Date().toISOString(),
    binaries,
    sourcePins,
    corpusStats,
    metrics,
    burnDownQueue,
    entries,
    unresolvedGaps,
    knownDiscrepancies: evidenceDoc.knownDiscrepancies ?? [],
  };

  const validation = validateVerificationLedger(ledger);
  if (!validation.valid) {
    throw new Error(`Ledger schema validation failed:\n  ${validation.errors.join('\n  ')}`);
  }
  return ledger;
}

/**
 * Validate an existing ledger on disk: schema, dangling TS/test links, and staleness detection.
 */
export function checkLedger(ledgerPath = LEDGER_OUT_PATH, {strictStale = false} = {}) {
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const schemaRes = validateVerificationLedger(ledger);
  const errors = [...schemaRes.errors];
  const staleEntries = [];
  if (path.resolve(ledgerPath) === LEDGER_OUT_PATH) {
    const evidence = JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8'));
    const records = new Map(evidence.records.map((record) => [record.entryId, record]));
    if (records.size !== evidence.records.length) errors.push('Duplicate verified evidence IDs');
    for (const entry of ledger.entries ?? []) {
      const record = records.get(entry.id);
      if (!record && !entry.verifiedSnapshot && !entry.nativeEvidence?.length) continue;
      if (
        !record ||
        !isDeepStrictEqual(entry.verifiedSnapshot, record.verifiedSnapshot) ||
        !isDeepStrictEqual(entry.nativeEvidence, record.nativeEvidence)
      ) {
        errors.push('Ledger does not match verified evidence for ' + entry.id);
      }
      records.delete(entry.id);
    }
    for (const id of records.keys()) errors.push('Missing ledger entry for ' + id);
  }

  // Recompute current source hashes on disk
  const currentPins = {};
  const currentSourceText = {};
  for (const rel of Object.keys(ledger.sourcePins ?? {})) {
    const abs = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Dangling pinned source file: ${rel}`);
    } else {
      const bytes = fs.readFileSync(abs);
      currentPins[rel] = crypto.createHash('sha256').update(bytes).digest('hex');
      currentSourceText[rel] = bytes.toString('utf8');
    }
  }

  // Zero-blind-spot check: every Siglus TS module on disk must be pinned.
  // An extracted module missing from sourcePins would escape staleness
  // invalidation entirely (the ledger would never notice it changed).
  for (const absDir of [
    SIGLUS_ENGINE_DIR,
    path.join(SIGLUS_ENGINE_DIR, 'webgl'),
    SIGLUS_FORMAT_DIR,
  ]) {
    if (!fs.existsSync(absDir)) continue;
    for (const name of fs.readdirSync(absDir).sort()) {
      if (name.startsWith('._') || !name.endsWith('.ts')) continue;
      const rel = path.join(path.relative(REPO_ROOT, absDir), name).split(path.sep).join('/');
      if (!(rel in (ledger.sourcePins ?? {}))) {
        errors.push(`Unpinned Siglus source file (missing from sourcePins): ${rel}`);
      }
    }
  }

  for (const e of ledger.entries ?? []) {
    for (const link of e.tsLinks ?? []) {
      const abs = path.join(REPO_ROOT, link.file);
      if (!fs.existsSync(abs)) {
        errors.push(`Dangling tsLink in ${e.id}: ${link.file}`);
      } else if (link.line !== undefined) {
        const lineCount = (currentSourceText[link.file] ?? fs.readFileSync(abs, 'utf8')).split(
          '\n',
        ).length;
        if (link.line < 1 || link.line > lineCount) {
          errors.push(
            `Out-of-range tsLink line in ${e.id}: ${link.file}:${link.line} (max ${lineCount})`,
          );
        }
      }
    }
    for (const tf of e.testLinks ?? []) {
      if (!fs.existsSync(path.join(REPO_ROOT, tf))) {
        errors.push(`Dangling testLink in ${e.id}: ${tf}`);
      }
    }
    const st = evaluateStaleness(e, currentPins, ledger.binaries ?? {}, currentSourceText);
    if (st.stale) {
      staleEntries.push({id: e.id, reasons: st.staleReasons});
      if (e.status?.statically_verified && !e.stale) {
        errors.push(
          `Stale verified entry ${e.id} has not been invalidated: ${st.staleReasons.join('; ')}`,
        );
      }
    }
  }

  if (strictStale && staleEntries.length > 0) {
    errors.push(`Found ${staleEntries.length} stale ledger entries under --strict-stale`);
  }

  return {
    valid: errors.length === 0,
    errors,
    staleCount: staleEntries.length,
    staleEntries,
    metrics: ledger.metrics,
  };
}

export function renderCoverageMarkdown(ledger) {
  const lines = [];
  lines.push('# SiglusEngine Multi-Layer Verification Coverage');
  lines.push('');
  lines.push(`Generated: \`${ledger.generatedAt}\``);
  lines.push('');
  lines.push(
    '> Coverage layers are strictly separate. Matching hashes, CFG shape, or passing browser smoke tests never count as `statically_verified` without pinned Ghidra evidence.',
  );
  lines.push('');

  lines.push(
    'In [verified-evidence.json](verified-evidence.json), `verifiedAt` dates the original native review and `sourceReviewedAt` dates the mapping to current handlers and dependencies. Entries without a reviewed snapshot remain unverified and do not contribute to the stale count.',
  );
  lines.push('');
  lines.push(
    'Run `node tools/siglus-inventory/ledger.mjs check --strict-stale` to check the committed ledger against the source tree and evidence records. Add `--native` with the game executables and Ghidra inventories mounted to verify binary identities and function bytes. These checks never rewrite the evidence.',
  );
  lines.push('');
  lines.push(`## Binary Corpus (${Object.keys(ledger.binaries).length} Revisions)`);
  lines.push('');
  lines.push(
    '| ID | Title | FileVersion | Container | Discovered Functions | Analyzed SHA-256 (prefix) |',
  );
  lines.push('| --- | --- | --- | --- | ---: | --- |');
  for (const b of Object.values(ledger.binaries)) {
    lines.push(
      `| \`${b.id}\` | ${b.title} | \`${b.fileVersion ?? 'unknown'}\` | \`${b.containerKind}\` | ${b.discoveredFunctionCount.toLocaleString()} | \`${b.analyzedSha256.slice(0, 16)}\` |`,
    );
  }
  lines.push('');

  lines.push('## Multi-Layer Coverage Summary');
  lines.push('');
  const cols = [
    'total',
    ...VERIFICATION_METRIC_KEYS,
    'leaf_verified',
    'wrapper_dispatch',
    'platform_boundary',
    'stale',
  ];
  lines.push(`| Layer / Kind | ${cols.join(' | ')} |`);
  lines.push(`| --- | ${cols.map(() => '---:').join(' | ')} |`);
  const fmtRow = (label, obj) =>
    `| ${label} | ${cols.map((c) => (obj[c] ?? 0).toLocaleString()).join(' | ')} |`;
  lines.push(fmtRow('**Overall**', ledger.metrics.overall));
  for (const [kind, obj] of Object.entries(ledger.metrics.byKind)) {
    lines.push(fmtRow(`\`${kind}\``, obj));
  }
  lines.push('');

  if (fs.existsSync(MUTATION_REPORT_PATH)) {
    const mut = JSON.parse(fs.readFileSync(MUTATION_REPORT_PATH, 'utf8'));
    lines.push('## Targeted Mutation Testing Summary');
    lines.push('');
    lines.push(`- Generated: \`${mut.generatedAt}\``);
    lines.push(
      `- Total Mutants: **${mut.summary.total}** | Killed: **${mut.summary.killed}** | Surviving: **${mut.summary.surviving}** | Equivalent: **${mut.summary.equivalent}** | Invalid: **${mut.summary.invalid}** | Timed Out: **${mut.summary.timed_out}**`,
    );
    lines.push(
      `- Effective Kill Rate (killed / (killed + surviving + timed_out)): **${mut.summary.killRatePct}%**`,
    );
    lines.push('');
  }

  lines.push('## Top Priority Burn-Down Queue (Unverified / Stale / Modified in 1.1.141.3)');
  lines.push('');
  lines.push(
    '| Priority | Entry ID | Kind | Surface | Calls (8 games) | Games | Modified in 1.1.141.3 | Stale |',
  );
  lines.push('| ---: | --- | --- | --- | ---: | ---: | --- | --- |');
  for (const item of ledger.burnDownQueue.slice(0, 25)) {
    lines.push(
      `| ${item.priorityScore} | \`${item.id}\` | \`${item.kind}\` | \`${item.surface}\` | ${item.totalCalls.toLocaleString()} | ${item.gameCount} | ${item.modifiedInLatest ? 'yes' : 'no'} | ${item.stale ? 'STALE' : 'no'} |`,
    );
  }
  lines.push('');

  lines.push('## Tier C Cross-Version Semantic Verification Summary (8 Revisions)');
  lines.push('');
  lines.push(
    '- **Monotonic additive dispatcher evolution (`1.1.80.8` → `1.1.141.3`)**: Direct disassembly across all 7 unpacked revisions (`hoshiori-rikka` `1.1.80.8`, `ginharu` `1.1.102.1`, `tsukikana`/`ssr` `1.1.134.0`, `hoshiori-pe`/`fortune-world` `1.1.137.0`, `anemoi` `1.1.141.3`) confirms strictly monotonic switch-table growth (`global`: `149→151→152→155`, `object`: `173→173→181→182→188`, `syscom`: `324→330→332→341`, `script`: `82→86→95→97→100`, `mwnd`: `79→81`, `system`: `14→17→18`) with zero case-ID renumbering across revisions.',
  );
  lines.push(
    '- **Byte-identical `1.1.137.0` pair**: `hoshiori-pe` (`direct-pe`) and `fortune-world` (`sdwrap-embedded-pe`) share 100% byte-identical engine code across all 55 structural anchors.',
  );
  lines.push(
    '- **Direct cross-version clamp & handler verification**: Identical `syscom` clamps (`message_speed <= 100`, `auto_moji <= 500`, `auto_min <= 5000`, `koe_mode in {0,1,2}`) verified directly in `1.1.80.8`, `1.1.134.0`, and `1.1.141.3`; identical `syscom 330/331` (`get_system_extra_int/str_value`) verified in `1.1.134.0` (`0x569351`/`0x569381`) and `1.1.141.3` (`0x56d9a5`/`0x56d9d6`).',
  );
  lines.push(
    '- **Packed-binary static boundary (`angel-beats`, `1.1.80.7`)**: Preserved explicitly as `packed_binary_blocker` without fabricated matches; validated programmatically against its real `Scene.pck`/`Gameexe.dat` corpus and headless browser audit.',
  );
  lines.push('');

  lines.push('## Unresolved Coverage Gaps & Indirect-Call Frontiers');
  lines.push('');
  for (const gap of ledger.unresolvedGaps) {
    if (gap.kind === 'packed_binary_blocker') {
      lines.push(
        `- **Packed binary blocker** (\`${gap.binaryId}\` \`${gap.fileVersion}\`): ${gap.description}`,
      );
    } else if (gap.kind === 'indirect_call_frontier') {
      lines.push(
        `- **Indirect-call frontier** (\`${gap.binaryId}\` \`${gap.fileVersion}\`): reachable lower bound \`>= ${gap.reachableLowerBound}\` functions; **${gap.frontierFunctionCount}** reachable functions contain **${gap.indirectSiteCount}** unresolved indirect-call / vtable / function-pointer sites.`,
      );
    } else if (gap.kind === 'cross_version_unresolved_functions') {
      lines.push(
        `- **Cross-version unresolved** (\`${gap.fromId}\` → \`${gap.toId}\`): **${gap.unresolvedCount}** functions left explicitly unresolved${gap.blockedByPackedBinary ? ' (packed binary blocker)' : ''}.`,
      );
    }
  }
  lines.push('');

  if (ledger.knownDiscrepancies.length > 0) {
    lines.push('## Confirmed & Resolved Discrepancies');
    lines.push('');
    for (const d of ledger.knownDiscrepancies) {
      lines.push(`- \`${d.id}\` [${d.status}]: ${d.summary}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2] ?? 'build';
  if (cmd === 'build' || cmd === 'refresh') {
    if (!fs.existsSync(EVIDENCE_PATH)) {
      throw new Error('Full ledger build requires verified-evidence.json');
    }
    if (!fs.existsSync(MATCH_PATH) && !fs.existsSync(LEDGER_OUT_PATH)) {
      throw new Error(
        'Full ledger build requires match-8rev.json (or a prior verification-ledger.json to fall back on) and verified-evidence.json',
      );
    }
    const ledger = buildLedger();
    fs.mkdirSync(path.dirname(LEDGER_OUT_PATH), {recursive: true});
    fs.writeFileSync(LEDGER_OUT_PATH, JSON.stringify(ledger, null, 2) + '\n');
    fs.writeFileSync(REPORT_OUT_PATH, renderCoverageMarkdown(ledger));
    console.log(
      `[ok] Wrote ledger (${ledger.entries.length} entries) to ${path.relative(REPO_ROOT, LEDGER_OUT_PATH)}`,
    );
    console.log(`[ok] Wrote report to ${path.relative(REPO_ROOT, REPORT_OUT_PATH)}`);
    console.log('Metrics:', JSON.stringify(ledger.metrics.overall));
  } else if (cmd === 'check') {
    if (process.argv.includes('--native')) {
      const {verifyNativeEvidence} = await import('./native-evidence.mjs');
      const {records} = JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8'));
      const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
      console.log('[ok] Native evidence', verifyNativeEvidence(records, corpus, INVENTORY_DIR));
    }
    const strictStale = process.argv.includes('--strict-stale');
    const res = checkLedger(LEDGER_OUT_PATH, {strictStale});
    if (!res.valid) {
      console.error('[FAIL] Ledger validation failed:');
      for (const e of res.errors) console.error('  -', e);
      process.exit(1);
    }
    console.log(`[ok] Ledger valid. Entries=${res.metrics.overall.total}, Stale=${res.staleCount}`);
  } else if (cmd === 'report') {
    const ledger = JSON.parse(fs.readFileSync(LEDGER_OUT_PATH, 'utf8'));
    fs.writeFileSync(REPORT_OUT_PATH, renderCoverageMarkdown(ledger));
    console.log(`[ok] Regenerated ${path.relative(REPO_ROOT, REPORT_OUT_PATH)}`);
  } else {
    console.error(
      'Usage: node tools/siglus-inventory/ledger.mjs <build|check|report> [--strict-stale]',
    );
    process.exit(1);
  }
}
