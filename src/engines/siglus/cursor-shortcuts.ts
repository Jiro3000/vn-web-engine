import {resolveSiglusJoypadControlMode} from './input-state.js';
import {configIntPrefix} from './syscom-state.js';

/**
 * Mouse-cursor table built from MOUSE_CURSOR.CNT/DEFAULT/.%d Gameexe lines
 * (parser 0x69ac18; CNT validated to [0, 256] by 0x6a2d80 at 0x69ac3b,
 * DEFAULT and entries validated to [0, CNT) by 0x6a2fc0 at 0x69ad4c /
 * 0x69ac8a). `def` is parsed and stored but the frame updater at 0x68cf29
 * never falls back to it (see effectiveMouseCursor).
 */
export interface SiglusMouseCursorTable {
  count: number;
  def: number;
  entries: Map<number, string>;
}

export interface SiglusCursorShortcutState {
  game?: {
    config?: ReadonlyMap<string, string>;
    files?: ReadonlyMap<
      string,
      {size: number; read(offset: number, length?: number): Promise<Uint8Array> | Uint8Array}
    >;
  };
  display?: {
    stage?: {style: {cursor?: string}};
    pointerPosition?(axis: number): number;
    virtualKeyState?(vk: number, operation: number): number;
    isShortcutKeyDisabled?(vk: number): boolean;
  };
  joypad?: {
    active?: boolean;
    state(index: number, command: number): number | undefined;
    consumeHold(index: number): number;
  };
  shortcutDisabled?: boolean;
  joypadModeOverride?: number;
  excallJoypadModeOverride?: number;
  systemCallActive?: boolean;
  historyOpen?: boolean;
  mouseCursorNo?: number;
  mouseCursorTable?: SiglusMouseCursorTable;
  mouseCursorLastMoveAt?: number;
  mouseCursorLastPointer?: readonly [number, number];
  mouseCursorUrls?: Map<number, Promise<string>>;
  mouseCursorHideEnabled?: boolean;
  mouseCursorHideTime?: number;
  scriptMouseCursorHideOnoff?: number;
  scriptMouseCursorHideTime?: number;
  scriptMouseCursorForceHidden?: boolean;
}

/**
 * Native 1.1.141.3 joypad-mode resolver 0x62f510 (anemoi SiglusEngine.exe):
 * EXCALL byte [mgr+0xcc] selects the EXCALL override ([ae1a54+0x858] at
 * 0x62f51e), else history byte [mgr+0x168] selects JOYPAD.MSGBK_ALLOW_JOYPAD_MODE
 * ([cfg+0x79b0] at 0x62f53e, -1 deferring to ALLOW_JOYPAD_MODE [cfg+0x79a4]
 * at 0x62f566), else the story override ([script+0x490] at 0x62f54d). An
 * override of 1 enables, 0 disables, anything else defers to
 * ALLOW_JOYPAD_MODE ([cfg+0x79a4], setne at 0x62f56d). The final gate at
 * 0x62f577 tests the input manager's device dword == 3, modelled here by
 * joypad.active (set on pad press, cleared on pointer/key input).
 */
export function joypadModeActive(state: SiglusCursorShortcutState): boolean {
  const config = state.game?.config;
  const defaultMode = Number(config?.get('JOYPAD.ALLOW_JOYPAD_MODE') ?? 0);
  const storyMode = state.joypadModeOverride ?? -1;
  const excallMode = state.excallJoypadModeOverride ?? -1;
  const historyMode = Number(config?.get('JOYPAD.MSGBK_ALLOW_JOYPAD_MODE') ?? -1);
  // 1.1.141.3 0x62f510–0x62f574: both EXCALL and story mode fall back to ALLOW_JOYPAD_MODE when override is -1.
  const allowed = state.systemCallActive
    ? excallMode === 1 || (excallMode !== 0 && defaultMode !== 0)
    : state.historyOpen
      ? (historyMode === -1 ? defaultMode : historyMode) !== 0
      : storyMode === 1 || (storyMode !== 0 && defaultMode !== 0);
  return allowed && (state.joypad?.active ?? false);
}

function joypadDirectionModes(state: SiglusCursorShortcutState): {dpad: boolean; stick: boolean} {
  const config = state.game?.config;
  if (!config) return {dpad: false, stick: false};
  // Native list builders 0x645be2/0x645bff add the d-pad code (0x200+dir)
  // only when resolver 0x62f450 returns 1 and the stick code (0x210+dir)
  // only when resolver 0x62f4b0 returns 1; both resolvers rewrite a
  // resolved 0 to 1 (cmovel at 0x62f499/0x62f4f9).
  return {
    dpad:
      resolveSiglusJoypadControlMode(
        config,
        'DPAD_CONTROL_MODE',
        state.historyOpen ?? false,
        state.systemCallActive ?? false,
      ) === 1,
    stick:
      resolveSiglusJoypadControlMode(
        config,
        'LEFT_STICK_CONTROL_MODE',
        state.historyOpen ?? false,
        state.systemCallActive ?? false,
      ) === 1,
  };
}

/**
 * Native 1.1.141.3 0x645a20 direction aggregates (0x645bb8..0x645c34):
 * {VK_*, 0x200+dir (d-pad), 0x210+dir (left stick)} OR-ed per state query.
 */
export function joypadDirectionState(
  state: SiglusCursorShortcutState,
  direction: number,
  command: number,
): number {
  const {dpad, stick} = joypadDirectionModes(state);
  if (!dpad && !stick) return 0;
  return Number(
    [
      dpad ? state.joypad?.state(direction, command) : undefined,
      stick ? state.joypad?.state(16 + direction, command) : undefined,
    ].some((value) => value === 1),
  );
}

/** Consuming twin of joypadDirectionState for operation 16 (leaf 0x6c09b0). */
export function joypadDirectionConsume(
  state: SiglusCursorShortcutState,
  direction: number,
): number {
  const {dpad, stick} = joypadDirectionModes(state);
  if (!dpad && !stick) return 0;
  return Number(
    (dpad && state.joypad?.consumeHold(direction) === 1) ||
      (stick && state.joypad?.consumeHold(16 + direction) === 1),
  );
}

/**
 * Pillar2 #905 (0x632ce0 bank 1, loader 0x69a560): keyboard SHORTCUT scan.
 * Count clamped to 0x100 by the loader (69a64a); KEY>c0xff entries are
 * skipped (unsigned ja at 632d59); COND 0 queries pressed (645a20 arg 0 at
 * 632d6c-632d75), COND 1 queries released/click (arg 2 at 632d88-632d92),
 * any other COND is skipped. SCENE forms (name / name,label / name,int)
 * are all resolved by callSystemScene's "scene",entry split. The aggregate
 * matcher 0x645280 also suppresses a disabled key (mask byte
 * [script+0x38e+vk] at 0x645521) when its check flag (set at 0x645a4c:
 * neither EXCALL nor history is open) is active.
 */
export function keyboardShortcut(state: SiglusCursorShortcutState): string | undefined {
  if (state.shortcutDisabled) return undefined;
  const config = state.game?.config;
  if (!config) return undefined;
  const count = Number(config.get('SHORTCUT.CNT') ?? 0);
  for (let index = 0; index < Math.min(count, 256); index++) {
    const prefix = `SHORTCUT.${String(index).padStart(3, '0')}`;
    const key = Number(config.get(`${prefix}.KEY`) ?? -1);
    if (!(key >= 0 && key <= 255)) continue;
    const condition = Number(config.get(`${prefix}.COND`) ?? 0);
    const scene = `${prefix}.SCENE`;
    if (
      (condition === 0 || condition === 1) &&
      config.has(scene) &&
      !(
        !state.systemCallActive &&
        !state.historyOpen &&
        (state.display?.isShortcutKeyDisabled?.(key) ?? false)
      ) &&
      state.display?.virtualKeyState?.(key, condition === 0 ? 1 : 5)
    )
      return scene;
  }
  return undefined;
}

/**
 * Native 1.1.141.3 0x632ce0 bank 2 (loader count at [cfg+0x79bc], clamped
 * at 0x69a916): JOYPAD.SHORTCUT scan. The bank runs unconditionally after
 * the keyboard bank in the same dispatch (no 0x62f510 gate at 0x632e0a);
 * KEY is unsigned-compared against 0xff (ja at 632e1e); COND 0 selects a
 * press and COND 1 a completed click via 645a20 codes 0x200+button
 * (0x632e24..0x632e67). The X_MENU_SCENE fallback lives in a separate
 * dispatch at 0x633fe2: gated on joypad mode 0x62f510 (saved bl) and the
 * button-6 single query 0x646030(0x206) targeting down_up, then the scene
 * at [cfg+0xd8]/[cfg+0xf0] is called at 0x634037 when [cfg+0xe8] != 0.
 */
export function joypadShortcut(state: SiglusCursorShortcutState): string | undefined {
  if (state.shortcutDisabled) return undefined;
  const config = state.game?.config;
  if (!config) return undefined;
  const count = Number(config.get('JOYPAD.SHORTCUT.CNT') ?? 0);
  for (let index = 0; index < Math.min(count, 256); index++) {
    const prefix = `JOYPAD.SHORTCUT.${String(index).padStart(3, '0')}`;
    const button = Number(config.get(`${prefix}.KEY`) ?? -1);
    if (!(button >= 0 && button <= 255)) continue;
    const condition = Number(config.get(`${prefix}.COND`) ?? 0);
    const scene = `${prefix}.SCENE`;
    if (
      (condition === 0 || condition === 1) &&
      config.has(scene) &&
      state.joypad?.state(button, condition === 0 ? 1 : 5)
    )
      return scene;
  }
  if (config.has('X_MENU_SCENE') && joypadModeActive(state) && state.joypad?.state(6, 5))
    return 'X_MENU_SCENE';
}

/**
 * Native cursor updater 0x68cf29 (anemoi SiglusEngine.exe): the script
 * cursor number ([script+0x348]) is bounded at use — negative takes the
 * js at 0x68cf31 and CNT <= no takes the jle at 0x68cf39-0x68cf3f, both
 * loading IDC_ARROW (push 0x7f00 at 0x68cf7a) rather than the
 * MOUSE_CURSOR.DEFAULT entry; a null table entry also loads the arrow
 * (je at 0x68cf52). In-range numbers index the preloaded cursor list.
 */
export function effectiveMouseCursor(state: SiglusCursorShortcutState): number {
  const table = state.mouseCursorTable;
  if (!table) return -1;
  const no = state.mouseCursorNo ?? 0;
  return no >= 0 && no < table.count ? no : -1;
}

/**
 * Native cursor updater hide tail (0x68ceba-0x68cf27): EXCALL
 * ([mgr+0xcc] != 0 at 0x68cec6) or history-open ([mgr+0x168] != 0 at
 * 0x68ceda) skips hiding entirely (select path 0x68cf29). Otherwise the
 * script mode [script+0x364] decides: 1 = timed hide (0x68cf07 regardless
 * of the main onoff [cfg+0x14c]); 0 = force-check only (je 0x68cf20);
 * any other value (including the -1 unset sentinel) defers to the main
 * onoff — off takes the force-check, on takes the timed path. The timed
 * path compares the idle elapsed [mgr+0x110] against the script hide
 * time [script+0x368] when it is not -1, else the main hide time
 * [cfg+0x150] (0x68cf07-0x68cf18, signed jge hides). The force byte
 * [script+0x38c] (set/clear by root-64 members 14/15 at 0x5635d2/0x5635e3)
 * hides whenever the timed check has not already hidden (0x68cf20).
 */
export function mouseCursorHidden(state: SiglusCursorShortcutState, now: number): boolean {
  if (state.systemCallActive || state.historyOpen) return false;
  // 1.1.141.3 loader stores MOUSE_CURSOR_HIDE_ONOFF with setne at 0x69b2e7
  // (preset byte 0 at +0xf848, 0x695849), so any nonzero %d value enables it.
  const mainEnabled =
    state.mouseCursorHideEnabled ??
    configIntPrefix(state.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF'), 0) !== 0;
  const mode = state.scriptMouseCursorHideOnoff ?? -1;
  const forceHidden = state.scriptMouseCursorForceHidden ?? false;
  if (mode !== 1 && !(mode !== 0 && mainEnabled)) return forceHidden;
  const scriptTime = state.scriptMouseCursorHideTime;
  const hideTime =
    scriptTime !== undefined && scriptTime !== -1
      ? scriptTime
      : // Loader preset for +0xf84c is 5000 (0x695850; raw %d store at 0x69b318).
        (state.mouseCursorHideTime ??
        configIntPrefix(state.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_TIME'), 5000));
  if (now - (state.mouseCursorLastMoveAt ?? now) >= hideTime) return true;
  return forceHidden;
}

/**
 * Native cursor updater 0x68cd60: resolves the visible cursor from the
 * script number and applies the auto-hide tail above; the resulting
 * handle (or 0 when hiding / IDC_ARROW 0x7f00 at 0x68cf7a when no entry
 * applies) is installed via SetCursor only when it changes (0x68cf8b).
 * The browser equivalents are style.cursor 'none' (hide), a blob URL
 * with the .cur hotspot (entry), and '' (system arrow).
 */
export function updateMouseCursor(state: SiglusCursorShortcutState, now = performance.now()): void {
  const stage = state.display?.stage;
  if (!stage?.style) return;
  let px: number | undefined;
  let py: number | undefined;
  try {
    px = state.display?.pointerPosition?.(0);
    py = state.display?.pointerPosition?.(1);
  } catch {
    px = py = undefined;
  }
  if (px !== undefined && py !== undefined) {
    const last = state.mouseCursorLastPointer;
    if (!last || last[0] !== px || last[1] !== py) {
      state.mouseCursorLastPointer = [px, py];
      state.mouseCursorLastMoveAt = now;
    }
  }
  state.mouseCursorLastMoveAt ??= now;
  if (mouseCursorHidden(state, now)) {
    stage.style.cursor = 'none';
    return;
  }
  if (!state.mouseCursorTable) {
    const config = state.game?.config;
    const cntRaw = configIntPrefix(config?.get('MOUSE_CURSOR.CNT'), 0);
    const count = cntRaw >= 0 && cntRaw <= 256 ? cntRaw : 0;
    const defRaw = configIntPrefix(config?.get('MOUSE_CURSOR.DEFAULT'), 0);
    const entries = new Map<number, string>();
    for (const [key, value] of config ?? []) {
      const m = /^MOUSE_CURSOR\.(\d+)$/.exec(key);
      if (!m) continue;
      const idx = Number(m[1]);
      if (idx >= count) continue;
      const file = value.split('"')[1] ?? value.trim();
      if (file) entries.set(idx, file);
    }
    state.mouseCursorTable = {
      count,
      def: defRaw >= 0 && defRaw < count ? defRaw : -1,
      entries,
    };
  }
  const eff = effectiveMouseCursor(state);
  if (eff < 0 || !state.mouseCursorTable.entries.has(eff)) {
    stage.style.cursor = '';
    return;
  }
  let pending: Promise<string> | undefined = (state.mouseCursorUrls ??= new Map<
    number,
    Promise<string>
  >()).get(eff);
  if (!pending) {
    const file = state.mouseCursorTable.entries.get(eff)!;
    const lower = file.toLowerCase();
    const source = state.game?.files?.get(`dat/${lower}`) ?? state.game?.files?.get(lower);
    if (!source) {
      stage.style.cursor = '';
      return;
    }
    pending = (async () => {
      try {
        const bytes = new Uint8Array(await source.read(0, source.size));
        if (typeof URL.createObjectURL !== 'function') return '';
        const url = URL.createObjectURL(new Blob([bytes]));
        let hx = 0;
        let hy = 0;
        if (bytes.byteLength >= 10) {
          const v = new DataView(bytes.buffer, bytes.byteOffset, 10);
          hx = v.getUint16(6, true);
          hy = v.getUint16(8, true);
        }
        return `url(${url}) ${hx} ${hy}, auto`;
      } catch {
        return '';
      }
    })();
    state.mouseCursorUrls.set(eff, pending);
  }
  void pending.then((url) => {
    if (url && effectiveMouseCursor(state) === eff) stage.style.cursor = url;
  });
}
