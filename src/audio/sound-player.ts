import type {ByteSource} from '../core/source.js';
import {HcaStream} from '../formats/cri/hca/stream.js';
import {BrowserAudioContextHost} from './browser-audio-context-host.js';
/** One replaceable UI-sound voice. Reuses the from-scratch HCA decoder. */
export class SoundPlayer {
  private readonly context = new AudioContext();
  private readonly contextHost = new BrowserAudioContextHost(this.context, document);
  private gain = this.context.createGain();
  private node: AudioBufferSourceNode | undefined;
  private generation = 0;
  private disposed = false;
  private readonly buffers = new Map<number, Promise<AudioBuffer>>();
  constructor(
    readonly source: (id: number) => Promise<ByteSource>,
    readonly error: (error: unknown) => void,
  ) {
    this.gain.connect(this.context.destination);
  }
  unlock(): void {
    void this.contextHost.resume().catch((error: unknown) => this.report(error));
  }
  private report(error: unknown): void {
    try {
      this.error(error);
    } catch {
      // An error observer must not turn a handled failure into an unhandled rejection.
    }
  }
  private stopNode(node: AudioBufferSourceNode | undefined): void {
    if (!node) return;
    try {
      node.stop();
    } catch {
      // Already stopped or finished; disconnecting is enough.
    }
    try {
      node.disconnect();
    } catch {
      // Already disconnected.
    }
  }
  play(id: number, volume: number): void {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.stopNode(this.node);
    this.node = undefined;
    let buffer = this.buffers.get(id);
    if (!buffer) {
      buffer = this.source(id)
        .then((source) => HcaStream.open(source))
        .then((stream) => stream.decode())
        .then((clip) => {
          const b = this.context.createBuffer(
            clip.channels.length,
            clip.sampleCount,
            clip.sampleRate,
          );
          clip.channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
          return b;
        });
      this.buffers.set(id, buffer);
      // Evict a failed decode once, here at creation. Playback failures
      // below (resume/start) keep the decoded buffer cached for a retry.
      void buffer.catch(() => {
        if (this.buffers.get(id) === buffer) this.buffers.delete(id);
      });
    }
    void buffer
      .then(async (b) => {
        await this.contextHost.resume();
        if (generation !== this.generation || this.disposed) return;
        const node = this.context.createBufferSource();
        node.buffer = b;
        const ratio = volume / 128;
        this.gain.gain.value = Number.isNaN(ratio) ? 0 : Math.min(1, Math.max(0, ratio));
        node.connect(this.gain);
        node.onended = () => {
          node.disconnect();
          if (this.node === node) this.node = undefined;
        };
        this.node = node;
        node.start();
      })
      .catch((e) => {
        if (generation !== this.generation || this.disposed) return;
        this.report(e);
      });
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.contextHost.dispose();
    this.stopNode(this.node);
    this.node = undefined;
    void this.context.close().catch(() => {});
  }
}
