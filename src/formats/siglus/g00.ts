import {byteDataView, checkRange} from '../../core/binary.js';
import {unpackSiglusLz, xorCycle} from './compression.js';
import {imageXor} from './tables.js';

export interface G00Frame {
  width: number;
  height: number;
  x: number;
  y: number;
  bgra: Uint8Array<ArrayBuffer>;
  centerX: number;
  centerY: number;
  contentBounds?: [left: number, top: number, right: number, bottom: number];
}

function swapRedBlue(pixel: number): number {
  return (pixel & 0xff00ff00) | ((pixel & 0xff) << 16) | ((pixel >>> 16) & 0xff);
}

function copyRgba(source: DataView, start: number, target: DataView, dest: number, bytes: number): void {
  for (const end = start + bytes; start < end; start += 4, dest += 4) {
    target.setUint32(dest, swapRedBlue(source.getUint32(start, true)), true);
  }
}

function pixelBytes(width: number, height: number): number {
  if (width <= 0 || height <= 0 || width * height > 67_108_864)
    throw new Error('Invalid G00 dimensions');
  return width * height * 4;
}

/** The decoded atlas and its header, transferable without copying the pixels. */
export interface G00Resource {
  readonly type: number;
  readonly width: number;
  readonly height: number;
  readonly count: number;
  readonly data: Uint8Array<ArrayBuffer>;
}

export function decodeG00(bytes: Uint8Array): G00Resource {
  if (bytes.length < 5) throw new Error('Truncated G00 header');
  const view = byteDataView(bytes);
  const type = view.getUint8(0);
  const width = view.getUint16(1, true);
  const height = view.getUint16(3, true);
  // Native file-set leaf 0x6f1150: type is an equality chain 0/1/2/3 — every
  // other byte (4-255) returns success immediately with an untouched (empty)
  // cut vector; the atlas leaf 0x6f1420 mirrors this (cmp 3 jne epilogue).
  if (type >= 4) {
    checkRange(bytes.length, 5, 1);
    return {type, width, height, count: 0, data: new Uint8Array(0)};
  }
  pixelBytes(width, height);
  // Native 1.1.141.3 0x6f1186/0x6f11e7: Type 2 cut count is signed int32 (<= 0 -> 0 cuts).
  if (type === 2 && bytes.length < 9) throw new Error('Truncated G00 header');
  const count = type === 2 ? Math.max(0, view.getInt32(5, true)) : 1;
  const start = type === 2 ? 9 + count * 24 : 5;
  checkRange(bytes.length, start, 1);
  const payload = bytes.subarray(start);
  let data: Uint8Array<ArrayBuffer>;
  if (type === 3) {
    data = new Uint8Array(payload);
    xorCycle(data, imageXor);
  } else data = unpackSiglusLz(payload, type === 0);
  return {type, width, height, count, data};
}

/** Keeps decompressed cut data and expands only the requested frame. */
export class G00Image {
  readonly type: number;
  readonly width: number;
  readonly height: number;
  readonly count: number;
  private readonly data: Uint8Array<ArrayBuffer>;

  constructor(source: Uint8Array | G00Resource) {
    const {type, width, height, count, data} = ArrayBuffer.isView(source)
      ? decodeG00(source)
      : source;
    this.type = type;
    this.width = width;
    this.height = height;
    this.count = count;
    this.data = data;
  }

  jpeg(): Uint8Array<ArrayBuffer> {
    if (this.type !== 3) throw new Error('G00 does not contain JPEG data');
    return this.data;
  }

  frame(index: number): G00Frame {
    const {pixels, ...frame} = this.expandFrame(index, false);
    return {...frame, bgra: pixels};
  }

  /** Expand directly into the channel order used by browser ImageData. */
  rgbaFrame(index: number): Omit<G00Frame, 'bgra'> & {rgba: Uint8ClampedArray<ArrayBuffer>} {
    const {pixels, ...frame} = this.expandFrame(index, true);
    return {...frame, rgba: new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength)};
  }

  private expandFrame(index: number, rgba: boolean): Omit<G00Frame, 'bgra'> & {pixels: Uint8Array<ArrayBuffer>} {
    if (!Number.isInteger(index) || index < 0 || index >= this.count || this.type === 3)
      throw new Error(`Invalid G00 frame ${index}`);
    const width = this.width;
    const height = this.height;
    const size = pixelBytes(width, height);
    if (this.type === 0) {
      // Native 1.1.141.3 0x6f1476..0x6f1507: copies width*height dwords from the start of the
      // decompressed buffer, tolerating trailing padding bytes.
      if (this.data.length < size) throw new Error('Invalid G00 pixel data length');
      let pixels = this.data.length === size ? this.data : this.data.subarray(0, size);
      if (rgba) {
        pixels = new Uint8Array(size);
        copyRgba(byteDataView(this.data), 0, byteDataView(pixels), 0, size);
      }
      return {width, height, x: 0, y: 0, centerX: 0, centerY: 0, pixels};
    }
    const view = byteDataView(this.data);
    if (this.type === 1) {
      if (this.data.length < 2) throw new Error('Truncated G00 palette header');
      const paletteSize = view.getUint16(0, true);
      const pixels = 2 + paletteSize * 4;
      const count = size >>> 2;
      checkRange(this.data.length, pixels, count);
      const output = new Uint8Array(size);
      const outputView = byteDataView(output);
      for (let i = 0; i < count; i++) {
        const color = this.data[pixels + i]!;
        // Native expansion (0x6f15a0/0x6f15a8) loads palette[color] with no
        // bounds check against paletteSize — out-of-range indices read the
        // contiguous index-stream bytes that follow the palette. TS keeps a
        // safe in-buffer bound instead of rejecting the stream.
        const paletteOffset = 2 + color * 4;
        if (paletteOffset + 4 > this.data.length) throw new Error('Invalid G00 palette index');
        const entry = view.getUint32(paletteOffset, true);
        outputView.setUint32(i * 4, rgba ? swapRedBlue(entry) : entry, true);
      }
      return {width, height, x: 0, y: 0, centerX: 0, centerY: 0, pixels: output};
    }
    // Native C_g00::set_data (0x6f11f6..0x6f1230) checks index < tableCount (dword [data+0])
    // and skips empty entries where offset == 0 || length == 0; deduplicated cuts store -N length.
    if (this.data.length < 4 || index >= view.getInt32(0, true) || 4 + index * 8 + 8 > this.data.length)
      return {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0, pixels: new Uint8Array(4)};
    const offset = view.getUint32(4 + index * 8, true);
    // Native 0x6de3bc checks length != 0; deduplicated Type 2 cuts store negative signed length (-N).
    const length = Math.abs(view.getInt32(8 + index * 8, true));
    if (!offset || !length)
      return {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0, pixels: new Uint8Array(4)};
    checkRange(this.data.length, offset, length);
    const block = this.data.subarray(offset, offset + length);
    if (block.length < 116) throw new Error('Truncated G00 cut');
    const cut = byteDataView(block);
    const chips = cut.getUint16(2, true);
    const w = cut.getInt32(28, true);
    const h = cut.getInt32(32, true);
    const cutSize = pixelBytes(w, h);
    // Validate every chip header and pixel range before allocating the cut,
    // so a corrupt header cannot trigger a huge allocation before failing.
    let p = 116;
    for (let i = 0; i < chips; i++) {
      checkRange(block.length, p, 92);
      const left = cut.getUint16(p, true);
      const top = cut.getUint16(p + 2, true);
      const cw = cut.getUint16(p + 6, true);
      const ch = cut.getUint16(p + 8, true);
      if (left + cw > w || top + ch > h) throw new Error('G00 chip outside cut');
      p += 92;
      const chipBytes = cw * ch * 4;
      checkRange(block.length, p, chipBytes);
      p += chipBytes;
    }
    const pixels = new Uint8Array(cutSize);
    const rgbaView = rgba ? byteDataView(pixels) : undefined;
    p = 116;
    for (let i = 0; i < chips; i++) {
      const left = cut.getUint16(p, true);
      const top = cut.getUint16(p + 2, true);
      const cw = cut.getUint16(p + 6, true);
      const ch = cut.getUint16(p + 8, true);
      p += 92;
      const chipBytes = cw * ch * 4;
      if (left === 0 && cw === w) {
        const dest = top * w * 4;
        if (rgbaView) copyRgba(cut, p, rgbaView, dest, chipBytes);
        else pixels.set(block.subarray(p, p + chipBytes), dest);
      } else {
        const rowBytes = cw * 4;
        const dstStride = w * 4;
        let src = p;
        let dst = (top * w + left) * 4;
        for (let row = 0; row < ch; row++) {
          if (rgbaView) copyRgba(cut, src, rgbaView, dst, rowBytes);
          else pixels.set(block.subarray(src, src + rowBytes), dst);
          src += rowBytes;
          dst += dstStride;
        }
      }
      p += chipBytes;
    }
    const left = cut.getInt32(4, true);
    const top = cut.getInt32(8, true);
    const contentWidth = cut.getInt32(12, true);
    const contentHeight = cut.getInt32(16, true);
    return {
      width: w,
      height: h,
      x: 0,
      y: 0,
      centerX: cut.getInt32(20, true),
      centerY: cut.getInt32(24, true),
      contentBounds: [left, top, left + contentWidth, top + contentHeight],
      pixels,
    };
  }
}
