import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserInput} from '../dist/input/browser-input.js';
import {TouchMouse} from '../dist/input/touch-mouse.js';
import {directInputJoystickState, readBrowserJoystick} from '../dist/input/directinput-joystick.js';
import {VirtualKeyState} from '../dist/input/virtual-keys.js';
import {setWindowsVirtualKey} from '../dist/input/windows-virtual-keys.js';

function eventTarget(name) {
  const target = {
    name,
    listeners: [],
    addEventListener(type, fn, options) {
      if (options?.signal?.aborted) return;
      this.listeners.push({type, fn, capture: Boolean(options?.capture)});
      if (options?.signal) {
        const remove = () => this.removeEventListener(type, fn, options);
        options.signal.addEventListener('abort', remove, {once: true});
      }
    },
    removeEventListener(type, fn, options) {
      const capture = Boolean(options?.capture);
      this.listeners = this.listeners.filter(
        (entry) => !(entry.type === type && entry.fn === fn && entry.capture === capture),
      );
    },
    fire(type, fields = {}) {
      const event = {
        type,
        target: this,
        currentTarget: this,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...fields,
      };
      for (const entry of [...this.listeners]) if (entry.type === type) entry.fn(event);
      return event;
    },
    count(type) {
      return this.listeners.filter((entry) => !type || entry.type === type).length;
    },
  };
  return target;
}

function browserInputRig({
  width = 320,
  height = 180,
  rect = {left: 0, top: 0, width, height, right: width, bottom: height},
} = {}) {
  const win = eventTarget('window');
  win.getComputedStyle = () => ({objectFit: 'contain'});
  const doc = eventTarget('document');
  Object.assign(doc, {
    defaultView: win,
    hidden: false,
    focused: true,
    activeElement: null,
    hasFocus() {
      return this.focused;
    },
  });
  const element = eventTarget('element');
  Object.assign(element, {
    localName: 'div',
    tabIndex: -1,
    ownerDocument: doc,
    focused: 0,
    captured: new Set(),
    captureCalls: [],
    releaseCalls: [],
    focus() {
      this.focused++;
      doc.activeElement = this;
    },
    closest() {
      return null;
    },
    getBoundingClientRect() {
      return rect;
    },
    setPointerCapture(id) {
      this.captured.add(id);
      this.captureCalls.push(id);
    },
    releasePointerCapture(id) {
      this.captured.delete(id);
      this.releaseCalls.push(id);
    },
  });
  const input = new BrowserInput(element, width, height);
  return {input, element, doc, win, rect};
}

const pointerEvent = (over = {}) => ({
  pointerType: 'mouse',
  pointerId: 1,
  isPrimary: true,
  button: 0,
  clientX: 0,
  clientY: 0,
  ...over,
});

test('BrowserInput samples held keys, edges, mouse buttons and coordinates once per frame', () => {
  const {input, element} = browserInputRig();
  const down = element.fire('keydown', {code: 'KeyA', metaKey: false});
  assert.equal(down.defaultPrevented, true);
  element.fire('keydown', {code: 'KeyA', metaKey: false, repeat: true});
  element.fire('keydown', {code: 'KeyB', metaKey: true});
  element.fire('keydown', {code: ''});
  const first = input.sample();
  assert.deepEqual([...first.keys], ['KeyA']);
  assert.deepEqual([...first.pressed], ['KeyA']);
  assert.equal(first.focused, true);
  const second = input.sample();
  assert.deepEqual([...second.keys], ['KeyA']);
  assert.deepEqual([...second.pressed], []); // Browser repeats never drive VM edges.
  element.fire('keyup', {code: 'KeyA', metaKey: false});

  element.fire('pointerdown', pointerEvent({clientX: 40, clientY: 30}));
  assert.deepEqual(element.captureCalls, [1]);
  const press = input.sample();
  assert.deepEqual(
    [press.x, press.y, press.inside, press.buttons, press.pressedButtons],
    [40, 30, true, 1, 1],
  );
  assert.deepEqual([...press.keys], []);
  const held = input.sample();
  assert.deepEqual([held.buttons, held.pressedButtons], [1, 0]);
  element.fire('pointerup', pointerEvent({clientX: 40, clientY: 30}));
  assert.equal(input.sample().buttons, 0);

  // Text targets keep browser editing behavior and never enter game input state.
  const editable = {closest: (selector) => (selector.includes('input') ? editable : null)};
  assert.equal(element.fire('keydown', {code: 'KeyC', target: editable}).defaultPrevented, false);
  element.fire('pointerdown', pointerEvent({target: editable, pointerId: 2}));
  element.fire('wheel', {deltaY: 10, target: editable});
  const untouched = input.sample();
  assert.equal(untouched.keys.size, 0);
  assert.equal(untouched.buttons, 0);
  assert.equal(untouched.pressedButtons, 0);
  assert.equal(untouched.wheel, 0);
  input.dispose();
});

test('BrowserInput clears stuck keys, buttons, touch and capture on window blur', () => {
  const {input, element, win, doc} = browserInputRig();
  element.fire('keydown', {code: 'ShiftLeft'});
  element.fire('pointerdown', pointerEvent({pointerId: 7, button: 2, clientX: 20, clientY: 20}));
  element.fire('wheel', {deltaY: 1});
  assert.equal(element.captured.has(7), true);
  win.fire('blur');
  assert.equal(element.captured.has(7), false);
  const cleared = input.sample();
  assert.equal(cleared.keys.size, 0);
  assert.equal(cleared.pressed.size, 0);
  assert.equal(cleared.buttons, 0);
  assert.equal(cleared.pressedButtons, 0);
  assert.equal(cleared.wheel, 0);
  assert.equal(cleared.inside, false);
  // Late releases after the blur cannot corrupt state, and fresh input works again.
  element.fire('keyup', {code: 'ShiftLeft'});
  element.fire('pointerup', pointerEvent({pointerId: 7, button: 2}));
  assert.equal(input.sample().keys.size, 0);
  element.fire('keydown', {code: 'KeyZ'});
  assert.deepEqual([...input.sample().keys], ['KeyZ']);
  // Element focus loss clears the same way.
  element.fire('blur');
  assert.equal(input.sample().keys.size, 0);
  doc.focused = false;
  assert.equal(input.sample().focused, false);
  input.dispose();
});

test('BrowserInput clears on hidden visibilitychange, ignores visible, and dispose removes listeners', () => {
  const {input, element, doc, win} = browserInputRig();
  assert.ok(element.count() > 0);
  assert.equal(doc.count('visibilitychange'), 1);
  assert.equal(win.count('blur'), 1);
  element.fire('keydown', {code: 'KeyX'});
  element.fire('pointerdown', pointerEvent({pointerId: 4, clientX: 50, clientY: 60}));
  doc.hidden = true;
  doc.fire('visibilitychange');
  const hidden = input.sample();
  assert.equal(hidden.keys.size, 0);
  assert.equal(hidden.buttons, 0);
  assert.equal(hidden.inside, false);
  assert.equal(hidden.focused, false);
  doc.hidden = false;
  doc.fire('visibilitychange');
  assert.equal(input.sample().keys.size, 0);
  element.fire('keydown', {code: 'KeyY'});
  doc.fire('visibilitychange');
  assert.deepEqual([...input.sample().keys], ['KeyY'], 'visible transition never clears');

  input.dispose();
  input.dispose();
  assert.equal(element.count(), 0);
  assert.equal(doc.count(), 0);
  assert.equal(win.count(), 0);
  assert.equal(input.sample().inside, false);
});

test('repeated BrowserInput attach/dispose on shared hosts leaves no listener leaks', () => {
  const first = browserInputRig();
  const {element, doc, win} = first;
  first.input.dispose();
  for (let i = 0; i < 4; i++) {
    const rig = new BrowserInput(element, 320, 180);
    assert.ok(element.count() > 0);
    element.fire('keydown', {code: 'KeyA'});
    assert.deepEqual([...rig.sample().keys], ['KeyA']);
    rig.dispose();
    assert.equal(element.count(), 0);
    assert.equal(doc.count(), 0);
    assert.equal(win.count(), 0);
  }
  const live = browserInputRig();
  live.element.fire('keydown', {code: 'KeyB'});
  assert.deepEqual([...live.input.sample().keys], ['KeyB']);
  live.input.dispose();
});

test('wheel normalization ignores non-finite deltas and resets after sampling', () => {
  const {input, element} = browserInputRig();
  const event = element.fire('wheel', {deltaY: 100});
  assert.equal(event.defaultPrevented, true);
  assert.equal(input.sample().wheel, -120);
  element.fire('wheel', {deltaY: -100});
  assert.equal(input.sample().wheel, 120);
  element.fire('wheel', {deltaY: 0});
  assert.equal(input.sample().wheel, 0);
  for (const deltaY of [NaN, Infinity, -Infinity]) {
    element.fire('wheel', {deltaY});
    assert.equal(input.sample().wheel, 0, `deltaY ${deltaY} must be ignored`);
  }
  element.fire('wheel', {deltaY: 1e9});
  element.fire('wheel', {deltaY: -0.01});
  assert.equal(input.sample().wheel, 0, 'one notch each direction cancels');
  assert.equal(input.sample().wheel, 0);
  input.dispose();
});

test('pointer coordinates follow object-fit letterboxing and clamp invalid values', () => {
  const rect = {left: 10, top: 20, width: 1280, height: 720, right: 1290, bottom: 740};
  const {input, element} = browserInputRig({width: 640, height: 480, rect});
  // contain scale 1.5, offsetX 160, offsetY 0.
  element.fire(
    'pointermove',
    pointerEvent({clientX: 10 + 160 + 100 * 1.5, clientY: 20 + 50 * 1.5}),
  );
  let frame = input.sample();
  assert.deepEqual([frame.x, frame.y, frame.inside], [100, 50, true]);
  element.fire('pointermove', pointerEvent({clientX: 10 + 160 - 150, clientY: 20 + 50 * 1.5}));
  frame = input.sample();
  assert.deepEqual([frame.x, frame.y, frame.inside], [0, 50, false]);
  element.fire(
    'pointermove',
    pointerEvent({clientX: 10 + 160 + 1000 * 1.5, clientY: 20 + 50 * 1.5}),
  );
  frame = input.sample();
  assert.deepEqual([frame.x, frame.y, frame.inside], [639, 50, false]);
  element.fire('pointermove', pointerEvent({clientX: 10 + 160 + 10, clientY: 20 - 100}));
  frame = input.sample();
  assert.deepEqual([frame.x, frame.y, frame.inside], [6, 0, false]);
  for (const clientX of [NaN, Infinity, -Infinity]) {
    element.fire('pointerdown', pointerEvent({clientX, clientY: NaN}));
    element.fire('pointermove', pointerEvent({clientX, clientY: clientX}));
    frame = input.sample();
    assert.deepEqual([frame.x, frame.y, frame.inside, frame.buttons], [0, 0, false, 0]);
  }
  input.dispose();
  const collapsed = browserInputRig({
    rect: {left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0},
  });
  collapsed.element.fire('pointermove', pointerEvent({clientX: 10, clientY: 10}));
  const degenerate = collapsed.input.sample();
  assert.deepEqual([degenerate.x, degenerate.y, degenerate.inside], [0, 0, false]);
  collapsed.input.dispose();
});

test('pointer cancel and lost capture clear mouse presses without dropping touch releases', () => {
  const {input, element} = browserInputRig();
  element.fire('pointerdown', pointerEvent({pointerId: 3}));
  assert.equal(input.sample().buttons, 1);
  element.fire('pointercancel', pointerEvent({pointerId: 3}));
  const cancelled = input.sample();
  assert.deepEqual([cancelled.buttons, cancelled.pressedButtons], [0, 0]);
  element.fire('pointerdown', pointerEvent({pointerId: 4}));
  element.fire('lostpointercapture', pointerEvent({pointerId: 4}));
  assert.deepEqual([input.sample().buttons, input.sample().pressedButtons], [0, 0]);

  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', pointerId: 5, clientX: 30, clientY: 30}),
  );
  element.fire(
    'pointerup',
    pointerEvent({pointerType: 'touch', pointerId: 5, clientX: 30, clientY: 30}),
  );
  element.fire('lostpointercapture', pointerEvent({pointerType: 'touch', pointerId: 5}));
  const frames = Array.from({length: 4}, () => input.sample());
  assert.deepEqual(
    frames.map((frame) => [frame.buttons, frame.pressedButtons]),
    [
      [0, 0],
      [1, 1],
      [0, 0],
      [0, 0],
    ],
  );

  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', pointerId: 6, clientX: 30, clientY: 30}),
  );
  element.fire('pointercancel', pointerEvent({pointerType: 'touch', pointerId: 6}));
  const cancelledTouch = input.sample();
  assert.equal(cancelledTouch.buttons, 0);
  assert.equal(cancelledTouch.pressedButtons, 0);
  assert.equal(cancelledTouch.inside, false);
  // Same pointerId re-enters as a fresh tap after cancellation.
  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', pointerId: 6, clientX: 40, clientY: 40}),
  );
  element.fire(
    'pointerup',
    pointerEvent({pointerType: 'touch', pointerId: 6, clientX: 40, clientY: 40}),
  );
  assert.ok(
    Array.from({length: 3}, () => input.sample()).some((frame) => frame.pressedButtons === 1),
  );
  input.dispose();
});

test('multi-touch secondary click, mouse suppression and re-entry through BrowserInput', () => {
  const {input, element} = browserInputRig();
  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', isPrimary: false, pointerId: 9, clientX: 10, clientY: 10}),
  );
  assert.equal(input.sample().inside, false, 'non-primary touch without active primary is ignored');

  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', isPrimary: true, pointerId: 10, clientX: 50, clientY: 50}),
  );
  assert.equal(input.sample().inside, true);
  element.fire(
    'pointerdown',
    pointerEvent({pointerType: 'touch', isPrimary: false, pointerId: 11, clientX: 70, clientY: 60}),
  );
  const right = [input.sample(), input.sample(), input.sample()].map((frame) => [
    frame.buttons,
    frame.pressedButtons,
  ]);
  assert.deepEqual(right, [
    [2, 2],
    [0, 0],
    [0, 0],
  ]);
  // Mouse presses are suppressed while touch owns the pointer.
  element.fire('pointerdown', pointerEvent({pointerId: 12, clientX: 90, clientY: 90}));
  assert.equal(input.sample().buttons, 0, 'mouse press stays suppressed during touch');
  element.fire('pointercancel', pointerEvent({pointerType: 'touch', pointerId: 10}));
  assert.equal(input.sample().inside, false);
  // After cancellation the mouse can take over immediately.
  element.fire('pointerdown', pointerEvent({pointerId: 12, clientX: 90, clientY: 90}));
  const mouse = input.sample();
  assert.deepEqual([mouse.buttons, mouse.pressedButtons, mouse.x, mouse.y], [1, 1, 90, 90]);
  element.fire('pointerup', pointerEvent({pointerId: 12, clientX: 90, clientY: 90}));
  assert.equal(input.sample().buttons, 0);
  input.dispose();
});

test('capture failures and non-finite touch points cannot wedge BrowserInput', () => {
  const {input, element} = browserInputRig();
  element.setPointerCapture = () => {
    throw new Error('pointer vanished');
  };
  element.fire('pointerdown', pointerEvent({pointerId: 20, clientX: 12, clientY: 14}));
  const frame = input.sample();
  assert.deepEqual([frame.buttons, frame.pressedButtons, frame.x, frame.y], [1, 1, 12, 14]);
  element.fire('pointerup', pointerEvent({pointerId: 20, clientX: 12, clientY: 14}));
  assert.equal(input.sample().buttons, 0);
  input.dispose();
});

test('TouchMouse rejects NaN points, copies contacts and survives cancel/re-entry', () => {
  const touch = new TouchMouse(() => 0);
  assert.equal(touch.down(1, true, {x: NaN, y: 10, inside: true}), false);
  assert.equal(touch.down(1, true, {x: 10, y: Infinity, inside: true}), false);
  assert.equal(touch.active, false);

  const anchor = {x: 100, y: 100, inside: true};
  touch.down(1, true, anchor, {x: 10, y: 10});
  anchor.x = 999; // Caller mutation cannot move the press anchor.
  touch.move(1, {x: NaN, y: 50, inside: true});
  touch.move(1, {x: 300, y: 100, inside: true}, {x: 30, y: 10});
  touch.up(1, {x: NaN, y: NaN, inside: false});
  const frames = Array.from({length: 6}, () => touch.sample());
  assert.ok(frames.every((frame) => Number.isFinite(frame.x) && Number.isFinite(frame.y)));
  assert.deepEqual(
    frames.map((frame) => [frame.x, frame.y, frame.buttons]),
    [
      [100, 100, 0],
      [100, 100, 1],
      [300, 100, 1],
      [300, 100, 0],
      [300, 100, 0],
      [300, 100, 0],
    ],
  );
  assert.equal(touch.active, false);

  assert.equal(touch.down(1, true, {x: 10, y: 10, inside: true}), true);
  assert.equal(touch.down(1, true, {x: 20, y: 20, inside: true}), false);
  assert.equal(touch.down(2, true, {x: 20, y: 20, inside: true}), false);
  touch.cancel(999);
  assert.equal(touch.active, true, 'unrelated cancellation leaves the active contact');
  touch.cancel(1);
  assert.equal(touch.active, false);
  assert.equal(touch.down(1, true, {x: 50, y: 60, inside: true}), true);
  touch.up(1, {x: 50, y: 60, inside: true});
  assert.deepEqual(
    Array.from({length: 3}, () => touch.sample()).map((frame) => frame.pressedButtons),
    [0, 1, 0],
  );
});

test('TouchMouse preserves two rapid taps and suppresses drag release outside as a tap', () => {
  const touch = new TouchMouse(() => 0);
  touch.down(1, true, {x: 10, y: 10, inside: true});
  touch.up(1, {x: 10, y: 10, inside: true});
  touch.down(2, true, {x: 20, y: 20, inside: true});
  touch.up(2, {x: 20, y: 20, inside: true});
  const frames = Array.from({length: 6}, () => touch.sample());
  assert.deepEqual(
    frames.map((frame) => frame.pressedButtons),
    [0, 1, 0, 1, 0, 0],
  );
  assert.deepEqual(
    frames.slice(0, 5).map((frame) => frame.x),
    [10, 10, 20, 20, 20],
  );

  const drag = new TouchMouse(() => 0);
  drag.down(3, true, {x: 50, y: 50, inside: true}, {x: 10, y: 10});
  drag.up(3, {x: 50, y: 50, inside: false}, {x: 40, y: 10});
  const dragged = Array.from({length: 4}, () => drag.sample());
  assert.ok(dragged.every((frame) => frame.buttons !== 2 && frame.pressedButtons !== 2));
  assert.deepEqual(
    dragged.map((frame) => frame.buttons),
    [0, 1, 1, 0],
  );
});

const gamepad = (over = {}) => ({
  id: 'Standard Pad',
  connected: true,
  mapping: 'standard',
  axes: [0, 0, 0, 0],
  buttons: Array.from({length: 18}, (_, i) => ({pressed: false, value: 0})),
  ...over,
});

test('joystick axes clamp out-of-range values and sanitize invalid ranges', () => {
  const raw = directInputJoystickState(
    gamepad({
      mapping: '',
      axes: [2, -2, NaN, Infinity, -Infinity, -0, 0.5, undefined],
    }),
    1000,
  );
  assert.deepEqual(raw.axes, [1000, -1000, 0, 0, 0, 0, 500, 0]);
  assert.equal(Object.is(raw.axes[5], 0), true);
  for (const range of [NaN, Infinity, -Infinity, -1000]) {
    const state = directInputJoystickState(gamepad({axes: [1, -1, 0, 0]}), range);
    assert.ok(state.axes.every((value) => Number.isFinite(value) && value === 0));
  }
  const triggerPad = gamepad();
  triggerPad.buttons[6] = {pressed: true, value: 3};
  triggerPad.buttons[7] = {pressed: true, value: NaN};
  assert.equal(directInputJoystickState(triggerPad, 1000).axes[2], 1000);
  triggerPad.buttons[6] = {pressed: true, value: -2};
  triggerPad.buttons[7] = {pressed: true, value: 2};
  assert.equal(directInputJoystickState(triggerPad, 1000).axes[2], -2000);
});

test('joystick POV sectors, button layouts and malformed snapshots stay bounded', () => {
  const dpad = (...indices) => {
    const pad = gamepad();
    for (const index of indices) pad.buttons[index] = {pressed: true, value: 1};
    return directInputJoystickState(pad, 1000).povs[0];
  };
  assert.equal(dpad(12, 15), 4500);
  assert.equal(dpad(13, 15), 13500);
  assert.equal(dpad(13, 14), 22500);
  assert.equal(dpad(12, 14), 31500);
  assert.equal(dpad(12, 13), 0xffffffff);
  assert.equal(dpad(14, 15), 0xffffffff);
  assert.equal(dpad(), 0xffffffff);

  const malformed = directInputJoystickState(
    {id: undefined, connected: true, mapping: 'standard', axes: undefined, buttons: undefined},
    1000,
  );
  assert.equal(malformed.axes.length, 8);
  assert.ok(malformed.axes.every((value) => value === 0));
  assert.equal(malformed.buttons.length, 32);
  assert.ok(malformed.buttons.every((value) => value === 0));
  assert.deepEqual(malformed.povs, [0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff]);

  const raw = gamepad({
    mapping: '',
    axes: new Array(12).fill(1),
    buttons: new Array(40)
      .fill(null)
      .map((_, index) => ({pressed: index === 17 || index === 35, value: 0})),
  });
  const state = directInputJoystickState(raw, 1000);
  assert.equal(state.axes.length, 8);
  assert.equal(state.buttons.length, 32);
  assert.equal(state.buttons[17], 0x80);
  assert.equal(state.buttons[31], 0);
});

test('readBrowserJoystick skips disconnected, throwing and malformed gamepads safely', () => {
  const good = gamepad({
    buttons: Array.from({length: 18}, (_, i) => ({pressed: i === 1, value: 0})),
  });
  const disconnected = gamepad({connected: false, buttons: [{pressed: false, value: 0}]});
  const throwing = {
    connected: true,
    id: 'gone',
    mapping: '',
    get axes() {
      throw new Error('disconnected mid-read');
    },
  };
  const provider = {getGamepads: () => [null, disconnected, throwing, good]};
  assert.equal(readBrowserJoystick(provider, 1000).buttons[1], 0x80);
  assert.equal(readBrowserJoystick({getGamepads: () => [disconnected, null]}, 1000), null);
  assert.equal(
    readBrowserJoystick({getGamepads: () => ({0: null, 1: good, length: 2})}, 1000).buttons[1],
    0x80,
  );
  assert.equal(
    readBrowserJoystick(
      {
        getGamepads: () => ({
          [Symbol.iterator]() {
            throw new Error('denied');
          },
        }),
      },
      1000,
    ),
    null,
  );
  assert.equal(
    readBrowserJoystick(
      {
        getGamepads: () => {
          throw new Error('denied');
        },
      },
      1000,
    ),
    null,
  );
  assert.equal(readBrowserJoystick(undefined, 1000), null);
});

test('VirtualKeyState latches short presses but releases latches on focus loss', () => {
  const keys = new VirtualKeyState();
  keys.press(13);
  keys.release(13);
  assert.deepEqual([...keys.sample()], [13]);
  assert.deepEqual([...keys.sample()], []);
  keys.press(32);
  assert.deepEqual([...keys.sample()], [32]);
  assert.deepEqual([...keys.sample()], [32]);
  keys.releaseAll();
  assert.deepEqual([...keys.sample()], []);
  // A press whose latch has not been sampled is also dropped on focus loss.
  keys.press(65);
  keys.releaseAll();
  assert.deepEqual([...keys.sample()], []);
  keys.release(99);
  keys.press(65);
  assert.deepEqual([...keys.sample()], [65]);
  keys.release(65);
  for (const bad of [NaN, Infinity, 1.5, -1, 256]) {
    keys.press(bad);
    keys.release(bad);
  }
  assert.deepEqual([...keys.sample()], []);
  keys.press(0);
  keys.press(255);
  assert.deepEqual(
    [...keys.sample()].sort((a, b) => a - b),
    [0, 255],
  );
  keys.releaseAll();
});

test('Windows virtual keys synchronize left/right and aggregate bits consistently', () => {
  const state = new Uint8Array(256);
  const event = (code, location = 0, keyCode = 17) => ({keyCode, code, location});
  assert.equal(setWindowsVirtualKey(state, event('ControlLeft', 1), true), 17);
  assert.equal(setWindowsVirtualKey(state, event('ControlRight', 2), true), 17);
  assert.equal(setWindowsVirtualKey(state, event('ControlLeft', 1), false), 17);
  assert.deepEqual([state[17], state[0xa2], state[0xa3]], [0x80, 0, 0x80]);
  assert.equal(setWindowsVirtualKey(state, event('ControlRight', 2), false), 17);
  assert.deepEqual([state[17], state[0xa2], state[0xa3]], [0, 0, 0]);

  assert.equal(setWindowsVirtualKey(state, event('ShiftLeft', 1, 16), true), 16);
  assert.equal(setWindowsVirtualKey(state, event('ShiftRight', 2, 16), true), 16);
  assert.equal(setWindowsVirtualKey(state, event('ShiftRight', 2, 16), false), 16);
  assert.deepEqual([state[16], state[0xa0], state[0xa1]], [0x80, 0x80, 0]);
  assert.equal(setWindowsVirtualKey(state, event('ShiftLeft', 1, 16), false), 16);
  assert.equal(setWindowsVirtualKey(state, event('AltRight', 2, 18), true), 18);
  assert.equal(setWindowsVirtualKey(state, event('', 2, 17), true), 17);
  assert.deepEqual([state[17], state[0xa2], state[0xa3]], [0x80, 0, 0x80]);
  assert.equal(setWindowsVirtualKey(state, event('MetaLeft', 1, 91), true), 0x5b);
  assert.equal(setWindowsVirtualKey(state, event('MetaRight', 2, 91), true), 0x5c);
  assert.deepEqual([state[0x5b], state[0x5c]], [0x80, 0x80]);
  assert.equal(setWindowsVirtualKey(state, event('MetaRight', 2, 91), false), 0x5c);
  assert.deepEqual([state[0x5b], state[0x5c]], [0x80, 0]);
});

test('Windows virtual key mapping sanitizes invalid events and respects state bounds', () => {
  const state = new Uint8Array(256);
  for (const bad of [
    {keyCode: 0, code: '', location: 0},
    {keyCode: -1, code: '', location: 0},
    {keyCode: 256, code: '', location: 0},
    {keyCode: NaN, code: '', location: 0},
    {keyCode: undefined, code: '', location: 0},
    {keyCode: 17.5, code: '', location: 0},
    {keyCode: 0, code: '__proto__', location: 0},
    {keyCode: 0, code: 'constructor', location: 0},
    {keyCode: 0, code: null, location: 0},
  ]) {
    assert.equal(setWindowsVirtualKey(state, bad, true), 0);
  }
  assert.ok(state.every((value) => value === 0));
  const short = new Uint8Array(100);
  assert.equal(
    setWindowsVirtualKey(short, {keyCode: 0xa0, code: 'ShiftLeft', location: 1}, true),
    0,
  );
  assert.equal(
    setWindowsVirtualKey(short, {keyCode: 17, code: 'ControlRight', location: 2}, true),
    0,
  );
  assert.ok(short.every((value) => value === 0));
  assert.equal(
    setWindowsVirtualKey(state, {keyCode: 65, code: '__proto__', location: 0}, true),
    65,
  );
  assert.equal(state[65], 0x80);
  assert.equal(
    setWindowsVirtualKey(state, {keyCode: 65, code: 'constructor', location: 0}, false),
    65,
  );
  assert.equal(state[65], 0);
  assert.equal(setWindowsVirtualKey(state, {keyCode: 0xa3, code: '', location: 0}, true), 17);
  assert.deepEqual([state[17], state[0xa3]], [0x80, 0x80]);
  assert.equal(setWindowsVirtualKey(state, {keyCode: 255, code: '', location: 0}, true), 255);
  assert.equal(state[255], 0x80);
});
