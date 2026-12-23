/**
 * MWND frame, message-button, wait-icon, and native/DOM text rendering
 * helpers, extracted from display.ts. SiglusDisplay passes
 * `this as unknown as SiglusDisplayMwndState` so plain-object `.call()`
 * invocation of the prototype delegates keeps working (own-property
 * stubs for `node` / `tableColor` / `hasSeparateSpeaker` / `updateSlide`
 * / `paintMessageFilter` / `mountFrameActions` /
 * `positionMessageButtons` / `overflowSlideAllowed` /
 * `prepareFrameActions` / `pageControls` / `preserveStageFocus` on
 * plain receivers are honoured via the *Of separators; sibling
 * extracted helpers are called directly).
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3), verified
 * with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Text layout converge 0x5ee4b0: halfwidth advance is the signed div2
 *   idiom at 0x5ee6c8..0x5ee6cb (`cdq`/`sub`/`sar`) against the
 *   halfwidth table from 0x563140 (checked at 0x5ee6b4); pitch advance
 *   adds MOJI_SPACE.x ([layer+0xf4]) at 0x5ee6d3..0x5ee6d9.
 * - Line advance (newline leaf 0x5ef0a0): pen advances by
 *   size+lineSpace ([layer+0xf0]+[+0xf8], 0x5ef1e3..0x5ef1ef horizontal;
 *   vertical at 0x5ef119..0x5ef12d).
 * - Kinsoku: predicate 0x5ee0e0 (76 UTF-16 compares); converge at
 *   0x5ee739 keeps a prohibited char on the current line, wraps
 *   unconditionally past bound+[layer+0x18] (0x5ee702/0x5ee72b), and
 *   discards a wrapping space/U+3000 at 0x5ee754/0x5ee75f.
 * - Hanging indent (0x5ee9aa..0x5eeadf): line-leading 0x300c/0x300e/0xff08
 *   store indentPos = pen after the bracket; matched nesting depth.
 * - Ruby placer 0x5ef2b0: spacing = trunc((base - n*rubySize) / (n+1))
 *   signed idiv (horizontal 0x5ef6d8, vertical 0x5ef418); negative
 *   spacing clamps to 0 and centers (0x5ef446/0x5ef703), with an
 *   absolute-start < 0 clamp to the base start (cmovs at
 *   0x5ef47c/0x5ef73c) and a bound+[layer+0x18] end clamp that
 *   right-aligns to the base end (0x5ef483..0x5ef49c /
 *   0x5ef73f..0x5ef756); empty ruby base is suppressed at 0x5ef301.
 * - Overflow gate leaf 0x5e9ec0 (callers 0x55414d / 0x65c11f gate on
 *   OVERFLOW_CHECK_SIZE > 0): horizontal allowed iff adjusted penY <
 *   bottomCopy - margin (0x5e9fa0..0x5e9faa); vertical iff adjusted
 *   penX > margin - rightCopy (0x5e9f4e..0x5e9f56).
 * - Wait icon: PAGE_ICON_NO overrides ICON_NO on page waits
 *   (0x6a1210); WAKU button origins follow C_elm_mwnd_waku::disp_proc
 *   anchor math at 0x5e44da..0x5e4563 (see mwnd.ts
 *   computeWakuButtonOrigin).
 */
import {siglusNode} from './display-graphics.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import {
  computeAlignedNameLeft,
  computeWakuButtonOrigin,
  parseMwndLayout,
  parseWakuConfig,
  type ButtonActionSet,
  type IconConfig,
  type MwndLayout,
  type NameAlign,
  type WakuConfig,
} from './mwnd.js';
import type {Graphic, SiglusFrameAction} from './object-events.js';
import {
  SIGLUS_KINSOKU_CODES,
  createSiglusHangingIndentState,
  stepSiglusHangingIndent,
  type SiglusTextFragment,
} from './text-layout.js';

export interface SiglusMessageButtonState {
  visible: boolean;
  posX: number;
  posY: number;
  repX: number;
  repY: number;
  patno: number;
  positionEventEnds?: Partial<Record<'x' | 'y', number>>;
}

export interface SiglusFrameActionEntry {
  action: SiglusFrameAction;
  decorative: boolean;
  element: HTMLElement;
  button?: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  frames: Graphic[];
  baseCut: number;
  actionStates: ButtonActionSet;
  anchor: number;
  posX: number;
  posY: number;
  frameOrigin: {x: number; y: number; centerX: number; centerY: number};
  pointerState: 'normal' | 'hit' | 'push';
  refresh: () => void;
  motion?: Animation;
}

export interface SiglusWakuAsset {
  config: WakuConfig;
  filterLayer?: HTMLCanvasElement;
  filterFrame?: Graphic;
  wakuLayer?: HTMLCanvasElement;
  wakuFrame?: Graphic;
}

export interface SiglusDisplayMwndState {
  config: ReadonlyMap<string, string>;
  width: number;
  height: number;
  signal?: AbortSignal;
  message: HTMLElement;
  portrait: HTMLElement;
  controls: HTMLElement;
  text: HTMLElement;
  speaker: HTMLElement;
  stage: HTMLElement;
  nativeText: HTMLCanvasElement;
  mwndLayout?: MwndLayout;
  frameIndex: number;
  windowIndex: number;
  wakuAssets?: Map<number, SiglusWakuAsset>;
  waitIcons?: Map<number, {config: IconConfig; frames: Graphic[]}>;
  waitIconElement?: HTMLCanvasElement;
  nativeWaitPen?: {x: number; y: number};
  waitIconTimer?: ReturnType<typeof setInterval>;
  messageFilterOverrides?: Map<number, {file: string; layer?: HTMLCanvasElement; frame?: Graphic}>;
  messageFrameOverrides?: Map<number, {file: string; layer?: HTMLCanvasElement; frame?: Graphic}>;
  lastFilterColor?: readonly number[];
  frameActionsByWaku?: Map<number, SiglusFrameActionEntry[]>;
  frameActionsLoading?: Map<number, Promise<void>>;
  activeFrameActions?: SiglusFrameActionEntry[];
  messageButtonStates?: Map<string, SiglusMessageButtonState>;
  activateFrameAction?: (action: SiglusFrameAction) => void;
  frameActionStateResolver?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled';
  waitIconRequested?: boolean;
  textMode?: 'native' | 'dom';
  textMetrics: {
    x: number;
    y: number;
    width: number;
    rows: number;
    spacing: number;
    lineSpace: number;
    rubySize: number;
    rubySpace: number;
  };
  speakerMetrics: {x: number; y: number; align: NameAlign; spacing: number; size: number};
  messageTextSize: number;
  messageShadow: number;
  messageColors: {
    text: string;
    shadow: string;
    fuchi: string;
    nameText: string;
    nameShadow: string;
    nameFuchi: string;
  };
  currentName: string;
  currentText: SiglusTextFragment[];
  nativeTextTop?: number;
  hasMessageFaces?: boolean;
  slideTime?: number;
  slideOffset?: number;
  slideTarget?: number;
  slideOrigin?: number;
  slideStarted?: number;
  emojiFrames?: Map<number, Graphic>;
  domBaselineOffsets?: Map<string, number>;
  fragmentDomNodes?: WeakMap<object, Node>;
  /** Display-private seams supplied by SiglusDisplay (or own-property
   * stubs on plain receivers); extracted siblings are called directly. */
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  tableColor?(index: number): string | undefined;
  hasSeparateSpeaker?(): boolean;
  updateSlide?(overflow: number): number;
  paintMessageFilter?(
    config: WakuConfig,
    canvas: HTMLCanvasElement,
    frame: Graphic,
    color: readonly number[],
  ): void;
  mountFrameActions?(wakuIndex: number): void;
  positionMessageButtons?(): void;
  overflowSlideAllowed?(
    lines?: readonly {
      cells: readonly {width: number; size?: number}[];
      indent?: number;
      width: number;
    }[],
  ): boolean;
  prepareFrameActions?(wakuIndex: number): Promise<void>;
  pageControls?(
    activate?: (action: SiglusFrameAction) => void,
    state?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled',
    waitIcon?: boolean,
  ): void;
  preserveStageFocus?(mutate: () => void): void;
}

function wakuAssetsOf(state: SiglusDisplayMwndState): Map<number, SiglusWakuAsset> {
  state.wakuAssets ??= new Map();
  return state.wakuAssets;
}
function waitIconsOf(
  state: SiglusDisplayMwndState,
): Map<number, {config: IconConfig; frames: Graphic[]}> {
  state.waitIcons ??= new Map();
  return state.waitIcons;
}
function messageFilterOverridesOf(
  state: SiglusDisplayMwndState,
): Map<number, {file: string; layer?: HTMLCanvasElement; frame?: Graphic}> {
  state.messageFilterOverrides ??= new Map();
  return state.messageFilterOverrides;
}
function messageFrameOverridesOf(
  state: SiglusDisplayMwndState,
): Map<number, {file: string; layer?: HTMLCanvasElement; frame?: Graphic}> {
  state.messageFrameOverrides ??= new Map();
  return state.messageFrameOverrides;
}
function frameActionsByWakuOf(
  state: SiglusDisplayMwndState,
): Map<number, SiglusFrameActionEntry[]> {
  state.frameActionsByWaku ??= new Map();
  return state.frameActionsByWaku;
}
function frameActionsLoadingOf(state: SiglusDisplayMwndState): Map<number, Promise<void>> {
  state.frameActionsLoading ??= new Map();
  return state.frameActionsLoading;
}
function activeFrameActionsOf(state: SiglusDisplayMwndState): SiglusFrameActionEntry[] {
  state.activeFrameActions ??= [];
  return state.activeFrameActions;
}
function messageButtonStatesOf(
  state: SiglusDisplayMwndState,
): Map<string, SiglusMessageButtonState> {
  state.messageButtonStates ??= new Map();
  return state.messageButtonStates;
}
function domBaselineOffsetsOf(state: SiglusDisplayMwndState): Map<string, number> {
  state.domBaselineOffsets ??= new Map();
  return state.domBaselineOffsets;
}

function nodeOf(state: SiglusDisplayMwndState, graphic: Graphic): HTMLCanvasElement {
  return typeof state.node === 'function' ? state.node(graphic) : siglusNode(graphic);
}

function paintMessageFilterOf(
  state: SiglusDisplayMwndState,
  config: WakuConfig,
  canvas: HTMLCanvasElement,
  frame: Graphic,
  color: readonly number[],
): void {
  if (typeof state.paintMessageFilter === 'function') {
    state.paintMessageFilter(config, canvas, frame, color);
  } else {
    siglusPaintMessageFilter(config, canvas, frame, color);
  }
}

function mountFrameActionsOf(state: SiglusDisplayMwndState, wakuIndex: number): void {
  if (typeof state.mountFrameActions === 'function') state.mountFrameActions(wakuIndex);
  else siglusMountFrameActions(state, wakuIndex);
}

function positionMessageButtonsOf(state: SiglusDisplayMwndState): void {
  if (typeof state.positionMessageButtons === 'function') state.positionMessageButtons();
  else siglusPositionMessageButtons(state);
}

function overflowSlideAllowedOf(
  state: SiglusDisplayMwndState,
  lines?: readonly {
    cells: readonly {width: number; size?: number}[];
    indent?: number;
    width: number;
  }[],
): boolean {
  return typeof state.overflowSlideAllowed === 'function'
    ? state.overflowSlideAllowed(lines)
    : siglusOverflowSlideAllowed(state, lines);
}

function preserveStageFocusOf(state: SiglusDisplayMwndState, mutate: () => void): void {
  if (typeof state.preserveStageFocus === 'function') state.preserveStageFocus(mutate);
  else mutate();
}

function pageControlsOf(
  state: SiglusDisplayMwndState,
  activate?: (action: SiglusFrameAction) => void,
  resolver?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled',
  waitIcon?: boolean,
): void {
  if (typeof state.pageControls === 'function') state.pageControls(activate, resolver, waitIcon);
}

function prepareFrameActionsOf(state: SiglusDisplayMwndState, wakuIndex: number): Promise<void> {
  return typeof state.prepareFrameActions === 'function'
    ? state.prepareFrameActions(wakuIndex)
    : Promise.resolve();
}

function hasSeparateSpeakerOf(state: SiglusDisplayMwndState): boolean {
  if (typeof state.hasSeparateSpeaker === 'function') return state.hasSeparateSpeaker();
  return Boolean(
    state.currentName &&
    state.speakerMetrics.size > 0 &&
    state.mwndLayout?.nameDispMode !== 2 &&
    !(state.mwndLayout?.faceHideName && state.hasMessageFaces),
  );
}

function tableColorOf(state: SiglusDisplayMwndState, index: number): string | undefined {
  if (typeof state.tableColor === 'function') return state.tableColor(index);
  if (index < 0) return undefined;
  const raw =
    state.config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
    state.config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

function updateSlideOf(state: SiglusDisplayMwndState, overflow: number): number {
  if (typeof state.updateSlide === 'function') return state.updateSlide(overflow);
  if (state.slideTime === undefined) return 0;
  const now = siglusGameNow(state as unknown as SiglusClockState);
  const target = Math.max(0, overflow);
  if (target !== state.slideTarget) {
    state.slideOrigin = state.slideOffset ?? 0;
    state.slideTarget = target;
    state.slideStarted = now;
  }
  const progress =
    state.slideTime > 0 ? Math.min(1, (now - (state.slideStarted ?? now)) / state.slideTime) : 1;
  state.slideOffset = (state.slideOrigin ?? 0) + (target - (state.slideOrigin ?? 0)) * progress;
  return state.slideOffset;
}

// The last visible fragment can wrap. Use its final line box, undoing
// the stage scale before positioning the icon in window coordinates.
function waitPen(state: SiglusDisplayMwndState) {
  const {x, y} = state.textMetrics;
  if (state.textMode === 'native') return state.nativeWaitPen ?? {x, y};
  const last = [...state.currentText].reverse().find((fragment) => fragment.text.length > 0);
  const node = last && state.fragmentDomNodes?.get(last);
  if (!node || !node.isConnected) return {x, y};
  const range = node.ownerDocument!.createRange();
  range.selectNode(node);
  const boxes = range.getClientRects();
  const rect = boxes[boxes.length - 1];
  const windowRect = state.message.getBoundingClientRect();
  if (!rect || !windowRect.width || !windowRect.height) return {x, y};
  const sx = state.message.offsetWidth / windowRect.width;
  const sy = state.message.offsetHeight / windowRect.height;
  const right = (rect.right - windowRect.left) * sx;
  const bottom = (rect.bottom - windowRect.top) * sy;
  // Align the cross axis to the character cell, excluding font leading.
  return {
    x: Math.round(
      right - (state.mwndLayout?.vertical ? (rect.width * sx - state.messageTextSize) / 2 : 0),
    ),
    y: Math.round(
      bottom - (state.mwndLayout?.vertical ? 0 : (rect.height * sy + state.messageTextSize) / 2),
    ),
  };
}

export function siglusUpdateWaitIcon(
  state: SiglusDisplayMwndState,
  visible: boolean,
  pageWait = true,
): void {
  if (state.waitIconTimer !== undefined) {
    clearInterval(state.waitIconTimer);
    state.waitIconTimer = undefined;
  }
  state.waitIconElement?.remove();
  state.waitIconElement = undefined;
  if (!visible || state.message.hidden) return;
  const asset = wakuAssetsOf(state).get(state.frameIndex);
  // 1.1.141.3 0x6a1210: PAGE_ICON_NO overrides ICON_NO on page waits when >= 0.
  const chosenIconNo =
    asset && pageWait && asset.config.pageIconNo >= 0
      ? asset.config.pageIconNo
      : (asset?.config.iconNo ?? -1);
  if (!asset || chosenIconNo < 0) return;
  const icon = waitIconsOf(state).get(chosenIconNo);
  if (!icon?.frames.length) return;
  const [anchor, ix, iy] = asset.config.iconPos;
  const windowSize = state.mwndLayout?.windowSize ?? [state.width, state.height];
  const first = icon.frames[0]!;
  // Anemoi 0x5ebdbb..0x5ebeee: type 0 uses the window corner,
  // type 1 reads the text pen (+0xc/+0x10) even with ICON_POS set.
  const pen = asset.config.iconPosType === 1 ? waitPen(state) : undefined;
  const canvas = nodeOf(state, first);
  canvas.dataset.siglusWaitIcon = String(chosenIconNo);
  const position = (frame: Graphic) => {
    const origin = pen
      ? {
          left: pen.x - (state.mwndLayout?.vertical ? frame.width : 0) + frame.x - frame.centerX,
          top: pen.y + frame.y - frame.centerY,
        }
      : computeWakuButtonOrigin(anchor, [0, 0], windowSize, ix, iy, frame);
    canvas.style.left = `${origin.left}px`;
    canvas.style.top = `${origin.top}px`;
  };
  position(first);
  canvas.style.zIndex = '2';
  canvas.style.pointerEvents = 'none';
  state.message.append(canvas);
  state.waitIconElement = canvas;
  if (icon.frames.length > 1) {
    let frameIndex = 0;
    const context = canvas.getContext('2d')!;
    state.waitIconTimer = setInterval(() => {
      if (!canvas.isConnected) return;
      frameIndex = (frameIndex + 1) % icon.frames.length;
      const next = icon.frames[frameIndex]!;
      // Empty G00 cuts decode to a 1x1 transparent frame. Later cuts
      // must not be clipped to that initial backing store.
      if (canvas.width !== next.width) canvas.width = next.width;
      if (canvas.height !== next.height) canvas.height = next.height;
      position(next);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(next.image, 0, 0);
    }, icon.config.speed);
  }
}

// Each filter owns its canvas. Alpha is a CSS property, so changing only
// transparency need not read back and recolor the entire message window.
interface FilterPixels {
  image: CanvasImageSource;
  red: number;
  green: number;
  blue: number;
}

const filterPixels = new WeakMap<HTMLCanvasElement, FilterPixels>();

function drawFilterPixels(canvas: HTMLCanvasElement, pixels: FilterPixels): void {
  const {red, green, blue} = pixels;
  const context = canvas.getContext('2d')!;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(pixels.image, 0, 0);
  if (red || green || blue) {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i]! + red;
      data[i + 1] = data[i + 1]! + green;
      data[i + 2] = data[i + 2]! + blue;
    }
    context.putImageData(image, 0, 0);
  }
}

const solidFilterLayers = new WeakMap<HTMLElement, HTMLElement>();

/**
 * Native C_elm_mwnd_waku::frame_filter fallback (1.1.141.3 0x5f343e..0x5f348c):
 * when no WAKU.nnn.FILTER_FILE texture is loaded, Siglus fills the inset
 * rectangle (window_size - FILTER_MARGIN) with WAKU.nnn.FILTER_COLOR, applying
 * CONFIG.FILTER_COLOR RGB/alpha when FILTER_CONFIG_COLOR / FILTER_CONFIG_TR are set.
 */
export function siglusSyncSolidMessageFilter(
  state: Pick<SiglusDisplayMwndState, 'message' | 'mwndLayout'>,
  config: WakuConfig,
  color: readonly number[],
  active: boolean,
): void {
  const existing = state.message ? solidFilterLayers.get(state.message) : undefined;
  if (!active || !state.message) {
    if (existing) existing.hidden = true;
    return;
  }
  const [ml = 0, mt = 0, mr = 0, mb = 0] = config.filterMargin;
  const winW = state.mwndLayout?.windowSize[0] ?? 0;
  const winH = state.mwndLayout?.windowSize[1] ?? 0;
  const width = winW - ml - mr;
  const height = winH - mt - mb;
  const [r0 = 0, g0 = 0, b0 = 0, a0 = 0] = config.filterColor;
  if (width <= 0 || height <= 0 || a0 <= 0) {
    if (existing) existing.hidden = true;
    return;
  }
  let layer = existing;
  if (!layer) {
    const doc =
      state.message.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined);
    if (!doc?.createElement || typeof state.message.prepend !== 'function') return;
    layer = doc.createElement('div');
    layer.style.position = 'absolute';
    layer.style.zIndex = '-2';
    layer.style.pointerEvents = 'none';
    if (layer.dataset) layer.dataset.siglusWakuFilterSolid = '1';
    state.message.prepend(layer);
    solidFilterLayers.set(state.message, layer);
  }
  const [addR = 0, addG = 0, addB = 0] = config.filterConfigColor ? color : [];
  const r = Math.min(255, Math.max(0, r0 + addR));
  const g = Math.min(255, Math.max(0, g0 + addG));
  const b = Math.min(255, Math.max(0, b0 + addB));
  layer.style.left = `${ml}px`;
  layer.style.top = `${mt}px`;
  layer.style.width = `${width}px`;
  layer.style.height = `${height}px`;
  layer.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${a0 / 255})`;
  layer.style.opacity = config.filterConfigTr
    ? String(Math.max(0, Math.min(255, color[3] ?? 255)) / 255)
    : '1';
  layer.hidden = false;
}

export function siglusPaintMessageFilter(
  config: WakuConfig,
  canvas: HTMLCanvasElement,
  frame: Graphic,
  color: readonly number[],
): void {
  const [red = 0, green = 0, blue = 0] = config.filterConfigColor ? color : [];
  const last = filterPixels.get(canvas);
  if (
    !last ||
    last.image !== frame.image ||
    last.red !== red ||
    last.green !== green ||
    last.blue !== blue
  ) {
    const pixels = {image: frame.image, red, green, blue};
    drawFilterPixels(canvas, pixels);
    filterPixels.set(canvas, pixels);
    if (!last) {
      canvas.addEventListener?.('contextrestored', () => {
        drawFilterPixels(canvas, filterPixels.get(canvas)!);
      });
    }
  }
  canvas.style.opacity = config.filterConfigTr ? String(color[3]! / 255) : '1';
}

export function siglusApplyMessageFrame(state: SiglusDisplayMwndState, index: number): void {
  state.frameIndex = index;
  for (const asset of wakuAssetsOf(state).values()) {
    if (asset.filterLayer) asset.filterLayer.hidden = true;
    if (asset.wakuLayer) asset.wakuLayer.hidden = true;
  }
  for (const entry of messageFilterOverridesOf(state).values()) {
    if (entry.layer) entry.layer.hidden = true;
  }
  for (const entry of messageFrameOverridesOf(state).values()) {
    if (entry.layer) entry.layer.hidden = true;
  }
  const asset = wakuAssetsOf(state).get(index);
  const cfg = asset?.config ?? parseWakuConfig(state.config, Math.max(0, index));
  const override = messageFilterOverridesOf(state).get(state.windowIndex);
  const filterColor = state.lastFilterColor ?? [0, 0, 0, 255];
  if (override?.layer && override.frame) {
    override.layer.hidden = false;
    paintMessageFilterOf(state, cfg, override.layer, override.frame, filterColor);
    siglusSyncSolidMessageFilter(state, cfg, filterColor, false);
  } else if (asset?.filterLayer && asset.filterFrame) {
    asset.filterLayer.hidden = false;
    paintMessageFilterOf(state, asset.config, asset.filterLayer, asset.filterFrame, filterColor);
    siglusSyncSolidMessageFilter(state, asset.config, filterColor, false);
  } else {
    siglusSyncSolidMessageFilter(state, cfg, filterColor, index >= 0);
  }
  const frameOverride = messageFrameOverridesOf(state).get(state.windowIndex);
  if (frameOverride?.layer) frameOverride.layer.hidden = false;
  else if (asset?.wakuLayer) asset.wakuLayer.hidden = false;
  // Faces carry their per-slot FACE.nnn.POS offsets on the objects
  // themselves (native draw adds them per face); the portrait layer spans
  // the whole window instead of one body's 340px box.
  const windowWidth = state.mwndLayout?.windowSize[0] ?? 1906;
  const windowHeight = state.mwndLayout?.windowSize[1] ?? 353;
  Object.assign(state.portrait.style, {
    left: '0px',
    top: '0px',
    width: `${windowWidth}px`,
    height: `${windowHeight}px`,
  });
  mountFrameActionsOf(state, index);
}

export function siglusMountFrameActions(state: SiglusDisplayMwndState, wakuIndex: number): void {
  if (wakuIndex < 0) {
    state.activeFrameActions = [];
    preserveStageFocusOf(state, () => state.controls.replaceChildren());
    state.controls.hidden = true;
    return;
  }
  const existing = frameActionsByWakuOf(state).get(wakuIndex);
  if (existing) {
    state.activeFrameActions = existing;
    preserveStageFocusOf(state, () =>
      state.controls.replaceChildren(...existing.map((entry) => entry.element)),
    );
    positionMessageButtonsOf(state);
    if (state.activateFrameAction) {
      pageControlsOf(
        state,
        state.activateFrameAction,
        state.frameActionStateResolver,
        state.waitIconRequested,
      );
    }
    return;
  }
  const prefix = `WAKU.${String(wakuIndex).padStart(3, '0')}.BTN.`;
  let hasButtons = false;
  for (const key of state.config.keys()) {
    if (key.startsWith(prefix)) {
      hasButtons = true;
      break;
    }
  }
  if (!hasButtons) {
    frameActionsByWakuOf(state).set(wakuIndex, []);
    state.activeFrameActions = [];
    preserveStageFocusOf(state, () => state.controls.replaceChildren());
    state.controls.hidden = true;
    return;
  }
  if (typeof state.prepareFrameActions !== 'function') {
    // Bare plain receivers without the display-side prepare seam cannot
    // load button graphics; treat the waku as button-less instead of
    // retrying the resolved loading promise forever.
    frameActionsByWakuOf(state).set(wakuIndex, []);
    state.activeFrameActions = [];
    preserveStageFocusOf(state, () => state.controls.replaceChildren());
    state.controls.hidden = true;
    return;
  }
  let loading = frameActionsLoadingOf(state).get(wakuIndex);
  if (!loading) {
    loading = prepareFrameActionsOf(state, wakuIndex).finally(() => {
      frameActionsLoadingOf(state).delete(wakuIndex);
    });
    frameActionsLoadingOf(state).set(wakuIndex, loading);
  }
  void loading
    .then(() => {
      if (state.frameIndex === wakuIndex && !state.signal?.aborted) {
        siglusMountFrameActions(state, wakuIndex);
      }
    })
    .catch(() => {});
}

export function siglusAlignDomText(state: SiglusDisplayMwndState): void {
  if (state.textMode !== 'dom' || !state.text.style.fontSize || state.messageTextSize <= 0) return;
  const context = state.nativeText.getContext('2d')!;
  context.save();
  context.textBaseline = 'top';
  for (const [element, y] of [
    [state.text, state.textMetrics.y],
    [state.speaker, state.speakerMetrics.y],
  ] as const) {
    if (element === state.text && state.mwndLayout?.vertical) continue;
    const {fontSize, fontWeight, fontFamily, lineHeight} = getComputedStyle(element);
    if (Number.parseFloat(fontSize) <= 0) continue;
    const font = `${fontWeight} ${fontSize} ${fontFamily}`;
    const key = `${font} / ${lineHeight}`;
    let offset = domBaselineOffsetsOf(state).get(key);
    if (offset === undefined) {
      const line = document.createElement('div');
      const baseline = document.createElement('span');
      line.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;white-space:pre';
      line.style.font = font;
      line.style.lineHeight = lineHeight;
      baseline.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      line.append('国', baseline);
      state.stage.append(line);
      const cssBaseline = baseline.offsetTop;
      line.remove();
      context.font = font;
      // A top-aligned canvas run starts above its alphabetic baseline.
      offset = -context.measureText('国').alphabeticBaseline - cssBaseline;
      if (state.stage.getClientRects().length) domBaselineOffsetsOf(state).set(key, offset);
    }
    element.style.top = `${y + offset}px`;
  }
  context.restore();
}

/**
 * Native overflow gate leaf 0x5e9ec0 (callers 0x55414d / 0x65c11f check
 * [mwnd+0x1b8] OVERFLOW_CHECK_SIZE > 0 before calling; <= 0 skips the
 * gate entirely). [mwnd+0x1e0] is cur_mwnd_layer_no and [mwnd+0x228] the
 * layer vector (stride 0x1c0) — the gate evaluates the ACTIVE LAYER's
 * current pen ([+0xe0]/[+0xe4]) against its text bounds with the margin
 * subtracted: horizontal allowed iff adjusted penY < [layer+0x130]
 * (bottom copy) - margin; vertical iff adjusted penX > margin -
 * [layer+0x12c] (right copy). Adjustments of [layer+0xf8]+[f0] apply
 * once on overhang and once more for the page-advance caller flag
 * (0x5e9f90 / 0x5e9f3e, outside the overhang conditional).
 */
export function siglusOverflowSlideAllowed(
  state: SiglusDisplayMwndState,
  lines?: readonly {
    cells: readonly {width: number; size?: number}[];
    indent?: number;
    width: number;
  }[],
): boolean {
  const margin = state.mwndLayout?.overflowCheckSize ?? 0;
  if (margin <= 0) return true;
  const pitch = state.messageTextSize + state.textMetrics.lineSpace;
  const size = state.messageTextSize;
  const slack = size + state.textMetrics.spacing;
  const vertical = Boolean(state.mwndLayout?.vertical);
  if (lines) {
    const last = lines.at(-1);
    if (!last) return true;
    const contentWidth = last.width - (last.indent ?? 0);
    const pen =
      state.text.style.textAlign === 'center'
        ? (state.textMetrics.width - contentWidth) / 2 + contentWidth
        : last.width;
    if (vertical) {
      const penY = pen;
      let edi = pitch * (state.textMetrics.rows - 1 - (lines.length - 1));
      if (penY + size > state.textMetrics.width + slack) edi -= pitch;
      edi -= pitch;
      return edi > margin - pitch * state.textMetrics.rows;
    }
    const penX = pen;
    let penY = (lines.length - 1) * pitch;
    if (penX + size > state.textMetrics.width + slack) penY += pitch;
    penY += pitch;
    return penY < state.textMetrics.rows * pitch - margin;
  }
  // DOM path: last fragment rect via Range over append-recorded nodes.
  try {
    if (typeof document.createRange !== 'function') return true;
    const textRect = (state.text as HTMLElement).getBoundingClientRect?.();
    const lastFragment = [...state.currentText].reverse().find((f) => f.text.length > 0);
    const node = lastFragment ? state.fragmentDomNodes?.get(lastFragment) : undefined;
    if (!textRect || !node) return true;
    const range = document.createRange();
    range.selectNode(node as HTMLElement);
    const rect = range.getBoundingClientRect();
    if (vertical) {
      let edi = rect.left - textRect.left;
      if (rect.top - textRect.top + size > state.textMetrics.width + slack) edi -= pitch;
      edi -= pitch;
      return edi > margin - pitch * state.textMetrics.rows;
    }
    let penY = rect.top - textRect.top;
    if (rect.right - textRect.left + size > state.textMetrics.width + slack) penY += pitch;
    penY += pitch;
    return penY < state.textMetrics.rows * pitch - margin;
  } catch {
    return true;
  }
}

export function siglusSyncDomHangingIndent(state: SiglusDisplayMwndState): void {
  if (state.text.style.textAlign === 'center' || !state.currentText.length) {
    state.text.style.paddingInlineStart = '';
    state.text.style.textIndent = '';
    return;
  }
  let openCode = 0;
  let closeCode = 0;
  let depth = 0;
  let active = false;
  let sawFirst = false;
  let bracketSize = state.messageTextSize;
  for (const frag of state.currentText) {
    if (frag.emoji) {
      if (!sawFirst) break;
      continue;
    }
    for (const ch of frag.text) {
      const code = ch.codePointAt(0)!;
      if (!sawFirst) {
        sawFirst = true;
        if (code === 0x300c) {
          openCode = 0x300c;
          closeCode = 0x300d;
          depth = 1;
          active = true;
          bracketSize = frag.size ?? state.messageTextSize;
        } else if (code === 0x300e) {
          openCode = 0x300e;
          closeCode = 0x300f;
          depth = 1;
          active = true;
          bracketSize = frag.size ?? state.messageTextSize;
        } else if (code === 0xff08) {
          openCode = 0xff08;
          closeCode = 0xff09;
          depth = 1;
          active = true;
          bracketSize = frag.size ?? state.messageTextSize;
        } else {
          active = false;
          break;
        }
        continue;
      }
      if (code === openCode) depth++;
      else if (code === closeCode && depth > 0) depth--;
      else if (ch === '\n' && depth === 0) {
        active = false;
        break;
      }
    }
    if (!sawFirst || !active) break;
  }
  if (active) {
    // Native hanging-indent state (0x5ee9aa..0x5eeadf) stores the pen after
    // the opening bracket using the glyph size active at append time
    // (fragment.size), not the latest MOJI_SIZE op.
    const adv = Math.max(0, bracketSize + state.textMetrics.spacing);
    state.text.style.boxSizing = 'border-box';
    state.text.style.paddingInlineStart = `${adv}px`;
    state.text.style.textIndent = `${-adv}px`;
  } else {
    state.text.style.paddingInlineStart = '';
    state.text.style.textIndent = '';
  }
}

export function siglusDrawNativeMessage(
  state: SiglusDisplayMwndState,
  canvas: HTMLCanvasElement,
  slideOffset?: number,
): void {
  const context = canvas.getContext('2d')!;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const family = state.message.style.fontFamily || 'sans-serif';
  const weight = state.message.style.fontWeight || 'normal';
  context.fillStyle = state.messageColors.text;
  context.strokeStyle = state.messageColors.fuchi;
  context.lineJoin = 'round';
  context.lineWidth = 2;
  context.shadowColor = state.messageShadow & 1 ? state.messageColors.shadow : 'transparent';
  context.shadowBlur = 3;
  context.shadowOffsetX = 1;
  context.shadowOffsetY = 2;
  context.textBaseline = 'top';
  const draw = (text: string, x: number, y: number) => {
    const canvasY = y - (state.nativeTextTop ?? 0);
    if (state.messageShadow & 2) context.strokeText(text, x, canvasY);
    context.fillText(text, x, canvasY);
  };
  const speakerSize = state.speakerMetrics.size;
  if (hasSeparateSpeakerOf(state)) {
    context.fillStyle = state.messageColors.nameText;
    context.strokeStyle = state.messageColors.nameFuchi;
    context.shadowColor = state.messageShadow & 1 ? state.messageColors.nameShadow : 'transparent';
    context.font = `${weight} ${speakerSize}px ${family}`;
    if ('letterSpacing' in context) {
      (context as CanvasRenderingContext2D & {letterSpacing: string}).letterSpacing =
        `${state.speakerMetrics.spacing}px`;
    }
    const nameWidth = context.measureText(state.currentName).width;
    const nameX = computeAlignedNameLeft(
      state.speakerMetrics.x,
      state.speakerMetrics.align,
      nameWidth,
    );
    draw(state.currentName, nameX, state.speakerMetrics.y);
    if ('letterSpacing' in context) {
      (context as CanvasRenderingContext2D & {letterSpacing: string}).letterSpacing = '0px';
    }
    context.fillStyle = state.messageColors.text;
    context.strokeStyle = state.messageColors.fuchi;
    context.shadowColor = state.messageShadow & 1 ? state.messageColors.shadow : 'transparent';
  }
  const size = state.messageTextSize;
  if (!size || !state.currentText.length) return;
  const {x, y, width, rows, spacing, lineSpace, rubySize, rubySpace} = state.textMetrics;
  const vertical = Boolean(state.mwndLayout?.vertical);
  const advance = (character: string, fragSize: number) => {
    const unit = character.codePointAt(0)!;
    // Native halfwidth advance is trunc(fragSize/2): the layout converge
    // at 0x5ee6c8..0x5ee6cb runs the signed div2 idiom (`cdq`/`sub`/`sar`)
    // on the size after the halfwidth-table check at 0x5ee6b4 (table from
    // 0x563140), then adds MOJI_SPACE.x at 0x5ee6d3..0x5ee6d9. The old
    // fractional `fragSize / 2` drifted halfwidth glyphs by 0.5px per
    // character at odd sizes (e.g. rubySize 13).
    return (
      (unit <= 0x7f || (unit >= 0xff61 && unit <= 0xff9f) ? Math.trunc(fragSize / 2) : fragSize) +
      spacing
    );
  };
  const lines: {
    cells: {
      character: string;
      ruby?: string;
      color?: number;
      width: number;
      emojiIndex?: number;
      emojiSize?: number;
      size?: number;
      penShiftX?: number;
      penShiftY?: number;
    }[];
    indent: number;
    width: number;
  }[] = [];
  const indentState = createSiglusHangingIndentState();
  let line: (typeof lines)[number] = {cells: [], indent: 0, width: 0};
  const nextLine = () => {
    lines.push(line);
    line = {cells: [], indent: indentState.indentPos, width: indentState.indentPos};
    indentState.lineHead = indentState.indentCnt === 0;
  };
  const add = (
    character: string,
    ruby: string | undefined,
    color: number | undefined,
    widthOverride?: number,
    firstCode?: number,
    emojiIndex?: number,
    emojiSize?: number,
    cellSize?: number,
    penShift?: {x: number; y: number},
  ) => {
    const fragSize = cellSize ?? size;
    const cellWidth =
      widthOverride ??
      Array.from(character).reduce((total, unit) => total + advance(unit, fragSize), 0);
    if (line.cells.length && line.width + cellWidth > width) {
      // Kinsoku (layout converge 0x5ee739 + predicate 0x5ee0e0): a
      // prohibited line-start char stays on the current line while the
      // next pen position stays within width + one pitch; a space or
      // U+3000 that wraps is discarded (0x5ee754/0x5ee75f).
      const first = firstCode ?? character.codePointAt(0);
      const prohibited = first !== undefined && SIGLUS_KINSOKU_CODES.has(first & 0xffff);
      if (!(prohibited && line.width + cellWidth <= width + fragSize + spacing)) {
        nextLine();
        if (character === ' ' || character === '\u3000') return;
      }
    }
    const lineStartWidth = line.width;
    line.cells.push({
      character,
      ruby,
      color,
      width: cellWidth,
      emojiIndex,
      emojiSize,
      size: fragSize,
      penShiftX: penShift?.x ?? 0,
      penShiftY: penShift?.y ?? 0,
    });
    line.width += cellWidth;
    if (emojiIndex === undefined) {
      let pen = lineStartWidth;
      for (const ch of character) {
        pen += advance(ch, fragSize);
        stepSiglusHangingIndent(indentState, ch.codePointAt(0)!, pen);
      }
    } else {
      indentState.lineHead = false;
    }
  };
  for (const {text, ruby, color, emoji, size: fragSizeRaw, penShift} of state.currentText) {
    const fragSize = fragSizeRaw ?? size;
    if (emoji) {
      // Emoji glyph (layout 0x5ee4b0): full advance, image at spec size;
      // the kinsoku predicate sees the token number as its code (0x65b461).
      add(
        '',
        undefined,
        color,
        fragSize + spacing,
        emoji.index,
        emoji.index,
        emoji.size || fragSize,
        fragSize,
        penShift,
      );
    } else if (ruby)
      // Native empty-target gate (0x5ef301): ruby over an empty base run
      // is suppressed and cleared, never drawn (Pillar2 #170).
      add(
        text,
        text ? ruby : undefined,
        color,
        undefined,
        undefined,
        undefined,
        undefined,
        fragSize,
        penShift,
      );
    else
      for (const character of text) {
        if (character === '\n') nextLine();
        else
          add(
            character,
            undefined,
            color,
            undefined,
            undefined,
            undefined,
            undefined,
            fragSize,
            penShift,
          );
      }
  }
  nextLine();
  const pitch = size + lineSpace;
  const offset =
    slideOffset ??
    updateSlideOf(state, overflowSlideAllowedOf(state, lines) ? (lines.length - rows) * pitch : 0);
  if (state.slideTime !== undefined) {
    context.save();
    context.beginPath();
    if (vertical) context.rect(x, 0, pitch * rows + rubySize + rubySpace + 2, canvas.height);
    else
      context.rect(
        0,
        y - (state.nativeTextTop ?? 0) - rubySize - rubySpace - 2,
        canvas.width,
        pitch * rows + rubySize + rubySpace + 2,
      );
    context.clip();
  }
  let previousColor: number | undefined;
  for (const [index, row] of lines.entries()) {
    const block = index * pitch - offset;
    const firstColumnX = x + pitch * (rows - 1);
    const columnX = firstColumnX - block;
    const rowY = y + block;
    const indent =
      state.text.style.textAlign === 'center' ? (width - (row.width - row.indent)) / 2 : row.indent;
    let inline = indent;
    for (const cell of row.cells) {
      if (cell.color !== previousColor) {
        context.fillStyle = tableColorOf(state, cell.color ?? -1) ?? state.messageColors.text;
        previousColor = cell.color;
      }
      context.font = `${weight} ${cell.size ?? size}px ${family}`;
      let glyph = inline;
      if (cell.emojiIndex !== undefined) {
        const frame = state.emojiFrames?.get(cell.emojiIndex);
        const emojiSize = cell.emojiSize ?? size;
        if (frame) {
          if (vertical) {
            context.drawImage(
              frame.image as CanvasImageSource,
              columnX + (cell.penShiftX ?? 0),
              y + glyph + (cell.penShiftY ?? 0),
              emojiSize,
              emojiSize,
            );
          } else {
            context.drawImage(
              frame.image as CanvasImageSource,
              x + glyph + (cell.penShiftX ?? 0),
              rowY + (cell.penShiftY ?? 0),
              emojiSize,
              emojiSize,
            );
          }
        }
        glyph += cell.width;
      }
      for (const character of cell.character) {
        if (vertical)
          draw(character, columnX + (cell.penShiftX ?? 0), y + glyph + (cell.penShiftY ?? 0));
        else draw(character, x + glyph + (cell.penShiftX ?? 0), rowY + (cell.penShiftY ?? 0));
        glyph += advance(character, cell.size ?? size);
      }
      if (cell.ruby) {
        context.font = `${weight} ${rubySize}px ${family}`;
        // Native placer 0x5ef2b0 distributes ruby glyphs across the base
        // advance: spacing = trunc((base - n*rubySize) / (n+1)) signed idiv
        // (horizontal 0x5ef6d8; vertical 0x5ef418). Every ruby cell advances
        // by the constant rubySize (0x5ef873/0x5ef8e3 horizontal,
        // 0x5ef5b9/0x5ef629 vertical), not by a halfwidth advance or
        // MOJI_SPACE.x. A halfwidth ruby glyph is nudged by trunc(rubySize/4)
        // (0x5ef7c8..0x5ef7d7 horizontal, 0x5ef50e..0x5ef51d vertical) so it
        // centers inside its full ruby cell. When spacing < 0 (0x5ef446 /
        // 0x5ef703), native clamps spacing to 0 and centers ruby over the
        // base; the centered start clamps to the base start when the ABSOLUTE
        // start would cross < 0 (cmovs at 0x5ef47c vertical / 0x5ef73c
        // horizontal), and right/bottom-aligns to the base end when the ruby
        // end reaches bound+size ([layer+0x130]+[+0x18] at 0x5ef483..0x5ef49c
        // vertical, [+0x12c]+[+0x18] at 0x5ef73f..0x5ef756 horizontal; TS
        // bound = textMetrics.width).
        const characters = Array.from(cell.ruby);
        const rubyTotal = characters.length * rubySize;
        const rubyHalfwidthNudge = (character: string) => {
          const unit = character.codePointAt(0)!;
          return unit <= 0x7f || (unit >= 0xff61 && unit <= 0xff9f) ? Math.trunc(rubySize / 4) : 0;
        };
        if (vertical) {
          let spacing = Math.trunc((cell.width - rubyTotal) / (characters.length + 1));
          let offset = spacing;
          if (spacing < 0) {
            spacing = 0;
            const centered = Math.trunc(cell.width / 2) - Math.trunc(rubyTotal / 2);
            const baseY = y + inline + (cell.penShiftY ?? 0);
            offset = baseY + centered < 0 ? 0 : centered;
            if (baseY + offset + rubyTotal >= y + width + size) offset = cell.width - rubyTotal;
          }
          let top = y + inline + (cell.penShiftY ?? 0) + offset;
          for (const character of characters) {
            draw(
              character,
              columnX + (cell.penShiftX ?? 0) + (cell.size ?? size) + rubySpace,
              top + rubyHalfwidthNudge(character),
            );
            top += spacing + rubySize;
          }
        } else {
          let spacing = Math.trunc((cell.width - rubyTotal) / (characters.length + 1));
          let offset = spacing;
          if (spacing < 0) {
            spacing = 0;
            const centered = Math.trunc(cell.width / 2) - Math.trunc(rubyTotal / 2);
            const baseX = x + inline + (cell.penShiftX ?? 0);
            offset = baseX + centered < 0 ? 0 : centered;
            if (baseX + offset + rubyTotal >= x + width + size) offset = cell.width - rubyTotal;
          }
          let rubyX = x + inline + (cell.penShiftX ?? 0) + offset;
          context.textAlign = 'start';
          for (const character of characters) {
            draw(
              character,
              rubyX + rubyHalfwidthNudge(character),
              rowY + (cell.penShiftY ?? 0) - rubySize - rubySpace,
            );
            rubyX += spacing + rubySize;
          }
        }
      }
      inline += cell.width;
    }
    if (canvas === state.nativeText && index === lines.length - 1) {
      const last = row.cells.at(-1);
      state.nativeWaitPen = {
        x: (vertical ? columnX + size : x + inline) + (last?.penShiftX ?? 0),
        y: (vertical ? y + inline : rowY) + (last?.penShiftY ?? 0),
      };
    }
  }
  if (state.slideTime !== undefined) context.restore();
}

export function siglusMessageButtonCount(state: SiglusDisplayMwndState, window: number): number {
  const {wakuNo} =
    state.windowIndex === window && state.mwndLayout
      ? state.mwndLayout
      : parseMwndLayout(state.config, window);
  if (wakuNo < 0) return 0;
  const loaded = frameActionsByWakuOf(state).get(wakuNo);
  if (loaded) return loaded.length;
  const wakuTag = String(wakuNo).padStart(3, '0');
  const patternRe = new RegExp(`^WAKU\\.${wakuTag}\\.BTN\\.(\\d+)\\.TYPE$`);
  let count = 0;
  for (const key of state.config.keys()) if (patternRe.test(key)) count++;
  return count;
}

export function siglusMessageButtonPointerState(
  state: SiglusDisplayMwndState,
  window: number,
  buttonId: number,
): number {
  const {wakuNo} =
    state.windowIndex === window && state.mwndLayout
      ? state.mwndLayout
      : parseMwndLayout(state.config, window);
  const entry = frameActionsByWakuOf(state)
    .get(wakuNo)
    ?.find((item) => item.action.id === buttonId);
  if (!entry) return 0;
  const btnState = messageButtonStatesOf(state).get(`${window}.${buttonId}`);
  if (btnState?.visible === false) return 0;
  const resolved = entry.decorative ? 'normal' : state.frameActionStateResolver?.(entry.action);
  if (resolved === 'hidden') return 0;
  if (entry.button?.disabled || resolved === 'disabled') return 4;
  if (entry.action.state === 1) return 3;
  if (entry.pointerState === 'push') return 2;
  if (entry.pointerState === 'hit') return 1;
  return 0;
}

export function siglusMessageButtonState(
  state: SiglusDisplayMwndState,
  window: number,
  id: number,
) {
  const key = `${window}.${id}`;
  let entry = messageButtonStatesOf(state).get(key);
  if (!entry) {
    entry = {visible: true, posX: 0, posY: 0, repX: 0, repY: 0, patno: 0};
    messageButtonStatesOf(state).set(key, entry);
  }
  return entry;
}

export function siglusOffsetMessageButton(
  state: SiglusDisplayMwndState,
  window: number,
  id: number,
  axis: 'x' | 'y',
  value: number,
  timing?: KeyframeAnimationOptions,
  kind: 'pos' | 'rep' = 'pos',
): void {
  const btnState = siglusMessageButtonState(state, window, id);
  if (kind === 'pos') {
    const ends = (btnState.positionEventEnds ??= {});
    if (timing)
      ends[axis] =
        siglusGameNow(state as unknown as SiglusClockState) +
        Number(timing.duration ?? 0) +
        Number(timing.delay ?? 0);
    else delete ends[axis];
  }
  const field = kind === 'rep' ? (axis === 'x' ? 'repX' : 'repY') : axis === 'x' ? 'posX' : 'posY';
  if (btnState[field] === value) return;
  btnState[field] = value;
  if (window !== state.windowIndex) return;
  const entry = activeFrameActionsOf(state).find(({action}) => action.id === id);
  if (!entry) return;
  const {element} = entry;
  const from = timing ? getComputedStyle(element).translate : '';
  entry.motion?.cancel();
  element.style.translate = `${btnState.posX + btnState.repX}px ${btnState.posY + btnState.repY}px`;
  entry.motion = timing
    ? element.animate([{translate: from}, {translate: element.style.translate}], timing)
    : undefined;
}

export function siglusMessageButtonPositionEventActive(
  state: SiglusDisplayMwndState,
  window: number,
  id: number,
  axis: 'x' | 'y',
): boolean {
  return (
    (messageButtonStatesOf(state).get(`${window}.${id}`)?.positionEventEnds?.[axis] ?? 0) >
    siglusGameNow(state as unknown as SiglusClockState)
  );
}

export function siglusEndMessageButtonPositionEvent(
  state: SiglusDisplayMwndState,
  window: number,
  id: number,
  axis: 'x' | 'y',
): void {
  const btnState = messageButtonStatesOf(state).get(`${window}.${id}`);
  if (btnState?.positionEventEnds) delete btnState.positionEventEnds[axis];
  if (window === state.windowIndex) {
    const entry = activeFrameActionsOf(state).find(({action}) => action.id === id);
    entry?.motion?.cancel();
    if (entry) entry.motion = undefined;
  }
}

export function siglusSetMessageButtonProperty(
  state: SiglusDisplayMwndState,
  window: number,
  id: number,
  prop: 0 | 1 | 3 | 4,
  value?: number,
): number {
  const btnState = siglusMessageButtonState(state, window, id);
  if (value !== undefined) {
    const next = value | 0;
    if (prop === 0) btnState.visible = Boolean(next);
    else if (prop === 1) btnState.patno = next;
    else if (prop === 3) btnState.posX = next;
    else btnState.posY = next;
    if (btnState.positionEventEnds) {
      if (prop === 3) delete btnState.positionEventEnds.x;
      if (prop === 4) delete btnState.positionEventEnds.y;
    }
    if (window === state.windowIndex) {
      const entry = activeFrameActionsOf(state).find(({action}) => action.id === id);
      if (entry) {
        if (prop === 3 || prop === 4) {
          entry.motion?.cancel();
          entry.motion = undefined;
          entry.element.style.translate = `${btnState.posX + btnState.repX}px ${btnState.posY + btnState.repY}px`;
        } else {
          if (prop === 1) entry.element.dataset.patno = String(btnState.patno);
          entry.refresh();
        }
      }
    }
  }
  if (prop === 0) return Number(btnState.visible);
  if (prop === 1) return btnState.patno;
  return prop === 3 ? btnState.posX : btnState.posY;
}

/** Positions one WAKU button element from its current G00 cut pivot. */
export function siglusPositionFrameActionEntry(
  state: SiglusDisplayMwndState,
  entry: SiglusFrameActionEntry,
): void {
  const windowPos = state.mwndLayout?.windowPos ?? [
    Number.parseFloat(state.message.style.left) || 0,
    Number.parseFloat(state.message.style.top) || 0,
  ];
  const windowSize = state.mwndLayout?.windowSize ?? [
    Number.parseFloat(state.message.style.width) || state.width,
    Number.parseFloat(state.message.style.height) || state.height,
  ];
  const {action, element} = entry;
  entry.motion?.cancel();
  entry.motion = undefined;
  const origin = computeWakuButtonOrigin(
    entry.anchor,
    windowPos,
    windowSize,
    entry.posX,
    entry.posY,
    entry.frameOrigin,
  );
  element.style.left = `${origin.left}px`;
  element.style.top = `${origin.top}px`;
  const btnState = messageButtonStatesOf(state).get(`${state.windowIndex}.${action.id}`);
  const tx = (btnState?.posX ?? 0) + (btnState?.repX ?? 0);
  const ty = (btnState?.posY ?? 0) + (btnState?.repY ?? 0);
  element.style.translate = `${tx}px ${ty}px`;
  if (btnState) element.dataset.patno = String(btnState.patno);
}

export function siglusPositionMessageButtons(state: SiglusDisplayMwndState): void {
  for (const entry of activeFrameActionsOf(state)) {
    // The active G00 cut (hover/push/disabled/patno) can carry a different
    // pivot and size; refresh first so the anchor math uses that cut.
    entry.refresh();
    siglusPositionFrameActionEntry(state, entry);
  }
}
