import {BlobSource, type ByteSource} from '../../core/source.js';
import {
  siglusGameNow,
  siglusRealNow,
  siglusScheduleClockDeadline,
  type SiglusClockState,
} from './clock.js';
import {SiglusScenePack} from '../../formats/siglus/scene-pack.js';
import type {IndexedDbStore} from '../../platform/store.js';
import {playSiglusVoiceSafe, type SiglusAudioDispatchState} from './audio-dispatch.js';
import {readCaptureBmpFlags} from './capture.js';
import type {SiglusConfiguration} from './configuration.js';
import type {SiglusDisplay} from './display.js';
import {SiglusFlickSampler, siglusFlickScene} from './flick.js';
import {siglusFrameActionState, type SiglusFrameActionState} from './frame-actions.js';
import type {SiglusJoypad} from './joypad.js';
import {parseButtonSe} from './mwnd.js';
import {
  siglusMessageSkipping,
  siglusPageControlsShown,
  siglusRevealRemainingMs,
  siglusRevealVisibleCount,
  type SiglusMwndFlowState,
} from './mwnd-flow.js';
import type {SiglusFrameAction} from './object-events.js';
import {siglusCaptureFileKey} from './save-slots.js';
import type {HistoryPoint, PlayerSave} from './save-restore.js';
import {
  siglusCallSystemScene,
  siglusQueueMessageFrameInput,
  siglusRefreshMessageFrame,
  type SiglusSceneRunnerState,
} from './scene-runner.js';
import {
  configIntPrefix,
  isSyscomLoadAvailable,
  parseSelectIniEntry,
  readSyscomMenuFlags,
  type SyscomMenus,
} from './syscom-state.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import type {Argument, SiglusVm} from './vm.js';

/**
 * Player bootstrap, input sampling, flick install, message reveal, capture
 * file commands and backlog history opening, extracted from player.ts.
 * SiglusPlayer keeps thin delegates with the original private names, so
 * script dispatch and plain-object `.call()` receivers (prototype-created
 * players and bare-object test stubs alike) keep working unchanged.
 *
 * Native counterparts in SiglusEngine 1.1.141.3 (anemoi, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28), verified
 * with raw x86 disassembly (`objdump -d --x86-asm-syntax=intel`): the capture
 * writer leaf at 0x66ce20 and reader leaf at 0x66d950 (SEH prologues taking
 * the flag-list pointer in edi at 0x66ce5b / 0x66d98b) carry the BMP footer
 * handled by capture.ts (writer 0x66ce20, trailer layout 0x66d6a1/0x66d6e0),
 * with the [max(0,start), min(start+requested, listSize)) clamp at
 * 0x66de1c..0x66de7f; the flick measurement leaf at 0x6c0770 reads the last
 * completed sampler pair (fields +0x18/+0x1c/+0x20/+0x24 at 0x6c07a0..0x6c07b9)
 * and the 0x6c0670 rotator / 0x633d90 scene scan live in flick.ts; the async
 * reveal gate at 0x65a79e tests the +0x377 async byte (cmp at 0x65a7a7) before
 * the 0x65c010 reveal call; the backlog open at 0x6348d4 (1.1.102.1) tests the
 * script history-access flag, and 0x621ec0 keeps the mouse cursor visible
 * while the log is open. The Gameexe.dat / Scene.pck loader follows the
 * format readers in formats/siglus (scene.pck + gameexe.dat required,
 * select.ini append entry, SHA-256 of Scene.pck as the save key).
 *
 * All extracted functions take the player state directly (plain-object
 * `.call()` compatible): they read/write fields on `state` and invoke
 * SiglusPlayer helper methods through `state` when present (prototype
 * delegates or own-property test stubs), falling back to the extracted
 * leaves in scene-runner.ts / mwnd-flow.ts / frame-actions.ts /
 * audio-dispatch.ts / capture.ts / save-slots.ts / syscom-state.ts for bare
 * plain-object receivers.
 */

export interface SiglusGame {
  files: ReadonlyMap<string, ByteSource>;
  pack: SiglusScenePack;
  config: ReadonlyMap<string, string> & {readonly nameEntries?: readonly string[]};
  title: string;
  gameId?: string;
  saveKey: string;
  appendDir?: string;
  appendName?: string;
}

export async function openSiglusGame(
  files: ReadonlyMap<string, ByteSource>,
  options?: {appendDir?: string; appendName?: string},
): Promise<SiglusGame> {
  const scenes = files.get('scene.pck');
  const configuration = files.get('gameexe.dat');
  if (!scenes || !configuration) throw new Error('Choose the Siglus game folder.');
  const selectSource = files.get('select.ini');
  const [sceneBytes, configBytes, selectBytes] = await Promise.all([
    scenes.read(0, scenes.size),
    configuration.read(0, configuration.size),
    selectSource?.read(0, selectSource.size),
  ]);
  const pack = new SiglusScenePack(sceneBytes);
  const config = pack.configuration(configBytes);
  const title = config.get('GAMENAME')?.split('"')[1]?.normalize('NFKC') ?? 'SiglusEngine';
  const gameId = config.get('GAMEID')?.split('"')[1];
  const selectEntry = selectBytes && parseSelectIniEntry(selectBytes, options?.appendDir);
  const appendDir = options?.appendDir ?? selectEntry?.appendDir;
  const appendName = options?.appendName ?? selectEntry?.appendName;
  const hashBytes =
    sceneBytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(sceneBytes.buffer, sceneBytes.byteOffset, sceneBytes.byteLength)
      : sceneBytes.slice();
  const hash = await crypto.subtle.digest('SHA-256', hashBytes);
  const saveKey =
    'siglus:' +
    Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return {files, pack, config, title, gameId, saveKey, appendDir, appendName};
}

export interface SiglusPlayerBootstrapState {
  game: SiglusGame;
  display: SiglusDisplay;
  controller: AbortController;
  root?: {ownerDocument: Document};
  joypad?: SiglusJoypad;
  sampleJoypad?: () => void;
  audio: {
    stop(channel: string): void;
    waitForEnd(channel: string): Promise<void>;
    effectStart?(channel: string, name: string): void;
  };
  configuration: SiglusConfiguration;
  vm: SiglusVm;
  saveStore?: IndexedDbStore;
  // Input sampling / flick state.
  waitingForPage?: boolean;
  wait?: (value: number) => void;
  systemMenuEnabled?: boolean;
  systemCallDepth?: number;
  systemCallActive?: boolean;
  userMessageHidden?: boolean;
  pendingSystemShortcut?: string;
  // Capture state.
  captureBuffer?: Uint8Array;
  stagePath?: (path: readonly number[]) => number[];
  excallFlagCount?: () => number;
  defaultFlagCount?: (key: 'FLAG.CNT' | 'GLOBAL_FLAG.CNT') => number;
  captureFileKey?: (name: string) => string | undefined;
  // Backlog/history state.
  scriptMsgBackDisabled?: boolean;
  backlog: SiglusHistoryEntry[];
  readSkipEnabled?: boolean;
  autoEnabled?: boolean;
  historyOpen?: boolean;
  historyPoints?: WeakMap<SiglusHistoryEntry, HistoryPoint>;
  historyTarget?: PlayerSave;
  historyTargetPoint?: HistoryPoint;
  replayGeneration?: number;
  timeStopped?: boolean;
  syscomMenus?: SyscomMenus;
  loadAvailable?: () => boolean;
  playButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => Promise<void>;
  playSystemSound?: (id: number) => Promise<void>;
  replayHistoryVoice?: (entry?: SiglusHistoryEntry) => Promise<void>;
  playVoiceSafe?: (
    id: number,
    channel: string,
    character?: number,
    playbackRate?: number,
  ) => Promise<boolean>;
  callSystemScene?: (key: string) => Promise<void>;
  // Message reveal state.
  printing?: boolean;
  revealWholePage?: boolean;
  messageButtonsEnabled?: boolean;
  pendingFrameWatchers?: ReadonlySet<unknown>;
  messagePointerChanged?: boolean;
  skipping?: boolean;
  skip?: boolean;
  skipAllowed?: boolean;
  systemSkipDisabled?: boolean;
  skipTriggerFired?: boolean;
  skipUnreadOverride?: boolean;
  finishAsyncReveal?: () => void;
  requestedFrameAction?: SiglusFrameAction;
  keyWaitDisabled?: boolean;
  showMessageControls?: (pageWait: boolean, readSkipping: boolean) => void;
  queueMessageFrameInput?: () => void;
  refreshMessageFrame?: () => Promise<void>;
  frameActionState?: (
    action: SiglusFrameAction,
    readSkipping: boolean,
  ) => 'hidden' | 'disabled' | 'enabled';
  delay?: (
    time?: number,
    skippable?: boolean,
    skipImmediately?: boolean,
    gameTime?: boolean,
  ) => Promise<number>;
}

function hasFunction(state: SiglusPlayerBootstrapState, key: string): boolean {
  return typeof (state as unknown as Record<string, unknown>)[key] === 'function';
}

function systemCallActiveOf(state: SiglusPlayerBootstrapState): boolean {
  return typeof state.systemCallDepth === 'number'
    ? state.systemCallDepth > 0
    : Boolean(state.systemCallActive);
}

function skippingOf(state: SiglusPlayerBootstrapState): boolean {
  return typeof state.skipping === 'boolean'
    ? state.skipping
    : siglusMessageSkipping(state as unknown as SiglusMwndFlowState);
}

function sampleJoypadOf(state: SiglusPlayerBootstrapState): void {
  if (hasFunction(state, 'sampleJoypad')) {
    state.sampleJoypad!();
    return;
  }
  const navigator = state.root?.ownerDocument?.defaultView?.navigator;
  let gamepad: Gamepad | undefined;
  try {
    gamepad = navigator
      ?.getGamepads?.()
      .find((pad): pad is Gamepad => Boolean(pad?.connected && pad.mapping === 'standard'));
  } catch {
    // Gamepad access may be disabled by the document's permissions policy.
  }
  state.joypad?.sample(gamepad);
}

function revealDelay(
  state: SiglusPlayerBootstrapState,
  time: number,
  realTime: boolean,
): Promise<number> {
  if (hasFunction(state, 'delay')) return state.delay!(time, true, true, !realTime);
  const signal = state.controller.signal;
  signal.throwIfAborted();
  if (skippingOf(state)) return Promise.resolve(1);
  return new Promise((resolve, reject) => {
    let cancelTimer: (() => void) | undefined;
    const finish = (value: number): void => {
      cancelTimer?.();
      signal.removeEventListener('abort', cancel);
      if (state.wait === finish) state.wait = undefined;
      resolve(value);
    };
    const cancel = (): void => {
      cancelTimer?.();
      if (state.wait === finish) state.wait = undefined;
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, {once: true});
    state.wait = finish;
    cancelTimer = siglusScheduleClockDeadline(
      state as unknown as SiglusClockState,
      time,
      () => finish(0),
      realTime,
    );
  });
}

function showMessageControlsOf(
  state: SiglusPlayerBootstrapState,
  pageWait: boolean,
  readSkipping: boolean,
): void {
  if (hasFunction(state, 'showMessageControls')) {
    state.showMessageControls!(pageWait, readSkipping);
    return;
  }
  if (!siglusPageControlsShown(state as unknown as SiglusMwndFlowState, readSkipping)) {
    state.display.pageControls();
    return;
  }
  state.display.pageControls(
    (action) => {
      if (state.requestedFrameAction) return;
      if (state.waitingForPage) {
        state.requestedFrameAction = action;
        state.wait?.(1);
      } else if (state.printing && !state.keyWaitDisabled) {
        // Dispatch through the page wait so saves use the completed page checkpoint.
        state.requestedFrameAction = action;
        state.revealWholePage = true;
        if (state.finishAsyncReveal) state.finishAsyncReveal();
        else state.wait?.(1);
      }
    },
    (action) =>
      hasFunction(state, 'frameActionState')
        ? state.frameActionState!(action, readSkipping)
        : siglusFrameActionState(state as unknown as SiglusFrameActionState, action, readSkipping),
    pageWait,
  );
}

function loadAvailableOf(state: SiglusPlayerBootstrapState): boolean {
  if (hasFunction(state, 'loadAvailable')) return state.loadAvailable!();
  return isSyscomLoadAvailable(
    readSyscomMenuFlags((state.syscomMenus ??= {}), state.game?.config, 'LOAD'),
  );
}

async function playSystemSoundOf(state: SiglusPlayerBootstrapState, id: number): Promise<void> {
  if (id < 0) return;
  if (hasFunction(state, 'playSystemSound')) {
    await state.playSystemSound!(id);
    return;
  }
  const name = state.game.config.get(`SE.${String(id).padStart(3, '0')}`)?.split('"')[1];
  if (name) state.audio.effectStart?.('se', name);
}

async function playButtonSoundOf(
  state: SiglusPlayerBootstrapState,
  seNo: number,
  kind: 'hit' | 'push' | 'decide',
): Promise<void> {
  if (hasFunction(state, 'playButtonSound')) {
    await state.playButtonSound!(seNo, kind);
    return;
  }
  const resolved = parseButtonSe(state.game.config, seNo)[kind];
  if (resolved >= 0) await playSystemSoundOf(state, resolved);
}

async function playVoiceSafeOf(
  state: SiglusPlayerBootstrapState,
  id: number,
  channel: string,
  character?: number,
  playbackRate?: number,
): Promise<boolean> {
  if (hasFunction(state, 'playVoiceSafe'))
    return state.playVoiceSafe!(id, channel, character, playbackRate);
  return playSiglusVoiceSafe(
    state as unknown as SiglusAudioDispatchState,
    id,
    channel,
    character,
    playbackRate,
  );
}

async function replayHistoryVoiceOf(
  state: SiglusPlayerBootstrapState,
  entry?: SiglusHistoryEntry,
): Promise<void> {
  if (hasFunction(state, 'replayHistoryVoice')) {
    await state.replayHistoryVoice!(entry);
    return;
  }
  const generation = (state.replayGeneration = (state.replayGeneration ?? 0) + 1);
  if (entry?.voices.length) state.audio?.stop('voice');
  for (const {id, character} of entry?.voices ?? []) {
    if (generation !== state.replayGeneration) break;
    if (!(await playVoiceSafeOf(state, id, 'history-voice', character))) continue;
    await state.audio?.waitForEnd('history-voice');
  }
}

/** Samples DOM input, then the joypad (native input poll order). */
export function siglusSampleInputNow(state: SiglusPlayerBootstrapState): void {
  state.display.sampleInput();
  sampleJoypadOf(state);
}

/**
 * Pointer flick-to-scene install: a primary-button press starts a
 * SiglusFlickSampler polled every 10 ms; on release the measurement is
 * recorded on the display and, for button 0 only, a matching FLICK_SCENE
 * entry (flick.ts, native 0x633d90 scan) is consumed as the pending system
 * shortcut (wait code 7) when the page wait is armed and no system call,
 * hidden message, form control or text selection intervenes.
 */
export function siglusInstallFlickInput(state: SiglusPlayerBootstrapState): void {
  const {stage} = state.display;
  const {signal} = state.controller;
  let sampler: SiglusFlickSampler | undefined;
  let pointerId: number | undefined;
  let buttonIndex: number | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let position: {x: number; y: number} | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    pointerId = undefined;
    buttonIndex = undefined;
    sampler = undefined;
    position = undefined;
  };
  const sample = () => {
    if (!position) return;
    sampler?.sample(position.x, position.y, siglusRealNow(state as unknown as SiglusClockState));
  };
  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
      stop();
      sampler = new SiglusFlickSampler();
      pointerId = event.pointerId;
      buttonIndex = event.button === 0 ? 0 : 1;
      position = {x: event.clientX, y: event.clientY};
      sample();
      timer = setInterval(sample, 10);
    },
    {signal},
  );
  stage.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerId === pointerId) position = {x: event.clientX, y: event.clientY};
    },
    {signal},
  );
  state.display.onMouseReset = stop;
  stage.addEventListener('pointercancel', stop, {signal});
  stage.addEventListener('pointerleave', stop, {signal});
  stage.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== pointerId || buttonIndex === undefined) return;
      const measurement = sampler?.release(stage.ownerDocument.defaultView?.devicePixelRatio);
      if (measurement) state.display.recordReleaseGesture(buttonIndex, measurement);
      const scene =
        buttonIndex === 0 && measurement && siglusFlickScene(state.game.config, measurement);
      stop();
      if (
        !scene ||
        state.display.pointerConsumed(event.pointerId) ||
        !state.waitingForPage ||
        !state.wait ||
        !state.systemMenuEnabled ||
        systemCallActiveOf(state) ||
        state.historyOpen ||
        state.userMessageHidden ||
        (event.target as Element).closest('button, input, textarea') ||
        stage.ownerDocument.getSelection()?.isCollapsed === false
      )
        return;
      state.display.consumePointer(event.pointerId);
      state.pendingSystemShortcut = scene;
      state.wait(7);
    },
    {signal},
  );
  signal.addEventListener('abort', stop, {once: true});
}

/**
 * Character-by-character message reveal: appends the first glyph (ruby runs
 * reveal whole), then advances on the siglusRevealRemainingMs /
 * siglusRevealVisibleCount schedule (mwnd-flow leaves) until skipping or a
 * whole-page request lands. Async-mode runs (native 0x65a79e, +0x377) wait on
 * finishAsyncReveal instead of the skippable delay so they never block the VM.
 */
export async function siglusRevealRun(
  state: SiglusPlayerBootstrapState,
  value: string,
  characters: string[],
  speed: number,
  asyncMode: boolean,
): Promise<void> {
  const first = characters.length > 0 && !state.display.hasPendingRuby ? characters[0]! : '';
  const run = state.display.appendRun(first);
  const clockHost = state as unknown as SiglusClockState;
  // A script can stop the scene and still print menu text. Only that
  // script-owned stop uses real time. A history overlay freezes a live line.
  const realTime = Boolean(state.timeStopped);
  const now = () => (realTime ? siglusRealNow(clockHost) : siglusGameNow(clockHost));
  const started = now();
  let visible = first && !run.ruby ? 1 : 0;
  const trackMessageFrame = !asyncMode && state.messageButtonsEnabled;
  state.printing = true;
  try {
    showMessageControlsOf(state, false, false);
    if (trackMessageFrame) {
      if (hasFunction(state, 'queueMessageFrameInput')) state.queueMessageFrameInput!();
      else siglusQueueMessageFrameInput(state as unknown as SiglusSceneRunnerState);
    }
    while (visible < characters.length) {
      if (trackMessageFrame && (state.pendingFrameWatchers?.size || state.messagePointerChanged)) {
        if (hasFunction(state, 'refreshMessageFrame')) await state.refreshMessageFrame!();
        else await siglusRefreshMessageFrame(state as unknown as SiglusSceneRunnerState);
      }
      if (skippingOf(state) || state.revealWholePage) {
        state.revealWholePage = true;
        run.reveal(value);
        return;
      }
      const next = run.ruby ? characters.length : visible + 1;
      const remaining = siglusRevealRemainingMs(run.ruby ? 1 : visible, speed, now() - started);
      if (asyncMode) {
        const skipped = await new Promise<boolean>((resolve, reject) => {
          const signal = state.controller.signal;
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          let cancelTimer: (() => void) | undefined;
          const done = (instant: boolean): void => {
            cancelTimer?.();
            signal.removeEventListener('abort', onAbort);
            if (state.finishAsyncReveal === wake) state.finishAsyncReveal = undefined;
            resolve(instant);
          };
          const wake = (): void => done(true);
          const onAbort = (): void => {
            cancelTimer?.();
            if (state.finishAsyncReveal === wake) state.finishAsyncReveal = undefined;
            reject(signal.reason);
          };
          signal.addEventListener('abort', onAbort, {once: true});
          state.finishAsyncReveal = wake;
          cancelTimer = siglusScheduleClockDeadline(
            clockHost,
            remaining,
            () => done(false),
            realTime,
          );
        });
        if (skipped) {
          state.revealWholePage = true;
          run.reveal(value);
          return;
        }
      } else if (await revealDelay(state, remaining, realTime)) {
        state.revealWholePage = true;
        run.reveal(value);
        return;
      }
      visible = Math.min(
        characters.length,
        Math.max(next, siglusRevealVisibleCount(now() - started, speed, characters.length)),
      );
      run.reveal(visible === characters.length ? value : characters.slice(0, visible).join(''));
    }
  } finally {
    state.printing = false;
  }
}

/**
 * syscom capture members 314 (save buffer to file) / 315 (load BMP flags
 * from file): native 1.1.141.3 0x56d510->0x66ce20 / 0x56d6a0->0x66d950. The
 * referenced intlist bounds the embedded flag count: requested <= 0 skips,
 * otherwise clamp [max(0,start), min(start+requested, listSize))
 * (0x66de1c..0x66de7f), where listSize is the VM intlist size, the excall
 * flag count for [65,7], FLAG.CNT/GLOBAL_FLAG.CNT for the flag banks, or
 * CALL_FLAG.CNT for [83,0].
 */
export async function siglusCaptureFileCommand(
  state: SiglusPlayerBootstrapState,
  member: number,
  args: Argument[],
  named: readonly number[],
): Promise<number> {
  const options = new Map(named.map((id, index) => [id, args[args.length - named.length + index]]));
  const format = String(args[1] ?? '').toLowerCase();
  if (format !== 'bmp' && format !== 'png') return 0;
  const bmp = format === 'bmp';
  const withDialog = Boolean(options.get(0));
  const caption = String(options.get(1) ?? '');
  const reference = options.get(2);
  const start = Number(options.get(3) ?? 0) | 0;
  const offset = Math.max(0, start);
  const requested = Number(options.get(4) ?? 0) | 0;
  // Native 1.1.141.3 0x56d510->0x66ce20 / 0x56d6a0->0x66d950 (0x66de1c..0x66de7f):
  // requested <= 0 skips; otherwise clamp [max(0,start), min(start+requested, listSize)).
  let limit = Infinity;
  if (Array.isArray(reference) && reference.length > 0) {
    const refPath =
      typeof state.stagePath === 'function' ? state.stagePath([...reference]) : reference;
    if (refPath.length === 2 && refPath[0] === 65 && refPath[1] === 7) {
      limit = typeof state.excallFlagCount === 'function' ? state.excallFlagCount() : 1000;
    } else {
      const vmSize = (
        state.vm as {intListSize?: (p: readonly number[]) => number | undefined}
      )?.intListSize?.(refPath);
      if (vmSize !== undefined) {
        limit = vmSize;
      } else if (refPath.length === 1 && refPath[0]! >= 25 && refPath[0]! <= 30) {
        limit =
          typeof state.defaultFlagCount === 'function' ? state.defaultFlagCount('FLAG.CNT') : 1000;
      } else if (refPath.length === 1 && (refPath[0] === 31 || refPath[0] === 32)) {
        limit =
          typeof state.defaultFlagCount === 'function'
            ? state.defaultFlagCount('GLOBAL_FLAG.CNT')
            : 1000;
      } else if (refPath.length === 2 && refPath[0] === 83 && refPath[1] === 0) {
        const parsed = configIntPrefix(state.game?.config?.get('CALL_FLAG.CNT'), 50);
        limit = parsed >= 0 && parsed <= 256 ? parsed : 50;
      }
    }
  }
  const count = requested <= 0 ? 0 : Math.max(0, Math.min(start + requested, limit) - offset);
  const name = String(args[0] || 'siglus-capture');
  const filename = name.toLowerCase().endsWith('.' + format) ? name : name + '.' + format;
  const key =
    typeof state.captureFileKey === 'function'
      ? state.captureFileKey(filename)
      : siglusCaptureFileKey(filename);
  if (member === 315) {
    // 1.1.102.1 0x636440 reads the integer trailer from a BMP into the referenced list.
    if (!bmp || !Array.isArray(reference) || !count) return 0;
    let source: ByteSource | undefined;
    if (withDialog) {
      const file = await state.configuration.pickCaptureBmp(caption);
      state.display.stage.focus({preventScroll: true});
      if (file) source = new BlobSource(file, 0);
    } else if (key) {
      const stored = (await state.saveStore?.snapshot())?.get(key);
      source = stored
        ? new BlobSource(new Blob([new Uint8Array(stored)]), 0)
        : state.game.files.get(filename.replaceAll('\\', '/').toLowerCase());
    }
    if (!source) return 0;
    const flags = await readCaptureBmpFlags(source, count, state.controller.signal);
    if (!flags.length) return 0;
    state.vm.writeIntList(reference as readonly number[], offset, flags);
    return 1;
  }
  const png = state.captureBuffer;
  if (!png || (!bmp && count)) return 0;
  const flags =
    bmp && Array.isArray(reference) && count
      ? state.vm.readIntList(reference as readonly number[], offset, count)
      : [];
  const bytes = bmp ? await state.display.captureBmp(png, flags) : png;
  if (withDialog) {
    const basename = filename.split(/[\\/]/).at(-1) || 'siglus-capture.' + format;
    const file = new File([new Uint8Array(bytes)], basename, {type: 'image/' + format});
    const exported = await state.configuration.shareCapture(png, undefined, file, caption);
    state.display.stage.focus({preventScroll: true});
    return Number(exported);
  }
  if (!key || !state.saveStore) return 0;
  await state.saveStore.update((records) => {
    records.set(key, bytes);
  });
  return 1;
}

/**
 * Backlog (message log) opening: native 1.1.102.1 0x6348d4 tests the
 * script's history access flag; opening disables read-skip/auto, pauses the
 * scene and forces the mouse cursor visible (0x621ec0). Selecting a
 * checkpoint slices the backlog to that entry, pins it as the history
 * target and runs MSGBK.LOAD_CALL, then reopens the log at that entry.
 */
export async function siglusOpenHistory(state: SiglusPlayerBootstrapState): Promise<void> {
  // Native 1.1.102.1 0x6348d4 tests the script's history access flag when opening the log.
  if (state.scriptMsgBackDisabled || !state.backlog.length) return;
  state.readSkipEnabled = false;
  state.autoEnabled = false;
  let focus: SiglusHistoryEntry | undefined;
  for (;;) {
    state.display.setScenePaused(true);
    const savedCursor = state.display.stage.style.cursor;
    // Native 0x621ec0: mouse cursor is always visible while backlog is open.
    state.display.stage.style.cursor = '';
    let selected: SiglusHistoryEntry | undefined;
    try {
      state.historyOpen = true;
      selected = await state.display.showHistory(
        state.backlog,
        (entry, sound) => {
          void (async () => {
            if (sound !== undefined) await playButtonSoundOf(state, sound, 'decide');
            if (entry) await replayHistoryVoiceOf(state, entry);
          })().catch((error) => {
            if (!state.controller.signal.aborted) console.error(error);
          });
        },
        (entry) => loadAvailableOf(state) && Boolean(state.historyPoints?.has(entry)),
        focus,
      );
    } finally {
      state.historyOpen = false;
      state.replayGeneration = (state.replayGeneration ?? 0) + 1;
      state.audio?.stop('history-voice');
      state.display.stage.style.cursor = savedCursor;
      state.display.setScenePaused(Boolean(state.timeStopped));
    }
    if (!selected) return;
    const point = state.historyPoints?.get(selected);
    if (!point) return;
    focus = selected;
    const slicedHistory = state.backlog.slice(0, state.backlog.indexOf(selected) + 1);
    const slicedPoints: [number, HistoryPoint][] = [];
    for (const [index, entry] of slicedHistory.entries()) {
      const entryPoint = state.historyPoints?.get(entry);
      if (entryPoint) slicedPoints.push([index, entryPoint]);
    }
    state.historyTarget = {
      ...point,
      history: slicedHistory,
      historyPoints: slicedPoints,
      historyCurrentIndex: slicedHistory.length - 1,
    };
    state.historyTargetPoint = point;
    try {
      if (hasFunction(state, 'callSystemScene')) await state.callSystemScene!('MSGBK.LOAD_CALL');
      else
        await siglusCallSystemScene(state as unknown as SiglusSceneRunnerState, 'MSGBK.LOAD_CALL');
    } finally {
      state.historyTarget = undefined;
      state.historyTargetPoint = undefined;
    }
  }
}
