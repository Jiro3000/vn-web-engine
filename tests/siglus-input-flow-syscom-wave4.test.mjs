import assert from 'node:assert/strict';
import test from 'node:test';
import {createSiglusMouseKeyState} from '../dist/engines/siglus/input-state.js';
import {
  siglusGuardPointerClick,
  siglusTrackHoveredButton,
  siglusTrackPointer,
  siglusWireDisplayInput,
} from '../dist/engines/siglus/display-input.js';
import {siglusPrepareFrameActions} from '../dist/engines/siglus/display-message-flow.js';
import {
  joypadShortcut,
  keyboardShortcut,
  mouseCursorHidden,
  updateMouseCursor,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';

// Wave 4 lane 5: real-gameplay input/hit-test/hover, shortcut/cursor gating,
// WAKU frame-action buttons, and nested syscom open/close/return transitions.
// Native references are anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28) unless
// noted; 1.1.137.0 matches the same page-hotkey/cursor tails.

function plainEvent(target, fields = {}) {
  return {
    target,
    defaultPrevented: false,
    _stopImmediate: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {},
    stopImmediatePropagation() {
      this._stopImmediate = true;
    },
    ...fields,
  };
}

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.parent = null;
    this.listeners = [];
    this.ownerDocument = null;
    this.isConnected = false;
    this.inert = false;
    this.disabled = false;
    this.hidden = false;
    this.tabIndex = -1;
    this._rect = {left: 0, top: 0, width: 1280, height: 720};
    this.captured = new Set();
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parent = this;
      node.isConnected = this.isConnected;
      this.children.push(node);
    }
  }
  remove() {
    if (this.parent) {
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
      this.parent = null;
    }
    this.isConnected = false;
  }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  matchesSimple(part) {
    part = part.trim();
    if (!part) return false;
    const bracket = part.indexOf('[');
    if (bracket > 0) {
      if (!this.matchesSimple(part.slice(0, bracket))) return false;
      part = part.slice(bracket);
    }
    if (part.startsWith('[')) {
      const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (!m) return false;
      const [, name, val] = m;
      if (name === 'inert') return this.inert === true;
      const key = name.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      return key in this.dataset && (val === undefined || String(this.dataset[key]) === val);
    }
    return this.tagName === part.toUpperCase();
  }
  closest(selector) {
    for (let at = this; at; at = at.parent)
      if (selector.split(',').some((part) => at.matchesSimple(part))) return at;
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child.matchesSimple(selector.trim())) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  getBoundingClientRect() {
    return this._rect;
  }
  addEventListener(type, fn, options) {
    if (options?.signal?.aborted) return;
    this.listeners.push({type, fn, capture: Boolean(options?.capture)});
  }
  fire(type, fields = {}) {
    const event = plainEvent(this, {type, ...fields});
    if (fields.target === undefined) event.target = this;
    for (const entry of [...this.listeners]) {
      if (entry.type !== type) continue;
      entry.fn(event);
      if (event._stopImmediate) break;
    }
    return event;
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  getAttribute(key) {
    return this.attrs[key] ?? null;
  }
  focus() {
    this.focusCount = (this.focusCount ?? 0) + 1;
    this.focused = true;
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  setPointerCapture(id) {
    this.captured.add(id);
  }
}

function makeDoc() {
  const fireable = (obj) => {
    obj.listeners = [];
    obj.addEventListener = function (type, fn) {
      this.listeners.push({type, fn});
    };
    obj.fire = function (type, fields = {}) {
      const event = plainEvent(this, {type, ...fields});
      for (const entry of [...this.listeners]) if (entry.type === type) entry.fn(event);
      return event;
    };
  };
  const win = {};
  fireable(win);
  const doc = {
    defaultView: win,
    activeElement: null,
    hidden: false,
    _hasFocus: true,
    _selection: {
      isCollapsed: true,
      anchorNode: null,
      removed: 0,
      removeAllRanges() {
        this.removed++;
        this.isCollapsed = true;
      },
    },
    hasFocus() {
      return this._hasFocus;
    },
    getSelection() {
      return this._selection;
    },
    elementFromPoint() {
      return null;
    },
  };
  fireable(doc);
  win.document = doc;
  return doc;
}

function makeInputState(overrides = {}) {
  const doc = makeDoc();
  const stage = new FakeEl('div');
  stage.ownerDocument = doc;
  stage.isConnected = true;
  const message = new FakeEl('div');
  message.ownerDocument = doc;
  message.isConnected = true;
  stage.append(message);
  const state = {
    stage,
    message,
    width: 1280,
    height: 720,
    pointer: [-1, -1],
    pressed: undefined,
    hovered: undefined,
    hoveredObjectButton: undefined,
    hoveredControlKey: undefined,
    objectButtonGroups: undefined,
    objectButtonViews: new WeakMap(),
    keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
    wheelDelta: 0,
    sampledWheel: 0,
    buttonPointers: new Map(),
    heldButton: undefined,
    consumedPointers: new Set(),
    systemInput: false,
    signal: undefined,
    ...overrides,
  };
  return {state, doc, stage, message};
}

function objectButton(doc, id, group, extra = {}) {
  const button = new FakeEl('button');
  button.ownerDocument = doc;
  button.isConnected = true;
  button.dataset.siglusButton = String(id);
  button.dataset.siglusGroup = String(group);
  if (extra.hoverKey !== undefined) button.dataset.siglusHoverKey = extra.hoverKey;
  if (extra.disabled) button.disabled = true;
  if (extra.inert) button.inert = true;
  if (extra.hidden) button.hidden = true;
  return button;
}

const pointerEvent = (target, over = {}) =>
  plainEvent(target, {
    type: 'pointermove',
    pointerId: 1,
    button: 0,
    clientX: 10,
    clientY: 10,
    isTrusted: true,
    isPrimary: true,
    pointerType: 'mouse',
    ...over,
  });

// --- Pointer / coordinate mapping / hover / blur ---------------------------

test('wave4 input: zero-size stage rect never poisons pointer; scaled stage maps client coords', () => {
  const {state, stage} = makeInputState();
  state.pointer = [5, 6];
  stage._rect = {left: 0, top: 0, width: 0, height: 720};
  siglusTrackPointer(state, plainEvent(stage, {type: 'pointermove', clientX: 100, clientY: 100}));
  assert.deepEqual(state.pointer, [5, 6], 'collapsed width leaves the last valid pointer intact');
  stage._rect = {left: 0, top: 0, width: 1280, height: 0};
  siglusTrackPointer(state, plainEvent(stage, {type: 'pointermove', clientX: 100, clientY: 100}));
  assert.deepEqual(state.pointer, [5, 6], 'collapsed height leaves the last valid pointer intact');
  // Letterboxed/aspect-scaled stage: a 1920x1080 game presented in a 640x360
  // transformed rect offset at (100, 50) maps the rect center to native center.
  const scaled = makeInputState({width: 1920, height: 1080});
  scaled.stage._rect = {left: 100, top: 50, width: 640, height: 360};
  siglusTrackPointer(
    scaled.state,
    plainEvent(scaled.stage, {type: 'pointermove', clientX: 420, clientY: 230}),
  );
  assert.deepEqual(scaled.state.pointer, [960, 540]);
});

test('wave4 input: hover filters hidden and out-of-group buttons; blur/focus loss clear hover+pointer', async () => {
  const {state, doc, stage} = makeInputState();
  const paints = [];
  const sounds = [];
  state.onButtonSound = (seNo, kind) => sounds.push([seNo, kind]);
  const button = objectButton(doc, 7, 2, {hoverKey: 'obj:stage:2:7'});
  stage.append(button);
  state.objectButtonViews.set(button, {
    seNo: 4,
    paint: async (s) => paints.push(s),
  });
  // Hidden controls are never hover targets even when synthetic events target them.
  button.hidden = true;
  siglusTrackHoveredButton(state, button);
  assert.equal(state.hovered, undefined);
  assert.deepEqual(sounds, []);
  button.hidden = false;
  // Out-of-group object buttons are rejected until their group is active.
  state.objectButtonGroups = new Set([3]);
  siglusTrackHoveredButton(state, button);
  assert.equal(state.hovered, undefined);
  state.objectButtonGroups = new Set([2]);
  siglusTrackHoveredButton(state, button);
  assert.deepEqual(state.hovered, {id: 7, group: 2});
  assert.deepEqual(sounds, [[4, 'hit']]);
  // Hidden waku button neither hovers nor leaves the old hover key behind.
  const waku = new FakeEl('button');
  waku.ownerDocument = doc;
  waku.isConnected = true;
  waku.dataset.siglusWakuButton = '0:1';
  waku.dataset.siglusHoverKey = 'waku:0:1';
  waku.hidden = true;
  stage.append(waku);
  siglusTrackHoveredButton(state, waku);
  assert.equal(state.hovered, undefined);
  assert.equal(state.hoveredControlKey, undefined);
  assert.equal(paints.at(-1), 'rest', 'leaving the object button restores its rest frame');

  // Window blur forgets the stage pointer and clears hover even on a receiver
  // with its own clearInput stub.
  const wired = makeInputState();
  const controller = new AbortController();
  const skips = [];
  siglusWireDisplayInput(wired.state, {
    signal: controller.signal,
    advance: () => {},
    skip: (active) => skips.push(active),
    cancel: () => false,
    canAdvanceDialogueOnPress: () => true,
  });
  const hoverButton = objectButton(wired.doc, 8, 1, {hoverKey: 'obj:stage:1:8'});
  wired.stage.append(hoverButton);
  wired.state.objectButtonViews.set(hoverButton, {seNo: 1, paint: async () => {}});
  siglusTrackHoveredButton(wired.state, hoverButton);
  assert.deepEqual(wired.state.hovered, {id: 8, group: 1});
  wired.state.pointer = [40, 30];
  wired.doc.defaultView.fire('blur');
  assert.deepEqual(wired.state.pointer, [-1, -1], 'blur forgets the last stage pointer');
  assert.equal(wired.state.hovered, undefined, 'blur clears hover');
  assert.equal(wired.state.hoveredControlKey, undefined);
  assert.deepEqual(skips, [false]);
  // Hidden document behaves identically.
  siglusTrackHoveredButton(wired.state, hoverButton);
  wired.state.pointer = [10, 20];
  wired.doc.hidden = true;
  wired.doc.fire('visibilitychange');
  assert.deepEqual(wired.state.pointer, [-1, -1]);
  assert.equal(wired.state.hovered, undefined);
  controller.abort();

  // Real stage focus loss clears hover in the deferred reset even when the
  // receiver's clearInput stub leaves hover untouched.
  const focus = makeInputState();
  const focusController = new AbortController();
  const cleared = [];
  focus.state.hovered = {id: 7, group: 2};
  focus.state.hoveredControlKey = 'obj:stage:2:7';
  focus.state.clearInput = (reset) => cleared.push(reset);
  siglusWireDisplayInput(focus.state, {
    signal: focusController.signal,
    advance: () => {},
    skip: () => {},
    cancel: () => false,
    canAdvanceDialogueOnPress: () => true,
  });
  focus.doc.activeElement = null;
  focus.doc._hasFocus = false;
  focus.stage.fire('focusout', {relatedTarget: null});
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(cleared, [true]);
  assert.equal(focus.state.hovered, undefined);
  assert.equal(focus.state.hoveredControlKey, undefined);
  focusController.abort();
});

test('wave4 input: modal click suppression, touch/click dedup, wheel sign/threshold and right-click cancel', () => {
  const {state, doc, stage} = makeInputState();
  const log = {advance: 0, skips: [], cancels: 0};
  const controller = new AbortController();
  const wired = siglusWireDisplayInput(state, {
    signal: controller.signal,
    advance: () => log.advance++,
    skip: (active) => log.skips.push(active),
    cancel: () => {
      log.cancels++;
      return true;
    },
    canAdvanceDialogueOnPress: () => true,
  });
  // A modal/system click never advances suspended dialogue.
  state.systemInput = true;
  wired.click(plainEvent(stage, {type: 'click', button: 0, detail: 1, isTrusted: true}));
  assert.equal(log.advance, 0);
  // A click already prevented (e.g. by an overlay) is ignored too.
  state.systemInput = false;
  wired.click(
    plainEvent(stage, {
      type: 'click',
      button: 0,
      detail: 1,
      isTrusted: true,
      defaultPrevented: true,
    }),
  );
  assert.equal(log.advance, 0);
  wired.click(plainEvent(stage, {type: 'click', button: 0, detail: 1, isTrusted: true}));
  assert.equal(log.advance, 1);
  // Touch waits for the click (once per physical tap); the next click is a new tap.
  stage.fire(
    'pointerdown',
    pointerEvent(stage, {type: 'pointerdown', pointerId: 7, pointerType: 'touch'}),
  );
  assert.equal(log.advance, 1, 'touch press does not advance on pointerdown');
  stage.fire('click', {pointerId: 7});
  assert.equal(log.advance, 2, 'touch click advances once');
  stage.fire('click', {pointerId: 7});
  assert.equal(log.advance, 3, 'a separate click is a new physical advance');
  // Mouse press-advance consumes its trailing click through the capture guard.
  stage.fire(
    'pointerdown',
    pointerEvent(stage, {type: 'pointerdown', pointerId: 8, pointerType: 'mouse'}),
  );
  assert.equal(log.advance, 4, 'mouse press advances once on pointerdown');
  const trailing = plainEvent(stage, {
    type: 'click',
    button: 0,
    detail: 1,
    isTrusted: true,
    pointerId: 8,
  });
  siglusGuardPointerClick(state, trailing);
  assert.equal(trailing._stopImmediate, true, 'trailing click is consumed once');
  assert.equal(log.advance, 4, 'consumed trailing click cannot advance again');
  // Right-click cancels (not push/advance) and selection suppresses cancel.
  const right = stage.fire('contextmenu', pointerEvent(stage, {type: 'contextmenu', button: 2}));
  assert.equal(right.defaultPrevented, true);
  assert.equal(log.cancels, 1);
  const textNode = new FakeEl('span');
  state.message.append(textNode);
  doc._selection.isCollapsed = false;
  doc._selection.anchorNode = textNode;
  const selectionMenu = stage.fire(
    'contextmenu',
    pointerEvent(stage, {type: 'contextmenu', button: 2}),
  );
  assert.equal(selectionMenu.defaultPrevented, false);
  assert.equal(log.cancels, 1);
  doc._selection.isCollapsed = true;
  // Wheel ignores zero delta, accumulates signs, and preventDefaults only for modal/groups.
  stage.fire('wheel', {deltaY: 0});
  assert.equal(state.wheelDelta, 0);
  const gust = stage.fire('wheel', {deltaY: 24});
  assert.equal(gust.defaultPrevented, false);
  assert.equal(state.wheelDelta, 1);
  const up = stage.fire('wheel', {deltaY: -12});
  assert.equal(up.defaultPrevented, false);
  assert.equal(state.wheelDelta, 0);
  state.objectButtonGroups = new Set([1]);
  const grouped = stage.fire('wheel', {deltaY: 5});
  assert.equal(grouped.defaultPrevented, true);
  assert.equal(state.wheelDelta, 1);
  controller.abort();
  void wired;
});

test('wave4 input: text-input targets gate key recording, cancel/advance and release Ctrl skip', () => {
  const {state, stage} = makeInputState();
  const log = {advance: 0, skips: [], cancels: 0};
  const controller = new AbortController();
  const wired = siglusWireDisplayInput(state, {
    signal: controller.signal,
    advance: () => log.advance++,
    skip: (active) => log.skips.push(active),
    cancel: () => {
      log.cancels++;
      return true;
    },
    canAdvanceDialogueOnPress: () => true,
  });
  const key = (keyName, keyCode, type, target = stage) => ({
    type,
    key: keyName,
    keyCode,
    repeat: false,
    target,
    preventDefault() {},
  });
  // Story stage keydown arms Ctrl skip, Enter advances, Escape cancels.
  wired.key(key('Control', 17, 'keydown'));
  assert.deepEqual(log.skips, [true]);
  wired.key(key('Enter', 13, 'keydown'));
  assert.equal(log.advance, 1);
  wired.key(key('Escape', 27, 'keydown'));
  assert.equal(log.cancels, 1);
  // An editable target bypasses both native key banks; any key or release
  // there clears a still-held story skip so it cannot stick into gameplay.
  const previousInput = Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement');
  class FakeInput {}
  Object.defineProperty(globalThis, 'HTMLInputElement', {value: FakeInput, configurable: true});
  try {
    const input = new FakeInput();
    wired.key(key('a', 65, 'keydown', input));
    assert.deepEqual(log.skips, [true, false]);
    assert.equal(state.vkPressed.has(65), false, 'edit target is outside the vk bank');
    wired.key(key('Control', 17, 'keydown', input));
    wired.key(key('Enter', 13, 'keydown', input));
    wired.key(key('Escape', 27, 'keydown', input));
    wired.key(key(' ', 32, 'keydown', input));
    assert.equal(log.advance, 1, 'Enter/Space in an edit box never advance dialogue');
    assert.equal(log.cancels, 1, 'Escape in an edit box stays with the edit box');
    assert.equal(log.skips[0], true);
    assert.ok(
      log.skips.slice(1).every((active) => active === false),
      'every edit-target key event keeps story skip released',
    );
  } finally {
    if (previousInput) Object.defineProperty(globalThis, 'HTMLInputElement', previousInput);
    else delete globalThis.HTMLInputElement;
  }
  controller.abort();
});

// --- WAKU frame-action button hit/push/decide (display-message-flow) -------

function installFakeDocument(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const make = (tag) => {
    if (tag === 'canvas') {
      const el = new FakeEl('canvas');
      el.getContext = () => ({
        clearRect() {},
        drawImage() {},
        measureText: (text) => ({width: text === 'iiii' ? 10 : 40, alphabeticBaseline: 0}),
      });
      return el;
    }
    return new FakeEl(tag);
  };
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement: make,
      createTextNode: (text) => ({data: text, nodeType: 3}),
    },
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
}

test('wave4 message-flow: WAKU buttons ignore right-button push, blocked clicks, and stale hidden hover', async (t) => {
  installFakeDocument(t);
  const sounds = [];
  const activations = [];
  const hovers = [];
  const frame = (name, cut) => ({
    width: 20 + cut,
    height: 30,
    x: 1,
    y: 2,
    centerX: 3,
    centerY: 4,
    image: {},
    name,
    cut,
  });
  const state = {
    config: new Map([
      ['WAKU.000.BTN.000.TYPE', '"save"'],
      ['WAKU.000.BTN.000.FILE', '"frame00"'],
      ['WAKU.000.BTN.000.POS', '0,10,20'],
      ['WAKU.000.BTN.000.SE', '7'],
    ]),
    files: new Map([['g00/frame00.g00', {size: 1}]]),
    message: new FakeEl('div'),
    text: new FakeEl('div'),
    speaker: new FakeEl('div'),
    nativeText: {width: 0, height: 0, style: {}, getContext: () => ({})},
    stage: new FakeEl('div'),
    root: new FakeEl('div'),
    windowIndex: 0,
    defaultTextSize: 38,
    messageTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 0,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 12,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 20},
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    activateFrameAction: (action) => activations.push(action),
    onButtonSound: (seNo, kind) => sounds.push([seNo, kind]),
    enterButtonHover: (key, seNo) => hovers.push(['enter', key, seNo]),
    leaveButtonHover: (key) => hovers.push(['leave', key]),
    resource: async () => ({count: 2}),
    graphic: async (name, cut) => frame(name, cut),
    node: () => {
      const canvas = new FakeEl('canvas');
      canvas.getContext = () => ({
        clearRect() {},
        drawImage() {},
        measureText: () => ({width: 1}),
      });
      return canvas;
    },
  };
  await siglusPrepareFrameActions(state, 0);
  const entry = state.frameActionsByWaku.get(0)[0];
  const button = entry.button;
  assert.ok(button, 'interactive WAKU save button built');
  const fire = (type, event) => {
    const listener = button.listeners.find((item) => item.type === type);
    assert.ok(listener, `WAKU ${type} listener registered`);
    listener.fn(event);
  };

  fire('pointerenter');
  assert.deepEqual(hovers.at(-1), ['enter', 'waku:0:0', 7]);
  // Right/middle press must not arm push state or play the push SE.
  fire('pointerdown', {button: 2});
  assert.equal(entry.pointerState, 'hit');
  assert.deepEqual(sounds, []);
  fire('pointerdown', {button: 0});
  assert.equal(entry.pointerState, 'push');
  assert.deepEqual(sounds, [[7, 'push']]);
  fire('pointerup', {button: 2});
  assert.equal(entry.pointerState, 'push', 'right release does not restore the hit frame');
  fire('pointerup', {button: 0});
  assert.equal(entry.pointerState, 'hit');

  // A disabled/hidden button click cannot activate the frame action.
  button.disabled = true;
  let stopped = 0;
  fire('click', {stopPropagation: () => stopped++, defaultPrevented: false});
  assert.equal(activations.length, 0);
  assert.equal(stopped, 1, 'the disabled click is still kept away from the stage');
  button.disabled = false;
  // A preventing overlay click is ignored, a normal click activates and refocuses.
  fire('click', {stopPropagation() {}, defaultPrevented: true});
  assert.equal(activations.length, 0);
  fire('click', {stopPropagation() {}});
  assert.equal(activations.length, 1);
  assert.equal(state.stage.focused, true);

  // Hiding a hovered button resets pointerState so showing it later cannot show
  // a stale hit/push frame until the pointer actually enters again.
  fire('pointerenter');
  assert.equal(entry.pointerState, 'hit');
  state.messageButtonStates.set('0.0', {
    visible: false,
    posX: 0,
    posY: 0,
    repX: 0,
    repY: 0,
    patno: 0,
  });
  entry.refresh();
  assert.equal(entry.element.hidden, true);
  assert.equal(entry.pointerState, 'normal', 'hidden transition clears stale pointer state');
  state.messageButtonStates.delete('0.0');
  entry.refresh();
  assert.equal(entry.element.hidden, false);
  assert.equal(entry.pointerState, 'normal');
});

// --- Shortcut gating & cursor auto-hide ------------------------------------

function cursorState(overrides = {}) {
  return {
    game: {
      config: new Map([
        ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
        ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
      ]),
      files: new Map(),
    },
    display: {
      stage: {style: {cursor: ''}},
      pointerPosition: (axis) => (axis === 0 ? 10 : 20),
      virtualKeyState: () => 1,
      isShortcutKeyDisabled: () => false,
    },
    joypad: {active: false, state: () => 1, consumeHold: () => 0},
    shortcutDisabled: false,
    systemCallActive: false,
    historyOpen: false,
    userMessageHidden: false,
    systemMenuEnabled: true,
    mouseCursorTable: {count: 1, def: -1, entries: new Map()},
    mouseCursorNo: 0,
    mouseCursorLastMoveAt: 0,
    mouseCursorLastPointer: [10, 20],
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    ...overrides,
  };
}

test('wave4 shortcuts: hidden message, history and disabled syscom menu gate both banks', () => {
  const cfg = [
    ['SHORTCUT.CNT', '1'],
    ['SHORTCUT.000.KEY', '65'],
    ['SHORTCUT.000.COND', '0'],
    ['SHORTCUT.000.SCENE', '"menu",0'],
    ['JOYPAD.SHORTCUT.CNT', '1'],
    ['JOYPAD.SHORTCUT.000.KEY', '4'],
    ['JOYPAD.SHORTCUT.000.COND', '0'],
    ['JOYPAD.SHORTCUT.000.SCENE', '"pad",0'],
  ];
  const make = (over = {}) => cursorState({game: {config: new Map(cfg)}, ...over});
  for (const [name, over] of [
    ['hidden message', {userMessageHidden: true}],
    ['history open', {historyOpen: true}],
    ['syscom menu disabled', {systemMenuEnabled: false}],
  ]) {
    const state = make(over);
    assert.equal(keyboardShortcut(state), undefined, `${name}: keyboard bank gated`);
    assert.equal(joypadShortcut(state), undefined, `${name}: joypad bank gated`);
  }
  const open = make();
  assert.equal(keyboardShortcut(open), 'SHORTCUT.000.SCENE');
  assert.equal(joypadShortcut(open), 'JOYPAD.SHORTCUT.000.SCENE');
  // The shortcut key-disable mask only applies while the story context is live;
  // EXCALL/history clear it (native matcher 0x645a4c).
  open.display.isShortcutKeyDisabled = () => true;
  open.systemCallActive = true;
  assert.equal(keyboardShortcut(open), 'SHORTCUT.000.SCENE');
});

test('wave4 cursor: modal/history keep the idle clock fresh; syscom 332 (0x56da2d) resets it', async (t) => {
  const state = cursorState();
  state.scriptMouseCursorHideOnoff = 1;
  state.scriptMouseCursorHideTime = 1000;
  assert.equal(mouseCursorHidden(state, 1000), true, 'idle equality hides (jge 0x68cf18)');
  updateMouseCursor(state, 5000);
  assert.equal(state.display.stage.style.cursor, 'none');
  // EXCALL/modal skips hiding through 0x68cec6 and keeps the timer fresh so the
  // cursor returns for a full hide_time after the modal closes.
  state.systemCallActive = true;
  updateMouseCursor(state, 5000);
  assert.equal(state.display.stage.style.cursor, '');
  assert.equal(state.mouseCursorLastMoveAt, 5000);
  state.systemCallActive = false;
  updateMouseCursor(state, 5500);
  assert.equal(state.display.stage.style.cursor, '', 'still visible 500ms after closing');
  updateMouseCursor(state, 6000);
  assert.equal(state.display.stage.style.cursor, 'none', 'hides a full hide_time after closing');
  // History open uses the same idle clock reset (0x68ceda).
  state.historyOpen = true;
  updateMouseCursor(state, 7000);
  assert.equal(state.mouseCursorLastMoveAt, 7000);
  assert.equal(state.display.stage.style.cursor, '');
  state.historyOpen = false;
  updateMouseCursor(state, 7500);
  assert.equal(state.display.stage.style.cursor, '');

  // syscom 332 clears the input-manager idle counter; the next cursor pass
  // restores visibility instead of instantly re-hiding.
  const sys = cursorState({
    game: {
      config: new Map([
        ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
        ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
      ]),
      files: new Map(),
    },
    display: {
      stage: {style: {cursor: ''}},
      pointerPosition: (axis) => (axis === 0 ? 10 : 20),
      virtualKeyState: () => 0,
      isShortcutKeyDisabled: () => false,
      fontChoices: [],
      setMessageFont() {},
      setMessageDisplayed() {},
      setMessageFilter() {},
      setScenePaused() {},
      syncObjectButtonGroups() {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      closeMessage() {},
      capturePng: async () => new Uint8Array([1]),
      stage2: undefined,
    },
    audio: {
      level: () => 255,
      setLevel() {},
      enabled: () => true,
      setEnabled() {},
      setSoundLevel() {},
      setSoundEnabled() {},
      voiceStart() {},
      effectStart() {},
      setVoiceDuck() {},
    },
    configuration: {
      joypad: async () => {},
      screen: async () => {},
      autoMode: async () => {},
      font: async () => {},
      moviePlayer: async (current) => current,
      shareCapture: async () => {},
    },
    vm: {assign() {}, readIntList: () => [], writeIntList() {}, returnFromHostMenu() {}},
    root: {dataset: {}},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 0,
      setPresentation() {},
      setFullscreen() {},
    },
    playback: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    options: new Map(),
    screenSettings: {fullscreen: false, fullscreenLayout: 0},
    defaultScreenSettings: {fullscreen: false, fullscreenLayout: 0},
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    moviePlayer: 'wmp',
    filterColor: [0, 0, 0, 0],
    filterDefaults: [0, 0, 0, 0],
    backlog: [],
    historyPoints: new WeakMap(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pages: 0,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    userMessageHidden: false,
    messageHidden: false,
    dialogConfirmEnabled: true,
    systemMenuEnabled: true,
    mwndBtnTouchEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    globalExtraSwitches: new Map(),
    voiceMode: 0,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    lastKoeNo: -1,
    lastKoeChar: -1,
    pendingFrameWatchers: new Set(),
    pendingText: false,
    objectsDirty: false,
    timeStopped: false,
    mouseCursorNo: 0,
    pcmEvents: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    lastSelectionMessage: '',
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupActions: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    sceneCounters: new Map(),
    playTimeBase: 0n,
    persistOptions() {},
    writeSlot: async (slots, index, save) => slots.set(index, save),
    updateSlots: async (changes) => {
      for (const [slots, index, save] of changes) {
        if (save) slots.set(index, save);
        else slots.delete(index);
      }
    },
    playSystemSound: async () => {},
    loadSave: () => {},
  });
  sys.scriptMouseCursorHideOnoff = 1;
  sys.scriptMouseCursorHideTime = 1000;
  updateMouseCursor(sys, 5000);
  assert.equal(sys.display.stage.style.cursor, 'none');
  t.mock.method(performance, 'now', () => 5000);
  assert.equal(
    await siglusSyscomCommand(sys, 332, {path: [63, 332], args: [], named: []}),
    0,
    'syscom 332 is a handled zero-result command',
  );
  assert.equal(sys.mouseCursorLastMoveAt, 5000);
  updateMouseCursor(sys, 5050);
  assert.equal(sys.display.stage.style.cursor, '', 'idle reset shows the cursor again');
  updateMouseCursor(sys, 6000);
  assert.equal(sys.display.stage.style.cursor, 'none', 'timer restarts from the reset');
});

// --- Syscom msg-back open/close and return-to-menu modal cleanup -----------

function makeSyscomState(overrides = {}) {
  const state = {
    game: {
      config: new Map([
        ['SAVE.CNT', '10'],
        ['QUICK_SAVE.CNT', '3'],
        ['END_SAVE.CNT', '1'],
        ['INNER_SAVE.CNT', '2'],
      ]),
      pack: {sceneNames: ['main'], commandNames: []},
      saveKey: 'wave4-syscom',
      appendDir: 'gdir',
      appendName: 'gname',
    },
    audio: {
      level: () => 255,
      setLevel() {},
      enabled: () => true,
      setEnabled() {},
      setSoundLevel() {},
      setSoundEnabled() {},
      voiceStart() {},
      effectStart() {},
      setVoiceDuck() {},
      volume: () => 1,
    },
    display: {
      stage: {focus() {}, style: {cursor: ''}},
      fontChoices: [],
      setMessageFont() {},
      setMessageDisplayed() {},
      setMessageFilter() {},
      setScenePaused() {},
      syncObjectButtonGroups() {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      closeMessage() {},
      capturePng: async () => new Uint8Array([1]),
    },
    configuration: {
      joypad: async () => {},
      screen: async () => {},
      autoMode: async () => {},
      font: async () => {},
      moviePlayer: async (current) => current,
      shareCapture: async () => {},
    },
    vm: {
      assign() {},
      readIntList: () => [],
      writeIntList() {},
      returnFromHostScene() {},
      returnToMenu() {},
    },
    root: {dataset: {}},
    joypad: {settings: {swapAB: false, swapXY: false}, active: false},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 0,
      setPresentation() {},
      setFullscreen() {},
    },
    playback: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    options: new Map(),
    screenSettings: {fullscreen: false, fullscreenLayout: 0},
    defaultScreenSettings: {fullscreen: false, fullscreenLayout: 0},
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    moviePlayer: 'wmp',
    filterColor: [0, 0, 0, 0],
    filterDefaults: [0, 0, 0, 0],
    backlog: [],
    historyPoints: new WeakMap(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pages: 0,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    userMessageHidden: false,
    messageHidden: false,
    dialogConfirmEnabled: true,
    systemMenuEnabled: true,
    mwndBtnTouchEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    globalExtraSwitches: new Map(),
    voiceMode: 0,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    lastKoeNo: -1,
    lastKoeChar: -1,
    pendingFrameWatchers: new Set(),
    pendingText: false,
    objectsDirty: false,
    timeStopped: false,
    mouseCursorNo: 0,
    pcmEvents: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    lastSelectionMessage: '',
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupActions: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    sceneCounters: new Map(),
    playTimeBase: 0n,
    persistOptions() {},
    writeSlot: async (slots, index, save) => slots.set(index, save),
    updateSlots: async (changes) => {
      for (const [slots, index, save] of changes) {
        if (save) slots.set(index, save);
        else slots.delete(index);
      }
    },
    playSystemSound: async () => {},
    loadSave: () => {},
    ...overrides,
  };
  return state;
}

const syscom = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

test('wave4 syscom: msg_back open/close commands (0x56a669/0x56a673) honour backlog and script gates', async () => {
  const entry = {name: 'A', text: [{text: 'one'}], voices: []};
  let opened = 0;
  let closed = 0;
  const state = makeSyscomState({
    backlog: [],
    readSkipEnabled: true,
    autoEnabled: true,
    openHistory: async () => opened++,
    closeHistory: () => closed++,
  });
  // 192 -> 0x66b820: an empty backlog returns before clearing toggles.
  assert.equal(await syscom(state, 192), 0);
  assert.equal(opened, 0);
  assert.equal(state.readSkipEnabled, true);
  assert.equal(state.autoEnabled, true);
  // Script veto (+0x34e) blocks an otherwise non-empty open.
  state.backlog = [entry];
  state.scriptMsgBackDisabled = true;
  assert.equal(await syscom(state, 192), 0);
  assert.equal(opened, 0);
  assert.equal(state.readSkipEnabled, true);
  // A valid open clears read-skip/auto before displaying the backlog.
  state.scriptMsgBackDisabled = false;
  assert.equal(await syscom(state, 192), 0);
  assert.equal(opened, 1);
  assert.equal(state.readSkipEnabled, false);
  assert.equal(state.autoEnabled, false);
  // 193 -> 0x66b870: close only forwarded while the log is actually open.
  state.historyOpen = false;
  assert.equal(await syscom(state, 193), 0);
  assert.equal(closed, 0);
  state.historyOpen = true;
  assert.equal(await syscom(state, 193), 0);
  assert.equal(closed, 1);
});

test('wave4 syscom: nested modal load/return_sel/msg_back cancel preserves targets; accept unwinds host', async () => {
  const save = {title: 'S', timestamp: 10};
  let hostReturns = 0;
  let loaded;
  let soundPrompts = 0;
  let selPrompts = 0;
  let confirmResult = false;
  const state = makeSyscomState({
    systemCallActive: true,
    saves: new Map([[1, save]]),
    selectionSaves: [save],
    historyTarget: save,
    historyTargetPoint: {scene: 'main', line: 2},
    msgbackCurrentPoint: {scene: 'main', line: 1},
    loadSave: (value) => (loaded = value),
    loadConfirm: async () => {
      soundPrompts++;
      return confirmResult;
    },
    returnSelConfirm: async () => {
      selPrompts++;
      return confirmResult;
    },
    playSystemSound: async () => {},
    vm: {returnFromHostScene: () => hostReturns++},
  });
  // Cancelling load leaves every host transition field untouched.
  assert.equal(await syscom(state, 256, 1, 1, 1, 1), 0);
  assert.equal(state.selectedSave, undefined);
  assert.equal(state.pendingLoadSound, false);
  assert.equal(state.pendingLoadWipe, false);
  assert.equal(hostReturns, 0);
  assert.equal(soundPrompts, 1);
  assert.equal(loaded, undefined);
  // Cancelling return_sel keeps the selection stack intact.
  assert.equal(await syscom(state, 228, 1, 1, 1), 0);
  assert.equal(state.selectionSaves.length, 1);
  assert.equal(state.selectedSave, undefined);
  assert.equal(hostReturns, 0);
  assert.equal(selPrompts, 1);
  // Cancelling msg_back_load returns the native handled 1 but does not pin or unwind.
  assert.equal(await syscom(state, 310, 1, 1, 1), 1);
  assert.equal(state.selectedSave, undefined);
  assert.deepEqual(state.msgbackCurrentPoint, {scene: 'main', line: 1});
  assert.equal(state.pendingLoadSound, false);
  assert.equal(hostReturns, 0);

  // Accepting each nested modal unwinds the host scene through selectedSave
  // instead of loading synchronously inside the EXCALL frame.
  confirmResult = true;
  assert.equal(await syscom(state, 256, 1, 1, 1, 1), 0);
  assert.equal(state.selectedSave, save);
  assert.equal(state.pendingLoadSound, true);
  assert.equal(state.pendingLoadWipe, true);
  assert.equal(state.loaded, undefined);
  assert.equal(hostReturns, 1);
  state.selectedSave = undefined;
  state.pendingLoadSound = false;
  state.pendingLoadWipe = false;
  assert.equal(await syscom(state, 228, 1, 1, 1), 0);
  assert.equal(state.selectionSaves.length, 0);
  assert.equal(state.selectedSave, save);
  assert.equal(state.pendingLoadWipe, true);
  assert.equal(hostReturns, 2);
  state.selectedSave = undefined;
  state.pendingLoadSound = false;
  state.pendingLoadWipe = false;
  assert.equal(await syscom(state, 310, 1, 1, 1), 1);
  assert.equal(state.selectedSave, save);
  assert.equal(state.pendingLoadSound, true);
  assert.equal(state.pendingLoadWipe, true);
  assert.deepEqual(state.msgbackCurrentPoint, {scene: 'main', line: 2});
  assert.equal(hostReturns, 3);
});

test('wave4 syscom: return_to_menu (235) confirm clears nested modal targets and group props; cancel preserves', async () => {
  const save = {title: 'S', timestamp: 10};
  const sounds = [];
  let released = 0;
  let menuReturns = 0;
  let confirmed = false;
  const makeProgress = () =>
    makeSyscomState({
      systemCallActive: true,
      selectedSave: save,
      historyTarget: save,
      historyTargetPoint: {scene: 'main', line: 4},
      msgbackCurrentPoint: {scene: 'main', line: 4},
      pendingLoadSound: true,
      pendingLoadWipe: false,
      groupProps: new Map([
        ['38.6.-1.0.8', 7],
        ['65.1.6.-1.0.14', 2],
      ]),
      activeGroups: new Set([3]),
      cancelGroups: new Set([4]),
      groupCancelSe: new Map([[4, 2]]),
      backButtonGroups: new Map([[5, true]]),
      decisions: new Map([[3, 1]]),
      lastGroupResults: new Map([[3, 1]]),
      lastGroupActions: new Map([[3, 1]]),
      groupHitNos: new Map([[3, 1]]),
      groupPushedNos: new Map([[3, 1]]),
      readSkipEnabled: true,
      autoSkipEnabled: true,
      autoEnabled: true,
      userMessageHidden: true,
      savePoint: {title: 'Point'},
      selectionSaves: [save],
      pcmEvents: new Map([[1, {cancel() {}}]]),
      frameActions: new Map([['fa', {path: [38]}]]),
      frameActionCounters: new Map([['fa', {}]]),
      pendingButtonCalls: [{scene: 'main', command: '$b'}],
      releaseSystemObjects: async () => released++,
      returnMenuConfirm: async () => confirmed,
      playSystemSound: async (id) => sounds.push(id),
      vm: {returnToMenu: () => menuReturns++},
    });
  const cancelled = makeProgress();
  confirmed = false;
  assert.equal(await syscom(cancelled, 235, 1, 1, 0), 0);
  assert.equal(released, 0);
  assert.equal(menuReturns, 0);
  assert.equal(cancelled.selectedSave, save);
  assert.equal(cancelled.historyTarget, save);
  assert.deepEqual(cancelled.historyTargetPoint, {scene: 'main', line: 4});
  assert.deepEqual(cancelled.msgbackCurrentPoint, {scene: 'main', line: 4});
  assert.equal(cancelled.pendingLoadSound, true);
  assert.equal(cancelled.groupProps.size, 2);
  assert.equal(cancelled.readSkipEnabled, true);
  assert.deepEqual(sounds, []);

  const accepted = makeProgress();
  confirmed = true;
  assert.equal(await syscom(accepted, 235, 1, 1, 0), 0);
  assert.equal(released, 1);
  assert.equal(menuReturns, 1);
  assert.deepEqual(sounds, [6]);
  assert.equal(accepted.selectedSave, undefined, 'nested host selection target cleared');
  assert.equal(accepted.historyTarget, undefined);
  assert.equal(accepted.historyTargetPoint, undefined);
  assert.equal(accepted.msgbackCurrentPoint, undefined);
  assert.equal(accepted.pendingLoadSound, false);
  assert.equal(accepted.pendingLoadWipe, false, 'arg2=0 leaves the return wipe unarmed');
  assert.equal(accepted.groupProps.size, 0, 'per-group order/layer/cancel priority reinit');
  assert.equal(accepted.activeGroups.size, 0);
  assert.equal(accepted.backButtonGroups.size, 0);
  assert.equal(accepted.readSkipEnabled, false);
  assert.equal(accepted.autoEnabled, false);
  assert.equal(accepted.userMessageHidden, false);
  assert.equal(accepted.savePoint, undefined);
  assert.equal(accepted.selectionSaves.length, 1, 'menu reset stage clears selection later');
});
