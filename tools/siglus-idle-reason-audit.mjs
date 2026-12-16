#!/usr/bin/env node
/**
 * Headless audit of the Siglus WebGL2 continuous-frame predicate across
 * anemoi's real opening 200 dialogue pages. For every tick where the
 * dirty-loop predicate fires, prints the exact named reason categories
 * and per-object/channel details; then fast-forwards finite events to
 * report how many settled static pages idle at zero reasons.
 *
 * No browser/Chromium and no screenshots: only player state, the
 * frame-clock predicates, and numeric/string diagnostics.
 *
 * Usage:
 *   node tools/siglus-idle-reason-audit.mjs [--pages=200] [--read-ms=600]
 *     [--settle-ms=60000] [--verbose]
 */
import path from 'node:path';
import {
  createHeadlessPlayer,
  loadHeadlessGame,
  resolveGameDataDir,
} from '../tests/helpers/siglus-headless-boot.mjs';
import {orderedObjects} from '../dist/engines/siglus/object-events.js';
import {
  siglusIntEventNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
  siglusWaapiEventNeedsContinuousFrames,
} from '../dist/engines/siglus/display-webgl.js';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from './siglus-sweep-clock.mjs';

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : fallback;
};
const PAGES = argValue('pages', 200);
const READ_MS = argValue('read-ms', 600);
const SETTLE_MS = argValue('settle-ms', 60_000);
const VERBOSE = argv.includes('--verbose');

const corpus = JSON.parse(
  await (
    await import('node:fs/promises')
  ).readFile(new URL('./siglus-inventory/corpus.json', import.meta.url), 'utf8'),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const dataDir = binary ? resolveGameDataDir(binary.gameDir) : null;
if (!dataDir) {
  console.error('anemoi data directory not mounted');
  process.exit(2);
}
const {game, files, getG00Meta} = await loadHeadlessGame(dataDir);
const player = createHeadlessPlayer(game, files, getG00Meta);
await player.loadCgTable();

const ganTables = new Map();
const loadGanTables = async () => {
  const scan = async (object) => {
    const gan = object.gan;
    if (gan?.file && gan.sequence !== undefined) {
      const key = `${gan.file}:${gan.sequence}`;
      if (!ganTables.has(key)) {
        const stem = String(gan.file)
          .toLowerCase()
          .replace(/\.gan$/i, '');
        const source = files.get(`gan/${stem}.gan`);
        if (source) {
          try {
            const frames = readGan(await source.read())[gan.sequence];
            if (frames?.length) ganTables.set(key, frames);
          } catch {}
        }
      }
    }
    for (const child of object.children?.values() ?? []) await scan(child);
  };
  for (const object of player.objects[0].values()) await scan(object);
};

let screenEffect;
let rangedEffects = [];
player.display.setScreenEffect = (value) => {
  screenEffect = value;
};
player.display.setRangedEffects = (effects, message) => {
  rangedEffects = effects ?? [];
  player.display._rangedMessage = message;
};

const describeObject = (object, now, depth = 0, out = []) => {
  if (!object || object.visible === false) return out;
  const prefix = `${'  '.repeat(depth)}${object.name || '<unnamed>'}`;
  for (const [key, event] of object.intEvents ?? []) {
    if (siglusIntEventNeedsContinuousFrames(event, now)) {
      out.push(
        `${prefix} intEvent ${key}(mode=${event.mode},dur=${event.duration},delay=${event.delay})`,
      );
    }
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.x, now))
    out.push(`${prefix} positionEvents.x`);
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.y, now))
    out.push(`${prefix} positionEvents.y`);
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.x, now))
    out.push(`${prefix} scaleEvents.x`);
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.y, now))
    out.push(`${prefix} scaleEvents.y`);
  for (const axis of ['x', 'y']) {
    for (const [slot, event] of object.offsetEvents?.[axis]?.entries?.() ?? []) {
      if (siglusWaapiEventNeedsContinuousFrames(event, now)) {
        out.push(`${prefix} offsetEvents.${axis}[${slot}]`);
        break;
      }
    }
  }
  if (object.horizontalMotion && object.horizontalMotion.savedElapsed === undefined) {
    if (
      now - object.horizontalMotion.started <
      object.horizontalMotion.duration + object.horizontalMotion.delay
    )
      out.push(`${prefix} horizontalMotion`);
  }
  if (
    object.movement &&
    object.movementElapsed === undefined &&
    object.movementStarted !== undefined &&
    object.movement[1] >= 0 &&
    now - object.movementStarted < object.movement[1] + object.movement[2]
  )
    out.push(`${prefix} movement`);
  if (
    object.opacity &&
    object.opacityElapsed === undefined &&
    object.opacityStarted !== undefined &&
    now - object.opacityStarted < object.opacity[1] + object.opacity[2]
  )
    out.push(`${prefix} opacity`);
  if (object.patternCycle && object.patternCycle.count > 1 && object.patternCycle.duration > 0)
    out.push(
      `${prefix} patternCycle(count=${object.patternCycle.count},dur=${object.patternCycle.duration})`,
    );
  if (object.weather && object.weather.mode !== 0 && (object.weather.params?.[0] ?? 0) > 0)
    out.push(`${prefix} weather(mode=${object.weather.mode},count=${object.weather.params[0]})`);
  if (object.gan?.file) out.push(`${prefix} gan(${object.gan.file},loop=${!!object.gan.loop})`);
  for (const child of object.children?.values() ?? []) describeObject(child, now, depth + 1, out);
  return out;
};

const buildContext = () => {
  const masks = new Map();
  for (const entry of player.display.saveObjectMasks?.() ?? []) {
    masks.set(entry.slot, {
      x: entry.x ?? 0,
      y: entry.y ?? 0,
      ...(entry.name !== undefined ? {name: entry.name} : {}),
      ...(entry.xEvent ? {xEvent: entry.xEvent} : {}),
      ...(entry.yEvent ? {yEvent: entry.yEvent} : {}),
    });
  }
  for (const [key, event] of player.maskEvents ?? []) {
    const [slotText, axis] = key.split('.');
    const slot = Number(slotText);
    const entry = masks.get(slot) ?? {x: 0, y: 0};
    if (axis === 'x') entry.xEvent = event;
    else if (axis === 'y') entry.yEvent = event;
    masks.set(slot, entry);
  }
  const effectEvents = [];
  for (const event of screenEffect?.events?.values() ?? []) effectEvents.push(event);
  for (const entry of rangedEffects) {
    for (const event of entry?.value?.events?.values() ?? []) effectEvents.push(event);
  }
  return {
    width: 1920,
    height: 1080,
    stageEffects: player.stageEffects,
    masks,
    effectEvents,
    ganSequences: ganTables,
    excallAllocated: player.excallAllocated,
  };
};

const reasonCounts = new Map();
const tickReasonCounts = new Map();
let continuousTicks = 0;
let idleTicks = 0;
let pages = 0;
let commands = 0;
const settledReasons = new Map();
let settledIdle = 0;

const frameClock = createSweepFrameClock();
player.delay = makeSweepDelay(frameClock, () => {});
player.nextInput = async () => {
  frameClock.advance(SWEEP_FRAME_SLICE_MS);
};
player.waitAudio = async () => 0;
player.waitObjectMovie = async () => 0;
player.playMovie = async () => 0;
player.printMessage = async (text) => {
  player.display.append(text);
};
player.runSelbtn = async () => 0;
player.awaitDecision = async () => 0;
const origCommand = player.command.bind(player);
const origProperty = player.property.bind(player);

player.pageInput = async () => {
  pages++;
  await loadGanTables();
  const objects = orderedObjects(player.objects[0], false);
  const frames = Math.max(1, Math.round(READ_MS / SWEEP_FRAME_SLICE_MS));
  for (let frame = 0; frame < frames; frame++) {
    const now = performance.now();
    const context = buildContext();
    const reasons = siglusSceneContinuousFrameReasons(objects, undefined, now, context);
    if (reasons.length > 0) {
      continuousTicks++;
      for (const reason of reasons) {
        reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
        tickReasonCounts.set(reason, (tickReasonCounts.get(reason) ?? 0) + 1);
      }
      if (VERBOSE) {
        const details = [];
        for (const object of objects) describeObject(object, now, 0, details);
        for (const reason of reasons)
          tickReasonCounts.set(reason, tickReasonCounts.get(reason) ?? 0);
        if (reasonCounts.size) {
          console.log(
            `tick page=${pages} t=${now.toFixed(1)} reasons=${reasons.join(',')} :: ${details.join(' | ') || 'context'}`,
          );
        }
      }
    } else {
      idleTicks++;
    }
    frameClock.advance(SWEEP_FRAME_SLICE_MS);
  }
  frameClock.advance(SETTLE_MS);
  const settled = siglusSceneContinuousFrameReasons(
    objects,
    undefined,
    performance.now(),
    buildContext(),
  );
  for (const reason of settled) settledReasons.set(reason, (settledReasons.get(reason) ?? 0) + 1);
  if (settled.length === 0) settledIdle++;
  if (pages >= PAGES) player.controller.abort(new Error('SWEEP_LIMIT'));
};

player.vm = new SiglusVm(
  game.pack,
  {
    command: async (cmd) => {
      commands++;
      if (commands >= 800_000) player.controller.abort(new Error('SWEEP_LIMIT'));
      return origCommand(cmd);
    },
    property: (property, value) => origProperty(property, value),
    trace: () => {},
    resetStageForMenu: () => player.resetStageForMenu(),
    yieldDelay: () => 0,
    message: (tag) => {
      player.beginMessage();
      if (tag.tag === 'name') player.display.name(tag.value);
      else return player.printMessage(tag.value);
    },
  },
  player.controller.signal,
  {scene: '__sys_menu', entry: 0},
  parseSiglusFlagCounts(game.config),
);
frameClock.install();
let runtimeError = null;
try {
  await player.vm.run('010_プロローグ0702', 0);
} catch (error) {
  if (error?.message !== 'SWEEP_LIMIT') runtimeError = String(error?.stack ?? error);
} finally {
  frameClock.restore();
}
console.log(
  JSON.stringify(
    {
      pages,
      commands,
      readMs: READ_MS,
      settleMs: SETTLE_MS,
      ticks: {continuous: continuousTicks, idle: idleTicks},
      continuousReasons: Object.fromEntries(reasonCounts),
      settledReasons: Object.fromEntries(settledReasons),
      settledIdlePages: settledIdle,
      runtimeError,
    },
    null,
    2,
  ),
);
