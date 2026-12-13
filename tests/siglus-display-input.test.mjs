import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  createSiglusMouseKeyState,
  readSiglusVirtualKeyState,
} from '../dist/engines/siglus/input-state.js';
import {measureSiglusFlick} from '../dist/engines/siglus/flick.js';
import {siglusButtonHitPath as graphicsButtonHitPath} from '../dist/engines/siglus/display-graphics.js';
import {
  buttonState as aliasButtonState,
  clearInput as aliasClearInput,
  sampleInput as aliasSampleInput,
  siglusButtonHitPath,
  siglusButtonState,
  siglusClearInput,
  siglusClearKeyInput,
  siglusClearMouseInput,
  siglusConsumePointer,
  siglusDisplayButtonHitPath,
  siglusEnterButtonHover,
  siglusGuardPointerClick,
  siglusHandleStageFocusOut,
  siglusHasTextSelection,
  siglusLeaveButtonHover,
  siglusMovePointer,
  siglusPointerConsumed,
  siglusPreserveStageFocus,
  siglusRecordKeyInput,
  siglusRecordReleaseGesture,
  siglusSampleInput,
  siglusSampleKeyInput,
  siglusSampleMouseInput,
  siglusSyncHoverAfterDomUpdate,
  siglusSyncObjectButtonGroups,
  siglusTrackHoveredButton,
  siglusTrackPointer,
  siglusWireDisplayInput,
  trackPointer as aliasTrackPointer,
  wireDisplayInput as aliasWireDisplayInput,
} from '../dist/engines/siglus/display-input.js';
import {
  SiglusDisplay,
  siglusButtonState as displayButtonState,
  siglusClearInput as displayClearInput,
  siglusHandleStageFocusOut as displayHandleStageFocusOut,
  siglusSampleInput as displaySampleInput,
  siglusTrackPointer as displayTrackPointer,
  siglusWireDisplayInput as displayWireDisplayInput,
} from '../dist/engines/siglus/display.js';

// Isolated display-input suite (slice 19): the DOM pointer/keyboard/focus/
// hover manager extracted from display.ts. Leaf functions take the display
// state directly; SiglusDisplay delegates keep the original method names
// for plain-object `.call()` receivers. No game assets are rendered.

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
    this.children = [];
    this.parent = null;
    this.listeners = [];
    this.ownerDocument = null;
    this.isConnected = false;
    this.inert = false;
    this.disabled = false;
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
  focus() {
    this.focusCount = (this.focusCount ?? 0) + 1;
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

function makeState(overrides = {}) {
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
  Object.assign(button.dataset, extra.dataset ?? {});
  if (extra.hoverKey !== undefined) button.dataset.siglusHoverKey = extra.hoverKey;
  if (extra.disabled) button.disabled = true;
  if (extra.inert) button.inert = true;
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

// --- PE contracts: native leaves the extracted sampling/clearing mirrors ---

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBin = corpus.binaries.find((entry) => entry.id === 'anemoi');
const exePath = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBin.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exePath);

function openAnemoi() {
  const bytes = fs.readFileSync(exePath);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, length) => image.fileOffset(va - Number(image.imageBase), length);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  const bytesAt = (va, size) => [...bytes.subarray(offset(va, size), offset(va, size) + size)];
  return {bytes, offset, u32, bodyHash, bytesAt};
}

test(
  'display-input: native clear/sample leaves and hit-state leaf match the PE',
  {skip: exeOptional},
  () => {
    const {u32, bodyHash, bytesAt} = openAnemoi();
    // mouse.clear 0x6c0a10 (ret 0x6c0b5f), mouse.next 0x6c0b60 (ret 0x6c0b93),
    // keylist.clear 0x6c0ba0 (ret 0x6c0bfe), keylist.next 0x6c0c00 (ret 0x6c0cc6),
    // input.clear 0x6c0e20 (ret 0x6c0e8e), hit-state leaf 0x689020 (ret 0x689061).
    assert.equal(
      bodyHash(0x6c0a10, 0x150),
      '57b0565313209737285167816308d4c416ba1d7a4214c4a21295dfafb69f276d',
    );
    assert.equal(
      bodyHash(0x6c0b60, 0x34),
      '7f1b707175ac20eb63a5fc6c7a09df9970d01d4f8a71913e42d9d1730f450b5a',
    );
    assert.equal(
      bodyHash(0x6c0ba0, 0x5f),
      '7d24f9dab1703e4205592c764bb777dd3fc41130c577a4bbce119e64ab23e1e0',
    );
    assert.equal(
      bodyHash(0x6c0c00, 0xc7),
      '582af6a0f6f9633039d4c15f66645c4bb5dc292be4998c3e7b101a1edb540393',
    );
    assert.equal(
      bodyHash(0x6c0e20, 0x6f),
      '32e159854ae1464795bce10b02f904ee61d67ee396e1184ea6ad4900dce78aa6',
    );
    assert.equal(
      bodyHash(0x689020, 0x44),
      'c00c773fbdb38ce20b0b1426590820483456b80c581f364acfa9414501febbd8',
    );
    // mouse.next calls the 0x6c0670 sampler three times (rel32 at 0x6c0b67/6f/7a).
    for (const [callAt, next] of [
      [0x6c0b67, 0x6c0b6b],
      [0x6c0b6f, 0x6c0b73],
      [0x6c0b7a, 0x6c0b7e],
    ])
      assert.equal(next + (u32(callAt) | 0), 0x6c0670);
    // input.clear calls mouse.clear (0x6c0e23) then keylist.clear (0x6c0e2e).
    assert.equal(0x6c0e28 + (u32(0x6c0e24) | 0), 0x6c0a10);
    assert.equal(0x6c0e33 + (u32(0x6c0e2f) | 0), 0x6c0ba0);
    // Draw-time hit/push reads fall through to the 0x689020 leaf (call at 0x602874).
    assert.equal(0x602879 + (u32(0x602875) | 0), 0x689020);
    // 0x68902c cmp edx,-1 gates the no-hit return; 0x6c0cd9 test edx,0x40000000
    // exits key-down recording for autorepeat.
    assert.deepEqual(bytesAt(0x68902c, 3), [0x83, 0xfa, 0xff]);
    assert.deepEqual(bytesAt(0x6c0cd9, 6), [0xf7, 0xc2, 0x00, 0x00, 0x00, 0x40]);
  },
);

// --- Module surface: re-exports and prototype delegates ---

test('display-input: display.ts re-exports the extracted leaves and keeps prototype delegates', () => {
  assert.equal(displayButtonState, siglusButtonState);
  assert.equal(displayClearInput, siglusClearInput);
  assert.equal(displayHandleStageFocusOut, siglusHandleStageFocusOut);
  assert.equal(displaySampleInput, siglusSampleInput);
  assert.equal(displayTrackPointer, siglusTrackPointer);
  assert.equal(displayWireDisplayInput, siglusWireDisplayInput);
  assert.equal(siglusButtonHitPath, graphicsButtonHitPath);
  for (const name of [
    'handleStageFocusOut',
    'preserveStageFocus',
    'hasTextSelection',
    'trackPointer',
    'movePointer',
    'trackHoveredButton',
    'enterButtonHover',
    'leaveButtonHover',
    'syncHoverAfterDomUpdate',
    'buttonState',
    'syncObjectButtonGroups',
    'consumePointer',
    'pointerConsumed',
    'guardPointerClick',
    'recordReleaseGesture',
    'clearMouseInput',
    'clearKeyInput',
    'clearInput',
    'recordKeyInput',
    'sampleMouseInput',
    'sampleKeyInput',
    'sampleInput',
    'buttonHitPath',
  ])
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `prototype.${name}`);
  assert.equal(aliasButtonState, siglusButtonState);
  assert.equal(aliasClearInput, siglusClearInput);
  assert.equal(aliasSampleInput, siglusSampleInput);
  assert.equal(aliasTrackPointer, siglusTrackPointer);
  assert.equal(aliasWireDisplayInput, siglusWireDisplayInput);
});

test('display-input: prototype delegates work on plain-object .call() receivers', () => {
  const {state, stage} = makeState();
  const proto = SiglusDisplay.prototype;
  state.hovered = {id: 3, group: 2};
  state.pressed = {id: 4, group: 2};
  assert.equal(proto.buttonState.call(state, 2, false), 3);
  assert.equal(proto.buttonState.call(state, 2, true), 4);
  assert.equal(proto.buttonState.call(state, 9, false), -1);

  // enter/leave hover through the prototype on a bare receiver (audit pattern).
  const sounds = [];
  const bare = Object.assign(Object.create(proto), {
    hoveredControlKey: undefined,
    onButtonSound: (seNo, kind) => sounds.push([seNo, kind]),
  });
  bare.enterButtonHover('obj:0:1', 5);
  bare.enterButtonHover('obj:0:1', 5);
  assert.deepEqual(sounds, [[5, 'hit']]);

  // handleStageFocusOut honours an own clearInput stub on a bare receiver.
  const cleared = [];
  const focusLog = [];
  const plain = {stage, clearInput: (reset) => cleared.push(reset)};
  proto.handleStageFocusOut.call(plain, {relatedTarget: null}, (active) => focusLog.push(active));
  assert.deepEqual(cleared, [], 'microtask has not run yet');

  // record/sample through the prototype with only the vk bank populated.
  const kb = Object.assign(Object.create(proto), {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
    wheelDelta: 0,
    sampledWheel: 0,
  });
  assert.equal(kb.recordKeyInput({keyCode: 65, type: 'keydown'}), 65);
  kb.sampleInput();
  assert.equal(kb.virtualKeyState(65, 1), 1);
});

// --- Pointer tracking ---

test('display-input: trackPointer truncates stage coordinates and re-hit-tests vanished targets', () => {
  const {state, doc, stage} = makeState();
  stage._rect = {left: 100, top: 50, width: 640, height: 360};
  const rel = (x, y) => ({
    clientX: x,
    clientY: y,
    type: 'pointermove',
    target: stage,
  });
  siglusTrackPointer(state, rel(261.9, 51.9));
  assert.deepEqual(state.pointer, [323, 3], 'trunc toward zero in stage space (scale 2)');
  siglusTrackPointer(state, rel(90, 40));
  assert.deepEqual(state.pointer, [-20, -20]);

  // Target is the stage itself: elementFromPoint supplies the hovered button.
  const button = objectButton(doc, 7, 2);
  stage.append(button);
  doc.elementFromPoint = () => button;
  siglusTrackPointer(state, rel(100, 50));
  assert.deepEqual(state.hovered, {id: 7, group: 2});

  // pointerup over a non-button retargets via hit test as well.
  const other = objectButton(doc, 9, 2);
  stage.append(other);
  doc.elementFromPoint = () => other;
  siglusTrackPointer(state, {...rel(100, 50), type: 'pointerup', target: stage});
  assert.deepEqual(state.hovered, {id: 9, group: 2});

  // No hit under the point: hover clears when the target was the stage.
  doc.elementFromPoint = () => null;
  siglusTrackPointer(state, rel(100, 50));
  assert.equal(state.hovered, undefined);
});

test('display-input: movePointer truncates via |0 and hit-tests in client space', () => {
  const {state, doc, stage} = makeState();
  stage._rect = {left: 10, top: 20, width: 640, height: 360};
  const button = objectButton(doc, 1, 0);
  stage.append(button);
  let seen = null;
  doc.elementFromPoint = (x, y) => {
    seen = [x, y];
    return button;
  };
  siglusMovePointer(state, 10.9, -5.5);
  assert.deepEqual(state.pointer, [10, -5], 'stored pointer truncates via |0');
  // The hit test itself uses the raw arguments, exactly as the pre-extraction
  // delegate did (callers pass already-truncated script values).
  assert.deepEqual(seen, [10 + (10.9 * 640) / 1280, 20 + (-5.5 * 360) / 720]);
  assert.deepEqual(state.hovered, {id: 1, group: 0});

  doc.elementFromPoint = () => null;
  siglusMovePointer(state, 0, 0);
  assert.equal(state.hovered, undefined);
});

// --- Button hover / hit-push paint ---

test('display-input: trackHoveredButton paints rest/hit/push like native 0x689020 reads', () => {
  const {state, doc, stage} = makeState();
  const paints = [];
  const sounds = [];
  state.onButtonSound = (seNo, kind) => sounds.push([seNo, kind]);
  const mk = (id, group) => {
    const button = objectButton(doc, id, group, {hoverKey: `obj:stage:${group}:${id}`});
    stage.append(button);
    state.objectButtonViews.set(button, {
      seNo: 6,
      paint: async (s) => paints.push([id, s]),
    });
    return button;
  };
  const first = mk(2, 0);
  const second = mk(3, 0);

  siglusTrackHoveredButton(state, first);
  assert.deepEqual(state.hovered, {id: 2, group: 0});
  assert.deepEqual(paints, [[2, 'hit']], 'unpressed hover paints hit');
  assert.deepEqual(sounds, [[6, 'hit']], 'hover key entered once');

  // Stationary re-track: no repaint, no second sound.
  siglusTrackHoveredButton(state, first);
  assert.deepEqual(paints, [[2, 'hit']]);
  assert.deepEqual(sounds, [[6, 'hit']]);

  // Pressed + hovered paints push (native push state 2 at 0x689050).
  state.pressed = {id: 3, group: 0};
  siglusTrackHoveredButton(state, second);
  assert.deepEqual(paints, [
    [2, 'hit'],
    [2, 'rest'],
    [3, 'push'],
  ]);
  assert.deepEqual(sounds, [
    [6, 'hit'],
    [6, 'hit'],
  ]);

  // Leaving to empty stage restores rest and clears the hover key.
  siglusTrackHoveredButton(state, null);
  assert.equal(state.hovered, undefined);
  assert.equal(state.hoveredObjectButton, undefined);
  assert.equal(state.hoveredControlKey, undefined);
  assert.deepEqual(paints.at(-1), [3, 'rest']);
});

test('display-input: disabled and inert buttons never hover; waku buttons do not set object hover', () => {
  const {state, doc, stage} = makeState();
  const disabled = objectButton(doc, 1, 0, {disabled: true});
  stage.append(disabled);
  siglusTrackHoveredButton(state, disabled);
  assert.equal(state.hovered, undefined);
  assert.equal(state.hoveredObjectButton, undefined);

  const inertBtn = objectButton(doc, 2, 0, {inert: true});
  stage.append(inertBtn);
  siglusTrackHoveredButton(state, inertBtn);
  assert.equal(state.hovered, undefined);

  const waku = new FakeEl('button');
  waku.ownerDocument = doc;
  waku.isConnected = true;
  waku.dataset.siglusWakuButton = '4:9';
  waku.dataset.siglusHoverKey = 'waku:4:9';
  stage.append(waku);
  siglusTrackHoveredButton(state, waku);
  assert.equal(state.hovered, undefined, 'waku hit does not become object-button hover');
  assert.equal(state.hoveredObjectButton, undefined);

  // Moving from an object button to a different (waku) control key clears the
  // old hover key even though no enter fires for the waku hit, so returning
  // to the object button plays its hit sound again.
  const sounds = [];
  state.onButtonSound = (seNo, kind) => sounds.push([seNo, kind]);
  const objBtn = objectButton(doc, 8, 0, {hoverKey: 'obj:stage:0:8'});
  stage.append(objBtn);
  state.objectButtonViews.set(objBtn, {seNo: 3, paint: async () => {}});
  siglusTrackHoveredButton(state, objBtn);
  assert.equal(state.hoveredControlKey, 'obj:stage:0:8');
  siglusTrackHoveredButton(state, waku);
  assert.equal(state.hoveredControlKey, undefined, 'different control key clears the old key');
  siglusTrackHoveredButton(state, objBtn);
  assert.deepEqual(sounds, [
    [3, 'hit'],
    [3, 'hit'],
  ]);
});

test('display-input: enter/leave hover dedups sounds across layer rebuilds', () => {
  const {state} = makeState();
  const sounds = [];
  state.onButtonSound = (seNo, kind) => sounds.push([seNo, kind]);
  siglusEnterButtonHover(state, 'obj:0:1', 0);
  siglusEnterButtonHover(state, 'obj:0:1', 0);
  assert.deepEqual(sounds, [[0, 'hit']]);
  assert.equal(state.hoveredControlKey, 'obj:0:1');

  // Negative / undefined seNo still claims the key without a sound.
  siglusEnterButtonHover(state, 'obj:0:2', -1);
  assert.deepEqual(sounds, [[0, 'hit']]);
  assert.equal(state.hoveredControlKey, 'obj:0:2');
  siglusEnterButtonHover(state, 'obj:0:3', undefined);
  assert.equal(state.hoveredControlKey, 'obj:0:3');

  // Detached / inert leaves are synthetic rebuild noise and keep the key.
  siglusLeaveButtonHover(state, 'obj:0:3', {isConnected: false, closest: () => null});
  assert.equal(state.hoveredControlKey, 'obj:0:3');
  siglusLeaveButtonHover(state, 'obj:0:3', {
    isConnected: true,
    closest: (sel) => (sel === '[inert]' ? {} : null),
  });
  assert.equal(state.hoveredControlKey, 'obj:0:3');

  // Live leave with a mismatched key keeps the current key; matching clears.
  const live = {isConnected: true, closest: () => null};
  siglusLeaveButtonHover(state, 'obj:0:other', live);
  assert.equal(state.hoveredControlKey, 'obj:0:3');
  siglusLeaveButtonHover(state, 'obj:0:3', live);
  assert.equal(state.hoveredControlKey, undefined);
});

test('display-input: buttonState reports hovered/pressed id per group or -1', () => {
  const {state} = makeState();
  state.hovered = {id: 5, group: 1};
  state.pressed = {id: 6, group: 2};
  assert.equal(siglusButtonState(state, 1, false), 5);
  assert.equal(siglusButtonState(state, 1, true), -1);
  assert.equal(siglusButtonState(state, 2, true), 6);
  assert.equal(siglusButtonState(state, 2, false), -1);
  assert.equal(siglusButtonState(state, 99, false), -1);
  state.hovered = undefined;
  assert.equal(siglusButtonState(state, 1, false), -1);
});

test('display-input: syncHoverAfterDomUpdate re-hit-tests under a stationary pointer', () => {
  const {state, doc, stage} = makeState();
  const button = objectButton(doc, 4, 1);
  stage.append(button);
  stage._rect = {left: 0, top: 0, width: 1280, height: 720};
  doc.elementFromPoint = () => button;
  state.pointer = [40, 30];
  siglusSyncHoverAfterDomUpdate(state);
  assert.deepEqual(state.hovered, {id: 4, group: 1});

  // Pointer outside the stage clears hover without a hit test.
  doc.elementFromPoint = () => assert.fail('must not hit-test for negative pointer');
  state.pointer = [-1, 30];
  siglusSyncHoverAfterDomUpdate(state);
  assert.equal(state.hovered, undefined);

  // Zero-size bounds bail out leaving state untouched.
  state.hovered = {id: 4, group: 1};
  stage._rect = {left: 0, top: 0, width: 0, height: 720};
  state.pointer = [40, 30];
  siglusSyncHoverAfterDomUpdate(state);
  assert.deepEqual(state.hovered, {id: 4, group: 1});

  // Missing pointer (bare receiver) is a no-op.
  const bare = {...state, pointer: undefined};
  siglusSyncHoverAfterDomUpdate(bare);
});

test('display-input: syncObjectButtonGroups inerts inactive groups and drops stale hover', () => {
  const {state, doc, stage} = makeState();
  const active = objectButton(doc, 1, 4);
  const inactive = objectButton(doc, 2, 0);
  stage.append(active, inactive);
  state.hovered = {id: 2, group: 0};
  state.hoveredControlKey = 'obj:0:2';
  siglusSyncObjectButtonGroups(state, new Set([4]));
  assert.equal(active.inert, false);
  assert.equal(inactive.inert, true);
  assert.equal(state.hovered, undefined, 'hover in a removed group is dropped');
  assert.equal(state.hoveredControlKey, undefined, 'obj hover key is dropped with its group');

  // A non-obj hover key survives group removal (stub the trailing hover sync
  // so only the group-removal rule is exercised here).
  state.hovered = {id: 2, group: 0};
  state.hoveredControlKey = 'waku:1:2';
  state.syncHoverAfterDomUpdate = () => {};
  siglusSyncObjectButtonGroups(state, new Set([4]));
  assert.equal(state.hovered, undefined);
  assert.equal(state.hoveredControlKey, 'waku:1:2');
  delete state.syncHoverAfterDomUpdate;

  // Own-property syncHover stub is honoured by the leaf dispatch.
  let synced = 0;
  const stubbed = {...makeState().state, syncHoverAfterDomUpdate: () => synced++};
  stubbed.stage.querySelectorAll = () => [];
  siglusSyncObjectButtonGroups(stubbed, new Set());
  assert.equal(synced, 1);
});

// --- Focus / blur / selection ---

test('display-input: hasTextSelection only for a live selection anchored in the message', () => {
  const {state, doc, message} = makeState();
  assert.equal(siglusHasTextSelection(state), false, 'collapsed selection');
  const textNode = new FakeEl('span');
  message.append(textNode);
  doc._selection.isCollapsed = false;
  doc._selection.anchorNode = textNode;
  assert.equal(siglusHasTextSelection(state), true);
  const outside = new FakeEl('span');
  doc._selection.anchorNode = outside;
  assert.equal(siglusHasTextSelection(state), false, 'anchor outside the message');
  const original = doc.getSelection;
  doc.getSelection = () => null;
  assert.equal(siglusHasTextSelection(state), false, 'no selection object');
  doc.getSelection = original;
});

test('display-input: preserveStageFocus refocuses only when focus was inside and leaves', () => {
  const {state, doc, stage} = makeState();
  const kid = new FakeEl('button');
  stage.append(kid);
  doc.activeElement = kid;
  siglusPreserveStageFocus(state, () => {
    doc.activeElement = doc.body ?? null;
  });
  assert.equal(stage.focusCount, 1, 'focus lost during mutation is restored to the stage');
  assert.equal(doc.activeElement, stage);

  stage.focusCount = 0;
  doc.activeElement = kid;
  siglusPreserveStageFocus(state, () => {
    doc.activeElement = stage.children[0];
  });
  assert.equal(stage.focusCount ?? 0, 0, 'focus stayed inside: no refocus');

  stage.focusCount = 0;
  doc.activeElement = null;
  siglusPreserveStageFocus(state, () => {
    doc.activeElement = kid;
  });
  assert.equal(stage.focusCount ?? 0, 0, 'no focus before: nothing to preserve');
});

test('display-input: focusout resets only on real stage focus loss, deferred one microtask', async () => {
  const {state, doc, stage} = makeState();
  const inner = new FakeEl('button');
  stage.append(inner);
  const events = [];
  state.clearInput = (reset) => events.push(['clear', reset]);
  const skip = (active) => events.push(['skip', active]);

  // Related target inside the stage: synchronous return, nothing queued.
  siglusHandleStageFocusOut(state, {relatedTarget: inner}, skip);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, []);

  // Related target outside, but focus synchronously restored inside: no reset.
  doc.activeElement = stage;
  siglusHandleStageFocusOut(state, {relatedTarget: null}, skip);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, [], 'synchronous restoration preserves held input');

  // Real loss: document without focus and active element outside.
  doc.activeElement = null;
  doc._hasFocus = false;
  siglusHandleStageFocusOut(state, {relatedTarget: null}, skip);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, [
    ['skip', false],
    ['clear', true],
  ]);

  // Aborted signal suppresses the deferred reset entirely.
  events.length = 0;
  state.signal = AbortSignal.abort();
  state.clearInput = (reset) => events.push(['clear', reset]);
  siglusHandleStageFocusOut(state, {relatedTarget: null}, skip);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, []);
});

// --- Sampling and clearing (native 0x6c0a10/0x6c0ba0/0x6c0b60/0x6c0c00/0x6c0e20) ---

test('display-input: sampleMouseInput/sampleKeyInput/sampleInput advance one frame each', () => {
  const {state} = makeState();
  state.keys[0].pending.push(true, false);
  state.wheelDelta = 3;
  siglusRecordKeyInput(state, {keyCode: 65, type: 'keydown', target: null});
  assert.equal(readSiglusVirtualKeyState(state, 65, 1), 0, 'pending edge invisible pre-sample');

  siglusSampleInput(state);
  assert.equal(state.keys[0].edge, true, 'mouse down edge sampled');
  assert.equal(state.keys[0].down, true);
  assert.equal(state.sampledWheel, 3, 'wheel delta sampled into sampledWheel');
  assert.equal(state.wheelDelta, 0);
  assert.equal(readSiglusVirtualKeyState(state, 65, 1), 1, 'key down edge sampled by sampleInput');
  assert.equal(readSiglusVirtualKeyState(state, 65, 1), 1, 'edge stays readable within the frame');

  siglusSampleMouseInput(state);
  assert.equal(state.keys[0].edge, false, 'release edge on the next mouse sample');
  assert.equal(state.sampledWheel, 0);

  siglusSampleKeyInput(state);
  assert.equal(readSiglusVirtualKeyState(state, 65, 1), 0, 'key edge clears on the next sample');
  assert.equal(readSiglusVirtualKeyState(state, 65, 6), 1, 'held key state persists');
});

test('display-input: recordKeyInput tracks down/up independently of mouse keys (0x6c0cd0 autorepeat)', () => {
  const {state} = makeState();
  assert.equal(siglusRecordKeyInput(state, {keyCode: 32, type: 'keydown', target: null}), 32);
  assert.equal(state.vkDown.has(32), true);
  assert.equal(state.vkPressed.has(32), true);
  assert.equal(state.keys[0].down, false, 'keyboard recording never touches mouse state');

  // Autorepeat keydown: vk still returned, but no fresh pressed edge is queued.
  state.vkPressed.clear();
  siglusRecordKeyInput(state, {keyCode: 32, type: 'keydown', target: null, repeat: true});
  assert.equal(state.vkPressed.has(32), false, 'repeat exits before the 0x6c0710 leaf');

  siglusRecordKeyInput(state, {keyCode: 32, type: 'keyup', target: null});
  assert.equal(state.vkDown.has(32), false);
  assert.equal(state.vkReleased.has(32), true);

  assert.equal(siglusRecordKeyInput(state, {keyCode: 0, type: 'keydown', target: null}), 0);
});

test('display-input: clearMouseInput(false) clears edges/wheel but keeps held pointers and flick data', () => {
  const {state} = makeState();
  state.keys[0].pending.push(true);
  state.keys[0].down = true;
  state.keys[0].flickActive = true;
  state.keys[0].flick = measureSiglusFlick(480, 0, 10);
  state.keys[0].hold.accum = 42;
  state.wheelDelta = -2;
  state.sampledWheel = -2;
  state.buttonPointers.set(0, 11);
  state.pressed = {id: 1, group: 0};
  let resets = 0;
  state.onMouseReset = () => resets++;

  siglusClearMouseInput(state, false);
  assert.deepEqual(state.keys[0].pending, []);
  assert.equal(state.keys[0].edge, undefined);
  assert.equal(state.keys[0].hold.accum, 0, 'hold accumulators zeroed (0x6c0a10)');
  assert.equal(state.wheelDelta, 0);
  assert.equal(state.sampledWheel, 0);
  assert.equal(state.keys[0].down, true, 'non-reset clear keeps the down flag');
  assert.equal(state.keys[0].flickActive, true, 'non-reset clear keeps flick history (+0x30)');
  assert.equal(state.buttonPointers.get(0), 11, 'tracked pointer kept without reset');
  assert.deepEqual(state.pressed, {id: 1, group: 0});
  assert.equal(siglusPointerConsumed(state, 11), false);
  assert.equal(resets, 0);
});

test('display-input: clearMouseInput(true) browser reset consumes the trailing click and drops flick', () => {
  const {state, stage} = makeState();
  let resets = 0;
  state.onMouseReset = () => resets++;
  state.buttonPointers.set(0, 21);
  state.pressed = {id: 2, group: 0};
  state.hovered = {id: 2, group: 0};
  state.heldButton = {
    pointerId: 21,
    pushKeep: 1,
    element: stage,
    target: {id: 2, group: 0},
    release() {},
  };
  state.keys[0].flickActive = true;
  state.keys[0].flick = measureSiglusFlick(480, 0, 10);
  state.keys[0].down = true;

  siglusClearMouseInput(state, true);
  assert.equal(
    siglusPointerConsumed(state, 21),
    true,
    'trailing click of the reset press is consumed',
  );
  assert.equal(state.buttonPointers.size, 0);
  assert.equal(state.heldButton, undefined);
  assert.equal(state.pressed, undefined);
  assert.equal(state.hovered, undefined, 'hover cleared by the reset');
  assert.equal(resets, 1);
  assert.equal(state.keys[0].down, false, 'browser reset drops the down flag');
  assert.equal(state.keys[0].flickActive, false);
  assert.equal(state.keys[0].flick, undefined);

  // Without a tracked button pointer, the held button pointer is consumed instead.
  const second = makeState().state;
  second.heldButton = {
    pointerId: 33,
    pushKeep: 0,
    element: second.stage,
    target: {id: 1, group: 0},
    release() {},
  };
  siglusClearMouseInput(second, true);
  assert.equal(siglusPointerConsumed(second, 33), true);
});

test('display-input: clearKeyInput/clearInput mirror input.clear at 0x6c0e20 over both banks', () => {
  const {state} = makeState();
  const seed = () => {
    state.vkDown = new Set([65]);
    state.vkPressed = new Set([66]);
    state.vkReleased = new Set([67]);
    state.vkSampledPressed = new Set([68]);
    state.vkSampledReleased = new Set([69]);
    state.vkHolds = new Map([[65, {accum: 9, state: 1, downFlag: 1, lastRotate: 5}]]);
    state.keys[0].pending.push(true);
    state.wheelDelta = 4;
  };

  seed();
  siglusClearKeyInput(state, false);
  assert.equal(state.vkPressed.size, 0);
  assert.equal(state.vkSampledPressed.size, 0);
  assert.equal(state.vkDown.has(65), true, 'non-reset key clear keeps held keys');
  assert.equal(state.vkHolds.get(65).accum, 0, 'hold fields zeroed across the bank');

  seed();
  siglusClearKeyInput(state, true);
  assert.equal(state.vkDown.size, 0, 'reset key clear drops held keys');

  seed();
  siglusClearInput(state, false);
  assert.deepEqual(state.keys[0].pending, [], 'input.clear clears mouse edges too');
  assert.equal(state.wheelDelta, 0);
  assert.equal(state.vkDown.has(65), true);
  assert.equal(state.vkPressed.size, 0, 'input.clear clears keyboard edges');

  seed();
  state.buttonPointers.set(0, 44);
  siglusClearInput(state, true);
  assert.equal(state.vkDown.size, 0);
  assert.equal(siglusPointerConsumed(state, 44), true);

  // Own-property clearMouseInput stub is honoured by siglusClearInput dispatch.
  let mouseClears = 0;
  const stubbed = {...makeState().state, clearMouseInput: () => mouseClears++};
  stubbed.vkPressed = new Set([65]);
  siglusClearInput(stubbed, false);
  assert.equal(mouseClears, 1);
  assert.equal(stubbed.vkPressed.size, 0, 'keyboard half still runs after the mouse stub');
});

test('display-input: recordReleaseGesture pairs a measurement only with a trailing release', () => {
  const {state} = makeState();
  const measurement = measureSiglusFlick(300, 0, 10);
  state.keys[0].pending.push(true, false);
  siglusRecordReleaseGesture(state, 0, measurement);
  assert.equal(state.keys[0].pending[0], true);
  assert.equal(state.keys[0].pending[1], measurement, 'measurement travels with its release');

  const second = makeState().state;
  second.keys[1].pending.push(true);
  siglusRecordReleaseGesture(second, 1, measurement);
  assert.deepEqual(second.keys[1].pending, [true], 'no trailing release: nothing paired');

  const third = makeState().state;
  siglusRecordReleaseGesture(third, 0, measurement);
  assert.deepEqual(third.keys[0].pending, [], 'empty queue stays empty');
});

// --- Trailing click suppression ---

test('display-input: guardPointerClick suppresses exactly one matching trailing click', () => {
  const {state} = makeState();
  const clickEvent = (over = {}) =>
    plainEvent(state.stage, {
      type: 'click',
      button: 0,
      detail: 1,
      isTrusted: true,
      pointerId: 5,
      ...over,
    });

  siglusConsumePointer(state, 5);
  siglusConsumePointer(state, 6);
  assert.equal(siglusPointerConsumed(state, 5), true);
  assert.equal(siglusPointerConsumed(state, 99), false);

  const detail0 = clickEvent({detail: 0});
  siglusGuardPointerClick(state, detail0);
  assert.equal(detail0._stopImmediate, false, 'detail-0 clicks are not guarded');
  assert.equal(siglusPointerConsumed(state, 5), true);

  const untrusted = clickEvent({isTrusted: false});
  siglusGuardPointerClick(state, untrusted);
  assert.equal(untrusted._stopImmediate, false);

  const wrongPointer = clickEvent({pointerId: 7});
  siglusGuardPointerClick(state, wrongPointer);
  assert.equal(wrongPointer._stopImmediate, false);
  assert.equal(siglusPointerConsumed(state, 5), true, 'unrelated pointer keeps ownership');

  const matching = clickEvent();
  siglusGuardPointerClick(state, matching);
  assert.equal(matching._stopImmediate, true);
  assert.equal(matching.defaultPrevented, true);
  assert.equal(siglusPointerConsumed(state, 5), false, 'consumption spent exactly once');
  assert.equal(siglusPointerConsumed(state, 6), true, 'other in-flight press keeps ownership');

  const again = clickEvent();
  siglusGuardPointerClick(state, again);
  assert.equal(again._stopImmediate, false, 'second click is a new physical press');

  // Legacy click events without pointerId clear every pending consumption.
  const legacy = clickEvent();
  delete legacy.pointerId;
  siglusGuardPointerClick(state, legacy);
  assert.equal(legacy._stopImmediate, true);
  assert.equal(siglusPointerConsumed(state, 6), false);
});

// --- DOM wiring (siglusWireDisplayInput) ---

test('display-input: wiring advances once per press, consumes trailing click, handles blur/wheel/keys', () => {
  const {state, doc, stage} = makeState();
  stage.isConnected = true;
  const log = {advance: 0, skip: [], cancels: 0};
  const controller = new AbortController();
  const wired = siglusWireDisplayInput(state, {
    signal: controller.signal,
    advance: () => log.advance++,
    skip: (active) => log.skip.push(active),
    cancel: () => {
      log.cancels++;
      return true;
    },
    canAdvanceDialogueOnPress: () => true,
  });
  assert.equal(typeof wired.click, 'function');
  assert.equal(typeof wired.key, 'function');
  assert.equal(stage.tabIndex, 0);
  assert.equal(stage.focusCount, 1, 'wiring focuses the stage');

  // Trusted primary mouse press on the stage: advance on press, click consumed.
  stage.fire('pointerdown', pointerEvent(stage, {type: 'pointerdown', pointerId: 11}));
  assert.equal(log.advance, 1);
  assert.equal(siglusPointerConsumed(state, 11), true);
  assert.deepEqual(state.buttonPointers.get(0), 11);
  assert.deepEqual(state.keys[0].pending, [true]);
  stage.fire('pointerup', pointerEvent(stage, {type: 'pointerup', pointerId: 11}));
  assert.deepEqual(state.keys[0].pending, [true, false]);
  const trailing = stage.fire(
    'click',
    plainEvent(stage, {type: 'click', button: 0, detail: 1, isTrusted: true, pointerId: 11}),
  );
  assert.equal(trailing._stopImmediate, true, 'guard consumes the trailing click');
  assert.equal(log.advance, 1, 'press + trailing click advance exactly once');

  // Ctrl keydown arms skip; releasing it disarms.
  const keyFields = (key, keyCode, type = 'keydown') => ({
    type,
    key,
    keyCode,
    repeat: false,
    target: stage,
  });
  stage.fire('keydown', keyFields('Control', 17));
  assert.deepEqual(log.skip, [true]);
  stage.fire('keyup', keyFields('Control', 17, 'keyup'));
  assert.deepEqual(log.skip, [true, false]);

  // Escape cancels once; Space advances on the stage keydown path.
  const esc = stage.fire('keydown', keyFields('Escape', 27));
  assert.equal(log.cancels, 1);
  assert.equal(esc.defaultPrevented, true);
  stage.fire('keydown', keyFields(' ', 32));
  assert.equal(log.advance, 2);

  // Wheel accumulates sign(deltaY); system input preventDefaults.
  stage.fire('wheel', {deltaY: 120});
  stage.fire('wheel', {deltaY: -40});
  assert.equal(state.wheelDelta, 0);
  state.systemInput = true;
  const wheelEvent = stage.fire('wheel', {deltaY: 10});
  assert.equal(wheelEvent.defaultPrevented, true);
  assert.equal(state.wheelDelta, 1);
  state.systemInput = false;

  // Window blur deactivates: skip off + held input reset.
  siglusRecordKeyInput(state, {keyCode: 17, type: 'keydown', target: null});
  assert.equal(state.vkDown.has(17), true);
  doc.defaultView.fire('blur');
  assert.deepEqual(log.skip, [true, false, false]);
  assert.equal(state.vkDown.size, 0, 'blur drops held keys');

  // Hidden document deactivates once; visible again does nothing.
  siglusRecordKeyInput(state, {keyCode: 17, type: 'keydown', target: null});
  doc.hidden = true;
  doc.fire('visibilitychange');
  assert.equal(state.vkDown.size, 0);
  siglusRecordKeyInput(state, {keyCode: 32, type: 'keydown', target: null});
  doc.hidden = false;
  doc.fire('visibilitychange');
  assert.equal(state.vkDown.has(32), true, 'becoming visible is not a reset');

  // pointerleave forgets position and hover.
  state.pointer = [10, 10];
  state.hovered = {id: 1, group: 0};
  stage.fire('pointerleave', pointerEvent(stage, {type: 'pointerleave'}));
  assert.deepEqual(state.pointer, [-1, -1]);
  assert.equal(state.hovered, undefined);

  controller.abort();
});

test('display-input: wiring suppresses press-advance with modifiers/text selection and routes system capture', () => {
  const {state, stage} = makeState();
  const log = {advance: 0};
  const controller = new AbortController();
  siglusWireDisplayInput(state, {
    signal: controller.signal,
    advance: () => log.advance++,
    skip: () => {},
    cancel: () => false,
    canAdvanceDialogueOnPress: () => true,
  });

  // Ctrl-modified press waits for the click path.
  stage.fire(
    'pointerdown',
    pointerEvent(stage, {type: 'pointerdown', pointerId: 1, ctrlKey: true}),
  );
  assert.equal(log.advance, 0);
  assert.equal(siglusPointerConsumed(state, 1), false);

  // Touch press waits for click too.
  stage.fire(
    'pointerdown',
    pointerEvent(stage, {type: 'pointerdown', pointerId: 2, pointerType: 'touch'}),
  );
  assert.equal(log.advance, 0);

  // System input captures the stage pointer for non-button targets.
  state.systemInput = true;
  stage.fire('pointerdown', pointerEvent(stage, {type: 'pointerdown', pointerId: 3}));
  assert.equal(stage.captured.has(3), true);
  assert.equal(log.advance, 0, 'system input never press-advances');

  // Text selection: press clears the selection instead of advancing.
  state.systemInput = false;
  const textNode = new FakeEl('span');
  state.message.append(textNode);
  state.stage.ownerDocument._selection.isCollapsed = false;
  state.stage.ownerDocument._selection.anchorNode = textNode;
  stage.fire('pointerdown', pointerEvent(stage, {type: 'pointerdown', pointerId: 4}));
  assert.equal(log.advance, 0);
  assert.equal(state.stage.ownerDocument._selection.removed, 1);
  controller.abort();
});

// --- Button hit path through the input wrapper ---

test('display-input: siglusDisplayButtonHitPath reuses the graphics alpha hit-path builder', () => {
  const {state} = makeState();
  const frame = {
    width: 4,
    height: 2,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    contentBounds: [1, 0, 3, 2],
  };
  const canvas = {
    getContext: () => ({
      getImageData: () => ({data: new Uint8ClampedArray(4 * 2 * 4)}),
    }),
  };
  assert.equal(
    siglusDisplayButtonHitPath(state, frame, canvas, {}),
    'inset(0px 1px 0px 1px)',
    'non-alphaTest button clips to content bounds',
  );

  const alphaFrame = {...frame, pixels: new Uint8ClampedArray(4 * 2 * 4)};
  alphaFrame.pixels[2 * 4 + 3] = 255; // row 0, column 2 opaque inside bounds [1..3)
  const alphaObject = {alphaTest: true};
  const path = siglusDisplayButtonHitPath(state, alphaFrame, canvas, alphaObject);
  assert.match(path, /^path\("M2 0h1v1h-1z"\)$/);
  assert.equal(
    siglusDisplayButtonHitPath(state, alphaFrame, canvas, alphaObject),
    path,
    'alpha paths are cached per frame on the state',
  );
  assert.equal(state.hitPaths.get(alphaFrame), path);
});
