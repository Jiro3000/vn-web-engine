import {siglusRawNow} from './clock.js';

// Siglus 1.1.141.3 builds this button order from XInput at 0x6c16f3–0x6c1841.
const standardButtons = [12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 9, 8];

export interface SiglusJoypadSettings {
  swapAB: boolean;
  swapXY: boolean;
}

/**
 * Per-entry hold accumulator for input operation 16 (native receiver
 * 0x553230 -> peek leaf 0x6c0910 / consume leaf 0x6c09b0, entry fields
 * accum +0x50 / state +0x54 / down-flag +0x58, stride 0x60).
 */
export interface SiglusHoldEntry {
  accum: number;
  state: number;
  downFlag: number;
  lastRotate: number;
}

export function newSiglusHoldEntry(): SiglusHoldEntry {
  return {accum: 0, state: 0, downFlag: 0, lastRotate: 0};
}

/**
 * Native per-sample update leaf 0x6c0670: first sample only initializes the
 * rotate timestamp; while down, accum grows by the delta since the last
 * rotate (timestamps rotate only when delta >= 10, signed `jl` at
 * 0x6c06e1 — accum therefore adds the full delta on every sample);
 * while up, accum and state reset. downFlag mirrors the down state.
 */
export function updateSiglusHold(entry: SiglusHoldEntry, down: boolean, nowMs: number): void {
  const tick = Math.trunc(nowMs);
  if (entry.lastRotate === 0) {
    entry.lastRotate = tick;
    return;
  }
  const delta = (tick - entry.lastRotate) | 0;
  if (down) {
    entry.accum = (entry.accum + delta) | 0;
    entry.downFlag = 1;
  } else {
    entry.accum = 0;
    entry.state = 0;
    entry.downFlag = 0;
  }
  if (delta >= 10) entry.lastRotate = tick;
}

/** Native peek leaf 0x6c0910: state 0 -> accum >= 500 (unsigned jb), state 1 -> >= 30 (setae), else 0. */
export function peekSiglusHold(entry: SiglusHoldEntry | undefined): number {
  if (!entry) return 0;
  if (entry.state === 0) return entry.accum >>> 0 >= 500 ? 1 : 0;
  if (entry.state === 1) return entry.accum >>> 0 >= 30 ? 1 : 0;
  return 0;
}

/** Native consume leaf 0x6c09b0: gated on downFlag==1; subtracts the threshold and advances state 0->1. */
export function consumeSiglusHold(entry: SiglusHoldEntry | undefined): number {
  if (!entry || entry.downFlag !== 1) return 0;
  if (entry.state === 0) {
    if (entry.accum >>> 0 < 500) return 0;
    entry.accum = (entry.accum - 500) | 0;
    entry.downFlag = 0;
    entry.state = 1;
    return 1;
  }
  if (entry.state === 1) {
    if (entry.accum >>> 0 < 30) return 0;
    entry.accum = (entry.accum - 30) | 0;
    entry.downFlag = 0;
    return 1;
  }
  return 0;
}

export class SiglusJoypad {
  private held = new Set<number>();
  private pressed = new Set<number>();
  private released = new Set<number>();
  private readonly holds = new Map<number, SiglusHoldEntry>();
  private axesRaw = [0, 0, 0, 0];
  private triggersRaw = [0, 0];
  active = false;
  settings: SiglusJoypadSettings = {swapAB: false, swapXY: false};

  sample(gamepad: Gamepad | undefined): void {
    const held = new Set<number>();
    // Raw native sampler state (0x6c15da..0x6c1622 copies): signed int16
    // axes LX/LY/RX/RY and unsigned trigger bytes; absent gamepad zeroes.
    if (gamepad?.mapping === 'standard') {
      const toAxis = (v: number) => Math.max(-32768, Math.min(32767, Math.round((v ?? 0) * 32767)));
      this.axesRaw = [0, 1, 2, 3].map((i) => toAxis(gamepad.axes[i] ?? 0));
      const toTrigger = (v: number) => Math.max(0, Math.min(255, Math.round((v ?? 0) * 255)));
      this.triggersRaw = [
        toTrigger(gamepad.buttons[6]?.value ?? 0),
        toTrigger(gamepad.buttons[7]?.value ?? 0),
      ];
    } else {
      this.axesRaw = [0, 0, 0, 0];
      this.triggersRaw = [0, 0];
    }
    if (gamepad?.mapping === 'standard') {
      for (const [index, button] of standardButtons.entries()) {
        const swap = button < 2 ? this.settings.swapAB : button < 4 && this.settings.swapXY;
        const input = gamepad.buttons[swap ? button ^ 1 : button];
        if (index === 10 || index === 11 ? (input?.value ?? 0) >= 128 / 255 : input?.pressed)
          held.add(index);
      }
      // Native 0x6c1848/0x6c1852: XInput bits 0x40/0x80 (standard buttons
      // 10/11, L3/R3) -> codes 24/25 via seta, unaffected by swap flags.
      if (gamepad.buttons[10]?.pressed) held.add(24);
      if (gamepad.buttons[11]?.pressed) held.add(25);
      for (const [stick, x, y] of [
        [16, 0, 1],
        [20, 2, 3],
      ] as const) {
        const axisX = gamepad.axes[x] ?? 0;
        const axisY = gamepad.axes[y] ?? 0;
        if (axisY <= -0.5) held.add(stick);
        if (axisY >= 0.5) held.add(stick + 1);
        if (axisX <= -0.5) held.add(stick + 2);
        if (axisX >= 0.5) held.add(stick + 3);
      }
    }
    this.pressed = new Set([...held].filter((index) => !this.held.has(index)));
    this.released = new Set([...this.held].filter((index) => !held.has(index)));
    this.held = held;
    const now = siglusRawNow();
    // Native input sampling sweeps its fixed entry table every frame
    // (0x6c0c00-style leaf family), so rotate timestamps are current
    // before a button is first held; sweep the joypad code range instead
    // of creating entries lazily on first press (Pillar2 #33).
    const codes = new Set([...held, ...this.holds.keys()]);
    for (let code = 0; code < 32; code++) codes.add(code);
    for (const code of codes) {
      let entry = this.holds.get(code);
      if (!entry) this.holds.set(code, (entry = newSiglusHoldEntry()));
      updateSiglusHold(entry, held.has(code), now);
    }
    if (!gamepad) this.active = false;
    else if (this.pressed.size) this.active = true;
  }

  /** Native 0x5534c0: selector 0=LX/LY, 1=RX/RY; op 0/1 picks the word. */
  axisValue(selector: number, op: number): number | undefined {
    if (op !== 0 && op !== 1) return undefined;
    return selector === 0 || selector === 1 ? this.axesRaw[selector * 2 + op] : undefined;
  }

  /** Native 0x553580: selector 0=LT, 1=RT; only op 0 pushes. */
  triggerValue(selector: number, op: number): number | undefined {
    if (op !== 0) return undefined;
    return selector === 0 || selector === 1 ? this.triggersRaw[selector] : undefined;
  }

  state(index: number, command: number): number | undefined {
    // The 1.1.141.3 indexed input receiver at 0x553230 tests the sampled state.
    switch (command) {
      // Ops 0/10/14/15 read the flick-measure doubles/flag (0x553389-0x5533f1),
      // which the joypad sampler never writes nonzero (pending writers are
      // mouse-only): angle 0 -> (180-0)*10 = 1800, velocities/flag stay 0.
      case 0:
        return 1800;
      case 10:
      case 14:
      case 15:
        return 0;
      case 1:
        return Number(this.pressed.has(index));
      case 4:
      case 5:
        return Number(this.released.has(index));
      case 6:
        return Number(this.held.has(index));
      case 7:
        return Number(!this.held.has(index));
      case 16:
        return peekSiglusHold(this.holds.get(index));
    }
  }

  /** Consuming hold query used by the aggregate input matcher (leaf 0x6c09b0). */
  consumeHold(index: number): number {
    return consumeSiglusHold(this.holds.get(index));
  }
}
