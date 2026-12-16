import {instantiateEmbeddedWasm} from '../../core/wasm.js';
import {SIGLUS_LZ_WASM_BINARY} from './lz-wasm-binary.js';

interface Kernel extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  siglus_lz(input: number, length: number, output: number, size: number, pixelMode: number): number;
}

const minOutput = 64 * 1024;
const maxReusableBytes = 32 * 1024 * 1024;
const maxOutputBytes = 128 * 1024 * 1024;
const page = 65536;
const errors = [
  '',
  'Truncated Siglus LZSS stream',
  'Truncated Siglus LZSS literal',
  'Truncated Siglus LZSS reference',
  'Invalid Siglus LZSS reference',
];
let reusable: Kernel | null | undefined;

function create(): Kernel | null {
  return (instantiateEmbeddedWasm(SIGLUS_LZ_WASM_BINARY)?.exports as Kernel | undefined) ?? null;
}

/** Error the decoders would report for a payload that cannot fill an oversized output. */
export function siglusLzError(payload: Uint8Array, size: number, pixelMode: boolean): string {
  let input = 0;
  let dest = 0;
  const limit = payload.length;
  while (dest < size) {
    if (input >= limit) return errors[1]!;
    const flags = payload[input++]!;
    for (let bit = 1; bit < 256 && dest < size; bit <<= 1) {
      if (flags & bit) {
        if (pixelMode) {
          if (input + 3 > limit) return errors[2]!;
          input += 3;
          dest += 4;
        } else {
          if (input >= limit) return errors[2]!;
          input += 1;
          dest += 1;
        }
      } else {
        if (input + 2 > limit) return errors[3]!;
        const word = payload[input]! | (payload[input + 1]! << 8);
        input += 2;
        const distance = pixelMode ? (word >>> 4) << 2 : word >>> 4;
        let count = pixelMode ? ((word & 15) + 1) << 2 : (word & 15) + 2;
        if (dest + count > size) count = size - dest;
        if (distance > dest) return errors[4]!;
        dest += count;
      }
    }
  }
  return '';
}

/** Uses reusable scratch space for ordinary resources and an ephemeral instance for large atlases. */
export function unpackSiglusLzWasm(
  payload: Uint8Array,
  size: number,
  pixelMode: boolean,
): Uint8Array<ArrayBuffer> | undefined {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > maxOutputBytes ||
    (pixelMode && size % 4 !== 0)
  )
    throw new Error('Invalid Siglus LZSS header');
  if (size < minOutput) return;
  if (size > (pixelMode ? 32 : 17) * payload.length)
    throw new Error(siglusLzError(payload, size, pixelMode) || errors[1]);
  const kernel =
    payload.length + size <= maxReusableBytes
      ? reusable === undefined
        ? (reusable = create())
        : reusable
      : create();
  if (!kernel) return;
  const input = Number(kernel.__heap_base.value);
  const output = input + payload.length;
  const end = output + size;
  const memory = kernel.memory;
  if (end > memory.buffer.byteLength) {
    try {
      memory.grow(Math.ceil((end - memory.buffer.byteLength) / page));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return;
    }
  }
  const buffer = new Uint8Array(memory.buffer);
  buffer.set(payload, input);
  // Native helpers resize the output vector zero-filled (0x5a4cb0); the
  // reusable scratch must be cleared so distance-0 self-copies (which leave
  // dst bytes untouched) read zeros, not stale bytes from a prior decode.
  buffer.fill(0, output, end);
  const status = kernel.siglus_lz(input, payload.length, output, size, Number(pixelMode));
  if (status) throw new Error(errors[status] ?? 'Invalid Siglus LZSS stream');
  return buffer.slice(output, end);
}
