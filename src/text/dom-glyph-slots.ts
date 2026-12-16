import {slotText, type GlyphSlot, type TextGlyph} from './glyph-slots.js';
import {
  domTextClasses,
  domTextFamily,
  getDomTextStyle,
  hasDomTextRules,
  replacesDomTextFamily,
} from './dom-text-style.js';
let nextTint = 0;
/** CSS pixels kept around unclipped text for the border of a selection or lookup highlight. */
const HIGHLIGHT_ROOM = 2;
let nextInk = 0;
interface InkHighlights {
  style: HTMLStyleElement;
  names: string[];
}
/**
 * Layout rules the text elements depend on, installed once per document: empty geometry
 * floated beside the text keeps native (or reflowed) visual rows out of the continuous Text
 * node.
 */
const layoutRules = `
.game-glyph-slots [data-game-text]::before {
  content: '';
  float: right;
  width: 100%;
  height: var(--text-wrap-height);
  shape-outside: var(--text-wrap-shape);
  pointer-events: none;
  user-select: none;
}
.game-glyph-slots [data-game-text].vertical-game-text::before {
  content: none;
}`;
const installedLayout = new WeakSet<Document>();
function installLayoutRules(): void {
  if (!document.head || installedLayout.has(document)) return;
  installedLayout.add(document);
  const style = document.createElement('style');
  style.dataset.gameTextLayout = '';
  style.textContent = layoutRules;
  // First in the head, so application and reader stylesheets can still override it.
  document.head.prepend(style);
}

/**
 * Characters that hang at a line end instead of beginning the next line when they fit:
 * the closing punctuation BGI's horizontal layout hangs (text-layout-horizontal.ts).
 */
const closingPunctuation = new Set([
  0x22, 0x27, 0x2c, 0x2e, 0x3f, 0x21, 0xff9e, 0xff9f, 0xff0c, 0xff0e, 0x3001, 0x3002, 0xff1f,
  0xff01, 0x201d, 0x309b, 0x309c, 0x5d, 0x7d, 0x29, 0xff09, 0x3015, 0xff3d, 0xff5d, 0x3009, 0x226b,
  0x300b, 0x300d, 0x300f, 0x3011, 0x30fd, 0x30fe, 0x309d, 0x309e, 0x3005, 0x30fb, 0x2025, 0x2026,
  0x2501, 0x2015, 0x2500, 0x30fc, 0xff5e, 0x266a, 0x3041, 0x3043, 0x3045, 0x3047, 0x3049, 0x3063,
  0x3083, 0x3085, 0x3087, 0x30a1, 0x30a3, 0x30a5, 0x30a7, 0x30a9, 0x30c3, 0x30e3, 0x30e5, 0x30e7,
  0x3000,
]);
const closes = (character: string) => closingPunctuation.has(character.codePointAt(0)!);
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
type GlyphClip = NonNullable<TextGlyph['clip']>;
/** A clip slotText accepts: finite, non-negative geometry. */
const finiteRect = (rect: GlyphClip): boolean =>
  finite(rect.x) &&
  finite(rect.y) &&
  finite(rect.width) &&
  finite(rect.height) &&
  rect.width >= 0 &&
  rect.height >= 0;
/**
 * Whether the glyph's own text is drawn. Mirrors slotText: a malformed clip is ignored,
 * while a zero-area one hides the glyph like an unrevealed alpha.
 */
function revealed(glyph: TextGlyph): boolean {
  const alpha = finite(glyph.alpha) ? Math.max(0, glyph.alpha) : 0;
  if (!(alpha > 0)) return false;
  const clip = glyph.clip;
  if (!clip || !finiteRect(clip)) return true;
  return (
    finite(clip.x + clip.width) && finite(clip.y + clip.height) && clip.width > 0 && clip.height > 0
  );
}
interface LayoutGlyph {
  glyph: TextGlyph;
  /** Truncated native row identity, as slotText groups rows. */
  line: number;
  /** The glyph's text, or '' for a non-string buffer entry. */
  text: string;
}
/**
 * The glyphs slotText lays out, with finite geometry and integral rows. Invalid entries
 * contribute no text and no bounds, so layout never indexes a fractional or NaN row.
 */
function layoutGlyphs(glyphs: readonly TextGlyph[] | undefined): LayoutGlyph[] {
  const entries: LayoutGlyph[] = [];
  if (!Array.isArray(glyphs)) return entries;
  for (const glyph of glyphs) {
    if (
      !glyph ||
      typeof glyph !== 'object' ||
      !finite(glyph.x) ||
      !finite(glyph.y) ||
      !finite(glyph.width) ||
      !finite(glyph.height) ||
      glyph.width < 0 ||
      glyph.height < 0 ||
      !finite(glyph.x + glyph.width) ||
      !finite(glyph.y + glyph.height) ||
      !finite(glyph.line)
    )
      continue;
    entries.push({
      glyph,
      line: Math.trunc(glyph.line) || 0,
      text: typeof glyph.text === 'string' ? glyph.text : '',
    });
  }
  return entries;
}
/** A family list that cannot escape the `font` shorthand it is interpolated into. */
function fontFamily(family: string | undefined): string {
  if (family === undefined) return 'serif';
  const clean = family
    .replace(/[\u0000-\u001f\u007f;{}]/g, '')
    .replace(/\\+$/, '')
    .trim();
  return clean || 'serif';
}
/** The text metrics context, or a fallback when the document cannot measure text. */
function createMeasure(): CanvasRenderingContext2D {
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (context) return context;
  } catch {
    /* A document without canvas support still places text by estimated advances. */
  }
  return {
    font: '',
    fontKerning: 'none',
    measureText: () => ({width: 0, fontBoundingBoxAscent: 0, fontBoundingBoxDescent: 0}),
  } as unknown as CanvasRenderingContext2D;
}

/**
 * Reflows native rows into lines of at most `width` (`firstWidth` for the first line).
 * `breaks[i]` keeps a deliberate break after row i; other rows join the next one. Lines
 * break between any characters, as the text's CSS allows. As in BGI's native layout,
 * closing punctuation hangs past the edge when its whole group (it and the closing
 * punctuation after it) fits within one of its advances beyond the edge; otherwise the
 * line breaks before it. Empty rows are kept.
 */
export function reflowTextRows(
  rows: readonly string[],
  breaks: readonly boolean[],
  advance: (character: string) => number,
  firstWidth: number,
  width: number,
): string[] {
  const lines: string[] = [];
  let line = '',
    used = 0;
  const available = () => (lines.length === 0 ? firstWidth : width);
  // A malformed advance is no advance: it must not poison the running width with NaN.
  const stepOf = (character: string) => {
    const measured = advance(character);
    return finite(measured) && measured > 0 ? measured : 0;
  };
  rows.forEach((row, index) => {
    const characters = Array.from(row);
    characters.forEach((character, position) => {
      const step = stepOf(character);
      if (line && used + step > available()) {
        let group = step;
        for (let next = position + 1; next < characters.length && closes(characters[next]!); next++)
          group += stepOf(characters[next]!);
        const hangs = closes(character) && used + group <= available() + step;
        if (!hangs) {
          lines.push(line);
          line = '';
          used = 0;
        }
      }
      line += character;
      used += step;
    });
    if (index === rows.length - 1 || breaks[index] || !row || !rows[index + 1]) {
      lines.push(line);
      line = '';
      used = 0;
    }
  });
  return lines;
}

export interface DomGlyphSlotsOptions {
  /**
   * The game keeps drawing its glyphs and the text is transparent over them, for selection
   * and dictionary lookups only. A reader style still shows the text in its own style.
   */
  readonly overlay?: boolean;
}

interface GlyphNode {
  box: HTMLDivElement;
  text: HTMLSpanElement;
  node: Text;
  highlights: HTMLDivElement[];
  /** Vertical native rows separate their visual rows with newline characters. */
  newlines?: boolean;
  ink?: InkHighlights;
  tint?: {filter: SVGFilterElement; id: string; key: string};
}

/** One light-DOM Text node per slot. Raster adapters preserve native line
 * boundaries explicitly; adapters with complete buffers can use CSS wrapping. */
export class DomGlyphSlots {
  readonly element = document.createElement('div');
  readonly buffers = new Map<string, readonly TextGlyph[]>();
  private readonly nodes = new Map<string, GlyphNode>();
  private readonly measure = createMeasure();
  private probe: HTMLSpanElement | undefined;
  private selectionFrame = 0;
  private width = 1920;
  private height = 1080;
  private readonly queueSelection = () => {
    if (this.selectionFrame) return;
    // Documents without animation frames paint immediately instead of never.
    if (typeof requestAnimationFrame !== 'function') {
      this.paintSelection();
      return;
    }
    this.selectionFrame = requestAnimationFrame(() => {
      this.selectionFrame = 0;
      this.paintSelection();
    });
  };
  private readonly copy = (event: ClipboardEvent) => {
    const selection = document.getSelection();
    if (!event.clipboardData || selection?.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    for (const {node, newlines} of this.nodes.values()) {
      if (!newlines || range.startContainer !== node || range.endContainer !== node) continue;
      // Native visual wraps are presentation-only, as in slotText's source string.
      event.clipboardData.setData('text/plain', range.toString().replaceAll('\n', ''));
      event.preventDefault();
      return;
    }
  };
  private readonly overlay: boolean;
  constructor(parent: HTMLElement, options: DomGlyphSlotsOptions = {}) {
    this.overlay = options.overlay ?? false;
    installLayoutRules();
    this.element.className = 'game-glyph-slots';
    this.element.style.cssText = `position:absolute;width:${this.width}px;height:${this.height}px;overflow:hidden;pointer-events:none;transform-origin:0 0`;
    parent.append(this.element);
    document.addEventListener('selectionchange', this.queueSelection);
    document.addEventListener('copy', this.copy);
  }
  /** The layer's layout size; invalid values keep the previous size, negatives clamp to 0. */
  setSize(width: number, height: number): void {
    if (finite(width)) this.width = Math.max(0, width);
    if (finite(height)) this.height = Math.max(0, height);
    this.element.style.width = `${this.width}px`;
    this.element.style.height = `${this.height}px`;
  }
  show(slot: GlyphSlot, z: number, family?: string, atlasTint = true): void {
    if (!slot || typeof slot !== 'object') return;
    // Layout uses only the finite glyphs slotText lays out; the raw buffer stays for follow().
    const glyphs = layoutGlyphs(slot.glyphs);
    this.buffers.set(slot.id, Array.isArray(slot.glyphs) ? slot.glyphs : []);
    const custom = getDomTextStyle(),
      styled = custom.enabled;
    if (styled) {
      // A replacement family has ordinary glyphs coloured by CSS, not atlas ink to tint.
      if (replacesDomTextFamily(custom)) atlasTint = false;
      family = domTextFamily(custom, family);
    }
    const natural = styled && custom.layout === 'natural';
    // Transparent text over the game's own glyphs carries no colour or effects.
    const overlay = this.overlay && !styled;
    const slotContent = slotText(slot);
    const content =
      slotContent && styled
        ? {
            ...slotContent,
            shadows: custom.effects ? slotContent.shadows : [],
            outline: custom.effects ? slotContent.outline : undefined,
          }
        : slotContent && overlay
          ? {...slotContent, shadows: [], outline: undefined}
          : slotContent;
    let nodes = this.nodes.get(slot.id);
    if (!content || !glyphs.length) {
      if (nodes) this.reset(nodes);
      return;
    }
    if (!nodes) {
      const box = document.createElement('div'),
        text = document.createElement('span'),
        node = document.createTextNode('');
      box.dataset.textId = slot.id;
      text.dataset.gameText = '';
      text.lang = 'ja';
      text.append(node);
      box.append(text);
      this.element.append(box);
      nodes = {box, text, node, highlights: []};
      this.nodes.set(slot.id, nodes);
    }
    const {box, text, node} = nodes,
      {bounds, clip} = content;
    // Horizontal native rows wrap through the float shape below, so the Text node holds the
    // source string: dictionary scanners and selections continue across rows. Vertical rows
    // have no shape wrap and keep newline separators between their columns.
    const newlines = !!slot.vertical && (slot.explicitLines === true || content.lines > 1);
    nodes.newlines = newlines;
    box.hidden = false;
    const interactive = slot.interactive !== false;
    box.inert = !interactive;
    text.tabIndex = interactive ? 0 : -1;
    if (!interactive) {
      const selection = document.getSelection();
      if (selection?.containsNode(node, true)) selection.removeAllRanges();
      if (document.activeElement === text) text.blur();
      for (const highlight of nodes.highlights.splice(0)) highlight.remove();
    }
    // Stable hooks for reader stylesheets; see domTextClasses and GlyphSlot.classes.
    text.className = [
      domTextClasses.text,
      ...(slot.vertical
        ? [domTextClasses.vertical, 'vertical-game-text']
        : [domTextClasses.horizontal]),
      ...(content.lines > 1 ? [domTextClasses.multiline] : []),
      ...(interactive ? [] : [domTextClasses.inert]),
      ...(slot.classes ?? []),
    ].join(' ');
    text.dataset.fontSize = String(Math.max(1, Math.round(Math.min(content.size, bounds.height))));
    // Update only the changed suffix, preserving the node and selections in the prefix.
    const displayed = newlines ? content.visualText : content.text;
    if (node.data !== displayed) {
      let prefix = 0;
      while (
        prefix < node.length &&
        prefix < displayed.length &&
        node.data[prefix] === displayed[prefix]
      )
        prefix++;
      node.replaceData(prefix, node.length - prefix, displayed.slice(prefix));
    }
    const size = Math.min(content.size, bounds.height) * (styled ? custom.scale : 1),
      weight =
        (styled && finite(custom.weight) ? custom.weight : null) ??
        (finite(slot.weight) ? slot.weight : null) ??
        (slot.bold ? 'bold' : 'normal'),
      font = `${slot.italic ? 'italic ' : ''}${weight} ${size}px ${fontFamily(family)}`;
    this.measure.font = font;
    this.measure.fontKerning = 'none';
    let fullLines = Array.from({length: content.lines}, () => '');
    const lineBounds = Array.from({length: content.lines}, () => ({
      left: Infinity,
      right: -Infinity,
      top: Infinity,
    }));
    let firstLine = Infinity;
    for (const entry of glyphs) if (entry.line < firstLine) firstLine = entry.line;
    for (const entry of glyphs) {
      const line = Math.min(content.lines - 1, Math.max(0, entry.line - firstLine)),
        row = lineBounds[line]!,
        glyph = entry.glyph;
      fullLines[line] += entry.text;
      row.left = Math.min(row.left, glyph.x);
      row.right = Math.max(row.right, glyph.x + glyph.width);
      row.top = Math.min(row.top, glyph.y);
    }
    const browserWidths = fullLines.map((line) => {
      const width = this.measure.measureText(line).width;
      return finite(width) && width > 0 ? width : 0;
    });
    // A declared stretch reproduces native condensed glyphs and their pitch: CSS spacing
    // precedes scaleX, so each advance is stretch * (browser advance + spacing). The first
    // row's glyph step anchors the pitch, as it anchors the fallback compression below.
    let spacing = 0;
    // Natural layout keeps the browser font's own advances; a non-finite stretch or pitch
    // is no declared advance at all.
    const declared = slot.vertical || natural ? undefined : slot.stretch,
      stretch = finite(declared) && declared > 0 ? declared : undefined,
      pitch =
        stretch !== undefined && finite(slot.pitch) && slot.pitch > 0 ? slot.pitch : undefined;
    const reference = '国';
    if (stretch !== undefined) {
      if (pitch !== undefined) {
        // A growing prefix can change its mix of narrow punctuation and full-width
        // glyphs. Calibrate tracking against one full-width cell for every reveal step.
        const width = this.measure.measureText(reference).width;
        if (finite(width)) spacing = Math.max(pitch / stretch - width, -width / 2);
      } else {
        const row = glyphs.filter((entry) => entry.line === firstLine && entry.text),
          count = row.reduce((n, entry) => n + Array.from(entry.text).length, 0),
          lastText = row.at(-1)?.text;
        if (row.length > 1 && count > 1 && lastText && browserWidths[0]) {
          const advance =
            (row.at(-1)!.glyph.x - row[0]!.glyph.x) / (count - Array.from(lastText).length);
          if (finite(advance))
            spacing = Math.max(
              advance / stretch - browserWidths[0] / count,
              -browserWidths[0] / count / 2,
            );
        }
      }
      if (!finite(spacing)) spacing = 0;
    }
    // Reader rules can change advances the canvas cannot see (letter or word spacing, font
    // features). Their rows are measured as laid out, so wrapping and fitting include them.
    const rules = styled && hasDomTextRules(custom);
    const measuredRows =
      rules &&
      this.measureRows(
        text,
        pitch === undefined ? fullLines : [...fullLines, reference],
        font,
        spacing,
        slot.vertical,
      );
    const referenceWidth = pitch !== undefined && measuredRows ? measuredRows.pop() : undefined;
    let widths =
      measuredRows ||
      browserWidths.map((width, line) => width + spacing * Array.from(fullLines[line]!).length);
    // A row without horizontal extent constrains nothing: one zero-advance row must not
    // collapse the whole slot to scaleX(0).
    let fit = 1;
    for (const [line, width] of widths.entries()) {
      if (slot.explicitLines && line > 0) break;
      const row = lineBounds[line]!,
        span = row.right - row.left;
      if (!(width > 0) || !(span > 0) || !finite(span)) continue;
      fit = Math.min(fit, span / width);
    }
    // Fit reader overrides against the same reference when the native pitch is fixed.
    const readerFit =
      pitch === undefined
        ? fit
        : referenceWidth && referenceWidth > 0
          ? pitch / referenceWidth
          : Infinity;
    let scale = natural
      ? 1
      : stretch !== undefined
        ? rules
          ? Math.min(stretch, readerFit)
          : stretch
        : fit;
    if (!finite(scale) || scale <= 0) scale = 1;
    const positioned: {line: number; top: number}[] = [];
    for (const [line, row] of lineBounds.entries())
      if (finite(row.top)) positioned.push({line, top: row.top});
    const firstPosition = positioned[0],
      lastPosition = positioned.at(-1);
    let nativeLineHeight = size;
    if (firstPosition && lastPosition && lastPosition.line > firstPosition.line) {
      const height =
        (lastPosition.top - firstPosition.top) / (lastPosition.line - firstPosition.line);
      if (finite(height) && height > 0) nativeLineHeight = height;
    }
    // A larger reader font spaces its rows apart instead of overlapping them.
    const lineHeight = natural ? Math.max(nativeLineHeight, size * 1.25) : nativeLineHeight;
    // The first row can hang to the left of subsequent rows (dialogue quotes).
    // text-indent preserves that offset; the float reserves the unused right
    // edge without splitting the Text node into independent visual rows.
    // Leave a small allowance for CSS subpixel rounding of measured advances. Native rows
    // accumulate per-glyph rounding of fractional spacing; an eighth of the font size still
    // admits no additional glyph.
    // Reflowed lines sum per-character advances, which likewise round differently in CSS.
    const allowance = slot.explicitLines || natural ? Math.max(1 / 16, size / 8) : 1 / 16;
    let origin = bounds.x;
    for (let line = 1; line < lineBounds.length; line++) {
      const left = lineBounds[line]!.left;
      if (finite(left)) {
        origin = left;
        break;
      }
    }
    const firstLeft = lineBounds[0]!.left,
      indent = (finite(firstLeft) ? firstLeft - origin : 0) / scale;
    if (natural && !slot.vertical) {
      // Natural spacing flows into as many lines as the text area needs. A wrapped
      // paragraph's widest native row is where the game wrapped, so it is the edge, and text
      // in the game's font reflows into the game's rows. A single row only shows where the
      // text ends; it may extend to the edge mirroring its left margin in the layer.
      // Rows ending more than two glyphs short of the widest row are deliberate breaks.
      const rights = lineBounds.map((row) => row.right);
      let widest = -Infinity,
        finiteRights = 0;
      for (const right of rights)
        if (finite(right)) {
          finiteRights++;
          widest = Math.max(widest, right);
        }
      const right = finiteRights > 1 ? widest : Math.max(widest, this.width - origin),
        glyph = content.size;
      const characters = [...new Set(fullLines.flatMap((row) => Array.from(row)))];
      const measuredCharacters = rules && this.measureRows(text, characters, font, 0);
      const advances = new Map(
        characters.map((character, index) => {
          const width = measuredCharacters
            ? measuredCharacters[index]
            : this.measure.measureText(character).width;
          return [character, finite(width) && width >= 0 ? width : size] as const;
        }),
      );
      const advance = (character: string) => advances.get(character) ?? size;
      fullLines = reflowTextRows(
        fullLines,
        rights.slice(0, -1).map((edge) => !Number.isFinite(edge) || edge < widest - glyph * 2),
        advance,
        right - origin - indent,
        right - origin,
      );
      widths = fullLines.map((row) =>
        Array.from(row).reduce((sum, character) => sum + advance(character), 0),
      );
    }
    const lines = fullLines.length;
    let measured = 1,
      widest = -Infinity;
    for (const [line, width] of widths.entries()) {
      const value = finite(width) ? width : 0;
      if (value > measured) measured = value;
      const padded = value + (line === 0 ? indent : 0);
      if (finite(padded) && padded > widest) widest = padded;
    }
    const wrapWidth = Math.max(1, widest === -Infinity ? 0 : widest) + allowance;
    const edge = widths.flatMap((width, line) => {
      const raw = width ? width + (line === 0 ? indent : 0) + allowance : 0,
        x = finite(raw) ? raw : 0;
      return [`${x}px ${line * lineHeight}px`, `${x}px ${(line + 1) * lineHeight}px`];
    });
    const shape = `polygon(${wrapWidth}px 0,${edge.join(',')},${wrapWidth}px ${lines * lineHeight}px)`;
    // Selections and dictionary highlights paint the line boxes, and the font's ascent and
    // descent where they exceed the line height; both pass the glyph cells. Text without a
    // native clip keeps them inside its box, with room for a highlight border.
    const lineTop = slot.vertical ? bounds.y : bounds.y - (lineHeight - size) / 2,
      textBottom = slot.vertical ? bounds.y + bounds.height : lineTop + lines * lineHeight,
      textRight = slot.vertical ? bounds.x + bounds.width : origin + wrapWidth * scale;
    const metrics: Partial<TextMetrics> = this.measure.measureText('国') ?? {},
      ascent = finite(metrics.fontBoundingBoxAscent) ? metrics.fontBoundingBoxAscent : 0,
      descent = finite(metrics.fontBoundingBoxDescent) ? metrics.fontBoundingBoxDescent : 0,
      overhang =
        (slot.vertical ? 0 : Math.max(0, (ascent + descent - lineHeight) / 2)) + HIGHLIGHT_ROOM;
    const left = Math.min(clip.x, Math.min(origin, bounds.x) - HIGHLIGHT_ROOM),
      top = Math.min(clip.y, lineTop - overhang);
    const frame = content.clipped
      ? clip
      : {
          x: left,
          y: top,
          width: Math.max(clip.x + clip.width, textRight + HIGHLIGHT_ROOM) - left,
          height: Math.max(clip.y + clip.height, textBottom + overhang) - top,
        };
    box.style.cssText = `position:absolute;left:${frame.x}px;top:${frame.y}px;width:${frame.width}px;height:${frame.height}px;overflow:${natural ? 'visible' : 'hidden'};pointer-events:none;z-index:${finite(z) ? z : 0}`;
    // A control moved to the native text end by follow() returns to its own place on show.
    // cssText replaces the whole inline block, so this must follow it.
    box.style.translate = '';
    let filter = '';
    const outline = content.outline;
    if (!overlay && ((family && atlasTint) || content.shadows.length || outline)) {
      const ns = 'http://www.w3.org/2000/svg';
      if (!nodes.tint) {
        const svg = document.createElementNS(ns, 'svg'),
          f = document.createElementNS(ns, 'filter'),
          id = `atlas-tint-${++nextTint}`;
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.style.position = 'absolute';
        f.id = id;
        f.setAttribute('color-interpolation-filters', 'sRGB');
        svg.append(f);
        box.append(svg);
        nodes.tint = {filter: f, id, key: ''};
      }
      // Atlas glyph ink is white and takes the text color here. Browser-font glyphs already
      // have their CSS color, so their ink only carries the reveal alpha.
      const c = family && atlasTint ? content.color : 0xffffff,
        key = JSON.stringify([
          c,
          content.shadows,
          outline ?? null,
          content.alpha,
          scale,
          measured,
          indent,
          lineHeight,
          lines,
        ]);
      if (nodes.tint.key !== key) {
        const f = nodes.tint.filter;
        f.replaceChildren();
        // Derive every effect from the browser-shaped glyph alpha, before tinting.
        // Independent branches avoid casting shadows from other shadow passes.
        const primitive = (name: string, attributes: Record<string, string | number>) => {
          const e = document.createElementNS(ns, name);
          for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
          f.append(e);
          return e;
        };
        // Malformed effects fall back to no offset, no radius and no colour instead of
        // poisoning the filter region with NaN.
        const passes = content.shadows
            .filter((shadow) => shadow && typeof shadow === 'object')
            .map((shadow, index) => ({
              index,
              x: finite(shadow.x) ? shadow.x : 0,
              y: finite(shadow.y) ? shadow.y : 0,
              color: finite(shadow.color) ? shadow.color : 0,
              alpha: finite(shadow.alpha) ? shadow.alpha : 0,
            })),
          radiusX = finite(outline?.radiusX) && outline!.radiusX > 0 ? outline!.radiusX : 0,
          radiusY = finite(outline?.radiusY) && outline!.radiusY > 0 ? outline!.radiusY : 0,
          edgeX = radiusX / scale,
          edgeY = radiusY;
        // A hanging first-row indent places glyphs left of the element's origin.
        const minX = Math.min(0, indent, ...passes.map((s) => s.x / scale)) - edgeX,
          minY = Math.min(0, ...passes.map((s) => s.y)) - edgeY,
          maxX = Math.max(0, ...passes.map((s) => s.x)) / scale + edgeX,
          maxY = Math.max(0, ...passes.map((s) => s.y)) + edgeY;
        f.setAttribute('filterUnits', 'userSpaceOnUse');
        f.setAttribute('x', String(minX - 1));
        f.setAttribute('y', String(minY - 1));
        f.setAttribute('width', String(measured + maxX - minX + 2));
        f.setAttribute('height', String(lineHeight * lines + maxY - minY + 2));
        primitive('feColorMatrix', {
          type: 'matrix',
          in: 'SourceGraphic',
          result: 'ink',
          values: `${((c >>> 16) & 255) / 255} 0 0 0 0 0 ${((c >>> 8) & 255) / 255} 0 0 0 0 0 ${(c & 255) / 255} 0 0 0 0 0 ${Math.max(0, Math.min(255, content.alpha)) / 255} 0`,
        });
        for (const pass of passes) {
          primitive('feOffset', {
            in: 'SourceAlpha',
            dx: pass.x / scale,
            dy: pass.y,
            result: `offset-${pass.index}`,
          });
          primitive('feFlood', {
            'flood-color': `#${(pass.color & 0xffffff).toString(16).padStart(6, '0')}`,
            'flood-opacity': Math.max(0, Math.min(255, pass.alpha)) / 255,
            result: `color-${pass.index}`,
          });
          primitive('feComposite', {
            in: `color-${pass.index}`,
            in2: `offset-${pass.index}`,
            operator: 'in',
            result: `shadow-${pass.index}`,
          });
        }
        if (outline) {
          // A native edge surrounds the ink by its radii; dilation of the browser
          // glyph's alpha is the equivalent shape at the browser's glyph outline.
          const columns = Math.round(radiusX) * 2 + 1,
            rows = Math.round(radiusY) * 2 + 1,
            weights = outline.weights;
          if (
            weights?.length === columns * rows &&
            Array.from(weights).every((weight) => finite(weight))
          )
            // Native edges sum weighted coverage and clamp; filter results clamp the same way.
            // Kernel cells are native pixels, so their x spacing undoes the text's scaleX.
            primitive('feConvolveMatrix', {
              in: 'SourceAlpha',
              order: `${columns} ${rows}`,
              kernelMatrix: Array.from(weights).join(' '),
              divisor: 1,
              targetX: Math.round(radiusX),
              targetY: Math.round(radiusY),
              edgeMode: 'none',
              kernelUnitLength: `${1 / scale} 1`,
              result: 'edge-shape',
            });
          else
            primitive('feMorphology', {
              in: 'SourceAlpha',
              operator: 'dilate',
              radius: `${edgeX} ${edgeY}`,
              result: 'edge-shape',
            });
          primitive('feFlood', {
            'flood-color': `#${((finite(outline.color) ? outline.color : 0) & 0xffffff).toString(16).padStart(6, '0')}`,
            'flood-opacity':
              (finite(outline.alpha) ? Math.max(0, Math.min(255, outline.alpha)) : 0) / 255,
            result: 'edge-color',
          });
          primitive('feComposite', {
            in: 'edge-color',
            in2: 'edge-shape',
            operator: 'in',
            result: 'edge',
          });
        }
        const merge = primitive('feMerge', {});
        for (const name of [
          ...passes.map((pass) => `shadow-${pass.index}`),
          ...(outline ? ['edge'] : []),
          'ink',
        ]) {
          const e = document.createElementNS(ns, 'feMergeNode');
          e.setAttribute('in', name);
          merge.append(e);
        }
        nodes.tint.key = key;
      }
      filter = `filter:url(#${nodes.tint.id});`;
    }
    text.style.cssText = `position:absolute;display:block;left:${origin - frame.x}px;top:${lineTop - frame.y}px;width:${wrapWidth}px;text-indent:${indent}px;--text-wrap-height:${lines * lineHeight}px;--text-wrap-shape:${shape};white-space:${newlines ? 'pre' : 'break-spaces'};word-break:break-all;line-break:anywhere;hyphens:none;font:${font};font-kerning:none;font-variant-ligatures:none;letter-spacing:${spacing}px;${filter}line-height:${lineHeight}px;color:${overlay ? 'transparent' : `#${(content.color & 0xffffff).toString(16).padStart(6, '0')}`};opacity:${filter || overlay ? 1 : Math.min(255, content.alpha) / 255};transform:scaleX(${scale});transform-origin:0 0;user-select:${interactive ? 'text' : 'none'};-webkit-user-select:${interactive ? 'text' : 'none'};pointer-events:${interactive ? 'auto' : 'none'};cursor:${interactive ? 'text' : 'default'};outline:none`;
    // Reveal alpha and glyph colours belong to glyphs, not paragraph identity. Custom
    // highlight ranges preserve them without fragmenting text or changing wrapping.
    if (nodes.ink) this.clearInk(nodes.ink);
    const inked = (glyph: TextGlyph) =>
      finite(glyph.alpha) &&
      glyph.alpha > 0 &&
      (glyph.alpha < content.alpha || glyph.color !== content.color);
    if (
      !overlay &&
      typeof CSS !== 'undefined' &&
      CSS.highlights &&
      typeof Highlight !== 'undefined' &&
      glyphs.some((entry) => inked(entry.glyph))
    ) {
      if (!nodes.ink) {
        const style = document.createElement('style');
        box.append(style);
        nodes.ink = {style, names: []};
      }
      // Visual rows are presentation: a newline separates each pair of columns, so a row
      // starts after the preceding displayed rows and their separators.
      const starts: number[] = [];
      if (newlines) {
        let start = 0;
        for (const row of node.data.split('\n')) {
          starts.push(start);
          start += row.length + 1;
        }
      }
      const rules: string[] = [];
      let offset = 0,
        previousLine = firstLine;
      for (const entry of glyphs) {
        const glyph = entry.glyph;
        if (newlines && entry.line !== previousLine) {
          const line = Math.min(fullLines.length - 1, Math.max(0, entry.line - firstLine));
          offset = Math.min(node.length, starts[line] ?? offset);
        }
        previousLine = entry.line;
        // The node holds the glyph's text when revealed and one space per code point
        // otherwise, so the range length follows the same form.
        const length = revealed(glyph) ? entry.text.length : Array.from(entry.text).length,
          end = Math.max(offset, Math.min(node.length, offset + length));
        if (inked(glyph) && end > offset) {
          const range = document.createRange(),
            name = `game-ink-${++nextInk}`;
          range.setStart(node, offset);
          range.setEnd(node, end);
          CSS.highlights.set(name, new Highlight(range));
          nodes.ink.names.push(name);
          const c = glyph.color,
            alpha = Math.min(1, Math.max(0, glyph.alpha / content.alpha));
          rules.push(
            `.game-glyph-slots [data-game-text]::highlight(${name}){color:rgb(${(c >>> 16) & 255} ${(c >>> 8) & 255} ${c & 255}/${alpha})}`,
          );
        }
        offset = end;
      }
      nodes.ink.style.textContent = rules.join('\n');
    }
    if (slot.vertical) {
      text.style.writingMode = 'vertical-rl';
      text.style.textOrientation = 'mixed';
      text.style.whiteSpace = 'pre';
      text.style.width = `${bounds.width}px`;
      text.style.height = `${Math.max(bounds.height, measured)}px`;
      text.style.top = `${bounds.y - frame.y}px`;
      text.style.lineHeight = `${bounds.width}px`;
      // Columns are placed by their x offsets, so a hanging first-row indent is meaningless.
      text.style.textIndent = '0px';
      const squeeze = measured > 0 ? bounds.height / measured : 1;
      text.style.transform = `scaleY(${finite(squeeze) && squeeze > 0 ? Math.min(1, squeeze) : 1})`;
      text.style.filter = '';
      text.style.opacity = overlay ? '1' : String(Math.min(255, content.alpha) / 255);
    }
    // Reader CSS is applied last so that it overrides every computed declaration.
    if (document.getSelection()?.containsNode(node, true) || nodes.highlights.length)
      this.queueSelection();
  }
  /**
   * Moves `followerId`'s box by the distance between `leaderId`'s native text end and where
   * its browser text ends. Restyled dialogue ends elsewhere than the native row; a control
   * drawn at the native end (a wait marker) follows it. Forces layout; call after both
   * slots are shown. The next `show` of the follower resets the offset.
   */
  follow(followerId: string, leaderId: string): void {
    const leader = this.nodes.get(leaderId),
      follower = this.nodes.get(followerId),
      buffer = this.buffers.get(leaderId);
    if (!leader || !follower || !Array.isArray(buffer)) return;
    let last: TextGlyph | undefined;
    for (let index = buffer.length - 1; index >= 0; index--) {
      const glyph = buffer[index];
      if (
        glyph &&
        finite(glyph.alpha) &&
        glyph.alpha > 0 &&
        glyph.text &&
        finite(glyph.x) &&
        finite(glyph.y) &&
        finite(glyph.width) &&
        finite(glyph.height) &&
        glyph.width > 0 &&
        glyph.height > 0
      ) {
        last = glyph;
        break;
      }
    }
    if (!last || leader.box.hidden || follower.box.hidden) return;
    const {node} = leader;
    if (!node.length) return;
    const end = node.length,
      start = end - (end > 1 && /[\udc00-\udfff]/.test(node.data[end - 1]!) ? 2 : 1),
      range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    if (typeof range.getClientRects !== 'function') return;
    if (typeof this.element.getBoundingClientRect !== 'function') return;
    const rect = Array.from(range.getClientRects()).at(-1),
      layer = this.element.getBoundingClientRect(),
      sx = layer.width / this.width,
      sy = layer.height / this.height;
    if (!rect || !(sx > 0) || !(sy > 0) || !finite(sx) || !finite(sy)) return;
    const dx = (rect.right - layer.left) / sx - (last.x + last.width),
      dy = ((rect.top + rect.bottom) / 2 - layer.top) / sy - (last.y + last.height / 2);
    if (!finite(dx) || !finite(dy)) return;
    follower.box.style.translate = `${dx}px ${dy}px`;
    // A clipped follower must not be cut off by its native bounds after moving.
    follower.box.style.overflow = 'visible';
  }
  /**
   * Unscaled layout widths of `rows` in this layer; null when the layer is not rendered.
   * Forces layout, so it is used only when reader CSS affects advances.
   */
  private measureRows(
    text: HTMLSpanElement,
    rows: readonly string[],
    font: string,
    spacing: number,
    vertical = false,
  ): number[] | null {
    if (typeof this.element.getBoundingClientRect !== 'function') return null;
    const layer = this.element.getBoundingClientRect(),
      scale = layer.width / this.width,
      box = text.parentElement;
    if (vertical || !box || !(scale > 0) || !finite(scale)) return null;
    // Same element, classes and ancestors as the text, so reader selectors match it.
    const probe = (this.probe ??= document.createElement('span'));
    probe.className = text.className;
    probe.lang = text.lang;
    probe.dataset.gameText = '';
    if (text.dataset.fontSize) probe.dataset.fontSize = text.dataset.fontSize;
    probe.style.cssText = `left:0;top:0;font:${font};font-kerning:none;font-variant-ligatures:none;letter-spacing:${spacing}px;--text-wrap-height:0px`;
    // Reader rules cannot move, wrap or hide the probe.
    for (const [name, value] of [
      ['position', 'absolute'],
      ['display', 'inline-block'],
      ['visibility', 'hidden'],
      ['white-space', 'pre'],
      ['transform', 'none'],
      ['width', 'auto'],
    ] as const)
      probe.style.setProperty(name, value, 'important');
    box.append(probe);
    try {
      return rows.map((row) => {
        probe.textContent = row;
        if (!row || typeof probe.getBoundingClientRect !== 'function') return 0;
        const width = probe.getBoundingClientRect().width / scale;
        return finite(width) && width > 0 ? width : 0;
      });
    } finally {
      probe.remove();
    }
  }
  /** Hides a slot's box and drops its highlight ranges. */
  private reset(nodes: GlyphNode): void {
    nodes.box.hidden = true;
    if (nodes.ink) this.clearInk(nodes.ink);
    for (const highlight of nodes.highlights.splice(0)) highlight.remove();
  }
  private clearInk(ink: InkHighlights): void {
    const highlights = typeof CSS === 'undefined' ? undefined : CSS.highlights;
    for (const name of ink.names) highlights?.delete(name);
    ink.names.length = 0;
    ink.style.textContent = '';
  }
  /** Paint range rectangles as siblings of the filtered glyphs. Native selection
   * backgrounds are tinted with the font and can become black during animation. */
  private paintSelection(): void {
    if (typeof this.element.getBoundingClientRect !== 'function') return;
    const selection = document.getSelection(),
      layer = this.element.getBoundingClientRect(),
      sx = layer.width / this.width,
      sy = layer.height / this.height;
    for (const {box, node, highlights} of this.nodes.values()) {
      const rectangles: DOMRect[] = [];
      if (
        selection &&
        !selection.isCollapsed &&
        !box.hidden &&
        !box.inert &&
        sx > 0 &&
        sy > 0 &&
        typeof box.getBoundingClientRect === 'function'
      ) {
        for (let i = 0; i < selection.rangeCount; i++) {
          const selected = selection.getRangeAt(i);
          if (!selected.intersectsNode(node)) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          if (selected.startContainer === node) range.setStart(node, selected.startOffset);
          if (selected.endContainer === node) range.setEnd(node, selected.endOffset);
          if (typeof range.getClientRects !== 'function') continue;
          rectangles.push(
            ...Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0),
          );
        }
      }
      const origin = rectangles.length ? box.getBoundingClientRect() : undefined;
      for (const [i, r] of rectangles.entries()) {
        let highlight = highlights[i];
        if (!highlight) {
          highlight = document.createElement('div');
          highlight.className = 'game-text-selection';
          highlight.setAttribute('aria-hidden', 'true');
          box.append(highlight);
          highlights.push(highlight);
        }
        highlight.style.cssText = `position:absolute;pointer-events:none;user-select:none;left:${(r.x - origin!.x) / sx}px;top:${(r.y - origin!.y) / sy}px;width:${r.width / sx}px;height:${r.height / sy}px`;
      }
      for (const highlight of highlights.splice(rectangles.length)) highlight.remove();
    }
  }
  retain(ids: ReadonlySet<string>, buffers: ReadonlySet<string> = ids): void {
    for (const [id, n] of this.nodes) {
      if (!buffers.has(id)) {
        this.reset(n);
        n.box.remove();
        this.nodes.delete(id);
      } else if (!ids.has(id)) this.reset(n);
    }
    for (const id of this.buffers.keys()) if (!buffers.has(id)) this.buffers.delete(id);
  }
  clear(): void {
    this.retain(new Set());
  }
  dispose(): void {
    document.removeEventListener('selectionchange', this.queueSelection);
    document.removeEventListener('copy', this.copy);
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.selectionFrame);
    this.selectionFrame = 0;
    this.clear();
    this.element.remove();
  }
}
