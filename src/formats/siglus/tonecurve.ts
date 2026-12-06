import {byteDataView} from '../../core/binary.js';

const curveCount = 256;
const colorBytes = 256;
const recordHeader = 0x40;
const plainSize = recordHeader + 3 * colorBytes;

export interface SiglusToneCurve {
  readonly channels: readonly [Uint8Array, Uint8Array, Uint8Array];
  readonly monochrome: number;
}

/** Indexed RGB tables consumed by Siglus 1.1.102.1 at 0x67a030. */
export function readSiglusToneCurves(bytes: Uint8Array): Map<number, SiglusToneCurve> {
  const curves = new Map<number, SiglusToneCurve>();
  // Native loader 0x6b30f0: buffers shorter than the count dword heap-read
  // (UB) — keep a safe empty result. Signed count guard at 0x6b319e: count
  // > 256 logs severity 2 (string 0xa79d64 via 0x68f530) and returns with
  // no curves initialized (init leaf 0x6b33a0 is on the proceed path only).
  if (bytes.length < 8) return curves;
  const view = byteDataView(bytes);
  if (view.getInt32(4, true) > curveCount) return curves;
  for (let index = 0; index < curveCount; index++) {
    const offsetPos = 8 + index * 4;
    const offset = offsetPos + 4 <= bytes.length ? view.getUint32(offsetPos, true) : 0;
    if (!offset) continue;
    // The native slot loop (0x6b3246) has no offset lower bound and no
    // table-end comparison — only the zero skip at 0x6b3253. Keep a safe
    // in-buffer bound where native would heap-read past the buffer.
    if (offset + 4 > bytes.length) continue;
    const mode = view.getUint32(offset, true);
    // disc-134: ginharu 1.1.102.1 0x67a211..0x67a217 skips unrecognized modes.
    if (mode > 1) continue;
    // disc-137: ginharu 1.1.102.1 0x67a1c6..0x67a29d reads the mode's fixed fields.
    if (offset + plainSize + mode * 4 > bytes.length) continue;
    const first = offset + recordHeader;
    const adjustment = mode === 1 ? view.getInt32(offset + plainSize, true) : 0;
    // 0x5c50ab clamps the signed adjustment and quantizes the grayscale mix.
    const percent = 100 + Math.max(-100, Math.min(0, adjustment));
    curves.set(index, {
      channels: [
        bytes.slice(first, first + colorBytes),
        bytes.slice(first + colorBytes, first + 2 * colorBytes),
        bytes.slice(first + 2 * colorBytes, first + 3 * colorBytes),
      ],
      monochrome: (255 - Math.trunc(percent * 255 / 100)) / 255,
    });
  }
  return curves;
}
