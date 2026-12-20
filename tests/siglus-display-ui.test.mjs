import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusClearEditBoxInputs,
  siglusClearEdits,
  siglusClearSelectionButtons,
  siglusEditBox,
  siglusEditBoxStyle,
  siglusFinishSelectionButtons,
  siglusHistoryLayout,
  siglusHistorySliderTop,
  siglusHistorySliderTrack,
  siglusHistoryTextShadow,
  siglusPageControls,
  siglusSelectionDecideOffset,
  siglusSelectionHitAt,
  siglusSelectionHitAtPointer,
  siglusSelectionInputReady,
  siglusSelectionTextShadow,
  siglusShowHistory,
  siglusShowSelectionButtons,
} from '../dist/engines/siglus/display-ui.js';
import {
  SiglusDisplay,
  siglusEditBox as displayEditBox,
  siglusFinishSelectionButtons as displayFinishSelectionButtons,
  siglusPageControls as displayPageControls,
  siglusShowHistory as displayShowHistory,
  siglusShowSelectionButtons as displayShowSelectionButtons,
} from '../dist/engines/siglus/display.js';
import {readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {layoutSiglusHistoryLines} from '../dist/engines/siglus/text-layout.js';

class FakeAnimation {
  constructor() {
    this.playState = 'running';
    this.currentTime = 0;
    this.finished = Promise.resolve();
    this.cancelled = false;
  }
  cancel() {
    this.cancelled = true;
    this.playState = 'idle';
  }
}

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
    this.removed = false;
    this.focusCalls = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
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
    this.focusCalls++;
  }
  setAttribute() {}
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  animate(keyframes, options) {
    const animation = new FakeAnimation();
    this.animations.push({keyframes, options, animation});
    return animation;
  }
  querySelectorAll(selector) {
    return selector === 'button' ? this.children.filter((c) => c.tagName === 'BUTTON') : [];
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  scrollIntoView() {}
  scrollBy() {}
  getContext() {
    return {clearRect() {}, drawImage() {}};
  }
}

function installDocument(t) {
  const previous = globalThis.document;
  globalThis.document = {createElement: (tag) => new FakeEl(tag)};
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
}

function selbtnTemplate(overrides = {}) {
  return readSelbtnTemplate(
    new Map(
      Object.entries({
        'SELBTN.000.OPEN_ANIME': '1, 500',
        'SELBTN.000.CLOSE_ANIME': '1, 500',
        'SELBTN.000.DECIDE_ANIME': '1, 500',
        ...overrides,
      }),
    ),
    0,
  );
}

function makeFinishState({decide, close, chosenOffsets}) {
  const layer = new FakeEl('div');
  const buttons = chosenOffsets.map(([left, top], index) => {
    const button = new FakeEl('button');
    button.dataset.siglusChoice = String(index);
    button.offsetLeft = left;
    button.offsetTop = top;
    layer.append(button);
    return button;
  });
  let stageFocus = 0;
  const state = {
    selectionLayer: layer,
    selectionTemplate: selbtnTemplate({
      'SELBTN.000.DECIDE_ANIME': decide,
      'SELBTN.000.CLOSE_ANIME': close,
    }),
    signal: new AbortController().signal,
    stage: {
      focus() {
        stageFocus++;
      },
    },
  };
  return {state, layer, buttons, stageFocus: () => stageFocus};
}

test('display-ui: EditBox style and selection/history text-shadow pure helpers', () => {
  // Native create leaf 0x5cab20 (style 0x40000080 at 0x5cabd1):
  // WS_CHILD|ES_AUTOHSCROLL child EDIT on the light COLOR_WINDOW face.
  assert.equal(
    siglusEditBoxStyle(500, 200, 180, 36, 24),
    'position:absolute;left:500px;top:200px;width:180px;height:36px;font-size:24px;box-sizing:border-box;pointer-events:auto;background:#fff;color:#000;border:1px solid #7f9db9;padding:0 2px;color-scheme:light',
  );
  assert.equal(
    siglusSelectionTextShadow('black', 'white'),
    '1px 0 0 white, -1px 0 0 white, 0 1px 0 white, 0 -1px 0 white, 1px 2px 3px black',
  );
  assert.equal(siglusSelectionTextShadow(undefined, undefined), '');
  assert.equal(siglusSelectionTextShadow('black', undefined), '1px 2px 3px black');
  assert.equal(
    siglusHistoryTextShadow('red', 'blue'),
    '1px 0 0 red,-1px 0 0 red,0 1px 0 red,0 -1px 0 red,1px 1px 0 red,-1px 1px 0 red,1px -1px 0 red,-1px -1px 0 red,2px 2px 0 blue',
  );
  assert.equal(siglusHistoryTextShadow('red'), siglusHistoryTextShadow('red', undefined));
  assert.ok(!siglusHistoryTextShadow('red').endsWith(','));
});

test('display-ui: selbtn confirm hit-test uses pointer geometry, last match, and hovered fallback', () => {
  const state = {
    selectionHitRects: [
      {index: 0, left: 399, top: 280, width: 482, height: 55},
      {index: 1, left: 399, top: 345, width: 482, height: 55},
    ],
    pointer: [640, 360],
  };
  // Enter at the order-form pointer decides the second item (0x5b4e60 scan).
  assert.equal(siglusSelectionHitAt(state, 640, 360), 1);
  assert.equal(siglusSelectionHitAtPointer(state), 1);
  assert.equal(siglusSelectionHitAt(state, 640, 700), undefined);
  // Overlapping rects: last matching item wins like the native decide scan.
  state.selectionHitRects.push({index: 2, left: 400, top: 350, width: 10, height: 10});
  assert.equal(siglusSelectionHitAt(state, 405, 355), 2);
  // Without a live pointer position, pointerenter hover is the fallback.
  state.pointer = [-1, -1];
  state.selectionHoveredIndex = 1;
  assert.equal(siglusSelectionHitAtPointer(state), 1);
});

test('display-ui: decide type 2 convergence offset matches draw 0x5c1243 ease-out math', () => {
  // offset = trunc(dx * (1 - ((dur-t)/dur)^2)), t clamped to [0, dur].
  assert.deepEqual([...siglusSelectionDecideOffset(100, -50, 0, 100)], [0, 0]);
  assert.deepEqual([...siglusSelectionDecideOffset(100, -50, 50, 100)], [75, -37]);
  assert.deepEqual([...siglusSelectionDecideOffset(100, -50, 100, 100)], [100, -50]);
  assert.deepEqual([...siglusSelectionDecideOffset(100, -50, 999, 100)], [100, -50], 'clamped');
  assert.deepEqual(
    [...siglusSelectionDecideOffset(-10, 10, 50, 100)],
    [-7, 7],
    'trunc toward zero',
  );
  assert.deepEqual(
    [...siglusSelectionDecideOffset(30, 40, 10, 0)],
    [30, 40],
    'zero duration raw offset (0x5c119b)',
  );
});

test('display-ui: history layout presets (0x6979b1) and MSGBK color presets (0x697a47)', () => {
  const layout = siglusHistoryLayout(new Map(), () => undefined);
  assert.equal(layout.backdrop, undefined);
  assert.deepEqual(layout.windowPos, [10, 10]);
  assert.deepEqual(layout.windowSize, [780, 580]);
  assert.deepEqual(layout.dispMargin, [20, 20, 20, 20]);
  assert.equal(layout.columns, 20);
  assert.equal(layout.rows, 15);
  assert.equal(layout.fontSize, 24);
  assert.equal(layout.textLeft, 30);
  assert.equal(layout.letterSpace, -1);
  assert.equal(layout.lineSpace, 10);
  assert.equal(layout.scrollHeight, 540, '580 - 20 - 20');
  assert.equal(layout.scrollWidth, 490, 'min(780-40, 30 + 20*(24-1))');
  assert.equal(layout.textColor, 'white');
  assert.equal(layout.activeTextColor, 'white', 'falls back to the normal text color');
  assert.equal(layout.fuchiColor, 'black');
  assert.equal(layout.shadowColor, undefined);
  assert.equal(layout.msgClickAction, 0);
  assert.equal(layout.msgBackInsertNl, true);

  const colored = siglusHistoryLayout(
    new Map([
      ['MWND.MOJI_COLOR', '3'],
      ['MSGBK.MOJI_SIZE', '28 ; custom'],
      ['MSGBK.WINDOW_POS', '0, 0'],
    ]),
    (index) => `c${index}`,
  );
  assert.equal(
    colored.textColor,
    'c3',
    'absent MSGBK.MOJI_COLOR inherits the global MWND palette index',
  );
  assert.equal(colored.activeTextColor, 'c7', 'ACTIVE_MOJI_COLOR preset default 7');
  assert.equal(colored.fuchiColor, 'c0', 'MSGBK.MOJI_FUCHI_COLOR preset 0 (0x697a5b)');
  assert.equal(colored.fontSize, 28, '%d prefix grammar');
  assert.equal(colored.scrollWidth, 30 + 20 * (28 - 1));

  // Rikka/CrossOver: MSGBK has no color keys, MWND palette is white fill
  // (0), black fuchi (1), black shadow (1); active outline/shadow inherit.
  const rikka = siglusHistoryLayout(
    new Map([
      ['MWND.MOJI_COLOR', '0'],
      ['MWND.FUCHI_COLOR', '1'],
      ['MWND.SHADOW_COLOR', '1'],
    ]),
    (index) => (index === 0 ? 'white' : index === 1 ? 'black' : undefined),
  );
  assert.equal(rikka.textColor, 'white', 'MWND.MOJI_COLOR=0 white fill');
  assert.equal(rikka.fuchiColor, 'black', 'MWND.FUCHI_COLOR=1 black outline');
  assert.equal(rikka.shadowColor, 'black', 'MWND.SHADOW_COLOR=1 black shadow');
  assert.equal(rikka.activeTextColor, 'white', 'ACTIVE_MOJI_COLOR=7 missing -> fill');
  assert.equal(rikka.activeFuchiColor, 'black', 'absent active fuchi inherits normal fuchi');
  assert.equal(rikka.activeShadowColor, 'black', 'absent active shadow inherits normal shadow');
  assert.match(rikka.normalShadow, /1px 0 0 black/);
  assert.match(rikka.normalShadow, /2px 2px 0 black/);
});

test('display-ui: MSGBK DISP_MARGIN is C_rect(left,top,right,bottom) (0x531c80) and backlog lines hang under open quotes', () => {
  const layout = siglusHistoryLayout(
    new Map([
      ['MSGBK.WINDOW_POS', '000, 000'],
      ['MSGBK.WINDOW_SIZE', '1280, 720'],
      ['MSGBK.DISP_MARGIN', '000, 40, 160, 40'],
      ['MSGBK.MOJI_CNT', '29, 18'],
      ['MSGBK.MOJI_SIZE', '26'],
      ['MSGBK.MOJI_SPACE', '0, 10'],
      ['MSGBK.MESSAGE_POS', '240'],
    ]),
    () => undefined,
  );
  assert.equal(layout.scrollHeight, 640, '720 - top 40 - bottom 40');
  assert.equal(layout.scrollWidth, 994, '240 + 29 * 26 column width');

  // Pre-1.1.141 degenerate identical MSGBK color triple (1/1/1) falls back to MWND palette.
  const palette = new Map([
    [0, 'rgb(255, 255, 255)'],
    [1, 'rgb(0, 0, 0)'],
    [22, 'rgb(30, 40, 50)'],
  ]);
  const hoshiori = siglusHistoryLayout(
    new Map([
      ['MWND.MOJI_COLOR', '0'],
      ['MWND.FUCHI_COLOR', '1'],
      ['MWND.SHADOW_COLOR', '1'],
      ['MSGBK.MOJI_COLOR', '1'],
      ['MSGBK.MOJI_FUCHI_COLOR', '1'],
      ['MSGBK.MOJI_SHADOW_COLOR', '1'],
    ]),
    (i) => palette.get(i),
  );
  assert.equal(hoshiori.textColor, 'rgb(255, 255, 255)', 'falls back to MWND.MOJI_COLOR');
  assert.equal(hoshiori.fuchiColor, 'rgb(0, 0, 0)');
  const anemoi = siglusHistoryLayout(
    new Map([
      ['MWND.MOJI_COLOR', '0'],
      ['MWND.FUCHI_COLOR', '1'],
      ['MSGBK.MOJI_COLOR', '0'],
      ['MSGBK.MOJI_FUCHI_COLOR', '22'],
      ['MSGBK.MOJI_SHADOW_COLOR', '22'],
    ]),
    (i) => palette.get(i),
  );
  assert.equal(anemoi.fuchiColor, 'rgb(30, 40, 50)', 'distinct MSGBK palette is preserved');

  const lines = layoutSiglusHistoryLines(
    [
      {text: '「ご予約ありがとうございます～。'},
      {text: '\n'},
      {text: 'では、こちらの注文書にお名前をご記入いただけますか？」'},
      {text: '\n'},
      {text: '通常の行。'},
    ],
    754,
    26,
    0,
  );
  assert.deepEqual(
    lines.map((line) => line.indent),
    [0, 26, 0],
    'continuation line indents under ご and resets after the closing 」',
  );
  assert.equal(
    lines[1].pieces
      .map((piece) => piece.text)
      .join('')
      .startsWith('では、'),
    true,
  );

  const wrapped = layoutSiglusHistoryLines(
    [{text: '「あいうえおかきくけこさしすせそ'}],
    26 * 5,
    26,
    0,
  );
  assert.ok(wrapped.length > 1, 'long quoted line wraps');
  assert.equal(wrapped[0].indent, 0);
  assert.equal(wrapped[1].indent, 26, 'wrapped continuation hangs under the opening 「');
});

test('display-ui: showHistory applies asymmetric DISP_MARGIN and per-line hanging indent', async (t) => {
  const created = [];
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      const el = new FakeEl(tag);
      created.push(el);
      return el;
    },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const appended = [];
  const state = {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg_hist"'],
      ['MSGBK.WINDOW_POS', '000, 000'],
      ['MSGBK.WINDOW_SIZE', '1280, 720'],
      ['MSGBK.DISP_MARGIN', '000, 40, 160, 40'],
      ['MSGBK.MOJI_CNT', '29, 18'],
      ['MSGBK.MOJI_SIZE', '26'],
      ['MSGBK.MOJI_SPACE', '0, 10'],
      ['MSGBK.MESSAGE_POS', '240'],
      ['MSGBK_ITEM.LOAD_BTN.FILE', '"btn_load"'],
      ['MSGBK_ITEM.LOAD_BTN.POS', '-170, 0'],
    ]),
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/btn_load.g00', {}],
    ]),
    width: 1280,
    height: 720,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput: () => {},
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    node: () => new FakeEl('canvas'),
    graphic: async () => ({
      image: {},
      width: 1280,
      height: 720,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  };
  const promise = siglusShowHistory(
    state,
    [
      {
        name: 'ケーキ屋店員',
        text: [
          {text: '「ご予約ありがとうございます～。'},
          {text: '\n'},
          {text: 'では、こちらの注文書にお名前をご記入いただけますか？」'},
        ],
        voices: [],
      },
      {
        name: '',
        text: [{text: '店員さんから、ペンと紙を手渡される。'}],
        voices: [],
      },
    ],
    () => {},
    () => true,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  const clip = created.find((el) => el.dataset.siglusHistoryClip !== undefined);
  assert.match(
    clip.style.cssText,
    /left:0px;top:40px;width:994px;height:640px/,
    'clip = WINDOW_POS(0,0)+DISP_MARGIN left/top/right/bottom (0,40,160,40)',
  );
  const entryNodes = created.filter((el) => el.dataset.siglusHistoryEntry !== undefined);
  assert.equal(entryNodes.length, 2);
  // Speaker-named row anchors LOAD_BTN before the speaker div so it aligns with line 1 (0x5e4df7).
  assert.equal(entryNodes[0].children[0].dataset.siglusHistoryButtons, '');
  assert.equal(entryNodes[0].children[1].dataset.siglusHistorySpeaker, '');
  assert.equal(entryNodes[0].children[2].dataset.siglusHistoryText, '');
  assert.equal(entryNodes[0].children[0].children[0].tagName, 'BUTTON');
  assert.match(entryNodes[0].children[0].children[0].style.cssText, /left:-170px;top:0px/);
  assert.match(
    entryNodes[0].style.cssText,
    /padding-top:5px;margin-bottom:16px/,
    'native 0x5e4df7: without separator, inter-entry extra gap = MOJI_SIZE(26) - lineSpace(10) = 16px',
  );
  assert.doesNotMatch(entryNodes[1].style.cssText, /margin-bottom/);
  const lineNodes = created.filter((el) => el.dataset.siglusHistoryLine !== undefined);
  assert.equal(lineNodes.length, 3);
  assert.match(
    lineNodes[1].style.cssText,
    /margin-left:26px/,
    'continuation line indents by one char',
  );
  assert.equal(lineNodes[1].children.join('').startsWith('では、'), true);
  assert.doesNotMatch(lineNodes[0].style.cssText, /margin-left/);
  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined);
});

test('display-ui: history slider track/top clamp inside [from, to]', () => {
  const {trackHeight, travel} = siglusHistorySliderTrack(52, 88, 629);
  assert.equal(trackHeight, 541);
  assert.equal(travel, 489);
  assert.equal(siglusHistorySliderTop(0, -50, travel), 489, 'single-page rests at bottom');
  assert.equal(siglusHistorySliderTop(50, 100, travel), 244.5);
  assert.deepEqual(siglusHistorySliderTrack(600, 88, 629), {trackHeight: 600, travel: 0});
});

test('display-ui: EditBox lifecycle incl. EM_SETSEL caret, destroy keeps result, unconditional focus', (t) => {
  installDocument(t);
  const editLayer = new FakeEl('div');
  const stage = new FakeEl('div');
  const state = {
    edits: new Map(),
    editLayer,
    stage,
    message: {style: {fontFamily: 'Yu Gothic'}},
  };
  const n = (i) => [500, 200, 180, 36, 24][i];
  assert.equal(
    siglusEditBox(state, 0, 0, n, () => ''),
    0,
  );
  const entry = state.edits.get(0);
  assert.equal(editLayer.children.length, 1);
  assert.equal(entry.input.style.fontFamily, 'Yu Gothic');
  assert.match(
    entry.input.style.cssText,
    /^position:absolute;left:500px;top:200px;width:180px;height:36px;font-size:24px/,
  );
  assert.deepEqual(
    entry.input.listeners.get('keydown') === undefined,
    false,
    'keydown handler registered',
  );

  // Cmd 2: native EM_SETSEL (0xb1 at 0x553763) puts the caret at the end.
  const selections = [];
  entry.input.setSelectionRange = (a, b) => selections.push([a, b]);
  assert.equal(
    siglusEditBox(state, 0, 2, n, () => 'UMA'),
    0,
  );
  assert.equal(entry.input.value, 'UMA');
  assert.deepEqual(selections, [[3, 3]]);
  assert.equal(
    siglusEditBox(state, 0, 3, n, () => ''),
    'UMA',
  );

  // Enter/Escape results, clear (cmd 7), and clearEditBoxInputs (97.1).
  entry.result = 'Enter';
  assert.equal(
    siglusEditBox(state, 0, 4, n, () => ''),
    1,
  );
  assert.equal(
    siglusEditBox(state, 0, 5, n, () => ''),
    0,
  );
  siglusClearEditBoxInputs(state);
  assert.equal(
    siglusEditBox(state, 0, 4, n, () => ''),
    0,
  );
  entry.result = 'Escape';
  assert.equal(
    siglusEditBox(state, 0, 5, n, () => ''),
    1,
  );

  // Destroy keeps the stale result (leaf 0x5cacf0 never writes +0x14c)
  // but the text is gone; cmd 7 then resets the result.
  assert.equal(
    siglusEditBox(state, 0, 1, n, () => ''),
    0,
  );
  assert.equal(entry.destroyed, true);
  assert.equal(entry.input.removed, true);
  assert.equal(
    siglusEditBox(state, 0, 3, n, () => ''),
    '',
  );
  assert.equal(
    siglusEditBox(state, 0, 5, n, () => ''),
    1,
    'stale Escape survives destroy',
  );
  assert.equal(
    siglusEditBox(state, 0, 7, n, () => ''),
    0,
  );
  assert.equal(
    siglusEditBox(state, 0, 5, n, () => ''),
    0,
  );

  // Cmd 6 calls SetFocus unconditionally (0x55379d), even when destroyed.
  const focusBefore = entry.input.focusCalls;
  assert.equal(
    siglusEditBox(state, 0, 6, n, () => ''),
    0,
  );
  assert.equal(entry.input.focusCalls, focusBefore + 1);

  // Missing-id safe defaults (dispatch 0x553680 falls through).
  assert.equal(
    siglusEditBox(state, 99, 3, n, () => ''),
    '',
  );
  assert.equal(
    siglusEditBox(state, 99, 2, n, () => ''),
    0,
  );
  assert.equal(
    siglusEditBox(state, 99, 6, n, () => ''),
    0,
  );
  assert.equal(
    siglusEditBox(state, 99, 0 + 42, n, () => ''),
    undefined,
  );

  siglusClearEdits(state);
  assert.equal(state.edits.size, 0);
  assert.equal(editLayer.children.length, 0);
});

test('display-ui: finishSelectionButtons decide type 1 fades non-chosen over full duration, chosen stays', async (t) => {
  installDocument(t);
  const {state, layer, buttons, stageFocus} = makeFinishState({
    decide: '1, 100',
    close: '1, 0',
    chosenOffsets: [
      [0, 0],
      [200, 0],
      [400, 0],
    ],
  });
  await siglusFinishSelectionButtons(state, 1, true);
  // Native draw 0x5c10f9..0x5c1149: non-chosen alpha 255->0 linear over
  // the full decide duration (no 0.6x shrink); chosen skips at 0x5c10eb.
  for (const index of [0, 2]) {
    assert.equal(buttons[index].disabled, true);
    assert.equal(buttons[index].animations.length, 1);
    assert.deepEqual(buttons[index].animations[0].keyframes, [{opacity: 1}, {opacity: 0}]);
    assert.equal(buttons[index].animations[0].options.duration, 100);
    assert.equal(buttons[index].animations[0].options.easing, 'linear');
  }
  assert.equal(buttons[1].animations.length, 0, 'chosen button is not animated by decide');
  assert.equal(layer.removed, true, 'layer cleared after finish (close time 0)');
  assert.equal(state.selectionLayer, undefined);
  assert.equal(stageFocus(), 1);
});

test('display-ui: finishSelectionButtons decide type 2 converges non-chosen onto the chosen button', async (t) => {
  installDocument(t);
  const {state, buttons} = makeFinishState({
    decide: '2, 100',
    close: '1, 0',
    chosenOffsets: [
      [200, 10],
      [0, 30],
    ],
  });
  await siglusFinishSelectionButtons(state, 0, true);
  assert.equal(buttons[0].animations.length, 0, 'chosen stays put (no brightness pulse)');
  assert.equal(buttons[1].animations.length, 1);
  const {keyframes, options} = buttons[1].animations[0];
  assert.equal(options.duration, 100);
  assert.equal(keyframes[0].transform, 'translate(0px, 0px)');
  assert.equal(keyframes.at(-1).transform, 'translate(200px, -20px)');
  const mid = keyframes.find((k) => k.offset === 0.5);
  // dx*(1-((100-50)/100)^2) = 200*0.75 = 150; dy = -20*0.75 = -15.
  assert.equal(mid.transform, 'translate(150px, -15px)');
  assert.equal(mid.opacity, 128 / 255, 'linear alpha 255-trunc(50*255/100)');
});

test('display-ui: finishSelectionButtons close stage after decide and on cancel', async (t) => {
  installDocument(t);
  // After a decide, the close leaf 0x5c2160 forces a type-1 fade over
  // the close time (0x5c21a5) — including the chosen button.
  const decided = makeFinishState({
    decide: '1, 100',
    close: '1, 50',
    chosenOffsets: [[0, 0]],
  });
  await siglusFinishSelectionButtons(decided.state, 0, true);
  assert.equal(decided.layer.animations.length, 1);
  assert.deepEqual(decided.layer.animations[0].keyframes, [{opacity: 1}, {opacity: 0}]);
  assert.equal(decided.layer.animations[0].options.duration, 50);
  assert.equal(decided.layer.animations[0].options.easing, 'linear');

  // Cancel (chosen -1): no decide stage, close fade only — the old
  // invented 10px type-6 slide is gone (leaf forces type 1, 0x5c21af).
  const cancelled = makeFinishState({
    decide: '2, 100',
    close: '6, 80',
    chosenOffsets: [[0, 0]],
  });
  await siglusFinishSelectionButtons(cancelled.state, -1, true);
  assert.equal(cancelled.buttons[0].animations.length, 0);
  assert.equal(cancelled.layer.animations.length, 1);
  assert.equal(cancelled.layer.animations[0].options.duration, 80);
});

test('display-ui: finishSelectionButtons animate=false clears immediately without signal access', async (t) => {
  installDocument(t);
  const {state, layer, buttons} = makeFinishState({
    decide: '1, 100',
    close: '1, 100',
    chosenOffsets: [[0, 0]],
  });
  delete state.signal;
  await siglusFinishSelectionButtons(state, 0, false);
  assert.equal(buttons[0].animations.length, 0);
  assert.equal(layer.removed, true);
  assert.equal(siglusSelectionInputReady(state), true);
});

test('display-ui: showSelectionButtons builds enabled/disabled, reserves hidden spacer, gates input while opening', async (t) => {
  installDocument(t);
  const stage = new FakeEl('div');
  const state = {
    config: new Map([
      ['SELBTN.000.OPEN_ANIME', '1, 500'],
      ['SELBTN.000.REP_POS', '0, 100'],
    ]),
    files: new Map(),
    width: 1280,
    height: 720,
    signal: new AbortController().signal,
    stage,
    message: {style: {fontFamily: 'sans-serif'}},
    messageColors: {shadow: 'black', fuchi: 'black'},
    tableColor: () => undefined,
  };
  const chosen = [];
  await siglusShowSelectionButtons(
    state,
    {
      templateNo: 0,
      items: [
        {index: 0, text: 'A', dispFlag: 1, colorMode: -1},
        {index: 1, text: 'B', dispFlag: 0, colorMode: -1},
        {index: 2, text: 'C', dispFlag: 3, colorMode: -1},
        {index: 3, text: 'D', dispFlag: 2, colorMode: -1},
      ],
    },
    (index) => chosen.push(index),
    undefined,
    true,
  );
  const layer = state.selectionLayer;
  assert.ok(layer);
  assert.equal(stage.children.at(-1), layer);
  const buttons = layer.querySelectorAll('button');
  // Flag 0 reserves no slot (0x5c1d76); flag 3 reserves a slot but is
  // not drawn/hittable (hit test cmp 1 at 0x5c2006); flag 2 disabled.
  assert.deepEqual(
    buttons.map((b) => b.dataset.siglusChoice),
    ['0', '3'],
  );
  assert.equal(buttons[0].disabled, false);
  assert.equal(buttons[1].disabled, true);
  // Open type 1 alpha is linear (0x5c0d26), not ease-out.
  assert.equal(buttons[0].animations[0].options.easing, 'linear');
  assert.equal(buttons[0].animations[0].options.duration, 500);
  // Input gate: open counter positive (0x5c19ba) until the open anime ends.
  assert.equal(siglusSelectionInputReady(state), false);
  buttons[0].listeners.get('click')({stopPropagation() {}});
  assert.deepEqual(chosen, [], 'click ignored during open anime');

  siglusClearSelectionButtons(state);
  assert.equal(layer.removed, true);
  assert.equal(stage.focusCalls, 1, 'stage refocused only when a layer existed');
  assert.equal(siglusSelectionInputReady(state), true);
  // Clearing again does not refocus.
  siglusClearSelectionButtons(state);
  assert.equal(stage.focusCalls, 1);
});

test('display-ui: showHistory returns immediately without BACK_FILE and resolves on Escape', async (t) => {
  const created = [];
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      const el = new FakeEl(tag);
      created.push(el);
      return el;
    },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const appended = [];
  const systemInputs = [];
  const state = {
    config: new Map([['MSGBK.BACK_FILE', '"bg_hist"']]),
    files: new Map([['g00/bg_hist.g00', {}]]),
    width: 1920,
    height: 1080,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput: (active) => systemInputs.push(active),
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    node: () => new FakeEl('canvas'),
    graphic: async () => ({
      image: {},
      width: 1920,
      height: 1080,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  };
  const bare = {...state, config: new Map()};
  assert.equal(
    await siglusShowHistory(
      bare,
      [],
      () => {},
      () => false,
    ),
    undefined,
  );
  assert.equal(created.length, 0, 'no overlay created without MSGBK.BACK_FILE');

  const promise = siglusShowHistory(
    state,
    [{name: 'N', text: [{text: 'hi'}], voices: []}],
    () => {},
    () => false,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended to the system layer');
  const clip = created.find((el) => el.dataset.siglusHistoryClip !== undefined);
  const scroll = created.find((el) => el.style.cssText.includes('overflow:auto'));
  assert.ok(clip, 'explicit message-back clip viewport');
  assert.match(clip.style.cssText, /overflow:hidden/);
  assert.match(
    clip.style.cssText,
    /left:30px;top:30px;width:490px;height:540px/,
    'clip rect = WINDOW_POS(10,10)+DISP_MARGIN(20) and WINDOW_SIZE(780,580) margins',
  );
  assert.ok(clip.children.includes(scroll), 'scrollable history is nested inside the clip rect');
  assert.match(scroll.style.cssText, /color:white/);
  assert.match(scroll.style.cssText, /1px 0 0 black/);
  assert.deepEqual(systemInputs, [true]);
  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined);
  assert.equal(overlay.removed, true);
  assert.deepEqual(systemInputs, [true, false]);
});

test('display-ui: pageControls show/hide, resolver disabling, wait-icon default', () => {
  const makeEntry = (overrides = {}) => ({
    action: {id: 1, type: 'save'},
    decorative: false,
    button: {disabled: false},
    pointerState: 'normal',
    refreshed: 0,
    refresh() {
      this.refreshed++;
    },
    ...overrides,
  });
  const entry = makeEntry();
  const decorative = makeEntry({decorative: true, button: undefined});
  const waits = [];
  const state = {
    controls: {hidden: true},
    message: {hidden: false},
    frameIndex: 0,
    activeFrameActions: [entry, decorative],
    updateWaitIcon: (visible) => waits.push(visible),
  };
  const activate = () => {};

  // No activate: hidden, wait icon off, stale pointer states reset.
  entry.pointerState = 'hit';
  siglusPageControls(state);
  assert.equal(state.controls.hidden, true);
  assert.deepEqual(waits, [false]);
  assert.equal(entry.pointerState, 'normal');
  assert.equal(entry.refreshed, 1);

  // Activate + resolver enabled: shown, wait icon defaults on.
  siglusPageControls(state, activate, () => 'enabled');
  assert.equal(state.controls.hidden, false);
  assert.equal(entry.button.disabled, false);
  assert.deepEqual(waits, [false, true]);
  assert.equal(decorative.refreshed, 1);

  // Resolver disabled: button disabled and pointer state normalized.
  entry.pointerState = 'push';
  siglusPageControls(state, activate, () => 'disabled', false);
  assert.equal(entry.button.disabled, true);
  assert.equal(entry.pointerState, 'normal');
  assert.deepEqual(waits, [false, true, false]);

  // Hidden message or negative frame index hides the controls again.
  state.message.hidden = true;
  siglusPageControls(state, activate, () => 'enabled');
  assert.equal(state.controls.hidden, true);
  state.message.hidden = false;
  state.frameIndex = -1;
  siglusPageControls(state, activate, () => 'enabled');
  assert.equal(state.controls.hidden, true);
});

test('display-ui: pageControls keeps suspended WAKU controls visible and inert without a handler', () => {
  const entry = {
    action: {id: 1, type: 'save'},
    decorative: false,
    button: {disabled: false},
    pointerState: 'hit',
    refreshed: 0,
    refresh() {
      this.refreshed++;
    },
  };
  const controls = {hidden: true, inert: false};
  const state = {
    controls,
    message: {hidden: false},
    frameIndex: 0,
    activeFrameActions: [entry],
    systemInput: false,
    updateWaitIcon() {},
  };

  // Keep controls drawn while detaching the page-wait action handler.
  siglusPageControls(state, undefined, undefined, false, true);
  assert.equal(controls.hidden, false);
  assert.equal(controls.inert, true);
  assert.equal(state.activateFrameAction, undefined);
  assert.equal(entry.pointerState, 'normal');
  assert.equal(entry.refreshed, 1);
  assert.equal(entry.button.disabled, false, 'suspended buttons keep normal artwork');

  // Re-arming restores interactivity; system input still forces inert.
  state.systemInput = true;
  siglusPageControls(
    state,
    () => {},
    () => 'enabled',
  );
  assert.equal(controls.hidden, false);
  assert.equal(controls.inert, true);
  assert.equal(typeof state.activateFrameAction, 'function');
  state.systemInput = false;
  siglusPageControls(
    state,
    () => {},
    () => 'enabled',
  );
  assert.equal(controls.inert, false);

  // The visible override never keeps controls alive when the message hides.
  state.message.hidden = true;
  siglusPageControls(state, undefined, undefined, false, true);
  assert.equal(controls.hidden, true);
  assert.equal(controls.inert, true);
});

test('display-ui: display.ts re-exports are identical and prototype delegates work on plain receivers', (t) => {
  installDocument(t);
  assert.equal(displayEditBox, siglusEditBox);
  assert.equal(displayFinishSelectionButtons, siglusFinishSelectionButtons);
  assert.equal(displayPageControls, siglusPageControls);
  assert.equal(displayShowHistory, siglusShowHistory);
  assert.equal(displayShowSelectionButtons, siglusShowSelectionButtons);

  const plain = Object.assign(Object.create(SiglusDisplay.prototype), {
    edits: new Map(),
    editLayer: new FakeEl('div'),
    stage: new FakeEl('div'),
    controls: {hidden: true},
    message: {hidden: false, style: {}},
    frameIndex: 0,
    activeFrameActions: [],
    waitIconsSeen: [],
    updateWaitIcon(visible) {
      this.waitIconsSeen.push(visible);
    },
  });
  const proto = SiglusDisplay.prototype;
  assert.equal(
    proto.editBox.call(
      plain,
      0,
      0,
      () => 10,
      () => '',
    ),
    0,
  );
  assert.equal(
    proto.editBox.call(
      plain,
      0,
      3,
      () => 0,
      () => '',
    ),
    '',
  );
  proto.clearEditBoxInputs.call(plain);
  proto.pageControls.call(plain, () => {});
  assert.deepEqual(plain.waitIconsSeen, [true], 'own updateWaitIcon stub honoured');
  assert.equal(typeof proto.selectionInputReady.call(plain), 'boolean');
  proto.clearSelectionButtons.call(plain);
});
