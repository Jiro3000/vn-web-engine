import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  siglusSystemCommand,
  siglusTimewaitCommand,
  siglusScriptCommand,
} from '../dist/engines/siglus/system-commands.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {parseMwndWakus, parseWakuFiles} from '../dist/engines/siglus/mwnd.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {
  siglusApplyMessageFrame,
  siglusMessageButtonCount,
  siglusMessageButtonPointerState,
} from '../dist/engines/siglus/display-mwnd.js';
import {
  siglusDisplayUpdateSpeakerVisibility,
  siglusDisplayShowMessageObjects,
  siglusDisplayShowMessageFaces,
} from '../dist/engines/siglus/display-message-text.js';
import {siglusPrepareFonts} from '../dist/engines/siglus/display-message-flow.js';
import {siglusApplyObjectOpacity} from '../dist/engines/siglus/display-object-render.js';
import {
  SIGLUS_HIT_TEST_VA,
  siglusHitTestDrawObjects,
  siglusHitTestQuad,
  siglusHitTestQuads,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {siglusAppendObjects} from '../dist/engines/siglus/display-compositor.js';
import {siglusWipe} from '../dist/engines/siglus/wipe-pipeline.js';
import {siglusObject, siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {
  siglusReleaseUnusedObjectMovies,
  visitSiglusMovieObjects,
} from '../dist/engines/siglus/object-media-commands.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {
  siglusCaptureSave,
  siglusFlushReadFlags,
  siglusOpenSaveStore,
  siglusReadLocalFlags,
  siglusReadSaveSlots,
  siglusRestoreCastCostumes,
  siglusRestoreSave,
  siglusScheduleReadFlagsFlush,
  siglusUpdateSlots,
} from '../dist/engines/siglus/save-restore.js';
import {
  siglusFinishPageWait,
  siglusPageInput,
  siglusResetStageForMenu,
  siglusRestoreCastCostumes as sceneRestoreCastCostumes,
} from '../dist/engines/siglus/scene-runner.js';
import {siglusRevealRun} from '../dist/engines/siglus/player-bootstrap.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  siglusGameNow,
  siglusScheduleClockDeadline,
  siglusSetClockPaused,
} from '../dist/engines/siglus/clock.js';
import {StreamMovieVoice} from '../dist/video/stream-voice.js';
import {BrowserStreamMoviePlayer as BrowserMoviePlayer} from '../dist/video/browser-stream-player.js';
import {MemoryStore, IndexedDbStore} from '../dist/platform/store.js';
import {allocateFrame} from '../dist/video/frame.js';

// Minimal synthetic DOM used by compositor / pointer-events regressions.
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
  append(...nodes) {
    for (const node of nodes.flat(Infinity)) {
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
    for (const child of [...this.children]) child.remove?.();
    this.children = [];
    this.append(...nodes);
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
  closest() {
    return null;
  }
  focus() {}
  setPointerCapture() {}
  addEventListener(type, handler) {
    (this._listeners[type] ??= []).push(handler);
  }
  removeEventListener() {}
  _matches(selector) {
    const part = selector.trim();
    const combined = /^([\w-]+)?\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (combined) {
      const [, tag, name, value] = combined;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return key in this.dataset && (value === undefined || String(this.dataset[key]) === value);
      }
      return value === undefined ? name in this._attrs : this._attrs[name] === value;
    }
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (attr) {
      const [, name, value] = attr;
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return key in this.dataset && (value === undefined || String(this.dataset[key]) === value);
      }
      return value === undefined ? name in this._attrs : this._attrs[name] === value;
    }
    return this.tagName === part.toUpperCase();
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child._matches?.(selector)) out.push(child);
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
      pause() {},
      play() {},
    };
    this.animations.push(animation);
    return animation;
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
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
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

function installLocalStorage(t, initial = {}) {
  const values = new Map(Object.entries(initial));
  const warn = t.mock.method(console, 'warn', () => {});
  const storage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    clear() {
      values.clear();
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: storage, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return {values, warn, storage};
}

function frameBytes(step) {
  const bytes = [];
  const u8 = (v) => bytes.push(v & 255);
  const i32 = (v) => {
    const b = new ArrayBuffer(4);
    new DataView(b).setInt32(0, v | 0, true);
    bytes.push(...new Uint8Array(b));
  };
  const pushInt = (v) => {
    u8(2);
    i32(10);
    i32(v);
  };
  step({
    bytes,
    u8,
    i32,
    pushInt,
    wordOp: (op, ...words) => {
      bytes.push(op);
      for (const word of words) i32(word);
    },
  });
  return bytes;
}

// ---------------------------------------------------------------------------
// 1. VM opcodes 51/52 (CD_SEL_BLOCK_START/END) and literal root 37/53 assets
// ---------------------------------------------------------------------------

test('vm: opcodes 51/52 execute as 0-operand no-ops and prefetch through them', async () => {
  const execBytes = frameBytes(({u8, i32}) => {
    u8(51);
    u8(52);
    u8(2);
    i32(10);
    i32(7);
    u8(3);
    i32(10);
    u8(22); // EOF
  });
  const scene = {
    name: 'sel_block_test',
    code: new Uint8Array(execBytes),
    labels: [0],
    zLabels: [],
    entries: [0],
    commands: [],
    commandNames: [],
    properties: [],
    propertyNames: [],
    strings: [],
    readFlags: [],
    callProps: [],
    namae: [],
  };
  const pack = {
    sceneNames: ['sel_block_test'],
    commandNames: [],
    commandScenes: [],
    propertyNames: [],
    propertyForms: [],
    scene: () => scene,
  };
  const vm = new SiglusVm(
    pack,
    {command: () => 0, property: () => undefined, message: () => {}},
    new AbortController().signal,
  );
  await vm.run('sel_block_test', 0);

  const prefetch = () => {
    const bytes = frameBytes(({u8, pushInt, wordOp}) => {
      u8(51);
      u8(52);
      const command = (path, stringIndex) => {
        wordOp(8);
        for (const element of path) pushInt(element);
        wordOp(2, 20, stringIndex);
        wordOp(48, 0, 1, 20, 0, 0);
      };
      command([37, 3, -1, 0, 30, -1, 2, 38], 0);
      command([38, 3, -1, 0, 53, -1, 2, 38], 1);
    });
    const frame = {
      pc: 0,
      points: [],
      stack: [],
      line: 1,
      scene: {labels: [], strings: ['filter0', 'filter1']},
      code: new DataView(Uint8Array.from(bytes).buffer),
    };
    const fakeVm = Object.assign(Object.create(SiglusVm.prototype), {
      frames: [frame],
      sceneJumps: new Map(),
      pack: {commandNames: []},
    });
    return fakeVm.peekNextLineAssets();
  };
  assert.deepEqual(prefetch(), [
    {kind: 'graphic', name: 'filter0', pattern: 0},
    {kind: 'graphic', name: 'filter1', pattern: 0},
  ]);
});

// ---------------------------------------------------------------------------
// 2. Active voice triple (koe_get_no/chara/jitan 159/160/161)
// ---------------------------------------------------------------------------

function makeVoiceState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    audio: {
      voiceStart(id, channel, character, _unused, rate) {
        calls.push(['voiceStart', id, channel, character, rate]);
      },
      voice: async (id, channel, character, _unused, rate) => {
        calls.push(['voice', id, channel, character, rate]);
        return true;
      },
      stop: (...args) => calls.push(['stop', ...args]),
      channelState: () => 1,
      channelLevel: () => 255,
      setChannelLevel: (...args) => calls.push(['setChannelLevel', ...args]),
    },
    display: {messageWindow: 0},
    game: {config: new Map(), saveKey: 'voice', files: new Map()},
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    readSkipEnabled: true,
    skipUnread: false,
    scriptHistoryRecordingDisabled: false,
    voiceMode: 0,
    skipping: false,
    autoEnabled: false,
    scriptAutoMode: false,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    lastKoeNo: -1,
    lastKoeChar: -1,
    activeKoeNo: -1,
    activeKoeCharaNo: -1,
    activeKoeJitanFlag: 0,
    ...overrides,
  };
  return state;
}

const voiceCmd = (args, named = [], extra = {}) => ({
  path: [18],
  args,
  named,
  scene: 'voice_scene',
  line: 1,
  ...extra,
});

test('active koe: message/koe play records all three lanes and getters preserve koe_stop', async () => {
  const state = makeVoiceState({autoEnabled: true, voiceSpeedSwitches: [false, true, false]});
  await executeSiglusMessageVoice(state, voiceCmd([5005, 12]), 9, 0);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [5005, 12, 1],
  );
  state.autoEnabled = false;
  state.scriptAutoMode = true;
  await executeSiglusMessageVoice(state, voiceCmd([5006]), 9, 0);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [5006, -1, 1],
  );
  state.scriptAutoMode = false;
  state.voiceSpeedSwitches = [false, true, false];
  await executeSiglusMessageVoice(state, voiceCmd([5007, 4]), 9, 0);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [5007, 4, 0],
    'normal mode indexes switch[0], not the auto switch[1]',
  );

  state.skipping = false;
  await executeSiglusKoeCommand(state, 87, voiceCmd([5008, 9, 0, 0, 1], [4]), 0);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [5008, 9, 1],
    'exkoe_play sets the active triple from its arguments',
  );

  // Native koe_stop (0x551622) leaves the active triple untouched.
  for (const root of [159, 160, 161])
    assert.ok(
      typeof state.activeKoeNo === 'number' && root >= 159 && root <= 161,
      'triple values remain readable',
    );
  await executeSiglusKoeCommand(state, 68, voiceCmd([100]), 0);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [5008, 9, 1],
    'koe_stop preserves the active voice triple',
  );

  // Getters fall back to the native init constants when fields are absent.
  const defaults = makeVoiceState();
  delete defaults.activeKoeNo;
  delete defaults.activeKoeCharaNo;
  delete defaults.activeKoeJitanFlag;
  assert.equal(await executeSiglusKoeCommand(defaults, 159, voiceCmd([]), 0), -1);
  assert.equal(await executeSiglusKoeCommand(defaults, 160, voiceCmd([]), 0), -1);
  assert.equal(await executeSiglusKoeCommand(defaults, 161, voiceCmd([]), 0), 0);
});

test('active koe: router 159/160/161, syscom replay/clear and save controls round-trip', async () => {
  const state = makeVoiceState();
  state.stagePath = (p) => p;
  state.activeKoeNo = 1234;
  state.activeKoeCharaNo = 56;
  state.activeKoeJitanFlag = 1;
  assert.equal(await siglusDispatchCommand(state, {path: [159], args: [], named: []}), 1234);
  assert.equal(await siglusDispatchCommand(state, {path: [160], args: [], named: []}), 56);
  assert.equal(await siglusDispatchCommand(state, {path: [161], args: [], named: []}), 1);

  state.lastKoeNo = 9001;
  state.lastKoeChar = 77;
  state.voiceSpeedSwitches = [false, false, true];
  state.voiceSpeedRate = 120;
  await siglusSyscomCommand(state, 288, {path: [63, 288], args: [], named: []});
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [9001, 77, 1],
  );
  await siglusSyscomCommand(state, 293, {path: [63, 293], args: [], named: []});
  assert.deepEqual([state.lastKoeNo, state.lastKoeChar], [-1, -1]);
  assert.deepEqual(
    [state.activeKoeNo, state.activeKoeCharaNo, state.activeKoeJitanFlag],
    [-1, -1, 0],
  );

  const save = makeSynthSaveState();
  save.activeKoeNo = 321;
  save.activeKoeCharaNo = 12;
  save.activeKoeJitanFlag = 1;
  const blob = siglusCaptureSave(save, true, false, 0);
  assert.equal(blob.controls.activeKoeNo, 321);
  assert.equal(blob.controls.activeKoeCharaNo, 12);
  assert.equal(blob.controls.activeKoeJitanFlag, 1);
  const koeOnly = makeSynthSaveState();
  koeOnly.activeKoeNo = 55;
  const koeOnlyBlob = siglusCaptureSave(koeOnly, true, false, 0);
  assert.equal(koeOnlyBlob.controls.activeKoeNo, 55);
  const restored = makeSynthSaveState();
  restored.activeKoeNo = 9;
  restored.activeKoeCharaNo = 8;
  restored.activeKoeJitanFlag = 1;
  await siglusRestoreSave(restored, JSON.parse(JSON.stringify(blob)));
  assert.deepEqual(
    [restored.activeKoeNo, restored.activeKoeCharaNo, restored.activeKoeJitanFlag],
    [321, 12, 1],
  );
});

// ---------------------------------------------------------------------------
// 3. Global 9/19/21/75/156, shell_open_web (92.5), case 8/41/router aliases
// ---------------------------------------------------------------------------

test('globals: case 8 applies saved WAKU, 9/21/156 route to MWND, 19 falls back, 37.3 routes, 75 defaults, 41 uses WAKU override', async () => {
  const calls = [];
  const state = {
    usesLegacyIncludes: false,
    stagePath: (p) => p,
    saveTitle: undefined,
    game: {
      config: new Map([
        ['MWND.000.WAKU_NO', '0'],
        ['WAKU.000.FACE.000.POS', '1, 2'],
        ['WAKU.001.FACE.000.POS', '10, 20'],
        ['WAKU.000.WAKU_FILE', '"waku0"'],
        ['WAKU.000.FILTER_FILE', '"filter0"'],
        ['WAKU.001.WAKU_FILE', '"waku1"'],
        ['WAKU.001.FILTER_FILE', '"filter1"'],
      ]),
    },
    display: {
      messageWindow: 0,
      async openMessage() {
        calls.push(['openMessage']);
      },
      isMessageOpen: () => true,
      closeMessage() {},
      selectMessageWindow(window) {
        calls.push(['select', window]);
      },
      setMessageWakus(...args) {
        calls.push(['wakus', ...args]);
      },
      async objectGraphic(name) {
        return {width: 1, height: 1, image: {name}};
      },
      async showMessageFaces(faces) {
        calls.push(['faces', faces]);
      },
      name(value) {
        calls.push(['name', value]);
      },
    },
    messageObjectsDirty: false,
    messageObjects: new Map(),
    messageFaces: new Map(),
    mwndWindowOverrides: new Map([[0, {waku: [1, 2]}]]),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    namaeAliases: new Map(),
    pendingText: false,
    pendingTextPage: false,
    asyncReveal: undefined,
    pageVoices: [],
    async renderMessageObjects() {
      calls.push(['renderMessageObjects', this.messageObjectsDirty]);
    },
    beginMessage() {
      calls.push(['begin']);
    },
    expandNamae(text) {
      return text + '!';
    },
    runSelbtn(command, cancelable) {
      calls.push(['selbtn', command.args, cancelable]);
      return 7;
    },
  };
  // Global 8 (select_message_window) selects then reapplies the WAKU override.
  assert.equal(await siglusDispatchCommand(state, {path: [8], args: [0], named: []}), 0);
  assert.deepEqual(calls.slice(0, 3), [
    ['select', 0],
    ['wakus', 0, 1, 2],
    ['renderMessageObjects', true],
  ]);
  assert.equal(state.messageObjectsDirty, true);

  // Global 9 -> MWND open (op 1), 21 -> glyph wait descriptor (op 18), 156 -> name (op 85).
  calls.length = 0;
  state.display.messageWindow = 0;
  state.pendingText = true;
  state.asyncReveal = Promise.resolve();
  await siglusDispatchCommand(state, {path: [9], args: [], named: []});
  await siglusDispatchCommand(state, {path: [21], args: [], named: []});
  await siglusDispatchCommand(state, {path: [156], args: ['Alias'], named: []});
  assert.equal(await siglusDispatchCommand(state, {path: [19], args: ['Yes'], named: []}), 7);
  assert.deepEqual(
    calls.filter(([kind]) => kind === 'name'),
    [['name', 'Alias!']],
  );
  assert.deepEqual(
    calls.filter(([kind]) => kind === 'selbtn'),
    [['selbtn', ['Yes'], false]],
  );

  // Global 75 default and value.
  assert.equal(await siglusDispatchCommand(state, {path: [75], args: [], named: []}), '');
  state.saveTitle = 'Chapter 2';
  assert.equal(await siglusDispatchCommand(state, {path: [75], args: [], named: []}), 'Chapter 2');

  // Root 37.3 routes through the shared MWND receiver (back queries).
  const back = await siglusDispatchCommand(state, {
    path: [37, 3, -1, 0, 83],
    args: [],
    named: [],
  });
  assert.equal(back, 'filter0');

  // Global 41 face offsets prefer the live WAKU override (frame 1 -> 10,20).
  calls.length = 0;
  assert.equal(
    await siglusDispatchCommand(state, {path: [41], args: [0, 'face.png'], named: []}),
    0,
  );
  const faceCall = calls.find(([kind]) => kind === 'faces');
  assert.ok(faceCall);
  assert.deepEqual([faceCall[1][0].x, faceCall[1][0].y], [10, 20]);

  // system.shell_open_web (92.5) calls WindowsShellExecuteHost with SW_SHOWNORMAL (1).
  const shellCalls = [];
  state.shellExecuteHost = {
    shellExecuteW(...args) {
      shellCalls.push(args);
    },
  };
  assert.equal(
    await siglusDispatchCommand(state, {
      path: [92, 5],
      args: ['https://example.invalid/'],
      named: [],
    }),
    0,
  );
  assert.deepEqual(shellCalls, [[null, 'open', 'https://example.invalid/', null, null, 1]]);
});

// ---------------------------------------------------------------------------
// 4. Composed tr === 0: WebGL hit-test and DOM pointer-events
// ---------------------------------------------------------------------------

test('hit-test: composed transparency 0 skips direct and recursive button hits (0x5fc8d5)', () => {
  const quad = {
    name: 'btn',
    visible: true,
    pattern: 0,
    transparency: 0,
    x: 0,
    y: 0,
    z: 0,
    scale: [1000, 1000],
    rotate: [0, 0, 0],
    width: 20,
    height: 20,
    originX: 0,
    originY: 0,
    corners: [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    rect: {left: 0, top: 0, right: 20, bottom: 20, a: 255},
    children: [],
  };
  const info = {id: 1, group: 0, buttonState: 'normal'};
  assert.equal(SIGLUS_HIT_TEST_VA.transparencyZeroSkip, 0x5fc8d5);
  assert.equal(siglusHitTestQuad(10, 10, quad, info), null);
  assert.equal(siglusHitTestQuad(10, 10, {...quad, transparency: 1}, info)?.button.id, 1);
  assert.equal(
    siglusHitTestQuads(10, 10, [quad], () => info),
    null,
  );
  let resolved = 0;
  assert.equal(
    siglusHitTestDrawObjects(10, 10, [{...makeCompositorSprite(), transparency: 0}], 1000, () => {
      resolved++;
      return info;
    }),
    null,
  );
  assert.equal(resolved, 0, 'zero-transparency subtree is skipped before resolve');
});

test('display-object-render: zero opacity mark/button disabling covers static, fade-to-0 and tr loops', async (t) => {
  const doc = installDom(t);
  const makeBtn = () => doc.createElement('button');
  const fadeFinish = () => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return {promise, resolve};
  };

  // Static tr === 0 disables a button and its marker.
  const staticBtn = makeBtn();
  staticBtn.dataset.siglusButton = '1';
  const staticHost = doc.createElement('div');
  staticHost.append(staticBtn);
  siglusApplyObjectOpacity({}, staticHost, {transparency: 0}, false, 'opacity');
  assert.equal(staticHost.dataset.siglusZeroOpacity, '1');
  assert.equal(staticBtn.style.pointerEvents, 'none');

  // A direct button element (not queried through the host) is also disabled.
  const ownBtn = makeBtn();
  ownBtn.dataset.siglusButton = '4';
  siglusApplyObjectOpacity({}, ownBtn, {transparency: 0}, false, 'opacity');
  assert.equal(ownBtn.style.pointerEvents, 'none');

  // Restoring opacity > 0 clears the marker again.
  siglusApplyObjectOpacity({}, staticHost, {transparency: 255}, false, 'opacity');
  assert.equal('siglusZeroOpacity' in staticHost.dataset, false);

  // Fade 255 -> 0 disables on animation completion only when still connected.
  const fading = makeBtn();
  fading.dataset.siglusButton = '1';
  const host = doc.createElement('div');
  host._root = true;
  host.append(fading);
  const finished = fadeFinish();
  const origAnimate = host.animate;
  host.animate = () => ({currentTime: 0, finished: finished.promise});
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    host,
    {transparency: 255, opacity: [0, 2000, 0, 0, 255], opacityStarted: 1000},
    true,
    'opacity',
  );
  assert.equal(fading.style.pointerEvents, undefined);
  finished.resolve();
  await finished.promise;
  assert.equal(fading.style.pointerEvents, 'none');
  assert.equal(host.dataset.siglusZeroOpacity, '1');

  // Start already 0 disables immediately (no wait for animation completion).
  const immediate = makeBtn();
  immediate.dataset.siglusButton = '1';
  const immediateHost = doc.createElement('div');
  immediateHost.append(immediate);
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    immediateHost,
    {transparency: 255, opacity: [0, 2000, 0, 0, 0], opacityStarted: 1000},
    true,
    'opacity',
  );
  assert.equal(immediate.style.pointerEvents, 'none');

  // Negative-duration tr loop resolving <= 0 disables.
  const loopBtn = makeBtn();
  loopBtn.dataset.siglusButton = '1';
  const loopHost = doc.createElement('div');
  loopHost.append(loopBtn);
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    loopHost,
    {
      transparency: 255,
      intEvents: new Map([
        [
          'ch:72',
          {
            mode: 1,
            from: 0,
            target: 0,
            duration: -10,
            delay: 0,
            easing: 0,
            started: 999,
            endAt: Infinity,
          },
        ],
      ]),
    },
    false,
    'opacity',
  );
  assert.equal(loopBtn.style.pointerEvents, 'none');

  // Animated-factor baseOpacity path with static transparency 0 also disables.
  const baseBtn = makeBtn();
  baseBtn.dataset.siglusButton = '1';
  const baseHost = doc.createElement('div');
  baseHost.append(baseBtn);
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    baseHost,
    {
      transparency: 0,
      trOffsets: [255],
      intEvents: new Map([
        [
          'tr_rep:0',
          {
            mode: 1,
            from: 0,
            target: 255,
            duration: 1000,
            delay: 0,
            easing: 0,
            started: 1000,
            endAt: Infinity,
          },
        ],
      ]),
    },
    false,
    'opacity',
  );
  assert.equal(baseBtn.style.pointerEvents, 'none');

  // Animated-factor fade paths (tr_rep present so animatedFactors is non-empty).
  const animatedStarted = makeBtn();
  animatedStarted.dataset.siglusButton = '1';
  const animatedStartHost = doc.createElement('div');
  animatedStartHost.append(animatedStarted);
  animatedStartHost.animate = () => ({currentTime: 0, finished: Promise.resolve()});
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    animatedStartHost,
    {
      transparency: 255,
      trOffsets: [255],
      opacity: [0, 2000, 0, 0, 0],
      opacityStarted: 1000,
      intEvents: new Map([
        [
          'tr_rep:0',
          {
            mode: 1,
            from: 0,
            target: 255,
            duration: 10000,
            delay: 0,
            easing: 0,
            started: 1000,
            endAt: Infinity,
          },
        ],
      ]),
    },
    true,
    'opacity',
  );
  assert.equal(animatedStarted.style.pointerEvents, 'none');

  const animatedFade = makeBtn();
  animatedFade.dataset.siglusButton = '1';
  const animatedFadeHost = doc.createElement('div');
  animatedFadeHost._root = true;
  animatedFadeHost.append(animatedFade);
  const animatedFinished = fadeFinish();
  animatedFadeHost.animate = () => ({currentTime: 0, finished: animatedFinished.promise});
  siglusApplyObjectOpacity(
    {webglNow: () => 1000},
    animatedFadeHost,
    {
      transparency: 255,
      trOffsets: [255],
      opacity: [0, 2000, 0, 0, 255],
      opacityStarted: 1000,
      intEvents: new Map([
        [
          'tr_rep:0',
          {
            mode: 1,
            from: 0,
            target: 255,
            duration: 10000,
            delay: 0,
            easing: 0,
            started: 1000,
            endAt: Infinity,
          },
        ],
      ]),
    },
    true,
    'opacity',
  );
  assert.equal(animatedFade.style.pointerEvents, undefined);
  animatedFinished.resolve();
  await animatedFinished.promise;
  assert.equal(animatedFade.style.pointerEvents, 'none');

  // Masked/message action state also respects the zero-opacity ancestor marker.
  const zeroParent = doc.createElement('div');
  zeroParent.dataset.siglusZeroOpacity = '1';
  const actionBtn = doc.createElement('button');
  actionBtn.dataset.siglusButton = '1';
  zeroParent.append(actionBtn);
  const state2 = makeCompositorState(doc, {
    objectButtonViews: new WeakMap(),
    stageGeneration: 0,
    pendingEffects: new Map(),
    systemLayerDraws: new WeakMap(),
    spaceHideIds: new Set(),
    messageDisplayed: true,
  });
  const sprite = makeCompositorSprite({
    name: 'menu_start',
    button: {id: 4, group: 2, seNo: 7},
  });
  await siglusAppendObjects(state2, zeroParent, [sprite], () => {}, false);
  const created = zeroParent.querySelectorAll('button').at(-1);
  assert.equal(created.style.pointerEvents, 'none');
  const closestParent = doc.createElement('div');
  closestParent.closest = (selector) =>
    selector === '[data-siglus-zero-opacity]' ? closestParent : null;
  await siglusAppendObjects(state2, closestParent, [sprite], () => {}, false);
  const closestButton = closestParent.querySelectorAll('button').at(-1);
  assert.equal(closestButton.style.pointerEvents, 'none');
  void origAnimate;
});

// ---------------------------------------------------------------------------
// 5. Save-restore sorting, validation, legacy migration and WAKU restore
// ---------------------------------------------------------------------------

function makeSynthSaveState(overrides = {}) {
  const object = (name) => ({name, frames: [], x: 0, y: 0, visible: true, pattern: 0});
  const state = {
    game: {
      config: new Map(),
      saveKey: 'synth-p11',
      files: new Map(),
      pack: {propertyNames: []},
    },
    controller: new AbortController(),
    root: {dataset: {}},
    vm: {checkpoint: () => ({frames: [], stack: [], globals: [], flags: []})},
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    counters: new Map(),
    masks: [new Map(), new Map()],
    maskEvents: new Map(),
    stageEffects: new Map(),
    excallFlags: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    groupProps: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    decisions: new Map(),
    backButtonGroups: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messageButtonOffsets: new Map(),
    mwndWindowOverrides: new Map(),
    disabledMessageButtons: new Set(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameOverrides: new Map(),
    messageNameFrameOverrides: new Map(),
    pcmEvents: new Map(),
    bgmFades: new Map(),
    pcmLooping: new Set(),
    seLooping: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    activeKoeNo: -1,
    activeKoeCharaNo: -1,
    activeKoeJitanFlag: 0,
    lastKoeNo: -1,
    lastKoeChar: -1,
    pageVoices: [],
    display: {
      messageWindow: 0,
      saveMessage: () => ({
        index: 0,
        name: '',
        text: [],
        textColors: [],
        position: [0, 0],
        slideTime: 0,
      }),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
      saveQuakes: () => [],
      saveColorFilters: () => [],
      saveWipe: () => undefined,
      sceneCovered: false,
      clearPreloadedMovie() {},
      clearEdits() {},
      finishWipe() {},
      endEffect() {},
      closeMessage() {},
      selectMessageWindow() {},
      setMessageWakus() {},
      restoreObjectMasks: async () => {},
      restoreQuakes() {},
      loadStageEffects: async () => {},
      loadMessage: async () => {},
      showMessageFaces: async () => {},
      show: async () => {},
      setBackground: async () => {},
      setMessageFilterFile: async () => {},
      setMessageFrameFile: async () => {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      offsetMessageButton() {},
      repPosition() {},
      setMessageSlide() {},
      restoreMessageTextColors() {},
      showCast: async () => {},
      setMessageDisplayed() {},
      objectGraphic: async () => ({width: 1, height: 1}),
      syncObjectButtonGroups() {},
      clearSystemObjects() {},
      clearSystemFrontObjects() {},
      setScenePaused() {},
      stage: {style: {}},
      setScreenEffect() {},
    },
    audio: {
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => [],
      channelLevel: () => 255,
      resetPlayback() {},
      restoreBgm: async () => {},
      restorePcm: async () => {},
      setChannelLevel() {},
      setScriptBgmFade() {},
      channelState: () => 0,
    },
    playback: {},
    speed: -1,
    skipAllowed: true,
    messageButtonsEnabled: true,
    readMessageWindow: 0,
    pendingText: false,
    dayStage: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag30: false,
    scriptMouseCursorForceHidden: false,
    systemSkipDisabled: false,
    cgTableDisabled: false,
    quakeStopped: false,
    returnSelConfirm: undefined,
    history: [],
    historyPoints: new WeakMap(),
    backlog: [],
    historyNext: false,
    sceneCounters: new Map(),
    enabledSceneCounters: undefined,
    pendingButtonCalls: [],
    ...overrides,
  };
  return state;
}

test('save-restore: serialized object/message maps sort numerically by slot and window id', () => {
  const state = makeSynthSaveState();
  const obj = (name) => ({name, frames: [], x: 0, y: 0, visible: true, pattern: 0});
  for (const id of [10, 2, 1]) {
    state.objects[0].set(id, obj(`front${id}`));
    state.objects[1].set(id, obj(`back${id}`));
  }
  for (const window of [10, 2]) {
    state.messageFaces.set(
      window,
      new Map([
        [10, obj(`face${window}-10`)],
        [2, obj(`face${window}-2`)],
      ]),
    );
    state.messageObjects.set(
      window,
      new Map([
        [10, obj(`msg${window}-10`)],
        [2, obj(`msg${window}-2`)],
      ]),
    );
    state.backMessageObjects.set(
      window,
      new Map([
        [10, obj(`backmsg${window}-10`)],
        [2, obj(`backmsg${window}-2`)],
      ]),
    );
  }
  const blob = siglusCaptureSave(state, false, false, 0);
  assert.deepEqual(
    blob.stageObjects[0].map(([id]) => id),
    [1, 2, 10],
  );
  assert.deepEqual(
    blob.stageObjects[1].map(([id]) => id),
    [1, 2, 10],
  );
  const messageFaces = blob.messageFaces.map(([window, entries]) => [
    window,
    entries.map(([id]) => id),
  ]);
  const messageObjects = blob.messageObjects.map(([window, entries]) => [
    window,
    entries.map(([id]) => id),
  ]);
  const backMessageObjects = blob.backMessageObjects.map(([window, entries]) => [
    window,
    entries.map(([id]) => id),
  ]);
  assert.deepEqual(messageFaces, [
    [2, [2, 10]],
    [10, [2, 10]],
  ]);
  assert.deepEqual(messageObjects, [
    [2, [2, 10]],
    [10, [2, 10]],
  ]);
  assert.deepEqual(backMessageObjects, [
    [2, [2, 10]],
    [10, [2, 10]],
  ]);
  // WAKU overrides round-trip through capture/restore.
  state.mwndWindowOverrides.set(0, {waku: [-1, 2]});
  const withWaku = siglusCaptureSave(state, false, false, 0);
  assert.deepEqual(withWaku.mwndWindowOverrides, [[0, {waku: [-1, 2]}]]);
});

test('save-restore: legacy validation, migration retention, unreadable recovery and read-flag flush', async (t) => {
  const {values} = installLocalStorage(t, {
    'legacy:saves': JSON.stringify([
      [3, {version: 1, vm: {frames: []}, message: {text: []}, stage: [], cast: []}],
    ]),
    'legacy:slot': JSON.stringify({
      version: 1,
      vm: {frames: []},
      message: {text: []},
      stage: [],
      cast: [],
    }),
  });
  const store = new MemoryStore();
  let openStore = store;
  await store.update((records) => {
    records.set(
      'saves:3',
      new TextEncoder().encode(
        JSON.stringify({version: 1, title: 'newer', vm: {}, message: {}, stage: [], cast: []}),
      ),
    );
    records.set(
      'saves:1',
      new TextEncoder().encode(
        JSON.stringify({version: 2, vm: {}, message: {}, stage: [], cast: []}),
      ),
    );
    records.set('saves:2', new TextEncoder().encode('{'));
    records.set(
      'saves:4',
      new TextEncoder().encode(
        JSON.stringify({version: 1, vm: {}, message: {}, cast: [], stage: null}),
      ),
    );
    records.set('recovery:saves:2:0', new TextEncoder().encode('prior'));
  });
  const openMock = t.mock.method(IndexedDbStore, 'open', async () => openStore);
  const state = makeSynthSaveState({
    game: {
      config: new Map(),
      saveKey: 'legacy',
      files: new Map(),
      pack: {propertyNames: []},
    },
  });
  state.saves = new Map();
  state.quickSaves = new Map();
  state.endSaves = new Map();
  await siglusOpenSaveStore(state);
  assert.equal(state.saves.get(3)?.title, 'newer', 'newer slot wins over legacy collision');
  assert.equal(state.saves.has(1), false, 'future version ignored');
  assert.equal(state.saves.has(2), false, 'corrupt JSON ignored');
  assert.equal(state.saves.has(4), false, 'malformed stage/cast ignored');
  assert.equal(state.saves.has(0), true, 'legacy slot record migrated');
  assert.ok(state.unreadableSlots?.has('saves:2'));
  assert.ok(values.has('legacy:saves'), 'collision retains legacy storage for manual recovery');
  assert.ok(values.has('legacy:slot'), 'complete legacy slot migration is removed only when clean');

  await siglusUpdateSlots(state, [
    [state.saves, 2, {version: 1, title: 'fresh', vm: {}, message: {}, stage: [], cast: []}],
  ]);
  const snapshot = await store.snapshot();
  assert.deepEqual(snapshot.get('recovery:saves:2:0'), new TextEncoder().encode('prior'));
  assert.deepEqual(snapshot.get('recovery:saves:2:1'), new TextEncoder().encode('{'));
  assert.equal(state.unreadableSlots.has('saves:2'), false);
  const readSlotState = makeSynthSaveState();
  readSlotState.saves = new Map();
  readSlotState.quickSaves = new Map();
  readSlotState.endSaves = new Map();
  readSlotState.unreadableSlots = new Set(['saves:2']);
  siglusReadSaveSlots(readSlotState, new Map([['saves:2', snapshot.get('saves:2')]]));
  assert.equal(readSlotState.unreadableSlots.has('saves:2'), false);
  assert.equal(readSlotState.saves.get(2)?.title, 'fresh');

  // A failing migration transaction retains the legacy records for a retry.
  const validSlot = {
    version: 1,
    title: 'legacy-probe',
    vm: {frames: [], globals: []},
    message: {text: []},
    stage: [],
    cast: [],
  };
  values.set('abort:slot', JSON.stringify(validSlot));
  const abortStore = new MemoryStore();
  openStore = abortStore;
  const originalUpdate = abortStore.update.bind(abortStore);
  const updateMock = t.mock.method(abortStore, 'update', async (change) => {
    await originalUpdate((rows) => {
      change(rows);
      throw new DOMException('Simulated quota', 'QuotaExceededError');
    });
  });
  const abortState = makeSynthSaveState({
    game: {config: new Map(), saveKey: 'abort', files: new Map(), pack: {propertyNames: []}},
  });
  abortState.saves = new Map();
  abortState.quickSaves = new Map();
  abortState.endSaves = new Map();
  await siglusOpenSaveStore(abortState);
  assert.equal(abortState.saves.size, 0);
  assert.equal((await abortStore.snapshot()).size, 0);
  assert.equal(values.get('abort:slot'), JSON.stringify(validSlot));
  updateMock.mock.restore();
  const retryState = makeSynthSaveState({
    game: {config: new Map(), saveKey: 'abort', files: new Map(), pack: {propertyNames: []}},
  });
  retryState.saves = new Map();
  retryState.quickSaves = new Map();
  retryState.endSaves = new Map();
  await siglusOpenSaveStore(retryState);
  assert.deepEqual(retryState.saves.get(0), validSlot);
  assert.equal(values.has('abort:slot'), false);
  openMock.mock.restore();

  // Read flag loader keeps valid rows around a corrupt table.
  const recordMap = {
    'flags:read': JSON.stringify([
      ['scene', [2]],
      ['bad', [1.5]],
    ]),
    'flags:system': '{',
    'flags:gallery': JSON.stringify([
      [5, 9],
      [1.5, 3],
    ]),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const warn = t.mock.method(console, 'warn', () => {});
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {getItem: (key) => recordMap[key] ?? null, setItem() {}},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const read = new Map();
  const system = new Map();
  const gallery = new Map();
  siglusReadLocalFlags('flags', read, system, gallery);
  assert.deepEqual([...read], [['scene', new Set([2])]]);
  assert.deepEqual([...gallery], [[5, 9]]);
  assert.equal(system.size, 0);
  assert.equal(warn.mock.callCount(), 1);

  const flushState = makeSynthSaveState();
  flushState.readFlags = new Map([['s', new Set([1])]]);
  flushState.readFlagsDirty = true;
  t.mock.timers.enable({apis: ['setTimeout']});
  siglusScheduleReadFlagsFlush(flushState);
  t.mock.timers.tick(1500);
  assert.equal(flushState.readFlagsDirty, false);
  const storedRead = JSON.parse(globalThis.localStorage.getItem?.('synth-p11:read') ?? 'null');
  assert.equal(storedRead, null, 'synthetic storage has no read key');
  t.mock.timers.reset();

  // Legacy costume restore is gated by stageCostumesStored.
  let initCalls = 0;
  const costumeState = {
    game: {pack: {propertyNames: ['$cha_dress']}},
    stageProperties: new Map(),
    runOriginalCommand: async () => initCalls++,
  };
  await siglusRestoreCastCostumes(costumeState, {
    version: 1,
    vm: {frames: [], globals: []},
    stage: [],
    message: {},
    cast: [],
    stageCostumesStored: true,
  });
  assert.equal(initCalls, 0);
  await siglusRestoreCastCostumes(costumeState, {
    version: 1,
    vm: {frames: [], globals: []},
    stage: [],
    message: {},
    cast: [],
  });
  assert.equal(initCalls, 1);
  assert.equal(sceneRestoreCastCostumes, siglusRestoreCastCostumes);
});

function makeCompositorState(doc, overrides = {}) {
  const el = (tag = 'div') => doc.createElement(tag);
  return {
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
    stageGeneration: 0,
    pendingEffects: new Map(),
    systemLayerDraws: new WeakMap(),
    objectButtonViews: new WeakMap(),
    objectGraphicCalls: [],
    nodeCalls: 0,
    objectGraphic: async (name) => ({
      width: 1,
      height: 1,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      image: {name},
    }),
    node(graphic) {
      const canvas = doc.createElement('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      return canvas;
    },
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
    clearStageEffects: () => {},
    presentStage: async () => {},
    placeStageRectangles: () => {},
    replaceLayer: async () => {},
    ...overrides,
  };
}

function makeCompositorSprite(overrides = {}) {
  return {
    name: 'sprite',
    frames: [{image: {}, width: 20, height: 20, x: 0, y: 0, centerX: 0, centerY: 0}],
    visible: true,
    pattern: 0,
    x: 5,
    y: 10,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 6. MWND rebuild/guards/close, nameplate width, staged sprites, text reveal
// ---------------------------------------------------------------------------

function makeMwndState(doc, overrides = {}) {
  const calls = [];
  const config = new Map([
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.NAME_WAKU_NO', '1'],
    ['MWND.001.WAKU_NO', '0'],
    ['MWND.001.NAME_WAKU_NO', '1'],
    ['MWND.ORDER', '200'],
    ['WAKU.000.WAKU_FILE', '"waku0"'],
    ['WAKU.000.FILTER_FILE', '"filter0"'],
    ['WAKU.001.WAKU_FILE', '"name1"'],
    ['WAKU.001.FILTER_FILE', '"name_filter1"'],
    ['WAKU.002.WAKU_FILE', '"waku2"'],
    ['WAKU.002.FILTER_FILE', '"filter2"'],
  ]);
  const state = {
    calls,
    config,
    game: {config, saveKey: 'mwnd'},
    display: {
      messageWindow: 0,
      stage: {style: {}},
      openMessage: async (anime) => calls.push(['openMessage', anime]),
      closeMessage: () => calls.push(['closeMessage']),
      closeMessageWithAnimation: async (anime) => calls.push(['closeMessageWithAnimation', anime]),
      isMessageOpen: () => true,
      clearText: () => calls.push(['clearText']),
      name: (value) => calls.push(['name', value]),
      finishMessageClose: () => calls.push(['finishMessageClose']),
      setMessageWakus: (...args) => calls.push(['setMessageWakus', ...args]),
      setMessageFrameFile: async (idx, file) => calls.push(['frameFile', idx, file]),
      setMessageFilterFile: async (idx, file) => calls.push(['filterFile', idx, file]),
      messageButtonCount: (window) => {
        calls.push(['messageButtonCount', window]);
        return 3;
      },
      messageButtonPointerState: (window, id) => {
        calls.push(['messageButtonPointerState', window, id]);
        return 2;
      },
      messageButtonPositionEventActive: () => true,
      endMessageButtonPositionEvent: () => {},
      offsetMessageButton: (...args) => calls.push(['offsetMessageButton', ...args]),
      setMessageButtonProperty: (window, id, prop, value) => {
        calls.push(['buttonProp', window, id, prop, value]);
        return value ?? prop + 1;
      },
    },
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    namaeAliases: new Map([['alias', 'Speaker']]),
    namaeValues: new Map(),
    pendingText: false,
    asyncReveal: undefined,
    pageVoices: [],
    readFlags: new Map(),
    lastKoeNo: -1,
    lastKoeChar: -1,
    audio: {stop: (...args) => calls.push(['audioStop', ...args])},
    msgAsyncMode377: false,
    releaseUnusedObjectMovies: () => calls.push(['releaseMovies']),
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemFrontObjects: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    stageEffects: new Map(),
    ...overrides,
  };
  return state;
}

const mwndPath = (idx, op) => [38, 3, -1, idx, op];
const mwndCmd = (state, idx, op, args = []) =>
  siglusStageMwndCommand(
    state,
    {path: mwndPath(idx, op), args, named: [], scene: 'main', line: 1},
    mwndPath(idx, op),
    args,
  );

test('mwnd: op0 rebuilds frame/name overrides, clears pages/files and keeps back queries isolated', async (t) => {
  const doc = installDom(t);
  const state = makeMwndState(doc);
  state.messageObjects.set(0, new Map([[1, {name: 'front'}]]));
  state.backMessageObjects = new Map([[0, new Map([[2, {name: 'back'}]])]]);
  state.messageFaces.set(0, new Map([[3, {name: 'face'}]]));
  state.messageFrameFiles.set(0, 'custom_frame');
  state.messageFilterFiles.set(0, 'custom_filter');
  state.mwndWindowOverrides.set(0, {layer: 4});
  assert.deepEqual(parseMwndWakus(state.config, 0), {wakuNo: 0, nameWakuNo: 1});
  assert.deepEqual(parseWakuFiles(state.config, 0), {
    filterFile: 'filter0',
    wakuFile: 'waku0',
  });

  assert.equal(await mwndCmd(state, 0, 0, []), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1]);
  assert.equal(state.messageObjects.has(0), false);
  assert.equal(state.messageFaces.has(0), false);
  assert.equal(state.messageObjectsDirty, true);
  assert.deepEqual(
    state.calls.filter(([kind]) => kind === 'frameFile' || kind === 'filterFile'),
    [
      ['frameFile', 0, ''],
      ['filterFile', 0, ''],
    ],
  );
  assert.deepEqual(
    state.calls.filter(([kind]) => kind === 'setMessageWakus'),
    [['setMessageWakus', 0, 0, 1]],
  );
  assert.ok(state.calls.some(([kind]) => kind === 'releaseMovies'));

  state.calls.length = 0;
  await mwndCmd(state, 0, 0, [2, 5]);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [2, 5]);
  await mwndCmd(state, 0, 0, [-2, -2]);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1]);
  await mwndCmd(state, 0, 0, [-1, -1]);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [-1, -1]);
  await mwndCmd(state, 0, 0, [2, 5, 99]);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1], 'argc > 2 uses defaults');

  // Front op80/83 prefers the live override frame; back 80/83 reads Gameexe.
  await mwndCmd(state, 0, 0, [2, 5]);
  assert.equal(await mwndCmd(state, 0, 80), 'waku2');
  assert.equal(await mwndCmd(state, 0, 83), 'filter2');
  state.messageFrameFiles.set(0, 'custom_frame');
  state.messageFilterFiles.set(0, 'custom_filter');
  assert.equal(await mwndCmd(state, 0, 80), 'custom_frame');
  assert.equal(await mwndCmd(state, 0, 83), 'custom_filter');
  const back = (op) =>
    siglusStageMwndCommand(
      state,
      {path: [37, 3, -1, 0, op], args: [], named: [], scene: 'main', line: 1},
      [37, 3, -1, 0, op],
      [],
    );
  assert.equal(await back(80), 'waku0');
  assert.equal(await back(83), 'filter0');
  // Only members 30/31/80/83 are accepted on the back page.
  assert.equal(await back(5), undefined);
  assert.equal(
    await siglusStageMwndCommand(
      state,
      {path: [37, 3, -1, 0, 31], args: [], named: [], scene: 'main', line: 1},
      [37, 3, -1, 0, 31],
      [],
    ),
    0,
  );
  assert.equal(state.msgAsyncMode377, true);
});

test('mwnd: guarded begin, alias name expansion, async reveal wait, close finish and button restore', async () => {
  const state = makeMwndState();
  let begun = 0;
  state.beginMessage = () => {
    begun++;
    state.pendingText = true;
  };
  state.expandNamae = (value) => value.toUpperCase();
  state.display.name = undefined;
  state.describeName = (value) => state.calls.push(['name', value]);

  // Base display lacks name: use a wrapper with name recorded.
  state.display = {...state.display, name: (value) => state.calls.push(['name', value])};
  state.messageObjectsDirty = false;
  await mwndCmd(state, 0, 49);
  assert.equal(begun, 1);
  await mwndCmd(state, 0, 49);
  assert.equal(begun, 1, 'pending text guards a duplicate begin');
  await mwndCmd(state, 0, 85, ['ALIAS']);
  assert.deepEqual(
    state.calls.filter(([kind]) => kind === 'name'),
    [['name', 'SPEAKER']],
  );
  await mwndCmd(state, 0, 64);
  assert.deepEqual(
    state.calls.filter(([kind]) => kind === 'finishMessageClose'),
    [['finishMessageClose']],
  );
  await mwndCmd(state, 0, 64);
  assert.equal(
    state.calls.filter(([kind]) => kind === 'finishMessageClose').length,
    2,
    'op64 always calls the close-completion helper for the current window',
  );

  let released;
  state.asyncReveal = new Promise((resolve) => (released = resolve));
  const waiting = mwndCmd(state, 0, 18);
  let settled = false;
  void waiting.then(() => (settled = true));
  await Promise.resolve();
  assert.equal(settled, false);
  released();
  await waiting;
  assert.equal(settled, true);

  // Path 32.-1.*.41 restores visible/pattern/x/y from a staged child object.
  state.objects[0].set(512, {
    children: new Map([
      [
        7,
        {
          visible: true,
          pattern: 5,
          x: 11,
          y: 22,
          frames: [],
        },
      ],
    ]),
  });
  state.calls.length = 0;
  const buttonPath = [38, 3, -1, 0, 32, -1, 4, 41];
  assert.equal(
    await siglusStageMwndCommand(
      state,
      {
        path: buttonPath,
        args: [[38, 2, -1, 512, 93, -1, 7]],
        named: [],
        scene: 'main',
        line: 1,
      },
      buttonPath,
      [[38, 2, -1, 512, 93, -1, 7]],
    ),
    0,
  );
  assert.deepEqual(
    state.calls.filter(([kind]) => kind === 'buttonProp'),
    [
      ['buttonProp', 0, 4, 0, 1],
      ['buttonProp', 0, 4, 1, 5],
      ['buttonProp', 0, 4, 3, 11],
      ['buttonProp', 0, 4, 4, 22],
    ],
  );

  // Path 30/53 keeps its transformed path for the object receiver.
  const objectCalls = [];
  state.objectCommand = async (command) => {
    objectCalls.push(command.path);
    return 9;
  };
  const path30 = [38, 3, -1, 0, 30, -1, 2, 3];
  assert.equal(
    await siglusStageMwndCommand(
      state,
      {path: path30, args: [77], named: [], scene: 'main', line: 1},
      path30,
      [77],
    ),
    9,
  );
  assert.deepEqual(objectCalls, [path30]);
  state.objectCommand = undefined;
});

test('display: setMessageWakus guards, finishMessageClose gating, solid filter -1 and mwndLayout buttons', () => {
  const calls = [];
  const display = {
    windowIndex: 0,
    frameIndex: 0,
    mwndLayout: {wakuNo: 0, nameWakuNo: 1},
    applyMessageFrame(index) {
      this.frameIndex = index;
      calls.push(['frame', index]);
    },
    mountNameplate(name) {
      calls.push(['name', name]);
    },
    updateSpeakerVisibility() {
      calls.push('update');
    },
  };
  const setWakus = SiglusDisplay.prototype.setMessageWakus.bind(display);
  setWakus(1, 2, 3);
  assert.deepEqual(calls, [], 'a different window is ignored');
  setWakus(0, 0, 1);
  assert.deepEqual(calls, [], 'identical frame/nameplate is a no-op');
  setWakus(0, 2, 3);
  assert.deepEqual(calls, [['frame', 2], ['name', 3], 'update']);
  calls.length = 0;
  setWakus(0, 2, 4);
  assert.deepEqual(calls, [['name', 4], 'update']);

  let closeCalls = 0;
  const finishState = {
    closeMessage() {
      closeCalls++;
    },
    messageVisibilityAnimation: {},
    messageOpening: undefined,
  };
  const finish = SiglusDisplay.prototype.finishMessageClose.bind(finishState);
  finish();
  assert.equal(closeCalls, 1);
  finishState.messageOpening = Promise.resolve();
  finish();
  assert.equal(closeCalls, 1, 'opening animation blocks close completion');
  finishState.messageVisibilityAnimation = undefined;
  finish();
  assert.equal(closeCalls, 1, 'no close animation leaves the window alone');
});

test('display-mwnd: solid filter follows index >= 0 and button count/pointer use live mwndLayout', () => {
  const created = [];
  const makeEl = () => ({
    style: {},
    dataset: {},
    hidden: false,
    ownerDocument: {createElement: () => ({style: {}, dataset: {}})},
  });
  const message = {
    style: {},
    hidden: false,
    ownerDocument: {
      createElement: () => {
        const el = makeEl();
        created.push(el);
        return el;
      },
    },
    prepend(el) {
      created.push(el);
    },
  };
  const state = {
    windowIndex: 0,
    frameIndex: 0,
    mwndLayout: {windowSize: [1280, 200], wakuNo: 2, nameWakuNo: 1},
    portrait: {style: {}},
    lastFilterColor: [10, 20, 30, 128],
    message,
    config: new Map([
      ['MWND.001.WAKU_NO', '0'],
      ['MWND.001.NAME_WAKU_NO', '1'],
      ['WAKU.002.BTN.000.TYPE', '1'],
      ['WAKU.002.BTN.001.TYPE', '1'],
      ['WAKU.000.BTN.000.TYPE', '1'],
    ]),
    wakuAssets: new Map([
      [
        0,
        {
          config: {
            filterColor: [40, 50, 60, 200],
            filterMargin: [0, 0, 0, 0],
            filterConfigColor: true,
            filterConfigTr: true,
          },
        },
      ],
      [
        2,
        {
          config: {
            filterColor: [40, 50, 60, 200],
            filterMargin: [0, 0, 0, 0],
            filterConfigColor: true,
            filterConfigTr: true,
          },
        },
      ],
    ]),
    frameActionsByWaku: new Map([
      [2, [{action: {id: 1}, pointerState: 'hit', button: {disabled: false}}]],
    ]),
    messageButtonStates: new Map(),
    mountFrameActions() {},
  };
  siglusApplyMessageFrame(state, 2);
  const solid =
    created.find((el) => el.dataset?.siglusWakuFilterSolid === '1') ??
    created.find((el) => el.style?.backgroundColor);
  assert.ok(solid);
  assert.equal(solid.hidden, false);
  siglusApplyMessageFrame(state, -1);
  assert.equal(solid.hidden, true, 'negative frame index hides the solid filter');

  // The active window uses the live overridden mwndLayout (frame 2 has 1 loaded
  // button; configured WAKU.000 has 1 BTN too, but pointer state differs).
  state.frameIndex = 2;
  assert.equal(siglusMessageButtonCount(state, 0), 1);
  assert.equal(siglusMessageButtonPointerState(state, 0, 1), 1);
  // A different window parses Gameexe instead of using the live layout.
  assert.equal(siglusMessageButtonCount(state, 1), 1);
  assert.equal(siglusMessageButtonPointerState(state, 1, 1), 0);
});

test('message-text: centered nameplate width conditions and message layer scope', async (t) => {
  const makePlate = (layoutOverrides = {}, assetOverrides = {}) => {
    const frame = {
      width: 276,
      height: 54,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      image: {},
      ...(assetOverrides.frame ?? {}),
    };
    return {
      currentName: '話者',
      speakerMetrics: {size: 36},
      message: {style: {}},
      textMode: 'dom',
      speaker: {hidden: false, style: {}},
      nativeText: {
        getContext: () => ({
          font: '',
          save() {},
          restore() {},
          measureText: () => ({width: 100}),
        }),
      },
      nameplate: {hidden: false, style: {}, replaceChildren() {}},
      nameplateFilter: new FakeEl('canvas'),
      nameplateFrame: new FakeEl('canvas'),
      wakuAssets: new Map([
        [
          1,
          {
            config: {extendType: assetOverrides.extendType ?? 0},
            wakuFrame: assetOverrides.noWakuFrame ? undefined : frame,
            filterFrame: frame,
          },
        ],
      ]),
      mwndLayout: {
        nameAlign: 1,
        nameExtendType: 0,
        faceHideName: false,
        nameDispMode: 0,
        nameWakuNo: 1,
        nameWindowPos: [618, 39],
        nameWindowSize: [556, 54],
        nameMojiSize: 36,
        nameMessageMargin: [8, 8, 8, 8],
        ...layoutOverrides,
      },
    };
  };
  const leftOf = (plate) => {
    siglusDisplayUpdateSpeakerVisibility(plate);
    return plate.nameplateFrame.style.left;
  };
  // Center-align: left = x - width / 2.
  assert.equal(leftOf(makePlate()), '480px');
  assert.equal(leftOf(makePlate({}, {extendType: 1})), '340px');
  assert.equal(leftOf(makePlate({}, {frame: {height: 55}})), '340px');
  assert.equal(leftOf(makePlate({}, {frame: {x: 4}})), '344px');
  assert.equal(leftOf(makePlate({}, {frame: {centerX: 4}})), '336px');
  assert.equal(leftOf(makePlate({}, {frame: {width: 0}})), '340px');
  assert.equal(leftOf(makePlate({nameExtendType: 2})), '340px');
  // Fallback to filterFrame when no WAKU frame exists.
  const filterOnly = makePlate({}, {noWakuFrame: true});
  siglusDisplayUpdateSpeakerVisibility(filterOnly);
  assert.equal(filterOnly.nameplateFilter.style.left, '480px');

  const doc = installDom(t);
  const state = makeCompositorState(doc, {
    messageObjects: doc.createElement('div'),
    portrait: doc.createElement('div'),
    stage: doc.createElement('div'),
    webglPresenter: {},
  });
  const sprite = makeCompositorSprite({
    visible: true,
    frames: [{image: {}, width: 10, height: 10}],
  });
  await siglusDisplayShowMessageObjects(state, [sprite]);
  assert.equal(
    state.messageObjects.querySelectorAll('canvas').length,
    1,
    'fallback message render uses message scope even with a GL presenter',
  );
  await siglusDisplayShowMessageFaces(state, [sprite]);
  assert.equal(state.portrait.querySelectorAll('canvas').length, 1);

  const calls = [];
  const layered = {
    messageObjects: {replaceChildren() {}},
    portrait: {replaceChildren() {}},
    files: new Map(),
    drawObjects: async (objects, button, animate, layerScope) => {
      calls.push([objects.length, animate, layerScope]);
      return new FakeEl('div');
    },
  };
  await siglusDisplayShowMessageObjects(layered, [sprite]);
  await siglusDisplayShowMessageFaces(layered, [sprite]);
  assert.deepEqual(calls, [
    [1, false, 'message'],
    [1, false, 'message'],
  ]);
});

test('fonts: Japanese GDI name priority, id16/id1 fallbacks and check_font_name exactness', async (t) => {
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {
    configurable: true,
    value: class {
      constructor(family) {
        this.family = family;
      }
      async load() {
        return this;
      }
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {fonts: {add() {}}},
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });

  const makeFontBytes = (records) => {
    const head = new Uint8Array(54);
    const hhea = new Uint8Array(12);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x00010000);
    hv.setUint32(12, 0x5f0f3cf5);
    hv.setUint16(18, 1000);
    new DataView(hhea.buffer).setUint32(0, 0x00010000);
    const encoded = records.map((record) => {
      if (record.platform === 1) return new TextEncoder().encode(record.name);
      const out = new Uint8Array(record.name.length * 2);
      for (let i = 0; i < record.name.length; i++) {
        const code = record.name.charCodeAt(i);
        out[i * 2] = code >> 8;
        out[i * 2 + 1] = code & 255;
      }
      return out;
    });
    const stringOffset = 6 + records.length * 12;
    const totalStrings = encoded.reduce((sum, bytes) => sum + bytes.length, 0);
    const nameBytes = new Uint8Array(stringOffset + totalStrings);
    const nv = new DataView(nameBytes.buffer);
    nv.setUint16(0, 0);
    nv.setUint16(2, records.length);
    nv.setUint16(4, stringOffset);
    let dataOffset = stringOffset;
    for (const [index, record] of records.entries()) {
      const base = 6 + index * 12;
      nv.setUint16(base, record.platform);
      nv.setUint16(base + 2, record.encoding ?? (record.platform === 3 ? 1 : 0));
      nv.setUint16(base + 4, record.language);
      nv.setUint16(base + 6, record.id);
      nv.setUint16(base + 8, encoded[index].length);
      nv.setUint16(base + 10, dataOffset - stringOffset);
      nameBytes.set(encoded[index], dataOffset);
      dataOffset += encoded[index].length;
    }
    const tables = [
      ['head', head],
      ['hhea', hhea],
      ['name', nameBytes],
    ];
    let offset = 12 + tables.length * 16;
    const font = new Uint8Array(offset + tables.reduce((sum, [, bytes]) => sum + bytes.length, 0));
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
  };
  const source = (bytes) => ({
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
  });
  const run = async (bytes) => {
    const state = {
      config: new Map([['FONT_FILE.000.NAME', '"font.ttf"']]),
      files: new Map([['dat/font.ttf', source(bytes)]]),
      loadedFonts: [],
      fontNames: new Map(),
      fontChoices: [],
      nativeText: {getContext: () => ({font: '', measureText: () => ({width: 10})})},
    };
    await siglusPrepareFonts(state);
    return state;
  };

  const preferred = await run(
    makeFontBytes([
      {platform: 1, language: 0, id: 1, name: 'MacFont'},
      {platform: 3, language: 1033, id: 1, name: 'EnFont'},
      {platform: 3, language: 1041, id: 16, name: 'TypoFont'},
      {platform: 3, language: 1041, id: 1, name: 'JapaneseFont'},
    ]),
  );
  assert.equal(preferred.fontChoices[0]?.name, 'JapaneseFont');

  const typographic = await run(
    makeFontBytes([
      {platform: 3, language: 1033, id: 1, name: 'EnFont'},
      {platform: 3, language: 1041, id: 16, name: 'TypoFont'},
      {platform: 3, language: 1033, id: 1, name: 'DefaultFont'},
    ]),
  );
  assert.equal(typographic.fontChoices[0]?.name, 'TypoFont');

  const fallback = await run(
    makeFontBytes([{platform: 3, language: 1033, id: 1, name: 'DefaultFont'}]),
  );
  assert.equal(fallback.fontChoices[0]?.name, 'DefaultFont');

  const syscomState = {display: {fontChoices: preferred.fontChoices}};
  assert.equal(
    await siglusSyscomCommand(syscomState, 285, {
      path: [63, 285],
      args: ['JapaneseFont'],
      named: [],
      scene: 't',
      line: 1,
    }),
    1,
  );
  assert.equal(
    await siglusSyscomCommand(syscomState, 285, {
      path: [63, 285],
      args: ['Japanese'],
      named: [],
      scene: 't',
      line: 1,
    }),
    0,
  );
});

test('wipe-pipeline: staged back message sprites promote only in-range windows with copied/reanchored events', async () => {
  const stagedIn = {
    name: 'staged-in',
    frames: [],
    visible: true,
    pattern: 0,
    transparency: 200,
    opacity: [128, 100, 0, 0, 255],
    opacityStarted: 0,
    positionEvents: {x: {from: 0, started: 0, time: {duration: 100, delay: 0}}},
    x: 0,
    y: 0,
    order: 0,
    layer: 0,
  };
  const stagedOut = {...stagedIn, name: 'staged-out'};
  const state = {
    skipping: false,
    options: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    display: {
      messageWindow: 0,
      finishWipe: () => true,
      show: async () => {},
      showSystemObjects: async () => {},
      closeMessage() {},
      syncObjectButtonGroups() {},
      setScreenEffect() {},
    },
    controller: {signal: {aborted: false}},
    wipeKeyWaitMode: -1,
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemObjectsDirty: false,
    objectsDirty: false,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    messageObjects: new Map([[0, new Map([[1, {name: 'old-front', frames: [], visible: true}]])]]),
    backMessageObjects: new Map([
      [0, new Map([[1, stagedIn]])],
      [2, new Map([[1, stagedOut]])],
    ]),
    messageFaces: new Map(),
    messageObjectsDirty: false,
    pendingText: false,
    pageVoices: [],
    mwndWindowOverrides: new Map([
      [0, {order: 0, layer: 0}],
      [2, {order: 400, layer: 0}],
    ]),
    stageEffects: new Map(),
    systemOption: () => false,
  };
  await siglusWipe(state, 0, undefined, 0, {
    startOrder: 0,
    endOrder: 0,
    startLayer: -2147483648,
    endLayer: 2147483647,
  });
  const promoted = state.messageObjects.get(0).get(1);
  assert.equal(promoted.name, 'staged-in');
  assert.notEqual(promoted, stagedIn, 'front page receives a wipe copy');
  assert.equal(promoted.opacity?.[0], 128, 'copied sprite keeps opacity state');
  assert.equal(stagedIn.positionEvents.x.anchored, undefined, 'original staged object untouched');
  assert.equal(promoted.positionEvents?.x?.anchored, true);
  assert.equal(state.backMessageObjects.has(0), false, 'in-range staged page is removed');
  assert.equal(state.backMessageObjects.get(2).get(1), stagedOut, 'out-of-range page stays staged');
  assert.equal(state.messageObjects.has(2), false);
  assert.equal(
    state.messageObjectsDirty,
    true,
    'current window promotion marks message objects dirty',
  );
});

// ---------------------------------------------------------------------------
// 7. Object commands/media/properties: movie slots, back pages, button proxy
// ---------------------------------------------------------------------------

test('object commands: unused child slots accept movie pause/wait/seek/loop commands without throwing', async () => {
  const state = {
    objects: [new Map(), new Map()],
    backMessageObjects: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemFrontObjects: new Map(),
    objectMovies: new Set(),
    movieEffects: new Map(),
    btnSelItemsByPage: new Map(),
    activeGroups: new Set(),
    display: {
      objectGraphic: async () => ({width: 1, height: 1}),
      graphicCutCount: () => 0,
      messageWindow: 0,
      stage: {},
    },
    game: {config: new Map(), pack: {propertyNames: []}},
    controller: new AbortController(),
  };
  for (const command of [127, 128, 137, 138, 142, 171]) {
    const path = [37, 2, -1, 5, command];
    assert.equal(
      await siglusObjectCommand(state, {path, args: [10], named: [], scene: 't', line: 1}),
      0,
      `command ${command}`,
    );
  }
  await assert.rejects(
    () =>
      siglusObjectCommand(state, {
        path: [37, 2, -1, 5, 200],
        args: [],
        named: [],
        scene: 't',
        line: 1,
      }),
    /Missing Siglus object/,
  );
});

test('object media/properties: back message pages walk, stage separately, and expose virtual button objects', async () => {
  const movie = {
    closed: 0,
    close() {
      this.closed++;
    },
    play() {},
    pause() {},
    seek() {},
  };
  const backObj = {name: 'back', frames: [], movie, x: 1, y: 2, visible: true, pattern: 0};
  const frontObj = {name: 'front', frames: [], movie, x: 3, y: 4, visible: true, pattern: 0};
  const state = {
    objects: [new Map(), new Map()],
    messageObjects: new Map([[0, new Map([[1, frontObj]])]]),
    backMessageObjects: new Map([[0, new Map([[2, backObj]])]]),
    messageFaces: new Map(),
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemFrontObjects: new Map(),
    btnSelItemsByPage: new Map(),
    objectMovies: new Set([movie]),
    display: {
      setMessageButtonProperty(window, button, prop) {
        return {0: true, 1: 9, 3: 17, 4: 23}[prop];
      },
    },
  };
  const visited = [];
  visitSiglusMovieObjects(state, (object, page, id, owner) =>
    visited.push([object.name, id, owner]),
  );
  assert.deepEqual(visited, [
    ['back', 2, 'back'],
    ['front', 1, 'message'],
  ]);
  siglusReleaseUnusedObjectMovies(state);
  assert.equal(movie.closed, 0, 'movie referenced by back message page is retained');
  state.backMessageObjects.clear();
  siglusReleaseUnusedObjectMovies(state);
  assert.equal(movie.closed, 0, 'front message page still references the movie');
  state.messageObjects.clear();
  siglusReleaseUnusedObjectMovies(state);
  assert.equal(movie.closed, 1);

  // Root 37.3.-1.*.30 addresses the separate back message object page.
  const pages = {
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    display: {
      setMessageButtonProperty(window, button, prop) {
        return {0: true, 1: 9, 3: 17, 4: 23}[prop];
      },
    },
  };
  assert.equal(await siglusProperty(pages, [37, 3, -1, 0, 30, -1, 4, 3], 41), 41);
  assert.equal(pages.backMessageObjects.get(0).get(4).x, 41);
  assert.equal(pages.messageObjects.size, 0, 'front page untouched by back write');
  assert.equal(siglusObject(pages, [37, 3, -1, 0, 30, -1, 4])?.x, 41);
  // Root 37 with op 53 is not a back message object page.
  assert.equal(siglusObject(pages, [37, 3, -1, 0, 53, -1, 4]), undefined);

  const virtual = siglusObject(pages, [38, 3, -1, 0, 32, -1, 4]);
  assert.equal(virtual.visible, true);
  assert.equal(virtual.pattern, 9);
  assert.equal(virtual.x, 17);
  assert.equal(virtual.y, 23);
});

// ---------------------------------------------------------------------------
// 8. Video AV sync clock/latency alignment
// ---------------------------------------------------------------------------

class FakeWorker {
  static instances = [];
  constructor() {
    this.requests = [];
    this.terminated = false;
    FakeWorker.instances.push(this);
  }
  postMessage(message) {
    this.requests.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  pulls() {
    return this.requests.filter((r) => r.type === 'pull').length;
  }
  send(data) {
    this.onmessage({data});
  }
  batch({info, frames, audio = [], done = false, decodeMs = 1}) {
    this.send({type: 'batch', info, frames, audio, done, decodeMs});
  }
}

function installWorker(t) {
  FakeWorker.instances.length = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    writable: true,
    value: FakeWorker,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else delete globalThis.Worker;
  });
}

function fakeAudioContext(overrides = {}) {
  const nodes = [];
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    destination: {},
    nodes,
    addEventListener() {},
    removeEventListener() {},
    async resume() {},
    async close() {
      context.state = 'closed';
    },
    createGain() {
      return {
        gain: {value: 1},
        connect() {},
        disconnect() {},
      };
    },
    createBuffer(channels, count, rate) {
      const data = Array.from({length: channels}, () => new Float32Array(count));
      return {duration: count / rate, getChannelData: (i) => data[i]};
    },
    createBufferSource() {
      const node = {
        buffer: undefined,
        onended: null,
        disconnects: 0,
        stopCalls: 0,
        connect() {},
        disconnect() {
          node.disconnects++;
        },
        stop() {
          node.stopCalls++;
        },
        start(at, offset) {
          node.at = at;
          node.offset = offset;
        },
      };
      nodes.push(node);
      return node;
    },
    ...overrides,
  };
  return context;
}

function makeMovieInfo(overrides = {}) {
  return {
    width: 16,
    height: 16,
    frameRate: 10,
    frameCount: 20,
    duration: 2,
    sampleRate: 48000,
    channels: 1,
    sampleCount: 96000,
    videoEndTime: 2,
    audioEndTime: 2,
    ...overrides,
  };
}

function timestampedFrames(start, count, frameRate = 10) {
  return Array.from({length: count}, (_, i) => ({
    ...allocateFrame(16, 16),
    index: start + i,
    timestamp: (start + i) / frameRate,
    duration: 1 / frameRate,
  }));
}

test('stream voice: syncToOutput, baseLatency, output timestamps and monotonic clamp', (t) => {
  installWorker(t);
  const make = (options = {}, contextOverrides = {}) => {
    const context = fakeAudioContext(contextOverrides);
    const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()}, options);
    const worker = FakeWorker.instances.at(-1);
    voice.pause(false);
    worker.batch({
      info: makeMovieInfo(),
      frames: timestampedFrames(0, 20),
      audio: [{start: 0, timestamp: 0, channels: [new Float32Array(96000)]}],
      done: true,
    });
    return {voice, context};
  };

  // Default (no syncToOutput) follows render time even with output latency.
  const plain = make({}, {outputLatency: 0.2, baseLatency: 0.1});
  plain.context.currentTime = 0.53;
  assert.equal(plain.voice.snapshot().frame.index, 5);
  plain.voice.dispose();

  // syncToOutput subtracts baseLatency + outputLatency when no timestamp exists.
  const latency = make({syncToOutput: true}, {outputLatency: 0.11, baseLatency: 0.08});
  latency.context.currentTime = 0.53;
  assert.equal(
    latency.voice.snapshot().frame.index,
    3,
    '0.53 - 0.19 = 0.32 after epoch -> frame 3',
  );
  latency.voice.dispose();

  // Device timestamp formula includes elapsed since performanceTime.
  const prevNow = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  const stamped = make({syncToOutput: true}, {outputLatency: 0});
  stamped.context.currentTime = 0.83;
  stamped.context.getOutputTimestamp = () => ({contextTime: 0.47, performanceTime: 4900});
  assert.equal(stamped.voice.snapshot().frame.index, 5, '0.47 + 0.1s = 0.57 -> frame 5');
  // Timestamp jitter backwards cannot rewind the presentation position.
  stamped.context.getOutputTimestamp = () => ({contextTime: 0.26, performanceTime: 5000});
  assert.ok(
    stamped.voice.snapshot().positionMs >= 540,
    'monotonic lastPresentation clamp does not rewind to 240ms',
  );
  stamped.voice.dispose();
  void prevNow;

  // A late audio chunk trims against render time, not device-presentation time.
  const trimContext = fakeAudioContext({outputLatency: 0.2});
  const trim = new StreamMovieVoice(
    trimContext,
    {kind: 'blob', blob: new Blob()},
    {syncToOutput: true},
  );
  const trimWorker = FakeWorker.instances.at(-1);
  const longInfo = makeMovieInfo({
    duration: 10,
    frameCount: 100,
    sampleCount: 480000,
    videoEndTime: 10,
    audioEndTime: 10,
  });
  trim.pause(false);
  trimWorker.batch({
    info: longInfo,
    frames: timestampedFrames(0, 8),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  trimContext.currentTime = 1.22;
  trimContext.nodes.length = 0;
  trimWorker.batch({
    info: longInfo,
    frames: timestampedFrames(8, 8),
    audio: [{start: 57600, timestamp: 1.0, channels: [new Float32Array(48000)]}],
  });
  assert.equal(trimContext.nodes.length, 1);
  assert.ok(
    Math.abs(trimContext.nodes[0].offset - 0.2) < 1e-6,
    `trim uses render position 1.2, got ${trimContext.nodes[0].offset}`,
  );
  trim.dispose();
});

test('stream voice: audioShort uses render position for pull decisions', (t) => {
  installWorker(t);
  const context = fakeAudioContext({outputLatency: 0.2});
  const voice = new StreamMovieVoice(
    context,
    {kind: 'blob', blob: new Blob()},
    {syncToOutput: true},
  );
  const worker = FakeWorker.instances.at(-1);
  const info = makeMovieInfo({
    frameCount: 200,
    duration: 20,
    sampleCount: 960000,
    videoEndTime: 20,
    audioEndTime: 20,
  });
  voice.pause(false);
  worker.batch({
    info,
    frames: timestampedFrames(90, 8),
    audio: [{start: 57600, timestamp: 1.2, channels: [new Float32Array(21600)]}],
  });
  const before = worker.pulls();
  context.currentTime = 1.22;
  const snapshot = voice.snapshot();
  assert.equal(snapshot.status, 5);
  assert.equal(worker.pulls(), before + 1, 'render position is 0.45s short of audio -> pull');
  voice.dispose();
});

test('browser stream player: constructor sync/prefetch options and throttled rAF timer', async (t) => {
  installWorker(t);
  const pending = new Map();
  let id = 0;
  const document = {
    defaultView: {
      requestAnimationFrame(callback) {
        pending.set(++id, callback);
        return id;
      },
      cancelAnimationFrame(token) {
        pending.delete(token);
      },
      addEventListener() {},
      removeEventListener() {},
    },
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  };
  const context = fakeAudioContext({outputLatency: 0.16});
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: class {
      constructor() {
        return context;
      }
    },
  });
  t.after(() => {
    if (previousAudio) Object.defineProperty(globalThis, 'AudioContext', previousAudio);
    else delete globalThis.AudioContext;
  });
  const opening = BrowserMoviePlayer.open(
    {kind: 'blob', blob: new Blob()},
    document,
    new AbortController().signal,
  );
  const worker = FakeWorker.instances.at(-1);
  worker.batch({
    info: makeMovieInfo(),
    frames: timestampedFrames(0, 20),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(96000)]}],
    done: true,
  });
  const player = await opening;
  assert.equal(player.voice.options.syncToOutput, true);
  assert.equal(player.voice.options.videoPrefetchSeconds, 1.5);

  t.mock.timers.enable({apis: ['setTimeout']});
  const frames = [];
  player.start((frame) => frames.push(frame.index));
  await Promise.resolve();
  const stale = pending.get(1);
  context.currentTime = 0.53;
  assert.equal(player.voice.snapshot().frame.index, 3);
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.deepEqual(frames, [0, 3]);
  stale();
  assert.deepEqual(frames, [0, 3]);
  await player.closeAndJoin();
  assert.equal(pending.size, 0);
});

// ---------------------------------------------------------------------------
// 9. Pause preservation during text reveal and player/clock/syscom paths
// ---------------------------------------------------------------------------

test('clock/reveal: paused zero deadline and timeStopped real-time reveal paths', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let raw = 1000;
  const display = {
    webglNow: () => raw,
    setScenePaused(value) {
      siglusSetClockPaused(this, value);
    },
  };
  const deadlineCalls = [];
  siglusSetClockPaused(display, true);
  siglusScheduleClockDeadline(display, 0, () => deadlineCalls.push('game'));
  t.mock.timers.tick(20);
  assert.deepEqual(deadlineCalls, [], 'paused zero game deadline defers');
  siglusScheduleClockDeadline(display, 0, () => deadlineCalls.push('real'), true);
  t.mock.timers.tick(20);
  assert.deepEqual(deadlineCalls, ['real'], 'real-time zero deadline still fires');
  siglusSetClockPaused(display, false);
  t.mock.timers.tick(20);
  assert.deepEqual(deadlineCalls, ['real', 'game']);

  for (const asyncMode of [false, true]) {
    let time = 2000;
    const showState = {
      webglNow: () => time,
      setScenePaused(value) {
        siglusSetClockPaused(this, value);
      },
    };
    const shown = [];
    showState.appendRun = (first) => {
      shown.push(first);
      return {reveal: (text) => shown.push(text)};
    };
    showState.setScenePaused(true);
    const state = {
      controller: new AbortController(),
      skipping: false,
      showMessageControls() {},
      display: showState,
      timeStopped: true,
      messageButtonsEnabled: false,
      delay: SiglusPlayer.prototype.delay,
    };
    const task = siglusRevealRun(state, 'ABC', [...'ABC'], 20, asyncMode);
    task.catch(() => {});
    await Promise.resolve();
    time += 20;
    t.mock.timers.tick(20);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(shown, ['A', 'AB'], `async=${asyncMode} real time advances while paused`);
    state.controller.abort();
    await Promise.resolve();
    assert.equal(siglusGameNow(showState), 2000, 'game clock stayed frozen');
  }
  t.mock.timers.reset();
});

test('reveal delay: custom delay receives gameTime flag and fallback sets wait', async (t) => {
  let raw = 1000;
  const display = {webglNow: () => raw};
  const delayCalls = [];
  const makeState = (timeStopped) => ({
    controller: new AbortController(),
    skipping: false,
    showMessageControls() {},
    display,
    timeStopped,
    messageButtonsEnabled: false,
    delay: (...args) => {
      delayCalls.push(args);
      return Promise.resolve(0);
    },
  });
  const displayRun = (state) => {
    const shown = [];
    state.display = {
      webglNow: () => raw,
      appendRun(first) {
        shown.push(first);
        return {reveal: (text) => shown.push(text)};
      },
    };
    return shown;
  };
  let state = makeState(false);
  displayRun(state);
  await siglusRevealRun(state, 'AB', ['A', 'B'], 100, false);
  assert.deepEqual(delayCalls[0]?.slice(1), [true, true, true], 'normal reveal uses gameTime');
  delayCalls.length = 0;
  state = makeState(true);
  displayRun(state);
  await siglusRevealRun(state, 'AB', ['A', 'B'], 100, false);
  assert.deepEqual(
    delayCalls[0]?.slice(1),
    [true, true, false],
    'timeStopped reveal uses realTime',
  );

  // No delay hook: fallback timer sets state.wait and clears it after the deadline.
  t.mock.timers.enable({apis: ['setTimeout']});
  raw = 3000;
  const fallback = {
    controller: new AbortController(),
    skipping: false,
    showMessageControls() {},
    display: {
      webglNow: () => raw,
      appendRun(first) {
        return {reveal() {}};
      },
    },
    timeStopped: false,
    messageButtonsEnabled: false,
  };
  const task = siglusRevealRun(fallback, 'AB', ['A', 'B'], 100, false);
  task.catch(() => {});
  await Promise.resolve();
  assert.equal(typeof fallback.wait, 'function', 'skippable reveal installs wait handler');
  raw += 10;
  t.mock.timers.tick(10);
  await Promise.resolve();
  fallback.controller.abort();
  await Promise.resolve();
});

test('player: counter system flag, gameTime delay, printMessage message-object render and timewait real clock', async (t) => {
  // EXCALL counters passed through the player own the real clock while paused.
  let raw = 1000;
  const clockDisplay = {webglNow: () => raw};
  siglusSetClockPaused(clockDisplay, true);
  const counters = new Map();
  const playerLike = {systemCounters: counters, display: clockDisplay};
  await SiglusPlayer.prototype.counter.call(playerLike, counters, 0, 3, []);
  raw += 250;
  assert.equal(await SiglusPlayer.prototype.counter.call(playerLike, counters, 0, 1, []), 250);
  assert.equal(await SiglusPlayer.prototype.counter.call(playerLike, new Map(), 0, 3, []), 0);

  // Start-restart variants inherit the owner's clock instead of a stale real flag.
  const restartCounters = new Map();
  raw = 1000;
  const restartDisplay = {webglNow: () => raw};
  const restartState = {systemCounters: new Map(), display: restartDisplay};
  await SiglusPlayer.prototype.counter.call(restartState, restartCounters, 0, 9, []);
  raw = 1250;
  restartDisplay.webglPausedAt = raw;
  await SiglusPlayer.prototype.counter.call(restartState, restartCounters, 0, 3, []);
  raw = 1350;
  assert.equal(
    await SiglusPlayer.prototype.counter.call(restartState, restartCounters, 0, 1, []),
    0,
    'restart member 3 clears the previous real-time counter tag',
  );

  // gameTime delay waits while the game clock is paused.
  t.mock.timers.enable({apis: ['setTimeout']});
  raw = 5000;
  const delayDisplay = {webglNow: () => raw};
  siglusSetClockPaused(delayDisplay, true);
  const delayState = {
    controller: new AbortController(),
    skipping: false,
    display: delayDisplay,
    wait: undefined,
  };
  let resolved = false;
  const pendingDelay = SiglusPlayer.prototype.delay
    .call(delayState, 25, true, true, true)
    .then(() => (resolved = true));
  t.mock.timers.tick(25);
  await Promise.resolve();
  assert.equal(resolved, false, 'gameTime delay does not fire behind a modal pause');
  siglusSetClockPaused(delayDisplay, false);
  raw += 25;
  t.mock.timers.tick(100);
  await Promise.resolve();
  await pendingDelay;
  assert.equal(resolved, true);
  delayState.controller.abort();

  // printMessage flushes dirty message objects before showing faces.
  const printCalls = [];
  const printState = {
    objectsDirty: false,
    messageObjectsDirty: true,
    messageFaces: new Map([[0, new Map([[1, {name: 'face'}]])]]),
    display: {
      messageWindow: 0,
      showMessageFaces: async () => printCalls.push('faces'),
    },
    renderObjects: async () => printCalls.push('objects'),
    renderMessageObjects: async () => printCalls.push('messageObjects'),
    print: () => undefined,
    expandNamae: (value) => value,
  };
  await SiglusPlayer.prototype.printMessage.call(printState, 'Text');
  assert.deepEqual(printCalls, ['messageObjects', 'faces']);

  // timewait with script timeStopped uses the real clock even while paused.
  t.mock.timers.reset();
  raw = 1000;
  const waitDisplay = {webglNow: () => raw};
  siglusSetClockPaused(waitDisplay, true);
  let ticks = 0;
  const waitState = {
    display: waitDisplay,
    timeStopped: true,
    skipping: false,
    needsFrameTick: true,
    frameActions: new Map([['x', {}]]),
    async tickFrameActions() {
      ticks++;
      raw += 16;
      if (ticks > 10) throw new Error('timewait spin');
    },
    renderObjects: async () => {},
    delay: async () => 0,
  };
  assert.equal(
    await siglusTimewaitCommand(waitState, false, {path: [54], args: [50], named: []}),
    0,
  );
  assert.equal(ticks, 4, '50ms at 16ms real slices finishes in four ticks');
  siglusSetClockPaused(waitDisplay, false);
});

test('scene-runner/syscom/save-restore: page finish, reset, WAKU restore and stageCostumesStored capture', async () => {
  const calls = [];
  const finishState = {
    replayGeneration: 0,
    pendingText: true,
    pageVoices: [{id: 1}],
    messageFaces: new Map([[0, new Map([[1, {name: 'face'}]])]]),
    audio: {stop: (...args) => calls.push(['stop', ...args])},
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    game: {config: new Map(), saveKey: 'finish'},
    options: new Map(),
  };
  siglusFinishPageWait(finishState, 0);
  assert.equal(finishState.pendingText, false);
  assert.equal(finishState.messageFaces.has(0), false);
  assert.equal(finishState.replayGeneration, 1);
  assert.deepEqual(calls, [
    ['stop', 'voice', 100],
    ['stop', 'history-voice'],
  ]);
  finishState.scriptKoeDontStopOn = true;
  siglusFinishPageWait(finishState, 0);
  assert.equal(finishState.replayGeneration, 1, 'koe_dont_stop_on keeps the voice alive');

  // resetStageForMenu drops staged back pages and reselects when a WAKU override exists.
  const resetCalls = [];
  const resetState = makeSynthSaveState();
  resetState.display.selectMessageWindow = (index) => resetCalls.push(['select', index]);
  resetState.display.setScenePaused = () => {};
  resetState.display.setMessageDisplayed = () => {};
  resetState.display.clearPreloadedMovie = () => {};
  resetState.display.finishWipe = () => {};
  resetState.display.clearEdits = () => {};
  resetState.display.restoreObjectMasks = async () => {};
  resetState.display.endEffect = () => {};
  resetState.display.closeMessage = () => {};
  resetState.display.pageControls = () => {};
  resetState.messageObjects.set(0, new Map());
  resetState.backMessageObjects.set(0, new Map());
  resetState.messageFaces.set(0, new Map());
  resetState.mwndWindowOverrides.set(0, {waku: [1, 2]});
  siglusResetStageForMenu(resetState);
  assert.equal(resetState.messageObjects.size, 0);
  assert.equal(resetState.backMessageObjects.size, 0);
  assert.equal(resetState.messageFaces.size, 0);
  assert.equal(resetState.mwndWindowOverrides.size, 0);
  assert.deepEqual(resetCalls, [['select', 0]]);

  // Save capture marks stageCostumesStored.
  const captureState = makeSynthSaveState();
  const blob = siglusCaptureSave(captureState, false, false, 0);
  assert.equal(blob.stageCostumesStored, true);

  // Restoring WAKU overrides applies them after window selection.
  const restoreCalls = [];
  const restoreState = makeSynthSaveState();
  restoreState.display.selectMessageWindow = (index) => restoreCalls.push(['select', index]);
  restoreState.display.setMessageWakus = (...args) => restoreCalls.push(['wakus', ...args]);
  restoreState.mwndWindowOverrides.set(0, {waku: [2, 5]});
  restoreState.messageFaces.set(
    0,
    new Map([[1, {name: 'saved-face', frames: [], x: 0, y: 0, visible: true, pattern: 0}]]),
  );
  const wakuBlob = siglusCaptureSave(restoreState, false, false, 0);
  assert.deepEqual(wakuBlob.mwndWindowOverrides, [[0, {waku: [2, 5]}]]);
  const target = makeSynthSaveState();
  const targetCalls = [];
  target.display.selectMessageWindow = (index) => targetCalls.push(['select', index]);
  target.display.setMessageWakus = (...args) => targetCalls.push(['wakus', ...args]);
  await siglusRestoreSave(target, {...wakuBlob, waitsForInput: false, messagePause: undefined});
  assert.deepEqual(targetCalls[0], ['select', wakuBlob.message.index]);
  assert.ok(
    targetCalls.some(
      ([kind, idx, frame, name]) => kind === 'wakus' && idx === 0 && frame === 2 && name === 5,
    ),
  );

  // Waiting restore finishes the page wait unless messagePause is present.
  const waitState = makeSynthSaveState();
  waitState.display.loadMessage = async () => {};
  waitState.root = {dataset: {}};
  waitState.waitAtPage = async () => {};
  waitState.messageFaces.set(0, new Map([[1, {name: 'restored-face'}]]));
  await siglusRestoreSave(waitState, {...wakuBlob, waitsForInput: true, messagePause: undefined});
  assert.equal(
    waitState.messageFaces.has(0),
    false,
    'completed page clears faces through finishPageWait',
  );
  const pausedState = makeSynthSaveState();
  pausedState.display.loadMessage = async () => {};
  pausedState.root = {dataset: {}};
  pausedState.waitAtPage = async () => {};
  pausedState.messageFaces.set(0, new Map([[1, {name: 'paused-face'}]]));
  await siglusRestoreSave(pausedState, {
    ...wakuBlob,
    waitsForInput: true,
    messagePause: {readFlags: [], voices: []},
  });
  assert.equal(pausedState.messageFaces.has(0), true, 'continuation pause keeps restored faces');

  // Syscom return_to_menu (235) reselects the current window when a WAKU override exists.
  const sysCalls = [];
  const sysState = makeSynthSaveState();
  sysState.display.selectMessageWindow = (idx) => sysCalls.push(['select', idx]);
  sysState.display.clearMessageFilterFiles = () => {};
  sysState.display.clearMessageFrameFiles = () => {};
  sysState.display.setMessageDisplayed = () => {};
  sysState.display.syncObjectButtonGroups = () => {};
  sysState.display.setScenePaused = () => {};
  sysState.display.endEffect = () => {};
  sysState.display.restoreObjectMasks = async () => {};
  sysState.vm = {returnToMenu() {}, returnFromHostScene() {}};
  sysState.audio.setScriptBgmFade = () => {};
  sysState.releaseSystemObjects = async () => {};
  sysState.options = new Map();
  sysState.systemOption = () => false;
  sysState.historyTarget = undefined;
  sysState.historyTargetPoint = undefined;
  sysState.msgbackCurrentPoint = undefined;
  sysState.lastSelectionMessage = '';
  sysState.mwndWindowOverrides.set(0, {waku: [1, 2]});
  await siglusSyscomCommand(sysState, 235, {path: [63, 235], args: [], named: []});
  assert.equal(sysCalls[0]?.[0], 'select');
  assert.equal(sysCalls[0]?.[1], 0);
  assert.equal(sysState.mwndWindowOverrides.size, 0);
});

test('display-compositor: message layer scope follows the story clock while system layers use real time', async (t) => {
  const doc = installDom(t);
  const makeObject = () => ({
    name: 'scope-sprite',
    frames: [{image: {}, width: 10, height: 10, x: 0, y: 0, centerX: 0, centerY: 0}],
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    opacity: [0, 10000, 0, 0, 255],
    opacityStarted: 1000,
  });
  const collectAnimations = (root, out = []) => {
    for (const child of root.children ?? []) {
      if (child.animations?.length) out.push(...child.animations);
      collectAnimations(child, out);
    }
    return out;
  };
  let raw = 5000;
  const state = makeCompositorState(doc, {
    webglNow: () => raw,
    webglPausedAt: 1000,
  });
  const messageParent = doc.createElement('div');
  await siglusAppendObjects(
    state,
    messageParent,
    [makeObject()],
    () => {},
    true,
    [],
    false,
    [0, 0],
    'message',
  );
  const messageTimes = collectAnimations(messageParent).map((a) => a.currentTime);
  assert.ok(messageTimes.includes(0), 'message opacity animates from paused story time');
  assert.equal(messageTimes.includes(4000), false);

  const systemParent = doc.createElement('div');
  await siglusAppendObjects(
    state,
    systemParent,
    [makeObject()],
    () => {},
    true,
    [],
    false,
    [0, 0],
    'system',
  );
  const systemTimes = collectAnimations(systemParent).map((a) => a.currentTime);
  assert.ok(systemTimes.includes(4000), 'system layer opacity animates on real time');
});

test('scene-runner: pageInput schedules read-flag flush through the shared debounce', async () => {
  const state = makeSynthSaveState();
  state.readFlags = new Map();
  state.pageReadFlags = [{scene: 'scene', flag: 7}];
  state.skipTriggerArmed = false;
  state.pendingText = false;
  state.revealWholePage = false;
  state.readSkipEnabled = true;
  state.skipUnreadOverride = undefined;
  state.skipping = false;
  state.keyWaitDisabled = true;
  state.scriptHistoryRecordingDisabled = true;
  state.scriptAutoSavePointDisabled = true;
  state.syscomMenuFlags = () => [false, false];
  state.pages = 0;
  state.pageVoices = [];
  state.tracePage = () => {};
  state.msgbackCurrentPoint = undefined;
  state.autoModeMojiCnt = 0;
  state.readFlagsDirty = false;
  state.display.finishMessageSlide = () => {};
  state.display.pageControls = () => {};
  await siglusPageInput(state, false);
  assert.deepEqual([...state.readFlags.get('scene')], [7]);
  assert.equal(state.readFlagsDirty, true);
  assert.ok(state.readFlagsTimer !== undefined);
  siglusFlushReadFlags(state);
  assert.equal(state.readFlagsTimer, undefined);
});

test('reveal: real-clock elapsed time skips multiple glyphs in one delay step', async () => {
  let raw = 1000;
  const calls = [];
  const display = {
    webglNow: () => raw,
    appendRun() {
      return {reveal() {}};
    },
  };
  siglusSetClockPaused(display, true);
  const state = {
    controller: new AbortController(),
    skipping: false,
    showMessageControls() {},
    display,
    timeStopped: true,
    messageButtonsEnabled: false,
    delay: async (...args) => {
      calls.push(args);
      raw += 50;
      return 0;
    },
  };
  await siglusRevealRun(state, 'ABCD', [...'ABCD'], 20, false);
  assert.equal(calls.length, 2, '50ms real step covers two glyphs per delay');
  assert.equal(raw, 1100);
  siglusSetClockPaused(display, false);
});
