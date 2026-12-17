import assert from 'node:assert/strict';
import test from 'node:test';
import * as displayModule from '../dist/engines/siglus/display.js';
import * as mwndModule from '../dist/engines/siglus/display-mwnd.js';
import * as flowModule from '../dist/engines/siglus/display-message-flow.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';

const {
  siglusAppendRun,
  siglusCastAtlasNames,
  siglusPreloadCastFaces,
  siglusPrepareFonts,
  siglusPrepareFrameActions,
  siglusRememberCastAtlasBytes,
  siglusSelectMessageWindow,
  siglusWarmSceneCastAtlases,
} = flowModule;

function fakeEl(tag = 'div') {
  return {
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    listeners: {},
    hidden: false,
    isConnected: true,
    parent: null,
    textContent: '',
    append(...children) {
      for (const child of children) {
        this.children.push(child);
        if (child && typeof child === 'object') child.parent = this;
      }
    },
    replaceChildren(...children) {
      this.children = [...children];
    },
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    getAttribute(key) {
      return this.attrs[key];
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    focus() {
      this.focused = true;
    },
    closest() {
      return null;
    },
    animate() {
      return {finished: Promise.resolve(), cancel() {}};
    },
  };
}

function fakeCanvasEl() {
  const el = fakeEl('canvas');
  el.width = 400;
  el.height = 400;
  el.getContext = () => ({
    clearRect() {},
    drawImage() {},
    measureText(text) {
      return {width: text === 'iiii' ? 10 : 40, alphabeticBaseline: 0};
    },
  });
  return el;
}

function installFakeDom(t) {
  const document = {
    createElement(tag) {
      return tag === 'canvas' ? fakeCanvasEl() : fakeEl(tag);
    },
    createTextNode(text) {
      return {data: text, nodeType: 3, parent: null};
    },
  };
  for (const [name, value] of Object.entries({document})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  return {document};
}

function bareState(overrides = {}) {
  const state = {
    config: new Map(),
    files: new Map(),
    signal: new AbortController().signal,
    width: 800,
    height: 600,
    message: fakeEl(),
    text: fakeEl(),
    speaker: fakeEl(),
    nativeText: fakeCanvasEl(),
    stage: fakeEl(),
    root: fakeEl(),
    windowIndex: 0,
    defaultTextSize: 38,
    messageTextSize: 38,
    textMetrics: {
      x: 10,
      y: 20,
      width: 400,
      rows: 2,
      spacing: 0,
      lineSpace: 4,
      rubySize: 13,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 20},
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    paintCalls: 0,
    paintMessageText() {
      this.paintCalls++;
    },
    tableColor: (index) => (index >= 0 ? `rgb(${index},0,0)` : undefined),
    ...overrides,
  };
  return state;
}

test('display.ts re-exports every extracted message-flow helper and keeps prototype delegates', () => {
  for (const name of [
    'siglusAppendRun',
    'siglusCastAtlasNames',
    'siglusPreloadCastFaces',
    'siglusPrepareFonts',
    'siglusPrepareFrameActions',
    'siglusRememberCastAtlasBytes',
    'siglusSelectMessageWindow',
    'siglusWarmSceneCastAtlases',
  ]) {
    assert.equal(displayModule[name], flowModule[name], `${name} re-exported from display.ts`);
  }
  for (const name of [
    'appendRun',
    'selectMessageWindow',
    'preloadCastFaces',
    'warmSceneCastAtlases',
    'prepareFonts',
    'prepareFrameActions',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `prototype.${name} delegate`);
  }
});

test('siglusAppendRun plain runs: ruby attach, pen-shift span, reveal, and map color default', (t) => {
  installFakeDom(t);
  const state = bareState({mwndPenOffset: {x: 10, y: 20}});
  state.ruby = 'reading';
  const run = siglusAppendRun(state, 'AB');
  assert.equal(run.ruby, true, 'pending ruby attaches to the base run');
  assert.equal(state.ruby, '', 'pending ruby consumed');
  assert.deepEqual(state.currentText, [
    {text: 'AB', ruby: 'reading', size: 38, penShift: {x: 0, y: 0}},
  ]);
  const node = state.text.children[0].children.find((c) => typeof c.data === 'string');
  assert.ok(node, 'text node appended inside the ruby element');
  run.reveal('A');
  assert.equal(state.currentText[0].text, 'A');
  assert.equal(node.data, 'A', 'reveal rewrites the live text node');
  run.reveal('');
  assert.equal(node.data, '');
  assert.ok(state.paintCalls >= 2, 'paint seam invoked on append and reveal');

  // Pen offset shifts only subsequent glyphs (op84): a shifted run gets a span.
  state.mwndPenOffset = {x: 110, y: 70};
  siglusAppendRun(state, 'C');
  assert.deepEqual(state.currentText.at(-1).penShift, {x: 100, y: 50});
  const shiftedSpan = state.text.children.find(
    (c) => c.style?.left === '100px' && c.style?.top === '50px' && c.style?.position === 'relative',
  );
  assert.ok(shiftedSpan, 'DOM span carries the pen shift as relative offsets');

  // Colour defaults from the per-window map; an explicit -1 overrides it.
  state.messageTextColors.set(0, 5);
  siglusAppendRun(state, 'D');
  assert.equal(state.currentText.at(-1).color, 5);
  siglusAppendRun(state, 'E', -1);
  assert.equal(state.currentText.at(-1).color, undefined, 'explicit -1 beats the window map');
});

test('siglusAppendRun opens a hidden message through the animation seam', (t) => {
  installFakeDom(t);
  const opened = [];
  const state = bareState({
    pendingOpenAnimation: {type: 1, time: 100},
    playMessageOpenAnimation: (anime) => opened.push(anime),
  });
  state.message.hidden = true;
  state.currentFace = 'ab0101';
  siglusAppendRun(state, 'hi');
  assert.equal(state.message.hidden, false);
  assert.deepEqual(opened, [{type: 1, time: 100}]);
  assert.equal(state.pendingOpenAnimation, undefined);
  assert.equal(state.root.dataset.sprite, 'ab0101');
});

test('siglusAppendRun emoji tokens become image glyphs with ruby on the first segment', async (t) => {
  installFakeDom(t);
  const frame = {width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
  const state = bareState({
    emojiTable: new Map([[0, {index: 0, file: 'ef_kn_moji00', size: 26}]]),
    objectGraphic: async () => frame,
    node: (graphic) => {
      const canvas = fakeCanvasEl();
      canvas.graphic = graphic;
      return canvas;
    },
  });
  state.ruby = 'reading';
  const run = siglusAppendRun(state, 'あ＃Ａ０です');
  assert.equal(run.ruby, true);
  assert.equal(state.currentText.length, 3);
  assert.equal(state.currentText[0].ruby, 'reading', 'reading attaches to first base segment');
  assert.deepEqual(state.currentText[1].emoji, {index: 0, flag: 1, size: 26});
  assert.equal(state.currentText[1].text, '＃Ａ０');
  const rubyEl = state.text.children.find((c) => c.tagName === 'RUBY');
  const span = rubyEl.children.find((c) => c.dataset?.siglusEmoji === '0');
  assert.ok(span, 'emoji span rendered inside the ruby container');
  assert.equal(span.dataset.emojiFlag, '1');
  assert.equal(span.style.width, '26px');
  run.reveal('あ');
  assert.equal(span.style.display, 'none', 'emoji hidden before its reveal step');
  run.reveal('あ＃Ａ０です');
  assert.equal(span.style.display, '', 'emoji appears as one reveal step');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(state.emojiFrames.get(0), frame, 'decoded emoji frame retained');
  assert.equal(span.children[0].graphic, frame, 'frame node appended to the emoji span');
});

test('prototype delegates honour plain-object receivers (appendRun / selectMessageWindow stubs win)', (t) => {
  installFakeDom(t);
  const calls = [];
  const plain = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: new Map([
      ['MWND.000.WINDOW_SIZE', '1920,310'],
      ['MWND.000.NAME_MESSAGE_POS', '375,-36'],
      ['MWND.000.MESSAGE_POS', '375,30'],
      ['MWND.000.MESSAGE_MARGIN', '0,0,0,0'],
    ]),
    files: new Map(),
    signal: new AbortController().signal,
    message: fakeEl(),
    text: fakeEl(),
    speaker: fakeEl(),
    nativeText: {width: 0, height: 0, style: {}, getContext: () => ({})},
    stage: fakeEl(),
    root: fakeEl(),
    wakuAssets: new Map(),
    windowIndex: 0,
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    messageTextSize: 38,
    defaultTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 13,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 0},
    applyMessageFrame: (index) => calls.push(['applyMessageFrame', index]),
    mountNameplate: () => calls.push(['mountNameplate']),
    updateSpeakerVisibility: () => calls.push(['updateSpeakerVisibility']),
    positionMessageButtons: () => calls.push(['positionMessageButtons']),
    setTextSize: () => calls.push(['setTextSize']),
    paintMessageText: () => calls.push(['paintMessageText']),
    tableColor: () => {
      calls.push(['tableColor']);
      return undefined;
    },
  });
  SiglusDisplay.prototype.selectMessageWindow.call(plain, 0);
  assert.deepEqual(
    calls.map(([name]) => name),
    [
      'applyMessageFrame',
      'tableColor',
      'tableColor',
      'tableColor',
      'tableColor',
      'tableColor',
      'tableColor',
      'mountNameplate',
      'updateSpeakerVisibility',
      'positionMessageButtons',
      'setTextSize',
    ],
    'own-property stubs on the plain receiver win over extracted fallbacks',
  );
  calls.length = 0;
  const run = SiglusDisplay.prototype.appendRun.call(plain, '文');
  assert.equal(run.ruby, false);
  assert.ok(
    calls.some(([name]) => name === 'paintMessageText'),
    'paint stub honoured via .call()',
  );
});

test('siglusSelectMessageWindow lays out the window, palette, and native canvas top', (t) => {
  installFakeDom(t);
  const calls = [];
  const state = bareState({
    config: new Map([
      ['MWND.000.WINDOW_SIZE', '1920,310'],
      ['MWND.000.NAME_MESSAGE_POS', '375,-36'],
      ['MWND.000.MESSAGE_POS', '375,30'],
      ['MWND.000.MESSAGE_MARGIN', '0,0,0,0'],
      ['MWND.000.MOJI_COLOR', '2'],
    ]),
    width: 1920,
    height: 1080,
    refreshRangedEffects: () => calls.push(['refreshRangedEffects']),
    applyMessageFrame: (index) => calls.push(['applyMessageFrame', index]),
    mountNameplate: (index) => calls.push(['mountNameplate', index]),
    updateSpeakerVisibility: () => calls.push(['updateSpeakerVisibility']),
    positionMessageButtons: () => calls.push(['positionMessageButtons']),
    setTextSize: (size) => calls.push(['setTextSize', size]),
  });
  state.nativeText = {width: 0, height: 0, style: {}, getContext: () => ({})};
  siglusSelectMessageWindow(state, 0);
  assert.equal(state.windowIndex, 0);
  assert.equal(state.textMetrics.x, 375);
  assert.equal(state.textMetrics.y, 30);
  assert.equal(state.defaultTextSize, 38, 'layout moji size becomes the default text size');
  assert.deepEqual(state.mwndPenOffset, {x: 375, y: 30});
  assert.equal(
    state.nativeTextTop,
    -36,
    'native canvas extends above the window to the speaker anchor (min of 0/anchor/text-ruby)',
  );
  assert.equal(state.nativeText.height, 310 - -36);
  assert.equal(
    state.messageColors.text,
    'rgb(2,0,0)',
    'MOJI_COLOR resolves through the table seam',
  );
  assert.equal(state.messageColors.shadow, 'black', 'missing palette entries fall back to black');
  assert.equal(state.text.style.color, 'rgb(2,0,0)');
  assert.equal(state.speaker.style.color, 'white', 'missing name palette falls back to white');
  assert.equal(state.text.dataset.siglusDialogue, '');
  assert.equal(state.speaker.dataset.siglusSpeaker, '');
  assert.deepEqual(calls[0], ['refreshRangedEffects']);
  assert.deepEqual(calls.at(-4), ['mountNameplate', -1]);
  assert.deepEqual(calls.at(-1), ['setTextSize', undefined]);
});

test('siglusSelectMessageWindow falls back to extracted siblings on a bare state', (t) => {
  installFakeDom(t);
  const state = bareState({
    config: new Map([
      ['MWND.000.WINDOW_SIZE', '800,200'],
      ['MWND.000.NAME_MESSAGE_POS', '10,5'],
      ['MWND.000.MESSAGE_POS', '10,20'],
      ['MWND.000.MESSAGE_MARGIN', '0,0,0,0'],
    ]),
    width: 800,
    height: 600,
    wakuAssets: new Map(),
    portrait: fakeEl(),
    controls: fakeEl(),
  });
  // No applyMessageFrame / positionMessageButtons / setTextSize seams:
  // fallbacks must run without throwing and set the text size inline.
  siglusSelectMessageWindow(state, 0);
  assert.equal(state.frameIndex, -1, 'applyMessageFrame fallback records the waku index');
  assert.equal(state.messageTextSize, 38, 'setTextSize fallback restores the layout default');
});

test('siglusPreloadCastFaces stages compressed reads in pairs without decoding', async () => {
  const reads = [];
  const firstBody = Promise.withResolvers();
  const bytes = Uint8Array.of(3, 1, 0, 1, 0, 0);
  const file = (name) => ({
    size: 6,
    async read() {
      reads.push(name);
      if (name === 'bs2_ab2_base42') await firstBody.promise;
      return bytes;
    },
  });
  const oversizedRead = () => assert.fail('oversized cast atlas was read');
  const state = bareState({
    files: new Map([
      ['g00/bs2_ab2_base42.g00', file('bs2_ab2_base42')],
      ['g00/bs2_ab2_base22.g00', file('bs2_ab2_base22')],
      ['g00/bs2_ab2_face4x1.g00', file('bs2_ab2_face4x1')],
      ['g00/bs2_ab2_face2x1.g00', file('bs2_ab2_face2x1')],
      ['g00/bs2_ab2_face001.g00', {size: 25 * 1024 * 1024, read: oversizedRead}],
      ['g00/bs1_cd1_base13.g00', file('bs1_cd1_base13')],
    ]),
    media: new Map(),
    nextCastAtlasBytes: new Map(),
    // Mirrors the direction hint siglusResource records for bs1_cd1_base12:
    // cd's primary size/direction come from the last decoded cast body.
    castActorDirections: new Map([
      ['cd1', {prefix: 'bs1_', direction: 1}],
      ['cd', {prefix: 'bs1_', direction: 1}],
    ]),
  });
  const preload = siglusPreloadCastFaces(state, ['ab22_09', 'cd13_01', 'none']);
  assert.deepEqual(reads, ['bs2_ab2_base42', 'bs1_cd1_base13'], 'first read pair starts together');
  firstBody.resolve();
  await preload;
  assert.deepEqual(reads, [
    'bs2_ab2_base42',
    'bs1_cd1_base13',
    'bs2_ab2_face4x1',
    'bs2_ab2_base22',
    'bs2_ab2_face2x1',
  ]);
  assert.equal(
    state.nextCastAtlasBytes.size,
    5,
    'staged compressed bytes retained for the decoder',
  );
});

test('siglusPreloadCastFaces honours media cache and an aborted signal', async () => {
  const reads = [];
  const file = (name) => ({
    size: 6,
    async read() {
      reads.push(name);
      return Uint8Array.of(0);
    },
  });
  const cached = bareState({
    files: new Map([['g00/bs2_ab2_base42.g00', file('bs2_ab2_base42')]]),
    media: new Map([['g00/bs2_ab2_base42.g00', Promise.resolve({})]]),
    nextCastAtlasBytes: new Map(),
  });
  await siglusPreloadCastFaces(cached, ['ab22_09']);
  assert.deepEqual(reads, [], 'already-decoded media is not re-read');

  const aborted = bareState({
    files: new Map([['g00/bs2_ab2_base42.g00', file('bs2_ab2_base42')]]),
    media: new Map(),
    nextCastAtlasBytes: new Map(),
  });
  await siglusPreloadCastFaces(aborted, ['ab22_09'], AbortSignal.abort());
  assert.deepEqual(reads, [], 'an aborted preload stages nothing');
});

test('siglusWarmSceneCastAtlases anchors, dedups identity, and respects canWarm', async () => {
  const reads = [];
  const file = (name, size = 1) => ({
    size,
    async read() {
      reads.push(name);
      return Uint8Array.of(0);
    },
  });
  const early = file('early', 24 * 1024 * 1024);
  const late = file('late', 9 * 1024 * 1024);
  const state = bareState({
    files: new Map([
      ['g00/bs2_ab2_base42.g00', early],
      ['g00/bs1_cd1_base43.g00', late],
    ]),
    media: new Map(),
  });
  const literals = ['ab22_09', ...Array(47).fill(''), 'cd13_01', 'cd13_02'];
  siglusWarmSceneCastAtlases(state, literals);
  await state.castAtlasWarmJob;
  assert.deepEqual(reads, ['early'], 'the 24MB warm budget is spent on the first actor');
  const scene = state.castAtlasWarm;
  assert.ok(scene.bytes.has(early));

  siglusWarmSceneCastAtlases(state, literals);
  assert.equal(state.castAtlasWarm, scene, 'same-literal same-anchor re-warm is a no-op');

  siglusWarmSceneCastAtlases(state, literals, 48);
  siglusWarmSceneCastAtlases(state, literals, 49);
  await state.castAtlasWarmJob;
  assert.deepEqual(reads, ['early', 'late'], 'crossing the 48-step anchor warms the next actor');
  assert.ok(state.castAtlasWarm.bytes.has(late));
  assert.equal(state.castAtlasWarm.bytes.has(early), false);

  const gated = bareState({
    files: new Map([['g00/bs2_ab2_base42.g00', file('gated')]]),
    media: new Map(),
  });
  siglusWarmSceneCastAtlases(gated, ['ab22_09'], 0, () => false);
  assert.equal(gated.castAtlasWarm, undefined, 'canWarm=false leaves the warm scene untouched');
  assert.deepEqual(reads, ['early', 'late']);
});

test('siglusCastAtlasNames and siglusRememberCastAtlasBytes keep the LRU byte budget', async () => {
  const small = {size: 100, read: async () => new Uint8Array(100)};
  const state = bareState({
    files: new Map([
      ['g00/bs2_ab2_base42.g00', small],
      ['g00/bs2_ab2_face421.g00', small],
    ]),
    nextCastAtlasBytes: new Map(),
  });
  assert.deepEqual(siglusCastAtlasNames(state, 'bs2_ab22_09'), {
    base: 'bs2_ab2_base42',
    face: 'bs2_ab2_face421',
    actorPrefix: 'bs2_ab2',
    arm: '2',
  });
  assert.equal(siglusCastAtlasNames(state, 'unrelated'), undefined);

  const fileA = {size: 15 * 1024 * 1024, read: async () => new Uint8Array(0)};
  const fileB = {size: 15 * 1024 * 1024, read: async () => new Uint8Array(0)};
  siglusRememberCastAtlasBytes(state, fileA, Promise.resolve(new Uint8Array(0)));
  siglusRememberCastAtlasBytes(state, fileB, Promise.resolve(new Uint8Array(0)));
  assert.equal(state.nextCastAtlasBytes.has(fileA), false, 'oldest entry evicted over 20MB budget');
  assert.equal(state.nextCastAtlasBytes.has(fileB), true);
});

test('siglusPrepareFrameActions builds decorative and interactive WAKU buttons in BTN order', async (t) => {
  installFakeDom(t);
  const resourceCalls = [];
  const graphicCalls = [];
  const hoverCalls = [];
  const sounds = [];
  const activations = [];
  const frame = (name, cut) => ({
    width: 10 + cut,
    height: 20,
    x: 1,
    y: 2,
    centerX: 5,
    centerY: 6,
    image: {},
    name,
    cut,
  });
  const state = bareState({
    config: new Map([
      ['WAKU.000.BTN.000.TYPE', '"none"'],
      ['WAKU.000.BTN.000.FILE', '"frame00"'],
      ['WAKU.000.BTN.000.POS', '0,10,20'],
      ['WAKU.000.BTN.001.TYPE', '"save"'],
      ['WAKU.000.BTN.001.FILE', '"frame01"'],
      ['WAKU.000.BTN.001.POS', '1,30,40'],
      ['WAKU.000.BTN.001.SE', '7'],
      ['WAKU.000.BTN.002.TYPE', '"none"'],
      ['WAKU.000.BTN.002.CALL', '"$sys_returnmenu_btn"'],
      ['WAKU.000.BTN.002.FILE', '"frame02"'],
      ['WAKU.000.BTN.002.POS', '2,50,60'],
      ['WAKU.000.BTN.003.TYPE', '"bogus"'],
      ['WAKU.000.BTN.003.FILE', '"frame03"'],
      ['WAKU.000.BTN.003.POS', '3,70,80'],
    ]),
    files: new Map([
      ['g00/frame00.g00', {size: 1}],
      ['g00/frame01.g00', {size: 1}],
      ['g00/frame02.g00', {size: 1}],
      ['g00/frame03.g00', {size: 1}],
    ]),
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map([
      ['0.1', {visible: false, posX: 0, posY: 0, repX: 0, repY: 0, patno: 0}],
    ]),
    activateFrameAction: (action) => activations.push(action),
    onButtonSound: (seNo, kind) => sounds.push([seNo, kind]),
    enterButtonHover: (key, seNo) => hoverCalls.push(['enter', key, seNo]),
    leaveButtonHover: (key) => hoverCalls.push(['leave', key]),
    resource: async (name) => {
      resourceCalls.push(name);
      return {count: 2};
    },
    graphic: async (name, cut) => {
      graphicCalls.push([name, cut]);
      return frame(name, cut);
    },
    node: () => fakeCanvasEl(),
  });
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.deepEqual(
    entries.map((e) => e.action.id),
    [0, 1, 2],
    'unknown BTN types skipped, ascending id order retained',
  );
  assert.equal(entries[0].decorative, true);
  assert.equal(entries[0].element.dataset.siglusFrameDecor, '');
  assert.equal(entries[0].button, undefined);
  assert.equal(entries[1].decorative, false);
  assert.equal(entries[1].button.attrs['aria-label'], 'Save');
  assert.equal(entries[1].button.dataset.siglusAction, 'save');
  assert.equal(entries[2].decorative, false, 'a none button with a CALL stays interactive');
  assert.ok(entries[2].button, 'CALL-bearing none button is a real button');
  assert.deepEqual(resourceCalls, ['frame00', 'frame01', 'frame02']);
  assert.equal(graphicCalls.length, 6, 'two cuts decoded per button file');

  entries[1].refresh();
  assert.equal(entries[1].element.hidden, true, 'script-hidden button state hides the entry');

  const button = entries[1].button;
  button.listeners.pointerenter();
  assert.deepEqual(hoverCalls.at(-1), ['enter', 'waku:0:1', 7]);
  assert.equal(entries[1].pointerState, 'hit');
  button.listeners.pointerdown({button: 0});
  assert.deepEqual(sounds, [[7, 'push']]);
  button.listeners.click({stopPropagation() {}});
  assert.equal(activations.length, 1);
  assert.equal(activations[0].type, 'save');
  assert.equal(state.stage.focused, true);

  await siglusPrepareFrameActions(state, 0);
  assert.deepEqual(resourceCalls, ['frame00', 'frame01', 'frame02'], 'second prepare is a no-op');
});

test('frame action state changes adopt the active G00 cut pivot and bounds', async (t) => {
  installFakeDom(t);
  const state = bareState({
    config: new Map([
      ['WAKU.000.BTN.001.TYPE', '"save"'],
      ['WAKU.000.BTN.001.FILE', '"frame01"'],
      ['WAKU.000.BTN.001.POS', '0,282,127'],
    ]),
    files: new Map([['g00/frame01.g00', {size: 1}]]),
    mwndLayout: {windowPos: [0, 560], windowSize: [1280, 207]},
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    activateFrameAction: () => {},
    onButtonSound: () => {},
    enterButtonHover: () => {},
    leaveButtonHover: () => {},
    resource: async () => ({count: 3}),
    graphic: async (name, cut) => ({
      width: 74 + cut * 10,
      height: 30,
      x: 0,
      y: 0,
      centerX: cut * 4,
      centerY: cut * 2,
      image: {},
      name,
      cut,
    }),
    node: () => fakeCanvasEl(),
  });
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  state.activeFrameActions = entries;
  mwndModule.siglusPositionMessageButtons(state);
  const entry = entries[0];
  assert.equal(entry.element.style.left, '282px');
  assert.equal(entry.element.style.top, '687px');
  assert.equal(entry.element.style.width, '74px');
  assert.equal(entry.element.style.height, '30px');

  entry.button.listeners.pointerenter();
  assert.deepEqual(entry.frameOrigin, {x: 0, y: 0, centerX: 4, centerY: 2});
  assert.equal(entry.element.style.left, '278px', 'hover cut centerX shifts the anchor');
  assert.equal(entry.element.style.top, '685px', 'hover cut centerY shifts the anchor');
  assert.equal(entry.element.style.width, '84px');
  assert.equal(entry.canvas.width, 84, 'canvas backing store resized to the active cut');
});

function minimalFontBytes() {
  const head = new Uint8Array(54);
  const hhea = new Uint8Array(12);
  const nameBytes = new Uint8Array(6 + 12 + 4);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, 0x00010000);
  hv.setUint32(12, 0x5f0f3cf5);
  hv.setUint16(18, 1000);
  new DataView(hhea.buffer).setUint32(0, 0x00010000);
  const nv = new DataView(nameBytes.buffer);
  nv.setUint16(2, 1);
  nv.setUint16(4, 18);
  nv.setUint16(6, 3);
  nv.setUint16(8, 1);
  nv.setUint16(12, 16);
  nv.setUint16(14, 4);
  nv.setUint8(19, 65);
  nv.setUint8(21, 98);
  const tables = [
    ['head', head],
    ['hhea', hhea],
    ['name', nameBytes],
  ];
  let offset = 12 + tables.length * 16;
  const font = new Uint8Array(offset + tables.reduce((total, [, b]) => total + b.length, 0));
  const fv = new DataView(font.buffer);
  fv.setUint32(0, 0x00010000);
  fv.setUint16(4, tables.length);
  for (const [index, [tag, bytes]] of tables.entries()) {
    const record = 12 + index * 16;
    font.set(new TextEncoder().encode(tag), record);
    fv.setUint32(record + 8, offset);
    fv.setUint32(record + 12, bytes.length);
    font.set(bytes, offset);
    offset += bytes.length;
  }
  return font;
}

test('siglusPrepareFonts registers bundled FONT_FILE fonts in configured order', async (t) => {
  const added = [];
  class FakeFontFace {
    constructor(family) {
      this.family = family;
    }
    async load() {
      return this;
    }
  }
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {value: FakeFontFace, configurable: true});
  Object.defineProperty(globalThis, 'document', {
    value: {fonts: {add: (font) => added.push(font)}},
    configurable: true,
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const fontBytes = minimalFontBytes();
  const source = {
    size: fontBytes.length,
    async read(offset, length) {
      return fontBytes.subarray(offset, offset + length);
    },
  };
  const state = bareState({
    config: new Map([
      ['FONT_FILE.000.NAME', '"font0.ttf"'],
      ['FONT_FILE.001.NAME', '"missing.ttf"'],
      ['UNRELATED.KEY', '"font0.ttf"'],
    ]),
    files: new Map([['dat/font0.ttf', source]]),
    loadedFonts: [],
    fontNames: new Map(),
    fontChoices: [],
  });
  state.nativeText = {
    getContext: () => ({
      font: '',
      measureText(text) {
        return {width: text === 'iiii' ? 10 : 40};
      },
    }),
  };
  await siglusPrepareFonts(state);
  assert.equal(state.loadedFonts.length, 1, 'only present FONT_FILE sources load');
  assert.equal(state.loadedFonts[0].family, 'SiglusGame0');
  assert.equal(added[0], state.loadedFonts[0], 'loaded face registered with document.fonts');
  assert.equal(state.fontNames.get('ab'), 'SiglusGame0', 'preferred family name indexes the face');
  assert.deepEqual(state.fontChoices, [{name: 'Ab', family: 'SiglusGame0', proportional: true}]);
});

test('siglusPrepareFonts propagates an aborted signal after the load batch', async (t) => {
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {
    value: class {
      constructor(family) {
        this.family = family;
      }
      async load() {
        return this;
      }
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: {fonts: {add() {}}},
    configurable: true,
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const fontBytes = minimalFontBytes();
  const state = bareState({
    signal: AbortSignal.abort(),
    config: new Map([['FONT_FILE.000.NAME', '"font0.ttf"']]),
    files: new Map([
      [
        'dat/font0.ttf',
        {
          size: fontBytes.length,
          async read(offset, length) {
            return fontBytes.subarray(offset, offset + length);
          },
        },
      ],
    ]),
    loadedFonts: [],
    fontNames: new Map(),
    fontChoices: [],
  });
  await assert.rejects(siglusPrepareFonts(state), /abort/i);
  assert.equal(state.loadedFonts.length, 0, 'no faces registered past the abort gate');
});
