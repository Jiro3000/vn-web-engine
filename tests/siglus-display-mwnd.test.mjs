import assert from 'node:assert/strict';
import test from 'node:test';
import * as displayModule from '../dist/engines/siglus/display.js';
import * as mwndModule from '../dist/engines/siglus/display-mwnd.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';

const {
  siglusAlignDomText,
  siglusApplyMessageFrame,
  siglusDrawNativeMessage,
  siglusEndMessageButtonPositionEvent,
  siglusMessageButtonCount,
  siglusMessageButtonPointerState,
  siglusMessageButtonPositionEventActive,
  siglusMessageButtonState,
  siglusMountFrameActions,
  siglusOffsetMessageButton,
  siglusOverflowSlideAllowed,
  siglusPaintMessageFilter,
  siglusPositionMessageButtons,
  siglusSetMessageButtonProperty,
  siglusSyncDomHangingIndent,
  siglusUpdateWaitIcon,
} = mwndModule;

/** Recording 2d context for fake canvases. */
function recordingContext(drawn) {
  return {
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    font: '',
    textAlign: '',
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText() {},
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

function bareState(overrides = {}) {
  return {
    config: new Map(),
    width: 800,
    height: 600,
    signal: undefined,
    message: {
      hidden: false,
      style: {},
      append() {},
    },
    portrait: {style: {}},
    controls: {
      hidden: false,
      style: {},
      replaceChildren() {},
    },
    text: {style: {textAlign: '', paddingInlineStart: '', textIndent: '', boxSizing: ''}},
    speaker: {style: {}},
    stage: {append() {}, getClientRects: () => []},
    nativeText: fakeCanvas(),
    frameIndex: 0,
    windowIndex: 0,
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
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 0},
    messageTextSize: 38,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameShadow: '#000',
      nameFuchi: '#000',
    },
    currentName: '',
    currentText: [],
    nativeTextTop: 0,
    ...overrides,
  };
}

test('display.ts re-exports every extracted MWND helper and keeps prototype delegates', () => {
  for (const name of [
    'siglusAlignDomText',
    'siglusApplyMessageFrame',
    'siglusDrawNativeMessage',
    'siglusEndMessageButtonPositionEvent',
    'siglusMessageButtonCount',
    'siglusMessageButtonPointerState',
    'siglusMessageButtonPositionEventActive',
    'siglusMessageButtonState',
    'siglusMountFrameActions',
    'siglusOffsetMessageButton',
    'siglusOverflowSlideAllowed',
    'siglusPaintMessageFilter',
    'siglusPositionMessageButtons',
    'siglusSetMessageButtonProperty',
    'siglusSyncDomHangingIndent',
    'siglusUpdateWaitIcon',
  ]) {
    assert.equal(displayModule[name], mwndModule[name], `${name} re-exported from display.ts`);
  }
  for (const name of [
    'messageButtonCount',
    'messageButtonPointerState',
    'offsetMessageButton',
    'messageButtonPositionEventActive',
    'endMessageButtonPositionEvent',
    'setMessageButtonProperty',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `prototype.${name} delegate`);
  }
});

test('halfwidth advance truncates fragSize/2 like native 0x5ee6c8..0x5ee6cb (signed div2 idiom)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 39,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 1,
      lineSpace: 0,
      rubySize: 13,
      rubySpace: 2,
    },
    // 'A','B' ASCII (<=0x7f) + halfwidth katakana U+FF71: advance = trunc(39/2)+1 = 20 each.
    // Fullwidth 'あ' advances the full 39+1 = 40.
    currentText: [{text: 'ABｱあ'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const xs = drawn.map(([, x]) => x);
  assert.deepEqual(
    xs,
    [0, 20, 40, 60],
    'halfwidth chars advance trunc(39/2)+spacing = 20, not 20.5',
  );
});

test('kinsoku keeps a prohibited char on the line and discards a wrapping space (0x5ee739)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 20,
    textMetrics: {
      x: 0,
      y: 0,
      width: 50,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'ああ。あ'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const pos = (ch, nth = 0) => drawn.filter(([t]) => t === ch)[nth];
  assert.deepEqual(pos('。'), ['。', 40, 0], 'prohibited 。 stays on line 1 past the width');
  assert.deepEqual(pos('あ', 2), ['あ', 0, 20], 'next char wraps to line 2');

  drawn.length = 0;
  state.textMetrics = {...state.textMetrics, width: 45};
  state.currentText = [{text: 'ああ あ'}];
  // Space advance is halfwidth (trunc(20/2)=10): 40+10 > 45 wraps and discards it.
  siglusDrawNativeMessage(state, canvas);
  assert.equal(
    drawn.some(([t]) => t === ' '),
    false,
    'wrapping space is discarded (0x5ee754)',
  );
  assert.deepEqual(
    drawn.filter(([t]) => t === 'あ').at(-1),
    ['あ', 0, 20],
    'text after discarded space starts line 2',
  );
});

test('native hanging indent indents continuation lines under the opening bracket (0x5ee9aa)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 26,
    textMetrics: {
      x: 250,
      y: 580,
      width: 725,
      rows: 3,
      spacing: -1,
      lineSpace: 10,
      rubySize: 9,
      rubySpace: 1,
    },
    currentText: [
      {text: '「ご予約ありがとうございます～。'},
      {text: '\n'},
      {text: 'では、注文書にお名前を」'},
      {text: '\n'},
      {text: '通常の行。'},
    ],
  });
  siglusDrawNativeMessage(state, canvas);
  const at = (ch) => drawn.find(([t]) => t === ch);
  assert.equal(at('「')[1], 250);
  assert.equal(at('ご')[1], 275, 'pitch = 26 + (-1) = 25');
  assert.equal(at('で')[1], 275, 'line 2 indents under ご after opening 「');
  assert.equal(at('通')[1], 250, 'line 3 resets after closing 」');
});

test('ruby wide-clamp compares the ABSOLUTE start against 0 (native cmovs 0x5ef73c)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 38,
    textMetrics: {
      x: 100,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'い', ruby: 'かきくけこ'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const ruby = drawn.filter(([t]) => 'かきくけこ'.includes(t));
  // centered = trunc(38/2)-trunc(50/2) = -6; absolute start = 100-6 = 94 >= 0, so
  // native keeps the centered offset instead of clamping to the base start.
  assert.deepEqual(
    ruby.map(([, x]) => x),
    [94, 104, 114, 124, 134],
    'centered ruby kept when absolute start >= 0',
  );

  drawn.length = 0;
  state.textMetrics = {...state.textMetrics, x: 0};
  siglusDrawNativeMessage(state, canvas);
  const clamped = drawn.filter(([t]) => 'かきくけこ'.includes(t));
  assert.deepEqual(
    clamped.map(([, x]) => x),
    [0, 10, 20, 30, 40],
    'absolute start < 0 clamps to base start',
  );
});

test('ruby end clamp right-aligns to the base end at bound+size (0x5ef74a..0x5ef756)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 60,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'あい', ruby: 'かきくけこさしすせそ'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const ruby = drawn.filter(([t]) => 'かきくけこさしすせそ'.includes(t));
  // base=76, rubyAdvance=100, centered=-12 -> absolute start <0 clamps offset 0;
  // end 100 >= width+size (60+38=98) -> right-align: offset = 76-100 = -24.
  assert.deepEqual(
    ruby.map(([, x]) => x),
    [-24, -14, -4, 6, 16, 26, 36, 46, 56, 66],
    'ruby right-aligns to base end when end >= bound+size',
  );
});

test('vertical ruby applies the same end clamp along Y (0x5ef483..0x5ef49c)', () => {
  const drawn = [];
  const canvas = fakeCanvas(drawn);
  const state = bareState({
    messageTextSize: 38,
    mwndLayout: {vertical: true, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 60,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
    currentText: [{text: 'あい', ruby: 'かきくけこさしすせそ'}],
  });
  siglusDrawNativeMessage(state, canvas);
  const ruby = drawn.filter(([t]) => 'かきくけこさしすせそ'.includes(t));
  assert.deepEqual(
    ruby.map(([, , y]) => y),
    [-24, -14, -4, 6, 16, 26, 36, 46, 56, 66],
    'vertical ruby bottom-aligns to base end when end >= bound+size',
  );
});

test('paintMessageFilter adds clamped RGB and applies config alpha (display delegates via prototype.call)', () => {
  const px = new Uint8ClampedArray([250, 10, 0, 200]);
  const context = {
    clearRect() {},
    drawImage() {},
    getImageData: () => ({width: 1, height: 1, data: px}),
    putImageData() {},
  };
  const canvas = {width: 1, height: 1, style: {}, getContext: () => context};
  const config = {filterConfigColor: true, filterConfigTr: true};
  siglusPaintMessageFilter(config, canvas, {image: {}}, [10, 20, 30, 128]);
  assert.deepEqual([...px], [255, 30, 30, 200], 'channel adds clamp at 255');
  assert.equal(canvas.style.opacity, String(128 / 255));

  // Plain-object .call() compatibility through the prototype delegate.
  const canvas2 = {width: 1, height: 1, style: {}, getContext: () => context};
  SiglusDisplay.prototype.paintMessageFilter.call({}, config, canvas2, {image: {}}, [0, 0, 0, 255]);
  assert.equal(canvas2.style.opacity, String(255 / 255));
});

test('message filters reuse RGB pixels across alpha changes and recover after context loss', () => {
  const canvas = Object.assign(new EventTarget(), {style: {}, width: 1, height: 1});
  const paints = [];
  let reads = 0;
  const context = {
    clearRect() {},
    drawImage(image) {
      paints.push(image);
    },
    getImageData() {
      reads++;
      return {data: new Uint8ClampedArray(4)};
    },
    putImageData() {},
  };
  canvas.getContext = () => context;
  const config = {filterConfigColor: true, filterConfigTr: true};
  const color = [32, 16, 0, 255];
  const paint = (image) => siglusPaintMessageFilter(config, canvas, {image}, color);
  paint('a');
  color[3] = 64;
  paint('a');
  assert.equal(canvas.style.opacity, String(64 / 255));
  assert.equal(reads, 1);
  color[0]++;
  paint('a');
  paint('b');
  canvas.dispatchEvent(new Event('contextrestored'));
  assert.equal(reads, 4);
  config.filterConfigColor = false;
  paint('b');
  assert.equal(reads, 4);
  assert.deepEqual(paints, ['a', 'a', 'b', 'b', 'b']);
});

test('updateWaitIcon selects PAGE_ICON_NO on page waits and clears its timer on hide (0x6a1210)', () => {
  const appended = [];
  const frame = {width: 10, height: 8, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
  const makeState = (config) =>
    bareState({
      frameIndex: 1,
      mwndLayout: {windowSize: [800, 600]},
      textMetrics: {
        x: 100,
        y: 50,
        width: 400,
        rows: 2,
        spacing: 0,
        lineSpace: 10,
        rubySize: 10,
        rubySpace: 2,
      },
      messageTextSize: 38,
      wakuAssets: new Map([[1, {config}]]),
      waitIcons: new Map([
        [3, {config: {speed: 10000, count: 1}, frames: [frame]}],
        [7, {config: {speed: 10000, count: 2}, frames: [frame, frame]}],
      ]),
      node: () => {
        const c = fakeCanvas();
        c.dataset = {};
        return c;
      },
    });
  const baseConfig = {
    filterConfigColor: true,
    filterConfigTr: false,
    facePos: [0, 0],
    facePosList: [],
    iconNo: 3,
    pageIconNo: 7,
    iconPosType: 0,
    iconPos: [0, 0, 0],
  };
  const state = makeState(baseConfig);
  state.message.append = (c) => appended.push(c);
  siglusUpdateWaitIcon(state, true, true);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].dataset.siglusWaitIcon, '7', 'page icon wins on page wait');
  // Type zero uses the configured top-left anchor.
  assert.equal(appended[0].style.left, '0px');
  assert.equal(appended[0].style.top, '0px');
  assert.ok(state.waitIconTimer !== undefined, 'multi-frame icon arms the cycle timer');

  siglusUpdateWaitIcon(state, false);
  assert.equal(state.waitIconElement, undefined, 'hide removes the icon element');
  assert.equal(state.waitIconTimer, undefined, 'hide clears the cycle timer');

  const state2 = makeState({...baseConfig, iconPosType: 0, iconPos: [1, 20, 10]});
  state2.message.append = (c) => appended.push(c);
  siglusUpdateWaitIcon(state2, true, false);
  const fixed = appended.at(-1);
  assert.equal(fixed.dataset.siglusWaitIcon, '3', 'non-page wait uses ICON_NO');
  // Anchor 1 (top-right): left = windowW - 20 + 0 - 0 = 780, top = 10.
  assert.equal(fixed.style.left, '780px');
  assert.equal(fixed.style.top, '10px');
  siglusUpdateWaitIcon(state2, false);
  const pen = makeState({...baseConfig, iconPosType: 1, iconPos: [3, 250, 75]});
  pen.textMode = 'native';
  pen.nativeWaitPen = {x: 456, y: 128};
  pen.message.append = (c) => appended.push(c);
  siglusUpdateWaitIcon(pen, true, false);
  assert.equal(appended.at(-1).style.left, '456px');
  assert.equal(appended.at(-1).style.top, '128px');
  siglusUpdateWaitIcon(pen, false);
  pen.mwndLayout.vertical = true;
  siglusUpdateWaitIcon(pen, true, false);
  assert.equal(appended.at(-1).style.left, '446px');
  siglusUpdateWaitIcon(pen, false);
});

test('repeating a message filter file preserves its layer until replacement or reset', async () => {
  const mounted = new Set();
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    windowIndex: 0,
    messageFilterOverrides: new Map(),
    files: new Map([
      ['g00/day.g00', {}],
      ['g00/night.g00', {}],
    ]),
    graphic: async (name) => ({image: name, x: 0, y: 0, centerX: 0, centerY: 0}),
    node: ({image}) => ({
      image,
      style: {},
      dataset: {},
      remove() {
        mounted.delete(this);
      },
    }),
    message: {prepend: (layer) => mounted.add(layer)},
    applyMessageFrame() {},
  });
  await display.setMessageFilterFile(0, 'day');
  const [day] = mounted;
  await display.setMessageFilterFile(0, 'day');
  assert.equal([...mounted][0], day);
  await display.setMessageFilterFile(0, 'night');
  assert.deepEqual(
    [...mounted].map((layer) => layer.image),
    ['night'],
  );
  await display.setMessageFilterFile(0, '');
  assert.equal(mounted.size, 0);
});

test('applyMessageFrame toggles layers and honours plain-receiver paint/mount seams', () => {
  const paints = [];
  const mounts = [];
  const filterLayer = {hidden: true};
  const wakuLayer = {hidden: true};
  const overrideLayer = {hidden: true};
  const state = bareState({
    windowIndex: 2,
    mwndLayout: {windowSize: [1000, 300]},
    wakuAssets: new Map([
      [
        4,
        {
          config: {filterConfigColor: true, filterConfigTr: false},
          filterLayer,
          filterFrame: {image: {}},
          wakuLayer,
        },
      ],
    ]),
    frameIndex: 0,
    messageFilterOverrides: new Map([[2, {file: 'f', layer: overrideLayer, frame: {image: {}}}]]),
    paintMessageFilter: (...args) => paints.push(args),
    mountFrameActions: (i) => mounts.push(i),
  });
  siglusApplyMessageFrame(state, 4);
  assert.equal(state.frameIndex, 4);
  assert.equal(overrideLayer.hidden, false, 'filter override layer shown');
  assert.equal(filterLayer.hidden, true, 'asset filter stays hidden behind override');
  assert.equal(wakuLayer.hidden, false);
  assert.equal(paints.length, 1, 'override painted through the seam');
  assert.deepEqual(mounts, [4], 'mount seam called with the new waku');
  assert.equal(state.portrait.style.left, '0px');
  assert.equal(state.portrait.style.width, '1000px');
});

test('mountFrameActions clears controls for negative/no-button waku and mounts existing entries', () => {
  const replaced = [];
  const state = bareState({
    config: new Map(),
    controls: {hidden: false, replaceChildren: (...kids) => replaced.push(kids)},
  });
  siglusMountFrameActions(state, -1);
  assert.equal(state.controls.hidden, true);
  assert.equal(state.activeFrameActions.length, 0);

  // Bare receiver without the prepare seam: config buttons but no loader.
  const state2 = bareState({config: new Map([['WAKU.003.BTN.001.TYPE', '"save"']])});
  state2.controls = {hidden: false, replaceChildren: (...kids) => replaced.push(kids)};
  siglusMountFrameActions(state2, 3);
  assert.deepEqual(
    state2.frameActionsByWaku.get(3),
    [],
    'no prepare seam marks the waku button-less',
  );
  assert.equal(state2.controls.hidden, true);

  const element = {style: {}, dataset: {}};
  const entry = {action: {id: 1}, decorative: false, element, pointerState: 'normal', refresh() {}};
  let positioned = 0;
  let pageControlsArgs;
  const state3 = bareState({
    frameActionsByWaku: new Map([[3, [entry]]]),
    activateFrameAction: () => {},
    frameActionStateResolver: () => 'enabled',
    waitIconRequested: true,
    positionMessageButtons: () => positioned++,
    pageControls: (...args) => {
      pageControlsArgs = args;
    },
  });
  state3.controls = {hidden: false, replaceChildren: (...kids) => replaced.push(kids)};
  siglusMountFrameActions(state3, 3);
  assert.equal(replaced.at(-1)[0], element, 'existing entry element mounted');
  assert.equal(positioned, 1, 'position seam honoured');
  assert.equal(pageControlsArgs.length, 3, 'pageControls seam receives activate/resolver/waitIcon');
});

test('message button state helpers: defaults, property writes, offsets, pointer states', () => {
  const element = {style: {}, dataset: {}, animate: () => ({cancel() {}})};
  const entry = {
    action: {id: 2, state: 0},
    decorative: false,
    element,
    button: {disabled: false},
    pointerState: 'normal',
    refresh() {},
  };
  const state = bareState({
    config: new Map([
      ['MWND.000.WAKU_NO', '5'],
      ['WAKU.005.BTN.001.TYPE', '"save"'],
      ['WAKU.005.BTN.002.TYPE', '"load"'],
    ]),
    windowIndex: 0,
    frameActionsByWaku: new Map([[5, [entry]]]),
    activeFrameActions: [entry],
  });
  assert.equal(siglusMessageButtonCount(state, 0), 1, 'loaded entries win over config count');
  state.frameActionsByWaku = new Map();
  assert.equal(siglusMessageButtonCount(state, 0), 2, 'config TYPE keys counted when unloaded');
  state.frameActionsByWaku = new Map([[5, [entry]]]);

  const btn = siglusMessageButtonState(state, 0, 2);
  assert.deepEqual(
    {
      visible: btn.visible,
      posX: btn.posX,
      posY: btn.posY,
      repX: btn.repX,
      repY: btn.repY,
      patno: btn.patno,
    },
    {visible: true, posX: 0, posY: 0, repX: 0, repY: 0, patno: 0},
  );
  assert.equal(siglusMessageButtonPointerState(state, 0, 2), 0);
  entry.pointerState = 'hit';
  assert.equal(siglusMessageButtonPointerState(state, 0, 2), 1);
  entry.pointerState = 'push';
  assert.equal(siglusMessageButtonPointerState(state, 0, 2), 2);
  entry.action.state = 1;
  assert.equal(
    siglusMessageButtonPointerState(state, 0, 2),
    3,
    'script-selected state wins over hit/push',
  );
  entry.action.state = 0;
  entry.button.disabled = true;
  assert.equal(siglusMessageButtonPointerState(state, 0, 2), 4);
  entry.button.disabled = false;
  siglusSetMessageButtonProperty(state, 0, 2, 0, 0);
  assert.equal(siglusMessageButtonPointerState(state, 0, 2), 0, 'invisible button reports 0');
  siglusSetMessageButtonProperty(state, 0, 2, 0, 1);
  assert.equal(
    siglusSetMessageButtonProperty(state, 0, 2, 1, 9),
    9,
    'patno write returns new value',
  );

  siglusOffsetMessageButton(state, 0, 2, 'x', 15);
  assert.equal(element.style.translate, '15px 0px');
  siglusOffsetMessageButton(state, 0, 2, 'y', 5, undefined, 'rep');
  assert.equal(element.style.translate, '15px 5px', 'rep offsets sum with pos offsets');

  btn.positionEventEnds = {x: performance.now() + 1000, y: performance.now() - 1};
  assert.equal(siglusMessageButtonPositionEventActive(state, 0, 2, 'x'), true);
  assert.equal(siglusMessageButtonPositionEventActive(state, 0, 2, 'y'), false);
  siglusSetMessageButtonProperty(state, 0, 2, 3, 7);
  assert.equal(btn.positionEventEnds.x, undefined, 'pos write clears the x position event');
  siglusEndMessageButtonPositionEvent(state, 0, 2, 'y');
  assert.equal(btn.positionEventEnds.y, undefined);
});

test('positionMessageButtons places entries by anchor and applies pos+rep translate', () => {
  const refreshed = [];
  const element = {style: {}, dataset: {}};
  const entry = {
    action: {id: 4},
    decorative: false,
    element,
    anchor: 3,
    posX: 30,
    posY: 40,
    frameOrigin: {x: 5, y: 6, centerX: 10, centerY: 12},
    pointerState: 'normal',
    refresh: () => refreshed.push(4),
  };
  const state = bareState({
    windowIndex: 0,
    width: 800,
    height: 600,
    mwndLayout: {windowPos: [100, 200], windowSize: [400, 300]},
    activeFrameActions: [entry],
    messageButtonStates: new Map([
      ['0.4', {visible: true, posX: 3, posY: 4, repX: 1, repY: 2, patno: 6}],
    ]),
  });
  siglusPositionMessageButtons(state);
  // Anchor 3 (bottom-right): anchor pt = (100+400-30, 200+300-40) = (470,460);
  // sprite offset adds pivot: left = 470+5-10, top = 460+6-12.
  assert.equal(element.style.left, '465px');
  assert.equal(element.style.top, '454px');
  assert.equal(element.style.translate, '4px 6px');
  assert.equal(element.dataset.patno, '6');
  assert.deepEqual(refreshed, [4]);
});

test('positionMessageButtons refreshes the active G00 cut before anchor math', () => {
  const element = {style: {}, dataset: {}};
  const order = [];
  const entry = {
    action: {id: 5},
    decorative: false,
    element,
    anchor: 0,
    posX: 282,
    posY: 127,
    frameOrigin: {x: 0, y: 0, centerX: 99, centerY: 99},
    pointerState: 'normal',
    refresh: () => {
      order.push('refresh');
      entry.frameOrigin = {x: 0, y: 0, centerX: 0, centerY: 0};
    },
  };
  const state = bareState({
    windowIndex: 0,
    mwndLayout: {windowPos: [0, 560], windowSize: [1280, 207]},
    activeFrameActions: [entry],
  });
  siglusPositionMessageButtons(state);
  assert.deepEqual(order, ['refresh']);
  assert.equal(
    element.style.left,
    '282px',
    'uses the refreshed cut pivot, not the stale primary pivot',
  );
  assert.equal(element.style.top, '687px');
});

test('overflow gate: margin<=0 always allows; horizontal/vertical margins against the pen (0x5e9ec0)', () => {
  const lines = [{cells: [{width: 10, size: 20}], width: 10}];
  const state = bareState({
    mwndLayout: {overflowCheckSize: 200, vertical: false},
    messageTextSize: 20,
    textMetrics: {
      x: 0,
      y: 0,
      width: 760,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  assert.equal(
    siglusOverflowSlideAllowed(state, lines),
    false,
    'margin 200 swallows whole text height',
  );
  state.mwndLayout = {overflowCheckSize: 0, vertical: false};
  assert.equal(
    siglusOverflowSlideAllowed(state, lines),
    true,
    'margin<=0 skips the gate at callers',
  );
  state.mwndLayout = {overflowCheckSize: 10, vertical: false};
  state.textMetrics = {...state.textMetrics, rows: 2};
  assert.equal(siglusOverflowSlideAllowed(state, lines), true, 'penY 0+20 < bottom 40-10');

  state.mwndLayout = {overflowCheckSize: 50, vertical: true};
  // vertical: edi = 20*(2-1-0) - 20 (page-advance adj) = 0; 0 > 50 - 40 = 10 is false.
  assert.equal(
    siglusOverflowSlideAllowed(state, lines),
    false,
    'vertical margin blocks past the right copy',
  );
  state.mwndLayout = {overflowCheckSize: 10, vertical: true};
  assert.equal(siglusOverflowSlideAllowed(state, lines), true, 'vertical: 0 > 10-40');
});

test('syncDomHangingIndent mirrors the native bracket-depth scan for DOM mode', () => {
  const state = bareState({
    messageTextSize: 26,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: -1,
      lineSpace: 10,
      rubySize: 9,
      rubySpace: 1,
    },
    currentText: [{text: '「ご予約ありがとうございます～。\nでは、注文書にお名前を」'}],
  });
  siglusSyncDomHangingIndent(state);
  assert.equal(state.text.style.paddingInlineStart, '25px');
  assert.equal(state.text.style.textIndent, '-25px');

  state.text.style.textAlign = 'center';
  siglusSyncDomHangingIndent(state);
  assert.equal(
    state.text.style.paddingInlineStart,
    '',
    'centered text uses native centering instead',
  );

  state.text.style.textAlign = '';
  state.currentText = [{text: '通常の行。'}];
  siglusSyncDomHangingIndent(state);
  assert.equal(state.text.style.paddingInlineStart, '', 'non-bracket lead clears the indent');
});

test('alignDomText guards native mode and zero size without touching the DOM', () => {
  const state = bareState({textMode: 'native', messageTextSize: 38});
  state.text.style.fontSize = '38px';
  siglusAlignDomText(state);
  assert.equal(state.text.style.top, undefined, 'native mode leaves DOM text alone');
  const dom = bareState({textMode: 'dom', messageTextSize: 0});
  dom.text.style.fontSize = '38px';
  siglusAlignDomText(dom);
  assert.equal(dom.text.style.top, undefined, 'zero message size skips alignment');
});

test('prototype delegates honour plain-object receivers (selectMessageWindow stubs win)', () => {
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: new Map([
      ['MWND.000.WINDOW_SIZE', '1920,310'],
      ['MWND.000.NAME_MESSAGE_POS', '375,-36'],
      ['MWND.000.MESSAGE_POS', '375,30'],
      ['MWND.000.MESSAGE_MARGIN', '0,0,0,0'],
    ]),
    message: {style: {}, hidden: false},
    text: {style: {}, dataset: {}},
    speaker: {style: {}, dataset: {}},
    nameplate: bareState().controls,
    wakuAssets: new Map(),
    nativeText: {...fakeCanvas(), style: {}},
    currentName: '',
    currentText: [{text: '文'}],
    messageTextSize: 39,
    messageShadow: 0,
    applyMessageFrame() {},
    positionMessageButtons() {},
    setTextSize() {},
    updateSlide: () => 0,
  });
  display.nativeText.style = {};
  display.selectMessageWindow(0);
  // drawNativeMessage through the prototype delegate with an own updateSlide stub.
  const drawn = [];
  const context = recordingContext(drawn);
  const canvas = {width: 800, height: 400, getContext: () => context};
  SiglusDisplay.prototype.drawNativeMessage.call(display, canvas);
  assert.deepEqual(
    drawn.map(([t]) => t),
    ['文'],
    'extracted draw runs on the plain receiver',
  );
});

test('wait icon follows the final scaled DOM line and expands after a transparent first cut', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const fragment = {text: 'AB'};
  const boxes = [
    {right: 170, bottom: 94, width: 100, height: 19},
    {right: 108, bottom: 122, width: 38, height: 19},
  ];
  const node = {
    isConnected: true,
    ownerDocument: {createRange: () => ({selectNode() {}, getClientRects: () => boxes})},
  };
  const canvas = fakeCanvas();
  canvas.width = canvas.height = 1;
  const frame = {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
  const state = bareState({
    frameIndex: 0,
    currentText: [fragment],
    fragmentDomNodes: new WeakMap([[fragment, node]]),
    messageTextSize: 38,
    message: {
      hidden: false,
      offsetWidth: 800,
      offsetHeight: 400,
      getBoundingClientRect: () => ({width: 400, height: 200, left: 20, top: 30}),
      append() {},
    },
    wakuAssets: new Map([[0, {config: {iconPosType: 1, iconPos: [3, 250, 75], pageIconNo: 0}}]]),
    waitIcons: new Map([
      [0, {config: {speed: 40}, frames: [frame, {...frame, width: 81, height: 41}]}],
    ]),
    node: () => canvas,
  });
  siglusUpdateWaitIcon(state, true);
  assert.deepEqual([canvas.style.left, canvas.style.top], ['176px', '146px']);
  t.mock.timers.tick(40);
  assert.deepEqual([canvas.width, canvas.height], [81, 41]);
  t.mock.timers.tick(40);
  assert.deepEqual([canvas.width, canvas.height], [1, 1]);
  siglusUpdateWaitIcon(state, false);
});

test('applyMessageFrame renders native WAKU.nnn.FILTER_COLOR solid rectangle when no FILTER_FILE exists (0x5f343e)', () => {
  const prepended = [];
  const makeEl = () => ({style: {}, dataset: {}, hidden: false});
  const state = bareState({
    windowIndex: 0,
    mwndLayout: {windowSize: [1280, 200]},
    lastFilterColor: [10, 20, 30, 128],
    message: {
      style: {},
      hidden: false,
      ownerDocument: {createElement: () => makeEl()},
      prepend: (el) => prepended.push(el),
    },
    wakuAssets: new Map([
      [
        0,
        {
          config: {
            filterColor: [40, 50, 60, 200],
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
            filterColor: [0, 0, 0, 0],
            filterMargin: [0, 0, 0, 0],
            filterConfigColor: false,
            filterConfigTr: false,
          },
        },
      ],
    ]),
    mountFrameActions() {},
  });

  siglusApplyMessageFrame(state, 0);
  assert.equal(prepended.length, 1, 'creates one solid filter layer');
  const solid = prepended[0];
  assert.equal(solid.hidden, false);
  assert.equal(solid.style.left, '10px');
  assert.equal(solid.style.top, '20px');
  assert.equal(solid.style.width, '1240px');
  assert.equal(solid.style.height, '140px');
  assert.equal(solid.style.backgroundColor, `rgba(50, 70, 90, ${200 / 255})`);
  assert.equal(solid.style.opacity, String(128 / 255));

  // Transparent WAKU.nnn.FILTER_COLOR (alpha=0) hides the solid layer cleanly.
  siglusApplyMessageFrame(state, 1);
  assert.equal(solid.hidden, true);

  // Disabling the frame layer with index = -1 hides any WAKU.000 solid filter.
  siglusApplyMessageFrame(state, 0);
  assert.equal(solid.hidden, false);
  siglusApplyMessageFrame(state, -1);
  assert.equal(solid.hidden, true);
});

test('scripted WAKU swaps change active controls and nameplate without restarting the text layout', () => {
  const calls = [];
  const state = bareState({
    windowIndex: 0,
    frameIndex: 0,
    mwndLayout: {wakuNo: 0, nameWakuNo: 1},
    frameActionsByWaku: new Map([[2, [{action: {id: 1}, pointerState: 'hit'}]]]),
    applyMessageFrame(index) {
      this.frameIndex = index;
      calls.push(['base', index]);
    },
    mountNameplate: (index) => calls.push(['name', index]),
    updateSpeakerVisibility: () => calls.push('update'),
  });
  const select = SiglusDisplay.prototype.setMessageWakus.bind(state);
  select(1, 3, 13);
  select(0, 0, 11);
  select(0, 0, 11);
  select(0, 2, 13);
  assert.deepEqual(calls, [['name', 11], 'update', ['base', 2], ['name', 13], 'update']);
  assert.equal(siglusMessageButtonCount(state, 0), 1);
  assert.equal(siglusMessageButtonPointerState(state, 0, 1), 1);
});

test('finishing a close cannot cancel a later opening animation', () => {
  let closed = 0;
  const state = {closeMessage: () => closed++, messageVisibilityAnimation: {}};
  const finish = SiglusDisplay.prototype.finishMessageClose.bind(state);
  state.messageOpening = Promise.resolve();
  finish();
  assert.equal(closed, 0);
  state.messageOpening = undefined;
  finish();
  assert.equal(closed, 1);
});
