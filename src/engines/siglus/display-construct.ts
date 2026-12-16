/**
 * SiglusDisplay stage construction, extracted from display.ts
 * following the display-*.ts leaf pattern: the constructor keeps
 * config parsing, window-display host creation, and input wiring
 * (its `readonly` field assignments), and delegates the DOM tree
 * assembly + styles + WebGL2 init to `siglusDisplaySetupStage`
 * with `this as unknown as SiglusDisplayConstructState`. The
 * DOM-text-style subscription re-styles through the
 * `styleMessageText` seam (own-property stubs on plain receivers
 * win; the extracted message-text leaf is the fallback), exactly
 * as the constructor's inline arrow did.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); the GL canvas
 *   created here sits behind these DOM layers with the same
 *   source-alpha blend.
 * - Capture writer 0x66ce20 writes a top-down 32-bit BMP from the
 *   backbuffer; the stage subtree assembled here (scene layers,
 *   message, controls, system layers) is the capture order root
 *   `captureLayers` walks.
 */
import {domTextClasses, subscribeDomTextStyle} from '../../text/dom-text-style.js';
import {siglusInitWebGlCompositor, type SiglusDisplayCompositorOptions} from './display-webgl.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import {
  siglusDisplayStyleMessageText,
  type SiglusDisplayMessageTextState,
} from './display-message-text.js';

export interface SiglusDisplayConstructState {
  stage: HTMLElement;
  layers: HTMLElement;
  cast: HTMLElement;
  effect: HTMLElement;
  effectTint: HTMLElement;
  controls: HTMLElement;
  systemLayer: HTMLElement;
  systemFrontLayer: HTMLElement;
  editLayer: HTMLElement;
  sceneLayers: HTMLElement;
  stageContent: HTMLElement;
  message: HTMLElement;
  messageObjects: HTMLElement;
  nameplate: HTMLElement;
  speaker: HTMLElement;
  text: HTMLElement;
  portrait: HTMLElement;
  nativeText: HTMLCanvasElement;
  textMode: 'native' | 'dom';
  resolvedCompositorModeValue: string;
  compositorFallbackReason?: string;
  unsubscribeDomTextStyle?: () => void;
  /** Display-private seam; own-property stubs on plain receivers win. */
  styleMessageText?(): void;
}

function styleMessageTextOf(state: SiglusDisplayConstructState): void {
  if (typeof state.styleMessageText === 'function') state.styleMessageText();
  else siglusDisplayStyleMessageText(state as unknown as SiglusDisplayMessageTextState);
}

/**
 * Assemble the stage DOM tree, apply the fixed-viewport styles,
 * subscribe to DOM text-style changes, and probe/init the WebGL2
 * presenter (falling back to DOM mode with a recorded reason).
 */
export function siglusDisplaySetupStage(
  state: SiglusDisplayConstructState,
  root: HTMLElement,
  signal: AbortSignal,
  compositorOptions?: SiglusDisplayCompositorOptions,
): void {
  root.replaceChildren(state.stage);
  state.stage.dataset.textMode = state.textMode;
  // Keep focus and history scrolling from moving the fixed game viewport.
  state.stage.style.cssText =
    'position:absolute;overflow:clip;isolation:isolate;background:#000;color:white';
  state.layers.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.message.style.cssText = 'position:absolute;isolation:isolate;pointer-events:none';
  state.messageObjects.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.nameplate.style.cssText = 'position:absolute;inset:0;z-index:-1;pointer-events:none';
  state.nameplate.dataset.siglusNameplate = '';
  state.nameplate.hidden = true;
  state.speaker.style.cssText = 'position:absolute;white-space:pre;text-shadow:0 1px 4px #000';
  state.text.style.cssText =
    'position:absolute;white-space:pre-wrap;overflow-wrap:anywhere;text-shadow:0 1px 4px #000';
  for (const element of [state.speaker, state.text]) {
    element.classList.add(domTextClasses.text, domTextClasses.horizontal);
    element.dataset.gameText = '';
    element.style.pointerEvents = 'auto';
    element.style.userSelect = 'text';
    element.style.cursor = 'text';
  }
  state.text.classList.add(domTextClasses.multiline);
  state.message.classList.add('game-glyph-slots');
  const unsubscribe = subscribeDomTextStyle(() => styleMessageTextOf(state));
  state.unsubscribeDomTextStyle = unsubscribe;
  signal.addEventListener('abort', unsubscribe, {once: true});
  state.portrait.style.cssText = 'position:absolute;overflow:hidden';
  state.cast.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.effect.style.cssText = 'position:absolute;inset:0;pointer-events:none;isolation:isolate';
  state.effectTint.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none';
  state.effect.append(state.effectTint);
  state.controls.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.controls.hidden = true;
  state.systemLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.systemFrontLayer.style.cssText = state.systemLayer.style.cssText;
  state.editLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
  state.sceneLayers.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.sceneLayers.dataset.siglusSceneLayers = '';
  state.stageContent.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.stageContent.dataset.siglusStageContent = '';
  try {
    siglusInitWebGlCompositor(state as unknown as SiglusDisplayWebGlState, compositorOptions);
  } catch {
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason = 'webgl2 init failed; falling back to dom';
  }
  state.stageContent.append(state.layers, state.cast, state.effect);
  state.sceneLayers.append(
    state.stageContent,
    state.message,
    state.controls,
    state.systemFrontLayer,
    state.systemLayer,
    state.editLayer,
  );
  state.stage.append(state.sceneLayers);
  state.nativeText.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  state.nativeText.dataset.siglusNativeText = '';
  state.nativeText.hidden = true;
  state.message.append(
    state.nameplate,
    state.portrait,
    state.nativeText,
    state.speaker,
    state.text,
    state.messageObjects,
  );
  state.message.hidden = true;
}
