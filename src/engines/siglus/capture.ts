import type {ByteSource} from '../../core/source.js';

const bmpHeaderSize = 54;

const captureFooterSize = 28;

export function encodeCaptureBmp(image: ImageData, flags: readonly number[]): Uint8Array {
  const {width, height, data} = image;
  const imageEnd = bmpHeaderSize + data.length;
  const output = new Uint8Array(imageEnd + captureFooterSize + flags.length * 4);
  const header = new DataView(output.buffer);
  // 1.1.102.1 0x5fde70 writes a top-down, 32-bit BMP. Its file size field
  // points to the end of the image, before the trailing footer + flags.
  header.setUint16(0, 0x4d42, true);
  header.setUint32(2, imageEnd, true);
  header.setUint32(10, bmpHeaderSize, true);
  header.setUint32(14, 40, true);
  header.setInt32(18, width, true);
  header.setInt32(22, -height, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 32, true);
  for (let index = 0; index < data.length; index += 4) {
    output[bmpHeaderSize + index] = data[index + 2]!;
    output[bmpHeaderSize + index + 1] = data[index + 1]!;
    output[bmpHeaderSize + index + 2] = data[index]!;
    output[bmpHeaderSize + index + 3] = data[index + 3]!;
  }
  // Native trailer (writer 0x66ce20): 28-byte footer at imageEnd (size field
  // 0x1c at +0, bmp size at +4, flag bytes at +8, flag count at +0xc; string
  // section fields zero here), then the int flags at imageEnd+28. The
  // string section (empty in TS) would follow the flags.
  header.setUint32(imageEnd, captureFooterSize, true);
  header.setUint32(imageEnd + 4, imageEnd, true);
  header.setUint32(imageEnd + 8, flags.length * 4, true);
  header.setUint32(imageEnd + 12, flags.length, true);
  for (let index = 0; index < flags.length; index++) {
    header.setInt32(imageEnd + captureFooterSize + index * 4, flags[index]!, true);
  }
  return output;
}

export async function readCaptureBmpFlags(
  source: ByteSource,
  count: number,
  signal?: AbortSignal,
): Promise<number[]> {
  if (count <= 0 || source.size < bmpHeaderSize) return [];
  const prefix = await source.read(0, bmpHeaderSize, signal);
  const header = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  if (header.getUint16(0, true) !== 0x4d42) return [];
  const imageEnd = header.getUint32(2, true);
  const pixelStart = header.getUint32(10, true);
  const dibSize = header.getUint32(14, true);
  if (dibSize < 40 || pixelStart < 14 + dibSize || imageEnd <= pixelStart || imageEnd > source.size)
    return [];
  // Native files carry a 28-byte footer (size 0x1c) at imageEnd with the
  // flags after it (writer 0x66d6a1/0x66d6e0); pre-footer TS files keep the
  // flags immediately at imageEnd.
  let flagsStart = imageEnd;
  if (imageEnd + 4 <= source.size) {
    const footer = await source.read(imageEnd, 4, signal);
    if (
      new DataView(footer.buffer, footer.byteOffset, footer.byteLength).getUint32(0, true) ===
      captureFooterSize
    ) {
      flagsStart = imageEnd + captureFooterSize;
    }
  }
  const length = Math.min(count, Math.floor((source.size - flagsStart) / 4));
  if (!length) return [];
  const bytes = await source.read(flagsStart, length * 4, signal);
  const flags = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({length}, (_, index) => flags.getInt32(index * 4, true));
}

function blendMode(mode: string): GlobalCompositeOperation {
  switch (mode) {
    case 'plus-lighter':
      return 'lighter';
    case 'multiply':
    case 'screen':
      return mode;
    default:
      return 'source-over';
  }
}

type Axes = readonly [a: number, b: number, c: number, d: number];
const identityAxes: Axes = [1, 0, 0, 1];

function captureAxes(style: CSSStyleDeclaration, [a, b, c, d]: Axes): Axes {
  if (
    (!style.rotate || style.rotate === 'none') &&
    (!style.scale || style.scale === 'none') &&
    (!style.transform || style.transform === 'none')
  )
    return [a, b, c, d];
  // The renderer uses affine transforms, including orthographic rotateX/rotateY.
  const matrix =
    style.transform && style.transform !== 'none'
      ? new DOMMatrixReadOnly(style.transform)
      : {a: 1, b: 0, c: 0, d: 1};
  const [sx = 1, sy = sx] =
    style.scale && style.scale !== 'none' ? style.scale.split(' ').map(Number) : [];
  const angle =
    style.rotate && style.rotate !== 'none' ? (Number.parseFloat(style.rotate) * Math.PI) / 180 : 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = cos * sx,
    y = sin * sx,
    u = -sin * sy,
    v = cos * sy;
  const ma = x * matrix.a + u * matrix.b;
  const mb = y * matrix.a + v * matrix.b;
  const mc = x * matrix.c + u * matrix.d;
  const md = y * matrix.c + v * matrix.d;
  return [a * ma + c * mb, b * ma + d * mb, a * mc + c * md, b * mc + d * md];
}

function ancestorAxes(element: HTMLElement): Axes {
  const parent = element.parentElement;
  return parent ? captureAxes(getComputedStyle(parent), ancestorAxes(parent)) : identityAxes;
}

function insetBounds(clip: string, width: number, height: number): number[] | undefined {
  const match = /^inset\(([-.0-9px% ]+)\)$/.exec(clip);
  if (!match) return;
  const edges = match[1]!.split(/ +/);
  const [top, right = top, bottom = top, left = right] = edges;
  const pixels = (edge: string, size: number): number =>
    Number.parseFloat(edge) * (edge.endsWith('%') ? size / 100 : 1);
  const x = pixels(left!, width);
  const y = pixels(top!, height);
  return [
    x,
    y,
    Math.max(0, width - x - pixels(right!, width)),
    Math.max(0, height - y - pixels(bottom!, height)),
  ];
}

/**
 * Render the displayed game layers in stage coordinates before
 * reducing the thumbnail. When `base` is given (the WebGL2 snapshot
 * canvas), it is drawn across the stage rect first and the DOM
 * layers composite over it — hybrid captures then match the screen
 * in both pure-GL and mixed DOM/GL scenes; without it the surface
 * starts opaque black, as before.
 */
export function captureLayers(
  width: number,
  height: number,
  bounds: DOMRect,
  layers: readonly HTMLElement[],
  substitute?: {target: HTMLCanvasElement; image: HTMLCanvasElement; bounds: DOMRect},
  offsetX = 0,
  offsetY = 0,
  include?: (element: HTMLElement) => boolean,
  base?: HTMLCanvasElement,
): HTMLCanvasElement {
  const left = bounds.left - (offsetX * bounds.width) / width;
  const top = bounds.top - (offsetY * bounds.height) / height;
  const createSurface = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.setTransform(
      width / bounds.width,
      0,
      0,
      height / bounds.height,
      (-left * width) / bounds.width,
      (-top * height) / bounds.height,
    );
    return context;
  };
  const result = createSurface();
  if (base && base.width > 0 && base.height > 0) {
    result.drawImage(base, left, top, bounds.width, bounds.height);
  } else {
    result.fillStyle = 'black';
    result.fillRect(left, top, bounds.width, bounds.height);
  }

  const draw = (context: CanvasRenderingContext2D, element: HTMLElement, inherited: Axes): void => {
    if (include && !include(element)) return;
    if (element === substitute?.target) {
      const {left, top, width, height} = substitute.bounds;
      context.drawImage(substitute.image, left, top, width, height);
      return;
    }
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const opacity = Number(style.opacity);
    if (!opacity) return;
    const blend = blendMode(style.mixBlendMode);
    const rect = element.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const axes = captureAxes(style, inherited);
    const [a, b, c, d] = axes;
    // Recover the transformed local origin from the enclosing DOM rectangle.
    // This includes translations, layout positions, and CSS transform origins.
    const x = rect.left - Math.min(0, a * width) - Math.min(0, c * height);
    const y = rect.top - Math.min(0, b * width) - Math.min(0, d * height);
    const clip = insetBounds(style.clipPath, width, height);
    context.save();
    const clipRect = (rect: readonly number[]) => {
      context.beginPath();
      context.save();
      context.transform(a, b, c, d, x, y);
      context.rect(rect[0]!, rect[1]!, rect[2]!, rect[3]!);
      context.restore();
      context.clip();
    };
    if (style.overflow === 'hidden' || style.overflow === 'clip') clipRect([0, 0, width, height]);
    if (clip) clipRect(clip);
    const drawContents = (target: CanvasRenderingContext2D): void => {
      const background = style.backgroundColor !== 'rgba(0, 0, 0, 0)';
      if (width && height && (background || element instanceof HTMLCanvasElement)) {
        target.save();
        target.transform(a, b, c, d, x, y);
        if (background) {
          target.fillStyle = style.backgroundColor;
          target.fillRect(0, 0, width, height);
        }
        if (element instanceof HTMLCanvasElement && element.width > 0 && element.height > 0)
          target.drawImage(element, 0, 0, width, height);
        target.restore();
      }
      if (!(element instanceof HTMLCanvasElement)) {
        const children: {el: HTMLElement; z: number; order: number}[] = [];
        let order = 0;
        for (const child of element.children) {
          if (!(child instanceof HTMLElement)) continue;
          const rawZ = getComputedStyle(child).zIndex;
          const z = rawZ === 'auto' || rawZ === '' ? 0 : Number(rawZ) || 0;
          children.push({el: child, z, order: order++});
        }
        children.sort((a, b) => a.z - b.z || a.order - b.order);
        for (const {el} of children) draw(target, el, axes);
      }
    };
    if (opacity < 1 || blend !== 'source-over' || style.filter !== 'none') {
      const group = createSurface();
      drawContents(group);
      context.globalAlpha = opacity;
      context.globalCompositeOperation = blend;
      context.filter = style.filter;
      context.drawImage(group.canvas, left, top, bounds.width, bounds.height);
    } else drawContents(context);
    context.restore();
  };
  for (const layer of layers) draw(result, layer, ancestorAxes(layer));
  return result.canvas;
}
