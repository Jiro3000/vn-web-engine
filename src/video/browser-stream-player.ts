import {BrowserAudioContextHost} from '../audio/browser-audio-context-host.js';
import type {WorkerSource} from '../core/worker-source.js';
import type {YuvFrame} from './frame.js';
import type {MovieInfo} from './movie-types.js';
import {StreamMovieVoice} from './stream-voice.js';

/** Browser device/lifecycle owner for the shared software movie decoder. */
export class BrowserStreamMoviePlayer {
  private readonly voice: StreamMovieVoice;
  private readonly activation: BrowserAudioContextHost;
  /** Cancels the scheduled presentation poll. */
  private cancel: (() => void) | null = null;
  private delivery: Promise<void> = Promise.resolve();
  private previous: YuvFrame | undefined;
  private started = false;
  private closed = false;
  private finished = false;
  private failure: unknown;
  private closing: Promise<void> | null = null;

  private constructor(
    private readonly context: AudioContext,
    source: WorkerSource,
    private readonly document: Document,
  ) {
    // A 1080p VC-1 batch can take over a second even when the worker
    // decodes the movie faster than real time. Keep the same frame cap
    // and startup threshold while buffering through those bursts.
    this.voice = new StreamMovieVoice(context, source, {
      videoPrefetchSeconds: 1.5,
      syncToOutput: true,
    });
    try {
      this.activation = new BrowserAudioContextHost(context, document);
    } catch (error) {
      this.voice.dispose();
      throw error;
    }
  }

  static async open(
    source: WorkerSource,
    document: Document,
    signal: AbortSignal,
  ): Promise<BrowserStreamMoviePlayer> {
    const context = new AudioContext();
    let player: BrowserStreamMoviePlayer | undefined;
    try {
      player = new BrowserStreamMoviePlayer(context, source, document);
      while (true) {
        signal.throwIfAborted();
        player.voice.snapshot(); // Surface worker failures during preparation.
        if (player.voice.metadata !== undefined) return player;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
          }, 16);
          const abort = () => {
            signal.removeEventListener('abort', abort);
            clearTimeout(timer);
            reject(signal.reason);
          };
          signal.addEventListener('abort', abort, {once: true});
          if (signal.aborted) abort();
        });
      }
    } catch (error) {
      try {
        if (player) await player.closeAndJoin();
        else await context.close();
      } catch {
        // Preserve the open failure; cleanup errors must not mask it.
      }
      throw error;
    }
  }

  get info(): MovieInfo {
    const info = this.voice.metadata;
    if (!info) throw new Error('Movie metadata is not ready');
    return info;
  }
  get position(): number {
    if (this.failure !== undefined) throw this.failure;
    if (this.finished) return this.info.duration;
    const snapshot = this.voice.snapshot();
    return snapshot.status === 6 ? this.info.duration : snapshot.positionMs / 1000;
  }
  /** Diagnostic counters of the decoder and its clock. */
  get decoding(): StreamMovieVoice['decoding'] {
    return this.voice.decoding;
  }
  volume(value: number): void {
    this.voice.volume(value);
  }

  /** The callback borrows a decoded frame until it settles. Slow consumers skip
   * late presentations using the audio clock instead of building an unbounded queue.
   * Frames are polled in animation frames, so a picture is drawn in step with the
   * display; a hidden document has none and is polled every 16 ms. */
  start(receive: (frame: YuvFrame) => void | Promise<void>): void {
    if (this.closed) throw new Error('Movie player is closed');
    if (this.started || this.finished) throw new Error('Movie player already started');
    this.started = true;
    this.voice.pause(false);
    void this.activation.resume().catch(() => {}); // Host activation controls retain suspended playback.
    const next = (): void => {
      this.cancel = null;
      if (this.closed || this.finished) return;
      // Publish the current delivery before invoking the consumer synchronously so a
      // close/finish called from inside the callback joins this delivery.
      let finish!: () => void;
      const completion = new Promise<void>((resolve) => {
        finish = resolve;
      });
      this.delivery = completion;
      void (async () => {
        try {
          const snapshot = this.voice.snapshot();
          if (snapshot.frame !== undefined && snapshot.frame !== this.previous) {
            this.previous = snapshot.frame;
            await receive(snapshot.frame);
          }
          if (!this.closed && !this.finished && snapshot.status !== 6) this.schedule(next);
        } catch (error: unknown) {
          // A late receiver failure after finishEarly/close must not replace the settled state.
          if (this.closed || this.finished) return;
          this.failure = error;
          this.voice.pause(true);
        } finally {
          finish();
        }
      })();
    };
    next();
  }

  private schedule(poll: () => void): void {
    const view = this.document.defaultView;
    if (view?.requestAnimationFrame && this.document.visibilityState !== 'hidden') {
      // A visible tab can still have throttled animation frames. Keep a
      // deadline so the audio clock cannot run several pictures ahead.
      const run = (): void => {
        if (this.cancel !== cancel) return;
        cancel();
        poll();
      };
      const cancel = (): void => {
        view.cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
      const frame = view.requestAnimationFrame(run);
      const timer = setTimeout(run, Math.max(16, 750 / this.info.frameRate));
      this.cancel = cancel;
    } else {
      const timer = setTimeout(poll, 16);
      this.cancel = () => clearTimeout(timer);
    }
  }

  finishEarly(): void {
    if (this.closed || this.finished) return;
    this.finished = true;
    this.cancel?.();
    this.cancel = null;
    this.voice.pause(true);
  }

  closeAndJoin(): Promise<void> {
    if (this.closing !== null) return this.closing;
    this.closed = true;
    this.cancel?.();
    this.cancel = null;
    this.activation.dispose();
    this.voice.dispose();
    this.closing = this.delivery.then(() => this.context.close());
    return this.closing;
  }
}
