import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusConfiguration,
  siglusDialogChoiceInputStyle,
  siglusDialogChoiceStyle,
  siglusDialogSelect,
  siglusDialogSelectStyle,
} from '../dist/engines/siglus/configuration.js';

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.disabled = false;
    this.type = '';
    this.textContent = '';
    this.value = '';
    this.open = false;
    this.removed = false;
    this.options = [];
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  add(...nodes) {
    this.options.push(...nodes);
    this.children.push(...nodes);
  }
  remove() {
    this.removed = true;
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  addEventListener(name, fn) {
    const list = this.listeners.get(name) ?? [];
    list.push(fn);
    this.listeners.set(name, list);
  }
  showModal() {
    this.open = true;
  }
}

async function createScreenDialog(t) {
  const previousOption = globalThis.Option;
  globalThis.Option = class Option {
    constructor(text, value = text) {
      this.text = text;
      this.value = value;
    }
  };
  t.after(() => {
    if (previousOption === undefined) delete globalThis.Option;
    else globalThis.Option = previousOption;
  });
  const created = [];
  const document = {
    createElement(tag) {
      const element = new FakeElement(tag);
      created.push(element);
      return element;
    },
    defaultView: {devicePixelRatio: 1, screen: {width: 1920, height: 1080}},
  };
  const owner = {
    ownerDocument: document,
    children: [],
    append(element) {
      this.children.push(element);
    },
  };
  const configuration = new SiglusConfiguration(owner, undefined, new AbortController().signal);
  const settings = {
    fullscreen: true,
    windowScale: 1,
    fullscreenLayout: 'custom',
    scaleX: 1,
    scaleY: 1,
    offsetX: 0,
    offsetY: 0,
    syncScale: true,
  };
  const pending = configuration.screen(settings, {...settings}, () => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  const dialog = owner.children[0];
  assert.ok(dialog, 'screen settings dialog is appended before awaiting close');
  for (const listener of dialog.listeners.get('close') ?? []) listener();
  return {pending, dialog, created, configuration, document};
}

function controlFor(dialog, id) {
  const form = dialog.children.find((child) => child.tagName === 'FORM');
  return form.children.find((child) => child.dataset.siglusControl === String(id));
}

test('configuration-ui: screen dialog labels are single-line flex rows and disabled selects stay light', async (t) => {
  const {pending, dialog, created, document} = await createScreenDialog(t);
  await pending;
  assert.match(dialog.style.cssText, /color-scheme:light/);

  // Radio/checkbox labels never wrap mid-label: ウィンドウ and 100% were splitting
  // their final character onto a second line in the native-style template layout.
  for (const [id, title] of [
    [1167, 'ウィンドウ'],
    [1172, '100%'],
    [1173, '150%'],
    [1047, '縦横比を連動させる'],
  ]) {
    const label = controlFor(dialog, id);
    assert.ok(label, `label ${id} exists`);
    assert.equal(
      label.style.cssText,
      siglusDialogChoiceStyle,
      `label ${id} uses the shared flex/nowrap style`,
    );
    assert.match(label.style.cssText, /display:flex/);
    assert.match(label.style.cssText, /white-space:nowrap/);
    assert.equal(label.children[1], title);
    const input = label.children[0];
    assert.equal(input.tagName, 'INPUT');
    assert.equal(input.style.cssText, siglusDialogChoiceInputStyle);
    assert.match(input.style.cssText, /flex:none/);
    assert.match(input.style.cssText, /margin:0/);
  }

  // Disabled display/resolution selects use a readable light gray face with a
  // muted Win32 border and text instead of the browser's dark disabled bar.
  assert.equal(siglusDialogSelectStyle.includes('background-color:#f0f0f0'), true);
  for (const caption of ['1920 × 1080', '現在のディスプレイ']) {
    const select = siglusDialogSelect(document, caption);
    assert.equal(select.tagName, 'SELECT');
    assert.equal(select.disabled, true);
    assert.equal(select.style.cssText, siglusDialogSelectStyle);
    assert.match(select.style.cssText, /background-color:#f0f0f0/);
    assert.match(select.style.cssText, /color:#666/);
    assert.match(select.style.cssText, /border:1px solid #a0a0a0/);
    assert.match(select.style.cssText, /color-scheme:light/);
    assert.match(select.style.cssText, /opacity:1/);
    assert.equal(select.options.length, 1);
    assert.equal(select.options[0].text, caption);
  }
  // Deterministic template dialog reused the default screen resource without an engine.
  assert.equal(
    created.some((element) => element.tagName === 'DIALOG'),
    true,
  );
});
