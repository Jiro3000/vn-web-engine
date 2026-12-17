import assert from 'node:assert/strict';
import test from 'node:test';
import {siglusCaptureStage} from '../dist/engines/siglus/display-capture.js';

class FakeContext {
  constructor(canvas) {
    this.canvas = canvas;
    this.matrix = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.draws = [];
  }
  setTransform(a, b, c, d, e, f) {
    this.matrix = [a, b, c, d, e, f];
  }
  transform(a, b, c, d, e, f) {
    const [ma, mb, mc, md, me, mf] = this.matrix;
    this.matrix = [
      ma * a + mc * b,
      mb * a + md * b,
      ma * c + mc * d,
      mb * c + md * d,
      ma * e + mc * f + me,
      mb * e + md * f + mf,
    ];
  }
  save() {
    this.stack.push([...this.matrix]);
  }
  restore() {
    this.matrix = this.stack.pop() ?? [1, 0, 0, 1, 0, 0];
  }
  beginPath() {}
  rect() {}
  clip() {}
  fillRect() {}
  drawImage(image) {
    this.draws.push({image, matrix: [...this.matrix]});
  }
}

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.hidden = false;
    this.inert = false;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this._parent = null;
    this._rect = {left: 0, top: 0, width: 0, height: 0};
  }
  get parentElement() {
    return this._parent;
  }
  append(...nodes) {
    for (const node of nodes) {
      node._parent = this;
      this.children.push(node);
    }
  }
  getBoundingClientRect() {
    return {...this._rect};
  }
}

class FakeCanvas extends FakeElement {
  constructor(tag) {
    super(tag);
    this.width = 0;
    this.height = 0;
    this.context = new FakeContext(this);
  }
  getContext(kind) {
    return kind === '2d' ? this.context : null;
  }
}

function installFakeDom(t) {
  const globals = {
    document: {
      createElement: (tag) =>
        String(tag).toLowerCase() === 'canvas' ? new FakeCanvas(tag) : new FakeElement(tag),
    },
    HTMLElement: FakeElement,
    HTMLCanvasElement: FakeCanvas,
    getComputedStyle: (element) => ({
      display: element.hidden ? 'none' : (element.style.display ?? ''),
      visibility: element.style.visibility ?? 'visible',
      opacity: element.style.opacity ?? '1',
      backgroundColor: element.style.backgroundColor ?? 'rgba(0, 0, 0, 0)',
      mixBlendMode: element.style.mixBlendMode ?? 'normal',
      clipPath: element.style.clipPath ?? 'none',
      filter: element.style.filter ?? 'none',
      overflow: element.style.overflow ?? '',
      rotate: element.style.rotate,
      scale: element.style.scale,
      transform: element.style.transform,
      zIndex: element.style.zIndex,
    }),
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  return globals.document;
}

test('captureStage composites visible translated WAKU message-window controls', (t) => {
  const document = installFakeDom(t);
  const stage = document.createElement('div');
  stage._rect = {left: 0, top: 0, width: 100, height: 100};
  const sceneLayers = document.createElement('div');
  stage.append(sceneLayers);
  const layers = document.createElement('div');
  const cast = document.createElement('div');
  const effect = document.createElement('div');
  const message = document.createElement('div');
  const controls = document.createElement('div');
  for (const layer of [layers, cast, effect, message, controls]) sceneLayers.append(layer);

  // Native WAKU button element: anchor origin plus CSS translate, with a G00
  // canvas cut whose own state translate shifts the drawn pixels.
  const button = document.createElement('button');
  button.style.left = '16px';
  button.style.top = '48px';
  button.style.translate = '24px 12px';
  button.offsetWidth = 20;
  button.offsetHeight = 10;
  button._rect = {left: 40, top: 60, width: 20, height: 10};
  const wakuCanvas = document.createElement('canvas');
  wakuCanvas.width = 20;
  wakuCanvas.height = 10;
  wakuCanvas.offsetWidth = 20;
  wakuCanvas.offsetHeight = 10;
  wakuCanvas.style.translate = '2px 3px';
  wakuCanvas._rect = {left: 42, top: 63, width: 20, height: 10};
  button.append(wakuCanvas);
  controls.append(button);

  const state = {
    width: 100,
    height: 100,
    stage,
    sceneLayers,
    layers,
    cast,
    effect,
    message,
    controls,
  };
  const capture = siglusCaptureStage(state);
  assert.ok(capture, 'captureStage returns a canvas');
  const draw = capture.getContext('2d').draws.find((entry) => entry.image === wakuCanvas);
  assert.ok(draw, 'visible WAKU button canvas was composited into the capture');
  assert.deepEqual(draw.matrix.slice(4), [42, 63], 'button translate is preserved exactly');

  controls.hidden = true;
  const hidden = siglusCaptureStage(state);
  assert.ok(hidden);
  assert.equal(
    hidden.getContext('2d').draws.some((entry) => entry.image === wakuCanvas),
    false,
    'hidden message controls are excluded from the capture',
  );
});
