import type {ViewportScreenMapping} from './window-display.js';

const finiteOr = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback;
const positiveFinite = (value: number, fallback = 1): number =>
  Number.isFinite(value) && value > 0 ? value : fallback;

interface LinearTransform {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

function parseTransform(value: string | null | undefined): LinearTransform | null {
  if (!value || value === 'none') return null;
  const text = value.trim();
  const matrix = /^matrix\(([^)]+)\)$/.exec(text);
  if (matrix) {
    const parts = matrix[1]!.split(',').map(Number);
    if (parts.length === 6 && parts.every(Number.isFinite))
      return {a: parts[0]!, b: parts[1]!, c: parts[2]!, d: parts[3]!};
  }
  const matrix3d = /^matrix3d\(([^)]+)\)$/.exec(text);
  if (matrix3d) {
    const parts = matrix3d[1]!.split(',').map(Number);
    if (parts.length === 16 && parts.every(Number.isFinite))
      return {a: parts[0]!, b: parts[1]!, c: parts[4]!, d: parts[5]!};
  }
  return null;
}

/** Screen-positioned auxiliary windows, independent of their browser containing block. */
export interface WindowCoordinatesHost {
  setPosition(element: HTMLElement, x: number, y: number): void;
  readPosition(element: HTMLElement): readonly [number, number];
  viewportToScreen(x: number, y: number): readonly [number, number];
  forget(element: HTMLElement): void;
}

/** Keeps native screen positions stable inside a scaled, positioned browser window.
 * Refresh after the containing block's layout or virtual desktop position changes. */
export class BrowserWindowCoordinatesHost implements WindowCoordinatesHost {
  private readonly positions = new Map<HTMLElement, readonly [number, number]>();

  constructor(
    readonly parent: HTMLElement,
    private readonly readMapping: () => ViewportScreenMapping,
  ) {}

  viewportToScreen(x: number, y: number): readonly [number, number] {
    const mapping = this.readSafeMapping();
    const cssX = finiteOr(x);
    const cssY = finiteOr(y);
    return [
      finiteOr(mapping.originX + cssX * mapping.nativePixelsPerCssX),
      finiteOr(mapping.originY + cssY * mapping.nativePixelsPerCssY),
    ];
  }

  setPosition(element: HTMLElement, x: number, y: number): void {
    const position: readonly [number, number] = [finiteOr(x), finiteOr(y)];
    this.positions.set(element, position);
    this.place(element, position[0], position[1]);
  }

  readPosition(element: HTMLElement): readonly [number, number] {
    const position = this.positions.get(element);
    if (position === undefined) throw new Error('Browser window has no registered screen position');
    return [...position];
  }

  forget(element: HTMLElement): void {
    this.positions.delete(element);
  }

  refresh(): void {
    for (const [element, [x, y]] of this.positions) this.place(element, x, y);
  }

  private place(element: HTMLElement, x: number, y: number): void {
    const mapping = this.readSafeMapping();
    const bounds = this.parent.getBoundingClientRect?.();
    if (!bounds) return;
    const left = finiteOr(bounds.left, NaN);
    const top = finiteOr(bounds.top, NaN);
    const right = finiteOr(bounds.right, NaN);
    const bottom = finiteOr(bounds.bottom, NaN);
    const width = Number.isFinite(right)
      ? right - left
      : Number.isFinite(bounds.width)
        ? bounds.width
        : NaN;
    const height = Number.isFinite(bottom)
      ? bottom - top
      : Number.isFinite(bounds.height)
        ? bounds.height
        : NaN;
    // Hidden/detached parents have no measurable transform; retain the native
    // position so the next visible layout can restore the corresponding placement.
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(top) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0 ||
      !(this.parent.offsetWidth > 0) ||
      !(this.parent.offsetHeight > 0)
    )
      return;
    const screenX = (x - mapping.originX) / mapping.nativePixelsPerCssX;
    const screenY = (y - mapping.originY) / mapping.nativePixelsPerCssY;
    const clientLeft = finiteOr(this.parent.clientLeft, 0);
    const clientTop = finiteOr(this.parent.clientTop, 0);
    const transform = this.parentTransform();
    if (transform) {
      const determinant = transform.a * transform.d - transform.b * transform.c;
      if (Number.isFinite(determinant) && Math.abs(determinant) > 1e-12) {
        const centerX = left + width / 2;
        const centerY = top + height / 2;
        const dx = screenX - centerX;
        const dy = screenY - centerY;
        const localX =
          this.parent.offsetWidth / 2 +
          (transform.d * dx - transform.c * dy) / determinant -
          clientLeft;
        const localY =
          this.parent.offsetHeight / 2 +
          (-transform.b * dx + transform.a * dy) / determinant -
          clientTop;
        if (Number.isFinite(localX) && Number.isFinite(localY)) {
          element.style.left = `${localX}px`;
          element.style.top = `${localY}px`;
          return;
        }
      }
    }
    const scaleX = positiveFinite(width / this.parent.offsetWidth);
    const scaleY = positiveFinite(height / this.parent.offsetHeight);
    element.style.left = `${finiteOr((screenX - left) / scaleX - clientLeft)}px`;
    element.style.top = `${finiteOr((screenY - top) / scaleY - clientTop)}px`;
  }

  private readSafeMapping(): ViewportScreenMapping {
    const mapping = this.readMapping();
    return {
      originX: finiteOr(mapping.originX),
      originY: finiteOr(mapping.originY),
      nativePixelsPerCssX: positiveFinite(mapping.nativePixelsPerCssX),
      nativePixelsPerCssY: positiveFinite(mapping.nativePixelsPerCssY),
    };
  }

  private parentTransform(): LinearTransform | null {
    const parent = this.parent as HTMLElement & {ownerDocument?: Document | null};
    const view = parent.ownerDocument?.defaultView;
    try {
      const style =
        view && typeof view.getComputedStyle === 'function'
          ? view.getComputedStyle(this.parent)
          : typeof globalThis.getComputedStyle === 'function'
            ? globalThis.getComputedStyle(this.parent)
            : undefined;
      return parseTransform(style?.transform);
    } catch {
      return null;
    }
  }
}
