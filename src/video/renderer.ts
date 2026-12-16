import type {YuvFrame} from './frame.js';
import {I420Rgba} from './i420-rgba.js';
import {movieRgba} from './rgba.js';

const glOptions: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  preserveDrawingBuffer: false,
};

export interface MovieFrameRenderer {
  draw(frame: YuvFrame): void;
  dispose(): void;
}

/** A 4:2:0 frame addresses one shared chroma sample per 2×2 block, so its geometry must be
 * whole macroblocks with a display area inside the padded planes. Both renderers check it
 * before touching the canvas or the GPU: a malformed frame otherwise resizes the canvas to
 * nothing, uploads a partial plane, or divides the scale uniform by zero. */
function checkGeometry({width, height, stride, paddedHeight}: YuvFrame): void {
  if (
    ![width, height, stride, paddedHeight].every(Number.isSafeInteger) ||
    width < 1 ||
    height < 1 ||
    stride < width ||
    paddedHeight < height ||
    stride % 2 !== 0 ||
    paddedHeight % 2 !== 0
  )
    throw new RangeError(
      `Invalid movie frame geometry ${width}x${height} stride ${stride} padded ${paddedHeight}`,
    );
}

/** WebGL uploads whole planes including macroblock padding, and texImage2D rejects a short
 * array with a context error; check the lengths here so a truncated decoder frame reports
 * one clear failure instead. */
function checkPlanes(frame: YuvFrame): void {
  const luma = frame.stride * frame.paddedHeight,
    chroma = luma / 4;
  if (frame.y.length < luma || frame.cb.length < chroma || frame.cr.length < chroma)
    throw new RangeError(
      `Truncated movie frame planes: ${frame.y.length}/${frame.cb.length}/${frame.cr.length} of ${luma}/${chroma}/${chroma}`,
    );
}

/** Use the GPU renderer when WebGL is available, with Canvas 2D as a fallback.
 * A canvas keeps the first context mode it creates, so once a WebGL context
 * exists a 2D fallback on the same canvas is impossible; a YuvRenderer
 * construction failure releases its partial GL objects and rethrows. */
export function createYuvRenderer(canvas: HTMLCanvasElement): MovieFrameRenderer {
  const gl = canvas.getContext('webgl', glOptions);
  if (gl) return new YuvRenderer(canvas, gl);
  const context = canvas.getContext('2d', {alpha: false});
  if (!context) throw new Error('Cannot create a movie graphics context');
  return new CanvasYuvRenderer(canvas, context, I420Rgba.create());
}

class CanvasYuvRenderer implements MovieFrameRenderer {
  private image?: ImageData;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly context: CanvasRenderingContext2D,
    private converter?: I420Rgba,
  ) {}

  draw(frame: YuvFrame): void {
    if (this.disposed) throw new Error('Movie renderer is disposed');
    checkGeometry(frame);
    const {width, height} = frame;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    let pixels: Uint8ClampedArray<ArrayBuffer> | undefined;
    if (this.converter) {
      try {
        pixels = this.converter.convert(frame);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    pixels ??= Uint8ClampedArray.from(movieRgba(frame).pixels);
    if (this.image?.data !== pixels) this.image = new ImageData(pixels, width, height);
    this.context.putImageData(this.image, 0, 0);
  }

  dispose(): void {
    this.disposed = true;
    this.image = undefined;
    this.converter = undefined;
  }
}

/** Reusable GPU YCbCr 4:2:0 renderer; MPEG-1 limited-range BT.601, centered chroma. */
export class YuvRenderer implements MovieFrameRenderer {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly textures: WebGLTexture[] = [];
  private readonly scale: WebGLUniformLocation;
  private disposed = false;
  constructor(
    readonly canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext | null = canvas.getContext('webgl', glOptions),
  ) {
    if (!gl) throw new Error('WebGL is required for movie rendering');
    if (gl.isContextLost())
      throw new Error('Video graphics context is already lost; use a new canvas');
    this.gl = gl;
    function shader(type: number, source: string): WebGLShader {
      const s = gl!.createShader(type);
      if (!s) throw new Error('Cannot allocate shader');
      gl!.shaderSource(s, source);
      gl!.compileShader(s);
      if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) {
        const log = gl!.getShaderInfoLog(s);
        gl!.deleteShader(s);
        throw new Error(`Video shader: ${log}`);
      }
      return s;
    }
    const vs = shader(
      gl.VERTEX_SHADER,
      'attribute vec2 position; uniform vec2 scale; varying vec2 uv; void main(){ gl_Position=vec4(position,0.,1.); uv=vec2(position.x+1.,1.-position.y)*.5*scale; }',
    );
    const fs = shader(
      gl.FRAGMENT_SHADER,
      'precision mediump float; varying vec2 uv; uniform sampler2D planeY; uniform sampler2D planeCb; uniform sampler2D planeCr; void main(){ float y=(texture2D(planeY,uv).r-16./255.)*(255./219.); float cb=(texture2D(planeCb,uv).r-128./255.)*(255./224.); float cr=(texture2D(planeCr,uv).r-128./255.)*(255./224.); gl_FragColor=vec4(y+1.402*cr,y-.344136*cb-.714136*cr,y+1.772*cb,1.); }',
    );
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error('Cannot allocate video program');
    }
    this.program = program;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      throw new Error('Cannot link video shader');
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    if (!buffer) {
      gl.deleteProgram(program);
      throw new Error('Cannot allocate video geometry');
    }
    this.buffer = buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    const scale = gl.getUniformLocation(program, 'scale');
    if (!scale) {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      throw new Error('Missing video uniform');
    }
    this.scale = scale;
    for (const [i, name] of ['planeY', 'planeCb', 'planeCr'].entries()) {
      const tex = gl.createTexture();
      if (!tex) {
        for (const created of this.textures) gl.deleteTexture(created);
        this.textures.length = 0;
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        throw new Error('Cannot allocate video texture');
      }
      this.textures.push(tex);
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program, name), i);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }
  draw(frame: YuvFrame): void {
    if (this.disposed) throw new Error('Movie renderer is disposed');
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('Video graphics context was lost; reopen this movie');
    checkGeometry(frame);
    checkPlanes(frame);
    if (this.canvas.width !== frame.width || this.canvas.height !== frame.height) {
      this.canvas.width = frame.width;
      this.canvas.height = frame.height;
    }
    gl.viewport(0, 0, frame.width, frame.height);
    gl.uniform2f(this.scale, frame.width / frame.stride, frame.height / frame.paddedHeight);
    for (const [i, plane] of [frame.y, frame.cb, frame.cr].entries()) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]!);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.LUMINANCE,
        frame.stride / (i ? 2 : 1),
        frame.paddedHeight / (i ? 2 : 1),
        0,
        gl.LUMINANCE,
        gl.UNSIGNED_BYTE,
        plane,
      );
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const tex of this.textures) this.gl.deleteTexture(tex);
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteProgram(this.program);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
