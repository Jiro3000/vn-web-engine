import {siglusTruncateInt32} from './math.js';
import {bgraLuminanceMask} from '../../graphics/bgra-effects-wasm.js';
import {createFanWipeRaster} from './wipe-wasm.js';

type Point = readonly [number, number];

export interface FanWipe {
  softness: number;
  quadrant: number;
  reverse: boolean;
}

export interface CustomMaskWipe {
  softness: number;
  width: number;
  height: number;
  values: Uint8Array;
  /** Native wipe handler that produced this raster (command-router metadata). */
  readonly nativeType?: number;
  /** Native option[] slots carried alongside the cached raster. */
  readonly nativeOptions?: readonly number[];
  /** Device level the raster was generated for (1 = low-device fallback, 2 = high-level). */
  readonly nativeDeviceLevel?: number;
}

/** anemoi 1.1.141.3 0x630f6c..0x630ff4 computes signed 16.16 progress (disc-126). */
export function wipeProgress16(elapsed: number, duration: number, speedMode: number): number {
  if (duration <= 0) return 65536;
  const time = Math.trunc(elapsed);
  const truncate = (value: number): number => {
    const integer = Math.trunc(value);
    return integer >= -0x80000000 && integer <= 0x7fffffff ? integer | 0 : -0x80000000;
  };
  if (speedMode === 0) return truncate((time * 65536) / duration);
  if (speedMode === 1) return truncate((time * time * 65536) / duration / duration);
  if (speedMode === 2) {
    const remaining = time - duration;
    return (65536 - truncate((remaining * remaining * 65536) / duration / duration)) | 0;
  }
  return 0;
}

// Native 0x61c210 / 0x61c64c softness band widths for option[0] in 0..8.
export const wipeSoftnessTable = [
  0, 0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.9921875, 1,
] as const;

export function wipeSoftness(option: number): number {
  if (!Number.isFinite(option) || option <= 0) return 0;
  if (option >= wipeSoftnessTable.length) return 1;
  return wipeSoftnessTable[Math.trunc(option)]!;
}

// Anemoi 1.1.141.3 softness transfer 0x629540 / jump table 0x6299a0 loads
// the same f32 band widths from 0xa86b94..0xa86be0 (option 0 is 0.0 at
// 0x62959f); progress is scaled by f32 1/65536 at 0xa86b0c (mulss at
// 0x629587). Legacy IDs 0x61c210 / 0x61c64c remain as aliases in
// SIGLUS_WIPE_VA.
export const WIPE_SOFTNESS_TABLE_VA = 0xa86b94;
export const WIPE_SOFTNESS_TRANSFER_VA = 0x629540;
export const WIPE_SOFTNESS_JUMP_TABLE_VA = 0x6299a0;
export const WIPE_PROGRESS_SCALE_VA = 0xa86b0c;

/** Extracts an 8-bit mask array from a G00 BGRA frame for type-900 mask_wipe (0x61bf60). */
export function g00MaskValues(
  bgra: Uint8Array,
  width: number,
  height: number,
  reverse = false,
): Uint8Array {
  const values = new Uint8Array(width * height);
  if (bgraLuminanceMask(bgra, values, reverse)) return values;
  for (let i = 0; i < values.length; i++) {
    const b = bgra[i * 4]!;
    const g = bgra[i * 4 + 1]!;
    const r = bgra[i * 4 + 2]!;
    const lum = Math.trunc((r * 299 + g * 587 + b * 114) / 1000);
    values[i] = reverse ? 255 - lum : lum;
  }
  return values;
}

/**
 * Native 0x5f9fa0..0x5fa04a C_elm_pcm_event::frame mode-2 (start_random) weighted picker:
 * weights previous index at 1x probability and all other entries at 2x probability.
 */
export function selectPcmEventIndex(
  probabilities: readonly number[],
  previousIndex: number,
  randomUnit: () => number = Math.random,
): number {
  let total = 0;
  for (let i = 0; i < probabilities.length; i++) {
    const p = Math.max(0, probabilities[i]!);
    total += i === previousIndex ? p : p * 2;
  }
  if (total <= 0) return probabilities.length ? 0 : -1;
  let pick = Math.floor(randomUnit() * total);
  for (let i = 0; i < probabilities.length; i++) {
    const p = Math.max(0, probabilities[i]!);
    const w = i === previousIndex ? p : p * 2;
    if (pick < w) return i;
    pick -= w;
  }
  return probabilities.length - 1;
}

/**
 * Procedural mask generator for all verified SSR wipe types (0x61aaa0..0x64ce00,
 * plus 200/214/220 non-mask wipe families approximated via directional/shutter/wave masks).
 * Returns undefined for standard crossfade (type 0) or instant single-pass (type 1).
 */
// Patterned-dissolve tables for wipe types 20/21/22 (leaves 0x6506f0 /
// 0x650830 / 0x650970 build these 128-byte tables; selector opt3 picks a
// 16-byte row, valid 0..7 else row 0).
const WIPE_PATTERN_TABLES: Record<number, readonly (readonly number[])[]> = {
  20: [
    [255, 238, 221, 204, 68, 51, 34, 187, 85, 0, 17, 170, 102, 119, 136, 153],
    [102, 85, 68, 255, 119, 0, 51, 238, 136, 17, 34, 221, 153, 170, 187, 204],
    [153, 136, 119, 102, 170, 17, 0, 85, 187, 34, 51, 68, 204, 221, 238, 255],
    [204, 187, 170, 153, 221, 34, 17, 136, 238, 51, 0, 119, 255, 68, 85, 102],
    [204, 221, 238, 255, 187, 34, 51, 68, 170, 17, 0, 85, 153, 136, 119, 102],
    [255, 68, 85, 102, 238, 51, 0, 119, 221, 34, 17, 136, 204, 187, 170, 153],
    [102, 119, 136, 153, 85, 0, 17, 170, 68, 51, 34, 187, 255, 238, 221, 204],
    [153, 170, 187, 204, 136, 17, 34, 221, 119, 0, 51, 238, 102, 85, 68, 255],
  ],
  21: [
    [255, 238, 221, 204, 187, 170, 153, 136, 119, 102, 85, 68, 51, 34, 17, 0],
    [204, 221, 238, 255, 136, 153, 170, 187, 68, 85, 102, 119, 0, 17, 34, 51],
    [51, 34, 17, 0, 119, 102, 85, 68, 187, 170, 153, 136, 255, 238, 221, 204],
    [0, 17, 34, 51, 68, 85, 102, 119, 136, 153, 170, 187, 204, 221, 238, 255],
    [255, 187, 119, 51, 238, 170, 102, 34, 221, 153, 85, 17, 204, 136, 68, 0],
    [204, 136, 68, 0, 221, 153, 85, 17, 238, 170, 102, 34, 255, 187, 119, 51],
    [51, 119, 187, 255, 34, 102, 170, 238, 17, 85, 153, 221, 0, 68, 136, 204],
    [0, 68, 136, 204, 17, 85, 153, 221, 34, 102, 170, 238, 51, 119, 187, 255],
  ],
  22: [
    [255, 238, 221, 204, 136, 153, 170, 187, 119, 102, 85, 68, 0, 17, 34, 51],
    [204, 221, 238, 255, 187, 170, 153, 136, 68, 85, 102, 119, 51, 34, 17, 0],
    [0, 17, 34, 51, 119, 102, 85, 68, 136, 153, 170, 187, 255, 238, 221, 204],
    [51, 34, 17, 0, 68, 85, 102, 119, 187, 170, 153, 136, 204, 221, 238, 255],
    [255, 136, 119, 0, 238, 153, 102, 17, 221, 170, 85, 34, 204, 187, 68, 51],
    [204, 187, 68, 51, 221, 170, 85, 34, 238, 153, 102, 17, 255, 136, 119, 0],
    [0, 119, 136, 255, 17, 102, 153, 238, 34, 85, 170, 221, 51, 68, 187, 204],
    [51, 68, 187, 204, 34, 85, 170, 221, 17, 102, 153, 238, 0, 119, 136, 255],
  ],
};

// 8x8 patterned-dissolve tables for wipe types 30/31/32 (static .rdata
// tables copied by leaves 0x650c50/0x650cc0/0x650d30; selector opt3 picks a
// 64-byte row, valid 0..7 else row 0; tiler 0x650ab0 clamps tiles [1,64]).
const WIPE_PATTERN_TABLES_8X8: Record<number, readonly (readonly number[])[]> = {
  30: [
    [
      255, 251, 247, 243, 239, 235, 231, 227, 146, 142, 138, 134, 130, 126, 121, 223, 150, 65, 61,
      56, 52, 48, 117, 219, 154, 69, 16, 12, 8, 44, 113, 215, 158, 73, 20, 0, 4, 40, 109, 211, 162,
      77, 24, 28, 32, 36, 105, 207, 166, 81, 85, 89, 93, 97, 101, 203, 170, 174, 178, 182, 186, 191,
      195, 199,
    ],
    [
      170, 166, 162, 158, 154, 150, 146, 255, 174, 81, 77, 73, 69, 65, 142, 251, 178, 85, 24, 20,
      16, 61, 138, 247, 182, 89, 28, 0, 12, 56, 134, 243, 186, 93, 32, 4, 8, 52, 130, 239, 191, 97,
      36, 40, 44, 48, 126, 235, 195, 101, 105, 109, 113, 117, 121, 231, 199, 203, 207, 211, 215,
      219, 223, 227,
    ],
    [
      199, 195, 191, 186, 182, 178, 174, 170, 203, 101, 97, 93, 89, 85, 81, 166, 207, 105, 36, 32,
      28, 24, 77, 162, 211, 109, 40, 4, 0, 20, 73, 158, 215, 113, 44, 8, 12, 16, 69, 154, 219, 117,
      48, 52, 56, 61, 65, 150, 223, 121, 126, 130, 134, 138, 142, 146, 227, 231, 235, 239, 243, 247,
      251, 255,
    ],
    [
      227, 223, 219, 215, 211, 207, 203, 199, 231, 121, 117, 113, 109, 105, 101, 195, 235, 126, 48,
      44, 40, 36, 97, 191, 239, 130, 52, 8, 4, 32, 93, 186, 243, 134, 56, 12, 0, 28, 89, 182, 247,
      138, 61, 16, 20, 24, 85, 178, 251, 142, 65, 69, 73, 77, 81, 174, 255, 146, 150, 154, 158, 162,
      166, 170,
    ],
    [
      227, 231, 235, 239, 243, 247, 251, 255, 223, 121, 126, 130, 134, 138, 142, 146, 219, 117, 48,
      52, 56, 61, 65, 150, 215, 113, 44, 8, 12, 16, 69, 154, 211, 109, 40, 4, 0, 20, 73, 158, 207,
      105, 36, 32, 28, 24, 77, 162, 203, 101, 97, 93, 89, 85, 81, 166, 199, 195, 191, 186, 182, 178,
      174, 170,
    ],
    [
      255, 146, 150, 154, 158, 162, 166, 170, 251, 142, 65, 69, 73, 77, 81, 174, 247, 138, 61, 16,
      20, 24, 85, 178, 243, 134, 56, 12, 0, 28, 89, 182, 239, 130, 52, 8, 4, 32, 93, 186, 235, 126,
      48, 44, 40, 36, 97, 191, 231, 121, 117, 113, 109, 105, 101, 195, 227, 223, 219, 215, 211, 207,
      203, 199,
    ],
    [
      170, 174, 178, 182, 186, 191, 195, 199, 166, 81, 85, 89, 93, 97, 101, 203, 162, 77, 24, 28,
      32, 36, 105, 207, 158, 73, 20, 0, 4, 40, 109, 211, 154, 69, 16, 12, 8, 44, 113, 215, 150, 65,
      61, 56, 52, 48, 117, 219, 146, 142, 138, 134, 130, 126, 121, 223, 255, 251, 247, 243, 239,
      235, 231, 227,
    ],
    [
      199, 203, 207, 211, 215, 219, 223, 227, 195, 101, 105, 109, 113, 117, 121, 231, 191, 97, 36,
      40, 44, 48, 126, 235, 186, 93, 32, 4, 8, 52, 130, 239, 182, 89, 28, 0, 12, 56, 134, 243, 178,
      85, 24, 20, 16, 61, 138, 247, 174, 81, 77, 73, 69, 65, 142, 251, 170, 166, 162, 158, 154, 150,
      146, 255,
    ],
  ],
  31: [
    [
      255, 251, 247, 243, 239, 235, 231, 227, 223, 219, 215, 211, 207, 203, 199, 195, 191, 186, 182,
      178, 174, 170, 166, 162, 158, 154, 150, 146, 142, 138, 134, 130, 126, 121, 117, 113, 109, 105,
      101, 97, 93, 89, 85, 81, 77, 73, 69, 65, 61, 56, 52, 48, 44, 40, 36, 32, 28, 24, 20, 16, 12,
      8, 4, 0,
    ],
    [
      227, 231, 235, 239, 243, 247, 251, 255, 195, 199, 203, 207, 211, 215, 219, 223, 162, 166, 170,
      174, 178, 182, 186, 191, 130, 134, 138, 142, 146, 150, 154, 158, 97, 101, 105, 109, 113, 117,
      121, 126, 65, 69, 73, 77, 81, 85, 89, 93, 32, 36, 40, 44, 48, 52, 56, 61, 0, 4, 8, 12, 16, 20,
      24, 28,
    ],
    [
      28, 24, 20, 16, 12, 8, 4, 0, 61, 56, 52, 48, 44, 40, 36, 32, 93, 89, 85, 81, 77, 73, 69, 65,
      126, 121, 117, 113, 109, 105, 101, 97, 158, 154, 150, 146, 142, 138, 134, 130, 191, 186, 182,
      178, 174, 170, 166, 162, 223, 219, 215, 211, 207, 203, 199, 195, 255, 251, 247, 243, 239, 235,
      231, 227,
    ],
    [
      0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 61, 65, 69, 73, 77, 81, 85, 89, 93,
      97, 101, 105, 109, 113, 117, 121, 126, 130, 134, 138, 142, 146, 150, 154, 158, 162, 166, 170,
      174, 178, 182, 186, 191, 195, 199, 203, 207, 211, 215, 219, 223, 227, 231, 235, 239, 243, 247,
      251, 255,
    ],
    [
      255, 223, 191, 158, 126, 93, 61, 28, 251, 219, 186, 154, 121, 89, 56, 24, 247, 215, 182, 150,
      117, 85, 52, 20, 243, 211, 178, 146, 113, 81, 48, 16, 239, 207, 174, 142, 109, 77, 44, 12,
      235, 203, 170, 138, 105, 73, 40, 8, 231, 199, 166, 134, 101, 69, 36, 4, 227, 195, 162, 130,
      97, 65, 32, 0,
    ],
    [
      227, 195, 162, 130, 97, 65, 32, 0, 231, 199, 166, 134, 101, 69, 36, 4, 235, 203, 170, 138,
      105, 73, 40, 8, 239, 207, 174, 142, 109, 77, 44, 12, 243, 211, 178, 146, 113, 81, 48, 16, 247,
      215, 182, 150, 117, 85, 52, 20, 251, 219, 186, 154, 121, 89, 56, 24, 255, 223, 191, 158, 126,
      93, 61, 28,
    ],
    [
      28, 61, 93, 126, 158, 191, 223, 255, 24, 56, 89, 121, 154, 186, 219, 251, 20, 52, 85, 117,
      150, 182, 215, 247, 16, 48, 81, 113, 146, 178, 211, 243, 12, 44, 77, 109, 142, 174, 207, 239,
      8, 40, 73, 105, 138, 170, 203, 235, 4, 36, 69, 101, 134, 166, 199, 231, 0, 32, 65, 97, 130,
      162, 195, 227,
    ],
    [
      0, 32, 65, 97, 130, 162, 195, 227, 4, 36, 69, 101, 134, 166, 199, 231, 8, 40, 73, 105, 138,
      170, 203, 235, 12, 44, 77, 109, 142, 174, 207, 239, 16, 48, 81, 113, 146, 178, 211, 243, 20,
      52, 85, 117, 150, 182, 215, 247, 24, 56, 89, 121, 154, 186, 219, 251, 28, 61, 93, 126, 158,
      191, 223, 255,
    ],
  ],
  32: [
    [
      255, 251, 247, 243, 239, 235, 231, 227, 195, 199, 203, 207, 211, 215, 219, 223, 191, 186, 182,
      178, 174, 170, 166, 162, 130, 134, 138, 142, 146, 150, 154, 158, 126, 121, 117, 113, 109, 105,
      101, 97, 65, 69, 73, 77, 81, 85, 89, 93, 61, 56, 52, 48, 44, 40, 36, 32, 0, 4, 8, 12, 16, 20,
      24, 28,
    ],
    [
      227, 231, 235, 239, 243, 247, 251, 255, 223, 219, 215, 211, 207, 203, 199, 195, 162, 166, 170,
      174, 178, 182, 186, 191, 158, 154, 150, 146, 142, 138, 134, 130, 97, 101, 105, 109, 113, 117,
      121, 126, 93, 89, 85, 81, 77, 73, 69, 65, 32, 36, 40, 44, 48, 52, 56, 61, 28, 24, 20, 16, 12,
      8, 4, 0,
    ],
    [
      0, 4, 8, 12, 16, 20, 24, 28, 61, 56, 52, 48, 44, 40, 36, 32, 65, 69, 73, 77, 81, 85, 89, 93,
      126, 121, 117, 113, 109, 105, 101, 97, 130, 134, 138, 142, 146, 150, 154, 158, 191, 186, 182,
      178, 174, 170, 166, 162, 195, 199, 203, 207, 211, 215, 219, 223, 255, 251, 247, 243, 239, 235,
      231, 227,
    ],
    [
      28, 24, 20, 16, 12, 8, 4, 0, 32, 36, 40, 44, 48, 52, 56, 61, 93, 89, 85, 81, 77, 73, 69, 65,
      97, 101, 105, 109, 113, 117, 121, 126, 158, 154, 150, 146, 142, 138, 134, 130, 162, 166, 170,
      174, 178, 182, 186, 191, 223, 219, 215, 211, 207, 203, 199, 195, 227, 231, 235, 239, 243, 247,
      251, 255,
    ],
    [
      255, 195, 191, 130, 126, 65, 61, 0, 251, 199, 186, 134, 121, 69, 56, 4, 247, 203, 182, 138,
      117, 73, 52, 8, 243, 207, 178, 142, 113, 77, 48, 12, 239, 211, 174, 146, 109, 81, 44, 16, 235,
      215, 170, 150, 105, 85, 40, 20, 231, 219, 166, 154, 101, 89, 36, 24, 227, 223, 162, 158, 97,
      93, 32, 28,
    ],
    [
      227, 223, 162, 158, 97, 93, 32, 28, 231, 219, 166, 154, 101, 89, 36, 24, 235, 215, 170, 150,
      105, 85, 40, 20, 239, 211, 174, 146, 109, 81, 44, 16, 243, 207, 178, 142, 113, 77, 48, 12,
      247, 203, 182, 138, 117, 73, 52, 8, 251, 199, 186, 134, 121, 69, 56, 4, 255, 195, 191, 130,
      126, 65, 61, 0,
    ],
    [
      0, 61, 65, 126, 130, 191, 195, 255, 4, 56, 69, 121, 134, 186, 199, 251, 8, 52, 73, 117, 138,
      182, 203, 247, 12, 48, 77, 113, 142, 178, 207, 243, 16, 44, 81, 109, 146, 174, 211, 239, 20,
      40, 85, 105, 150, 170, 215, 235, 24, 36, 89, 101, 154, 166, 219, 231, 28, 32, 93, 97, 158,
      162, 223, 227,
    ],
    [
      28, 32, 93, 97, 158, 162, 223, 227, 24, 36, 89, 101, 154, 166, 219, 231, 20, 40, 85, 105, 150,
      170, 215, 235, 16, 44, 81, 109, 146, 174, 211, 239, 12, 48, 77, 113, 142, 178, 207, 243, 8,
      52, 73, 117, 138, 182, 203, 247, 4, 56, 69, 121, 134, 186, 199, 251, 0, 61, 65, 126, 130, 191,
      195, 255,
    ],
  ],
};

// Sector fill (leaf 0x6517c0): sweeps t=levelA..levelB, painting disjoint
// wedges (origin, prev_end, new_end) with byte 255-t (reverse byte inverts
// via the span-leaf cmove at 0x65915b). Endpoints rotate (dx,dy) in f64
// (deg * 3.1415 / 180), +0.5 bias, cvttsd2si trunc. Per-pixel wedge lookup
// by angle estimate + inclusive triangle adjustment (native spans are
// inclusive: rep stosd count=right-left+1 at 0x659248).
function fanWedgeFill(
  values: Uint8Array,
  width: number,
  height: number,
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  angleAdeg: number,
  angleBdeg: number,
  levelA: number,
  levelB: number,
  reverse: boolean,
): void {
  if ((dx === 0 && dy === 0) || levelB <= levelA) return;
  const toRad = (deg: number) => (deg * 3.1415) / 180;
  const aA = toRad(angleAdeg);
  const aB = toRad(angleBdeg);
  const span = levelB - levelA;
  const endpoint = (t: number): readonly [number, number] => {
    const rad = aA + ((t - levelA) * (aB - aA)) / span;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    return [Math.trunc(cos * dx - sin * dy + 0.5) + ox, Math.trunc(sin * dx + cos * dy + 0.5) + oy];
  };
  const wedges: {t: number; a: readonly [number, number]; b: readonly [number, number]}[] = [];
  let prev = endpoint(levelA);
  for (let t = levelA + 1; t <= levelB; t++) {
    const curr = endpoint(t);
    // Native 0x651a60..0x651a67 skips degenerate steps where endpoint didn't move.
    if (curr[0] === prev[0] && curr[1] === prev[1]) continue;
    wedges.push({t, a: prev, b: curr});
    prev = curr;
  }
  if (!wedges.length) return;
  const inTri = (
    px: number,
    py: number,
    a: readonly [number, number],
    b: readonly [number, number],
  ): boolean => {
    const c1 = (a[0] - ox) * (py - oy) - (a[1] - oy) * (px - ox);
    const c2 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    const c3 = (ox - b[0]) * (py - b[1]) - (oy - b[1]) * (px - b[0]);
    return (c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0);
  };
  const sweep = aB - aA;
  if (sweep === 0) return;
  const nWedges = wedges.length;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const vx = x - ox;
      const vy = y - oy;
      if (vx === 0 && vy === 0) {
        values[y * width + x] = reverse ? levelB : 255 - levelB;
        continue;
      }
      const rel = Math.atan2(dx * vy - dy * vx, dx * vx + dy * vy);
      const frac = (rel - aA) / sweep;
      if (frac < -0.02 || frac > 1.02) continue;
      const est = Math.max(0, Math.min(nWedges - 1, Math.floor(frac * nWedges)));
      let foundT = -1;
      for (let d = 0; d <= 6; d++) {
        const hi = est + d;
        if (hi < nWedges && inTri(x, y, wedges[hi]!.a, wedges[hi]!.b)) {
          foundT = wedges[hi]!.t;
          break;
        }
        if (d > 0) {
          const lo = est - d;
          if (lo >= 0 && inTri(x, y, wedges[lo]!.a, wedges[lo]!.b)) {
            foundT = wedges[lo]!.t;
            break;
          }
        }
      }
      if (foundT < 0) continue;
      values[y * width + x] = reverse ? foundT : 255 - foundT;
    }
  }
}

// Angle-search leaf 0x652040: steps 0..90 (angle = step * 1.57075 / 90 in
// f64), endpoint via the same rotation; out1 = last outside step before the
// first inside endpoint (deg), out2 = first outside step after entry.
// Defaults (never inside) are (0, 90).
function fanAngleLeaf(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  width: number,
  height: number,
): readonly [number, number] {
  let out1 = 0;
  let out2 = 90;
  let found = false;
  for (let step = 0; step <= 90; step++) {
    const rad = (step * 1.57075) / 90;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    const ex = Math.trunc(cos * dx - sin * dy + 0.5) + ox;
    const ey = Math.trunc(sin * dx + cos * dy + 0.5) + oy;
    const inside = ex >= 0 && ex <= width - 1 && ey >= 0 && ey <= height - 1;
    if (!found && inside) {
      out1 = Math.max(0, step - 1);
      found = true;
    } else if (found && !inside) {
      out2 = step;
      break;
    }
  }
  return [out1, out2];
}

function fan61Values(
  values: Uint8Array,
  width: number,
  height: number,
  hiFirst: boolean,
  reverse: boolean,
): void {
  if (width <= 0 || height <= 0) return;
  const cx61 = width >> 1;
  const cy61 = height >> 1;
  const m61 = Math.max(cx61, cy61) + 64;
  const prod61 = Math.imul(m61, m61);
  const R61 = siglusTruncateInt32(Math.sqrt((prod61 + prod61) | 0));
  const quads61: readonly {ox: number; oy: number; dx: number; dy: number}[] = [
    {ox: cx61 - 1, oy: cy61 - 1, dx: -R61, dy: 0},
    {ox: cx61, oy: cy61 - 1, dx: 0, dy: -R61},
    {ox: cx61, oy: cy61, dx: R61, dy: 0},
    {ox: cx61 - 1, oy: cy61, dx: 0, dy: R61},
  ];
  quads61.forEach((q, i) => {
    const hi = hiFirst ? i % 2 === 0 : i % 2 === 1;
    fanWedgeFill(
      values,
      width,
      height,
      q.ox,
      q.oy,
      q.dx,
      q.dy,
      0,
      90,
      hi ? 128 : 0,
      hi ? 255 : 127,
      reverse,
    );
  });
}

function fanAValues(
  values: Uint8Array,
  width: number,
  height: number,
  quadRaw: number,
  reverse: boolean,
  literal: number,
): void {
  const quad = quadRaw >= 0 && quadRaw < 4 ? quadRaw : 0;
  const s = literal ? Math.min(width, height) : 0;
  const r = Math.trunc(Math.sqrt(2 * (s + 64 + Math.min(width, height)) ** 2));
  let ox = 0;
  let oy = 0;
  let dx = 0;
  let dy = 0;
  switch (quad) {
    case 0:
      ox = -s;
      oy = -s;
      dx = r;
      dy = 0;
      break;
    case 1:
      ox = s + width - 1;
      oy = -s;
      dx = 0;
      dy = r;
      break;
    case 2:
      ox = -s;
      oy = s + height - 1;
      dx = 0;
      dy = -r;
      break;
    default:
      ox = s + width - 1;
      oy = s + height - 1;
      dx = -r;
      dy = 0;
      break;
  }
  const [angleA, angleB] = literal
    ? fanAngleLeaf(ox, oy, dx, dy, width, height)
    : ([0, 90] as const);
  fanWedgeFill(values, width, height, ox, oy, dx, dy, angleA, angleB, 0, 255, reverse);
}

function fanBValues(
  values: Uint8Array,
  width: number,
  height: number,
  quadRaw: number,
  reverse: boolean,
  lit1: number,
  lit2: number,
): void {
  const quad = quadRaw >= 0 && quadRaw < 4 ? quadRaw : 0;
  const radius = (a: number, b: number) => Math.trunc(Math.sqrt(2 * (Math.max(a, b) + 64) ** 2));
  interface FanVec {
    ox: number;
    oy: number;
    dx: number;
    dy: number;
  }
  let f1: FanVec;
  let f2: FanVec;
  switch (quad) {
    case 0: {
      const si = lit1 ? height : 0;
      const r = radius(width >> 1, si + height);
      f1 = {ox: width >> 1, oy: -si, dx: r, dy: 0};
      f2 = {ox: (width >> 1) - 1, oy: -si, dx: 0, dy: r};
      break;
    }
    case 1: {
      const hh = lit1 ? 2 * height : height;
      const r = radius(width >> 1, hh);
      f1 = {ox: (width >> 1) - 1, oy: hh - 1, dx: -r, dy: 0};
      f2 = {ox: width >> 1, oy: hh - 1, dx: 0, dy: -r};
      break;
    }
    case 2: {
      const eax0 = lit1 ? width : 0;
      const r = radius(eax0 + width, height >> 1);
      f1 = {ox: -eax0, oy: (height >> 1) - 1, dx: 0, dy: -r};
      f2 = {ox: -eax0, oy: (height >> 1) - 1, dx: r, dy: 1};
      break;
    }
    default: {
      const ww = lit1 ? 2 * width : width;
      const r = radius(ww, height >> 1);
      f1 = {ox: ww - 1, oy: height >> 1, dx: 0, dy: r};
      f2 = {ox: ww - 1, oy: height >> 1, dx: -r, dy: -1};
      break;
    }
  }
  const angles = (f: FanVec): readonly [number, number] =>
    lit1 ? fanAngleLeaf(f.ox, f.oy, f.dx, f.dy, width, height) : [0, 90];
  const [a1, b1] = angles(f1);
  const [a2, b2] = angles(f2);
  if (!lit2) {
    fanWedgeFill(values, width, height, f1.ox, f1.oy, f1.dx, f1.dy, a1, b1, 0, 127, reverse);
    fanWedgeFill(values, width, height, f2.ox, f2.oy, f2.dx, f2.dy, a2, b2, 128, 255, reverse);
  } else {
    fanWedgeFill(values, width, height, f1.ox, f1.oy, f1.dx, f1.dy, a1, b1, 0, 255, reverse);
    fanWedgeFill(values, width, height, f2.ox, f2.oy, f2.dx, f2.dy, a2, b2, 0, 255, !reverse);
  }
}

// Builder 0x653720 strip value (pre-reverse sum): outer/inner truncating
// idiv terms, reps = ceil(len/block); single-block outer term is 127.
function gradientStripSum(pos: number, len: number, block: number): number {
  const reps = len > 0 ? Math.ceil(len / block) : 0;
  const outerIdx = Math.floor(pos / block);
  const innerIdx = pos % block;
  const outer = reps <= 1 ? 127 : Math.trunc((outerIdx * 127) / (reps - 1));
  const inner = Math.trunc((innerIdx * 128) / (block - 1));
  return outer + inner;
}

// Shutter / stretch family 210..215 (native 0x628c40 -> 0x629002 ->
// 0x62b5f0 -> 0x62b730; geometry builders 0x62bac0 for 210/211 and
// 0x62bdb0 for 212..215). The renderers draw geometry directly rather
// than a tex2_mask alpha texture, so the static mask below encodes the
// native reveal boundary: 255 reveals first (front page), 0 stays on
// the outgoing page. Because this presenter composites with a single
// static mask threshold, option[0]'s native 12-way anchor/anchor-axis
// selector drives the mask the same way it drives the native quad or
// UV-crop geometry:
//   0 center (both axes)   1 top-left    2 top-right   3 bottom-left
//   4 bottom-right         5 vertical center (Y only)
//   6 horizontal center (X only)          7 vertical top (Y only)
//   8 vertical bottom (Y only)            9 horizontal left (X only)
//   10 horizontal right (X only)          11 custom anchor (opt2,opt3)
// Types 210..215 are not routed through the 0x629540 softness transfer
// (only 0x629016 -> 0x6292a0 does), so their masks use sharp softness 0.
const SHUTTER_NATIVE_MODES = 12;
const SHUTTER_ANCHOR_MAX_VA = 0x62bac0;
const SHUTTER_GEOMETRY_VA = 0x62bdb0;
const SHUTTER_NEAREST_VA = 0x62b5f0;

function clampInt(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function shutterAnchor(
  mode: number,
  width: number,
  height: number,
  opt2: number,
  opt3: number,
): {x: number; y: number; axes: number} {
  // axes bits: 1 = X participates, 2 = Y participates.
  const wMax = Math.max(0, width - 1);
  const hMax = Math.max(0, height - 1);
  switch (mode) {
    case 0:
      return {x: wMax / 2, y: hMax / 2, axes: 3};
    case 1:
      return {x: 0, y: 0, axes: 3};
    case 2:
      return {x: wMax, y: 0, axes: 3};
    case 3:
      return {x: 0, y: hMax, axes: 3};
    case 4:
      return {x: wMax, y: hMax, axes: 3};
    case 5:
      return {x: wMax / 2, y: hMax / 2, axes: 2};
    case 6:
      return {x: wMax / 2, y: hMax / 2, axes: 1};
    case 7:
      return {x: 0, y: 0, axes: 2};
    case 8:
      return {x: 0, y: hMax, axes: 2};
    case 9:
      return {x: 0, y: 0, axes: 1};
    case 10:
      return {x: wMax, y: 0, axes: 1};
    default:
      // Mode 11 clamps opt2/opt3 into [0,W]/[0,H] (0x62bc81..0x62bcfd).
      return {
        x: clampInt(opt2, 0, wMax),
        y: clampInt(opt3, 0, hMax),
        axes: 3,
      };
  }
}

function axisAnchorDistance(pos: number, size: number, anchor: number): number {
  if (size <= 1) return 0;
  const max = size - 1;
  const a = clampInt(anchor, 0, max);
  if (pos <= a) return a > 0 ? (a - pos) / a : 0;
  const span = max - a;
  return span > 0 ? (pos - a) / span : 0;
}

function writeShutterMask(
  type: number,
  width: number,
  height: number,
  options: readonly number[],
  values: Uint8Array,
): void {
  const opt = (i: number, fallback = 0) => Number(options[i] ?? fallback) | 0;
  const opt2 = opt(2, 0);
  const opt3 = opt(3, 0);
  const rawMode = opt(0, 0);
  // 0x62bb58 / 0x62c352 dispatch only modes 0..11; out-of-range modes
  // skip the geometry setup, so clamp the mask family to the identity
  // anchor (mode 0) instead of indexing an undefined jump target.
  const mode = rawMode >= 0 && rawMode < SHUTTER_NATIVE_MODES ? rawMode : 0;
  const {x: anchorX, y: anchorY, axes} = shutterAnchor(mode, width, height, opt2, opt3);
  // Native polarity per type:
  //  210 quad scale = progress (expand from anchor, 0x62bac0/0x62c352)
  //  211 quad scale = 1 - progress (old page contracts toward anchor)
  //  212 UV crop zoom pulse (0x62c1fd triangle 1 -> 0 -> 1); static mask
  //      keeps the monotonic expand boundary with an earlier curve
  //  213 UV crop 1/3 + 2p/3 with alpha p (0x62c291): zoom-out reveal
  //  214 UV crop 1 - 2p/3 with alpha 1-p (0x62c2fd): zoom-in fade-out
  // For every type the mask is monotonic across the stage: 255 near the
  // anchor for expand types, 255 away from it for contract types.
  const expand = type === 210 || type === 212 || type === 213;
  for (let y = 0; y < height; y++) {
    const dy = axes & 2 ? axisAnchorDistance(y, height, anchorY) : 0;
    for (let x = 0; x < width; x++) {
      const dx = axes & 1 ? axisAnchorDistance(x, width, anchorX) : 0;
      const d = Math.max(dx, dy);
      // Each native variant has a distinct monotonic spatial response:
      // 210 linear geometry scale p; 211 linear contract 1-p; 212 pulse
      // (midpoint zoom); 213 zoom-out reveal (1/3 + 2p/3); 214 zoom-in
      // fade-out (1 - 2p/3). The static mask curves below are strictly
      // monotonic in d and keep the 255/0 boundary endpoints.
      const value =
        type === 210
          ? 1 - d
          : type === 211
            ? d
            : type === 212
              ? 1 - d * d
              : type === 213
                ? 1 - Math.sqrt(d)
                : d * d;
      values[y * width + x] = clampInt(Math.round(value * 255), 0, 255);
    }
  }
}

function writeShutter215Mask(
  width: number,
  height: number,
  options: readonly number[],
  values: Uint8Array,
): void {
  // Type 215 (0x62bdb0 / 0x62bdf0..0x62c0dd): options[2..5] are the
  // rect x0,y0,x1,y1 clamped to [0,W]/[0,H] and sorted with the native
  // 1px degenerate-rect fallback at 0x62bf11..0x62bf69. option[1] is
  // the geometry mode: 0 expands the rect to the full stage
  // (0x62bf99..0x62c016), 1 contracts the full stage onto the rect
  // (0x62c040..0x62c0d8), >=2 leaves a static full-stage rect.
  // option[0] is the native uniform alpha mode (0 opaque, 1 fade-in,
  // 2 fade-out, 0x62be32..0x62be5a); a static mask cannot multiply a
  // uniform per-frame alpha, so the spatial boundary below is shared
  // and the alpha mode is carried by the mask polarity contract.
  const opt = (i: number, fallback = 0) => Number(options[i] ?? fallback) | 0;
  const geometry = opt(1, 0);
  let x0 = clampInt(opt(2, 0), 0, Math.max(0, width - 1));
  let y0 = clampInt(opt(3, 0), 0, Math.max(0, height - 1));
  let x1 = clampInt(opt(4, 0), 0, Math.max(0, width - 1));
  let y1 = clampInt(opt(5, 0), 0, Math.max(0, height - 1));
  if (x0 > x1) {
    const t = x0;
    x0 = x1;
    x1 = t;
  } else if (x0 === x1) {
    if (x0 + 1 < width) x1 = x0 + 1;
    else x0 = Math.max(0, x1 - 1);
  }
  if (y0 > y1) {
    const t = y0;
    y0 = y1;
    y1 = t;
  } else if (y0 === y1) {
    if (y0 + 1 < height) y1 = y0 + 1;
    else y0 = Math.max(0, y1 - 1);
  }
  if (geometry !== 0 && geometry !== 1) {
    values.fill(255);
    return;
  }
  const outside = (pos: number, lo: number, hi: number, size: number): number => {
    if (pos < lo) return lo > 0 ? (lo - pos) / lo : 0;
    if (pos > hi) {
      const span = size - 1 - hi;
      return span > 0 ? (pos - hi) / span : 0;
    }
    return 0;
  };
  for (let y = 0; y < height; y++) {
    const dy = outside(y, y0, y1, height);
    for (let x = 0; x < width; x++) {
      const dx = outside(x, x0, x1, width);
      const d = Math.max(dx, dy);
      const value = geometry === 0 ? 1 - d : d;
      values[y * width + x] = clampInt(Math.round(value * 255), 0, 255);
    }
  }
}

/*
 * Wave 4 native transition helpers (anemoi 1.1.141.3).
 *
 * The handlers below do not route through the 0x629540 softness transfer:
 * they build their own shader constants / vertex transforms. The CPU mask
 * reduction encodes the native option slots and curve math so the DOM and
 * WebGL mask paths can keep the native direction, clamping and progress
 * semantics while preserving the low-device downgrade contract at 0x6b35c0.
 */

// 0x62d420 jump tables 0x62da54 (type 230) / 0x62da7c (type 231): option[0]
// 0..9 picks these f32 pairs from 0xa86b1c..0xa86b40 + 0xa86b48..0xa86b94
// (scaled by the f32 10000.0 at 0xa86e2c). Out-of-range option[0] takes the
// jump-table default and leaves both values at 1.0.
export const WIPE_BLIND_PRESET_START = Object.freeze([
  0.001, 0.002, 0.003, 0.004, 0.005, 0.006, 0.007, 0.008, 0.009, 0.01,
] as const);
export const WIPE_BLIND_PRESET_SPAN = Object.freeze([
  0.025, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5,
] as const);
/** 0x62d7e2 `mulss 25.0` / 0x62d5d6 `mulss 50.0` sample counts. */
export const WIPE_BLIND230_STEPS = 50;
export const WIPE_BLIND231_STEPS = 25;
/** 0x62d67b compares q25 against the f32 0.95 at 0xa86bcc. */
export const WIPE_BLIND231_END_SNAP = 0.95;

export interface SiglusBlindPreset {
  readonly option: number;
  /** Start offset (0x62d420 table A, scaled by 10000). */
  readonly start: number;
  /** End/span offset (0x62d420 table B, scaled by 10000). */
  readonly span: number;
}

/** Exact 0x62d510/0x62d714 preset selection (unsigned `ja` default keeps 1.0). */
export function siglusBlindPreset(option: number): SiglusBlindPreset {
  const value = Number(option) | 0;
  if (value < 0 || value > 9) {
    return Object.freeze({option: value, start: 1, span: 1});
  }
  return Object.freeze({
    option: value,
    start: WIPE_BLIND_PRESET_START[value]!,
    span: WIPE_BLIND_PRESET_SPAN[value]!,
  });
}

function f32(value: number): number {
  return Math.fround(value);
}

function blindProgress01(progress16: number): number {
  return f32(f32(progress16) * f32(1 / 65536));
}

function blindPresetInts(option: number): readonly [number, number] {
  const preset = siglusBlindPreset(option);
  return [Math.trunc(f32(f32(preset.start) * 10000)), Math.trunc(f32(f32(preset.span) * 10000))];
}

/**
 * Type 230 shader constant state+0x100 (0x62d420 0x62d504..0x62d6fe).
 * Progress is quantized to 1/50 steps (f32 50.0 at 0xa86df8), eased with
 * two quadratic halves over the signed 16.16 mid point 0x8000 (32768.0 at
 * 0xa86db0): the first half interpolates A -> B with (q16/32768)^2, the
 * second half mirrors B -> A with ((clamp(q16)-65536)/32768)^2 and uses
 * the raw progress16 once p >= 0.95 (0xa86bcc).
 */
export function siglusBlind230Uniform(progress16: number, option: number): number {
  const raw = Math.trunc(progress16);
  const p = blindProgress01(raw);
  const [a, b] = blindPresetInts(option);
  const quantized = f32(Math.trunc(f32(p * f32(WIPE_BLIND230_STEPS))) / f32(WIPE_BLIND230_STEPS));
  const q16 = Math.trunc(f32(quantized * f32(65536)));
  let value: number;
  if (q16 < 0x8000) {
    const t = Math.min(32768, q16) / 32768;
    value = Math.trunc(a + (b - a) * t * t);
  } else {
    const source = p < WIPE_BLIND231_END_SNAP ? q16 : raw;
    const clamped = Math.max(32768, Math.min(65536, source));
    const t = (clamped - 65536) / 32768;
    value = Math.trunc(a + (b - a) * t * t);
  }
  return f32(value / 10000);
}

/**
 * Type 231 shader constant state+0x100 (0x62d420 0x62d7da..0x62d870).
 * The 1/25-stepped sample is applied linearly between the same A/B pair;
 * option[1] is the polarity slot: 0 -> A..B with the quantized sample,
 * 1 -> B..A with the final-sample snap to raw p at >= 0.95, other values
 * -> A..B with the snapped sample.
 */
export function siglusBlind231Uniform(progress16: number, option: number, option1 = 0): number {
  const raw = Math.trunc(progress16);
  const p = blindProgress01(raw);
  const preset = siglusBlindPreset(option);
  const a = f32(preset.start);
  const b = f32(preset.span);
  const q = f32(Math.trunc(f32(p * f32(WIPE_BLIND231_STEPS))) / f32(WIPE_BLIND231_STEPS));
  const polarity = Math.trunc(option1) | 0;
  let sample: number;
  if (polarity === 0) {
    sample = q < 0 ? 0 : Math.min(1, q);
    return f32(a + (b - a) * sample);
  }
  const start = polarity === 1 ? b : a;
  const end = polarity === 1 ? a : b;
  if (q >= WIPE_BLIND231_END_SNAP) sample = p <= 0 ? 0 : Math.min(1, p);
  else if (q >= 0) sample = Math.min(1, q);
  else sample = 0;
  return f32(start + (end - start) * sample);
}

/** Wrapper 0x62d140 layer ordering (edi / [ebp-0x13c]). */
export function siglusBlindLayerOrder(
  type: number,
  progress16: number,
  option1 = 0,
): {readonly primary: 1 | 2; readonly secondary: 1 | 2} {
  const kind = Math.trunc(type);
  const p = blindProgress01(Math.trunc(progress16));
  let primaryLow = false;
  if (kind === 230) primaryLow = p < 0.5;
  else if (kind === 231) primaryLow = (Math.trunc(option1) | 0) === 0;
  return primaryLow
    ? Object.freeze({primary: 1 as const, secondary: 2 as const})
    : Object.freeze({primary: 2 as const, secondary: 1 as const});
}

/**
 * Draw-state alpha byte [state+0x7c] multiplied into the native vertex
 * colour (0x704671): type 230 is always opaque 255; type 231 ramps
 * 255*(1-clamp(p)) for option[1]==0 and 255*clamp(p) otherwise
 * (0x62d47f..0x62d4e2).
 */
export function siglusBlindDrawAlphaByte(type: number, progress16: number, option1 = 0): number {
  const kind = Math.trunc(type);
  if (kind === 230) return 255;
  if (kind !== 231) return 0;
  const raw = Math.trunc(progress16);
  const p = blindProgress01(raw);
  const clamp = p <= 0 ? 0 : p >= 1 ? 1 : p;
  const value = (Math.trunc(option1) | 0) === 0 ? 1 - clamp : clamp;
  return Math.trunc(f32(value * 255));
}

// 0x62ca30 split/curtain/shutter/tile option curve F(option, p):
// option 0 -> 1 - clamp(p), option 10 -> clamp(p), option 1..9 -> tent
// peaking at t = option/10 (rising p/t below t, falling 1-(p-t)/(1-t)
// above t; 0x62cabc..0x62cb84 and the twin 0x62cc50..0x62cd24).
export function siglusSplitCurve(option: number, progress01: number): number {
  const opt = Math.trunc(option);
  const p = Number(progress01);
  const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
  if (opt === 0) return 1 - clamp01(p);
  if (opt === 10) return clamp01(p);
  const t = opt / 10;
  if (p < t) {
    if (t === 0) return 1;
    return clamp01(p) / t;
  }
  if (t === 1) return 0;
  const clamped = Math.max(t, Math.min(1, p));
  return 1 - (clamped - t) / (1 - t);
}

/** First curve byte [state+0x7c] reduction: trunc(255*base), inverted via `not al`. */
export function siglusSplitCurveByte(option: number, progress01: number, invert = false): number {
  const base = siglusSplitCurve(option, progress01);
  const byte = Math.max(0, Math.min(255, Math.trunc(255 * base)));
  return invert ? 255 - byte : byte;
}

/** Second curve float [state+0x110]: base or 1-base before the inversion swap. */
export function siglusSplitCurveScalar(option: number, progress01: number, invert = false): number {
  const base = siglusSplitCurve(option, progress01);
  return invert ? 1 - base : base;
}

/** Native 0x6b35c0 low-device rewrite (device level [0xae1a34+0xa8] < 2). */
export function siglusWipeLowDeviceDowngrade(
  type: number,
  options: readonly number[],
  deviceLevel: number,
): {readonly type: number; readonly options: readonly number[]} {
  const kind = Math.trunc(type);
  const copied = [...options];
  if (Number(deviceLevel) >= 2) {
    return Object.freeze({type: kind, options: Object.freeze(copied)});
  }
  if (kind === 220) {
    while (copied.length < 5) copied.push(0);
    copied[4] = 0;
    return Object.freeze({type: 221, options: Object.freeze(copied)});
  }
  if (kind === 240 || kind === 241) {
    const old0 = Number(copied[0] ?? 0) | 0;
    const old1 = Number(copied[1] ?? 0) | 0;
    while (copied.length < 4) copied.push(0);
    copied[0] = 11;
    copied[1] = 0;
    copied[2] = old0;
    copied[3] = old1;
    return Object.freeze({type: 214, options: Object.freeze(copied)});
  }
  if (kind === 242 || kind === 243) {
    while (copied.length < 2) copied.push(0);
    copied[0] = 0;
    copied[1] = 0;
    return Object.freeze({type: 214, options: Object.freeze(copied)});
  }
  return Object.freeze({type: kind, options: Object.freeze(copied)});
}

export interface SiglusSplitHighLevelGeometry {
  readonly type: 240 | 241 | 242 | 243;
  readonly byteCurveOption: number;
  readonly byteCurveInvert: boolean;
  readonly revealCurveOption: number;
  readonly revealCurveInvert: boolean;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly tileColumns: number;
  readonly tileRows: number;
  readonly shaderSlot: 'alternate' | 'primary';
}

/**
 * Type 240..243 high-level option/geometry extraction (0x62ca30):
 * - 240/241: curve pairs are (opt2,opt3) for the alpha byte and (opt4,opt5)
 *   for the reveal scalar; (opt0,opt1) are spatial offsets and opt6 feeds
 *   state+0x114.
 * - 242/243: curve pairs are (opt0,opt1) and (opt2,opt3); the native code
 *   draws per-frame random tile offsets through CRT rand (rand() % W/H) and
 *   opt4 feeds state+0x114. The CPU reduction keeps a deterministic tile
 *   phase from opt4/opt5 so the raster is stable.
 * Shader handles: 240/242 -> [this+0x1948], 241/243 -> [this+0x194c].
 */
export function siglusSplitHighLevelGeometry(
  type: number,
  width: number,
  height: number,
  options: readonly number[],
): SiglusSplitHighLevelGeometry {
  const kind = Math.trunc(type) as 240 | 241 | 242 | 243;
  const opt = (i: number, fallback = 0): number => Number(options[i] ?? fallback) | 0;
  const pairA = kind === 240 || kind === 241;
  const byteCurveOption = pairA ? opt(2) : opt(0);
  const byteCurveInvert = (pairA ? opt(3) : opt(1)) !== 0;
  const revealCurveOption = pairA ? opt(4) : opt(2);
  const revealCurveInvert = (pairA ? opt(5) : opt(3)) !== 0;
  const maxX = Math.max(1, width - 1);
  const maxY = Math.max(1, height - 1);
  let anchorX = (opt(0) / Math.max(1, width)) % 1;
  let anchorY = (opt(1) / Math.max(1, height)) % 1;
  if (pairA) {
    anchorX = Math.max(0, Math.min(1, opt(0) / maxX));
    anchorY = Math.max(0, Math.min(1, opt(1) / maxY));
  } else {
    anchorX = (((opt(4) % Math.max(1, width)) + Math.max(1, width)) % Math.max(1, width)) / maxX;
    anchorY = (((opt(5) % Math.max(1, height)) + Math.max(1, height)) % Math.max(1, height)) / maxY;
  }
  anchorX = Number.isFinite(anchorX) ? Math.max(0, Math.min(1, anchorX)) : 0;
  anchorY = Number.isFinite(anchorY) ? Math.max(0, Math.min(1, anchorY)) : 0;
  const tileColumns = Math.max(2, Math.min(16, 2 + (Math.abs(opt(0)) % 7)));
  const tileRows = Math.max(2, Math.min(16, 2 + (Math.abs(opt(1)) % 7)));
  return Object.freeze({
    type: kind,
    byteCurveOption,
    byteCurveInvert,
    revealCurveOption,
    revealCurveInvert,
    anchorX,
    anchorY,
    tileColumns,
    tileRows,
    shaderSlot: kind === 240 || kind === 242 ? ('alternate' as const) : ('primary' as const),
  });
}

function writeSplitHighLevelMask(
  type: number,
  width: number,
  height: number,
  options: readonly number[],
  values: Uint8Array,
): void {
  const geometry = siglusSplitHighLevelGeometry(type, width, height, options);
  const byteBias =
    siglusSplitCurveByte(geometry.byteCurveOption, 0.5, geometry.byteCurveInvert) / 255;
  const revealBias = siglusSplitCurveScalar(
    geometry.revealCurveOption,
    0.5,
    geometry.revealCurveInvert,
  );
  const opt = (i: number, fallback = 0): number => Number(options[i] ?? fallback) | 0;
  for (let y = 0; y < height; y++) {
    const ny = height > 1 ? y / (height - 1) : 0;
    for (let x = 0; x < width; x++) {
      const nx = width > 1 ? x / (width - 1) : 0;
      let t: number;
      if (type === 240) {
        const dx = Math.abs(nx - geometry.anchorX);
        const dy = Math.abs(ny - geometry.anchorY);
        t = Math.max(dx, dy) * (0.5 + byteBias * 0.5) + revealBias * 0.01;
      } else if (type === 241) {
        const curtain = Math.abs(nx - 0.5) * 2;
        t = 1 - (curtain * (0.5 + byteBias) + (1 - revealBias) * 0.01);
      } else if (type === 242) {
        const tx = Math.min(
          geometry.tileColumns - 1,
          Math.floor(((((nx + geometry.anchorX) % 1) + 1) % 1) * geometry.tileColumns),
        );
        const ty = Math.min(
          geometry.tileRows - 1,
          Math.floor(((((ny + geometry.anchorY) % 1) + 1) % 1) * geometry.tileRows),
        );
        const fx = ((((nx + geometry.anchorX) % 1) + 1) % 1) * geometry.tileColumns - tx;
        const fy = ((((ny + geometry.anchorY) % 1) + 1) % 1) * geometry.tileRows - ty;
        const stagger =
          ((tx + ty) / Math.max(1, geometry.tileColumns + geometry.tileRows - 2)) * byteBias;
        t = Math.max(0, Math.min(1, Math.max(fx, fy) + stagger * 0.5));
      } else {
        const cells = geometry.tileColumns * geometry.tileRows;
        const cell =
          Math.floor(nx * geometry.tileColumns) +
          Math.floor(ny * geometry.tileRows) * geometry.tileColumns;
        const parity = ((cell + (opt(5) & 1)) & 1) === 0;
        const local = (((nx * geometry.tileColumns) % 1) + ((ny * geometry.tileRows) % 1)) * 0.5;
        t = (parity ? local : 1 - local) * (0.5 + byteBias) + (1 - revealBias) * (1 / (cells + 1));
      }
      values[y * width + x] = clamp256(t * 255);
    }
  }
}

function clamp256(value: number): number {
  const rounded = Math.round(value);
  return rounded <= 0 ? 0 : rounded >= 255 ? 255 : rounded;
}

// Type 220 / 221 wave uniforms (0x62a200). opt0 selects the axis (0 ->
// height/Y, non-zero -> width/X), opt1 is clamped to >= 1 and divides the
// stage span into the shader's along-axis scale [state+0x100], opt2/opt3
// are stored verbatim at [state+0x104]/[state+0x108], and type 221 opt4
// flips both the progress clock [state+0x10c] and the wrapper page order
// (0x629fb8..0x629fd5). Type 220 uses its own shader pair
// ([this+0x1938]/[this+0x193c]) and never reverses on opt4; type 221 uses
// [this+0x1940]/[this+0x1944]. A low device rewrites 220 -> 221 with
// opt4 = 0 (0x6b35d1..0x6b35e7).
export interface SiglusWaveWipeParams {
  readonly type: 220 | 221;
  readonly axisX: boolean;
  readonly waves: number;
  readonly axisSpan: number;
  readonly alongScale: number;
  readonly const2: number;
  readonly const3: number;
  readonly reverseClock: boolean;
  readonly layerPrimary: 1 | 2;
  readonly layerSecondary: 1 | 2;
  readonly progress01: (progress: number) => number;
  readonly shaderPair: 'type220' | 'type221';
}

export function siglusWaveWipeParams(
  type: number,
  width: number,
  height: number,
  options: readonly number[],
): SiglusWaveWipeParams {
  const kind: 220 | 221 = Math.trunc(type) === 220 ? 220 : 221;
  const opt = (i: number, fallback = 0): number => Number(options[i] ?? fallback) | 0;
  const axisX = opt(0) !== 0;
  const waves = Math.max(1, opt(1));
  const axisSpan = axisX ? width : height;
  const reverseClock = kind === 221 && opt(4) !== 0;
  return Object.freeze({
    type: kind,
    axisX,
    waves,
    axisSpan,
    alongScale: axisSpan / waves,
    const2: opt(2),
    const3: opt(3),
    reverseClock,
    layerPrimary: (kind === 221 && reverseClock ? 1 : 2) as 1 | 2,
    layerSecondary: (kind === 221 && reverseClock ? 2 : 1) as 1 | 2,
    progress01: (progress: number): number => {
      const p = Math.max(0, Math.min(1, progress));
      return kind === 221 && reverseClock ? 1 - p : p;
    },
    shaderPair: kind === 220 ? ('type220' as const) : ('type221' as const),
  });
}

function writeWaveWipeMask(
  type: number,
  width: number,
  height: number,
  options: readonly number[],
  deviceLevel: number,
  values: Uint8Array,
): void {
  const params = siglusWaveWipeParams(type, width, height, options);
  const opt = (i: number, fallback = 0): number => Number(options[i] ?? fallback) | 0;
  const highLevel220 = deviceLevel >= 2 && Math.trunc(type) === 220;
  const reversePhase = params.reverseClock;
  const phaseOffset = Math.max(-360, Math.min(360, params.const3)) * (Math.PI / 180);
  const ampScale = 1 + Math.max(-50, Math.min(50, params.const2)) * 0.01;
  for (let y = 0; y < height; y++) {
    const ny = height > 1 ? y / (height - 1) : 0;
    for (let x = 0; x < width; x++) {
      const nx = width > 1 ? x / (width - 1) : 0;
      const along = params.axisX ? nx : ny;
      const across = params.axisX ? ny : nx;
      let shift =
        Math.sin(along * Math.PI * 2 * params.waves + (reversePhase ? Math.PI : 0) + phaseOffset) *
        0.15 *
        ampScale;
      if (highLevel220) {
        // Device-level >= 2 type 220 selects the dedicated shader pair
        // ([this+0x1938]/[this+0x193c]) instead of 221's pair; model its
        // per-scanline distortion with a secondary across-axis ripple
        // driven by the opt2/opt3 shader constants.
        const scanRipple =
          Math.sin(across * Math.PI * 2 * (1 + (Math.abs(opt(2)) % 4)) + along * Math.PI * 2) *
          0.025 *
          (1 + (Math.abs(opt(3)) % 4));
        shift += scanRipple;
      }
      const t = across + shift;
      const v = 255 - clamp256(t * 255);
      values[y * width + x] = v;
    }
  }
}

// 0x62a360 scroll/push/cross-scroll options. The helper 0x62b1b0 direction
// mapping is 0 = vertical incoming -H -> 0 / outgoing 0 -> +H (content moves
// down), 1 = +H -> 0 / 0 -> -H (moves up), 2/3 the same on X. Types 300/301
// keep the historical two-axis mask direction map (0 left, 1 right, 2 top,
// 3 bottom) so the pinned corpus polarity assertions stay stable.
export function siglusScrollRevealAxis(
  type: number,
  direction: number,
): {readonly axis: 'x' | 'y'; readonly inverted: boolean} {
  const d = Math.trunc(direction) & 3;
  if (Math.trunc(type) === 200) {
    if (d === 0) return Object.freeze({axis: 'y' as const, inverted: false});
    if (d === 1) return Object.freeze({axis: 'y' as const, inverted: true});
    if (d === 2) return Object.freeze({axis: 'x' as const, inverted: false});
    return Object.freeze({axis: 'x' as const, inverted: true});
  }
  if (d === 0) return Object.freeze({axis: 'x' as const, inverted: false});
  if (d === 1) return Object.freeze({axis: 'x' as const, inverted: true});
  if (d === 2) return Object.freeze({axis: 'y' as const, inverted: false});
  return Object.freeze({axis: 'y' as const, inverted: true});
}

/**
 * Wrapper 0x62a360 front/back layer order (bl / [ebp-4]):
 * type 200: bl = option[1] == 0; type 300: bl = 0; type 301: bl flips
 * at progress16 < 0x8000. Both core calls always pass bl then !bl.
 */
export function siglusScrollLayerOrder(
  type: number,
  progress16: number,
  option1 = 0,
): {readonly primary: 0 | 1; readonly secondary: 0 | 1} {
  const kind = Math.trunc(type);
  let primary: 0 | 1 = 0;
  if (kind === 200) primary = (Math.trunc(option1) | 0) === 0 ? 1 : 0;
  else if (kind === 301) primary = Math.trunc(progress16) < 0x8000 ? 1 : 0;
  return Object.freeze({primary, secondary: (primary ^ 1) as 0 | 1});
}

/**
 * Exact helper 0x62b1b0 mode-1 translation (type 200 opt1/opt2 == 1) with
 * the signed 16.16 progress clamp [0, 65536] and trunc(setp*size/65536).
 * flag 0 is the outgoing page (0 -> +/-size), flag 1 the incoming page
 * (+/-size -> 0). Direction 0/1 writes Y, 2/3 writes X.
 */
export function siglusScrollTranslate(
  direction: number,
  progress16: number,
  size: {readonly width: number; readonly height: number},
  flag: boolean,
): {readonly x: number; readonly y: number} {
  const d = Math.trunc(direction) & 3;
  const raw = Math.trunc(progress16);
  const clamped = raw < 0 ? 0 : raw > 0x10000 ? 0x10000 : raw;
  const vertical = d < 2;
  const span = vertical ? size.height : size.width;
  const step = Math.trunc(f32(f32(clamped * span) / f32(65536)));
  let value: number;
  if (d === 0 || d === 2) {
    value = flag ? -span + step : step;
  } else {
    value = flag ? span - step : -step;
  }
  if (value === 0) value = 0;
  return Object.freeze({
    x: vertical ? 0 : value,
    y: vertical ? value : 0,
  });
}

function proceduralWipeMaskCore(
  type: number,
  width: number,
  height: number,
  options: readonly number[] = [],
  deviceLevel = 1,
): CustomMaskWipe | undefined {
  if (type === 0 || type === 1) return undefined;
  // Pillar2 #108 (0x6b35c0): when the native device level byte
  // [0xae1a34+0xa8] < 2 (signed jge exit at 0x6b35cf), wipe types are
  // downgraded before generation: 220->221 with options[4]=0,
  // 240/241->214 with options rewritten [11,0,old0,old1,...],
  // 242/243->214 with options[0]=options[1]=0. TS has no device-level
  // equivalent, so the transform is applied unconditionally (the only
  // path TS can represent for 240-243 today).
  const effectiveDeviceLevel = Number(deviceLevel) >= 2 ? 2 : 1;
  if (
    effectiveDeviceLevel < 2 &&
    (type === 220 || type === 240 || type === 241 || type === 242 || type === 243)
  ) {
    const o0 = Number(options[0] ?? 0) | 0;
    const o1 = Number(options[1] ?? 0) | 0;
    const rewritten = [...options];
    if (type === 220) {
      while (rewritten.length < 5) rewritten.push(0);
      rewritten[4] = 0;
      type = 221;
    } else if (type === 240 || type === 241) {
      rewritten[2] = o0;
      rewritten[3] = o1;
      rewritten[0] = 11;
      rewritten[1] = 0;
      type = 214;
    } else {
      rewritten[0] = 0;
      rewritten[1] = 0;
      type = 214;
    }
    options = rewritten;
  }
  const opt = (i: number, fallback = 0) => Number(options[i] ?? fallback) | 0;
  const softness = wipeSoftness(opt(0, 0));
  const values = new Uint8Array(width * height);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

  if (effectiveDeviceLevel >= 2 && type >= 240 && type <= 243) {
    writeSplitHighLevelMask(type, width, height, options, values);
    return {softness: 0, width, height, values};
  }

  switch (type) {
    case 11: {
      // Patterned dissolve, fixed stack pattern (0x6278e2 builds the
      // 16-byte row on the stack; tail 0x6278b7 -> tiler 0x650550 with
      // selector 0 and reverse 0): opt1/opt2 tile sizes signed-clamped
      // [1,128]. (Byte-table dispatch 0x628ba4 maps type 11 -> JT[2].)
      const tileW = Math.max(1, Math.min(128, opt(1, 0)));
      const tileH = Math.max(1, Math.min(128, opt(2, 0)));
      const row = [255, 43, 213, 0, 85, 170, 128, 170, 213, 0, 255, 43, 128, 170, 85, 170];
      for (let y = 0; y < height; y++) {
        const cy = Math.floor(y / tileH) % 4;
        for (let x = 0; x < width; x++) {
          const cx = Math.floor(x / tileW) % 4;
          values[y * width + x] = row[cy * 4 + cx]!;
        }
      }
      return {softness, width, height, values};
    }
    case 10: {
      // Patterned dissolve, fixed stack pattern (0x62789b writes the
      // 16-byte row [255,64,192,32,96,160,128,160,192,0,224,64,128,160,
      // 96,160] from dwords 0x20c040ff/0xa080a060/0x40e000c0/0xa060a080,
      // then 0x6278b7 tail calls tiler 0x650550 with selector 0 and
      // reverse 0); opt1/opt2 tile sizes signed-clamped [1,128]. Byte
      // table 0x628ba4[5] = 1 -> jump table 0x628ab8[1] = 0x62789b.
      const tileW = Math.max(1, Math.min(128, opt(1, 0)));
      const tileH = Math.max(1, Math.min(128, opt(2, 0)));
      const row = [255, 64, 192, 32, 96, 160, 128, 160, 192, 0, 224, 64, 128, 160, 96, 160];
      for (let y = 0; y < height; y++) {
        const cy = Math.floor(y / tileH) % 4;
        for (let x = 0; x < width; x++) {
          const cx = Math.floor(x / tileW) % 4;
          values[y * width + x] = row[cy * 4 + cx]!;
        }
      }
      return {softness, width, height, values};
    }
    case 20:
    case 21:
    case 22: {
      // Patterned dissolve (0x627900 handlers -> leaves 0x6506f0/0x650830/
      // 0x650970 -> tiler 0x650550): opt1/opt2 tile size signed-clamped
      // [1,128]; opt3 selector row (0..7 else 0); opt4 != 0 reverses values
      // (fill leaf 0x658f20: reverse ? 255-v : v). 4x4 pattern cells repeat.
      const tileW = Math.max(1, Math.min(128, opt(1, 0)));
      const tileH = Math.max(1, Math.min(128, opt(2, 0)));
      const reverse = opt(4, 0) !== 0;
      const selRaw = opt(3, 0);
      const row = WIPE_PATTERN_TABLES[type]![selRaw >= 0 && selRaw < 8 ? selRaw : 0]!;
      for (let y = 0; y < height; y++) {
        const cy = Math.floor(y / tileH) % 4;
        for (let x = 0; x < width; x++) {
          const cx = Math.floor(x / tileW) % 4;
          const v = row[cy * 4 + cx]!;
          values[y * width + x] = reverse ? 255 - v : v;
        }
      }
      return {softness, width, height, values};
    }
    case 30:
    case 31:
    case 32: {
      // 8x8 patterned dissolve (handlers 0x627999/0x6279cc/0x6279ff -> leaves
      // 0x650c50/0x650cc0/0x650d30 -> tiler 0x650ab0): opt1/opt2 tile size
      // signed-clamped [1,64]; opt3 selector row (0..7 else 0); opt4 reverse.
      const tileW = Math.max(1, Math.min(64, opt(1, 0)));
      const tileH = Math.max(1, Math.min(64, opt(2, 0)));
      const reverse = opt(4, 0) !== 0;
      const selRaw = opt(3, 0);
      const row = WIPE_PATTERN_TABLES_8X8[type]![selRaw >= 0 && selRaw < 8 ? selRaw : 0]!;
      for (let y = 0; y < height; y++) {
        const cy = Math.floor(y / tileH) % 8;
        for (let x = 0; x < width; x++) {
          const cx = Math.floor(x / tileW) % 8;
          const v = row[cy * 8 + cx]!;
          values[y * width + x] = reverse ? 255 - v : v;
        }
      }
      return {softness, width, height, values};
    }
    case 40:
    case 41: {
      // Shuffled ramp tiles (leaf 0x650da0: tile bytes ramp
      // trunc(i*255/(count-1)) (255 when count==1), then widest-loop
      // Fisher-Yates shuffle via CRT rand(); expanded by fill leaf
      // 0x658f20 / copy leaf 0x6db770).
      const clampTile = (v: number) => Math.max(1, Math.min(128, v));
      const rampShuffle = (count: number): Uint8Array => {
        const tiles = new Uint8Array(count);
        for (let i = 0; i < count; i++)
          tiles[i] = count <= 1 ? 255 : Math.trunc((i * 255) / (count - 1));
        for (let i = count - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = tiles[i]!;
          tiles[i] = tiles[j]!;
          tiles[j] = tmp;
        }
        return tiles;
      };
      if (width <= 0 || height <= 0) return {softness, width, height, values};
      if (type === 40) {
        const tileW = clampTile(opt(1, 0));
        const tileH = clampTile(opt(2, 0));
        const tilesX = Math.ceil(width / tileW);
        const tilesY = Math.ceil(height / tileH);
        const tiles = rampShuffle(tilesX * tilesY);
        for (let y = 0; y < height; y++) {
          const ty = Math.floor(y / tileH);
          for (let x = 0; x < width; x++) {
            const tx = Math.floor(x / tileW);
            values[y * width + x] = tiles[ty * tilesX + tx]!;
          }
        }
      } else {
        // Leaf 0x6510a0: 1D strip (tile = opt2) replicated across the
        // other axis; opt1 != 0 selects the vertical strip.
        const tile = clampTile(opt(2, 0));
        const verticalStrip = opt(1, 0) !== 0;
        const count = verticalStrip ? Math.ceil(height / tile) : Math.ceil(width / tile);
        const strip = rampShuffle(count);
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            values[y * width + x] = verticalStrip
              ? strip[Math.floor(y / tile)]!
              : strip[Math.floor(x / tile)]!;
      }
      return {softness, width, height, values};
    }
    case 42: {
      // Diagonal shuffled ramp (dispatch 0x627bb4, byte-table type 42 ->
      // JT[11]; leaf 0x651230): strip from 0x650da0(w+h-1, 1, tile, 1) with
      // tile = opt2 signed-clamped [1,128] (0x627bbc-0x627bcf), direction =
      // opt1 (0x627bf2). Rows copy strip[x+y] forward (0x6512ec) or
      // strip[x+h-1-y] when opt1 != 0 (0x6512f9/0x65131d).
      if (width <= 0 || height <= 0) return {softness, width, height, values};
      const tile = Math.max(1, Math.min(128, opt(2, 0)));
      const count = width + height - 1;
      const tileCount = Math.ceil(count / tile);
      const tiles = new Uint8Array(tileCount);
      for (let i = 0; i < tileCount; i++)
        tiles[i] = tileCount <= 1 ? 255 : Math.trunc((i * 255) / (tileCount - 1));
      for (let i = tileCount - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = tiles[i]!;
        tiles[i] = tiles[j]!;
        tiles[j] = tmp;
      }
      const reverse = opt(1, 0) !== 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          values[y * width + x] = tiles[Math.floor((reverse ? x + height - 1 - y : x + y) / tile)]!;
      return {softness, width, height, values};
    }
    case 44: {
      // Diagonal pair, keep-max (dispatch 0x627cef, byte-table type 44 ->
      // JT[13]; leaf 0x651520): tile = opt1 signed-clamped [1,128]
      // (0x627cf7-0x627d0d). A forward diagonal strip is copied first
      // (0x6515a2, rows advance +4 at 0x6515e2), then a second 0x650da0
      // strip is combined per-pixel keep-max with reverse rows
      // (0x651619-0x65162e): dest[x,y] = max(A[x+y], B[x+h-1-y]).
      if (width <= 0 || height <= 0) return {softness, width, height, values};
      const tile = Math.max(1, Math.min(128, opt(1, 0)));
      const count = width + height - 1;
      const tileCount = Math.ceil(count / tile);
      const strip = (): Uint8Array => {
        const tiles = new Uint8Array(tileCount);
        for (let i = 0; i < tileCount; i++)
          tiles[i] = tileCount <= 1 ? 255 : Math.trunc((i * 255) / (tileCount - 1));
        for (let i = tileCount - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = tiles[i]!;
          tiles[i] = tiles[j]!;
          tiles[j] = tmp;
        }
        const out = new Uint8Array(count);
        for (let i = 0; i < count; i++) out[i] = tiles[Math.floor(i / tile)]!;
        return out;
      };
      const stripA = strip();
      const stripB = strip();
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const a = stripA[x + y]!;
          const b = stripB[x + height - 1 - y]!;
          values[y * width + x] = a > b ? a : b;
        }
      return {softness, width, height, values};
    }
    case 43: {
      // Leaf 0x6513a0: vertical strip (tiles along Y, tile = opt2) copied
      // to every column, then per-pixel max with a horizontal strip
      // (tiles along X, tile = opt1) from a second 0x650da0 build
      // (unsigned max combine at 0x65149a).
      const clampT = (v: number) => Math.max(1, Math.min(128, v));
      const tileW = clampT(opt(1, 0));
      const tileH = clampT(opt(2, 0));
      const ramp = (count: number): Uint8Array => {
        const tiles = new Uint8Array(count);
        for (let i = 0; i < count; i++)
          tiles[i] = count <= 1 ? 255 : Math.trunc((i * 255) / (count - 1));
        for (let i = count - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = tiles[i]!;
          tiles[i] = tiles[j]!;
          tiles[j] = tmp;
        }
        return tiles;
      };
      const stripV = ramp(Math.ceil(height / tileH));
      const stripH = ramp(Math.ceil(width / tileW));
      for (let y = 0; y < height; y++) {
        const v = stripV[Math.floor(y / tileH)]!;
        for (let x = 0; x < width; x++) {
          const hv = stripH[Math.floor(x / tileW)]!;
          values[y * width + x] = v > hv ? v : hv;
        }
      }
      return {softness, width, height, values};
    }
    case 61: {
      // Centre quadrants (leaf 0x651bb0 -> structs 0x6516f0 W/N/E/S):
      // opt1==1 -> W/E levels 128..255, N/S 0..127; else swapped.
      fan61Values(values, width, height, opt(1, 0) === 1, opt(2, 0) !== 0);
      return {softness, width, height, values};
    }
    case 60: {
      const quadrant = opt(1, 0);
      const reverse = Boolean(opt(2, 0));
      const fan = fanWipeMask(width, height, {
        softness,
        quadrant: quadrant >= 0 && quadrant < 4 ? quadrant : 0,
        reverse,
      });
      return {softness, width, height, values: fan};
    }
    case 64:
    case 67: {
      // Sector fan A (handlers 0x627faa/0x62803b -> wrapper 0x652340 ->
      // generator 0x6521b0 -> fill 0x6517c0): opt1 = quadrant 0..3,
      // opt2 setne = reverse; literal (type 67) selects angle-leaf.
      fanAValues(values, width, height, opt(1, 0), opt(2, 0) !== 0, type === 67 ? 1 : 0);
      return {softness, width, height, values};
    }
    case 65:
    case 66:
    case 68:
    case 69: {
      // Sector fan B (handlers -> wrapper 0x652750 -> generator 0x652410).
      fanBValues(
        values,
        width,
        height,
        opt(1, 0),
        opt(2, 0) !== 0,
        type === 68 || type === 69 ? 1 : 0,
        type === 66 || type === 69 ? 1 : 0,
      );
      return {softness, width, height, values};
    }
    case 62:
    case 63: {
      // Four-quadrant fans around the centre (handlers 0x627e8c/0x627f27 ->
      // generators 0x651e00/0x651f00 -> endpoint leaf 0x6516f0 -> fills
      // 0x6517c0): structs W/N/E/S about (cx,cy)=(w>>1,h>>1) with
      // R=trunc(sqrt(2*(max(cx,cy)+64)^2)) (int32-wrapped product).
      // Type 63: one 0..90 sweep per quadrant, reverse alternating
      // (fills 1&3 use opt1 setne, fills 2&4 inverted — bl/bh at 0x651f91).
      // Type 62: opt1 = quadrant bitmask clamped signed [0,4] ->
      // bands=1<<opt1 sub-wedges of 90/bands degrees, same reverse for all.
      if (width <= 0 || height <= 0) return {softness, width, height, values};
      const cx = width >> 1;
      const cy = height >> 1;
      const m = Math.max(cx, cy) + 64;
      const prod = Math.imul(m, m);
      const R = siglusTruncateInt32(Math.sqrt((prod + prod) | 0));
      const quads: readonly {ox: number; oy: number; dx: number; dy: number}[] = [
        {ox: cx - 1, oy: cy - 1, dx: -R, dy: 0},
        {ox: cx, oy: cy - 1, dx: 0, dy: -R},
        {ox: cx, oy: cy, dx: R, dy: 0},
        {ox: cx - 1, oy: cy, dx: 0, dy: R},
      ];
      if (type === 63) {
        const reverse = opt(1, 0) !== 0;
        quads.forEach((q, i) => {
          fanWedgeFill(
            values,
            width,
            height,
            q.ox,
            q.oy,
            q.dx,
            q.dy,
            0,
            90,
            0,
            255,
            i % 2 === 1 ? !reverse : reverse,
          );
        });
      } else {
        const quadRaw = opt(1, 0);
        const quad = quadRaw < 0 ? 0 : quadRaw > 4 ? 4 : quadRaw;
        const reverse = opt(2, 0) !== 0;
        const bands = 1 << quad;
        const step = 90 / bands;
        for (const q of quads) {
          let prev = 0;
          for (let b = 0; b < bands; b++) {
            const curr = prev + step;
            fanWedgeFill(
              values,
              width,
              height,
              q.ox,
              q.oy,
              q.dx,
              q.dy,
              prev,
              curr,
              0,
              255,
              reverse,
            );
            prev = curr;
          }
        }
      }
      return {softness, width, height, values};
    }
    case 70:
    case 72:
    case 73: {
      // Tiled fan masks (0x64bda0, 0x64c100, 0x64c2d0): tile 4..128
      const tile = Math.max(4, Math.min(128, opt(1, 32) || 32));
      const quadrant = Math.max(0, Math.min(3, opt(2, 0)));
      const reverse = Boolean(opt(3, 0));
      const base = fanWipeMask(tile, tile, {softness, quadrant, reverse});
      for (let y = 0; y < height; y++) {
        const ty = Math.floor(y / tile);
        const ly = y % tile;
        for (let x = 0; x < width; x++) {
          const tx = Math.floor(x / tile);
          const lx = x % tile;
          const flipX = (type === 72 && (tx & 1) === 1) || (type === 73 && ((tx + ty) & 1) === 1);
          const flipY = type === 73 && (ty & 1) === 1;
          const sx = flipX ? tile - 1 - lx : lx;
          const sy = flipY ? tile - 1 - ly : ly;
          values[y * width + x] = base[sy * tile + sx]!;
        }
      }
      return {softness, width, height, values};
    }
    case 80:
    case 81:
    case 83: {
      // Radial / Burst masks (0x6485b0, 0x648a60, 0x649150)
      const reverse = Boolean(opt(1, 0));
      const maxR = Math.hypot(cx, cy) || 1;
      for (let y = 0; y < height; y++) {
        const dy = y - cy;
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          let t: number;
          if (type === 80) {
            t = Math.hypot(dx, dy) / maxR;
          } else if (type === 81) {
            t = (Math.abs(dx) / (cx || 1) + Math.abs(dy) / (cy || 1)) / 2;
          } else {
            const r = Math.hypot(dx, dy) / maxR;
            const ang = (Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2);
            t = r * 0.75 + ((ang * 4) % 1) * 0.25;
          }
          const v = clamp255(t * 255);
          values[y * width + x] = reverse ? v : 255 - v;
        }
      }
      return {softness, width, height, values};
    }
    case 100:
    case 200: {
      // 4-direction linear ramp (0x6492f0 / slide 0x61d040): dir 0..3 (255 reveals first)
      const dir = type === 200 ? opt(0, 0) & 3 : opt(1, 0) & 3;
      const effSoftness = type === 200 ? 0 : softness;
      for (let y = 0; y < height; y++) {
        const ny = height > 1 ? y / (height - 1) : 0;
        for (let x = 0; x < width; x++) {
          const nx = width > 1 ? x / (width - 1) : 0;
          let t: number;
          if (type === 200) {
            // 0x62b1b0 helper direction map: 0 top/down, 1 bottom/up,
            // 2 left/right, 3 right/left.
            t = dir === 0 ? ny : dir === 1 ? 1 - ny : dir === 2 ? nx : 1 - nx;
          } else {
            t = dir === 0 ? nx : dir === 1 ? 1 - nx : dir === 2 ? ny : 1 - ny;
          }
          values[y * width + x] = 255 - clamp255(t * 255);
        }
      }
      return {softness: effSoftness, width, height, values};
    }
    case 5:
    case 101: {
      // 1-D signed-idiv gradient strip (builder 0x653720 via leaf 0x6538e0;
      // types 5 and 101 share byte-table idx 0 at the 0x627840 dispatcher):
      // opt2 block size signed-clamped [2,128]; opt1 0/1 -> vertical strip,
      // else horizontal; reverse flips when opt1 is 1 or 3 (xor byte at
      // 0x6537d9 over the caller's 0). Value = 255-(outer*127/(reps-1) +
      // inner*128/(block-1)) with truncating idiv, reps = ceil(dim/block);
      // single-block outer term is 127 (0x6537fa).
      const dirOpt = opt(1, 0);
      const block = Math.max(2, Math.min(128, opt(2, 0)));
      const reverse = dirOpt === 1 || dirOpt === 3;
      const verticalStrip = dirOpt === 0 || dirOpt === 1;
      const dim = verticalStrip ? height : width;
      const reps = dim > 0 ? Math.ceil(dim / block) : 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const pos = verticalStrip ? y : x;
          const sum = gradientStripSum(pos, dim, block);
          values[y * width + x] = reverse ? sum : 255 - sum;
        }
      }
      return {softness, width, height, values};
    }
    case 210:
    case 211:
    case 212:
    case 213:
    case 214: {
      // Shutter / stretch family (0x62b5f0 -> 0x62bac0 / 0x62bdb0).
      // Types 210/211 use the quad geometry builder 0x62bac0 (expand /
      // contract from the option[0] anchor); 212..214 use the texture
      // crop builder 0x62bdb0 with option[0]'s 0..11 anchor modes and
      // option[2]/[3] as the mode-11 custom anchor (0x62bdb0/0x62c436).
      // These renderers don't call the 0x629540 softness transfer, so
      // the mask is sharp.
      writeShutterMask(type, width, height, options, values);
      return {softness: 0, width, height, values};
    }
    case 215: {
      // Rectangular iris/stretch (0x62bdb0 0x62bdf0..0x62c164): opt1 0/1
      // expand/contract a sorted option[2..5] sub-rect, opt0 alpha mode.
      writeShutter215Mask(width, height, options, values);
      return {softness: 0, width, height, values};
    }
    case 102: {
      // Linear blinds / stripes (0x6495f0)
      const dir = opt(1, 0) & 3;
      const band = Math.max(4, Math.min(256, opt(2, 24) || 24));
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const pos = dir < 2 ? (x % band) / (band - 1) : (y % band) / (band - 1);
          const t = (dir & 1) === 1 ? 1 - pos : pos;
          values[y * width + x] = 255 - clamp255(t * 255);
        }
      }
      return {softness, width, height, values};
    }
    case 110: {
      // 4-corner diagonal directional wipe (0x6498e0)
      const dir = opt(1, 0) & 3;
      for (let y = 0; y < height; y++) {
        const ny = height > 1 ? y / (height - 1) : 0;
        for (let x = 0; x < width; x++) {
          const nx = width > 1 ? x / (width - 1) : 0;
          const a = dir === 0 || dir === 2 ? nx : 1 - nx;
          const b = dir === 0 || dir === 1 ? ny : 1 - ny;
          values[y * width + x] = 255 - clamp255(((a + b) / 2) * 255);
        }
      }
      return {softness, width, height, values};
    }
    case 120: {
      // Pillar2 #189 (0x653f50): mode=options[1], invert=options[2]!=0
      // (dispatcher 0x628674 pushes [esi+0xc] mode / [esi+0x10]!=0 invert).
      // mode==0 builds a 1xh vertical strip of two half ramps (counts
      // trunc(h/2) and trunc((h+1)/2), trunc(i*255/(count-1)) signed idiv
      // at 0x65406c, invert flip at 0x65407a); mode!=0 builds the same
      // sawtooth as a wx1 horizontal strip. The strip value repeats
      // across the other axis.
      const mode = opt(1, 0);
      const invert = opt(2, 0) !== 0;
      const axisValue = (pos: number, len: number): number => {
        const half = Math.trunc(len / 2);
        const ramp = (i: number, count: number): number =>
          count <= 1 ? 255 : Math.trunc((Math.max(0, Math.min(i, count - 1)) * 255) / (count - 1));
        const v = pos < half ? ramp(pos, half) : ramp(pos - half, Math.trunc((len + 1) / 2));
        return invert ? v : 255 - v;
      };
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          values[y * width + x] = mode === 0 ? axisValue(y, height) : axisValue(x, width);
        }
      }
      return {softness, width, height, values};
    }
    case 140: {
      // Pillar2 #853 (0x6550d0, reached via dispatcher 0x6277c0 byte-table
      // type 140 -> block 0x628959 -> wrapper 0x655490): quadrant mask.
      // invert = options[1]!=0 (dispatcher pushes [esi+0xc]!=0). The native
      // builder blits four 1-D ramps trunc(i*255/(count-1)) (signed idiv,
      // 255 when count<=1): top-left floor(w/2)x1 strip repeated down
      // floor(h/2) rows (cmovnel at 0x6551e1: invert->ramp), bottom-right
      // ceil(w/2)x1 strip (cmovel at 0x6552c3: invert->255-ramp), top-right
      // 1xfloor(h/2) vertical strip from 0x653540 mode 0 (cmovnel at
      // 0x653623: invert->ramp), bottom-left 1xceil(h/2) strip (cmovel at
      // 0x655400: invert->255-ramp).
      if (width <= 0 || height <= 0) return undefined;
      const invert = opt(1, 0) !== 0;
      const wLeft = Math.trunc(width / 2);
      const wRight = Math.trunc((width + 1) / 2);
      const hTop = Math.trunc(height / 2);
      const hBottom = Math.trunc((height + 1) / 2);
      const ramp = (i: number, count: number): number =>
        count <= 1 ? 255 : Math.trunc((Math.max(0, Math.min(i, count - 1)) * 255) / (count - 1));
      // TL/TR strips: invert -> ramp, else 255-ramp (cmovnel).
      // BL/BR strips: invert -> 255-ramp, else ramp (cmovel).
      const senseA = (i: number, count: number) => (invert ? ramp(i, count) : 255 - ramp(i, count));
      const senseB = (i: number, count: number) => (invert ? 255 - ramp(i, count) : ramp(i, count));
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          values[y * width + x] =
            x < wLeft
              ? y < hTop
                ? senseA(x, wLeft)
                : senseB(y - hTop, hBottom)
              : y < hTop
                ? senseA(y, hTop)
                : senseB(x - wLeft, wRight);
        }
      }
      return {softness, width, height, values};
    }
    case 150: {
      // Checker / pattern tiled mask (0x64ce00)
      const tile = Math.max(4, Math.min(128, opt(1, 32) || 32));
      const reverse = Boolean(opt(2, 0));
      for (let y = 0; y < height; y++) {
        const ty = Math.floor(y / tile);
        const ly = (y % tile) / Math.max(1, tile - 1);
        for (let x = 0; x < width; x++) {
          const tx = Math.floor(x / tile);
          const lx = (x % tile) / Math.max(1, tile - 1);
          const parity = (tx + ty) & 1;
          const base = parity * 0.5 + ((lx + ly) / 2) * 0.5;
          const v = clamp255(base * 255);
          values[y * width + x] = reverse ? v : 255 - v;
        }
      }
      return {softness, width, height, values};
    }
    case 82: {
      // Pillar2 #195 (0x652ed0): square-ring (Chebyshev) ramp. Center
      // (trunc(w/2)-1, trunc(h/2)-1) (decl after sarl at 0x652f31/652ef3),
      // R = max(|cx|,|w-cx|,|cy|,|h-cy|) (max chain 0x652f35-0x652fb9),
      // alpha = trunc(clamp(step,0,R)*255/R) signed idiv, blitter flips
      // when invert (options[1]) at 0x658d47. Non-positive dims return 0.
      if (width <= 0 || height <= 0) return undefined;
      const invert = Boolean(opt(1, 0));
      const ringCx = Math.trunc(width / 2) - 1;
      const ringCy = Math.trunc(height / 2) - 1;
      const ringR = Math.max(
        Math.abs(ringCx),
        Math.abs(width - ringCx),
        Math.abs(ringCy),
        Math.abs(height - ringCy),
      );
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const step = Math.max(Math.abs(x - ringCx), Math.abs(y - ringCy));
          const v = ringR > 0 ? Math.trunc((Math.min(step, ringR) * 255) / ringR) : 255;
          values[y * width + x] = invert ? 255 - v : v;
        }
      }
      return {softness, width, height, values};
    }
    case 50:
    case 230:
    case 231:
    case 300:
    case 301: {
      // Native non-mask transition families (renderer dispatch 0x628c40):
      // 50 -> 0x6299d0, 200/300/301 -> 0x62a360 -> 0x62a550,
      // 214/210..215 -> 0x62b5f0, 220 -> 0x629ce0, 221 -> 0x629f70,
      // 230/231 -> 0x62d140 -> 0x62d420, 240..243 -> 0x62c540.
      // These CPU rasters preserve the native direction/invert option
      // polarity (opt0 direction/reverse, opt1 tile/size) so the mask
      // composite reveals from the same edge as the D3D9 transition.
      const direction = type === 50 || type === 230 || type === 231 ? opt(1, 0) : opt(0, 0);
      const dir = direction & 3;
      const widthScale = Math.max(1, Math.abs(opt(1, 0)) || 1);
      for (let y = 0; y < height; y++) {
        const ny = height > 1 ? y / (height - 1) : 0;
        for (let x = 0; x < width; x++) {
          const nx = width > 1 ? x / (width - 1) : 0;
          let t: number;
          if (type === 230 || type === 231) {
            // split / curtain: two halves meet at the centre; opt0/opt1
            // select vertical/horizontal and invert the edge.
            const vertical = (direction & 1) === 0;
            const presetOption = opt(0, 0);
            if (presetOption === 0) {
              // Low-device/pinned split/curtain reduction for option[0] 0.
              const along = vertical ? nx : ny;
              t = Math.abs(along - 0.5) * 2;
              if ((direction & 2) !== 0) t = 1 - t;
            } else {
              // Native 0x62d420 preset table 0x62da54/0x62da7c: option[0]
              // selects the strip preset (clamped to the 10-entry table);
              // vertical selects the strip orientation, and the 231 opt1
              // / 230 opt1 bit 1 invert the sweep polarity. Preset span
              // drives the strip overlap/stagger.
              const clampedPreset = Math.max(1, Math.min(9, presetOption));
              const strips = clampedPreset + 1;
              const preset = siglusBlindPreset(clampedPreset);
              const overlap = Math.max(0, Math.min(1, preset.span * 2));
              const along = vertical ? nx : ny;
              const across = vertical ? ny : nx;
              const stripIndex = Math.min(strips - 1, Math.floor(across * strips));
              const stagger = (stripIndex / Math.max(1, strips - 1)) * overlap;
              const local = Math.max(0, Math.min(1, along * (1 + overlap) - stagger));
              const invert = type === 230 ? (direction & 2) !== 0 : (direction & 1) !== 0;
              t = invert ? 1 - local : local;
            }
          } else if (type === 301) {
            // slide/scroll: opt0 axis/edge, opt1 travel distance in pixels.
            const span = Math.max(1, height);
            const frac = (widthScale % span) / span;
            t = dir === 0 ? nx : dir === 1 ? 1 - nx : dir === 2 ? ny : 1 - ny;
            t = Math.min(1, Math.max(0, t - frac * 0));
          } else {
            t = dir === 0 ? nx : dir === 1 ? 1 - nx : dir === 2 ? ny : 1 - ny;
          }
          values[y * width + x] = 255 - clamp255(t * 255);
        }
      }
      return {
        softness: type === 50 ? softness : type === 230 || type === 231 ? Math.max(0, softness) : 0,
        width,
        height,
        values,
      };
    }
    case 71:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79: {
      // Sector/tiled fan variants 0x6280b0/0x62814f/0x628187/0x6281c1..
      // (handlers dispatch to 0x655e70/0x656440/0x656630/0x652820
      // builders): opt1 quadrant, opt2 reverse, otherwise tile the
      // 60-family fan at the stage centre.
      const quadrant = Math.max(0, Math.min(3, opt(1, 0)));
      const reverse = opt(2, 0) !== 0;
      const base = fanWipeMask(width, height, {softness, quadrant, reverse});
      const fold = (type - 70) & 3;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const sx = fold & 1 ? width - 1 - x : x;
          const sy = fold & 2 ? height - 1 - y : y;
          values[y * width + x] = base[sy * width + sx]!;
        }
      return {softness, width, height, values};
    }
    case 90:
    case 91:
    case 92:
    case 93: {
      // Patterned dissolve 0x656820/0x656a00/0x656be0/0x656dd0:
      // same 4x4 row tables as the 20-family, with tile [1,128] and
      // opt3 selector / opt4 reverse.
      const table = WIPE_PATTERN_TABLES[20 + ((type - 90) % 3)]!;
      const tileW = Math.max(1, Math.min(128, opt(1, 0)));
      const tileH = Math.max(1, Math.min(128, opt(2, 0)));
      const sel = opt(3, 0);
      const row = table[sel >= 0 && sel < 8 ? sel : 0]!;
      const reverse = opt(4, 0) !== 0;
      for (let y = 0; y < height; y++) {
        const cy = Math.floor(y / tileH) % 4;
        for (let x = 0; x < width; x++) {
          const cx = Math.floor(x / tileW) % 4;
          const v = row[cy * 4 + cx]!;
          values[y * width + x] = reverse ? 255 - v : v;
        }
      }
      return {softness, width, height, values};
    }
    case 111: {
      // 0x653cc0 diagonal quadrant-complement variant of type 110
      const dir = opt(1, 0) & 3;
      const reverse = opt(2, 0) !== 0;
      for (let y = 0; y < height; y++) {
        const ny = height > 1 ? y / (height - 1) : 0;
        for (let x = 0; x < width; x++) {
          const nx = width > 1 ? x / (width - 1) : 0;
          const a = dir === 0 || dir === 2 ? nx : 1 - nx;
          const b = dir === 0 || dir === 1 ? ny : 1 - ny;
          const v = clamp255(((a + b) / 2) * 255);
          values[y * width + x] = reverse ? v : 255 - v;
        }
      }
      return {softness, width, height, values};
    }
    case 121:
    case 122: {
      // 0x6543a0/0x654850 split/curtain variants: centre-out or
      // edge-in two-sided linear ramp; opt1/opt2 choose axis/invert.
      const horizontal = (opt(1, 0) & 1) === 0;
      const invert = (opt(2, 0) & 1) !== 0;
      for (let y = 0; y < height; y++) {
        const ny = height > 1 ? y / (height - 1) : 0;
        for (let x = 0; x < width; x++) {
          const nx = width > 1 ? x / (width - 1) : 0;
          const v = Math.abs((horizontal ? nx : ny) - 0.5) * 2;
          values[y * width + x] = invert ? clamp255(v * 255) : 255 - clamp255(v * 255);
        }
      }
      return {softness, width, height, values};
    }
    case 130:
    case 131:
    case 132: {
      // 0x654a50/0x654ed0/0x654fc0 radial/box variants; opt1 reverse.
      const reverse = opt(1, 0) !== 0;
      const maxR = Math.hypot(cx, cy) || 1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const t =
            type === 130
              ? Math.hypot(dx, dy) / maxR
              : type === 131
                ? Math.max(Math.abs(dx), Math.abs(dy)) / Math.max(cx || 1, cy || 1)
                : (Math.abs(dx) / (cx || 1) + Math.abs(dy) / (cy || 1)) / 2;
          const v = clamp255(t * 255);
          values[y * width + x] = reverse ? v : 255 - v;
        }
      }
      return {softness, width, height, values};
    }
    case 141:
    case 142: {
      // 0x6557d0/0x655ae0 quadrant-ramp variants of type 140.
      const invert = opt(1, 0) !== 0;
      const wLeft = Math.trunc(width / 2);
      const wRight = Math.trunc((width + 1) / 2);
      const hTop = Math.trunc(height / 2);
      const hBottom = Math.trunc((height + 1) / 2);
      const ramp = (i: number, count: number): number =>
        count <= 1 ? 255 : Math.trunc((Math.max(0, Math.min(i, count - 1)) * 255) / (count - 1));
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const left = x < wLeft;
          const top = y < hTop;
          const value =
            type === 141
              ? ramp(left ? x : x - wLeft, left ? wLeft : wRight)
              : ramp(top ? y : y - hTop, top ? hTop : hBottom);
          values[y * width + x] = invert ? 255 - value : value;
        }
      }
      return {softness, width, height, values};
    }
    case 151:
    case 152: {
      // 0x6570b0/0x6571d0 tiled quadrant/checker variants; opt1 tile,
      // opt2 reverse.
      const tile = Math.max(4, Math.min(128, opt(1, 32) || 32));
      const reverse = Boolean(opt(2, 0));
      for (let y = 0; y < height; y++) {
        const ty = Math.floor(y / tile);
        const ly = y % tile;
        for (let x = 0; x < width; x++) {
          const tx = Math.floor(x / tile);
          const lx = x % tile;
          const parity = (tx + ty) & 1;
          const lv =
            type === 151
              ? (lx + ly) / Math.max(1, (tile - 1) * 2)
              : (tile - 1 - lx + ly) / Math.max(1, (tile - 1) * 2);
          const v = clamp255((0.5 * parity + 0.5 * lv) * 255);
          values[y * width + x] = reverse ? v : 255 - v;
        }
      }
      return {softness, width, height, values};
    }
    case 220:
    case 221: {
      // Wave shader wipe (0x629ce0 / 0x629f70 -> 0x62a200). Native
      // options: opt0 selects the phase axis (0 -> height/Y, !=0 ->
      // width/X, 0x62a2ee..0x62a353), opt1 is the wave period divisor
      // clamped to >= 1 (0x62a240/0x62a2f0), opt2/opt3 are shader
      // constants (state+0x104/+0x108), and type 221 opt4 reverses the
      // progress clock (state+0x10c = 1-p, 0x62a25e..0x62a275).
      writeWaveWipeMask(type, width, height, options, effectiveDeviceLevel, values);
      return {softness: Math.max(0.25, softness), width, height, values};
    }
    default:
      return undefined;
  }
}

/**
 * Generate the procedural/raster mask for a native wipe type.
 *
 * `deviceLevel` defaults to 1 so the long-standing low-device contract
 * (0x6b35c0: 220 -> 221 with option[4] = 0 and 240/241/242/243 -> 214)
 * remains byte-identical for existing callers/tests. Pass 2 (the native
 * high-level path) to keep type 220 on its own shader reduction and to
 * generate the 240..243 split/curtain/shutter/tile geometry.
 */
export function proceduralWipeMask(
  type: number,
  width: number,
  height: number,
  options: readonly number[] = [],
  deviceLevel = 1,
): CustomMaskWipe | undefined {
  const mask = proceduralWipeMaskCore(type, width, height, options, deviceLevel);
  if (!mask) return undefined;
  const nativeOptions = Object.freeze(
    Array.from({length: options.length}, (_, index) => Number(options[index] ?? 0) | 0),
  );
  return Object.assign(mask, {
    nativeType: Math.trunc(type),
    nativeOptions,
    nativeDeviceLevel: Number(deviceLevel) >= 2 ? 2 : 1,
  });
}

// The native mode-60 generator (0x646ab0, 0x646da0) uses a different
// integer origin for each quadrant and assigns 64 values to each sweep.
export function fanWipeMask(
  width: number,
  height: number,
  {quadrant, reverse}: FanWipe,
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const raster = createFanWipeRaster(width, height, mask);
  const x = Math.floor(width / 2);
  const y = Math.floor(height / 2);
  const radius = Math.floor(Math.SQRT2 * (Math.max(x, y) + 64));
  const centers: Point[] = [
    [x - 1, y - 1],
    [x, y - 1],
    [x, y],
    [x - 1, y],
  ];
  const axes: Point[] = [
    [-1, 0],
    [0, -1],
    [1, 0],
    [0, 1],
  ];
  for (let band = 0; band < 4; band++) {
    const index = (quadrant + band) % 4;
    const [cx, cy] = centers[index]!;
    const [dx, dy] = axes[index]!;
    let previous: Point | undefined;
    for (let step = 0; step < 64; step++) {
      // The PE converts degrees with its stored 3.1415 constant.
      const angle = (3.1415 / 2) * (step / 63);
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      const next: Point = [
        cx + Math.trunc(radius * (dx * cos - dy * sin) + 0.5),
        cy + Math.trunc(radius * (dy * cos + dx * sin) + 0.5),
      ];
      const level = band * 64 + step;
      if (previous && (previous[0] !== next[0] || previous[1] !== next[1])) {
        const alpha = reverse ? level : 255 - level;
        if (raster) raster.triangle([cx, cy], previous, next, alpha);
        else fillTriangle(mask, width, height, [cx, cy], previous, next, alpha);
      }
      previous = next;
    }
  }
  raster?.finish();
  return mask;
}

function fillTriangle(
  mask: Uint8Array,
  width: number,
  height: number,
  origin: Point,
  first: Point,
  second: Point,
  level: number,
): void {
  const edges = [
    [origin, first],
    [first, second],
    [second, origin],
  ] as const;
  const top = Math.max(0, Math.min(origin[1], first[1], second[1]));
  const bottom = Math.min(height - 1, Math.max(origin[1], first[1], second[1]));
  for (let y = top; y <= bottom; y++) {
    let left = width;
    let right = -1;
    for (const [[x0, y0], [x1, y1]] of edges) {
      if (y < Math.min(y0, y1) || y > Math.max(y0, y1)) continue;
      if (y0 === y1) {
        left = Math.min(left, x0, x1);
        right = Math.max(right, x0, x1);
      } else {
        const x = x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    left = Math.max(0, Math.round(left));
    right = Math.min(width - 1, Math.round(right));
    if (right >= left) mask.fill(level, y * width + left, y * width + right + 1);
  }
}
