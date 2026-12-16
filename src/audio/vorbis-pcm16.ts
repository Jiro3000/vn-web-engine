import {streamVorbis} from './vorbis-decoder.js';

export interface VorbisPcm16 {
  readonly bytes: Uint8Array;
  readonly frames: number;
  readonly sampleRate: number;
  readonly channels: number;
  /** Returns a promise only while the requested prefix is still being decoded. */
  waitForFrames?(end: number): Promise<boolean> | undefined;
  close?(): void;
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * vorbisfile's signed 16-bit little-endian ov_read quantisation (round half to even, clamped)
 */
function pcm16Sample(sample: number): number {
  const x = Math.fround(sample * 32768);
  let value = Math.round(x);
  if (value - x === 0.5 && (value & 1) !== 0) value -= 1;
  return value > 32767 ? 32767 : value < -32768 ? -32768 : value;
}

/** Writes `frames` frames of `planes` into `bytes` at byte offset `at`. */
export function interleavePcm16(
  bytes: Uint8Array,
  at: number,
  planes: readonly Float32Array[],
  frames: number,
): void {
  const channels = Array.isArray(planes) ? planes.length : 0;
  if (
    !(bytes instanceof Uint8Array) ||
    !Array.isArray(planes) ||
    channels < 1 ||
    !Number.isSafeInteger(frames) ||
    frames < 0 ||
    !Number.isSafeInteger(at) ||
    at < 0 ||
    planes.some((plane) => !(plane instanceof Float32Array) || plane.length < frames)
  )
    throw Error('Invalid PCM16 interleave planes');
  const count = frames * channels;
  if (!Number.isSafeInteger(count) || count * 2 > bytes.length - at)
    throw Error('Invalid PCM16 interleave range');
  if ((bytes.byteOffset + at) % 2 === 0) {
    const out = new Int16Array(bytes.buffer as ArrayBuffer, bytes.byteOffset + at, count);
    for (let channel = 0; channel < channels; channel++) {
      const plane = planes[channel]!;
      for (let i = 0, o = channel; i < frames; i++, o += channels) out[o] = pcm16Sample(plane[i]!);
    }
    if (!littleEndian)
      for (let i = at; i < at + out.byteLength; i += 2)
        [bytes[i], bytes[i + 1]] = [bytes[i + 1]!, bytes[i]!];
    return;
  }
  // An odd container offset cannot host an Int16Array view; write explicitly.
  const out = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset + at, count * 2);
  for (let channel = 0; channel < channels; channel++) {
    const plane = planes[channel]!;
    for (let i = 0; i < frames; i++)
      out.setInt16((i * channels + channel) * 2, pcm16Sample(plane[i]!), true);
  }
}

export function vorbisPcm16(
  planes: readonly Float32Array[],
  frames: number,
  sampleRate: number,
): VorbisPcm16 {
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 1 || sampleRate > 0xffffffff)
    throw Error('Invalid Vorbis PCM sample rate');
  const channels = Array.isArray(planes) ? planes.length : 0;
  if (
    !Array.isArray(planes) ||
    channels < 1 ||
    !Number.isSafeInteger(frames) ||
    frames < 0 ||
    planes.some((plane) => !(plane instanceof Float32Array) || plane.length < frames)
  )
    throw Error('Invalid Vorbis PCM planes');
  const byteLength = frames * channels * 2;
  if (!Number.isSafeInteger(byteLength)) throw Error('Invalid Vorbis PCM planes');
  const bytes = new Uint8Array(byteLength);
  interleavePcm16(bytes, 0, planes, frames);
  return {bytes, frames, sampleRate, channels};
}

/** Opens a seekable PCM buffer from the headers while a worker fills its decoded prefix. */
export async function openVorbisPcm16(encoded: Uint8Array): Promise<VorbisPcm16 | null> {
  if (typeof Worker === 'undefined') return null;
  let pcm: VorbisPcm16 | undefined;
  let written = 0;
  let finished = false;
  let notify!: () => void;
  const next = () => new Promise<void>((resolve) => (notify = resolve));
  let changed = next();
  function wake(): void {
    notify();
    changed = next();
  }
  async function wait(end: number): Promise<boolean> {
    while (written < end && !finished) await changed;
    return written >= end;
  }
  let opened!: (value: VorbisPcm16 | null) => void;
  const header = new Promise<VorbisPcm16 | null>((resolve) => (opened = resolve));
  const stream = streamVorbis(encoded, 32768, 65536, {
    onOpen({sampleRate, channels, finalGranule}) {
      try {
        const size = (finalGranule ?? 0) * channels * 2;
        if (
          finalGranule === null ||
          !Number.isSafeInteger(finalGranule) ||
          finalGranule < 0 ||
          !Number.isSafeInteger(channels) ||
          channels < 1 ||
          !Number.isSafeInteger(sampleRate) ||
          sampleRate < 1 ||
          sampleRate > 0xffffffff ||
          !Number.isSafeInteger(size) ||
          size === 0 ||
          size > 128 * 1024 * 1024
        ) {
          opened(null);
          return;
        }
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(size);
        } catch {
          opened(null);
          return;
        }
        pcm = {
          bytes,
          frames: finalGranule,
          sampleRate,
          channels,
          waitForFrames: (end) => (written >= end ? undefined : wait(end)),
          close: () => stream.cancel(),
        };
        opened(pcm);
      } catch {
        opened(null);
      }
    },
    onChunk(planes, frames) {
      if (!pcm || finished) return;
      let count = 0;
      try {
        if (
          !Number.isSafeInteger(frames) ||
          frames < 0 ||
          !Array.isArray(planes) ||
          planes.length !== pcm.channels ||
          planes.some((plane) => !(plane instanceof Float32Array) || plane.length < frames)
        )
          throw Error('Invalid Vorbis PCM chunk');
        count = Math.min(frames, pcm.frames - written);
        interleavePcm16(pcm.bytes, written * pcm.channels * 2, planes, count);
      } catch {
        // A corrupt chunk must release readers, not escape into the worker
        // message handler and leave waitForFrames pending forever.
        finished = true;
        wake();
        try {
          stream.cancel();
        } catch {
          // Already released or cancelled.
        }
        return;
      }
      written += count;
      wake();
    },
  });
  const finish = () => {
    finished = true;
    if (!pcm) opened(null);
    wake();
  };
  void stream.done.then(finish, finish);
  const result = await header;
  if (!result) stream.cancel();
  return result;
}
