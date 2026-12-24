/**
 * Phase 11 slice "02-sprb-100pct-assets-and-table-tennis-shimamon-minigames":
 * always-on synthetic contracts plus mounted Summer Pockets REFLECTION BLUE
 * (SiglusEngine 1.1.134.0) minigame and island-system checks.
 *
 * Nonvisual only: no browser, no screenshots, no rendered asset inspection.
 * Engine behavior is derived from Gameexe.dat / Scene.pck and the pinned
 * native leaves (SiglusEngine.exe ids in tools/siglus-inventory/corpus.json):
 *   - DBS decoder 0x5b9860, get_num 0x5b9e00, get_str 0x5b9eb0,
 *     check_column 0x55fd89, find_num/find_str 0x55fb30.
 *   - G00BUF accessor 0x561b70 (signed slot bound 0x561bb2), G00BUF.CNT
 *     preset 0x696542 + %d validator 0x69d862, set leaf 0x5d1050.
 *   - CGBLE/CGM loader 0x689b30 / parser 0x689e70 (CGTABLE2 stride 0x3c,
 *     codeExistCnt at +0x38, first-name-wins map insert 0x68a4d0).
 *   - Tone-curve loader 0x6b30f0 (count gate 0x6b319e, mode 0/1 only).
 *   - Active voice fields +0xac/+0xb0/+0xb8 written by C_elm_koe::play
 *     (0x60e7c7..0x60e7d6) and read by globals 159/160/161
 *     (0x551688/0x55169e/0x5516b4); koe_stop preserves them.
 *
 * Synthetic tests always run (<5s). Mounted checks skip cleanly when the
 * SPRB volume is absent (SIGLUS_SPRB_DIR overrides the profile path).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {createHeadlessPlayer, loadHeadlessGame} from './helpers/siglus-headless-boot.mjs';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {siglusG00bufCommand, siglusG00bufCount} from '../dist/engines/siglus/system-commands.js';
import {
  siglusClearG00Buffers,
  siglusResource,
  siglusSetG00Buffer,
} from '../dist/engines/siglus/display-graphics.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {dbsMask} from '../dist/formats/siglus/tables.js';
import {
  SWEEP_FRAME_SLICE_MS,
  createSweepFrameClock,
  makeSweepDelay,
} from '../tools/siglus-sweep-clock.mjs';
import {
  findNonFiniteValues,
  makeG00MetaCache,
  validateAssetSource,
  validateBgmTable,
} from '../tools/siglus-corpus-sweep.mjs';

const profile = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-profiles/sprb.json', import.meta.url)),
);
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const sprbBinary = corpus.binaries.find((entry) => entry.id === 'sprb');
const gameDir = process.env.SIGLUS_SPRB_DIR ?? profile.gameDir;
const skip = !fs.existsSync(path.join(gameDir, 'Scene.pck'));

// ---------------------------------------------------------------------------
// Synthetic DBS / G00BUF / CGM / TCR / minigame-turn contracts
// ---------------------------------------------------------------------------

function packLiteralOnly(data) {
  const payload = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    const group = data.subarray(offset, offset + 8);
    payload.push((1 << group.length) - 1, ...group);
  }
  const bytes = new Uint8Array(8 + payload.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, bytes.length, true);
  header.setUint32(4, data.length, true);
  bytes.set(payload, 8);
  return bytes;
}

function buildSyntheticDbs() {
  const strings = ['Alpha', 'Beta', 'Zeta'];
  const rowIds = [5, 5, 9]; // duplicate first-match row id
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + rowIds.length * 4;
  const dataOff = colHdrOff + 3 * 8;
  const strOff = dataOff + rowIds.length * 3 * 4;
  const strBytes = Buffer.concat(strings.map((s) => Buffer.from(`${s}\0`, 'latin1')));
  const paddedLen = Math.ceil((strOff + strBytes.length) / 4) * 4;
  const plain = new Uint8Array(paddedLen);
  const dv = new DataView(plain.buffer);
  dv.setUint32(4, rowIds.length, true);
  dv.setUint32(8, 3, true);
  dv.setUint32(12, rowIdsOff, true);
  dv.setUint32(16, colHdrOff, true);
  dv.setUint32(20, dataOff, true);
  dv.setUint32(24, strOff, true);
  rowIds.forEach((id, i) => dv.setInt32(rowIdsOff + i * 4, id, true));
  const columns = [
    [1, 0x56],
    [2, 0x53],
    [3, 0x51], // unknown type must checkColumn 0 and ignore in scans
  ];
  columns.forEach(([id, typeCode], c) => {
    dv.setInt32(colHdrOff + c * 8, id, true);
    dv.setUint32(colHdrOff + c * 8 + 4, typeCode, true);
  });
  const nums = [
    [11, 22, 33],
    [11, 22, 44],
    [99, 0, 55],
  ];
  let rel = 0;
  for (let r = 0; r < rowIds.length; r++) {
    for (let c = 0; c < 3; c++) {
      const off = dataOff + (r * 3 + c) * 4;
      if (c === 1) {
        const index = r === 2 ? 2 : r;
        dv.setUint32(off, rel, true);
        rel += Buffer.byteLength(`${strings[index]}\0`, 'latin1');
      } else {
        dv.setInt32(off, nums[r]?.[c] ?? 0, true);
      }
    }
  }
  plain.set(strBytes, strOff);
  for (let i = 0; i < paddedLen / 4; i++) {
    const key =
      dbsMask[(Math.floor(i / 16) % 5) * 5 + ((i % 16) % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    dv.setUint32(i * 4, (dv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const packed = packLiteralOnly(plain);
  const raw = new Uint8Array(4 + packed.length);
  const rv = new DataView(raw.buffer);
  rv.setUint32(0, 0, true); // CP932 string cells
  raw.set(packed, 4);
  for (let i = 4; i + 4 <= raw.length; i += 4)
    rv.setUint32(i, (rv.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  return raw;
}

test('synthetic DBS: duplicate first-match, ASCII-fold find_str, column type dwords and missing entries', () => {
  const dbs = new SiglusDbs(buildSyntheticDbs());
  assert.equal(dbs.rowCount, 3);
  assert.equal(dbs.columnCount, 3);
  assert.equal(dbs.getNum(5, 1), 11, 'duplicate row id returns first matching row');
  assert.equal(dbs.findNum(1, 11), 5, 'find_num first match returns row id 5');
  assert.equal(dbs.findNum(1, 44), -1, 'second duplicate row is shadowed by the first');
  assert.equal(dbs.getStr(5, 2), 'Alpha');
  assert.equal(dbs.getStr(9, 2), 'Zeta');
  assert.equal(dbs.findStr(2, 'beta'), 5, 'find_str folds ASCII A..Z only');
  assert.equal(dbs.findStr(2, 'BETA', true), -1, 'find_str_real is case-sensitive');
  assert.equal(dbs.findStr(2, 'Alpha', true), 5);
  assert.equal(dbs.getNum(5, 3), 0, 'unknown column type is not numeric');
  assert.equal(dbs.getStr(5, 3), '', 'unknown column type is not string');
  assert.equal(dbs.checkColumn(1), 1);
  assert.equal(dbs.checkColumn(2), 2);
  assert.equal(dbs.checkColumn(3), 0);
  assert.equal(dbs.checkColumn(99), 0);
  assert.equal(dbs.hasRow(5), true);
  assert.equal(dbs.hasRow(5 | 0x100000000), true, 'row id compares as int32');
  assert.equal(dbs.hasRow(6), false);
});

function syntheticToneCurveFile({count = 2, slots = 2, mode = 1, adjustment = -50} = {}) {
  const plainSize = 0x40 + 3 * 256;
  const slot = 8 + 256 * 4;
  const bytes = new Uint8Array(slot + slots * (plainSize + 4));
  const dv = new DataView(bytes.buffer);
  dv.setInt32(4, count, true);
  for (let s = 0; s < slots; s++) {
    const base = slot + s * (plainSize + 4);
    dv.setUint32(8 + s * 4, base, true);
    dv.setUint32(base, mode, true);
    for (let i = 0; i < 256; i++) {
      bytes[base + 0x40 + i] = i;
      bytes[base + 0x40 + 256 + i] = 255 - i;
      bytes[base + 0x40 + 512 + i] = (i * 3) & 0xff;
    }
    dv.setInt32(base + plainSize, adjustment, true);
  }
  return bytes;
}

test('synthetic tone curve (.tcr): count gate, mode filter and monotone adjustment clamp (0x6b30f0)', () => {
  const curves = readSiglusToneCurves(syntheticToneCurveFile());
  assert.deepEqual([...curves.keys()], [0, 1]);
  assert.deepEqual([...curves.get(0).channels[0].slice(0, 4)], [0, 1, 2, 3]);
  assert.deepEqual([...curves.get(0).channels[1].slice(0, 4)], [255, 254, 253, 252]);
  assert.equal(
    curves.get(0).monochrome,
    128 / 255,
    'adjustment -50 quantizes trunc(50*255/100)=127 -> 128/255',
  );
  assert.equal(readSiglusToneCurves(syntheticToneCurveFile({mode: 2})).size, 0);
  assert.equal(readSiglusToneCurves(syntheticToneCurveFile({count: 257})).size, 0);
  assert.equal(
    readSiglusToneCurves(syntheticToneCurveFile({adjustment: -500})).get(0).monochrome,
    1,
    'adjustment below -100 clamps to -100',
  );
});

test('synthetic CGTABLE2: v2 code list, first-name-wins map and signed empty count (0x689e70)', () => {
  const stride = 60;
  const encode = (magic, count, entries) => {
    const bytes = new Uint8Array(32 + Math.max(0, count) * stride);
    bytes.set(Buffer.from(magic, 'latin1'), 0);
    const dv = new DataView(bytes.buffer);
    dv.setInt32(16, count, true);
    dv.setInt32(20, 0, true);
    entries.forEach((entry, index) => {
      const off = 32 + index * stride;
      bytes.set(Buffer.from(entry.name, 'latin1'), off);
      dv.setInt32(off + 32, entry.flagNo, true);
      entry.codes.forEach((code, c) => dv.setInt32(off + 36 + c * 4, code, true));
      dv.setInt32(off + 56, entry.codeCount, true);
    });
    return bytes;
  };
  const table = parseCgTable(
    encode('CGTABLE2', 2, [
      {name: 'EVAK_01A', flagNo: 5, codes: [1, 2, 3, 0, 0], codeCount: 3},
      {name: 'evak_01a', flagNo: 9, codes: [4, 0, 0, 0, 0], codeCount: 1},
    ]),
  );
  assert.equal(table.version, 2);
  assert.equal(table.entries.length, 2);
  assert.deepEqual(table.entries[0].codes, [1, 2, 3]);
  assert.equal(table.byName.get('evak_01a'), 5, 'duplicate name keeps the first flag');
  const empty = parseCgTable(encode('CGTABLE2', -4, []));
  assert.equal(empty.entries.length, 0);
  assert.throws(() => parseCgTable(Uint8Array.of(1, 2, 3)), /Truncated|Unsupported/);
});

test('synthetic G00BUF: count config prefix, signed slot bounds, set/clear dispatch and resource retention (0x561b70)', async () => {
  assert.equal(siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', '4']])}}), 4);
  assert.equal(siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', ' 12px']])}}), 12);
  assert.equal(siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', '300']])}}), 16);
  assert.equal(siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', '-1']])}}), 16);
  assert.equal(siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', 'junk']])}}), 16);

  const calls = [];
  const state = {
    game: {config: new Map([['G00BUF.CNT', '2']])},
    display: {
      setG00Buffer: async (slot, name) => calls.push(['set', slot, name]),
      clearG00Buffers: () => calls.push(['clear']),
    },
  };
  const command = (path, args = []) => ({
    path,
    args,
    named: [],
    scene: 'test',
    line: 1,
  });
  assert.equal(await siglusG00bufCommand(state, 2, [124, 2], command([124, 2])), 2);
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 0, 0], command([124, -1, 0, 0], ['foo'])),
    0,
  );
  assert.equal(await siglusG00bufCommand(state, -1, [124, -1, 1, 1], command([124, -1, 1, 1])), 0);
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 2, 0], command([124, -1, 2, 0], ['bar'])),
    0,
    'slot == count is out of bounds',
  );
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, -1, 0], command([124, -1, -1, 0], ['bar'])),
    0,
  );
  assert.equal(await siglusG00bufCommand(state, 0, [124, 0], command([124, 0])), 0);
  assert.equal(
    await siglusG00bufCommand(state, 1, [124, 1], command([124, 1])),
    undefined,
    'unknown member falls through',
  );
  assert.deepEqual(calls, [['set', 0, 'foo'], ['set', 1, undefined], ['clear']]);

  const dummy = {size: 1, read: async () => Uint8Array.of(1)};
  const image = {count: 1};
  let reads = 0;
  const graphics = {
    signal: new AbortController().signal,
    files: new Map([['g00/foo.g00', dummy]]),
    config: new Map(),
    readG00: async () => {
      reads++;
      return image;
    },
  };
  await siglusSetG00Buffer(graphics, 0, 'FOO');
  assert.equal(graphics.g00Buffers.get(0).path, 'g00/foo.g00');
  await siglusSetG00Buffer(graphics, 0, 'foo');
  assert.equal(reads, 1, 'same buffer slot name reuses the retained resource');
  graphics.media.clear();
  assert.equal(await siglusResource(graphics, 'FOO'), image);
  siglusClearG00Buffers(graphics);
  assert.equal(graphics.g00Buffers.size, 0);
});

test('synthetic minigame turns: EXCALL objbtngroup alloc, plain/cancel select, free and guarded reuse', async () => {
  const live = {hit: -1, pushed: -1};
  const player = Object.assign(
    Object.create((await import('../dist/engines/siglus/player.js')).SiglusPlayer.prototype),
    {
      usesLegacyIncludes: false,
      stagePath: (p) => p,
      game: {
        config: new Map([
          ['FLAG.CNT', '4'],
          ['COUNTER.CNT', '4'],
        ]),
      },
      display: {
        buttonState: (_group, pressed) => (pressed ? live.pushed : live.hit),
        syncObjectButtonGroups: () => {},
        clearSystemObjects: () => {},
      },
      excallAllocated: false,
      systemObjects: undefined,
      systemBackObjects: undefined,
      systemFrontObjects: undefined,
      excallFlags: new Map(),
      excallFlagSize: undefined,
      excallJoypadModeOverride: -1,
      worldsByPage: new Map(),
      stageEffects: new Map(),
      systemCounters: new Map(),
      sceneCounters: new Map(),
      frameActions: new Map(),
      frameActionCounters: new Map(),
      activeGroups: new Set(),
      cancelGroups: new Set(),
      groupCancelSe: new Map(),
      backButtonGroups: new Map(),
      decisions: new Map(),
      lastGroupResults: new Map(),
      lastGroupActions: new Map(),
      groupHitNos: new Map(),
      groupPushedNos: new Map(),
      groupProps: new Map(),
      unhandledCommands: new Map(),
      pendingButtonCalls: [],
      waitingForPage: false,
      decisionReady: undefined,
      renderObjects: async () => {},
      nextInput: async () => 0,
      releaseUnusedObjectMovies: () => {},
    },
  );
  const call = (path, ...args) =>
    player.command({path, args, named: [], scene: 'minigame', line: 1});
  assert.equal(await call([65, 4]), 0);
  player.nextInput = async () => {
    assert.equal(player.activeGroups.has(100001), true);
    player.choose({id: 3, group: 100001});
    return 0;
  };
  assert.equal(await call([65, 1, 6, -1, 1, 0]), 3);
  assert.equal(player.activeGroups.has(100001), false);
  player.nextInput = async () => {
    assert.equal(player.cancelGroups.has(100002), true);
    assert.equal(player.groupCancelSe.get(100002), 7);
    player.choose({id: -1, group: 100002}, true);
    return 0;
  };
  assert.equal(await call([65, 1, 6, -1, 2, 1], 7), -1);
  assert.equal(await call([65, 5]), 0);
  player.nextInput = async () => {
    throw new Error('guarded select must not poll');
  };
  assert.equal(await call([65, 1, 6, -1, 1, 0]), 0);
  assert.equal(player.unhandledCommands.size, 0);
});

// ---------------------------------------------------------------------------
// Mounted SPRB headless driver (real Scene.pck bytecode)
// ---------------------------------------------------------------------------

function findButtons(player, group) {
  const map = group >= 100_000 ? player.systemObjects : player.objects?.[0];
  const buttons = [];
  const scan = (value) => {
    if (!value) return;
    for (const object of value.values()) {
      if (
        object.button &&
        object.button.group === group &&
        object.visible &&
        !object.disabled &&
        !object.clickDisable
      )
        buttons.push({id: object.button.id, name: object.name ?? '', obj: object});
      if (object.children) scan(object.children);
    }
  };
  scan(map);
  return buttons;
}

async function runScene(
  game,
  files,
  getG00Meta,
  {
    scene,
    entry = 0,
    choicePick = 0,
    seedFlags = null,
    maxCommands = 50000,
    maxPages = 60,
    maxPollTicks = 600,
    timeoutMs = 3000,
    buttonPick = null,
    onTick = null,
    stopWhenScene = null,
  },
) {
  const player = createHeadlessPlayer(game, files, getG00Meta, {});
  await player.loadCgTable();
  if (seedFlags) {
    for (const [k, v] of seedFlags.system ?? []) player.system.set(k, v);
    for (const [k, v] of seedFlags.gallery ?? []) player.galleryFlags.set(k, v);
  }
  const controller = player.controller;
  const observedCommands = new Set();
  const observedProperties = new Set();
  const scenes = new Set();
  const choicesHit = [];
  const buttonChoices = [];
  const seenButtons = new Set();
  const nanViolations = [];
  const commandLineHits = [];
  let cmds = 0;
  let pages = 0;
  let pollTicks = 0;
  let dispCount = 0;
  let runtimeError = null;
  let stoppedReason = 'completed';

  const pickFrom = (buttons) => {
    if (buttonPick) {
      const chosen = buttonPick(buttons);
      if (chosen) return chosen;
    }
    const index =
      (((Math.trunc(choicePick) || 0) % buttons.length) + buttons.length) % buttons.length;
    return buttons[index];
  };
  const pickActiveButton = () => {
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const buttons = findButtons(player, group);
      if (buttons.length === 0) continue;
      const key = `${group}:${buttons.length}`;
      if (!seenButtons.has(key)) {
        seenButtons.add(key);
        buttonChoices.push({group, count: buttons.length});
      }
      player.decisions.set(group, pickFrom(buttons).id);
      player.decisionReady?.();
      return true;
    }
    return false;
  };
  const advanceInput = () => {
    pollTicks++;
    const input = player.display._input;
    if (input) {
      input.mouseStates.clear();
      input.keyStates.clear();
      const phase = pollTicks % 8;
      const setMouse = (button, ops) => {
        for (const op of ops) input.mouseStates.set(`${button}:${op}`, 1);
      };
      const setKeys = (vks, ops) => {
        for (const vk of vks) for (const op of ops) input.keyStates.set(`${vk}:${op}`, 1);
      };
      if (phase === 0) {
        let target = null;
        let framed = null;
        const scan = (map, depth) => {
          if (!map || depth > 6) return;
          for (const object of map.values()) {
            if (object.visible && !object.disabled) {
              if (object.button) target ??= object;
              else if (object.frames?.[0]?.width > 0 && object.frames[0].height > 0) {
                const area = object.frames[0].width * object.frames[0].height;
                if (!framed || area < framed.area) framed = {object, area};
              }
            }
            if (object.children) scan(object.children, depth + 1);
          }
        };
        scan(player.objects?.[0], 0);
        if (target) {
          input.pointerX = (target.x ?? 0) + 20;
          input.pointerY = (target.y ?? 0) + 20;
        } else if (framed) {
          input.pointerX = (framed.object.x ?? 0) + Math.floor(framed.object.frames[0].width / 2);
          input.pointerY = (framed.object.y ?? 0) + Math.floor(framed.object.frames[0].height / 2);
        }
        setMouse(0, [1, 5, 6, 16]);
        setKeys([13, 88], [1, 5, 6, 16]);
      } else if (phase === 2) {
        setMouse(0, [4]);
        setKeys([13, 88], [4]);
      } else if (phase === 4) {
        setMouse(1, [1, 5, 6, 16]);
        setKeys([27, 90], [1, 5, 6, 16]);
      } else if (phase === 6) {
        setKeys([38, 40, 37, 39], [1, 5, 6, 16]);
        input.wheel = 1;
      }
      onTick?.(player, pollTicks);
    }
    pickActiveButton();
  };
  const pollLimit = () => {
    if (pollTicks > maxPollTicks) {
      stoppedReason = 'maxPollTicks';
      controller.abort(new Error('SWEEP_LIMIT'));
    }
  };
  const frameClock = createSweepFrameClock();
  player.delay = makeSweepDelay(frameClock, () => {
    advanceInput();
    pollLimit();
  });
  player.nextInput = async () => {
    controller.signal.throwIfAborted();
    frameClock.advance(SWEEP_FRAME_SLICE_MS);
    advanceInput();
    pollLimit();
    controller.signal.throwIfAborted();
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => player.display.append(text);
  player.runSelbtn = async (cmd) => {
    const choices = (cmd?.args ?? []).filter((arg) => typeof arg === 'string' && arg.length > 0);
    if (choices.length === 0) return 0;
    choicesHit.push({scene: cmd.scene, line: cmd.line, count: choices.length});
    return (((Math.trunc(choicePick) || 0) % choices.length) + choices.length) % choices.length;
  };
  player.awaitDecision = async (group) => {
    const buttons = findButtons(player, group);
    return buttons.length ? pickFrom(buttons).id : 0;
  };
  player.pageInput = async () => {
    pages++;
    pollTicks = 0;
    const nan = findNonFiniteValues(player.objects?.[0], `${scene}:objects[0]@${pages}`);
    if (nan.length) nanViolations.push(...nan);
    if (pages >= maxPages) {
      stoppedReason = `maxPages=${maxPages}`;
      controller.abort(new Error('SWEEP_LIMIT'));
    }
  };
  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        cmds++;
        if (cmd.scene) {
          scenes.add(cmd.scene);
          if (stopWhenScene && cmd.scene === stopWhenScene) {
            stoppedReason = 'stopWhenScene';
            controller.abort(new Error('SWEEP_LIMIT'));
          }
        }
        observedCommands.add(player.normalizePathKey(cmd.path));
        commandLineHits.push({scene: cmd.scene, line: cmd.line, path: cmd.path.join('.')});
        if (cmd.path.length === 1 && cmd.path[0] === 6 && ++dispCount >= 2) {
          dispCount = 0;
          advanceInput();
        }
        if (cmds >= maxCommands) {
          stoppedReason = `maxCommands=${maxCommands}`;
          controller.abort(new Error('SWEEP_LIMIT'));
        }
        return player.command(cmd);
      },
      property: (p, value) => {
        observedProperties.add(player.normalizePathKey(p));
        return player.property(p, value);
      },
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else return player.printMessage(tag.value);
      },
    },
    controller.signal,
    (() => {
      const [menuScene, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(
        ',',
      );
      return {
        scene: menuScene.trim().replace(/^"|"$/g, ''),
        entry: Number(menuEntry) || 0,
      };
    })(),
    parseSiglusFlagCounts(game.config),
  );
  const timer = setTimeout(() => {
    stoppedReason = `timeout(${timeoutMs}ms)`;
    controller.abort(new Error('SWEEP_LIMIT'));
  }, timeoutMs);
  frameClock.install();
  try {
    await player.vm.run(scene, entry);
  } catch (error) {
    if (
      error?.message !== 'SWEEP_LIMIT' &&
      controller.signal.reason?.message !== 'SWEEP_LIMIT' &&
      !(error?.name === 'AbortError' && controller.signal.aborted)
    )
      runtimeError = String(error?.stack ?? error);
  } finally {
    clearTimeout(timer);
    frameClock.restore();
  }
  return {
    player,
    cmds,
    pages,
    runtimeError,
    stoppedReason,
    observedCommands,
    observedProperties,
    scenes,
    choicesHit,
    buttonChoices,
    commandLineHits,
    nanViolations,
    unhandledCmds: player.unhandledCommands?.size ?? 0,
    unhandledProps: player.unhandledProperties?.size ?? 0,
    unknownDisplay: [...(player.display._unknownProxyCalls ?? [])],
    missingGraphics: [...(player.display._missingGraphics ?? [])],
    missingAudio: [...(player.audio._missingAudioAssets ?? [])],
  };
}

/** Collect parameter forms from a scene export/local command prologue. */
function exportForms(game, scene, label) {
  const script = game.pack.scene(scene);
  let offset;
  for (let i = 0; i < game.pack.commandNames.length; i++) {
    if (
      game.pack.commandNames[i] === label &&
      game.pack.sceneNames[game.pack.commandScenes[i * 2]] === scene
    ) {
      offset = game.pack.commandScenes[i * 2 + 1];
      break;
    }
  }
  if (offset === undefined) {
    const local = script.commandNames.indexOf(label);
    offset = local >= 0 ? script.commands[local] : undefined;
  }
  if (offset === undefined) return [];
  const view = new DataView(script.code.buffer, script.code.byteOffset, script.code.length);
  const forms = [];
  let pc = offset;
  while (pc < script.code.length) {
    const op = script.code[pc++];
    if (op === 1) pc += 4;
    else if (op === 7) {
      forms.push(view.getInt32(pc, true));
      pc += 8;
    } else if (op === 9) return forms;
    else return [];
  }
  return forms;
}

function sceneExports(game, scene) {
  const out = [];
  for (let i = 0; i < game.pack.commandNames.length; i++)
    if (game.pack.sceneNames[game.pack.commandScenes[i * 2]] === scene)
      out.push([game.pack.commandNames[i], game.pack.commandScenes[i * 2 + 1]]);
  return out;
}

function autoArgs(forms) {
  return forms.map((form) => (form === 20 ? '' : form === 10 ? 0 : [38, 2, -1, 300]));
}

/**
 * Execute exported scene commands inside a live host VM frame so the real
 * SiglusVm command dispatch, parameter binding and player router run.
 */
async function invokeExports(
  game,
  files,
  getG00Meta,
  calls,
  {voiceActive = false, seedFlags = null} = {},
) {
  const player = createHeadlessPlayer(game, files, getG00Meta, {});
  await player.loadCgTable();
  if (seedFlags) {
    for (const [k, v] of seedFlags.system ?? []) player.system.set(k, v);
    for (const [k, v] of seedFlags.gallery ?? []) player.galleryFlags.set(k, v);
  }
  const controller = player.controller;
  player.delay = async () => 0;
  player.nextInput = async () => 0;
  player.pageInput = async () => {};
  player.printMessage = async () => {};
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.runSelbtn = async () => 0;
  player.awaitDecision = async () => 0;
  if (voiceActive) {
    player.audio.channelState = (channel) => (channel === 'voice' ? 1 : 0);
    player.activeKoeNo = 513200014;
    player.activeKoeCharaNo = 12;
    player.activeKoeJitanFlag = 1;
  }
  const observed = [];
  const results = [];
  let vm;
  let invoked = false;
  player.vm = vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        observed.push(cmd.path.join('.'));
        if (!invoked) {
          invoked = true;
          for (const call of calls) {
            try {
              const value = await vm.callScene(call.scene, call.label, call.args ?? []);
              results.push({...call, value, error: null});
            } catch (error) {
              results.push({...call, value: undefined, error: String(error?.message ?? error)});
            }
          }
          controller.abort(new Error('EXPORTS_DONE'));
          throw controller.signal.reason;
        }
        return player.command(cmd);
      },
      property: (p, value) => player.property(p, value),
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
    },
    controller.signal,
    {scene: '_rb_titlemenu', entry: 0},
    parseSiglusFlagCounts(game.config),
  );
  try {
    await vm.run('_rb_titlemenu', 0);
  } catch {
    // expected EXPORTS_DONE / aborted host scene
  }
  return {
    player,
    results,
    observed,
    errors: results.filter((result) => result.error),
    unhandled: player.unhandledCommands?.size ?? 0,
    unhandledProperties: player.unhandledProperties?.size ?? 0,
    missing: [...(player.display._missingGraphics ?? [])],
    unknownDisplay: [...(player.display._unknownProxyCalls ?? [])],
  };
}

const fullSeed = {
  system: [
    ...new Map([
      ...(profile.title?.systemFlags ?? []),
      ...(profile.extras?.systemFlags ?? []),
      ...[1000, 1306, 0, 1, 2, 3, 20, 21, 22].map((id) => [id, 1]),
    ]).entries(),
  ],
  gallery: profile.title?.galleryFlags ?? profile.extras?.galleryFlags ?? [],
};

function assertCleanRun(run, label, {allowMissingGraphics = false} = {}) {
  assert.equal(run.runtimeError, null, `${label} runtimeError`);
  assert.deepEqual(run.nanViolations, [], `${label} NaN/Infinity`);
  assert.equal(run.unhandledCmds, 0, `${label} unhandled commands`);
  assert.equal(run.unhandledProps, 0, `${label} unhandled properties`);
  assert.deepEqual(run.unknownDisplay, [], `${label} unknown display methods`);
  assert.deepEqual(run.missingAudio, [], `${label} missing audio`);
  if (!allowMissingGraphics) assert.deepEqual(run.missingGraphics, [], `${label} missing graphics`);
}

// ---------------------------------------------------------------------------
// Mounted SPRB checks (skip cleanly when the game is not mounted)
// ---------------------------------------------------------------------------

test(
  'SPRB: 100% shipped assets, Table Tennis/Shimamon interactions and island systems',
  {skip},
  async (t) => {
    for (const [name, expected] of [
      ['Scene.pck', '01203f74f3b368876328d365810abae9b5f7d980197c15287fbca2c6d5ceec56'],
      ['Gameexe.dat', '4e37403fe828f215ccef40173fd168eb9fe2f3fded1d23625df5a282b6414ec7'],
      ['SiglusEngine.exe', sprbBinary.analyzedSha256],
    ]) {
      assert.equal(
        createHash('sha256')
          .update(fs.readFileSync(path.join(gameDir, name)))
          .digest('hex'),
        expected,
        `${name} release hash`,
      );
    }
    const {game, files} = await loadHeadlessGame(gameDir);
    const getG00Meta = makeG00MetaCache(files);

    await t.test('release asset counts, decoders and missing file classification', async () => {
      const keys = [...files.keys()];
      const bucket = (pattern) => keys.filter((key) => pattern.test(key));
      assert.equal(bucket(/^g00\/.+\.g00$/).length, 7464, '7,464 shipped .g00 files');
      assert.equal(bucket(/\.omv$/).length, 91, '91 .omv files');
      assert.equal(bucket(/\.wmv$/).length, 2, '2 .wmv files');
      assert.equal(bucket(/\.dbs$/).length, 11, '11 .dbs files');
      assert.equal(bucket(/\.ovk$/).length, 413, '413 .ovk files');
      assert.equal(bucket(/\.owp$/).length, 68, '68 .owp files');
      assert.equal(bucket(/\.gan$/).length, 6, '6 .gan files');
      assert.ok(files.has('dat/mode.cgm'));
      assert.ok(files.has('dat/tcdata.tcr'));

      // Every DBS parses with all row/column scans; CGM/TCR/GAN/WMV validate fully.
      for (const [key, source] of files) {
        if (
          key.endsWith('.dbs') ||
          key.endsWith('.cgm') ||
          key.endsWith('.tcr') ||
          key.endsWith('.gan') ||
          key.endsWith('.wmv')
        ) {
          const result = await validateAssetSource(key, source);
          assert.equal(result.ok, true, `${key}: ${result.error}`);
          if (key === 'dat/mode.cgm') assert.equal(result.detail.entries, 304);
          if (key === 'dat/tcdata.tcr') assert.equal(result.detail.slots, 7);
        }
      }
      const omv = await Promise.all(
        keys
          .filter((key) => key.endsWith('.omv'))
          .map((key) => validateAssetSource(key, files.get(key))),
      );
      assert.equal(omv.filter((result) => result.ok).length, 91, 'all 91 OMV headers/indexes');
      const omvModes = await Promise.all(
        keys
          .filter((key) => key.endsWith('.omv'))
          .map(async (key) => {
            const source = files.get(key);
            const prefix = await source.read(0, Math.min(source.size, 65536));
            return (await import('../dist/formats/siglus/omv-index.js')).readOmvHeader(
              prefix,
              source.size,
            ).mode;
          }),
      );
      assert.equal(omvModes.filter((mode) => mode === 2).length, 4, '4 mode-2 OMVs');
      assert.equal(omvModes.filter((mode) => mode === 1).length, 87, '87 mode-1 OMVs');

      // OVK/OWP sampled through the real decoders (full corpus run is tool-level).
      const sampled = [
        ...keys.filter((key) => key.endsWith('.ovk')).slice(0, 8),
        ...keys.filter((key) => key.endsWith('.owp')).slice(0, 8),
      ];
      for (const key of sampled) {
        const result = await validateAssetSource(key, files.get(key));
        assert.equal(result.ok, true, `${key}: ${result.error}`);
      }

      // Targeted full G00 decodes across the minigame/map/island asset families.
      const g00Sample = keys.filter(
        (key) =>
          key.startsWith('g00/') &&
          /(rb_table_tennis_|sfight_|__sys_map|__sys_day|b_bg|rb90_|_mng_)/.test(key),
      );
      let decoded = 0;
      for (const key of g00Sample.slice(0, 16)) {
        const result = await validateAssetSource(key, files.get(key), {decodeG00Full: true});
        assert.equal(result.ok, true, `${key}: ${result.error}`);
        decoded++;
      }
      assert.ok(decoded > 0);

      const bgm = validateBgmTable(files, game.config);
      assert.equal(bgm.total, 74);
      assert.equal(bgm.ok, 73);
      assert.deepEqual(bgm.missing, ['bgm97 -> bgm/bgm97.*']);
      assert.ok(files.has('bgm/bgm97b.owp'), 'only the shipped BGM97B variant exists');
      for (const sceneName of game.pack.sceneNames) {
        const strings = game.pack.scene(sceneName).strings;
        assert.equal(
          strings.some((value) => value.toLowerCase() === 'bgm97'),
          false,
          `bgm97 is unreferenced by ${sceneName}`,
        );
      }

      // Retail-absent script references classify to absent shipped files or
      // caller-incomplete composite bases; native empty-album 0x636220 blots them.
      const missingBounded = [
        'bs1_in0401|bs1_in_f01_01',
        'bs1_in0401|bs1_in_f01_02',
        'bs1_in0301|bs1_in_f01_04',
        'bs1_in0101|bs1_in_f01_01',
        'bs2_in0101|bs2_in_f01_03',
        'bs3_in0101|bs3_in_f01_02',
        'bs2_in0101|bs2_in_f01_01',
        'bs2_in0101|bs2_in_f01_04',
        'bs2_tn0301|bs2_tn_f01_01',
        'bs2_tn0301|bs2_tn_f01_02',
        'bs2_tn0301|bs2_tn_f01_03',
        'bs2_tn0301|bs2_tn_f01_04',
        'bs2_tn0401|bs2_tn_f02_01',
        'ky0101|ky_f01_',
        'sk0101|sk_f01_',
        'bs2_ky01ky01|bs2_ky_f01_01',
        'bs2_sk01sk01|bs2_sk_f01_01',
        'BG001',
        'cgm_ak10',
        'b_',
      ];
      for (const name of missingBounded)
        assert.equal(await getG00Meta(name), null, `${name} has no shipped resolution`);
      assert.equal(files.has('g00/bs2_tn0301.g00'), false);
      assert.equal(files.has('g00/bs2_tn_f01_01.g00'), true, 'only the face layer ships');
      assert.equal(files.has('g00/rb_table_tennis_player_thumb101.g00'), true);
      assert.equal(files.has('g00/rb_table_tennis_player_thumb100.g00'), false);
      assert.equal(game.pack.sceneNames.includes('smp_top'), false);
      assert.equal(game.pack.scene('smp_capture').strings.includes('smp_top'), true);
    });

    await t.test('Table Tennis / Island Pong flows and exported feature commands', async () => {
      const singles = await runScene(game, files, getG00Meta, {
        scene: '_rb_mng_table_tennis',
        entry: 0,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 20000,
        maxPages: 10,
        maxPollTicks: 200,
        timeoutMs: 2500,
      });
      assertCleanRun(singles, 'tennis singles entry');
      assert.ok(singles.scenes.has('_rb_mng_table_tennis_singles_select'));
      assert.ok(
        singles.observedCommands.has('105.-1.24.6') ||
          [...singles.observedCommands].some((p) => p.startsWith('105.')),
      );

      const partner = await runScene(game, files, getG00Meta, {
        scene: '_rb_mng_table_tennis',
        entry: 1,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 30000,
        maxPages: 10,
        maxPollTicks: 200,
        timeoutMs: 2500,
      });
      assertCleanRun(partner, 'tennis partner select');
      assert.ok(partner.scenes.has('_rb_mng_table_tennis_partner_select'));

      const freeMatch = await runScene(game, files, getG00Meta, {
        scene: '_rb_mng_table_tennis',
        entry: 2,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 30000,
        maxPages: 10,
        maxPollTicks: 200,
        timeoutMs: 2500,
      });
      assertCleanRun(freeMatch, 'tennis free match');
      assert.ok(freeMatch.scenes.has('_rb_mng_table_tennis_free_match'));
      assert.ok(freeMatch.scenes.has('_rb_mng_table_tennis_grp_main'));

      const rally = await runScene(game, files, getG00Meta, {
        scene: '_rb_mng_table_tennis',
        entry: 3,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 160000,
        maxPages: 24,
        maxPollTicks: 320,
        timeoutMs: 4500,
      });
      assertCleanRun(rally, 'tennis tournament/rally flow', {allowMissingGraphics: true});
      for (const expected of [
        '_rb_mng_table_tennis_flow',
        '_rb_mng_table_tennis_user_data',
        '_rb_mng_table_tennis_grp_main',
        '_rb_mng_table_tennis_grp_main_ball',
        '_rb_mng_table_tennis_grp_main_tap_icon',
        '_rb_mng_table_tennis_grp_main_cutin',
        '_rb_mng_table_tennis_result',
      ])
        assert.ok(rally.scenes.has(expected), `rally flow visits ${expected}`);
      assert.ok(
        rally.missingGraphics.length > 0,
        'bare entry surfaces classified missing composites',
      );
      for (const missing of rally.missingGraphics)
        assert.equal(await getG00Meta(missing), null, `${missing} absent`);

      const legacy = await runScene(game, files, getG00Meta, {
        scene: '_mng_table_tennis',
        entry: 1,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 90000,
        maxPages: 12,
        maxPollTicks: 220,
        timeoutMs: 3000,
      });
      assertCleanRun(legacy, 'legacy _mng_table_tennis', {allowMissingGraphics: true});
      assert.ok(legacy.scenes.has('90_卓球シナリオ'));
      assert.ok(legacy.scenes.has('_mng_table_tennis_grp_main'));
      for (const missing of legacy.missingGraphics)
        assert.equal(await getG00Meta(missing), null, `${missing} absent`);

      const scenario = await runScene(game, files, getG00Meta, {
        scene: 'rb90_卓球シナリオ',
        entry: 0,
        choicePick: 0,
        seedFlags: fullSeed,
        maxCommands: 20000,
        maxPages: 80,
        maxPollTicks: 200,
        timeoutMs: 2500,
      });
      assertCleanRun(scenario, 'rb90 table tennis scenario');
      assert.ok(scenario.scenes.has('_rb_mng_table_tennis_user_data'));
      const oldScenario = await runScene(game, files, getG00Meta, {
        scene: '90_卓球シナリオ',
        entry: 0,
        choicePick: 1,
        seedFlags: fullSeed,
        maxCommands: 4000,
        maxPages: 40,
        maxPollTicks: 100,
        timeoutMs: 2000,
      });
      assertCleanRun(oldScenario, '90_卓球シナリオ', {allowMissingGraphics: true});
      for (const missing of oldScenario.missingGraphics)
        assert.equal(await getG00Meta(missing), null, `${missing} absent`);

      // 90_卓球シナリオ voice-word path calls global 159 when a voice is active.
      const voiceWords = await invokeExports(
        game,
        files,
        getG00Meta,
        [{scene: '90_卓球シナリオ', label: '$$set_table_tennis_enemy_words', args: [1]}],
        {voiceActive: true},
      );
      assert.equal(voiceWords.errors.length, 0);
      assert.ok(voiceWords.observed.includes('159'), 'enemy_words reads global 159 koe_get_no');

      // Exported super-skill / cutin / tap-icon / ball / tournament / g00buf
      // commands all run on the real VM with object reference parameters.
      const featureScenes = [
        '_rb_mng_table_tennis_grp_main_super_skill_shot',
        '_rb_mng_table_tennis_grp_main_cutin',
        '_rb_mng_table_tennis_grp_main_tap_icon',
        '_rb_mng_table_tennis_grp_main_ball',
        '_rb_mng_table_tennis_grp_tournament',
        '_rb_mng_table_tennis_grp_main_g00buf',
        '_rb_mng_table_tennis_result',
        '_rb_mng_table_tennis_se',
        '_rb_mng_table_tennis_calc_data',
        '_rb_mng_table_tennis_db_func',
      ];
      for (const scene of featureScenes) {
        const calls = sceneExports(game, scene).map(([label]) => ({
          scene,
          label,
          args: autoArgs(exportForms(game, scene, label)),
        }));
        assert.ok(calls.length > 0, `${scene} exports`);
        const run = await invokeExports(game, files, getG00Meta, calls);
        assert.deepEqual(run.errors, [], `${scene} export errors`);
        assert.equal(run.unhandled, 0, `${scene} unhandled commands`);
        assert.equal(run.unhandledProperties, 0, `${scene} unhandled properties`);
        assert.deepEqual(run.unknownDisplay, [], `${scene} unknown display`);
      }

      // G00BUF script filelist add/query around the g00buf buffer commands.
      const listRun = await invokeExports(game, files, getG00Meta, [
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$add_g00buf_filelist',
          args: ['rb_table_tennis_bg01'],
        },
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$get_rb_table_tennis_g00buf_filelist_size',
        },
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$get_rb_table_tennis_g00buf_filelist',
          args: [0],
        },
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$add_g00buf_filelist',
          args: ['rb_table_tennis_bg02'],
        },
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$get_rb_table_tennis_g00buf_filelist_size',
        },
        {
          scene: '_rb_mng_table_tennis_grp_main_g00buf',
          label: '$$get_rb_table_tennis_g00buf_filelist',
          args: [1],
        },
      ]);
      assert.deepEqual(listRun.errors, []);
      assert.deepEqual(
        listRun.results.map((entry) => entry.value),
        [0, 1, 'rb_table_tennis_bg01', 0, 2, 'rb_table_tennis_bg02'],
      );

      // Live player command coverage for root 124, DB 24 and global 159/160/161.
      const player = createHeadlessPlayer(game, files, getG00Meta, {});
      await player.loadCgTable();
      const send = (p, args = []) =>
        player.command({path: p, args, named: [], scene: 'test', line: 1});
      assert.equal(await send([124, 2]), 32, 'G00BUF.CNT 32');
      assert.equal(await send([124, -1, 0, 0], ['RB_table_tennis_bg01']), 0);
      assert.equal(await send([124, -1, 32, 0], ['RB_table_tennis_bg01']), 0, 'slot 32 ignored');
      assert.equal(await send([124, 0]), 0, 'g00buf clear');
      const tennisDb = new SiglusDbs(
        await files.get('dat/rb_table_tennis_character_message.dbs').read(),
      );
      assert.equal(tennisDb.rowCount, 1233);
      assert.equal(tennisDb.columnCount, 3);
      assert.equal(await send([105, -1, 24, 3], [tennisDb.rowIds[2]]), 1);
      const sampleRow = tennisDb.rowIds[2];
      assert.equal(await send([105, -1, 24, 0], [sampleRow, 0]), tennisDb.getNum(sampleRow, 0));
      assert.equal(await send([105, -1, 24, 1], [sampleRow, 1]), tennisDb.getStr(sampleRow, 1));
      player.activeKoeNo = 513200014;
      player.activeKoeCharaNo = 12;
      player.activeKoeJitanFlag = 1;
      assert.equal(await send([159]), 513200014);
      assert.equal(await send([160]), 12);
      assert.equal(await send([161]), 1);
      await send([68], [100]);
      assert.equal(await send([159]), 513200014, 'koe_stop preserves koe_get_no');
      assert.equal(await send([160]), 12);
      assert.equal(await send([161]), 1);
    });

    await t.test(
      'Shimamon Fight / Shimaking flows, capture, deck, battle, library, ranking and user data',
      async () => {
        for (const [scene, entry, pick, maxCommands, maxPollTicks] of [
          ['_mng_shimaking', 0, 0, 25000, 220],
          ['_mng_shimaking', 0, 2, 60000, 300],
          ['_mng_shimaking', 0, 3, 45000, 300],
          ['_mng_shimaking', 0, 4, 45000, 300],
          ['_mng_shimaking', 10, 0, 12000, 160],
          ['_mng_shimaking', 11, 0, 12000, 160],
          ['_mng_shimaking', 120, 0, 5000, 80],
          ['_mng_shimaking', 121, 0, 12000, 160],
          ['_mng_shimaking_grp_set_feed', 0, 0, 40000, 220],
          ['_mng_shimaking_grp_edit_deck', 0, 1, 12000, 180],
          ['_mng_shimaking_grp_library', 0, 0, 12000, 150],
          ['_mng_shimaking_grp_ranking', 0, 0, 12000, 180],
          ['_mng_shimaking_battle', 0, 0, 30000, 250],
          ['_mng_shimaking_battle', 1, 0, 25000, 250],
        ]) {
          const run = await runScene(game, files, getG00Meta, {
            scene,
            entry,
            choicePick: pick,
            seedFlags: fullSeed,
            maxCommands,
            maxPages: 20,
            maxPollTicks,
            timeoutMs: 3000,
          });
          assertCleanRun(run, `${scene}:${entry}:${pick}`);
          assert.ok(run.observedCommands.size > 0 || run.cmds > 0, `${scene}:${entry} executed`);
        }
        const mainFlow = await runScene(game, files, getG00Meta, {
          scene: '_mng_shimaking',
          entry: 0,
          choicePick: 2,
          seedFlags: fullSeed,
          maxCommands: 60000,
          maxPages: 20,
          maxPollTicks: 300,
          timeoutMs: 3000,
        });
        assert.ok(mainFlow.scenes.has('_mng_shimaking_grp_edit_deck'));
        assert.ok(mainFlow.scenes.has('_mng_shimaking_user_data'));
        assert.ok(mainFlow.scenes.has('_mng_shimaking_db_func'));
        const battleFlow = await runScene(game, files, getG00Meta, {
          scene: '_mng_shimaking_battle',
          entry: 1,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 30000,
          maxPages: 20,
          maxPollTicks: 250,
          timeoutMs: 3000,
        });
        assert.ok(battleFlow.scenes.has('_mng_shimaking_battle'));
        assert.ok(battleFlow.scenes.has('_mng_shimaking_grp_battle'));
        assert.ok(battleFlow.scenes.has('_mng_shimaking_battle_func'));

        // Story/communication helper scenes.
        for (const scene of [
          '90_島キングメインシナリオ',
          '90_島キング用会話',
          '90_島キング対戦候補制御',
        ]) {
          const script = game.pack.scene(scene);
          const entries = script.entries
            .map((offset, index) => (offset > 0 || index === 0 ? index : -1))
            .filter((index) => index >= 0)
            .slice(0, 8);
          for (const entry of entries) {
            const run = await runScene(game, files, getG00Meta, {
              scene,
              entry,
              choicePick: 0,
              seedFlags: fullSeed,
              maxCommands: 12000,
              maxPages: 20,
              maxPollTicks: 140,
              timeoutMs: 2000,
            });
            assertCleanRun(run, `${scene}:${entry}`, {
              allowMissingGraphics: scene === '90_島キングメインシナリオ',
            });
            for (const missing of run.missingGraphics)
              assert.equal(await getG00Meta(missing), null, `${missing} absent`);
          }
        }

        // All 7 sfight_*.dbs tables via the root-105 database router.
        const player = createHeadlessPlayer(game, files, getG00Meta, {});
        const dbCall = (index, op, args = []) =>
          player.command({path: [105, -1, index, op], args, named: [], scene: 'test', line: 1});
        assert.equal(await dbCall(0, 0, []), 0, 'unknown member defaults');
        assert.equal(await dbCall(99, 0, []), 0, 'out-of-range DB slot defaults');
        assert.equal(await dbCall(99, 1, []), '', 'out-of-range DB string defaults');
        const expectedRows = [2, 105, 21, 11, 39, 43, 25];
        for (let index = 0; index < 7; index++) {
          const name = game.config.get(`DATABASE.${String(index).padStart(3, '0')}`).split('"')[1];
          const source = files.get(`dat/${name.toLowerCase()}.dbs`);
          assert.ok(source, `${name} shipped`);
          const dbs = new SiglusDbs(await source.read(0, source.size));
          assert.equal(dbs.rowCount, expectedRows[index], `${name} rows`);
          for (const column of dbs.columns) {
            assert.equal(await dbCall(index, 4, [column.id]), dbs.checkColumn(column.id));
          }
          for (let r = 0; r < dbs.rowCount; r++) {
            const rowId = dbs.rowIds[r];
            assert.equal(await dbCall(index, 3, [rowId]), Number(dbs.hasRow(rowId)));
            for (const column of dbs.columns) {
              if (column.typeCode === 0x56) {
                assert.equal(
                  await dbCall(index, 0, [rowId, column.id]),
                  dbs.getNum(rowId, column.id),
                  `${name} getNum(${rowId},${column.id})`,
                );
              } else if (column.typeCode === 0x53) {
                assert.equal(
                  await dbCall(index, 1, [rowId, column.id]),
                  dbs.getStr(rowId, column.id),
                  `${name} getStr(${rowId},${column.id})`,
                );
              }
            }
          }
          const numCol = dbs.columns.find((column) => column.typeCode === 0x56);
          const strCol = dbs.columns.find((column) => column.typeCode === 0x53);
          if (numCol) {
            const rowId = dbs.rowIds[0];
            assert.equal(
              await dbCall(index, 5, [numCol.id, dbs.getNum(rowId, numCol.id)]),
              dbs.findNum(numCol.id, dbs.getNum(rowId, numCol.id)),
            );
          }
          if (strCol) {
            const rowId = dbs.rowIds[0];
            const value = dbs.getStr(rowId, strCol.id);
            if (value) {
              assert.equal(
                await dbCall(index, 6, [strCol.id, value.toUpperCase()]),
                dbs.findStr(strCol.id, value, false),
              );
              assert.equal(
                await dbCall(index, 7, [strCol.id, value]),
                dbs.findStr(strCol.id, value, true),
              );
            }
          }
        }

        // Export probes: capture, set_feed, battle rendering, library, ranking,
        // user_data, battle_func and small helper scenes (real VM dispatch).
        for (const scene of [
          '_mng_shimaking_capture',
          '_mng_shimaking_grp_set_feed',
          '_mng_shimaking_grp_battle',
          '_mng_shimaking_grp_library',
          '_mng_shimaking_grp_ranking',
          '_mng_shimaking_user_data',
          '_mng_shimaking_battle_func',
          '90_島キングメインシナリオ',
          '90_島キング用会話',
          '90_島キング対戦候補制御',
        ]) {
          const calls = sceneExports(game, scene).map(([label]) => ({
            scene,
            label,
            args: autoArgs(exportForms(game, scene, label)),
          }));
          if (calls.length === 0) continue;
          const run = await invokeExports(game, files, getG00Meta, calls, {voiceActive: true});
          assert.deepEqual(run.errors, [], `${scene} exported command errors`);
          assert.equal(run.unhandled, 0, `${scene} unhandled commands`);
          assert.equal(run.unhandledProperties, 0, `${scene} unhandled properties`);
          assert.deepEqual(run.unknownDisplay, [], `${scene} unknown display`);
        }

        const captureRun = await invokeExports(game, files, getG00Meta, [
          {scene: '_mng_shimaking_user_data', label: '$$init_sfight_user_data'},
          {scene: '_mng_shimaking_capture', label: '$$setting_rate', args: [50]},
          {scene: '_mng_shimaking_capture', label: '$$capture_shimamon_all'},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_id_size'},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_id', args: [0]},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_rate', args: [0]},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_shimamon_id'},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_feed_id'},
          {scene: '_mng_shimaking_capture', label: '$$get_capture_spot_bg'},
          {scene: '_mng_shimaking_capture', label: '$$capture_shimamon', args: [1]},
        ]);
        assert.deepEqual(captureRun.errors, []);
        assert.equal(captureRun.unhandled, 0);
      },
    );

    await t.test(
      'Island map, day change, shopping, records, CG table, extras and capture',
      async () => {
        const mapEntries = game.pack
          .scene('99_マップ選択')
          .entries.map((offset, index) => (offset > 0 || index === 0 ? index : -1))
          .filter((index) => index >= 0);
        assert.equal(mapEntries.length, 36);
        for (const entry of mapEntries) {
          const run = await runScene(game, files, getG00Meta, {
            scene: '99_マップ選択',
            entry,
            choicePick: 0,
            seedFlags: fullSeed,
            maxCommands: 5000,
            maxPages: 12,
            maxPollTicks: 100,
            timeoutMs: 1200,
          });
          assertCleanRun(run, `map entry ${entry}`);
        }

        for (const entry of [0, 1]) {
          const map = await runScene(game, files, getG00Meta, {
            scene: '__sys_map',
            entry,
            choicePick: 0,
            seedFlags: fullSeed,
            maxCommands: 12000,
            maxPages: 20,
            maxPollTicks: 160,
            timeoutMs: 2500,
          });
          assertCleanRun(map, `__sys_map:${entry}`);
          assert.ok(map.scenes.has('__sys_map'));
          assert.ok(map.observedCommands.has('64.6') || map.observedCommands.has('86.1.5'));
        }

        for (const scene of ['__sys_day_change', '_rb__sys_day_change_mk']) {
          const run = await runScene(game, files, getG00Meta, {
            scene,
            entry: 0,
            choicePick: 0,
            seedFlags: fullSeed,
            maxCommands: 4000,
            maxPages: 10,
            maxPollTicks: 100,
            timeoutMs: 2000,
          });
          assertCleanRun(run, scene, {allowMissingGraphics: true});
          assert.deepEqual(run.missingGraphics, ['b_'], 'bare day-change base placeholder');
          assert.ok(
            [...run.observedCommands].some((path) => path.startsWith('124.-1.')),
            `${scene} loads G00BUF slots`,
          );
          assert.equal(await getG00Meta('b_'), null);
        }

        // Shopping pointer-polled menu: click the confirm/back button coordinates
        // exposed by the real scene objects (__sys_km_btn03 / btn04).
        const shopping = await runScene(game, files, getG00Meta, {
          scene: '_km_shopping',
          entry: 0,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 50000,
          maxPages: 30,
          maxPollTicks: 300,
          timeoutMs: 3000,
          onTick: (player) => {
            const input = player.display._input;
            if (input) {
              input.pointerX = 1200;
              input.pointerY = 600;
            }
          },
        });
        assertCleanRun(shopping, '_km_shopping');
        assert.ok(shopping.scenes.has('_km_shopping'));
        assert.ok(shopping.observedCommands.has('46.0') || shopping.observedCommands.has('46.1'));
        assert.ok(shopping.observedCommands.has('92.0'));
        assert.ok(shopping.cmds > 100);

        const recordMenu = await runScene(game, files, getG00Meta, {
          scene: '__sys_menu_record00',
          entry: 0,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 8000,
          maxPages: 20,
          maxPollTicks: 160,
          timeoutMs: 2000,
        });
        assertCleanRun(recordMenu, '__sys_menu_record00');
        assert.ok(recordMenu.scenes.has('__sys_menu_record01'));
        const record01 = await runScene(game, files, getG00Meta, {
          scene: '__sys_menu_record01',
          entry: 0,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 8000,
          maxPages: 20,
          maxPollTicks: 160,
          timeoutMs: 2000,
        });
        assertCleanRun(record01, '__sys_menu_record01');
        assert.ok(record01.scenes.has('__sys_system_call'));

        const record02 = await invokeExports(game, files, getG00Meta, [
          {scene: '__sys_menu_record02', label: '$record_init'},
          {scene: '__sys_menu_record02', label: '$set_record_word'},
          {scene: '__sys_menu_record02', label: '$get_record_rate'},
          {scene: '__sys_menu_record02', label: '$disp_record', args: [0]},
          {scene: '__sys_menu_record02', label: '$disp_record', args: [1]},
          {scene: '__sys_menu_record02', label: '$record_reserve', args: [0]},
          {scene: '__sys_menu_record02', label: '$record_action', args: [[38, 2, -1, 300]]},
        ]);
        assert.deepEqual(record02.errors, []);
        assert.equal(record02.unhandled, 0);
        assert.equal(record02.unhandledProperties, 0);

        const extras = await runScene(game, files, getG00Meta, {
          scene: '__sys_extra_main',
          entry: 0,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 25000,
          maxPages: 20,
          maxPollTicks: 200,
          timeoutMs: 2500,
        });
        assertCleanRun(extras, '__sys_extra_main');
        assert.ok(extras.scenes.has('__sys_extra_main'));
        assert.ok(extras.scenes.has('__sys_extra_chara'));
        const chara = await invokeExports(game, files, getG00Meta, [
          {scene: '__sys_extra_chara', label: '$$chara_page_init'},
          {scene: '__sys_extra_chara', label: '$$chara_page_construct'},
          {scene: '__sys_extra_chara', label: '$$chara_page_disp'},
          {scene: '__sys_extra_chara', label: '$$chara_menu_put'},
          {scene: '__sys_extra_chara', label: '$$chara_wipe_copy_off'},
          {scene: '__sys_extra_chara', label: '$$chara_disp_off'},
          {scene: '__sys_extra_chara', label: '$$chara_disp_on'},
        ]);
        assert.deepEqual(chara.errors, []);
        assert.equal(chara.unhandled, 0);

        const cgtableScene = await runScene(game, files, getG00Meta, {
          scene: '__sys_cgtable',
          entry: 0,
          choicePick: 0,
          seedFlags: fullSeed,
          maxCommands: 1000,
          maxPages: 8,
          maxPollTicks: 100,
          timeoutMs: 1500,
        });
        assertCleanRun(cgtableScene, '__sys_cgtable');

        // CGM v2 real file, cg_info / _cgdiff databases and r78/r105 commands.
        const cgPlayer = createHeadlessPlayer(game, files, getG00Meta, {});
        await cgPlayer.loadCgTable();
        const cgCall = (p, args = []) =>
          cgPlayer.command({path: p, args, named: [], scene: 'test', line: 1});
        const cgmRaw = await files.get('dat/mode.cgm').read();
        const cgm = parseCgTable(cgmRaw);
        assert.equal(cgm.version, 2);
        assert.equal(cgm.entries.length, 304);
        assert.equal(cgPlayer.cgTable.size, 304);
        assert.equal(await cgCall([78, 4]), 304);
        assert.equal(await cgCall([78, 1], ['evak_01a']), 0);
        assert.equal(await cgCall([78, 10], [0]), 'EVAK_01A');
        for (const [index, file] of [
          [7, 'cg_info.dbs'],
          [25, '_cgdiff.dbs'],
        ]) {
          const source = files.get(`dat/${file}`);
          const dbs = new SiglusDbs(await source.read(0, source.size));
          for (const column of dbs.columns)
            assert.equal(
              await cgCall([105, -1, index, 4], [column.id]),
              dbs.checkColumn(column.id),
            );
          const first = dbs.rowIds[0];
          for (const column of dbs.columns) {
            if (column.typeCode === 0x56)
              assert.equal(
                await cgCall([105, -1, index, 0], [first, column.id]),
                dbs.getNum(first, column.id),
              );
            else if (column.typeCode === 0x53)
              assert.equal(
                await cgCall([105, -1, index, 1], [first, column.id]),
                dbs.getStr(first, column.id),
              );
          }
          const diffName = dbs.getStr(first, 0);
          assert.equal(await cgCall([105, -1, index, 6], [0, diffName]), 0);
        }

        for (const [pick, expectedCommand] of [
          [0, '63.314'],
          [1, '63.315'],
          [2, null],
        ]) {
          const capture = await runScene(game, files, getG00Meta, {
            scene: 'smp_capture',
            entry: 0,
            choicePick: pick,
            seedFlags: fullSeed,
            maxCommands: 260,
            maxPages: 20,
            maxPollTicks: 40,
            timeoutMs: 1500,
          });
          assert.equal(capture.runtimeError, null, `smp_capture pick ${pick}`);
          assert.equal(capture.unhandledCmds, 0);
          assert.equal(capture.unhandledProps, 0);
          if (expectedCommand)
            assert.ok(
              capture.observedCommands.has(expectedCommand),
              `smp_capture ${pick} uses ${expectedCommand}`,
            );
          else
            assert.ok(capture.observedCommands.has('19'), 'smp_capture flag branch exercises sel');
          assert.deepEqual(
            capture.missingGraphics.sort(),
            ['BG001', 'cgm_ak10'],
            'retail-absent developer capture harness images',
          );
        }
        const deadCapture = await runScene(game, files, getG00Meta, {
          scene: 'smp_capture',
          entry: 0,
          choicePick: 3,
          seedFlags: fullSeed,
          maxCommands: 260,
          maxPages: 20,
          maxPollTicks: 40,
          timeoutMs: 1500,
        });
        assert.match(String(deadCapture.runtimeError), /Missing Siglus scene smp_top/);
        assert.equal(deadCapture.unhandledCmds, 0);
      },
    );
  },
);
