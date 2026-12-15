import type {TriangleImage} from '../graphics/triangle-draw.js';
import type {Rect} from '../graphics/surface.js';
/** Presentation data only. Engine adapters own decoding, ordering and line numbers. */
export interface GlyphRaster {
  texture: number;
  source: Rect;
  image?: TriangleImage;
  alphaOnly?: boolean;
}
export interface TextShadow {
  x: number;
  y: number;
  color: number;
  alpha: number;
}
/** A native text edge painted beneath the glyph. */
export interface TextOutline {
  radiusX: number;
  radiusY: number;
  color: number;
  alpha: number;
  /**
   * Coverage weights summed per edge pixel and clamped to full coverage, row-major over
   * (2 * radiusY + 1) rows of (2 * radiusX + 1) pixel offsets. Without weights the edge
   * is the glyph dilated by the radii.
   */
  weights?: readonly number[];
}
export interface TextGlyph extends Rect {
  id: number;
  /** Presentation flow identity keeps neighboring controls outside body text. */
  flow?: string;
  /** Font size can differ from the transformed/cropped raster cell's height. */
  size?: number;
  text: string | undefined;
  line: number;
  color: number;
  alpha: number;
  clip?: Rect;
  raster?: GlyphRaster;
  shadows?: readonly TextShadow[];
  outline?: TextOutline;
}
export interface GlyphSlot {
  interactive?: boolean;
  /** Use explicit native row boundaries; browser width must not invent wrapping. */
  explicitLines?: boolean;
  vertical?: boolean;
  bold?: boolean;
  /** CSS font weight; overrides `bold`. */
  weight?: number;
  italic?: boolean;
  /**
   * Native glyph width relative to the font size. When set, browser glyphs use this
   * horizontal scale and letter spacing reproduces the native advances.
   */
  stretch?: number;
  /** Fixed advance of a full-width cell, independent of the visible text. */
  pitch?: number;
  id: string;
  glyphs: readonly TextGlyph[];
  /**
   * Engine classes for reader stylesheets, beside the shared `domTextClasses`: for example
   * a dialogue role (`game-text-name`) or a control drawn over a window
   * (`game-text-overlay`).
   */
  classes?: readonly string[];
}
export interface SlotText {
  text: string;
  visualText: string;
  bounds: Rect;
  clip: Rect;
  /** Some glyph carries a native clip; otherwise `clip` is only the drawn extent. */
  clipped: boolean;
  size: number;
  color: number;
  alpha: number;
  lines: number;
  shadows: readonly TextShadow[];
  outline?: TextOutline;
}
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const MAX_SLOT_LINES = 0x10000;
interface Entry {
  glyph: TextGlyph;
  line: number;
  x: number;
  y: number;
  width: number;
  height: number;
  size: number;
  text: string;
  color: number;
  alpha: number;
  clip: Rect | null;
  clippedEmpty: boolean;
}
function finiteRect(rect: unknown): rect is Rect {
  return (
    !!rect &&
    typeof rect === 'object' &&
    finite((rect as Rect).x) &&
    finite((rect as Rect).y) &&
    finite((rect as Rect).width) &&
    finite((rect as Rect).height) &&
    (rect as Rect).width >= 0 &&
    (rect as Rect).height >= 0
  );
}
function rectFinite(rect: Rect): boolean {
  return (
    finite(rect.x) &&
    finite(rect.y) &&
    finite(rect.width) &&
    finite(rect.height) &&
    rect.x + rect.width !== Infinity &&
    rect.x + rect.width !== -Infinity &&
    rect.y + rect.height !== Infinity &&
    rect.y + rect.height !== -Infinity
  );
}
function entryOf(glyph: unknown): Entry | null {
  if (!glyph || typeof glyph !== 'object') return null;
  const g = glyph as TextGlyph;
  if (
    !finite(g.x) ||
    !finite(g.y) ||
    !finite(g.width) ||
    !finite(g.height) ||
    g.width < 0 ||
    g.height < 0 ||
    !finite(g.x + g.width) ||
    !finite(g.y + g.height) ||
    !finite(g.line)
  )
    return null;
  // Line numbers are discrete row identities. Fractional inputs collapse onto
  // their row instead of creating fractional array indices; non-finite rows
  // are dropped by the caller through this null-free normalization.
  const line = Math.trunc(g.line) || 0;
  const rawSize = g.size ?? g.height;
  const size = finite(rawSize) && rawSize > 0 ? rawSize : 0;
  const rawClip = g.clip;
  let clip: Rect | null = null;
  let clippedEmpty = false;
  if (rawClip !== undefined) {
    if (finiteRect(rawClip)) {
      if (rawClip.width > 0 && rawClip.height > 0 && rectFinite(rawClip)) clip = rawClip;
      else clippedEmpty = true;
    }
    // A malformed clip is ignored instead of hiding the glyph or poisoning
    // the slot's clip with NaN/Infinity coordinates.
  }
  return {
    glyph: g,
    line,
    x: g.x,
    y: g.y,
    width: g.width,
    height: g.height,
    size,
    text: typeof g.text === 'string' ? g.text : '',
    color: finite(g.color) ? g.color : 0,
    alpha: finite(g.alpha) ? Math.max(0, g.alpha) : 0,
    clip,
    clippedEmpty,
  };
}
/** A complete glyph buffer keeps unrevealed suffixes from changing the slot's bounds. */
export function slotText(slot: GlyphSlot): SlotText | undefined {
  if (!slot || typeof slot !== 'object' || !Array.isArray(slot.glyphs) || !slot.glyphs.length)
    return;
  const all: Entry[] = [];
  for (const glyph of slot.glyphs) {
    const entry = entryOf(glyph);
    if (entry) all.push(entry);
  }
  if (!all.length) return;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    size = 0,
    lastLine = -Infinity,
    firstLine = Infinity;
  for (const g of all) {
    left = Math.min(left, g.x);
    top = Math.min(top, g.y);
    right = Math.max(right, g.x + g.width);
    bottom = Math.max(bottom, g.y + g.height);
    size = Math.max(size, g.size);
    if (g.line > lastLine) lastLine = g.line;
    if (g.line < firstLine) firstLine = g.line;
  }
  if (
    !(right > left && bottom > top && size > 0) ||
    !finite(left) ||
    !finite(top) ||
    !finite(right) ||
    !finite(bottom) ||
    !finite(right - left) ||
    !finite(bottom - top)
  )
    return;
  const span = lastLine - firstLine + 1;
  if (!Number.isSafeInteger(span) || span <= 0 || span > MAX_SLOT_LINES) return;
  const shown = (g: Entry) => g.alpha > 0 && (!g.clip ? !g.clippedEmpty : true);
  const visible = all.filter(shown);
  if (!visible.length) return;
  const lines = Array.from({length: span}, () => ''),
    lastVisible = all.lastIndexOf(visible.at(-1)!);
  for (let i = 0; i <= lastVisible; i++) {
    const g = all[i]!;
    // A fully clipped glyph is unrevealed like an alpha-0 one: it keeps its
    // width as spaces instead of leaking its text before it is shown.
    lines[g.line - firstLine]! += shown(g)
      ? g.text
      : ' '.repeat(Array.from(g.text).length);
  }
  const rawShadows = visible[0]!.glyph.shadows;
  const shadows: readonly TextShadow[] = Array.isArray(rawShadows) ? rawShadows : [];
  const rawOutline = visible[0]!.glyph.outline;
  const outline =
    rawOutline && typeof rawOutline === 'object' ? (rawOutline as TextOutline) : undefined;
  // Effects keep their original objects for callers, while all clip math uses
  // finite metrics only. Negative shadow offsets are valid directions.
  const shadowOffsets: [number, number][] = [];
  for (const shadow of shadows) {
    if (!shadow || typeof shadow !== 'object') continue;
    shadowOffsets.push([finite(shadow.x) ? shadow.x : 0, finite(shadow.y) ? shadow.y : 0]);
  }
  const edgeX = finite(outline?.radiusX) && outline!.radiusX >= 0 ? outline!.radiusX : 0;
  const edgeY = finite(outline?.radiusY) && outline!.radiusY >= 0 ? outline!.radiusY : 0;
  const minX = Math.min(0, ...shadowOffsets.map((s) => s[0])) - edgeX,
    minY = Math.min(0, ...shadowOffsets.map((s) => s[1])) - edgeY,
    maxX = Math.max(0, ...shadowOffsets.map((s) => s[0])) + edgeX,
    maxY = Math.max(0, ...shadowOffsets.map((s) => s[1])) + edgeY;
  let clip: Rect = {
    x: left + minX,
    y: top + minY,
    width: right - left + maxX - minX,
    height: bottom - top + maxY - minY,
  };
  const clipped = all.filter((g) => g.clip);
  if (clipped.length) {
    let x = Infinity,
      y = Infinity,
      r = -Infinity,
      b = -Infinity;
    for (const g of clipped) {
      const c = g.clip!;
      x = Math.min(x, c.x);
      y = Math.min(y, c.y);
      r = Math.max(r, c.x + c.width);
      b = Math.max(b, c.y + c.height);
    }
    if (finite(x) && finite(y) && finite(r) && finite(b) && r > x && b > y)
      // Glyph clips cover the cell only; the outline's dilation extends past it.
      clip = {x: x - edgeX, y: y - edgeY, width: r - x + 2 * edgeX, height: b - y + 2 * edgeY};
  }
  if (!finiteRect(clip) || !Number.isFinite(clip.x + clip.width) || !Number.isFinite(clip.y + clip.height))
    clip = {x: left, y: top, width: right - left, height: bottom - top};
  const bounds = {x: left, y: top, width: right - left, height: bottom - top};
  return {
    text: lines.join(''),
    visualText: lines.slice(0, visible.at(-1)!.line - firstLine + 1).join('\n'),
    bounds,
    clip,
    clipped: clipped.length > 0,
    size,
    color: visible[0]!.color,
    alpha: Math.max(...visible.map((g) => g.alpha)),
    lines: lines.length,
    shadows,
    ...(outline ? {outline} : {}),
  };
}
