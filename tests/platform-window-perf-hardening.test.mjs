import assert from 'node:assert/strict';
import test from 'node:test';
import {
  browserFullscreenAvailable,
  browserFullscreenElement,
  readBrowserFullscreenScaling,
  requestBrowserFullscreen,
  writeBrowserFullscreenScaling,
} from '../dist/platform/browser-fullscreen.js';
import {BrowserPageFullscreenHost} from '../dist/platform/browser-page-fullscreen.js';
import {
  BrowserWindowDisplayHost,
  browserDesktopSize,
} from '../dist/platform/browser-window-display.js';
import {BrowserWindowCoordinatesHost} from '../dist/platform/browser-window-coordinates.js';
import {
  beginRuntimeSpan,
  getRuntimePerformanceSnapshot,
  getRuntimePerformanceStatus,
  recordRuntimeMetric,
  startRuntimePerformanceRecording,
  stopRuntimePerformanceRecording,
  subscribeRuntimePerformance,
} from '../dist/platform/runtime-performance.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function installGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

function trackedTarget(properties = {}) {
  const listeners = new Map();
  return Object.assign(
    {
      addEventListener(type, listener) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
      dispatchEvent(event) {
        for (const listener of [...(listeners.get(event.type) ?? [])]) listener(event);
        return true;
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
    },
    properties,
  );
}

function createDocumentView({prefixed = false, dpr = 2, screen = {width: 1440, height: 900}} = {}) {
  const document = trackedTarget();
  const saved = new Map();
  const view = trackedTarget({
    innerHeight: 900,
    devicePixelRatio: dpr,
    screen,
    localStorage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
    },
  });
  document.defaultView = view;
  return {
    document,
    view,
    saved,
    prefixed,
    keys: {
      request: prefixed ? 'webkitRequestFullscreen' : 'requestFullscreen',
      exit: prefixed ? 'webkitExitFullscreen' : 'exitFullscreen',
      element: prefixed ? 'webkitFullscreenElement' : 'fullscreenElement',
      enabled: prefixed ? 'webkitFullscreenEnabled' : 'fullscreenEnabled',
      event: prefixed ? 'webkitfullscreenchange' : 'fullscreenchange',
    },
  };
}

function createDisplayFixture(t, {prefixed = false, dpr = 2, screen} = {}) {
  const env = createDocumentView({prefixed, dpr, screen});
  const {document, view, saved, keys} = env;
  const calls = [];
  const messages = [];
  const changes = [];
  const options = {
    rejectRequest: false,
    rejectExit: false,
    throwRequest: false,
    throwExit: false,
  };
  const root = {
    ownerDocument: document,
    style: {},
    toggleAttribute(name, active) {
      root[name] = Boolean(active);
    },
  };
  document[keys.enabled] = true;
  root[keys.request] = () => {
    calls.push('enter');
    if (options.throwRequest) throw new Error('request threw');
    if (options.rejectRequest) return Promise.reject(new Error('request denied'));
    document[keys.element] = root;
    document.dispatchEvent({type: keys.event});
    return Promise.resolve();
  };
  document[keys.exit] = () => {
    calls.push('exit');
    if (options.throwExit) throw new Error('exit threw');
    if (options.rejectExit) return Promise.reject(new Error('exit denied'));
    document[keys.element] = null;
    document.dispatchEvent({type: keys.event});
    return Promise.resolve();
  };
  const viewport = {
    style: {},
    clientWidth: 960,
    clientHeight: 720,
    getBoundingClientRect: () => ({top: 0, left: 0}),
  };
  const windowElement = {
    style: {},
    getBoundingClientRect: () => ({
      left: Number.parseFloat(windowElement.style.left) || 0,
      top: Number.parseFloat(windowElement.style.top) || 0,
    }),
  };
  const auxiliaryLayer = {style: {}};
  const host = new BrowserWindowDisplayHost(
    root,
    viewport,
    windowElement,
    () => changes.push(1),
    (message) => messages.push(message),
    auxiliaryLayer,
  );
  t.after(() => host.dispose());
  return {
    host,
    root,
    document,
    view,
    saved,
    keys,
    viewport,
    windowElement,
    auxiliaryLayer,
    calls,
    messages,
    changes,
    options,
  };
}

function createPageFixture(t, {prefixed = false} = {}) {
  const env = createDocumentView({prefixed});
  const {document, view, saved, keys} = env;
  const calls = [];
  const messages = [];
  const changes = [];
  const options = {
    rejectRequest: false,
    rejectExit: false,
    throwRequest: false,
    throwExit: false,
  };
  const root = {
    ownerDocument: document,
    style: {},
    toggleAttribute(name, active) {
      root[name] = Boolean(active);
    },
  };
  document[keys.enabled] = true;
  root[keys.request] = () => {
    calls.push('enter');
    if (options.throwRequest) throw new Error('request threw');
    if (options.rejectRequest) return Promise.reject(new Error('request denied'));
    document[keys.element] = root;
    document.dispatchEvent({type: keys.event});
    return Promise.resolve();
  };
  document[keys.exit] = () => {
    calls.push('exit');
    if (options.throwExit) throw new Error('exit threw');
    if (options.rejectExit) return Promise.reject(new Error('exit denied'));
    document[keys.element] = null;
    document.dispatchEvent({type: keys.event});
    return Promise.resolve();
  };
  const host = new BrowserPageFullscreenHost(
    root,
    () => changes.push(1),
    (message) => messages.push(message),
  );
  t.after(() => host.dispose());
  return {
    host,
    root,
    document,
    view,
    saved,
    keys,
    calls,
    messages,
    changes,
    options,
  };
}

// ---------------------------------------------------------------------------
// Browser fullscreen helpers

test('fullscreen availability prefers standard APIs and falls back to prefixed controls', async () => {
  const document = {
    webkitFullscreenEnabled: true,
    webkitExitFullscreen: () => Promise.resolve(),
  };
  const root = {
    ownerDocument: document,
    webkitRequestFullscreen: () => Promise.resolve(),
  };
  assert.equal(browserFullscreenAvailable(root), true);
  assert.equal(browserFullscreenElement(document), null);
  document.webkitFullscreenElement = root;
  assert.equal(browserFullscreenElement(document), root);
  let entered = 0;
  root.webkitRequestFullscreen = () => {
    entered++;
    return Promise.resolve();
  };
  await requestBrowserFullscreen(root, true);
  assert.equal(entered, 1);

  let standardRequest = 0;
  let prefixedRequest = 0;
  const fallbackDocument = {
    fullscreenEnabled: false,
    webkitFullscreenEnabled: true,
    exitFullscreen: () => Promise.resolve(),
    webkitExitFullscreen: () => Promise.resolve(),
  };
  const fallbackRoot = {
    ownerDocument: fallbackDocument,
    requestFullscreen: () => {
      standardRequest++;
      return Promise.resolve();
    },
    webkitRequestFullscreen: () => {
      prefixedRequest++;
      return Promise.resolve();
    },
  };
  assert.equal(browserFullscreenAvailable(fallbackRoot), true);
  await requestBrowserFullscreen(fallbackRoot, true);
  assert.equal(standardRequest, 0);
  assert.equal(prefixedRequest, 1);

  const unavailableDocument = {
    fullscreenEnabled: false,
    webkitFullscreenEnabled: false,
    exitFullscreen: () => Promise.resolve(),
    webkitExitFullscreen: () => Promise.resolve(),
  };
  const unavailableRoot = {
    ownerDocument: unavailableDocument,
    requestFullscreen: () => Promise.resolve(),
    webkitRequestFullscreen: () => Promise.resolve(),
  };
  assert.equal(browserFullscreenAvailable(unavailableRoot), false);
  assert.throws(() => requestBrowserFullscreen(unavailableRoot, true), /Fullscreen unavailable/);
  assert.doesNotThrow(() => requestBrowserFullscreen(unavailableRoot, false));

  const detached = {ownerDocument: null, requestFullscreen: () => Promise.resolve()};
  assert.equal(browserFullscreenAvailable(detached), false);
  assert.throws(() => requestBrowserFullscreen(detached, true), /Fullscreen unavailable/);
  assert.doesNotThrow(() => requestBrowserFullscreen(detached, false));
});

test('fullscreen exit selects the matching control and propagates request rejection', async () => {
  const calls = [];
  const document = {
    fullscreenElement: null,
    webkitFullscreenElement: null,
    exitFullscreen() {
      calls.push('standard');
      return Promise.resolve();
    },
    webkitExitFullscreen() {
      calls.push('webkit');
      return Promise.resolve();
    },
  };
  const root = {ownerDocument: document};
  assert.equal(requestBrowserFullscreen(root, false), undefined);
  document.fullscreenElement = root;
  await requestBrowserFullscreen(root, false);
  document.fullscreenElement = null;
  delete document.exitFullscreen;
  document.webkitFullscreenElement = root;
  await requestBrowserFullscreen(root, false);
  document.webkitFullscreenElement = null;
  document.fullscreenElement = root;
  await requestBrowserFullscreen(root, false);
  assert.deepEqual(calls, ['standard', 'webkit', 'webkit']);

  const rejection = new Error('denied');
  const rejectingDocument = {
    fullscreenEnabled: true,
    exitFullscreen: () => Promise.resolve(),
  };
  const rejectingRoot = {
    ownerDocument: rejectingDocument,
    requestFullscreen: () => Promise.reject(rejection),
  };
  await assert.rejects(Promise.resolve(requestBrowserFullscreen(rejectingRoot, true)), (error) => {
    return error === rejection;
  });
});

test('fullscreen scaling preference stores values and tolerates unavailable storage', () => {
  const stored = new Map([['vn.fullscreen-scaling', 'stretch']]);
  const window = {
    localStorage: {
      getItem: (key) => stored.get(key),
      setItem() {
        throw new Error('quota');
      },
    },
  };
  assert.equal(readBrowserFullscreenScaling(window), 'stretch');
  assert.doesNotThrow(() => writeBrowserFullscreenScaling(window, 'fit'));
  const broken = {
    get localStorage() {
      throw new Error('blocked');
    },
  };
  assert.equal(readBrowserFullscreenScaling(broken), 'fit');
  assert.doesNotThrow(() => writeBrowserFullscreenScaling(broken, 'stretch'));
  assert.equal(readBrowserFullscreenScaling(null), 'fit');
  assert.equal(readBrowserFullscreenScaling({localStorage: {getItem: () => 'bogus'}}), 'fit');
  const saved = new Map();
  const good = {
    localStorage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
    },
  };
  writeBrowserFullscreenScaling(good, 'stretch');
  assert.equal(saved.get('vn.fullscreen-scaling'), 'stretch');
});

// ---------------------------------------------------------------------------
// Page fullscreen host

test('page fullscreen denied entry and exit report once and retry cleanly', async (t) => {
  const s = createPageFixture(t);
  s.host.setFullscreen(true);
  s.options.rejectRequest = true;
  s.host.setMode('screen');
  await settle();
  assert.equal(s.calls.filter((call) => call === 'enter').length, 1);
  assert.equal(s.host.isExpanded, true);
  assert.equal(s.host.isScreenFullscreen, false);
  assert.equal(s.messages.length, 1);
  assert.match(s.messages[0], /page-filling/);

  s.options.rejectRequest = false;
  s.host.toggleFullscreen();
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.calls.filter((call) => call === 'enter').length, 2);
  assert.equal(s.messages.length, 1);

  s.options.rejectExit = true;
  s.host.setMode('page');
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.host.isExpanded, true);
  assert.equal(s.messages.length, 2);
  assert.match(s.messages[1], /could not exit/);

  s.options.rejectExit = false;
  s.host.setFullscreen(false);
  await settle();
  assert.equal(s.host.isScreenFullscreen, false);
  assert.equal(s.host.isExpanded, false);
  assert.equal(s.calls.filter((call) => call === 'exit').length, 2);
});

test('page fullscreen dispose removes listeners and exits a pending browser entry', async (t) => {
  const s = createPageFixture(t);
  let finish;
  s.root[s.keys.request] = () => {
    s.calls.push('enter');
    return new Promise((resolve) => {
      finish = () => {
        s.document[s.keys.element] = s.root;
        resolve();
      };
    });
  };
  s.host.setFullscreen(true);
  s.host.setMode('screen');
  assert.equal(s.document.listenerCount('fullscreenchange'), 1);
  assert.equal(s.document.listenerCount('webkitfullscreenchange'), 1);
  s.host.dispose();
  s.host.dispose();
  assert.equal(s.document.listenerCount('fullscreenchange'), 0);
  assert.equal(s.document.listenerCount('webkitfullscreenchange'), 0);
  assert.equal(s.root['data-expanded'], false);
  finish();
  await settle();
  assert.equal(s.host.isScreenFullscreen, false);
  assert.equal(s.calls.filter((call) => call === 'exit').length, 1);
  assert.equal(s.messages.length, 0);

  const callsAfterDispose = s.calls.length;
  s.host.setFullscreen(true);
  s.host.setMode('screen');
  await settle();
  assert.equal(s.host.isExpanded, false);
  assert.equal(s.calls.length, callsAfterDispose);
});

test('page fullscreen dispose suppresses a late rejected entry report', async (t) => {
  const s = createPageFixture(t);
  let reject;
  s.root[s.keys.request] = () => {
    s.calls.push('enter');
    return new Promise((_, fail) => {
      reject = fail;
    });
  };
  s.host.setFullscreen(true);
  s.host.setMode('screen');
  s.host.dispose();
  const changesAfterDispose = s.changes.length;
  reject(new Error('late denial'));
  await settle();
  assert.equal(s.messages.length, 0);
  assert.equal(s.changes.length, changesAfterDispose);
  assert.equal(s.host.isScreenFullscreen, false);
});

// ---------------------------------------------------------------------------
// Browser window display

test('browserDesktopSize clamps invalid screen and DPR values to finite device pixels', () => {
  assert.deepEqual(
    browserDesktopSize({screen: {width: 1440, height: 900}, devicePixelRatio: 2}),
    [2880, 1800],
  );
  assert.deepEqual(
    browserDesktopSize({screen: {width: 0, height: 0}, devicePixelRatio: 0}),
    [800, 600],
  );
  assert.deepEqual(
    browserDesktopSize({screen: {width: NaN, height: Infinity}, devicePixelRatio: NaN}),
    [800, 600],
  );
  assert.deepEqual(
    browserDesktopSize({screen: {width: 100, height: 100}, devicePixelRatio: Infinity}),
    [800, 600],
  );
  assert.deepEqual(
    browserDesktopSize({screen: {width: 1, height: 1}, devicePixelRatio: 1}),
    [800, 600],
  );
  assert.deepEqual(
    browserDesktopSize({screen: {width: 1024, height: 768}, devicePixelRatio: 1.5}),
    [1536, 1152],
  );
});

test('display layout clamps zero or NaN viewports, DPR and geometry to finite values', (t) => {
  const s = createDisplayFixture(t, {dpr: NaN});
  s.viewport.clientWidth = 0;
  s.viewport.clientHeight = NaN;
  s.view.devicePixelRatio = Infinity;
  s.host.configure({width: 0, height: NaN, fullscreen: false});
  assert.doesNotMatch(s.windowElement.style.transform, /NaN|Infinity/);
  const scale = Number(/scale\(([^)]+)\)/.exec(s.windowElement.style.transform)?.[1]);
  assert.ok(Number.isFinite(scale) && scale > 0);
  assert.match(s.windowElement.style.width, /^\d+(\.\d+)?px$/);
  assert.match(s.windowElement.style.height, /^\d+(\.\d+)?px$/);
  assert.doesNotMatch(s.viewport.style.height, /NaN|Infinity/);
  const mapping = s.host.readViewportScreenMapping();
  for (const value of Object.values(mapping)) assert.ok(Number.isFinite(value));
});

test('display presentation letterboxes offsets and sanitizes unusable values', (t) => {
  const s = createDisplayFixture(t);
  s.host.configure({width: 1920, height: 1080, fullscreen: true});
  s.host.setPresentation({
    windowScale: 2,
    fullscreenLayout: 'custom',
    scaleX: 1,
    scaleY: 1,
    offsetX: 0.25,
    offsetY: -0.125,
  });
  assert.equal(s.windowElement.style.transform, 'scale(0.5)');
  assert.equal(s.windowElement.style.left, '240px');
  assert.equal(s.windowElement.style.top, '0px');
  s.host.setPosition(100, 200);
  const mapping = s.host.readViewportScreenMapping();
  assert.equal(mapping.nativePixelsPerCssX, 2);
  assert.equal(mapping.nativePixelsPerCssY, 2);
  assert.equal(mapping.originX + (240 + 50) * mapping.nativePixelsPerCssX, 200);
  assert.equal(mapping.originY + 40 * mapping.nativePixelsPerCssY, 280);

  s.host.setPresentation({
    windowScale: 0,
    fullscreenLayout: 'custom',
    scaleX: NaN,
    scaleY: -1,
    offsetX: Infinity,
    offsetY: NaN,
  });
  assert.equal(s.windowElement.style.transform, 'scale(0.5)');
  assert.equal(s.windowElement.style.left, '0px');
  assert.equal(s.windowElement.style.top, '90px');
  s.host.configure({width: 1920, height: 1080, fullscreen: false});
  s.host.setPresentation({
    windowScale: NaN,
    fullscreenLayout: 'fit',
    scaleX: 1,
    scaleY: 1,
    offsetX: NaN,
    offsetY: NaN,
  });
  assert.equal(s.windowElement.style.transform, 'scale(0.5)');
});

test('display dispose detaches every listener, observer and pending fullscreen entry', async (t) => {
  class FakeResizeObserver {
    static instances = [];
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      FakeResizeObserver.instances.push(this);
    }
    observe(element) {
      this.observed.push(element);
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  installGlobal(t, 'ResizeObserver', FakeResizeObserver);
  const s = createDisplayFixture(t);
  assert.equal(s.document.listenerCount('fullscreenchange'), 1);
  assert.equal(s.document.listenerCount('webkitfullscreenchange'), 1);
  assert.equal(s.view.listenerCount('resize'), 1);
  assert.equal(FakeResizeObserver.instances.length, 1);
  assert.deepEqual(FakeResizeObserver.instances[0].observed, [s.viewport]);

  let finish;
  s.root[s.keys.request] = () => {
    s.calls.push('enter');
    return new Promise((resolve) => {
      finish = () => {
        s.document[s.keys.element] = s.root;
        resolve();
      };
    });
  };
  s.host.setMode('screen');
  s.host.setFullscreen(true);
  assert.equal(s.calls.filter((call) => call === 'enter').length, 1);
  s.host.dispose();
  s.host.dispose();
  assert.equal(s.document.listenerCount('fullscreenchange'), 0);
  assert.equal(s.document.listenerCount('webkitfullscreenchange'), 0);
  assert.equal(s.view.listenerCount('resize'), 0);
  assert.equal(FakeResizeObserver.instances[0].disconnected, true);
  finish();
  await settle();
  assert.equal(s.host.isScreenFullscreen, false);
  assert.equal(s.calls.filter((call) => call === 'exit').length, 1);

  const transform = s.windowElement.style.transform;
  s.viewport.clientWidth = 1234;
  s.view.dispatchEvent({type: 'resize'});
  assert.equal(s.windowElement.style.transform, transform);
  s.host.setFullscreen(true);
  assert.equal(s.host.isExpanded, false);
});

test('display fullscreen rejections and synchronous throws recover for retry', async (t) => {
  const s = createDisplayFixture(t);
  s.host.configure({width: 1920, height: 1080, fullscreen: true});
  s.options.rejectRequest = true;
  s.host.setMode('screen');
  await settle();
  assert.equal(s.messages.length, 1);
  assert.match(s.messages[0], /page-filling/);
  assert.equal(s.calls.filter((call) => call === 'enter').length, 1);

  s.options.rejectRequest = false;
  s.host.toggleFullscreen();
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.calls.filter((call) => call === 'enter').length, 2);

  s.options.rejectExit = true;
  s.host.setMode('page');
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.messages.length, 2);
  assert.match(s.messages[1], /could not exit/);

  s.options.rejectExit = false;
  s.options.throwExit = true;
  s.host.setFullscreen(false);
  assert.equal(s.messages.length, 3);
  assert.match(s.messages[2], /could not exit/);
  s.options.throwExit = false;
  s.host.setFullscreen(false);
  await settle();
  assert.equal(s.host.isScreenFullscreen, false);

  s.options.throwRequest = true;
  s.host.setMode('screen');
  s.host.setFullscreen(true);
  await settle();
  assert.equal(s.messages.length, 4);
  assert.match(s.messages[3], /page-filling/);
  s.options.throwRequest = false;
  s.host.toggleFullscreen();
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.messages.length, 4);
});

test('display external fullscreen exit blocks automatic re-entry and toggle retries', async (t) => {
  const s = createDisplayFixture(t);
  s.host.setMode('screen');
  s.host.setFullscreen(true);
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  s.document[s.keys.element] = null;
  s.document.dispatchEvent({type: s.keys.event});
  assert.equal(s.host.isExpanded, true);
  s.host.toggleFullscreen();
  await settle();
  assert.equal(s.host.isScreenFullscreen, true);
  assert.equal(s.calls.filter((call) => call === 'enter').length, 2);
});

// ---------------------------------------------------------------------------
// Window coordinates

function createCoordinateParent(overrides = {}) {
  const parent = {
    offsetWidth: 800,
    offsetHeight: 600,
    clientLeft: 2,
    clientTop: 3,
    style: {},
    getBoundingClientRect: () => ({left: 25, top: 50, right: 425, bottom: 350}),
    ...overrides,
  };
  if (parent.ownerDocument === undefined) {
    parent.ownerDocument = {
      defaultView: {getComputedStyle: () => ({transform: parent.computedTransform ?? 'none'})},
    };
  }
  return parent;
}

test('coordinates place children through a letterboxed scaled stage and refresh positions', () => {
  const parent = createCoordinateParent();
  let mapping = {originX: -50, originY: -100, nativePixelsPerCssX: 2, nativePixelsPerCssY: 2};
  const coordinates = new BrowserWindowCoordinatesHost(parent, () => mapping);
  const panel = {style: {}};
  coordinates.setPosition(panel, 10, 20);
  assert.equal(panel.style.left, '8px');
  assert.equal(panel.style.top, '17px');
  assert.deepEqual(coordinates.readPosition(panel), [10, 20]);
  assert.deepEqual(coordinates.viewportToScreen(48, 96), [46, 92]);

  mapping = {originX: 50, originY: 100, nativePixelsPerCssX: 2, nativePixelsPerCssY: 2};
  coordinates.refresh();
  assert.equal(panel.style.left, '-92px');
  assert.equal(panel.style.top, '-183px');
  const position = coordinates.readPosition(panel);
  position[0] = 999;
  assert.deepEqual(coordinates.readPosition(panel), [10, 20]);

  parent.offsetWidth = 0;
  coordinates.setPosition(panel, 100, 200);
  assert.equal(panel.style.left, '-92px');
  parent.offsetWidth = 800;
  coordinates.refresh();
  assert.equal(panel.style.left, '-2px');
  assert.equal(panel.style.top, '-3px');
  coordinates.forget(panel);
  assert.throws(() => coordinates.readPosition(panel), /no registered screen position/);
});

test('coordinates invert rotated stage transforms and keep placements finite', () => {
  const parent = createCoordinateParent({
    offsetWidth: 200,
    offsetHeight: 100,
    clientLeft: 2,
    clientTop: 3,
    getBoundingClientRect: () => ({left: 450, top: 200, right: 550, bottom: 400}),
    computedTransform: 'matrix(0, 1, -1, 0, 0, 0)',
  });
  const coordinates = new BrowserWindowCoordinatesHost(parent, () => ({
    originX: 0,
    originY: 0,
    nativePixelsPerCssX: 1,
    nativePixelsPerCssY: 1,
  }));
  const panel = {style: {}};
  coordinates.setPosition(panel, 520, 250);
  assert.ok(Math.abs(Number.parseFloat(panel.style.left) - 48) < 1e-9);
  assert.ok(Math.abs(Number.parseFloat(panel.style.top) - 27) < 1e-9);
});

test('coordinates sanitize invalid mappings and positions without NaN styles', () => {
  const parent = createCoordinateParent({
    getBoundingClientRect: () => ({left: 25, top: 50, width: 400, height: 300}),
  });
  const coordinates = new BrowserWindowCoordinatesHost(parent, () => ({
    originX: NaN,
    originY: Infinity,
    nativePixelsPerCssX: 0,
    nativePixelsPerCssY: -2,
  }));
  const panel = {style: {}};
  assert.deepEqual(coordinates.viewportToScreen(10, 20), [10, 20]);
  coordinates.setPosition(panel, NaN, Infinity);
  assert.deepEqual(coordinates.readPosition(panel), [0, 0]);
  for (const value of [panel.style.left, panel.style.top])
    assert.doesNotMatch(value, /NaN|Infinity/);
  parent.offsetWidth = 0;
  const detached = {style: {left: '4px', top: '5px'}};
  coordinates.setPosition(detached, 1, 2);
  assert.equal(detached.style.left, '4px');
  assert.equal(detached.style.top, '5px');
});

// ---------------------------------------------------------------------------
// Runtime performance

function runtimeHarness(t, {now = 1000, visibility = 'visible'} = {}) {
  let current = now;
  let clockReads = 0;
  let nextTimer = 0;
  const timers = new Map();
  const observers = [];
  const statuses = [];
  const document = trackedTarget({visibilityState: visibility});
  class Observer {
    static supportedEntryTypes = ['longtask'];
    constructor(callback) {
      this.callback = callback;
      this.pending = [];
      this.disconnected = false;
      this.takeRecordsError = false;
      this.disconnectError = false;
      observers.push(this);
    }
    observe(options) {
      this.options = options;
    }
    takeRecords() {
      if (this.takeRecordsError) throw new Error('takeRecords failed');
      return this.pending.splice(0);
    }
    disconnect() {
      if (this.disconnectError) throw new Error('disconnect failed');
      this.disconnected = true;
    }
  }
  const globals = {
    document,
    PerformanceObserver: Observer,
    navigator: {userAgent: 'Test browser', hardwareConcurrency: 8},
  };
  const originals = new Map();
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  }
  t.mock.method(performance, 'now', () => {
    clockReads++;
    return current;
  });
  t.mock.method(globalThis, 'setInterval', (callback, interval) => {
    assert.equal(interval, 100);
    const id = ++nextTimer;
    timers.set(id, callback);
    return id;
  });
  t.mock.method(globalThis, 'clearInterval', (id) => {
    timers.delete(id);
  });
  t.after(() => {
    try {
      stopRuntimePerformanceRecording();
    } catch {
      /* Cleanup should not mask the test result. */
    }
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    document,
    observers,
    statuses,
    timers,
    get now() {
      return current;
    },
    setNow(value) {
      current = value;
    },
    get clockReads() {
      return clockReads;
    },
    runTimer() {
      for (const callback of [...timers.values()]) callback();
    },
  };
}

test('runtime ring buffer retains the newest events across cursor wrap in order', (t) => {
  const h = runtimeHarness(t);
  startRuntimePerformanceRecording();
  const limit = 2048;
  const spanCount = limit + 3;
  for (let index = 0; index < spanCount; index++) {
    const finish = beginRuntimeSpan('test.ring');
    h.setNow(h.now + 5);
    finish({index});
  }
  const snapshot = getRuntimePerformanceSnapshot();
  assert.equal(snapshot.events.length, limit);
  assert.equal(snapshot.overwrittenEvents, 1 + spanCount - limit);
  assert.equal(snapshot.completedSpans, spanCount);
  assert.equal(snapshot.events[0].name, 'test.ring');
  assert.equal(snapshot.events[0].detail.index, 3);
  assert.equal(snapshot.events.at(-1).detail.index, spanCount - 1);
  assert.ok(
    snapshot.events.every((event, index, all) => index === 0 || event.atMs >= all[index - 1].atMs),
  );
  assert.equal(snapshot.aggregates.find((entry) => entry.name === 'test.ring').count, spanCount);
});

test('runtime performance ignores non-finite clocks, metrics and long tasks', (t) => {
  const h = runtimeHarness(t);
  h.setNow(NaN);
  startRuntimePerformanceRecording();
  h.setNow(10);
  const span = beginRuntimeSpan('test.nan-start');
  h.setNow(NaN);
  span();
  recordRuntimeMetric('test.metric', NaN);
  recordRuntimeMetric('test.metric', Infinity);
  recordRuntimeMetric('test.metric', -Infinity);
  recordRuntimeMetric('test.metric', 12.345);
  h.observers[0].callback({
    getEntries: () => [
      {startTime: NaN, duration: 20},
      {startTime: 5, duration: NaN},
      {startTime: -1, duration: 6},
      {startTime: 20, duration: -3},
      {startTime: 15, duration: 25},
    ],
  });
  h.setNow(Infinity);
  h.runTimer();
  stopRuntimePerformanceRecording();
  const snapshot = getRuntimePerformanceSnapshot();
  const checkNumbers = (value, path = 'snapshot') => {
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(value), `${path} must be finite`);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => checkNumbers(item, `${path}[${index}]`));
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) checkNumbers(item, `${path}.${key}`);
    }
  };
  checkNumbers(snapshot);
  assert.doesNotMatch(JSON.stringify(snapshot), /NaN|Infinity/);
  assert.equal(snapshot.aggregates.find((entry) => entry.name === 'test.metric').count, 1);
  assert.equal(snapshot.aggregates.find((entry) => entry.name === 'browser.long-task').count, 1);
  const longTasks = snapshot.events.filter((event) => event.kind === 'long-task');
  assert.equal(longTasks.length, 1);
  assert.equal(longTasks[0].durationMs, 25);
  assert.equal(getRuntimePerformanceStatus().durationMs, 0);
});

test('runtime span thresholds tolerate NaN values and repeated finish calls', (t) => {
  const h = runtimeHarness(t);
  startRuntimePerformanceRecording();
  const finish = beginRuntimeSpan('test.threshold', undefined, NaN);
  h.setNow(h.now + 5);
  finish();
  finish();
  const short = beginRuntimeSpan('test.short', undefined, -100);
  h.setNow(h.now + 3);
  short();
  const snapshot = getRuntimePerformanceSnapshot();
  assert.equal(snapshot.completedSpans, 2);
  assert.equal(snapshot.events.filter((event) => event.name === 'test.threshold').length, 1);
  assert.equal(
    snapshot.events.some((event) => event.name === 'test.short'),
    false,
  );
  assert.equal(snapshot.aggregates.find((entry) => entry.name === 'test.threshold').count, 1);
});

test('runtime teardown removes listeners and survives observer cleanup failures', (t) => {
  const h = runtimeHarness(t);
  const seen = [];
  const unsubscribe = subscribeRuntimePerformance((status) => {
    seen.push(status.recording);
    if (seen.length === 1) throw new Error('observer failure');
  });
  assert.deepEqual(seen, [false]);
  startRuntimePerformanceRecording();
  assert.equal(h.document.listenerCount('visibilitychange'), 1);
  assert.equal(h.timers.size, 1);
  h.observers[0].pending.push({startTime: h.now + 1, duration: 7});
  h.observers[0].takeRecordsError = true;
  h.observers[0].disconnectError = true;
  assert.doesNotThrow(() => stopRuntimePerformanceRecording());
  assert.equal(h.document.listenerCount('visibilitychange'), 0);
  assert.equal(h.timers.size, 0);
  assert.equal(getRuntimePerformanceStatus().recording, false);
  unsubscribe();
  unsubscribe();
  startRuntimePerformanceRecording();
  assert.equal(h.document.listenerCount('visibilitychange'), 1);
  stopRuntimePerformanceRecording();
  assert.equal(h.document.listenerCount('visibilitychange'), 0);
});

test('runtime visibility recording ignores malformed state and stop is idempotent', (t) => {
  const h = runtimeHarness(t, {visibility: 'bogus'});
  startRuntimePerformanceRecording();
  let events = getRuntimePerformanceSnapshot().events;
  assert.equal(events[0].kind, 'visibility');
  assert.equal(events[0].visibility, 'unknown');
  h.document.visibilityState = 'hidden';
  h.document.dispatchEvent({type: 'visibilitychange'});
  events = getRuntimePerformanceSnapshot().events;
  assert.equal(events.at(-1).visibility, 'hidden');
  stopRuntimePerformanceRecording();
  stopRuntimePerformanceRecording();
  assert.equal(h.document.listenerCount('visibilitychange'), 0);
});
