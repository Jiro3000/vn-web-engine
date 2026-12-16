import {scheduleFrameDeadline} from '../core/frame-deadline.js';

export interface PcmRangeSource {
  readonly channels: number;
  readonly rate: number;
  readonly frames: number;
  read(frame: number, count: number, signal?: AbortSignal): Promise<Int16Array>;
}

/** Keep a short PCM window queued on one AudioContext timeline. */
export class ScheduledPcmRange extends EventTarget {
  private readonly controller = new AbortController();
  private readonly nodes = new Set<AudioBufferSourceNode>();
  private cancelRefill?: () => void;
  private stopAt = Infinity;
  private cursor: number;
  private scheduledFrames = 0;
  private scheduleEnded = false;
  private ended = false;
  private started = false;
  private firstBufferSent = false;

  constructor(
    private readonly context: AudioContext,
    private readonly input: PcmRangeSource,
    private readonly gain: GainNode,
    private readonly startsAt: number,
    private readonly startFrame: number,
    private readonly endFrame: number,
    private readonly loopFrame: number | undefined,
    private readonly firstBuffer: (buffer: AudioBuffer) => void,
    private readonly failed: (error: unknown) => void,
  ) {
    super();
    if (
      !context ||
      typeof context !== 'object' ||
      !input ||
      typeof input.read !== 'function' ||
      !Number.isInteger(input.channels) ||
      input.channels < 1 ||
      input.channels > 32 ||
      !Number.isFinite(input.rate) ||
      input.rate <= 0 ||
      !Number.isSafeInteger(input.frames) ||
      input.frames < 1 ||
      !Number.isFinite(startsAt) ||
      startsAt < 0 ||
      !Number.isSafeInteger(startFrame) ||
      startFrame < 0 ||
      !Number.isSafeInteger(endFrame) ||
      endFrame <= startFrame ||
      endFrame > input.frames ||
      (loopFrame !== undefined &&
        (!Number.isSafeInteger(loopFrame) || loopFrame < 0 || loopFrame >= endFrame)) ||
      typeof firstBuffer !== 'function' ||
      typeof failed !== 'function' ||
      !gain ||
      typeof gain !== 'object'
    )
      throw new RangeError('Invalid PCM range parameters');
    this.cursor = this.startFrame;
  }

  start(): void {
    // A second fill loop would interleave reads on the shared cursor and
    // schedule overlapping chunks on the same timeline.
    if (this.started || this.ended) return;
    this.started = true;
    void this.fill();
  }

  stop(when = this.context.currentTime): void {
    if (!Number.isFinite(when) || when < 0) throw new RangeError('Invalid PCM range stop time');
    this.stopAt = Math.min(this.stopAt, when);
    if (this.ended) return;
    for (const node of this.nodes) {
      try {
        node.stop(this.stopAt);
      } catch {
        // A source that already stopped cannot be stopped again.
      }
    }
    if (this.stopAt <= this.context.currentTime) this.finish();
  }

  disconnect(): void {
    this.finish();
  }

  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    try {
      this.controller.abort();
    } catch {
      // Pending readers still observe the finished state below.
    }
    const cancel = this.cancelRefill;
    this.cancelRefill = undefined;
    try {
      cancel?.();
    } catch {
      // The deadline was already cancelled or unavailable.
    }
    for (const node of this.nodes) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // A source that already stopped cannot be stopped again.
      }
      try {
        node.disconnect();
      } catch {
        // Continue releasing the remaining scheduled sources.
      }
    }
    this.nodes.clear();
    try {
      this.dispatchEvent(new Event('ended'));
    } catch {
      // A throwing listener must not keep scheduled nodes alive or reject fill().
    }
  }

  private reportFailure(error: unknown): void {
    try {
      const result: unknown = this.failed(error);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function')
        void Promise.resolve(result).catch(() => {});
    } catch {
      // The error callback must not leave the range active or reject unhandled.
    }
  }

  private async fill(): Promise<void> {
    const signal = this.controller.signal;
    try {
      const {rate, channels} = this.input;
      const currentTime = (): number => {
        const now = this.context.currentTime;
        if (!Number.isFinite(now)) throw new Error('Invalid audio context time');
        return now;
      };
      while (!this.scheduleEnded && !signal.aborted) {
        const now = currentTime();
        const at = this.startsAt + this.scheduledFrames / rate;
        if (at >= this.stopAt || at >= now + 5) break;
        if (this.cursor >= this.endFrame) {
          if (this.loopFrame === undefined) {
            this.scheduleEnded = true;
            break;
          }
          this.cursor = this.loopFrame;
        }
        const count =
          this.loopFrame === undefined
            ? Math.min(Math.ceil(rate * 1.5), this.endFrame - this.cursor)
            : Math.ceil(rate * 1.5);
        const pcm = await this.read(count, signal);
        if (signal.aborted || at >= this.stopAt) break;
        if (pcm.length !== count * channels) throw new Error('Short PCM range read');
        const skip = Math.max(0, Math.ceil((currentTime() - at) * rate));
        if (skip < count) {
          const buffer = this.context.createBuffer(channels, count, rate);
          for (let channel = 0; channel < channels; channel++) {
            const output = buffer.getChannelData(channel);
            for (let frame = 0; frame < count; frame++)
              output[frame] = pcm[frame * channels + channel]! / 32768;
          }
          const node = this.context.createBufferSource();
          node.buffer = buffer;
          node.connect(this.gain);
          this.nodes.add(node);
          node.onended = () => {
            this.nodes.delete(node);
            try {
              node.disconnect();
            } catch {
              // The source is already detached from the graph.
            }
            if (this.scheduleEnded && !this.nodes.size) this.finish();
          };
          node.start(at + skip / rate, skip / rate);
          if (Number.isFinite(this.stopAt)) node.stop(this.stopAt);
          // The first audible buffer, even when leading chunks were dropped
          // for arriving after their timeline slot.
          if (!this.firstBufferSent) {
            this.firstBufferSent = true;
            const result: unknown = this.firstBuffer(buffer);
            if (result && typeof (result as PromiseLike<unknown>).then === 'function')
              void Promise.resolve(result).catch((error) => {
                if (!signal.aborted) {
                  this.reportFailure(error);
                  this.finish();
                }
              });
          }
        }
        this.scheduledFrames += count;
      }
      if (signal.aborted) return;
      const now = currentTime();
      if (now >= this.stopAt || (this.scheduleEnded && !this.nodes.size)) this.finish();
      else if (!this.scheduleEnded || Number.isFinite(this.stopAt))
        this.cancelRefill = scheduleFrameDeadline(250, () => {
          void this.fill();
        });
    } catch (error) {
      if (signal.aborted) return;
      this.reportFailure(error);
      this.finish();
    }
  }

  private async read(count: number, signal: AbortSignal): Promise<Int16Array> {
    const channels = this.input.channels;
    const tail = Math.min(count, this.endFrame - this.cursor);
    const first = await this.input.read(this.cursor, tail, signal);
    if (first.length !== tail * channels) throw new Error('Short PCM range read');
    this.cursor += tail;
    if (tail === count) return first;

    const loop = this.loopFrame!;
    const rest = count - tail;
    const length = this.endFrame - loop;
    if (length <= 0) throw new Error('Invalid PCM loop range');
    const repeat = await this.input.read(loop, Math.min(rest, length), signal);
    // A short repeat would otherwise tile silence (or, at zero length, never
    // advance the fill loop) instead of failing the stream.
    if (repeat.length !== Math.min(rest, length) * channels)
      throw new Error('Short PCM range read');
    const pcm = new Int16Array(count * channels);
    const offset = tail * channels;
    pcm.set(first);
    pcm.set(repeat, offset);
    for (let filled = repeat.length; offset + filled < pcm.length; filled *= 2) {
      pcm.copyWithin(
        offset + filled,
        offset,
        offset + Math.min(filled, pcm.length - offset - filled),
      );
    }
    this.cursor = loop + (rest % length);
    return pcm;
  }
}
