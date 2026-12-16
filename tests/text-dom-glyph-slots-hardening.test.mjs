// Edge cases of the DOM glyph slot layer: malformed glyph geometry, fractional rows,
// astral/clipped text, degenerate advances, resizing, selection painting, retain/dispose,
// following controls, clipboard, vertical columns and CSS-safe families.
//
// The layer is exercised against a lightweight fake DOM so the suite is deterministic and
// runs without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DomGlyphSlots, reflowTextRows} from '../dist/text/dom-glyph-slots.js';

const glyph = (text, line, x, y, extra = {}) => ({
  id: 1,
  text,
  line,
  x,
  y,
  width: 20,
  height: 30,
  color: 0xffffff,
  alpha: 255,
  ...extra,
});

/** Inline style with the browser's rule that assigning cssText replaces the block. */
class FakeStyle {
  set cssText(value) {
    for (const key of Object.keys(this)) delete this[key];
    this.text = value;
  }
  get cssText() {
    return this.text ?? '';
  }
  setProperty(name, value) {
    this[name] = value;
  }
}

class FakeText {
  constructor(data) {
    this.data = data;
    this.parent = undefined;
  }
  get length() {
    return this.data.length;
  }
  replaceData(start, length, text) {
    this.data = this.data.slice(0, start) + text + this.data.slice(start + length);
  }
  remove() {
    const parent = this.parent;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parent = undefined;
  }
}

class FakeElement {
  constructor(dom, tag) {
    this.dom = dom;
    this.tag = tag;
    this.children = [];
    this.style = new FakeStyle();
    this.dataset = {};
    this.attributes = new Map();
    this.className = '';
    this.hidden = false;
    this.inert = false;
    this.tabIndex = -1;
    this.textContent = '';
    this.parent = undefined;
    this.rect = undefined;
  }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  prepend(...children) {
    for (const child of children.reverse()) {
      child.parent = this;
      this.children.unshift(child);
    }
  }
  remove() {
    const parent = this.parent;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parent = undefined;
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parent = undefined;
    this.children = [];
    this.append(...children);
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  getBoundingClientRect() {
    return this.dom.rectOf(this);
  }
  getContext(type) {
    return type === '2d' ? this.dom.measure : null;
  }
  blur() {
    this.dom.blurred++;
    if (this.dom.document.activeElement === this) this.dom.document.activeElement = null;
  }
}

class FakeRange {
  constructor(dom) {
    this.dom = dom;
    this.startContainer = null;
    this.endContainer = null;
    this.startOffset = 0;
    this.endOffset = 0;
  }
  setStart(container, offset) {
    this.startContainer = container;
    this.startOffset = offset;
  }
  setEnd(container, offset) {
    this.endContainer = container;
    this.endOffset = offset;
  }
  selectNodeContents(node) {
    this.startContainer = node;
    this.endContainer = node;
    this.startOffset = 0;
    this.endOffset = node.length;
  }
  intersectsNode() {
    return true;
  }
  getClientRects() {
    return this.dom.rangeRects;
  }
  toString() {
    return '';
  }
}

class FakeDocument {
  constructor(dom) {
    this.dom = dom;
    this.head = new FakeElement(dom, 'head');
    this.activeElement = null;
    this.selection = null;
  }
  createElement(tag) {
    return new FakeElement(this.dom, tag);
  }
  createElementNS(_namespace, tag) {
    return new FakeElement(this.dom, tag);
  }
  createTextNode(data) {
    return new FakeText(data);
  }
  createRange() {
    return new FakeRange(this.dom);
  }
  getSelection() {
    return this.selection;
  }
  addEventListener(type, handler) {
    this.dom.listeners.set(type, handler);
  }
  removeEventListener(type, handler) {
    if (this.dom.listeners.get(type) === handler) this.dom.listeners.delete(type);
  }
}

class FakeDom {
  constructor(options = {}) {
    this.listeners = new Map();
    this.frames = [];
    this.frameId = 0;
    this.cancelled = [];
    this.blurred = 0;
    this.rangeRects = [];
    this.highlights = new Map();
    this.measure =
      options.measure === null
        ? null
        : {
            font: '',
            fontKerning: '',
            measureText:
              options.measureText ??
              ((text) => ({
                width: [...text].length * 20,
                fontBoundingBoxAscent: 20,
                fontBoundingBoxDescent: 5,
              })),
          };
    this.layerRect = {x: 0, y: 0, left: 0, top: 0, width: 1920, height: 1080};
    this.defaultRect = {x: 0, y: 0, left: 0, top: 0, width: 0, height: 0};
    this.document = new FakeDocument(this);
  }
  rectOf(element) {
    if (element.className === 'game-glyph-slots') return this.layerRect;
    return element.rect ?? this.defaultRect;
  }
  requestAnimationFrame = (callback) => {
    const id = ++this.frameId;
    this.frames.push({id, callback});
    return id;
  };
  cancelAnimationFrame = (id) => {
    this.cancelled.push(id);
    this.frames = this.frames.filter((frame) => frame.id !== id);
  };
  flushFrames() {
    const pending = this.frames;
    this.frames = [];
    for (const frame of pending) frame.callback();
  }
}

async function withDom(options, run) {
  const dom = new FakeDom(options),
    saved = {
      document: globalThis.document,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      CSS: globalThis.CSS,
      Highlight: globalThis.Highlight,
    };
  globalThis.document = dom.document;
  globalThis.requestAnimationFrame = dom.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.cancelAnimationFrame;
  globalThis.CSS = {highlights: dom.highlights};
  globalThis.Highlight = class {
    constructor(range) {
      this.range = range;
    }
  };
  try {
    const parent = new FakeElement(dom, 'div'),
      layer = new DomGlyphSlots(parent);
    return await run({dom, document: dom.document, parent, layer});
  } finally {
    globalThis.document = saved.document;
    globalThis.requestAnimationFrame = saved.requestAnimationFrame;
    globalThis.cancelAnimationFrame = saved.cancelAnimationFrame;
    if (saved.CSS === undefined) delete globalThis.CSS;
    else globalThis.CSS = saved.CSS;
    if (saved.Highlight === undefined) delete globalThis.Highlight;
    else globalThis.Highlight = saved.Highlight;
  }
}

/** The text span of the most recently shown slot. */
const shownText = (layer) =>
  layer.element.children.at(-1)?.children.find((child) => child.dataset.gameText === '');

test('malformed glyph geometry is dropped instead of poisoning layout', async () => {
  await withDom({}, ({layer}) => {
    const glyphs = [
      glyph('A', 0, 0, 0),
      glyph('B', 0, NaN, 0),
      glyph('C', 0.6, 20, 0),
      glyph('D', 1.4, 0, 40, {width: -5}),
      glyph('E', 1, 0, 40),
      glyph(7, 0, 40, 0),
      glyph('F', NaN, 0, 0),
      glyph('G', 0, Infinity, 0),
    ];
    layer.show({id: 'malformed', glyphs}, 1);
    const box = layer.element.children[0],
      text = shownText(layer),
      node = text.children[0];
    // slotText keeps A, C, E and the numeric-text glyph (as empty text).
    assert.equal(node.data, 'ACE');
    assert.doesNotMatch(text.style.cssText, /NaN|Infinity/);
    assert.doesNotMatch(box.style.cssText, /NaN|Infinity/);
    // A slot whose glyphs are not an array, and a missing slot, are ignored.
    layer.show({id: 'broken', glyphs: null}, 1);
    layer.show(null, 1);
    assert.equal(layer.element.children.length, 1);
  });
});

test('fractional native rows collapse onto their truncated row instead of crashing', async () => {
  await withDom({}, ({layer}) => {
    layer.show({id: 'frac', glyphs: [glyph('A', 0.2, 0, 0), glyph('B', 0.9, 20, 0)]}, 1);
    const text = shownText(layer);
    assert.equal(text.children[0].data, 'AB');
    assert.match(text.style.cssText, /transform:scaleX\(1\)/);
    // A fractional row 1.6 is row 1: one native row pitch, not a fractional index.
    layer.show({id: 'frac2', glyphs: [glyph('A', 0.2, 0, 0), glyph('B', 1.6, 0, 40)]}, 1);
    const second = shownText(layer);
    assert.equal(second.children[0].data, 'AB');
    assert.match(second.style.cssText, /line-height:40px/);
  });
});

test('empty content hides the box and clears its ink highlights', async () => {
  await withDom({}, ({dom, layer}) => {
    layer.show({id: 'empty', glyphs: [glyph('A', 0, 0, 0, {alpha: 0})]}, 1);
    assert.equal(layer.element.children.length, 0);
    const glyphs = [glyph('A', 0, 0, 0, {alpha: 128}), glyph('B', 0, 20, 0)];
    layer.show({id: 'ink', glyphs}, 1);
    assert.equal(dom.highlights.size, 1);
    const box = layer.element.children[0];
    assert.ok(box.children.some((child) => child.tag === 'style'));
    layer.show({id: 'ink', glyphs: [glyph('A', 0, 0, 0, {alpha: 0})]}, 1);
    assert.equal(box.hidden, true);
    assert.equal(dom.highlights.size, 0);
    assert.equal(layer.buffers.size, 2, 'the buffer of an unrenderable slot is kept');
  });
});

test('ink ranges follow astral text and malformed or zero-area clips', async () => {
  await withDom({}, ({dom, layer}) => {
    const astral = '\u{20bb7}';
    // A malformed clip is ignored by slotText, so the astral glyph's text is drawn whole.
    layer.show(
      {
        id: 'astral',
        glyphs: [
          glyph(astral, 0, 0, 0, {clip: {x: 0, y: 0, width: NaN, height: 30}}),
          glyph('A', 0, 20, 0, {alpha: 100, color: 0xff0000}),
        ],
      },
      1,
    );
    const text = shownText(layer),
      node = text.children[0];
    assert.equal(node.data, astral + 'A');
    const [ink] = dom.highlights.values();
    assert.ok(ink, 'the differently coloured glyph gets an ink highlight');
    assert.deepEqual([ink.range.startOffset, ink.range.endOffset], [2, 3]);
    assert.ok(ink.range.endOffset <= node.data.length);
    // A zero-area clip hides the glyph behind one space, keeping later ranges aligned.
    dom.highlights.clear();
    layer.show(
      {
        id: 'clipped',
        glyphs: [
          glyph(astral, 0, 0, 0),
          glyph(astral, 0, 20, 0, {clip: {x: 20, y: 0, width: 0, height: 30}}),
          glyph('A', 0, 40, 0, {alpha: 100, color: 0xff0000}),
        ],
      },
      1,
    );
    const clippedNode = shownText(layer).children[0];
    assert.equal(clippedNode.data, astral + ' A');
    const [clippedInk] = dom.highlights.values();
    assert.deepEqual(
      [clippedInk.range.startOffset, clippedInk.range.endOffset],
      [3, 4],
      'offsets count the substituted space as one unit',
    );
  });
});

test('a zero-width row does not collapse the slot to scaleX(0)', async () => {
  await withDom({}, ({layer}) => {
    layer.show({id: 'zero', glyphs: [glyph('A', 0, 0, 0, {width: 0}), glyph('B', 1, 0, 40)]}, 1);
    const text = shownText(layer);
    assert.equal(text.children[0].data, 'AB');
    assert.match(text.style.cssText, /transform:scaleX\(1\)/);
  });
});

test('non-finite stretch and pitch fall back to a finite transform and spacing', async () => {
  await withDom({}, ({layer}) => {
    const single = {id: 'one', glyphs: [glyph('A', 0, 0, 0)]};
    for (const stretch of [NaN, Infinity, 0, -1]) {
      layer.show({...single, explicitLines: true, stretch, pitch: NaN}, 1);
      const text = shownText(layer);
      assert.doesNotMatch(text.style.cssText, /NaN|Infinity/);
      assert.match(text.style.cssText, /transform:scaleX\(1\)/);
    }
    layer.show(
      {
        id: 'pitch',
        explicitLines: true,
        stretch: 1,
        pitch: -5,
        glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, 20, 0)],
      },
      1,
    );
    const text = shownText(layer);
    assert.match(text.style.cssText, /letter-spacing:0px/);
    assert.doesNotMatch(text.style.cssText, /NaN|Infinity/);
  });
});

test('setSize ignores invalid sizes, clamps negatives and keeps the last valid size', async () => {
  await withDom({}, ({layer}) => {
    layer.setSize(640, 480);
    assert.equal(layer.element.style.width, '640px');
    assert.equal(layer.element.style.height, '480px');
    layer.setSize(-5, NaN);
    assert.equal(layer.element.style.width, '0px');
    assert.equal(layer.element.style.height, '480px');
    layer.setSize(Infinity, -1);
    assert.equal(layer.element.style.width, '0px');
    assert.equal(layer.element.style.height, '0px');
  });
});

test('non-interactive slots drop the selection, focus and pointer events', async () => {
  await withDom({}, ({dom, document, layer}) => {
    const glyphs = [glyph('A', 0, 0, 0)];
    layer.show({id: 'i', glyphs}, 1);
    const box = layer.element.children[0],
      text = shownText(layer);
    let cleared = 0;
    document.selection = {
      containsNode: () => true,
      removeAllRanges: () => cleared++,
      isCollapsed: true,
      rangeCount: 0,
    };
    document.activeElement = text;
    layer.show({id: 'i', glyphs, interactive: false}, 1);
    assert.equal(cleared, 1);
    assert.equal(dom.blurred, 1);
    assert.equal(box.inert, true);
    assert.equal(text.tabIndex, -1);
    assert.match(text.style.cssText, /pointer-events:none/);
    assert.match(text.style.cssText, /user-select:none/);
    layer.show({id: 'i', glyphs}, 1);
    assert.equal(box.inert, false);
    assert.equal(text.tabIndex, 0);
    assert.match(text.style.cssText, /pointer-events:auto/);
  });
});

test('selection painting scales range rectangles, reuses boxes and clears extras', async () => {
  await withDom({}, ({dom, document, layer}) => {
    layer.show({id: 'body', glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, 20, 0)]}, 1);
    const box = layer.element.children[0],
      node = shownText(layer).children[0];
    box.rect = {x: 4, y: 6, left: 4, top: 6, width: 100, height: 100};
    document.selection = {
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => ({
        intersectsNode: () => true,
        startContainer: node,
        startOffset: 0,
        endContainer: node,
        endOffset: 2,
      }),
    };
    dom.rangeRects = [
      {x: 10, y: 8, width: 20, height: 30},
      {x: 30, y: 8, width: 20, height: 30},
    ];
    dom.listeners.get('selectionchange')();
    dom.flushFrames();
    const highlights = () => box.children.filter((c) => c.className === 'game-text-selection');
    assert.equal(highlights().length, 2);
    assert.match(highlights()[0].style.cssText, /left:6px;top:2px;width:20px;height:30px/);
    // Fewer rectangles remove the extra highlight box and reuse the first.
    const first = highlights()[0];
    dom.rangeRects = [{x: 14, y: 16, width: 10, height: 10}];
    dom.listeners.get('selectionchange')();
    dom.flushFrames();
    assert.equal(highlights().length, 1);
    assert.equal(highlights()[0], first);
    assert.match(first.style.cssText, /left:10px;top:10px/);
    // A collapsed selection clears every painted box.
    document.selection = {isCollapsed: true, rangeCount: 0, getRangeAt: () => null};
    dom.listeners.get('selectionchange')();
    dom.flushFrames();
    assert.equal(highlights().length, 0);
  });
});

test('one layout stylesheet is installed per document', async () => {
  await withDom({}, ({dom, document}) => {
    new DomGlyphSlots(new FakeElement(dom, 'div'));
    new DomGlyphSlots(new FakeElement(dom, 'div'));
    assert.equal(document.head.children.length, 1);
    assert.equal(document.head.children[0].dataset.gameTextLayout, '');
    assert.match(document.head.children[0].textContent, /game-glyph-slots/);
  });
});

test('retain hides boxes, clears their ink and dispose removes nodes and listeners', async () => {
  await withDom({}, ({dom, document, parent, layer}) => {
    const glyphs = [glyph('A', 0, 0, 0, {alpha: 128}), glyph('B', 0, 20, 0)];
    layer.show({id: 'one', glyphs}, 1);
    layer.show({id: 'two', glyphs}, 1);
    assert.equal(dom.highlights.size, 2);
    const [one, two] = layer.element.children;
    layer.retain(new Set(['one']), new Set(['one', 'two']));
    assert.equal(one.hidden, false);
    assert.equal(two.hidden, true);
    assert.equal(dom.highlights.size, 1, 'hiding a box clears only its own ink');
    assert.equal(layer.element.children.length, 2, 'hidden boxes keep their Text node');
    layer.retain(new Set(), new Set(['one']));
    assert.equal(two.parent, undefined);
    assert.deepEqual([...layer.buffers.keys()], ['one']);
    // A pending selection frame is cancelled on dispose, and dispose is idempotent.
    document.selection = {
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => ({intersectsNode: () => false}),
    };
    dom.listeners.get('selectionchange')();
    const frame = layer.selectionFrame;
    assert.notEqual(frame, 0);
    layer.dispose();
    assert.deepEqual(dom.cancelled, [frame]);
    assert.equal(parent.children.length, 0);
    assert.equal(layer.nodes.size, 0);
    assert.equal(layer.buffers.size, 0);
    assert.equal(dom.listeners.has('selectionchange'), false);
    assert.equal(dom.listeners.has('copy'), false);
    assert.doesNotThrow(() => layer.dispose());
  });
});

test('follow moves a control to the browser text end and ignores unrendered layers', async () => {
  await withDom({}, ({dom, layer}) => {
    layer.show({id: 'leader', glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, 20, 0)]}, 1);
    layer.show({id: 'follower', glyphs: [glyph('!', 0, 0, 0)]}, 2);
    const [leaderBox, followerBox] = layer.element.children;
    dom.rangeRects = [{left: 100, top: 10, right: 130, bottom: 30, width: 30, height: 20}];
    layer.follow('follower', 'leader');
    assert.equal(followerBox.style.translate, '90px 5px');
    assert.equal(followerBox.style.overflow, 'visible');
    // A hidden follower, a zero-scaled layer and a missing text end do nothing.
    followerBox.style.translate = 'none';
    layer.retain(new Set(['leader']), new Set(['leader', 'follower']));
    layer.follow('follower', 'leader');
    assert.equal(followerBox.style.translate, 'none');
    // Showing the follower clears the offset follow() gave it.
    layer.show({id: 'follower', glyphs: [glyph('!', 0, 0, 0)]}, 2);
    assert.equal(followerBox.style.translate, '');
    dom.layerRect = {x: 0, y: 0, left: 0, top: 0, width: 0, height: 1080};
    layer.follow('follower', 'leader');
    assert.equal(followerBox.style.translate, '');
    dom.layerRect = {x: 0, y: 0, left: 0, top: 0, width: 1920, height: 1080};
    dom.rangeRects = [];
    layer.follow('follower', 'leader');
    assert.equal(followerBox.style.translate, '');
    assert.equal(leaderBox.hidden, false);
  });
});

test('copy strips vertical row newlines and leaves horizontal slots alone', async () => {
  await withDom({}, ({dom, document, layer}) => {
    layer.show(
      {
        id: 'v',
        vertical: true,
        explicitLines: true,
        glyphs: [glyph('日', 0, 0, 0), glyph('本', 1, 0, 40)],
      },
      1,
    );
    const vertical = shownText(layer).children[0];
    assert.equal(vertical.data, '日\n本');
    const handler = dom.listeners.get('copy');
    let copied;
    let prevented = 0;
    document.selection = {
      rangeCount: 1,
      isCollapsed: false,
      containsNode: () => false,
      getRangeAt: () => ({
        startContainer: vertical,
        endContainer: vertical,
        toString: () => '日\n本',
      }),
    };
    handler({
      clipboardData: {setData: (type, text) => (copied = [type, text])},
      preventDefault: () => prevented++,
    });
    assert.deepEqual(copied, ['text/plain', '日本']);
    assert.equal(prevented, 1);
    // Horizontal slots keep their continuous source string: the handler ignores them.
    layer.show({id: 'h', glyphs: [glyph('A', 0, 0, 0)]}, 1);
    const horizontal = shownText(layer).children[0];
    copied = undefined;
    document.selection = {
      rangeCount: 1,
      isCollapsed: false,
      containsNode: () => false,
      getRangeAt: () => ({
        startContainer: horizontal,
        endContainer: horizontal,
        toString: () => 'A',
      }),
    };
    handler({
      clipboardData: {setData: (type, text) => (copied = [type, text])},
      preventDefault: () => prevented++,
    });
    assert.equal(copied, undefined);
    assert.equal(prevented, 1);
  });
});

test('vertical columns keep newline rows, column width and a finite squeeze', async () => {
  await withDom({}, ({dom, layer}) => {
    layer.show(
      {
        id: 'cols',
        vertical: true,
        glyphs: [glyph('日', 0, 0, 0), glyph('本', 1, 0, 40, {alpha: 100})],
      },
      1,
    );
    const text = shownText(layer);
    assert.equal(text.children[0].data, '日\n本');
    assert.equal(text.style.writingMode, 'vertical-rl');
    assert.equal(text.style.textIndent, '0px');
    assert.equal(text.style.lineHeight, '20px');
    assert.match(text.style.transform, /^scaleY\(1\)$/);
    const [ink] = dom.highlights.values();
    assert.deepEqual([ink.range.startOffset, ink.range.endOffset], [2, 3]);
    // Unrevealed rows keep one space per code point, so later ranges stay aligned.
    dom.highlights.clear();
    const astral = '\u{20bb7}';
    layer.show(
      {
        id: 'hidden-rows',
        vertical: true,
        glyphs: [
          glyph(astral, 0, 0, 0, {alpha: 0}),
          glyph(astral, 1, 0, 40, {alpha: 0}),
          glyph('A', 2, 0, 80),
          glyph('本', 2, 20, 80, {alpha: 100, color: 0xff0000}),
        ],
      },
      1,
    );
    const hiddenNode = shownText(layer).children[0];
    assert.equal(hiddenNode.data, ' \n \nA本');
    const [hiddenInk] = dom.highlights.values();
    assert.deepEqual([hiddenInk.range.startOffset, hiddenInk.range.endOffset], [5, 6]);
  });
});

test('the game font family cannot escape the font shorthand', async () => {
  await withDom({}, ({layer}) => {
    layer.show({id: 'f', glyphs: [glyph('A', 0, 0, 0)]}, 1, 'Evil;color:red\\');
    const text = shownText(layer);
    assert.match(text.style.cssText, /font:normal 30px Evilcolor:red;/);
    assert.equal(text.style.cssText.includes(';color:red'), false);
    layer.show({id: 'plain', glyphs: [glyph('A', 0, 0, 0)]}, 1);
    assert.match(shownText(layer).style.cssText, /font:normal 30px serif;/);
  });
});

test('reflowTextRows treats non-finite advances as no advance', () => {
  assert.deepEqual(
    reflowTextRows(['あいう'], [], () => NaN, 40, 40),
    ['あいう'],
  );
  assert.deepEqual(
    reflowTextRows(['あいう'], [], () => -5, 40, 40),
    ['あいう'],
  );
  assert.deepEqual(
    reflowTextRows(['あいうえ'], [], () => 10, 40, 40),
    ['あいうえ'],
  );
  assert.deepEqual(
    reflowTextRows(['あいうえ'], [], (c) => (c === 'あ' ? NaN : 10), 40, 40),
    ['あいうえ'],
  );
});

test('a document without a 2d context still lays out finite text', async () => {
  await withDom({measure: null}, ({layer}) => {
    assert.equal(typeof layer.measure.measureText, 'function');
    layer.show({id: 'no-canvas', glyphs: [glyph('A', 0, 0, 0)]}, 1);
    const box = layer.element.children[0],
      text = shownText(layer);
    assert.equal(text.children[0].data, 'A');
    assert.doesNotMatch(text.style.cssText, /NaN|Infinity/);
    assert.doesNotMatch(box.style.cssText, /NaN|Infinity/);
  });
});
