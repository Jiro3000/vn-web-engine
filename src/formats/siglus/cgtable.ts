import {byteDataView} from '../../core/binary.js';
import {decodeCp932} from '../../text/cp932.js';
import {unpackSiglusLz, xorCycle} from './compression.js';
import {cgmXor} from './tables.js';

export interface SiglusCgTableEntry {
  name: string;
  flagNo: number;
  codes: number[];
}

export interface SiglusCgTable {
  version: 1 | 2;
  entries: SiglusCgTableEntry[];
  /** Lowercased CG name -> flag number. */
  byName: Map<string, number>;
}

const asciiDecoder = new TextDecoder('latin1');

/**
 * Parses a VisualArt's SiglusEngine / RealLive `.cgm` CG table (`CGTABLE` or `CGTABLE2`).
 *
 * Native `SiglusEngine.exe` (`0x516be0`) unconditionally decrypts (`cgmXor`) and LZSS-unpacks
 * payloads at `bytes + 32` regardless of `header[20..23]` (for example `Angel Beats! -1st beat-`
 * has `header[20..23] === 0` on an XOR+LZSS `CGTABLE2`), while raw synthetic tables set `0` with
 * `bytes.length === 32 + count * stride`.
 *
 * Header (32 bytes):
 *   0..15  ASCII magic ("CGTABLE\0..." or "CGTABLE2\0...")
 *   16..19 int32 LE entry count
 *   20..23 int32 LE flag / version word (`1` or `0`)
 *   24..31 reserved
 *
 * Unpacked record layout (verified 1.1.141.3 0x689e70 / 0x68a008..0x68a215):
 *   CGTABLE  (v1): 36 bytes = name[32] + int32 flagNo
 *   CGTABLE2 (v2): 60 bytes = name[32] + int32 flagNo + int32 codes[5] + int32 codeExistCnt
 */
/**
 * Packed-form detection for the header[20..23] === 0 Angel Beats form. The
 * native loader (1.1.141.3 0x689b30 -> 0x6c7f30 -> unpack leaf 0x6c73b0) never
 * compares the LZ orgSize against count*stride — neither stage receives the
 * entry count — and the parser (0x689e70) reads count records of stride
 * 0x3c/36 from the unpacked buffer, ignoring any trailing padding. So the
 * orgSize only needs to cover the records (>=), not equal count*stride.
 */
function hasXorPackedLzHeader(bytes: Uint8Array, expectedOrgSize: number): boolean {
  if (bytes.length < 40) return false;
  const packSize =
    ((bytes[32]! ^ cgmXor[0]!) |
      ((bytes[33]! ^ cgmXor[1]!) << 8) |
      ((bytes[34]! ^ cgmXor[2]!) << 16) |
      ((bytes[35]! ^ cgmXor[3]!) << 24)) >>>
    0;
  const orgSize =
    ((bytes[36]! ^ cgmXor[4]!) |
      ((bytes[37]! ^ cgmXor[5]!) << 8) |
      ((bytes[38]! ^ cgmXor[6]!) << 16) |
      ((bytes[39]! ^ cgmXor[7]!) << 24)) >>>
    0;
  return packSize === bytes.length - 32 && orgSize >= expectedOrgSize;
}

export function parseCgTable(bytes: Uint8Array): SiglusCgTable {
  if (bytes.length < 32) throw new Error('Truncated Siglus CGTABLE header');
  let magicEnd = 0;
  while (magicEnd < 16 && bytes[magicEnd] !== 0) magicEnd++;
  const magic = asciiDecoder.decode(bytes.subarray(0, magicEnd));
  let version: 1 | 2;
  let stride: number;
  if (magic === 'CGTABLE2') {
    version = 2;
    stride = 60;
  } else if (magic === 'CGTABLE') {
    version = 1;
    stride = 36;
  } else {
    throw new Error(`Unsupported Siglus CGTABLE magic: ${JSON.stringify(magic)}`);
  }

  const header = byteDataView(bytes);
  const rawCount = header.getInt32(16, true);
  const packedFlag = header.getInt32(20, true);
  // Native 1.1.141.3 0x689ff7 / 0x68a352: signed count <= 0 skips the entry loop cleanly.
  if (rawCount > 1_000_000) throw new Error(`Invalid Siglus CGTABLE count: ${rawCount}`);
  const count = rawCount > 0 ? rawCount : 0;

  let data: Uint8Array;
  if (count === 0) {
    return {version, entries: [], byName: new Map()};
  }
  if (packedFlag === 1 || hasXorPackedLzHeader(bytes, count * stride)) {
    const payload = bytes.slice(32);
    xorCycle(payload, cgmXor);
    data = unpackSiglusLz(payload);
  } else {
    data = bytes.subarray(32);
  }

  if (data.length < count * stride) {
    throw new Error(
      `Truncated Siglus CGTABLE payload: expected ${count * stride} bytes, got ${data.length}`,
    );
  }

  const view = byteDataView(data);
  const entries: SiglusCgTableEntry[] = [];
  const byName = new Map<string, number>();

  for (let i = 0; i < count; i++) {
    const off = i * stride;
    let end = off;
    while (end < off + 32 && data[end] !== 0) end++;
    const name = decodeCp932(data.subarray(off, end));
    const flagNo = view.getInt32(off + 32, true);
    const codes: number[] = [];
    if (version === 2) {
      // Native 1.1.141.3 0x68a008..0x68a215 (esi = record + 0x38):
      // codes[0..4] sit at record+36..52 ([esi-0x14..-0x04]) and codeExistCnt at record+56 ([esi]).
      const codeExistCnt = Math.min(5, Math.max(0, view.getInt32(off + 56, true)));
      for (let c = 0; c < codeExistCnt; c++) {
        codes.push(view.getInt32(off + 36 + c * 4, true));
      }
    }
    entries.push({name, flagNo, codes});
    // Native 0x68a4d0 inserts only when the key is absent (lower_bound +
    // compare-negative/`js` at 0x68a6ca skips existing keys): first wins
    // (Pillar2 #339).
    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), flagNo);
  }

  return {version, entries, byName};
}
