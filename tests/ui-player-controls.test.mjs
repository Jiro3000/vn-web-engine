// Non-visual unit tests for the shared player controls: save-file adapters,
// browser audio controls, fullscreen controls, runtime state, source-activity
// tracking, last-played and the loading indicator.
//
// The ui/*.ts modules are not part of the tsc runtime build (dist/), so this
// suite transpiles them (and their ui-local dependencies) into a temporary
// mirror tree, rewriting `src/...` imports to the built dist files. Omitting
// any of this would make the tests exercise copies instead of the real code.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test, {after} from 'node:test';
import {pathToFileURL} from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO = path.resolve(import.meta.dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(REPO, 'tests', '.ui-player-controls-'));
after(() => fs.rmSync(tmpRoot, {recursive: true, force: true}));

const transpiled = new Map();
function transpileUi(relTs) {
  const sourceAbs = path.join(REPO, relTs);
  if (transpiled.has(sourceAbs)) return transpiled.get(sourceAbs);
  const tmpAbs = path.join(tmpRoot, relTs.replace(/\.ts$/, '.js'));
  transpiled.set(sourceAbs, tmpAbs);
  const source = fs.readFileSync(sourceAbs, 'utf8');
  let code = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText;
  // Rewrite every relative specifier against the real tree: src/* maps to the
  // built dist file, ui/* maps to its transpiled mirror, bare specifiers stay.
  code = code.replace(/(from\s+|import\s+|import\s*\(\s*)['"]([^'"]+)['"]/g, (match, pre, spec) => {
    if (!spec.startsWith('.')) return match;
    const resolved = path.resolve(path.dirname(sourceAbs), spec);
    const srcPrefix = path.join(REPO, 'src') + path.sep;
    if (resolved.startsWith(srcPrefix)) {
      const distAbs = path.join(REPO, 'dist', path.relative(srcPrefix, resolved));
      let rel = path.relative(path.dirname(tmpAbs), distAbs).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}'${rel}'`;
    }
    const candidate = resolved.replace(/\.js$/, '.ts');
    if (candidate.startsWith(path.join(REPO, 'ui')) && fs.existsSync(candidate)) {
      const depTmp = transpileUi(path.relative(REPO, candidate));
      let rel = path.relative(path.dirname(tmpAbs), depTmp).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}'${rel}'`;
    }
    return match;
  });
  fs.mkdirSync(path.dirname(tmpAbs), {recursive: true});
  fs.writeFileSync(tmpAbs, code);
  return tmpAbs;
}
const importUi = (relTs) => import(pathToFileURL(transpileUi(relTs)).href);

// --- controllable localStorage, installed before any UI module loads ---
class FakeStorage {
  constructor() {
    this.map = new Map();
    this.throwOnGet = false;
    this.throwOnSet = false;
  }
  getItem(key) {
    if (this.throwOnGet) throw new Error('storage denied');
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    if (this.throwOnSet) throw new Error('quota exceeded');
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}
const storage = new FakeStorage();
globalThis.localStorage = storage;

const runtimeState = await importUi('ui/player/runtime-state.ts');
const lastPlayedMod = await importUi('ui/player/last-played.ts');
const loadingIndicator = await importUi('ui/player/loading-indicator.ts');
const fullscreenMod = await importUi('ui/player/fullscreen.ts');
const audioControlsMod = await importUi('ui/player/browser-audio-controls.ts');
const sourceActivityUi = await importUi('ui/player/source-activity.ts');
const yurisSaves = await importUi('ui/runtimes/yuris-saves.ts');
const burikoSaveFilesMod = await importUi('ui/players/buriko/save-files.ts');
const artemisSaveFilesMod = await importUi('ui/players/artemis/save-files.ts');
const rscriptSaveFilesMod = await importUi('ui/players/rscript/save-files.ts');
const {BrowserAudioContextHost} = await import('../dist/audio/browser-audio-context-host.js');
const coreSource = await import('../dist/core/source-activity.js');
const runtimeActivity = await import('../dist/platform/runtime-activity.js');

const flush = () => new Promise((resolve) => setImmediate(resolve));

// ---------------------------------------------------------------- runtime-state
function resetRuntimeState() {
  runtimeState.setRuntimeState({running: false, busy: false, saveBusy: false});
}
function currentRuntimeState() {
  let value;
  const unsubscribe = runtimeState.playerRuntimeState.subscribe((v) => (value = v));
  unsubscribe();
  return value;
}

test('runtime-state starts idle and applies partial updates without touching other fields', () => {
  resetRuntimeState();
  assert.deepEqual(currentRuntimeState(), {running: false, busy: false, saveBusy: false});
  runtimeState.setRuntimeState({running: true});
  assert.deepEqual(currentRuntimeState(), {running: true, busy: false, saveBusy: false});
  runtimeState.setRuntimeState({busy: true});
  assert.deepEqual(currentRuntimeState(), {running: true, busy: true, saveBusy: false});
  runtimeState.setSaveBusy(true);
  assert.deepEqual(currentRuntimeState(), {running: true, busy: true, saveBusy: true});
  runtimeState.setRuntimeState({saveBusy: false});
  assert.deepEqual(currentRuntimeState(), {running: true, busy: true, saveBusy: false});
  resetRuntimeState();
});

test('runtime-state ignores explicit undefined fields instead of corrupting them', () => {
  resetRuntimeState();
  runtimeState.setRuntimeState({running: true, busy: true});
  runtimeState.setRuntimeState({running: undefined, busy: undefined, saveBusy: undefined});
  assert.deepEqual(currentRuntimeState(), {running: true, busy: true, saveBusy: false});
  runtimeState.setRuntimeState({});
  assert.deepEqual(currentRuntimeState(), {running: true, busy: true, saveBusy: false});
  resetRuntimeState();
});

test('runtime-state updates replace the state object instead of mutating snapshots', () => {
  resetRuntimeState();
  const before = currentRuntimeState();
  runtimeState.setRuntimeState({running: true});
  assert.equal(before.running, false, 'previously published snapshot is unchanged');
  resetRuntimeState();
});

test('subscribeSaveBusy fires immediately, then only on saveBusy changes, until unsubscribed', () => {
  resetRuntimeState();
  const seen = [];
  const unsubscribe = runtimeState.subscribeSaveBusy((busy) => seen.push(busy));
  assert.deepEqual(seen, [false], 'immediate initial value');
  runtimeState.setRuntimeState({running: true, busy: true});
  runtimeState.setSaveBusy(false);
  assert.deepEqual(seen, [false], 'unrelated or redundant updates do not fire');
  runtimeState.setSaveBusy(true);
  runtimeState.setSaveBusy(true);
  assert.deepEqual(seen, [false, true]);
  unsubscribe();
  runtimeState.setSaveBusy(false);
  assert.deepEqual(seen, [false, true], 'no calls after unsubscribe');
  const seenAgain = [];
  const unsubscribeAgain = runtimeState.subscribeSaveBusy((busy) => seenAgain.push(busy));
  assert.deepEqual(seenAgain, [false], 'resubscription reports the current value immediately');
  unsubscribeAgain();
  resetRuntimeState();
});

// ----------------------------------------------------------------- last-played
test('last-played round-trips per player and overwrites', () => {
  storage.map.clear();
  assert.equal(lastPlayedMod.lastPlayed('siglus'), null);
  lastPlayedMod.rememberLastPlayed('siglus', 'First Title');
  assert.equal(lastPlayedMod.lastPlayed('siglus'), 'First Title');
  assert.equal(lastPlayedMod.lastPlayed('buriko'), null, 'players do not share recordings');
  lastPlayedMod.rememberLastPlayed('buriko', 'Buriko Title');
  lastPlayedMod.rememberLastPlayed('siglus', 'Second Title');
  assert.equal(lastPlayedMod.lastPlayed('siglus'), 'Second Title');
  assert.equal(lastPlayedMod.lastPlayed('buriko'), 'Buriko Title');
  assert.equal(
    storage.map.get('vn-web-engine.last-played.siglus'),
    'Second Title',
    'stored under the per-player key',
  );
});

test('last-played reads an empty recording back as none recorded', () => {
  storage.map.clear();
  lastPlayedMod.rememberLastPlayed('artemis', '');
  assert.equal(lastPlayedMod.lastPlayed('artemis'), null);
});

test('last-played swallows storage failures in both directions', () => {
  storage.map.clear();
  storage.throwOnSet = true;
  assert.doesNotThrow(() => lastPlayedMod.rememberLastPlayed('yuris', 'Title'));
  storage.throwOnSet = false;
  storage.throwOnGet = true;
  assert.equal(lastPlayedMod.lastPlayed('yuris'), null);
  storage.throwOnGet = false;
});

// ------------------------------------------------------------ loading-indicator
let loadingCounter = 0;
async function freshLoadingIndicator(setup) {
  storage.map.clear();
  storage.throwOnGet = false;
  storage.throwOnSet = false;
  setup?.(storage);
  return import(
    `${pathToFileURL(transpileUi('ui/player/loading-indicator.ts')).href}?case=${++loadingCounter}`
  );
}
function currentLoading(mod) {
  let value;
  const unsubscribe = mod.loadingIndicatorShown.subscribe((v) => (value = v));
  unsubscribe();
  return value;
}

test('loading-indicator defaults to hidden unless storage records shown', async () => {
  assert.equal(currentLoading(await freshLoadingIndicator()), false);
  assert.equal(
    currentLoading(
      await freshLoadingIndicator((s) => s.map.set('vn-web-engine.loading-indicator', 'hidden')),
    ),
    false,
  );
  assert.equal(
    currentLoading(
      await freshLoadingIndicator((s) => s.map.set('vn-web-engine.loading-indicator', 'shown')),
    ),
    true,
  );
  assert.equal(
    currentLoading(
      await freshLoadingIndicator((s) => s.map.set('vn-web-engine.loading-indicator', 'yes')),
    ),
    false,
    'unrecognised values stay hidden',
  );
});

test('loading-indicator imports as hidden when storage reads throw', async () => {
  const mod = await freshLoadingIndicator((s) => (s.throwOnGet = true));
  assert.equal(currentLoading(mod), false);
});

test('loading-indicator selection publishes live and persists shown/hidden', async () => {
  const mod = await freshLoadingIndicator();
  const seen = [];
  const unsubscribe = mod.loadingIndicatorShown.subscribe((v) => seen.push(v));
  mod.setLoadingIndicatorShown(true);
  assert.equal(storage.map.get('vn-web-engine.loading-indicator'), 'shown');
  mod.setLoadingIndicatorShown(false);
  assert.equal(storage.map.get('vn-web-engine.loading-indicator'), 'hidden');
  assert.deepEqual(seen, [false, true, false]);
  unsubscribe();
  mod.setLoadingIndicatorShown(true);
  assert.deepEqual(seen, [false, true, false], 'unsubscribed listener stops receiving');
});

test('loading-indicator keeps the live selection when persisting throws', async () => {
  const mod = await freshLoadingIndicator();
  storage.throwOnSet = true;
  assert.doesNotThrow(() => mod.setLoadingIndicatorShown(true));
  assert.equal(currentLoading(mod), true, 'live selection survives a failed write');
  storage.throwOnSet = false;
});

// ------------------------------------------------------------------- fullscreen
class FakeEl {
  constructor() {
    this.listeners = new Map();
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this.hidden = false;
    this.attrs = new Map();
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
  }
  dispatch(type) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
  listenerCount(type) {
    return (this.listeners.get(type) ?? []).length;
  }
  setAttribute(name, value) {
    this.attrs.set(name, value);
  }
}
function fakeFullscreenDom(omit = []) {
  const els = {
    '#fullscreen-mode': new FakeEl(),
    '#fullscreen': new FakeEl(),
    '#fullscreen-stretch': new FakeEl(),
    '#fullscreen-help': new FakeEl(),
  };
  for (const selector of omit) delete els[selector];
  globalThis.document = {querySelector: (selector) => els[selector] ?? null};
  return els;
}
function fakeFullscreenHost(overrides = {}) {
  const calls = [];
  return {
    calls,
    mode: 'page',
    scaling: 'fit',
    isExpanded: false,
    isScreenFullscreen: false,
    screenFullscreenAvailable: true,
    setMode(next) {
      calls.push(['setMode', next]);
      this.mode = next;
    },
    setScaling(next) {
      calls.push(['setScaling', next]);
      this.scaling = next;
    },
    toggleFullscreen() {
      calls.push(['toggle']);
    },
    ...overrides,
  };
}
function restoreDom() {
  delete globalThis.document;
}

test('fullscreen page mode labels and pressed state follow expansion', () => {
  const els = fakeFullscreenDom();
  try {
    const host = fakeFullscreenHost();
    const controls = fullscreenMod.mountFullscreenControls(host);
    assert.equal(els['#fullscreen-mode'].value, 'page');
    assert.equal(els['#fullscreen-stretch'].checked, false);
    assert.equal(els['#fullscreen'].textContent, 'Fill page');
    assert.equal(els['#fullscreen'].attrs.get('aria-pressed'), 'false');
    assert.equal(els['#fullscreen-help'].hidden, true);
    host.isExpanded = true;
    host.scaling = 'stretch';
    controls.refresh();
    assert.equal(els['#fullscreen'].textContent, 'Exit page view');
    assert.equal(els['#fullscreen'].attrs.get('aria-pressed'), 'true');
    assert.equal(els['#fullscreen-stretch'].checked, true);
    controls.destroy();
  } finally {
    restoreDom();
  }
});

test('fullscreen screen mode pressed state tracks real fullscreen, not page fallback', () => {
  const els = fakeFullscreenDom();
  try {
    // Expanded page-filling fallback: the browser refused true fullscreen, so the
    // button offers "Enter fullscreen" and must not claim to be pressed.
    const host = fakeFullscreenHost({mode: 'screen', isExpanded: true, isScreenFullscreen: false});
    const controls = fullscreenMod.mountFullscreenControls(host);
    assert.equal(els['#fullscreen'].textContent, 'Enter fullscreen');
    assert.equal(els['#fullscreen'].attrs.get('aria-pressed'), 'false');
    assert.equal(els['#fullscreen-help'].hidden, false);
    assert.match(els['#fullscreen-help'].textContent, /press Enter fullscreen/);
    host.isScreenFullscreen = true;
    controls.refresh();
    assert.equal(els['#fullscreen'].textContent, 'Exit fullscreen');
    assert.equal(els['#fullscreen'].attrs.get('aria-pressed'), 'true');
    assert.equal(els['#fullscreen-help'].hidden, true);
    controls.destroy();
  } finally {
    restoreDom();
  }
});

test('fullscreen help text reports unavailable browser fullscreen', () => {
  const els = fakeFullscreenDom();
  try {
    const host = fakeFullscreenHost({mode: 'screen', screenFullscreenAvailable: false});
    const controls = fullscreenMod.mountFullscreenControls(host);
    assert.equal(els['#fullscreen-help'].hidden, false);
    assert.match(els['#fullscreen-help'].textContent, /does not offer fullscreen/);
    controls.destroy();
  } finally {
    restoreDom();
  }
});

test('fullscreen controls forward mode, scaling and toggle events to the host', () => {
  const els = fakeFullscreenDom();
  try {
    const host = fakeFullscreenHost();
    const controls = fullscreenMod.mountFullscreenControls(host);
    els['#fullscreen-mode'].value = 'screen';
    els['#fullscreen-mode'].dispatch('change');
    els['#fullscreen-mode'].value = 'anything-else';
    els['#fullscreen-mode'].dispatch('change');
    els['#fullscreen-stretch'].checked = true;
    els['#fullscreen-stretch'].dispatch('change');
    els['#fullscreen-stretch'].checked = false;
    els['#fullscreen-stretch'].dispatch('change');
    els['#fullscreen'].dispatch('click');
    assert.deepEqual(host.calls, [
      ['setMode', 'screen'],
      ['setMode', 'page'],
      ['setScaling', 'stretch'],
      ['setScaling', 'fit'],
      ['toggle'],
    ]);
    controls.destroy();
  } finally {
    restoreDom();
  }
});

test('fullscreen destroy detaches listeners and freezes refresh; double destroy is safe', () => {
  const els = fakeFullscreenDom();
  try {
    const host = fakeFullscreenHost();
    const controls = fullscreenMod.mountFullscreenControls(host);
    controls.destroy();
    controls.destroy();
    assert.equal(els['#fullscreen-mode'].listenerCount('change'), 0);
    assert.equal(els['#fullscreen-stretch'].listenerCount('change'), 0);
    assert.equal(els['#fullscreen'].listenerCount('click'), 0);
    els['#fullscreen-mode'].value = 'screen';
    els['#fullscreen-mode'].dispatch('change');
    els['#fullscreen'].dispatch('click');
    assert.deepEqual(host.calls, []);
    host.mode = 'screen';
    host.isExpanded = true;
    controls.refresh();
    assert.equal(els['#fullscreen'].textContent, 'Fill page', 'refresh after destroy is a no-op');
  } finally {
    restoreDom();
  }
});

test('fullscreen mount tolerates missing sidebar elements without throwing', () => {
  try {
    fakeFullscreenDom([
      '#fullscreen-mode',
      '#fullscreen',
      '#fullscreen-stretch',
      '#fullscreen-help',
    ]);
    const host = fakeFullscreenHost();
    const controls = fullscreenMod.mountFullscreenControls(host);
    assert.doesNotThrow(() => controls.refresh());
    assert.doesNotThrow(() => controls.destroy());
    const els = fakeFullscreenDom(['#fullscreen-help']);
    const partial = fullscreenMod.mountFullscreenControls(host);
    assert.equal(els['#fullscreen'].listenerCount('click'), 0, 'partial DOM wires nothing');
    assert.doesNotThrow(() => partial.destroy());
  } finally {
    restoreDom();
  }
});

// ---------------------------------------------------------- browser audio controls
function fakeAudioContext(state, {clock = 1.5, rate = 48000} = {}) {
  const listeners = new Map();
  return {
    state,
    currentTime: clock,
    sampleRate: rate,
    resumeCalls: 0,
    resumeImpl: null,
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    resume() {
      this.resumeCalls++;
      return this.resumeImpl ? this.resumeImpl() : Promise.resolve();
    },
  };
}
function fakeAudioDocument() {
  const listeners = new Map();
  return {
    visibilityState: 'visible',
    defaultView: null,
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
  };
}
function audioHost(context) {
  return new BrowserAudioContextHost(context, fakeAudioDocument());
}
function subscribeAudio() {
  // One stable snapshot object mutated in place, so destructured `current`
  // references in the tests keep observing later publications.
  const box = {current: {available: false, needsResume: false, status: '', failure: ''}};
  const unsubscribe = audioControlsMod.audioControls.subscribe((v) =>
    Object.assign(box.current, v),
  );
  return {current: box.current, unsubscribe};
}

test('audio controls publish the empty state and resume is a harmless no-op', async () => {
  const {current, unsubscribe} = subscribeAudio();
  assert.deepEqual(current, {available: false, needsResume: false, status: '', failure: ''});
  assert.doesNotThrow(() => audioControlsMod.resumeBrowserAudio());
  await flush();
  assert.deepEqual(current, {available: false, needsResume: false, status: '', failure: ''});
  audioControlsMod.refreshAudioControls();
  assert.deepEqual(current, {available: false, needsResume: false, status: '', failure: ''});
  unsubscribe();
});

test('audio resume reaches contexts even with no store subscriber (regression)', async () => {
  const context = fakeAudioContext('suspended');
  const host = audioHost(context);
  try {
    // Deliberately no audioControls subscription yet: the module tracks hosts
    // itself, so the resume handler must still reach this context.
    audioControlsMod.resumeBrowserAudio();
    assert.equal(context.resumeCalls, 1);
    await flush();
    const {current, unsubscribe} = subscribeAudio();
    assert.equal(current.available, true);
    assert.equal(current.needsResume, true, 'fake context still reports suspended');
    assert.match(current.status, /Device 1: suspended/);
    assert.match(current.status, /Hz/);
    assert.match(current.status, /clock 1\.500 s/);
    unsubscribe();
    // After the last unsubscribe, tracking continues for later resume calls.
    audioControlsMod.resumeBrowserAudio();
    assert.equal(context.resumeCalls, 2);
  } finally {
    host.dispose();
  }
});

test('audio controls summarise every device and resume only needy contexts', async () => {
  const running = fakeAudioContext('running', {rate: 44100});
  const suspended = fakeAudioContext('suspended');
  const interrupted = fakeAudioContext('interrupted', {rate: 22050});
  const hosts = [audioHost(running), audioHost(suspended), audioHost(interrupted)];
  try {
    const {current, unsubscribe} = subscribeAudio();
    assert.equal(current.available, true);
    assert.equal(current.needsResume, true);
    assert.match(current.status, /^Device 1: running.*Device 2: suspended.*Device 3: interrupted/);
    audioControlsMod.resumeBrowserAudio();
    assert.equal(running.resumeCalls, 0, 'running contexts are not resumed again');
    assert.equal(suspended.resumeCalls, 1);
    assert.equal(interrupted.resumeCalls, 1);
    await flush();
    unsubscribe();
  } finally {
    for (const host of hosts) host.dispose();
  }
});

test('audio failure publishes the message and clears once playback resumes', async () => {
  const context = fakeAudioContext('suspended');
  context.resumeImpl = () => Promise.reject(new Error('NotAllowedError: resume blocked'));
  const host = audioHost(context);
  try {
    const {current, unsubscribe} = subscribeAudio();
    audioControlsMod.resumeBrowserAudio();
    await flush();
    await flush();
    assert.equal(current.failure, 'NotAllowedError: resume blocked');
    assert.equal(current.needsResume, true);
    audioControlsMod.refreshAudioControls();
    assert.equal(current.failure, 'NotAllowedError: resume blocked', 'kept while still blocked');
    context.state = 'running';
    context.resumeImpl = null;
    audioControlsMod.refreshAudioControls();
    assert.equal(current.failure, '', 'cleared once no context needs resume');
    assert.equal(current.needsResume, false);
    unsubscribe();
  } finally {
    host.dispose();
  }
});

test('audio failure stringifies non-Error rejections', async () => {
  const context = fakeAudioContext('suspended');
  context.resumeImpl = () => Promise.reject('plain string failure');
  const host = audioHost(context);
  try {
    const {current, unsubscribe} = subscribeAudio();
    audioControlsMod.resumeBrowserAudio();
    await flush();
    await flush();
    assert.equal(current.failure, 'plain string failure');
    unsubscribe();
  } finally {
    host.dispose();
  }
});

test('audio controls forget disposed hosts and clear their failure', async () => {
  const context = fakeAudioContext('suspended');
  context.resumeImpl = () => Promise.reject(new Error('blocked'));
  const host = audioHost(context);
  const {current, unsubscribe} = subscribeAudio();
  audioControlsMod.resumeBrowserAudio();
  await flush();
  await flush();
  assert.equal(current.failure, 'blocked');
  host.dispose();
  await flush();
  assert.deepEqual(current, {available: false, needsResume: false, status: '', failure: ''});
  unsubscribe();
});

test('audio late rejection from a disposed host does not publish failure', async () => {
  const context = fakeAudioContext('suspended');
  let rejectResume;
  context.resumeImpl = () => new Promise((_, reject) => (rejectResume = reject));
  const host = audioHost(context);
  const {current, unsubscribe} = subscribeAudio();
  audioControlsMod.resumeBrowserAudio();
  host.dispose();
  rejectResume(new Error('late failure'));
  await flush();
  await flush();
  assert.equal(current.failure, '');
  assert.equal(current.available, false);
  unsubscribe();
});

test('audio refresh republishes the live browser clock on demand', async () => {
  const context = fakeAudioContext('running', {clock: 1.25});
  const host = audioHost(context);
  try {
    const {current, unsubscribe} = subscribeAudio();
    assert.match(current.status, /clock 1\.250 s/);
    context.currentTime = 9.75;
    audioControlsMod.refreshAudioControls();
    assert.match(current.status, /clock 9\.750 s/);
    assert.equal(current.needsResume, false);
    unsubscribe();
  } finally {
    host.dispose();
  }
});

test('audio store serves multiple subscribers and survives losing all of them', async () => {
  const context = fakeAudioContext('suspended');
  const host = audioHost(context);
  try {
    const first = subscribeAudio();
    const second = subscribeAudio();
    assert.equal(first.current.available, true);
    assert.equal(second.current.available, true);
    first.unsubscribe();
    context.state = 'running';
    audioControlsMod.refreshAudioControls();
    assert.equal(second.current.needsResume, false, 'remaining subscriber still receives');
    second.unsubscribe();
    assert.doesNotThrow(() => audioControlsMod.refreshAudioControls());
    const third = subscribeAudio();
    assert.equal(third.current.available, true, 'resubscription republishes tracked hosts');
    third.unsubscribe();
  } finally {
    host.dispose();
  }
});

// ------------------------------------------------------------- source activity
function installFakeClock() {
  let now = 10_000;
  let nextId = 1;
  const timers = new Map();
  const schedule = (cb, ms, args, interval) => {
    const id = nextId++;
    timers.set(id, {at: now + Math.max(0, ms ?? 0), cb, args, interval});
    return id;
  };
  const clear = (id) => timers.delete(id);
  const saved = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.setTimeout = (cb, ms, ...args) => schedule(cb, ms, args, 0);
  globalThis.clearTimeout = clear;
  globalThis.setInterval = (cb, ms, ...args) => schedule(cb, ms, args, Math.max(1, ms ?? 1));
  globalThis.clearInterval = clear;
  globalThis.requestAnimationFrame = (cb) => schedule(cb, 16, [], 0);
  globalThis.cancelAnimationFrame = clear;
  delete performance.now;
  performance.now = () => now;
  const advance = (ms) => {
    const target = now + ms;
    for (;;) {
      let dueId;
      let due;
      for (const [id, t] of timers) {
        if (t.at <= target && (!due || t.at < due.at || (t.at === due.at && id < dueId))) {
          dueId = id;
          due = t;
        }
      }
      if (!due) break;
      now = due.at;
      if (due.interval) due.at = now + due.interval;
      else timers.delete(dueId);
      due.cb(...due.args);
    }
    now = target;
  };
  return {
    advance,
    now: () => now,
    restore() {
      Object.assign(globalThis, saved);
      if (saved.requestAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
      if (saved.cancelAnimationFrame === undefined) delete globalThis.cancelAnimationFrame;
      delete performance.now;
    },
  };
}
function collectActivity(options) {
  const events = [];
  const unsubscribe = sourceActivityUi.subscribePlayerActivity((s) => events.push({...s}), options);
  return {events, unsubscribe, last: () => events.at(-1)};
}

test('source-activity stays quiet with nothing pending', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe, last} = collectActivity();
    clock.advance(1000);
    assert.equal(last().hidden, true);
    assert.equal(last().label, '');
    const settled = events.length;
    clock.advance(5000);
    assert.equal(events.length, settled, 'no repeated publishing while idle');
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity shows local reads after the delay and hides after the idle gap', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe, last} = collectActivity();
    const end = coreSource.beginLocalRead();
    clock.advance(16); // one frame: label rendered, indicator still hidden
    assert.equal(last().hidden, true);
    assert.match(last().label, /Reading device files/);
    clock.advance(334); // reaches the 350ms show deadline
    assert.equal(last().hidden, false);
    assert.match(last().label, /Reading device files… 0\.0 MiB read; oldest read 0 s/);
    clock.advance(1000); // per-second tick refreshes elapsed time
    assert.match(last().label, /oldest read 1 s/);
    end(2048);
    clock.advance(199);
    assert.equal(last().hidden, false, 'still shown inside the idle gap');
    clock.advance(1);
    assert.equal(last().hidden, true, 'hidden once the idle gap elapses');
    const settled = events.length;
    clock.advance(3000);
    assert.equal(events.length, settled, 'timers stop after hiding');
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity labels remote and mixed reads with cumulative byte counts', () => {
  const clock = installFakeClock();
  try {
    const {unsubscribe, last} = collectActivity();
    const endLocal = coreSource.beginLocalRead();
    const endRemote = coreSource.beginRemoteRead();
    clock.advance(400);
    assert.match(last().label, /Reading device and server files/);
    endLocal(1048576);
    endRemote(2097152);
    clock.advance(16);
    const endAgain = coreSource.beginLocalRead();
    clock.advance(16);
    // Cumulative counters survive across reads: 1 MiB local + 2 MiB remote that
    // already finished are not counted while only the new local read is pending,
    // so the label reports the pending local source at its cumulative total.
    assert.match(last().label, /Reading device files… 1\.0 MiB read/);
    endAgain(0);
    clock.advance(300);
    assert.equal(last().hidden, true);
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity never shows for work shorter than the show delay', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe} = collectActivity();
    const end = runtimeActivity.beginRuntimeActivity('Brief task');
    clock.advance(100);
    end();
    clock.advance(2000);
    assert.ok(
      events.every((e) => e.hidden),
      'indicator never became visible',
    );
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity keeps the original show deadline across short idle gaps', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe, last} = collectActivity();
    const endFirst = coreSource.beginLocalRead();
    clock.advance(100);
    endFirst(10);
    clock.advance(100); // 100ms gap, under the 200ms hide gap
    const endSecond = coreSource.beginLocalRead();
    clock.advance(150); // 350ms after the first read began
    assert.equal(last().hidden, false, 'shown on the original deadline, not a reset one');
    assert.ok(events.some((e) => !e.hidden));
    endSecond(10);
    clock.advance(300);
    assert.equal(last().hidden, true);
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity renders runtime activities with progress and elapsed seconds', () => {
  const clock = installFakeClock();
  try {
    const {unsubscribe, last} = collectActivity();
    const end = runtimeActivity.beginRuntimeActivity('Linking assets', {total: 4});
    clock.advance(400);
    assert.match(last().label, /Linking assets 0\/4… 0 s/);
    end.advance(2);
    clock.advance(16);
    assert.match(last().label, /Linking assets 2\/4… 0 s/);
    end.advance(99); // clamped to the total by the activity registry
    clock.advance(16);
    assert.match(last().label, /Linking assets 4\/4…/);
    clock.advance(2500);
    assert.match(last().label, /Linking assets 4\/4… 2 s/, 'elapsed floors to whole seconds');
    end();
    clock.advance(300);
    assert.equal(last().hidden, true);
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity essentialOnly ignores general work but keeps essential work', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe, last} = collectActivity({essentialOnly: true});
    const endPlain = runtimeActivity.beginRuntimeActivity('Scanning fonts');
    clock.advance(1000);
    assert.ok(
      events.every((e) => e.hidden),
      'non-essential work never shows',
    );
    const endEssential = runtimeActivity.beginRuntimeActivity('Extracting font', {essential: true});
    clock.advance(400);
    assert.equal(last().hidden, false);
    assert.match(last().label, /Extracting font… 0 s/);
    assert.doesNotMatch(last().label, /Scanning fonts/);
    endEssential();
    clock.advance(300);
    assert.equal(last().hidden, true, 'hides when essential work ends despite general work');
    endPlain();
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity essentialOnly also ignores source reads', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe} = collectActivity({essentialOnly: true});
    const end = coreSource.beginLocalRead();
    clock.advance(2000);
    assert.ok(events.every((e) => e.hidden));
    end(1);
    unsubscribe();
  } finally {
    clock.restore();
  }
});

test('source-activity stops publishing after unsubscribe mid-show-window', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe} = collectActivity();
    const end = runtimeActivity.beginRuntimeActivity('Pending work');
    clock.advance(100); // show timer armed but not fired
    unsubscribe();
    const settled = events.length;
    clock.advance(5000);
    assert.equal(events.length, settled, 'no publish after unsubscribe');
    end();
    clock.advance(1000);
    assert.equal(events.length, settled);
  } finally {
    clock.restore();
  }
});

test('source-activity stops its tick after unsubscribe while visible', () => {
  const clock = installFakeClock();
  try {
    const {events, unsubscribe} = collectActivity();
    const end = runtimeActivity.beginRuntimeActivity('Visible work');
    clock.advance(1000);
    assert.ok(events.some((e) => !e.hidden));
    unsubscribe();
    const settled = events.length;
    clock.advance(5000);
    assert.equal(events.length, settled, 'interval tick cleared on unsubscribe');
    end();
  } finally {
    clock.restore();
  }
});

// ------------------------------------------------------------------ save adapters
function fakeRecordStore(initial = new Map()) {
  const records = new Map(initial);
  return {
    records,
    async snapshot() {
      return new Map(records);
    },
    async update(fn) {
      const draft = new Map(records);
      await fn(draft);
      records.clear();
      for (const [key, value] of draft) records.set(key, value);
    },
  };
}
function currentYurisAdapter() {
  let adapter;
  const unsubscribe = yurisSaves.yurisSaveAdapter.subscribe((v) => (adapter = v));
  unsubscribe();
  return adapter;
}

test('yuris adapter reports unavailable and rejects calls meaningfully without a store', async () => {
  yurisSaves.setYurisSaveStore(null);
  const adapter = currentYurisAdapter();
  assert.equal(adapter.unavailable, 'Open a game folder to manage saves.');
  assert.equal(adapter.accept, '.dat,.sav');
  assert.equal(adapter.emptyLabel, 'No browser saves yet');
  // Regression: these dereferenced the missing store (TypeError) before the guard.
  await assert.rejects(adapter.list(), {
    name: 'Error',
    message: 'Open a game folder to manage saves.',
  });
  await assert.rejects(adapter.read('file:/save.dat'), {
    message: 'Open a game folder to manage saves.',
  });
  await assert.rejects(adapter.import('save.dat', new Uint8Array([1])), {
    message: 'Open a game folder to manage saves.',
  });
});

test('yuris adapter imports, lists and reads saves with copy isolation', async () => {
  const store = fakeRecordStore(new Map([['other:key', new Uint8Array([7])]]));
  yurisSaves.setYurisSaveStore(store);
  const adapter = currentYurisAdapter();
  assert.equal(adapter.unavailable, null);
  assert.deepEqual(await adapter.list(), [], 'non-file records are not saves');
  const bytes = new Uint8Array([1, 2, 3]);
  const result = await adapter.import('SAVE1.DAT', bytes);
  assert.deepEqual(result, {id: 'file:/save1.dat', message: 'SAVE1.DAT imported.'});
  bytes[0] = 99; // mutating the caller's copy must not corrupt the stored save
  assert.deepEqual([...store.records.get('file:/save1.dat')], [1, 2, 3]);
  assert.deepEqual(await adapter.list(), [{id: 'file:/save1.dat', label: 'save1.dat'}]);
  const read = await adapter.read('file:/save1.dat');
  assert.equal(read.name, 'save1.dat');
  assert.deepEqual([...read.bytes], [1, 2, 3]);
  const overwrite = await adapter.import('Save1.dat', new Uint8Array([4]));
  assert.equal(overwrite.id, 'file:/save1.dat', 'case-insensitive names share one entry');
  assert.deepEqual(
    [...store.records.keys()].filter((k) => k.startsWith('file:')),
    ['file:/save1.dat'],
  );
  await assert.rejects(adapter.read('file:/missing.dat'), {message: 'Save file not found'});
});

test('yuris adapter rejects path-like and empty import names', async () => {
  yurisSaves.setYurisSaveStore(fakeRecordStore());
  const adapter = currentYurisAdapter();
  for (const bad of ['../evil.dat', 'a/b.dat', 'a\\b.dat', '..', '.', '']) {
    await assert.rejects(
      adapter.import(bad, new Uint8Array([1])),
      {message: 'Invalid save name'},
      bad,
    );
  }
  assert.deepEqual(await adapter.list(), [], 'rejected imports store nothing');
  yurisSaves.setYurisSaveStore(null);
});

test('buriko adapter rejects calls meaningfully without an installation (regression)', async () => {
  const library = burikoSaveFilesMod.burikoSaveFiles(null, false);
  assert.equal(library.unavailable, 'Choose a BGI installation first.');
  assert.equal(library.accept, '.gdb,.cad,.sud');
  assert.equal(library.emptyLabel, 'No browser saves yet');
  await assert.rejects(library.list(), {
    name: 'Error',
    message: 'Choose a BGI installation first.',
  });
  await assert.rejects(library.read('game:/BGI.gdb'), {
    message: 'Choose a BGI installation first.',
  });
  await assert.rejects(library.import('BGI.gdb', new Uint8Array([1]), null), {
    message: 'Choose a BGI installation first.',
  });
  const runtime = burikoSaveFilesMod.burikoSaveFiles(null, true);
  assert.equal(runtime.unavailable, 'Choose a game installation to access its saves.');
  await assert.rejects(runtime.list(), {
    message: 'Choose a game installation to access its saves.',
  });
  const ready = burikoSaveFilesMod.burikoSaveFiles({namespace: ['games', 'x'], title: 'X'}, false);
  assert.equal(ready.unavailable, null, 'an installation makes the adapter available');
});

test('artemis adapter rejects calls meaningfully without a game (regression)', async () => {
  const adapter = artemisSaveFilesMod.artemisSaveFiles(null);
  assert.equal(adapter.unavailable, 'Open the game folder in the player to manage its saves.');
  assert.equal(adapter.accept, '.dat');
  const expected = {
    name: 'Error',
    message: 'Open the game folder in the player to manage its saves.',
  };
  await assert.rejects(adapter.list(), expected);
  await assert.rejects(adapter.read('save1.dat'), expected);
  await assert.rejects(adapter.import('save1.dat', new Uint8Array([1])), expected);
  const ready = artemisSaveFilesMod.artemisSaveFiles({title: 'T', namespace: ['artemis', 'rev']});
  assert.equal(ready.unavailable, null);
  assert.equal(ready.emptyLabel, 'No browser saves yet');
});

test('rscript adapter rejects calls meaningfully without a game (regression)', async () => {
  const adapter = rscriptSaveFilesMod.rscriptSaveFiles(null);
  assert.equal(adapter.unavailable, 'Open the game folder in the player to manage its saves.');
  assert.equal(adapter.accept, '.dat,.wcg');
  const expected = {
    name: 'Error',
    message: 'Open the game folder in the player to manage its saves.',
  };
  await assert.rejects(adapter.list(), expected);
  await assert.rejects(adapter.read('SYS.DAT'), expected);
  await assert.rejects(adapter.import('SYS.DAT', new Uint8Array([1])), expected);
  const ready = rscriptSaveFilesMod.rscriptSaveFiles({
    title: 'T',
    savePrefix: 'SYS',
    namespace: ['rscript', 'T'],
  });
  assert.equal(ready.unavailable, null);
});

// ------------------------------------------------------- component source contract
// SaveFiles.svelte cannot mount without a DOM, so its corruption handling is
// pinned at the source level alongside the behavioural adapter tests above.
test('SaveFiles component keeps its import/export corruption guards', () => {
  const source = fs.readFileSync(path.join(REPO, 'ui/player/SaveFiles.svelte'), 'utf8');
  assert.match(source, /64 \* 1024 \* 1024/, 'imports are capped at 64 MiB');
  assert.match(source, /Import exceeds 64 MiB\./);
  assert.match(source, /code === 'NOT_FOUND'/, 'missing files get a friendly message');
  assert.match(source, /This file has not been saved yet\./);
  assert.match(
    source,
    /runtime && \$playerRuntimeState\.running/,
    'imports lock while the game runs; export stays available',
  );
  const revisionGuards = source.match(/current !== revision/g) ?? [];
  assert.ok(revisionGuards.length >= 2, 'stale refreshes (success and failure) are dropped');
  assert.match(source, /setSaveBusy\(true\)/, 'runtime saves signal busy to the player');
  assert.match(source, /setSaveBusy\(false\)/);
});

test('save-files adapter interface and fixed-set Noah adapter keep their contract', () => {
  const iface = fs.readFileSync(path.join(REPO, 'ui/player/save-files.ts'), 'utf8');
  for (const token of ['SaveFileEntry', 'SaveFilesAdapter', 'list()', 'read(id', 'import(']) {
    assert.ok(iface.includes(token), `interface declares ${token}`);
  }
  const noah = fs.readFileSync(path.join(REPO, 'ui/players/chaos-head-noah/save-files.ts'), 'utf8');
  assert.match(noah, /emptyLabel:\s*null/, 'fixed save sets always list every file');
  assert.match(noah, /An import replaces the selected file/);
  assert.match(noah, /Select a save file\./, 'imports without a selection fail meaningfully');
});
