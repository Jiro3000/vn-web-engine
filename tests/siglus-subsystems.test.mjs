import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {checkLedger, resolveDispatchImplemented} from '../tools/siglus-inventory/ledger.mjs';
import {
  clearSiglusKeyBank,
  clearSiglusMouseKeys,
  createSiglusMouseKeyState,
  evalSiglusConfirmCancelInput,
  evalSiglusDirectionInput,
  readSiglusMouseButtonState,
  readSiglusVirtualKeyState,
  recordSiglusKeyEvent,
  resolveSiglusJoypadControlMode,
  sampleSiglusKeyBank,
  sampleSiglusMouseKeys,
} from '../dist/engines/siglus/input-state.js';
import {
  decideSiglusButtonGroup,
  executeSiglusButtonGroupCommand,
  releaseExcallButtonGroups,
  resetSiglusButtonGroups,
} from '../dist/engines/siglus/button-groups.js';
import {
  addSiglusHistory,
  clearSiglusHistory,
  executeSiglusMsgbkCommand,
  siglusHistoryCapacity,
} from '../dist/engines/siglus/backlog-state.js';
import {
  isSyscomHideMwndAvailable,
  isSyscomLoadAvailable,
  isSyscomMsgBackAvailable,
  isSyscomReadSkipAvailable,
  isSyscomReturnSelAvailable,
  isSyscomSaveAvailable,
  readSyscomMenuFlags,
  resolveSiglusKoeModeDefault,
} from '../dist/engines/siglus/syscom-state.js';
import {
  copySiglusDrawObject,
  evalObjectIntEvent,
  orderedObjects,
  pruneExpiredSiglusObjectEvents,
  reanchorSiglusObjectEvents,
} from '../dist/engines/siglus/object-events.js';
import {
  evalSiglusCounterValue,
  freshSiglusWorld,
  isInSiglusWipeRange,
  resetSiglusWorld,
} from '../dist/engines/siglus/world-state.js';
import {
  createSiglusHangingIndentState,
  parseSiglusCompositeSpec,
  splitSiglusEmojiTokens,
  stepSiglusHangingIndent,
} from '../dist/engines/siglus/text-layout.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

function makeKeyBank() {
  return {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
  };
}

test('input-state: op 5 (on_down_up) requires down->up sequence and suppresses stray release after clear (0x6c0710/0x6c0770/0x6c0c38)', () => {
  // Mouse button 0: press -> hold across frame -> release fires BOTH op 4 and op 5, then clears next frame
  const keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 100);
  assert.equal(readSiglusMouseButtonState(keys[0], 1), 1, 'op 1 on_down');
  assert.equal(readSiglusMouseButtonState(keys[0], 6), 1, 'op 6 is_down');
  assert.equal(readSiglusMouseButtonState(keys[0], 5), 0, 'op 5 not yet released');

  sampleSiglusMouseKeys(keys, 120); // held across another frame: downUpPhase stays 1
  assert.equal(readSiglusMouseButtonState(keys[0], 1), 0);
  assert.equal(readSiglusMouseButtonState(keys[0], 6), 1);

  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 140);
  assert.equal(readSiglusMouseButtonState(keys[0], 4), 1, 'op 4 on_up fires on release');
  assert.equal(
    readSiglusMouseButtonState(keys[0], 5),
    1,
    'op 5 on_down_up fires on complete down->up',
  );

  sampleSiglusMouseKeys(keys, 160);
  assert.equal(readSiglusMouseButtonState(keys[0], 4), 0);
  assert.equal(readSiglusMouseButtonState(keys[0], 5), 0, 'op 5 clears on next sample');

  // Press -> clearMouseInput(false) while still held -> release: op 4 fires, op 5 MUST stay 0
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 200);
  clearSiglusMouseKeys(keys, false);
  assert.equal(readSiglusMouseButtonState(keys[0], 6), 1, 'clear(false) keeps physical down');
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 220);
  assert.equal(readSiglusMouseButtonState(keys[0], 4), 1, 'op 4 still reports release');
  assert.equal(
    readSiglusMouseButtonState(keys[0], 5),
    0,
    'op 5 suppressed because down_up_phase was cleared',
  );

  // Keyboard bank: identical 3-state down_up_phase behavior
  const bank = makeKeyBank();
  recordSiglusKeyEvent(bank, {type: 'keydown', keyCode: 13, target: null});
  sampleSiglusKeyBank(bank, 100);
  assert.equal(readSiglusVirtualKeyState(bank, 13, 1), 1);
  sampleSiglusKeyBank(bank, 120); // still held
  recordSiglusKeyEvent(bank, {type: 'keyup', keyCode: 13, target: null});
  sampleSiglusKeyBank(bank, 140);
  assert.equal(readSiglusVirtualKeyState(bank, 13, 4), 1);
  assert.equal(readSiglusVirtualKeyState(bank, 13, 5), 1, 'key op 5 fires after down->up');
  sampleSiglusKeyBank(bank, 160);
  assert.equal(readSiglusVirtualKeyState(bank, 13, 5), 0, 'key op 5 clears next frame');

  // Held key across clearKeyInput(false) -> keyup: op 4 = 1, op 5 = 0
  recordSiglusKeyEvent(bank, {type: 'keydown', keyCode: 88, target: null});
  sampleSiglusKeyBank(bank, 200);
  clearSiglusKeyBank(bank, false);
  recordSiglusKeyEvent(bank, {type: 'keyup', keyCode: 88, target: null});
  sampleSiglusKeyBank(bank, 220);
  assert.equal(readSiglusVirtualKeyState(bank, 88, 4), 1);
  assert.equal(
    readSiglusVirtualKeyState(bank, 88, 5),
    0,
    'key op 5 suppressed after clearKeyInput',
  );
});

test('input-state: aggregate input respects script+0x38e+vk key-disable mask (0x645368) and op 7 conjunction (0x530330)', () => {
  const disabled = new Set([13, 38]); // VK_RETURN and VK_UP disabled by script.set_key_disable
  const pressedKeys = new Set([13, 38]);
  let mouseDown = false;
  const reader = {
    mouseState: (_b, op) => (op === 6 ? Number(mouseDown) : op === 7 ? Number(!mouseDown) : 0),
    consumeMouseHold: () => 0,
    virtualKeyState: (vk, op) =>
      op === 1 || op === 6
        ? Number(pressedKeys.has(vk))
        : op === 7
          ? Number(!pressedKeys.has(vk))
          : 0,
    consumeKeyHold: (vk) => Number(pressedKeys.has(vk)),
    isKeyDisabled: (vk) => disabled.has(vk),
    joypadState: (_code, op) => (op === 7 ? 1 : 0),
    joypadConsumeHold: () => 0,
    joypadDirectionState: () => 0,
    joypadDirectionConsume: () => 0,
  };

  // Story mode (checkKeyDisable=true): disabled VK_RETURN / VK_UP are ignored by aggregate input
  assert.equal(
    evalSiglusConfirmCancelInput(reader, 0, 1, true),
    0,
    'disabled Return skipped for decide.on_down',
  );
  assert.equal(
    evalSiglusDirectionInput(reader, 0, 1, true),
    0,
    'disabled Up skipped for input.up.on_down',
  );
  assert.equal(
    evalSiglusDirectionInput(reader, 0, 16, true),
    0,
    'disabled Up skipped for input.up hold',
  );
  // EXCALL / history mode (checkKeyDisable=false): key-disable mask bypassed
  assert.equal(
    evalSiglusConfirmCancelInput(reader, 0, 1, false),
    1,
    'Return active when checkKeyDisable=false',
  );
  assert.equal(
    evalSiglusDirectionInput(reader, 0, 1, false),
    1,
    'Up active when checkKeyDisable=false',
  );

  // Conjunction on op 7 (is_up): holding LMB makes decide.is_up() = 0 even while X and pad A are up
  mouseDown = true;
  assert.equal(
    evalSiglusConfirmCancelInput(reader, 0, 7, true),
    0,
    'op 7 conjunction returns 0 when LMB held',
  );
  mouseDown = false;
  assert.equal(
    evalSiglusConfirmCancelInput(reader, 0, 7, true),
    1,
    'op 7 conjunction returns 1 when all enabled sources up',
  );

  // Joypad control mode 0 -> 1 rewrite (0x62f450/0x62f4b0 cmovel)
  const cfg = new Map([
    ['JOYPAD.DPAD_CONTROL_MODE', '0'],
    ['JOYPAD.MSGBK_DPAD_CONTROL_MODE', '2'],
  ]);
  assert.equal(resolveSiglusJoypadControlMode(cfg, 'DPAD_CONTROL_MODE', false, false), 1);
  assert.equal(resolveSiglusJoypadControlMode(cfg, 'DPAD_CONTROL_MODE', true, false), 2);
  assert.equal(resolveSiglusJoypadControlMode(cfg, 'DPAD_CONTROL_MODE', true, true), 1);
});

test('button-groups: sticky hit/push, decide/cancel, and partition-isolated reset/EXCALL release (0x5d1860/0x5d1970/0x566ce0)', () => {
  const state = {
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map([
      [100_002, true],
      [2, true],
    ]),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map([
      ['38.6.-1.1.8', 10],
      ['65.1.6.-1.1.8', 20],
    ]),
  };
  let liveHit = 5;
  const readLive = (_g, pressed) => (pressed ? -1 : liveHit);

  executeSiglusButtonGroupCommand(state, 1, 10, [7], '38.6.-1.1', readLive);
  assert.equal(state.activeGroups.has(1), true);
  assert.equal(state.groupCancelSe.get(1), 7);
  // Read sticky hit while pointer is over button 5, then move pointer away (-1)
  assert.equal(executeSiglusButtonGroupCommand(state, 1, 6, [], undefined, readLive).value, 5);
  liveHit = -1;
  assert.equal(
    executeSiglusButtonGroupCommand(state, 1, 6, [], undefined, readLive).value,
    5,
    'sticky hit retained',
  );

  // Cancel copies sticky hit (5) into result_button_action (+0x13c) and sets result=-1, decided=-1
  assert.equal(decideSiglusButtonGroup(state, 1, -1, true, liveHit), true);
  assert.equal(state.decisions.get(1), -1);
  assert.equal(state.lastGroupResults.get(1), -1);
  assert.equal(state.lastGroupActions.get(1), 5);
  assert.equal(state.groupHitNos.has(1), false, 'sticky hit cleared on cancel');

  // Populate non-active sticky state on EXCALL group 100_005; resetSiglusButtonGroups(true) clears EXCALL only
  state.groupHitNos.set(100_005, 9);
  state.groupHitNos.set(3, 4);
  assert.equal(resetSiglusButtonGroups(state, true, readLive), true);
  assert.equal(state.groupHitNos.has(100_005), false, 'non-active EXCALL sticky hit cleared');
  assert.equal(state.groupHitNos.get(3), 4, 'main-stage group untouched by EXCALL reset');

  releaseExcallButtonGroups(state);
  assert.equal(state.backButtonGroups.has(100_002), false);
  assert.equal(state.backButtonGroups.get(2), true);
  assert.equal(state.groupProps.has('65.1.6.-1.1.8'), false);
  assert.equal(state.groupProps.get('38.6.-1.1.8'), 10);
});

test('backlog-state: capacity bounds, msgbk ops 1..6, and msgbackCurrentPoint clear (0x5e3ca0/0x680d40/0x555b20)', () => {
  assert.equal(siglusHistoryCapacity(new Map([['MSGBK.HISTORY_CNT', '512']])), 512);
  assert.equal(siglusHistoryCapacity(new Map([['MSGBK.HISTORY_CNT', '2000']])), 256);
  assert.equal(siglusHistoryCapacity(new Map([['MSGBK.HISTORY_CNT', '-5']])), 256);

  const pt = {id: 'cp-1'};
  const state = {
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: pt,
  };
  // Name + voice only, then go_next_msg (op 2) must NOT advance slot (0x680d62/0x680d68)
  executeSiglusMsgbkCommand(state, 5, ['Rikka'], [], ['s01'], 4);
  executeSiglusMsgbkCommand(state, 4, [100, 2], [], ['s01'], 4);
  executeSiglusMsgbkCommand(state, 2, [], [], ['s01'], 4);
  assert.equal(state.historyNext, false, 'go_next_msg ignores name/voice-only slot');
  executeSiglusMsgbkCommand(state, 3, ['Hello'], [], ['s01'], 4);
  assert.equal(state.backlog.length, 1);
  assert.equal(state.backlog[0].name, 'Rikka');
  assert.equal(state.backlog[0].text[0].text, 'Hello');

  // Now slot has text -> go_next_msg sets historyNext=true; insert_msg opens a new slot
  executeSiglusMsgbkCommand(state, 2, [], [], ['s01'], 4);
  assert.equal(state.historyNext, true);
  executeSiglusMsgbkCommand(state, 1, ['Next'], [], ['s01'], 4);
  assert.equal(state.backlog.length, 2);

  // Merge when insertNl=false and same speaker
  addSiglusHistory(state, {name: '', text: [{text: ' more'}], voices: []}, false, 4);
  assert.equal(state.backlog.length, 2);
  assert.equal(state.backlog[1].text.length, 2);

  // clear (op 6) clears backlog and msgbackCurrentPoint
  clearSiglusHistory(state);
  assert.equal(state.backlog.length, 0);
  assert.equal(state.msgbackCurrentPoint, undefined);
});

test('syscom-state: CONFIG.KOE_MODE default & syscom 149 reset (0x56c7fd/0x56c823) + menu availability gates', async () => {
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '2']])), 2);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '99']])), 0);
  assert.equal(resolveSiglusKoeModeDefault(new Map()), 0);

  // Verify player syscom 149 resets voiceMode to CONFIG.KOE_MODE (not hardcoded 0)
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map([['CONFIG.KOE_MODE', '2']])},
    saves: new Map(),
    quickSaves: new Map(),
    innerSaves: new Map(),
    endSaves: new Map(),
    voiceMode: 1,
    persistOptions: () => {},
    stagePath: (p) => p,
  });
  await SiglusPlayer.prototype.command.call(player, {path: [63, 149], args: [], named: []});
  assert.equal(player.voiceMode, 2, 'syscom 149 restores CONFIG.KOE_MODE=2');
  await SiglusPlayer.prototype.command.call(player, {path: [63, 148], args: [9], named: []});
  assert.equal(player.voiceMode, 0, 'syscom 148 clamps invalid mode to 0');

  const menus = {};
  const cfg = new Map([
    ['SYSCOMMENU.MSG_BACK', '1,1'],
    ['SYSCOMMENU.SAVE', '1,0'],
    ['SYSCOMMENU.LOAD', '0,1'],
  ]);
  assert.equal(
    isSyscomMsgBackAvailable(readSyscomMenuFlags(menus, cfg, 'MSG_BACK'), false, 1),
    true,
  );
  assert.equal(
    isSyscomMsgBackAvailable(readSyscomMenuFlags(menus, cfg, 'MSG_BACK'), true, 1),
    false,
  );
  assert.equal(isSyscomSaveAvailable(readSyscomMenuFlags(menus, cfg, 'SAVE'), true), false);
  assert.equal(isSyscomLoadAvailable(readSyscomMenuFlags(menus, cfg, 'LOAD')), false);
  assert.equal(isSyscomHideMwndAvailable([true, true], true), false);
  assert.equal(isSyscomReturnSelAvailable([true, true], 0), false);
  assert.equal(isSyscomReadSkipAvailable([true, true], false, false, true), true);
});

test('world-state: evalSiglusCounterValue matches raw x86 0x5c91e0 (ascending/descending clamp + loop idiv) and wipe range', () => {
  // duration <= 0 returns `to`
  assert.equal(evalSiglusCounterValue({start: 0, from: 10, range: {to: 50, duration: 0}}, 5), 50);
  // from === to returns `to`
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 25, range: {to: 25, duration: 100}}, 50),
    25,
  );
  // Non-loop ascending: clamps both negative elapsed -> from AND >duration -> to (0x5c9269..0x5c927c)
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 10, range: {to: 110, duration: 100}}, -50),
    10,
  );
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 10, range: {to: 110, duration: 100}}, 200),
    110,
  );
  // Non-loop descending (from > to): clamps negative elapsed -> from AND >duration -> to (0x5c9255..0x5c9268)
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 100, range: {to: 0, duration: 100}}, -50),
    100,
  );
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 100, range: {to: 0, duration: 100}}, 200),
    0,
  );
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 100, range: {to: 0, duration: 100}}, 25),
    75,
  );
  // Loop mode: q = trunc((e * diff) / duration); from + (q % diff) (0x5c9249)
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 0, range: {to: 3, duration: 10, loop: true}}, 1096.7),
    1,
  );
  assert.equal(
    evalSiglusCounterValue({start: 0, from: 0, range: {to: 10, duration: 10, loop: true}}, -1),
    -1,
  );

  // Wipe lexicographical (order, layer) range (0x616060)
  const range = {startOrder: 10, startLayer: 5, endOrder: 20, endLayer: 2};
  assert.equal(isInSiglusWipeRange(10, 4, range), false);
  assert.equal(isInSiglusWipeRange(10, 5, range), true);
  assert.equal(isInSiglusWipeRange(15, 99, range), true);
  assert.equal(isInSiglusWipeRange(20, 2, range), true);
  assert.equal(isInSiglusWipeRange(20, 3, range), false);

  const world = freshSiglusWorld();
  world.values[0] = 42;
  world.flags[1] = true;
  resetSiglusWorld(world);
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0]);
  assert.deepEqual(world.flags, [false, false, false, false]);
});

test('object-events: evalObjectIntEvent int32 cur_time truncation (0x5d3d53), anchor/prune lifecycle, and copy', () => {
  const ev = {
    mode: 0,
    from: 10,
    target: 110,
    duration: 100,
    delay: 0,
    easing: 0,
    started: 1000,
    endAt: 1100,
  };
  // Sub-1ms fractional elapsed truncates to int32 0 -> returns `from` (0x5d3d53/0x5d3d7e)
  assert.equal(evalObjectIntEvent(ev, 1000.9), 10);
  assert.equal(evalObjectIntEvent(ev, 1050.9), 60);
  assert.equal(evalObjectIntEvent(ev, 1100), undefined);

  const anchors = {};
  const obj = {
    name: 'spr',
    frames: [],
    x: 0,
    y: 0,
    pattern: 0,
    visible: true,
    opacity: [255, 100, 0, 0, 0],
    opacityStarted: 500,
    intEvents: new Map([['x', {...ev, anchored: false}]]),
  };
  reanchorSiglusObjectEvents(anchors, obj, 2000);
  assert.equal(obj.opacityStarted, 2000);
  assert.equal(obj.intEvents.get('x').anchored, true);
  const cloned = copySiglusDrawObject(anchors, obj);
  assert.notEqual(cloned.opacity, obj.opacity);
  assert.equal(
    anchors.anchoredOpacities.has(cloned.opacity),
    true,
    'cloned opacity preserves anchor',
  );
  pruneExpiredSiglusObjectEvents(anchors, cloned, 2200);
  assert.equal(cloned.opacity, undefined, 'expired anchored opacity pruned');
  assert.equal(cloned.intEvents.has('x'), false, 'expired anchored intEvent pruned');

  const sorted = orderedObjects(
    new Map([
      [1, {name: 'a', frames: [], x: 0, y: 0, z: 10, pattern: 0, visible: true}],
      [2, {name: 'b', frames: [], x: 0, y: 0, z: 50, pattern: 0, visible: true}],
    ]),
    true,
    1,
  );
  assert.deepEqual(
    sorted.map((o) => o.name),
    ['b', 'a'],
  );
});

test('text-layout: hanging quote indent per-char pen advance (0x5ee9aa..0x5eeadf), emoji tokens, and composite specs', () => {
  const indent = createSiglusHangingIndentState();
  // Opening 「 inside a multi-char run advances indentPos only by 「 width (e.g. 40), not whole run
  stepSiglusHangingIndent(indent, 0x300c, 40);
  stepSiglusHangingIndent(indent, 0x6f22, 80); // 漢
  stepSiglusHangingIndent(indent, 0x5b57, 120); // 字
  assert.equal(indent.indentPos, 40);
  assert.equal(indent.indentCnt, 1);
  // Nested 「 increments depth; first 」 decrements to 1; second 」 clears indent
  stepSiglusHangingIndent(indent, 0x300c, 160);
  assert.equal(indent.indentCnt, 2);
  stepSiglusHangingIndent(indent, 0x300d, 200);
  assert.equal(indent.indentCnt, 1);
  assert.equal(indent.indentPos, 40);
  stepSiglusHangingIndent(indent, 0x300d, 240);
  assert.equal(indent.indentCnt, 0);
  assert.equal(indent.indentPos, 0);

  const tokens = splitSiglusEmojiTokens('前＃Ａ１２後');
  assert.deepEqual(tokens, [
    {text: '前'},
    {text: '＃Ａ１２', emoji: {index: 12, flag: 1}},
    {text: '後'},
  ]);

  const parsed = parseSiglusCompositeSpec('(800, 600) | base(0, 0) | face(10, 20, 3, blend=2)');
  assert.deepEqual(parsed.explicitDim, {width: 800, height: 600});
  assert.equal(parsed.layers.length, 2);
  assert.equal(parsed.layers[1].blend, '2');
});

test('consolidation: contract-audit and inventory ledger inspect every extracted Siglus module with zero blind spots', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const modules = fs
    .readdirSync(path.join(repoRoot, 'src/engines/siglus'))
    .filter((n) => n.endsWith('.ts'))
    .sort();
  assert.ok(modules.length >= 46, `expected all extracted modules on disk, got ${modules.length}`);

  // Contract audit: every module on disk is loaded into its sources map
  // (the audit also throws at runtime if a module is dropped from it).
  const auditText = fs.readFileSync(path.join(repoRoot, 'tools/siglus-contract-audit.mjs'), 'utf8');
  for (const m of modules) {
    assert.ok(auditText.includes(`'${m}'`), `siglus-contract-audit.mjs must load ${m}`);
  }
  const auditRun = spawnSync(
    process.execPath,
    [path.join(repoRoot, 'tools/siglus-contract-audit.mjs'), '--skip-corpus', '--strict'],
    {cwd: repoRoot, encoding: 'utf8', timeout: 60_000},
  );
  assert.equal(
    auditRun.status,
    0,
    `contract-audit --skip-corpus --strict failed:\n${auditRun.stdout}${auditRun.stderr}`,
  );
  assert.match(auditRun.stdout, /Total contract issues: 0/);

  // Ledger: every module is referenced (dispatch/tsLink/pin-only note) and
  // the dynamic workspace scan pins all of them on rebuild.
  const ledgerText = fs.readFileSync(
    path.join(repoRoot, 'tools/siglus-inventory/ledger.mjs'),
    'utf8',
  );
  for (const m of modules) {
    assert.ok(ledgerText.includes(m), `ledger.mjs must inspect ${m}`);
  }
  assert.ok(
    ledgerText.includes('collectDir(SIGLUS_ENGINE_DIR'),
    'ledger pin scan must cover the engine dir',
  );

  // Ledger dispatch resolver credits the extracted owners (not player.ts)
  // for handlers moved in slices 01-20, and still reports the genuine
  // platform boundaries as unimplemented.
  const sourceText = Object.fromEntries(
    modules.map((m) => [
      `src/engines/siglus/${m}`,
      fs.readFileSync(path.join(repoRoot, 'src/engines/siglus', m), 'utf8'),
    ]),
  );
  const expectHandler = (kind, p, handlerFragment) => {
    const res = resolveDispatchImplemented(kind, p, sourceText);
    assert.equal(res.implemented, true, `${kind} ${p} must resolve implemented`);
    assert.ok(
      res.handler.includes(handlerFragment),
      `${kind} ${p} handler ${res.handler} must credit ${handlerFragment}`,
    );
  };
  expectHandler('command', '63.143', 'audio-dispatch.ts#executeSiglusChrkoeCommand');
  expectHandler('command', '63.186', 'audio-dispatch.ts#executeSiglusChrkoeCommand');
  expectHandler('property', '65.7.-1.*', 'object-properties.ts#siglusProperty');
  expectHandler(
    'property',
    '65.-1.*.1.6.-1.*.8',
    'button-groups.ts#executeSiglusButtonGroupCommand',
  );
  expectHandler('command', '145.3', 'backlog-state.ts#executeSiglusMsgbkCommand');
  expectHandler('command', '42.0', 'audio-dispatch.ts#executeSiglusBgmCommand');
  expectHandler('command', '70.25.-1.*.0', 'display-quake.ts#siglusStartQuake');
  expectHandler('command', '53.-1.*.1', 'frame-actions.ts#siglusFrameActionKey');
  expectHandler('command', '86.0.1', 'input-state.ts#evalSiglusConfirmCancelInput');
  expectHandler('command', '62', 'command-router.ts#siglusDispatchCommand');
  expectHandler('command', '108', 'namae-cgtable.ts#resolveSiglusNamae');
  expectHandler('command', '54', 'system-commands.ts#siglusTimewaitCommand');
  expectHandler('command', '55', 'system-commands.ts#siglusTimewaitCommand');
  expectHandler('command', '79.2', 'frame-actions.ts#siglusFrameActionKey');
  expectHandler('command', '7', 'wipe-pipeline.ts#siglusWipeDuration');
  assert.equal(resolveDispatchImplemented('command', '46.10', sourceText).implemented, false);
  assert.equal(resolveDispatchImplemented('command', '92.11', sourceText).implemented, false);

  // Ledger check flags any on-disk module missing from sourcePins instead
  // of silently skipping its staleness invalidation.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siglus-ledger-pins-'));
  try {
    const tmpPath = path.join(tmpDir, 'ledger.json');
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({schema: 'siglus-verification-ledger/v1', sourcePins: {}, entries: []}),
    );
    const res = checkLedger(tmpPath);
    assert.equal(res.valid, false);
    assert.ok(
      res.errors.some(
        (e) =>
          e.includes('Unpinned Siglus source file') && e.includes('src/engines/siglus/capture.ts'),
      ),
      'checkLedger must flag unpinned extracted modules',
    );
    assert.ok(
      res.errors.some(
        (e) =>
          e.includes('Unpinned Siglus source file') &&
          e.includes('src/engines/siglus/wipe-pipeline.ts'),
      ),
      'checkLedger must flag unpinned extracted modules',
    );
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
