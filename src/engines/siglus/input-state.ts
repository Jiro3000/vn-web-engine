import type {measureSiglusFlick} from './flick.js';
import {siglusRawNow} from './clock.js';
import {
  consumeSiglusHold,
  newSiglusHoldEntry,
  peekSiglusHold,
  updateSiglusHold,
  type SiglusHoldEntry,
} from './joypad.js';

/** Native 1.1.141.3 0x6c0710/0x6c0770/0x6c0c38 down_up_phase (+0x0c): 0=idle, 1=down seen, 2=down-then-up completed. */
export type SiglusDownUpPhase = 0 | 1 | 2;

export type SiglusFlickMeasurement = ReturnType<typeof measureSiglusFlick>;

export interface SiglusMouseKeyState {
  down: boolean;
  edge?: boolean;
  downUpPhase?: SiglusDownUpPhase;
  // A measured release travels with its edge, even across multiple queued clicks.
  pending: (boolean | SiglusFlickMeasurement)[];
  flickActive?: boolean;
  flick?: SiglusFlickMeasurement;
  hold: SiglusHoldEntry;
}

export interface SiglusKeyBankState {
  vkDown: Set<number>;
  vkPressed: Set<number>;
  vkReleased: Set<number>;
  vkSampledPressed: Set<number>;
  vkSampledReleased: Set<number>;
  vkDownUpPhase?: Map<number, SiglusDownUpPhase>;
  vkSampledDownUp?: Set<number>;
  vkHolds?: Map<number, SiglusHoldEntry>;
  disabledShortcutKeys?: Set<number>;
}

/** Native 1.1.141.3 0xa87540/0xa87550 confirm/cancel keyboard VK tables (0x645df4/0x645ebf). */
export const SIGLUS_CONFIRM_KEYS: readonly number[] = [13, 88]; // VK_RETURN, 'X'
export const SIGLUS_CANCEL_KEYS: readonly number[] = [27, 90]; // VK_ESCAPE, 'Z'
/** Native 1.1.141.3 0x645bc7..0x645d68 directional keyboard VK codes: up, down, left, right. */
export const SIGLUS_DIRECTION_KEYS: readonly number[] = [38, 40, 37, 39];

export function createSiglusMouseKeyState(): SiglusMouseKeyState {
  return {down: false, downUpPhase: 0, pending: [], hold: newSiglusHoldEntry()};
}

/**
 * Native 1.1.141.3 0x6c0a10 (mouse.clear): clears mouse button edges, down_up_phase (+0x0c),
 * and zeroes the button hold accum/state/downFlag/timestamp fields.
 */
export function clearSiglusMouseKeys(keys: readonly SiglusMouseKeyState[], reset = false): void {
  for (const key of keys) {
    key.edge = undefined;
    key.downUpPhase = 0;
    key.pending.length = 0;
    // 0x6c0a10 leaves +0x30 and the doubles at +0x38/+0x40/+0x48
    // untouched. A browser deactivation additionally drops this history.
    if (reset) {
      key.flickActive = false;
      key.flick = undefined;
    }
    const hold = key.hold;
    hold.accum = 0;
    hold.state = 0;
    hold.downFlag = 0;
    hold.lastRotate = 0;
    if (reset) key.down = false;
  }
}

/**
 * Native 1.1.141.3 0x6c0ba0 (keylist.clear): clears all 256 keyboard pending & sampled edges,
 * down_up_phase (+0x0c), and zeroes every entry's hold fields (Pillar2 #119).
 */
export function clearSiglusKeyBank(bank: SiglusKeyBankState, reset = false): void {
  bank.vkPressed.clear();
  bank.vkReleased.clear();
  bank.vkSampledPressed.clear();
  bank.vkSampledReleased.clear();
  bank.vkDownUpPhase?.clear();
  bank.vkSampledDownUp?.clear();
  if (bank.vkHolds) {
    for (const hold of bank.vkHolds.values()) {
      hold.accum = 0;
      hold.state = 0;
      hold.downFlag = 0;
      hold.lastRotate = 0;
    }
  }
  if (reset) bank.vkDown.clear();
}

/**
 * Native 1.1.141.3 0x6c0710 (key down) / 0x6c0770 (key up): records keyboard transitions
 * independently of the 0x552e20 mouse buttons, including the 3-state down_up_phase (+0x0c).
 */
export function recordSiglusKeyEvent(bank: SiglusKeyBankState, event: KeyboardEvent): number {
  const editing =
    (typeof HTMLInputElement !== 'undefined' && event.target instanceof HTMLInputElement) ||
    (typeof HTMLTextAreaElement !== 'undefined' && event.target instanceof HTMLTextAreaElement);
  if (editing) return -1;
  const vk = event.keyCode || 0;
  if (vk > 0 && vk < 256) {
    const phases = (bank.vkDownUpPhase ??= new Map());
    if (event.type === 'keydown') {
      // Native key-down handler 0x6c0cd0 tests lParam bit 0x40000000 (previous
      // state / autorepeat) at 0x6c0cd9 and exits before the 0x6c0710 leaf.
      if (!event.repeat) {
        if (!bank.vkDown.has(vk)) bank.vkPressed.add(vk);
        // 0x6c0710 sets down_up_phase 0->1 whenever it is 0, even when the
        // entry was already marked down (keylist.clear kept +0x00 down).
        if ((phases.get(vk) ?? 0) === 0) phases.set(vk, 1);
        bank.vkDown.add(vk);
      }
    } else {
      bank.vkDown.delete(vk);
      bank.vkReleased.add(vk);
      if (phases.get(vk) === 1) phases.set(vk, 2);
    }
  }
  return vk;
}

/**
 * Native 1.1.141.3 0x6c0b60 (mouse.next): advances mouse button edges, 3-state down_up_phase
 * (0x6c0710/0x6c0770/0x6c0c38), and hold accumulators.
 */
export function sampleSiglusMouseKeys(
  keys: readonly SiglusMouseKeyState[],
  now = siglusRawNow(),
): void {
  for (const key of keys) {
    // 0x6c0c38: completed on_down_up (phase=2) clears on the next frame; phase=1 persists while held.
    if (key.downUpPhase === 2) key.downUpPhase = 0;
    const event = key.pending.shift();
    const next = typeof event === 'object' ? false : event;
    // 0x6c069c expires only the flag. 0x6c07a5 skips measurement
    // entirely if fewer than two positions have rotated.
    key.flickActive = typeof event === 'object' && event.millimetresPerSecond >= 180;
    if (typeof event === 'object') key.flick = event;
    // 0x6c0770 sets the on_up flag (+0x08) on every up leaf, even a stray
    // release with no preceding down; 0x6c0710 sets on_down only on a change.
    key.edge =
      next === undefined ? undefined : next !== key.down || next === false ? next : undefined;
    if (next !== undefined) {
      // 0x6c0710 sets down_up_phase 0->1 whenever it is 0, regardless of the
      // previous down flag (a re-press after mouse.clear kept +0x00 down).
      if (next) {
        if ((key.downUpPhase ?? 0) === 0) key.downUpPhase = 1;
      } else if (!next) {
        // 0x6c0770 sets phase 1->2 on every up leaf; it does not inspect +0x00.
        if (key.downUpPhase === 1) key.downUpPhase = 2;
      }
      key.down = next;
    }
    updateSiglusHold((key.hold ??= newSiglusHoldEntry()), key.down, now);
  }
}

/**
 * Native 1.1.141.3 0x6c0c00 + 0x6c0f70 (keylist.next): clears previous frame's sampled edges,
 * promotes pending press/release/down_up edges into the current frame, and sweeps all 256 hold entries.
 */
export function sampleSiglusKeyBank(bank: SiglusKeyBankState, now = siglusRawNow()): void {
  bank.vkSampledPressed.clear();
  for (const vk of bank.vkPressed) bank.vkSampledPressed.add(vk);
  bank.vkPressed.clear();
  bank.vkSampledReleased.clear();
  for (const vk of bank.vkReleased) bank.vkSampledReleased.add(vk);
  bank.vkReleased.clear();
  if (bank.vkDownUpPhase || bank.vkSampledDownUp) {
    const sampledDownUp = (bank.vkSampledDownUp ??= new Set());
    sampledDownUp.clear();
    if (bank.vkDownUpPhase) {
      for (const [vk, phase] of [...bank.vkDownUpPhase.entries()]) {
        if (phase === 2) {
          sampledDownUp.add(vk);
          bank.vkDownUpPhase.delete(vk);
        }
      }
    }
  }
  const holds = (bank.vkHolds ??= new Map());
  // Native 0x6c0c00 sweeps all 256 entries every sample (mov $0x100 at 0x6c0c14) so every entry's
  // rotate timestamp is current before its key is ever pressed (Pillar2 #33).
  for (let vk = 0; vk < 256; vk++) {
    let entry = holds.get(vk);
    if (!entry) holds.set(vk, (entry = newSiglusHoldEntry()));
    updateSiglusHold(entry, bank.vkDown.has(vk), now);
  }
}

/** Native 1.1.141.3 0x553230 (key[vk]): reads current-frame sampled keyboard state non-destructively. */
export function readSiglusVirtualKeyState(
  bank: SiglusKeyBankState,
  vk: number,
  command: number,
): number {
  switch (command) {
    // Unified receiver 0x5533a5 reads the entry angle double at +0x38 for
    // every bank; key entries only ever store atan2(0,0)=0 (their position
    // fields are never set), so op 0 is (180-0)*10 = 1800 like the joypad.
    case 0:
      return 1800;
    case 1: // on_down ([edx+0x04] == 1)
      return Number(bank.vkSampledPressed.has(vk));
    case 4: // on_up ([edx+0x08] == 1)
      return Number(bank.vkSampledReleased.has(vk));
    case 5: // on_down_up ([edx+0x0c] == 2)
      return Number(
        bank.vkSampledDownUp !== undefined
          ? bank.vkSampledDownUp.has(vk)
          : bank.vkSampledReleased.has(vk),
      );
    case 6: // is_down ([edx+0x00] == 1)
      return Number(bank.vkDown.has(vk));
    case 7: // is_up ([edx+0x00] == 0)
      return Number(!bank.vkDown.has(vk));
    case 16: // hold peek (0x6c0910)
      return peekSiglusHold(bank.vkHolds?.get(vk));
    default:
      return 0;
  }
}

/** Native 1.1.141.3 0x552e20/0x553230: mouse button state (0=left, 1=right), independent of keys. */
export function readSiglusMouseButtonState(
  key: SiglusMouseKeyState,
  command: number,
): number | undefined {
  switch (command) {
    // 0x553389–0x5533fb exposes the sampled release without consuming it.
    case 0:
      return Math.trunc((180 - ((key.flick?.angle ?? 0) / Math.fround(Math.PI)) * 180) * 10);
    case 10:
      return Number(key.flickActive ?? false);
    case 14:
    case 15: {
      // cvttsd2si (0x6c08f4/0x6c08e1) returns INT32_MIN for overflow and NaN.
      const value = Math.trunc(
        (command === 14 ? key.flick?.pixelsPerSecond : key.flick?.millimetresPerSecond) ?? 0,
      );
      return value >= -2147483648 && value <= 2147483647 ? value : -2147483648;
    }
    case 1: // on_down ([edx+0x04] == 1)
      return Number(key.edge === true);
    case 4: // on_up ([edx+0x08] == 1)
      return Number(key.edge === false);
    case 5: // on_down_up ([edx+0x0c] == 2)
      return Number(key.downUpPhase !== undefined ? key.downUpPhase === 2 : key.edge === false);
    case 6: // is_down ([edx+0x00] == 1)
      return Number(key.down);
    case 7: // is_up ([edx+0x00] == 0)
      return Number(!key.down);
    case 16: // hold peek (0x6c0910)
      return peekSiglusHold(key.hold);
  }
}

export function consumeSiglusMouseHold(key: SiglusMouseKeyState | undefined): number {
  return consumeSiglusHold(key?.hold);
}

export function consumeSiglusKeyHold(bank: SiglusKeyBankState, vk: number): number {
  return consumeSiglusHold(bank.vkHolds?.get(vk));
}

/**
 * Native 1.1.141.3 0x62f450/0x62f4b0 tails (0x62f499..0x62f4a0 / 0x62f4f9..0x62f500):
 * resolves JOYPAD.<key> / JOYPAD.MSGBK_<key> with explicit 0 rewritten to 1 (cmovel).
 */
export function resolveSiglusJoypadControlMode(
  config: ReadonlyMap<string, string>,
  key: 'DPAD_CONTROL_MODE' | 'LEFT_STICK_CONTROL_MODE',
  historyOpen: boolean,
  systemCallActive: boolean,
): number {
  const normal = Number(config.get(`JOYPAD.${key}`) ?? 1);
  const history = Number(config.get(`JOYPAD.MSGBK_${key}`) ?? -1);
  const resolved = historyOpen && !systemCallActive && history !== -1 ? history : normal;
  return resolved === 0 ? 1 : resolved;
}

export interface SiglusAggregateInputReader {
  mouseState(button: number, operation: number): number | undefined;
  consumeMouseHold(button: number): number;
  virtualKeyState(vk: number, operation: number): number;
  consumeKeyHold(vk: number): number;
  isKeyDisabled?(vk: number): boolean;
  joypadState(code: number, operation: number): number | undefined;
  joypadConsumeHold(code: number): number;
  joypadDirectionState(direction: number, operation: number): number;
  joypadDirectionConsume(direction: number): number;
}

/**
 * Native 1.1.141.3 0x552c40 -> 0x553230(0x400/0x401) -> 0x645a20 -> 0x645280:
 * confirm = {VK_LBUTTON, VK_RETURN, 'X', pad A}, cancel = {VK_RBUTTON, VK_ESCAPE, 'Z', pad B}.
 * Respects script+0x38e+vk key-disable mask at 0x645368 when checkKeyDisable is true,
 * and preserves 1.1.80.7/1.1.102.x 0x530330 conjunction semantics for is_up (op 7).
 */
export function evalSiglusConfirmCancelInput(
  reader: SiglusAggregateInputReader,
  member: 0 | 1,
  operation: number,
  checkKeyDisable: boolean,
): number {
  const rawKeys = member === 0 ? SIGLUS_CONFIRM_KEYS : SIGLUS_CANCEL_KEYS;
  const keys = checkKeyDisable ? rawKeys.filter((vk) => !reader.isKeyDisabled?.(vk)) : rawKeys;
  const padCode = member === 0 ? 4 : 5;
  if (operation === 16) {
    return Number(
      reader.consumeMouseHold(member) === 1 ||
        keys.some((vk) => reader.consumeKeyHold(vk) === 1) ||
        reader.joypadConsumeHold(padCode) === 1,
    );
  }
  if (operation === 7) {
    return Number(
      reader.mouseState(member, 7) === 1 &&
        keys.every((vk) => reader.virtualKeyState(vk, 7) === 1) &&
        reader.joypadState(padCode, 6) !== 1,
    );
  }
  return Number(
    reader.mouseState(member, operation) === 1 ||
      keys.some((vk) => reader.virtualKeyState(vk, operation) === 1) ||
      reader.joypadState(padCode, operation) === 1,
  );
}

/**
 * Native 1.1.141.3 0x552c40 -> 0x553230(0x402..0x405) -> 0x645a20 -> 0x645280:
 * direction 0=up(VK_UP), 1=down(VK_DOWN), 2=left(VK_LEFT), 3=right(VK_RIGHT).
 * Respects script+0x38e+vk key-disable mask at 0x645368 when checkKeyDisable is true.
 */
export function evalSiglusDirectionInput(
  reader: SiglusAggregateInputReader,
  direction: number,
  operation: number,
  checkKeyDisable: boolean,
): number {
  const vk = SIGLUS_DIRECTION_KEYS[direction]!;
  const keyEnabled = !checkKeyDisable || !reader.isKeyDisabled?.(vk);
  if (operation === 16) {
    return Number(
      (keyEnabled && reader.consumeKeyHold(vk) === 1) ||
        reader.joypadDirectionConsume(direction) === 1,
    );
  }
  const keyboard = keyEnabled ? reader.virtualKeyState(vk, operation) : 0;
  return Number(keyboard === 1 || reader.joypadDirectionState(direction, operation) === 1);
}
