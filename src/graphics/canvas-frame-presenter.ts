import type {Rect} from './surface.js';
import {beginRuntimeSpan, recordRuntimeMetric} from '../platform/runtime-performance.js';

const canvasVersions = new WeakMap<HTMLCanvasElement, object>();

/** Other drawing paths call this when they modify a canvas owned by a frame presenter. */
export function invalidateCanvasFrame(canvas: HTMLCanvasElement): object {
  const version = {};
  canvasVersions.set(canvas, version);
  return version;
}

function validDamage(damage: Rect, width: number, height: number): boolean {
  const {x, y} = damage,
    w = damage.width,
    h = damage.height;
  return (
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y) &&
    Number.isSafeInteger(w) &&
    Number.isSafeInteger(h) &&
    x >= 0 &&
    y >= 0 &&
    w > 0 &&
    h > 0 &&
    x + w <= width &&
    y + h <= height
  );
}

/** Avoid uploading an unchanged mutable ImageData; callers advance revision when its bytes change. */
export class CanvasFramePresenter {
  private frame: object | null = null;
  private revision: object | null = null;
  private canvasVersion: object | undefined;
  private canvasWidth = 0;
  private canvasHeight = 0;
  private frameWidth = 0;
  private frameHeight = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly context: CanvasRenderingContext2D,
  ) {}

  /** Damage covers all writes since this presenter last consumed the frame. Omit for a full upload. */
  present(frame: ImageData, revision: object, damage?: Rect): void {
    const canvasWidth = this.canvas.width,
      canvasHeight = this.canvas.height,
      frameWidth = frame.width,
      frameHeight = frame.height;
    if (
      !Number.isSafeInteger(frameWidth) ||
      !Number.isSafeInteger(frameHeight) ||
      frameWidth <= 0 ||
      frameHeight <= 0
    )
      throw new Error('Invalid canvas frame dimensions');
    const intact =
      this.frame === frame &&
      this.canvasWidth === canvasWidth &&
      this.canvasHeight === canvasHeight &&
      this.frameWidth === frameWidth &&
      this.frameHeight === frameHeight &&
      this.canvasVersion === canvasVersions.get(this.canvas);
    if (intact && this.revision === revision) return;
    const partial = intact && damage !== undefined && validDamage(damage, frameWidth, frameHeight);
    const pixels = partial ? damage.width * damage.height : frameWidth * frameHeight;
    const finishUpload = beginRuntimeSpan('graphics.canvas.upload');
    try {
      if (partial)
        this.context.putImageData(frame, 0, 0, damage.x, damage.y, damage.width, damage.height);
      else this.context.putImageData(frame, 0, 0);
    } finally {
      finishUpload?.({width: frameWidth, height: frameHeight, pixels, partial});
      recordRuntimeMetric('graphics.canvas.upload.pixels', pixels);
    }
    this.finish(frame, revision, canvasWidth, canvasHeight, frameWidth, frameHeight);
  }

  /** Copy a canvas-sized image, such as a WebGL canvas, replacing every canvas pixel. */
  presentImage(image: HTMLCanvasElement | OffscreenCanvas, revision: object): void {
    const canvasWidth = this.canvas.width,
      canvasHeight = this.canvas.height,
      frameWidth = image.width,
      frameHeight = image.height;
    const intact =
      this.frame === image &&
      this.canvasWidth === canvasWidth &&
      this.canvasHeight === canvasHeight &&
      this.frameWidth === frameWidth &&
      this.frameHeight === frameHeight &&
      this.canvasVersion === canvasVersions.get(this.canvas);
    if (intact && this.revision === revision) return;
    const finishCopy = beginRuntimeSpan('graphics.canvas.copy');
    try {
      this.context.save();
      try {
        this.context.resetTransform();
        this.context.globalAlpha = 1;
        this.context.globalCompositeOperation = 'copy';
        this.context.imageSmoothingEnabled = false;
        this.context.drawImage(image, 0, 0);
      } finally {
        this.context.restore();
      }
    } finally {
      finishCopy?.({width: frameWidth, height: frameHeight});
    }
    this.finish(image, revision, canvasWidth, canvasHeight, frameWidth, frameHeight);
  }

  /** Drop cached frame references; a later present starts with a full upload. */
  dispose(): void {
    this.frame = null;
    this.revision = null;
    this.canvasVersion = undefined;
    this.canvasWidth = 0;
    this.canvasHeight = 0;
    this.frameWidth = 0;
    this.frameHeight = 0;
  }

  private finish(
    frame: object,
    revision: object,
    canvasWidth: number,
    canvasHeight: number,
    frameWidth: number,
    frameHeight: number,
  ): void {
    this.canvasVersion = invalidateCanvasFrame(this.canvas);
    this.frame = frame;
    this.revision = revision;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
    this.frameWidth = frameWidth;
    this.frameHeight = frameHeight;
  }
}
