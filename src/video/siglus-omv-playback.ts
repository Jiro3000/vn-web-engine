import type {ByteSource} from '../core/source.js';
import {workerSourceOf} from '../core/worker-source.js';
import type {OmvReply, OmvRequest} from './siglus-omv-worker.js';

type OmvOpen = Extract<OmvReply, {duration: number}>;
type OmvInfo = Omit<OmvOpen, 'firstFrame'>;
type OmvFrame = Extract<OmvReply, {index: number}>;
type PresentedFrame = {index: number} & ({bitmap: ImageBitmap} | {image: ImageData});

/** Keeps the decoder off the UI thread and requests only the newest due frame. */
export class SiglusOmvPlayback {
  private readonly worker = new Worker(new URL('./siglus-omv-worker.js', import.meta.url), {
    type: 'module',
  });
  private pending?: {resolve: (reply: OmvReply) => void; reject: (error: Error) => void};
  private readonly queue: {
    request: OmvRequest;
    resolve: (reply: OmvReply) => void;
    reject: (error: Error) => void;
  }[] = [];
  private presented?: PresentedFrame;
  private paintedFrame = -1;
  private startedAt?: number;
  private pausedAt = 0;
  private disposed = false;
  private info!: OmvInfo;
  private error?: Error;
  private readonly connections = new Set<{wake(): void; stop(): void}>();

  private constructor(
    private readonly signal: AbortSignal,
    private loop: boolean,
  ) {
    signal.addEventListener('abort', this.close, {once: true});
    this.worker.onmessage = ({data}: MessageEvent<OmvReply>) => {
      const pending = this.pending;
      this.pending = undefined;
      if ('error' in data) pending?.reject(new Error(data.error));
      else if (pending) pending.resolve(data);
      else {
        const frame = 'firstFrame' in data ? data.firstFrame : data;
        if ('bitmap' in frame) frame.bitmap.close();
      }
      this.pumpQueue();
    };
    this.worker.onerror = (event) => {
      if (this.disposed) return;
      this.fail(new Error(event.message || 'Siglus OMV decoder failed'));
    };
  }

  static async open(
    source: ByteSource,
    signal: AbortSignal,
    loop: boolean,
  ): Promise<SiglusOmvPlayback> {
    const descriptor = await workerSourceOf(source);
    signal.throwIfAborted();
    const movie = new SiglusOmvPlayback(signal, loop);
    try {
      const {firstFrame, ...info} = (await movie.request({source: descriptor})) as OmvOpen;
      movie.info = info;
      movie.setFrame(firstFrame);
      signal.throwIfAborted();
      return movie;
    } catch (error) {
      movie.close();
      throw error;
    }
  }

  get width(): number {
    return this.info.width;
  }

  get height(): number {
    return this.info.height;
  }

  get elapsed(): number {
    const time = this.startedAt === undefined ? this.pausedAt : performance.now() - this.startedAt;
    return this.loop ? time % this.info.duration : Math.min(time, this.info.duration);
  }

  get duration(): number {
    return this.info.duration;
  }

  /** Raw seek position in ms before loop/clamp mapping (native +0x15f8). */
  get rawTime(): number {
    return this.startedAt === undefined ? this.pausedAt : performance.now() - this.startedAt;
  }

  /** Siglus 1.1.134.0 check_movie at 0x5f58a0 stays true while an open movie is paused. */
  get active(): boolean {
    if (this.disposed) return false;
    if (this.error) throw this.error;
    return this.elapsed < this.info.duration;
  }

  /** A non-looping clock needs its final tick even after active becomes false. */
  get needsEndCheck(): boolean {
    return !this.disposed && !this.loop && this.startedAt !== undefined;
  }

  get playing(): boolean {
    return this.active && this.startedAt !== undefined;
  }

  get presentedFrame(): number {
    return this.paintedFrame;
  }

  private fail(error: Error): void {
    this.error ??= error;
    const reason = this.error;
    this.pending?.reject(reason);
    this.pending = undefined;
    while (this.queue.length) this.queue.shift()!.reject(reason);
  }

  private pumpQueue(): void {
    if (this.disposed) return;
    if (this.error) {
      const error = this.error;
      while (this.queue.length) this.queue.shift()!.reject(error);
      return;
    }
    if (this.pending) return;
    const next = this.queue.shift();
    if (!next) return;
    this.pending = {resolve: next.resolve, reject: next.reject};
    this.worker.postMessage(next.request);
  }

  private request(request: OmvRequest): Promise<OmvReply> {
    if (this.disposed)
      return Promise.reject(new DOMException('Siglus OMV playback closed', 'AbortError'));
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      this.queue.push({request, resolve, reject});
      this.pumpQueue();
    });
  }

  private async decode(index: number): Promise<void> {
    this.setFrame((await this.request({index})) as OmvFrame);
  }

  private setFrame(frame: OmvFrame): void {
    if (this.disposed) {
      if ('bitmap' in frame) frame.bitmap.close();
      return;
    }
    this.releasePresented();
    this.presented =
      'bitmap' in frame
        ? frame
        : {index: frame.index, image: new ImageData(frame.pixels, this.width, this.height)};
    for (const {wake} of this.connections) wake();
  }

  private releasePresented(): void {
    if (this.presented && 'bitmap' in this.presented) this.presented.bitmap.close();
    this.presented = undefined;
  }

  play(): void {
    if (this.disposed || this.startedAt !== undefined) return;
    this.startedAt = performance.now() - this.pausedAt;
    for (const {wake} of this.connections) wake();
  }

  pause(): void {
    // Freeze the channel clock (+0x15f8), including any final tick overshoot.
    // Only frame selection clamps or wraps the time.
    this.pausedAt = this.rawTime;
    this.startedAt = undefined;
  }

  seek(time: number): void {
    // Native jt[137] (0x55c284) stores the raw signed dword; clamping to
    // [0, duration] happens only at frame selection (0x6f78f0).
    this.pausedAt = time | 0;
    if (this.startedAt !== undefined) this.startedAt = performance.now() - this.pausedAt;
    for (const {wake} of this.connections) wake();
  }

  async restoreFrame(time: number): Promise<void> {
    this.seek(time);
    const index = this.frameIndex();
    if (this.presented?.index !== index) await this.decode(index);
  }

  private frameIndex(): number {
    // Native 0x6f78f0 gates time <= 0 to frame 0 (test/jg at 6f78fd-6f7903)
    // before the count-1 upper clamp (Pillar2 #1038). Its per-frame search
    // returns the first frame whose end time is >= the time (cmp/jle at
    // 0x6f79a0 against entry +0x1c), so a time exactly on a boundary still
    // belongs to the earlier frame; the uniform-frameTime form of that
    // search is ceil(time / frameTime) - 1. The native clock is whole
    // milliseconds (dword +0x15f8), so the float elapsed is truncated first.
    const elapsed = this.elapsed;
    if (!(elapsed > 0)) return 0;
    const {duration, frameTime} = this.info;
    if (!(frameTime > 0) || !(duration > 0)) return 0;
    const frames = Math.round(duration / frameTime);
    if (frames < 1) return 0;
    const index = Math.ceil(Math.trunc(elapsed) / frameTime) - 1;
    return Math.min(Math.max(0, index), frames - 1);
  }

  endLoop(): void {
    // Native set_movie_end_loop (jt[171] at 0x55c31b) only clears the loop
    // byte +0x110 (0x55c32b); it never rewrites the raw clock +0x15f8. The
    // TS loop wrap is derived in `elapsed` instead of stored by the native
    // render wrap at 0x6034fa, so converting a looping movie to its current
    // cycle position (seek to the wrapped elapsed) preserves the native
    // invariant that a looping raw clock stays within one duration and the
    // movie then ends at that cycle's end. A movie that is not looping
    // keeps its raw overshoot, which get_movie_time (0x55c2cb idiv
    // remainder) still reads.
    if (!this.loop) return;
    const elapsed = this.elapsed;
    this.loop = false;
    this.seek(elapsed);
  }

  /**
   * Poll/advance the OMV decoder for the WebGL2 presenter without a
   * 2D DOM canvas: kicks off an async worker decode whenever the
   * current frame index advances and returns the latest decoded
   * `ImageBitmap` or `ImageData` together with its frame index.
   */
  sampleFrame(): {readonly index: number; readonly source: ImageBitmap | ImageData} | undefined {
    if (this.disposed) return undefined;
    const target = this.frameIndex();
    if (!this.error && !this.pending && !this.queue.length && target !== this.presented?.index) {
      void this.decode(target).catch((error) => {
        if (!this.disposed) this.fail(error);
      });
    }
    if (!this.presented) return undefined;
    this.paintedFrame = this.presented.index;
    return {
      index: this.presented.index,
      source: 'bitmap' in this.presented ? this.presented.bitmap : this.presented.image,
    };
  }

  connect(canvas: HTMLCanvasElement): void {
    if (this.disposed) return;
    const context = canvas.getContext('2d')!;
    // Every movie cel replaces the previous one, including fully transparent pixels.
    context.globalCompositeOperation = 'copy';
    let painted = -1;
    let attached = false;
    let unattachedTicks = 0;
    let frame: number | undefined;
    const wake = () => {
      frame ??= requestAnimationFrame(update);
    };
    const stop = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      this.connections.delete(connection);
    };
    const connection = {wake, stop};
    const paint = (next: PresentedFrame) => {
      if ('bitmap' in next) context.drawImage(next.bitmap, 0, 0);
      else context.putImageData(next.image, 0, 0);
      painted = next.index;
      this.paintedFrame = painted;
    };
    const update = () => {
      frame = undefined;
      if (this.disposed || (attached && !canvas.isConnected)) {
        stop();
        return;
      }
      if (!canvas.isConnected) {
        if (++unattachedTicks > 8) {
          stop();
          return;
        }
        wake();
        return;
      }
      attached = true;
      const index = this.frameIndex();
      if (this.presented && painted !== this.presented.index) paint(this.presented);
      if (!this.error && !this.pending && !this.queue.length && index !== this.presented?.index)
        void this.decode(index).catch((error) => {
          if (!this.disposed) this.fail(error);
        });
      if (
        !this.error &&
        (this.playing || this.pending || this.queue.length > 0 || painted !== index)
      )
        wake();
    };
    if (this.presented) paint(this.presented);
    this.connections.add(connection);
    wake();
  }

  close = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    this.releasePresented();
    for (const {stop} of this.connections) stop();
    this.signal.removeEventListener('abort', this.close);
    const abortError = new DOMException('Siglus OMV playback closed', 'AbortError');
    this.pending?.reject(abortError);
    this.pending = undefined;
    while (this.queue.length) this.queue.shift()!.reject(abortError);
    this.worker.terminate();
  };
}
