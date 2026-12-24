/**
 * Selection-button, backlog-overlay, EditBox, and page-control helpers,
 * extracted from display.ts. SiglusDisplay passes
 * `this as unknown as SiglusDisplayUiState` so plain-object `.call()`
 * invocation of the prototype delegates keeps working (own-property
 * stubs for `tableColor` / `node` / `graphic` / `objectGraphic` /
 * `resource` / `preserveStageFocus` / `setSystemInput` /
 * `updateWaitIcon` on plain receivers are honoured via the *Of seams;
 * sibling extracted helpers are called directly).
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3), verified
 * with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - SELBTN layout leaf 0x5c1d10 (flag-0 items reserve no position at
 *   0x5c1d76, multi-column stride adds [+0x150] at 0x5c1dc7..0x5c1df6,
 *   align offsets (+0x144/+0x148) applied at 0x5c1e67..0x5c1ea7).
 * - SELBTN input tick 0x5c1980: open counter [+0x1ac] > 0 (0x5c19ba)
 *   and decide counter [+0x1c4] > 0 (0x5c19c7) both gate input; a
 *   choice with decide type >= 1 (0x5c1b29 cmp 1) arms the decide
 *   counters [+0x1c4]/[+0x1c8] at 0x5c1b34..0x5c1b46, otherwise the
 *   close leaf 0x5c2160 runs immediately (0x5c1b52).
 * - SELBTN draw 0x5c0c60: open type 1 alpha is the linear truncating
 *   idiv chain at 0x5c0d26..0x5c0d2f; decide type 1 fades non-chosen
 *   items linearly over the full decide duration at
 *   0x5c10fe..0x5c1149 (chosen item skips at 0x5c10eb); decide type 2
 *   moves non-chosen items toward the chosen position with the
 *   quadratic ease-out double math at 0x5c1243..0x5c1266 (dx/dy from
 *   0x5c1157..0x5c117f) while fading linearly (0x5c11e9); close type 1
 *   fades every item linearly at 0x5c12fb..0x5c1344.
 * - SELBTN close leaf 0x5c2160: stores close type/time [+0x198]/[+0x19c]
 *   into [+0x1b8]/[+0x1bc], and after a decide with a choice forces
 *   close type 1 at 0x5c21a5 (the cancel fast path forces it too at
 *   0x5c21b8..0x5c21af when close time is non-zero); zero close time
 *   clears [+0x1b8] and releases immediately at 0x5c21bc.
 * - EditBox dispatch 0x553680: create (cmd 0 at 0x5536c5) builds
 *   (x, y, x+width, y+height, size) from the command args; set-text
 *   (cmd 2 at 0x55371c) sends EM_SETSEL (0xb1) with the caret at the
 *   text end at 0x55374b..0x553769; focus (cmd 6 at 0x55379d) calls
 *   SetFocus unconditionally; check_enter/check_escape (cmds 4/5 at
 *   0x5537c6/0x5537de) compare the result field [+0x14c] against 1/-1.
 *   Create leaf 0x5cab20 destroys any old window first (0x5cab4b),
 *   clears [+0x14c] at 0x5cab55, and creates the child EDIT with
 *   style WS_CHILD|ES_AUTOHSCROLL (0x40000080 at 0x5cabd1); destroy
 *   leaf 0x5cacf0 never writes [+0x14c]. Clear leaf (0x5cae60 twins)
 *   zeroes [+0x14c] on every box.
 * - MSGBK presets in C_tnm_gameexe_ini init_default at
 *   0x6979b1..0x697ab0: WINDOW_POS (10,10), WINDOW_SIZE (780,580),
 *   DISP_MARGIN (20,20,20,20), MESSAGE_POS 30, MOJI_CNT (20,15),
 *   MOJI_SIZE 24, MOJI_SPACE (-1,10), ACTIVE_MOJI_COLOR 7; the %d
 *   parser (0x69f289) fills the same struct fields.
 */
import type {ByteSource} from '../../core/source.js';
import {siglusNode} from './display-graphics.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import {
  siglusUpdateWaitIcon,
  type SiglusDisplayMwndState,
  type SiglusFrameActionEntry,
} from './display-mwnd.js';
import {
  computeSpriteOffset,
  parseButtonActionStates,
  parseNativeInt,
  parseNumbers,
  type ButtonActionState,
} from './mwnd.js';
import type {Graphic, SiglusFrameAction} from './object-events.js';
import {
  layoutSelbtnItems,
  readSelbtnTemplate,
  selbtnPresentation,
  type SelbtnCall,
  type SelbtnTemplate,
} from './selbtn.js';
import {
  layoutSiglusHistoryLines,
  selectionOpenAnimation,
  type SiglusHistoryEntry,
} from './text-layout.js';

export interface SiglusEditBoxEntry {
  input: HTMLInputElement;
  result: string;
  destroyed?: boolean;
}

export interface SiglusSelectionHitRect {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SiglusDisplayUiState {
  config: ReadonlyMap<string, string>;
  files?: ReadonlyMap<string, ByteSource>;
  width: number;
  height: number;
  signal?: AbortSignal;
  stage: HTMLElement;
  systemLayer: HTMLElement;
  editLayer: HTMLElement;
  edits?: Map<number, SiglusEditBoxEntry>;
  message?: HTMLElement;
  controls?: HTMLElement;
  messageColors?: {shadow: string; fuchi: string};
  selectionLayer?: HTMLElement;
  selectionTemplate?: SelbtnTemplate;
  selectionOpenUntil?: number;
  selectionHitRects?: SiglusSelectionHitRect[];
  selectionHoveredIndex?: number;
  pointer?: readonly [number, number];
  frameIndex?: number;
  activeFrameActions?: SiglusFrameActionEntry[];
  activateFrameAction?: (action: SiglusFrameAction) => void;
  frameActionStateResolver?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled';
  waitIconRequested?: boolean;
  systemInput?: boolean;
  onButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => void;
  /** Display-private seams supplied by SiglusDisplay (or own-property
   * stubs on plain receivers); extracted siblings are called directly. */
  tableColor?(index: number): string | undefined;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  objectGraphic?(name: string, pattern: number): Promise<Graphic | undefined>;
  resource?(name: string): Promise<{count: number}>;
  preserveStageFocus?(mutate: () => void): void;
  setSystemInput?(active: boolean): void;
  updateWaitIcon?(visible: boolean, pageWait?: boolean): void;
}

const emptyFiles: ReadonlyMap<string, ByteSource> = new Map();

function configOf(state: SiglusDisplayUiState): ReadonlyMap<string, string> {
  return state.config ?? new Map();
}

function filesOf(state: SiglusDisplayUiState): ReadonlyMap<string, ByteSource> {
  return state.files ?? emptyFiles;
}

function editsOf(state: SiglusDisplayUiState): Map<number, SiglusEditBoxEntry> {
  state.edits ??= new Map();
  return state.edits;
}

function signalOf(state: SiglusDisplayUiState): AbortSignal {
  return state.signal ?? new AbortController().signal;
}

function activeFrameActionsOf(state: SiglusDisplayUiState): SiglusFrameActionEntry[] {
  state.activeFrameActions ??= [];
  return state.activeFrameActions;
}

function tableColorOf(state: SiglusDisplayUiState, index: number): string | undefined {
  if (typeof state.tableColor === 'function') return state.tableColor(index);
  if (index < 0) return undefined;
  const config = configOf(state);
  const raw =
    config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
    config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

function nodeOf(state: SiglusDisplayUiState, graphic: Graphic): HTMLCanvasElement {
  return typeof state.node === 'function' ? state.node(graphic) : siglusNode(graphic);
}

async function graphicOf(
  state: SiglusDisplayUiState,
  name: string,
  pattern?: number,
): Promise<Graphic> {
  if (typeof state.graphic !== 'function') throw new TypeError('siglus graphic seam is missing');
  return state.graphic(name, pattern);
}

function objectGraphicOf(
  state: SiglusDisplayUiState,
  name: string,
  pattern: number,
): Promise<Graphic | undefined> {
  return typeof state.objectGraphic === 'function'
    ? state.objectGraphic(name, pattern)
    : Promise.resolve(undefined);
}

async function resourceCountOf(state: SiglusDisplayUiState, name: string): Promise<number> {
  if (typeof state.resource !== 'function') return 1;
  return (await state.resource(name)).count;
}

function preserveStageFocusOf(state: SiglusDisplayUiState, mutate: () => void): void {
  if (typeof state.preserveStageFocus === 'function') state.preserveStageFocus(mutate);
  else mutate();
}

function setSystemInputOf(state: SiglusDisplayUiState, active: boolean): void {
  if (typeof state.setSystemInput === 'function') state.setSystemInput(active);
}

function updateWaitIconOf(state: SiglusDisplayUiState, visible: boolean): void {
  if (typeof state.updateWaitIcon === 'function') state.updateWaitIcon(visible);
  else if (state.message) {
    siglusUpdateWaitIcon(state as unknown as SiglusDisplayMwndState, visible);
  }
}

/**
 * Native EDIT creation style from create leaf 0x5cab20: the window
 * style constant is WS_CHILD|ES_AUTOHSCROLL (0x40000080 at 0x5cabd1)
 * and the class supplies the light COLOR_WINDOW face (white
 * background, black text); the 1px #7f9db9 border reproduces the
 * classic EDIT frame the web input needs to be visible at all.
 * Args are (x, y, width, height, fontSize): dispatch 0x553680 at
 * 0x5536c5 converts the script (x, y, width, height) into the leaf's
 * (x, y, x+width, y+height) corner pair.
 */
export function siglusEditBoxStyle(
  left: number,
  top: number,
  width: number,
  height: number,
  fontSize: number,
): string {
  return `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;font-size:${fontSize}px;box-sizing:border-box;pointer-events:auto;background:#fff;color:#000;border:1px solid #7f9db9;padding:0 2px;color-scheme:light`;
}

export function siglusEditBox(
  state: SiglusDisplayUiState,
  id: number,
  command: number,
  n: (index: number) => number,
  s: (index: number) => string,
): number | string | undefined {
  const edits = editsOf(state);
  const edit = edits.get(id);
  if (command === 0) {
    edit?.input.remove();
    const input = document.createElement('input');
    const entry: SiglusEditBoxEntry = {input, result: ''};
    input.type = 'text';
    input.style.cssText = siglusEditBoxStyle(n(0), n(1), n(2), n(3), n(4));
    if (state.message?.style?.fontFamily) input.style.fontFamily = state.message.style.fontFamily;
    input.setAttribute('aria-label', 'Save comment');
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      entry.result = event.key;
    });
    input.addEventListener('keyup', (event) => event.stopPropagation());
    input.addEventListener('pointerdown', (event) => event.stopPropagation());
    input.addEventListener('click', (event) => event.stopPropagation());
    edits.set(id, entry);
    state.editLayer.append(input);
    // Native create leaf 0x5cab20 calls SetFocus at 0x5cacb4 after showing the edit box.
    input.focus({preventScroll: true});
    return 0;
  }
  if (command === 1) {
    if (edit) {
      // Native destroy leaf 0x5cacf0 destroys the window but never writes
      // the result field +0x14c (and the struct stays in the vector), so
      // check_enter/check_escape keep reporting the stale result after
      // destroy until create (cmd0) or clear (cmd7) resets it.
      edit.input.remove();
      edit.input.value = '';
      edit.destroyed = true;
      state.stage?.focus?.({preventScroll: true});
    }
    return 0;
  }
  if (command === 7) {
    if (edit) edit.result = '';
    return 0;
  }
  if (!edit) {
    if (command === 3) return '';
    if (command === 2 || command === 4 || command === 5 || command === 6) return 0;
    return undefined;
  }
  switch (command) {
    case 2:
      if (!edit.destroyed) {
        edit.input.value = s(0);
        // Native set-text (0x55371c) sends EM_SETSEL (0xb1) with
        // (len, len) at 0x55374b..0x553769 so the caret rests at the end.
        const len = edit.input.value.length;
        try {
          if (typeof edit.input.setSelectionRange === 'function') {
            edit.input.setSelectionRange(len, len);
          } else {
            edit.input.selectionStart = len;
            edit.input.selectionEnd = len;
          }
        } catch {
          // Detached/fake inputs may reject selection calls; the text is set.
        }
      }
      return 0;
    case 3:
      return edit.input.value;
    case 4:
      return Number(edit.result === 'Enter');
    case 5:
      return Number(edit.result === 'Escape');
    case 6:
      // Native focus (0x55379d) calls SetFocus unconditionally, even on
      // a destroyed box (a null-handle no-op natively).
      if (typeof edit.input.focus === 'function') edit.input.focus({preventScroll: true});
      return 0;
  }
}

export function siglusClearEditBoxInputs(state: SiglusDisplayUiState): void {
  // Native 1.1.141.3 0x54fc20 case 0x61 member 1 (editbox.clear_input): resets result (+0x14c) on all boxes.
  for (const edit of editsOf(state).values()) edit.result = '';
}

export function siglusClearEdits(state: SiglusDisplayUiState): void {
  editsOf(state).clear();
  preserveStageFocusOf(state, () => state.editLayer.replaceChildren());
}

export function siglusSelectionInputReady(state: SiglusDisplayUiState): boolean {
  return siglusGameNow(state as unknown as SiglusClockState) >= (state.selectionOpenUntil ?? 0);
}

export function siglusClearSelectionButtons(state: SiglusDisplayUiState): void {
  const hadLayer = state.selectionLayer !== undefined;
  state.selectionLayer?.remove();
  state.selectionLayer = undefined;
  state.selectionTemplate = undefined;
  state.selectionOpenUntil = 0;
  state.selectionHitRects = undefined;
  state.selectionHoveredIndex = undefined;
  if (hadLayer) state.stage?.focus?.({preventScroll: true});
}

/**
 * Native SELBTN input tick 0x5c1980 scans every item through 0x5b4e60
 * against the global button manager (hover hit_btn_no +0x00, decide +0x2a);
 * the confirm inputs {VK_RETURN, 'X'} therefore decide the item under the
 * pointer rather than requiring a DOM click. Hit-test in rendered stage
 * coordinates, last matching enabled item wins like the native decide scan.
 */
export function siglusSelectionHitAt(
  state: SiglusDisplayUiState,
  x: number,
  y: number,
): number | undefined {
  const rects = state.selectionHitRects;
  if (!rects?.length) return undefined;
  for (let i = rects.length - 1; i >= 0; i--) {
    const rect = rects[i]!;
    if (x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height)
      return rect.index;
  }
  return undefined;
}

export function siglusSelectionHitAtPointer(state: SiglusDisplayUiState): number | undefined {
  const pointer = state.pointer;
  if (pointer && pointer[0] >= 0 && pointer[1] >= 0)
    return siglusSelectionHitAt(state, pointer[0], pointer[1]);
  return state.selectionHoveredIndex;
}

/** SELBTN label text-shadow: 1px fuchi cross plus a soft shadow offset. */
export function siglusSelectionTextShadow(
  shadowColor: string | undefined,
  fuchiColor: string | undefined,
): string {
  const parts: string[] = [];
  if (fuchiColor) {
    parts.push(
      `1px 0 0 ${fuchiColor}`,
      `-1px 0 0 ${fuchiColor}`,
      `0 1px 0 ${fuchiColor}`,
      `0 -1px 0 ${fuchiColor}`,
    );
  }
  if (shadowColor) parts.push(`1px 2px 3px ${shadowColor}`);
  return parts.join(', ');
}

/**
 * Native decide type 2 convergence offset from draw 0x5c0c60: the
 * quadratic ease-out double math at 0x5c1243..0x5c1266 (and Y twin at
 * 0x5c12b3..0x5c12c7) computes trunc(dx * (1 - ((dur-t)/dur)^2)) with
 * the elapsed clamped into [0, dur]; a zero duration takes the raw
 * offset at 0x5c119b. Alpha fades linearly (0x5c11e9).
 */
export function siglusSelectionDecideOffset(
  dx: number,
  dy: number,
  elapsed: number,
  duration: number,
): readonly [number, number] {
  if (!(duration > 0)) return [dx, dy];
  const t = Math.min(Math.max(elapsed, 0), duration);
  const remaining = duration - t;
  const eased = (remaining * remaining) / duration / duration;
  return [Math.trunc(dx * (1 - eased)) || 0, Math.trunc(dy * (1 - eased)) || 0];
}

export async function siglusFinishSelectionButtons(
  state: SiglusDisplayUiState,
  chosenIndex: number,
  animate = true,
): Promise<void> {
  const layer = state.selectionLayer;
  const template = state.selectionTemplate;
  if (!layer || !animate || !template || typeof layer.animate !== 'function') {
    siglusClearSelectionButtons(state);
    return;
  }
  const signal = signalOf(state);
  const runAnimations = async (animations: Animation[]): Promise<void> => {
    if (!animations.length) return;
    const cancel = () => {
      for (const anim of animations) anim.cancel();
    };
    signal.addEventListener('abort', cancel, {once: true});
    try {
      await Promise.all(animations.map((anim) => anim.finished.catch(() => {})));
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };
  const buttons = [...layer.querySelectorAll('button')];
  for (const button of buttons) button.disabled = true;
  const [decideType, decideDuration] = template.decideAnime;
  const [closeType, closeDuration] = template.closeAnime;
  // Decide stage (native tick 0x5c1980 arms [+0x1c4] only for a choice
  // with decide type >= 1 at 0x5c1b29; draw 0x5c0c60 then animates the
  // non-chosen items — the chosen item itself skips at 0x5c10eb).
  if (chosenIndex >= 0 && decideType >= 1 && decideDuration > 0) {
    const animations: Animation[] = [];
    const chosenSelector = String(chosenIndex);
    const children = [...layer.children] as HTMLElement[];
    if (decideType === 2) {
      const chosenElement = children.find((el) => el.dataset.siglusChoice === chosenSelector);
      for (const element of children) {
        const isButton = element.dataset.siglusChoice !== undefined;
        if (element.dataset.siglusChoice === chosenSelector) continue;
        if (isButton && chosenElement) {
          const dx = (chosenElement.offsetLeft ?? 0) - (element.offsetLeft ?? 0);
          const dy = (chosenElement.offsetTop ?? 0) - (element.offsetTop ?? 0);
          const samples = Math.min(decideDuration, 200);
          const keyframes = Array.from({length: samples + 1}, (_, index) => {
            const offset = index / samples;
            const elapsed = Math.round(decideDuration * offset);
            const [x, y] = siglusSelectionDecideOffset(dx, dy, elapsed, decideDuration);
            const alpha = 255 - Math.trunc((elapsed * 255) / decideDuration);
            return {offset, transform: `translate(${x}px, ${y}px)`, opacity: alpha / 255};
          });
          animations.push(element.animate(keyframes, {duration: decideDuration, fill: 'forwards'}));
        } else {
          // Backdrop canvas and other non-button children only fade.
          animations.push(
            element.animate([{opacity: 1}, {opacity: 0}], {
              duration: decideDuration,
              easing: 'linear',
              fill: 'forwards',
            }),
          );
        }
      }
    } else if (decideType === 1) {
      // Native type 1 (0x5c10fe..0x5c1149): non-chosen items fade
      // linearly over the FULL decide duration; the chosen item stays.
      for (const element of children) {
        if (element.dataset.siglusChoice === chosenSelector) continue;
        animations.push(
          element.animate([{opacity: 1}, {opacity: 0}], {
            duration: decideDuration,
            easing: 'linear',
            fill: 'forwards',
          }),
        );
      }
    } else {
      // Decide types >= 3 have no draw branch (cmp 1 at 0x5c10f9 and
      // cmp 2 at 0x5c114e fall through): the tick simply waits out the
      // decide duration before the close leaf runs.
      animations.push(
        layer.animate([{opacity: 1}, {opacity: 1}], {duration: decideDuration, fill: 'forwards'}),
      );
    }
    await runAnimations(animations);
  }
  // Close stage: leaf 0x5c2160 forces close type 1 (fade) whenever the
  // close time is non-zero (0x5c21a5 after a decide, 0x5c21b8..0x5c21af
  // on the cancel/idle paths); zero time releases immediately.
  if (closeType >= 1 && closeDuration > 0) {
    await runAnimations([
      layer.animate([{opacity: 1}, {opacity: 0}], {
        duration: closeDuration,
        easing: 'linear',
        fill: 'forwards',
      }),
    ]);
  }
  if (state.selectionLayer === layer) siglusClearSelectionButtons(state);
}

export async function siglusShowSelectionButtons(
  state: SiglusDisplayUiState,
  call: SelbtnCall,
  onChoose: (index: number) => void,
  onHover?: () => void,
  animate = true,
): Promise<void> {
  siglusClearSelectionButtons(state);
  const config = configOf(state);
  const template = readSelbtnTemplate(config, call.templateNo);
  state.selectionTemplate = template;
  const actionStates = parseButtonActionStates(config, template.btnAction);
  // Negative BUTTON.ACTION cut offsets hide the sprite instead of clamping
  // to cut 0 (the state painters mask it below via spec.cutOffset < 0).
  const loadCut = (cut: number) =>
    template.baseFile && cut >= 0
      ? objectGraphicOf(state, template.baseFile, cut)
      : Promise.resolve(undefined);
  const normal = await loadCut(actionStates.normal.cutOffset);
  const hover = (await loadCut(actionStates.hit.cutOffset)) ?? normal;
  const pressed = (await loadCut(actionStates.push.cutOffset)) ?? hover ?? normal;
  const disabled = (await loadCut(actionStates.disable.cutOffset)) ?? normal;
  if (state.selectionTemplate !== template) return;
  const itemWidth = normal?.width ?? 640;
  const itemHeight = normal?.height ?? 80;
  const placements = layoutSelbtnItems(call.items, template, itemWidth, itemHeight);
  const layer = document.createElement('div');
  layer.dataset.siglusSelbtn = String(call.templateNo);
  layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:30';
  if (template.backFile && filesOf(state).has(`g00/${template.backFile.toLowerCase()}.g00`)) {
    const back = await graphicOf(state, template.backFile);
    if (state.selectionTemplate !== template) return;
    const backOff = computeSpriteOffset(0, 0, back);
    const backCanvas = nodeOf(state, back);
    backCanvas.style.left = `${backOff.left}px`;
    backCanvas.style.top = `${backOff.top}px`;
    backCanvas.style.pointerEvents = 'none';
    layer.append(backCanvas);
  }
  const originX = normal?.centerX ?? 0;
  const originY = normal?.centerY ?? 0;
  const normalColor = tableColorOf(state, template.textColor) ?? 'white';
  const hitColor = tableColorOf(state, template.textHitColor) ?? normalColor;
  // 1.1.141.3 0x69d250 / 0x69793e..0x69795a: SELBTN.nnn.{MOJI_SHADOW_COLOR, MOJI_FUCHI_COLOR, ...}
  // default to -1 (inherit MWND palette); SELBTN.nnn.LINE_WIDTH is multi-column X-stride (0x5c1dc7),
  // NOT text wrap width.
  const messageColors = {
    shadow: state.messageColors?.shadow ?? 'black',
    fuchi: state.messageColors?.fuchi ?? 'black',
  };
  const buildSelbtnTextShadow = (shadowIdx: number, fuchiIdx: number): string => {
    const shadowCol = shadowIdx >= 0 ? tableColorOf(state, shadowIdx) : messageColors.shadow;
    const fuchiCol = fuchiIdx >= 0 ? tableColorOf(state, fuchiIdx) : messageColors.fuchi;
    return siglusSelectionTextShadow(shadowCol, fuchiCol);
  };
  const normalShadow = buildSelbtnTextShadow(template.textShadowColor, template.textFuchiColor);
  const hitShadow =
    buildSelbtnTextShadow(
      template.textHitShadowColor >= 0 ? template.textHitShadowColor : template.textShadowColor,
      template.textHitFuchiColor >= 0 ? template.textHitFuchiColor : template.textFuchiColor,
    ) || normalShadow;
  const wrapStyle = `white-space:pre;text-align:${template.textAlignX === 1 ? 'center' : template.textAlignX === 2 ? 'right' : 'left'}`;
  const labelAnchorX = originX + template.textX;
  const labelAnchorY = originY + template.textY;
  const labelTx = template.textAlignX === 1 ? '-50%' : template.textAlignX === 2 ? '-100%' : '0%';
  const labelTy = template.textAlignY === 1 ? '-50%' : template.textAlignY === 2 ? '-100%' : '0%';
  const usePositionedLabel = Boolean(normal);
  const hitRects: SiglusSelectionHitRect[] = [];
  for (const {item, x, y} of placements) {
    const presentation = selbtnPresentation(item.dispFlag);
    if (presentation === 'hidden') continue;
    const isDisabled = presentation === 'disabled';
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = isDisabled;
    button.dataset.siglusChoice = String(item.index);
    button.style.cssText = `position:absolute;left:${x - originX}px;top:${y - originY}px;width:${itemWidth}px;height:${itemHeight}px;padding:0;border:0;background:transparent;cursor:${isDisabled ? 'default' : 'pointer'};pointer-events:auto;overflow:hidden`;
    let bgCanvas: HTMLCanvasElement | undefined;
    const paintState = (graphic: Graphic | undefined, spec: ButtonActionState) => {
      if (!bgCanvas) return;
      const hidden = spec.cutOffset < 0;
      const ctx = bgCanvas.getContext('2d');
      ctx?.clearRect(0, 0, itemWidth, itemHeight);
      bgCanvas.hidden = hidden;
      if (!hidden && graphic) ctx?.drawImage(graphic.image, 0, 0);
      bgCanvas.style.translate = spec.dx || spec.dy ? `${spec.dx}px ${spec.dy}px` : '';
      bgCanvas.style.opacity = hidden ? '0' : spec.alpha < 255 ? String(spec.alpha / 255) : '';
      const b = 1 + spec.bright / 255 - spec.dark / 255;
      bgCanvas.style.filter =
        Math.abs(b - 1) > 0.005 ? `brightness(${Math.max(0, b).toFixed(3)})` : '';
    };
    if (normal) {
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = itemWidth;
      bgCanvas.height = itemHeight;
      bgCanvas.style.cssText = 'position:absolute;inset:0;pointer-events:none';
      paintState(
        isDisabled ? disabled : normal,
        isDisabled ? actionStates.disable : actionStates.normal,
      );
      button.append(bgCanvas);
    } else {
      button.style.background = 'rgba(20, 28, 48, 0.88)';
      button.style.border = '2px solid rgba(255, 255, 255, 0.65)';
      button.style.borderRadius = '8px';
    }
    const itemNormalColor =
      (item.colorMode >= 0 ? tableColorOf(state, item.colorMode) : undefined) ?? normalColor;
    const label = document.createElement('span');
    const hitLeft = x - originX;
    const hitTop = y - originY;
    if (!isDisabled)
      hitRects.push({
        index: item.index,
        left: hitLeft,
        top: hitTop,
        width: itemWidth,
        height: itemHeight,
      });
    label.textContent = item.text;
    label.style.cssText = usePositionedLabel
      ? `position:absolute;left:${labelAnchorX}px;top:${labelAnchorY}px;transform:translate(${labelTx},${labelTy});font-size:${template.fontSize}px;line-height:1;color:${itemNormalColor};pointer-events:none;${wrapStyle}`
      : `position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:${template.fontSize}px;color:${itemNormalColor};text-shadow:0 2px 4px rgba(0,0,0,0.85);pointer-events:none;${wrapStyle}`;
    if (normalShadow) label.style.textShadow = normalShadow;
    label.style.fontFamily = state.message?.style?.fontFamily ?? '';
    button.append(label);
    if (!isDisabled) {
      button.addEventListener('pointerenter', () => {
        if (siglusGameNow(state as unknown as SiglusClockState) < (state.selectionOpenUntil ?? 0)) return;
        state.selectionHoveredIndex = item.index;
        onHover?.();
        paintState(hover, actionStates.hit);
        label.style.color = hitColor;
        if (hitShadow) label.style.textShadow = hitShadow;
      });
      button.addEventListener('pointerleave', () => {
        if (state.selectionHoveredIndex === item.index) state.selectionHoveredIndex = undefined;
        paintState(normal, actionStates.normal);
        label.style.color = itemNormalColor;
        label.style.textShadow = normalShadow;
      });
      button.addEventListener('pointerdown', () => {
        if (siglusGameNow(state as unknown as SiglusClockState) < (state.selectionOpenUntil ?? 0)) return;
        paintState(pressed, actionStates.push);
        label.style.color = hitColor;
        if (hitShadow) label.style.textShadow = hitShadow;
      });
      button.addEventListener('pointerup', () => {
        if (siglusGameNow(state as unknown as SiglusClockState) < (state.selectionOpenUntil ?? 0)) return;
        paintState(hover, actionStates.hit);
        label.style.color = hitColor;
        if (hitShadow) label.style.textShadow = hitShadow;
      });
      button.addEventListener('click', (event) => {
        if (siglusGameNow(state as unknown as SiglusClockState) < (state.selectionOpenUntil ?? 0)) return;
        event.stopPropagation();
        onChoose(item.index);
      });
    }
    layer.append(button);
  }
  state.selectionLayer = layer;
  state.selectionHitRects = hitRects;
  state.stage.append(layer);
  // Native tick (0x5c19ba): while the open counter (+0x1ac) is positive,
  // all input (hover/push/cancel) is ignored until the open anime ends.
  state.selectionOpenUntil =
    animate && template.openAnime[0] > 0 && template.openAnime[1] > 0
      ? siglusGameNow(state as unknown as SiglusClockState) + template.openAnime[1]
      : 0;
  if (
    animate &&
    template.openAnime[0] > 0 &&
    template.openAnime[1] > 0 &&
    typeof layer.animate === 'function'
  ) {
    const [openType, openDuration] = template.openAnime;
    const buttons = [...layer.querySelectorAll('button')];
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i]!;
      const {keyframes, delay} = selectionOpenAnimation(
        openType,
        i,
        buttons.length,
        state.width,
        state.height,
      );
      btn.animate(keyframes, {
        duration: openDuration,
        delay,
        // Native open type 1 alpha is linear (idiv at 0x5c0d26); the
        // sliding types use quadratic ease-out doubles (0x5c0dfc).
        easing: openType === 1 ? 'linear' : 'ease-out',
        fill: 'backwards',
      });
    }
    const back = layer.firstElementChild as HTMLElement | null;
    if (back && back.tagName === 'CANVAS') {
      back.animate([{opacity: 0}, {opacity: 1}], {
        duration: openDuration,
        easing: 'ease-out',
      });
    }
  }
}

/** MSGBK backlog text-shadow: 8-direction fuchi plus an optional hard shadow. */
export function siglusHistoryTextShadow(fuchi: string, shadow?: string): string {
  return (
    `1px 0 0 ${fuchi},-1px 0 0 ${fuchi},0 1px 0 ${fuchi},0 -1px 0 ${fuchi},1px 1px 0 ${fuchi},-1px 1px 0 ${fuchi},1px -1px 0 ${fuchi},-1px -1px 0 ${fuchi}` +
    (shadow ? `,2px 2px 0 ${shadow}` : '')
  );
}

export interface SiglusHistoryLayout {
  backdrop?: string;
  filterFile?: string;
  filterMargin: number[];
  filterColor: number[];
  windowPos: number[];
  windowSize: number[];
  dispMargin: number[];
  columns: number;
  rows: number;
  letterSpace: number;
  lineSpace: number;
  fontSize: number;
  textLeft: number;
  scrollWidth: number;
  scrollHeight: number;
  textColor: string;
  activeTextColor: string;
  fuchiColor: string;
  shadowColor?: string;
  activeFuchiColor: string;
  activeShadowColor?: string;
  normalShadow: string;
  activeShadow: string;
  msgClickAction: number;
  msgBackInsertNl: boolean;
}

/**
 * MSGBK config resolution with the native preset defaults from
 * init_default 0x6979b1..0x697ab0 (WINDOW_POS 10,10; WINDOW_SIZE
 * 780,580; DISP_MARGIN 20; MESSAGE_POS 30; MOJI_CNT 20,15;
 * MOJI_SIZE 24; MOJI_SPACE -1,10; ACTIVE_MOJI_COLOR 7), parsed with
 * the native %d grammar via parseNumbers/parseNativeInt.
 * The MSGBK color fields carry their own presets (MOJI_COLOR 1 at
 * 0x697a47, MOJI_SHADOW_COLOR 0 at 0x697a51, MOJI_FUCHI_COLOR 0 at
 * 0x697a5b, ACTIVE_MOJI_COLOR 7 at 0x697a65, ACTIVE_MOJI_SHADOW_COLOR 0
 * at 0x697a6f, ACTIVE_MOJI_FUCHI_COLOR 0 at 0x697a79). The global
 * MWND.{MOJI,SHADOW,FUCHI}_COLOR palette is the fallback for absent
 * MSGBK color keys (when a Gameexe defines MWND.{MOJI,FUCHI,SHADOW}_COLOR
 * without MSGBK color keys), while the MSGBK presets apply when MWND keys are absent
 * too. Active outline/shadow fields inherit the resolved normal
 * outline/shadow when absent. FILTER_COLOR is a zero-initialized packed
 * dword (+0xa4c914): preset [0,0,0,0], and each %d component is
 * truncated to a byte by the loader pack (0x69f89a).
 */
export function siglusHistoryLayout(
  config: ReadonlyMap<string, string>,
  resolveColor: (index: number) => string | undefined,
): SiglusHistoryLayout {
  const quoted = (key: string) => config.get(key)?.split('"')[1];
  const numbers = (key: string, fallback: number[]) => parseNumbers(config, key, fallback);
  const num = (key: string, fallback: number) => parseNativeInt(config.get(key), fallback);
  const windowPos = numbers('MSGBK.WINDOW_POS', [10, 10]);
  const windowSize = numbers('MSGBK.WINDOW_SIZE', [780, 580]);
  const filterMargin = numbers('MSGBK.FILTER_MARGIN', [0, 0, 0, 0]);
  const filterColor = numbers('MSGBK.FILTER_COLOR', [0, 0, 0, 0]).map((v) => v & 0xff);
  const dispMargin = numbers('MSGBK.DISP_MARGIN', [20, 20, 20, 20]);
  const [columns = 20, rows = 15] = numbers('MSGBK.MOJI_CNT', [20, 15]);
  const [letterSpace = -1, lineSpace = 10] = numbers('MSGBK.MOJI_SPACE', [-1, 10]);
  const fontSize = num('MSGBK.MOJI_SIZE', 24);
  const textLeft = num('MSGBK.MESSAGE_POS', 30);
  const defaultMwndPrefix = `MWND.${String(num('MWND.DEFAULT_MWND_NO', 0)).padStart(3, '0')}.`;
  const mwndMojiColor = num('MWND.MOJI_COLOR', 1);
  const mwndFuchiColor = num('MWND.FUCHI_COLOR', 0);
  const mwndShadowColor = num('MWND.SHADOW_COLOR', 0);
  const msgbkMojiIdx = num('MSGBK.MOJI_COLOR', mwndMojiColor);
  const msgbkFuchiIdx = num('MSGBK.MOJI_FUCHI_COLOR', mwndFuchiColor);
  const msgbkShadowIdx = num('MSGBK.MOJI_SHADOW_COLOR', mwndShadowColor);
  // Native SiglusEngine <= 1.1.137.0 (e.g., 0x5cead6..0x5ceafa) ignored
  // MSGBK.MOJI_*_COLOR and rendered backlog text using MWND.{MOJI,SHADOW,FUCHI}_COLOR,
  // whereas 1.1.141.3 (0x5dddd3) wired MSGBK.MOJI_*_COLOR. When a Gameexe leaves
  // all three MSGBK color indices identical (e.g., 1/1/1 black-on-black) while
  // MWND defines distinct fill/outline colors, fall back to MWND's palette.
  const degenerateMsgbkTriple =
    config.has('MSGBK.MOJI_COLOR') &&
    msgbkMojiIdx === msgbkFuchiIdx &&
    msgbkMojiIdx === msgbkShadowIdx &&
    mwndMojiColor !== mwndFuchiColor;
  const textColor = resolveColor(num('MSGBK.MOJI_COLOR', mwndMojiColor)) ?? 'white';
  const activeTextColor = resolveColor(num('MSGBK.ACTIVE_MOJI_COLOR', 7)) ?? textColor;
  const fuchiColor = resolveColor(num('MSGBK.MOJI_FUCHI_COLOR', mwndFuchiColor)) ?? 'black';
  const shadowColor = resolveColor(num('MSGBK.MOJI_SHADOW_COLOR', mwndShadowColor));
  const activeFuchiRaw = config.get('MSGBK.ACTIVE_MOJI_FUCHI_COLOR');
  const activeFuchiColor =
    activeFuchiRaw !== undefined
      ? (resolveColor(num('MSGBK.ACTIVE_MOJI_FUCHI_COLOR', 0)) ?? fuchiColor)
      : fuchiColor;
  const activeShadowRaw = config.get('MSGBK.ACTIVE_MOJI_SHADOW_COLOR');
  const activeShadowColor =
    activeShadowRaw !== undefined
      ? (resolveColor(num('MSGBK.ACTIVE_MOJI_SHADOW_COLOR', 0)) ?? shadowColor)
      : shadowColor;
  const effectiveTextColor = degenerateMsgbkTriple
    ? (resolveColor(mwndMojiColor) ?? textColor)
    : textColor;
  const effectiveFuchiColor = degenerateMsgbkTriple
    ? (resolveColor(mwndFuchiColor) ?? fuchiColor)
    : fuchiColor;
  const effectiveShadowColor = degenerateMsgbkTriple
    ? (resolveColor(mwndShadowColor) ?? shadowColor)
    : shadowColor;
  const effectiveActiveTextColor =
    resolveColor(num('MSGBK.ACTIVE_MOJI_COLOR', 7)) ?? effectiveTextColor;
  const normalShadow = siglusHistoryTextShadow(effectiveFuchiColor, effectiveShadowColor);
  const activeShadow = siglusHistoryTextShadow(activeFuchiColor, activeShadowColor);
  // 1.1.141.3 0x69d250: MSGBK.MSG_CLICK_ACTION (0=none, 1=replay voice, 2=load checkpoint).
  const msgClickAction = num('MSGBK.MSG_CLICK_ACTION', 0);
  // Native SiglusEngine places the speaker name at MSGBK.MESSAGE_POS inside the message
  // column (above the dialogue when MWND.nnn.MSG_BACK_INSERT_NL != 0, default 1).
  const msgBackInsertNl = num(defaultMwndPrefix + 'MSG_BACK_INSERT_NL', 1) !== 0;
  const [ww = 780, wh = 580] = windowSize;
  // Native MSGBK.DISP_MARGIN is C_rect(left, top, right, bottom) (0x6940ca ->
  // 0x531c80 -> [ebx+0xe4..0xf0] used as left/top/right/bottom at 0x5d01ab..0x5d020d).
  const [left = 20, top = 20, right = 20, bottom = 20] = dispMargin;
  const scrollHeight = Math.max(100, wh - top - bottom);
  const scrollWidth = Math.min(
    Math.max(100, ww - left - right),
    textLeft + columns * (fontSize + letterSpace),
  );
  return {
    backdrop: quoted('MSGBK.BACK_FILE'),
    filterFile: quoted('MSGBK.FILTER_FILE'),
    filterMargin,
    filterColor,
    windowPos,
    windowSize,
    dispMargin,
    columns,
    rows,
    letterSpace,
    lineSpace,
    fontSize,
    textLeft,
    scrollWidth,
    scrollHeight,
    textColor: effectiveTextColor,
    activeTextColor:
      effectiveActiveTextColor === activeTextColor ? activeTextColor : effectiveActiveTextColor,
    fuchiColor: effectiveFuchiColor,
    shadowColor: effectiveShadowColor,
    activeFuchiColor,
    activeShadowColor,
    normalShadow,
    activeShadow,
    msgClickAction,
    msgBackInsertNl,
  };
}

/** MSGBK slider track: thumb travels inside [from, to] (bottom edge at `to`). */
export function siglusHistorySliderTrack(
  thumbHeight: number,
  from: number,
  to: number,
): {trackHeight: number; travel: number} {
  const trackHeight = Math.max(thumbHeight, to - from);
  return {trackHeight, travel: Math.max(0, trackHeight - thumbHeight)};
}

/** Thumb top for a scroll position; rests at the bottom (travel) when single-page. */
export function siglusHistorySliderTop(
  scrollTop: number,
  scrollLimit: number,
  travel: number,
): number {
  return scrollLimit > 0 ? (scrollTop / scrollLimit) * travel : travel;
}

/** Native history scroll offset clamp: scrollTop stays inside [0, limit]. */
export function siglusClampHistoryScroll(scrollTop: number, scrollLimit: number): number {
  const limit = Number.isFinite(scrollLimit) ? Math.max(0, scrollLimit) : 0;
  const value = Number.isFinite(scrollTop) ? scrollTop : 0;
  return Math.max(0, Math.min(limit, value));
}

export async function siglusShowHistory(
  state: SiglusDisplayUiState,
  entries: readonly SiglusHistoryEntry[],
  play: (entry?: SiglusHistoryEntry, sound?: number) => void,
  canJump: (entry: SiglusHistoryEntry) => boolean,
  focus?: SiglusHistoryEntry,
): Promise<SiglusHistoryEntry | undefined> {
  const config = configOf(state);
  const files = filesOf(state);
  const signal = signalOf(state);
  const quoted = (key: string) => config.get(key)?.split('"')[1];
  // Native 1.1.141.3 0x6979b1..0x697ab0 presets & 0x69f289..0x69f650 %d parser (0x6be460).
  const numbers = (key: string, fallback: number[]) => parseNumbers(config, key, fallback);
  const num = (key: string, fallback: number) => parseNativeInt(config.get(key), fallback);
  const layout = siglusHistoryLayout(config, (index) => tableColorOf(state, index));
  const backdrop = layout.backdrop;
  if (!backdrop) return;
  const overlay = document.createElement('div');
  overlay.dataset.siglusHistory = '';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Message history');
  const [x, y] = layout.windowPos;
  // Overlay covers the full stage so full-screen BACK_FILE/FILTER_FILE and
  // bottom-edge CLOSE_BTN are never clipped by MSGBK.WINDOW_SIZE (e.g. 1920x980).
  overlay.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:auto';
  const filterFile = layout.filterFile;
  if (filterFile && files.has(`g00/${filterFile.toLowerCase()}.g00`)) {
    const filterFrame = await graphicOf(state, filterFile);
    const filterOff = computeSpriteOffset(0, 0, filterFrame);
    const [fl, ft] = layout.filterMargin;
    const filterCanvas = nodeOf(state, filterFrame);
    filterCanvas.dataset.siglusHistoryFilter = '';
    filterCanvas.style.left = `${filterOff.left + (fl ?? 0)}px`;
    filterCanvas.style.top = `${filterOff.top + (ft ?? 0)}px`;
    filterCanvas.style.pointerEvents = 'none';
    const filterColor = layout.filterColor;
    filterCanvas.style.opacity = String(Math.max(0, Math.min(255, filterColor[3] ?? 255)) / 255);
    overlay.append(filterCanvas);
  }
  const backFrame = await graphicOf(state, backdrop);
  const backOff = computeSpriteOffset(0, 0, backFrame);
  const backCanvas = nodeOf(state, backFrame);
  backCanvas.style.left = `${backOff.left}px`;
  backCanvas.style.top = `${backOff.top}px`;
  backCanvas.style.pointerEvents = 'none';
  overlay.append(backCanvas);
  const [left, top, , bottom] = layout.dispMargin;
  const [, wh = 580] = layout.windowSize;
  const {letterSpace, lineSpace, fontSize, textLeft} = layout;
  const textColor = layout.textColor;
  const activeTextColor = layout.activeTextColor;
  const normalShadow = layout.normalShadow;
  const activeShadow = layout.activeShadow;
  const scrollHeight = layout.scrollHeight;
  const scrollWidth = layout.scrollWidth;
  // Clip the scrollable history strictly to the message-back content rect
  // (WINDOW_POS + DISP_MARGIN, WINDOW_SIZE - margins). The viewport is an
  // explicit overflow:hidden box so rows, text shadows and positioned item
  // buttons cannot paint outside the MSGBK message-back rectangle.
  const clip = document.createElement('div');
  clip.dataset.siglusHistoryClip = '';
  clip.style.cssText = `position:absolute;left:${x! + left!}px;top:${y! + top!}px;width:${scrollWidth}px;height:${scrollHeight}px;overflow:hidden`;
  const scroll = document.createElement('div');
  scroll.style.cssText = `position:absolute;inset:0;overflow:auto;scrollbar-width:none;user-select:text;color:${textColor};text-shadow:${normalShadow};font-size:${fontSize}px;line-height:${fontSize + lineSpace!}px;letter-spacing:${letterSpace}px`;
  scroll.style.fontFamily = state.message?.style?.fontFamily ?? '';
  clip.append(scroll);
  overlay.append(clip);
  const loadButtonSpec = async (kind: string) => {
    const key = 'MSGBK_ITEM.' + kind + '.';
    const file = quoted(key + 'FILE');
    if (!file || !files.has(`g00/${file.toLowerCase()}.g00`)) return undefined;
    const [bx, by] = numbers(key + 'POS', [0, 0]);
    const actionRaw = config.get(key + 'ACTION');
    // MSGBK_ITEM button ACTION fields preset to 0 (init stores at
    // 0x697b04 for SLIDER; the BUTTON.ACTION.000 template when defined):
    // an absent ACTION key selects template 0, not the legacy cuts.
    const actionStates = parseButtonActionStates(
      config,
      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,
    );
    const count = await resourceCountOf(state, file);
    const cuts: Graphic[] = [];
    for (let c = 0; c < Math.min(count, 8); c++) cuts.push(await graphicOf(state, file, c));
    const frame = cuts[0]!;
    return {
      key,
      bx: bx!,
      by: by!,
      frame,
      cuts,
      actionStates,
      se: num(key + 'SE', -1),
    };
  };
  const buildHistoryButton = (
    spec: NonNullable<Awaited<ReturnType<typeof loadButtonSpec>>>,
    label: string,
    action: () => void,
  ) => {
    const offset = computeSpriteOffset(spec.bx, spec.by, spec.frame);
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.style.cssText = `position:absolute;left:${offset.left}px;top:${offset.top}px;width:${spec.frame.width}px;height:${spec.frame.height}px;padding:0;border:0;background:none;cursor:pointer`;
    const canvas = nodeOf(state, spec.frame);
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    const paint = (st: ButtonActionState) => {
      const hidden = st.cutOffset < 0;
      const g = spec.cuts[Math.max(0, Math.min(spec.cuts.length - 1, st.cutOffset))] ?? spec.frame;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = hidden;
      if (!hidden) ctx.drawImage(g.image, 0, 0);
      canvas.style.translate = st.dx || st.dy ? `${st.dx}px ${st.dy}px` : '';
      canvas.style.opacity = hidden ? '0' : st.alpha < 255 ? String(st.alpha / 255) : '';
      const brightness = 1 + st.bright / 255 - st.dark / 255;
      canvas.style.filter =
        Math.abs(brightness - 1) > 0.005
          ? `brightness(${Math.max(0, brightness).toFixed(3)})`
          : '';
    };
    button.addEventListener('pointerenter', () => {
      paint(spec.actionStates.hit);
      if (spec.se >= 0) state.onButtonSound?.(spec.se, 'hit');
    });
    button.addEventListener('pointerleave', () => paint(spec.actionStates.normal));
    button.addEventListener('pointerdown', (event) => {
      paint(spec.actionStates.push);
      if (event.button === 0 && spec.se >= 0) state.onButtonSound?.(spec.se, 'push');
    });
    button.addEventListener('pointerup', () => paint(spec.actionStates.hit));
    button.append(canvas);
    button.onclick = (event) => {
      event.stopPropagation();
      play(undefined, spec.se);
      action();
    };
    return button;
  };
  const makeButton = async (kind: string, label: string, action: () => void) => {
    const spec = await loadButtonSpec(kind);
    return spec ? buildHistoryButton(spec, label, action) : undefined;
  };
  const loadSeparator = async (key: string) => {
    const name = quoted(key);
    return name && files.has(`g00/${name.toLowerCase()}.g00`) ? graphicOf(state, name) : undefined;
  };
  const separator = await loadSeparator('MSGBK.SEPARATOR_FILE');
  const separatorTop = await loadSeparator('MSGBK.SEPARATOR_TOP_FILE');
  const separatorBottom = await loadSeparator('MSGBK.SEPARATOR_BOTTOM_FILE');
  if (separatorTop && entries.length) {
    const line = nodeOf(state, separatorTop);
    line.style.position = 'relative';
    scroll.append(line);
  }
  const replaySpec = await loadButtonSpec('KOE_BTN');
  const jumpSpec = await loadButtonSpec('LOAD_BTN');
  const msgClickAction = layout.msgClickAction;
  const msgBackInsertNl = layout.msgBackInsertNl;
  let closeHistory: (entry?: SiglusHistoryEntry) => void = () => {};
  let focusedRow: HTMLElement | undefined;
  // Native calc_msg_pos (1.1.141.3 0x5e4df7): without MSGBK.SEPARATOR_FILE,
  // consecutive entries advance by entry height + MSGBK.MOJI_SIZE. Because CSS
  // line-height (fontSize + lineSpace) already reserves lineSpace after the
  // last line, the extra gap between entries is max(0, fontSize - lineSpace).
  const entryGap = Math.max(0, fontSize - lineSpace!);
  const topLead = Math.max(0, Math.floor(lineSpace! / 2));
  for (const [entryIndex, entry] of entries.entries()) {
    const row = document.createElement('div');
    const rowSpacing = separator
      ? 'padding:6px 0'
      : `${entryIndex === 0 ? `padding-top:${topLead}px;` : ''}${entryIndex < entries.length - 1 ? `margin-bottom:${entryGap}px` : ''}`;
    row.style.cssText = `position:relative;white-space:pre-wrap;overflow-wrap:anywhere${rowSpacing ? `;${rowSpacing}` : ''}`;
    row.dataset.siglusHistoryEntry = '';
    if (msgClickAction === 1 && entry.voices.length) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', (event) => {
        event.stopPropagation();
        play(entry, replaySpec?.se ?? -1);
      });
    } else if (msgClickAction === 2 && canJump(entry)) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', (event) => {
        event.stopPropagation();
        closeHistory(entry);
      });
    }
    if (activeTextColor !== textColor || activeShadow !== normalShadow) {
      row.addEventListener('pointerenter', () => {
        if (activeTextColor !== textColor) row.style.color = activeTextColor;
        if (activeShadow !== normalShadow) row.style.textShadow = activeShadow;
      });
      row.addEventListener('pointerleave', () => {
        row.style.color = '';
        row.style.textShadow = '';
      });
    }
    let name: HTMLElement | undefined;
    if (entry.name) {
      name = document.createElement(msgBackInsertNl ? 'div' : 'span');
      name.dataset.siglusHistorySpeaker = '';
      name.style.cssText = msgBackInsertNl ? `margin-left:${textLeft}px` : '';
      name.textContent = entry.name;
    }
    const contentWidth = Math.max(0, scrollWidth - textLeft);
    const rawLines = layoutSiglusHistoryLines(entry.text, contentWidth, fontSize, letterSpace);
    const lines = rawLines.map((line) =>
      line.pieces.length && line.pieces.every((piece) => piece.image) ? {...line, indent: 0} : line,
    );
    const entryPieces = lines.flatMap((line) => line.pieces);
    const imageOnlyEntry = entryPieces.length > 0 && entryPieces.every((piece) => piece.image);
    const body = document.createElement('div');
    body.dataset.siglusHistoryText = '';
    body.style.cssText = `position:relative;margin-left:${textLeft}px;min-height:${imageOnlyEntry ? 0 : fontSize + lineSpace!}px`;
    if (name && !msgBackInsertNl) body.append(name);
    for (const line of lines) {
      const imageOnlyLine = line.pieces.length > 0 && line.pieces.every((piece) => piece.image);
      const lineNode = document.createElement('div');
      lineNode.dataset.siglusHistoryLine = '';
      lineNode.style.cssText = `position:relative;white-space:pre-wrap;overflow-wrap:anywhere${line.indent > 0 ? `;margin-left:${line.indent}px` : ''}${imageOnlyLine ? ';line-height:0' : ''}`;
      for (const {text, ruby, image, imageX} of line.pieces) {
        if (image) {
          // Native backlog image entry (0x680ee0): drawn graphic, not text.
          let imageNode: HTMLElement | undefined;
          try {
            imageNode = nodeOf(state, await graphicOf(state, image));
          } catch {
            imageNode = undefined;
          }
          if (imageNode) {
            imageNode.dataset.siglusHistoryImage = '';
            imageNode.style.position = 'relative';
            imageNode.style.left = '0px';
            imageNode.style.top = '0px';
            // Keep image rows from growing a text descender gap or an
            // empty-line box: the graphic itself supplies the row height.
            imageNode.style.display = 'inline-block';
            imageNode.style.verticalAlign = 'top';
            if (imageX) imageNode.style.marginLeft = `${imageX}px`;
            lineNode.append(imageNode);
            continue;
          }
          if (!text) continue;
        }
        if (!ruby) lineNode.append(text);
        else {
          const annotation = document.createElement('ruby');
          const reading = document.createElement('rt');
          reading.textContent = ruby;
          annotation.append(text, reading);
          lineNode.append(annotation);
        }
      }
      body.append(lineNode);
    }
    // Native C_elm_msg_back::calc_msg_pos (0x5e4df7): KOE_BTN and LOAD_BTN are
    // anchored to the top of the entry (the speaker line when MSG_BACK_INSERT_NL
    // puts the name on its own line), offset horizontally from MSGBK.MESSAGE_POS.
    let buttonAnchor: HTMLElement | undefined;
    if (
      name &&
      msgBackInsertNl &&
      ((replaySpec && entry.voices.length) || (jumpSpec && canJump(entry)))
    ) {
      buttonAnchor = document.createElement('div');
      buttonAnchor.dataset.siglusHistoryButtons = '';
      buttonAnchor.style.cssText = `position:relative;margin-left:${textLeft}px;height:0`;
    }
    const buttonHost = buttonAnchor ?? body;
    if (replaySpec && entry.voices.length) {
      const button = buildHistoryButton(replaySpec, 'Replay history voice', () => {});
      button.onclick = (event) => {
        event.stopPropagation();
        play(entry, replaySpec.se);
      };
      buttonHost.append(button);
    }
    if (jumpSpec && canJump(entry)) {
      const button = buildHistoryButton(jumpSpec, 'Resume from this message', () =>
        closeHistory(entry),
      );
      if (entry === focus) button.dataset.historySelected = '';
      buttonHost.append(button);
    }
    if (entry === focus) focusedRow = row;
    if (name && msgBackInsertNl) {
      if (buttonAnchor) row.append(buttonAnchor, name, body);
      else row.append(name, body);
    } else row.append(body);
    const rowSep = entryIndex < entries.length - 1 ? separator : (separatorBottom ?? separator);
    if (rowSep) {
      const line = nodeOf(state, rowSep);
      line.style.position = 'relative';
      row.append(line);
    }
    scroll.append(row);
  }
  let syncSlider: (() => void) | undefined;
  const scrollLimit = () => scroll.scrollHeight - scroll.clientHeight;
  const clampScrollTop = (value: number) => siglusClampHistoryScroll(value, scrollLimit());
  const setScrollTop = (value: number) => {
    scroll.scrollTop = clampScrollTop(value);
    syncSlider?.();
  };
  // Keep the native ScrollBy call path for keyboard/wheel step navigation
  // while explicitly clamping the resulting offset (the browser clamps
  // scrollTop already, but plain-object test doubles and mixed-size
  // histories still need the deterministic bound).
  const applyScrollDelta = (delta: number) => {
    const before = scroll.scrollTop;
    const target = clampScrollTop(before + delta);
    if (typeof scroll.scrollBy === 'function') scroll.scrollBy(0, delta);
    if (scroll.scrollTop !== target) scroll.scrollTop = target;
    syncSlider?.();
  };
  const step = (direction: number) => applyScrollDelta(direction * (fontSize + lineSpace!));
  const sliderFile = quoted('MSGBK_ITEM.SLIDER.FILE');
  if (sliderFile && files.has(`g00/${sliderFile.toLowerCase()}.g00`)) {
    const [sx, from, to] = numbers('MSGBK_ITEM.SLIDER.POS', [0, 0, 0]);
    const thumb = await graphicOf(state, sliderFile);
    // Native MSGBK_ITEM.SLIDER creates a button object (0x5e29e3: ACTION ->
    // +0x2bc, SE -> +0x2c0, presets 0 at 0x697b04/0x697b13; loader stores at
    // 0x69fb3f/0x69fb74): the thumb paints BUTTON.ACTION template states
    // and plays the SE on hover/press like the other MSGBK_ITEM buttons.
    const sliderActionRaw = config.get('MSGBK_ITEM.SLIDER.ACTION');
    const sliderActionStates = parseButtonActionStates(
      config,
      sliderActionRaw !== undefined ? parseNativeInt(sliderActionRaw, -1) : 0,
    );
    const sliderSe = parseNativeInt(config.get('MSGBK_ITEM.SLIDER.SE'), 0);
    const sliderCuts: Graphic[] = [thumb];
    try {
      const sliderCount = await resourceCountOf(state, sliderFile);
      for (let c = 1; c < Math.min(sliderCount, 8); c++)
        sliderCuts.push(await graphicOf(state, sliderFile, c));
    } catch {
      // Plain-object doubles may stub graphic without a resource reader;
      // the thumb then stays on cut 0 (paint clamps to the loaded cuts).
    }
    const {trackHeight, travel} = siglusHistorySliderTrack(thumb.height, from!, to!);
    const track = document.createElement('div');
    track.style.cssText = `position:absolute;left:${sx! - thumb.centerX}px;top:${from! - thumb.centerY}px;width:${thumb.width}px;height:${trackHeight}px;touch-action:none`;
    const icon = nodeOf(state, thumb);
    icon.style.left = '0';
    icon.style.top = '0';
    let paintedSliderCut: Graphic | undefined;
    const paintSliderThumb = (spec: ButtonActionState) => {
      const hidden = spec.cutOffset < 0;
      const cutIndex = hidden
        ? 0
        : Math.max(0, Math.min(sliderCuts.length - 1, spec.cutOffset));
      const cut = sliderCuts[cutIndex] ?? thumb;
      if (hidden) {
        if (paintedSliderCut !== undefined) {
          paintedSliderCut = undefined;
          const ctx = icon.getContext?.('2d');
          if (ctx) ctx.clearRect(0, 0, icon.width, icon.height);
        }
      } else if (cut !== paintedSliderCut) {
        paintedSliderCut = cut;
        const ctx = icon.getContext?.('2d');
        if (ctx) {
          ctx.clearRect(0, 0, icon.width, icon.height);
          ctx.drawImage(cut.image, 0, 0);
        }
      }
      icon.hidden = hidden;
      icon.style.translate = spec.dx || spec.dy ? `${spec.dx}px ${spec.dy}px` : '';
      icon.style.opacity = hidden
        ? '0'
        : spec.alpha < 255
          ? String(spec.alpha / 255)
          : '';
      const brightness = 1 + spec.bright / 255 - spec.dark / 255;
      icon.style.filter =
        Math.abs(brightness - 1) > 0.005
          ? `brightness(${Math.max(0, brightness).toFixed(3)})`
          : '';
    };
    track.addEventListener('pointerenter', () => {
      paintSliderThumb(sliderActionStates.hit);
      if (sliderSe >= 0) state.onButtonSound?.(sliderSe, 'hit');
    });
    track.addEventListener('pointerleave', () => paintSliderThumb(sliderActionStates.normal));
    track.addEventListener('pointerup', () => paintSliderThumb(sliderActionStates.hit));
    const update = () => {
      const limit = scroll.scrollHeight - scroll.clientHeight;
      // Native MSGBK slider bounds thumb inside [from, to] (bottom edge at `to`,
      // never overlapping MSG_DOWN_BTN) and rests at bottom for newest entries.
      const top = clampScrollTop(scroll.scrollTop);
      icon.style.top = `${siglusHistorySliderTop(top, limit, travel)}px`;
    };
    syncSlider = update;
    const move = (event: PointerEvent) => {
      if (!track.hasPointerCapture(event.pointerId)) return;
      const bounds = track.getBoundingClientRect();
      const raw = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0;
      const position = Math.max(0, Math.min(1, raw));
      const limit = scroll.scrollHeight - scroll.clientHeight;
      const next = ((position * trackHeight - thumb.height / 2) / Math.max(1, travel)) * limit;
      scroll.scrollTop = clampScrollTop(next);
      update();
    };
    track.onpointerdown = (event) => {
      event.stopPropagation();
      paintSliderThumb(sliderActionStates.push);
      if (event.button === 0 && sliderSe >= 0) state.onButtonSound?.(sliderSe, 'push');
      track.setPointerCapture(event.pointerId);
      move(event);
    };
    track.onpointermove = move;
    scroll.addEventListener('scroll', update);
    track.append(icon);
    overlay.append(track);
    queueMicrotask(update);
  }
  const up = await makeButton('MSG_UP_BTN', 'Scroll history up', () => step(-1));
  const down = await makeButton('MSG_DOWN_BTN', 'Scroll history down', () => step(1));
  if (up) overlay.append(up);
  if (down) overlay.append(down);
  signal.throwIfAborted();
  const close = await makeButton('CLOSE_BTN', 'Close message history', () => closeHistory());
  if (close) overlay.append(close);
  return new Promise<SiglusHistoryEntry | undefined>((resolve, reject) => {
    const finish = (entry?: SiglusHistoryEntry) => {
      signal.removeEventListener('abort', abort);
      preserveStageFocusOf(state, () => overlay.remove());
      resolve(entry);
    };
    const abort = () => {
      overlay.remove();
      reject(signal.reason);
    };
    closeHistory = finish;
    signal.addEventListener('abort', abort, {once: true});
    overlay.tabIndex = -1;
    overlay.onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        finish();
      } else if (event.key === 'PageUp') {
        event.preventDefault?.();
        event.stopPropagation?.();
        applyScrollDelta(-(scroll.clientHeight || scroll.scrollHeight || fontSize + lineSpace!));
      } else if (event.key === 'PageDown') {
        event.preventDefault?.();
        event.stopPropagation?.();
        applyScrollDelta(scroll.clientHeight || scroll.scrollHeight || fontSize + lineSpace!);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault?.();
        event.stopPropagation?.();
        step(-1);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault?.();
        event.stopPropagation?.();
        step(1);
      } else if (event.key === 'Home') {
        event.preventDefault?.();
        event.stopPropagation?.();
        setScrollTop(0);
      } else if (event.key === 'End') {
        event.preventDefault?.();
        event.stopPropagation?.();
        setScrollTop(scrollLimit());
      }
    };
    overlay.onpointerdown = (event) => event.stopPropagation();
    overlay.onclick = (event) => event.stopPropagation();
    overlay.onwheel = (event) => {
      event.stopPropagation?.();
      event.preventDefault?.();
      const line = fontSize + lineSpace!;
      const unit =
        event.deltaMode === 1
          ? line
          : event.deltaMode === 2
            ? scroll.clientHeight || scroll.scrollHeight || line
            : 1;
      setScrollTop(scroll.scrollTop + (event.deltaY ?? 0) * unit);
    };
    overlay.oncontextmenu = (event) => {
      if (!state.stage?.ownerDocument?.getSelection?.()?.isCollapsed) return;
      event.preventDefault();
      event.stopPropagation();
      finish();
    };
    setSystemInputOf(state, true);
    state.systemLayer.append(overlay);
    // Native C_elm_msg_back horizontal scroll bounds (0x5d5256..0x5d52bd):
    // top of scroll centers the first entry at windowHeight/2; bottom of scroll
    // centers the newest entry at windowHeight/2.
    const firstRow = scroll.firstElementChild as HTMLElement | null;
    const lastRow = scroll.lastElementChild as HTMLElement | null;
    if (firstRow && lastRow) {
      const halfWinH = Math.floor(wh / 2);
      const firstH = firstRow.offsetHeight || fontSize + lineSpace!;
      const lastH = lastRow.offsetHeight || fontSize + lineSpace!;
      const padTop = Math.max(0, halfWinH - top! - Math.floor(firstH / 2));
      const padBottom = Math.max(0, wh - bottom! - (halfWinH + Math.floor(lastH / 2)));
      scroll.style.paddingTop = `${padTop}px`;
      scroll.style.paddingBottom = `${padBottom}px`;
    }
    overlay.focus({preventScroll: true});
    if (focusedRow) focusedRow.scrollIntoView({block: 'center'});
    else setScrollTop(scroll.scrollHeight);
    syncSlider?.();
  }).finally(() => setSystemInputOf(state, false));
}

export function siglusPageControls(
  state: SiglusDisplayUiState,
  activate?: (action: SiglusFrameAction) => void,
  resolver?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled',
  waitIcon = Boolean(activate),
  visible = Boolean(activate),
): void {
  state.activateFrameAction = activate;
  state.frameActionStateResolver = resolver;
  state.waitIconRequested = waitIcon;
  updateWaitIconOf(state, waitIcon);
  const activeFrameActions = activeFrameActionsOf(state);
  if (state.controls) {
    state.controls.hidden =
      !visible ||
      (state.frameIndex ?? 0) < 0 ||
      !activeFrameActions.length ||
      !state.message ||
      state.message.hidden;
    state.controls.inert = Boolean(state.systemInput) || !activate;
  }
  if (state.controls?.hidden) {
    for (const entry of activeFrameActions) {
      if (entry.pointerState !== 'normal') {
        entry.pointerState = 'normal';
        entry.refresh();
      }
    }
    return;
  }
  if (!activate) {
    // WAKU buttons stay drawn while the message window is visible, but a
    // suspended page wait (qsave / EXCALL) leaves them without an action handler.
    for (const entry of activeFrameActions) {
      if (entry.pointerState !== 'normal') {
        entry.pointerState = 'normal';
        entry.refresh();
      }
    }
    return;
  }
  for (const entry of activeFrameActions) {
    if (entry.decorative) {
      entry.refresh();
      continue;
    }
    const status = resolver?.(entry.action);
    entry.button!.disabled = status !== 'enabled';
    if (entry.button!.disabled) entry.pointerState = 'normal';
    entry.refresh();
  }
}
