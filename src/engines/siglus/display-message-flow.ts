/**
 * Message-flow helpers extracted from display.ts (slice 11): text-run
 * appending (appendRun), frame-action preparation
 * (prepareFrameActions), message-window selection
 * (selectMessageWindow), cast-atlas preloading (preloadCastFaces /
 * warmSceneCastAtlases) and bundled-font preparation (prepareFonts).
 * SiglusDisplay passes `this as unknown as SiglusDisplayMessageFlowState`
 * so plain-object `.call()` invocation of the prototype delegates keeps
 * working (own-property stubs for `tableColor` / `currentPenShift` /
 * `objectGraphic` / `node` / `paintMessageText` /
 * `playMessageOpenAnimation` / `applyMessageFrame` / `mountNameplate` /
 * `updateSpeakerVisibility` / `positionMessageButtons` / `setTextSize` /
 * `resource` / `graphic` / `enterButtonHover` / `leaveButtonHover` /
 * `castAtlasNames` / `rememberCastAtlasBytes` on plain receivers are
 * honoured via the *Of seams; sibling extracted helpers in
 * display-mwnd.ts / display-graphics.ts are fallbacks when a seam is
 * absent).
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3), verified
 * with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - AppendRun empty-ruby gate at 0x5ef301 (`cmp byte ptr [edi+0x1a6], 0`
 *   / `je`): an empty base run carries no reading, so a pending ruby
 *   survives to the next non-empty run.
 * - Emoji tokenization entry 0x65b390 and layout converge 0x5ee4b0:
 *   emoji tokens become image glyphs counted once per reveal step.
 * - Font preparation enumeration 0x6beb80 with its EnumFontFamiliesExW
 *   callback at 0x6bee60 (rejects '@' faces via the flag test at
 *   0x6bee6c): bundled FONT_FILE fonts register alongside installed
 *   system families.
 * Cast-atlas warming/preloading carries no native semantic surface (it
 * stages compressed bytes only); it is a pure extraction here.
 */
import type {ByteSource} from '../../core/source.js';
import {readSfntFontMetadata} from '../../formats/sfnt.js';
import {readBrowserLocalFontMetadata} from '../../text/browser-local-fonts.js';
import {enumerateGdiFontFamiliesW} from '../../text/gdi-font-families.js';
import type {G00Image} from '../../formats/siglus/g00.js';
import type {SiglusFontChoice} from './configuration.js';
import {
  siglusGraphic,
  siglusNode,
  siglusResource,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import {
  siglusApplyMessageFrame,
  siglusPositionFrameActionEntry,
  siglusPositionMessageButtons,
  type SiglusDisplayMwndState,
  type SiglusFrameActionEntry,
  type SiglusMessageButtonState,
} from './display-mwnd.js';
import {
  parseButtonActionStates,
  parseMwndColors,
  parseNativeInt,
  parseMwndLayout,
  type ButtonActionState,
  type EmojiSpec,
  type MwndAnimation,
  type MwndLayout,
  type NameAlign,
} from './mwnd.js';
import type {Graphic, SiglusFrameAction} from './object-events.js';
import {
  mergeSiglusSystemFontChoices,
  splitSiglusEmojiTokens,
  type SiglusEmojiSegment,
  type SiglusTextFragment,
} from './text-layout.js';

export interface SiglusDisplayMessageFlowState {
  config: ReadonlyMap<string, string>;
  files: ReadonlyMap<string, ByteSource>;
  signal?: AbortSignal;
  message: HTMLElement;
  text: HTMLElement;
  speaker: HTMLElement;
  nativeText: HTMLCanvasElement;
  stage?: HTMLElement;
  root?: HTMLElement;
  windowIndex: number;
  frameIndex?: number;
  defaultTextSize: number;
  messageTextSize: number;
  mwndLayout?: MwndLayout;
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
  mwndPenOffset?: {x: number; y: number};
  messageColors?: {
    text: string;
    shadow: string;
    fuchi: string;
    nameText: string;
    nameShadow: string;
    nameFuchi: string;
  };
  currentName?: string;
  currentText: SiglusTextFragment[];
  ruby: string;
  currentFace?: string;
  pendingOpenAnimation?: MwndAnimation;
  messageTextColors?: Map<number, number>;
  emojiTable?: ReadonlyMap<number, EmojiSpec>;
  emojiFrames?: Map<number, Graphic>;
  fragmentDomNodes?: WeakMap<object, Node>;
  nativeTextTop?: number;
  loadedFonts?: FontFace[];
  fontNames?: Map<string, string>;
  fontChoices?: SiglusFontChoice[];
  frameActionsByWaku?: Map<number, SiglusFrameActionEntry[]>;
  activeFrameActions?: SiglusFrameActionEntry[];
  messageButtonStates?: Map<string, SiglusMessageButtonState>;
  activateFrameAction?: (action: SiglusFrameAction) => void;
  frameActionStateResolver?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled';
  onButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => void;
  castAtlasWarm?: {
    literals: readonly string[];
    anchor: number;
    bytes: Map<ByteSource, Promise<Uint8Array>>;
  };
  castAtlasWarmJob?: Promise<void>;
  nextCastAtlasBytes?: Map<ByteSource, Promise<Uint8Array>>;
  castActorDirections?: Map<string, {prefix: string; direction: number}>;
  media?: Map<string, Promise<G00Image>>;
  refreshRangedEffects?: () => void;
  /** Display-private seams supplied by SiglusDisplay (or own-property
   * stubs on plain receivers); extracted siblings are fallbacks. */
  tableColor?(index: number): string | undefined;
  currentPenShift?(): {x: number; y: number};
  objectGraphic?(
    name: string,
    pattern?: number,
    compositeLayer?: boolean,
  ): Promise<Graphic | undefined>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  paintMessageText?(): void;
  playMessageOpenAnimation?(anime: MwndAnimation): Promise<void> | undefined;
  applyMessageFrame?(index: number): void;
  mountNameplate?(index: number): void;
  updateSpeakerVisibility?(): void;
  positionMessageButtons?(): void;
  setTextSize?(size?: number): void;
  resource?(name: string): Promise<G00Image>;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  enterButtonHover?(key: string, seNo: number | undefined): void;
  leaveButtonHover?(key: string, element: HTMLElement): void;
  castAtlasNames?(
    code: string,
    direction?: number,
  ): {base?: string; face?: string; actorPrefix: string; arm: string | undefined} | undefined;
  rememberCastAtlasBytes?(file: ByteSource, bytes: Promise<Uint8Array>): void;
}

const CAST_ATLAS_WARM_FILES = 16;
const CAST_ATLAS_WARM_BYTES = 24 * 1024 * 1024;
const CAST_ATLAS_VARIANT_FILES = 8;
const CAST_ATLAS_VARIANT_BYTES = 8 * 1024 * 1024;
const CAST_ATLAS_WARM_STEP = 48;
const NEXT_CAST_ATLAS_BYTES = 20 * 1024 * 1024;
const compactCastCode = /^(bs[123]_)?([a-z][a-z0-9]\d\d_\d\d)(?:_act_)?$/i;
const castDirections = [2, 6, 1, 4, 3, 5, 7, 8, 9];

function loadedFontsOf(state: SiglusDisplayMessageFlowState): FontFace[] {
  state.loadedFonts ??= [];
  return state.loadedFonts;
}
function fontNamesOf(state: SiglusDisplayMessageFlowState): Map<string, string> {
  state.fontNames ??= new Map();
  return state.fontNames;
}
function fontChoicesOf(state: SiglusDisplayMessageFlowState): SiglusFontChoice[] {
  state.fontChoices ??= [];
  return state.fontChoices;
}
function frameActionsByWakuOf(
  state: SiglusDisplayMessageFlowState,
): Map<number, SiglusFrameActionEntry[]> {
  state.frameActionsByWaku ??= new Map();
  return state.frameActionsByWaku;
}
function messageButtonStatesOf(
  state: SiglusDisplayMessageFlowState,
): Map<string, SiglusMessageButtonState> {
  state.messageButtonStates ??= new Map();
  return state.messageButtonStates;
}
function mediaOf(state: SiglusDisplayMessageFlowState): Map<string, Promise<G00Image>> {
  state.media ??= new Map();
  return state.media;
}
function nextCastAtlasBytesOf(
  state: SiglusDisplayMessageFlowState,
): Map<ByteSource, Promise<Uint8Array>> {
  state.nextCastAtlasBytes ??= new Map();
  return state.nextCastAtlasBytes;
}
function currentTextOf(state: SiglusDisplayMessageFlowState): SiglusTextFragment[] {
  state.currentText ??= [];
  return state.currentText;
}
function fragmentDomNodesOf(state: SiglusDisplayMessageFlowState): WeakMap<object, Node> {
  state.fragmentDomNodes ??= new WeakMap();
  return state.fragmentDomNodes;
}
function emojiFramesOf(state: SiglusDisplayMessageFlowState): Map<number, Graphic> {
  state.emojiFrames ??= new Map();
  return state.emojiFrames;
}

function tableColorOf(state: SiglusDisplayMessageFlowState, index: number): string | undefined {
  if (typeof state.tableColor === 'function') return state.tableColor(index);
  if (index < 0) return undefined;
  const raw =
    state.config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
    state.config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

function currentPenShiftOf(state: SiglusDisplayMessageFlowState): {x: number; y: number} {
  if (typeof state.currentPenShift === 'function') return state.currentPenShift();
  const o = state.mwndPenOffset ?? {x: state.textMetrics.x, y: state.textMetrics.y};
  return {x: o.x - state.textMetrics.x, y: o.y - state.textMetrics.y};
}

function paintMessageTextOf(state: SiglusDisplayMessageFlowState): void {
  if (typeof state.paintMessageText === 'function') state.paintMessageText();
}

function playMessageOpenAnimationOf(
  state: SiglusDisplayMessageFlowState,
  anime: MwndAnimation,
): Promise<void> | undefined {
  return typeof state.playMessageOpenAnimation === 'function'
    ? state.playMessageOpenAnimation(anime)
    : undefined;
}

function objectGraphicOf(
  state: SiglusDisplayMessageFlowState,
  name: string,
  pattern?: number,
): Promise<Graphic | undefined> {
  if (typeof state.objectGraphic !== 'function') return Promise.resolve(undefined);
  try {
    return Promise.resolve(state.objectGraphic(name, pattern));
  } catch {
    return Promise.resolve(undefined);
  }
}

function nodeOf(
  state: SiglusDisplayMessageFlowState,
  graphic: Graphic,
  readFrequently?: boolean,
): HTMLCanvasElement {
  return typeof state.node === 'function'
    ? state.node(graphic, readFrequently)
    : siglusNode(graphic, readFrequently);
}

function applyMessageFrameOf(state: SiglusDisplayMessageFlowState, index: number): void {
  if (typeof state.applyMessageFrame === 'function') state.applyMessageFrame(index);
  else siglusApplyMessageFrame(state as unknown as SiglusDisplayMwndState, index);
}

function mountNameplateOf(state: SiglusDisplayMessageFlowState, index: number): void {
  if (typeof state.mountNameplate === 'function') state.mountNameplate(index);
}

function updateSpeakerVisibilityOf(state: SiglusDisplayMessageFlowState): void {
  if (typeof state.updateSpeakerVisibility === 'function') state.updateSpeakerVisibility();
}

function positionMessageButtonsOf(state: SiglusDisplayMessageFlowState): void {
  if (typeof state.positionMessageButtons === 'function') state.positionMessageButtons();
  else siglusPositionMessageButtons(state as unknown as SiglusDisplayMwndState);
}

function setTextSizeOf(state: SiglusDisplayMessageFlowState, size?: number): void {
  if (typeof state.setTextSize === 'function') state.setTextSize(size);
  else state.messageTextSize = size ?? state.defaultTextSize;
}

function resourceOf(state: SiglusDisplayMessageFlowState, name: string): Promise<G00Image> {
  return typeof state.resource === 'function'
    ? state.resource(name)
    : siglusResource(state as unknown as SiglusDisplayGraphicsState, name);
}

function graphicOf(
  state: SiglusDisplayMessageFlowState,
  name: string,
  pattern?: number,
): Promise<Graphic> {
  return typeof state.graphic === 'function'
    ? state.graphic(name, pattern)
    : siglusGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function enterButtonHoverOf(
  state: SiglusDisplayMessageFlowState,
  key: string,
  seNo: number | undefined,
): void {
  if (typeof state.enterButtonHover === 'function') state.enterButtonHover(key, seNo);
}

function leaveButtonHoverOf(
  state: SiglusDisplayMessageFlowState,
  key: string,
  element: HTMLElement,
): void {
  if (typeof state.leaveButtonHover === 'function') state.leaveButtonHover(key, element);
}

function castAtlasNamesOf(
  state: SiglusDisplayMessageFlowState,
  code: string,
  direction?: number,
): {base?: string; face?: string; actorPrefix: string; arm: string | undefined} | undefined {
  return typeof state.castAtlasNames === 'function'
    ? state.castAtlasNames(code, direction)
    : siglusCastAtlasNames(state, code, direction);
}

function rememberCastAtlasBytesOf(
  state: SiglusDisplayMessageFlowState,
  file: ByteSource,
  bytes: Promise<Uint8Array>,
): void {
  if (typeof state.rememberCastAtlasBytes === 'function') state.rememberCastAtlasBytes(file, bytes);
  else siglusRememberCastAtlasBytes(state, file, bytes);
}

export async function siglusPrepareFonts(state: SiglusDisplayMessageFlowState): Promise<void> {
  const sources: ByteSource[] = [];
  // Native loader bounds FONT_FILE entries by FONT_FILE.CNT: the CNT is
  // validated to [0, 256] (0x6a2d80 at 0x69da0f, preset 0 at 0x6965d4) and
  // each %d index must pass 0x6a2fc0 against it (0x69da74). When the CNT
  // key is present but invalid/out-of-range the preset 0 stands, so no
  // entry loads; when the key is absent entirely the legacy fixture mode
  // (all NAME entries, as in the minimal synthetic configs) is kept.
  const fontFileCntRaw = state.config.get('FONT_FILE.CNT');
  const fontFileCount =
    fontFileCntRaw === undefined
      ? undefined
      : (() => {
          const parsed = parseNativeInt(fontFileCntRaw, 0);
          return parsed >= 0 && parsed <= 256 ? parsed : 0;
        })();
  const fontEntries: {index: number; file: ByteSource}[] = [];
  for (const [key, value] of state.config) {
    const fontMatch = /^FONT_FILE\.(\d+)\.NAME$/.exec(key);
    if (!fontMatch) continue;
    const fontIndex = parseNativeInt(fontMatch[1], -1);
    if (fontFileCount !== undefined && (fontIndex < 0 || fontIndex >= fontFileCount)) continue;
    const name = value.split('"')[1]?.toLowerCase();
    const file = name ? state.files.get(`dat/${name}`) : undefined;
    if (file) fontEntries.push({index: fontIndex, file});
  }
  // Native FONT_FILE.CNT loader iterates slots 0..CNT-1 in index order;
  // Map insertion order is arbitrary when Gameexe lines are reordered.
  fontEntries.sort((a, b) => a.index - b.index);
  sources.push(...fontEntries.map(({file}) => file));
  const load = async (file: ByteSource, index: number) => {
    const bytes = await file.read(0, file.size, state.signal);
    const [metadata] = await readSfntFontMetadata({
      size: bytes.length,
      async read(offset, length) {
        return bytes.subarray(offset, offset + length);
      },
    });
    const family = 'SiglusGame' + index;
    const fontBytes =
      bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : bytes.slice();
    const font = await new FontFace(family, fontBytes).load();
    return {family, font, names: metadata?.names ?? []};
  };
  // Overlap file reads and browser font validation while preserving configured order.
  const firstIndex = loadedFontsOf(state).length;
  for (let i = 0; i < sources.length; i += 2) {
    const batch = await Promise.all(
      sources.slice(i, i + 2).map((file, j) => load(file, firstIndex + i + j)),
    );
    state.signal?.throwIfAborted();
    for (const {family, font, names} of batch) {
      document.fonts.add(font);
      loadedFontsOf(state).push(font);
      for (const entry of names)
        if ((entry.id === 1 || entry.id === 16) && entry.unicode)
          fontNamesOf(state).set(entry.unicode.toLowerCase(), family);
      // Native Japanese Windows GDI EnumFontFamiliesExW (0x6beb80) enumerates
      // the Windows Japanese (platform 3, LCID 1041) name ID 1 family string
      // when present (e.g. モトヤLマルベリ3等幅 for MotoyaLMaru), falling back
      // to typographic / default family name when unlocalized.
      const familyName =
        names.find(
          ({platform, language, id, unicode}) =>
            platform === 3 && language === 1041 && id === 1 && unicode,
        ) ??
        names.find(({id, unicode}) => id === 16 && unicode) ??
        names.find(({id, unicode}) => id === 1 && unicode);
      if (familyName?.unicode) {
        const context = state.nativeText.getContext('2d')!;
        context.font = `16px ${family}`;
        const proportional =
          context.measureText('iiii').width !== context.measureText('WWWW').width;
        fontChoicesOf(state).push({name: familyName.unicode, family, proportional});
      }
    }
  }
  // Native 1.1.141.3 0x6beb80 enumerates installed families via
  // EnumFontFamiliesExW (callback 0x6bee60 rejects '@' faces), dedups by
  // name, sorts, and keeps only SHIFTJIS (0x80) entries for the final list
  // — system fonts are registered alongside bundled FONT_FILE fonts, so
  // member 285 check_font_name also finds unbundled installed names
  // (Pillar2 #348). BrowserLocalFontMetadata is [] where the Local Font
  // Access API is unavailable or denied.
  try {
    mergeSiglusSystemFontChoices(
      fontChoicesOf(state),
      enumerateGdiFontFamiliesW(await readBrowserLocalFontMetadata(), true),
    );
  } catch {
    // No local-font enumeration available; bundled choices remain.
  }
}

export function siglusSelectMessageWindow(
  state: SiglusDisplayMessageFlowState,
  index: number,
): void {
  state.windowIndex = index;
  state.refreshRangedEffects?.();
  const layout = parseMwndLayout(state.config, index);
  state.mwndLayout = layout;
  const place = (
    element: HTMLElement,
    position: readonly number[],
    size: readonly number[],
  ): void => {
    const [x, y] = position;
    const [w, h] = size;
    Object.assign(element.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
  };
  place(state.message, layout.windowPos, layout.windowSize);
  state.defaultTextSize = layout.mojiSize;
  state.textMetrics = {
    x: layout.textX,
    y: layout.textY,
    width: layout.vertical ? layout.textHeight : layout.textWidth,
    rows: layout.rows,
    spacing: layout.mojiSpace[0],
    lineSpace: layout.mojiSpace[1],
    rubySize: layout.rubySize,
    rubySpace: layout.rubySpace,
  };
  state.mwndPenOffset = {x: state.textMetrics.x, y: state.textMetrics.y};
  state.nativeText.width = layout.windowSize[0];
  // A separate speaker name and ruby can extend above the window's origin.
  const nameTop = layout.nameDispMode === 2 ? 0 : layout.nameAnchorY;
  state.nativeTextTop = Math.min(0, nameTop, layout.textY - layout.rubySize - layout.rubySpace);
  state.nativeText.style.top = `${state.nativeTextTop}px`;
  state.nativeText.height = layout.windowSize[1] - state.nativeTextTop;
  place(state.text, [layout.textX, layout.textY], [layout.textWidth, layout.textHeight]);
  state.text.style.writingMode = layout.vertical ? 'vertical-rl' : '';
  state.text.style.lineBreak = 'strict';
  state.text.style.letterSpacing = `${layout.mojiSpace[0]}px`;
  state.text.dataset.siglusDialogue = '';
  state.speaker.dataset.siglusSpeaker = '';
  Object.assign(state.speaker.style, {
    left: `${layout.nameAnchorX}px`,
    top: `${layout.nameAnchorY}px`,
    width: 'auto',
    height: 'auto',
    letterSpacing: `${layout.nameMojiSpace[0]}px`,
    transform:
      layout.nameAlign === 1
        ? 'translateX(-50%)'
        : layout.nameAlign === 2
          ? 'translateX(-100%)'
          : '',
  });
  state.speakerMetrics = {
    x: layout.nameAnchorX,
    y: layout.nameAnchorY,
    align: layout.nameAlign,
    spacing: layout.nameMojiSpace[0],
    size: layout.nameMojiSize,
  };
  applyMessageFrameOf(state, layout.wakuNo);
  const mwColors = parseMwndColors(state.config, index);
  state.messageColors = {
    text: tableColorOf(state, mwColors.mojiColor) ?? 'white',
    shadow: tableColorOf(state, mwColors.shadowColor) ?? 'black',
    fuchi: tableColorOf(state, mwColors.fuchiColor) ?? 'black',
    nameText: tableColorOf(state, mwColors.nameMojiColor) ?? 'white',
    nameShadow: tableColorOf(state, mwColors.nameShadowColor) ?? 'black',
    nameFuchi: tableColorOf(state, mwColors.nameFuchiColor) ?? 'black',
  };
  state.text.style.color = state.messageColors.text;
  state.speaker.style.color = state.messageColors.nameText;
  mountNameplateOf(state, layout.nameWakuNo);
  updateSpeakerVisibilityOf(state);
  positionMessageButtonsOf(state);
  setTextSizeOf(state);
}

export function siglusCastAtlasNames(
  state: SiglusDisplayMessageFlowState,
  code: string,
  direction = 4,
) {
  const codeParts = /^(bs[123]_)?([a-z][a-z0-9]\d)(\d)_\d\d$/i.exec(code.toLowerCase());
  if (!codeParts) return;
  const [, size = 'bs2_', actor, arm] = codeParts;
  const actorPrefix = size + actor;
  const exists = (name: string) => state.files.has(`g00/${name}.g00`);
  const base = [`${actorPrefix}_basex${arm}`, `${actorPrefix}_base${direction}${arm}`].find(exists);
  const face = [
    `${actorPrefix}_face${direction}${arm}1`,
    `${actorPrefix}_face${direction}x1`,
    `${actorPrefix}_facex${arm}1`,
    `${actorPrefix}_face001`,
  ].find(exists);
  return {base, face, actorPrefix, arm};
}

export async function siglusPreloadCastFaces(
  state: SiglusDisplayMessageFlowState,
  codes: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  const groups = codes.flatMap((code) => {
    const match = compactCastCode.exec(code.toLowerCase());
    if (!match) return [];
    const [, explicitSize, literal] = match;
    const previous =
      state.castActorDirections?.get(literal!.slice(0, 3)) ??
      state.castActorDirections?.get(literal!.slice(0, 2));
    const direction = previous?.direction ?? 4;
    const primarySize = explicitSize ?? previous?.prefix ?? 'bs2_';
    const prefixes = explicitSize
      ? [explicitSize]
      : [...new Set([primarySize, 'bs2_', 'bs1_', 'bs3_'])];
    const sizes = prefixes.map((prefix) => castAtlasNamesOf(state, prefix + literal, direction)!);
    return [{primary: sizes[0]!, sizes, directions: [...new Set([direction, ...castDirections])]}];
  });
  const names = new Set([
    ...groups.map(({primary}) => primary.base),
    ...groups.map(({primary}) => primary.face),
    ...groups.map(({primary}) => `${primary.actorPrefix}_face001`),
    // A direction changes more often than the sprite size. Give each actor's
    // current size an early read before spending the budget on other sizes.
    ...Array.from({length: 4}, (_, i) =>
      groups.flatMap(({primary, directions}) => {
        const {actorPrefix, arm} = primary;
        const dir = directions[i];
        const directionalFace = [
          `${actorPrefix}_face${dir}${arm}1`,
          `${actorPrefix}_face${dir}x1`,
        ].find((name) => state.files.has(`g00/${name}.g00`));
        return [`${actorPrefix}_base${dir}${arm}`, directionalFace];
      }),
    ).flat(),
    ...groups.flatMap(({sizes}) => sizes.slice(1).map(({actorPrefix}) => `${actorPrefix}_face001`)),
    ...Array.from({length: castDirections.length}, (_, i) =>
      groups.flatMap(({sizes, directions}) =>
        sizes.map(({actorPrefix, arm}) => `${actorPrefix}_base${directions[i]}${arm}`),
      ),
    ).flat(),
  ]);
  // Only the actual draw decodes the chosen cut. The forecast stages compressed
  // data so an unused guess cannot allocate another large decoded atlas or bitmap.
  const limit = Math.min(12, groups.length * 6);
  const pending: Promise<Uint8Array>[] = [];
  for (const name of names) {
    if ((signal ?? state.signal)?.aborted || pending.length === limit) break;
    if (!name) continue;
    const path = `g00/${name}.g00`;
    const file = state.files.get(path);
    if (
      !file ||
      file.size > NEXT_CAST_ATLAS_BYTES ||
      mediaOf(state).has(path) ||
      state.castAtlasWarm?.bytes.has(file)
    )
      continue;
    const cache = nextCastAtlasBytesOf(state);
    let bytes = cache.get(file);
    if (!bytes) {
      bytes = file.read(0, file.size, state.signal);
      const read = bytes;
      void read.catch(() => {
        if (cache.get(file) === read) cache.delete(file);
      });
    }
    rememberCastAtlasBytesOf(state, file, bytes);
    pending.push(bytes);
    if (pending.length % 2 === 0) await Promise.allSettled(pending.slice(-2));
  }
  await Promise.allSettled(pending);
}

export function siglusRememberCastAtlasBytes(
  state: SiglusDisplayMessageFlowState,
  file: ByteSource,
  bytes: Promise<Uint8Array>,
): void {
  const cache = nextCastAtlasBytesOf(state);
  cache.delete(file);
  let total = file.size;
  for (const stored of cache.keys()) total += stored.size;
  while (total > NEXT_CAST_ATLAS_BYTES) {
    const oldest = cache.keys().next().value!;
    cache.delete(oldest);
    total -= oldest.size;
  }
  cache.set(file, bytes);
}

export function siglusWarmSceneCastAtlases(
  state: SiglusDisplayMessageFlowState,
  literals: readonly string[],
  index = 0,
  canWarm?: () => boolean,
): void {
  if (canWarm && !canWarm()) return;
  const anchor = Math.floor(index / CAST_ATLAS_WARM_STEP) * CAST_ATLAS_WARM_STEP;
  const previous = state.castAtlasWarm;
  if (previous?.literals === literals && anchor <= previous.anchor) return;
  if (index > 0 && !compactCastCode.test(literals[index]!)) return;
  const scene = {literals, anchor, bytes: new Map<ByteSource, Promise<Uint8Array>>()};
  const files = new Map<ByteSource, string>();
  const variants = new Set<string>();
  let size = 0;
  const end =
    index === 0 ? literals.length : Math.min(literals.length, index + 4 * CAST_ATLAS_WARM_STEP);
  for (let i = index; i < end && files.size < CAST_ATLAS_WARM_FILES; i++) {
    const match = compactCastCode.exec(literals[i]!);
    if (!match) continue;
    const [, prefix, code] = match;
    for (const atlasSize of prefix ? [prefix] : ['bs2_', 'bs1_', 'bs3_']) {
      const atlas = castAtlasNamesOf(state, atlasSize + code);
      if (atlas && variants.size < CAST_ATLAS_VARIANT_FILES * 8) {
        // The script can compose a directional body with a shared expression atlas.
        // Reserve a separate read budget so variants cannot crowd out other actors.
        for (const direction of [4, 2, 1, 6, 3, 5, 7, 8, 9]) {
          variants.add(`${atlas.actorPrefix}_base${direction}${atlas.arm}`);
        }
        variants.add(`${atlas.actorPrefix}_face001`);
      }
      for (const name of [atlas?.base, atlas?.face]) {
        if (!name || files.size >= CAST_ATLAS_WARM_FILES) continue;
        const path = `g00/${name}.g00`;
        const file = state.files.get(path);
        if (!file || files.has(file) || size + file.size > CAST_ATLAS_WARM_BYTES) continue;
        files.set(file, path);
        size += file.size;
      }
    }
  }
  let variantSize = 0;
  let variantCount = 0;
  for (const name of variants) {
    if (variantCount >= CAST_ATLAS_VARIANT_FILES) break;
    const path = `g00/${name}.g00`;
    const file = state.files.get(path);
    if (!file || files.has(file) || variantSize + file.size > CAST_ATLAS_VARIANT_BYTES) continue;
    files.set(file, path);
    variantSize += file.size;
    variantCount++;
  }
  if (!files.size) return;
  for (const file of files.keys()) {
    const bytes = previous?.bytes.get(file);
    if (bytes) scene.bytes.set(file, bytes);
  }
  state.castAtlasWarm = scene;
  const warm = async () => {
    for (const [file, path] of files) {
      if (state.castAtlasWarm !== scene || state.signal?.aborted) break;
      if (canWarm && !canWarm()) {
        scene.anchor = -1;
        break;
      }
      if (mediaOf(state).has(path)) continue;
      try {
        const bytes = scene.bytes.get(file) ?? file.read(0, file.size, state.signal);
        scene.bytes.set(file, bytes);
        await bytes;
      } catch {
        scene.bytes.delete(file);
      }
    }
  };
  // Retain overlap as the script moves forward, with one disk read at a time.
  state.castAtlasWarmJob = Promise.resolve(state.castAtlasWarmJob).then(warm);
}

export function siglusAppendRun(
  state: SiglusDisplayMessageFlowState,
  value: string,
  color?: number,
) {
  color ??= state.messageTextColors?.get(state.windowIndex) ?? -1;
  {
    // Empty appends never carry a reading (native empty-target gate
    // 0x5ef301, Pillar2 #170); the pending ruby survives to the next
    // non-empty run.
    const rubyText = value ? state.ruby || undefined : undefined;
    const initialSegments = splitSiglusEmojiTokens(value);
    if (initialSegments.some((segment) => segment.emoji)) {
      // Emoji tokens (0x65b390) become image glyphs, not literal text;
      // reveal steps count each token once (player.print tokenizes too).
      const colorCss = color >= 0 ? tableColorOf(state, color) : undefined;
      // Emoji tokenization is layout-level (0x5ee5f8 in 0x5ee4b0): ruby
      // base runs tokenize identically; the reading attaches to the
      // first segment and renders once above the run.
      let rubyAttached = false;
      let container: HTMLElement = state.text;
      let annotationEl: HTMLElement | undefined;
      if (rubyText) {
        const rubyEl = document.createElement('ruby');
        rubyEl.style.cssText = 'position:relative;display:inline-block;white-space:nowrap';
        if (colorCss) rubyEl.style.color = colorCss;
        annotationEl = document.createElement('rt');
        annotationEl.style.cssText = state.mwndLayout?.vertical
          ? 'position:absolute;top:50%;left:calc(50% + var(--siglus-ruby-offset));transform:translateY(-50%);line-height:1;user-select:none'
          : 'position:absolute;bottom:calc(50% + var(--siglus-ruby-offset));left:50%;transform:translateX(-50%);line-height:1;user-select:none';
        annotationEl.textContent = rubyText;
        container = rubyEl;
        state.text.append(rubyEl);
        state.ruby = '';
      }
      type SegmentHandle = {
        fragment: SiglusTextFragment;
        node?: Text;
        span?: HTMLElement;
        emoji?: {index: number; flag: number};
      };
      const handles: SegmentHandle[] = [];
      const appendSegment = (segment: SiglusEmojiSegment): SegmentHandle => {
        if (segment.emoji) {
          const spec = state.emojiTable?.get(segment.emoji.index);
          const fragment: SiglusTextFragment = {
            text: segment.text,
            penShift: currentPenShiftOf(state),
            emoji: {index: segment.emoji.index, flag: segment.emoji.flag, size: spec?.size ?? 0},
          };
          if (color >= 0) fragment.color = color;
          if (rubyText && !rubyAttached) {
            fragment.ruby = rubyText;
            rubyAttached = true;
          }
          const span = document.createElement('span');
          if (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0)) {
            span.style.position = 'relative';
            span.style.left = `${fragment.penShift.x}px`;
            span.style.top = `${fragment.penShift.y}px`;
          }
          span.dataset.siglusEmoji = String(segment.emoji.index);
          span.dataset.emojiFlag = String(segment.emoji.flag);
          span.style.display = 'inline-block';
          if (spec && spec.size > 0) span.style.width = `${spec.size}px`;
          currentTextOf(state).push(fragment);
          fragmentDomNodesOf(state).set(fragment, span);
          container.append(span);
          const handle: SegmentHandle = {fragment, span, emoji: segment.emoji};
          if (spec?.file) {
            const frames = emojiFramesOf(state);
            objectGraphicOf(state, spec.file, 0)
              .then((frame) => {
                if (!frame) return;
                frames.set(segment.emoji!.index, frame);
                try {
                  span.append(nodeOf(state, frame));
                } catch {
                  // Keep the empty span; the cell still advances.
                }
                paintMessageTextOf(state);
              })
              .catch(() => {});
          }
          return handle;
        }
        const fragment: SiglusTextFragment = {
          text: segment.text,
          size: state.messageTextSize,
          penShift: currentPenShiftOf(state),
        };
        if (color >= 0) fragment.color = color;
        if (rubyText && !rubyAttached) {
          fragment.ruby = rubyText;
          rubyAttached = true;
        }
        const node = document.createTextNode(segment.text);
        fragmentDomNodesOf(state).set(fragment, node);
        currentTextOf(state).push(fragment);
        if (
          colorCss ||
          fragment.size !== state.defaultTextSize ||
          (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0))
        ) {
          const span = document.createElement('span');
          if (colorCss) span.style.color = colorCss;
          if (fragment.size !== state.defaultTextSize) span.style.fontSize = `${fragment.size}px`;
          if (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0)) {
            span.style.position = 'relative';
            span.style.left = `${fragment.penShift!.x}px`;
            span.style.top = `${fragment.penShift!.y}px`;
          }
          span.append(node);
          container.append(span);
        } else container.append(node);
        return {fragment, node};
      };
      const blank = (handle: SegmentHandle) => {
        handle.fragment.text = '';
        handle.fragment.ruby = undefined;
        handle.fragment.emoji = undefined;
        if (handle.node) handle.node.data = '';
        if (handle.span) handle.span.style.display = 'none';
      };
      for (const segment of initialSegments) handles.push(appendSegment(segment));
      if (annotationEl) container.append(annotationEl);
      const wasHidden = state.message.hidden;
      state.message.hidden = false;
      if (wasHidden) {
        const openAnime = state.pendingOpenAnimation;
        state.pendingOpenAnimation = undefined;
        if (openAnime) playMessageOpenAnimationOf(state, openAnime);
      } else {
        state.pendingOpenAnimation = undefined;
      }
      if (state.currentFace && state.root) state.root.dataset.sprite = state.currentFace;
      paintMessageTextOf(state);
      return {
        ruby: Boolean(rubyText),
        reveal: (visible: string) => {
          if (annotationEl) annotationEl.textContent = visible ? rubyText! : '';
          const visSegs = splitSiglusEmojiTokens(visible);
          visSegs.forEach((seg, idx) => {
            const handle = handles[idx];
            const matches =
              handle &&
              (handle.emoji
                ? seg.emoji?.index === handle.emoji.index && seg.emoji?.flag === handle.emoji.flag
                : !seg.emoji);
            if (!matches) {
              for (let k = idx; k < handles.length; k++) blank(handles[k]!);
              handles.length = idx;
              for (let k = idx; k < visSegs.length; k++) handles.push(appendSegment(visSegs[k]!));
              return;
            }
            handle.fragment.text = seg.text;
            if (handle.node) handle.node.data = seg.text;
            if (handle.span) handle.span.style.display = '';
          });
          for (let k = visSegs.length; k < handles.length; k++) blank(handles[k]!);
          paintMessageTextOf(state);
        },
      };
    }
  }
  const fragment: SiglusTextFragment = {
    text: value,
    ruby: state.ruby || undefined,
    size: state.messageTextSize,
    penShift: currentPenShiftOf(state),
  };
  if (color >= 0) fragment.color = color;
  const colorCss = color >= 0 ? tableColorOf(state, color) : undefined;
  const node = document.createTextNode(value);
  let annotation: HTMLElement | undefined;
  fragmentDomNodesOf(state).set(fragment, node);
  currentTextOf(state).push(fragment);
  if (fragment.ruby) {
    const ruby = document.createElement('ruby');
    // Place the reading outside its base without increasing the line box.
    ruby.style.cssText = 'position:relative;display:inline-block;white-space:nowrap';
    if (colorCss) ruby.style.color = colorCss;
    annotation = document.createElement('rt');
    annotation.style.cssText = state.mwndLayout?.vertical
      ? 'position:absolute;top:50%;left:calc(50% + var(--siglus-ruby-offset));transform:translateY(-50%);line-height:1;user-select:none'
      : 'position:absolute;bottom:calc(50% + var(--siglus-ruby-offset));left:50%;transform:translateX(-50%);line-height:1;user-select:none';
    annotation.style.fontSize = 'var(--siglus-ruby-size)';
    annotation.textContent = value ? fragment.ruby : '';
    if (
      fragment.size !== state.defaultTextSize ||
      (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0))
    ) {
      const baseSpan = document.createElement('span');
      if (fragment.size !== state.defaultTextSize) baseSpan.style.fontSize = `${fragment.size}px`;
      if (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0)) {
        baseSpan.style.position = 'relative';
        baseSpan.style.left = `${fragment.penShift!.x}px`;
        baseSpan.style.top = `${fragment.penShift!.y}px`;
      }
      baseSpan.append(node);
      ruby.append(baseSpan, annotation);
    } else ruby.append(node, annotation);
    state.text.append(ruby);
    state.ruby = '';
  } else if (
    colorCss ||
    fragment.size !== state.defaultTextSize ||
    (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0))
  ) {
    const span = document.createElement('span');
    if (colorCss) span.style.color = colorCss;
    if (fragment.size !== state.defaultTextSize) span.style.fontSize = `${fragment.size}px`;
    if (fragment.penShift && (fragment.penShift.x !== 0 || fragment.penShift.y !== 0)) {
      span.style.position = 'relative';
      span.style.left = `${fragment.penShift!.x}px`;
      span.style.top = `${fragment.penShift!.y}px`;
    }
    span.append(node);
    state.text.append(span);
  } else state.text.append(node);
  const wasHidden = state.message.hidden;
  state.message.hidden = false;
  if (wasHidden) {
    const openAnime = state.pendingOpenAnimation;
    state.pendingOpenAnimation = undefined;
    if (openAnime) playMessageOpenAnimationOf(state, openAnime);
  } else {
    state.pendingOpenAnimation = undefined;
  }
  if (state.currentFace && state.root) state.root.dataset.sprite = state.currentFace;
  paintMessageTextOf(state);
  return {
    ruby: Boolean(fragment.ruby),
    reveal: (visible: string) => {
      fragment.text = node.data = visible;
      if (annotation) annotation.textContent = visible ? fragment.ruby! : '';
      paintMessageTextOf(state);
    },
  };
}

export async function siglusPrepareFrameActions(
  state: SiglusDisplayMessageFlowState,
  wakuIndex = 0,
): Promise<void> {
  if (frameActionsByWakuOf(state).has(wakuIndex)) return;
  const labels: Readonly<Record<string, string>> = {
    save: 'Save',
    load: 'Load',
    qsave: 'Quick save',
    qload: 'Quick load',
    return_sel: 'Return to selection',
    global_switch: 'Message frame lock',
    auto_mode: 'Auto',
    read_skip: 'Read Skip',
    config: 'Configuration',
    none: 'Message frame action',
    msg_log: 'Message history',
    close_mwnd: 'Hide message',
    koe_play: 'Replay voice',
  };
  const wakuTag = String(wakuIndex).padStart(3, '0');
  const patternRe = new RegExp(`^WAKU\\.${wakuTag}\\.BTN\\.(\\d+)\\.TYPE$`);
  const buttonConfigs: {id: number; key: string; value: string}[] = [];
  for (const [key, value] of state.config) {
    const match = patternRe.exec(key);
    if (!match) continue;
    buttonConfigs.push({id: Number(match[1]), key, value});
  }
  // Ascending BTN id order keeps decorative BTN.000 (_mw00_frame) behind interactive BTN.001..018.
  buttonConfigs.sort((a, b) => a.id - b.id);
  const entries: SiglusFrameActionEntry[] = [];
  for (const {id, key, value} of buttonConfigs) {
    const [, type, parameters] = value.split('"');
    if (!type || !Object.hasOwn(labels, type)) continue;
    const prefix = key.slice(0, -4);
    const call = state.config.get(prefix + 'CALL');
    const decorative = type === 'none' && !call;
    const [, argument, expected] = parameters?.split(',') ?? [];
    const slot = type === 'global_switch' ? Number(argument) : undefined;
    const actionState = type === 'global_switch' ? expected : argument;
    const action: SiglusFrameAction = {
      id,
      type,
      slot,
      state: actionState === undefined ? undefined : Number(actionState),
      // Gameexe %d fields (SE/ACTION below): the native %d leaf parses a
      // digit prefix with int32 wrap; Number() would yield NaN for '1abc'.
      sound: parseNativeInt(state.config.get(prefix + 'SE'), -1),
      call: call ? prefix + 'CALL' : undefined,
    };
    const fileRaw = state.config.get(prefix + 'FILE');
    const file = fileRaw?.split('"')[1] ?? fileRaw?.trim();
    // Native POS is a '%d , %d , %d' triple (0xa78d84 at 0x6a1705, stores
    // at 0x6a1739): per-component %d digit-prefix parsing, not Number().
    const [anchor, x, y] = (state.config.get(prefix + 'POS') ?? '')
      .split(',')
      .map((part) => parseNativeInt(part, Number.NaN));
    if (
      !file ||
      anchor === undefined ||
      Number.isNaN(anchor) ||
      anchor < 0 ||
      anchor > 3 ||
      x === undefined ||
      y === undefined ||
      Number.isNaN(x) ||
      Number.isNaN(y) ||
      !state.files.has(`g00/${file.toLowerCase()}.g00`)
    )
      continue;
    // CUT_NO is a loader %d (digit prefix, int32 wrap): Number('2abc')
    // yields NaN and poisons every cut index below.
    const baseCut = parseNativeInt(state.config.get(prefix + 'CUT_NO'), 0);
    const actionIdRaw = state.config.get(prefix + 'ACTION');
    const actionStates = parseButtonActionStates(
      state.config,
      actionIdRaw !== undefined ? parseNativeInt(actionIdRaw, -1) : undefined,
    );
    const resource = await resourceOf(state, file);
    const cutCount = Math.max(1, Math.min(resource.count, 32));
    const frames: Graphic[] = [];
    for (let cut = 0; cut < cutCount; cut++) {
      frames.push(await graphicOf(state, file, cut));
    }
    const primaryFrame = frames[Math.min(Math.max(0, baseCut), frames.length - 1)]!;
    const canvas = nodeOf(state, primaryFrame, true);
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    let paintedGraphic: Graphic | undefined = primaryFrame;
    let paintedState: ButtonActionState | undefined;
    const applyState = (spec: ButtonActionState, patno: number) => {
      const rawCut = baseCut + patno + spec.cutOffset;
      // Native pattern selection hides the frame-action sprite when a
      // BUTTON.ACTION offset selects a negative cut (e.g. -1 DISABLE/HIT).
      const hiddenCut = rawCut < 0;
      const cutIndex = hiddenCut ? 0 : Math.max(0, Math.min(frames.length - 1, rawCut));
      const graphic = frames[cutIndex] ?? primaryFrame;
      if (hiddenCut) {
        canvas.hidden = true;
        if (paintedGraphic !== undefined) {
          const context = canvas.getContext('2d');
          context?.clearRect(0, 0, canvas.width, canvas.height);
          paintedGraphic = undefined;
        }
      } else {
        canvas.hidden = false;
        if (graphic !== paintedGraphic) {
          const context = canvas.getContext('2d')!;
          if (canvas.width !== graphic.width) canvas.width = graphic.width;
          if (canvas.height !== graphic.height) canvas.height = graphic.height;
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(graphic.image, 0, 0);
          paintedGraphic = graphic;
        }
      }
      if (spec === paintedState) return graphic;
      paintedState = spec;
      canvas.style.translate = spec.dx || spec.dy ? `${spec.dx}px ${spec.dy}px` : '';
      canvas.style.opacity = hiddenCut ? '0' : spec.alpha < 255 ? String(spec.alpha / 255) : '';
      const brightness = 1 + spec.bright / 255 - spec.dark / 255;
      canvas.style.filter =
        Math.abs(brightness - 1) > 0.005 ? `brightness(${Math.max(0, brightness).toFixed(3)})` : '';
      return graphic;
    };

    let element: HTMLElement;
    let button: HTMLButtonElement | undefined;
    if (decorative) {
      const decor = document.createElement('div');
      decor.dataset.siglusFrameDecor = '';
      decor.dataset.siglusBtnId = String(id);
      decor.style.cssText = `position:absolute;width:${primaryFrame.width}px;height:${primaryFrame.height}px;pointer-events:none`;
      decor.append(canvas);
      element = decor;
    } else {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.siglusAction = type;
      button.dataset.siglusBtnId = String(id);
      const commandName = call?.split('"')[3];
      const label =
        commandName === '$sys_returnmenu_btn'
          ? 'Return to title'
          : commandName === '$sys_gameend_btn'
            ? 'Exit game'
            : type === 'global_switch'
              ? `${labels[type]} ${slot}`
              : labels[type]!;
      button.setAttribute('aria-label', label);
      if (slot !== undefined) button.dataset.siglusSwitch = String(slot);
      if (type === 'auto_mode' || type === 'read_skip' || type === 'global_switch')
        button.setAttribute('aria-pressed', String(action.state === 1));
      button.style.cssText = `position:absolute;width:${primaryFrame.width}px;height:${primaryFrame.height}px;border:0;padding:0;background:none;pointer-events:auto`;
      button.append(canvas);
      element = button;
    }

    const entry: SiglusFrameActionEntry = {
      action,
      decorative,
      element,
      button,
      canvas,
      frames,
      baseCut,
      actionStates,
      anchor,
      posX: x,
      posY: y,
      frameOrigin: {
        x: primaryFrame.x,
        y: primaryFrame.y,
        centerX: primaryFrame.centerX,
        centerY: primaryFrame.centerY,
      },
      pointerState: 'normal',
      refresh: () => {
        const btnState = messageButtonStatesOf(state).get(`${state.windowIndex}.${id}`);
        const patno = btnState?.patno ?? 0;
        const hidden =
          btnState?.visible === false ||
          (!decorative && state.frameActionStateResolver?.(action) === 'hidden');
        if (hidden && !element.hidden) entry.pointerState = 'normal';
        element.hidden = hidden;
        if (element.hidden) return;
        const spec = decorative
          ? actionStates.normal
          : button!.disabled
            ? actionStates.disable
            : entry.pointerState === 'push'
              ? actionStates.push
              : entry.pointerState === 'hit'
                ? actionStates.hit
                : actionStates.normal;
        const graphic = applyState(spec, patno);
        const frameOrigin = {
          x: graphic.x,
          y: graphic.y,
          centerX: graphic.centerX,
          centerY: graphic.centerY,
        };
        const previous = entry.frameOrigin;
        const moved =
          previous.x !== frameOrigin.x ||
          previous.y !== frameOrigin.y ||
          previous.centerX !== frameOrigin.centerX ||
          previous.centerY !== frameOrigin.centerY ||
          element.style.width !== `${graphic.width}px` ||
          element.style.height !== `${graphic.height}px`;
        entry.frameOrigin = frameOrigin;
        element.style.width = `${graphic.width}px`;
        element.style.height = `${graphic.height}px`;
        if (moved && state.activeFrameActions?.includes(entry))
          siglusPositionFrameActionEntry(state as unknown as SiglusDisplayMwndState, entry);
      },
    };

    if (button) {
      const hoverKey = `waku:${wakuIndex}:${action.id}`;
      button.dataset.siglusWakuButton = `${wakuIndex}:${action.id}`;
      button.dataset.siglusHoverKey = hoverKey;
      button.addEventListener('pointerenter', () => {
        entry.pointerState = 'hit';
        entry.refresh();
        if (!button.disabled) enterButtonHoverOf(state, hoverKey, action.sound);
      });
      button.addEventListener('pointerleave', () => {
        leaveButtonHoverOf(state, hoverKey, button);
        if (button.isConnected && !button.closest('[inert]')) {
          entry.pointerState = 'normal';
          entry.refresh();
        }
      });
      button.addEventListener('pointerdown', (event) => {
        // Native frame-action button states (0x602670) arm push only for the
        // confirm/left press; right button is the cancel source (0x552c40).
        if (event && event.button !== undefined && event.button !== 0) return;
        if (button.disabled) return;
        entry.pointerState = 'push';
        entry.refresh();
        if (action.sound >= 0) {
          state.onButtonSound?.(action.sound, 'push');
        }
      });
      button.addEventListener('pointerup', (event) => {
        if (event && event.button !== undefined && event.button !== 0) return;
        entry.pointerState = 'hit';
        entry.refresh();
      });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (button.disabled || event.defaultPrevented || button.closest?.('[inert]')) return;
        state.stage?.focus?.({preventScroll: true});
        state.activateFrameAction?.(action);
      });
    }
    entries.push(entry);
  }
  frameActionsByWakuOf(state).set(wakuIndex, entries);
}
