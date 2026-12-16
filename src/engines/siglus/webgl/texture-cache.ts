/**
 * Bounded LRU WebGL2 texture cache for the Siglus compositor.
 *
 * One cache owns every GPU texture the presenter samples: G00 graphic
 * atlases/frames, composite layers, object masks, 256x1 tonecurve LUT
 * textures, and dynamic canvas/OMV/GAN frame uploads. Entries are held
 * least-recently-used first; inserting past the byte (or entry) budget
 * evicts LRU entries through `gl.deleteTexture` until the budget fits
 * again. Dynamic sources reuse their texture in place with
 * `texSubImage2D` while the size is unchanged — the per-frame OMV/GAN
 * path never reallocates. All uploads are straight-alpha
 * (`UNPACK_PREMULTIPLY_ALPHA_WEBGL=false`, matching the native D3D9
 * straight-alpha texture/blend model), tightly packed RGBA8, with no
 * mipmaps: graphic/layer/dynamic textures sample LINEAR (the D3D9
 * default sampler the native device block programs), mask and LUT
 * textures sample NEAREST (the shader contract in `shaders.ts`).
 *
 * Lifecycle: `invalidateAll()` drops every record without GL calls for
 * the `webglcontextlost` path (the GPU objects are already gone) and
 * the next upload after restore allocates fresh textures;
 * `dispose()` deletes every live texture exactly once and is
 * idempotent. After `dispose()`, uploads throw and lookups read as
 * empty. Pinned entries (layers bound by an in-flight frame) are
 * skipped by budget eviction; explicit `remove()` and `dispose()`
 * still delete them.
 *
 * Uploads bind the new/updated texture to the active texture unit
 * (the `burikoGpuTexture` pattern in the Buriko presenter); presenters
 * rebind per draw, so the leftover binding is harmless.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Tonecurve loader 0x6b30f0: the signed count guard
 *   `cmp dword ptr [esi+4], 0x100` / `jle` at 0x6b319e/0x6b31a5 caps the
 *   curve table at 256 entries (count > 256 logs severity 2 via the
 *   string at 0xa79d64 and skips init; init leaf 0x6b33a0 is called on
 *   the proceed path at 0x6b31db). Each curve is three 256-byte channel
 *   tables (`tonecurve.ts`), which `uploadToneCurve` packs into the
 *   256x1 RGBA LUT the fragment shader reads with texelFetch (alpha
 *   255, per `shaders.ts`).
 * - G00 atlas leaf 0x6f1420 (file-set leaf 0x6f1150) expands cuts into
 *   straight-alpha BGRA/RGBA frames (`g00.ts`); the cache stores those
 *   frames as RGBA8. The effect stages restore `color.a = org.a`
 *   (HLSL at 0xa83fa0), so texel alpha is never premultiplied on
 *   upload — hence `UNPACK_PREMULTIPLY_ALPHA_WEBGL=false`.
 * - Blend setter 0x70e010 and device-default block 0x709fc0 program
 *   straight-alpha D3D9 blends (SRCALPHA/INVSRCALPHA/...); the cache
 *   performs no blending, it only guarantees the straight-alpha
 *   texels those blends expect.
 */
import type {SiglusToneCurve} from '../../../formats/siglus/tonecurve.js';

/** Texture roles with distinct native sampling/budget behaviour. */
export type SiglusTextureKind = 'graphic' | 'layer' | 'mask' | 'toneCurve' | 'dynamic';

/** One cached GPU texture. Frozen; identity is stable while cached. */
export interface SiglusTextureHandle {
  readonly key: string;
  readonly kind: SiglusTextureKind;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  /** RGBA8 bytes accounted against the budget (`width * height * 4`). */
  readonly bytes: number;
}

/**
 * Upload payload: tightly packed RGBA rows (`data`, at least
 * `width * height * 4` bytes — G00 rgbaFrame output, mask pixels,
 * layer pixels) or any `TexImageSource` (canvas, ImageBitmap,
 * OffscreenCanvas, video; OMV/GAN frames).
 */
export type SiglusTextureSource =
  | {readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray}
  | TexImageSource;

/** Minimal context-loss event target (a canvas in the browser). */
export interface SiglusContextEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** Constructor options for {@link SiglusTextureCache}. */
export interface SiglusTextureCacheOptions {
  /** Byte budget for RGBA8 texel storage. Defaults to 256 MiB. */
  readonly maxBytes?: number;
  /** Entry-count budget. Defaults to unbounded (`Infinity`). */
  readonly maxEntries?: number;
  /** When given, `webglcontextlost`/`webglcontextrestored` drive recovery. */
  readonly contextTarget?: SiglusContextEventTarget;
}

/** Cumulative counters plus current occupancy. */
export interface SiglusTextureCacheStats {
  readonly entries: number;
  readonly bytes: number;
  readonly maxBytes: number;
  readonly maxEntries: number;
  /** `get()` hits plus uploads that reused an existing key. */
  readonly hits: number;
  /** `get()` misses (absent key). */
  readonly misses: number;
  /** New texture objects allocated (`texImage2D`). */
  readonly creates: number;
  /** In-place `texSubImage2D` updates reusing a live texture. */
  readonly updates: number;
  /** Entries dropped by budget pressure (not remove/dispose/invalidate). */
  readonly evictions: number;
}

/** Default byte budget: 256 MiB of RGBA8 texels (~32 full-HD frames). */
export const SIGLUS_TEXTURE_CACHE_DEFAULT_MAX_BYTES = 256 * 1024 * 1024;

/** Cache key for one tonecurve LUT (`uploadToneCurve` uses it). */
export function siglusToneCurveTextureKey(toneCurveNo: number): string {
  return `tone-curve:${toneCurveNo}`;
}

/**
 * Pack a curve into the 256x1 RGBA LUT bytes (texel i =
 * `(R[i], G[i], B[i], 255)`), the layout `shaders.ts` reads with
 * texelFetch. Throws unless every channel holds exactly 256 entries.
 */
export function siglusToneCurveLutBytes(curve: SiglusToneCurve): Uint8Array {
  const channels = curve?.channels;
  if (
    !channels ||
    channels.length !== 3 ||
    channels.some((channel) => !channel || channel.length !== 256)
  ) {
    throw new TypeError('Siglus tonecurve LUT requires three 256-entry channels');
  }
  const bytes = new Uint8Array(256 * 4);
  for (let index = 0; index < 256; index++) {
    const texel = index * 4;
    bytes[texel] = channels[0]![index]!;
    bytes[texel + 1] = channels[1]![index]!;
    bytes[texel + 2] = channels[2]![index]!;
    bytes[texel + 3] = 255;
  }
  return bytes;
}

function nearestKind(kind: SiglusTextureKind): boolean {
  return kind === 'mask' || kind === 'toneCurve';
}

function assertKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('Siglus texture cache key must be a non-empty string');
  }
}

function assertKind(kind: SiglusTextureKind): void {
  if (
    kind !== 'graphic' &&
    kind !== 'layer' &&
    kind !== 'mask' &&
    kind !== 'toneCurve' &&
    kind !== 'dynamic'
  ) {
    throw new TypeError(`Unknown Siglus texture kind: ${String(kind)}`);
  }
}

interface ResolvedSource {
  readonly width: number;
  readonly height: number;
  /** Bytes to upload, or the TexImageSource itself. */
  readonly pixels: Uint8Array | Uint8ClampedArray | TexImageSource;
}

function isByteView(value: unknown): value is Uint8Array | Uint8ClampedArray {
  return ArrayBuffer.isView(value);
}

/**
 * Bounded LRU WebGL2 texture cache. See the module header for the
 * lifecycle contract. All methods are synchronous; the GL context is
 * assumed current on the calling thread.
 */
export class SiglusTextureCache {
  private readonly gl: WebGL2RenderingContext;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private readonly maxTextureSize: number;
  private readonly contextTarget?: SiglusContextEventTarget;
  /** LRU-first iteration order; hits re-insert at the MRU end. */
  private readonly entries = new Map<string, SiglusTextureHandle>();
  /** Last LUT bytes uploaded per tonecurve key (1 KiB each), for the
   * byte-identical skip in `uploadToneCurve`. Cleared with entries. */
  private readonly toneLutBytes = new Map<string, Uint8Array>();
  private readonly pinned = new Set<string>();
  private bytes = 0;
  private hits = 0;
  private misses = 0;
  private creates = 0;
  private updates = 0;
  private evictions = 0;
  private lost = false;
  private disposed = false;
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.invalidateAll();
  };
  private readonly onContextRestored = (): void => {
    this.handleContextRestored();
  };

  constructor(gl: WebGL2RenderingContext, options: SiglusTextureCacheOptions = {}) {
    if (!gl || typeof gl.createTexture !== 'function') {
      throw new TypeError('Siglus texture cache requires a WebGL2 context');
    }
    const maxBytes = options.maxBytes ?? SIGLUS_TEXTURE_CACHE_DEFAULT_MAX_BYTES;
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new TypeError('Siglus texture cache maxBytes must be a positive finite number');
    }
    const maxEntries = options.maxEntries ?? Infinity;
    if (maxEntries !== Infinity && (!Number.isInteger(maxEntries) || maxEntries <= 0)) {
      throw new TypeError('Siglus texture cache maxEntries must be a positive integer or Infinity');
    }
    this.gl = gl;
    this.maxBytes = maxBytes;
    this.maxEntries = maxEntries;
    const limit = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.maxTextureSize = Number.isFinite(limit) && limit > 0 ? limit : 16384;
    this.contextTarget = options.contextTarget;
    if (this.contextTarget) {
      this.contextTarget.addEventListener('webglcontextlost', this.onContextLost);
      this.contextTarget.addEventListener('webglcontextrestored', this.onContextRestored);
    }
  }

  /** Whether the GPU context is believed lost (uploads throw while true). */
  get contextLost(): boolean {
    return this.lost;
  }

  /** Frozen snapshot of occupancy and cumulative counters. */
  get stats(): SiglusTextureCacheStats {
    return Object.freeze({
      entries: this.entries.size,
      bytes: this.bytes,
      maxBytes: this.maxBytes,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      creates: this.creates,
      updates: this.updates,
      evictions: this.evictions,
    });
  }

  /** Cache keys in LRU-to-MRU order (eviction candidates first). */
  keys(): string[] {
    this.syncContextLoss();
    return [...this.entries.keys()];
  }

  /** Lookup without touching LRU order or counters. */
  has(key: string): boolean {
    this.syncContextLoss();
    return this.entries.has(key);
  }

  /**
   * Lookup promoting `key` to most-recently-used. Returns the frozen
   * handle (stable `texture` identity while cached) or undefined.
   */
  get(key: string): SiglusTextureHandle | undefined {
    this.syncContextLoss();
    const handle = this.entries.get(key);
    if (handle === undefined) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    this.entries.delete(key);
    this.entries.set(key, handle);
    return handle;
  }

  /**
   * Store `source` under `key`: creates a texture when absent,
   * updates in place with `texSubImage2D` when the size and kind
   * match the cached entry, otherwise replaces the entry (deleting
   * the old texture). Enforces the byte/entry budget afterwards,
   * evicting LRU entries (pinned entries are skipped).
   */
  upload(key: string, kind: SiglusTextureKind, source: SiglusTextureSource): SiglusTextureHandle {
    this.assertUsable();
    assertKey(key);
    assertKind(kind);
    const resolved = this.resolveSource(source);
    const existing = this.entries.get(key);
    if (
      existing &&
      existing.kind === kind &&
      existing.width === resolved.width &&
      existing.height === resolved.height
    ) {
      // A generic in-place update invalidates any tonecurve memo for the
      // key (uploadToneCurve re-stamps it after its own upload below).
      this.toneLutBytes.delete(key);
      this.hits++;
      this.gl.bindTexture(this.gl.TEXTURE_2D, existing.texture);
      this.prepareUpload();
      this.gl.texSubImage2D(
        this.gl.TEXTURE_2D,
        0,
        0,
        0,
        resolved.width,
        resolved.height,
        this.gl.RGBA,
        this.gl.UNSIGNED_BYTE,
        resolved.pixels as TexImageSource,
      );
      this.updates++;
      this.touch(key);
      return existing;
    }
    const handle = this.createEntry(key, kind, resolved);
    if (existing) {
      this.hits++;
      this.drop(key, true);
    }
    this.entries.set(key, handle);
    this.bytes += handle.bytes;
    this.enforceBudget(key);
    return handle;
  }

  /**
   * Dynamic-frame fast path (canvas/OMV/GAN): like `upload` with kind
   * `'dynamic'` — same-size frames reuse the texture via
   * `texSubImage2D`, a size change replaces it.
   */
  updateDynamic(key: string, source: SiglusTextureSource): SiglusTextureHandle {
    return this.upload(key, 'dynamic', source);
  }

  /**
   * Upload (or refresh) the 256x1 LUT for `curve` under
   * `siglusToneCurveTextureKey(toneCurveNo)`.
   */
  uploadToneCurve(toneCurveNo: number, curve: SiglusToneCurve): SiglusTextureHandle {
    if (!Number.isInteger(toneCurveNo) || toneCurveNo < 0) {
      throw new TypeError('Siglus tonecurve number must be a non-negative integer');
    }
    // The byte-identical memo path below returns the cached handle
    // without touching GL, so it must still verify the cache is live:
    // a lazily detected context loss or disposal must invalidate/throw
    // instead of handing back a stale texture from the dead context.
    this.assertUsable();
    const key = siglusToneCurveTextureKey(toneCurveNo);
    const data = siglusToneCurveLutBytes(curve);
    // Presenters resolve the tonecurve per quad per frame; a byte-identical
    // LUT is already on the GPU, so skip the redundant texSubImage2D (the
    // measured WebGL2 synthetic stage-effects workload issued 3 such uploads
    // per frame for one static curve). A changed curve still refreshes in
    // place through upload() below.
    const existing = this.entries.get(key);
    const previous = this.toneLutBytes.get(key);
    if (
      existing &&
      existing.kind === 'toneCurve' &&
      existing.width === 256 &&
      existing.height === 1 &&
      previous &&
      previous.length === data.length &&
      previous.every((value, index) => value === data[index])
    ) {
      this.hits++;
      this.touch(key);
      return existing;
    }
    const handle = this.upload(key, 'toneCurve', {width: 256, height: 1, data});
    this.toneLutBytes.set(key, new Uint8Array(data));
    return handle;
  }

  /**
   * Delete one entry now (even when pinned). Returns false when the
   * key is absent. Not counted as a budget eviction.
   */
  remove(key: string): boolean {
    this.syncContextLoss();
    if (this.disposed || !this.entries.has(key)) return false;
    this.drop(key, true);
    return true;
  }

  /** Protect `key` from budget eviction. False when absent/disposed. */
  pin(key: string): boolean {
    this.syncContextLoss();
    if (this.disposed || !this.entries.has(key)) return false;
    this.pinned.add(key);
    return true;
  }

  /** Release a pin. False when absent/disposed. */
  unpin(key: string): boolean {
    this.syncContextLoss();
    if (this.disposed || !this.entries.has(key)) return false;
    this.pinned.delete(key);
    // Once the last pin is released the temporary over-budget state
    // left by an in-flight frame must drain immediately, so occupancy
    // returns to the exact byte/entry budget without waiting for the
    // next upload. A single oversize texture is still kept (matching
    // the upload contract: only other entries are evicted).
    if (this.pinned.size === 0) this.enforceBudget(undefined);
    return true;
  }

  /**
   * Context-loss path: forget every record without calling
   * `gl.deleteTexture` (the GPU objects no longer exist). Counters
   * are preserved; occupancy resets to zero. Uploads throw until the
   * context is back (`handleContextRestored`, a restored event, or a
   * live-context check on the next upload).
   */
  invalidateAll(): void {
    this.entries.clear();
    this.pinned.clear();
    this.toneLutBytes.clear();
    this.bytes = 0;
    this.lost = true;
  }

  /** Mark the context usable again after `invalidateAll()`. No-op once disposed. */
  handleContextRestored(): void {
    if (!this.disposed) this.lost = false;
  }

  /**
   * Delete every live texture exactly once and detach context
   * listeners. Idempotent: later calls do nothing. When the context
   * is lost the records are dropped without GL deletes (the textures
   * are already gone). Terminal: uploads throw afterwards.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.contextTarget) {
      this.contextTarget.removeEventListener('webglcontextlost', this.onContextLost);
      this.contextTarget.removeEventListener('webglcontextrestored', this.onContextRestored);
    }
    const handles = [...this.entries.values()];
    this.entries.clear();
    this.pinned.clear();
    this.toneLutBytes.clear();
    this.bytes = 0;
    if (!this.lost && !this.glLost()) {
      for (const handle of handles) this.gl.deleteTexture(handle.texture);
    }
  }

  private glLost(): boolean {
    return typeof this.gl.isContextLost === 'function' ? this.gl.isContextLost() : false;
  }

  /**
   * Lazy context-loss detection for read-only/cache operations: a lost
   * context invalidates every record (without GL deletes) just like
   * the `webglcontextlost` event, so stale pre-loss textures can never
   * be returned or resurrected after restore.
   */
  private syncContextLoss(): void {
    if (this.disposed) return;
    if (!this.lost && this.glLost()) this.invalidateAll();
  }

  private assertUsable(): void {
    if (this.disposed) throw new Error('Siglus texture cache is disposed');
    if (this.glLost()) {
      this.invalidateAll();
      throw new Error('Siglus texture cache context is lost');
    }
    // A stale lost flag with a live context means the context came
    // back without our event target observing it; recover lazily.
    this.lost = false;
  }

  private resolveSource(source: SiglusTextureSource): ResolvedSource {
    if (!source || typeof source !== 'object') {
      throw new TypeError('Siglus texture source must be an object');
    }
    const candidate = source as {width?: unknown; height?: unknown; data?: unknown};
    if (isByteView(candidate.data)) {
      const width = candidate.width;
      const height = candidate.height;
      this.assertSize(width, height);
      const data = candidate.data;
      if (data.byteLength < (width as number) * (height as number) * 4) {
        throw new TypeError('Siglus texture data is shorter than width*height*4');
      }
      return {width: width as number, height: height as number, pixels: data};
    }
    if ('data' in candidate && candidate.data !== undefined) {
      throw new TypeError('Siglus texture data must be a Uint8Array or Uint8ClampedArray');
    }
    this.assertSize(candidate.width, candidate.height);
    return {
      width: candidate.width as number,
      height: candidate.height as number,
      pixels: source as TexImageSource,
    };
  }

  private assertSize(width: unknown, height: unknown): void {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) <= 0 ||
      (height as number) <= 0 ||
      (width as number) > this.maxTextureSize ||
      (height as number) > this.maxTextureSize
    ) {
      throw new TypeError(
        `Siglus texture size ${String(width)}x${String(height)} is outside 1..${this.maxTextureSize}`,
      );
    }
  }

  private prepareUpload(): void {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  }

  private createEntry(
    key: string,
    kind: SiglusTextureKind,
    resolved: ResolvedSource,
  ): SiglusTextureHandle {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (texture === null || texture === undefined) {
      throw new Error('Siglus texture allocation failed');
    }
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      this.prepareUpload();
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        resolved.width,
        resolved.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        resolved.pixels as TexImageSource,
      );
      const minFilter = nearestKind(kind) ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, minFilter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } catch (error) {
      // A failed upload must not leak the just-allocated GL texture.
      gl.deleteTexture(texture);
      throw error;
    }
    this.creates++;
    return Object.freeze({
      key,
      kind,
      texture,
      width: resolved.width,
      height: resolved.height,
      bytes: resolved.width * resolved.height * 4,
    });
  }

  private touch(key: string): void {
    const handle = this.entries.get(key);
    if (handle !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, handle);
    }
  }

  private drop(key: string, deleteTexture: boolean): void {
    const handle = this.entries.get(key);
    if (handle === undefined) return;
    this.entries.delete(key);
    this.pinned.delete(key);
    this.toneLutBytes.delete(key);
    this.bytes -= handle.bytes;
    if (deleteTexture && !this.lost && !this.glLost()) {
      this.gl.deleteTexture(handle.texture);
    }
  }

  private enforceBudget(protectedKey: string | undefined): void {
    while (
      this.entries.size > 0 &&
      (this.bytes > this.maxBytes || this.entries.size > this.maxEntries)
    ) {
      // Keep one oversize entry (the upload contract protects the
      // just-uploaded texture even when it alone exceeds maxBytes).
      if (protectedKey === undefined && this.entries.size === 1) return;
      let victim: string | undefined;
      for (const key of this.entries.keys()) {
        if (key !== protectedKey && !this.pinned.has(key)) {
          victim = key;
          break;
        }
      }
      if (victim === undefined) return;
      this.drop(victim, true);
      this.evictions++;
    }
  }
}
