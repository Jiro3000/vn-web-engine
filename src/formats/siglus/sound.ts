import {byteDataView, checkRange} from '../../core/binary.js';
import type {ByteSource} from '../../core/source.js';
import {xorByteInPlace} from './compression.js';
import {decodeNwaWasm, type NwaBlockRange} from './nwa-wasm.js';

/** OWP stores an Ogg bitstream with a constant bytewise XOR mask. */
export function decodeOwp(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const key = (bytes[0] ?? 0) ^ 0x4f;
  if (
    bytes.length < 4 ||
    (bytes[1]! ^ key) !== 0x67 ||
    (bytes[2]! ^ key) !== 0x67 ||
    (bytes[3]! ^ key) !== 0x53
  )
    throw new Error('Invalid Siglus OWP stream');
  if (key === 0) return bytes;
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  xorByteInPlace(out, key);
  return out;
}

export interface OvKEntry {
  offset: number;
  size: number;
}

export async function ovkIndex(source: ByteSource): Promise<Map<number, OvKEntry>> {
  // Native voice-bank load (0x611370 -> 0x6c73b0 reads, search 0x6119e3):
  // count is signed int32 (`cmp count, 0; jle` skips when <= 0 at 0x6119e3..0x6119e9);
  // table fread results are ignored (short reads zero-fill), the search is
  // first-match-wins with no upfront entry validation, and a matched
  // offset == -1 routes to not-found without continuing the scan.
  const initial = source.size >= 4 ? await source.read(0, Math.min(source.size, 16384)) : new Uint8Array();
  const count = initial.byteLength >= 4 ? byteDataView(initial).getInt32(0, true) : 0;
  const entries = new Map<number, OvKEntry>();
  if (count <= 0) return entries;
  const tableBytes = count * 16;
  const present = Math.max(0, Math.min(tableBytes, source.size - 4));
  let table: Uint8Array;
  if (present <= Math.max(0, initial.byteLength - 4)) {
    table = initial.subarray(4, 4 + present);
  } else {
    table = new Uint8Array(present);
    const have = Math.max(0, initial.byteLength - 4);
    table.set(initial.subarray(4));
    table.set(await source.read(initial.byteLength, present - have), have);
  }
  const scratch = new Uint8Array(16);
  const word = (bytes: Uint8Array, off: number): number => {
    scratch.fill(0);
    scratch.set(bytes.subarray(0, Math.min(16, bytes.byteLength)));
    return byteDataView(scratch).getUint32(off, true);
  };
  const presentEntries = Math.min(count, Math.ceil(present / 16));
  for (let i = 0; i < presentEntries; i++) {
    const chunk = table.subarray(i * 16, i * 16 + 16);
    const id = word(chunk, 8);
    if (!entries.has(id)) entries.set(id, {offset: word(chunk, 4), size: word(chunk, 0)});
  }
  if (!entries.has(0) && tableBytes > present) entries.set(0, {offset: 0, size: 0});
  return entries;
}

export async function readOvk(
  source: ByteSource,
  entry: OvKEntry,
): Promise<Uint8Array<ArrayBuffer>> {
  // Native fread stops at EOF; clamp the declared span so a truncated or
  // corrupt bank entry yields the same short bytes instead of a range error.
  const offset = entry.offset;
  const size = entry.size;
  const available =
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(size) &&
    offset >= 0 &&
    size > 0 &&
    offset < source.size
      ? Math.min(size, source.size - offset)
      : 0;
  const bytes =
    available > 0
      ? new Uint8Array(await source.read(offset, available))
      : new Uint8Array();
  if (bytes.byteLength < 4) throw new Error('Invalid Siglus OVK stream');
  const key = bytes[0]! ^ 0x4f;
  if (key) xorByteInPlace(bytes, key);
  if (byteDataView(bytes).getUint32(0, false) !== 0x4f676753)
    throw new Error('Invalid Siglus OVK stream');
  return bytes;
}

const nwaHeaderSize = 44;

function nwaHeader(bytes: Uint8Array) {
  checkRange(bytes.length, 0, nwaHeaderSize);
  const view = byteDataView(bytes);
  const channels = view.getUint16(0, true);
  const bits = view.getUint16(2, true);
  const rate = view.getUint32(4, true);
  const level = view.getInt32(8, true);
  const runs = view.getInt32(12, true);
  const blocks = view.getUint32(16, true);
  const size = view.getUint32(20, true);
  const samples = view.getUint32(28, true);
  const blockSamples = view.getUint32(32, true);
  const lastSamples = view.getUint32(36, true);
  const lastBytes = view.getUint32(40, true);
  const sampleBytes = bits / 8;
  // Native validate leaf 0x734320 checks only channels {1,2} and bits
  // {8,16}; the size field (file+20) and rate are copied unchecked by the
  // wrapper (0x6f4c1f/0x6f4c22) and never read by the decoders.
  if (
    (channels !== 1 && channels !== 2) ||
    (bits !== 16 && bits !== 8) ||
    samples * 2 > 128 * 1024 * 1024 ||
    samples % channels
  )
    throw new Error('Invalid Siglus NWA header');
  if (level >= 0 && (!blocks || !blockSamples || blockSamples % channels ||
      !lastSamples || lastSamples > blockSamples || (blocks - 1) * blockSamples + lastSamples !== samples))
    throw new Error('Invalid Siglus NWA block sizes');
  return {channels, bits, rate, level, runs, blocks, size, samples, blockSamples, lastSamples, lastBytes, sampleBytes};
}

type NwaHeader = ReturnType<typeof nwaHeader>;

function nwaPcm(bytes: Uint8Array, sampleBytes: number, output: Int16Array): void {
  // Native PCM read (0x7343cc): short reads trim the partial sample
  // (bytesRead -= bytesRead % sampleBytes); the rest stays zero.
  const frames = Math.min(output.length, Math.floor(bytes.length / sampleBytes));
  if (sampleBytes === 1) {
    for (let i = 0; i < frames; i++) output[i] = (bytes[i]! - 128) << 8;
  } else {
    const view = byteDataView(bytes);
    for (let i = 0; i < frames; i++) output[i] = view.getInt16(i * 2, true);
  }
}

function nwaBlock(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  {channels, level, runs}: NwaHeader,
  pcm: Int16Array,
  destination: number,
  count: number,
): void {
  checkRange(bytes.length, start, end - start);
  if (start + channels * 2 > end) throw new Error('Truncated Siglus NWA predictor');
  const bitsPerDelta = level <= 2 ? 5 - level : 3 + level;
  const baseShift = Math.max(2, 8 - bitsPerDelta);
  const predictor = Array.from({length: channels}, (_, c) => view.getInt16(start + c * 2, true));
  let bit = channels * 16;
  const bitLength = (end - start) * 8;
  let repeat = 0;
  const read = (n: number): number => {
    if (bit + n > bitLength) throw new Error('Truncated Siglus NWA code');
    const index = start + (bit >>> 3);
    const word = bytes[index]! | ((index + 1 < end ? bytes[index + 1]! : 0) << 8);
    const value = (word >>> (bit & 7)) & ((1 << n) - 1);
    bit += n;
    return value;
  };
  for (let sample = 0; sample < count; sample++) {
    const channel = sample % channels;
    if (repeat) repeat--;
    else {
      const code = read(3);
      if (code === 0) {
        if (runs) {
          repeat = read(1);
          if (repeat) repeat = read(2);
          if (repeat === 3) repeat = read(8);
        }
      } else if (code === 7 && read(1)) predictor[channel] = 0;
      else {
        const width = code === 7 ? Math.min(8, bitsPerDelta + 3) : bitsPerDelta;
        const shift = code === 7 ? 17 - width : baseShift + code - 1;
        const sign = 1 << (width - 1);
        const raw = read(width);
        const delta = (raw & (sign - 1)) << shift;
        predictor[channel] = predictor[channel]! + (raw & sign ? -delta : delta);
      }
    }
    pcm[destination + sample] = predictor[channel]!;
  }
}

function nwaBlocks(
  bytes: Uint8Array,
  table: DataView,
  range: NwaBlockRange,
  header: NwaHeader,
  pcm: Int16Array,
): void {
  // Native block prepare (0x734298): bits != 16 skips the block decoders
  // entirely, leaving the zero-filled output buffer untouched (success).
  if (header.bits !== 16) return;
  // Level dispatch in both decoders is unsigned (`cmp ecx,5/ja` at
  // 0x7344a2 mono / 0x735719 stereo): level > 5 or < -1 bails before any
  // write, and prepare ignores the decoder return (success at 0x7342c5).
  if (header.level > 5 || header.level < -1) return;
  if (decodeNwaWasm(bytes, table, range, header, pcm)) return;
  const {first, last, sourceOffset, sourceEnd} = range;
  const view = byteDataView(bytes);
  for (let i = first; i < last; i++) {
    const start = table.getUint32(i * 4, true) - sourceOffset;
    const end = (i + 1 === last ? sourceEnd : table.getUint32((i + 1) * 4, true)) - sourceOffset;
    const destination = (i - first) * header.blockSamples;
    const count = Math.min(header.blockSamples, pcm.length - destination);
    nwaBlock(bytes, view, start, end, header, pcm, destination, count);
  }
}

export function decodeNwa(bytes: Uint8Array): {channels: number; rate: number; pcm: Int16Array} {
  const header = nwaHeader(bytes);
  const {channels, rate, level, samples, blocks, lastBytes, sampleBytes, size} = header;
  if (level === -1) {
    const pcm = new Int16Array(samples);
    nwaPcm(bytes.subarray(nwaHeaderSize), sampleBytes, pcm);
    return {channels, rate, pcm};
  }
  checkRange(bytes.length, nwaHeaderSize, blocks * 4);
  const table = byteDataView(bytes.subarray(nwaHeaderSize, nwaHeaderSize + blocks * 4));
  const pcm = new Int16Array(samples);
  const sourceEnd = blocks ? table.getUint32((blocks - 1) * 4, true) + lastBytes : 0;
  nwaBlocks(bytes, table, {first: 0, last: blocks, sourceOffset: 0, sourceEnd}, header, pcm);
  return {channels, rate, pcm};
}

/** Seekable interleaved PCM. A read fetches only the encoded blocks it overlaps. */
export async function openNwa(source: ByteSource, signal?: AbortSignal) {
  const header = nwaHeader(await source.read(0, nwaHeaderSize, signal));
  const {channels, rate, blocks, samples, size, sampleBytes, blockSamples, lastBytes, level} = header;
  const frames = samples / channels;
  let table: DataView | undefined;
  if (level === -1) {
    // Native load seeks without validating payload presence (0x734394);
    // short reads trim per read (0x7343cc).
  }
  else {
    checkRange(source.size, nwaHeaderSize, blocks * 4);
    table = byteDataView(await source.read(nwaHeaderSize, blocks * 4, signal));
    let previous = nwaHeaderSize + blocks * 4 - 1;
    for (let i = 0; i < blocks; i++) {
      const offset = table.getUint32(i * 4, true);
      if (offset <= previous) throw new Error('Invalid Siglus NWA block offsets');
      previous = offset;
    }
    if (blocks) checkRange(source.size, previous, lastBytes);
  }

  return {
    channels, rate, frames,
    async read(frame: number, count: number, signal?: AbortSignal): Promise<Int16Array> {
      checkRange(frames, frame, count);
      signal?.throwIfAborted();
      if (!count) return new Int16Array();
      const first = frame * channels;
      const length = count * channels;
      if (!table) {
        const pcm = new Int16Array(length);
        const bytes = await source.read(nwaHeaderSize + first * sampleBytes, length * sampleBytes, signal);
        nwaPcm(bytes, sampleBytes, pcm);
        return pcm;
      }
      // Block prepare skips decoding for 8-bit streams and out-of-range
      // levels, leaving a zero-filled PCM buffer without touching the table.
      if (header.bits !== 16 || header.level > 5 || header.level < -1)
        return new Int16Array(length);
      const from = Math.floor(first / blockSamples);
      const to = Math.ceil((first + length) / blockSamples);
      const start = table.getUint32(from * 4, true);
      const end = to === blocks ? table.getUint32((to - 1) * 4, true) + lastBytes : table.getUint32(to * 4, true);
      const bytes = await source.read(start, end - start, signal);
      const pcm = new Int16Array(Math.min(samples, to * blockSamples) - from * blockSamples);
      const range = {first: from, last: to, sourceOffset: start, sourceEnd: start + bytes.length};
      nwaBlocks(bytes, table, range, header, pcm);
      const cursor = first - from * blockSamples;
      return pcm.subarray(cursor, cursor + length);
    },
  };
}
