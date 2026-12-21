/**
 * DOM pointer, keyboard, focus/blur and button-hover input manager,
 * extracted from display.ts (slice 19). SiglusDisplay keeps thin delegates
 * with the original method names and passes `this as unknown as
 * SiglusDisplayInputState`, so plain-object `.call()` receivers (prototype
 * delegates and bare-object test stubs alike) keep working: cross-method
 * calls inside these leaves dispatch through the receiver when it carries
 * the method (own-property stub or prototype delegate) and fall back to
 * the extracted leaf for bare plain-object states.
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - mouse.clear leaf 0x6c0a10 zeroes the button entry fields (dword
 *   stores at +0x0c..+0x12c, ret at 0x6c0b5f); the web reset additionally
 *   consumes the trailing click and drops flick history, which the parity
 *   guide assigns to the browser reset path.
 * - mouse.next leaf 0x6c0b60 calls the per-button sampler 0x6c0670 three
 *   times (rel32 calls at 0x6c0b67/0x6c0b6f/0x6c0b7a) and zeroes the wheel
 *   fields at +0x128/+0x12c (0x6c0b7e/0x6c0b88).
 * - keylist.clear leaf 0x6c0ba0 sweeps 0x100 entries (count loaded at
 *   0x6c0ba4) zeroing pending/sampled edges and hold fields; keylist.next
 *   leaf 0x6c0c00 sweeps 0x100 entries (0x6c0c14), reads the tick through
 *   [0xa175e8] at 0x6c0c06/0x6c0c52, and clears sampled edges equal to 1
 *   plus down-up phase 2 (tests at 0x6c0c20/0x6c0c2d/0x6c0c38).
 * - the keyboard down handler at 0x6c0cd0 tests lParam bit 0x40000000
 *   (previous state / autorepeat) at 0x6c0cd9 and exits before the 0x6c0710
 *   leaf; sampled key reads are the unified receiver at 0x553230.
 * - input.clear 0x6c0e20 calls mouse.clear 0x6c0a10 at 0x6c0e23 then
 *   keylist.clear 0x6c0ba0 at 0x6c0e2e; input.next 0x6c0f70 samples mouse
 *   and keyboard entries together (entry clears at 0x6c0f7e..0x6c0fac).
 * - object-button hit/push state is read on draw: segment 0x6027f7 checks
 *   the selected state (cmp eax,3 at 0x6027fd / cmp eax,4 at 0x602804)
 *   then the group fields at +0x134/+0x1cc/+0x1d0, falling through to the
 *   leaf at 0x689020 which returns 1 for hit state 1 (cmp at 0x689038),
 *   2 for push state 2 (cmove at 0x689050/0x689053) and 0 otherwise
 *   (xor eax,eax at 0x68905c when the id is -1 at 0x68902c).
 *
 * Focus loss, blur and visibility handling have no direct native leaf:
 * the native window keeps delivering messages while focused, so the
 * browser reset (skip off, held input cleared, gesture sampling stopped)
 * is the web equivalent recorded in docs/siglus/anemoi-native-parity.md
 * ("Where input state lives"). Trailing-click suppression is likewise
 * browser-side: one physical gesture can produce a press, a release and
 * a later synthetic click, and ownership is kept per pointerId through
 * that click even across a scene change.
 */
import {siglusRealNow, type SiglusClockState} from './clock.js';
import {siglusPresentWebGlScene, type SiglusDisplayWebGlState} from './display-webgl.js';
import {
  clearSiglusKeyBank,
  clearSiglusMouseKeys,
  recordSiglusKeyEvent,
  sampleSiglusKeyBank,
  sampleSiglusMouseKeys,
  type SiglusFlickMeasurement,
  type SiglusKeyBankState,
  type SiglusMouseKeyState,
} from './input-state.js';
import {
  siglusButtonHitPath as siglusGraphicsButtonHitPath,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import type {DrawObject, Graphic} from './object-events.js';

export {siglusButtonHitPath} from './display-graphics.js';

export interface SiglusDisplayObjectButtonView {
  seNo?: number;
  paint?: (state: 'rest' | 'hit' | 'push') => Promise<void>;
}

export interface SiglusDisplayInputState extends SiglusKeyBankState {
  stage: HTMLElement;
  message: HTMLElement;
  width: number;
  height: number;
  pointer: [number, number];
  pressed?: {id: number; group: number};
  hovered?: {id: number; group: number};
  hoveredObjectButton?: HTMLButtonElement;
  hoveredControlKey?: string;
  objectButtonGroups?: ReadonlySet<number>;
  objectButtonViews?: WeakMap<HTMLButtonElement, SiglusDisplayObjectButtonView>;
  onButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => void;
  onMouseReset?: () => void;
  keys: SiglusMouseKeyState[];
  wheelDelta: number;
  sampledWheel: number;
  buttonPointers: Map<number, number>;
  heldButton?: {
    pointerId: number;
    pushKeep: number;
    element: HTMLButtonElement;
    target: {id: number; group: number};
    release: () => void;
    /** Armed by a synthesized WebGL2 hit-test pointerdown (see below). */
    webglSyntheticHit?: boolean;
  };
  /**
   * WebGL2 exact picking seam (webgl/hit-test.ts, wired by
   * SiglusDisplay): stage point → the object-button element under it,
   * null when the GL scene has no button there, undefined when GL is
   * not authoritative for this point (no presenter, or a wipe/quake
   * owns the DOM hit path) and the DOM test must decide.
   */
  webglHitTest?: (x: number, y: number) => Element | null | undefined;
  /** Current stage object layer (GL-covered buttons live inside it). */
  objectLayer?: HTMLElement;
  consumedPointers?: Set<number>;
  systemInput: boolean;
  disabledShortcutKeys: Set<number>;
  signal?: AbortSignal;
  hitPaths?: WeakMap<Graphic, string>;
}

type StateMethod = (...args: any[]) => any;

function methodOf(state: SiglusDisplayInputState, name: string): StateMethod | undefined {
  const fn = (state as unknown as Record<string, unknown>)[name];
  return typeof fn === 'function' ? (fn as StateMethod) : undefined;
}

function trackHovered(state: SiglusDisplayInputState, target: Element | null): void {
  const method = methodOf(state, 'trackHoveredButton');
  if (method) method.call(state, target);
  else siglusTrackHoveredButton(state, target);
}

function consumeOf(state: SiglusDisplayInputState, id: number): void {
  const method = methodOf(state, 'consumePointer');
  if (method) method.call(state, id);
  else siglusConsumePointer(state, id);
}

function hasSelectionOf(state: SiglusDisplayInputState): boolean {
  const method = methodOf(state, 'hasTextSelection');
  return method ? method.call(state) : siglusHasTextSelection(state);
}

export function siglusHandleStageFocusOut(
  state: SiglusDisplayInputState,
  event: FocusEvent,
  skip: (active: boolean) => void,
): void {
  if (state.stage.contains(event.relatedTarget as Node | null)) return;
  // Layer replacement restores focus synchronously after the focused control is removed.
  queueMicrotask(() => {
    const doc = state.stage.ownerDocument;
    if (state.signal?.aborted || (doc.hasFocus() && state.stage.contains(doc.activeElement)))
      return;
    skip(false);
    const method = methodOf(state, 'clearInput');
    if (method) method.call(state, true);
    else siglusClearInput(state, true);
    trackHovered(state, null);
  });
}

export function siglusPreserveStageFocus(state: SiglusDisplayInputState, mutate: () => void): void {
  const doc = state.stage.ownerDocument;
  const hadFocus = state.stage.contains(doc.activeElement);
  mutate();
  if (hadFocus && !state.stage.contains(doc.activeElement)) {
    state.stage.focus({preventScroll: true});
  }
}

export function siglusHasTextSelection(state: SiglusDisplayInputState): boolean {
  const selection = state.stage.ownerDocument.getSelection();
  return Boolean(
    selection && !selection.isCollapsed && state.message.contains(selection.anchorNode),
  );
}

/**
 * WebGL2 picking helpers. The resolver (display.ts) evaluates the
 * presented stage objects at the event timestamp with the frame
 * clock — the same snapshot the compositor drew — so hover/push
 * follow the GL pixels during animations and transforms instead of
 * stale DOM wrappers. DOM controls that are not GL quads (SELBTN
 * choices, MSGBK history buttons, waku/syscom buttons, edit boxes)
 * keep the browser hit result: the GL canvas sits behind them and a
 * geometric stage pick must never steal their point.
 */
function webglHitElementOf(
  state: SiglusDisplayInputState,
  x: number,
  y: number,
): Element | null | undefined {
  const fn = state.webglHitTest;
  return typeof fn === 'function' ? fn(x, y) : undefined;
}

function closestOf(target: Element | null | undefined, selector: string): Element | null {
  const closest = (target as Element | null | undefined)?.closest?.bind(target);
  return closest ? closest(selector) : null;
}

/**
 * True for object buttons the GL picker covers: stage-layer buttons
 * (hover key `obj:stage:…`, or mounted under the stage-content
 * container). Message-layer object buttons share the stage scope but
 * live under the message window, which the presenter does not draw,
 * so the DOM keeps owning them.
 */
function isGlCoveredObjectButton(
  state: SiglusDisplayInputState,
  element: Element | null | undefined,
): boolean {
  if (!element) return false;
  const dataset = (element as HTMLElement).dataset;
  if (!dataset || dataset.siglusButton === undefined) return false;
  if (state.message?.contains?.(element as Node)) return false;
  // The presented stage objects' buttons live in the object layer;
  // cast/system/message buttons under the same stage are DOM-owned.
  if (state.objectLayer) return state.objectLayer.contains(element as Node);
  if ((dataset.siglusHoverKey ?? '').startsWith('obj:stage:')) return true;
  return Boolean(closestOf(element, '[data-siglus-stage-content]'));
}

/** True when the browser target is a non-GL interactive control. */
function isDomControlTarget(
  state: SiglusDisplayInputState,
  target: Element | null | undefined,
): boolean {
  if (!target) return false;
  const button = closestOf(target, 'button') as HTMLButtonElement | null;
  if (button) {
    // Stage object buttons are GL-picked; system/front/message object
    // buttons and every other button (waku, SELBTN, MSGBK, syscom)
    // pass through to the DOM hit.
    if ((button.dataset?.siglusButton as string | undefined) !== undefined) {
      return !isGlCoveredObjectButton(state, button);
    }
    return true;
  }
  if (closestOf(target, 'a, input, textarea, select, label, [contenteditable]')) return true;
  // Message text/selection surfaces are DOM-owned: a GL pick under
  // the message window must not hover the stage button beneath it.
  return Boolean(state.message?.contains?.(target));
}

/**
 * DOM fallback for a GL miss: the topmost element at the point,
 * unless it is a stage object button the GL picker already rejected
 * (alpha/clip/group) — re-admitting it would resurrect a stale hit.
 */
function domFallbackTarget(
  state: SiglusDisplayInputState,
  clientX: number,
  clientY: number,
): Element | null {
  const hit = state.stage.ownerDocument.elementFromPoint?.(clientX, clientY);
  if (!hit || !state.stage.contains(hit)) return null;
  const hitButton = closestOf(hit, '[data-siglus-button]');
  return hitButton && isGlCoveredObjectButton(state, hitButton) ? null : hit;
}

/** GL pick for a client-space event, or undefined when not authoritative. */
function webglHitForClientPoint(
  state: SiglusDisplayInputState,
  clientX: number,
  clientY: number,
): Element | null | undefined {
  const bounds = state.stage.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return undefined;
  const x = Math.trunc(((clientX - bounds.left) * state.width) / bounds.width);
  const y = Math.trunc(((clientY - bounds.top) * state.height) / bounds.height);
  return webglHitElementOf(state, x, y);
}

const WEBGL_SYNTHETIC_HIT = '__siglusWebglHitSynthetic';

function isWebglSyntheticEvent(event: unknown): boolean {
  return Boolean(
    event && typeof event === 'object' && (event as Record<string, unknown>)[WEBGL_SYNTHETIC_HIT],
  );
}

/**
 * Re-deliver a left pointerdown to the GL-picked button element when
 * the browser missed it (transformed/hidden/replaced DOM wrapper),
 * so the compositor's own press handler arms `heldButton`/pressed
 * with its decide closure. Never throws into the real handler.
 */
function dispatchWebglSyntheticPointerDown(
  state: SiglusDisplayInputState,
  element: Element,
  source: PointerEvent,
): void {
  let synth: unknown;
  const scope = globalThis as {PointerEvent?: typeof PointerEvent};
  try {
    synth = scope.PointerEvent
      ? new scope.PointerEvent('pointerdown', {
          pointerId: source.pointerId,
          button: 0,
          buttons: 1,
          clientX: source.clientX,
          clientY: source.clientY,
          isPrimary: source.isPrimary,
          pointerType: source.pointerType,
          bubbles: true,
          cancelable: true,
        })
      : {
          type: 'pointerdown',
          pointerId: source.pointerId,
          button: 0,
          buttons: 1,
          clientX: source.clientX,
          clientY: source.clientY,
          isPrimary: source.isPrimary,
          pointerType: source.pointerType,
          bubbles: true,
          cancelable: true,
          isTrusted: false,
          defaultPrevented: false,
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation() {},
          target: element,
        };
  } catch {
    return;
  }
  try {
    Object.defineProperty(synth, WEBGL_SYNTHETIC_HIT, {value: true});
  } catch {
    try {
      (synth as Record<string, unknown>)[WEBGL_SYNTHETIC_HIT] = true;
    } catch {
      return;
    }
  }
  const dispatch = (element as HTMLElement).dispatchEvent?.bind(element);
  if (!dispatch) return;
  try {
    dispatch(synth as Event);
  } catch {
    // A host capture failure must not break the real pointer stream.
  }
  const held = state.heldButton;
  if (
    held &&
    held.element === (element as HTMLButtonElement) &&
    held.pointerId === source.pointerId
  ) {
    held.webglSyntheticHit = true;
  }
}

export function siglusTrackPointer(state: SiglusDisplayInputState, event: PointerEvent): void {
  const bounds = state.stage.getBoundingClientRect();
  // A hidden/collapsed stage has a zero-width/height client rect: a division
  // would poison state.pointer with NaN/Infinity and every later hover test.
  if (!(bounds.width > 0) || !(bounds.height > 0)) return;
  state.pointer = [
    Math.trunc(((event.clientX - bounds.left) * state.width) / bounds.width),
    Math.trunc(((event.clientY - bounds.top) * state.height) / bounds.height),
  ];
  let target = event.target as Element | null;
  const glHit = isDomControlTarget(state, target)
    ? undefined
    : webglHitElementOf(state, state.pointer[0]!, state.pointer[1]!);
  if (glHit !== undefined) {
    // WebGL2 is authoritative for stage object buttons: pick the
    // evaluated quad under the point (a replacement button after a
    // layer rebuild resolves to the new node), and only fall back to
    // the DOM topmost element for non-stage controls on a GL miss.
    target = glHit ?? domFallbackTarget(state, event.clientX, event.clientY);
    trackHovered(state, target);
    return;
  }
  // A layer rebuild between pointerdown and pointerup retargets the release to
  // the common ancestor instead of the replacement control. Re-hit-test on
  // release (and whenever the target vanished) so hover follows the new node.
  if (
    target === state.stage ||
    !target?.isConnected ||
    (event.type === 'pointerup' && !target?.closest?.('[data-siglus-button]'))
  ) {
    const hit = state.stage.ownerDocument.elementFromPoint?.(event.clientX, event.clientY);
    if (hit && state.stage.contains(hit)) target = hit;
    else if (target === state.stage || !target?.isConnected) target = null;
  }
  trackHovered(state, target);
}

function hoverableControl(
  state: SiglusDisplayInputState,
  control: HTMLButtonElement | null | undefined,
  objectButton: boolean,
): HTMLButtonElement | undefined {
  if (!control) return undefined;
  if (
    control.disabled ||
    control.hidden ||
    control.closest?.('[inert]') ||
    control.closest?.('[hidden]')
  )
    return undefined;
  if (
    objectButton &&
    state.objectButtonGroups !== undefined &&
    !state.objectButtonGroups.has(Number(control.dataset.siglusGroup))
  )
    return undefined;
  return control;
}

export function siglusMovePointer(state: SiglusDisplayInputState, x: number, y: number): void {
  const bounds = state.stage.getBoundingClientRect();
  state.pointer = [x | 0, y | 0];
  const glHit = webglHitElementOf(state, state.pointer[0]!, state.pointer[1]!);
  if (glHit !== undefined) {
    trackHovered(
      state,
      glHit ??
        domFallbackTarget(
          state,
          bounds.left + (x * bounds.width) / state.width,
          bounds.top + (y * bounds.height) / state.height,
        ),
    );
    return;
  }
  const target = state.stage.ownerDocument.elementFromPoint(
    bounds.left + (x * bounds.width) / state.width,
    bounds.top + (y * bounds.height) / state.height,
  );
  trackHovered(state, target && state.stage.contains(target) ? target : null);
}

export function siglusTrackHoveredButton(
  state: SiglusDisplayInputState,
  target: Element | null,
): void {
  const button = target?.closest<HTMLButtonElement>('[data-siglus-button]');
  const activeButton = hoverableControl(state, button, true);
  state.hovered = activeButton
    ? {
        id: Number(activeButton.dataset.siglusButton),
        group: Number(activeButton.dataset.siglusGroup),
      }
    : undefined;
  const wakuButton = activeButton
    ? undefined
    : target?.closest<HTMLButtonElement>('[data-siglus-waku-button]');
  const activeWaku = hoverableControl(state, wakuButton, false);
  const controlKey = activeButton?.dataset.siglusHoverKey ?? activeWaku?.dataset.siglusHoverKey;
  if (
    !controlKey ||
    (state.hoveredControlKey !== undefined && state.hoveredControlKey !== controlKey)
  ) {
    state.hoveredControlKey = undefined;
  }

  // disc-135: anemoi 1.1.141.3 0x689020 and 0x6027f7..0x60286d read
  // the current hit/push state on draw. Re-hit-test a mounted page before highlighting it.
  const previous = state.hoveredObjectButton;
  const view = activeButton && state.objectButtonViews?.get(activeButton);
  state.hoveredObjectButton = activeButton;
  if (previous !== activeButton) {
    if (previous?.isConnected) {
      void state.objectButtonViews?.get(previous)?.paint?.('rest');
    }
    if (state.hovered) {
      const pressed =
        state.pressed?.group === state.hovered.group && state.pressed?.id === state.hovered.id;
      void view?.paint?.(pressed ? 'push' : 'hit');
    }
    const glState = state as unknown as SiglusDisplayWebGlState;
    if (glState.webglPresenter && glState.webglObjects) {
      siglusPresentWebGlScene(glState, glState.webglObjects);
    }
  }
  if (controlKey && view) {
    const method = methodOf(state, 'enterButtonHover');
    if (method) method.call(state, controlKey, view.seNo);
    else siglusEnterButtonHover(state, controlKey, view.seNo);
  }
}

export function siglusEnterButtonHover(
  state: SiglusDisplayInputState,
  key: string,
  seNo: number | undefined,
): void {
  if (state.hoveredControlKey === key) return;
  state.hoveredControlKey = key;
  if (seNo !== undefined && seNo >= 0) state.onButtonSound?.(seNo, 'hit');
}

export function siglusLeaveButtonHover(
  state: SiglusDisplayInputState,
  key: string,
  element: HTMLElement,
): void {
  // Layer rebuilds mark the outgoing layer inert and detach old <button> nodes;
  // ignore synthetic leave events from replaced nodes so stationary hover stays active.
  if (!element.isConnected || element.closest('[inert]')) return;
  if (state.hoveredControlKey === key) state.hoveredControlKey = undefined;
}

export function siglusSyncHoverAfterDomUpdate(state: SiglusDisplayInputState): void {
  if (!state.pointer || !state.stage) return;
  const [x, y] = state.pointer;
  if (x < 0 || y < 0) {
    trackHovered(state, null);
    return;
  }
  const bounds = state.stage.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return;
  const glHit = webglHitElementOf(state, x, y);
  if (glHit !== undefined) {
    // Stationary hover after a GL present/animation step: the
    // evaluated quad decides, with the DOM topmost element only for
    // non-stage controls on a GL miss.
    trackHovered(
      state,
      glHit ??
        domFallbackTarget(
          state,
          bounds.left + (x * bounds.width) / state.width,
          bounds.top + (y * bounds.height) / state.height,
        ),
    );
    return;
  }
  const target = state.stage.ownerDocument.elementFromPoint(
    bounds.left + (x * bounds.width) / state.width,
    bounds.top + (y * bounds.height) / state.height,
  );
  trackHovered(state, target && state.stage.contains(target) ? target : null);
}

export function siglusButtonState(
  state: SiglusDisplayInputState,
  group: number,
  pressed: boolean,
): number {
  const button = pressed ? state.pressed : state.hovered;
  return button?.group === group ? button.id : -1;
}

export function siglusSyncObjectButtonGroups(
  state: SiglusDisplayInputState,
  groups: ReadonlySet<number>,
): void {
  state.objectButtonGroups = groups;
  for (const control of state.stage.querySelectorAll<HTMLButtonElement>(
    'button[data-siglus-group]',
  ))
    control.inert = !groups.has(Number(control.dataset.siglusGroup));
  if (state.hovered && !groups.has(state.hovered.group)) {
    state.hovered = undefined;
    if (state.hoveredControlKey?.startsWith('obj:')) state.hoveredControlKey = undefined;
  }
  const method = methodOf(state, 'syncHoverAfterDomUpdate');
  if (method) method.call(state);
  else siglusSyncHoverAfterDomUpdate(state);
}

// A single physical gesture can produce a press, release and a later browser
// click. Keep ownership through that click, even across a scene change.
export function siglusConsumePointer(state: SiglusDisplayInputState, id: number): void {
  (state.consumedPointers ??= new Set()).add(id);
}

export function siglusPointerConsumed(state: SiglusDisplayInputState, id: number): boolean {
  return state.consumedPointers?.has(id) ?? false;
}

export function siglusGuardPointerClick(state: SiglusDisplayInputState, event: MouseEvent): void {
  if (!event.isTrusted || event.detail === 0 || event.button !== 0) return;
  const pointers = state.consumedPointers;
  if (!pointers?.size) return;
  if ('pointerId' in event) {
    const pointerId = (event as {pointerId?: unknown}).pointerId;
    if (typeof pointerId !== 'number' || !pointers.has(pointerId)) return;
    pointers.delete(pointerId);
  } else {
    pointers.clear();
  }
  event.preventDefault();
  event.stopImmediatePropagation();
}

export function siglusRecordReleaseGesture(
  state: SiglusDisplayInputState,
  button: number,
  measurement: SiglusFlickMeasurement,
): void {
  const pending = state.keys[button]!.pending;
  if (pending.at(-1) === false) pending[pending.length - 1] = measurement;
}

// Native 1.1.141.3 0x6c0a10 (mouse.clear): clears mouse button/wheel edges
// and zeroes the button hold accum/state/downFlag/timestamp fields.
export function siglusClearMouseInput(state: SiglusDisplayInputState, reset = false): void {
  if (reset) {
    const pointer = state.buttonPointers.get(0) ?? state.heldButton?.pointerId;
    if (pointer !== undefined) consumeOf(state, pointer);
    state.buttonPointers.clear();
    state.heldButton = undefined;
    state.pressed = undefined;
    trackHovered(state, null);
    state.onMouseReset?.();
  }
  clearSiglusMouseKeys(state.keys, reset);
  state.sampledWheel = 0;
  state.wheelDelta = 0;
}

// Native 1.1.141.3 0x6c0ba0 (keylist.clear): clears all 256 keyboard
// pending & sampled edges and zeroes every entry's hold fields
// (accum/state/downFlag and rotate timestamps, Pillar2 #119).
export function siglusClearKeyInput(state: SiglusDisplayInputState, reset = false): void {
  clearSiglusKeyBank(state, reset);
}

// Native 1.1.141.3 0x6c0e20 (input.clear): calls mouse.clear (0x6c0a10) + keylist.clear (0x6c0ba0).
export function siglusClearInput(state: SiglusDisplayInputState, reset = false): void {
  const mouse = methodOf(state, 'clearMouseInput');
  if (mouse) mouse.call(state, reset);
  else siglusClearMouseInput(state, reset);
  const key = methodOf(state, 'clearKeyInput');
  if (key) key.call(state, reset);
  else siglusClearKeyInput(state, reset);
}

/**
 * Native 1.1.141.3 0x6c0c00: keyboard sampling is independent of the 0x552e20 mouse buttons.
 * Recording a key never changes the mouse button state read by 0x553230.
 */
export function siglusRecordKeyInput(state: SiglusDisplayInputState, event: KeyboardEvent): number {
  return recordSiglusKeyEvent(state, event);
}

// Native 1.1.141.3 0x6c0b60 (mouse.next): advances mouse button edges and wheel delta.
export function siglusSampleMouseInput(state: SiglusDisplayInputState): void {
  sampleSiglusMouseKeys(state.keys, siglusRealNow(state as unknown as SiglusClockState));
  state.sampledWheel = state.wheelDelta;
  state.wheelDelta = 0;
}

// Native 1.1.141.3 0x6c0c00 + 0x6c0f70 (keylist.next): clears previous frame's sampled edges
// and promotes pending press/release edges into the current frame.
export function siglusSampleKeyInput(state: SiglusDisplayInputState): void {
  sampleSiglusKeyBank(state, siglusRealNow(state as unknown as SiglusClockState));
}

// Native 1.1.141.3 0x6c0f70 (input.next): advances mouse + keyboard frame state together.
export function siglusSampleInput(state: SiglusDisplayInputState): void {
  const mouse = methodOf(state, 'sampleMouseInput');
  if (mouse) mouse.call(state);
  else siglusSampleMouseInput(state);
  const key = methodOf(state, 'sampleKeyInput');
  if (key) key.call(state);
  else siglusSampleKeyInput(state);
}

/**
 * Button alpha hit-test path for a mounted object button. The clip-path
 * builder itself lives with the G00 graphics state in display-graphics.ts
 * (slice 20 predecessor); this input-facing wrapper keeps the name the
 * display delegates through alongside the other input-manager helpers.
 */
export function siglusDisplayButtonHitPath(
  state: SiglusDisplayInputState,
  frame: Graphic,
  canvas: HTMLCanvasElement,
  object: DrawObject,
): string {
  return siglusGraphicsButtonHitPath(
    state as unknown as SiglusDisplayGraphicsState,
    frame,
    canvas,
    object,
  );
}

export interface SiglusDisplayInputWiring {
  signal: AbortSignal;
  advance: () => void;
  skip: (active: boolean) => void;
  cancel: () => boolean;
  toggleHideMessage?: () => boolean;
  canAdvanceDialogueOnPress?: () => boolean;
}

/**
 * DOM event wiring extracted from the SiglusDisplay constructor: dialogue
 * advance on press/click/keyboard, pointer capture and trailing-click
 * suppression, held-button release after a layer rebuild, window
 * blur/visibility deactivation, context-menu cancel, wheel accumulation
 * and stage focus-out handling. Handlers dispatch through the receiver
 * (own stub or prototype delegate) where the original constructor used
 * `this.<method>`, falling back to the extracted leaves above.
 */
export function siglusWireDisplayInput(
  state: SiglusDisplayInputState,
  wiring: SiglusDisplayInputWiring,
): {
  click: (event: MouseEvent) => void;
  pointerDown: (event: PointerEvent) => void;
  key: (event: KeyboardEvent) => void;
} {
  const {signal, advance, skip, cancel, toggleHideMessage, canAdvanceDialogueOnPress} = wiring;
  const click = (event: MouseEvent): void => {
    // A trailing click from a press that opened a modal (or a click an overlay
    // already consumed) must not advance the suspended dialogue underneath.
    if (state.systemInput || event.defaultPrevented || hasSelectionOf(state)) return;
    advance();
  };
  const pushKey = (index: number, down: boolean): void => {
    const pending = state.keys[index]!.pending;
    if (pending.length >= 8) pending.shift();
    pending.push(down);
  };
  const pointerDown = (event: PointerEvent): void => {
    // Synthesized WebGL2 re-deliveries (below) already counted this
    // physical press; never double-edge the mouse keys or re-advance.
    if (isWebglSyntheticEvent(event)) return;
    if (event.button === 0 || event.button === 2) {
      if (state.systemInput && !(event.target as Element).closest('[data-siglus-button]')) {
        state.stage.setPointerCapture(event.pointerId);
      }
      state.buttonPointers.set(event.button, event.pointerId);
      pushKey(event.button === 0 ? 0 : 1, true);
    }
    if (event.button !== 0) return;
    if (hasSelectionOf(state)) {
      state.stage.ownerDocument.getSelection()?.removeAllRanges();
      return;
    }
    const target = event.target as Element | null;
    // WebGL2 exact pick: when the evaluated scene has a stage button
    // under the point but the browser target missed it (hidden or
    // transformed DOM wrapper), the press belongs to that button —
    // it must not advance dialogue, and it is re-delivered to the
    // element below so push/paint/sound arm exactly as in DOM mode.
    const glHit =
      event.button === 0 && !isDomControlTarget(state, target)
        ? webglHitForClientPoint(state, event.clientX, event.clientY)
        : undefined;
    const glButton = glHit ?? undefined;
    if (
      event.isTrusted &&
      event.isPrimary &&
      event.pointerType === 'mouse' &&
      !event.defaultPrevented &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !state.systemInput &&
      target &&
      !glButton &&
      !state.message.contains(target) &&
      !target.closest('button, a, input, textarea, select, label, [contenteditable]') &&
      canAdvanceDialogueOnPress?.()
    ) {
      consumeOf(state, event.pointerId);
      advance();
    }
    if (glButton && target && closestOf(target, '[data-siglus-button]') !== glButton) {
      dispatchWebglSyntheticPointerDown(state, glButton, event);
    }
  };
  const key = (event: KeyboardEvent): void => {
    const record = methodOf(state, 'recordKeyInput');
    const vk = record ? record.call(state, event) : siglusRecordKeyInput(state, event);
    if (vk < 0) {
      // Text-input/edit targets bypass the native key banks (keydown handler
      // 0x6c0cd0) and must never leave an armed Ctrl skip behind when focus
      // moves from the stage into an edit box mid-skip.
      skip(false);
      return;
    }
    if (state.disabledShortcutKeys.has(vk)) {
      event.preventDefault();
      return;
    }
    if (
      event.key === ' ' &&
      event.type === 'keydown' &&
      event.target === state.stage &&
      !event.repeat &&
      !state.systemInput &&
      toggleHideMessage?.()
    ) {
      event.preventDefault();
      return;
    }
    const keyIndex =
      event.key === 'Escape' ? 1 : event.key === 'Enter' || event.key === ' ' ? 0 : -1;
    if (
      event.key === 'Escape' &&
      event.type === 'keydown' &&
      event.target === state.stage &&
      !event.repeat &&
      cancel()
    ) {
      event.preventDefault();
      return;
    }
    if (state.systemInput && event.target === state.stage && keyIndex !== -1) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Control')
      // 0x6c0cd0 key banks feed the physical skip byte [mgr+0xcd] consumed by
      // 0x62f0a0; a modal/system layer (EXCALL) must not arm story skipping.
      skip(event.type === 'keydown' && !state.systemInput && !hasSelectionOf(state));
    if (
      event.type === 'keydown' &&
      (event.key === 'Enter' || event.key === ' ') &&
      event.target === state.stage &&
      !event.repeat
    ) {
      event.preventDefault();
      advance();
    }
  };
  state.stage.tabIndex = 0;
  state.stage.addEventListener(
    'pointerdown',
    (event) => {
      // Drop only this pointer's stale consumption (pointerIds are reused);
      // another in-flight press keeps its trailing-click ownership.
      if (event.button === 0) state.consumedPointers?.delete(event.pointerId);
    },
    {capture: true, signal},
  );
  state.stage.addEventListener(
    'click',
    (event) => {
      const guard = methodOf(state, 'guardPointerClick');
      if (guard) guard.call(state, event);
      else siglusGuardPointerClick(state, event);
    },
    {capture: true, signal},
  );
  state.stage.addEventListener('click', click, {signal});
  state.stage.addEventListener('pointerdown', pointerDown, {signal});
  state.stage.addEventListener(
    'pointerenter',
    (event) => {
      const track = methodOf(state, 'trackPointer');
      if (track) track.call(state, event);
      else siglusTrackPointer(state, event);
    },
    {signal},
  );
  state.stage.addEventListener(
    'pointermove',
    (event) => {
      const track = methodOf(state, 'trackPointer');
      if (track) track.call(state, event);
      else siglusTrackPointer(state, event);
    },
    {signal},
  );
  state.stage.addEventListener(
    'pointerdown',
    (event) => {
      const track = methodOf(state, 'trackPointer');
      if (track) track.call(state, event);
      else siglusTrackPointer(state, event);
    },
    {signal},
  );
  state.stage.addEventListener(
    'pointerleave',
    () => {
      state.pointer = [-1, -1];
      trackHovered(state, null);
    },
    {signal},
  );
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    state.stage.addEventListener(
      type,
      (event) => {
        const wasLeftPointer = state.buttonPointers.get(0) === event.pointerId;
        if (type === 'pointerup' && state.buttonPointers.get(event.button) === event.pointerId) {
          state.buttonPointers.delete(event.button);
          pushKey(event.button === 0 ? 0 : 1, false);
        }
        if (type === 'pointercancel') {
          state.consumedPointers?.delete(event.pointerId);
          // Only a cancel for a tracked pointer resets held input; an unrelated
          // touch cancel must not drop the other pointer's press.
          if (
            !wasLeftPointer &&
            state.buttonPointers.get(2) !== event.pointerId &&
            state.heldButton?.pointerId !== event.pointerId
          )
            return;
          const clearMouse = methodOf(state, 'clearMouseInput');
          if (clearMouse) clearMouse.call(state, true);
          else siglusClearMouseInput(state, true);
          return;
        }
        // heldButton is only ever armed by a left-button content pointerdown.
        if (event.button !== 0) return;
        if (wasLeftPointer || state.heldButton?.pointerId === event.pointerId)
          state.pressed = undefined;
        const held = state.heldButton;
        if (held?.pointerId !== event.pointerId) return;
        state.heldButton = undefined;
        if (type === 'pointerup') {
          const track = methodOf(state, 'trackPointer');
          if (track) track.call(state, event);
          else siglusTrackPointer(state, event);
          if (
            held.pushKeep ||
            (!held.element.isConnected &&
              state.hovered?.id === held.target.id &&
              state.hovered?.group === held.target.group) ||
            // WebGL2-synthesized press on a still-connected button: the
            // browser never targeted the element, so no click will
            // follow — decide through the held release (the same
            // `button(target)` closure a DOM click would call) and
            // consume the trailing stage click exactly once.
            (held.webglSyntheticHit &&
              held.element.isConnected &&
              state.hovered?.id === held.target.id &&
              state.hovered?.group === held.target.group)
          ) {
            consumeOf(state, event.pointerId);
            held.release();
          }
        }
      },
      {signal},
    );
  const onWindowPointerEnd = (event: PointerEvent) => {
    if (state.stage.contains(event.target as Node | null)) return;
    if (event.type === 'pointercancel') {
      if (
        state.buttonPointers.get(0) === event.pointerId ||
        state.buttonPointers.get(2) === event.pointerId
      ) {
        const clearMouse = methodOf(state, 'clearMouseInput');
        if (clearMouse) clearMouse.call(state, true);
        else siglusClearMouseInput(state, true);
      }
      return;
    }
    if (state.buttonPointers.get(event.button) !== event.pointerId) return;
    state.buttonPointers.delete(event.button);
    state.onMouseReset?.();
    pushKey(event.button === 0 ? 0 : 1, false);
    // A right-button release outside the stage shares the mouse pointerId but
    // must not clear the left button's pressed/held state.
    if (event.button === 0) state.pressed = undefined;
    if (event.button === 0 && state.heldButton?.pointerId === event.pointerId)
      state.heldButton = undefined;
  };
  const doc = state.stage.ownerDocument;
  const view = doc.defaultView;
  view?.addEventListener('pointerup', onWindowPointerEnd, {signal});
  view?.addEventListener('pointercancel', onWindowPointerEnd, {signal});
  const deactivate = () => {
    skip(false);
    // Browser deactivation loses pointer position: forget the last stage point
    // and hover target so a refocus cannot resurrect a stale hover/pressed frame.
    state.pointer = [-1, -1];
    trackHovered(state, null);
    const clearInput = methodOf(state, 'clearInput');
    if (clearInput) clearInput.call(state, true);
    else siglusClearInput(state, true);
  };
  view?.addEventListener('blur', deactivate, {signal});
  doc.addEventListener(
    'visibilitychange',
    () => {
      if (doc.hidden) deactivate();
    },
    {signal},
  );
  state.stage.addEventListener(
    'contextmenu',
    (event) => {
      if (!hasSelectionOf(state) && cancel()) {
        event.preventDefault();
        return;
      }
      if (state.systemInput) event.preventDefault();
    },
    {signal},
  );
  state.stage.addEventListener(
    'wheel',
    (event) => {
      if (!event.deltaY) return;
      // Native 0x6c0f70 accumulates mouse.wheel (46.5) unconditionally for any script polling
      // input (including minigames outside modal/objbtngroup contexts); preventDefault during
      // active UI/button capture.
      if (state.systemInput || state.objectButtonGroups?.size) event.preventDefault();
      // Native Siglus mouse.wheel (46.5) is positive on wheel-down (next page / scroll down)
      // and negative on wheel-up (prev page / scroll up), matching DOM deltaY sign.
      state.wheelDelta += Math.sign(event.deltaY);
    },
    {passive: false, signal},
  );
  state.stage.addEventListener('keydown', key, {signal});
  state.stage.addEventListener('keyup', key, {signal});
  state.stage.addEventListener(
    'focusout',
    (event) => {
      const focusOut = methodOf(state, 'handleStageFocusOut');
      if (focusOut) focusOut.call(state, event, skip);
      else siglusHandleStageFocusOut(state, event, skip);
    },
    {signal},
  );
  state.stage.focus({preventScroll: true});
  return {click, pointerDown, key};
}

// Method-name aliases: the extracted leaves under the names SiglusDisplay
// delegates carried before the extraction, for plain-object consumers that
// address the input manager by those names.
export const handleStageFocusOut = siglusHandleStageFocusOut;
export const preserveStageFocus = siglusPreserveStageFocus;
export const hasTextSelection = siglusHasTextSelection;
export const trackPointer = siglusTrackPointer;
export const movePointer = siglusMovePointer;
export const trackHoveredButton = siglusTrackHoveredButton;
export const enterButtonHover = siglusEnterButtonHover;
export const leaveButtonHover = siglusLeaveButtonHover;
export const syncHoverAfterDomUpdate = siglusSyncHoverAfterDomUpdate;
export const buttonState = siglusButtonState;
export const syncObjectButtonGroups = siglusSyncObjectButtonGroups;
export const consumePointer = siglusConsumePointer;
export const pointerConsumed = siglusPointerConsumed;
export const guardPointerClick = siglusGuardPointerClick;
export const recordReleaseGesture = siglusRecordReleaseGesture;
export const clearMouseInput = siglusClearMouseInput;
export const clearKeyInput = siglusClearKeyInput;
export const clearInput = siglusClearInput;
export const recordKeyInput = siglusRecordKeyInput;
export const sampleMouseInput = siglusSampleMouseInput;
export const sampleKeyInput = siglusSampleKeyInput;
export const sampleInput = siglusSampleInput;
export const wireDisplayInput = siglusWireDisplayInput;
export const buttonHitPath = siglusDisplayButtonHitPath;
