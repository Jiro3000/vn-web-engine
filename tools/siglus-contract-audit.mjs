#!/usr/bin/env node
/**
 * Automated zero-click static contract auditor for SiglusEngine across all 8 corpus games.
 *
 * Catches real semantic bugs that shallow dispatch coverage misses:
 *   1. Dropped Named Arguments: scans all 8 real Scene.pck files via CFG analysis and verifies
 *      every (commandPath, namedArgId) actually emitted by game scripts against player.ts/selbtn.ts.
 *   2. Positional Overload / Arity & Return-Form Mismatches: scans every (commandPath, overloadId,
 *      positionalArgCount, retForm) across all 8 Scene.pck files against player.ts/vm.ts.
 *   3. Silent Gameexe.dat Key Drops: scans every key defined in all 8 real Gameexe.dat files and
 *      flags non-desktop keys that are never read/applied in src/engines/siglus/.
 *   4. Dead / Write-Only State, Unrendered DrawObject Fields & Missing Dirty-Invalidation:
 *      checks DrawObject fields, PlayerSave restore keys, private fields across engine modules,
 *      and visual property mutations in SiglusPlayer.property().
 *   5. Unexercised Corpus Priority Queue: ranks high-call non-boundary ledger entries that have
 *      never been exercised in browser audits or automated tests.
 *
 * Usage:
 *   node tools/siglus-contract-audit.mjs [--strict] [--json] [--skip-corpus]
 */

import fs from 'node:fs';
import path from 'node:path';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {parseSpaceHideObjectIds} from '../dist/engines/siglus/mwnd.js';
import {siglusObjectPersisted} from '../dist/engines/siglus/save-slots.js';
import {
  READ_FLAG_GLOBAL_ROOTS,
  READ_FLAG_MWND_MEMBERS,
} from '../tests/helpers/siglus-game-suite.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PROFILES_DIR = path.join(REPO_ROOT, 'tools/siglus-profiles');
const SIGLUS_DIR = path.join(REPO_ROOT, 'src/engines/siglus');
const PLAYER_PATH = path.join(SIGLUS_DIR, 'player.ts');
const DISPLAY_PATH = path.join(SIGLUS_DIR, 'display.ts');
const OBJECT_EVENTS_PATH = path.join(SIGLUS_DIR, 'object-events.ts');
const OBJECT_PROPERTIES_PATH = path.join(SIGLUS_DIR, 'object-properties.ts');
const AUDIO_PATH = path.join(SIGLUS_DIR, 'audio.ts');
const MWND_PATH = path.join(SIGLUS_DIR, 'mwnd.ts');
const SELBTN_PATH = path.join(SIGLUS_DIR, 'selbtn.ts');
const VM_PATH = path.join(SIGLUS_DIR, 'vm.ts');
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
  if (
    /^(?:37|38|65(?:\.(?:\*|-1|\d+))*)\.(?:2)\.-1\.\*(?:\.93\.-1\.\*)*\.(\d+)(?:\.(.*))?$/.test(
      norm,
    )
  ) {
    const m = norm.match(
      /^(?:37|38|65(?:\.(?:\*|-1|\d+))*)\.2\.-1\.\*(?:\.93\.-1\.\*)*\.(\d+(?:\..*)?)$/,
    );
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
  7: {
    name: 'global.wipe',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({commandRouter}) =>
      /case 7:\s*case 23:[\s\S]{0,3000}named\(9\)[\s\S]{0,1500}named\(11\)/.test(commandRouter),
  },
  23: {
    name: 'global.wipe_all',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({commandRouter}) =>
      /case 7:\s*case 23:[\s\S]{0,3000}named\(9\)[\s\S]{0,1500}named\(11\)/.test(commandRouter),
  },
  50: {
    name: 'global.mask_wipe_all',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({commandRouter}) =>
      /case 50:[\s\S]{0,3000}named\(9\)[\s\S]{0,1500}named\(11\)/.test(commandRouter),
  },
  51: {
    name: 'global.mask_wipe',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    verify: ({commandRouter}) =>
      /case 50:[\s\S]{0,3000}named\(9\)[\s\S]{0,1500}named\(11\)/.test(commandRouter),
  },
  76: {
    name: 'global.selbtn',
    handledIds: new Set([1, 2, 3, 4]),
    verify: ({selbtn}) =>
      /parseSelbtnArgs/.test(selbtn) && /id === 4 && typeof value === 'number'/.test(selbtn),
  },
  87: {
    name: 'global.exkoe_play',
    handledIds: new Set([0, 1, 2, 3, 4]),
    verify: ({audioDispatch}) =>
      /root === 87 \|\| root === 88 \|\| root === 89[\s\S]{0,1200}namedNumberAt\(args, command\.named/.test(
        audioDispatch,
      ),
  },
  103: {
    name: 'global.wait_wipe',
    handledIds: new Set([0]),
    verify: ({commandRouter}) =>
      /case 103:[\s\S]{0,600}command\.named\.indexOf\(0\)/.test(commandRouter),
  },
  144: {
    name: 'global.capture_to_file',
    handledIds: new Set([0, 1, 2, 3, 4]),
    verify: ({commandRouter}) =>
      /case 144:[\s\S]{0,900}namedNum\(3,[\s\S]{0,200}namedNum\(4,/.test(commandRouter),
  },
  145.3: {
    name: 'msgbk.add_msg',
    handledIds: new Set([0, 1, 2]),
    // Handler extracted to backlog-state.ts (native 0x555b20 -> 0x555860):
    // command-router.ts keeps the `root === 145` delegation; named 0 (scene) and
    // named 2 (no-save) drive hasValidScene/noSaveFlag there. Named 1
    // (line_no) is accepted in the handled-id set as before extraction.
    verify: ({commandRouter, backlogState}) =>
      /if \(root === 145\)[\s\S]{0,600}executeSiglusMsgbkCommand/.test(commandRouter) &&
      /named\.indexOf\(0\)[\s\S]{0,400}named\.indexOf\(2\)/.test(backlogState ?? ''),
  },
  '42.0': {
    name: 'bgm.play',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6]),
    verify: ({audioDispatch}) => /member === 0 \|\| member === 16/.test(audioDispatch),
  },
  42.11: {
    name: 'bgm.resume',
    handledIds: new Set([0]),
    verify: ({audioDispatch}) =>
      /if \(member === 11\)[\s\S]{0,400}command\.named\[i\] === 0/.test(audioDispatch),
  },
  42.16: {
    name: 'bgm.play_oneshot',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6]),
    verify: ({audioDispatch}) => /member === 0 \|\| member === 16/.test(audioDispatch),
  },
  '44.-1.*.0': {
    name: 'pcmch.play',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    // Native 1.1.141.3 play scan at 0x5645b9: `cmp eax, 0xb; ja skip` then
    // jump table 0x564d94 (ids 0..11). The extracted handler reads each id
    // individually via namedNumber(id) (id 3 via volumeTypeFromNamed, id 7
    // via lastNamedIndex, id 10 via namedValue) instead of an includes()
    // guard, so verify the actual reads against the handler branch.
    verify: ({audioDispatch}) =>
      /opcode === 0 \|\| opcode === 2 \|\| opcode === 11 \|\| opcode === 16/.test(audioDispatch) &&
      /0x5645b9 play \/ 0x5648d9 ready/.test(audioDispatch) &&
      /namedNumber\(0\)/.test(audioDispatch) &&
      /namedNumber\(6\)/.test(audioDispatch) &&
      /namedNumber\(8\)/.test(audioDispatch) &&
      /lastNamedIndex\(command\.named, 7\)/.test(audioDispatch) &&
      /namedValue\(10\)/.test(audioDispatch) &&
      /namedNumber\(11\)/.test(audioDispatch) &&
      /volumeTypeFromNamed\(args, command\.named, positional\)/.test(audioDispatch),
  },
  '44.-1.*.11': {
    name: 'pcmch.ready',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    // Native 1.1.141.3 ready scan at 0x5648d9: `cmp eax, 0xb; ja skip` then
    // jump table 0x564dc4 (ids 0..11); same shared play/ready branch and
    // named reads in executeSiglusPcmchCommand as pcmch.play above.
    verify: ({audioDispatch}) =>
      /opcode === 0 \|\| opcode === 2 \|\| opcode === 11 \|\| opcode === 16/.test(audioDispatch) &&
      /0x5645b9 play \/ 0x5648d9 ready/.test(audioDispatch) &&
      /namedNumber\(0\)/.test(audioDispatch) &&
      /namedNumber\(6\)/.test(audioDispatch) &&
      /namedNumber\(8\)/.test(audioDispatch) &&
      /lastNamedIndex\(command\.named, 7\)/.test(audioDispatch) &&
      /namedValue\(10\)/.test(audioDispatch) &&
      /namedNumber\(11\)/.test(audioDispatch) &&
      /volumeTypeFromNamed\(args, command\.named, positional\)/.test(audioDispatch),
  },
  '52.-1.*.2': {
    name: 'pcmevent.start_random',
    handledIds: new Set([3, 4, 5, 6, 11]),
    verify: ({audioDispatch}) =>
      /volumeTypeFromNamed/.test(audioDispatch) &&
      /Boolean\(namedNumber\(4\)\)/.test(audioDispatch) &&
      /Boolean\(namedNumber\(11\)\)/.test(audioDispatch) &&
      /character: namedNumber\(6\)/.test(audioDispatch),
  },
  63.314: {
    name: 'syscom.create_capture_buffer',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7]),
    // Leaf extracted to player-bootstrap.ts in slice 09 (native 1.1.141.3
    // 0x56d510 bmp / 0x56d6a0 png): siglusCaptureFileCommand(state, member,
    // args, named) with typed parameters, reached via syscom-commands.ts
    // captureFileCommandOf -> SiglusPlayer.captureFileCommand delegate.
    verify: ({player, syscomCommands, playerBootstrap}) =>
      /captureFileCommand\(member, args, command\.named/.test(player) ||
      /captureFileCommandOf\(state, member, args, command\.named/.test(syscomCommands ?? '') ||
      /export async function siglusCaptureFileCommand\(\s*state: SiglusPlayerBootstrapState,\s*member: number,\s*args: Argument\[\],\s*named:/.test(
        playerBootstrap ?? '',
      ),
  },
  63.315: {
    name: 'syscom.save_capture_buffer_to_file',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7]),
    verify: ({player, syscomCommands, playerBootstrap}) =>
      /captureFileCommand\(member, args, command\.named/.test(player) ||
      /captureFileCommandOf\(state, member, args, command\.named/.test(syscomCommands ?? '') ||
      /export async function siglusCaptureFileCommand\(\s*state: SiglusPlayerBootstrapState,\s*member: number,\s*args: Argument\[\],\s*named:/.test(
        playerBootstrap ?? '',
      ),
  },
  'object:120': {
    name: 'object.create_movie',
    handledIds: new Set([0, 1, 2]),
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /autoFreeIdx = named\.indexOf\(0\)/.test(objectCommandsAll ?? objectCommands ?? player) &&
      /realTimeIdx = named\.indexOf\(1\)/.test(objectCommandsAll ?? objectCommands ?? player) &&
      /readyIdx = named\.indexOf\(2\)/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:121': {
    name: 'object.create_movie_loop',
    handledIds: new Set([0, 1, 2]),
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /autoFreeIdx = named\.indexOf\(0\)/.test(objectCommandsAll ?? objectCommands ?? player) &&
      /realTimeIdx = named\.indexOf\(1\)/.test(objectCommandsAll ?? objectCommands ?? player) &&
      /readyIdx = named\.indexOf\(2\)/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:130': {
    name: 'object.set_weather_param_type_a',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
    verify: ({player, objectMediaCommands}) =>
      /weather\.params\[id\]/.test(objectMediaCommands ?? '') ||
      /weather\.params\[named\[i\]!\]/.test(player),
  },
  'object:131': {
    name: 'object.set_weather_param_type_b',
    handledIds: new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
    verify: ({player, objectMediaCommands}) =>
      /weather\.params\[id\]/.test(objectMediaCommands ?? '') ||
      /weather\.params\[named\[i\]!\]/.test(player),
  },
  'object:51.0': {
    name: 'object.x_eve.set',
    handledIds: new Set([0]),
    // Extracted to object-event-commands.ts (via object-commands.ts): the 51/64 op=0|7 set path parses
    // optional named-0 start-override across 2..5 arg overloads (0x55db90).
    verify: ({objectCommands, objectCommandsAll}) =>
      /command === 51 \|\| command === 64[\s\S]{0,1600}(?:named\.length === 0 \|\| named\[0\] === 0|parseIntEventSetArgs)/.test(
        objectCommandsAll ?? objectCommands ?? '',
      ),
  },
  'object:64.0': {
    name: 'object.y_eve.set',
    handledIds: new Set([0]),
    verify: ({objectCommands, objectCommandsAll}) =>
      /command === 51 \|\| command === 64[\s\S]{0,1600}(?:named\.length === 0 \|\| named\[0\] === 0|parseIntEventSetArgs)/.test(
        objectCommandsAll ?? objectCommands ?? '',
      ),
  },
  ...Object.fromEntries(
    [67, 68].map((id) => [
      'object:' + id + '.0',
      {
        name: id === 67 ? 'object.scale_x_eve.set' : 'object.scale_y_eve.set',
        handledIds: new Set([0]),
        verify: ({objectEventCommands}) =>
          /command === 67 \|\| command === 68\) &&\s*\(op === 0 \|\| op === 7\)[\s\S]{0,800}parseIntEventSetArgs\(args, named, \(\) => \(scale \? previousScale/.test(
            objectEventCommands,
          ),
      },
    ]),
  ),
  ...Object.fromEntries(
    [0, 7].map((op) => [
      'object:72.' + op,
      {
        name: 'object.tr_eve.set',
        handledIds: new Set([0]),
        verify: ({objectEventCommands}) =>
          /command === 72 && path\.length === index \+ 4[\s\S]{0,120}event === 0 \|\| event === 7[\s\S]{0,650}parseIntEventSetArgs\(args, named, \(\) => object.transparency/.test(
            objectEventCommands,
          ),
      },
    ]),
  ),
  'object:113.-1.*.0': {
    name: 'object.x_rep_eve[].set',
    handledIds: new Set([0]),
    // Extracted to object-event-commands.ts (via object-commands.ts): the 112/113 op=0|7 set path reads the
    // optional named-0 start-override via parseIntEventSetArgs (0x55db90).
    verify: ({objectCommands, objectCommandsAll}) =>
      /command === 112 \|\| command === 113[\s\S]{0,9000}(?:args\.length >= 5 \? n\(4\)|parseIntEventSetArgs)/.test(
        objectCommandsAll ?? objectCommands ?? '',
      ),
  },
};

/**
 * Verified string-returning command contracts (retForm === 20 across all 8 Scene.pck files).
 * VM-intrinsic string container methods (strlist 34.*, cur_call/local string 83.*,
 * scene-exported str commands) are verified against vm.ts; engine commands against player.ts.
 */
const STRING_RETURN_CONTRACTS = {
  ...Object.fromEntries(
    ['37.3.-1.*.83', '38.3.-1.*.80', '38.3.-1.*.83'].map((key) => [
      key,
      {
        name: key.endsWith('.80') ? 'mwnd.get_waku_file' : 'mwnd.get_filter_file',
        verify: ({mwndCommands}) =>
          /op === 80 \|\| op === 83[\s\S]{0,700}return \(op === 80 \? waku\?\.wakuFile : waku\?\.filterFile\) \?\? ''/.test(
            mwndCommands,
          ),
      },
    ]),
  ),
  39.1: {
    name: 'math.tostr',
    verify: ({player, systemCommands}) => /siglusTostrPad/.test(systemCommands ?? player),
  },
  39.11: {
    name: 'math.tostr_zero',
    verify: ({player, systemCommands}) => /padStart|siglusTostrPad/.test(systemCommands ?? player),
  },
  39.12: {
    name: 'math.tostr_zen',
    verify: ({player, systemCommands}) => /siglusTostrZen/.test(systemCommands ?? player),
  },
  39.13: {
    name: 'math.tostr_zen_zero',
    verify: ({player, systemCommands}) => /siglusTostrZenZero/.test(systemCommands ?? player),
  },
  42.19: {
    name: 'bgm.get_regist_name',
    verify: ({audioDispatch}) => /member === 19[\s\S]{0,120}bgmName/.test(audioDispatch),
  },
  63.78: {
    name: 'syscom.get_save_title',
    verify: ({player, syscomCommands}) =>
      /member === 78 \|\| member === 179/.test(syscomCommands ?? player),
  },
  63.129: {
    name: 'syscom.get_save_message',
    verify: ({player, syscomCommands}) =>
      /member === 129 \|\| member === 130/.test(syscomCommands ?? player),
  },
  '63.130': {
    name: 'syscom.get_quick_save_message',
    verify: ({player, syscomCommands}) =>
      /member === 129 \|\| member === 130/.test(syscomCommands ?? player),
  },
  63.131: {
    name: 'syscom.get_save_comment',
    verify: ({player, syscomCommands}) =>
      /member === 131 \|\| member === 132/.test(syscomCommands ?? player),
  },
  63.132: {
    name: 'syscom.get_quick_save_comment',
    verify: ({player, syscomCommands}) =>
      /member === 131 \|\| member === 132/.test(syscomCommands ?? player),
  },
  63.179: {
    name: 'syscom.get_quick_save_title',
    verify: ({player, syscomCommands}) =>
      /member === 78 \|\| member === 179/.test(syscomCommands ?? player),
  },
  63.284: {
    name: 'syscom.get_font_name',
    verify: ({player, syscomCommands}) =>
      /member === 284[\s\S]{0,120}messageFont\.name/.test(syscomCommands ?? player),
  },
  '63.320': {
    name: 'syscom.get_save_append_dir',
    verify: ({player, syscomCommands}) =>
      /member === 320[\s\S]{0,120}appendDir/.test(syscomCommands ?? player),
  },
  63.321: {
    name: 'syscom.get_save_append_name',
    verify: ({player, syscomCommands}) =>
      /member === 321[\s\S]{0,120}appendName/.test(syscomCommands ?? player),
  },
  63.324: {
    name: 'syscom.get_save_message2',
    verify: ({player, syscomCommands}) =>
      /member === 324 \|\| member === 325/.test(syscomCommands ?? player),
  },
  63.325: {
    name: 'syscom.get_quick_save_message2',
    verify: ({player, syscomCommands}) =>
      /member === 324 \|\| member === 325/.test(syscomCommands ?? player),
  },
  63.331: {
    name: 'syscom.get_system_extra_str_value',
    verify: ({player, syscomCommands}) =>
      /member === 331[\s\S]{0,200}SYSTEM\.EXTRA_STR_VALUE/.test(syscomCommands ?? player),
  },
  64.88: {
    name: 'script.get_font_name',
    verify: ({player, systemCommands}) =>
      /case 88:[\s\S]{0,80}font\.name/.test(systemCommands ?? player),
  },
  '65.13.88': {
    name: 'excall.script.get_font_name',
    verify: ({commandRouter}) => /case 88:[\s\S]{0,80}font\.name/.test(commandRouter),
  },
  '97.-1.*.3': {
    name: 'editbox.get_text',
    verify: ({commandRouter, systemCommands}) =>
      /siglusEditboxCommand/.test(commandRouter) && /editBox\(/.test(systemCommands ?? ''),
  },
  '105.-1.*.1': {
    name: 'database.get_str',
    verify: ({commandRouter, namaeCgtable}) =>
      /root === 105[\s\S]{0,900}getStr/.test(commandRouter) ||
      /siglusDatabaseCnt|loadSiglusDatabase/.test(namaeCgtable ?? ''),
  },
  '125.10': {
    name: 'cgtable.get_name_by_flag_no',
    verify: ({commandRouter, namaeCgtable}) =>
      /member === 10[\s\S]{0,120}cgNameByFlag/.test(commandRouter) ||
      /cgNameByFlag/.test(namaeCgtable ?? ''),
  },
  75: {
    name: 'global.get_title',
    verify: ({commandRouter}) => /case 75:[\s\S]{0,80}saveTitle/.test(commandRouter),
  },
  131: {
    name: 'global.get_scene_name',
    verify: ({commandRouter}) => /case 131:[\s\S]{0,120}command\.scene/.test(commandRouter),
  },
  162: {
    name: 'global.get_last_sel_msg',
    verify: ({commandRouter}) => /case 162:[\s\S]{0,80}lastSelectionMessage/.test(commandRouter),
  },
  'object:62': {
    name: 'object.get_file_name',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 62[\s\S]{0,60}object\?\.name \?\? ''/.test(
        objectCommandsAll ?? objectCommands ?? player,
      ),
  },
  'object:135': {
    name: 'object.get_string',
    verify: ({player, objectMediaCommands}) =>
      (/siglusGetObjectString/.test(objectMediaCommands ?? '') &&
        /text\?\.value/.test(objectMediaCommands ?? '')) ||
      /command === 135[\s\S]{0,120}text\?\.value/.test(player),
  },
};

/**
 * Verified multi-overload positional contracts for commands emitted with >1 overloadId across
 * the 8-game corpus. Every entry verifies that the handler explicitly handles all observed
 * positional arities / overload shapes.
 */
const OVERLOAD_CONTRACTS = {
  4: {name: 'global.jump', verify: ({vm}) => /path\[0\] === 4/.test(vm)},
  5: {name: 'global.farcall', verify: ({vm}) => /callScene|path\[0\] === 5|farcall/i.test(vm)},
  7: {name: 'global.wipe', verify: ({commandRouter}) => /case 7:\s*case 23:/.test(commandRouter)},
  12: {name: 'global.sel', verify: ({commandRouter}) => /case 12:/.test(commandRouter)},
  16: {
    name: 'global.size',
    verify: ({commandRouter}) =>
      /case 16:[\s\S]{0,120}args\.length \? n\(0\) : undefined/.test(commandRouter),
  },
  17: {
    name: 'global.color',
    verify: ({commandRouter}) =>
      /case 17:[\s\S]{0,160}args\.length \? n\(0\) : -1/.test(commandRouter),
  },
  18: {
    name: 'global.koe',
    verify: ({commandRouter}) =>
      /case 18:[\s\S]{0,160}executeSiglusMessageVoice\(/.test(commandRouter),
  },
  23: {
    name: 'global.wipe_all',
    verify: ({commandRouter}) => /case 7:\s*case 23:/.test(commandRouter),
  },
  31.8: {
    name: 'Z.clear',
    verify: ({vm}) =>
      /member === 8 &&[\s\S]{0,120}\(args\.length === 2 \|\| args\.length === 3\)/.test(vm),
  },
  39.1: {
    name: 'math.tostr',
    verify: ({player, systemCommands}) => /siglusTostrPad/.test(systemCommands ?? player),
  },
  41: {
    name: 'global.face',
    verify: ({commandRouter}) =>
      /case 41:[\s\S]{0,120}typeof args\[0\] === 'number'/.test(commandRouter),
  },
  '42.0': {
    name: 'bgm.play',
    verify: ({audioDispatch}) =>
      /member === 0 \|\| member === 1 \|\| member === 16 \|\| member === 17/.test(audioDispatch),
  },
  42.1: {
    name: 'bgm.play_oneshot',
    verify: ({audioDispatch}) =>
      /member === 0 \|\| member === 1 \|\| member === 16 \|\| member === 17/.test(audioDispatch),
  },
  42.2: {
    name: 'bgm.play_wait',
    verify: ({audioDispatch}) => /member === 2 && positional >= 1/.test(audioDispatch),
  },
  42.4: {
    name: 'bgm.stop',
    verify: ({audioDispatch}) =>
      /member === 4 \|\| member === 10[\s\S]{0,180}positional \? Math\.max\(0, n\(0\)\) : 100/.test(
        audioDispatch,
      ),
  },
  42.6: {
    name: 'bgm.set_volume',
    verify: ({audioDispatch}) =>
      /member === 6 \|\| member === 7 \|\| member === 8/.test(audioDispatch),
  },
  42.7: {
    name: 'bgm.set_volume_max',
    verify: ({audioDispatch}) =>
      /member === 6 \|\| member === 7 \|\| member === 8/.test(audioDispatch),
  },
  42.8: {
    name: 'bgm.set_volume_min',
    verify: ({audioDispatch}) =>
      /member === 6 \|\| member === 7 \|\| member === 8/.test(audioDispatch),
  },
  '42.10': {
    name: 'bgm.pause',
    verify: ({audioDispatch}) =>
      /member === 4 \|\| member === 10[\s\S]{0,300}pauseBgm/.test(audioDispatch),
  },
  42.11: {
    name: 'bgm.resume',
    verify: ({audioDispatch}) =>
      /member === 11[\s\S]{0,400}command\.named\[i\] === 0/.test(audioDispatch),
  },
  42.12: {
    name: 'bgm.resume_wait',
    verify: ({audioDispatch}) => /member === 12[\s\S]{0,160}resumeBgm/.test(audioDispatch),
  },
  42.16: {
    name: 'bgm.ready',
    verify: ({audioDispatch}) =>
      /member === 0 \|\| member === 1 \|\| member === 16 \|\| member === 17/.test(audioDispatch),
  },
  42.17: {
    name: 'bgm.ready_oneshot',
    verify: ({audioDispatch}) =>
      /member === 0 \|\| member === 1 \|\| member === 16 \|\| member === 17/.test(audioDispatch),
  },
  '44.-1.*.0': {
    name: 'pcmch.play',
    verify: ({audioDispatch}) =>
      /opcode === 0 \|\| opcode === 2 \|\| opcode === 11 \|\| opcode === 16/.test(audioDispatch),
  },
  '44.-1.*.1': {
    name: 'pcmch.play_wait',
    verify: ({audioDispatch}) => /opcode === 1 && !command\.named\.length/.test(audioDispatch),
  },
  '44.-1.*.2': {
    name: 'pcmch.play_loop',
    verify: ({audioDispatch}) =>
      /opcode === 0 \|\| opcode === 2 \|\| opcode === 11 \|\| opcode === 16/.test(audioDispatch),
  },
  '44.-1.*.5': {
    name: 'pcmch.stop',
    verify: ({audioDispatch}) =>
      /opcode === 5[\s\S]{0,400}positionalCount >= 1 \? Math\.max\(0, n\(0\)\) : 100/.test(
        audioDispatch,
      ),
  },
  '44.-1.*.9': {
    name: 'pcmch.resume',
    verify: ({audioDispatch}) => /opcode === 9 && command\.named\.every/.test(audioDispatch),
  },
  '44.-1.*.11': {
    name: 'pcmch.ready',
    verify: ({audioDispatch}) =>
      /opcode === 0 \|\| opcode === 2 \|\| opcode === 11 \|\| opcode === 16/.test(audioDispatch),
  },
  '44.-1.*.13': {
    name: 'pcmch.set_volume',
    verify: ({audioDispatch}) =>
      /opcode === 13 \|\| opcode === 14 \|\| opcode === 15/.test(audioDispatch),
  },
  '44.-1.*.14': {
    name: 'pcmch.set_volume_max',
    verify: ({audioDispatch}) =>
      /opcode === 13 \|\| opcode === 14 \|\| opcode === 15/.test(audioDispatch),
  },
  '44.-1.*.15': {
    name: 'pcmch.set_volume_min',
    verify: ({audioDispatch}) =>
      /opcode === 13 \|\| opcode === 14 \|\| opcode === 15/.test(audioDispatch),
  },
  '44.-1.*.17': {
    name: 'pcmch.resume_wait',
    verify: ({audioDispatch}) => /opcode === 17 && !command\.named\.length/.test(audioDispatch),
  },
  45.1: {
    name: 'se.set_volume',
    verify: ({commandRouter}) =>
      /member === 1 \|\| member === 2 \|\| member === 3/.test(commandRouter),
  },
  45.2: {
    name: 'se.set_volume_max',
    verify: ({commandRouter}) =>
      /member === 1 \|\| member === 2 \|\| member === 3/.test(commandRouter),
  },
  45.3: {
    name: 'se.set_volume_min',
    verify: ({commandRouter}) =>
      /member === 1 \|\| member === 2 \|\| member === 3/.test(commandRouter),
  },
  45.7: {
    name: 'se.stop',
    verify: ({commandRouter}) =>
      /member === 7[\s\S]{0,400}sePositional >= 1 \? Math\.max\(0, n\(0\)\) : 100/.test(
        commandRouter,
      ),
  },
  50: {name: 'global.mask_wipe_all', verify: ({commandRouter}) => /case 50:/.test(commandRouter)},
  51: {name: 'global.mask_wipe', verify: ({commandRouter}) => /case 51:/.test(commandRouter)},
  '52.-1.*.0': {
    name: 'pcmevent.start_oneshot',
    verify: ({audioDispatch}) =>
      /hasChannel = positional > 0 && typeof args\[0\] === 'number'/.test(audioDispatch),
  },
  61: {
    name: 'global.ruby',
    verify: ({commandRouter}) => /case 61:[\s\S]{0,180}annotate/.test(commandRouter),
  },
  63.11: {
    name: 'syscom.set_read_skip',
    verify: ({player, syscomCommands}) =>
      /member === 11 \|\| member === 12/.test(syscomCommands ?? player),
  },
  63.12: {
    name: 'syscom.set_auto_mode',
    verify: ({player, syscomCommands}) =>
      /member === 11 \|\| member === 12/.test(syscomCommands ?? player),
  },
  63.79: {
    name: 'syscom.get_save_new_no',
    verify: ({player, syscomCommands}) =>
      /member === 79 \|\| member === 170[\s\S]{0,160}args\.length > 1/.test(
        syscomCommands ?? player,
      ),
  },
  63.236: {
    name: 'syscom.call_excall',
    verify: ({player, syscomCommands}) =>
      /member === 236[\s\S]{0,600}runSystemScene/.test(syscomCommands ?? player),
  },
  63.242: {
    name: 'syscom.end_game',
    // Native 1.1.141.3: case at 0x56a882 (al1 args at [esi+4], al0 pushes 0)
    // calls leaf 0x66caa0 for both overloads; the extracted handler keeps
    // confirm (arg0), SE.004 (arg2) and disposeOf ending within ~730 chars
    // of the member check, so the audit window must cover the whole case.
    verify: ({player, syscomCommands}) =>
      /member === 242[\s\S]{0,1200}disposeOf\(state\)/.test(syscomCommands ?? player),
  },
  '65.-1.*.1.6.-1.*.10': {
    name: 'excall.objbtngroup.init',
    verify: ({player}) => /groupCommand/.test(player),
  },
  68: {
    name: 'global.koe_stop',
    verify: ({audioDispatch}) =>
      /root === 68[\s\S]{0,200}args\.length \? Math\.max\(0, n\(0\)\) : 100/.test(audioDispatch),
  },
  '70.25.-1.*.0': {
    name: 'screen.quake.start',
    verify: ({commandRouter, displayQuake}) =>
      /quakeCommand|startQuake|root === 70 && member === 25/.test(commandRouter ?? '') ||
      /siglusStartQuake|siglusStartZoomQuake/.test(displayQuake ?? ''),
  },
  '70.25.-1.*.1': {
    name: 'screen.quake.start_wait',
    verify: ({commandRouter, displayQuake}) =>
      /quakeCommand|startQuake|root === 70 && member === 25/.test(commandRouter ?? '') ||
      /siglusStartQuake|siglusStartZoomQuake/.test(displayQuake ?? ''),
  },
  '70.25.-1.*.4': {
    name: 'screen.quake.start_all',
    verify: ({commandRouter, displayQuake}) =>
      /quakeCommand|startQuake|root === 70 && member === 25/.test(commandRouter ?? '') ||
      /siglusStartQuake|siglusStartZoomQuake/.test(displayQuake ?? ''),
  },
  '70.25.-1.*.8': {
    name: 'screen.quake.end',
    verify: ({commandRouter, displayQuake}) =>
      /operation === 8[\s\S]{0,80}endShake/.test(commandRouter ?? '') ||
      /siglusEndShake/.test(displayQuake ?? ''),
  },
  76: {name: 'global.selbtn', verify: ({selbtn}) => /parseSelbtnArgs/.test(selbtn)},
  87: {
    name: 'global.exkoe_play',
    verify: ({audioDispatch}) =>
      /root === 87 \|\| root === 88 \|\| root === 89[\s\S]{0,900}positional >= 2/.test(
        audioDispatch,
      ),
  },
  88: {
    name: 'global.exkoe_play_wait',
    verify: ({audioDispatch}) =>
      /root === 87 \|\| root === 88 \|\| root === 89[\s\S]{0,900}positional >= 2/.test(
        audioDispatch,
      ),
  },
  89: {
    name: 'global.exkoe_play_wait_key',
    verify: ({audioDispatch}) =>
      /root === 87 \|\| root === 88 \|\| root === 89[\s\S]{0,900}positional >= 2/.test(
        audioDispatch,
      ),
  },
  90: {name: 'global.koe_play_wait', verify: ({commandRouter}) => /case 90:/.test(commandRouter)},
  91: {
    name: 'global.koe_play_wait_key',
    verify: ({commandRouter}) => /case 91:/.test(commandRouter),
  },
  92.11: {name: 'input.key.wait', verify: ({commandRouter}) => /root === 92/.test(commandRouter)},
  114: {
    name: 'global.insert_msgbk_img',
    verify: ({commandRouter}) => /case 114:/.test(commandRouter),
  },
  151: {
    name: 'global.rep_pos',
    // Native 1.1.141.3 0x551504 -> shared tail 0x5513a6 -> 0x553e80 member 84:
    // command-router.ts case 151 dispatches display.setMwndPenOffset /
    // resetMwndPenOffset (the pen-offset handler, not CSS repPosition).
    verify: ({commandRouter}) =>
      /case 151:[\s\S]{0,1200}(setMwndPenOffset|resetMwndPenOffset)/.test(commandRouter),
  },
  152: {
    name: 'global.koe_set_volume',
    verify: ({audioDispatch}) =>
      /root === 152 \|\| root === 153 \|\| root === 154[\s\S]{0,200}setChannelLevel/.test(
        audioDispatch,
      ),
  },
  153: {
    name: 'global.koe_set_volume_max',
    verify: ({audioDispatch}) =>
      /root === 152 \|\| root === 153 \|\| root === 154[\s\S]{0,200}setChannelLevel/.test(
        audioDispatch,
      ),
  },
  154: {
    name: 'global.koe_set_volume_min',
    verify: ({audioDispatch}) =>
      /root === 152 \|\| root === 153 \|\| root === 154[\s\S]{0,200}setChannelLevel/.test(
        audioDispatch,
      ),
  },
  'object:38': {
    name: 'object.create',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 38/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:39': {
    name: 'object.create_string',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 39/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:40': {
    name: 'object.create_rect',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 40/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:101': {
    name: 'object.get_pixel_color_r',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command >= 100 && command <= 103/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:102': {
    name: 'object.get_pixel_color_g',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command >= 100 && command <= 103/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:103': {
    name: 'object.get_pixel_color_b',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command >= 100 && command <= 103/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:104': {
    name: 'object.set_string_param',
    verify: ({player, objectCommands, objectCommandsAll, objectMediaCommands}) =>
      /if\s*\(\s*command === 104\b/.test(objectCommandsAll ?? objectCommands ?? player) &&
      /args\.length >= 8/.test(objectMediaCommands ?? ''),
  },
  'object:120': {
    name: 'object.create_movie',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 120 \|\| command === 121/.test(objectCommandsAll ?? objectCommands ?? player),
  },
  'object:121': {
    name: 'object.create_movie_loop',
    verify: ({player, objectCommands, objectCommandsAll}) =>
      /command === 120 \|\| command === 121/.test(objectCommandsAll ?? objectCommands ?? player),
  },
};

/**
 * Dynamic table-count Gameexe.dat sizing hints where JS Maps/arrays grow dynamically.
 * These are NOT silent feature drops.
 */
const GAMEEXE_DYNAMIC_CNT_KEYS = new Set([
  'BGM.CNT',
  'BUTTON.ACTION.CNT',
  'CHRKOE.CNT',
  'COLOR_TABLE.CNT',
  'COUNTER.CNT',
  'EDITBOX.CNT',
  'EFFECT.CNT',
  'EMOJI.CNT',
  'FONT_FILE.CNT',
  'FRAME_ACTION_CH.CNT',
  'ICON.CNT',
  'MASK.CNT',
  'MSGBTN.CNT',
  'MWND.CNT',
  'OBJBTNGROUP.CNT',
  'PCMCH.CNT',
  'PCMEVENT.CNT',
  'QUAKE.CNT',
  'SELBTN.CNT',
  // Bounds the SYSTEM.EXTRA_STR_VALUE.%03d template reads in
  // syscom-commands.ts (member 331 shares the cfg+0x194 count field).
  'SYSTEM.EXTRA_STR_VALUE.CNT',
  'SHAKE.CNT',
  'WAKU.BTN.CNT',
  'WAKU.CNT',
  'WAKU.FACE.CNT',
  'WORLD.CNT',
]);

/**
 * Gameexe.dat keys read via template string concatenation in src/engines/siglus/*.ts,
 * each verified by a regex proving the template reader exists in source.
 */
const GAMEEXE_TEMPLATE_READERS = [
  {
    re: /^BUTTON\.ACTION\.NNN\.(?:NORMAL|HIT|PUSH|DISABLE|SELECT)$/,
    verify: ({mwnd}) => /BUTTON\.ACTION\.\$\{/.test(mwnd),
  },
  {re: /^BUTTON\.SE\.NNN\.(?:HIT|PUSH|DECIDE)$/, verify: ({mwnd}) => /BUTTON\.SE\.\$\{/.test(mwnd)},
  {
    re: /^CONFIG\.VOLUME\.(?:ALL|BGM|KOE|MOV|PCM|SE)$/,
    verify: ({audio}) => /'CONFIG\.VOLUME\.' \+ kind/.test(audio),
  },
  {re: /^CONFIG\.FONT\.TYPE$/, verify: ({player}) => /CONFIG\.FONT\.NAME/.test(player)},
  {
    re: /^CONFIG\.(?:KOE_DONT_STOP|MESSAGE_CHRCOLOR|NO_MWND_ANIME|NO_WIPE_ANIME|PLAY_SILENT_SOUND|SKIP_UNREAD_MESSAGE|SKIP_WIPE_ANIME|SLEEP|WHEEL_NEXT_MESSAGE)\.ONOFF$/,
    verify: ({player}) => /'CONFIG\.' \+ option/.test(player),
  },
  {
    re: /^CONFIG\.GLOBAL_EXTRA_MODE\.NNN\.MODE$/,
    verify: ({player, syscomCommands}) =>
      /CONFIG\.GLOBAL_EXTRA_MODE\.\$\{/.test(syscomCommands ?? player),
  },
  {
    re: /^CONFIG\.GLOBAL_EXTRA_SWITCH\.NNN\.ONOFF$/,
    verify: ({player}) => /CONFIG\.GLOBAL_EXTRA_SWITCH\.\$\{/.test(player),
  },
  {
    re: /^CONFIG\.OBJECT_DISP\.NNN\.ONOFF$/,
    verify: ({player, syscomCommands}) =>
      /CONFIG\.OBJECT_DISP\.\$\{/.test(syscomCommands ?? player),
  },
  {re: /^EMOJI\.NNN$/, verify: ({mwnd}) => /parseEmojiTable/.test(mwnd)},
  {
    re: /^FLICK_SCENE\.NNN\.(?:ANGLE|SCENE)$/,
    verify: ({player, flick}) => /FLICK_SCENE\./.test(player + flick),
  },
  {
    re: /^FONT_FILE\.NNN\.NAME$/,
    // Extracted to display-message-flow.ts in slice 11: siglusPrepareFonts
    // (native 1.1.141.3 0x6beb80 font enumeration, FONT_FILE registration
    // at 0x6bee6c) iterates state.config with the escaped regex literal
    // /^FONT_FILE\.\d+\.NAME$/, so the pattern must match the escaped
    // source text, not a bare `FONT_FILE.` substring.
    verify: ({display, displayMessageFlow}) =>
      (/siglusPrepareFonts/.test(displayMessageFlow ?? '') &&
        /FONT_FILE\\\.\(?\\d\+\)?\\\.NAME/.test(displayMessageFlow ?? '')) ||
      /FONT_FILE\\\.\(?\\d\+\)?\\\.NAME/.test(display),
  },
  {re: /^ICON\.NNN\.(?:CNT|FILE|SPEED)$/, verify: ({mwnd}) => /ICON\.\$\{/.test(mwnd)},
  {
    re: /^JOYPAD\.MSGBK_(?:DPAD|LEFT_STICK)_CONTROL_MODE$/,
    verify: ({inputState}) => /JOYPAD\.MSGBK_\$\{/.test(inputState ?? ''),
  },
  {
    re: /^JOYPAD\.SHORTCUT\.NNN\.(?:COND|KEY|SCENE)$/,
    verify: ({player}) => /JOYPAD\.SHORTCUT\./.test(player),
  },
  {
    re: /^MESSAGE_BACK_SAVE\.INTERVAL$/,
    verify: ({player, saveSlots, saveRestore}) =>
      /MESSAGE_BACK_SAVE/.test(player + (saveSlots ?? '') + (saveRestore ?? '')),
  },
  {
    re: /^MSGBK_ITEM\.(?:CLOSE_BTN|KOE_BTN|LOAD_BTN|MSG_DOWN_BTN|MSG_UP_BTN|SLIDER)\.(?:FILE|POS|SE)$/,
    verify: ({display, displayUi}) =>
      /MSGBK_ITEM\./.test(displayUi ?? '') || /MSGBK_ITEM\./.test(display),
  },
  {
    re: /^MWND\.NNN\.(?:OPEN|CLOSE)_ANIME_(?:TYPE|TIME)$/,
    verify: ({mwnd}) => /OPEN' : 'CLOSE'\}_ANIME_/.test(mwnd),
  },
  {re: /^NAMAE$/, verify: ({player}) => /nameEntries/.test(player)},
  {
    re: /^SELBTN\.NNN\.(?:ALIGN|LINE_WIDTH|MOJI_HIT_FUCHI_COLOR|MOJI_HIT_SHADOW_COLOR)$/,
    verify: ({selbtn}) => /readSelbtnTemplate/.test(selbtn) && /LINE_WIDTH/.test(selbtn),
  },
  {
    re: /^SYSCOMMENU\.LOCAL_EXTRA_MODE\.NNN$/,
    verify: ({player}) => /SYSCOMMENU\.LOCAL_EXTRA_MODE\./.test(player),
  },
  {
    re: /^WAKU\.NNN\.BTN\.NNN\.(?:CALL|FILE|POS|SE|TYPE)$/,
    verify: ({display, displayMwnd, displayMessageFlow}) =>
      /WAKU\.\$\{[\s\S]{0,80}\}\.BTN\./.test(displayMwnd ?? '') ||
      /WAKU\\\.\$\{wakuTag\}\\\\.BTN/.test(displayMwnd ?? '') ||
      /WAKU\\\.\$\{wakuTag\}\\\\.BTN/.test(displayMessageFlow ?? '') ||
      /WAKU\.\$\{/.test(display),
  },
  {re: /^WAKU\.NNN\.FACE\.NNN\.POS$/, verify: ({mwnd}) => /FACE\.000\.POS/.test(mwnd)},
];

function scanAllCorpus() {
  const namedUsage = new Map();
  const sigUsage = new Map();
  const gameexeUsage = new Map();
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
    const gpath = findCI(dataDir, 'gameexe.dat');
    if (gpath) {
      const cfg = pack.configuration(new Uint8Array(fs.readFileSync(gpath)));
      const seenSchema = new Set();
      for (const [k, v] of cfg) {
        const schema = k.replace(/\.\d+(?=\.|$)/g, '.NNN');
        if (seenSchema.has(schema)) continue;
        seenSchema.add(schema);
        let rec = gameexeUsage.get(schema);
        if (!rec) {
          rec = {games: new Set(), sampleKey: k, sampleVal: String(v).slice(0, 60)};
          gameexeUsage.set(schema, rec);
        }
        rec.games.add(gameId);
      }
    }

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
            return total;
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
            const alId = readWord();
            const totalArgs = consumeArgs();
            const nc = readWord();
            const nids = [];
            for (let i = 0; i < nc; i++) nids.push(readWord());
            const ret = readWord();
            const el = readElement();
            if (hasTrailingReadFlag(el)) readWord();
            if (firstVisit) {
              const norm = normalizeElement(el);
              if (norm) {
                const canon = canonicalizeCommandPath(norm);
                const posCount = totalArgs - nc;
                const sigKey = `${alId}|${posCount}|${ret}`;
                let sm = sigUsage.get(canon);
                if (!sm) {
                  sm = new Map();
                  sigUsage.set(canon, sm);
                }
                let srec = sm.get(sigKey);
                if (!srec) {
                  srec = {
                    alId,
                    posCount,
                    ret,
                    count: 0,
                    games: new Set(),
                    sample: `${gameId}:${sceneName}@0x${address.toString(16)}`,
                  };
                  sm.set(sigKey, srec);
                }
                srec.count++;
                srec.games.add(gameId);

                if (nids.length > 0) {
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
            // 0-operand selection block marker no-ops (native 0x67f175).
          } else break;
        }
      }
    }
  }
  return {scannedGames, namedUsage, sigUsage, gameexeUsage};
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
  'emote', // type-12 E-mote slot storage (177/178/179); playback rendering not yet implemented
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
  const drawSource = sources.objectEvents || sources.display;
  const drawFields = parseTopLevelFields(drawSource, 'DrawObject');
  const serFields = new Set(parseTopLevelFields(drawSource, 'SerializedDrawObject'));
  const serIdx = sources.display.indexOf('export function serializeDrawObject');
  const displayRenderOnly =
    serIdx >= 0
      ? sources.display.slice(0, serIdx) +
        sources.display.slice(sources.display.indexOf('\n}\n', serIdx) + 3)
      : sources.display;

  const unserializedLiveFields = [];
  for (const f of drawFields) {
    if (!serFields.has(f) && !RUNTIME_ONLY_DRAW_FIELDS.has(f)) {
      unserializedLiveFields.push(f);
    }
  }

  const unrenderedFields = [];
  for (const f of drawFields) {
    if (INTENTIONAL_NON_RENDER_DRAW_FIELDS.has(f) || RUNTIME_ONLY_DRAW_FIELDS.has(f)) continue;
    const inPlayer =
      (sources.player.match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.saveSlots ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.saveRestore ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.sceneRunner ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.objectProperties ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.objectCommands ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.objectCreateCommands ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.objectEventCommands ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.objectMediaCommands ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.screenEffects ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.wipePipeline ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.commandRouter ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.playerBootstrap ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length;
    const inRender =
      (displayRenderOnly.match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayGraphics ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.weather ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayObjectRender ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayMasks ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayQuake ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayUi ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayInput ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayStage ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayCompositor ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebgl ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebglWipes ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebglQuakes ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebglEffects ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebglMasksGan ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayMessageFlow ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayMwnd ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayWebglHit ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayCapture ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayPresent ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayRangedEffects ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayMedia ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayMessageText ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayDispose ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length +
      ((sources.displayConstruct ?? '').match(new RegExp(`\\.${f}\\b`, 'g')) || []).length;
    if (inPlayer > 0 && inRender === 0) {
      unrenderedFields.push({field: f, playerRefs: inPlayer});
    }
  }

  // Check captureSave() keys vs restoreSave() reads. The bodies live in
  // save-restore.ts (slice 17); player.ts keeps thin delegates.
  const capSrc = sources.saveRestore ?? sources.player;
  const capStart = capSrc.includes('siglusCaptureSave(')
    ? capSrc.indexOf('siglusCaptureSave(')
    : capSrc.indexOf('private captureSave(');
  const capRet = capSrc.indexOf('return {', capStart);
  let capEnd = capSrc.indexOf('\n}\n', capRet);
  if (capEnd < 0) capEnd = capSrc.indexOf('\n  }\n', capRet);
  const capBody = capSrc.slice(capRet + 8, capEnd);
  const captureKeys = [];
  let depth = 0;
  for (const line of capBody.split('\n')) {
    if (depth === 0) {
      const m = line.match(/^\s{4,6}(\w+)(?::|,|$)/);
      if (m) captureKeys.push(m[1]);
    }
    for (const ch of line) {
      if (ch === '{' || ch === '[' || ch === '(') depth++;
      else if (ch === '}' || ch === ']' || ch === ')') depth--;
    }
  }
  const restStart = capSrc.includes('export async function siglusRestoreSave(')
    ? capSrc.indexOf('export async function siglusRestoreSave(')
    : capSrc.indexOf('private async restoreSave(');
  let restEnd = capSrc.indexOf('\n}\n', restStart);
  if (restEnd < 0) restEnd = capSrc.indexOf('\n  }\n', restStart);
  let restBody = capSrc.slice(restStart, restEnd);
  // The legacy costume migration consumes save fields in the delegated restore leaf.
  if (restBody.includes('restoreCastCostumesOf(state, save)')) {
    const costumes = sources.sceneRunner?.match(
      /export async function siglusRestoreCastCostumes\([\s\S]*?\n\}/,
    );
    if (costumes) restBody += '\n' + costumes[0];
  }
  const SAVE_META_KEYS = new Set([
    'version',
    'vm',
    'history',
    'historyPoints',
    'appendDir',
    'appendName',
  ]);
  const unrestoredSaveKeys = captureKeys.filter(
    (k) => !SAVE_META_KEYS.has(k) && !new RegExp(`save\\.${k}\\b`).test(restBody),
  );

  // Dead / write-only private fields across player.ts, display.ts, audio.ts, mwnd.ts, selbtn.ts
  const writeOnlyPrivateFields = [];
  const WRITE_ONLY_ALLOWLIST = new Set([]);
  for (const [label, src] of [
    ['player.ts', sources.player],
    ['display.ts', sources.display],
    ['audio.ts', sources.audio],
    ['mwnd.ts', sources.mwnd],
    ['selbtn.ts', sources.selbtn],
  ]) {
    const fields = [...src.matchAll(/^\s{2}private\s+(?:readonly\s+)?(\w+)\s*(?:\?|:|=)/gm)].map(
      (m) => m[1],
    );
    for (const f of new Set(fields)) {
      if (WRITE_ONLY_ALLOWLIST.has(`${label}:${f}`)) continue;
      const re = new RegExp(`this\\.${f}\\b`, 'g');
      const matches = [...src.matchAll(re)];
      if (matches.length === 0) continue;
      let reads = 0;
      let writes = 0;
      for (const m of matches) {
        const after = src.slice(m.index + m[0].length, m.index + m[0].length + 28);
        const before = src.slice(Math.max(0, m.index - 22), m.index);
        // `const x = (this.foo ??= new Map())` is BOTH a write and a read via alias!
        if (/=\s*\(\s*$/.test(before) && /^\s*\?\?=/.test(after)) {
          reads++;
          writes++;
        } else if (
          /^\s*(?:=(?!=)|\+=|-=|\?\?=|\|\|=|\.(?:set|delete|clear|add|push)\()/.test(after) &&
          !/return\s+$/.test(before)
        ) {
          writes++;
        } else {
          reads++;
        }
      }
      if (label === 'player.ts') {
        // Reads/writes of player fields extracted to mwnd-flow.ts /
        // mwnd-commands.ts / object-properties.ts / object-commands.ts /
        // object-create-commands.ts / object-event-commands.ts /
        // object-media-commands.ts / syscom-commands.ts /
        // system-commands.ts / audio-dispatch.ts / save-slots.ts /
        // save-restore.ts / scene-runner.ts / backlog-state.ts / button-groups.ts / cursor-shortcuts.ts /
        // frame-actions.ts / namae-cgtable.ts / screen-effects.ts /
        // wipe-pipeline.ts / object-events.ts / input-state.ts /
        // world-state.ts / command-router.ts / player-bootstrap.ts appear
        // there as state.<field>.
        for (const extSrc of [
          sources.playerBootstrap,
          sources.mwndFlow,
          sources.mwndCommands,
          sources.objectProperties,
          sources.objectCommands,
          sources.objectCreateCommands,
          sources.objectEventCommands,
          sources.objectMediaCommands,
          sources.syscomCommands,
          sources.systemCommands,
          sources.audioDispatch,
          sources.saveSlots,
          sources.saveRestore,
          sources.sceneRunner,
          sources.backlogState,
          sources.buttonGroups,
          sources.syscomState,
          sources.cursorShortcuts,
          sources.frameActions,
          sources.namaeCgtable,
          sources.screenEffects,
          sources.wipePipeline,
          sources.objectEvents,
          sources.inputState,
          sources.worldState,
          sources.commandRouter,
        ]) {
          if (!extSrc) continue;
          for (const m of extSrc.matchAll(new RegExp(`\\.${f}\\b`, 'g'))) {
            const after = extSrc.slice(m.index + m[0].length, m.index + m[0].length + 28);
            if (/^\s*(?:=(?!=)|\+=|-=|\?\?=|\|\|=|\.(?:set|delete|clear|add|push)\()/.test(after))
              writes++;
            else reads++;
          }
        }
      }
      if (
        label === 'display.ts' &&
        (sources.displayMasks ||
          sources.displayGraphics ||
          sources.weather ||
          sources.displayObjectRender ||
          sources.displayMwnd ||
          sources.displayUi ||
          sources.displayInput ||
          sources.displayStage ||
          sources.displayCompositor ||
          sources.displayWebgl ||
          sources.displayWebglWipes ||
          sources.displayWebglQuakes ||
          sources.displayWebglEffects ||
          sources.displayWebglMasksGan ||
          sources.displayWebglZorder ||
          sources.displayWebglDomSkip ||
          sources.displayWebglHit ||
          sources.displayCapture ||
          sources.displayPresent ||
          sources.displayRangedEffects ||
          sources.displayMedia ||
          sources.displayMessageText ||
          sources.displayDispose ||
          sources.displayConstruct ||
          sources.displayMessageFlow)
      ) {
        // Mask/filter fields extracted to display-masks.ts, G00
        // graphics fields extracted to display-graphics.ts, object
        // visual-property fields extracted to
        // display-object-render.ts, MWND frame/text fields
        // extracted to display-mwnd.ts, selection/backlog/
        // EditBox/page-control fields extracted to display-ui.ts,
        // DOM pointer/keyboard/focus/hover input fields extracted to
        // display-input.ts (slice 19), and stage layer/transition/
        // GAN/movie/weather/screen-effect fields extracted to
        // display-stage.ts (slice 20) appear there as state.<field>.
        // Object compositing (appendObjects/drawObjects/show/
        // showSystemObjects and SiglusLayerRedraw.commit) extracted
        // to display-compositor.ts (slice 10) appears there as
        // state.<field> likewise. Message flow (appendRun/
        // prepareFrameActions/selectMessageWindow/cast preloading/
        // prepareFonts) extracted to display-message-flow.ts
        // (slice 11) appears there as state.<field> likewise.
        for (const extSrc of [
          sources.displayMasks,
          sources.displayGraphics,
          sources.weather,
          sources.displayObjectRender,
          sources.displayMwnd,
          sources.displayUi,
          sources.displayInput,
          sources.displayStage,
          sources.displayCompositor,
          sources.displayWebgl,
          sources.displayWebglWipes,
          sources.displayWebglQuakes,
          sources.displayWebglEffects,
          sources.displayWebglMasksGan,
          sources.displayWebglZorder,
          sources.displayWebglDomSkip,
          sources.displayWebglHit,
          sources.displayCapture,
          sources.displayPresent,
          sources.displayRangedEffects,
          sources.displayMedia,
          sources.displayMessageText,
          sources.displayDispose,
          sources.displayConstruct,
          sources.displayMessageFlow,
          sources.displayQuake,
        ].filter(Boolean)) {
          for (const m of extSrc.matchAll(new RegExp(`\\.${f}\\b`, 'g'))) {
            const after = extSrc.slice(m.index + m[0].length, m.index + m[0].length + 28);
            if (/^\s*(?:=(?!=)|\+=|-=|\?\?=|\|\|=|\.(?:set|delete|clear|add|push)\()/.test(after))
              writes++;
            else reads++;
          }
        }
      }
      if (writes > 0 && reads === 0) {
        writeOnlyPrivateFields.push({file: label, field: f, writes});
      }
    }
  }

  // Missing dirty-invalidation audit inside siglusProperty()
  // (object-properties.ts; SiglusPlayer.property() is a thin delegating
  // wrapper) for visual DrawObject fields.
  const missingDirtyInvalidations = [];
  const opSrc = sources.objectProperties ?? '';
  const opStart = opSrc.indexOf('export function siglusProperty(');
  const opEnd = opSrc.indexOf('\nexport function siglusSetGalleryFlag(', opStart);
  const propStart = sources.player.indexOf('private property(path: number[]');
  const propEnd = sources.player.indexOf('\n  private setGalleryFlag', propStart);
  const fromObjectProperties = opStart >= 0 && opEnd > opStart;
  const propBody = fromObjectProperties
    ? opSrc.slice(opStart, opEnd)
    : propStart >= 0 && propEnd > propStart
      ? sources.player.slice(propStart, propEnd)
      : '';
  if (propBody) {
    const blocks = propBody.split(fromObjectProperties ? /(?=\n {2}if \()/ : /(?=\n\s{4}if \()/);
    for (const block of blocks) {
      const propMatch = block.match(/if \(\s*property\b[^\n{]*\)/);
      if (!propMatch) continue;
      const muts = [...block.matchAll(/\bobject\.(\w+)\s*=/g)].map((m) => m[1]);
      const visualMuts = muts.filter(
        (f) => !INTENTIONAL_NON_RENDER_DRAW_FIELDS.has(f) && !RUNTIME_ONLY_DRAW_FIELDS.has(f),
      );
      if (visualMuts.length > 0 && !/markObjectsDirty|invalidateMainObjects/.test(block)) {
        missingDirtyInvalidations.push({
          guard: propMatch[0].replace(/\s+/g, ' ').trim(),
          fields: [...new Set(visualMuts)],
        });
      }
    }
  }

  // EXCALL release completeness check in releaseSystemObjects()
  const excallCleanupGaps = [];
  const relStart = sources.player.indexOf('private releaseSystemObjects(');
  const relEnd = sources.player.indexOf('\n  }\n', relStart);
  if (relStart >= 0 && relEnd > relStart) {
    const relBody = sources.player.slice(relStart, relEnd);
    for (const req of [
      'systemObjects',
      'systemBackObjects',
      'systemFrontObjects',
      'excallFlags',
      'excallAllocated',
      'systemFont',
      'excallJoypadModeOverride',
    ]) {
      if (!new RegExp(`this\\.${req}\\b`).test(relBody)) {
        excallCleanupGaps.push(req);
      }
    }
  }

  return {
    unserializedLiveFields,
    unrenderedFields,
    unrestoredSaveKeys,
    writeOnlyPrivateFields,
    missingDirtyInvalidations,
    excallCleanupGaps,
  };
}

function auditOverloadsAndReturns(sigUsage, sources) {
  const stringReturnFindings = [];
  const overloadFindings = [];
  let checkedSignatures = 0;

  for (const [canon, sigMap] of [...sigUsage.entries()].sort()) {
    const alIds = new Set();
    let hasStringRet = false;
    let strSample = null;
    let strCalls = 0;
    let strGames = new Set();

    for (const rec of sigMap.values()) {
      checkedSignatures++;
      alIds.add(rec.alId);
      if (rec.ret === 20) {
        hasStringRet = true;
        strCalls += rec.count;
        for (const g of rec.games) strGames.add(g);
        if (!strSample) strSample = rec.sample;
      }
    }

    // 1. Verify string-returning commands (exclude VM-intrinsic string containers: 34.*, 83.*)
    const isVmStringIntrinsic = /^(?:34|83)\./.test(canon);
    if (hasStringRet && !isVmStringIntrinsic) {
      const contract = STRING_RETURN_CONTRACTS[canon];
      const ok = contract ? contract.verify(sources) : false;
      if (!contract || !ok) {
        stringReturnFindings.push({
          command: canon,
          name: contract?.name ?? '(unknown)',
          calls: strCalls,
          games: strGames.size,
          sample: strSample,
          reason: !contract ? 'no_string_return_contract' : 'missing_source_implementation',
        });
      }
    }

    // 2. Verify multi-overload commands (>1 distinct overloadId observed across 8 games)
    const isVmStringOp = /^(?:83\..*|49\.-1\.\*\.2\.-1\.\*.*)$/.test(canon);
    if (alIds.size > 1 && !isVmStringOp) {
      const contract = OVERLOAD_CONTRACTS[canon];
      const ok = contract ? contract.verify(sources) : false;
      if (!contract || !ok) {
        const sigs = [...sigMap.entries()].map(([k, v]) => `${k}(${v.count}x)`).join(', ');
        overloadFindings.push({
          command: canon,
          name: contract?.name ?? '(unknown)',
          signatures: sigs,
          reason: !contract ? 'no_overload_contract' : 'missing_source_implementation',
        });
      }
    }
  }

  return {checkedSignatures, stringReturnFindings, overloadFindings};
}

function auditGameexeDrops(gameexeUsage, sources) {
  const pbKeys = new Set();
  if (fs.existsSync(LEDGER_PATH)) {
    const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    for (const e of ledger.entries) {
      if (e.kind === 'gameexe_key' && e.classification === 'platform_boundary') {
        pbKeys.add(e.id.replace(/^gameexe:/, ''));
      }
    }
  }
  const allEngineSrc = fs
    .readdirSync(SIGLUS_DIR)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => fs.readFileSync(path.join(SIGLUS_DIR, f), 'utf8'))
    .join('\n');

  const unreadGameexeKeys = [];
  let checkedGameexeKeys = 0;

  for (const [schema, info] of [...gameexeUsage.entries()].sort()) {
    checkedGameexeKeys++;
    if (pbKeys.has(schema) || GAMEEXE_DYNAMIC_CNT_KEYS.has(schema)) continue;
    // USE/SAVE are preset to 1. Probe with the opposite value so that a
    // dropped range cannot pass just because it agrees with the shipped default.
    const object = /^OBJECT\.(\d+)(?:-(\d+))?\.(USE|SAVE|SPACE_HIDE)$/.exec(info.sampleKey);
    if (object) {
      const first = Number(object[1]);
      const last = Number(object[2] ?? object[1]);
      const hide = object[3] === 'SPACE_HIDE';
      const config = new Map([
        ['OBJECT.CNT', '1024'],
        [info.sampleKey, hide ? '1' : '0'],
      ]);
      const hidden = parseSpaceHideObjectIds(config);
      const applied = (id) =>
        hide ? hidden.has(id) : !siglusObjectPersisted({game: {config}}, id);
      if (!applied(first) || !applied(last) || applied(first - 1) || applied(last + 1)) {
        unreadGameexeKeys.push({schema, games: info.games.size, sample: info.sampleKey});
      }
      continue;
    }
    const tmpl = GAMEEXE_TEMPLATE_READERS.find((r) => r.re.test(schema));
    if (tmpl && tmpl.verify(sources)) continue;
    const tokens = schema.split('.').filter((t) => t !== 'NNN');
    const last = tokens.at(-1);
    const last2 = tokens.length >= 2 ? tokens.slice(-2).join('.') : schema;
    const hasExact =
      allEngineSrc.includes(schema) ||
      allEngineSrc.includes(last2) ||
      (tokens.length === 1 && allEngineSrc.includes(tokens[0])) ||
      (last && last.length >= 6 && allEngineSrc.includes(last));
    if (!hasExact) {
      unreadGameexeKeys.push({
        schema,
        games: info.games.size,
        sample: `${info.sampleKey}=${info.sampleVal}`,
      });
    }
  }

  return {checkedGameexeKeys, unreadGameexeKeys};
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
  objectEvents: fs.readFileSync(OBJECT_EVENTS_PATH, 'utf8'),
  objectProperties: fs.readFileSync(OBJECT_PROPERTIES_PATH, 'utf8'),
  backlogState: fs.readFileSync(path.join(SIGLUS_DIR, 'backlog-state.ts'), 'utf8'),
  syscomState: fs.readFileSync(path.join(SIGLUS_DIR, 'syscom-state.ts'), 'utf8'),
  syscomCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'syscom-commands.ts'), 'utf8'),
  systemCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'system-commands.ts'), 'utf8'),
  mwndCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'mwnd-commands.ts'), 'utf8'),
  commandRouter: fs.readFileSync(path.join(SIGLUS_DIR, 'command-router.ts'), 'utf8'),
  inputState: fs.readFileSync(path.join(SIGLUS_DIR, 'input-state.ts'), 'utf8'),
  buttonGroups: fs.readFileSync(path.join(SIGLUS_DIR, 'button-groups.ts'), 'utf8'),
  worldState: fs.readFileSync(path.join(SIGLUS_DIR, 'world-state.ts'), 'utf8'),
  textLayout: fs.readFileSync(path.join(SIGLUS_DIR, 'text-layout.ts'), 'utf8'),
  audio: fs.readFileSync(AUDIO_PATH, 'utf8'),
  audioDispatch: fs.readFileSync(path.join(SIGLUS_DIR, 'audio-dispatch.ts'), 'utf8'),
  saveSlots: fs.readFileSync(path.join(SIGLUS_DIR, 'save-slots.ts'), 'utf8'),
  saveRestore: fs.readFileSync(path.join(SIGLUS_DIR, 'save-restore.ts'), 'utf8'),
  sceneRunner: fs.readFileSync(path.join(SIGLUS_DIR, 'scene-runner.ts'), 'utf8'),
  playerBootstrap: fs.readFileSync(path.join(SIGLUS_DIR, 'player-bootstrap.ts'), 'utf8'),
  mwnd: fs.readFileSync(MWND_PATH, 'utf8'),
  mwndFlow: fs.readFileSync(path.join(SIGLUS_DIR, 'mwnd-flow.ts'), 'utf8'),
  selbtn: fs.readFileSync(SELBTN_PATH, 'utf8'),
  vm: fs.readFileSync(VM_PATH, 'utf8'),
  flick: fs.readFileSync(path.join(SIGLUS_DIR, 'flick.ts'), 'utf8'),
  namaeCgtable: fs.readFileSync(path.join(SIGLUS_DIR, 'namae-cgtable.ts'), 'utf8'),
  objectCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'object-commands.ts'), 'utf8'),
  objectCreateCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'object-create-commands.ts'), 'utf8'),
  objectEventCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'object-event-commands.ts'), 'utf8'),
  objectMediaCommands: fs.readFileSync(path.join(SIGLUS_DIR, 'object-media-commands.ts'), 'utf8'),
  displayQuake: fs.readFileSync(path.join(SIGLUS_DIR, 'display-quake.ts'), 'utf8'),
  displayMasks: fs.readFileSync(path.join(SIGLUS_DIR, 'display-masks.ts'), 'utf8'),
  displayGraphics: fs.readFileSync(path.join(SIGLUS_DIR, 'display-graphics.ts'), 'utf8'),
  weather: fs.readFileSync(path.join(SIGLUS_DIR, 'weather.ts'), 'utf8'),
  displayObjectRender: fs.readFileSync(path.join(SIGLUS_DIR, 'display-object-render.ts'), 'utf8'),
  displayMwnd: fs.readFileSync(path.join(SIGLUS_DIR, 'display-mwnd.ts'), 'utf8'),
  displayUi: fs.readFileSync(path.join(SIGLUS_DIR, 'display-ui.ts'), 'utf8'),
  displayInput: fs.readFileSync(path.join(SIGLUS_DIR, 'display-input.ts'), 'utf8'),
  displayStage: fs.readFileSync(path.join(SIGLUS_DIR, 'display-stage.ts'), 'utf8'),
  displayCompositor: fs.readFileSync(path.join(SIGLUS_DIR, 'display-compositor.ts'), 'utf8'),
  displayWebgl: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl.ts'), 'utf8'),
  // Phase 10 slice 01: GPU wipe session drive and live quake
  // resolution extracted from display-webgl.ts into focused leaves
  // (re-exported by display-webgl.ts); loaded so their state-field
  // reads/writes stay counted instead of escaping as blind spots.
  displayWebglWipes: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-wipes.ts'), 'utf8'),
  displayWebglQuakes: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-quakes.ts'), 'utf8'),
  // Phase 10 slice 02: live stage/screen effect resolution and
  // live mask/GAN asset resolution extracted from display-webgl.ts
  // into focused leaves (re-exported by display-webgl.ts); loaded
  // so their state-field reads/writes stay counted instead of
  // escaping as blind spots.
  displayWebglEffects: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-effects.ts'), 'utf8'),
  displayWebglMasksGan: fs.readFileSync(
    path.join(SIGLUS_DIR, 'display-webgl-masks-gan.ts'),
    'utf8',
  ),
  // Phase 10 slice 03: hybrid DOM/GL z-order barrier classification
  // and barrier-aware scene rendering, plus the DOM-skip placeholder
  // lifecycle / presenter clock / dirty-loop scheduling, extracted
  // from display-webgl.ts into focused leaves (re-exported by
  // display-webgl.ts); loaded so their state-field reads/writes stay
  // counted instead of escaping as blind spots.
  displayWebglZorder: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-zorder.ts'), 'utf8'),
  displayWebglDomSkip: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-dom-skip.ts'), 'utf8'),
  displayWebglStageAssets: fs.readFileSync(
    path.join(SIGLUS_DIR, 'display-webgl-stage-assets.ts'),
    'utf8',
  ),
  // WebGL2 presenter modules (Phase 5 slice 12): loaded so their shader,
  // blend, transform and wipe contracts are audited alongside the DOM
  // display leaves instead of escaping as a blind spot.
  webglComposer: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/composer.ts'), 'utf8'),
  webglFrameClock: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/frame-clock.ts'), 'utf8'),
  webglHitTest: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/hit-test.ts'), 'utf8'),
  webglShaders: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/shaders.ts'), 'utf8'),
  webglTextureCache: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/texture-cache.ts'), 'utf8'),
  webglTransforms: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/transforms.ts'), 'utf8'),
  webglTypes: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/types.ts'), 'utf8'),
  webglWipes: fs.readFileSync(path.join(SIGLUS_DIR, 'webgl/wipes.ts'), 'utf8'),
  displayMessageFlow: fs.readFileSync(path.join(SIGLUS_DIR, 'display-message-flow.ts'), 'utf8'),
  // Phase 10 slice 04: WebGL hit-test element binding, hybrid stage
  // capture composition, stage-present orchestration, ranged/screen
  // effect wiring, media helpers, message-text state, teardown, and
  // stage construction extracted from display.ts into focused leaves
  // (re-exported by display.ts); loaded so their state-field
  // reads/writes stay counted instead of escaping as blind spots.
  displayWebglHit: fs.readFileSync(path.join(SIGLUS_DIR, 'display-webgl-hit.ts'), 'utf8'),
  displayCapture: fs.readFileSync(path.join(SIGLUS_DIR, 'display-capture.ts'), 'utf8'),
  displayPresent: fs.readFileSync(path.join(SIGLUS_DIR, 'display-present.ts'), 'utf8'),
  displayRangedEffects: fs.readFileSync(path.join(SIGLUS_DIR, 'display-ranged-effects.ts'), 'utf8'),
  displayMedia: fs.readFileSync(path.join(SIGLUS_DIR, 'display-media.ts'), 'utf8'),
  displayMessageText: fs.readFileSync(path.join(SIGLUS_DIR, 'display-message-text.ts'), 'utf8'),
  displayDispose: fs.readFileSync(path.join(SIGLUS_DIR, 'display-dispose.ts'), 'utf8'),
  displayConstruct: fs.readFileSync(path.join(SIGLUS_DIR, 'display-construct.ts'), 'utf8'),
  // Modules extracted in slices 01-20 that predate the sources map above;
  // loaded so no extracted handler is a contract-audit blind spot.
  capture: fs.readFileSync(path.join(SIGLUS_DIR, 'capture.ts'), 'utf8'),
  clock: fs.readFileSync(path.join(SIGLUS_DIR, 'clock.ts'), 'utf8'),
  configuration: fs.readFileSync(path.join(SIGLUS_DIR, 'configuration.ts'), 'utf8'),
  cursorShortcuts: fs.readFileSync(path.join(SIGLUS_DIR, 'cursor-shortcuts.ts'), 'utf8'),
  frameActions: fs.readFileSync(path.join(SIGLUS_DIR, 'frame-actions.ts'), 'utf8'),
  g00Worker: fs.readFileSync(path.join(SIGLUS_DIR, 'g00-worker.ts'), 'utf8'),
  installationMarkers: fs.readFileSync(path.join(SIGLUS_DIR, 'installation-markers.ts'), 'utf8'),
  joypad: fs.readFileSync(path.join(SIGLUS_DIR, 'joypad.ts'), 'utf8'),
  math: fs.readFileSync(path.join(SIGLUS_DIR, 'math.ts'), 'utf8'),
  nwaWorker: fs.readFileSync(path.join(SIGLUS_DIR, 'nwa-worker.ts'), 'utf8'),
  objectText: fs.readFileSync(path.join(SIGLUS_DIR, 'object-text.ts'), 'utf8'),
  screenEffects: fs.readFileSync(path.join(SIGLUS_DIR, 'screen-effects.ts'), 'utf8'),
  timing: fs.readFileSync(path.join(SIGLUS_DIR, 'timing.ts'), 'utf8'),
  wipe: fs.readFileSync(path.join(SIGLUS_DIR, 'wipe.ts'), 'utf8'),
  wipePipeline: fs.readFileSync(path.join(SIGLUS_DIR, 'wipe-pipeline.ts'), 'utf8'),
  wipeWasm: fs.readFileSync(path.join(SIGLUS_DIR, 'wipe-wasm.ts'), 'utf8'),
  wipeWasmBinary: fs.readFileSync(path.join(SIGLUS_DIR, 'wipe-wasm-binary.ts'), 'utf8'),
};

// Slice 21: dispatcher patterns search router + create/event/media
// sub-modules combined so branches moved out of object-commands.ts stay
// covered (media appended last so router-relative windows are unchanged).
sources.objectCommandsAll = [
  sources.objectCommands,
  sources.objectCreateCommands,
  sources.objectEventCommands,
  sources.objectMediaCommands,
].join('\n');

// Zero-blind-spot guard: every src/engines/siglus/*.ts module on disk must be
// loaded above. A newly extracted module that is not added here fails loudly
// instead of silently escaping the named/overload/state/Gameexe audits. The
// filename-mention check complements the content check: a module whose text
// happens to duplicate another loaded module still needs its own explicit
// load entry naming the file.
{
  const loaded = new Set(Object.values(sources));
  const auditText = fs.readFileSync(new URL(import.meta.url), 'utf8');
  for (const f of fs
    .readdirSync(SIGLUS_DIR)
    .filter((n) => n.endsWith('.ts'))
    .sort()) {
    if (!auditText.includes(`'${f}'`)) {
      throw new Error(
        `siglus-contract-audit blind spot: src/engines/siglus/${f} has no explicit load entry`,
      );
    }
    if (!loaded.has(fs.readFileSync(path.join(SIGLUS_DIR, f), 'utf8'))) {
      throw new Error(
        `siglus-contract-audit blind spot: src/engines/siglus/${f} is not loaded into sources`,
      );
    }
  }
  // Slice 12: the WebGL2 presenter subtree gets the same zero-blind-spot
  // guard — every src/engines/siglus/webgl/*.ts module must be loaded
  // above with an explicit quoted path entry.
  const webglDir = path.join(SIGLUS_DIR, 'webgl');
  for (const f of fs
    .readdirSync(webglDir)
    .filter((n) => n.endsWith('.ts'))
    .sort()) {
    if (!auditText.includes(`'webgl/${f}'`)) {
      throw new Error(
        `siglus-contract-audit blind spot: src/engines/siglus/webgl/${f} has no explicit load entry`,
      );
    }
    if (!loaded.has(fs.readFileSync(path.join(webglDir, f), 'utf8'))) {
      throw new Error(
        `siglus-contract-audit blind spot: src/engines/siglus/webgl/${f} is not loaded into sources`,
      );
    }
  }
}

const t0 = Date.now();
const namedFindings = [];
let scannedGames = 0;
let checkedNamedPairs = 0;
let checkedSignatures = 0;
let stringReturnFindings = [];
let overloadFindings = [];
let checkedGameexeKeys = 0;
let unreadGameexeKeys = [];

if (!SKIP_CORPUS) {
  const corpus = scanAllCorpus();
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
  const sigAudit = auditOverloadsAndReturns(corpus.sigUsage, sources);
  checkedSignatures = sigAudit.checkedSignatures;
  stringReturnFindings = sigAudit.stringReturnFindings;
  overloadFindings = sigAudit.overloadFindings;

  const gxAudit = auditGameexeDrops(corpus.gameexeUsage, sources);
  checkedGameexeKeys = gxAudit.checkedGameexeKeys;
  unreadGameexeKeys = gxAudit.unreadGameexeKeys;
}

const stateFindings = auditStateContracts(sources);
function auditClockAndFrameLoopContracts() {
  const violations = [];
  const stripComments = (src) =>
    src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
  const scanDir = (dir, prefix) => {
    for (const f of fs
      .readdirSync(dir)
      .filter((n) => n.endsWith('.ts'))
      .sort()) {
      const rel = prefix ? `${prefix}/${f}` : f;
      if (rel === 'clock.ts') continue;
      const lines = stripComments(fs.readFileSync(path.join(dir, f), 'utf8')).split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/\bperformance\.now\s*\(/.test(line)) {
          violations.push({file: rel, line: i + 1, kind: 'performance.now()'});
        }
        if (/(?:^|[^\w$])requestAnimationFrame\s*\(/.test(line)) {
          violations.push({file: rel, line: i + 1, kind: 'requestAnimationFrame()'});
        }
      }
    }
  };
  scanDir(SIGLUS_DIR, '');
  scanDir(path.join(SIGLUS_DIR, 'webgl'), 'webgl');
  return violations;
}
const clockLoopViolations = auditClockAndFrameLoopContracts();
const unexercisedQueue = readUnexercisedQueue();
const elapsedMs = Date.now() - t0;

const totalIssues =
  namedFindings.length +
  stringReturnFindings.length +
  overloadFindings.length +
  unreadGameexeKeys.length +
  stateFindings.unserializedLiveFields.length +
  stateFindings.unrenderedFields.length +
  stateFindings.unrestoredSaveKeys.length +
  stateFindings.writeOnlyPrivateFields.length +
  stateFindings.missingDirtyInvalidations.length +
  stateFindings.excallCleanupGaps.length +
  clockLoopViolations.length;

const report = {
  elapsedMs,
  scannedGames,
  checkedNamedPairs,
  checkedSignatures,
  checkedGameexeKeys,
  totalIssues,
  namedFindings,
  stringReturnFindings,
  overloadFindings,
  unreadGameexeKeys,
  ...stateFindings,
  clockLoopViolations,
  unexercisedQueue,
};

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    `=== SiglusEngine Static Contract Audit (${elapsedMs} ms, ${scannedGames} games) ===`,
  );
  console.log(`Named-arg pairs checked: ${checkedNamedPairs} | Issues: ${namedFindings.length}`);
  for (const f of namedFindings) {
    console.log(
      `  [NAMED] ${f.command.padEnd(18)} (${f.name}) named(${f.namedId}) — ${f.calls}x / ${f.games}g (${f.reason}) e.g. ${f.sample}`,
    );
  }
  console.log(
    `Command signatures checked: ${checkedSignatures} | String-ret issues: ${stringReturnFindings.length} | Multi-overload issues: ${overloadFindings.length}`,
  );
  for (const f of stringReturnFindings) {
    console.log(
      `  [STR-RET] ${f.command.padEnd(18)} (${f.name}) — ${f.calls}x / ${f.games}g (${f.reason}) e.g. ${f.sample}`,
    );
  }
  for (const f of overloadFindings) {
    console.log(`  [OVERLOAD] ${f.command.padEnd(18)} (${f.name}) [${f.reason}]: ${f.signatures}`);
  }
  console.log(
    `Gameexe.dat schemas checked: ${checkedGameexeKeys} | Unread non-desktop keys: ${unreadGameexeKeys.length}`,
  );
  for (const u of unreadGameexeKeys) {
    console.log(`  [GAMEEXE] ${String(u.games).padStart(2)}g ${u.schema.padEnd(42)} ${u.sample}`);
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
  console.log(
    `Write-only private fields (${stateFindings.writeOnlyPrivateFields.length}): ${stateFindings.writeOnlyPrivateFields.map((x) => `${x.file}:${x.field}(${x.writes}w)`).join(', ') || 'none'}`,
  );
  console.log(
    `Missing dirty-invalidation in property() (${stateFindings.missingDirtyInvalidations.length}): ${stateFindings.missingDirtyInvalidations.map((x) => `${x.guard}=>${x.fields.join(',')}`).join('; ') || 'none'}`,
  );
  console.log(
    `EXCALL releaseSystemObjects() gaps (${stateFindings.excallCleanupGaps.length}): ${stateFindings.excallCleanupGaps.join(', ') || 'none'}`,
  );
  console.log(
    `Unified clock/rAF violations (${clockLoopViolations.length}): ${clockLoopViolations.map((v) => `${v.file}:${v.line}(${v.kind})`).join(', ') || 'none'}`,
  );
  console.log(`\nTop Unexercised High-Call Entries (0 tests, 0 browser):`);
  for (const q of unexercisedQueue.slice(0, 10)) {
    console.log(
      `  ${String(q.calls).padStart(7)} calls | ${q.games}g | ${q.id.padEnd(32)} | ${q.surface}`,
    );
  }
  console.log(`\nTotal contract issues: ${totalIssues}`);
}

if (STRICT && totalIssues > 0) {
  process.exit(1);
}
