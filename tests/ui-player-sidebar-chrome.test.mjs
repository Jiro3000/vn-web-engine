// Pure-Node regression test for the shared player sidebar shell. A collapsed
// sidebar with its toggle hidden (as in full-stage captures or custom hosts)
// must not leave a zero-size bordered/background fixed box painting a dot at
// the top-right corner of the game stage. The visible collapsed chrome belongs
// on the toggle itself.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(REPO, 'ui/player/player.css'), 'utf8');

function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(match, `missing CSS rule for ${selector}`);
  return match[1];
}

test('collapsed sidebar shell paints no chrome when its toggle is hidden', () => {
  const collapsed = rule('#sidebar.collapsed');
  assert.match(collapsed, /\bborder\s*:\s*(?:0|none)\b/);
  assert.match(collapsed, /\bbackground\s*:\s*transparent\b/);
  assert.match(collapsed, /\bbox-shadow\s*:\s*none\b/);
  assert.match(collapsed, /\boverflow\s*:\s*visible\b/);

  const toggle = rule('#sidebar.collapsed #sidebar-toggle');
  assert.match(toggle, /\bborder\s*:\s*1px solid #39414c\b/);
  assert.match(toggle, /\bborder-radius\s*:\s*14px\b/);
  assert.match(toggle, /\bbackground\s*:\s*#141920f5\b/);
  assert.match(toggle, /\bbox-shadow\s*:\s*0 12px 44px #0006\b/);
});
