/**
 * Message-window text state for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates and passes
 * `this as unknown as SiglusDisplayMessageTextState`, so
 * plain-object `.call()` receivers keep working (own-property stubs
 * for the display-private siblings — `paintMessageText`,
 * `styleMessageText`, `updateSpeakerVisibility`, `tableColor`,
 * `drawNativeMessage`, `alignDomText`, `graphic`, `node`, `face`,
 * `appendRun`, `pageControls`, … — win over the extracted
 * fallbacks, exactly as in display-mwnd.ts / display-message-flow.ts).
 *
 * This leaf owns the remaining inline message behaviours: waku
 * layer preparation and message filter/frame overrides, DOM/native
 * text styling and slide painting, speaker/nameplate visibility,
 * open/close visibility animations, and message snapshot
 * save/load. Frame-button state and glyph layout stay in
 * display-mwnd.ts; append runs and window selection stay in
 * display-message-flow.ts.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - MWND size op 0x554cae writes the active text layer's size for
 *   subsequent glyphs only; pen offset op84 0x554c3c (+0xe8/+0xec,
 *   layout consumer 0x5ee8a5) and layer tuple op86 0x554dd8 ->
 *   leaf 0x5ea0d0 (+0x194..+0x1a0, flag +0x1a7) are stored verbatim
 *   below.
 * - Speaker alignment disc-118: 0x5ea7c0 and 0x5e8733..0x5e8858
 *   align the WAKU rectangle at NAME_WINDOW_POS before text offsets.
 * - Ruby placer 0x5ef2b0 suppresses ruby when a newline intervenes
 *   before the base run (gate at 0x5ef3b3); `siglusDisplayNewline`
 *   drops the pending reading first, matching that gate.
 * - DOM speaker palette disc-120: 0x5f00d9..0x5f0136 stages each
 *   glyph's fill, shadow, and outline from the name palette
 *   (`messageColors.nameFuchi` / `nameShadow` in `styleMessageText`).
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); the message
 *   filter layers painted here ride the same blend on the GPU path.
 */
import {getDomTextStyle, domTextFamily} from '../../text/dom-text-style.js';
import {readSiglusToneCurves, type SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import type {G00Image} from '../../formats/siglus/g00.js';
import {siglusFontShadow} from './configuration.js';
import {
  siglusCancelRawFrame,
  siglusGameNow,
  siglusSubscribeFrame,
  type SiglusClockState,
} from './clock.js';
import {
  computeAlignedNameLeft,
  computeSpriteOffset,
  listConfiguredWakuIndices,
  parseDefaultMwndNo,
  parseIconConfig,
  parseMwndLayout,
  parseWakuConfig,
  type IconConfig,
  type MwndAnimation,
  type MwndLayout,
  type NameAlign,
  type WakuConfig,
} from './mwnd.js';
import {
  siglusAlignDomText,
  siglusApplyMessageFrame,
  siglusDrawNativeMessage,
  siglusOverflowSlideAllowed,
  siglusPaintMessageFilter,
  siglusSyncSolidMessageFilter,
  siglusSyncDomHangingIndent,
  type SiglusDisplayMwndState,
  type SiglusWakuAsset,
} from './display-mwnd.js';
import {
  siglusAppendRun,
  siglusPrepareFonts,
  siglusPrepareFrameActions,
  siglusSelectMessageWindow,
  type SiglusDisplayMessageFlowState,
} from './display-message-flow.js';
import {
  siglusGraphic,
  siglusNode,
  siglusResource,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import {siglusDisplayFace, siglusDisplaySpriteFace} from './display-media.js';
import {
  siglusDrawObjects,
  type SiglusDisplayCompositorState,
  type SiglusObjectLayerScope,
  type SiglusLayerRedraw,
} from './display-compositor.js';
import {siglusPageControls, type SiglusDisplayUiState} from './display-ui.js';
import type {DrawObject, Graphic, SiglusFrameAction} from './object-events.js';
import type {SiglusMessageSnapshot, SiglusTextFragment} from './text-layout.js';
import type {ByteSource} from '../../core/source.js';

/** One message filter/frame override entry (per-window waku layer file). */
export interface SiglusMessageLayerOverrideEntry {
  file: string;
  layer?: HTMLCanvasElement;
  frame?: Graphic;
}

export interface SiglusDisplayMessageTextState {
  config: ReadonlyMap<string, string>;
  files?: ReadonlyMap<string, ByteSource>;
  layers?: HTMLElement;
  signal?: AbortSignal;
  width?: number;
  height?: number;
  stage?: HTMLElement;
  root?: HTMLElement;
  message: HTMLElement;
  messageObjects?: HTMLElement;
  nameplate?: HTMLElement;
  portrait?: HTMLElement;
  controls?: HTMLElement;
  text: HTMLElement;
  speaker: HTMLElement;
  nativeText: HTMLCanvasElement;
  windowIndex: number;
  frameIndex?: number;
  defaultTextSize?: number;
  messageTextSize?: number;
  messageShadow?: number;
  messageDisplayed?: boolean;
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
  speakerMetrics?: {x: number; y: number; align: NameAlign; spacing: number; size: number};
  mwndLayout?: MwndLayout;
  messageColors: {
    text: string;
    shadow: string;
    fuchi: string;
    nameText: string;
    nameShadow: string;
    nameFuchi: string;
  };
  wakuAssets?: Map<number, SiglusWakuAsset>;
  waitIcons?: Map<number, {config: IconConfig; frames: Graphic[]}>;
  messageFilterOverrides?: Map<number, SiglusMessageLayerOverrideEntry>;
  messageFrameOverrides?: Map<number, SiglusMessageLayerOverrideEntry>;
  lastFilterColor?: readonly number[];
  toneCurves?: ReadonlyMap<number, SiglusToneCurve>;
  loadedFonts?: FontFace[];
  fontNames?: Map<string, string>;
  nameplateFilter?: HTMLCanvasElement;
  nameplateFrame?: HTMLCanvasElement;
  hasMessageFaces?: boolean;
  currentName?: string;
  currentText: SiglusTextFragment[];
  ruby?: string;
  currentFace?: string;
  currentFaceCostume?: string;
  messageTextColors?: Map<number, number>;
  nativeTextTop?: number;
  slideTime?: number;
  slideOffset?: number;
  slideTarget?: number;
  slideOrigin?: number;
  slideStarted?: number;
  slideFrame?: number;
  mwndPenOffset?: {x: number; y: number};
  mwndLayerTuple?: {values: number[]; enabled: boolean};
  messagePosition?: readonly [number, number];
  messageVisibilityAnimation?: Animation;
  messageOpening?: Promise<void>;
  pendingOpenAnimation?: MwndAnimation;
  /** Display-private seams; own-property stubs on plain receivers win. */
  paintMessageText?(): void;
  styleMessageText?(): void;
  updateSpeakerVisibility?(): void;
  hasSeparateSpeaker?(): boolean;
  mountNameplate?(index: number): void;
  tableColor?(index: number): string | undefined;
  fontFamily?(name?: string): string;
  paintMessageFilter?(
    config: WakuConfig,
    canvas: HTMLCanvasElement,
    frame: Graphic,
    color: readonly number[],
  ): void;
  applyMessageFrame?(index: number): void;
  drawNativeMessage?(canvas: HTMLCanvasElement, slideOffset?: number): void;
  alignDomText?(): void;
  syncDomHangingIndent?(): void;
  overflowSlideAllowed?(
    lines?: readonly {
      cells: readonly {width: number; size?: number}[];
      indent?: number;
      width: number;
    }[],
  ): boolean;
  updateSlide?(overflow: number): number;
  resetSlide?(): void;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  resource?(name: string): Promise<G00Image>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  spriteFace?(prefix: string, actor: string, pose: string, expression: string): Promise<Graphic>;
  face?(code: string, costume?: string): Promise<void>;
  name?(value: string, emitInline?: boolean): void;
  append?(value: string): void;
  appendRun?(value: string, color?: number): unknown;
  annotate?(value: string): void;
  clearText?(): void;
  clearFace?(): void;
  repPosition?(x: number, y: number): void;
  setMessageSlide?(time?: number): void;
  selectMessageWindow?(index: number): void;
  setTextSize?(size?: number): void;
  finishMessageSlide?(): void;
  restoreMessageTextColors?(colors: SiglusMessageSnapshot['textColors']): void;
  cancelMessageVisibilityAnimation?(): void;
  playMessageOpenAnimation?(anime: MwndAnimation): Promise<void> | undefined;
  messageAnimationKeyframes?(type: number, closing: boolean): Keyframe[];
  closeMessage?(): void;
  pageControls?(
    activate?: (action: SiglusFrameAction) => void,
    state?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled',
    waitIcon?: boolean,
  ): void;
  preserveStageFocus?(mutate: () => void): void;
  syncHoverAfterDomUpdate?(): void;
  drawObjects?(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate?: boolean,
    layerScope?: SiglusObjectLayerScope,
    redraw?: SiglusLayerRedraw,
  ): Promise<HTMLElement>;
  setMessageFont?(name?: string, bold?: boolean, shadow?: number): void;
  prepareToneCurves?(): Promise<void>;
  prepareFonts?(): Promise<void>;
  prepareWakuLayers?(): Promise<void>;
  prepareFrameActions?(wakuIndex?: number): Promise<void>;
  setMessageTextColor?(color: number, windowIndex?: number): void;
}

type MessageTextState = SiglusDisplayMessageTextState;

function mwndStateOf(state: MessageTextState): SiglusDisplayMwndState {
  return state as unknown as SiglusDisplayMwndState;
}
function flowStateOf(state: MessageTextState): SiglusDisplayMessageFlowState {
  return state as unknown as SiglusDisplayMessageFlowState;
}
function graphicsStateOf(state: MessageTextState): SiglusDisplayGraphicsState {
  return state as unknown as SiglusDisplayGraphicsState;
}

function wakuAssetsOf(state: MessageTextState): Map<number, SiglusWakuAsset> {
  state.wakuAssets ??= new Map();
  return state.wakuAssets;
}
function waitIconsOf(
  state: MessageTextState,
): Map<number, {config: IconConfig; frames: Graphic[]}> {
  state.waitIcons ??= new Map();
  return state.waitIcons;
}
function filesMapOf(state: MessageTextState): ReadonlyMap<string, ByteSource> | undefined {
  return state.files;
}

function graphicOf(state: MessageTextState, name: string, pattern = 0): Promise<Graphic> {
  return typeof state.graphic === 'function'
    ? state.graphic(name, pattern)
    : siglusGraphic(graphicsStateOf(state), name, pattern);
}
function resourceOf(state: MessageTextState, name: string): Promise<G00Image> {
  return typeof state.resource === 'function'
    ? state.resource(name)
    : siglusResource(graphicsStateOf(state), name);
}
function nodeOf(state: MessageTextState, graphic: Graphic): HTMLCanvasElement {
  return typeof state.node === 'function' ? state.node(graphic) : siglusNode(graphic);
}
function spriteFaceOf(
  state: MessageTextState,
  prefix: string,
  actor: string,
  pose: string,
  expression: string,
): Promise<Graphic> {
  return typeof state.spriteFace === 'function'
    ? state.spriteFace(prefix, actor, pose, expression)
    : siglusDisplaySpriteFace(state, prefix, actor, pose, expression);
}
function faceOf(state: MessageTextState, code: string, costume?: string): Promise<void> {
  return typeof state.face === 'function'
    ? state.face(code, costume)
    : siglusDisplayFace(state, code, costume);
}
function paintMessageTextOf(state: MessageTextState): void {
  if (typeof state.paintMessageText === 'function') state.paintMessageText();
  else siglusDisplayPaintMessageText(state);
}
function styleMessageTextOf(state: MessageTextState): void {
  if (typeof state.styleMessageText === 'function') state.styleMessageText();
  else siglusDisplayStyleMessageText(state);
}
function updateSpeakerVisibilityOf(state: MessageTextState): void {
  if (typeof state.updateSpeakerVisibility === 'function') state.updateSpeakerVisibility();
  else siglusDisplayUpdateSpeakerVisibility(state);
}
function hasSeparateSpeakerOf(state: MessageTextState): boolean {
  if (typeof state.hasSeparateSpeaker === 'function') return state.hasSeparateSpeaker();
  return siglusDisplayHasSeparateSpeaker(state);
}
function applyMessageFrameOf(state: MessageTextState, index: number): void {
  if (typeof state.applyMessageFrame === 'function') state.applyMessageFrame(index);
  else siglusApplyMessageFrame(mwndStateOf(state), index);
}
function paintMessageFilterOf(
  state: MessageTextState,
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
function drawNativeMessageOf(
  state: MessageTextState,
  canvas: HTMLCanvasElement,
  slideOffset?: number,
): void {
  if (typeof state.drawNativeMessage === 'function') state.drawNativeMessage(canvas, slideOffset);
  else siglusDrawNativeMessage(mwndStateOf(state), canvas, slideOffset);
}
function alignDomTextOf(state: MessageTextState): void {
  if (typeof state.alignDomText === 'function') state.alignDomText();
  else siglusAlignDomText(mwndStateOf(state));
}
function syncDomHangingIndentOf(state: MessageTextState): void {
  if (typeof state.syncDomHangingIndent === 'function') state.syncDomHangingIndent();
  else siglusSyncDomHangingIndent(mwndStateOf(state));
}
function resetSlideOf(state: MessageTextState): void {
  if (typeof state.resetSlide === 'function') state.resetSlide();
  else siglusDisplayResetSlide(state);
}
function pageControlsOf(state: MessageTextState): void {
  if (typeof state.pageControls === 'function') state.pageControls();
  else siglusPageControls(state as unknown as SiglusDisplayUiState);
}
function cancelMessageVisibilityAnimationOf(state: MessageTextState): void {
  if (typeof state.cancelMessageVisibilityAnimation === 'function')
    state.cancelMessageVisibilityAnimation();
  else siglusDisplayCancelMessageVisibilityAnimation(state);
}
function messageAnimationKeyframesOf(
  state: MessageTextState,
  type: number,
  closing: boolean,
): Keyframe[] {
  return typeof state.messageAnimationKeyframes === 'function'
    ? state.messageAnimationKeyframes(type, closing)
    : siglusDisplayMessageAnimationKeyframes(type, closing);
}
function playMessageOpenAnimationOf(
  state: MessageTextState,
  anime: MwndAnimation,
): Promise<void> | undefined {
  return typeof state.playMessageOpenAnimation === 'function'
    ? state.playMessageOpenAnimation(anime)
    : siglusDisplayPlayMessageOpenAnimation(state, anime);
}
function closeMessageOf(state: MessageTextState): void {
  if (typeof state.closeMessage === 'function') state.closeMessage();
  else siglusDisplayCloseMessage(state);
}
function overflowSlideAllowedOf(state: MessageTextState): boolean {
  return typeof state.overflowSlideAllowed === 'function'
    ? state.overflowSlideAllowed()
    : siglusOverflowSlideAllowed(mwndStateOf(state));
}
function updateSlideOf(state: MessageTextState, overflow: number): number {
  return typeof state.updateSlide === 'function'
    ? state.updateSlide(overflow)
    : siglusDisplayUpdateSlide(state, overflow);
}
function drawObjectsOf(
  state: MessageTextState,
  objects: Iterable<DrawObject>,
): Promise<HTMLElement> {
  return typeof state.drawObjects === 'function'
    ? state.drawObjects(objects, () => {}, false, 'message')
    : siglusDrawObjects(
        state as unknown as SiglusDisplayCompositorState,
        objects,
        () => {},
        false,
        'message',
      );
}

// --- Preparation -----------------------------------------------------------

export async function siglusDisplayPrepareToneCurves(state: MessageTextState): Promise<void> {
  const toneFile = state.config.get('TONECURVE_FILE')?.split('"')[1]?.toLowerCase();
  const toneSource = toneFile && filesMapOf(state)?.get(`dat/${toneFile}`);
  if (toneSource)
    state.toneCurves = readSiglusToneCurves(
      await toneSource.read(0, toneSource.size, state.signal!),
    );
}

export async function siglusDisplayPrepareWakuLayers(state: MessageTextState): Promise<void> {
  const files = filesMapOf(state);
  for (const wakuIndex of listConfiguredWakuIndices(state.config)) {
    const config = parseWakuConfig(state.config, wakuIndex);
    let filterLayer: HTMLCanvasElement | undefined;
    let filterFrame: Graphic | undefined;
    let wakuLayer: HTMLCanvasElement | undefined;
    let wakuFrame: Graphic | undefined;
    if (config.filterFile && files?.has(`g00/${config.filterFile.toLowerCase()}.g00`)) {
      filterFrame = await graphicOf(state, config.filterFile);
      const offset = computeSpriteOffset(0, 0, filterFrame);
      filterLayer = nodeOf(state, filterFrame);
      filterLayer.style.left = `${offset.left}px`;
      filterLayer.style.top = `${offset.top}px`;
      filterLayer.style.zIndex = '-2';
      filterLayer.style.pointerEvents = 'none';
      filterLayer.dataset.siglusWakuFilter = String(wakuIndex);
      filterLayer.hidden = true;
      state.message.prepend(filterLayer);
    }
    if (config.wakuFile && files?.has(`g00/${config.wakuFile.toLowerCase()}.g00`)) {
      wakuFrame = await graphicOf(state, config.wakuFile);
      const offset = computeSpriteOffset(0, 0, wakuFrame);
      wakuLayer = nodeOf(state, wakuFrame);
      wakuLayer.style.left = `${offset.left}px`;
      wakuLayer.style.top = `${offset.top}px`;
      wakuLayer.style.zIndex = '-1';
      wakuLayer.style.pointerEvents = 'none';
      wakuLayer.dataset.siglusWakuFrame = String(wakuIndex);
      wakuLayer.hidden = true;
      state.message.prepend(wakuLayer);
    }
    wakuAssetsOf(state).set(wakuIndex, {
      config,
      filterLayer,
      filterFrame,
      wakuLayer,
      wakuFrame,
    });
    for (const iconId of [config.iconNo, config.pageIconNo]) {
      if (iconId >= 0 && !waitIconsOf(state).has(iconId)) {
        const iconCfg = parseIconConfig(state.config, iconId);
        if (iconCfg.file && files?.has(`g00/${iconCfg.file.toLowerCase()}.g00`)) {
          const res = await resourceOf(state, iconCfg.file);
          const count = Math.max(1, Math.min(res.count, iconCfg.count));
          const frames: Graphic[] = [];
          for (let cut = 0; cut < count; cut++)
            frames.push(await graphicOf(state, iconCfg.file, cut));
          waitIconsOf(state).set(iconId, {config: iconCfg, frames});
        }
      }
    }
  }
}

export async function siglusDisplayPrepare(state: MessageTextState): Promise<void> {
  const defaultMwnd = parseDefaultMwndNo(state.config);
  const defaultWaku = Math.max(0, parseMwndLayout(state.config, defaultMwnd).wakuNo);
  await Promise.all([
    typeof state.prepareToneCurves === 'function'
      ? state.prepareToneCurves()
      : siglusDisplayPrepareToneCurves(state),
    typeof state.prepareFonts === 'function'
      ? state.prepareFonts()
      : siglusPrepareFonts(flowStateOf(state)),
    typeof state.prepareWakuLayers === 'function'
      ? state.prepareWakuLayers()
      : siglusDisplayPrepareWakuLayers(state),
    typeof state.prepareFrameActions === 'function'
      ? state.prepareFrameActions(defaultWaku)
      : siglusPrepareFrameActions(flowStateOf(state), defaultWaku),
  ]);
  state.signal?.throwIfAborted();
  if (typeof state.setMessageFont === 'function')
    state.setMessageFont(state.config.get('CONFIG.FONT.NAME')?.split('"')[1]);
  else siglusDisplaySetMessageFont(state, state.config.get('CONFIG.FONT.NAME')?.split('"')[1]);
  if (typeof state.selectMessageWindow === 'function') state.selectMessageWindow(defaultMwnd);
  else siglusSelectMessageWindow(flowStateOf(state), defaultMwnd);
}

// --- Message filter / frame layers ----------------------------------------

export function siglusDisplaySetMessageFilter(
  state: MessageTextState,
  color: readonly number[],
): void {
  state.lastFilterColor = color;
  const nameAsset = wakuAssetsOf(state).get(state.mwndLayout?.nameWakuNo ?? -1);
  if (state.nameplateFilter && nameAsset?.filterFrame)
    paintMessageFilterOf(
      state,
      nameAsset.config,
      state.nameplateFilter,
      nameAsset.filterFrame,
      color,
    );
  const asset = wakuAssetsOf(state).get(state.frameIndex ?? 0);
  const cfg = asset?.config ?? parseWakuConfig(state.config, Math.max(0, state.frameIndex ?? 0));
  const override = state.messageFilterOverrides?.get(state.windowIndex);
  if (override?.layer && override.frame) {
    paintMessageFilterOf(state, cfg, override.layer, override.frame, color);
    siglusSyncSolidMessageFilter(state, cfg, color, false);
    return;
  }
  if (asset?.filterLayer && asset.filterFrame) {
    paintMessageFilterOf(state, asset.config, asset.filterLayer, asset.filterFrame, color);
    siglusSyncSolidMessageFilter(state, asset.config, color, false);
    return;
  }
  siglusSyncSolidMessageFilter(state, cfg, color, true);
}

export async function siglusDisplaySetMessageLayerOverride(
  state: MessageTextState,
  overrides: Map<number, SiglusMessageLayerOverrideEntry>,
  windowIndex: number,
  file: string,
  zIndex: string,
  dataKey: 'siglusWakuFilterOverride' | 'siglusWakuFrameOverride',
): Promise<void> {
  const prev = overrides.get(windowIndex);
  if (prev?.layer && prev.file === file) return;
  prev?.layer?.remove();
  if (!file) {
    overrides.delete(windowIndex);
    if (windowIndex === state.windowIndex) applyMessageFrameOf(state, state.frameIndex ?? 0);
    return;
  }
  const entry: SiglusMessageLayerOverrideEntry = {file};
  overrides.set(windowIndex, entry);
  if (filesMapOf(state)?.has(`g00/${file.toLowerCase()}.g00`)) {
    const frame = await graphicOf(state, file);
    if (overrides.get(windowIndex) !== entry || state.signal?.aborted) return;
    const offset = computeSpriteOffset(0, 0, frame);
    const layer = nodeOf(state, frame);
    layer.style.left = `${offset.left}px`;
    layer.style.top = `${offset.top}px`;
    layer.style.zIndex = zIndex;
    layer.style.pointerEvents = 'none';
    layer.dataset[dataKey] = String(windowIndex);
    layer.hidden = true;
    state.message.prepend(layer);
    entry.frame = frame;
    entry.layer = layer;
  }
  if (windowIndex === state.windowIndex) applyMessageFrameOf(state, state.frameIndex ?? 0);
}

export async function siglusDisplaySetMessageFilterFile(
  state: MessageTextState,
  windowIndex: number,
  file: string,
): Promise<void> {
  state.messageFilterOverrides ??= new Map();
  return siglusDisplaySetMessageLayerOverride(
    state,
    state.messageFilterOverrides,
    windowIndex,
    file,
    '-2',
    'siglusWakuFilterOverride',
  );
}

export async function siglusDisplaySetMessageFrameFile(
  state: MessageTextState,
  windowIndex: number,
  file: string,
): Promise<void> {
  state.messageFrameOverrides ??= new Map();
  return siglusDisplaySetMessageLayerOverride(
    state,
    state.messageFrameOverrides,
    windowIndex,
    file,
    '-1',
    'siglusWakuFrameOverride',
  );
}

export function siglusDisplayClearMessageFilterFiles(state: MessageTextState): void {
  for (const entry of state.messageFilterOverrides?.values() ?? []) entry.layer?.remove();
  state.messageFilterOverrides?.clear();
}

export function siglusDisplayClearMessageFrameFiles(state: MessageTextState): void {
  for (const entry of state.messageFrameOverrides?.values() ?? []) entry.layer?.remove();
  state.messageFrameOverrides?.clear();
}

// --- Text mode / styling / slide ------------------------------------------

export function siglusDisplaySetTextMode(state: MessageTextState, mode: 'native' | 'dom'): void {
  if (mode === state.textMode) return;
  const selection = state.stage?.ownerDocument.getSelection();
  if (selection && state.message.contains(selection.anchorNode)) selection.removeAllRanges();
  state.textMode = mode;
  state.nativeText.hidden = mode !== 'native';
  state.text.hidden = mode === 'native';
  updateSpeakerVisibilityOf(state);
  if (state.stage) state.stage.dataset.textMode = mode;
  styleMessageTextOf(state);
  if (mode === 'native') {
    state.text.style.top = `${state.textMetrics.y}px`;
    state.speaker.style.top = `${state.speakerMetrics?.y ?? 0}px`;
  }
  paintMessageTextOf(state);
  state.stage?.focus({preventScroll: true});
}

export function siglusDisplayStyleMessageText(state: MessageTextState): void {
  const reader = getDomTextStyle();
  const styled = reader.enabled && state.textMode === 'dom';
  const scale = styled ? reader.scale : 1;
  const natural = styled && reader.layout === 'natural';
  const pitch = (state.messageTextSize ?? 0) + state.textMetrics.lineSpace;
  const vertical = Boolean(state.mwndLayout?.vertical);
  state.message.classList.toggle('game-glyph-slots', state.textMode === 'dom');
  for (const [element, size] of [
    [state.text, state.defaultTextSize ?? 0],
    [state.speaker, state.speakerMetrics?.size ?? 0],
  ] as const) {
    element.dataset.fontSize = String(size);
    element.style.fontFamily = styled ? domTextFamily(reader, state.message.style.fontFamily) : '';
    element.style.fontWeight = styled && reader.weight !== null ? String(reader.weight) : '';
    element.style.fontSize = size > 0 ? `${size * scale}px` : '';
    // disc-120: anemoi 1.1.141.3 0x5f00d9..0x5f0136 stages each glyph's
    // fill, shadow, and outline from the name palette.
    const name = element === state.speaker;
    const outline = name ? state.messageColors.nameFuchi : state.messageColors.fuchi;
    const shade = name ? state.messageColors.nameShadow : state.messageColors.shadow;
    element.style.textShadow =
      styled && !reader.effects
        ? 'none'
        : siglusFontShadow(state.messageShadow ?? 2, outline, shade);
  }
  state.text.style.lineHeight = natural
    ? `${(state.messageTextSize ?? 0) * scale + Math.max(0, state.textMetrics.lineSpace)}px`
    : `${pitch}px`;
  state.text.style[vertical ? 'width' : 'height'] =
    natural && state.slideTime === undefined ? 'auto' : `${pitch * state.textMetrics.rows}px`;
  const fitClip = styled && !natural && state.slideTime === undefined;
  const rubyRoom = state.textMetrics.rubySize + state.textMetrics.rubySpace + 2;
  state.text.style.clipPath = fitClip
    ? vertical
      ? `inset(-8px ${-rubyRoom}px -8px 0)`
      : `inset(${-rubyRoom}px -8px 0 -8px)`
    : '';
  state.text.style.setProperty('--siglus-ruby-size', `${state.textMetrics.rubySize * scale}px`);
  state.text.style.setProperty(
    '--siglus-ruby-offset',
    `${((state.messageTextSize ?? 0) * scale) / 2 + state.textMetrics.rubySpace}px`,
  );
  if ((state.messageTextSize ?? 0) > 0) alignDomTextOf(state);
  paintMessageTextOf(state);
}

export function siglusDisplayPaintMessageText(state: MessageTextState): void {
  if (state.textMode === 'dom') {
    syncDomHangingIndentOf(state);
    if (state.slideTime === undefined) return;
    const vertical = state.mwndLayout?.vertical;
    const measured = vertical
      ? state.text.scrollWidth - state.text.clientWidth
      : state.text.scrollHeight - state.text.clientHeight;
    const overflow = overflowSlideAllowedOf(state) ? measured : 0;
    const offset = updateSlideOf(state, overflow);
    state.text.style.translate = vertical ? `${offset}px 0` : `0 ${-offset}px`;
    const rubyRoom = state.textMetrics.rubySize + state.textMetrics.rubySpace + 2;
    state.text.style.clipPath = vertical
      ? `inset(-8px ${offset - rubyRoom}px -8px ${-offset}px)`
      : `inset(${offset - rubyRoom}px -8px ${-offset}px -8px)`;
    return;
  }
  drawNativeMessageOf(state, state.nativeText);
}

export function siglusDisplayUpdateSlide(state: MessageTextState, overflow: number): number {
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
  if (progress < 1 && state.slideOffset !== target && !state.slideFrame) {
    state.slideFrame = -1;
    siglusSubscribeFrame(
      state as unknown as SiglusClockState,
      () => {
        state.slideFrame = 0;
        paintMessageTextOf(state);
        return false;
      },
      {key: 'message-slide', pauseWithGame: true},
    );
  }
  return state.slideOffset;
}

export function siglusDisplayResetSlide(state: MessageTextState): void {
  const host = state as unknown as SiglusClockState;
  host.frameLoop?.unsubscribeKey('message-slide');
  if (state.slideFrame && state.slideFrame > 0) siglusCancelRawFrame(state.slideFrame, host);
  state.slideFrame = state.slideOffset = state.slideTarget = state.slideOrigin = 0;
  state.text.style.translate = '';
  state.text.style.clipPath = '';
}

export function siglusDisplaySetMessageSlide(state: MessageTextState, time?: number): void {
  state.slideTime = time;
  if (time === undefined) resetSlideOf(state);
  state.text.toggleAttribute('data-siglus-slide', time !== undefined);
  styleMessageTextOf(state);
}

export function siglusDisplayFinishMessageSlide(state: MessageTextState): void {
  if (state.slideTime === undefined || state.slideOffset === state.slideTarget) return;
  state.slideStarted = -Infinity;
  paintMessageTextOf(state);
}

export function siglusDisplayCenterText(state: MessageTextState, center: boolean): void {
  state.text.style.textAlign = center ? 'center' : '';
  paintMessageTextOf(state);
}

export function siglusDisplaySetTextSize(state: MessageTextState, size?: number): void {
  // Native MWND size op (0x554cae) writes the active text layer's size,
  // affecting subsequent glyphs only — existing glyphs keep the size
  // recorded at append time (fragment.size), so no container restyle.
  state.messageTextSize = size ?? state.defaultTextSize ?? 38;
}

// MWND op84 (0x554c3c): set the active layer pen offset (+0xe8/+0xec)
// added to the pen state at layout (0x5ee8a5); al0 restores the layer
// defaults (+0x10/+0x14, modeled as the current window text base).
export function siglusDisplaySetMwndPenOffset(state: MessageTextState, x: number, y: number): void {
  state.mwndPenOffset = {x: x | 0, y: y | 0};
}

export function siglusDisplayCurrentPenShift(state: MessageTextState): {x: number; y: number} {
  const o = state.mwndPenOffset ?? {x: state.textMetrics.x, y: state.textMetrics.y};
  return {x: o.x - state.textMetrics.x, y: o.y - state.textMetrics.y};
}

export function siglusDisplayResetMwndPenOffset(state: MessageTextState): void {
  state.mwndPenOffset = {x: state.textMetrics.x, y: state.textMetrics.y};
}

export interface SiglusMwndRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Native name/waku rect consumer 0x5e8830..0x5e8858.
 *
 * Native reads the four dword rect fields at +0x188/+0x18c/+0x190/+0x194
 * and adds the frame origin (window rect x/y, +0x178/+0x17c runtime name
 * offset, and the open-anime offset pair) before drawing the WAKU/name
 * layer. Op86's layer tuple lives at +0x194..+0x1a0 with enable flag
 * +0x1a7 (leaf 0x5ea0d0); when enabled we mirror the same additive rect
 * formula using the stored tuple as the four rect components. When the
 * tuple is absent or its flag was cleared (0x554e0f), the caller's base
 * rect is returned untouched so every disabled/legacy path is bit-exact.
 */
export function siglusMwndLayerTupleRect(
  state: MessageTextState,
  base: {left: number; top: number; right: number; bottom: number},
  offsetX = 0,
  offsetY = 0,
): SiglusMwndRect {
  const tuple = state.mwndLayerTuple;
  if (!tuple?.enabled) {
    return {
      left: base.left,
      top: base.top,
      right: base.right,
      bottom: base.bottom,
      width: base.right - base.left,
      height: base.bottom - base.top,
    };
  }
  const [v0 = 0, v1 = 0, v2 = 0, v3 = 0] = tuple.values;
  const x = base.left + offsetX;
  const y = base.top + offsetY;
  const left = (v0 + x) | 0;
  const top = (v1 + y) | 0;
  const right = (v2 + x) | 0;
  const bottom = (v3 + y) | 0;
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

// MWND op86 (0x554dd8 -> leaf 0x5ea0d0): layer tuple +0x194..+0x1a0 with
// flag byte +0x1a7. The 0x5e8830 rect consumer is mirrored by
// siglusMwndLayerTupleRect above and applied to nameplate placement in
// siglusDisplayUpdateSpeakerVisibility.
export function siglusDisplaySetMwndLayerTuple(
  state: MessageTextState,
  values: readonly number[],
): void {
  state.mwndLayerTuple = {
    values: [values[0]! | 0, values[1]! | 0, values[2]! | 0, values[3]! | 0],
    enabled: true,
  };
}

export function siglusDisplayClearMwndLayerTupleFlag(state: MessageTextState): void {
  if (state.mwndLayerTuple) state.mwndLayerTuple.enabled = false;
}

export function siglusDisplaySetMessageFont(
  state: MessageTextState,
  name?: string,
  bold = false,
  shadow = 2,
): void {
  state.message.style.fontFamily =
    typeof state.fontFamily === 'function'
      ? state.fontFamily(name)
      : siglusDisplayFontFamily(state, name);
  state.message.style.fontWeight = bold ? 'bold' : 'normal';
  state.messageShadow = shadow;
  styleMessageTextOf(state);
}

export function siglusDisplayTableColor(
  state: MessageTextState,
  index: number,
): string | undefined {
  if (index < 0) return undefined;
  const raw =
    state.config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
    state.config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

export function siglusDisplayFontFamily(state: MessageTextState, name?: string): string {
  const loadedFonts = (state.loadedFonts ??= []);
  const family = name && state.fontNames?.get(name.toLowerCase());
  return family ? family + ', sans-serif' : (loadedFonts[0]?.family ?? 'sans-serif');
}

export function siglusDisplaySetMessageDisplayed(
  state: MessageTextState,
  displayed: boolean,
): void {
  state.messageDisplayed = displayed;
  const visibility = displayed ? '' : 'hidden';
  state.message.style.visibility = visibility;
  if (state.controls) state.controls.style.visibility = visibility;
  for (const el of state.layers?.querySelectorAll<HTMLElement>('[data-siglus-space-hide="1"]') ??
    []) {
    el.style.visibility = visibility;
  }
}

// --- Message objects / faces ------------------------------------------------

export async function siglusDisplayShowMessageObjects(
  state: MessageTextState,
  objects: Iterable<DrawObject>,
): Promise<void> {
  const layer = await drawObjectsOf(state, objects);
  state.messageObjects?.replaceChildren(layer);
}

export async function siglusDisplayShowMessageFaces(
  state: MessageTextState,
  objects: Iterable<DrawObject>,
): Promise<void> {
  const list = [...objects];
  state.hasMessageFaces = list.some((o) => o.visible);
  if (state.mwndLayout?.faceHideName) {
    updateSpeakerVisibilityOf(state);
    if (state.textMode === 'native') paintMessageTextOf(state);
  }
  const layer = await drawObjectsOf(state, list);
  state.portrait?.replaceChildren(layer);
}

// --- Speaker / nameplate ----------------------------------------------------

export function siglusDisplayHasSeparateSpeaker(state: MessageTextState): boolean {
  return Boolean(
    state.currentName &&
    (state.speakerMetrics?.size ?? 0) > 0 &&
    state.mwndLayout?.nameDispMode !== 2 &&
    !(state.mwndLayout?.faceHideName && state.hasMessageFaces),
  );
}

export function siglusDisplayMountNameplate(state: MessageTextState, index: number): void {
  const asset = wakuAssetsOf(state).get(index);
  state.nameplateFilter = asset?.filterFrame ? nodeOf(state, asset.filterFrame) : undefined;
  state.nameplateFrame = asset?.wakuFrame ? nodeOf(state, asset.wakuFrame) : undefined;
  state.nameplate?.replaceChildren(
    ...[state.nameplateFilter, state.nameplateFrame].filter(
      (layer): layer is HTMLCanvasElement => layer !== undefined,
    ),
  );
  if (state.nameplateFilter && asset?.filterFrame)
    paintMessageFilterOf(
      state,
      asset.config,
      state.nameplateFilter,
      asset.filterFrame,
      state.lastFilterColor ?? [0, 0, 0, 255],
    );
}

export function siglusDisplayUpdateSpeakerVisibility(state: MessageTextState): void {
  const visible = hasSeparateSpeakerOf(state);
  state.speaker.hidden = !visible || state.textMode === 'native';
  const layout = state.mwndLayout;
  const asset = wakuAssetsOf(state).get(layout?.nameWakuNo ?? -1);
  if (state.nameplate)
    state.nameplate.hidden = !(visible && asset && (state.nameplateFilter || state.nameplateFrame));
  if (!visible || !asset || !layout) return;

  // disc-118: anemoi 1.1.141.3 0x5ea7c0 and 0x5e8733..0x5e8858
  // align the WAKU rectangle at NAME_WINDOW_POS, before applying text offsets.
  const [x, y] = layout.nameWindowPos;
  // Scripts can switch between fixed-width name frames while keeping one
  // NAME_WINDOW_SIZE. Align the whole untrimmed frame and its filter as a
  // unit. Cropped sprites still need the logical rectangle and G00 pivot.
  const frame = asset.wakuFrame ?? asset.filterFrame;
  const width =
    layout.nameExtendType === 0 &&
    asset.config.extendType === 0 &&
    frame &&
    frame.width > 0 &&
    frame.height === layout.nameWindowSize[1] &&
    frame.x === 0 &&
    frame.centerX === 0
      ? frame.width
      : layout.nameWindowSize[0];
  let left = computeAlignedNameLeft(x, layout.nameAlign, width);
  let top = y;
  if (layout.nameExtendType === 1) {
    const context = state.nativeText.getContext('2d')!;
    context.save();
    context.font = `${state.message.style.fontWeight || 'normal'} ${layout.nameMojiSize}px ${state.message.style.fontFamily || 'sans-serif'}`;
    const textWidth = Math.round(context.measureText(state.currentName ?? '').width);
    context.restore();
    left = computeAlignedNameLeft(x, layout.nameAlign, textWidth) - layout.nameMessageMargin[0];
    top -= layout.nameMessageMargin[1];
  }
  if (state.mwndLayerTuple?.enabled) {
    const rect = siglusMwndLayerTupleRect(state, {
      left,
      top,
      right: left + width,
      bottom: top + layout.nameWindowSize[1],
    });
    left = rect.left;
    top = rect.top;
  }
  for (const [layer, frame] of [
    [state.nameplateFilter, asset.filterFrame],
    [state.nameplateFrame, asset.wakuFrame],
  ] as const) {
    if (!layer || !frame) continue;
    const offset = computeSpriteOffset(left, top, frame);
    layer.style.left = `${offset.left}px`;
    layer.style.top = `${offset.top}px`;
  }
}

export function siglusDisplayName(state: MessageTextState, value: string, emitInline = true): void {
  state.currentName = value;
  updateSpeakerVisibilityOf(state);
  if (state.mwndLayout?.nameDispMode === 2) {
    state.speaker.textContent = '';
    if (emitInline && value) {
      const formatted = state.mwndLayout.nameBracket ? `【${value}】` : value;
      const text = state.mwndLayout.nameNewline ? `${formatted}\n` : formatted;
      if (typeof state.append === 'function') state.append(text);
      else appendRunOf(state, text);
    } else {
      paintMessageTextOf(state);
    }
    return;
  }
  state.speaker.textContent = value;
  paintMessageTextOf(state);
}

function appendRunOf(state: MessageTextState, value: string, color?: number): unknown {
  if (typeof state.appendRun === 'function') return state.appendRun(value, color);
  return siglusAppendRun(flowStateOf(state), value, color);
}

export function siglusDisplayRepPosition(state: MessageTextState, x: number, y: number): void {
  state.messagePosition = x || y ? [x, y] : undefined;
  const translate = `${x}px ${y}px`;
  state.message.style.translate = translate;
  if (state.controls?.style) state.controls.style.translate = translate;
}

export function siglusDisplaySetMessageTextColor(
  state: MessageTextState,
  color: number,
  windowIndex: number,
): void {
  state.messageTextColors ??= new Map();
  if (color < 0) state.messageTextColors.delete(windowIndex);
  else state.messageTextColors.set(windowIndex, color);
}

export function siglusDisplayRestoreMessageTextColors(
  state: MessageTextState,
  colors: SiglusMessageSnapshot['textColors'],
): void {
  state.messageTextColors = new Map(colors);
}

// --- Text lifecycle ---------------------------------------------------------

export function siglusDisplayNewline(state: MessageTextState): void {
  // Native ruby placer 0x5ef2b0 suppresses ruby when a newline intervenes
  // before the base run ("ルビの途中で改行されています" gate at 0x5ef3b3):
  // drop any pending reading instead of attaching it to the next line
  // (Pillar2 #170).
  state.ruby = '';
  state.text.append('\n');
  state.currentText.push({text: '\n'});
  paintMessageTextOf(state);
}

export function siglusDisplayClearFace(state: MessageTextState): void {
  state.portrait?.replaceChildren();
  state.currentFace = undefined;
  state.currentFaceCostume = undefined;
  if (state.hasMessageFaces) {
    state.hasMessageFaces = false;
    if (state.mwndLayout?.faceHideName) {
      updateSpeakerVisibilityOf(state);
      if (state.textMode === 'native') paintMessageTextOf(state);
    }
  }
}

export function siglusDisplayClearText(state: MessageTextState): void {
  state.currentName = '';
  state.currentText = [];
  state.ruby = '';
  state.speaker.textContent = '';
  updateSpeakerVisibilityOf(state);
  state.text.textContent = '';
  resetSlideOf(state);
  paintMessageTextOf(state);
  if (typeof state.clearFace === 'function') state.clearFace();
  else siglusDisplayClearFace(state);
  if (state.root) delete state.root.dataset.sprite;
}

// --- Visibility animations --------------------------------------------------

export function siglusDisplayCancelMessageVisibilityAnimation(state: MessageTextState): void {
  if (!state.messageVisibilityAnimation) return;
  state.messageVisibilityAnimation.cancel();
  state.messageVisibilityAnimation = undefined;
  state.messageOpening = undefined;
}

export function siglusDisplayMessageAnimationKeyframes(type: number, closing: boolean): Keyframe[] {
  const start =
    type === 2
      ? {opacity: 0, transform: 'scale(0.94)'}
      : type === 3
        ? {opacity: 0, transform: 'translateY(14px)'}
        : {opacity: 0};
  const end =
    type === 2
      ? {opacity: 1, transform: 'scale(1)'}
      : type === 3
        ? {opacity: 1, transform: 'translateY(0px)'}
        : {opacity: 1};
  return closing ? [end, start] : [start, end];
}

export function siglusDisplayPlayMessageOpenAnimation(
  state: MessageTextState,
  anime: MwndAnimation,
): Promise<void> | undefined {
  cancelMessageVisibilityAnimationOf(state);
  if (anime.type <= 0 || anime.time <= 0 || typeof state.message.animate !== 'function') return;
  const animation = state.message.animate(messageAnimationKeyframesOf(state, anime.type, false), {
    duration: anime.time,
    easing: 'ease-out',
  });
  state.messageVisibilityAnimation = animation;
  const finish = () => {
    if (state.messageVisibilityAnimation === animation) {
      state.messageVisibilityAnimation = undefined;
      state.messageOpening = undefined;
    }
  };
  state.messageOpening = animation.finished.then(finish, finish);
  return state.messageOpening;
}

export function siglusDisplayPrepareOpenAnimation(
  state: MessageTextState,
  anime?: MwndAnimation,
): void {
  state.pendingOpenAnimation = anime && anime.type > 0 && anime.time > 0 ? anime : undefined;
}

export function siglusDisplayIsMessageOpen(state: MessageTextState): boolean {
  return !state.message.hidden && state.message.style.display !== 'none';
}

export function siglusDisplayOpenMessage(
  state: MessageTextState,
  anime?: MwndAnimation,
): Promise<void> | undefined {
  const wasHidden = state.message.hidden || state.message.style.display === 'none';
  state.message.hidden = false;
  state.message.style.display = '';
  state.pendingOpenAnimation = undefined;
  if (!wasHidden && state.messageOpening) return state.messageOpening;
  if (wasHidden && anime && anime.type > 0 && anime.time > 0) {
    return playMessageOpenAnimationOf(state, anime);
  }
  cancelMessageVisibilityAnimationOf(state);
}

export function siglusDisplayCloseMessage(state: MessageTextState): void {
  cancelMessageVisibilityAnimationOf(state);
  state.pendingOpenAnimation = undefined;
  if (typeof state.clearText === 'function') state.clearText();
  else siglusDisplayClearText(state);
  state.message.hidden = true;
  pageControlsOf(state);
}

export async function siglusDisplayCloseMessageWithAnimation(
  state: MessageTextState,
  anime: MwndAnimation,
): Promise<void> {
  pageControlsOf(state);
  if (
    anime.type > 0 &&
    anime.time > 0 &&
    !state.message.hidden &&
    typeof state.message.animate === 'function'
  ) {
    cancelMessageVisibilityAnimationOf(state);
    const animation = state.message.animate(messageAnimationKeyframesOf(state, anime.type, true), {
      duration: anime.time,
      easing: 'ease-in',
      fill: 'forwards',
    });
    state.messageVisibilityAnimation = animation;
    const cancel = () => animation.cancel();
    state.signal?.addEventListener('abort', cancel, {once: true});
    try {
      await animation.finished;
    } catch {
      // Cancelled by abort or a subsequent open/close call.
    } finally {
      state.signal?.removeEventListener('abort', cancel);
    }
    if (state.messageVisibilityAnimation !== animation) return;
  }
  closeMessageOf(state);
}

export async function siglusDisplayCloseMessageWithFade(
  state: MessageTextState,
  duration: number,
): Promise<void> {
  await siglusDisplayCloseMessageWithAnimation(state, {
    type: duration > 0 ? 1 : 0,
    time: duration,
  });
}

// --- Snapshot save / load ---------------------------------------------------

export function siglusDisplaySaveMessage(state: MessageTextState): SiglusMessageSnapshot {
  return {
    name: state.currentName ?? '',
    text: state.currentText.map((fragment) => ({...fragment})),
    face: state.currentFace,
    faceCostume: state.currentFaceCostume,
    index: state.windowIndex,
    size: state.messageTextSize ?? 0,
    slideTime: state.slideTime,
    position: state.messagePosition,
    textColors: state.messageTextColors?.size ? [...state.messageTextColors] : undefined,
    penOffset: {...(state.mwndPenOffset ?? {x: 0, y: 0})},
    layerTuple: {
      values: [...(state.mwndLayerTuple?.values ?? [-1, -1, -1, -1])],
      enabled: state.mwndLayerTuple?.enabled ?? false,
    },
  };
}

export async function siglusDisplayLoadMessage(
  state: MessageTextState,
  message: SiglusMessageSnapshot,
): Promise<void> {
  if (typeof state.clearText === 'function') state.clearText();
  else siglusDisplayClearText(state);
  if (typeof state.restoreMessageTextColors === 'function')
    state.restoreMessageTextColors(message.textColors);
  else siglusDisplayRestoreMessageTextColors(state, message.textColors);
  const repX = message.position?.[0] ?? 0;
  const repY = message.position?.[1] ?? 0;
  if (typeof state.repPosition === 'function') state.repPosition(repX, repY);
  else siglusDisplayRepPosition(state, repX, repY);
  if (typeof state.setMessageSlide === 'function') state.setMessageSlide(message.slideTime);
  else siglusDisplaySetMessageSlide(state, message.slideTime);
  if (typeof state.selectMessageWindow === 'function') state.selectMessageWindow(message.index);
  else siglusSelectMessageWindow(flowStateOf(state), message.index);
  if (message.penOffset) state.mwndPenOffset = {...message.penOffset};
  if (message.layerTuple) {
    state.mwndLayerTuple = {
      values: [...message.layerTuple.values],
      enabled: message.layerTuple.enabled,
    };
  }
  setTextSizeOf(state, message.size);
  if (typeof state.name === 'function') state.name(message.name, false);
  else siglusDisplayName(state, message.name, false);
  if (message.face) await faceOf(state, message.face, message.faceCostume);
  const baseX = state.textMetrics?.x ?? 0;
  const baseY = state.textMetrics?.y ?? 0;
  for (const {text, ruby, color, size, penShift, emoji} of message.text) {
    if (size !== undefined) state.messageTextSize = size;
    state.mwndPenOffset = penShift
      ? {x: baseX + penShift.x, y: baseY + penShift.y}
      : {x: baseX, y: baseY};
    if (ruby) annotateOf(state, ruby);
    const beforeCount = state.currentText.length;
    appendRunOf(state, text, color ?? -1);
    if (emoji) {
      const added = state.currentText[beforeCount];
      if (added && !added.emoji) added.emoji = {...emoji};
    }
  }
  setTextSizeOf(state, message.size);
  state.mwndPenOffset = message.penOffset ? {...message.penOffset} : {x: baseX, y: baseY};
  if (typeof state.finishMessageSlide === 'function') state.finishMessageSlide();
  else siglusDisplayFinishMessageSlide(state);
}

function setTextSizeOf(state: MessageTextState, size?: number): void {
  if (typeof state.setTextSize === 'function') state.setTextSize(size);
  else siglusDisplaySetTextSize(state, size);
}

function annotateOf(state: MessageTextState, value: string): void {
  if (typeof state.annotate === 'function') state.annotate(value);
  else state.ruby = value;
}
