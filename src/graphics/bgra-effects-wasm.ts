import {instantiateEmbeddedWasm} from '../core/wasm.js';
import {BGRA_EFFECTS_WASM_BINARY} from './bgra-effects-wasm-binary.js';

interface BgraEffects extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  bgra_luminance_mask: (source: number, output: number, pixels: number, reverse: number) => void;
  present_bgrx: (
    source: number,
    destination: number,
    width: number,
    height: number,
    stride: number,
  ) => number;
  normal_blend: (
    source: number,
    destination: number,
    width: number,
    height: number,
    stride: number,
    opacity: number,
    masked: number,
  ) => void;
  transition_bgra: (
    first: number,
    second: number,
    width: number,
    height: number,
    weight: number,
    sse: number,
  ) => void;
  transition_bgra_into: (
    first: number,
    second: number,
    output: number,
    width: number,
    height: number,
    weight: number,
    sse: number,
  ) => void;
  rule_blend: (
    source: number,
    destination: number,
    rule: number,
    weights: number,
    width: number,
    height: number,
    stride: number,
    opacity: number,
    masked: number,
  ) => void;
  table_blend: (
    source: number,
    destination: number,
    table: number,
    width: number,
    height: number,
    stride: number,
    opacity: number,
    masked: number,
    mode: number,
  ) => void;
  lanczos_pass: (
    source: number,
    destination: number,
    lines: number,
    count: number,
    lineIn: number,
    tapIn: number,
    lineOut: number,
    stepOut: number,
    starts: number,
    samples: number,
    weights: number,
    totals: number,
    outputsOuter: number,
  ) => void;
  bilinear: (
    source: number,
    count: number,
    stride: number,
    destination: number,
    width: number,
    height: number,
    columns: number,
    xWeights: number,
    rows: number,
    yWeights: number,
    scratch: number,
    cachedRows: number,
    sse: number,
  ) => void;
}

const MIN_PIXELS = 65536;
/** A resident target needs no staging, so smaller blends already gain from the kernel. */
const RESIDENT_MIN_PIXELS = 1024;
const MASK_BAND_PIXELS = 256 * 1024;
/** Bytes of each image staged per transition band. */
const TRANSITION_BAND = 128 * 1024;
const MAX_SCRATCH = 128 * 1024 * 1024;
const page = 65536;
interface ScratchOwner {
  kernel?: BgraEffects | null;
  source?: {bytes: WeakRef<Uint8Array>; revision: number};
}
const blendMemory: ScratchOwner = {};
const maskMemory: ScratchOwner = {};
const scaleMemory: ScratchOwner = {};
const rowCacheMemory: ScratchOwner = {};
const transitionMemory: ScratchOwner = {};
const lanczosMemory: ScratchOwner = {};
/** Largest pair of whole transition inputs kept staged between calls. */
const MAX_STAGED_TRANSITION = 32 * 1024 * 1024;
interface StagedTransitionInput {
  bytes: WeakRef<Uint8Array>;
  revision: number;
  offset: number;
  stride: number;
  at: number;
  length: number;
  row: number;
}
const stagedTransition: [StagedTransitionInput?, StagedTransitionInput?] = [];
interface ScaleGeometry {
  bytes: WeakRef<Uint8Array>;
  revision: number;
  stride: number;
  rows: number;
  axis: readonly [number, number, number];
}
let previousScale: ScaleGeometry | undefined;
let cachedScale: ScaleGeometry | undefined;

function sameScale(
  previous: ScaleGeometry | undefined,
  bytes: Uint8Array,
  revision: number,
  stride: number,
  rows: number,
  axis: ScaleGeometry['axis'],
): boolean {
  return (
    previous?.revision === revision &&
    previous.bytes.deref() === bytes &&
    previous.stride === stride &&
    previous.rows === rows &&
    previous.axis[0] === axis[0] &&
    previous.axis[1] === axis[1] &&
    previous.axis[2] === axis[2]
  );
}

/** Synchronous operations share scratch, with no views retained across a grow. */
function workspace(owner: ScratchOwner, sizes: readonly number[]) {
  if (owner.kernel === undefined)
    owner.kernel =
      (instantiateEmbeddedWasm(BGRA_EFFECTS_WASM_BINARY)?.exports as BgraEffects | undefined) ??
      null;
  const kernel = owner.kernel;
  if (!kernel) return null;
  let end = Number(kernel.__heap_base.value);
  if (!Number.isSafeInteger(end) || end < 0) return null;
  const offsets: number[] = [];
  for (const size of sizes) {
    if (!Number.isSafeInteger(size) || size < 0) return null;
    const start = Math.ceil(end / 16) * 16;
    end = start + size;
    offsets.push(start);
  }
  if (!Number.isSafeInteger(end) || end > MAX_SCRATCH) return null;
  const memory = kernel.memory;
  if (end > memory.buffer.byteLength) {
    try {
      memory.grow(Math.ceil((end - memory.buffer.byteLength) / page));
    } catch {
      return null;
    }
  }
  return {kernel, buffer: memory.buffer, offsets};
}

const residentTargets = new WeakMap<Uint8Array, NonNullable<ReturnType<typeof workspace>>>();

/** Convert a large custom wipe image to its one-channel luminance mask. */
export function bgraLuminanceMask(bgra: Uint8Array, output: Uint8Array, reverse: boolean): boolean {
  if (
    !(bgra instanceof Uint8Array) ||
    !(output instanceof Uint8Array) ||
    output.length < MIN_PIXELS ||
    bgra.length < output.length * 4 ||
    bgra.buffer === output.buffer
  )
    return false;
  const band = Math.min(MASK_BAND_PIXELS, output.length);
  const stage = workspace(maskMemory, [band * 4, band]);
  if (!stage) return false;
  const [sourceAt, outputAt] = stage.offsets;
  const source = new Uint8Array(stage.buffer, sourceAt!, band * 4);
  const mask = new Uint8Array(stage.buffer, outputAt!, band);
  for (let offset = 0; offset < output.length; offset += band) {
    const count = Math.min(band, output.length - offset);
    source.set(bgra.subarray(offset * 4, (offset + count) * 4));
    stage.kernel.bgra_luminance_mask(sourceAt!, outputAt!, count, Number(reverse));
    output.set(count === band ? mask : mask.subarray(0, count), offset);
  }
  return true;
}

/** Give a large compositor target a fixed backing buffer and private blend scratch. */
export function allocateBgraTarget(length: number): Uint8Array | null {
  if (!Number.isSafeInteger(length) || length < MIN_PIXELS * 4 || length > 16 * 1024 * 1024)
    return null;
  const stage = workspace({}, [length, length, length, 1024, length]);
  if (!stage) return null;
  const target = new Uint8Array(stage.buffer, stage.offsets[1]!, length);
  residentTargets.set(target, stage);
  return target;
}

/** View an RGBA display buffer beside its BGRA source in fixed linear memory. */
export function bgraDisplayFrame(bytes: Uint8Array, width: number, height: number) {
  const stage = residentTargets.get(bytes);
  if (
    !stage ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    height > 0xffff ||
    width * height * 4 !== bytes.length ||
    !Number.isSafeInteger(width * height)
  )
    return null;
  const output = stage.offsets[4]!;
  return {
    pixels: new Uint8ClampedArray(stage.buffer, output, bytes.length),
    update(left: number, top: number, columns: number, rows: number): number {
      if (
        !Number.isSafeInteger(left) ||
        !Number.isSafeInteger(top) ||
        !Number.isSafeInteger(columns) ||
        !Number.isSafeInteger(rows) ||
        left < 0 ||
        top < 0 ||
        columns <= 0 ||
        rows <= 0 ||
        left + columns > width ||
        top + rows > height
      )
        return 0;
      const offset = (top * width + left) * 4;
      return stage.kernel.present_bgrx(
        bytes.byteOffset + offset,
        output + offset,
        columns,
        rows,
        width,
      );
    },
  };
}

export function cloneBgraTarget(bytes: Uint8Array, offset: number, length: number): Uint8Array {
  const copy =
    residentTargets.has(bytes) &&
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(length) &&
    offset >= 0 &&
    length > 0 &&
    Number.isSafeInteger(offset + length) &&
    offset + length <= bytes.length
      ? allocateBgraTarget(length)
      : null;
  if (!copy) return bytes.slice(offset, offset + length);
  copy.set(bytes.subarray(offset, offset + length));
  return copy;
}

function pack(
  target: Uint8Array,
  source: Uint8Array,
  start: number,
  stride: number,
  rowBytes: number,
): void {
  if (stride === rowBytes) target.set(source.subarray(start, start + target.length));
  else
    for (let i = 0; i < target.length; i += rowBytes, start += stride)
      target.set(source.subarray(start, start + rowBytes), i);
}

function unpack(
  target: Uint8Array,
  source: Uint8Array,
  start: number,
  stride: number,
  rowBytes: number,
): void {
  if (stride === rowBytes) target.set(source, start);
  else
    for (let i = 0; i < source.length; i += rowBytes, start += stride)
      target.set(source.subarray(i, i + rowBytes), start);
}

interface BgraRegion {
  bytes: Uint8Array;
  offset: number;
  stride: number;
}

function positiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function validBgraRegion(
  region: BgraRegion,
  height: number,
  rowBytes: number,
): boolean {
  const {bytes, offset, stride} = region;
  if (
    !(bytes instanceof Uint8Array) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(stride) ||
    stride < rowBytes
  )
    return false;
  const end = offset + (height - 1) * stride + rowBytes;
  return Number.isSafeInteger(end) && end <= bytes.length;
}

function validPixelRegion(
  length: number,
  offset: number,
  stride: number,
  width: number,
  height: number,
): boolean {
  if (
    !positiveSafeInteger(width) ||
    !positiveSafeInteger(height) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(stride) ||
    stride < width
  )
    return false;
  const end = offset + (height - 1) * stride + width;
  const bytes = end * 4;
  return Number.isSafeInteger(end) && Number.isSafeInteger(bytes) && bytes <= length;
}

function validRuleWeights(weights: Int32Array): boolean {
  if (!weights || weights.length !== 256) return false;
  for (let i = 0; i < 256; i++) {
    const value = weights[i]!;
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0xffff) return false;
  }
  return true;
}

function validLanczosTaps(
  taps: LanczosTaps,
  outputs: number,
  lineSamples: number,
): boolean {
  const {starts, samples, weights, totals} = taps;
  if (
    !(starts instanceof Uint32Array) ||
    !(samples instanceof Uint32Array) ||
    !(weights instanceof Int32Array) ||
    !(totals instanceof Int32Array) ||
    starts.length < outputs + 1 ||
    totals.length < outputs
  )
    return false;
  const length = starts[outputs]!;
  if (length > samples.length || length > weights.length) return false;
  for (let i = 0; i < outputs; i++) {
    const from = starts[i]!,
      to = starts[i + 1]!;
    if (from > to || to > length) return false;
    for (let t = from; t < to; t++) {
      const sample = samples[t]!;
      if (sample >= lineSamples) return false;
    }
  }
  return true;
}

/**
 * A copy of `bytes`, taken at `revision` before they are written in place, takes over the
 * pixels the kernels staged from them, so a deferred reader of the copy is not staged again.
 */
export function rebindBgraSource(bytes: Uint8Array, revision: number, copy: Uint8Array): void {
  for (const owner of [scaleMemory, rowCacheMemory])
    if (owner.source?.revision === revision && owner.source.bytes.deref() === bytes)
      owner.source = {bytes: new WeakRef(copy), revision};
  for (const scale of new Set([previousScale, cachedScale]))
    if (scale?.revision === revision && scale.bytes.deref() === bytes)
      scale.bytes = new WeakRef(copy);
  for (const input of stagedTransition)
    if (input?.revision === revision && input.bytes.deref() === bytes)
      input.bytes = new WeakRef(copy);
}

/**
 * A transition repeated with new weights over unchanged inputs (a fade) keeps both whole
 * inputs staged, keyed by buffer and pixel revision; each band of the output is then a copy
 * of the staged first image that the kernel overwrites.
 */
function transitionStaged(
  first: BgraRegion,
  second: BgraRegion,
  target: BgraRegion,
  width: number,
  height: number,
  weight: number,
  sse: boolean,
  revisions: readonly [number, number],
): boolean {
  const row = width * 4,
    length = row * height;
  const rows = Math.min(height, Math.max(1, Math.floor(TRANSITION_BAND / row)));
  const stage = workspace(transitionMemory, [length, length, row * rows]);
  if (!stage) return false;
  const [a, b, o] = stage.offsets as [number, number, number];
  [first, second].forEach(({bytes, offset, stride}, slot) => {
    const at = slot ? b : a,
      staged = stagedTransition[slot];
    if (
      staged &&
      staged.revision === revisions[slot] &&
      staged.bytes.deref() === bytes &&
      staged.offset === offset &&
      staged.stride === stride &&
      staged.at === at &&
      staged.length === length &&
      staged.row === row
    )
      return;
    pack(new Uint8Array(stage.buffer, at, length), bytes, offset, stride, row);
    stagedTransition[slot] = {
      bytes: new WeakRef(bytes),
      revision: revisions[slot]!,
      offset,
      stride,
      at,
      length,
      row,
    };
  });
  for (let top = 0; top < height; top += rows) {
    const count = Math.min(rows, height - top),
      size = row * count;
    stage.kernel.transition_bgra_into(
      a + top * row,
      b + top * row,
      o,
      width,
      count,
      weight,
      Number(sse),
    );
    unpack(
      target.bytes,
      new Uint8Array(stage.buffer, o, size),
      target.offset + top * target.stride,
      target.stride,
      row,
    );
  }
  return true;
}

/** Stage disjoint transition inputs, preserving the paired midpoint and odd scalar tail. */
export function transitionBgra(
  first: BgraRegion,
  second: BgraRegion,
  target: BgraRegion,
  width: number,
  height: number,
  weight: number,
  sse: boolean,
  revisions?: readonly [number, number],
): boolean {
  if (!positiveSafeInteger(width) || !positiveSafeInteger(height)) return false;
  const pixels = width * height,
    row = width * 4;
  if (
    !Number.isSafeInteger(pixels) ||
    pixels < MIN_PIXELS ||
    !Number.isInteger(weight) ||
    weight < 1 ||
    weight > 256 ||
    !Number.isSafeInteger(row) ||
    target.bytes.buffer === first.bytes.buffer ||
    target.bytes.buffer === second.bytes.buffer
  )
    return false;
  if (
    !validBgraRegion(first, height, row) ||
    !validBgraRegion(second, height, row) ||
    !validBgraRegion(target, height, row)
  )
    return false;
  if (
    revisions &&
    first.bytes !== second.bytes &&
    row * height * 2 <= MAX_STAGED_TRANSITION &&
    transitionStaged(first, second, target, width, height, weight, sse, revisions)
  )
    return true;
  // Pixels are independent within a row, so bands of whole rows keep the staged copies in
  // cache instead of streaming every image through linear memory twice.
  const rows = Math.min(height, Math.max(1, Math.floor(TRANSITION_BAND / row)));
  const stage = workspace(blendMemory, [row * rows, row * rows]);
  if (!stage) return false;
  const [a, b] = stage.offsets as [number, number];
  for (let top = 0; top < height; top += rows) {
    const count = Math.min(rows, height - top),
      length = row * count;
    const out = new Uint8Array(stage.buffer, a, length);
    pack(out, first.bytes, first.offset + top * first.stride, first.stride, row);
    pack(
      new Uint8Array(stage.buffer, b, length),
      second.bytes,
      second.offset + top * second.stride,
      second.stride,
      row,
    );
    stage.kernel.transition_bgra(a, b, width, count, weight, Number(sse));
    unpack(target.bytes, out, target.offset + top * target.stride, target.stride, row);
  }
  return true;
}

/** Accelerate a validated, nonaliased normal layer blend with the native fixed-point weights. */
export function blendBgra(
  source: Uint8Array,
  si: number,
  sourceWidth: number,
  target: Uint8Array,
  di: number,
  targetWidth: number,
  width: number,
  height: number,
  opacity: number,
  masked: boolean,
  rule?: {readonly pixels: Uint8Array; readonly weights: Int32Array},
): boolean {
  if (
    !(source instanceof Uint8Array) ||
    !(target instanceof Uint8Array) ||
    !positiveSafeInteger(width) ||
    !positiveSafeInteger(height)
  )
    return false;
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels)) return false;
  if (!Number.isInteger(opacity) || opacity < 0 || opacity > 256) return false;
  if (
    !validPixelRegion(source.length, si, sourceWidth, width, height) ||
    !validPixelRegion(target.length, di, targetWidth, width, height)
  )
    return false;
  if (
    rule &&
    (!(rule.pixels instanceof Uint8Array) ||
      !validPixelRegion(rule.pixels.length, si, sourceWidth, width, height) ||
      !validRuleWeights(rule.weights))
  )
    return false;
  const resident = residentTargets.get(target);
  if (pixels < (resident ? RESIDENT_MIN_PIXELS : MIN_PIXELS)) return false;
  const length = pixels * 4,
    rowBytes = width * 4;
  const stage =
    resident ?? workspace(blendMemory, rule ? [length, length, length, 1024] : [length, length]);
  if (!stage) return false;
  const [input, output, ruleInput, weights] = stage.offsets as [number, number, number, number];
  const staged = resident ? null : new Uint8Array(stage.buffer, output, length);
  const destination = resident ? output + di * 4 : output;
  const stride = resident ? targetWidth : width;
  pack(new Uint8Array(stage.buffer, input, length), source, si * 4, sourceWidth * 4, rowBytes);
  if (staged) pack(staged, target, di * 4, targetWidth * 4, rowBytes);
  if (rule) {
    pack(
      new Uint8Array(stage.buffer, ruleInput, length),
      rule.pixels,
      si * 4,
      sourceWidth * 4,
      rowBytes,
    );
    new Int32Array(stage.buffer, weights, 256).set(rule.weights);
    stage.kernel.rule_blend(
      input,
      destination,
      ruleInput,
      weights,
      width,
      height,
      stride,
      opacity,
      Number(masked),
    );
  } else
    stage.kernel.normal_blend(input, destination, width, height, stride, opacity, Number(masked));
  if (staged) unpack(target, staged, di * 4, targetWidth * 4, rowBytes);
  return true;
}

/**
 * A validated, nonaliased layer blend through a per-channel function table
 * (`table[source * 256 + destination]`, 65536 bytes) without a rule. Mode 1 below full
 * opacity is the saturated scaled sum and mode 8 truncates its alpha product toward zero.
 */
export function tableBlendBgra(
  source: Uint8Array,
  si: number,
  sourceWidth: number,
  target: Uint8Array,
  di: number,
  targetWidth: number,
  width: number,
  height: number,
  opacity: number,
  masked: boolean,
  mode: number,
  table: Uint8Array,
): boolean {
  if (
    !(source instanceof Uint8Array) ||
    !(target instanceof Uint8Array) ||
    !positiveSafeInteger(width) ||
    !positiveSafeInteger(height)
  )
    return false;
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels)) return false;
  if (!Number.isInteger(opacity) || opacity < 0 || opacity > 256) return false;
  if (!Number.isSafeInteger(mode) || mode < 0 || mode > 18) return false;
  const resident = residentTargets.get(target);
  if (
    pixels < (resident ? RESIDENT_MIN_PIXELS : MIN_PIXELS) ||
    !(table instanceof Uint8Array) ||
    table.length !== 0x10000 ||
    !validPixelRegion(source.length, si, sourceWidth, width, height) ||
    !validPixelRegion(target.length, di, targetWidth, width, height)
  )
    return false;
  const length = pixels * 4,
    rowBytes = width * 4;
  // A resident target's rule scratch (at least 256 KiB) holds the table.
  const stage = resident ?? workspace(blendMemory, [length, length, 0x10000]);
  if (!stage) return false;
  const [input, output, tableInput] = stage.offsets as [number, number, number];
  const staged = resident ? null : new Uint8Array(stage.buffer, output, length);
  pack(new Uint8Array(stage.buffer, input, length), source, si * 4, sourceWidth * 4, rowBytes);
  if (staged) pack(staged, target, di * 4, targetWidth * 4, rowBytes);
  new Uint8Array(stage.buffer, tableInput, 0x10000).set(table);
  stage.kernel.table_blend(
    input,
    resident ? output + di * 4 : output,
    tableInput,
    width,
    height,
    resident ? targetWidth : width,
    opacity,
    Number(masked),
    mode,
  );
  if (staged) unpack(target, staged, di * 4, targetWidth * 4, rowBytes);
  return true;
}

/** Scale only the valid output rectangle; the caller clears the native borders separately. */
export function bilinearBgra(
  source: Uint8Array,
  stride: number,
  sourceRows: number,
  target: Uint8Array,
  targetWidth: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
  originX: number,
  originY: number,
  columns: Int32Array,
  weights: Uint8Array,
  rowPositions: Int32Array,
  sse: boolean,
  sourceRevision?: number,
  axis?: ScaleGeometry['axis'],
  destination?: {stride: number; x: number; y: number},
): boolean {
  if (
    !(source instanceof Uint8Array) ||
    !(target instanceof Uint8Array) ||
    !Number.isSafeInteger(left) ||
    !Number.isSafeInteger(top) ||
    !Number.isSafeInteger(right) ||
    !Number.isSafeInteger(bottom) ||
    left < 0 ||
    top < 0 ||
    right <= left ||
    bottom <= top ||
    !positiveSafeInteger(stride) ||
    !positiveSafeInteger(sourceRows) ||
    !positiveSafeInteger(targetWidth) ||
    !Number.isSafeInteger(originX) ||
    !Number.isSafeInteger(originY)
  )
    return false;
  const width = right - left,
    height = bottom - top;
  const outputStride = destination?.stride ?? targetWidth;
  const outputX = destination?.x ?? left;
  const outputY = destination?.y ?? top;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width > 0x3fffffff ||
    height > 0x3fffffff ||
    !positiveSafeInteger(outputStride) ||
    !Number.isSafeInteger(outputX) ||
    outputX < 0 ||
    !Number.isSafeInteger(outputY) ||
    outputY < 0 ||
    !Number.isSafeInteger(outputX + width) ||
    outputX + width > outputStride ||
    !(columns instanceof Int32Array) ||
    columns.length < right ||
    !(weights instanceof Uint8Array) ||
    weights.length < right ||
    !(rowPositions instanceof Int32Array) ||
    rowPositions.length < bottom
  )
    return false;
  const lastRow = outputY + height - 1,
    end = lastRow * outputStride + outputX + width,
    endBytes = end * 4;
  if (
    !Number.isSafeInteger(lastRow) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(endBytes) ||
    endBytes > target.length
  )
    return false;
  // Once the source is staged, a small clipped draw costs only its own pixels.
  const staged =
    sourceRevision !== undefined &&
    [scaleMemory, rowCacheMemory].some(
      (owner) => owner.source?.revision === sourceRevision && owner.source.bytes.deref() === source,
    );
  if (
    !Number.isSafeInteger(width * height) ||
    width * height < (staged ? RESIDENT_MIN_PIXELS : MIN_PIXELS) ||
    sourceRows * stride >= 0x20000000
  )
    return false;
  const pairWidth = (width + 1) & ~1;
  const length = width * height * 4;
  let reuseRows = false;
  if (
    sourceRevision !== undefined &&
    axis &&
    left === 0 &&
    right === targetWidth &&
    pairWidth * (sourceRows + 1) * 8 <= 64 * 1024 * 1024
  ) {
    reuseRows = sameScale(previousScale, source, sourceRevision, stride, sourceRows, axis);
    if (!reuseRows)
      previousScale = {
        bytes: new WeakRef(source),
        revision: sourceRevision,
        stride,
        rows: sourceRows,
        axis,
      };
  }
  const owner = reuseRows ? rowCacheMemory : scaleMemory;
  const stage = workspace(owner, [
    source.length,
    pairWidth * (reuseRows ? sourceRows + 1 : 2) * 8,
    reuseRows ? sourceRows + 1 : 0,
    length,
    pairWidth * 4,
    pairWidth,
    height * 4,
    height,
  ]);
  if (!stage) return false;
  const [input, scratch, cachedRows, output, cols, xWeights, rows, yWeights] = stage.offsets as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // The scaler's first allocation is always at the same offset and is never
  // shared with the blend scratch. Growth preserves its contents.
  if (
    sourceRevision === undefined ||
    owner.source?.revision !== sourceRevision ||
    owner.source.bytes.deref() !== source
  ) {
    new Uint8Array(stage.buffer, input, source.length).set(source);
    owner.source =
      sourceRevision === undefined
        ? undefined
        : {bytes: new WeakRef(source), revision: sourceRevision};
  }
  if (reuseRows && cachedScale !== previousScale) {
    new Uint8Array(stage.buffer, cachedRows, sourceRows + 1).fill(0);
    cachedScale = previousScale;
  }
  const xs = new Int32Array(stage.buffer, cols, pairWidth),
    xw = new Uint8Array(stage.buffer, xWeights, pairWidth),
    ys = new Int32Array(stage.buffer, rows, height),
    yw = new Uint8Array(stage.buffer, yWeights, height);
  for (let x = 0; x < width; x++) {
    const column = columns[left + x]! + originX;
    if (!Number.isSafeInteger(column) || column < 0 || column >= stride) return false;
    xs[x] = column;
    xw[x] = weights[left + x]!;
  }
  if (pairWidth !== width) {
    xs[width] = 0;
    xw[width] = 0;
  }
  for (let y = 0; y < height; y++) {
    const position = rowPositions[top + y]!;
    const row = (position >> 8) + originY;
    if (!Number.isSafeInteger(row) || row < 0 || row >= sourceRows) return false;
    ys[y] = row;
    yw[y] = position & 255;
  }
  stage.kernel.bilinear(
    input,
    source.length >>> 2,
    stride,
    output,
    width,
    height,
    cols,
    xWeights,
    rows,
    yWeights,
    scratch,
    reuseRows ? cachedRows : 0,
    Number(sse),
  );
  unpack(
    target,
    new Uint8Array(stage.buffer, output, length),
    (outputY * outputStride + outputX) * 4,
    outputStride * 4,
    width * 4,
  );
  return true;
}

/** The in-range taps of one Lanczos pass: per output a range of mirrored samples and weights. */
export interface LanczosTaps {
  readonly starts: Uint32Array;
  readonly samples: Uint32Array;
  readonly weights: Int32Array;
  readonly totals: Int32Array;
}

/**
 * Both passes of SIZE5 with in-range taps: `rows` source lines of `stride` pixels to `rows`
 * lines of `width`, then those columns to `height` rows. The intermediate stays in linear memory.
 */
export function lanczosBgra(
  target: Uint8Array,
  width: number,
  height: number,
  source: Uint8Array,
  stride: number,
  rows: number,
  horizontal: LanczosTaps,
  vertical: LanczosTaps,
): boolean {
  if (
    !(source instanceof Uint8Array) ||
    !(target instanceof Uint8Array) ||
    !positiveSafeInteger(width) ||
    !positiveSafeInteger(height) ||
    !positiveSafeInteger(rows) ||
    !positiveSafeInteger(stride)
  )
    return false;
  const input = rows * stride * 4,
    middle = rows * width * 4,
    output = width * height * 4;
  if (
    !Number.isSafeInteger(input) ||
    !Number.isSafeInteger(middle) ||
    !Number.isSafeInteger(output) ||
    source.length < input ||
    target.length < output ||
    !validLanczosTaps(horizontal, width, stride) ||
    !validLanczosTaps(vertical, height, rows)
  )
    return false;
  const tables = [horizontal, vertical].flatMap((taps) => [
    taps.starts,
    taps.samples,
    taps.weights,
    taps.totals,
  ]);
  const stage = workspace(lanczosMemory, [
    input,
    middle,
    output,
    ...tables.map((table) => table.byteLength),
  ]);
  if (!stage) return false;
  const [from, between, to, ...at] = stage.offsets as number[];
  new Uint8Array(stage.buffer, from, input).set(source.subarray(0, input));
  tables.forEach((table, i) =>
    new Uint8Array(stage.buffer, at[i]!, table.byteLength).set(
      new Uint8Array(table.buffer, table.byteOffset, table.byteLength),
    ),
  );
  const pass = stage.kernel.lanczos_pass;
  pass(
    from!,
    between!,
    rows,
    width,
    stride * 4,
    4,
    width * 4,
    4,
    at[0]!,
    at[1]!,
    at[2]!,
    at[3]!,
    0,
  );
  pass(between!, to!, width, height, 4, width * 4, 4, width * 4, at[4]!, at[5]!, at[6]!, at[7]!, 1);
  target.set(new Uint8Array(stage.buffer, to, output));
  return true;
}
