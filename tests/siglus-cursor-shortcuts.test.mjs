import assert from 'node:assert/strict';
import test from 'node:test';
import {
  effectiveMouseCursor,
  joypadDirectionConsume,
  joypadDirectionState,
  joypadModeActive,
  joypadShortcut,
  keyboardShortcut,
  mouseCursorHidden,
  updateMouseCursor,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {
  SiglusPlayer,
  effectiveMouseCursor as playerEffectiveMouseCursor,
  joypadDirectionConsume as playerJoypadDirectionConsume,
  joypadDirectionState as playerJoypadDirectionState,
  joypadModeActive as playerJoypadModeActive,
  joypadShortcut as playerJoypadShortcut,
  keyboardShortcut as playerKeyboardShortcut,
  mouseCursorHidden as playerMouseCursorHidden,
  updateMouseCursor as playerUpdateMouseCursor,
} from '../dist/engines/siglus/player.js';

function makeState({config = [], files = [], ...overrides} = {}) {
  const state = {
    game: {config: new Map(config), files: new Map(files)},
    display: {
      stage: {style: {cursor: ''}},
      pointerPosition: (axis) => (axis === 0 ? 10 : 20),
      virtualKeyState: () => 0,
      isShortcutKeyDisabled: () => false,
    },
    joypad: {active: false, state: () => 0, consumeHold: () => 0},
    shortcutDisabled: false,
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    systemCallActive: false,
    historyOpen: false,
    mouseCursorNo: 0,
    mouseCursorUrls: new Map(),
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    ...overrides,
  };
  return state;
}

const cur = (hx, hy) => ({
  size: 10,
  read: async () => Uint8Array.of(0, 0, 2, 0, 1, 0, hx & 0xff, hx >> 8, hy & 0xff, hy >> 8),
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function cursorState(overrides = {}) {
  return makeState({
    config: [
      ['MOUSE_CURSOR.CNT', '2'],
      ['MOUSE_CURSOR.DEFAULT', '1'],
      ['MOUSE_CURSOR.0', '"a.cur"'],
      ['MOUSE_CURSOR.1', '"b.cur"'],
      ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
      ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
    ],
    files: [
      ['dat/a.cur', cur(3, 4)],
      ['dat/b.cur', cur(5, 6)],
    ],
    ...overrides,
  });
}

test('cursor-shortcuts: player.ts re-exports are the extracted functions', () => {
  assert.equal(playerEffectiveMouseCursor, effectiveMouseCursor);
  assert.equal(playerMouseCursorHidden, mouseCursorHidden);
  assert.equal(playerUpdateMouseCursor, updateMouseCursor);
  assert.equal(playerKeyboardShortcut, keyboardShortcut);
  assert.equal(playerJoypadShortcut, joypadShortcut);
  assert.equal(playerJoypadModeActive, joypadModeActive);
  assert.equal(playerJoypadDirectionState, joypadDirectionState);
  assert.equal(playerJoypadDirectionConsume, joypadDirectionConsume);
});

test('effectiveMouseCursor: out-of-range loads IDC_ARROW, not DEFAULT (0x68cf31 js / 0x68cf39 jle / 0x68cf7a)', () => {
  const table = {
    count: 2,
    def: 1,
    entries: new Map([
      [0, 'a.cur'],
      [1, 'b.cur'],
    ]),
  };
  assert.equal(
    effectiveMouseCursor({...makeState(), mouseCursorTable: table, mouseCursorNo: 0}),
    0,
  );
  assert.equal(
    effectiveMouseCursor({...makeState(), mouseCursorTable: table, mouseCursorNo: 1}),
    1,
  );
  assert.equal(
    effectiveMouseCursor({...makeState(), mouseCursorTable: table, mouseCursorNo: 2}),
    -1,
    'CNT <= no takes the jle at 0x68cf3f to the IDC_ARROW load at 0x68cf7a',
  );
  assert.equal(
    effectiveMouseCursor({...makeState(), mouseCursorTable: table, mouseCursorNo: 99}),
    -1,
    'large script no is not clamped to MOUSE_CURSOR.DEFAULT',
  );
  assert.equal(
    effectiveMouseCursor({...makeState(), mouseCursorTable: table, mouseCursorNo: -1}),
    -1,
    'negative script no takes the js at 0x68cf31',
  );
  assert.equal(effectiveMouseCursor(makeState()), -1, 'no table -> arrow');
});

test('mouseCursorHidden: mode 1 timed-hides regardless of main onoff (0x68cf07)', () => {
  const base = {
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 500,
    mouseCursorLastMoveAt: 0,
  };
  const off = makeState({
    ...base,
    config: [
      ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '0'],
      ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
    ],
  });
  assert.equal(mouseCursorHidden(off, 499), false, 'not yet idle for the script hide time');
  assert.equal(
    mouseCursorHidden(off, 500),
    true,
    'idle == hide time hides (signed jge at 0x68cf18)',
  );
  assert.equal(mouseCursorHidden(off, 5000), true);
});

test('mouseCursorHidden: other modes defer to main onoff then time (0x68cefa-0x68cf1e)', () => {
  // mode 2 with main on: the old TS hid immediately; native falls through
  // to the timed check at 0x68cf07.
  const mode2On = makeState({
    scriptMouseCursorHideOnoff: 2,
    scriptMouseCursorHideTime: 1000,
    mouseCursorLastMoveAt: 0,
    config: [['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1']],
  });
  assert.equal(mouseCursorHidden(mode2On, 10), false, 'mode 2 + main on is timed, not immediate');
  assert.equal(
    mouseCursorHidden(mode2On, 1000),
    true,
    'mode 2 + main on hides after the idle time',
  );
  // Unset mode (-1) with main on behaves the same (existing #134 shape).
  const unset = makeState({
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    mouseCursorLastMoveAt: 0,
    config: [
      ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
      ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
    ],
  });
  assert.equal(mouseCursorHidden(unset, 999), false);
  assert.equal(mouseCursorHidden(unset, 2000), true);
  // Main off: only the force byte can hide.
  const mainOff = makeState({
    scriptMouseCursorHideOnoff: 2,
    scriptMouseCursorHideTime: 1,
    mouseCursorLastMoveAt: 0,
    config: [['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '0']],
  });
  assert.equal(
    mouseCursorHidden(mainOff, 99999),
    false,
    'main off skips the timed path (je at 0x68cf05)',
  );
});

test('mouseCursorHidden: mode 0 and the +0x38c force byte (0x68cf20, setters 0x5635d2/0x5635e3)', () => {
  const mode0 = makeState({
    scriptMouseCursorHideOnoff: 0,
    scriptMouseCursorHideTime: 1,
    mouseCursorLastMoveAt: 0,
    config: [['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1']],
  });
  assert.equal(mouseCursorHidden(mode0, 99999), false, 'mode 0 never timed-hides (je at 0x68cefc)');
  mode0.scriptMouseCursorForceHidden = true;
  assert.equal(mouseCursorHidden(mode0, 0), true, 'force byte hides immediately at 0x68cf20');
  // Force byte also wins when the timed check has not expired (fallthrough at 0x68cf1e).
  const timed = makeState({
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 1000,
    mouseCursorLastMoveAt: 5000,
    scriptMouseCursorForceHidden: true,
  });
  assert.equal(mouseCursorHidden(timed, 5001), true, 'force byte hides even before hide_time');
});

test('mouseCursorHidden: EXCALL/history skip hiding (0x68cec6 jne / 0x68ceda jne -> 0x68cf29)', () => {
  const expired = {
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 1,
    mouseCursorLastMoveAt: 0,
    scriptMouseCursorForceHidden: true,
  };
  assert.equal(mouseCursorHidden(makeState({...expired, systemCallActive: true}), 99999), false);
  assert.equal(mouseCursorHidden(makeState({...expired, historyOpen: true}), 99999), false);
  assert.equal(mouseCursorHidden(makeState(expired), 99999), true, 'story context hides');
});

test('mouseCursorHidden: hide-time source priority script -> syscom override -> config (0x68cf07)', () => {
  const script = makeState({
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 100,
    mouseCursorHideTime: 5000,
    mouseCursorLastMoveAt: 0,
    config: [['CONFIG.MOUSE_CURSOR_HIDE_TIME', '9000']],
  });
  assert.equal(mouseCursorHidden(script, 150), true, 'script +0x368 wins when not -1');
  const syscom = makeState({
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: -1,
    mouseCursorHideTime: 200,
    mouseCursorLastMoveAt: 0,
    config: [['CONFIG.MOUSE_CURSOR_HIDE_TIME', '9000']],
  });
  assert.equal(mouseCursorHidden(syscom, 150), false, 'syscom override beats the config time');
  assert.equal(mouseCursorHidden(syscom, 250), true);
  // mouseCursorHideEnabled (syscom member 311) overrides the config onoff.
  const forcedOff = makeState({
    scriptMouseCursorHideOnoff: 2,
    mouseCursorHideEnabled: false,
    mouseCursorLastMoveAt: 0,
    config: [
      ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
      ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1'],
    ],
  });
  assert.equal(mouseCursorHidden(forcedOff, 99999), false);
});

test('updateMouseCursor: table build, in-range hotspot, arrow fallbacks (0x68cd60)', async () => {
  const state = cursorState();
  state.mouseCursorNo = 0;
  updateMouseCursor(state, 1000);
  await tick();
  assert.match(state.display.stage.style.cursor, /^url\(blob:/);
  assert.match(state.display.stage.style.cursor, / 3 4, auto$/, 'hotspot from the .cur header');
  assert.equal(state.mouseCursorTable.count, 2);
  assert.equal(
    state.mouseCursorTable.def,
    1,
    'DEFAULT is parsed/stored by the 0x69ac18 parser shape',
  );
  state.mouseCursorNo = 99;
  updateMouseCursor(state, 1500);
  await tick();
  assert.equal(state.display.stage.style.cursor, '', 'out-of-range -> IDC_ARROW (0x68cf7a)');
  state.mouseCursorNo = -1;
  updateMouseCursor(state, 1600);
  await tick();
  assert.equal(state.display.stage.style.cursor, '', 'negative -> IDC_ARROW (js at 0x68cf31)');
});

test('updateMouseCursor: entry index must be < CNT and the file must exist (0x69ac8a / 0x68cf52)', async () => {
  const state = cursorState({
    config: [
      ['MOUSE_CURSOR.CNT', '2'],
      ['MOUSE_CURSOR.DEFAULT', '0'],
      ['MOUSE_CURSOR.0', '"gone.cur"'],
      ['MOUSE_CURSOR.1', '"b.cur"'],
      ['MOUSE_CURSOR.5', '"late.cur"'],
    ],
    files: [
      ['dat/b.cur', cur(5, 6)],
      ['dat/late.cur', cur(7, 8)],
    ],
  });
  state.mouseCursorNo = 0;
  updateMouseCursor(state, 1000);
  await tick();
  assert.equal(state.display.stage.style.cursor, '', 'missing archive file -> arrow');
  assert.equal(state.mouseCursorTable.entries.has(5), false, 'entries at idx >= CNT are dropped');
  state.mouseCursorNo = 1;
  updateMouseCursor(state, 2000);
  await tick();
  assert.match(state.display.stage.style.cursor, / 5 6, auto$/);
  // No stage at all: silent no-op.
  const stageless = cursorState();
  stageless.display.stage = undefined;
  updateMouseCursor(stageless, 1000);
});

test('updateMouseCursor: timed hide and pointer-move reset (0x68cee9 tail)', async () => {
  const state = cursorState();
  state.mouseCursorNo = 0;
  state.mouseCursorLastMoveAt = 0;
  state.mouseCursorLastPointer = [10, 20];
  updateMouseCursor(state, 2000);
  assert.equal(
    state.display.stage.style.cursor,
    'none',
    'idle past CONFIG.MOUSE_CURSOR_HIDE_TIME hides',
  );
  state.display.pointerPosition = (axis) => (axis === 0 ? 11 : 20);
  updateMouseCursor(state, 3000);
  await tick();
  assert.match(
    state.display.stage.style.cursor,
    /^url\(blob:/,
    'pointer move refreshes the idle timer',
  );
  assert.equal(state.mouseCursorLastMoveAt, 3000);
  state.scriptMouseCursorForceHidden = true;
  updateMouseCursor(state, 3001);
  assert.equal(
    state.display.stage.style.cursor,
    'none',
    '+0x38c force byte hides on the next updater pass',
  );
});

test('keyboardShortcut: COND/KEY gates and hide-mask (0x632ce0 bank 1, 0x645280 mask at 0x645521)', () => {
  const cfg = [
    ['SHORTCUT.CNT', '4'],
    ['SHORTCUT.000.KEY', '65'],
    ['SHORTCUT.000.COND', '0'],
    ['SHORTCUT.000.SCENE', '"menu", 1'],
    ['SHORTCUT.001.KEY', '66'],
    ['SHORTCUT.001.COND', '1'],
    ['SHORTCUT.001.SCENE', '"back"'],
    ['SHORTCUT.002.KEY', '300'],
    ['SHORTCUT.002.COND', '0'],
    ['SHORTCUT.002.SCENE', '"never"'],
    ['SHORTCUT.003.KEY', '67'],
    ['SHORTCUT.003.COND', '2'],
    ['SHORTCUT.003.SCENE', '"never2"'],
  ];
  const state = makeState({config: cfg});
  state.display.virtualKeyState = (vk, op) => (vk === 66 && op === 5 ? 1 : 0);
  assert.equal(
    keyboardShortcut(state),
    'SHORTCUT.001.SCENE',
    'COND=1 queries op 2 (down_up) at 0x632d88',
  );
  state.display.virtualKeyState = (vk, op) => (vk === 65 && op === 1 ? 1 : 0);
  assert.equal(
    keyboardShortcut(state),
    'SHORTCUT.000.SCENE',
    'COND=0 queries op 0 (pressed) at 0x632d6c',
  );
  state.display.virtualKeyState = (vk, op) =>
    vk === 300 && op === 1 ? 1 : vk === 67 && op === 1 ? 1 : 0;
  assert.equal(keyboardShortcut(state), undefined, 'KEY>0xff (ja 0x632d59) and COND=2 never match');
  // Key-disable mask: suppressed in story context, ignored under EXCALL
  // (the 0x645a4c check flag is clear there).
  state.display.virtualKeyState = () => 1;
  state.display.isShortcutKeyDisabled = (vk) => vk === 65;
  assert.equal(
    keyboardShortcut(state),
    'SHORTCUT.001.SCENE',
    'disabled VK 65 is skipped, the next matching entry wins',
  );
  state.systemCallActive = true;
  state.display.isShortcutKeyDisabled = () => true;
  assert.equal(
    keyboardShortcut(state),
    'SHORTCUT.000.SCENE',
    'mask ignored while the check flag is clear',
  );
  state.systemCallActive = false;
  state.shortcutDisabled = true;
  assert.equal(keyboardShortcut(state), undefined, 'shortcutDisabled suppresses the bank');
});

test('keyboardShortcut: CNT is clamped to the loader 0x100 cap (0x69a64a)', () => {
  const queries = [];
  const state = makeState({
    config: [
      ['SHORTCUT.CNT', '300'],
      ['SHORTCUT.255.KEY', '90'],
      ['SHORTCUT.255.COND', '0'],
      ['SHORTCUT.255.SCENE', '"edge"'],
      ['SHORTCUT.256.KEY', '91'],
      ['SHORTCUT.256.COND', '0'],
      ['SHORTCUT.256.SCENE', '"past"'],
    ],
  });
  state.display.virtualKeyState = (vk, op) => {
    queries.push(vk);
    return 1;
  };
  assert.equal(
    keyboardShortcut(state),
    'SHORTCUT.255.SCENE',
    'index 255 is inside the clamped scan',
  );
  assert.ok(!queries.includes(91), 'index 256 is never scanned');
});

test('joypadShortcut: bank gates (0x632e1e ja, 0x632e24 COND) and no joypad-mode gate on the bank', () => {
  const cfg = [
    ['JOYPAD.SHORTCUT.CNT', '3'],
    ['JOYPAD.SHORTCUT.000.KEY', '4'],
    ['JOYPAD.SHORTCUT.000.COND', '0'],
    ['JOYPAD.SHORTCUT.000.SCENE', '"padmenu"'],
    ['JOYPAD.SHORTCUT.001.KEY', '300'],
    ['JOYPAD.SHORTCUT.001.COND', '0'],
    ['JOYPAD.SHORTCUT.001.SCENE', '"never"'],
    ['JOYPAD.SHORTCUT.002.KEY', '5'],
    ['JOYPAD.SHORTCUT.002.COND', '1'],
    ['JOYPAD.SHORTCUT.002.SCENE', '"padback"'],
  ];
  const state = makeState({config: cfg});
  const seen = [];
  state.joypad.state = (button, op) => {
    seen.push([button, op]);
    return button === 300 ? 1 : button === 4 && op === 1 ? 1 : 0;
  };
  // joypadModeActive is false (allow=0 default, pad inactive): the native
  // bank at 0x632e0a still runs, so the match fires.
  assert.equal(joypadShortcut(state), 'JOYPAD.SHORTCUT.000.SCENE');
  assert.ok(!seen.some(([button]) => button === 300), 'KEY>0xff skipped before querying the pad');
  state.joypad.state = (button, op) => (button === 5 && op === 5 ? 1 : 0);
  assert.equal(joypadShortcut(state), 'JOYPAD.SHORTCUT.002.SCENE', 'COND=1 queries down_up (op 5)');
  state.joypad.state = () => 1;
  state.shortcutDisabled = true;
  assert.equal(joypadShortcut(state), undefined);
});

test('joypadShortcut: X_MENU_SCENE is gated on joypad mode (0x633fe2) and button 6 down_up', () => {
  const cfg = [['X_MENU_SCENE', '"__sys_quick_menu", 00']];
  const state = makeState({config: cfg});
  state.joypad.state = (button, op) => (button === 6 && op === 5 ? 1 : 0);
  assert.equal(
    joypadShortcut(state),
    undefined,
    'mode inactive (device gate 0x62f577) blocks X_MENU',
  );
  state.joypad.active = true;
  state.game.config.set('JOYPAD.ALLOW_JOYPAD_MODE', '1');
  assert.equal(
    joypadShortcut(state),
    'X_MENU_SCENE',
    'button-6 release calls the scene at 0x634037',
  );
  state.joypad.state = () => 0;
  assert.equal(joypadShortcut(state), undefined, 'no button-6 down_up -> no menu');
});

test('joypadModeActive: EXCALL/history/story overrides and the device gate (0x62f510)', () => {
  const on = (state) => {
    state.joypad.active = true;
    return joypadModeActive(state);
  };
  const story = (overrides, cfg = []) => makeState({config: cfg, ...overrides});
  assert.equal(
    on(story({}, [['JOYPAD.ALLOW_JOYPAD_MODE', '1']])),
    true,
    'unset override defers to ALLOW=1',
  );
  assert.equal(
    on(story({}, [['JOYPAD.ALLOW_JOYPAD_MODE', '0']])),
    false,
    'unset override defers to ALLOW=0',
  );
  assert.equal(
    on(story({joypadModeOverride: 1}, [['JOYPAD.ALLOW_JOYPAD_MODE', '0']])),
    true,
    'override 1 enables',
  );
  assert.equal(
    on(story({joypadModeOverride: 0}, [['JOYPAD.ALLOW_JOYPAD_MODE', '1']])),
    false,
    'override 0 disables',
  );
  assert.equal(
    on(
      story({excallJoypadModeOverride: 0, systemCallActive: true}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    false,
    'EXCALL override 0 disables under EXCALL (0x62f51e)',
  );
  assert.equal(
    on(
      story({excallJoypadModeOverride: -1, systemCallActive: true}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    true,
    'EXCALL unset defers to ALLOW (0x62f566)',
  );
  assert.equal(
    on(
      story({historyOpen: true}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '-1'],
      ]),
    ),
    true,
    'history MSGBK_ALLOW=-1 defers to ALLOW (0x62f544)',
  );
  assert.equal(
    on(
      story({historyOpen: true}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '0'],
      ]),
    ),
    false,
    'history MSGBK_ALLOW=0 disables (0x62f549)',
  );
  assert.equal(
    on(
      story({historyOpen: true}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '0'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    true,
    'history MSGBK_ALLOW=1 enables',
  );
  const inactive = makeState({config: [['JOYPAD.ALLOW_JOYPAD_MODE', '1']]});
  assert.equal(
    joypadModeActive(inactive),
    false,
    'device gate at 0x62f577 (joypad.active) still applies',
  );
});

test('joypadDirectionState/Consume: d-pad and stick OR-ed under their mode resolvers (0x62f450/0x62f4b0)', () => {
  const both = (cfgExtra = []) =>
    makeState({
      config: [
        ['JOYPAD.DPAD_CONTROL_MODE', '1'],
        ['JOYPAD.LEFT_STICK_CONTROL_MODE', '1'],
        ...cfgExtra,
      ],
    });
  const state = both();
  state.joypad.state = (code, op) => (code === 16 && op === 7 ? 1 : 0);
  assert.equal(joypadDirectionState(state, 0, 7), 1, 'stick-up alone reports is_up');
  state.joypad.state = (code, op) => (code === 0 && op === 6 ? 1 : 0);
  assert.equal(joypadDirectionState(state, 0, 6), 1, 'd-pad-up alone reports is_down');
  assert.equal(joypadDirectionState(state, 1, 6), 0, 'other directions stay clear');
  // Resolvers rewrite a resolved 0 to 1 (cmovel at 0x62f499/0x62f4f9).
  const zero = both([
    ['JOYPAD.DPAD_CONTROL_MODE', '0'],
    ['JOYPAD.LEFT_STICK_CONTROL_MODE', '0'],
  ]);
  // (later config entries replace the defaults in the Map)
  zero.joypad.state = (code, op) => (code === 16 && op === 7 ? 1 : 0);
  assert.equal(joypadDirectionState(zero, 0, 7), 1, 'explicit mode 0 still enables the stick');
  const off = makeState({
    config: [
      ['JOYPAD.DPAD_CONTROL_MODE', '2'],
      ['JOYPAD.LEFT_STICK_CONTROL_MODE', '2'],
    ],
  });
  off.joypad.state = () => 1;
  assert.equal(joypadDirectionState(off, 0, 6), 0, 'non-{0,1} modes disable both sources');
  // Consuming twin (operation 16, leaf 0x6c09b0).
  const consume = both();
  const consumed = [];
  consume.joypad.consumeHold = (code) => {
    consumed.push(code);
    return code === 17 ? 1 : 0;
  };
  assert.equal(joypadDirectionConsume(consume, 1), 1, 'stick-down hold consumes');
  assert.deepEqual(consumed, [1, 17], 'd-pad code dir and stick code 16+dir are both probed');
  assert.equal(joypadDirectionConsume(off, 1), 0, 'disabled modes consume nothing');
  // History override: MSGBK_DPAD_CONTROL_MODE=2 disables the d-pad in history.
  const hist = makeState({
    config: [
      ['JOYPAD.DPAD_CONTROL_MODE', '1'],
      ['JOYPAD.LEFT_STICK_CONTROL_MODE', '1'],
      ['JOYPAD.MSGBK_DPAD_CONTROL_MODE', '2'],
      ['JOYPAD.MSGBK_LEFT_STICK_CONTROL_MODE', '2'],
    ],
    historyOpen: true,
  });
  hist.joypad.state = () => 1;
  assert.equal(
    joypadDirectionState(hist, 0, 6),
    0,
    'MSGBK modes apply while history is open (0x62f450)',
  );
});

test('plain-object prototype .call() compatibility for the player wrappers', async () => {
  const proto = SiglusPlayer.prototype;
  const state = cursorState({
    config: [
      ['MOUSE_CURSOR.CNT', '2'],
      ['MOUSE_CURSOR.DEFAULT', '1'],
      ['MOUSE_CURSOR.0', '"a.cur"'],
      ['MOUSE_CURSOR.1', '"b.cur"'],
      ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
      ['SHORTCUT.CNT', '1'],
      ['SHORTCUT.000.KEY', '65'],
      ['SHORTCUT.000.COND', '0'],
      ['SHORTCUT.000.SCENE', '"menu"'],
    ],
  });
  state.display.virtualKeyState = (vk, op) => (vk === 65 && op === 1 ? 1 : 0);
  state.joypad.active = true;
  assert.equal(proto.keyboardShortcut.call(state), 'SHORTCUT.000.SCENE');
  assert.equal(proto.joypadModeActive.call(state), true);
  proto.updateMouseCursor.call(state);
  await tick();
  assert.match(state.display.stage.style.cursor, /^url\(blob:/);
  assert.equal(proto.effectiveMouseCursor.call(state), 0, 'table built by the updater pass');
  assert.equal(proto.mouseCursorHidden.call(state, performance.now()), false);
});
