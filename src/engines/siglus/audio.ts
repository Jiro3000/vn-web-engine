import {BrowserAudioContextHost} from '../../audio/browser-audio-context-host.js';
import {ScheduledPcmRange, type PcmRangeSource} from '../../audio/scheduled-pcm-range.js';
import {byteDataView} from '../../core/binary.js';
import {isOggPageStart, readOggPage} from '../../formats/ogg/page.js';
import {parseWave} from '../../formats/riff/wave.js';
import {BlobSource, type ByteSource} from '../../core/source.js';
import {workerSourceOf} from '../../core/worker-source.js';
import {decodeNwa, decodeOwp, openNwa, ovkIndex, readOvk} from '../../formats/siglus/sound.js';
import {WorkerPool, WorkerPoolLane} from '../../platform/worker-pool.js';
import {parseNativeInt} from './mwnd.js';
import type {NwaRequest} from './nwa-worker.js';

export class MissingSiglusVoiceError extends Error {}

export class MissingSiglusSoundError extends Error {}

export function readSiglusBgmTable(config: ReadonlyMap<string, string>): Map<string, string[]> {
  const table = new Map<string, string[]>();
  for (const [key, value] of config) {
    if (!/^BGM\.\d+$/.test(key)) continue;
    const name = value.split('"')[1]?.toLowerCase();
    if (name) table.set(name, value.split(','));
  }
  return table;
}

interface Playing {
  source: AudioBufferSourceNode | ScheduledPcmRange;
  gain: GainNode;
  kind: SiglusAudioKind;
  character?: number | readonly number[];
  volumeType?: number;
  applyAllVolume?: boolean;
  bgmFadeTarget?: boolean;
  bgmFadeSource?: boolean;
  resource?: string | number;
  pcm?: SiglusPcmSource;
  bgm?: BgmTrack;
  /** Absolute source position (seconds) at startsAt; pause folds elapsed into it. */
  startOffset?: number;
  startsAt: number;
  duration: number;
  loop: boolean;
}

interface DecodedSound {
  buffer: AudioBuffer;
  sourceRate: number;
}

interface BgmCacheEntry {
  decoded: Promise<DecodedSound>;
  bytes?: number;
}

const BGM_CACHE_BYTES = 128 * 1024 * 1024;
const BGM_CACHE_ENTRIES = 16;
const NWA_STREAM_MIN_BYTES = 10 * 1024 * 1024;
// Siglus 1.1.102.1 creates 16 voices for the SE mixer at 0x5d5239.
const seVoices = Array.from({length: 16}, (_, index) => `se:${index}`);

const soundExtensions = ['wav', 'nwa', 'ogg', 'owp'] as const;
type SoundExtension = (typeof soundExtensions)[number];

interface BgmRange {
  name: string;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  start: number;
  sourceRate: number;
}

type BufferedBgm = BgmRange & {buffer: AudioBuffer};
type BgmTrack = BufferedBgm | (BgmRange & {stream: PcmRangeSource});

export interface SiglusBgmCheckpoint {
  name: string;
  loop: boolean;
  level?: number;
  ready?: boolean;
  pendingResume?: boolean;
  resumeDelayMs?: number;
  resumeFadeMs?: number;
  resumeStartSec?: number;
  /** Folded branch cursor (sec) for paused/prepared or playing tracks whose cursor moved past the configured track start; the loader reopens at this cursor instead of the configured start. */
  startSec?: number;
}

interface SiglusPcmSource {
  resource: string | number;
  loop: boolean;
  volumeType?: number;
  character?: number;
  bgmName?: string;
  applyAllVolume?: boolean;
  bgmFadeTarget?: boolean;
  bgmFadeSource?: boolean;
}

export interface SiglusPcmCheckpoint {
  channel: number;
  level: number;
  source?: SiglusPcmSource;
  ready?: boolean;
  pendingResume?: boolean;
  /** Folded branch cursor (sec) when the channel was paused or had advanced past its segment start; restore patches the prepared segment before resuming. */
  startSec?: number;
}

export type SiglusAudioKind = 'BGM' | 'KOE' | 'PCM' | 'SE';
const mixKinds = ['ALL', 'BGM', 'KOE', 'PCM', 'SE', 'MOV'] as const;
type MixKind = (typeof mixKinds)[number];
// 1.1.141.3 0x619580 & 0x56c385..0x56c752: sound_volume[0..4] & sound_onoff[0..4] alias BGM..MOV.
const soundTypeKinds = ['BGM', 'KOE', 'PCM', 'SE', 'MOV'] as const;

/**
 * Native Siglus DirectSound volume curve (0x6e0bd0):
 * converts normalized linear level v in [0, 1] to DirectSound hundredths of dB
 * clamp(trunc((ln(v) / float(ln(10))) * 5000), -10000, 0), then linear WebAudio gain 10^(dB / 2000) ≈ v^2.5.
 */
export function siglusVolumeGain(normalized: number): number {
  if (!Number.isFinite(normalized) || normalized <= 0) return 0;
  if (normalized >= 1) return 1;
  const hundredthsDb = Math.max(
    -10000,
    Math.min(0, Math.trunc((Math.log(normalized) / Math.fround(Math.LN10)) * 5000)),
  );
  return hundredthsDb <= -10000 ? 0 : Math.pow(10, hundredthsDb / 2000);
}

export class SiglusAudio {
  private readonly context = new AudioContext({latencyHint: 'interactive'});
  private readonly host = new BrowserAudioContextHost(this.context, document);
  private readonly soundLevels = new Map<number, number>();
  private readonly soundDisabled = new Set<number>();
  private readonly pendingPlayback = new Map<
    string,
    {pcm?: {source: SiglusPcmSource; ready: boolean}}
  >();
  private readonly pendingPromises = new Map<string, Promise<void>>();
  private pendingBgm?: {name: string; loop: boolean};
  private readonly preparedPcm = new Map<
    string,
    {source: SiglusPcmSource; buffer: AudioBuffer; bgm?: BgmTrack; start?: number}
  >();
  private preparedBgm?: BgmTrack;
  private retainedBgm?: {track: BgmTrack; startsAt: number; fadeEndsAt: number};
  private pendingBgmResume?: {track: BgmTrack; fade: number; fireAt: number};
  /** Channels whose branch still lives after pause (native +0x38 retained). */
  private pausedChannels = new Set<string>();
  private pausedBgmTrack?: BgmTrack;
  private readonly bgmTable: ReadonlyMap<string, string[]>;
  private readonly bgmCache = new Map<string, BgmCacheEntry>();
  private bgmCacheBytes = 0;
  private readonly nwaStreams = new Map<string, Promise<PcmRangeSource>>();
  private nwaWorker?: WorkerPool<NwaRequest, ReturnType<typeof decodeNwa>>;
  private readonly nwaQueue = new WorkerPoolLane();
  private readonly voiceCache = new Map<number, Promise<AudioBuffer>>();
  // Native voice manager vector<float> at +0x150: per-voice lip/volume
  // curve loaded from koe/<bank>/z%09d.vol.csv by 0x611370, cleared by
  // the stop leaf 0x610ac0 (Pillar2 #143).
  private voiceLipCurve: number[] = [];
  private readonly channelLevels = new Map<string, number>();
  private readonly playing = new Map<string, Playing>();
  private nextSeVoice = 0;
  private readonly fadeEnds = new Map<string, number>();
  private readonly volumeFadeEnds = new Map<string, number>();
  private readonly indexes = new Map<string, ReturnType<typeof ovkIndex>>();
  private readonly ovkSources = new Map<string, ByteSource>();
  private readonly effects = new Map<string, Promise<AudioBuffer>>();
  private readonly active = new Set<Playing>();
  private readonly measured = new WeakMap<AudioBuffer, {peak: number; rms: number}>();
  private closed = false;
  private readonly levels = new Map<MixKind, number>();
  private readonly disabled = new Set<MixKind>();
  private voiceDuck = 1;
  private voiceDuckLevel = 255;
  private readonly bgmFadeInStart: number;
  private readonly bgmFadeInLen: number;
  private readonly bgmFadeOutStart: number;
  private readonly bgmFadeOutLen: number;
  private readonly bgmFadeVolume: number;
  private readonly characterGroupCount: number;
  // 1.1.141.3 0x62f200..0x62f348: a chara_no may belong to multiple CHRKOE groups.
  private readonly voiceGroups = new Map<number, number[]>();
  private readonly characterDefaults = new Map<number, {enabled: boolean; level: number}>();
  private readonly characterLevels = new Map<number, number>();
  private readonly characterSwitches = new Map<number, boolean>();
  private readonly fading = new Map<string, Set<Playing>>();
  private voiceDuckingActive = false;
  private voiceDuck2Active = false;
  private scriptBgmFade = false;
  private pendingBgmPaused = false;

  constructor(
    private readonly files: ReadonlyMap<string, ByteSource>,
    private readonly config: ReadonlyMap<string, string>,
    private readonly root: HTMLElement,
    private readonly settingsKey: string,
  ) {
    // Native 1.1.141.3 0x697e5a..0x697e82 presets & 0x6a0f2c..0x6a0fe5 %d parser:
    // IN_START_TIME=0, IN_TIME_LEN=500ms, OUT_START_TIME=0, OUT_TIME_LEN=500ms.
    const readMs = (key: string, defaultMs: number): number => {
      const value = parseNativeInt(config.get(key), defaultMs);
      return value > 0 ? value / 1000 : 0;
    };
    this.bgmFadeInStart = readMs('BGMFADE2.IN_START_TIME', 0);
    this.bgmFadeInLen = readMs('BGMFADE2.IN_TIME_LEN', 500);
    this.bgmFadeOutStart = readMs('BGMFADE2.OUT_START_TIME', 0);
    this.bgmFadeOutLen = readMs('BGMFADE2.OUT_TIME_LEN', 500);
    // BGMFADE2.VOLUME (suffix 0xa75a94, loader store at 0x6a101b, preset 0
    // at 0x697e82): raw %d duck2 target for the envelope evaluator at
    // 0x682501 (IN branch level = duck + elapsed*(VOLUME-duck)/len, no
    // clamp); consumed as the settled duck2 level in volumeLevel255.
    this.bgmFadeVolume = parseNativeInt(config.get('BGMFADE2.VOLUME'), 0);
    this.bgmTable = readSiglusBgmTable(config);
    // 1.1.141.3 0x695883 presets CHRKOE.CNT=64; 0x69cf7e..0x69cfb1 parses %d & validates [0, 256] (else retains 64).
    const parsedChrKoe = parseNativeInt(config.get('CHRKOE.CNT'), 64);
    this.characterGroupCount = parsedChrKoe >= 0 && parsedChrKoe <= 256 ? parsedChrKoe : 64;
    for (const [key, value] of config) {
      const index = /^CHRKOE\.(\d+)$/.exec(key)?.[1];
      if (index === undefined) continue;
      const group = Number(index);
      if (!this.hasCharacterGroup(group)) continue;
      const members = /\(([^()]*)\)\s*$/.exec(value)?.[1];
      const defaults = /^"[^"]*"\s*,\s*-?\d+\s*,\s*"[^"]*"\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,/.exec(
        value,
      );
      if (defaults) {
        this.characterDefaults.set(group, {
          enabled: Number(defaults[1]) !== 0,
          level: Math.max(0, Math.min(255, Number(defaults[2]))),
        });
      }
      for (const member of members?.split(',') ?? []) {
        const id = member.trim();
        if (id && Number.isInteger(Number(id))) {
          const chara = Number(id);
          let groups = this.voiceGroups.get(chara);
          if (!groups) this.voiceGroups.set(chara, (groups = []));
          if (!groups.includes(group)) groups.push(group);
        }
      }
    }
    // 1.1.141.3 0x619580..0x619637 & 0xa751dc ('ONOFF = %d'): initialize ALL/BGM/KOE/PCM/SE/MOV enable defaults.
    for (const kind of mixKinds) {
      if (parseNativeInt(config.get('CONFIG.VOLUME.' + kind + '_ONOFF'), 1) === 0)
        this.disabled.add(kind);
    }
    const saved = root.ownerDocument.defaultView?.localStorage.getItem(settingsKey);
    if (!saved) return;
    try {
      const {
        levels,
        disabled,
        characters,
        characterSwitches,
        mutedCharacters,
        soundLevels,
        soundDisabled,
      } = JSON.parse(saved);
      if (Array.isArray(disabled)) this.disabled.clear();
      for (const kind of mixKinds) {
        const level = levels?.[kind];
        if (typeof level === 'number' && Number.isFinite(level))
          this.levels.set(kind, Math.max(0, Math.min(255, level)));
        if (Array.isArray(disabled) && disabled.includes(kind)) this.disabled.add(kind);
      }
      if (Array.isArray(characters))
        for (const entry of characters) {
          if (Array.isArray(entry) && this.hasCharacterGroup(entry[0]) && Number.isFinite(entry[1]))
            this.characterLevels.set(entry[0], Math.max(0, Math.min(255, entry[1])));
        }
      if (Array.isArray(characterSwitches)) {
        for (const entry of characterSwitches)
          if (
            Array.isArray(entry) &&
            this.hasCharacterGroup(entry[0]) &&
            typeof entry[1] === 'boolean'
          )
            this.characterSwitches.set(entry[0], entry[1]);
      } else if (Array.isArray(mutedCharacters)) {
        for (const group of mutedCharacters)
          if (this.hasCharacterGroup(group)) this.characterSwitches.set(group, false);
      }
      // Extended sound_volume/sound_onoff slots 5..31 (types 0..4 alias the
      // mix kinds above and persist through levels/disabled instead).
      if (Array.isArray(soundLevels))
        for (const entry of soundLevels)
          if (
            Array.isArray(entry) &&
            Number.isInteger(entry[0]) &&
            entry[0] >= 5 &&
            entry[0] < 32 &&
            Number.isFinite(entry[1])
          )
            this.soundLevels.set(entry[0], Math.max(0, Math.min(255, entry[1])));
      if (Array.isArray(soundDisabled))
        for (const type of soundDisabled)
          if (Number.isInteger(type) && type >= 5 && type < 32) this.soundDisabled.add(type);
    } catch {
      // An unreadable settings record falls back to the installation defaults.
    }
  }

  resume(): Promise<void> {
    return this.host.resume();
  }

  hasBgmTrack(name: string): boolean {
    return this.bgmTable.has(name.toLowerCase());
  }

  private async decodeSound(
    file: ByteSource,
    extension: SoundExtension,
    readSourceRate = false,
  ): Promise<DecodedSound> {
    if (extension === 'nwa') {
      let decoded: ReturnType<typeof decodeNwa> | undefined;
      if (readSourceRate && typeof Worker !== 'undefined') {
        const worker = this.nwaDecodeWorker();
        // Queue the backing file, so inactive requests hold no compressed PCM buffer.
        if (worker.available)
          decoded = await worker.run({source: await workerSourceOf(file)}, [], this.nwaQueue);
        if (this.closed) throw new Error('Siglus audio closed during NWA decode');
      }
      const {channels, rate, pcm} = decoded ?? decodeNwa(await file.read(0, file.size));
      const buffer = this.context.createBuffer(channels, pcm.length / channels, rate);
      for (let channel = 0; channel < channels; channel++) {
        const dest = buffer.getChannelData(channel);
        for (let i = 0; i < dest.length; i++) dest[i] = pcm[i * channels + channel]! / 32768;
      }
      return {buffer, sourceRate: rate};
    }
    const encoded = new Uint8Array(await file.read(0, file.size));
    const bytes = extension === 'owp' ? decodeOwp(encoded) : encoded;
    let sourceRate: number | undefined;
    if (readSourceRate) {
      if (extension === 'wav') sourceRate = parseWave(bytes).sampleRate;
      else {
        const page = isOggPageStart(bytes, 0) ? readOggPage(bytes, 0) : null;
        if (!page) throw new Error('Missing Siglus BGM Vorbis header');
        sourceRate = byteDataView(page.bytes).getUint32(page.bodyOffset + 12, true);
        if (!sourceRate) throw new Error('Invalid Siglus BGM sample rate');
      }
    }
    const buffer = await this.context.decodeAudioData(bytes.buffer);
    return {buffer, sourceRate: sourceRate ?? buffer.sampleRate};
  }

  private nwaDecodeWorker(): NonNullable<SiglusAudio['nwaWorker']> {
    return (this.nwaWorker ??= new WorkerPool(
      () => new Worker(new URL('./nwa-worker.js', import.meta.url), {type: 'module'}),
      1,
    ));
  }

  private async loadNwaStream(key: string, file: ByteSource): Promise<PcmRangeSource> {
    let pending = this.nwaStreams.get(key);
    if (pending) this.nwaStreams.delete(key);
    else
      pending = (async () => {
        const reader = await openNwa(file);
        const worker = typeof Worker === 'undefined' ? undefined : this.nwaDecodeWorker();
        const source = worker?.available ? await workerSourceOf(file) : undefined;
        const cache = new Map<string, Promise<Int16Array>>();
        const read: PcmRangeSource['read'] = async (frame, count, signal) => {
          signal?.throwIfAborted();
          const rangeKey = `${frame}:${count}`;
          let decoded = cache.get(rangeKey);
          if (decoded) cache.delete(rangeKey);
          else {
            decoded =
              source && worker?.available
                ? worker
                    .run({source, range: {key, frame, count}}, [], this.nwaQueue)
                    .then((result) => result?.pcm ?? reader.read(frame, count))
                : reader.read(frame, count);
            const job = decoded;
            void job.catch(() => {
              if (cache.get(rangeKey) === job) cache.delete(rangeKey);
            });
          }
          cache.set(rangeKey, decoded);
          if (cache.size > 8) cache.delete(cache.keys().next().value!);
          const pcm = await decoded;
          signal?.throwIfAborted();
          return pcm;
        };
        return {...reader, read};
      })();
    this.nwaStreams.set(key, pending);
    if (this.nwaStreams.size > 8) this.nwaStreams.delete(this.nwaStreams.keys().next().value!);
    try {
      return await pending;
    } catch (error) {
      if (this.nwaStreams.get(key) === pending) this.nwaStreams.delete(key);
      throw error;
    }
  }

  private async loadSound(path: string, readSourceRate = false): Promise<DecodedSound> {
    // Both BGM and effects use the resolver at 0x610de0 in Siglus 1.1.134.0.
    for (const extension of soundExtensions) {
      const file = this.files.get(`${path}.${extension}`);
      if (file) return this.decodeSound(file, extension, readSourceRate);
    }
    throw new MissingSiglusSoundError(`Missing Siglus sound ${path}`);
  }

  private loadBgm(name: string, loop: boolean): Promise<BufferedBgm>;
  private loadBgm(
    name: string,
    loop: boolean,
    startSample: number | undefined,
    allowStream: true,
  ): Promise<BgmTrack>;
  private async loadBgm(
    name: string,
    loop: boolean,
    startSample?: number,
    allowStream = false,
  ): Promise<BgmTrack> {
    const key = name.toLowerCase();
    const fields = this.bgmTable.get(key) ?? [];
    const file = fields[1]?.split('"')[1] ?? name;
    const path = `bgm/${file.toLowerCase()}`;
    const nwa =
      allowStream && !this.files.has(`${path}.wav`) ? this.files.get(`${path}.nwa`) : undefined;
    if (nwa && nwa.size >= NWA_STREAM_MIN_BYTES) {
      const stream = await this.loadNwaStream(path, nwa);
      const range = this.bgmRange(
        name,
        fields,
        loop,
        startSample,
        stream.rate,
        stream.frames / stream.rate,
      );
      const first = Math.round(range.start * stream.rate);
      const end = Math.round(range.loopEnd * stream.rate);
      if (first < end)
        await stream.read(first, Math.min(end - first, Math.ceil(stream.rate * 1.5)));
      return {...range, stream};
    }
    let entry = this.bgmCache.get(path);
    if (entry) {
      this.bgmCache.delete(path);
      this.bgmCache.set(path, entry);
    } else {
      const pending: BgmCacheEntry = {decoded: this.loadSound(path, true)};
      this.bgmCache.set(path, pending);
      void pending.decoded.then(
        ({buffer}) => {
          if (this.bgmCache.get(path) !== pending) return;
          pending.bytes = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
          this.bgmCacheBytes += pending.bytes;
          for (const [key, cached] of this.bgmCache) {
            if (this.bgmCacheBytes <= BGM_CACHE_BYTES && this.bgmCache.size <= BGM_CACHE_ENTRIES)
              break;
            if (cached.bytes === undefined) continue;
            this.bgmCacheBytes -= cached.bytes;
            this.bgmCache.delete(key);
          }
        },
        () => {
          if (this.bgmCache.get(path) === pending) this.bgmCache.delete(path);
        },
      );
      entry = pending;
    }
    const {buffer, sourceRate} = await entry.decoded;
    return {...this.bgmRange(name, fields, loop, startSample, sourceRate, buffer.duration), buffer};
  }

  private bgmRange(
    name: string,
    fields: readonly string[],
    loop: boolean,
    startSample: number | undefined,
    sourceRate: number,
    duration: number,
  ): BgmRange {
    // Gameexe %d consumes a signed integer, leaving trailing comments unread.
    const sampleField = (index: number, fallback: number): number => {
      const sample = Number.parseInt(fields[index] ?? '', 10);
      return Number.isSafeInteger(sample) ? sample : fallback;
    };
    const configuredStart = sampleField(2, 0);
    const end = sampleField(3, -1);
    const loopEnd = end < 0 ? duration : Math.min(duration, end / sourceRate);
    const loopStart = Math.min(loopEnd, Math.max(0, sampleField(4, 0) / sourceRate));
    const sample = startSample === undefined || startSample < 0 ? configuredStart : startSample;
    const start = Math.min(loopEnd, Math.max(0, sample / sourceRate));
    return {
      name,
      loop,
      loopStart,
      loopEnd,
      start: loop && start >= loopEnd && loopEnd > loopStart ? loopStart : start,
      sourceRate,
    };
  }

  bgmStart(
    name: string,
    loop = true,
    fade = 0,
    crossfade = 0,
    delay = 0,
    startSample?: number,
  ): void {
    void this.bgm(name, loop, fade, crossfade, delay, startSample).catch(() => {});
  }

  async bgm(
    name: string,
    loop = true,
    fade = 0,
    crossfade = 0,
    delay = 0,
    startSample?: number,
  ): Promise<void> {
    if (this.closed) return;
    // Native 1.1.141.3 0x60dba0 lines 157-173: re-playing the same track with both old and new loop=true is a no-op.
    if (loop && this.isLoopingBgm(name)) return;
    const request = {};
    this.preparedBgm = undefined;
    // A fresh play replaces the branch (native play leaf 0x60dba0), so a
    // delayed-resume countdown from the previous branch must not fire
    // this track while the new one is still decoding.
    this.pendingBgmResume = undefined;
    this.pendingBgmPaused = false;
    this.pendingPlayback.set('bgm', request);
    this.pendingBgm = {name, loop};
    this.syncBgmName();
    const job = (async () => {
      const track = await this.loadBgm(name, loop, startSample, true);
      if (this.closed || this.pendingPlayback.get('bgm') !== request) return;
      const paused = this.pendingBgmPaused;
      this.pendingBgmPaused = false;
      this.pendingBgm = undefined;
      this.pendingPlayback.delete('bgm');
      if (paused) {
        this.preparedBgm = track;
        this.syncBgmName();
        return;
      }
      this.playBgmTrack(track, fade, delay, crossfade);
    })();
    this.pendingPromises.set('bgm', job);
    try {
      await job;
    } finally {
      if (this.pendingPromises.get('bgm') === job) this.pendingPromises.delete('bgm');
      if (this.pendingPlayback.get('bgm') === request) {
        this.pendingPlayback.delete('bgm');
        this.pendingBgm = undefined;
        this.syncBgmName();
      }
    }
  }

  private playBgmTrack(track: BgmTrack, fade: number, delay: number, crossfade = 0): void {
    this.retainedBgm = undefined;
    this.pendingBgmResume = undefined;
    if ('stream' in track) {
      this.playBgmStream(track, fade, delay, crossfade);
      return;
    }
    const {name, buffer, loop, loopStart, loopEnd, start, sourceRate} = track;
    this.start('bgm', buffer, 'BGM', {
      loop,
      loopStart,
      loopEnd,
      start,
      fade,
      delay,
      stopFade: crossfade,
      sourceRate,
      resource: name,
      bgm: track,
    });
    if (!this.closed) this.root.dataset.bgm = name;
  }

  // Native play leaf 0x60dba0 arg4 -> branch-stop 0x612760 (0x60dc3f):
  // the outgoing BGM keeps its fade-out over `crossfade` while the new
  // branch opens; `stopFade` must not be cancelled by start()'s hard stop.
  private playBgmStream(
    track: BgmRange & {stream: PcmRangeSource},
    fade: number,
    delay: number,
    crossfade = 0,
  ): void {
    if (this.closed) return;
    this.stop('bgm', crossfade);
    this.retainedBgm = undefined;
    const gain = this.context.createGain();
    const volume = this.playbackVolume('bgm', 'BGM');
    const now = this.context.currentTime;
    const startsAt = now + Math.max(75, delay) / 1000;
    const initial = fade > 0 ? 0 : volume;
    gain.gain.setValueAtTime(initial, now);
    if (fade > 0) {
      gain.gain.setValueAtTime(0, startsAt);
      const fadeEnd = startsAt + fade / 1000;
      gain.gain.linearRampToValueAtTime(volume, fadeEnd);
      this.volumeFadeEnds?.set('bgm', fadeEnd);
    } else {
      this.volumeFadeEnds?.delete('bgm');
    }
    gain.connect(this.context.destination);

    const {stream, sourceRate, name} = track;
    const first = Math.round(track.start * sourceRate);
    const end = Math.round(track.loopEnd * sourceRate);
    const loopStart = Math.round(track.loopStart * sourceRate);
    const loop = track.loop && end > loopStart;
    const source = new ScheduledPcmRange(
      this.context,
      stream,
      gain,
      startsAt,
      first,
      end,
      loop ? loopStart : undefined,
      (buffer) =>
        this.tracePlayback(buffer, {
          channel: 'bgm',
          resource: name,
          gain: volume,
          frames: stream.frames,
          streaming: true,
          startSample: first,
          startDelay: Math.max(0, delay),
          sourceRate,
          loop,
          loopStartSample: loopStart,
          loopEndSample: end,
        }),
      (error) => console.error(`Siglus BGM stream ${name}:`, error),
    );
    this.registerPlayback('bgm', {
      source,
      gain,
      kind: 'BGM',
      resource: name,
      bgm: track,
      startOffset: track.start,
      startsAt,
      duration: (end - first) / sourceRate,
      loop,
    });
    this.root.dataset.bgm = name;
    this.root.dataset.audioState = this.context.state;
    source.start();
  }

  async readyBgm(name: string, loop: boolean, fade = 0, startSample?: number): Promise<void> {
    if (this.closed) return;
    // Preparing a track replaces the branch buffer; a pending delayed
    // resume for the previous branch must not start it afterwards.
    this.pendingBgmResume = undefined;
    const request = {};
    this.pendingPlayback.set('bgm', request);
    this.pendingPromises.delete('bgm');
    this.pendingBgm = undefined;
    this.syncBgmName();
    try {
      const track = await this.loadBgm(name, loop, startSample, true);
      if (this.closed || this.pendingPlayback.get('bgm') !== request) return;
      this.stop('bgm', fade);
      this.preparedBgm = track;
    } catch (error) {
      // Native branch-open leaf 0x611200 reports a missing sound file by
      // returning false; the play leaf 0x60dba0 tests the result at
      // 0x60dcab and jumps to its cleanup tail 0x60dcf9 with no branch
      // installed and no fault. Awaited ready/restore callers mirror
      // that silence (fire-and-forget bgmStart already swallows), while
      // a same-named stale prepared branch is dropped so a later resume
      // cannot replay it under the missing track's name.
      if (!(error instanceof MissingSiglusSoundError)) throw error;
      if (this.preparedBgm?.name.toLowerCase() === name.toLowerCase()) this.preparedBgm = undefined;
    } finally {
      if (this.pendingPlayback.get('bgm') === request) this.pendingPlayback.delete('bgm');
    }
  }

  pauseBgm(fade: number): void {
    if (this.pendingBgmResume) {
      // Delayed resume (0x60df00 countdown) has not started the branch
      // yet: pausing cancels the countdown and freezes the track as the
      // prepared/paused branch at its retained cursor.
      const {track} = this.pendingBgmResume;
      this.pendingBgmResume = undefined;
      (this.pausedChannels ??= new Set()).add('bgm');
      this.pausedBgmTrack = track;
      this.preparedBgm = track;
      return;
    }
    if (this.pendingBgm) {
      this.pendingBgmPaused = true;
      this.stopActiveChannel('bgm', fade);
      return;
    }
    const playing = this.playing.get('bgm');
    const track = playing?.bgm;
    if (!track) return;
    const elapsed = this.context.currentTime - playing.startsAt + Math.max(0, fade) / 1000;
    let start = track.start + Math.max(0, elapsed);
    if (track.loop && start >= track.loopEnd && track.loopEnd > track.loopStart)
      start = track.loopStart + ((start - track.loopStart) % (track.loopEnd - track.loopStart));
    this.stop('bgm', fade);
    // Native pause (0x612870) retains the branch (+0x38=1, word +0x4c=0x0101
    // during the fade): check returns 2 in the fade, then 1 with the cursor
    // frozen at the pause point — unlike stop-complete (0x6f28b0 clears it).
    (this.pausedChannels ??= new Set()).add('bgm');
    this.pausedBgmTrack = {...track, start};
    if (track.loop || start < track.loopEnd) this.preparedBgm = {...track, start};
  }

  private foldBgmStart(track: BgmTrack, elapsedSec: number): number {
    let start = track.start + Math.max(0, elapsedSec);
    if (track.loop && start >= track.loopEnd && track.loopEnd > track.loopStart)
      start = track.loopStart + ((start - track.loopStart) % (track.loopEnd - track.loopStart));
    return start;
  }

  private retainedTrackAtResume(): BgmTrack | undefined {
    const retained = this.retainedBgm;
    if (!retained) return undefined;
    if (this.context.currentTime >= retained.fadeEndsAt) {
      this.retainedBgm = undefined;
      return undefined;
    }
    return {
      ...retained.track,
      start: this.foldBgmStart(retained.track, this.context.currentTime - retained.startsAt),
    };
  }

  private cancelBgmFadeOut(): void {
    const fading = this.fading.get('bgm');
    if (!fading) return;
    const now = this.context.currentTime;
    for (const old of fading) {
      try {
        old.source.stop(now);
      } catch {
        // Source already stopped.
      }
      try {
        old.gain.disconnect();
      } catch {
        // Already disconnected.
      }
      this.active?.delete(old);
    }
    this.fading.delete('bgm');
    this.fadeEnds.delete('bgm');
  }

  processPendingBgmResume(): void {
    const pending = this.pendingBgmResume;
    if (!pending || this.context.currentTime < pending.fireAt) return;
    this.pendingBgmResume = undefined;
    this.cancelBgmFadeOut();
    this.playBgmTrack(pending.track, pending.fade, 0);
  }

  resumeBgm(fade = 0, delay = 0): void {
    this.pendingBgmPaused = false;
    const track = this.preparedBgm ?? this.retainedTrackAtResume();
    if (!track) return;
    this.retainedBgm = undefined;
    if (delay > 0) {
      // Native delayed resume (0x60df00): store bc=delay/c0=fade and do
      // not start the branch until the timer fires.
      this.pendingBgmResume = {
        track,
        fade: Math.max(0, fade),
        fireAt: this.context.currentTime + delay / 1000,
      };
      return;
    }
    this.pendingBgmResume = undefined;
    this.cancelBgmFadeOut();
    this.playBgmTrack(track, fade, 0);
  }

  isLoopingBgm(name: string): boolean {
    const lower = name.toLowerCase();
    if (this.pendingBgm)
      return this.pendingBgm.name.toLowerCase() === lower && this.pendingBgm.loop;
    const playing = this.playing.get('bgm')?.bgm;
    return Boolean(playing && playing.name.toLowerCase() === lower && playing.loop);
  }

  bgmName(): string {
    return (
      this.preparedBgm?.name ??
      this.pendingBgm?.name ??
      this.pendingBgmResume?.track.name ??
      this.playing.get('bgm')?.bgm?.name ??
      ''
    );
  }

  private syncBgmName(): void {
    const name = this.pendingBgm?.name ?? this.playing.get('bgm')?.bgm?.name;
    if (name) this.root.dataset.bgm = name;
    else delete this.root.dataset.bgm;
  }

  bgmPlayPosition(): number {
    const positionOf = (active: Playing): number => {
      const bgm = active.bgm!;
      // Native 0x6e0730 returns source PCM frames, even when Web Audio resamples.
      const elapsedSec = Math.max(0, this.context.currentTime - active.startsAt);
      const rawSec = bgm.start + elapsedSec;
      if (bgm.loop && bgm.loopEnd > bgm.loopStart && rawSec >= bgm.loopEnd) {
        const span = bgm.loopEnd - bgm.loopStart;
        const looped = bgm.loopStart + ((rawSec - bgm.loopStart) % span);
        return Math.floor(looped * bgm.sourceRate);
      }
      return Math.floor(Math.min(rawSec, bgm.loopEnd) * bgm.sourceRate);
    };
    const active = this.playing.get('bgm');
    if (active?.bgm) return positionOf(active);
    // During stop/pause fades the native cursor keeps advancing (0x6f3710);
    // after the fade completes the stop-complete path has cleared it.
    const fading =
      (this.fadeEnds.get('bgm') ?? 0) > this.context.currentTime
        ? this.fading.get('bgm')
        : undefined;
    if (fading) {
      const entry = [...fading].at(-1);
      if (entry?.bgm) return positionOf(entry);
    }
    const paused = this.preparedBgm ?? this.pausedBgmTrack;
    return paused ? Math.floor(paused.start * paused.sourceRate) : 0;
  }

  bgmCheckpoint(): SiglusBgmCheckpoint | undefined {
    const level = this.channelLevel('bgm');
    if (this.pendingBgmResume) {
      const {track, fade, fireAt} = this.pendingBgmResume;
      return {
        name: track.name,
        loop: track.loop,
        level,
        pendingResume: true,
        resumeDelayMs: Math.max(0, (fireAt - this.context.currentTime) * 1000),
        resumeFadeMs: fade,
        resumeStartSec: track.start,
      };
    }
    if (this.preparedBgm) {
      // A paused branch (pauseBgm folded the advancing cursor into the
      // prepared track start) must reload at that cursor, not at the
      // configured track start; a merely ready-prepared track keeps the
      // legacy shape (loader recomputes the configured start).
      const paused =
        this.pausedChannels?.has('bgm') && this.pausedBgmTrack?.name === this.preparedBgm.name;
      return {
        name: this.preparedBgm.name,
        loop: this.preparedBgm.loop,
        level,
        ready: true,
        ...(paused ? {startSec: this.preparedBgm.start} : {}),
      };
    }
    if (this.pendingBgm?.loop)
      return {name: this.pendingBgm.name, loop: this.pendingBgm.loop, level};
    const playing = this.playing.get('bgm');
    if (!playing?.bgm) return;
    const pendingResume = playing.startsAt > this.context.currentTime;
    const {name, loop} = playing.bgm;
    if (loop || pendingResume) {
      const folded = this.foldBgmStart(playing.bgm, this.context.currentTime - playing.startsAt);
      return {
        name,
        loop,
        level,
        pendingResume: pendingResume || undefined,
        ...(folded !== playing.bgm.start ? {startSec: folded} : {}),
      };
    }
  }

  async restoreBgm(
    checkpoint?: SiglusBgmCheckpoint,
    level = checkpoint?.level ?? 255,
  ): Promise<void> {
    this.setChannelLevel('bgm', level, 0);
    if (!checkpoint) return;
    // The Windows loader uses the saved countdown to select the source,
    // then opens it with zero delay at the configured track start.
    if (checkpoint.resumeDelayMs !== undefined) {
      // Native loader (existing TS note): saved countdown selects the
      // source, then opens at the saved cursor with zero delay.
      await this.readyBgm(checkpoint.name, checkpoint.loop);
      // A missing track prepares nothing (native open false -> cleanup
      // tail 0x60dcf9); never replay a differently-named stale branch.
      const track =
        this.preparedBgm?.name.toLowerCase() === checkpoint.name.toLowerCase()
          ? this.preparedBgm
          : undefined;
      if (track) this.preparedBgm = undefined;
      if (track)
        this.playBgmTrack(
          {...track, start: checkpoint.resumeStartSec ?? track.start},
          checkpoint.resumeFadeMs ?? 0,
          0,
        );
      return;
    }
    if (checkpoint.ready) {
      await this.readyBgm(checkpoint.name, checkpoint.loop);
      if (
        checkpoint.startSec !== undefined &&
        this.preparedBgm?.name.toLowerCase() === checkpoint.name.toLowerCase()
      )
        this.preparedBgm = {...this.preparedBgm, start: checkpoint.startSec};
    } else if (checkpoint.startSec !== undefined) {
      // Playing branch with a folded cursor: reopen at the saved cursor
      // (same loader path as the resume-delay branch above), not at the
      // configured track start.
      await this.readyBgm(checkpoint.name, checkpoint.loop);
      const track =
        this.preparedBgm?.name.toLowerCase() === checkpoint.name.toLowerCase()
          ? this.preparedBgm
          : undefined;
      if (track) this.preparedBgm = undefined;
      if (track) this.playBgmTrack({...track, start: checkpoint.startSec}, 0, 0);
    } else {
      try {
        await this.bgm(checkpoint.name, checkpoint.loop);
      } catch (error) {
        // Checkpoints captured while a missing track's load was pending
        // name a file that does not exist; the native loader's failed
        // open (0x611200 false) restores silence, not a fault.
        if (!(error instanceof MissingSiglusSoundError)) throw error;
      }
    }
  }

  async prefetchVoice(id: number): Promise<void> {
    if (this.closed || !Number.isInteger(id) || id < 0 || this.voiceCache.has(id)) return;
    await this.voiceBuffer(id).catch(() => {});
  }

  async prefetchSound(name: string, music: boolean): Promise<void> {
    if (this.closed) return;
    try {
      if (music) await this.loadBgm(name, true, undefined, true);
      else await this.effectBuffer(name);
    } catch (error) {
      // Speculative prefetch of an unshipped asset (e.g. a Gameexe BGM
      // entry with no file, or a BGM_LIST.dbs template row) is silent,
      // mirroring the native branch-open false -> cleanup-tail path.
      if (!(error instanceof MissingSiglusSoundError)) throw error;
    }
  }

  voiceStart(
    id: number,
    channel = 'voice',
    character?: number,
    volumeType?: number,
    playbackRate?: number,
  ): void {
    void this.voice(id, channel, character, volumeType, playbackRate).catch(() => {});
  }

  async voice(
    id: number,
    channel = 'voice',
    character?: number,
    volumeType?: number,
    playbackRate?: number,
  ): Promise<void> {
    const isSe = channel === 'se';
    if (isSe) channel = this.allocateSeVoice();
    const request = {};
    this.pendingPlayback.set(channel, request);
    const job = (async () => {
      const buffer = await this.voiceBuffer(id);
      if (this.closed || this.pendingPlayback.get(channel) !== request) return;
      // Native 0x611370 loads the .vol.csv curve on the KOE voice manager after
      // decode setup and before Play; stampeding requests and SE channels skip it (Pillar2 #143).
      if (channel === 'voice') await this.loadVoiceLipCurve(id);
      if (this.closed || this.pendingPlayback.get(channel) !== request) return;
      this.pendingPlayback.delete(channel);
      // 1.1.141.3 0x564e00 lines 1061-1092: se.play_by_koe_no plays on SE voice mixer (SE volume).
      this.start(channel, buffer, isSe ? 'SE' : 'KOE', {
        resource: id,
        volumeType,
        playbackRate,
        character: this.voiceGroupFor(character),
      });
      if (channel === 'voice') {
        this.root.dataset.voice = String(id);
        this.root.dataset.voiceDuration = String(buffer.duration);
      }
    })();
    this.pendingPromises.set(channel, job);
    try {
      await job;
    } finally {
      if (this.pendingPromises.get(channel) === job) this.pendingPromises.delete(channel);
      if (this.pendingPlayback.get(channel) === request) this.pendingPlayback.delete(channel);
    }
  }

  private async voiceBuffer(id: number): Promise<AudioBuffer> {
    let cached = this.voiceCache.get(id);
    if (cached) {
      this.voiceCache.delete(id);
      this.voiceCache.set(id, cached);
      return cached;
    }
    cached = this.loadVoice(id);
    this.voiceCache.set(id, cached);
    cached.catch(() => {
      if (this.voiceCache.get(id) === cached) this.voiceCache.delete(id);
    });
    if (this.voiceCache.size > 24) this.voiceCache.delete(this.voiceCache.keys().next().value!);
    return cached;
  }

  /** Current voice lip/volume curve (native manager +0x150 vector). */
  currentVoiceLipCurve(): readonly number[] {
    return this.voiceLipCurve;
  }

  /**
   * Native side-load in 0x611370 (0x611ed9-0x6123e2): probe
   * koe/<bank>/z%09d.vol.csv, tokenize, parse each token with stof
   * semantics (prefix conversion only — trailing junk is accepted, the
   * endptr==start check at 0x612355 is the only invalid-argument gate;
   * ERANGE (0x22) at 0x612367 throws out_of_range), append float32s.
   * Missing file skips silently; empty file logs natively and leaves an
   * empty curve.
   */
  private async loadVoiceLipCurve(id: number): Promise<void> {
    this.voiceLipCurve = [];
    const bank = String(Math.floor(id / 100000)).padStart(4, '0');
    const file = this.files?.get(`koe/${bank}/z${String(id).padStart(9, '0')}.vol.csv`);
    if (!file) return;
    const text = new TextDecoder('shift-jis').decode(new Uint8Array(await file.read(0, file.size)));
    const curve: number[] = [];
    for (const token of text.split(/[\s,]+/)) {
      if (!token) continue;
      const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(token);
      if (!match) throw new Error('invalid stof argument');
      const value = Number(match[0]);
      const parsed = Math.fround(value);
      const nonzeroMantissa = /[1-9]/.test(match[0].split(/[eEpP]/, 1)[0]!);
      if (!Number.isFinite(parsed) || (parsed === 0 && nonzeroMantissa))
        throw new Error('stof argument out of range');
      curve.push(parsed);
    }
    this.voiceLipCurve = curve;
  }

  private ovkSource(path: string, file: ByteSource): ByteSource {
    let source = this.ovkSources.get(path);
    if (!source) {
      // Bypass BlobSource's 8 MiB read-ahead window for random-access OVK headers and voice clips.
      source = file instanceof BlobSource ? new BlobSource(file.blob, 0) : file;
      this.ovkSources.set(path, source);
    }
    return source;
  }

  private async loadVoice(id: number): Promise<AudioBuffer> {
    const bank = String(Math.floor(id / 100000)).padStart(4, '0');
    const loose = `koe/${bank}/z${String(id).padStart(9, '0')}`;
    // The voice resolver at 0x6112f0 prefers loose WAV, then loose NWA, then OVK.
    for (const extension of ['wav', 'nwa'] as const) {
      const file = this.files.get(`${loose}.${extension}`);
      if (file) return (await this.decodeSound(file, extension)).buffer;
    }
    const path = `koe/z${bank}.ovk`;
    const file = this.files.get(path);
    if (!file) throw new MissingSiglusVoiceError(`Missing Siglus voice bank ${path}`);
    const source = this.ovkSource(path, file);
    let index = this.indexes.get(path);
    if (!index) {
      const loading = ovkIndex(source);
      this.indexes.set(path, loading);
      loading.catch(() => {
        if (this.indexes.get(path) === loading) this.indexes.delete(path);
      });
      index = loading;
    }
    const entry = (await index).get(id % 100000);
    if (!entry || entry.offset === 0xffffffff)
      throw new MissingSiglusVoiceError(`Missing Siglus voice ${id}`);
    const data = await readOvk(source, entry);
    return this.context.decodeAudioData(data.buffer);
  }

  private effectBuffer(name: string): Promise<AudioBuffer> {
    const path = `wav/${name.toLowerCase()}`;
    let decoded = this.effects.get(path);
    if (decoded) {
      this.effects.delete(path);
      this.effects.set(path, decoded);
    } else {
      decoded = this.loadSound(path).then(({buffer}) => buffer);
      this.effects.set(path, decoded);
      decoded.catch(() => {
        if (this.effects.get(path) === decoded) this.effects.delete(path);
      });
      if (this.effects.size > 64) this.effects.delete(this.effects.keys().next().value!);
    }
    return decoded;
  }

  effectStart(channel: string, name: string): void {
    void this.effect(channel, name).catch(() => {});
  }

  async effect(channel: string, name: string): Promise<void> {
    const kind = channel === 'se' ? 'SE' : 'PCM';
    if (channel === 'se') channel = this.allocateSeVoice();
    const request = {};
    this.pendingPlayback.set(channel, request);
    const job = (async () => {
      const buffer = await this.effectBuffer(name);
      if (this.closed || this.pendingPlayback.get(channel) !== request) return;
      this.pendingPlayback.delete(channel);
      this.start(channel, buffer, kind, {resource: name});
    })();
    this.pendingPromises.set(channel, job);
    try {
      await job;
    } finally {
      if (this.pendingPromises.get(channel) === job) this.pendingPromises.delete(channel);
      if (this.pendingPlayback.get(channel) === request) this.pendingPlayback.delete(channel);
    }
  }

  private allocateSeVoice(): string {
    // 0x5d9200 checks the rotating slot and searches for an idle voice.
    let index = this.nextSeVoice;
    for (let count = 0; count < seVoices.length; count++) {
      if (!this.channelState(seVoices[index]!)) break;
      index = (index + 1) % seVoices.length;
    }
    this.nextSeVoice = (index + 1) % seVoices.length;
    return seVoices[index]!;
  }

  async effectDurationMs(name: string): Promise<number> {
    try {
      const buffer = await this.effectBuffer(name);
      return Math.round(buffer.duration * 1000);
    } catch {
      return 0;
    }
  }

  pcmStart(channel: number, source: SiglusPcmSource, ready = false, fade = 0): void {
    void this.pcm(channel, source, ready, fade).catch(() => {});
  }

  async pcm(channel: number, source: SiglusPcmSource, ready = false, fade = 0): Promise<void> {
    const key = `pcm${channel}`;
    this.stop(key);
    const request = {pcm: {source, ready}};
    this.pendingPlayback.set(key, request);
    const job = (async () => {
      let buffer: AudioBuffer;
      let bgm: BgmTrack | undefined;
      if (source.bgmName) {
        bgm = await this.loadBgm(source.bgmName, source.loop);
        buffer = bgm.buffer;
      } else {
        buffer =
          typeof source.resource === 'number'
            ? await this.voiceBuffer(source.resource)
            : await this.effectBuffer(source.resource);
      }
      if (this.closed || this.pendingPlayback.get(key) !== request) return;
      this.pendingPlayback.delete(key);
      this.preparedPcm.set(key, {source, buffer, bgm});
      if (!ready) this.resumePcm(channel, fade);
    })();
    this.pendingPromises.set(key, job);
    try {
      await job;
    } finally {
      if (this.pendingPromises.get(key) === job) this.pendingPromises.delete(key);
      if (this.pendingPlayback.get(key) === request) this.pendingPlayback.delete(key);
    }
  }

  pausePcm(channel: number, fade = 100): void {
    const key = `pcm${channel}`;
    const playing = this.playing.get(key);
    const pcm = playing?.pcm;
    const buffer = playing && 'buffer' in playing.source ? playing.source.buffer : null;
    if (!playing || !pcm || !buffer) {
      this.stopActiveChannel(key, fade);
      return;
    }
    const elapsed = this.context.currentTime - playing.startsAt + Math.max(0, fade) / 1000;
    // Absolute cursor: branch position retained across pause (native pause
    // leaf 0x612870 never rewrites pos fields; start leaf 0x6f3120 resumes
    // from the frozen cursor), so fold elapsed into the start offset of
    // THIS playback segment, not only the bgm track start.
    const prevStart = playing.startOffset ?? playing.bgm?.start ?? 0;
    const loopStart = playing.bgm?.loopStart ?? 0;
    const loopEnd = playing.bgm?.loopEnd ?? buffer.duration;
    let start = prevStart + Math.max(0, elapsed);
    if (playing.loop && loopEnd > loopStart && start >= loopEnd) {
      start = loopStart + ((start - loopStart) % (loopEnd - loopStart));
    }
    this.stop(key, fade);
    (this.pausedChannels ??= new Set()).add(key);
    if (playing.loop || start < loopEnd) {
      this.preparedPcm.set(key, {
        source: pcm,
        buffer,
        bgm: playing.bgm ? {...playing.bgm, start} : undefined,
        start,
      });
    }
  }

  resumePcm(channel: number, fade = 0, delay = 0): void {
    const key = `pcm${channel}`;
    const prepared = this.preparedPcm.get(key);
    if (!prepared) return;
    const {source, buffer, bgm} = prepared;
    const {resource, loop, volumeType, character, applyAllVolume, bgmFadeTarget, bgmFadeSource} =
      source;
    this.start(key, buffer, typeof resource === 'number' ? 'KOE' : 'PCM', {
      resource,
      loop,
      loopStart: bgm?.loopStart,
      loopEnd: bgm?.loopEnd,
      start: prepared.start ?? bgm?.start,
      bgm: bgm ? {...bgm, start: prepared.start ?? bgm.start} : undefined,
      sourceRate: bgm?.sourceRate,
      fade,
      delay,
      volumeType,
      applyAllVolume,
      bgmFadeTarget,
      bgmFadeSource,
      character: this.voiceGroupFor(character),
      pcm: source,
    });
  }

  pcmCheckpoint(): SiglusPcmCheckpoint[] {
    const channels = new Set([
      ...this.channelLevels.keys(),
      ...this.playing.keys(),
      ...this.preparedPcm.keys(),
      ...this.pendingPlayback.keys(),
    ]);
    const checkpoint: SiglusPcmCheckpoint[] = [];
    for (const key of channels) {
      if (!/^pcm\d+$/.test(key)) continue;
      const level = this.channelLevel(key);
      const prepared = this.preparedPcm.get(key);
      const pending = this.pendingPlayback.get(key)?.pcm;
      const playing = this.playing.get(key);
      const pcm = playing?.pcm;
      const pendingResume = playing !== undefined && playing.startsAt > this.context.currentTime;
      if (prepared)
        checkpoint.push({
          channel: Number(key.slice(3)),
          level,
          source: prepared.source,
          ready: true,
          // pausePcm folds the absolute cursor into prepared.start; a
          // merely ready-prepared segment (start unset) reloads at its
          // segment start, matching the legacy shape.
          ...(prepared.start !== undefined ? {startSec: prepared.start} : {}),
        });
      else if (pending && (pending.source.loop || pending.ready))
        checkpoint.push({
          channel: Number(key.slice(3)),
          level,
          source: pending.source,
          ...(pending.ready ? {ready: true} : {}),
        });
      else if (pcm && (pcm.loop || pendingResume)) {
        const prevStart = playing.startOffset ?? playing.bgm?.start ?? 0;
        const buffer = 'buffer' in playing.source ? playing.source.buffer : undefined;
        const loopStart = playing.bgm?.loopStart ?? 0;
        const loopEnd = playing.bgm?.loopEnd ?? buffer?.duration ?? prevStart;
        let folded = prevStart + Math.max(0, this.context.currentTime - playing.startsAt);
        if (playing.loop && loopEnd > loopStart && folded >= loopEnd)
          folded = loopStart + ((folded - loopStart) % (loopEnd - loopStart));
        checkpoint.push({
          channel: Number(key.slice(3)),
          level,
          source: pcm,
          pendingResume: pendingResume || undefined,
          ...(folded !== prevStart ? {startSec: folded} : {}),
        });
      } else if (level !== 255) checkpoint.push({channel: Number(key.slice(3)), level});
    }
    return checkpoint;
  }

  async restorePcm(checkpoint: readonly SiglusPcmCheckpoint[]): Promise<void> {
    for (const key of this.channelLevels.keys())
      if (/^pcm\d+$/.test(key)) this.channelLevels.delete(key);
    for (const {channel, level, source, ready, startSec} of checkpoint) {
      this.setChannelLevel(`pcm${channel}`, level, 0);
      if (!source) continue;
      // Prepare first so a folded cursor can be patched into the segment
      // (and its BGM track) before any resume starts the branch.
      await this.pcm(channel, source, true);
      if (startSec !== undefined) {
        const key = `pcm${channel}`;
        const prepared = this.preparedPcm.get(key);
        if (prepared)
          this.preparedPcm.set(key, {
            ...prepared,
            start: startSec,
            bgm: prepared.bgm ? {...prepared.bgm, start: startSec} : prepared.bgm,
          });
      }
      if (!ready) this.resumePcm(channel, 0);
    }
  }

  private start(
    channel: string,
    buffer: AudioBuffer,
    kind: SiglusAudioKind,
    {
      loop = false,
      loopStart = 0,
      loopEnd = -1,
      start = 0,
      fade = 0,
      delay = 0,
      stopFade = 0,
      character,
      volumeType,
      applyAllVolume,
      bgmFadeTarget,
      bgmFadeSource,
      resource,
      pcm,
      bgm,
      sourceRate = buffer.sampleRate,
      playbackRate = 1,
    }: {
      loop?: boolean;
      loopStart?: number;
      loopEnd?: number;
      start?: number;
      fade?: number;
      delay?: number;
      stopFade?: number;
      character?: number | readonly number[];
      volumeType?: number;
      applyAllVolume?: boolean;
      bgmFadeTarget?: boolean;
      bgmFadeSource?: boolean;
      resource?: string | number;
      pcm?: SiglusPcmSource;
      bgm?: BgmTrack;
      sourceRate?: number;
      playbackRate?: number;
    } = {},
  ): void {
    if (this.closed) return;
    const isDuckSource = channel === 'voice' || Boolean(bgmFadeSource);
    // 0x60dba0/0x60dc3f passes the old-track fade to 0x612760; a zero
    // stopFade preserves the historical hard-stop path for all other calls.
    this.stop(channel, channel === 'bgm' ? stopFade : 0, isDuckSource, channel === 'voice');
    if (channel === 'bgm') this.retainedBgm = undefined;
    const source = this.context.createBufferSource();
    const rate =
      Number.isFinite(playbackRate) && playbackRate > 0
        ? Math.max(0.25, Math.min(4, playbackRate))
        : 1;
    if (source.playbackRate) source.playbackRate.value = rate;
    const gain = this.context.createGain();
    const volume = this.playbackVolume(
      channel,
      kind,
      character,
      volumeType,
      bgmFadeTarget,
      applyAllVolume,
    );
    const now = this.context.currentTime;
    const startsAt = now + Math.max(0, delay) / 1000;
    const initial = fade > 0 ? 0 : volume;
    gain.gain.setValueAtTime(initial, now);
    if (fade > 0) {
      if (startsAt > now) gain.gain.setValueAtTime(0, startsAt);
      const fadeEnd = startsAt + fade / 1000;
      gain.gain.linearRampToValueAtTime(volume, fadeEnd);
      this.volumeFadeEnds?.set(channel, fadeEnd);
    } else {
      this.volumeFadeEnds?.delete(channel);
    }
    source.buffer = buffer;
    source.loop = loop;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd < 0 ? buffer.duration : loopEnd;
    source.connect(gain).connect(this.context.destination);
    this.registerPlayback(channel, {
      source,
      gain,
      kind,
      character,
      volumeType,
      applyAllVolume,
      bgmFadeTarget,
      bgmFadeSource,
      resource,
      pcm,
      bgm,
      startOffset: start,
      startsAt,
      duration: Math.max(0, source.loopEnd - start) / rate,
      loop,
    });
    if (!loop && source.loopEnd < buffer.duration)
      source.start(startsAt, start, Math.max(0, source.loopEnd - start));
    else source.start(startsAt, start);
    if (isDuckSource) this.updateVoiceDuckGains(true);
    this.root.dataset.audioState = this.context.state;
    this.tracePlayback(buffer, {
      channel: channel.startsWith('se:') ? 'se' : channel,
      resource,
      volumeType,
      gain: volume,
      frames: buffer.length,
      ...(kind === 'BGM' || pcm
        ? {
            startSample: Math.round(start * sourceRate),
            startDelay: Math.max(0, delay),
            sourceRate,
            loop,
            loopStartSample: Math.round(source.loopStart * sourceRate),
            loopEndSample: Math.round(source.loopEnd * sourceRate),
          }
        : {}),
    });
  }

  private registerPlayback(channel: string, playing: Playing): void {
    this.pausedChannels?.delete(channel);
    if (channel === 'bgm') this.pausedBgmTrack = undefined;
    const {source, gain, bgmFadeSource} = playing;
    this.playing.set(channel, playing);
    this.active.add(playing);
    const ended = () => {
      this.active.delete(playing);
      const fadingSet = this.fading.get(channel);
      if (fadingSet) {
        fadingSet.delete(playing);
        if (!fadingSet.size) this.fading.delete(channel);
      }
      const wasCurrent = this.playing.get(channel) === playing;
      if (wasCurrent) {
        this.playing.delete(channel);
        if (channel === 'bgm') this.syncBgmName();
      }
      source.disconnect();
      gain.disconnect();
      if (wasCurrent && (channel === 'voice' || bgmFadeSource)) this.updateVoiceDuckGains(false);
    };
    if (source instanceof ScheduledPcmRange) source.addEventListener('ended', ended, {once: true});
    else source.onended = ended;
  }

  private tracePlayback(
    buffer: AudioBuffer,
    detail: Record<string, string | number | boolean | undefined>,
  ): void {
    if (!new URLSearchParams(location.search).has('siglus-trace')) return;
    let levels = this.measured.get(buffer);
    if (!levels) {
      let sum = 0;
      let peak = 0;
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        for (const sample of buffer.getChannelData(channel)) {
          sum += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
      }
      levels = {peak, rms: Math.sqrt(sum / (buffer.length * buffer.numberOfChannels))};
      this.measured.set(buffer, levels);
    }
    this.root.dispatchEvent(
      new CustomEvent('siglus-audio', {
        detail: {...detail, rate: buffer.sampleRate, ...levels},
      }),
    );
  }

  private isVoiceDucking(includeScriptFade = true): boolean {
    // 1.1.141.3 0x682367..0x6823cc: script.start_bgm_fade (+0x497) forces duck1
    // (bl, [mgr+0x140]) only, NOT duck2 (bh, [mgr+0x150] for BGMFADE2 targets).
    // Voice-triggered ducking requires effective KOE volume > 0.
    if (includeScriptFade && this.scriptBgmFade) return true;
    const voice = this.playing.get('voice');
    if (voice && this.volume('KOE', voice.character) > 0) return true;
    for (const playing of this.playing.values()) if (playing.bgmFadeSource) return true;
    return false;
  }

  private voiceGroupFor(character?: number): number | readonly number[] | undefined {
    if (character === undefined) return undefined;
    const groups = this.voiceGroups.get(character);
    if (!groups?.length) return undefined;
    return groups.length === 1 ? groups[0] : groups;
  }

  /** Native trunc-by-255 magic (0x681e13..): signed truncating divide by 255 of the int32 product. */
  private static trunc255Mul(a: number, b: number): number {
    return Math.trunc(Math.imul(a, b) / 255);
  }

  private characterFactor255(character?: number | readonly number[]): number {
    if (character === undefined) return 255;
    // 1.1.141.3 0x62f200..0x62f348 & 0x681e85..0x681f20: multiply all matching CHRKOE groups with /255 truncation; mute if any is off.
    const groups = typeof character === 'number' ? [character] : character;
    let vol = 255;
    for (const group of groups) {
      if (!this.characterEnabled(group)) return 0;
      vol = Math.trunc((vol * this.characterLevel(group)) / 255);
    }
    return vol;
  }

  private characterFactor(character?: number | readonly number[]): number {
    return this.characterFactor255(character) / 255;
  }

  /**
   * Integer level pipeline mirroring the native gain-update loop 0x681d30:
   * volumeType dispatch slot, ALL stage, duck stage, character stage, then
   * the 0x612990 signed [0,255] clamp — truncating by 255 after every stage.
   * Returns the stored slot0 level (not yet multiplied by the channel slot).
   */
  private volumeLevel255(
    kind: Exclude<MixKind, 'ALL'>,
    character?: number | readonly number[],
    volumeType?: number,
    bgmFadeTarget?: boolean,
    applyAllVolume?: boolean,
  ): number {
    const trunc255Mul = SiglusAudio.trunc255Mul;
    // Native mix slots are pre-multiplied at refresh (0x682070): slot[ALL] =
    // ALL onoff ? ALL config : 0; slot[kind] = trunc255(ALLslot * kind
    // config) with the kind onoff as factor (0 when off). The gain loop
    // 0x681d30 dispatches from those slots directly — there is no ALL stage.
    // Branch bytes +0xed/+0xee instead gate two duck stages multiplying by
    // [mgr+0x140] / [mgr+0x150] (voice-duck levels, 255 when settled):
    // pcmch named(4) -> +0xed, named(5) -> +0xee (stored in TS as
    // applyAllVolume / bgmFadeTarget). BGM branches duck via +0xed.
    const allSlot = this.enabled('ALL') ? this.level('ALL') : 0;
    const mixSlot = (k: Exclude<MixKind, 'ALL'>): number =>
      this.enabled(k) ? trunc255Mul(allSlot, this.level(k)) : 0;
    const duck1Gate = applyAllVolume === true;
    const duck2Gate = Boolean(bgmFadeTarget);
    let esi: number;
    let duck1 = false;
    let duck2 = duck2Gate;
    if (volumeType === undefined) {
      esi = mixSlot(kind);
      duck1 = kind === 'BGM' || duck1Gate;
    } else if (volumeType === -1) {
      esi = allSlot;
      duck1 = duck1Gate;
    } else if (volumeType >= 0 && volumeType < soundTypeKinds.length) {
      esi = mixSlot(soundTypeKinds[volumeType]!);
      duck1 = duck1Gate;
    } else if (volumeType >= 16 && volumeType < 32) {
      esi = this.soundEnabled(volumeType) ? trunc255Mul(this.soundLevel(volumeType), allSlot) : 0;
      duck1 = duck1Gate;
    } else {
      // vt 5..15: dispatch leaves esi=255 (0x681df8 fallthrough).
      esi = 255;
      duck1 = duck1Gate;
    }
    if (duck1 && this.isVoiceDucking(true)) esi = trunc255Mul(esi, this.voiceDuckLevel);
    // Native duck2 ([mgr+0x150]) is the BGMFADE2 envelope level: its IN
    // target is BGMFADE2.VOLUME raw (preset 0, 0x682516), not the
    // CONFIG.BGMFADE_VOLUME duck1 level. The scheduled ramps in
    // updateVoiceDuckGains carry the IN/OUT timing; this is the settled
    // ducked level they ramp toward.
    if (duck2 && this.isVoiceDucking(false)) esi = trunc255Mul(esi, this.bgmFadeVolume);
    esi = trunc255Mul(esi, this.characterFactor255(character));
    return Math.max(0, Math.min(255, esi));
  }

  volume(kind: Exclude<MixKind, 'ALL'>, character?: number | readonly number[]): number {
    return this.volumeLevel255(kind, character) / 255;
  }

  private hasCharacterGroup(group: number): boolean {
    return Number.isInteger(group) && group >= 0 && group < this.characterGroupCount;
  }

  characterLevel(group: number): number {
    if (!this.hasCharacterGroup(group)) return 0;
    return this.characterLevels.get(group) ?? this.characterDefaults.get(group)?.level ?? 255;
  }

  characterEnabled(group: number): boolean {
    if (!this.hasCharacterGroup(group)) return false;
    return this.characterSwitches.get(group) ?? this.characterDefaults.get(group)?.enabled ?? true;
  }

  setCharacterLevel(group: number, level?: number): void {
    if (!this.hasCharacterGroup(group)) return;
    if (level === undefined) this.characterLevels.delete(group);
    else this.characterLevels.set(group, Math.max(0, Math.min(255, level)));
    this.updateGains('ALL');
    this.saveMix();
  }

  setCharacterEnabled(group: number, enabled?: boolean): void {
    if (!this.hasCharacterGroup(group)) return;
    if (enabled === undefined) this.characterSwitches.delete(group);
    else this.characterSwitches.set(group, enabled);
    this.updateGains('ALL');
    this.saveMix();
  }

  setVoiceDuck(level: number): void {
    const clamped = Math.max(0, Math.min(255, level));
    const next = clamped / 255;
    if (next === this.voiceDuck) return;
    this.voiceDuck = next;
    this.voiceDuckLevel = clamped;
    this.updateGains('ALL', {delay: 0, duration: 0});
  }

  /** Native 1.1.141.3 0x5637ec/0x5637fd -> 0x682379: script.start_bgm_fade / end_bgm_fade (+0x497). */
  setScriptBgmFade(active: boolean): void {
    if (this.scriptBgmFade === active) return;
    this.scriptBgmFade = active;
    this.updateVoiceDuckGains(active);
  }

  level(kind: MixKind): number {
    const stored = this.levels.get(kind);
    if (stored !== undefined) return stored;
    // Native 1.1.141.3 0x69ae51..0x69af99: CONFIG.VOLUME.<kind> parsed with %d
    // prefix int32 grammar (0x6be460) and validated [0, 255] via 0x6a2b40;
    // missing, non-numeric, or out-of-range values keep preset 255.
    const parsed = parseNativeInt(this.config.get('CONFIG.VOLUME.' + kind), 255);
    return parsed >= 0 && parsed <= 255 ? parsed : 255;
  }

  enabled(kind: MixKind): boolean {
    return !this.disabled.has(kind);
  }

  setLevel(kind: MixKind, level?: number): void {
    if (level === undefined) {
      if (!this.levels.delete(kind)) return;
    } else {
      const next = Math.max(0, Math.min(255, level));
      if (next === this.level(kind)) return;
      this.levels.set(kind, next);
    }
    this.updateGains(kind);
    if (kind === 'ALL' || kind === 'KOE') this.updateVoiceDuckGains(false);
    this.saveMix();
  }

  setEnabled(kind: MixKind, enabled?: boolean): void {
    // 1.1.141.3 0x56c52f..0x56c5cc: init_*_onoff restores CONFIG.VOLUME.<kind>_ONOFF
    // default (cfg bytes +0xf7d0..+0xf7d5, preset 1 at 0x6957b5), matching the
    // constructor's %d<->setne read instead of a raw !== '0' string compare.
    const next =
      enabled ?? parseNativeInt(this.config?.get('CONFIG.VOLUME.' + kind + '_ONOFF'), 1) !== 0;
    if (this.enabled(kind) === next) return;
    if (next) this.disabled.delete(kind);
    else this.disabled.add(kind);
    this.updateGains(kind);
    if (kind === 'ALL' || kind === 'KOE') this.updateVoiceDuckGains(false);
    this.saveMix();
  }

  private saveMix(): void {
    this.root?.ownerDocument?.defaultView?.localStorage.setItem(
      this.settingsKey,
      JSON.stringify({
        levels: Object.fromEntries(this.levels),
        disabled: [...this.disabled],
        characters: [...this.characterLevels],
        characterSwitches: [...this.characterSwitches],
        soundLevels: [...this.soundLevels].filter(([type]) => type >= 5),
        soundDisabled: [...this.soundDisabled].filter((type) => type >= 5),
      }),
    );
  }

  soundLevel(type: number): number {
    if (type < 0 || type >= 32) return 255;
    // 1.1.141.3 0x619580 & 0x56c605..0x56c678: sound_volume[0..4] aliases BGM/KOE/PCM/SE/MOV.
    if (type < soundTypeKinds.length) return this.level(soundTypeKinds[type]!);
    return this.soundLevels.get(type) ?? 255;
  }

  setSoundLevel(type: number, level?: number): void {
    if (type < 0 || type >= 32) return;
    if (type < soundTypeKinds.length) {
      // 1.1.141.3 0x56c522: init_sound_volume writes 255 to [0xae1a24 + 4*idx + 0x6c].
      this.setLevel(soundTypeKinds[type]!, level ?? 255);
      return;
    }
    if (level === undefined) this.soundLevels.delete(type);
    else this.soundLevels.set(type, Math.max(0, Math.min(255, level)));
    this.updateGains('ALL');
    // Slots 5..31 persist with the mix record like types 0..4 (which
    // delegate to setLevel above); without this a syscom sound_volume
    // write silently reverted on the next boot.
    this.saveMix();
  }

  soundEnabled(type: number): boolean {
    if (type < 0 || type >= 32) return true;
    // 1.1.141.3 0x619580 & 0x56c72d: sound_onoff[0..4] aliases BGM/KOE/PCM/SE/MOV.
    if (type < soundTypeKinds.length) return this.enabled(soundTypeKinds[type]!);
    return !(this.soundDisabled?.has(type) ?? false);
  }

  setSoundEnabled(type: number, enabled?: boolean): void {
    if (type < 0 || type >= 32) return;
    if (type < soundTypeKinds.length) {
      // 1.1.141.3 0x56c5e5: init_sound_onoff writes 1 to [0xae1a24 + idx + 0xed].
      this.setEnabled(soundTypeKinds[type]!, enabled ?? true);
      return;
    }
    if (enabled === undefined || enabled) this.soundDisabled.delete(type);
    else this.soundDisabled.add(type);
    this.updateGains('ALL');
    this.saveMix();
  }

  private holdAndCancelGain(param: AudioParam, time: number): void {
    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(time);
    } else {
      const current = param.value;
      param.cancelScheduledValues(time);
      param.setValueAtTime(current, time);
    }
  }

  private playbackVolume(
    channel: string,
    kind: SiglusAudioKind,
    character?: number | readonly number[],
    volumeType?: number,
    bgmFadeTarget?: boolean,
    applyAllVolume?: boolean,
  ): number {
    // Native 0x681d30..0x6f3820: integer trunc-by-255 after every stage; the
    // 0x612990 store clamps slot0 to [0,255], the apply loop multiplies the
    // channel slot in with the same truncating magic, then the log curve.
    const level = Math.max(0, Math.min(255, this.channelLevel(channel)));
    const slot0 = this.volumeLevel255(kind, character, volumeType, bgmFadeTarget, applyAllVolume);
    const total = SiglusAudio.trunc255Mul(slot0, level);
    return siglusVolumeGain(total / 255);
  }

  channelLevel(channel: string): number {
    return this.channelLevels.get(channel.startsWith('se:') ? 'se' : channel) ?? 255;
  }

  setChannelLevel(channel: string, level: number, fade: number): void {
    // disc-128: anemoi 1.1.141.3 0x60e22d, 0x564cac, 0x60f42c and
    // 0x60eafd retain the signed script value for BGM, PCM, SE and voice getters.
    this.channelLevels.set(channel, level | 0);
    if (channel === 'se') {
      for (const voice of seVoices) this.applyChannelLevel(voice, fade);
    } else this.applyChannelLevel(channel, fade);
  }

  private applyChannelLevel(channel: string, fade: number): void {
    const playing = this.playing.get(channel);
    if (!playing) return;
    const {gain, kind, character, volumeType, applyAllVolume, bgmFadeTarget} = playing;
    const time = this.context.currentTime;
    const fadeSec = Math.max(0, fade) / 1000;
    this.holdAndCancelGain(gain.gain, time);
    gain.gain.linearRampToValueAtTime(
      this.playbackVolume(channel, kind, character, volumeType, bgmFadeTarget, applyAllVolume),
      time + fadeSec,
    );
    // 1.1.141.3 0x612990: record volume fade end timestamp so wait_fade waits for set_volume/min/max ramps.
    if (fadeSec > 0) this.volumeFadeEnds?.set(channel, time + fadeSec);
    else this.volumeFadeEnds?.delete(channel);
  }

  private updateVoiceDuckGains(duckingStarted: boolean): void {
    const active = this.isVoiceDucking();
    // Native gates duck1 (+0x140, script.start_bgm_fade included at
    // 0x682367..0x6823cc) and duck2 (+0x150, BGMFADE2 voice-only) separately;
    // ending a voice while scriptBgmFade stays set must still release duck2.
    const duck2 = this.isVoiceDucking(false);
    if (active === this.voiceDuckingActive && duck2 === this.voiceDuck2Active) return;
    this.voiceDuckingActive = active;
    this.voiceDuck2Active = duck2;
    if (this.voiceDuck >= 1) return;
    const fade =
      duckingStarted && active
        ? {delay: this.bgmFadeInStart, duration: this.bgmFadeInLen}
        : !active
          ? {delay: this.bgmFadeOutStart, duration: this.bgmFadeOutLen}
          : {delay: 0, duration: 0};
    this.updateGains('ALL', fade);
  }

  private updateGains(kind: MixKind, duckFade?: {delay: number; duration: number}): void {
    const time = this.context.currentTime;
    for (const [
      channel,
      {gain, kind: playingKind, character, volumeType, applyAllVolume, bgmFadeTarget},
    ] of this.playing) {
      if (kind !== 'ALL' && playingKind !== kind) continue;
      // Branch byte +0xed (applyAllVolume, read 0x681e31) and +0xee
      // (bgmFadeTarget, 0x681e5b) both traverse the duck envelope.
      if (duckFade && playingKind !== 'BGM' && !bgmFadeTarget && !applyAllVolume) continue;
      const target = this.playbackVolume(
        channel,
        playingKind,
        character,
        volumeType,
        bgmFadeTarget,
        applyAllVolume,
      );
      if (duckFade && duckFade.duration > 0) {
        this.holdAndCancelGain(gain.gain, time);
        if (duckFade.delay > 0) gain.gain.setValueAtTime(gain.gain.value, time + duckFade.delay);
        gain.gain.linearRampToValueAtTime(target, time + duckFade.delay + duckFade.duration);
      } else {
        gain.gain.cancelScheduledValues(time);
        gain.gain.setValueAtTime(target, time);
      }
    }
    if (!duckFade) {
      for (const [, set] of this.fading) {
        for (const {gain, kind: playingKind} of set) {
          if (kind !== 'ALL' && playingKind !== kind) continue;
          if (!this.enabled('ALL') || !this.enabled(playingKind)) {
            gain.gain.cancelScheduledValues(time);
            gain.gain.setValueAtTime(0, time);
          }
        }
      }
    }
  }

  async waitForEnd(channel: string): Promise<void> {
    const pending = this.pendingPromises.get(channel);
    if (pending) await pending.catch(() => {});
    const playing = this.playing.get(channel);
    if (!playing) return;
    await new Promise<void>((resolve) =>
      playing.source.addEventListener('ended', () => resolve(), {once: true}),
    );
  }

  channelRemainingMs(channel: string): number {
    if (channel === 'se')
      return Math.max(...seVoices.map((voice) => this.channelRemainingMs(voice)));
    const playing = this.playing.get(channel);
    if (!playing || playing.loop) return 0;
    const endsAt = playing.startsAt + playing.duration;
    return Math.max(0, Math.ceil((endsAt - this.context.currentTime) * 1000));
  }

  private stopFadeRemaining(channel: string): number {
    if (channel === 'se')
      return Math.max(...seVoices.map((voice) => this.stopFadeRemaining(voice)));
    const end = this.fadeEnds.get(channel) ?? 0;
    return Math.max(0, Math.ceil((end - this.context.currentTime) * 1000));
  }

  fadeRemaining(channel: string): number {
    if (channel === 'se') return Math.max(...seVoices.map((voice) => this.fadeRemaining(voice)));
    const stopEnd = this.fadeEnds.get(channel) ?? 0;
    const volEnd = this.volumeFadeEnds?.get(channel) ?? 0;
    const end = Math.max(stopEnd, volEnd);
    return Math.max(0, Math.ceil((end - this.context.currentTime) * 1000));
  }

  isPending(channel: string): boolean {
    if (channel === 'se') return seVoices.some((voice) => this.pendingPromises.has(voice));
    return this.pendingPromises.has(channel);
  }

  channelState(channel: string): number {
    if (channel === 'se') {
      for (const voice of seVoices)
        if (this.playing.has(voice) || this.pendingPromises.has(voice)) return 1;
      return this.stopFadeRemaining(channel) > 0 ? 2 : 0;
    }
    if (this.playing.has(channel) || this.pendingPromises.has(channel)) return 1;
    if (this.stopFadeRemaining(channel) > 0) return 2;
    if (this.pausedChannels?.has(channel)) return 1;
    if (channel === 'bgm' && (this.pendingBgmResume || this.retainedTrackAtResume())) return 1;
    return 0;
  }

  private stopActiveChannel(channel: string, fade = 0, skipDuckUpdate = false): void {
    const time = this.context.currentTime;
    const fadeSec = Math.max(0, fade) / 1000;
    if (fadeSec === 0) {
      this.fadeEnds.delete(channel);
      this.volumeFadeEnds?.delete(channel);
      const fadingSet = this.fading.get(channel);
      if (fadingSet) {
        this.fading.delete(channel);
        for (const old of fadingSet) {
          try {
            old.source.stop(time);
          } catch {
            // Source already stopped.
          }
        }
      }
    }
    const playing = this.playing.get(channel);
    if (!playing) return;
    this.playing.delete(channel);
    if (fadeSec > 0) {
      this.fadeEnds.set(channel, time + fadeSec);
      let set = this.fading.get(channel);
      if (!set) this.fading.set(channel, (set = new Set()));
      set.add(playing);
      this.holdAndCancelGain(playing.gain.gain, time);
      playing.gain.gain.linearRampToValueAtTime(0, time + fadeSec);
    } else this.fadeEnds.delete(channel);
    playing.source.stop(time + fadeSec);
    if (!skipDuckUpdate && (channel === 'voice' || playing.bgmFadeSource))
      this.updateVoiceDuckGains(false);
  }

  stop(channel: string, fade = 0, skipDuckUpdate = false, keepLipCurve = false): void {
    if (channel === 'se') {
      for (const voice of seVoices) this.stop(voice, fade, skipDuckUpdate);
      return;
    }
    if (channel === 'bgm') {
      // Native stop retention (0x60de70/0x612760): with fade > 0 the branch
      // buffer survives until fade completion, so a later resume can
      // restart from the cursor; fade 0 releases it immediately.
      if (fade > 0) {
        const entry = this.playing.get('bgm') ?? [...(this.fading.get('bgm') ?? [])].at(-1);
        this.retainedBgm = entry?.bgm
          ? {
              track: entry.bgm,
              startsAt: entry.startsAt,
              fadeEndsAt: this.context.currentTime + fade / 1000,
            }
          : undefined;
      } else {
        this.retainedBgm = undefined;
      }
      this.preparedBgm = undefined;
      // Stopping the branch cancels any delayed-resume countdown stored
      // in it (native stop leaf 0x612760 clears the branch state).
      this.pendingBgmResume = undefined;
      this.pendingBgm = undefined;
      this.pendingBgmPaused = false;
      delete this.root.dataset.bgm;
    }
    // Native voice stop leaf 0x610ac0 clears the lip curve vector. The
    // start() path passes keepLipCurve: native clears via stop-prev
    // before 0x611370 loads the new curve, then plays.
    if (channel === 'voice' && !keepLipCurve) this.voiceLipCurve = [];
    this.pendingPlayback.delete(channel);
    this.pendingPromises.delete(channel);
    this.pausedChannels?.delete(channel);
    if (channel === 'bgm') this.pausedBgmTrack = undefined;
    this.preparedPcm.delete(channel);
    this.stopActiveChannel(channel, fade, skipDuckUpdate);
  }

  stopPcmChannels(): void {
    for (const channel of new Set([
      ...this.playing.keys(),
      ...this.fading.keys(),
      ...this.preparedPcm.keys(),
      ...this.pendingPlayback.keys(),
    ])) {
      if (/^pcm\d+$/.test(channel)) this.stop(channel);
    }
  }

  stopEffects(): void {
    this.stop('se');
    this.stopPcmChannels();
    for (const channel of new Set([
      ...this.playing.keys(),
      ...this.fading.keys(),
      ...this.pendingPlayback.keys(),
    ])) {
      if (channel !== 'bgm' && channel !== 'voice') this.stop(channel);
    }
  }

  resetPlayback(): void {
    this.pendingPlayback.clear();
    this.pendingPromises.clear();
    this.pendingBgm = undefined;
    this.pendingBgmPaused = false;
    this.preparedPcm.clear();
    this.preparedBgm = undefined;
    // Native C_sound_player::release (0x6f28b0) zeroes all play/pause/fade
    // state (+0x04..+0x5c); clear retained/paused/pending-resume/fade flags too.
    this.retainedBgm = undefined;
    this.pendingBgmResume = undefined;
    this.pausedChannels.clear();
    this.pausedBgmTrack = undefined;
    this.scriptBgmFade = false;
    // The release (0x6f28b0) also drops the voice manager's lip curve
    // vector (+0x150) via the voice stop leaf, like stop('voice').
    this.voiceLipCurve = [];
    this.playing.clear();
    this.fading.clear();
    this.fadeEnds.clear();
    this.volumeFadeEnds.clear();
    this.voiceDuckingActive = false;
    this.voiceDuck2Active = false;
    this.channelLevels.delete('se');
    this.channelLevels.delete('pcm');
    for (const {source} of this.active) {
      try {
        source.stop();
      } catch {
        // Source already ended on a previous teardown pass.
      }
    }
    this.active.clear();
    delete this.root.dataset.bgm;
    delete this.root.dataset.voice;
    delete this.root.dataset.voiceDuration;
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.pendingPlayback.clear();
    this.pendingPromises.clear();
    this.pendingBgm = undefined;
    this.pendingBgmPaused = false;
    this.preparedBgm = undefined;
    this.retainedBgm = undefined;
    this.pendingBgmResume = undefined;
    this.pausedChannels.clear();
    this.pausedBgmTrack = undefined;
    this.preparedPcm.clear();
    this.voiceLipCurve = [];
    this.scriptBgmFade = Boolean(0);
    this.voiceDuckingActive = false;
    this.voiceDuck2Active = false;
    this.playing.clear();
    this.fading.clear();
    this.fadeEnds.clear();
    this.volumeFadeEnds?.clear();
    this.bgmCache.clear();
    this.bgmCacheBytes = 0;
    this.nwaStreams.clear();
    this.nwaWorker?.terminate();
    this.indexes.clear();
    this.ovkSources.clear();
    this.voiceCache.clear();
    this.effects.clear();
    this.host.dispose();
    for (const {source} of this.active) {
      try {
        source.stop();
      } catch {
        // Source already ended before dispose.
      }
    }
    this.active.clear();
    await this.context.close();
  }
}
