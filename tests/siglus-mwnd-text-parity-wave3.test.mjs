import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusDisplayClearMwndLayerTupleFlag,
  siglusDisplayCurrentPenShift,
  siglusDisplayResetMwndPenOffset,
  siglusDisplaySetMwndLayerTuple,
  siglusDisplaySetMwndPenOffset,
  siglusDisplayUpdateSpeakerVisibility,
  siglusMwndLayerTupleRect,
} from '../dist/engines/siglus/display-message-text.js';
import {
  siglusApplyMessageFrame,
  siglusDrawNativeMessage,
  siglusSyncDomHangingIndent,
  siglusUpdateWaitIcon,
} from '../dist/engines/siglus/display-mwnd.js';
import {
  siglusClampHistoryScroll,
  siglusShowHistory,
  siglusShowSelectionButtons,
} from '../dist/engines/siglus/display-ui.js';
import {layoutSelbtnItems, readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {layoutSiglusHistoryLines} from '../dist/engines/siglus/text-layout.js';

function recordingContext(drawn) {
  return {
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: '',
    lineWidth: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
    fillText(text, x, y) {
      drawn.push({kind: 'fill', text, x, y, fill: this.fillStyle, font: this.font});
    },
    strokeText(text, x, y) {
      drawn.push({
        kind: 'stroke',
        text,
        x,
        y,
        stroke: this.strokeStyle,
        shadow: this.shadowColor,
        font: this.font,
      });
    },
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    measureText(text) {
      return {width: text.length * 10, alphabeticBaseline: 0};
    },
    drawImage() {},
  };
}

function fakeCanvas(drawn = []) {
  const context = recordingContext(drawn);
  return {
    width: 400,
    height: 400,
    style: {},
    dataset: {},
    hidden: false,
    isConnected: true,
    getContext: () => context,
    append() {},
    remove() {},
  };
}

function textState(overrides = {}) {
  return {
    config: new Map(),
    width: 800,
    height: 600,
    message: {hidden: false, style: {}, append() {}, prepend() {}},
    portrait: {style: {}},
    text: {style: {textAlign: '', paddingInlineStart: '', textIndent: '', boxSizing: ''}},
    speaker: {style: {}, hidden: false},
    nameplate: {style: {}, hidden: false, replaceChildren() {}},
    nativeText: fakeCanvas(),
    nativeTextTop: 0,
    messageTextSize: 38,
    defaultTextSize: 38,
    messageShadow: 3,
    messageColors: {
      text: 'rgb(1,2,3)',
      fuchi: 'rgb(4,5,6)',
      shadow: 'rgb(7,8,9)',
      nameText: 'rgb(10,11,12)',
      nameFuchi: 'rgb(13,14,15)',
      nameShadow: 'rgb(16,17,18)',
    },
    currentName: '',
    currentText: [],
    ruby: '',
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 20},
    messageTextColors: new Map(),
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    wakuAssets: new Map(),
    ...overrides,
  };
}

test('0x5e8830 layer-tuple rect: enabled additive fields, disabled preserves base, nameplate uses rect', () => {
  const base = {left: 100, top: 50, right: 340, bottom: 90};
  const state = textState();
  assert.deepEqual(siglusMwndLayerTupleRect(state, base), {
    left: 100,
    top: 50,
    right: 340,
    bottom: 90,
    width: 240,
    height: 40,
  });

  siglusDisplaySetMwndLayerTuple(state, [3, -4, 23, 6]);
  // 0x5e8830..0x5e8858: x1 = field0 + baseX + offsetX,
  // y1 = field1 + baseY + offsetY, x2 = field2 + baseX + offsetX,
  // y2 = field3 + baseY + offsetY.
  assert.deepEqual(siglusMwndLayerTupleRect(state, base, 10, -2), {
    left: 113,
    top: 44,
    right: 133,
    bottom: 54,
    width: 20,
    height: 10,
  });
  siglusDisplayClearMwndLayerTupleFlag(state);
  assert.deepEqual(siglusMwndLayerTupleRect(state, base), {
    left: 100,
    top: 50,
    right: 340,
    bottom: 90,
    width: 240,
    height: 40,
  });

  // Nameplate placement consumes the same rect when the op86 flag is set.
  const plateState = textState({
    currentName: '話者',
    nameplate: {style: {}, hidden: false, replaceChildren() {}},
    nameplateFilter: {style: {}},
    nameplateFrame: {style: {}},
    wakuAssets: new Map([
      [
        0,
        {
          config: {extendType: 0, filterMargin: []},
          filterFrame: {x: 0, y: 0, centerX: 0, centerY: 0},
          wakuFrame: {x: 0, y: 0, centerX: 0, centerY: 0},
        },
      ],
    ]),
    mwndLayout: {
      vertical: false,
      overflowCheckSize: 0,
      faceHideName: false,
      nameDispMode: 0,
      nameAlign: 0,
      nameExtendType: 0,
      nameWakuNo: 0,
      nameWindowPos: [500, 20],
      nameWindowSize: [100, 30],
      nameMessageMargin: [0, 0, 0, 0],
      nameMojiSize: 30,
    },
  });
  siglusDisplayUpdateSpeakerVisibility(plateState);
  assert.equal(plateState.nameplateFilter.style.left, '500px');
  assert.equal(plateState.nameplateFilter.style.top, '20px');
  siglusDisplaySetMwndLayerTuple(plateState, [10, 5, 110, 35]);
  siglusDisplayUpdateSpeakerVisibility(plateState);
  assert.equal(plateState.nameplateFilter.style.left, '510px');
  assert.equal(plateState.nameplateFilter.style.top, '25px');
  assert.equal(plateState.nameplateFrame.style.left, '510px');
  assert.equal(plateState.nameplateFrame.style.top, '25px');
});

test('centered fixed nameplates follow the selected frame width and preserve cropped origins', () => {
  const state = textState({
    currentName: '話者',
    speakerMetrics: {size: 36},
    nameplateFilter: fakeCanvas(),
    nameplateFrame: fakeCanvas(),
    mwndLayout: {
      nameAlign: 1,
      nameExtendType: 0,
      nameWakuNo: 1,
      nameWindowPos: [618, 39],
      nameWindowSize: [556, 54],
    },
    wakuAssets: new Map(),
  });
  for (const [id, width, x, left] of [
    [1, 276, 0, 480],
    [11, 314, 0, 461],
    [18, 580, 0, 328],
    [2, 276, 8, 348],
  ]) {
    const frame = {width, height: 54, x, y: 0, centerX: 0, centerY: 0};
    state.wakuAssets.set(id, {config: {extendType: 0}, filterFrame: frame, wakuFrame: frame});
    state.mwndLayout.nameWakuNo = id;
    siglusDisplayUpdateSpeakerVisibility(state);
    assert.equal(state.nameplateFrame.style.left, left + 'px');
    assert.equal(state.nameplateFilter.style.left, left + 'px');
  }
});

test('ruby placer 0x5ef2b0 uses n*rubySize and constant rubySize advance (halfwidth nudge)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = textState({
    messageShadow: 0,
    messageTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 2,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'あい', ruby: 'かきく'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const ruby = drawn.filter((d) => d.kind === 'fill' && 'かきく'.includes(d.text));
  // base = 2 * (38 + 2) = 80; total = 3 * 10 = 30;
  // spacing = trunc((80 - 30) / (3 + 1)) = 12; advance = 12 + 10 = 22.
  assert.deepEqual(
    ruby.map((d) => d.x),
    [12, 34, 56],
    'multi-char base centers ruby over the whole base without MOJI_SPACE in ruby cells',
  );

  drawn.length = 0;
  const half = textState({
    messageShadow: 0,
    messageTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'あ', ruby: 'ｱｲ'}],
  });
  siglusDrawNativeMessage(half, canvas);
  const halfRuby = drawn.filter((d) => d.kind === 'fill' && 'ｱｲ'.includes(d.text));
  // base 38, total 20, spacing = trunc(18 / 3) = 6;
  // halfwidth nudge = trunc(rubySize / 4) = 2; cells advance by 6 + 10.
  assert.deepEqual(
    halfRuby.map((d) => d.x),
    [8, 24],
    'halfwidth ruby cells are nudged by trunc(rubySize / 4) and advance by rubySize',
  );
  assert.deepEqual(
    halfRuby.map((d) => d.y),
    [-12, -12],
    'horizontal ruby sits above the base by rubySize + rubySpace',
  );
});

test('op84 pen offset resets to text base; fragments snapshot penShift; op86 flag clear keeps values', () => {
  const state = textState({
    textMetrics: {
      x: 10,
      y: 20,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
  });
  assert.deepEqual(siglusDisplayCurrentPenShift(state), {x: 0, y: 0});
  siglusDisplaySetMwndPenOffset(state, 110, 70);
  assert.deepEqual(siglusDisplayCurrentPenShift(state), {x: 100, y: 50});
  siglusDisplayResetMwndPenOffset(state);
  assert.deepEqual(siglusDisplayCurrentPenShift(state), {x: 0, y: 0});
  siglusDisplaySetMwndPenOffset(state, -5, -8);
  assert.deepEqual(siglusDisplayCurrentPenShift(state), {x: -15, y: -28});
  siglusDisplaySetMwndLayerTuple(state, [1, 2, 3, 4]);
  assert.deepEqual(state.mwndLayerTuple, {values: [1, 2, 3, 4], enabled: true});
  siglusDisplayClearMwndLayerTupleFlag(state);
  assert.deepEqual(state.mwndLayerTuple, {values: [1, 2, 3, 4], enabled: false});
});

test('mid-line MOJI_SIZE keeps native top-left cell placement with per-cell font and advance', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = textState({
    messageShadow: 0,
    messageTextSize: 20,
    textMetrics: {
      x: 0,
      y: 10,
      width: 760,
      rows: 2,
      spacing: 0,
      lineSpace: 4,
      rubySize: 0,
      rubySpace: 0,
    },
    currentText: [
      {text: 'A', size: 20},
      {text: 'B', size: 40},
      {text: 'C', size: 20},
    ],
  });
  siglusDrawNativeMessage(state, canvas);
  // Native layout records y = penY + offsetY (0x5ee938/0x5ee93e) and glyph
  // draw consumes record y unchanged (0x5ec370/0x5ec6b5), so a mid-line size
  // change does not shift the row origin; advance is per recorded size.
  assert.deepEqual(
    drawn.map((d) => [
      d.text,
      d.x,
      d.y,
      d.font.replace(/^(normal|bold)\s+/, '').replace(/px.*/, ''),
    ]),
    [
      ['A', 0, 10, '20'],
      ['B', 10, 10, '40'],
      ['C', 30, 10, '20'],
    ],
  );
  assert.ok(
    drawn.every((d) => d.y === 10),
    'mid-line size shares the native record row top (no synthetic baseline shift)',
  );
});

test('hanging-quote indentation consumes append-time size and only native 3 bracket openers', () => {
  const state = textState({
    messageTextSize: 26,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 2,
      spacing: -1,
      lineSpace: 10,
      rubySize: 9,
      rubySpace: 1,
    },
    currentText: [{text: '「あ', size: 40}, {text: '\nい・う」'}],
  });
  siglusSyncDomHangingIndent(state);
  assert.equal(
    state.text.style.paddingInlineStart,
    '39px',
    'native 0x5ee9aa stores pen after bracket at its append-time glyph size + MOJI_SPACE.x',
  );
  assert.equal(state.text.style.textIndent, '-39px');

  state.currentText = [{text: '【あ\nい'}];
  siglusSyncDomHangingIndent(state);
  assert.equal(
    state.text.style.paddingInlineStart,
    '',
    'native kagikakko/other openers are not part of the 0x5ee9aa state machine',
  );

  const lines = layoutSiglusHistoryLines(
    [{text: '「あいうえお'}, {text: '\nかきくけこ」'}, {text: '\nさしすせそ'}],
    26 * 12,
    26,
    0,
  );
  assert.deepEqual(
    lines.map((line) => line.indent),
    [0, 26, 0],
  );
});

test('native canvas color/shadow/fuchi resolution includes colored glyphs and speaker palette', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = textState({
    currentName: '話者',
    messageShadow: 3,
    messageTextSize: 20,
    hasSeparateSpeaker: () => true,
    tableColor: (index) => (index >= 0 ? `rgb(${index},0,0)` : undefined),
    textMetrics: {
      x: 0,
      y: 40,
      width: 400,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    speakerMetrics: {x: 5, y: 6, align: 0, spacing: 0, size: 20},
    currentText: [
      {text: 'あ', size: 20, color: 7},
      {text: 'い', size: 20},
    ],
  });
  siglusDrawNativeMessage(state, canvas);
  const nameFill = drawn.find((d) => d.kind === 'fill' && d.text === '話者');
  const nameStroke = drawn.find((d) => d.kind === 'stroke' && d.text === '話者');
  assert.equal(nameFill.fill, 'rgb(10,11,12)');
  assert.equal(nameStroke.stroke, 'rgb(13,14,15)');
  assert.equal(nameStroke.shadow, 'rgb(16,17,18)');
  const colored = drawn.find((d) => d.kind === 'fill' && d.text === 'あ');
  const coloredStroke = drawn.find((d) => d.kind === 'stroke' && d.text === 'あ');
  assert.equal(colored.fill, 'rgb(7,0,0)', 'op8 fill color uses COLOR_TABLE index');
  assert.equal(coloredStroke.stroke, 'rgb(4,5,6)', 'fuchi stays MWND palette');
  assert.equal(coloredStroke.shadow, 'rgb(7,8,9)', 'shadow stays MWND palette');
  const plain = drawn.find((d) => d.kind === 'fill' && d.text === 'い');
  assert.equal(plain.fill, 'rgb(1,2,3)', 'subsequent uncolored glyph restores MWND fill');
});

test('WAKU solid filter uses extended window rect with FILTER_MARGIN + config color/tr flags', () => {
  const prepended = [];
  const makeEl = () => ({style: {}, dataset: {}, hidden: false});
  const state = textState({
    windowIndex: 0,
    mwndLayout: {extendType: 1, windowSize: [1900, 1060]},
    lastFilterColor: [5, 6, 7, 128],
    message: {
      style: {},
      hidden: false,
      ownerDocument: {createElement: () => makeEl()},
      prepend: (el) => prepended.push(el),
    },
    config: new Map([['MWND.000.EXTEND_TYPE', '1']]),
    wakuAssets: new Map([
      [
        0,
        {
          config: {
            extendType: 1,
            filterColor: [20, 30, 40, 180],
            filterMargin: [10, 20, 30, 40],
            filterConfigColor: true,
            filterConfigTr: true,
          },
        },
      ],
      [
        1,
        {
          config: {
            extendType: 0,
            filterColor: [20, 30, 40, 180],
            filterMargin: [1, 2, 3, 4],
            filterConfigColor: false,
            filterConfigTr: false,
          },
        },
      ],
    ]),
    mountFrameActions() {},
  });
  siglusApplyMessageFrame(state, 0);
  const solid = prepended[0];
  assert.equal(solid.hidden, false);
  assert.equal(solid.style.left, '10px');
  assert.equal(solid.style.top, '20px');
  assert.equal(solid.style.width, '1860px', '1900 - left10 - right30');
  assert.equal(solid.style.height, '1000px', '1060 - top20 - bottom40');
  assert.equal(solid.style.backgroundColor, `rgba(25, 36, 47, ${180 / 255})`);
  assert.equal(solid.style.opacity, String(128 / 255));

  siglusApplyMessageFrame(state, 1);
  assert.equal(solid.style.width, '1896px', '1080 - 1 - 3 uses configured window rect');
  assert.equal(solid.style.height, '1054px');
  assert.equal(solid.style.backgroundColor, `rgba(20, 30, 40, ${180 / 255})`);
  assert.equal(solid.style.opacity, '1');
});

test('wait icon ICON_POS_TYPE=1 uses final text pen while type 0 keeps fixed corner', () => {
  const appended = [];
  const frame = {width: 12, height: 8, x: 2, y: 3, centerX: 4, centerY: 5, image: {}};
  const makeState = (iconPosType) =>
    textState({
      frameIndex: 0,
      messageTextSize: 20,
      textMode: 'native',
      nativeWaitPen: {x: 300, y: 120},
      wakuAssets: new Map([
        [
          0,
          {
            config: {
              filterConfigColor: true,
              filterConfigTr: false,
              facePos: [0, 0],
              facePosList: [],
              iconNo: 0,
              pageIconNo: 0,
              iconPosType,
              iconPos: [3, 40, 50],
            },
          },
        ],
      ]),
      waitIcons: new Map([[0, {config: {speed: 100, count: 1}, frames: [frame]}]]),
      node: () => {
        const canvas = fakeCanvas();
        canvas.dataset = {};
        return canvas;
      },
    });
  const penState = makeState(1);
  penState.message.append = (el) => appended.push(el);
  siglusUpdateWaitIcon(penState, true, false);
  assert.equal(appended.at(-1).style.left, `${300 + 2 - 4}px`);
  assert.equal(appended.at(-1).style.top, `${120 + 3 - 5}px`);
  const fixedState = makeState(0);
  fixedState.message.append = (el) => appended.push(el);
  siglusUpdateWaitIcon(fixedState, true, false);
  // Anchor 3 (bottom-right): 800 - 40 + 2 - 4, 600 - 50 + 3 - 5.
  assert.equal(appended.at(-1).style.left, '758px');
  assert.equal(appended.at(-1).style.top, '548px');
});

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
    this.animations = [];
    this.disabled = false;
    this.type = '';
    this.textContent = '';
    this.value = '';
    this.offsetLeft = 0;
    this.offsetTop = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.hidden = false;
    this.removed = false;
    this.focused = false;
    this.attrs = {};
  }
  append(...nodes) {
    for (const node of nodes) this.children.push(node);
  }
  remove() {
    this.removed = true;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  focus() {
    this.focused = true;
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  animate(keyframes, options) {
    const animation = {keyframes, options, cancel() {}, finished: Promise.resolve()};
    this.animations.push(animation);
    return animation;
  }
  querySelectorAll(selector) {
    return selector === 'button' ? this.children.filter((c) => c.tagName === 'BUTTON') : [];
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  scrollIntoView() {}
  scrollBy() {}
  getContext() {
    return {clearRect() {}, drawImage() {}};
  }
}

function installFakeDocument(t) {
  const created = [];
  const previous = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      const el = new FakeEl(tag);
      created.push(el);
      return el;
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return created;
}

test('backlog mixed rows: image-only row has no hanging indent/padding, scroll clamps wheel/keyboard/slider', async (t) => {
  const created = installFakeDocument(t);
  const appended = [];
  const state = {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg"'],
      ['MSGBK.WINDOW_POS', '0, 0'],
      ['MSGBK.WINDOW_SIZE', '800, 600'],
      ['MSGBK.DISP_MARGIN', '20, 20, 20, 20'],
      ['MSGBK.MOJI_CNT', '20, 15'],
      ['MSGBK.MOJI_SIZE', '24'],
      ['MSGBK.MOJI_SPACE', '-1, 10'],
      ['MSGBK.MESSAGE_POS', '30'],
      ['MSGBK_ITEM.SLIDER.FILE', '"slider"'],
      ['MSGBK_ITEM.SLIDER.POS', '760, 80, 500'],
    ]),
    files: new Map([
      ['g00/bg.g00', {size: 1}],
      ['g00/slider.g00', {size: 1}],
      ['g00/ev.g00', {size: 1}],
    ]),
    width: 800,
    height: 600,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    node: () => new FakeEl('canvas'),
    graphic: async (name) => ({
      image: {},
      width: name === 'slider' ? 16 : 120,
      height: name === 'slider' ? 30 : 90,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
    resource: async () => ({count: 1}),
  };
  const promise = siglusShowHistory(
    state,
    [
      {name: '', text: [{text: '', image: 'ev', imageX: 25}], voices: []},
      {name: '話者', text: [{text: '「あいう\nえお」', ruby: undefined}], voices: []},
      {name: '', text: [{text: '漢字', ruby: 'かんじ'}], voices: []},
    ],
    () => {},
    () => true,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const entryNodes = created.filter((el) => el.dataset.siglusHistoryEntry !== undefined);
  assert.equal(entryNodes.length, 3);
  const imageLine = created.find(
    (el) =>
      el.dataset.siglusHistoryLine !== undefined &&
      el.children.some((c) => c.dataset?.siglusHistoryImage !== undefined),
  );
  const imageNode = imageLine.children.find((c) => c.dataset?.siglusHistoryImage !== undefined);
  assert.ok(imageNode, 'image entry rendered as a graphic canvas');
  assert.equal(imageNode.style.marginLeft, '25px', 'imageX offset applied');
  assert.equal(imageNode.style.display, 'inline-block');
  assert.equal(imageNode.style.verticalAlign, 'top');
  assert.doesNotMatch(
    imageLine.style.cssText,
    /line-height:(?!0)/,
    'image-only line suppresses text line box',
  );
  const bodies = created.filter((el) => el.dataset.siglusHistoryText !== undefined);
  assert.match(
    bodies[0].style.cssText,
    /min-height:0px/,
    'image-only entry does not reserve a text line',
  );
  assert.match(
    bodies[1].style.cssText,
    /min-height:34px/,
    'text entries keep MOJI_SIZE + lineSpace',
  );
  const rubyEl = created.find((el) => el.tagName === 'RUBY');
  assert.ok(rubyEl, 'backlog ruby uses <ruby> over multi-char base');
  assert.equal(rubyEl.children[0], '漢字');
  assert.equal(rubyEl.children[1].textContent, 'かんじ');

  const scroll = created.find((el) => el.style.cssText.includes('overflow:auto'));
  scroll.scrollHeight = 600;
  scroll.clientHeight = 200;
  scroll.scrollTop = 0;
  overlay.onwheel({deltaY: 120, deltaMode: 0, preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 120, 'wheel scrolls backlog');
  overlay.onwheel({deltaY: 9999, deltaMode: 0, preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 400, 'wheel clamps to max scroll');
  overlay.onkeydown({key: 'Home', preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 0);
  overlay.onkeydown({key: 'PageDown', preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 200);
  overlay.onkeydown({key: 'ArrowUp', preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 166, 'arrow step = MOJI_SIZE + lineSpace');
  overlay.onkeydown({key: 'End', preventDefault() {}, stopPropagation() {}});
  assert.equal(scroll.scrollTop, 400);
  assert.equal(siglusClampHistoryScroll(-5, 100), 0);
  assert.equal(siglusClampHistoryScroll(500, 100), 100);
  assert.equal(siglusClampHistoryScroll(50, -10), 0);
  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined);
});

test('SELBTN multi-column centered layout and disabled-item state rendering', async (t) => {
  const created = installFakeDocument(t);
  const stage = new FakeEl('div');
  const cfg = new Map([
    ['SELBTN.000.BASE_FILE', '"base"'],
    ['SELBTN.000.BASE_POS', '600, 100'],
    ['SELBTN.000.REP_POS', '0, 40'],
    ['SELBTN.000.MAX_Y_CNT', '2'],
    ['SELBTN.000.LINE_WIDTH', '300'],
    ['SELBTN.000.ALIGN', '1, 2'],
    ['SELBTN.000.MOJI_POS', '8, 9'],
    ['SELBTN.000.MOJI_ALIGN', '1, 2'],
    ['SELBTN.000.MOJI_SIZE', '30, 0, 0, 0'],
    ['SELBTN.000.BTN_ACTION', '1'],
    ['BUTTON.ACTION.001.NORMAL', '0, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.001.DISABLE', '1, -3, 4, 90, 20, 10'],
  ]);
  const template = readSelbtnTemplate(cfg, 0);
  const items = [
    {index: 0, text: 'A', dispFlag: 1, colorMode: -1},
    {index: 1, text: 'B', dispFlag: 1, colorMode: -1},
    {index: 2, text: 'C', dispFlag: 2, colorMode: -1},
  ];
  // maxX includes the LINE_WIDTH column offset (300); totalWidth =
  // 100 - repX(0) + maxX(300) = 400 -> center offset -200.
  // totalHeight = 40 - repY(40) + maxY(80) = 80 -> bottom offset -80.
  const placed = layoutSelbtnItems(items, template, 100, 40);
  assert.deepEqual(
    placed.map((p) => [p.item.index, p.x, p.y]),
    [
      [0, 400, 20],
      [1, 400, 60],
      [2, 700, 20],
    ],
    'MAX_Y_CNT wraps to LINE_WIDTH column, then ALIGN centers/bottoms the box',
  );
  const state = {
    config: cfg,
    files: new Map([['g00/base.g00', {size: 1}]]),
    width: 1280,
    height: 720,
    signal: new AbortController().signal,
    stage,
    message: {style: {fontFamily: 'sans-serif'}},
    messageColors: {shadow: 'black', fuchi: 'white'},
    tableColor: () => undefined,
    objectGraphic: async (_name, cut) => ({
      width: 100,
      height: 40,
      x: 0,
      y: 0,
      centerX: 10,
      centerY: 20,
      image: {cut},
    }),
    node: () => new FakeEl('canvas'),
  };
  await siglusShowSelectionButtons(
    state,
    {templateNo: 0, items},
    () => {},
    () => {},
    false,
  );
  const layer = state.selectionLayer;
  const buttons = layer.querySelectorAll('button');
  assert.equal(buttons.length, 3);
  assert.deepEqual(
    buttons.map((b) => [b.dataset.siglusChoice, b.disabled]),
    [
      ['0', false],
      ['1', false],
      ['2', true],
    ],
  );
  assert.match(buttons[0].style.cssText, /left:390px;top:0px/);
  assert.match(buttons[1].style.cssText, /left:390px;top:40px/);
  assert.match(buttons[2].style.cssText, /left:690px;top:0px/);
  const label = buttons[0].children.find((c) => c.tagName === 'SPAN');
  assert.match(
    label.style.cssText,
    /left:18px;top:29px/,
    'label anchors at frame pivot + MOJI_POS',
  );
  assert.match(label.style.cssText, /transform:translate\(-50%,-100%\)/);
  const disabledCanvas = buttons[2].children.find((c) => c.tagName === 'CANVAS');
  assert.equal(disabledCanvas.style.translate, '-3px 4px', 'disabled cut dx/dy applied');
  assert.equal(disabledCanvas.style.opacity, String(90 / 255));
  assert.match(disabledCanvas.style.filter, /brightness\(1\.039\)/);
});
