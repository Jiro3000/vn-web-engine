import {byteDataView} from '../../core/binary.js';
import {siglusLzError, unpackSiglusLzWasm} from './lz-wasm.js';

export function xorCycle(bytes: Uint8Array, key: Uint8Array, start = 0): void {
  const keyLen = key.length;
  if (!keyLen) return;
  if (!Number.isSafeInteger(start)) throw new RangeError('Invalid Siglus XOR cycle start');
  if (keyLen === 1) {
    xorByteInPlace(bytes, key[0]!);
    return;
  }
  let k = start % keyLen;
  if (k < 0) k += keyLen;
  let i = 0;
  if (
    Number.isInteger(k) && k >= 0 && keyLen % 4 === 0 &&
    bytes.length >= keyLen * 4 && bytes.buffer !== key.buffer
  ) {
    const prefix = (4 - (bytes.byteOffset & 3)) & 3;
    for (; i < prefix; i++) {
      bytes[i] = bytes[i]! ^ key[k]!;
      if (++k === keyLen) k = 0;
    }
    const keyWords = new Uint32Array(keyLen / 4);
    const keyBytes = new Uint8Array(keyWords.buffer);
    keyBytes.set(key.subarray(k));
    keyBytes.set(key.subarray(0, k), keyLen - k);
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset + i, (bytes.length - i) >>> 2);
    let wordKey = 0;
    for (let word = 0; word < words.length; word++) {
      words[word] = words[word]! ^ keyWords[wordKey]!;
      if (++wordKey === keyWords.length) wordKey = 0;
    }
    i += words.length * 4;
    k = (k + wordKey * 4) % keyLen;
  }
  for (; i < bytes.length; i++) {
    bytes[i] = bytes[i]! ^ key[k]!;
    if (++k === keyLen) k = 0;
  }
}

/** Fast 32-bit wordwise in-place XOR with a single byte key. */
export function xorByteInPlace(bytes: Uint8Array, key: number): void {
  const k = key & 0xff;
  if (!k) return;
  const len = bytes.length;
  let i = 0;
  const align = (4 - (bytes.byteOffset & 3)) & 3;
  const prefix = Math.min(align, len);
  for (; i < prefix; i++) bytes[i] = bytes[i]! ^ k;
  const words = (len - i) >>> 2;
  if (words > 0) {
    const key32 = (k | (k << 8) | (k << 16) | (k << 24)) >>> 0;
    const view32 = new Uint32Array(bytes.buffer, bytes.byteOffset + i, words);
    for (let w = 0; w < words; w++) view32[w] = (view32[w]! ^ key32) >>> 0;
    i += words << 2;
  }
  for (; i < len; i++) bytes[i] = bytes[i]! ^ k;
}

/** G00 type 0 encodes runs in pixels, storing only BGR for literal pixels. */
export function unpackSiglusLz(bytes: Uint8Array, pixelMode = false): Uint8Array<ArrayBuffer> {
  if (bytes.length < 8) throw new Error('Invalid Siglus LZSS header');
  const view = byteDataView(bytes);
  const size = view.getUint32(4, true);
  const unit = pixelMode ? 4 : 1;
  // Neither decode leaf reads the packedSize dword: byte leaf 0x7338b0 and
  // pixel leaf 0x6f2400 both read only orgSize at [ecx+4] (0x6f240a).
  if (size > 128 * 1024 * 1024 || size % unit) throw new Error('Invalid Siglus LZSS header');
  // Every token consumes at least one body byte (byte mode) or two (pixel
  // mode) and emits at most 17 or 64 bytes respectively. Reject impossible
  // output sizes before allocating for a truncated stream.
  if (size > (pixelMode ? 32 : 17) * (bytes.length - 8))
    throw new Error(
      siglusLzError(bytes.subarray(8), size, pixelMode) || 'Truncated Siglus LZSS stream',
    );
  const accelerated = unpackSiglusLzWasm(bytes.subarray(8), size, pixelMode);
  if (accelerated) return accelerated;
  const output = new Uint8Array(size);
  let input = 8;
  let dest = 0;
  if (pixelMode) {
    const limit = bytes.length;
    while (dest < size) {
      if (input >= limit) throw new Error('Truncated Siglus LZSS stream');
      const flags = bytes[input++]!;
      for (let bit = 1; bit < 256 && dest < size; bit <<= 1) {
        if (flags & bit) {
          if (input + 3 > limit) throw new Error('Truncated Siglus LZSS literal');
          output[dest] = bytes[input]!;
          output[dest + 1] = bytes[input + 1]!;
          output[dest + 2] = bytes[input + 2]!;
          output[dest + 3] = 255;
          input += 3;
          dest += 4;
        } else {
          if (input + 2 > limit) throw new Error('Truncated Siglus LZSS reference');
          const word = bytes[input]! | (bytes[input + 1]! << 8);
          input += 2;
          const distance = (word >>> 4) << 2;
          let count = ((word & 15) + 1) << 2;
          if (dest + count > size) count = size - dest;
          if (distance > dest) throw new Error('Invalid Siglus LZSS reference');
          // Distance 0: rep movsd onto itself in leaf 0x6f2400 (0x6f2467) —
          // bytes unchanged (zero-fill), dst advances by count.
          if (distance === 0) {
            dest += count;
            continue;
          }
          const src = dest - distance;
          if (distance >= count) {
            output.copyWithin(dest, src, src + count);
            dest += count;
          } else {
            const end = dest + count;
            for (; dest < end; dest++) output[dest] = output[dest - distance]!;
          }
        }
      }
    }
  } else {
    const limit = bytes.length;
    while (dest < size) {
      if (input >= limit) throw new Error('Truncated Siglus LZSS stream');
      const flags = bytes[input++]!;
      for (let bit = 1; bit < 256 && dest < size; bit <<= 1) {
        if (flags & bit) {
          if (input >= limit) throw new Error('Truncated Siglus LZSS literal');
          output[dest++] = bytes[input++]!;
        } else {
          if (input + 2 > limit) throw new Error('Truncated Siglus LZSS reference');
          const word = bytes[input]! | (bytes[input + 1]! << 8);
          input += 2;
          const distance = word >>> 4;
          let count = (word & 15) + 2;
          if (dest + count > size) count = size - dest;
          if (distance > dest) throw new Error('Invalid Siglus LZSS reference');
          // Distance 0 is a self-copy in the native leaf (rep movsb from
          // dst onto itself): bytes stay as-is (zero-fill), dst advances.
          if (distance === 0) {
            dest += count;
            continue;
          }
          const src = dest - distance;
          if (distance >= count) {
            output.copyWithin(dest, src, src + count);
            dest += count;
          } else if (distance === 1) {
            output.fill(output[src]!, dest, dest + count);
            dest += count;
          } else {
            const end = dest + count;
            for (; dest < end; dest++) output[dest] = output[dest - distance]!;
          }
        }
      }
    }
  }
  return output;
}
