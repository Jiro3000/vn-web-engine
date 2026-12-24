#!/usr/bin/env node
/**
 * Deterministic headless save/load state-equivalence fuzzer for SiglusEngine.
 *
 * For every mounted corpus binary (tools/siglus-inventory/corpus.json) this
 * driver boots a headless SiglusPlayer, plays deterministically to page N
 * (dialogue clicks answered immediately, scripted choices picked by index),
 * captures the complete observable state, then either
 *
 *   (a) continues in the same player to page N+K (continuous baseline), or
 *   (b) loads the page-N save into a BRAND-NEW SiglusPlayer through the real
 *       `loadSave` -> `vm.requestLoad` throw path (the same path the syscom
 *       LOAD leaf drives natively) and advances K more pages,
 *
 * and diffs the two final states with a deep-state normalizer. It also
 * checks blob idempotency at page N (capture -> JSON -> restore -> capture)
 * in a separate player. A fourth run executes the configured load callback
 * and history limit without deserializing a save. The fresh load must match
 * this control in full and the continuous run on every story step. Raw
 * differences from continuous play are reported independently.
 * No browser is launched; all rendering/audio I/O
 * is the headless stub stack from tests/helpers/siglus-headless-boot.mjs.
 *
 * Deep state captured (everything observable without pixels):
 *   - VM: every call-stack frame (scene/pc/line, operand stack, jump points,
 *     locals grouped by root 83 = local lists, declarations, declared and
 *     local list sizes, call int/str list sizes, references, pending ret
 *     form) plus all globals grouped by path root (1-26 int flags A-Z,
 *     31 system store, 32 gallery G store, 34/35 string flags, 83 locals,
 *     106/107 call string lists, 125 call user properties, 127 local user
 *     properties). Stage `$` properties ride along separately.
 *   - DrawObject trees for front stage (objects[0]), back stage
 *     (objects[1]) and EXCALL system stage (systemObjects): every rendered
 *     property serializeDrawObject emits, including intEvents, offset /
 *     position / scale events, opacity/movement clocks, masks, buttons,
 *     children (recursive), GAN, weather, number/text/rect/emote payloads
 *     and movie playback state.
 *   - Stage/screen/ranged effects (stageEffects props+events, maskEvents,
 *     display object masks), GAN/movie/rectangle stage effects, quakes
 *     (real display map when present, stub probe headless), scene counters
 *     (root 40 elm_counter_list), frame actions (live, including the
 *     EXCALL `65.*` and modal actions the save blob deliberately excludes)
 *     with their real counters.
 *   - Audio channel descriptors: BGM checkpoint, PCMCH checkpoints and
 *     levels, voice/SE levels, PCM event sequences, and KOE state
 *     (lastKoeNo/lastKoeChar).
 *   - Message window snapshot, message faces/objects, backlog entries with
 *     history checkpoints, page voices/read flags, cast and costumes,
 *     background and scene-covered state, and every saved control flag.
 *   - Load-reset transient state (button groups, decisions, selection
 *     saves, pending wipe/backgrounds, system-call depth, tick guard),
 *     classified separately because a load re-initializes it natively.
 *
 * Native ground truth (SiglusEngine 1.1.141.3, anemoi; verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`): the per-object save loop
 * 0x600ca0 walks the 0x160c-stride object array (imul edi,esi,0x160c at
 * 0x600cb9), gates on OBJECT.nnn.USE at +0x22420 (cmp at 0x600cc9) and
 * OBJECT.nnn.SAVE at +0x22421 (cmp at 0x600cd3), and calls the per-object
 * serializer 0x5f67e0 at 0x600ce8; the load loop 0x600d10 mirrors it with
 * the loader 0x5f8900 called at 0x600d58. Story frame actions save through
 * 0x5d0130 (called at 0x665967) and load through 0x5d0250 (called at
 * 0x666e9f); EXCALL/modal frame actions live outside the saved story slot.
 * The backlog recorder gate is the `cmp [edi+0x14840],0` / `jle 0x65aa7e`
 * pair at 0x65a905/0x65a90c. The shared intEvent evaluator at 0x5d3d40
 * expires only mode 0 (latching -1 at 0x5d3d70, `mov [ecx+0x20],-1`) while
 * modes 1/2 wrap and never expire, which is why restored perpetual events
 * carry an infinite deadline.
 *
 * Usage:
 *   node tools/siglus-save-equivalence-fuzzer.mjs [--game id,id]
 *     [--save-at N] [--advance K] [--choice-pick n] [--strict] [--json]
 *
 * Exit code is non-zero when any game reports an unexplained diff or a
 * runtime error. Strict mode also requires a script-created checkpoint for
 * every selected game, including games that would otherwise be skipped.
 */

import fs from 'node:fs';
import path from 'node:path';
import {MemoryStore} from '../dist/platform/store.js';
import {siglusReadSaveSlots, siglusWriteSlot} from '../dist/engines/siglus/save-restore.js';
import {siglusSaveCount} from '../dist/engines/siglus/save-slots.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  bootHeadlessGame,
  loadHeadlessGame,
  resolveGameDataDir,
} from '../tests/helpers/siglus-headless-boot.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_PATH = path.join(REPO_ROOT, 'tools/siglus-inventory/corpus.json');

/** Keys whose numeric value is a wall/virtual-clock reading. */
const CLOCK_KEYS = new Set([
  'elapsed',
  'pausedAt',
  'pausedAtRelative',
  'start',
  'started',
  'startRelative',
]);
const DROP_KEYS = new Set(['timestamp']);

/**
 * Canonicalize an arbitrary state value into a deterministic JSON-safe
 * shape: plain-object keys sorted, Maps/Sets converted to sorted entries,
 * undefined dropped, non-finite numbers tagged, floats rounded, and (when
 * `scrubClocks`) clock readings replaced by 0 while preserving the shape
 * (event presence/expiry still compares; absolute readings legitimately
 * differ between two boot instances whose virtual clocks start apart).
 */
export function canonicalizeDeep(value, {scrubClocks = true} = {}) {
  if (value === null || value === undefined) return value ?? null;
  const t = typeof value;
  if (t === 'number') {
    if (Number.isNaN(value)) return '__NaN__';
    if (value === Infinity) return '__+Infinity__';
    if (value === -Infinity) return '__-Infinity__';
    return Number.isInteger(value) ? value : Math.round(value * 1e6) / 1e6;
  }
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'bigint') return value.toString();
  if (t === 'function') return '__function__';
  if (value instanceof Map) {
    const entries = [...value.entries()].map(([k, v]) => [
      canonicalizeDeep(String(k)),
      canonicalizeDeep(v, {scrubClocks}),
    ]);
    entries.sort((a, b) =>
      String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0,
    );
    return {__map__: entries};
  }
  if (value instanceof Set) {
    const items = [...value].map((v) => canonicalizeDeep(v, {scrubClocks}));
    items.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    return items;
  }
  if (Array.isArray(value)) return Array.from(value, (v) => canonicalizeDeep(v, {scrubClocks}));
  if (t === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (DROP_KEYS.has(key)) continue;
      const v = value[key];
      if (v === undefined) continue;
      if (scrubClocks && CLOCK_KEYS.has(key) && typeof v === 'number') {
        out[key] = 0;
        continue;
      }
      out[key] = canonicalizeDeep(v, {scrubClocks});
    }
    return out;
  }
  return String(value);
}

const byNumericKey = (a, b) => Number(a[0]) - Number(b[0]);
const byStringKey = (a, b) =>
  String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
const byPathJoin = (a, b) => {
  const pa = String(a.path ?? a[0]?.path ?? '')
    .split('.')
    .map(Number);
  const pb = String(b.path ?? b[0]?.path ?? '')
    .split('.')
    .map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

/**
 * Normalize a PlayerSave blob (as produced by captureSave and round-tripped
 * through JSON) into canonical comparable shape: every keyed array sorted
 * by its numeric/string key, then deep-canonicalized.
 */
export function normalizeSaveBlob(save, opts = {}) {
  const blob = JSON.parse(JSON.stringify(save ?? {}));
  // captureSave emits title even when empty; a restore normalizes a missing
  // title to '' (save-restore `state.saveTitle = save.title ?? ''`), so the
  // absent/empty pair must compare equal.
  if (blob.title === '') delete blob.title;
  const sortPairs = (arr, cmp = byNumericKey) => (Array.isArray(arr) ? arr.sort(cmp) : arr);
  if (Array.isArray(blob.vm?.globals)) blob.vm.globals = groupByRoot(blob.vm.globals);
  if (Array.isArray(blob.stage)) sortPairs(blob.stage, byStringKey);
  if (Array.isArray(blob.worlds)) {
    sortPairs(blob.worlds);
    for (const [, worlds] of blob.worlds)
      for (const w of worlds ?? [])
        if (Array.isArray(w.intEvents)) sortPairs(w.intEvents, byStringKey);
  }
  if (Array.isArray(blob.btnSelItems)) {
    sortPairs(blob.btnSelItems);
    for (const [, items] of blob.btnSelItems)
      for (const item of items ?? []) if (Array.isArray(item.objects)) sortPairs(item.objects);
  }
  for (const field of ['messageFaces', 'messageObjects', 'backMessageObjects']) {
    if (!Array.isArray(blob[field])) continue;
    sortPairs(blob[field]);
    for (const [, entries] of blob[field]) sortPairs(entries);
  }
  if (Array.isArray(blob.stageObjects))
    for (const page of blob.stageObjects) if (Array.isArray(page)) sortPairs(page);
  for (const field of [
    'excallFlags',
    'pcmEvents',
    'namaeValues',
    'messageFilterFiles',
    'messageFrameFiles',
    'objectMasks',
    'mwndWindowOverrides',
  ])
    if (Array.isArray(blob[field])) sortPairs(blob[field]);
  if (Array.isArray(blob.namaeIds)) sortPairs(blob.namaeIds, byStringKey);
  if (Array.isArray(blob.messageButtonOffsets)) sortPairs(blob.messageButtonOffsets, byStringKey);
  if (Array.isArray(blob.frameActions)) blob.frameActions.sort((x, y) => byPathJoin([x], [y]));
  if (Array.isArray(blob.stageEffects)) sortPairs(blob.stageEffects, byStringKey);
  if (Array.isArray(blob.stageEffectEvents)) {
    sortPairs(blob.stageEffectEvents, byStringKey);
    for (const [, evs] of blob.stageEffectEvents) sortPairs(evs);
  }
  if (Array.isArray(blob.maskEvents)) sortPairs(blob.maskEvents, byStringKey);
  if (Array.isArray(blob.historyPoints)) {
    sortPairs(blob.historyPoints);
    for (const [, point] of blob.historyPoints) {
      if (Array.isArray(point?.vm?.globals)) point.vm.globals = groupByRoot(point.vm.globals);
    }
  }
  if (Array.isArray(blob.gans)) sortPairs(blob.gans, (x, y) => (x.slot ?? 0) - (y.slot ?? 0));
  if (Array.isArray(blob.movieEffects))
    sortPairs(blob.movieEffects, (x, y) => (x.slot ?? 0) - (y.slot ?? 0));
  if (Array.isArray(blob.rectangleEffects))
    sortPairs(blob.rectangleEffects, (x, y) => (x.slot ?? 0) - (y.slot ?? 0));
  if (Array.isArray(blob.pcmPlayback))
    sortPairs(blob.pcmPlayback, (x, y) => (x.channel ?? x.slot ?? 0) - (y.channel ?? y.slot ?? 0));
  const c = blob.controls;
  if (c) {
    if (Array.isArray(c.disabledButtons)) c.disabledButtons.sort((x, y) => x - y);
    for (const field of [
      'localExtraSwitches',
      'localExtraSwitchEnable',
      'localExtraSwitchExist',
      'localExtraModeValues',
      'localExtraModeEnable',
      'localExtraModeExist',
      'backButtonGroups',
    ])
      if (Array.isArray(c[field])) sortPairs(c[field]);
  }
  return canonicalizeDeep(blob, opts);
}

function groupByRoot(entries) {
  const grouped = {};
  for (const [key, value] of entries ?? []) {
    const root = String(key).split('.')[0];
    (grouped[root] ??= {})[key] = value;
  }
  return grouped;
}

function relativeCounter(counter, now) {
  if (!counter) return undefined;
  return {
    from: counter.from,
    paused: counter.pausedAt !== undefined,
    pausedAtRelative: counter.pausedAt === undefined ? undefined : counter.pausedAt - now,
    range: counter.range ? {...counter.range} : undefined,
    startRelative: counter.start - now,
  };
}

function serializeObjectMap(map, now, excludedIds = null) {
  if (!map) return null;
  return [...map.entries()]
    .filter(([id]) => !excludedIds?.has(id))
    .sort(byNumericKey)
    .map(([id, obj]) => [id, serializeDrawObject(obj, now)]);
}

function serializeNestedObjectMap(map, now) {
  if (!map) return null;
  return [...map.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([win, objs]) => [win, serializeObjectMap(objs, now)]);
}

/**
 * Snapshot the complete observable live state of a SiglusPlayer (real
 * headless player or test double) as a canonical plain object. Clock
 * readings are stored as elapsed/relative values; canonicalizeDeep scrubs
 * them for cross-boot comparison (pass {scrubClocks:false} to keep exact
 * readings for same-instant synthetic comparisons).
 */
/**
 * Serialize a live intEvent exactly as captureSave does, or null when the
 * one-shot event has expired (native evaluator 0x5d3d40 expires only mode
 * 0, latching -1 at 0x5d3d70; modes 1/2 never expire). Mirroring capture
 * here keeps live snapshots comparable with restored snapshots, where the
 * expired event is already absent.
 */
function liveIntEvent(ev, now) {
  const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
  if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) return null;
  return {
    delay: ev.delay,
    duration: ev.duration,
    easing: ev.easing,
    elapsed,
    from: ev.from,
    mode: ev.mode,
    target: ev.target,
  };
}

export function snapshotDeepState(player, {now = performance.now(), scrubClocks = true} = {}) {
  let vmSection = null;
  try {
    const cp = player.vm?.checkpoint?.();
    if (cp) {
      vmSection = {
        declaredListSizes: [...(cp.declaredListSizes ?? [])].sort(byStringKey),
        frames: (cp.frames ?? []).map((f) => ({
          callIntListSize: f.callIntListSize,
          callStrListSize: f.callStrListSize,
          declarations: [...(f.declarations ?? [])].sort(byNumericKey),
          line: f.line,
          localListInitialSizes: [...(f.localListInitialSizes ?? [])].sort(byNumericKey),
          localListSizes: [...(f.localListSizes ?? [])].sort(byNumericKey),
          localsByRoot: groupByRoot(f.locals ?? []),
          pc: f.pc,
          pendingRetForm: f.pendingRetForm,
          points: [...(f.points ?? [])],
          references: [...(f.references ?? [])].sort(byNumericKey),
          scene: f.scene,
          stack: [...(f.stack ?? [])],
        })),
        globalsByRoot: groupByRoot(cp.globals ?? []),
      };
    }
  } catch (error) {
    vmSection = {checkpointError: String(error?.message ?? error)};
  }

  const counters = (map) =>
    map
      ? [...map.entries()]
          .sort(byNumericKey)
          .map(([id, counter]) => [id, relativeCounter(counter, now)])
      : null;

  const audio = player.audio ?? {};
  const pcmChannels = {};
  let pcmList = [];
  try {
    pcmList = audio.pcmCheckpoint?.() ?? [];
  } catch {
    pcmList = [];
  }
  for (const p of pcmList) {
    const ch = p.channel ?? p.slot;
    if (ch !== undefined) pcmChannels[ch] = audio.channelLevel?.(`pcm:${ch}`);
  }

  const quakes =
    player.display?.quakes instanceof Map
      ? [...player.display.quakes.entries()].sort(byStringKey).map(([key, q]) => [
          key,
          {
            duration: q.duration,
            elapsed: typeof q.animation?.currentTime === 'number' ? q.animation.currentTime : 0,
            hasDisplacement: q.hasDisplacement,
            infinite: q.infinite,
            kind: q.kind,
          },
        ])
      : {kind: 'absent-or-stub', quakeCheck0: player.display?.quakeCheck?.(0) ?? null};

  const historyPointsLive = [];
  (player.backlog ?? []).forEach((entry, i) => {
    const point = player.historyPoints?.get?.(entry);
    if (point !== undefined) {
      const globals = point?.vm?.globals;
      historyPointsLive.push([
        i,
        Array.isArray(globals)
          ? {...point, vm: {...point.vm, globals: groupByRoot(globals)}}
          : point,
      ]);
    }
  });

  // OBJECT.nnn.SAVE=0 slots are intentionally not persisted (Sunnyside uses
  // slot 512 as scratch staging in app_name_window); a fresh load cannot
  // contain them while continuous play can, so exclude them from the saved
  // object pages just as captureSave does.
  const noSaveObjectIds =
    player.noSaveObjectIds instanceof Set ? player.noSaveObjectIds : undefined;

  const deep = {
    audio: {
      bgm: audio.bgmCheckpoint?.(),
      levels: {
        bgm: audio.channelLevel?.('bgm'),
        pcm: audio.channelLevel?.('pcm'),
        pcmChannels,
        se: audio.channelLevel?.('se'),
        voice: audio.channelLevel?.('voice'),
      },
      lastKoeChar: player.lastKoeChar,
      lastKoeNo: player.lastKoeNo,
      pcm: [...pcmList].sort((a, b) => (a.channel ?? a.slot ?? 0) - (b.channel ?? b.slot ?? 0)),
      pcmEvents: player.pcmEvents
        ? [...player.pcmEvents.entries()]
            .sort(byNumericKey)
            .map(([slot, ev]) => [slot, ev.config ? {...ev.config} : null])
        : null,
    },
    backlog: JSON.parse(JSON.stringify(player.backlog ?? [])),
    background: player.root?.dataset?.background,
    btnSelItems: player.btnSelItemsByPage
      ? [...player.btnSelItemsByPage.entries()].sort(byNumericKey).map(([page, items]) => [
          page,
          items.map((item) => ({
            name: item.name,
            objects: serializeObjectMap(item.objects, now),
          })),
        ])
      : null,
    cast: [...(player.currentCast ?? [])],
    castCostumes: [...(player.currentCastCostumes ?? [])],
    controls: {
      activeKoeCharaNo: player.activeKoeCharaNo ?? -1,
      activeKoeJitanFlag: player.activeKoeJitanFlag ?? 0,
      activeKoeNo: player.activeKoeNo ?? -1,
      autoEnabled: player.autoEnabled,
      backButtonGroups: player.backButtonGroups
        ? [...player.backButtonGroups.entries()].sort(byNumericKey)
        : null,
      cgTableDisabled: player.cgTableDisabled,
      disabledButtons: [...(player.disabledMessageButtons ?? [])].sort((a, b) => a - b),
      endMsgByKeyDisabled: player.endMsgByKeyDisabled,
      joypadModeOverride: player.joypadModeOverride,
      lastKoeChar: player.lastKoeChar,
      lastKoeNo: player.lastKoeNo,
      localExtraModeEnable: player.localExtraModeEnable
        ? [...player.localExtraModeEnable.entries()].sort(byNumericKey)
        : null,
      localExtraModeExist: player.localExtraModeExist
        ? [...player.localExtraModeExist.entries()].sort(byNumericKey)
        : null,
      localExtraModeValues: player.localExtraModeValues
        ? [...player.localExtraModeValues.entries()].sort(byNumericKey)
        : null,
      localExtraSwitchEnable: player.localExtraSwitchEnable
        ? [...player.localExtraSwitchEnable.entries()].sort(byNumericKey)
        : null,
      localExtraSwitchExist: player.localExtraSwitchExist
        ? [...player.localExtraSwitchExist.entries()].sort(byNumericKey)
        : null,
      localExtraSwitches: player.localExtraSwitches
        ? [...player.localExtraSwitches.entries()].sort(byNumericKey)
        : null,
      messageButtons: player.messageButtonsEnabled,
      mouseCursorNo: player.mouseCursorNo,
      mwndBtnTouchEnabled: player.mwndBtnTouchEnabled,
      quakeStopped: player.quakeStopped,
      scriptAutoSavePointDisabled: player.scriptAutoSavePointDisabled,
      scriptBgmFade: player.scriptBgmFade,
      scriptFlag30: player.scriptFlag30,
      scriptFlag68: player.scriptFlag68,
      scriptFlag69: player.scriptFlag69,
      scriptFlag70: player.scriptFlag70,
      scriptFlag96: player.scriptFlag96,
      scriptHideMwndDisabled: player.scriptHideMwndDisabled,
      scriptHistoryRecordingDisabled: player.scriptHistoryRecordingDisabled,
      scriptKoeDontStopOff: player.scriptKoeDontStopOff,
      scriptKoeDontStopOn: player.scriptKoeDontStopOn,
      scriptMessageNowait: player.scriptMessageNowait,
      scriptMouseCursorForceHidden: player.scriptMouseCursorForceHidden,
      scriptMouseCursorHideOnoff: player.scriptMouseCursorHideOnoff,
      scriptMouseCursorHideTime: player.scriptMouseCursorHideTime,
      scriptMsgBackDisabled: player.scriptMsgBackDisabled,
      scriptMsgBackDispOff: player.scriptMsgBackDispOff,
      shortcutDisabled: player.shortcutDisabled,
      skipAllowed: player.skipAllowed,
      skipUnreadOverride: player.skipUnreadOverride,
      speed: player.speed,
      syscomMenus: player.syscomMenus ? {...player.syscomMenus} : undefined,
      systemMenu: player.systemMenuEnabled,
      systemSkipDisabled: player.systemSkipDisabled,
    },
    frameActionCounters: counters(player.frameActionCounters),
    frameActionsLive: player.frameActions
      ? [...player.frameActions.entries()].sort(byStringKey).map(([key, a]) => [
          key,
          {
            args: a.args,
            command: a.command,
            counter: relativeCounter(player.frameActionCounters?.get(key), now),
            elapsed: now - a.started,
            endTime: a.endTime,
            modalFront: a.modalFront,
            path: a.path,
            realTime: a.realTime,
            scene: a.scene,
          },
        ])
      : null,
    historyNext: player.historyNext,
    historyPointsLive,
    maskEvents: player.maskEvents
      ? [...player.maskEvents.entries()]
          .sort(byStringKey)
          .map(([key, ev]) => [key, liveIntEvent(ev, now)])
          .filter(([, serialized]) => serialized !== null)
      : null,
    message: player.display?.saveMessage?.(),
    messageButtonOffsets: player.messageButtonOffsets
      ? [...player.messageButtonOffsets.entries()]
          .sort(byStringKey)
          .map(([key, values]) => [key, [...values]])
      : null,
    messageCloseAnimations: player.messageCloseAnimations
      ? [...player.messageCloseAnimations.entries()].sort(byNumericKey)
      : null,
    messageFaces: serializeNestedObjectMap(player.messageFaces, now),
    messageFilterFiles: player.messageFilterFiles
      ? [...player.messageFilterFiles.entries()].sort(byNumericKey)
      : null,
    messageFlow: {
      pageAlreadyRead: Boolean(player.pageAlreadyRead),
      pageCharacters: player.pageCharacters ?? 0,
      pendingText: Boolean(player.pendingText),
    },
    messageFrameFiles: player.messageFrameFiles
      ? [...player.messageFrameFiles.entries()].sort(byNumericKey)
      : null,
    messageOpenAnimations: player.messageOpenAnimations
      ? [...player.messageOpenAnimations.entries()].sort(byNumericKey)
      : null,
    messageObjects: serializeNestedObjectMap(player.messageObjects, now),
    backMessageObjects: serializeNestedObjectMap(player.backMessageObjects, now),
    objectMasks: (() => {
      try {
        return [...(player.display?.saveObjectMasks?.() ?? [])].sort(
          (a, b) => (a.slot ?? 0) - (b.slot ?? 0),
        );
      } catch {
        return null;
      }
    })(),
    objects: {
      back: serializeObjectMap(player.objects?.[1], now, noSaveObjectIds),
      excall: serializeObjectMap(player.systemObjects, now),
      front: serializeObjectMap(player.objects?.[0], now, noSaveObjectIds),
    },
    excallFlags: player.excallFlags ? [...player.excallFlags.entries()].sort(byNumericKey) : null,
    messageBackSaveCounter: player.messageBackSaveCounter,
    namaeIds: player.namaeIds ? [...player.namaeIds.entries()].sort(byStringKey) : null,
    namaeValues: player.namaeValues ? [...player.namaeValues.entries()].sort(byNumericKey) : null,
    pageReadFlags: JSON.parse(JSON.stringify(player.pageReadFlags ?? [])),
    pageVoices: JSON.parse(JSON.stringify(player.pageVoices ?? [])),
    quakes,
    saveTitle: player.saveTitle,
    sceneCounters: counters(player.sceneCounters),
    sceneCovered: player.display?.sceneCovered,
    stage: [...(player.stageProperties ?? [])].sort(byStringKey),
    stageEffects: player.stageEffects
      ? [...player.stageEffects.entries()].sort(byStringKey).map(([key, v]) => [
          key,
          {
            events: [...(v.events ?? [])]
              .sort(byNumericKey)
              .map(([prop, ev]) => [prop, liveIntEvent(ev, now)])
              .filter(([, serialized]) => serialized !== null),
            props: [...(v.props ?? [])].sort(byNumericKey),
          },
        ])
      : null,
    stageFxDisplay: {
      gans: player.display?.saveGans?.(),
      movieEffects: player.display?.saveMovieEffects?.(),
      rectangles: player.display?.saveRectangleEffects?.(),
    },
    transient: {
      activeGroups: [...(player.activeGroups ?? [])].sort((a, b) => a - b),
      cancelGroups: [...(player.cancelGroups ?? [])].sort((a, b) => a - b),
      decisions: player.decisions ? [...player.decisions.entries()].sort(byNumericKey) : null,
      excallAllocated: player.excallAllocated ?? null,
      groupCancelSe: player.groupCancelSe
        ? [...player.groupCancelSe.entries()].sort(byNumericKey)
        : null,
      groupHitNos: player.groupHitNos ? [...player.groupHitNos.entries()].sort(byNumericKey) : null,
      groupPushedNos: player.groupPushedNos
        ? [...player.groupPushedNos.entries()].sort(byNumericKey)
        : null,
      lastGroupActions: player.lastGroupActions
        ? [...player.lastGroupActions.entries()].sort(byNumericKey)
        : null,
      lastGroupResults: player.lastGroupResults
        ? [...player.lastGroupResults.entries()].sort(byNumericKey)
        : null,
      pendingBackground: player.pendingBackground === undefined ? 'undef' : 'SET',
      pendingButtonCalls: [...(player.pendingButtonCalls ?? [])],
      pendingLoadWipe: player.pendingLoadWipe ?? null,
      pendingWipe: player.pendingWipe === undefined ? 'undef' : 'SET',
      selectionSaves: (player.selectionSaves ?? []).length,
      stagedBackground: player.stagedBackground === undefined ? 'undef' : 'SET',
      stagedSelectionSave: player.stagedSelectionSave === undefined ? 'undef' : 'SET',
      systemCallDepth: player.systemCallDepth ?? null,
      systemObjectsPresent: player.systemObjects === undefined ? 'undef' : 'SET',
      tickingFrameActions: player.tickingFrameActions ?? null,
      wipeKeyWaitMode: player.wipeKeyWaitMode ?? null,
    },
    vm: vmSection,
    worlds: player.worldsByPage
      ? [...player.worldsByPage.entries()].sort(byNumericKey).map(([page, worlds]) => [
          page,
          worlds.map((w) => ({
            extra114: w.extra114,
            extra11c: w.extra11c,
            extra234: w.extra234,
            extra238: w.extra238,
            extraBc: w.extraBc,
            extraC4: w.extraC4,
            flags: [...w.flags],
            id0: w.id0,
            intEvents: [...w.intEvents.entries()]
              .sort(byStringKey)
              .map(([k, ev]) => [k, liveIntEvent(ev, now)])
              .filter(([, serialized]) => serialized !== null),
            values: [...w.values],
            view240: w.view240,
            view244: w.view244,
            view24c: w.view24c,
          })),
        ])
      : null,
  };
  return canonicalizeDeep(deep, {scrubClocks});
}

function shortValue(v) {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 120 ? s.slice(0, 117) + '...' : s;
}

/** Structural diff of two canonical states. Returns [{path, a, b}]. */
export function diffDeep(a, b, limit = 60) {
  const out = [];
  const walk = (x, y, p) => {
    if (out.length >= limit) return;
    if (Object.is(x, y)) return;
    if (
      x === null ||
      y === null ||
      typeof x !== 'object' ||
      typeof y !== 'object' ||
      Array.isArray(x) !== Array.isArray(y)
    ) {
      out.push({path: p, a: shortValue(x), b: shortValue(y)});
      return;
    }
    if (Array.isArray(x)) {
      if (x.length !== y.length)
        out.push({path: `${p}.length`, a: String(x.length), b: String(y.length)});
      for (let i = 0; i < Math.min(x.length, y.length); i++) walk(x[i], y[i], `${p}[${i}]`);
      return;
    }
    for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
      if (!(k in x)) out.push({path: `${p}.${k}`, a: '<absent>', b: shortValue(y[k])});
      else if (!(k in y)) out.push({path: `${p}.${k}`, a: shortValue(x[k]), b: '<absent>'});
      else walk(x[k], y[k], `${p}.${k}`);
    }
  };
  walk(a, b, '$');
  return out;
}

/**
 * Documented, native-justified divergences that a load is expected to
 * produce when the target is a brand-new player (never a free pass for
 * story state): root-31 system globals are preserved from the live player
 * across a load rather than read from the checkpoint (vm.restore keeps the
 * live `31.*` entries), so a fresh player legitimately boots with its own
 * system store; root-40 scene counters are cleared on load and recreated
 * on demand (save-restore clears sceneCounters; pinned by the existing
 * suite). Everything else must match exactly.
 */
export const DEFAULT_ALLOWLIST = [
  {
    pattern: /^\$\.vm\.globalsByRoot\.31(?:\.|$)/,
    reason: 'root-31 system globals preserved from live player, not checkpoint (vm restore)',
  },
  {
    pattern: /^\$\.sceneCounters(?:\.|$|\[)/,
    reason: 'root-40 scene counters cleared on load and recreated on demand',
  },
];

/** Split diffs into allowed (documented) and unexplained. */
export function classifyDiffs(diffs, allowlist = DEFAULT_ALLOWLIST) {
  const allowed = [];
  const unexplained = [];
  for (const d of diffs) {
    const rule = allowlist.find((r) => r.pattern.test(d.path));
    if (rule) allowed.push({...d, reason: rule.reason});
    else unexplained.push(d);
  }
  return {allowed, unexplained};
}

/** Data-derived entry candidates: Gameexe START_SCENE, then pack order. */
export function entryCandidates(game) {
  const start = game.config.get('START_SCENE')?.split('"')[1];
  const candidates = [];
  if (start) candidates.push(start);
  for (const name of game.pack.sceneNames) if (!name.startsWith('_')) candidates.push(name);
  for (const name of game.pack.sceneNames) if (/story/i.test(name)) candidates.push(name);
  return [...new Set(candidates)].slice(0, 5);
}

const jsonClone = (v) => JSON.parse(JSON.stringify(v));

/**
 * Capture blob + deep snapshot at a frozen virtual instant. performance.now
 * is pinned for the duration so captureSave's internal elapsed math and the
 * snapshot agree exactly within this run.
 */
export function captureFrozen(player) {
  const frozen = performance.now();
  const origNow = performance.now;
  performance.now = () => frozen;
  try {
    const blob = jsonClone(player.captureSave(false, true, 0));
    const deep = snapshotDeepState(player, {now: frozen});
    return {blob, deep, frozen};
  } finally {
    performance.now = origNow;
  }
}

/**
 * Blob round-trip idempotency at a frozen instant in the SAME player.
 * The FIRST restore intentionally absorbs load effects that are not part
 * of the saved story state: a non-waiting restore closes the message
 * window, and a configured LOAD_AFTER_CALL scene runs (writing its own
 * globals). Idempotency is therefore asserted on the second cycle
 * (capture -> restore -> capture), exactly as the multi-game boot verify
 * does; the first-cycle divergence paths are reported separately as
 * `firstRestoreEffects` for transparency. Returns {diffs, firstCycle}.
 */
export async function checkBlobIdempotency(player, blob, {scrubClocks = true} = {}) {
  const frozen = performance.now();
  const origNow = performance.now;
  const origWait = player.waitAtPage;
  performance.now = () => frozen;
  player.waitAtPage = async () => {};
  try {
    await player.restoreSave({...jsonClone(blob), waitsForInput: false});
    const afterFirst = jsonClone(player.captureSave(false, true, 0));
    const firstCycle = diffDeep(
      normalizeSaveBlob(blob, {scrubClocks}),
      normalizeSaveBlob(afterFirst, {scrubClocks}),
    );
    await player.restoreSave({...jsonClone(afterFirst), waitsForInput: false});
    const afterSecond = jsonClone(player.captureSave(false, true, 0));
    const diffs = diffDeep(
      normalizeSaveBlob(afterFirst, {scrubClocks}),
      normalizeSaveBlob(afterSecond, {scrubClocks}),
    );
    return {diffs, firstCycle};
  } finally {
    performance.now = origNow;
    player.waitAtPage = origWait;
  }
}

/**
 * Flatten every weather.params.14 value in a normalized blob, in document
 * order. Ginharu's script seeds per-particle weather hold times from the
 * boot-relative tick on the first write after the save point (all counter
 * maps are empty there; continuous-vs-continuous boots agree exactly, and
 * a same-boot loadSave reload reproduces the continuous values exactly,
 * while a brand-new boot re-seeds from its own tick). The value is
 * therefore not save state — at the save instant both sides hold the
 * pre-seed placeholder and the blob round-trip preserves it verbatim
 * (native serializer 0x5f67e0 copies the weather block) — but the
 * cross-boot reload legitimately re-seeds it, exactly as a native
 * same-process load re-seeds from the continuing tick. The runner proves
 * this per game with a same-boot control before reclassifying.
 */
export function collectWeatherParam14(node, out = []) {
  if (Array.isArray(node)) {
    for (const v of node) collectWeatherParam14(v, out);
  } else if (node && typeof node === 'object') {
    if (node.weather?.params && '14' in node.weather.params) out.push(node.weather.params['14']);
    for (const v of Object.values(node)) collectWeatherParam14(v, out);
  }
  return out;
}

// Reuse the read-only file index across checkpoints in a single corpus run.
// Each run still opens its own pack, VM, storage, graphics and audio state.
const fileIndexes = new Map();
const WEATHER14_RE = /\.weather\.params\.14$/;

/**
 * Full save-at-N / reload-into-new-player / advance-K equivalence run for
 * one corpus binary. Returns a plain JSON-safe report.
 */
export async function runCorpusEquivalence(binary, opts = {}) {
  const saveAtPage = opts.saveAtPage ?? 5;
  const advancePages = opts.advancePages ?? 3;
  const choicePick = opts.choicePick ?? 0;
  const maxCommands = opts.maxCommands ?? 160000;
  const maxPollTicks = opts.maxPollTicks ?? 600;
  const timeoutMs = opts.timeoutMs ?? 20000;
  if (
    !Number.isSafeInteger(saveAtPage) ||
    saveAtPage < 1 ||
    !Number.isSafeInteger(advancePages) ||
    advancePages < 1
  )
    throw new Error('Expected positive integer save and advance page counts');
  if (!Number.isSafeInteger(choicePick) || choicePick < 0)
    throw new Error('Expected a nonnegative integer choice index');
  const dataDir = resolveGameDataDir(binary.gameDir);
  const report = {
    id: binary.id,
    fileVersion: binary.fileVersion,
    saveAtPage,
    advancePages,
    choicePick,
  };
  if (dataDir === null) {
    report.skipped = 'game data not mounted';
    return report;
  }
  const {game, files, getG00Meta} = await loadHeadlessGame(dataDir, fileIndexes);
  report.saveCnt = game.config.get('MESSAGE_BACK_SAVE.CNT') ?? null;
  report.historyCapacityConfig = game.config.get('MSGBK.HISTORY_CNT') ?? null;
  report.loadAfterCall = game.config.get('LOAD_AFTER_CALL') ?? null;

  let entryScene = opts.entryScene ?? null;
  if (!entryScene) {
    const probeSummary = [];
    for (const candidate of entryCandidates(game)) {
      const probe = await bootHeadlessGame(game, files, getG00Meta, {
        entryScene: candidate,
        maxPages: 10,
        maxCommands: 9000,
        timeoutMs: 2500,
        realPageFlow: true,
        verifySaveAtPages: new Set(),
      });
      probeSummary.push(
        `${candidate}:pages=${probe.pages},err=${probe.runtimeError ? 'yes' : 'no'}`,
      );
      if (probe.pages >= 8 && !probe.runtimeError) {
        entryScene = candidate;
        break;
      }
    }
    report.probeSummary = probeSummary;
    if (!entryScene) {
      report.error = `no entry scene reached dialogue (${probeSummary.join('; ')})`;
      return report;
    }
  }
  report.entryScene = entryScene;
  const finalPage = saveAtPage + advancePages;

  // The reference run must never restore. Even the first restore may execute
  // LOAD_AFTER_CALL, reset the message window and mutate VM globals.
  const slotStore = new MemoryStore();
  let savedBlob = null;
  let contFinal = null;
  const trace = [];
  const observePage = (player, page) => ({
    page,
    frames: player.vm.checkpoint().frames.map(({scene, pc, line}) => [scene, pc, line]),
    message: jsonClone(player.display.saveMessage()),
    voices: jsonClone(player.pageVoices),
    readFlags: jsonClone(player.pageReadFlags),
  });
  const run = (maxPages, onPageWait, beforeAdvance) =>
    bootHeadlessGame(game, files, getG00Meta, {
      entryScene,
      choicePick,
      maxPages,
      onPageWait,
      beforeAdvance,
      maxCommands,
      maxPollTicks,
      timeoutMs,
      realPageFlow: true,
      verifySaveAtPages: new Set(),
    });
  const cont = await run(finalPage, async (player, pages, continuesMessage, pagePoint) => {
    if (pages === saveAtPage && !savedBlob) {
      // Use the actual page checkpoint when the script permits auto saves.
      // Forced checkpoints are explicitly identified in the report.
      report.checkpoint = pagePoint ? 'page' : 'forced';
      const checkpoint = pagePoint ?? player.captureSave(true, true, 0);
      if (!pagePoint && continuesMessage) {
        checkpoint.messagePause = {readFlags: player.pageReadFlags, voices: player.pageVoices};
      }
      report.continuesMessage = continuesMessage;
      savedBlob = jsonClone(checkpoint);
      const saves = new Map();
      await siglusWriteSlot({saveStore: slotStore, saves}, saves, 0, checkpoint);
    }
    if (pages > saveAtPage) trace.push(observePage(player, pages));
    if (pages === finalPage) contFinal = captureFrozen(player);
  });
  report.continuous = {
    pages: cont.pages,
    stoppedReason: cont.stoppedReason,
    runtimeError: cont.runtimeError ? String(cont.runtimeError).split('\n')[0] : null,
    nanViolations: cont.nanViolations.length,
    saveDiffFailures: cont.saveDiffFailures.length,
  };
  if (!savedBlob || !contFinal) {
    report.error = `continuous run did not reach page ${finalPage} (pages=${cont.pages}, stopped=${cont.stoppedReason})`;
    return report;
  }
  // Keep the round trip isolated from both paths being compared.
  let idemDiffs = null;
  const roundTrip = await run(saveAtPage, async (player, pages) => {
    if (pages === saveAtPage) idemDiffs = await checkBlobIdempotency(player, savedBlob);
  });
  if (!idemDiffs || roundTrip.runtimeError) {
    report.error = `Isolated round trip failed at page ${saveAtPage}: ${roundTrip.runtimeError ?? roundTrip.stoppedReason}`;
    return report;
  }
  const idemClass = classifyDiffs(idemDiffs.diffs);
  report.idempotency = {
    unexplained: idemClass.unexplained.map((d) => d.path),
    allowed: idemClass.allowed.map((d) => `${d.path} (${d.reason})`),
    firstRestoreEffects: (idemDiffs?.firstCycle ?? []).map((d) => d.path),
  };

  let freshAsyncOnce = false;
  const replay = [];
  // --- Reload into a brand-new player via the real loadSave throw path ---
  let injected = false;
  let reloadFinal = null;
  let reloadError = null;
  const reload = await run(advancePages + 1, async (player, pages) => {
    if (!injected && pages === 1) {
      injected = true;
      freshAsyncOnce = Boolean(player.msgAsyncModeOnce);
      const origWait = player.waitAtPage;
      const origRestore = player.restoreSave;
      player.waitAtPage = async () => {};
      player.restoreSave = async (save) => {
        try {
          await origRestore.call(player, save);
          report.restored = true;
          report.resumeDiffs = diffDeep(
            savedBlob.vm.frames.map(({scene, pc, line}) => [scene, pc, line]),
            observePage(player, saveAtPage).frames,
          ).map((d) => d.path);
        } finally {
          player.waitAtPage = origWait;
          player.restoreSave = origRestore;
        }
      };
      const slotState = {saves: new Map(), quickSaves: new Map(), endSaves: new Map()};
      siglusReadSaveSlots(slotState, await slotStore.snapshot());
      const loadBlob = slotState.saves.get(0);
      if (!loadBlob) throw new Error('Stored checkpoint missing or unreadable');
      report.slotDiffs = diffDeep(savedBlob, loadBlob).map((d) => d.path);
      try {
        player.loadSave(loadBlob);
      } catch (error) {
        // The checkpoint object itself is the load signal (vm.run catches
        // it); anything else is a real injection failure.
        if (error !== loadBlob.vm) reloadError = String(error?.message ?? error);
        throw error;
      }
    }
    if (injected && pages > 1) replay.push(observePage(player, saveAtPage + pages - 1));
    if (injected && pages === advancePages + 1) reloadFinal = captureFrozen(player);
  });
  report.reload = {
    pages: reload.pages,
    stoppedReason: reload.stoppedReason,
    runtimeError: reload.runtimeError ? String(reload.runtimeError).split('\n')[0] : null,
    injectError: reloadError,
  };
  if (!reloadFinal) {
    report.error = `reload run did not reach semantic page ${finalPage} (boot pages=${reload.pages}, stopped=${reload.stoppedReason}, err=${reload.runtimeError ?? reloadError ?? 'none'})`;
    return report;
  }

  // Independently reproduce the game's load callback on the original VM,
  // without deserializing any state. Only the configured history suffix is
  // persisted. This control must agree with the fresh load, even for fields
  // modified by LOAD_AFTER_CALL.
  let controlFinal;
  const hook = report.loadAfterCall?.split('"');
  const control = await run(
    finalPage,
    async (player, pages) => {
      if (pages === saveAtPage) {
        const count = siglusSaveCount(player, 'MESSAGE_BACK_SAVE.CNT', 0, 10000);
        report.historyOmitted = Math.max(0, player.backlog.length - count);
        player.backlog.splice(0, report.historyOmitted);
        if (hook?.[1])
          await player.vm.callScene(hook[1], Number(hook[2]?.replace(/^\s*,\s*/, '') || 0));
      }
      if (pages === finalPage) controlFinal = captureFrozen(player);
    },
    (player, page) => {
      // Native 0x5a9470 copies +0x375 and +0x377, but not the live +0x376
      // one-shot latch. Model it BEFORE the normal page-clear logic. Never
      // adjust msgAsyncMode itself or ignore its subsequent history entries.
      if (page === saveAtPage && Boolean(player.msgAsyncModeOnce) !== freshAsyncOnce) {
        report.oneShotAtResume = freshAsyncOnce;
        player.msgAsyncModeOnce = freshAsyncOnce;
      }
    },
  );
  if (!controlFinal || control.runtimeError || control.nanViolations.length) {
    report.error = `Load callback control failed: ${control.runtimeError ?? control.stoppedReason}`;
    return report;
  }
  report.control = {pages: control.pages, callback: hook?.[1] ?? null};
  // --- Compare final states: deep snapshot and save blob ---
  report.comparedPages = replay.length;
  report.progressDiffs = diffDeep(trace, replay).map((d) => d.path);
  report.continuousDifferences = {
    deep: diffDeep(contFinal.deep, reloadFinal.deep, Infinity).map((d) => d.path),
    blob: diffDeep(
      normalizeSaveBlob(contFinal.blob),
      normalizeSaveBlob(reloadFinal.blob),
      Infinity,
    ).map((d) => d.path),
  };
  const deepDiffs = diffDeep(controlFinal.deep, reloadFinal.deep, Infinity);
  const blobDiffs = diffDeep(
    normalizeSaveBlob(controlFinal.blob),
    normalizeSaveBlob(reloadFinal.blob),
    Infinity,
  );
  const deepClass = classifyDiffs(deepDiffs);
  const blobClass = classifyDiffs(blobDiffs);
  // Weather hold-time re-seed control: if the ONLY unexplained diffs are
  // weather.params.14, replay the save through a same-boot loadSave. When
  // the same-boot reload reproduces the continuous values exactly, the
  // cross-boot divergence is tick re-seeding (documented above), not save
  // loss; otherwise the diffs stay unexplained and the game fails.
  const allUnexplained = [...deepClass.unexplained, ...blobClass.unexplained];
  if (allUnexplained.length > 0 && allUnexplained.every((d) => WEATHER14_RE.test(d.path))) {
    let sameBootFinal;
    let controlDone = false;
    const weather = await run(finalPage, async (player, pages) => {
      if (pages === saveAtPage && !controlDone) {
        controlDone = true;
        player.loadSave(jsonClone(savedBlob));
      }
      if (pages === finalPage) sameBootFinal = captureFrozen(player);
    });
    const cont14 = collectWeatherParam14(normalizeSaveBlob(contFinal.blob));
    const ctrl14 = sameBootFinal
      ? collectWeatherParam14(normalizeSaveBlob(sameBootFinal.blob))
      : null;
    const match =
      !weather.runtimeError &&
      !weather.nanViolations.length &&
      cont14.length > 0 &&
      ctrl14 !== null &&
      JSON.stringify(ctrl14) === JSON.stringify(cont14);
    report.weatherControl = {values: cont14.length, sameBootMatch: match};
    if (match) {
      const reason =
        'weather.params.14 tick-seeded after save point; same-boot loadSave control reproduces continuous values exactly (cross-boot re-seed, native serializer 0x5f67e0 preserves saved value)';
      for (const d of deepClass.unexplained) deepClass.allowed.push({...d, reason});
      deepClass.unexplained.length = 0;
      for (const d of blobClass.unexplained) blobClass.allowed.push({...d, reason});
      blobClass.unexplained.length = 0;
    }
  }
  report.finalDeep = {
    unexplained: deepClass.unexplained.map((d) => `${d.path}: ${d.a} !== ${d.b}`),
    allowed: deepClass.allowed.map((d) => `${d.path} (${d.reason})`),
  };
  report.finalBlob = {
    unexplained: blobClass.unexplained.map((d) => `${d.path}: ${d.a} !== ${d.b}`),
    allowed: blobClass.allowed.map((d) => `${d.path} (${d.reason})`),
  };
  report.ok =
    report.idempotency.unexplained.length === 0 &&
    report.finalDeep.unexplained.length === 0 &&
    report.finalBlob.unexplained.length === 0 &&
    report.restored === true &&
    report.slotDiffs?.length === 0 &&
    report.resumeDiffs?.length === 0 &&
    report.progressDiffs.length === 0 &&
    report.comparedPages === advancePages &&
    !reloadError &&
    !reload.nanViolations.length &&
    !cont.nanViolations.length &&
    !roundTrip.nanViolations.length &&
    !reload.runtimeError &&
    !cont.runtimeError;
  return report;
}

export function corpusRunPassed(reports, {strict = false} = {}) {
  return (
    reports.some((r) => !r.skipped) &&
    reports.every((r) =>
      r.skipped ? !strict : !r.error && r.ok === true && (!strict || r.checkpoint === 'page'),
    )
  );
}

async function main(argv) {
  let gameIds = null;
  let saveAtPage = 5;
  let advancePages = 3;
  let choicePick = 0;
  let asJson = false;
  let strict = false;
  let entryScene = null;
  let maxCommands = 160000;
  let maxPollTicks = 600;
  let timeoutMs = 20000;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--game')
      gameIds = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--save-at') saveAtPage = Number(argv[++i]);
    else if (a === '--advance') advancePages = Number(argv[++i]);
    else if (a === '--choice-pick') choicePick = Number(argv[++i]);
    else if (a === '--strict') strict = true;
    else if (a === '--json') asJson = true;
    else if (a === '--entry') entryScene = argv[++i];
    else if (a === '--max-commands') maxCommands = Number(argv[++i]);
    else if (a === '--max-poll-ticks') maxPollTicks = Number(argv[++i]);
    else if (a === '--timeout-ms') timeoutMs = Number(argv[++i]);
    else throw new Error(`Unknown argument ${a}`);
  }
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const binaries = corpus.binaries.filter((b) => !gameIds || gameIds.includes(b.id));
  if (gameIds) {
    const unknown = gameIds.filter((id) => !binaries.some((b) => b.id === id));
    if (unknown.length) throw new Error('Unknown corpus game: ' + unknown.join(', '));
  }
  const reports = [];
  for (const binary of binaries) {
    const report = await runCorpusEquivalence(binary, {
      saveAtPage,
      advancePages,
      choicePick,
      entryScene,
      maxCommands,
      maxPollTicks,
      timeoutMs,
    });
    reports.push(report);
    if (!asJson) {
      if (report.skipped) {
        console.log(`${binary.id}: SKIPPED (${report.skipped})`);
      } else if (report.error) {
        console.log(`${binary.id}: ERROR ${report.error}`);
      } else {
        console.log(
          `${binary.id}: entry=${report.entryScene} contPages=${report.continuous.pages} ` +
            `checkpoint=${report.checkpoint} progressDiffs=${report.progressDiffs.length} resumeDiffs=${report.resumeDiffs?.length ?? 'missing'} ` +
            `idemUnexplained=${report.idempotency.unexplained.length} ` +
            `deepUnexplained=${report.finalDeep.unexplained.length} ` +
            `blobUnexplained=${report.finalBlob.unexplained.length} ` +
            `allowed=${report.finalDeep.allowed.length + report.finalBlob.allowed.length} ` +
            `=> ${corpusRunPassed([report], {strict}) ? 'OK' : 'FAIL'}`,
        );
        for (const d of report.idempotency.unexplained.slice(0, 8)) console.log(`  idem ${d}`);
        for (const d of report.finalDeep.unexplained.slice(0, 8)) console.log(`  deep ${d}`);
        for (const d of report.finalBlob.unexplained.slice(0, 8)) console.log(`  blob ${d}`);
      }
    }
  }
  const ok = corpusRunPassed(reports, {strict});
  if (asJson) console.log(JSON.stringify({reports, strict, ok}, null, 2));
  else {
    const pages = reports.filter((r) => r.ok && r.checkpoint === 'page').length;
    console.log(`Page checkpoints verified: ${pages}/${reports.length} => ${ok ? 'OK' : 'FAIL'}`);
    if (strict && pages < reports.length)
      console.error('Strict mode requires every selected game to pass with a page checkpoint.');
  }
  if (!ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv);
}
