import {MissingSiglusVoiceError, type SiglusAudio} from './audio.js';
import type {Argument, SiglusCommand, Value} from './vm.js';
import {selectPcmEventIndex} from './wipe.js';

/**
 * Audio command dispatch extracted from player.ts (bgm root 42, pcm root 43,
 * pcmch root 44, pcmevent root 52, bgmtable root 123, global/mwnd koe).
 * Native counterparts in SiglusEngine 1.1.141.3 (anemoi): bgm dispatcher
 * 0x563ce0 (+ play leaf 0x60dba0), pcmch dispatcher 0x5644d0 (+ play leaf
 * 0x60f820), pcmevent dispatcher 0x5652f0, bgmtable cases in the 0x5501e6
 * dispatcher, koe leaf 0x659930, exkoe leaf 0x60e7a0.
 *
 * All functions take the player state directly (plain-object `.call()`
 * compatible): they read/write fields on `state` and never invoke helper
 * methods through a receiver. Optional `waitAudio` / `recordBgmListened` /
 * `playVoiceSafe` own-property stubs on a state object (used by unit-test
 * doubles) are honored when present; otherwise the implementations below run.
 */

export interface SiglusPcmEventOptions {
  volumeType?: number;
  bgmFadeTarget?: boolean;
  bgmFadeSource?: boolean;
  addClipDuration?: boolean;
  character?: number;
}

export interface SiglusPcmEventConfig {
  mode: 'oneshot' | 'loop' | 'random';
  pcmchNo: number;
  entries: {file: string; minTime: number; maxTime: number; probability: number}[];
  options: SiglusPcmEventOptions;
}

export interface SiglusPcmEventRecord {
  cancel: (stopSound?: boolean) => void;
  config: SiglusPcmEventConfig;
}

export interface SiglusAudioDispatchState {
  audio: SiglusAudio;
  game: {config: ReadonlyMap<string, string>; saveKey: string};
  bgmListened: Set<string>;
  pcmEvents: Map<number, SiglusPcmEventRecord>;
  controller: AbortController;
  delay?: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  waitAudio?: (channel: string, skippable: boolean) => Promise<number>;
  recordBgmListened?: (name: string) => void;
  playVoiceSafe?: (
    id: number,
    channel: string,
    character?: number,
    playbackRate?: number,
  ) => Promise<boolean>;
  skipping?: boolean;
  skipUnread?: boolean;
  readFlags: Map<string, Set<number>>;
  pageReadFlags: {scene: string; flag: number}[];
  pageVoices: {id: number; character?: number}[];
  readSkipEnabled: boolean;
  voiceMode: number;
  voiceAutoWaitBypassWindow?: number;
  voiceSpeedSwitches: readonly boolean[];
  voiceSpeedRate: number;
  autoEnabled: boolean;
  scriptAutoMode: boolean;
  lastKoeNo: number;
  lastKoeChar: number;
  activeKoeNo?: number;
  activeKoeCharaNo?: number;
  activeKoeJitanFlag?: number;
  scriptHistoryRecordingDisabled?: boolean;
}

function hasOwnStub<K extends 'waitAudio' | 'recordBgmListened' | 'playVoiceSafe'>(
  state: SiglusAudioDispatchState,
  key: K,
): boolean {
  return Object.prototype.hasOwnProperty.call(state, key) && typeof state[key] === 'function';
}

function persistBgmListened(state: SiglusAudioDispatchState): void {
  localStorage.setItem(state.game.saveKey + ':bgmtable', JSON.stringify([...state.bgmListened]));
}

/** Native named-arg scans (0x563db1 bgm, 0x5645b5 pcmch, 0x5655a1 pcmevent) iterate every named entry and overwrite locals, so the last occurrence wins. */
function lastNamedIndex(named: readonly number[], id: number): number {
  return named.lastIndexOf(id);
}

function namedNumberAt(
  args: readonly Argument[],
  named: readonly number[],
  positional: number,
  id: number,
): number | undefined {
  const index = lastNamedIndex(named, id);
  return index < 0 ? undefined : Number(args[positional + index]);
}

/**
 * Native 1.1.141.3 0x5645e5 (pcmch) / 0x5655af (pcmevent): each named(3)
 * occurrence stores val only when (val+1) unsigned <= 0x20 ([-1..31]);
 * out-of-range occurrences retain the previous value. The stored default
 * is 2 (pcmch play 0x564551, ready 0x564892, pcmevent 0x56550e), so an
 * absent named(3) also yields 2.
 */
function volumeTypeFromNamed(
  args: readonly Argument[],
  named: readonly number[],
  positional: number,
): number {
  let result: number | undefined;
  for (let i = 0; i < named.length; i++) {
    if (named[i] !== 3) continue;
    const raw = Number(args[positional + i] ?? 0);
    result = raw >= -1 && raw <= 31 ? raw | 0 : (result ?? 2);
  }
  return result ?? 2;
}

/** 1.1.141.3 0x659930: apply voiceSpeedRate (+0x158) when jitan switch matches current mode (switch[1] auto, switch[0] normal); otherwise 100 (1.0x). */
export function siglusVoicePlaybackRate(state: SiglusAudioDispatchState): number {
  const auto = state.autoEnabled || state.scriptAutoMode;
  return state.voiceSpeedSwitches[auto ? 1 : 0] ? state.voiceSpeedRate / 100 : 1;
}

export async function waitSiglusAudio(
  state: SiglusAudioDispatchState,
  channel: string,
  skippable: boolean,
): Promise<number> {
  while (state.audio.channelState(channel) === 1) {
    const remaining = state.audio.channelRemainingMs(channel);
    if (remaining <= 0) {
      if (!state.audio.isPending(channel)) break;
      if (await state.delay!(16, skippable)) return 1;
      continue;
    }
    if (await state.delay!(Math.min(200, Math.max(16, remaining)), skippable)) return 1;
  }
  return 0;
}

async function waitForAudio(
  state: SiglusAudioDispatchState,
  channel: string,
  skippable: boolean,
): Promise<number> {
  if (hasOwnStub(state, 'waitAudio')) return state.waitAudio!(channel, skippable);
  return waitSiglusAudio(state, channel, skippable);
}

/** 1.1.141.3 0x62f190: koe_mode == 1 (text-only) suppresses voice playback. */
export async function playSiglusVoiceSafe(
  state: SiglusAudioDispatchState,
  id: number,
  channel: string,
  character?: number,
  playbackRate?: number,
): Promise<boolean> {
  if (state.voiceMode === 1) return false;
  try {
    await state.audio.voice(id, channel, character, undefined, playbackRate);
    return true;
  } catch (error) {
    if (error instanceof MissingSiglusVoiceError) return false;
    throw error;
  }
}

async function playVoiceForState(
  state: SiglusAudioDispatchState,
  id: number,
  channel: string,
  character?: number,
  playbackRate?: number,
): Promise<boolean> {
  if (hasOwnStub(state, 'playVoiceSafe'))
    return state.playVoiceSafe!(id, channel, character, playbackRate);
  return playSiglusVoiceSafe(state, id, channel, character, playbackRate);
}

export function recordSiglusBgmListened(state: SiglusAudioDispatchState, name: string): void {
  const key = name.toLowerCase();
  if (state.bgmListened.has(key) || !state.audio.hasBgmTrack(key)) return;
  state.bgmListened.add(key);
  persistBgmListened(state);
}

function recordBgmListenedForState(state: SiglusAudioDispatchState, name: string): void {
  if (hasOwnStub(state, 'recordBgmListened')) {
    state.recordBgmListened!(name);
    return;
  }
  recordSiglusBgmListened(state, name);
}

/** Legacy $bgm_play / bgm.play single-arg form: looping play (leaf 0x60dba0 same-track no-op at 0x60dc15). */
export async function playSiglusBgm(
  state: SiglusAudioDispatchState,
  name: string,
  fade = 0,
  crossfade = 0,
): Promise<void> {
  recordBgmListenedForState(state, name);
  if (state.audio.isLoopingBgm(name)) return;
  state.audio.bgmStart(name, true, fade, crossfade);
}

export async function executeSiglusMessageVoice(
  state: SiglusAudioDispatchState,
  command: SiglusCommand,
  op: 9 | 26 | 27,
  window: number,
): Promise<number> {
  const {args, named, readFlag, scene} = command;
  const positional = args.length - named.length;
  const id = Number(positional > 0 ? args[0] : 0);
  const character = positional > 1 ? Number(args[1]) : undefined;
  const namedFlag = (key: number): boolean => {
    const index = lastNamedIndex(named, key);
    return index >= 0 && Boolean(Number(args[positional + index]));
  };
  // 1.1.141.3 0x65995e checks the cue's read flag before deciding whether to skip it.
  if (readFlag !== undefined && readFlag >= 0) {
    if (!state.skipUnread && !state.readFlags.get(scene)?.has(readFlag))
      state.readSkipEnabled = false;
    state.pageReadFlags.push({scene, flag: readFlag});
  }
  // Native 0x659a3e (cmp byte ptr [global+0x380], 0): skip backlog voice
  // recording while script history recording is disabled (msg_back_off).
  if (!state.scriptHistoryRecordingDisabled) {
    state.pageVoices = [...state.pageVoices, {id, character}];
  }
  // 1.1.141.3 0x659930: always record latest koe (+0x338/+0x33c) even when skipped or muted.
  state.lastKoeNo = id | 0;
  state.lastKoeChar = character !== undefined ? character | 0 : -1;
  // 0x659976: koe named(1) bypasses skip suppression ([ebp+0x24] at 0x659976);
  // named(0) is saved at +0x1fd (0x6599f8) and bypasses the voice portion of a
  // subsequent auto page wait (0x67da98).
  if (state.voiceMode === 1 || (state.skipping && !(op === 9 && namedFlag(1)))) return 0;
  state.voiceAutoWaitBypassWindow = op === 9 && namedFlag(0) ? window : undefined;
  const rate = siglusVoicePlaybackRate(state);
  // 1.1.141.3 C_elm_koe::play (0x60e7c7..0x60e7d6): records active koe_no (+0xac),
  // chara_no (+0xb0), and play_speed/jitan flag (+0xb8) read by global 159/160/161.
  const jitanFlag = state.voiceSpeedSwitches[state.autoEnabled || state.scriptAutoMode ? 1 : 0]
    ? 1
    : 0;
  state.activeKoeNo = id | 0;
  state.activeKoeCharaNo = character !== undefined ? character | 0 : -1;
  state.activeKoeJitanFlag = jitanFlag;
  if (op === 9) {
    state.audio.voiceStart(id, 'voice', character, undefined, rate);
    return 0;
  }
  if (!(await playVoiceForState(state, id, 'voice', character, rate))) return 0;
  return waitForAudio(state, 'voice', op === 27);
}

/**
 * Global koe cases (dispatcher 0x54fc20): 18=koe, 68=koe_stop, 69=koe_check,
 * 85=koe_wait, 87..89=exkoe_play*, 90=koe_play_wait, 91=koe_play_wait_key,
 * 99=koe_wait_key, 152..154=koe_set_volume*, 155=koe_get_volume.
 */
export async function executeSiglusKoeCommand(
  state: SiglusAudioDispatchState,
  root: number,
  command: SiglusCommand,
  messageWindow: number,
): Promise<Value | undefined> {
  const {args} = command;
  const n = (i: number): number => Number(args[i] ?? 0);
  if (root === 18) return executeSiglusMessageVoice(state, command, 9, messageWindow);
  if (root === 90) return executeSiglusMessageVoice(state, command, 26, messageWindow);
  if (root === 91) return executeSiglusMessageVoice(state, command, 27, messageWindow);
  // global.koe_stop (1.1.141.3 0x54fc20 case 0x44 -> 0x612760: default fade 100ms)
  if (root === 68) {
    state.audio.stop('voice', args.length ? Math.max(0, n(0)) : 100);
    return 0;
  }
  if (root === 69) return state.audio.channelState('voice');
  if (root === 85) {
    await waitForAudio(state, 'voice', false);
    return 0;
  }
  if (root === 99) return waitForAudio(state, 'voice', true);
  if (root === 87 || root === 88 || root === 89) {
    // 1.1.141.3 0x54fc20 cases 0x57..0x59 -> 0x60e7a0:
    // named IDs: 0=koe_no, 1=chara_no, 2=wait_flag, 3=key_wait_flag, 4=play_speed_flag
    const positional = args.length - command.named.length;
    const namedNumber = (id: number): number | undefined =>
      namedNumberAt(args, command.named, positional, id);
    const koeNo = namedNumber(0) ?? (positional >= 1 ? n(0) : 0);
    const charaRaw = namedNumber(1) ?? (positional >= 2 ? n(1) : undefined);
    const charaNo = charaRaw !== undefined && charaRaw >= 0 ? charaRaw : undefined;
    const waitFlag =
      namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 88 || root === 89;
    const keyWaitFlag = namedNumber(3) !== undefined ? Boolean(namedNumber(3)) : root === 89;
    const playbackRate = Boolean(namedNumber(4)) ? state.voiceSpeedRate / 100 : 1;
    if (state.skipping) return 0;
    state.voiceAutoWaitBypassWindow = undefined;
    // 1.1.141.3 C_elm_koe::play (0x60e7c7..0x60e7d6): +0xac/+0xb0/+0xb8.
    state.activeKoeNo = koeNo | 0;
    state.activeKoeCharaNo = charaRaw !== undefined ? charaRaw | 0 : -1;
    state.activeKoeJitanFlag = Boolean(namedNumber(4)) ? 1 : 0;
    if (!waitFlag) {
      state.audio.voiceStart(koeNo, 'voice', charaNo, undefined, playbackRate);
      return 0;
    }
    if (!(await playVoiceForState(state, koeNo, 'voice', charaNo, playbackRate))) return 0;
    return waitForAudio(state, 'voice', keyWaitFlag);
  }
  if (root === 152 || root === 153 || root === 154) {
    state.audio.setChannelLevel(
      'voice',
      root === 152 ? n(0) : root === 153 ? 255 : 0,
      n(root === 152 ? 1 : 0),
    );
    return 0;
  }
  if (root === 155) return state.audio.channelLevel('voice');
  // 1.1.141.3 0x551688/0x55169e/0x5516b4: read [[0xae1a70]+0x184/+0x188/+0x190]
  // (C_elm_koe +0xac koe_no, +0xb0 chara_no, +0xb8 jitan_flag; init -1/-1/0 at 0x60e5dd).
  if (root === 159) return state.activeKoeNo ?? -1;
  if (root === 160) return state.activeKoeCharaNo ?? -1;
  if (root === 161) return state.activeKoeJitanFlag ?? 0;
  return undefined;
}

/** syscom chrkoe character controls (63.143..145, 63.186..188) delegating to the mixer (0x62f200 CHRKOE groups). */
export function executeSiglusChrkoeCommand(
  state: SiglusAudioDispatchState,
  member: number | undefined,
  args: readonly Argument[],
): Value | undefined {
  const n = (i: number): number => Number(args[i] ?? 0);
  if (member === 145) return Number(state.audio.characterEnabled(n(0)));
  if (member === 188) return state.audio.characterLevel(n(0));
  if (member === 143 || member === 144) {
    state.audio.setCharacterEnabled(n(0), member === 143 ? Boolean(n(1)) : undefined);
    return 0;
  }
  if (member === 186 || member === 187) {
    state.audio.setCharacterLevel(n(0), member === 186 ? n(1) : undefined);
    return 0;
  }
  return undefined;
}

/**
 * bgm dispatcher (root 42, native 1.1.141.3 0x563ce0). Named table 0x564498:
 * 0=name, 1=loop, 2=wait_flag, 3=start, 4=fade_in, 5=fade_out slot; ready
 * table 0x5644b0 reuses ids 0/1/3/5. Play leaf 0x60dba0.
 */
export async function executeSiglusBgmCommand(
  state: SiglusAudioDispatchState,
  member: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {args} = command;
  const n = (i: number): number => Number(args[i] ?? 0);
  const s = (i: number): string => String(args[i] ?? '');
  const positional = args.length - command.named.length;
  const named = (id: number): Argument | undefined => {
    const index = lastNamedIndex(command.named, id);
    return index < 0 ? undefined : args[positional + index];
  };
  if (member === 13) return state.audio.bgmPlayPosition();
  if (member === 19) return state.audio.bgmName();
  if (member === 18) return state.audio.channelState('bgm');
  if (member === 3 || member === 14) return waitForAudio(state, 'bgm', member === 14);
  if (member === 5 || member === 15)
    return state.delay!(state.audio.fadeRemaining('bgm'), member === 15);
  if (member === 4 || member === 10) {
    // 1.1.102.1 (0x537d00/0x537d32) defaults both operations to a 100 ms fade.
    const fade = positional ? Math.max(0, n(0)) : 100;
    if (member === 4) state.audio.stop('bgm', fade);
    else state.audio.pauseBgm(fade);
    return 0;
  }
  if (member === 11) {
    // Native 0x5641a0: named scan ignores ids != 0, last id-0 wins,
    // negative delay clamps to 0 (cmovns at 0x5641c1).
    let delay = 0;
    for (let i = command.named.length - 1; i >= 0; i--) {
      if (command.named[i] === 0) {
        const raw = Number(args[positional + i] ?? 0) | 0;
        delay = raw < 0 ? 0 : raw;
        break;
      }
    }
    const name = state.audio.bgmName?.();
    if (name) recordBgmListenedForState(state, name);
    state.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0, delay);
    return 0;
  }
  if (member === 12) {
    const name = state.audio.bgmName?.();
    if (name) recordBgmListenedForState(state, name);
    state.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0);
    return waitForAudio(state, 'bgm', false);
  }
  if (member === 0 && positional === 1 && !command.named.length) {
    await playSiglusBgm(state, s(0));
    return 0;
  }
  if (member === 2 && positional >= 1 && !command.named.length) {
    const name = s(0);
    const fadeIn = positional > 1 ? Math.max(0, n(1)) : 0;
    const fadeOut = positional > 2 ? Math.max(0, n(2)) : 0;
    recordBgmListenedForState(state, name);
    state.audio.bgmStart(name, false, fadeIn, fadeOut);
    return waitForAudio(state, 'bgm', false);
  }
  if (member === 0 || member === 1 || member === 16 || member === 17) {
    const ready = member === 16 || member === 17;
    // 1.1.141.3 0x563ce0: named arg 2 is wait_flag on bgm.play/play_oneshot.
    // The native scans (0x563db8 play / 0x564035 ready) skip ids above the
    // table bound (5) and keep playing, so unknown named ids are ignored
    // here too; the leaf's delay/start-flag args are the literal 0 the
    // dispatcher pushes at 0x563e33/0x563e35, never a named(6).
    const name = String(named(0) ?? s(0));
    const waitFlag = !ready && Boolean(named(2));
    // 1.1.141.3 0x563ce0 lines 431-455: wait_flag=1 forces loop=false so playback finishes.
    const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));
    const start = Number(named(3) ?? -1);
    // Old-track fade slot B (leaf 0x60dba0 arg4 -> branch-stop 0x612760
    // at 0x60dc3f): member16 defaults B=100 (0x563fee) overwritten by
    // positional arg1 (0x56400c) or named5 (0x564066); member17 is
    // positional-only with B=arg2 / 0 (0x564103). A (fade-in) is arg1.
    const fadeOut = Math.max(
      0,
      Number(
        named(5) ?? (member === 16 ? (positional > 1 ? n(1) : 100) : positional > 2 ? n(2) : 0),
      ),
    );
    if (ready) await state.audio.readyBgm(name, loop, fadeOut, start);
    else {
      const fadeIn = Math.max(0, Number(named(4) ?? (positional > 1 ? n(1) : 0)));
      recordBgmListenedForState(state, name);
      // 1.1.141.3 0x60dba0 lines 157-173: same track with both old and new loop=true is a no-op.
      if (loop && state.audio.isLoopingBgm?.(name)) return 0;
      state.audio.bgmStart(name, loop, fadeIn, fadeOut, 0, start);
      if (waitFlag) return waitForAudio(state, 'bgm', false);
    }
    return 0;
  }
  if (member === 9) return state.audio.channelLevel('bgm');
  if (member === 6 || member === 7 || member === 8) {
    // Fade follows the positional form (al_id), not raw args[]:
    // member6 al1 fade=arg1, members7/8 al1 fade=arg0, al0 fade=0.
    state.audio.setChannelLevel(
      'bgm',
      member === 6 ? n(0) : member === 7 ? 255 : 0,
      member === 6 ? (positional > 1 ? n(1) : 0) : positional > 0 ? n(0) : 0,
    );
    return 0;
  }
  return undefined;
}

/** pcm dispatcher (root 43): 0=play, 1=stop (100ms fade). */
export function executeSiglusPcmCommand(
  state: SiglusAudioDispatchState,
  member: number | undefined,
  command: SiglusCommand,
): Value | undefined {
  const {args} = command;
  const s = (i: number): string => String(args[i] ?? '');
  if (member === 0) {
    state.audio.effectStart('pcm', s(0));
    return 0;
  }
  if (member === 1) {
    state.audio.stop('pcm', 100);
    return 0;
  }
  return undefined;
}

/**
 * pcmch dispatcher (root 44, native 1.1.141.3 0x5644d0). Named table
 * 0x564d94: 0=loop, 1=wait_flag, 2=fade, 3=volumeType, 4=applyAllVolume,
 * 5=bgmFadeTarget, 6=character, 7=file, 8=koe_no, 9=se_no, 10=bgm_name,
 * 11=bgmFadeSource. Play leaf 0x60f820 stores flag bytes +0xed/+0xee/+0xef
 * (0x60f8dd..0x60f90c) from named(4)/(5)/(11).
 */
export async function executeSiglusPcmchCommand(
  state: SiglusAudioDispatchState,
  channel: number,
  opcode: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {args} = command;
  const n = (i: number): number => Number(args[i] ?? 0);
  const s = (i: number): string => String(args[i] ?? '');
  const key = `pcm${channel}`;
  const positionalCount = args.length - command.named.length;
  if (opcode === 3 || opcode === 6) return waitForAudio(state, key, opcode === 6);
  if (opcode === 4) return state.audio.channelState(key);
  if (opcode === 7 || opcode === 8)
    return state.delay!(state.audio.fadeRemaining(key), opcode === 7);
  if (opcode === 5) {
    // 1.1.141.3 0x5644d0: pcmch.stop() al0 overload defaults fade to
    // 100ms (0x564ab2); al1 fade = arg0. Named values are not positional.
    state.audio.stop(key, positionalCount >= 1 ? Math.max(0, n(0)) : 100);
    return 0;
  }
  if (opcode === 10) {
    state.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 100);
    return 0;
  }
  if (opcode === 9 && command.named.every((id) => id === 0)) {
    const positional = args.length - command.named.length;
    const delayedIndex = lastNamedIndex(command.named, 0);
    state.audio.resumePcm(
      channel,
      positional ? Math.max(0, n(0)) : 0,
      delayedIndex >= 0 ? n(positional + delayedIndex) : 0,
    );
    return 0;
  }
  if (opcode === 1 && !command.named.length) {
    const fade = positionalCount > 1 ? Math.max(0, n(1)) : 0;
    state.audio.pcmStart(channel, {resource: s(0), loop: false}, false, fade);
    return waitForAudio(state, key, false);
  }
  if (opcode === 17 && !command.named.length) {
    state.audio.resumePcm(channel, args.length ? Math.max(0, n(0)) : 0);
    return waitForAudio(state, key, false);
  }
  if (opcode === 12) return state.audio.channelLevel(key);
  if (opcode === 13 || opcode === 14 || opcode === 15) {
    // Fade by form: 13 al1 -> arg1 else 0; 14/15 al1 -> arg0 else 0.
    state.audio.setChannelLevel(
      key,
      opcode === 13 ? n(0) : opcode === 14 ? 255 : 0,
      opcode === 13 ? (positionalCount > 1 ? n(1) : 0) : positionalCount > 0 ? n(0) : 0,
    );
    return 0;
  }
  // Native scans bound named ids at 0xb (0x5645b9 play / 0x5648d9 ready) and
  // skip larger ids, so unknown named ids are ignored rather than fatal.
  if (opcode === 0 || opcode === 2 || opcode === 11 || opcode === 16) {
    const positional = args.length - command.named.length;
    const namedNumber = (id: number): number | undefined =>
      namedNumberAt(args, command.named, positional, id);
    const namedValue = (id: number): Argument | undefined => {
      const index = lastNamedIndex(command.named, id);
      return index < 0 ? undefined : args[positional + index];
    };
    const voice = namedNumber(8);
    const seNo = namedNumber(9);
    const seFile =
      seNo !== undefined && seNo >= 0
        ? state.game.config.get(`SE.${String(seNo | 0).padStart(3, '0')}`)?.split('"')[1]
        : undefined;
    const bgmNameVal = namedValue(10);
    const bgmName = typeof bgmNameVal === 'string' ? bgmNameVal : undefined;
    const fileIndex = lastNamedIndex(command.named, 7);
    // 1.1.141.3 0x5644d0 lines 546-645: file (positional or named(7)) > bgm_name (10) > koe_no (8) > se_no (9).
    const file =
      fileIndex >= 0 ? args[positional + fileIndex] : positional > 0 ? args[0] : undefined;
    const resource =
      (typeof file === 'string' && file ? file : undefined) ?? bgmName ?? voice ?? seFile;
    if (typeof resource === 'string' || typeof resource === 'number') {
      const isReady = opcode === 11 || opcode === 16;
      // 1.1.141.3 0x5644d0: clamp named(3) volumeType to [-1..31], else default 2 (0x564551/0x5645b7/0x5645ee).
      const volumeType = volumeTypeFromNamed(args, command.named, positional);
      const pcmSource = {
        resource,
        bgmName,
        loop: opcode === 2 || opcode === 16 || Boolean(namedNumber(0)),
        volumeType,
        character: namedNumber(6),
        // Branch flag bytes (0x60f8e0): named(4) -> +0xed duck stage 1
        // ([mgr+0x140] at 0x681e31), named(5) -> +0xee duck stage 2
        // ([mgr+0x150] at 0x681e5b), named(11) -> +0xef fade-source.
        // (ALL volume is pre-multiplied into mix slots at 0x682070.)
        applyAllVolume: Boolean(namedNumber(4)),
        bgmFadeTarget: Boolean(namedNumber(5)),
        bgmFadeSource: Boolean(namedNumber(11)),
      };
      const fade = Math.max(0, namedNumber(2) ?? (positional > 1 ? n(1) : 0));
      const waitFlag = !isReady && Boolean(namedNumber(1));
      if (bgmName && !isReady) recordBgmListenedForState(state, bgmName);
      if (isReady) await state.audio.pcm(channel, pcmSource, true, fade);
      else {
        state.audio.pcmStart(channel, pcmSource, false, fade);
        if (waitFlag) return waitForAudio(state, key, false);
      }
      return 0;
    }
  }
  return undefined;
}

export function stopSiglusPcmEvent(
  state: SiglusAudioDispatchState,
  slot: number,
  stopSound = true,
): void {
  const active = state.pcmEvents.get(slot);
  if (active) {
    active.cancel(stopSound);
    state.pcmEvents.delete(slot);
  }
}

export function startSiglusPcmEventRandom(
  state: SiglusAudioDispatchState,
  slot: number,
  pcmchNo: number,
  entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
  options: SiglusPcmEventOptions,
): void {
  // 1.1.141.3 0x5652f0 line 472 -> 0x607130: resets prior event state without fading unrelated SE.
  stopSiglusPcmEvent(state, slot, false);
  if (!entries.length) return;
  if (state.controller.signal.aborted) return;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previousIndex = -1;
  const abortSignal = state.controller.signal;
  const onAbort = (): void => {
    cancelled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  abortSignal.addEventListener('abort', onAbort, {once: true});
  const cancel = (stopSound = true): void => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    abortSignal.removeEventListener('abort', onAbort);
    if (stopSound) {
      state.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 100);
    }
  };
  state.pcmEvents.set(slot, {
    cancel,
    config: {
      mode: 'random',
      pcmchNo,
      entries: entries.map((e) => ({...e})),
      options: {...options},
    },
  });

  const step = async (): Promise<void> => {
    if (cancelled || state.controller.signal.aborted) return;
    const idx = selectPcmEventIndex(
      entries.map((e) => e.probability),
      previousIndex,
    );
    if (idx < 0) {
      abortSignal.removeEventListener('abort', onAbort);
      if (state.pcmEvents.get(slot)?.cancel === cancel) state.pcmEvents.delete(slot);
      return;
    }
    previousIndex = idx;
    const chosen = entries[idx]!;
    try {
      if (pcmchNo >= 0) {
        await state.audio.pcm(
          pcmchNo,
          {
            resource: chosen.file,
            loop: false,
            volumeType: options.volumeType,
            character: options.character,
            bgmFadeTarget: options.bgmFadeTarget,
            bgmFadeSource: options.bgmFadeSource,
          },
          false,
          0,
        );
      } else {
        await state.audio.effect('se', chosen.file);
      }
    } catch {
      // Missing optional BGV clip should not crash background ambient loop.
    }
    if (cancelled || state.controller.signal.aborted) return;
    // Tick 0x607760: signed lo/hi swap (cmovl at 0x607993/0x60799f), offset
    // lo + rand % (hi-lo) via signed idiv (0x6079b3), no >=0 clamp; clip
    // duration (leaf 0x612b00) added only when event byte +0xb4 (named11)
    // is set (cmovne at 0x60798f) and a pcmch channel is loaded.
    const lo = Math.min(chosen.minTime, chosen.maxTime);
    const hi = Math.max(chosen.minTime, chosen.maxTime);
    const gap = hi > lo ? lo + Math.floor(Math.random() * (hi - lo)) : lo;
    const clipMs =
      options.addClipDuration && pcmchNo >= 0 ? await state.audio.effectDurationMs(chosen.file) : 0;
    if (cancelled || state.controller.signal.aborted) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        void step();
      },
      Math.max(16, clipMs + gap),
    );
  };
  void step();
}

export function startSiglusPcmEventSequence(
  state: SiglusAudioDispatchState,
  slot: number,
  pcmchNo: number,
  entries: readonly {file: string; minTime: number; maxTime: number}[],
  options: SiglusPcmEventOptions,
  loop: boolean,
): void {
  // Native 0x5652f0 modes 0 (start_oneshot) and 1 (start_loop); line 472 resets prior state without fading SE.
  stopSiglusPcmEvent(state, slot, false);
  if (!entries.length) return;
  if (state.controller.signal.aborted) return;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abortSignal = state.controller.signal;
  const onAbort = (): void => {
    cancelled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  let index = 0;
  const cancel = (stopSound = true): void => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    if (stopSound) {
      state.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 100);
    }
    abortSignal.removeEventListener('abort', onAbort);
  };
  abortSignal.addEventListener('abort', onAbort, {once: true});
  const entry = {
    cancel,
    config: {
      mode: (loop ? 'loop' : 'oneshot') as 'loop' | 'oneshot',
      pcmchNo,
      entries: entries.map((e) => ({...e, probability: 1})),
      options: {...options},
    },
  };
  state.pcmEvents.set(slot, entry);

  const step = async (): Promise<void> => {
    if (cancelled || state.controller.signal.aborted) return;
    if (index >= entries.length) {
      if (!loop) {
        if (state.pcmEvents.get(slot) === entry) state.pcmEvents.delete(slot);
        abortSignal.removeEventListener('abort', onAbort);
        return;
      }
      index = 0;
    }
    const chosen = entries[index++]!;
    try {
      if (pcmchNo >= 0) {
        await state.audio.pcm(
          pcmchNo,
          {
            resource: chosen.file,
            loop: false,
            volumeType: options.volumeType,
            character: options.character,
            bgmFadeTarget: options.bgmFadeTarget,
            bgmFadeSource: options.bgmFadeSource,
          },
          false,
          0,
        );
      } else {
        await state.audio.effect('se', chosen.file);
      }
    } catch {
      // Ignore missing optional clip
    }
    if (cancelled || state.controller.signal.aborted) return;
    // Same tick formula as random mode (0x607760 site 2 @0x607bc7-0x607bf3):
    // signed gap, clip duration only when named(11) (+0xb4) is set.
    const lo = Math.min(chosen.minTime, chosen.maxTime);
    const hi = Math.max(chosen.minTime, chosen.maxTime);
    const gap = hi > lo ? lo + Math.floor(Math.random() * (hi - lo)) : lo;
    const clipMs =
      options.addClipDuration && pcmchNo >= 0 ? await state.audio.effectDurationMs(chosen.file) : 0;
    if (cancelled || state.controller.signal.aborted) return;
    if (!loop && index >= entries.length) {
      timer = setTimeout(
        () => {
          timer = undefined;
          if (state.pcmEvents.get(slot) === entry) state.pcmEvents.delete(slot);
          abortSignal.removeEventListener('abort', onAbort);
        },
        Math.max(16, clipMs + gap),
      );
      return;
    }
    timer = setTimeout(
      () => {
        timer = undefined;
        void step();
      },
      Math.max(16, clipMs + gap),
    );
  };
  void step();
}

/**
 * pcmevent dispatcher (root 52, native 1.1.141.3 0x5652f0). Named table
 * 0x565cb8: 3=volumeType, 4/5=bgmFadeTarget bytes, 6=character (+0xac),
 * 11=addClipDuration (+0xb4), 12=bgmFadeSource (+0xb2).
 */
export async function executeSiglusPcmeventCommand(
  state: SiglusAudioDispatchState,
  slot: number,
  op: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {args} = command;
  const n = (i: number): number => Number(args[i] ?? 0);
  if (op === 3) {
    // 1.1.141.3 0x5652f0 case 3: stop(wait_flag) fades out channel (100ms) only when arg0 != 0.
    stopSiglusPcmEvent(state, slot, args.length > 0 ? Boolean(n(0)) : false);
    return 0;
  }
  if (op === 5) return Number(state.pcmEvents.has(slot));
  if (op === 4 || op === 6) {
    while (!state.skipping) {
      const active = state.pcmEvents.get(slot);
      if (!active || active.config.mode !== 'oneshot') break;
      if (await state.delay!(32, op === 6)) return 1;
    }
    return 0;
  }
  if (op === 0 || op === 1 || op === 2) {
    const positional = args.length - command.named.length;
    const namedNumber = (id: number): number | undefined =>
      namedNumberAt(args, command.named, positional, id);
    const hasChannel = positional > 0 && typeof args[0] === 'number';
    const pcmchNo = hasChannel ? n(0) : -1;
    const startIdx = hasChannel ? 1 : 0;
    // 1.1.141.3 0x5652f0 named loop (table 0x565cb8): volumeType (3) validated
    // to [-1..31] else 2; named4 -> +0xb0, named5 -> +0xb1, chara (6) -> +0xac.
    // Leaf trace supersedes disc-067's handler-level mapping: named12 -> var
    // [ebp-0x1b8] -> event +0xb2 (0x565c3e), which tick 0x607760 pushes as
    // arg8 to play leaf 0x60f820 -> byte [pcmch+0xef], the same slot pcmch.play
    // fills from its named(11) (table 0x564d94[11]=0x564644, push at 0x56468e)
    // — i.e. bgm_fade_source is named(12) here. Named11 -> +0xb4 (0x565c61)
    // instead gates clip-duration addition in the tick (cmovne 0x60798f).
    const volumeType = volumeTypeFromNamed(args, command.named, positional);
    const opts = {
      volumeType,
      bgmFadeTarget: Boolean(namedNumber(4)) || Boolean(namedNumber(5)),
      bgmFadeSource: Boolean(namedNumber(12)),
      addClipDuration: Boolean(namedNumber(11)),
      character: namedNumber(6),
    };
    if (op === 2) {
      // 1.1.141.3 0x5652f0 lines 1288-1320: random tuple layout is [file, prob?, minTime?, maxTime?].
      const entries: {file: string; minTime: number; maxTime: number; probability: number}[] = [];
      for (let i = startIdx; i < positional; i++) {
        const entry = args[i];
        if (Array.isArray(entry) && typeof entry[0] === 'string') {
          const probability = entry.length >= 2 ? Number(entry[1] ?? 1) : 1;
          const minTime = entry.length >= 3 ? Number(entry[2] ?? 0) : 0;
          const maxTime = entry.length >= 4 ? Number(entry[3] ?? minTime) : minTime;
          entries.push({file: entry[0], minTime, maxTime, probability});
        }
      }
      startSiglusPcmEventRandom(state, slot, pcmchNo, entries, opts);
    } else {
      const entries: {file: string; minTime: number; maxTime: number}[] = [];
      for (let i = startIdx; i < positional; i++) {
        const entry = args[i];
        if (Array.isArray(entry) && typeof entry[0] === 'string') {
          const minTime = entry.length >= 2 ? Number(entry[1] ?? 0) : 0;
          const maxTime = entry.length >= 3 ? Number(entry[2] ?? minTime) : minTime;
          entries.push({file: entry[0], minTime, maxTime});
        }
      }
      startSiglusPcmEventSequence(state, slot, pcmchNo, entries, opts, op === 1);
    }
    return 0;
  }
  return undefined;
}

/**
 * bgmtable dispatcher (root 123, native 1.1.141.3 cases at 0x55017c (0=count,
 * 2=set), 0x550242 (1=check)) and 0x5501e6 (4=set_all over the native table).
 */
export function executeSiglusBgmtableCommand(
  state: SiglusAudioDispatchState,
  member: number | undefined,
  command: SiglusCommand,
): Value | undefined {
  const {args} = command;
  const n = (i: number): number => Number(args[i] ?? 0);
  const s = (i: number): string => String(args[i] ?? '');
  if (member === 0) {
    let count = 0;
    for (const key of state.game.config.keys()) if (/^BGM\.\d+$/.test(key)) count++;
    return count;
  }
  if (member === 1) {
    // 0x550247 returns -1 when the Gameexe track lookup fails.
    const key = s(0).toLowerCase();
    return state.audio.hasBgmTrack(key) ? Number(state.bgmListened.has(key)) : -1;
  }
  if (member === 2) {
    const key = s(0).toLowerCase();
    if (!state.audio.hasBgmTrack(key)) return 0;
    if (n(1)) state.bgmListened.add(key);
    else state.bgmListened.delete(key);
    persistBgmListened(state);
    return 0;
  }
  if (member === 4) {
    // 1.1.141.3 at 0x5501e6 applies the listened flag to all declared tracks.
    const listened = Boolean(n(0));
    for (const [key, value] of state.game.config) {
      if (!/^BGM\.\d+$/.test(key)) continue;
      const track = value.split('"')[1]?.toLowerCase();
      if (!track) continue;
      if (listened) state.bgmListened.add(track);
      else state.bgmListened.delete(track);
    }
    persistBgmListened(state);
    return 0;
  }
  return undefined;
}
