import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  evaluateSiglusObjectFrame,
  evaluateSiglusSceneFrame,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
  siglusHitTestQuads,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {SiglusWebGl2Compositor} from '../dist/engines/siglus/webgl/composer.js';
import {partitionSiglusHybridZOrder} from '../dist/engines/siglus/display-webgl-zorder.js';
import {siglusAppendObjects, siglusDrawObjects} from '../dist/engines/siglus/display-compositor.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusObjectAddress} from '../dist/engines/siglus/object-properties.js';
import {siglusReleaseUnusedObjectMovies} from '../dist/engines/siglus/object-media-commands.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

/**
 * Phase 11 slice 04: depth 1..3 nested child objects — composed
 * visibility/transparency/click_disable, stage-space clip folding,
 * order/layer/childSortType geometry parity between the WebGL2 frame
 * clock + compositor and the DOM compositor, child media/text/number/
 * events, pointer-polled picking, and EXCALL child teardown isolation.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with /usr/bin/objdump -d --x86-asm-syntax=intel:
 * - C_elm_object::disp_proc 0x5fba90 loops its child vector (+0x1444,
 *   stride 0x160c) at 0x5fc8a0 before checking this object's composed
 *   transparency dword +0x1358 at 0x5fc8d5 (zero -> exit 0x5fe55b).
 * - Snapshot compose-B leaf 0x638350 folds visibility at
 *   0x638373..0x638386 (AND of child + parent record +0),
 *   child position about parent centreRep (+0x2c) at
 *   0x6383ab..0x63849a, scale 0x6384bd, rotation 0x6384ea,
 *   transparency trunc-by-255 at 0x638575, and destination clip
 *   intersection at 0x638517..0x63856f.
 * - Draw-record child sort comparator 0x6143c0 uses childSortType 1
 *   descending z before (order, layer, slot).
 * - object.tr_rep_eve 140 / tr_rep 141 resize/clear and child vector
 *   resize 93.4 (0x55cda0 -> 0x55d040) purge removed subtrees; init
 *   (35, 0x55abc3 -> 0x5f5010(1)) releases child movie handles via
 *   0x5f5070/0x5f5460.
 * - EXCALL free 0x5cb710 ends child frame actions first (0x5cb590),
 *   destroys the stage group (0x5cbcf0), and clears the allocated
 *   byte at 0x5cb942.
 *
 * All timestamps are frozen constants or injected clock functions; no
 * wall-clock duration is asserted. Synthetic graphics only.
 */

const T0 = 10000;

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test(
  'PE pin: compose-B folds visibility and disp_proc zero-transparency guard',
  {skip: exeOptional},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    const at = (va, n) => {
      const off = image.fileOffset(va - Number(image.imageBase), n);
      return [...bytes.subarray(off, off + n)];
    };
    // compose B visibility: cmp [esi],0 / cmp [ebx],0 / sete / mov [esi],eax.
    assert.deepEqual(at(0x638373, 4), [0x83, 0x3e, 0x00, 0x74]);
    assert.deepEqual(at(0x638378, 4), [0x83, 0x3b, 0x00, 0x74]);
    // Children loop at 0x5fc8a0 and composed transparency guard at 0x5fc8d5.
    assert.deepEqual(at(0x5fc8a0, 6), [0xff, 0x75, 0xbc, 0x8b, 0x8e, 0x44]);
    assert.deepEqual(at(0x5fc8d5, 7), [0x83, 0xbe, 0x58, 0x13, 0x00, 0x00, 0x00]);
  },
);

// --- Frame clock / hit test / composer --------------------------------------

function graphic(overrides = {}) {
  return {image: {}, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0, ...overrides};
}

function makeObj(overrides = {}) {
  return {
    name: 'obj',
    frames: [graphic()],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    ...overrides,
  };
}

function quad(overrides = {}) {
  return {
    name: 'quad',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [0, 0],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color: {
      mono: 0,
      reverse: 0,
      bright: 0,
      dark: 0,
      colorR: 0,
      colorG: 0,
      colorB: 0,
      colorRate: 0,
      addR: 0,
      addG: 0,
      addB: 0,
    },
    clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    events: {},
    width: 100,
    height: 50,
    corners: [
      [0, 0],
      [100, 0],
      [100, 50],
      [0, 50],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    children: [],
    ...overrides,
  };
}

function info(overrides = {}) {
  return {id: 1, group: 0, ...overrides};
}

test('nested child visibility: hidden ancestor disp==0 folds through depth 1..3', () => {
  const leaf = makeObj({name: 'leaf', x: 5, y: 5});
  const mid = makeObj({name: 'mid', x: 10, y: 10, children: new Map([[2, leaf]])});
  const rootVisible = makeObj({name: 'root', x: 20, y: 0, children: new Map([[1, mid]])});
  const shown = evaluateSiglusObjectFrame(rootVisible, T0);
  assert.equal(shown.children[0].visible, true);
  assert.equal(shown.children[0].children[0].visible, true);

  const rootHidden = {...rootVisible, visible: false};
  const hidden = evaluateSiglusObjectFrame(rootHidden, T0);
  assert.equal(hidden.visible, false);
  assert.equal(hidden.children[0].visible, false, 'child disp inherits root disp==0');
  assert.equal(
    hidden.children[0].children[0].visible,
    false,
    'grandchild disp inherits depth 2 clear',
  );
  // Mid hidden, root shown: descendants still clear, root stays visible.
  const midHidden = makeObj({
    name: 'mid',
    x: 10,
    y: 10,
    visible: false,
    children: new Map([[2, leaf]]),
  });
  const mixed = evaluateSiglusObjectFrame(
    makeObj({name: 'root', children: new Map([[1, midHidden]])}),
    T0,
  );
  assert.equal(mixed.visible, true);
  assert.equal(mixed.children[0].visible, false);
  assert.equal(mixed.children[0].children[0].visible, false);
});

test('nested child composed transparency: trunc-by-255 chain through depth 1..3 and zero prune', () => {
  const leaf = makeObj({name: 'leaf', transparency: 200});
  const mid = makeObj({name: 'mid', transparency: 200, children: new Map([[2, leaf]])});
  const root = makeObj({name: 'root', transparency: 200, children: new Map([[1, mid]])});
  const quad = evaluateSiglusObjectFrame(root, T0);
  // Root keeps own 200; trunc(200*200/255)=156; trunc(156*200/255)=122.
  assert.equal(quad.transparency, 200);
  assert.equal(quad.children[0].transparency, 156);
  assert.equal(quad.children[0].children[0].transparency, 122);
  assert.equal(quad.children[0].children[0].alphaByte, 122);

  const zeroRoot = makeObj({
    name: 'zero',
    transparency: 0,
    children: new Map([
      [
        1,
        makeObj({
          name: 'kid',
          transparency: 255,
          children: new Map([[2, makeObj({name: 'grand'})]]),
        }),
      ],
    ]),
  });
  const zero = evaluateSiglusObjectFrame(zeroRoot, T0);
  assert.equal(zero.transparency, 0);
  assert.equal(zero.children[0].transparency, 0, 'composed tr==0 propagates to child');
  assert.equal(zero.children[0].children[0].transparency, 0, 'and to grandchild');
  // Every corner stays finite (no NaN/Infinity).
  for (const q of [zero, zero.children[0], zero.children[0].children[0]]) {
    for (const corner of q.corners) {
      assert.ok(Number.isFinite(corner[0]) && Number.isFinite(corner[1]));
    }
  }
});

test('nested childSortType: frame clock and WebGL hybrid partition agree at depth 1..3', () => {
  const child = (name, z, slot) => [slot, makeObj({name, z, order: 0, layer: 0})];
  const leaf = makeObj({name: 'leaf', z: 1, order: 0, layer: 0});
  const mid = makeObj({
    name: 'mid',
    z: 5,
    order: 0,
    layer: 0,
    childSortType: 1,
    children: new Map([[1, leaf]]),
  });
  const root = makeObj({
    name: 'root',
    childSortType: 1,
    children: new Map([child('low', 5, 1), child('high', 50, 2), [3, mid], child('midz', 20, 4)]),
  });
  const q = evaluateSiglusObjectFrame(root, T0);
  assert.deepEqual(
    q.children.map((c) => c.name),
    ['high', 'midz', 'low', 'mid'],
    'childSortType 1 sorts descending z before order/layer/slot',
  );
  assert.equal(q.children[3].children[0].name, 'leaf', 'depth 2 parent sort also honored');
  const partition = partitionSiglusHybridZOrder([root]);
  assert.deepEqual(
    partition.ordered.map((o) => o.name),
    ['root', 'high', 'midz', 'low', 'mid', 'leaf'],
    'hybrid partition flattens the same childSortType order',
  );
  // childSortType 0 restores (order, layer, slot) order.
  const unsorted = evaluateSiglusObjectFrame({...root, childSortType: 0}, T0);
  assert.deepEqual(
    unsorted.children.map((c) => c.name),
    ['low', 'high', 'mid', 'midz'],
  );
});

test('nested childSortType: hybrid barrier sequence arm keeps a trailing lower-order sibling in DOM', () => {
  const leaf = makeObj({name: 'domLeaf', order: 5});
  const mid = makeObj({name: 'mid', order: 0, children: new Map([[1, leaf]])});
  const root = makeObj({name: 'root', order: 0, children: new Map([[1, mid]])});
  const sibling = makeObj({name: 'sibling', order: 4});
  const partition = partitionSiglusHybridZOrder(
    [sibling, root],
    (object) => object.name !== 'domLeaf',
  );
  assert.deepEqual(
    partition.ordered.map((object) => object.name),
    ['root', 'mid', 'domLeaf', 'sibling'],
    'depth-first flattening places the order-4 sibling after the order-5 DOM leaf',
  );
  assert.deepEqual([...partition.barrier], [5, 0]);
  assert.equal(partition.barrierIndex, 2);
  assert.deepEqual(
    partition.glBelowBarrier.map((object) => object.name),
    ['root', 'mid'],
    'only sprites before the barrier index and below its tuple stay GL',
  );
  assert.deepEqual(
    partition.glAtOrAboveBarrier.map((object) => object.name),
    ['sibling'],
    'a lower-tuple sibling after the barrier sequence position falls back to DOM',
  );
});

test('hit-test: depth 3 transparency==0, hidden disp==0 and click_disable gate picking', () => {
  const makeButton = (name, x, y, overrides = {}) =>
    makeObj({name, x, y, button: {id: 7, group: 0}, ...overrides});
  const leaf = makeButton('leaf', 10, 10, {clickDisable: true});
  const mid = makeObj({
    name: 'mid',
    x: 20,
    y: 20,
    children: new Map([[2, leaf]]),
  });
  const root = makeObj({
    name: 'root',
    x: 0,
    y: 0,
    children: new Map([[1, mid]]),
  });
  const base = {frame: 100};
  const resolve = (object) =>
    object.button
      ? siglusHitButtonInfoForObject(object, base, {clickDisable: object.clickDisable})
      : null;
  // Leaf occupies (30,30)..(130,80); clickDisable blocks its own button.
  assert.equal(siglusHitTestDrawObjects(50, 40, [root], T0, resolve), null);
  const enabledLeaf = {...leaf, clickDisable: false};
  const mid2 = {...mid, children: new Map([[2, enabledLeaf]])};
  const root2 = {...root, children: new Map([[1, mid2]])};
  assert.equal(siglusHitTestDrawObjects(50, 40, [root2], T0, resolve)?.button.id, 7);

  // Composed transparency 0 on any ancestor skips the whole subtree.
  const zeroRoot = {...root2, transparency: 0};
  assert.equal(siglusHitTestDrawObjects(50, 40, [zeroRoot], T0, resolve), null);
  // Hidden ancestor also prunes.
  assert.equal(siglusHitTestDrawObjects(50, 40, [{...root2, visible: false}], T0, resolve), null);
  // Manual quad tree: parent transparency 0 prunes an unfurled child.
  const childQuad = quad({
    name: 'child',
    corners: [
      [0, 0],
      [100, 0],
      [100, 50],
      [0, 50],
    ],
  });
  const parentQuad = quad({
    name: 'parent',
    transparency: 0,
    alphaByte: 0,
    children: [childQuad],
  });
  assert.equal(
    siglusHitTestQuads(10, 10, [parentQuad], (q) => (q === childQuad ? info({id: 9}) : null)),
    null,
    'ancestor composed tr==0 submits no button candidate',
  );
});

test('hit-test: childSortType reverses topmost sibling pick order', () => {
  const childAt = (name, id, z) => makeObj({name, x: 0, y: 0, z, button: {id, group: 0}});
  const parent = makeObj({
    name: 'parent',
    childSortType: 1,
    children: new Map([
      [1, childAt('low', 11, 5)],
      [2, childAt('high', 12, 50)],
      [3, childAt('mid', 13, 20)],
    ]),
  });
  const resolve = (object) =>
    object.button ? siglusHitButtonInfoForObject(object, {frame: 100}) : null;
  // Draw order is high (50), mid (20), low (5): low draws last and wins.
  assert.equal(siglusHitTestDrawObjects(50, 25, [parent], T0, resolve)?.button.id, 11);
  const sorted0 = {...parent, childSortType: 0};
  // Slot order low(1), high(2), mid(3): mid draws last and wins.
  assert.equal(siglusHitTestDrawObjects(50, 25, [sorted0], T0, resolve)?.button.id, 13);
});

test('composer: composed transparency 0 skips own sprite and descendants; hidden parent skipped', () => {
  const drawn = [];
  const groups = [];
  const proto = SiglusWebGl2Compositor.prototype;
  const fake = {
    drawSceneSprite(q) {
      drawn.push(q.name);
    },
    drawSceneQuad(...args) {
      return proto.drawSceneQuad.apply(fake, args);
    },
    beginDstClipGroup() {
      groups.push('begin');
    },
    endDstClipGroup() {
      groups.push('end');
    },
  };
  const draw = (q) => proto.drawSceneQuad.call(fake, q, {}, undefined);
  const grandchild = quad({name: 'grand'});
  const child = quad({name: 'child', children: [grandchild]});
  const root = quad({name: 'root', transparency: 0, alphaByte: 0, children: [child]});
  draw(root);
  assert.deepEqual(drawn, [], 'composed tr==0 exits disp_proc before drawing the subtree');

  const hidden = quad({name: 'hidden', visible: false, children: [quad({name: 'vkid'})]});
  draw(hidden);
  assert.deepEqual(drawn, []);

  draw(quad({name: 'visible', children: [quad({name: 'kid'})]}));
  assert.deepEqual(drawn, ['visible', 'kid']);
});

test('nested child defaults: omitted position/scale lanes stay finite with zero NaNs', () => {
  const leaf = makeObj({name: 'leaf', x: undefined, y: undefined, scale: undefined});
  const child = makeObj({
    name: 'child',
    x: undefined,
    y: undefined,
    scale: [2000],
    rotateZ: 450,
    children: new Map([[2, leaf]]),
  });
  const root = makeObj({name: 'root', children: new Map([[1, child]])});
  const q = evaluateSiglusObjectFrame(root, T0);
  assert.deepEqual([...q.children[0].scale], [2000, 1000], 'missing scale y lane defaults 1000');
  assert.deepEqual([...q.children[0].children[0].scale], [2000, 1000]);
  assert.equal(q.children[0].x, 0, 'missing x defaults 0');
  assert.equal(q.children[0].y, 0, 'missing y defaults 0');
  for (const quad of [q, q.children[0], q.children[0].children[0]]) {
    for (const corner of quad.corners) {
      assert.ok(Number.isFinite(corner[0]) && Number.isFinite(corner[1]), 'no NaN corner');
    }
  }
});

// --- DOM compositor harness -------------------------------------------------

function makeStyle() {
  const style = {
    cssText: '',
    setProperty(key, value) {
      style[key] = String(value);
    },
    removeProperty(key) {
      delete style[key];
    },
    getPropertyValue(key) {
      return style[key] ?? '';
    },
  };
  return style;
}

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.dataset = {};
    this._attrs = {};
    this.children = [];
    this._parent = null;
    this._root = false;
    this.ownerDocument = null;
    this.animations = [];
    this._listeners = {};
    this.inert = false;
    this.hidden = false;
    this.disabled = false;
    this.width = 0;
    this.height = 0;
    this.textContent = '';
  }
  get parentElement() {
    return this._parent;
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get isConnected() {
    for (let at = this; at; at = at._parent) if (at._root) return true;
    return false;
  }
  setAttribute(key, value) {
    this._attrs[key] = String(value);
    if (key === 'aria-label') this._ariaLabel = String(value);
  }
  getAttribute(key) {
    return this._attrs[key] ?? null;
  }
  addEventListener(type, handler) {
    (this._listeners[type] ??= []).push(handler);
  }
  removeEventListener() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  focus() {}
  blur() {}
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      node.remove?.();
      node._parent = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  replaceWith(node) {
    if (!this._parent) return;
    const parent = this._parent;
    const index = parent.children.indexOf(this);
    node.remove?.();
    node._parent = parent;
    parent.children[index] = node;
    this._parent = null;
  }
  remove() {
    if (!this._parent) return;
    const index = this._parent.children.indexOf(this);
    if (index >= 0) this._parent.children.splice(index, 1);
    this._parent = null;
  }
  contains(node) {
    for (let at = node; at; at = at._parent) if (at === this) return true;
    return false;
  }
  closest(selector) {
    for (let at = this; at; at = at._parent) if (at._matches(selector)) return at;
    return null;
  }
  _matches(selector) {
    for (const raw of String(selector).split(',')) {
      const part = raw.trim();
      if (!part) continue;
      const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (attr) {
        const [, name, value] = attr;
        if (name.startsWith('data-')) {
          const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (!(key in this.dataset)) continue;
          if (value === undefined || String(this.dataset[key]) === value) return true;
        } else if (value === undefined ? name in this._attrs : this._attrs[name] === value) {
          return true;
        }
        continue;
      }
      const tagAttr = /^([a-zA-Z]+)\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (tagAttr) {
        const [, tag, name, value] = tagAttr;
        if (this.tagName !== tag.toUpperCase()) continue;
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (key in this.dataset && (value === undefined || String(this.dataset[key]) === value))
          return true;
        continue;
      }
      if (this.tagName === part.toUpperCase()) return true;
    }
    return false;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child._matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  animate(keyframes, options) {
    const animation = {
      keyframes,
      options,
      currentTime: 0,
      playState: 'running',
      finished: Promise.resolve(),
      cancel() {
        this.playState = 'finished';
      },
      finish() {
        this.playState = 'finished';
      },
    };
    this.animations.push(animation);
    return animation;
  }
  getContext() {
    return {
      clearRect() {},
      drawImage() {},
      fillRect() {},
      save() {},
      restore() {},
      getImageData: () => ({data: new Uint8ClampedArray(4)}),
      createImageData: () => ({data: new Uint8ClampedArray(4)}),
      putImageData() {},
    };
  }
}

class FakeCanvas extends FakeEl {
  constructor() {
    super('canvas');
  }
}
class FakeButton extends FakeEl {
  constructor() {
    super('button');
  }
}

function installDom(t) {
  const doc = {
    activeElement: null,
    createElement(tag) {
      const el =
        tag === 'canvas' ? new FakeCanvas() : tag === 'button' ? new FakeButton() : new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(_ns, name) {
      const el = new FakeEl(name);
      el.ownerDocument = doc;
      return el;
    },
  };
  const previous = new Map();
  const setGlobal = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  };
  setGlobal('document', doc);
  setGlobal('HTMLElement', FakeEl);
  setGlobal('HTMLCanvasElement', FakeCanvas);
  setGlobal('HTMLButtonElement', FakeButton);
  setGlobal('CSS', {registerProperty() {}});
  setGlobal('requestAnimationFrame', () => 1);
  setGlobal('cancelAnimationFrame', () => {});
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return doc;
}

function makeFrame(overrides = {}) {
  return {
    image: {},
    width: 20,
    height: 20,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pattern: 0,
    ...overrides,
  };
}

function makeSprite(overrides = {}) {
  return {
    name: 'sprite',
    frames: [makeFrame()],
    visible: true,
    pattern: 0,
    x: 5,
    y: 10,
    transparency: 255,
    ...overrides,
  };
}

function makeDomState(doc, overrides = {}) {
  const el = (tag = 'div') => doc.createElement(tag);
  const state = {
    width: 200,
    height: 100,
    stage: el(),
    layers: el(),
    cast: el(),
    stageContent: el(),
    systemLayer: el(),
    systemFrontLayer: el(),
    root: {dataset: {}},
    signal: new AbortController().signal,
    config: new Map(),
    spaceHideIds: new Set(),
    messageDisplayed: true,
    messageShadow: 2,
    fontNames: new Map(),
    loadedFonts: [],
    objectButtonViews: new WeakMap(),
    tableColor: () => undefined,
    fontFamily: () => 'sans-serif',
    weatherLayer: async () => undefined,
    objectGanLayer: async () => undefined,
    trackHoveredButton: () => {},
    preserveStageFocus(fn) {
      fn();
    },
    syncHoverAfterDomUpdate() {},
    finishCastTransition: async () => {},
    clearStageEffects() {},
    presentStage: async () => {},
    placeStageRectangles() {},
    replaceLayer: async () => {},
    node(graphic) {
      const canvas = doc.createElement('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      return canvas;
    },
    buttonHitPath: () => 'inset(0px)',
    objectGraphic: async (_name, pattern) => makeFrame({pattern}),
    ...overrides,
  };
  return state;
}

function parseCssNumber(value, fallback = 0) {
  const n = Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : fallback;
}

function elementLocalAffine(el) {
  const left = parseCssNumber(el.style.left);
  const top = parseCssNumber(el.style.top);
  const [oxRaw, oyRaw] = String(el.style.transformOrigin ?? '0px 0px').split(/\s+/);
  const ox = parseCssNumber(oxRaw);
  const oy = parseCssNumber(oyRaw);
  const matrix = /^matrix\(([^)]+)\)$/.exec(String(el.style.transform ?? '').trim());
  if (matrix) {
    const [a, b, c, d, e, f] = matrix[1].split(',').map(Number);
    return {
      a,
      b,
      c,
      d,
      e: left + ox + e - (a * ox + c * oy),
      f: top + oy + f - (b * ox + d * oy),
    };
  }
  const scaleRaw = String(el.style.scale ?? '1 1');
  const scaleParts = scaleRaw === 'none' ? ['1', '1'] : scaleRaw.split(/\s+/);
  const sx = parseCssNumber(scaleParts[0], 1);
  const sy = parseCssNumber(scaleParts[1], 1);
  const rot = (parseCssNumber(el.style.rotate) * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  return {
    a,
    b,
    c,
    d,
    e: left + ox - (a * ox + c * oy),
    f: top + oy - (b * ox + d * oy),
  };
}

function compose2(A, B) {
  return {
    a: A.a * B.a + A.c * B.b,
    b: A.b * B.a + A.d * B.b,
    c: A.a * B.c + A.c * B.d,
    d: A.b * B.c + A.d * B.d,
    e: A.a * B.e + A.c * B.f + A.e,
    f: A.b * B.e + A.d * B.f + A.f,
  };
}

function domElementToStage(el, stopAt) {
  let affine = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
  for (let cur = el; cur && cur !== stopAt; cur = cur._parent) {
    affine = compose2(elementLocalAffine(cur), affine);
  }
  return affine;
}

function apply2(A, x, y) {
  return [A.a * x + A.c * y + A.e, A.b * x + A.d * y + A.f];
}

// --- DOM tests --------------------------------------------------------------

test('DOM: composed transparency 0 and hidden ancestors stop depth 3 button events', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const button = makeSprite({
    name: 'deep_button',
    button: {id: 31, group: 0},
    transparency: 255,
    x: 4,
    y: 5,
  });
  const mid = makeSprite({
    name: '',
    frames: [],
    pattern: -1,
    visible: true,
    children: new Map([[7, button]]),
  });
  const root = makeSprite({
    name: '',
    frames: [],
    pattern: -1,
    transparency: 0,
    children: new Map([[6, mid]]),
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [root], () => {}, false);
  const buttons = page.querySelectorAll('button');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].disabled, false, 'click_disable is false');
  assert.equal(
    buttons[0].style.pointerEvents,
    'none',
    'depth 2 ancestor composed transparency 0 disables button pointer-events',
  );

  // Own transparency 0 on the leaf button itself also disables it.
  const page2 = doc.createElement('div');
  const ownZero = makeSprite({
    name: 'own_zero',
    transparency: 0,
    button: {id: 32, group: 0},
  });
  await siglusAppendObjects(state, page2, [ownZero], () => {}, false);
  const ownBtn = page2.querySelectorAll('button')[0];
  assert.equal(ownBtn.style.pointerEvents, 'none', 'own tr==0 button is non-interactive');

  // Hidden ancestor suppresses the whole DOM subtree.
  const page3 = doc.createElement('div');
  const hiddenRoot = makeSprite({
    name: '',
    frames: [],
    pattern: -1,
    visible: false,
    children: new Map([
      [1, makeSprite({name: '', frames: [], pattern: -1, children: new Map([[2, button]])})],
    ]),
  });
  await siglusAppendObjects(state, page3, [hiddenRoot], () => {}, false);
  assert.equal(page3.querySelectorAll('button').length, 0, 'disp==0 prunes DOM descendants');
});

test('DOM: click_disable on depth 3 child disables only that child button', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const sibling = makeSprite({
    name: 'sibling_btn',
    button: {id: 2, group: 0},
    x: 40,
  });
  const deep = makeSprite({
    name: 'deep_btn',
    button: {id: 1, group: 0},
    clickDisable: true,
    x: 10,
  });
  const root = makeSprite({
    name: '',
    frames: [],
    pattern: -1,
    children: new Map([
      [1, makeSprite({name: '', frames: [], pattern: -1, children: new Map([[3, deep]])})],
      [2, sibling],
    ]),
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [root], () => {}, false);
  const buttons = page.querySelectorAll('button');
  assert.equal(buttons.length, 2);
  const deepEl = buttons.find((b) => b.dataset.siglusObject === 'deep_btn');
  const siblingEl = buttons.find((b) => b.dataset.siglusObject === 'sibling_btn');
  assert.equal(deepEl.disabled, true, 'depth 3 click_disable button is disabled');
  assert.equal(deepEl.style.pointerEvents, 'none');
  assert.equal(siblingEl.disabled, false);
  assert.equal(siblingEl.style.pointerEvents, 'auto');
});

test('DOM: childSortType 1 sorts child wrappers descending z before order/layer/slot', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const children = new Map([
    [1, makeSprite({name: 'low', z: 5, order: 0, layer: 0})],
    [2, makeSprite({name: 'high', z: 50, order: 0, layer: 0})],
    [3, makeSprite({name: 'mid', z: 20, order: 0, layer: 0})],
  ]);
  const root = makeSprite({
    name: 'root',
    frames: [],
    pattern: -1,
    childSortType: 1,
    children,
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [root], () => {}, false);
  const wrapper = page.children[0];
  const names = wrapper.children.map((child) => child.dataset.siglusObject);
  assert.deepEqual(names, ['high', 'mid', 'low'], 'DOM wrapper order matches frame clock');
  // Frame-clock order agrees on the same object graph.
  const q = evaluateSiglusObjectFrame(root, T0);
  assert.deepEqual(
    q.children.map((c) => c.name),
    names,
  );
});

test('DOM: destination clip stays stage-space under scaled/rotated depth 2 parent', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const child = makeSprite({
    name: 'clipped_child',
    x: 20,
    y: 10,
    clip: [1, 10, 20, 150, 90],
  });
  const parent = makeSprite({
    name: 'scaled_parent',
    frames: [],
    pattern: -1,
    x: 100,
    y: 50,
    scale: [2000, 1000],
    rotateZ: 900,
    centerRep: [10, 5],
    children: new Map([[4, child]]),
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [parent], () => {}, false);
  const wrapper = page.children[0];
  const expectedParent = {
    a: 0,
    b: 2,
    c: -1,
    d: 0,
    e: 100 + 10 - (0 * 10 + -1 * 5),
    f: 50 + 5 - (2 * 10 + 0 * 5),
  };
  assert.ok(Math.abs(expectedParent.e - 115) < 1e-9);
  assert.ok(Math.abs(expectedParent.f - 35) < 1e-9);
  const viewport = wrapper.querySelectorAll('[data-siglus-dst-clip]')[0];
  const content = viewport.children[0];
  assert.ok(viewport, 'child destination clip viewport exists');
  const vm = /^matrix\(([^)]+)\)$/.exec(viewport.style.transform ?? '');
  const cm = /^matrix\(([^)]+)\)$/.exec(content.style.transform ?? '');
  assert.ok(vm && cm, 'clip viewport/content carry inverse/composed stage matrices');
  const nums = (m) => m[1].split(',').map(Number);
  const inv = nums(vm);
  const AfromContent = nums(cm);
  const viewportMatrix = {a: inv[0], b: inv[1], c: inv[2], d: inv[3], e: inv[4], f: inv[5]};
  const contentMatrix = {
    a: AfromContent[0],
    b: AfromContent[1],
    c: AfromContent[2],
    d: AfromContent[3],
    e: AfromContent[4],
    f: AfromContent[5],
  };
  const identity = compose2(viewportMatrix, expectedParent);
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f']) {
    const expected = key === 'a' || key === 'd' ? 1 : 0;
    assert.ok(Math.abs(identity[key] - expected) < 1e-9, `inverse parent ${key}`);
  }
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f']) {
    assert.ok(
      Math.abs(contentMatrix[key] - expectedParent[key]) < 1e-9,
      `content affine ${key} matches parent fold`,
    );
  }
  assert.equal(viewport.style.clipPath, 'inset(20px 50px 10px 10px)');
  // No NaN/Infinity leaked into any style.
  assert.ok(!/NaN|Infinity/.test(`${viewport.style.transform} ${content.style.transform}`));
});

test('DOM and frame-clock: depth 3 x/y/z/scale/rotate/x_rep/y_rep geometry parity', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const leaf = makeSprite({
    name: 'leaf',
    frames: [makeFrame({width: 30, height: 12})],
    x: 5,
    y: -4,
    positionOffsets: {x: [-2, 1], y: [3]},
  });
  const mid = makeSprite({
    name: 'mid',
    frames: [],
    pattern: -1,
    x: 20,
    y: 10,
    scale: [1500, 1000],
    rotateZ: 300,
    positionOffsets: {x: [3, -1], y: [2]},
    children: new Map([[8, leaf]]),
  });
  const root = makeSprite({
    name: 'root',
    frames: [],
    pattern: -1,
    x: 100,
    y: 50,
    scale: [2000, 500],
    rotateZ: 450,
    centerRep: [10, 5],
    children: new Map([[7, mid]]),
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [root], () => {}, false);
  const rootWrapper = page.children[0];
  const midWrapper = rootWrapper.children[0];
  const leafEl = midWrapper.children[0];
  assert.equal(leafEl.dataset.siglusObject, 'leaf');
  const leafAffine = domElementToStage(leafEl, page);
  const corners = [
    [0, 0],
    [30, 0],
    [30, 12],
    [0, 12],
  ].map(([x, y]) => apply2(leafAffine, x, y));

  const clock = evaluateSiglusObjectFrame(root, T0);
  const clockLeaf = clock.children[0].children[0];
  assert.equal(clockLeaf.name, 'leaf');
  assert.equal(clockLeaf.z, 0);
  assert.deepEqual([...clockLeaf.scale], [3000, 500]);
  assert.equal(clockLeaf.rotateZ, 750);
  assert.deepEqual(
    clockLeaf.corners,
    corners.map(([x, y]) => [x, y]),
  );
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(clockLeaf.corners[i][0] - corners[i][0]) < 1e-9, `corner ${i} x parity`);
    assert.ok(Math.abs(clockLeaf.corners[i][1] - corners[i][1]) < 1e-9, `corner ${i} y parity`);
  }
  for (const el of [rootWrapper, midWrapper, leafEl]) {
    assert.ok(
      !/NaN|Infinity/.test(`${el.style.left} ${el.style.top} ${el.style.scale} ${el.style.rotate}`),
      'DOM styles contain no NaN/Infinity',
    );
  }
});

test('DOM: depth 3 nested destination clips nest as stage-space intersections', async (t) => {
  const doc = installDom(t);
  const state = makeDomState(doc);
  const leaf = makeSprite({name: 'leaf', clip: [1, 15, 15, 45, 45]});
  const mid = makeSprite({
    name: 'mid',
    frames: [],
    pattern: -1,
    scale: [1500, 1500],
    rotateZ: 450,
    clip: [1, 5, 5, 100, 80],
    children: new Map([[2, leaf]]),
  });
  const root = makeSprite({
    name: 'root',
    frames: [],
    pattern: -1,
    scale: [1200, 1200],
    rotateZ: 300,
    clip: [1, 0, 0, 150, 90],
    children: new Map([[1, mid]]),
  });
  const page = doc.createElement('div');
  await siglusAppendObjects(state, page, [root], () => {}, false);
  const viewports = page.querySelectorAll('[data-siglus-dst-clip]');
  assert.equal(viewports.length, 3, 'one stage-space clip layer per clipped level');
  assert.deepEqual(
    viewports.map((v) => v.style.clipPath),
    ['inset(0px 50px 10px 0px)', 'inset(5px 100px 20px 5px)', 'inset(15px 155px 55px 15px)'],
  );
  // Each layer is nested inside the previous clip content so clipping intersects.
  const rootViewport = viewports[0];
  const midViewport = viewports[1];
  const leafViewport = viewports[2];
  assert.ok(rootViewport.contains(midViewport));
  assert.ok(midViewport.contains(leafViewport));
  // Transformed ancestors keep descendant clip layers in stage space; the
  // root clip itself is already in stage coordinates (no ancestor transform).
  assert.equal(viewports[0].style.transform ?? '', '');
  for (const v of viewports.slice(1)) {
    assert.match(v.style.transform ?? '', /^matrix\(/);
    assert.ok(!/NaN|Infinity/.test(v.style.transform));
  }
  // Frame-clock clip intersection at the leaf is max-left/min-right of the chain.
  const clockLeaf = evaluateSiglusObjectFrame(root, T0).children[0].children[0];
  assert.deepEqual({...clockLeaf.clip}, {enabled: true, left: 15, top: 15, right: 45, bottom: 45});
});

// --- Object command state helper -------------------------------------------

function makeCommandState(overrides = {}) {
  const front = new Map();
  const back = new Map();
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'test'},
    objects: [front, back],
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemFrontObjects: undefined,
    excallFlags: new Map(),
    excallAllocated: true,
    cgTable: new Map(),
    cgFlags: new Map(),
    cgNameByFlag: new Map(),
    groupProps: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    objectMovies: new Set(),
    renderObjects: async () => {},
    delay: async () => 0,
    frameActionKey: (path) => path.join('.'),
    startFrameAction: async () => {},
    endFrameAction: async () => {},
    isFrameActionEnding: () => 0,
    display: {
      objectGraphic: async (name, pattern) => {
        const pixels = new Uint8ClampedArray(4 * 4 * 4);
        const fill = name === 'parent' ? 10 : name === 'kid' ? 20 : 30;
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i] = fill;
          pixels[i + 1] = fill + 1;
          pixels[i + 2] = fill + 2;
          pixels[i + 3] = pattern === 2 ? 200 : 180;
        }
        return {
          image: {},
          width: 4,
          height: 4,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
          pixels,
        };
      },
      graphicCutCount: async () => 4,
      graphicPixelChannel: (frame, x, y, ch) => {
        const ix = Math.trunc(x);
        const iy = Math.trunc(y);
        if (ix < 0 || iy < 0 || ix >= frame.width || iy >= frame.height) return 0;
        return frame.pixels[(iy * frame.width + ix) * 4 + ch] ?? 0;
      },
      rectangle: (width, height, r, g, b, a, x, y) => ({
        image: {},
        width,
        height,
        x,
        y,
        centerX: 0,
        centerY: 0,
      }),
      numberGraphic: async (name, spec) => {
        const pixels = new Uint8ClampedArray(4 * 4 * 4);
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i] = spec.value & 0xff;
          pixels[i + 1] = 17;
          pixels[i + 2] = 33;
          pixels[i + 3] = 220;
        }
        return {
          image: {},
          width: 4,
          height: 4,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
          pixels,
        };
      },
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({
        image: {},
        width: 1,
        height: 1,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
      }),
      openMovie: async (name, loop) => {
        const movie = {
          name,
          loop,
          playing: false,
          closed: 0,
          play() {
            this.playing = true;
          },
          pause() {
            this.playing = false;
          },
          close() {
            this.closed++;
            this.playing = false;
          },
        };
        state._lastMovie = movie;
        return movie;
      },
      buttonState: () => -1,
      presenterNow: () => T0,
    },
    ...overrides,
  };
  state.objectAddress = (path) => siglusObjectAddress(state, path);
  return state;
}

const runCmd = (state, path, args = []) =>
  siglusObjectCommand(state, {path, args, named: [], scene: 'test'});

test('child commands: create_string/set_string_param/create_number/set_number isolation', async () => {
  const state = makeCommandState();
  // Root 5 -> child 2 -> grandchild 3 (depth 3 create_string 39).
  assert.equal(await runCmd(state, [38, 2, -1, 5, 39], ['root_text', 1, 1, 2]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 39], ['child_text', 1, 3, 4]), 0);
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 39], ['grand_text', 1, 5, 6]),
    0,
  );
  const root = state.objects[0].get(5);
  const child = root.children.get(2);
  const grand = child.children.get(3);
  assert.deepEqual([root.x, root.y], [1, 2]);
  assert.deepEqual([child.x, child.y], [3, 4]);
  assert.deepEqual([grand.x, grand.y], [5, 6]);
  assert.equal(root.text.value, 'root_text');
  assert.equal(child.text.value, 'child_text');
  assert.equal(grand.text.value, 'grand_text');
  // set_string_param 104 on the grandchild: 4-arg form defaults MWND colors + shadowMode -1.
  const defaults = {mojiColor: 11, shadowColor: 22, fuchiColor: 33};
  state.game.config.set('MWND.MOJI_COLOR', String(defaults.mojiColor));
  state.game.config.set('MWND.SHADOW_COLOR', String(defaults.shadowColor));
  state.game.config.set('MWND.FUCHI_COLOR', String(defaults.fuchiColor));
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104], [20, 4, 5, 9]), 0);
  assert.equal(grand.text.size, 20);
  assert.equal(grand.text.spaceX, 4);
  assert.equal(grand.text.spaceY, 5);
  assert.equal(grand.text.maxChars, 9);
  assert.equal(grand.text.shadowMode, -1);
  assert.equal(grand.text.color, 11);
  assert.equal(grand.text.shadowColor, 22);
  assert.equal(grand.text.outlineColor, 33);
  // 8-arg form stores explicit color/shadow/outline/shadowMode.
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104], [18, 1, 2, 3, 8, 9, 2, 7]),
    0,
  );
  assert.deepEqual(
    [grand.text.color, grand.text.shadowColor, grand.text.shadowMode, grand.text.outlineColor],
    [8, 9, 2, 7],
  );
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 135]), 'grand_text');
  // set_string 99 / get_string 135 also isolate child text.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 99], ['updated_child']), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 135]), 'updated_child');
  assert.equal(grand.text.value, 'grand_text', 'child set_string never touches grandchild');

  // create_number 132 / set_number 133 / set_number_param 134 at depth 3.
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['digits', 1, 7, 8]),
    0,
  );
  const number = state.objects[0].get(5).children.get(2).children.get(3);
  assert.equal(number.type, 5);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 136]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [42]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 136]), 42);
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134], [3, 1, 1, 0, 0, 1]),
    0,
  );
  assert.equal(number.number.ketaMax, 3);
  assert.equal(number.number.dispZero, 1);
  assert.equal(number.number.space, 1);
  assert.equal(child.type, 3, 'sibling/parent text untouched by grandchild number create');
});

test('child pointer-polled get_pixel_color_a 100..103 reads only the depth 3 child frame', async () => {
  const state = makeCommandState();
  assert.equal(await runCmd(state, [38, 2, -1, 5, 38], ['parent', 1, 0, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 38], ['kid', 1, 0, 0, 2]), 0);
  // Parent graphic fill 10/alpha180; child fill 20/alpha200 (pattern 2).
  // 2-arg overload reads pattern 0 (native disc-010), not object.pattern=2.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 100], [1, 1]), 180);
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 100], [0, 0]),
    180,
    '2-arg child read uses pattern 0 (native disc-010), not object.pattern=2',
  );
  assert.equal(state.objects[0].get(5).children.get(2).pattern, 2);
  // 3-arg overload selects pattern 2 explicitly: alpha 200, r/g/b from child pixels.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 100], [0, 0, 2]), 200);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 101], [0, 0, 2]), 20);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 102], [0, 0, 2]), 21);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 103], [0, 0, 2]), 22);
  // Out of bounds returns 0 without touching parent.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 100], [99, 99, 2]), 0);
  // Number object at depth 3 gets pixel reads from its composite frame too.
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['digits', 1, 0, 0]),
    0,
  );
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [77]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 100], [1, 1]), 220);
  // Text child has no pixel frame (native type gate -> 0).
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 39], ['txt', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 100], [0, 0]), 0);
});

test('child create_movie 120/121 lifecycle, replacement and parent-init teardown close playback', async () => {
  const state = makeCommandState();
  const rootMovie = {
    name: 'root',
    closed: 0,
    play() {},
    pause() {},
    close() {
      this.closed++;
    },
  };
  const childMovie = {
    name: 'child',
    closed: 0,
    play() {},
    pause() {},
    close() {
      this.closed++;
    },
  };
  const grandMovie = {
    name: 'grand',
    closed: 0,
    play() {},
    pause() {},
    close() {
      this.closed++;
    },
  };
  const queue = [rootMovie, childMovie, grandMovie, rootMovie, childMovie];
  state.display.openMovie = async (name, loop) => {
    const movie = queue.shift();
    movie.name = name;
    movie.loop = loop;
    state.objectMovies.add(movie);
    return movie;
  };
  assert.equal(await runCmd(state, [38, 2, -1, 5, 120], ['root.omv', 1, 1, 2]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 121], ['child.omv', 1, 3, 4]), 0);
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 120], ['grand.omv', 1, 5, 6]),
    0,
  );
  assert.equal(state.objects[0].get(5).movie, rootMovie);
  assert.equal(state.objects[0].get(5).children.get(2).movie, childMovie);
  assert.equal(state.objects[0].get(5).children.get(2).children.get(3).movie, grandMovie);
  assert.equal(state.objects[0].get(5).children.get(2).movieMeta.loop, true);
  siglusReleaseUnusedObjectMovies(state);
  assert.equal(rootMovie.closed + childMovie.closed + grandMovie.closed, 0);
  // Replacing the grandchild movie slot closes the old child playback.
  state.display.openMovie = async (name) => {
    const m = {
      name,
      closed: 0,
      play() {},
      pause() {},
      close() {
        this.closed++;
      },
    };
    state.objectMovies.add(m);
    state._replacement = m;
    return m;
  };
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 120], ['grand2.omv', 1, 0, 0]),
    0,
  );
  assert.equal(grandMovie.closed, 1, 'replaced grandchild movie closed');
  assert.equal(state.objects[0].get(5).children.get(2).children.get(3).movie, state._replacement);
  // Init (35) on the parent drops the whole child subtree and closes its movies.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 35]), 0);
  assert.equal(state.objects[0].has(5), false);
  assert.equal(rootMovie.closed, 1);
  assert.equal(childMovie.closed, 1);
  assert.equal(state._replacement.closed, 1);
  assert.equal(state.objectMovies.size, 0);
});

test('child vector resize 93.4 removes subtree frame actions and closes orphan movies only', async () => {
  const state = makeCommandState();
  const keptMovie = {
    closed: 0,
    play() {},
    pause() {},
    close() {
      this.closed++;
    },
  };
  const removedMovie = {
    closed: 0,
    play() {},
    pause() {},
    close() {
      this.closed++;
    },
  };
  assert.equal(await runCmd(state, [38, 2, -1, 5, 38], ['parent', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 1, 38], ['kept', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 3, 38], ['removed', 1, 0, 0]), 0);
  const parent = state.objects[0].get(5);
  parent.children.get(1).movie = keptMovie;
  parent.children.get(3).movie = removedMovie;
  state.objectMovies.add(keptMovie);
  state.objectMovies.add(removedMovie);
  // Child frame actions: child 3 and its descendant use the parent prefix.
  state.frameActions.set('38.2.-1.5.93.-1.3.52', {
    path: [38, 2, -1, 5, 93, -1, 3, 52],
    scene: 's',
    command: 'c',
    args: [],
    endTime: 100,
    realTime: false,
    started: 0,
    modalFront: false,
  });
  state.frameActions.set('38.2.-1.5.93.-1.1.52', {
    path: [38, 2, -1, 5, 93, -1, 1, 52],
    scene: 's',
    command: 'c',
    args: [],
    endTime: 100,
    realTime: false,
    started: 0,
    modalFront: false,
  });
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, 4], [2]), 0);
  assert.equal(parent.children.has(1), true);
  assert.equal(parent.children.has(3), false);
  assert.equal(keptMovie.closed, 0, 'referenced surviving child movie retained');
  assert.equal(removedMovie.closed, 1, 'removed child movie playback closed');
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.3.52'), false);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.1.52'), true);
});

test('child frame_action_ch 115 dispatches under the child path and isolates parent/siblings', async () => {
  const state = makeCommandState();
  const starts = [];
  const ends = [];
  const ending = new Map();
  state.startFrameAction = async (faPath, scene, endTime, command, extraArgs, realTime) => {
    starts.push({faPath, scene, endTime, command, extraArgs, realTime});
  };
  state.endFrameAction = async (faPath) => {
    ends.push([...faPath]);
  };
  state.isFrameActionEnding = (faPath) => ending.get(faPath.join('.')) ?? 0;
  assert.equal(await runCmd(state, [38, 2, -1, 5, 38], ['root', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 38], ['child', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 115, 1], [2]), 0);
  // Root object 5 frame_action_ch.resize(2), child 2 resize(1).
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, 1], [1]), 0);
  // Seed parent and child channel actions; resizing child to 0 purges child
  // channels only (parent keys remain).
  const parentKey = state.frameActionKey([38, 2, -1, 5, 115, -1, 1]);
  const childKey = state.frameActionKey([38, 2, -1, 5, 93, -1, 2, 115, -1, 0]);
  state.frameActions.set(parentKey, {path: [38, 2, -1, 5, 115, -1, 1]});
  state.frameActions.set(childKey, {path: [38, 2, -1, 5, 93, -1, 2, 115, -1, 0]});
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, 1], [0]), 0);
  assert.equal(state.frameActions.has(childKey), false, 'child channel 0 purged');
  assert.equal(state.frameActions.has(parentKey), true, 'parent channel untouched');
  // Allocate channel 0 again, then start/end/isEnding on the child channel.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, 1], [1]), 0);
  assert.equal(
    await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, -1, 0, 1], [250, 'child_cmd', 'extra']),
    0,
  );
  assert.deepEqual(starts.at(-1), {
    faPath: [38, 2, -1, 5, 93, -1, 2, 115, -1, 0],
    scene: 'test',
    endTime: 250,
    command: 'child_cmd',
    extraArgs: ['extra'],
    realTime: false,
  });
  ending.set('38.2.-1.5.93.-1.2.115.-1.0', 1);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, -1, 0, 4]), 1);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 115, -1, 0, 2]), 0);
  assert.deepEqual(ends.at(-1), [38, 2, -1, 5, 93, -1, 2, 115, -1, 0]);
  // Clearing parent frame actions (init 35 on parent) removes child keys too.
  state.frameActions.set(childKey, {path: [38, 2, -1, 5, 93, -1, 2, 115, -1, 0]});
  assert.equal(await runCmd(state, [38, 2, -1, 5, 35]), 0);
  assert.equal(state.frameActions.has(childKey), false);
});

test('child all_eve 91 and intEvent set_real (.7) end/wait operate per child object', async () => {
  const state = makeCommandState();
  const delays = [];
  state.delay = async (time, skippable) => {
    delays.push([time, skippable]);
    return 0;
  };
  assert.equal(await runCmd(state, [38, 2, -1, 5, 38], ['root', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 38], ['child', 1, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 3, 38], ['sibling', 1, 0, 0]), 0);
  const root = state.objects[0].get(5);
  const child = root.children.get(2);
  const sibling = root.children.get(3);
  // set_real (.7) on the child x channel: target/from/duration/delay/easing/start.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 51, 0], [80, 1000, 0, 0]), 0);
  assert.equal(child.x, 80);
  assert.equal(child.intEvents.get('ch:51').from, 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 51, 7], [120, 500, 100, 1, 5]), 0);
  const realEvent = child.intEvents.get('ch:51');
  assert.equal(realEvent.mode, 0);
  assert.equal(realEvent.from, 5, 'named/positional start value preserved');
  assert.equal(realEvent.target, 120);
  assert.equal(realEvent.duration, 500);
  assert.equal(realEvent.delay, 100);
  assert.equal(realEvent.easing, 1);
  assert.equal(realEvent.endAt, T0 + 600);
  // Sibling/root untouched.
  assert.equal(sibling.intEvents?.size ?? 0, 0);
  assert.equal(root.intEvents?.size ?? 0, 0);
  // all_eve.check (91.2) sees the child one-shot event; wait (91.1) delays and clears.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 91, 2]), 1);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 91, 2]), 0, 'root has no events');
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 91, 1]), 0);
  assert.equal(delays.length, 1);
  assert.equal(delays[0][1], false);
  assert.equal(child.intEvents.size, 0);
  // all_eve.end (91.0) clears the child only; parent and sibling events survive.
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 72, 0], [100, 1000, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 3, 72, 0], [100, 1000, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 72, 0], [100, 1000, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 91, 0]), 0);
  assert.equal(child.intEvents.size, 0);
  assert.equal(child.opacity, undefined);
  assert.equal(sibling.intEvents.size, 1);
  assert.equal(root.intEvents.size, 1);
});

test('child clip/transform properties and set_clip 159 fold into frame-clock geometry', async () => {
  const state = makeCommandState();
  assert.equal(await runCmd(state, [38, 2, -1, 5, 38], ['root', 1, 10, 20]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 38], ['child', 1, 15, 25]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38], ['leaf', 1, 5, 5]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 160], [1, 0, 0, 120, 70]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 160], [1, 10, 10, 100, 60]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 160], [0, 0, 0, 0, 0]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 49], [2000, 1500]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 49], [1500, 1000]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 50], [0, 0, 900]), 0);
  assert.equal(await runCmd(state, [38, 2, -1, 5, 93, -1, 2, 167]), 0);
  const root = state.objects[0].get(5);
  const child = root.children.get(2);
  const leaf = child.children.get(3);
  assert.deepEqual(child.clip, [1, 10, 10, 100, 60]);
  assert.equal(leaf.clip[0], 0);
  assert.equal(child.childSortType, 1);
  const q = evaluateSiglusObjectFrame(root, T0);
  assert.equal(q.scale[0], 2000);
  assert.equal(q.children[0].scale[0], 3000);
  assert.equal(q.children[0].scale[1], 1500);
  assert.equal(q.children[0].rotateZ, 900);
  assert.deepEqual(
    {...q.children[0].clip},
    {enabled: true, left: 10, top: 10, right: 100, bottom: 60},
  );
  assert.deepEqual(
    {...q.children[0].children[0].clip},
    {enabled: true, left: 10, top: 10, right: 100, bottom: 60},
    'clipless child inherits folded parent clip',
  );
  for (const corner of q.children[0].children[0].corners) {
    assert.ok(Number.isFinite(corner[0]) && Number.isFinite(corner[1]));
  }
});

test('EXCALL free tears down child objects, movies and frame actions without touching main stage', async () => {
  const mainMovie = {
    closed: 0,
    close() {
      this.closed++;
    },
  };
  const excallChildMovie = {
    closed: 0,
    close() {
      this.closed++;
    },
  };
  const ended = [];
  const receiver = {
    frameActions: new Map([
      [
        '65.1.2.-1.5.93.-1.2.52',
        {
          path: [65, 1, 2, -1, 5, 93, -1, 2, 52],
          scene: 's',
          command: 'c',
          args: [],
          endTime: 100,
          realTime: false,
          started: 0,
          modalFront: false,
        },
      ],
      [
        '38.2.-1.5.93.-1.2.52',
        {
          path: [38, 2, -1, 5, 93, -1, 2, 52],
          scene: 's',
          command: 'c',
          args: [],
          endTime: 100,
          realTime: false,
          started: 0,
          modalFront: false,
        },
      ],
    ]),
    frameActionCounters: new Map([
      ['65.1.2.-1.5.93.-1.2.52', {start: 0, from: 0}],
      ['38.2.-1.5.93.-1.2.52', {start: 0, from: 0}],
    ]),
    excallAllocated: true,
    systemObjects: new Map([
      [
        5,
        makeSprite({
          name: 'ex_parent',
          children: new Map([[2, makeSprite({name: 'ex_child', movie: excallChildMovie})]]),
        }),
      ],
    ]),
    systemBackObjects: new Map([[6, makeSprite({name: 'ex_back'})]]),
    systemFrontObjects: new Map([[7, makeSprite({name: 'ex_front'})]]),
    systemObjectsDirty: true,
    systemObjectMoves: new Set(),
    excallFlags: new Map([[2, 41]]),
    excallFlagSize: 100,
    systemCounters: new Map([[3, {start: 0, from: 1}]]),
    systemFont: {name: 'x'},
    excallJoypadModeOverride: 1,
    activeGroups: new Set([100002, 7]),
    cancelGroups: new Set([100002]),
    groupCancelSe: new Map([[100002, 1]]),
    decisions: new Map([[100002, 1]]),
    lastGroupResults: new Map([[100002, 1]]),
    lastGroupActions: new Map([[100002, 1]]),
    groupHitNos: new Map([[100002, 1]]),
    groupPushedNos: new Map([[100002, 1]]),
    backButtonGroups: new Map([[100002, 1]]),
    groupProps: new Map([['65.1.6.-1.2.8', 9]]),
    worldsByPage: new Map([
      [651, []],
      [652, []],
    ]),
    btnSelItemsByPage: new Map([
      [651, []],
      [652, []],
    ]),
    stageEffects: new Map([['65.1', {}]]),
    objects: [new Map([[9, makeSprite({name: 'main_child', movie: mainMovie})]]), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    objectMovies: new Set([mainMovie, excallChildMovie]),
    display: {
      clearExcallQuakes() {},
      clearSystemObjects() {},
      syncObjectButtonGroups() {},
    },
    async runFrameActionEnd(key, action) {
      ended.push([key, action.path]);
    },
    releaseUnusedObjectMovies() {
      siglusReleaseUnusedObjectMovies(receiver);
    },
  };
  await SiglusPlayer.prototype.releaseSystemObjects.call(receiver);
  assert.deepEqual(ended, [['65.1.2.-1.5.93.-1.2.52', [65, 1, 2, -1, 5, 93, -1, 2, 52]]]);
  assert.equal(receiver.excallAllocated, false);
  assert.equal(receiver.systemObjects, undefined);
  assert.equal(receiver.systemBackObjects, undefined);
  assert.equal(receiver.systemFrontObjects, undefined);
  assert.equal(receiver.excallFlags.size, 0);
  assert.equal(receiver.activeGroups.has(100002), false);
  assert.equal(receiver.activeGroups.has(7), true);
  assert.equal(receiver.groupProps.has('65.1.6.-1.2.8'), false);
  assert.equal(receiver.worldsByPage.has(651), false);
  assert.equal(receiver.btnSelItemsByPage.has(652), false);
  assert.equal(receiver.stageEffects.has('65.1'), false);
  assert.equal(receiver.frameActions.has('65.1.2.-1.5.93.-1.2.52'), false);
  assert.equal(receiver.frameActions.has('38.2.-1.5.93.-1.2.52'), true);
  assert.equal(excallChildMovie.closed, 1, 'EXCALL child movie closed on free');
  assert.equal(mainMovie.closed, 0, 'main stage movie survives EXCALL free');
  // Post-free EXCALL child write is guarded and materializes no page.
  const state = makeCommandState({excallAllocated: false, systemObjects: undefined});
  assert.equal(await runCmd(state, [65, 1, 2, -1, 5, 93, -1, 2, 38], ['late', 1, 0, 0]), undefined);
  assert.equal(state.systemObjects, undefined);
});
