import type {WorkerSource} from '../core/worker-source.js';
import type {MovieInfo} from './movie-types.js';
import type {YuvFrame} from './frame.js';
import type {MovieResponse} from './worker-protocol.js';

/** Decoded frames kept ahead of the clock. */
const PREFETCH_FRAMES = 8;
/**
 * Decoded video kept ahead of the clock, within the frame bound below. One worker batch of a
 * large stream (1080p Windows Media) can take a few hundred milliseconds, longer than eight
 * frames last, so a frame-count prefetch alone stops the clock while the worker idles.
 */
const VIDEO_PREFETCH_SECONDS = 0.5;
/**
 * Some streams mux their audio about a second behind the video (Fairytale Requiem's
 * movies), so keeping audio decoded ahead takes more frames than the normal prefetch.
 * Decoding continues until this much audio is ahead of the clock, within the frame
 * bound; a thinner margin underruns whenever one worker round trip is slow.
 */
const AUDIO_PREFETCH_SECONDS = 0.5;
/** Frame bound of the time-based video and audio prefetch. */
const PREFETCH_FRAME_LIMIT = 64;

/** Bounded worker decoding with a Web Audio clock. No VM state or game policy. */
export class StreamMovieVoice {
  private worker: Worker | undefined;
  private info: MovieInfo | undefined;
  private frames: {at: number; frame: YuvFrame}[] = [];
  private audio: {at: number; buffer: AudioBuffer; node?: AudioBufferSourceNode}[] = [];
  private readonly gain: GainNode;
  private gainConnected = true;
  private epoch = 0;
  private offset = 0;
  private lastPresentation = 0;
  private cycle = 0;
  private audioEnd = 0;
  private videoEnd = 0;
  private pulling = false;
  private done = false;
  private playing = false;
  private wanted = false;
  private looping = false;
  private disposed = false;
  private failure: unknown;
  private current: YuvFrame | undefined;
  private readonly counters = {
    batches: 0,
    decodeMs: 0,
    maxDecodeMs: 0,
    maxWaitMs: 0,
    shown: 0,
    skipped: 0,
    lateMsSum: 0,
    maxLateMs: 0,
    videoStalls: 0,
    audioStalls: 0,
  };
  private pulledAt = 0;
  constructor(
    private readonly context: AudioContext,
    private readonly source: WorkerSource,
    private readonly options: {videoPrefetchSeconds?: number; syncToOutput?: boolean} = {},
  ) {
    this.gain = context.createGain();
    this.gain.connect(context.destination);
    try {
      this.open();
    } catch (error) {
      this.disconnectGain();
      throw error;
    }
  }
  get metadata(): MovieInfo | undefined {
    return this.info;
  }
  /** Diagnostic: worker batches and their decode time, clock stops because the decoded video
   * or audio ran out, pictures selected and skipped, how late each selected picture's time
   * is on the audio clock, and the context's output latency. */
  get decoding(): {
    batches: number;
    decodeMs: number;
    maxDecodeMs: number;
    maxWaitMs: number;
    shown: number;
    skipped: number;
    lateMsSum: number;
    maxLateMs: number;
    outputLatencyMs: number;
    videoStalls: number;
    audioStalls: number;
  } {
    const context = this.context as AudioContext & {outputLatency?: number};
    return {
      ...this.counters,
      outputLatencyMs: ((context.outputLatency || 0) + (context.baseLatency || 0)) * 1000,
    };
  }
  private disconnectGain(): void {
    if (!this.gainConnected) return;
    this.gainConnected = false;
    try {
      this.gain.disconnect();
    } catch {
      // The gain may already be disconnected by the audio context closing.
    }
  }
  private disconnectNode(node: AudioBufferSourceNode): void {
    node.onended = null;
    try {
      node.disconnect();
    } catch {
      // The node may already be disconnected by its ended handler.
    }
  }
  private stopNode(node: AudioBufferSourceNode): void {
    node.onended = null;
    try {
      node.stop();
    } catch {
      // A node whose start failed was never started; stop would throw.
    }
    try {
      node.disconnect();
    } catch {
      // The node may already be disconnected.
    }
  }
  private fail(error: unknown): void {
    if (this.disposed || this.failure !== undefined) return;
    this.failure = error;
    this.freeze();
    this.disconnectGain();
  }
  private failWorker(worker: Worker, error: unknown): void {
    if (this.disposed || this.worker !== worker) return;
    this.worker = undefined;
    worker.terminate();
    this.fail(error);
  }
  private availableAudio(info: MovieInfo): number {
    return Math.max(this.audioEnd, this.cycle + (info.audioStartTime ?? 0));
  }
  /** Less than the audio prefetch is decoded ahead of `position` and more remains. */
  private audioShort(info: MovieInfo, position: number): boolean {
    return (
      info.channels > 0 &&
      this.availableAudio(info) - position < AUDIO_PREFETCH_SECONDS &&
      this.audioEnd < this.cycle + (info.audioEndTime ?? info.sampleCount / info.sampleRate) - 1e-6
    );
  }
  private open(): void {
    const previous = this.worker;
    this.worker = undefined;
    previous?.terminate();
    const worker = new Worker(new URL('./decode-worker.js', import.meta.url), {type: 'module'});
    this.worker = worker;
    try {
      worker.onerror = (e) => {
        e.preventDefault();
        this.failWorker(worker, new Error(e.message || 'Movie worker failed'));
      };
      worker.onmessageerror = () =>
        this.failWorker(worker, new Error('Movie worker result could not be transferred'));
      worker.onmessage = (event: MessageEvent<MovieResponse>) => {
        if (this.disposed || this.worker !== worker || this.failure !== undefined) return;
        try {
          const b = event.data;
          if (b.type === 'error') throw new Error(b.message);
          if (b.type === 'seeking') return;
          this.pulling = false;
          this.counters.batches++;
          this.counters.decodeMs += b.decodeMs;
          this.counters.maxDecodeMs = Math.max(this.counters.maxDecodeMs, b.decodeMs);
          this.counters.maxWaitMs = Math.max(
            this.counters.maxWaitMs,
            performance.now() - this.pulledAt,
          );
          this.info = b.info;
          this.done = b.done;
          for (const frame of b.frames) {
            const at = this.cycle + (frame.timestamp ?? frame.index / b.info.frameRate);
            const end = at + (frame.duration ?? 1 / b.info.frameRate);
            // Ignore frames already covered by the decoded timeline (duplicate batches).
            if (end <= this.videoEnd + 1e-9) continue;
            this.frames.push({at, frame});
            this.videoEnd = Math.max(this.videoEnd, end);
          }
          if (b.info.channels > 0) {
            for (let firstIndex = 0; firstIndex < b.audio.length;) {
              const first = b.audio[firstIndex]!,
                firstTime = first.timestamp ?? first.start / b.info.sampleRate;
              const firstLength = first.channels[0]?.length ?? 0;
              if (first.channels.length < b.info.channels || firstLength <= 0) {
                firstIndex++;
                continue;
              }
              let end = firstIndex + 1,
                count = firstLength;
              while (end < b.audio.length) {
                const next = b.audio[end]!,
                  nextTime = next.timestamp ?? next.start / b.info.sampleRate;
                const nextLength = next.channels[0]?.length ?? 0;
                if (
                  next.channels.length < b.info.channels ||
                  nextLength <= 0 ||
                  next.start !== first.start + count ||
                  Math.abs(nextTime - firstTime - count / b.info.sampleRate) >
                    0.5 / b.info.sampleRate
                )
                  break;
                count += nextLength;
                end++;
              }
              const at = this.cycle + firstTime;
              const chunkEnd = at + count / b.info.sampleRate;
              // Late or duplicate PCM whose span is already decoded must neither double
              // schedule nor move the decoded audio end backwards.
              if (chunkEnd > this.audioEnd + 1e-9) {
                const buffer = this.context.createBuffer(b.info.channels, count, b.info.sampleRate);
                let offset = 0;
                for (const a of b.audio.slice(firstIndex, end)) {
                  for (let c = 0; c < b.info.channels; c++)
                    buffer.getChannelData(c).set(a.channels[c]!, offset);
                  offset += a.channels[0]!.length;
                }
                this.audio.push({at, buffer});
                this.audioEnd = Math.max(this.audioEnd, chunkEnd);
              }
              firstIndex = end;
            }
          }
          this.tick();
        } catch (error) {
          this.failWorker(worker, error);
        }
      };
      this.pulling = true;
      this.pulledAt = performance.now();
      this.done = false;
      // A reopened loop starts a new cycle with no decoded video/audio ahead yet.
      this.videoEnd = this.cycle;
      this.audioEnd = this.cycle;
      worker.postMessage({type: 'open', source: this.source, seek: 0});
    } catch (error) {
      this.worker = undefined;
      worker.terminate();
      throw error;
    }
  }
  private renderPosition(): number {
    return this.playing
      ? Math.max(this.offset, this.context.currentTime - this.epoch)
      : this.offset;
  }
  private position(): number {
    const render = this.renderPosition();
    if (!this.options.syncToOutput || !this.playing || !this.info?.channels) return render;
    // currentTime is the next audio render quantum. A buffered device can
    // be several pictures behind it. Follow the sample reaching the device
    // and hold the last frame through output drain at the end of playback.
    const stamp = this.context.getOutputTimestamp?.();
    const output =
      stamp?.contextTime !== undefined && stamp.performanceTime
        ? stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000
        : this.context.currentTime -
          (this.context.baseLatency || 0) -
          (this.context.outputLatency || 0);
    // Driver timestamps can jitter or reset across device changes.
    this.lastPresentation = Math.max(
      this.lastPresentation,
      this.offset,
      Math.min(render, output - this.epoch),
    );
    return this.lastPresentation;
  }
  private freeze(): void {
    this.offset = this.position();
    this.playing = false;
    for (const chunk of this.audio)
      if (chunk.node) {
        this.stopNode(chunk.node);
        chunk.node = undefined;
      }
  }
  private schedule(): void {
    if (!this.playing) return;
    // Trim against the live audio-clock position, not the frozen start
    // offset: a chunk decoded late must drop its already-elapsed head
    // instead of playing stale audio behind the picture.
    const position = this.renderPosition();
    for (const chunk of this.audio) {
      if (chunk.node) continue;
      const trim = Math.max(0, position - chunk.at);
      if (trim >= chunk.buffer.duration) continue;
      const node = this.context.createBufferSource();
      node.buffer = chunk.buffer;
      node.connect(this.gain);
      node.onended = () => {
        try {
          node.disconnect();
        } catch {
          // Already disconnected during teardown.
        }
      };
      try {
        node.start(Math.max(this.context.currentTime, this.epoch + chunk.at + trim), trim);
      } catch (error) {
        this.disconnectNode(node);
        throw error;
      }
      chunk.node = node;
    }
  }
  tick(): void {
    if (this.failure !== undefined) throw new Error('Movie decoding failed', {cause: this.failure});
    if (this.disposed) return;
    const info = this.info;
    let position = this.position();
    if (info && this.playing) {
      const videoFinished =
        this.videoEnd >=
        this.cycle + (info.videoEndTime ?? info.frameCount / info.frameRate) - 1e-6;
      const audioFinished =
        !info.channels ||
        this.audioEnd >=
          this.cycle + (info.audioEndTime ?? info.sampleCount / info.sampleRate) - 1e-6;
      const available = Math.min(
        videoFinished ? Infinity : this.videoEnd,
        audioFinished ? Infinity : this.availableAudio(info),
      );
      if (position >= available && !this.done) {
        if (!videoFinished && this.videoEnd <= available) this.counters.videoStalls++;
        else this.counters.audioStalls++;
        this.offset = available;
        this.freeze();
        this.offset = available;
        position = available;
      } else if (this.done && !this.looping && position >= this.cycle + info.duration) {
        this.freeze();
        this.offset = this.cycle + info.duration;
        position = this.offset;
        this.wanted = false;
      }
    }
    let selected: {at: number; frame: YuvFrame} | undefined;
    while (this.frames.length && this.frames[0]!.at <= position) {
      if (selected) this.counters.skipped++;
      selected = this.frames.shift()!;
    }
    if (selected) {
      this.current = selected.frame;
      const late = (position - selected.at) * 1000;
      this.counters.shown++;
      this.counters.lateMsSum += late;
      this.counters.maxLateMs = Math.max(this.counters.maxLateMs, late);
    }
    while (this.audio.length && this.audio[0]!.at + this.audio[0]!.buffer.duration <= position) {
      const chunk = this.audio.shift()!;
      if (chunk.node) {
        this.disconnectNode(chunk.node);
        chunk.node = undefined;
      }
    }
    if (this.done && this.looping && info && info.duration > 0 && this.frames.length < 8) {
      this.cycle += info.duration;
      try {
        this.open();
      } catch (error) {
        this.fail(error);
        throw new Error('Movie decoding failed', {cause: this.failure});
      }
    }
    if (
      !this.done &&
      !this.pulling &&
      (this.frames.length < PREFETCH_FRAMES ||
        (this.frames.length < PREFETCH_FRAME_LIMIT &&
          info &&
          (this.videoEnd - position <
            (this.options.videoPrefetchSeconds ?? VIDEO_PREFETCH_SECONDS) ||
            this.audioShort(info, this.renderPosition()))))
    ) {
      this.pulling = true;
      this.pulledAt = performance.now();
      this.worker!.postMessage({type: 'pull'});
    }
    if (
      info &&
      this.wanted &&
      !this.playing &&
      (this.done ||
        this.videoEnd - position >= 0.1 - 1e-6 ||
        this.videoEnd >=
          this.cycle + (info.videoEndTime ?? info.frameCount / info.frameRate) - 1e-6) &&
      (info.channels === 0 ||
        this.done ||
        this.availableAudio(info) - position >= 0.1 - 1e-6 ||
        this.audioEnd >=
          this.cycle + (info.audioEndTime ?? info.sampleCount / info.sampleRate) - 1e-6)
    ) {
      this.epoch = this.context.currentTime - position + 0.02;
      this.playing = true;
    }
    this.schedule();
  }
  pause(paused: boolean): void {
    if (this.disposed) return;
    this.wanted = !paused;
    if (paused) this.freeze();
    else this.tick();
  }
  loop(enabled: boolean): void {
    this.looping = enabled;
  }
  volume(value: number): void {
    const finite = Number.isFinite(value) ? value : value > 0 ? 1 : 0;
    this.gain.gain.value = Math.max(0, Math.min(1, finite));
  }
  snapshot(): {
    status: number;
    positionMs: number;
    durationMs: number;
    frameCount: number;
    frameRate: number;
    frame?: YuvFrame;
  } {
    this.tick();
    const duration = this.info?.duration ?? 0,
      p = this.position();
    const ended = this.done && !this.looping && p >= this.cycle + duration;
    return {
      status: ended ? 6 : this.info ? 5 : 2,
      positionMs: Math.floor(
        (this.looping && duration ? p % duration : Math.min(p, duration)) * 1000,
      ),
      durationMs: Math.floor(duration * 1000),
      frameCount: this.info?.frameCount ?? 0,
      frameRate: this.info?.frameRate ?? 0,
      frame: this.current,
    };
  }
  dispose(): void {
    if (this.disposed) return;
    this.freeze();
    this.disposed = true;
    this.worker?.terminate();
    this.worker = undefined;
    this.disconnectGain();
    this.audio = [];
    this.frames = [];
  }
}
