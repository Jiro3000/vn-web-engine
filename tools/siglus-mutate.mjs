#!/usr/bin/env node
/**
 * Phase 4: Fast, deterministic, resumable targeted mutation testing runner for SiglusEngine.
 *
 * - Mutates copies inside an isolated temporary directory; NEVER mutates the working tree.
 * - Transpiles & validates each mutant strictly; compilation/syntax errors are classified
 *   as `invalid` (NEVER counted as `killed`).
 * - Runs all fast Node Siglus unit, invariant, and stateful interaction test suites
 *   (never headless Brave per mutant).
 * - Classifies every mutant strictly into:
 *     killed | surviving | equivalent | invalid | timed_out
 *
 * Only a full run publishes the ledger input. Filtered runs still print and return their results.
 *
 * Usage:
 *   node tools/siglus-mutate.mjs [--ids id1,id2] [--force] [--timeout-ms 20000]
 */

import {fork, spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {LANE1_MUTANTS} from './siglus-mutants-lane1.mjs';
import {LANE2_MUTANTS} from './siglus-mutants-lane2.mjs';
import {LANE3_MUTANTS} from './siglus-mutants-lane3.mjs';
import {LANE4_MUTANTS} from './siglus-mutants-lane4.mjs';
import {W2_LANE1_MUTANTS} from './siglus-mutants-w2-lane1.mjs';
import {W2_LANE2_MUTANTS} from './siglus-mutants-w2-lane2.mjs';
import {W2_LANE3_MUTANTS} from './siglus-mutants-w2-lane3.mjs';
import {W2_LANE4_MUTANTS} from './siglus-mutants-w2-lane4.mjs';
import {P11_MUTANTS} from './siglus-mutants-p11.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CHECKPOINT_PATH = path.join(
  REPO_ROOT,
  'targetgame/siglus-inventory/checkpoints/mutation-checkpoint.json',
);
const REPORT_OUT_PATH = path.join(REPO_ROOT, 'docs/siglus/mutation-report.json');

export const FAST_SIGLUS_TESTS = [
  'tests/siglus-namae-cgtable.test.mjs',
  'tests/siglus-frame-actions.test.mjs',
  'tests/siglus-subsystems.test.mjs',
  'tests/siglus-audit-invariants.test.mjs',
  'tests/siglus-stateful-interactions.test.mjs',
  'tests/siglus-audio-checkpoint.test.mjs',
  'tests/siglus-g00.test.mjs',
  'tests/siglus-graphics.test.mjs',
  'tests/siglus-label-call.test.mjs',
  'tests/siglus-mwnd-layout.test.mjs',
  'tests/siglus-mwnd-flow.test.mjs',
  'tests/siglus-mwnd-commands.test.mjs',
  'tests/siglus-contracts-mwnd-selbtn.test.mjs',
  'tests/siglus-system-commands.test.mjs',
  'tests/siglus-native-contracts.test.mjs',
  'tests/siglus-contracts-object-core.test.mjs',
  'tests/siglus-contracts-object-media.test.mjs',
  'tests/siglus-contracts-syscom-config.test.mjs',
  'tests/siglus-contracts-syscom-saves.test.mjs',
  'tests/siglus-contracts-audio.test.mjs',
  'tests/siglus-contracts-global-script.test.mjs',
  'tests/siglus-contracts-excall-input.test.mjs',
  'tests/siglus-contracts-vm-formats.test.mjs',
  'tests/siglus-contracts-effects-composition.test.mjs',
  'tests/siglus-syscom-commands.test.mjs',
  'tests/siglus-syscom-untested-coverage.test.mjs',
  'tests/siglus-mwnd-and-core-untested-coverage.test.mjs',
  'tests/siglus-excall-btngroup-untested-coverage.test.mjs',
  'tests/siglus-nwa.test.mjs',
  'tests/siglus-omv.test.mjs',
  'tests/siglus-timetable.test.mjs',
  'tests/siglus-anemoi-gameexe.test.mjs',
  'tests/siglus-anemoi-parity-1.test.mjs',
  'tests/siglus-anemoi-parity-2.test.mjs',
  'tests/siglus-anemoi-scene-sweep.test.mjs',
  'tests/siglus-anemoi-deep-scenes-regression.test.mjs',
  'tests/siglus-anemoi-assets-minigames-regression.test.mjs',
  'tests/siglus-hoshiori-pe-all-scenes.test.mjs',
  'tests/siglus-ginharu-all-scenes.test.mjs',
  'tests/siglus-tsukikana-all-scenes.test.mjs',
  'tests/siglus-ssr-all-scenes.test.mjs',
  'tests/siglus-angel-beats-all-scenes.test.mjs',
  'tests/siglus-rikka-fortune-all-scenes.test.mjs',
  'tests/siglus-corpus-asset-resolution.test.mjs',
  'tests/siglus-corpus-webgl2-replay.test.mjs',
  'tests/siglus-audio-dispatch.test.mjs',
  'tests/siglus-audio-lifecycle-equivalence.test.mjs',
  'tests/siglus-cursor-shortcuts.test.mjs',
  'tests/siglus-display-graphics.test.mjs',
  'tests/siglus-minigame-graphics.test.mjs',
  'tests/siglus-display-input.test.mjs',
  'tests/siglus-display-masks.test.mjs',
  'tests/siglus-display-mwnd.test.mjs',
  'tests/siglus-display-compositor.test.mjs',
  'tests/siglus-display-message-flow.test.mjs',
  'tests/siglus-display-object-render.test.mjs',
  'tests/siglus-display-quake.test.mjs',
  'tests/siglus-display-stage.test.mjs',
  'tests/siglus-display-ui.test.mjs',
  'tests/siglus-object-commands.test.mjs',
  'tests/siglus-object-event-commands.test.mjs',
  'tests/siglus-object-media-commands.test.mjs',
  'tests/siglus-object-properties.test.mjs',
  'tests/siglus-stage-object-props-untested.test.mjs',
  'tests/siglus-excall-object-props-untested.test.mjs',
  'tests/siglus-excall-object-cmds-untested-b1.test.mjs',
  'tests/siglus-excall-object-cmds-untested-b2.test.mjs',
  'tests/siglus-stage-object-cmds-untested-b1.test.mjs',
  'tests/siglus-stage-object-cmds-untested-b2.test.mjs',
  'tests/siglus-stage-object-cmds-untested-b3.test.mjs',
  'tests/siglus-save-slots.test.mjs',
  'tests/siglus-save-restore-module.test.mjs',
  'tests/siglus-command-router.test.mjs',
  'tests/siglus-scene-runner.test.mjs',
  'tests/siglus-player-bootstrap.test.mjs',
  'tests/siglus-save-equivalence.test.mjs',
  'tests/siglus-save-equivalence-harness.test.mjs',
  'tests/siglus-anemoi-save-equivalence.test.mjs',
  'tests/siglus-hoshiori-save-equivalence.test.mjs',
  'tests/siglus-tsukikana-ginharu-save-equivalence.test.mjs',
  'tests/siglus-fortune-angelbeats-save-equivalence.test.mjs',
  'tests/siglus-mid-transition-equivalence.test.mjs',
  'tests/siglus-summer-pockets-save-equivalence.test.mjs',
  'tests/siglus-summer-pockets-subsystems.test.mjs',
  'tests/siglus-sp-regression-mutants.test.mjs',
  'tests/siglus-nested-child-objects-parity.test.mjs',
  'tests/siglus-excall-isolation-equivalence.test.mjs',
  'tests/siglus-backlog-quickload-equivalence.test.mjs',
  'tests/siglus-skip-auto-determinism.test.mjs',
  'tests/siglus-screen-effects.test.mjs',
  'tests/siglus-weather-stage-wave4.test.mjs',
  'tests/siglus-effects-mask-frameaction-coverage.test.mjs',
  'tests/siglus-audio-roots-anchors-coverage.test.mjs',
  'tests/siglus-cur-call-coverage-batch1.test.mjs',
  'tests/siglus-cur-call-coverage-batch2.test.mjs',
  'tests/siglus-webgl-frame-clock.test.mjs',
  'tests/siglus-webgl-shaders.test.mjs',
  'tests/siglus-webgl-texture-cache.test.mjs',
  'tests/siglus-webgl-composer.test.mjs',
  'tests/siglus-webgl-display-integration.test.mjs',
  'tests/siglus-webgl-transforms.test.mjs',
  'tests/siglus-webgl-native-wipe-types-parity.test.mjs',
  'tests/siglus-webgl-d3d9-shader-fidelity.test.mjs',
  'tests/siglus-webgl-wipes.test.mjs',
  'tests/siglus-webgl-idle-frame-precision.test.mjs',
  'tests/siglus-webgl-hit-test.test.mjs',
  'tests/siglus-webgl-mutation-killers.test.mjs',
  'tests/siglus-webgl-pixel-parity.test.mjs',
  'tests/siglus-webgl-dom-skip.test.mjs',
  'tests/siglus-webgl-dom-churn-zero.test.mjs',
  'tests/siglus-webgl-parent-child-transforms.test.mjs',
  'tests/siglus-webgl-live-stage-effects.test.mjs',
  'tests/siglus-webgl-live-masks-and-gan.test.mjs',
  'tests/siglus-webgl-live-quakes.test.mjs',
  'tests/siglus-webgl-live-wipes.test.mjs',
  'tests/siglus-webgl-zorder-and-capture.test.mjs',
  'tests/siglus-webgl-vram-lifecycle-stress.test.mjs',
  'tests/siglus-vm-formats-parity.test.mjs',
  'tests/siglus-wipe-pipeline.test.mjs',
  'tests/siglus-dom-input-parity.test.mjs',
  'tests/siglus-mutation-killers.test.mjs',
  'tests/siglus-cross-version-contracts.test.mjs',
  'tests/siglus-ssr-phase1.test.mjs',
  'tests/siglus-ssr-phase2.test.mjs',
  'tests/siglus-ssr-phase3.test.mjs',
  'tests/siglus-reference-pages.test.mjs',
  'tests/siglus-high-call-coverage.test.mjs',
  'tests/siglus-high-call-batch1.test.mjs',
  'tests/siglus-high-call-batch2.test.mjs',
  'tests/siglus-high-call-batch3.test.mjs',
  'tests/siglus-memory-lifecycle.test.mjs',
  'tests/siglus-gameexe-property-coverage.test.mjs',
  'tests/siglus-gameexe-remaining-143-coverage.test.mjs',
  'tests/siglus-sp-coverage-direct.test.mjs',
  'tests/siglus-sp-coverage-child-d1.test.mjs',
  'tests/siglus-sp-coverage-child-d23.test.mjs',
  'tests/video-siglus-omv-playback.test.mjs',
  'tests/video-stream-and-wmv.test.mjs',
  'tests/audio-mixer-transport.test.mjs',
  'tests/audio-codecs-pcm.test.mjs',
  'tests/text-fonts-and-layout.test.mjs',
  'tests/ui-player-controls.test.mjs',
  'tests/siglus-interactions-objects.test.mjs',
  'tests/siglus-interactions-mwnd.test.mjs',
  'tests/siglus-interactions-syscom-audio.test.mjs',
  'tests/siglus-interactions-vm-router.test.mjs',
  'tests/siglus-interactions-w2-lane1.test.mjs',
  'tests/siglus-interactions-w2-lane2.test.mjs',
  'tests/siglus-interactions-w2-lane3.test.mjs',
  'tests/siglus-interactions-w2-lane4.test.mjs',
];

/**
 * Mounted corpus suites that dominate a full-suite run on slow external
 * volumes. Targeted mutation runs try the prior killer / P11 test first,
 * then this synthetic subset, and finally the full active suite, so the
 * classification is always identical to running every active test.
 */
const SLOW_MOUNTED_TESTS = new Set([
  'tests/siglus-tsukikana-ginharu-save-equivalence.test.mjs',
  'tests/siglus-fortune-angelbeats-save-equivalence.test.mjs',
  'tests/siglus-anemoi-save-equivalence.test.mjs',
  'tests/siglus-angel-beats-all-scenes.test.mjs',
  'tests/siglus-corpus-webgl2-replay.test.mjs',
  'tests/siglus-rikka-fortune-all-scenes.test.mjs',
  'tests/siglus-tsukikana-all-scenes.test.mjs',
  'tests/siglus-ginharu-all-scenes.test.mjs',
  'tests/siglus-hoshiori-save-equivalence.test.mjs',
  'tests/siglus-hoshiori-pe-all-scenes.test.mjs',
  'tests/siglus-anemoi-assets-minigames-regression.test.mjs',
  'tests/siglus-ssr-all-scenes.test.mjs',
]);

/**
 * Curated catalog of high-leverage semantic mutations across SiglusEngine runtime & formats.
 * Each entry targets a unique exact substring in `file` (must match exactly once).
 */
export const MUTATION_CATALOG = [
  {
    id: 'group.back-init',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'minigame-objbtngroup',
    description: 'Leave the back stage properties intact on init at 0x5d1860',
    target: 'if (command === 4) initGroupProperties(state, propKeyPrefix);',
    replacement: 'if (false) initGroupProperties(state, propKeyPrefix);',
  },
  {
    id: 'group.cancel-sound-zero',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'minigame-objbtngroup',
    description: 'Lose sound zero when staging start_cancel before a wipe',
    target: 'pending.set(group, cancelSe >= 0 ? {cancelSe} : command === 10);',
    replacement: 'pending.set(group, cancelSe > 0 ? {cancelSe} : command === 10);',
  },
  {
    id: 'sweep.root60-returns-value',
    file: 'src/engines/siglus/command-router.ts',
    area: 'sweep-globals',
    description: 'Root 60 at 0x551e30 is a bare success return; returning -1 breaks the no-op',
    target:
      "case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.\n        return 0;",
    replacement:
      "case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.\n        return -1;",
  },
  {
    id: 'sweep.color-default-minus-one',
    file: 'src/engines/siglus/command-router.ts',
    area: 'sweep-globals',
    description: 'Root 17 with no arg stores -1 at mwnd +0xfc (0x554d7a), not 0',
    target: 'const color = args.length ? n(0) : -1;',
    replacement: 'const color = args.length ? n(0) : 0;',
  },
  {
    id: 'sweep.key-bound-off-by-one',
    file: 'src/engines/siglus/command-router.ts',
    area: 'sweep-input',
    description: 'Key dispatcher rejects vk>0xff unsigned at 0x55302d; admitting 256 samples it',
    target: 'if (key < 0 || key >= 256) return 0;',
    replacement: 'if (key < 0 || key > 256) return 0;',
  },
  {
    id: 'sweep.effect-begin-layer-default',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'sweep-effects',
    description: 'effect.init stores INT32_MIN in begin_layer at 0x609968, not 0',
    target: 'if (prop === 33) return -2147483648;',
    replacement: 'if (prop === 33) return 0;',
  },
  {
    id: 'sweep.bgm-pause-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'sweep-audio',
    description: 'bgm pause/stop with no positional fade defaults to 100ms (0x563ce0 family)',
    target: 'const fade = positional ? Math.max(0, n(0)) : 100;',
    replacement: 'const fade = positional ? Math.max(0, n(0)) : 0;',
  },
  {
    id: 'sweep.object-color-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'sweep-object',
    description: 'Object color setters clamp to [0,255] (0x558b00..0x558ce0), not 128',
    target:
      '// Native FUN_00558b00..FUN_00558ce0 clamp all 10 color fields to [0, 255].\n        const next = Math.min(255, Math.max(0, Number(value) | 0));',
    replacement:
      '// Native FUN_00558b00..FUN_00558ce0 clamp all 10 color fields to [0, 255].\n        const next = Math.min(128, Math.max(0, Number(value) | 0));',
  },
  {
    id: 'sweep.clip-use-not-normalized',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'sweep-object',
    description: 'clip_use (18) normalizes via setne at 0x559bb0; raw -7 must read back 1',
    target: 'const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;',
    replacement: 'const next = Number(value) | 0;',
  },
  {
    id: 'sweep.mouse-cursor-set-dropped',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'sweep-script',
    description: 'script 64.52 stores the cursor number at +0x348 (0x563875)',
    target: 'state.mouseCursorNo = n(0) | 0; // 0x563875 (+0x348)',
    replacement: 'state.mouseCursorNo = 0; // 0x563875 (+0x348)',
  },
  {
    id: 'math.inverse-pi-precision',
    file: 'src/engines/siglus/math.ts',
    area: 'math',
    description:
      'Round pi only after division instead of matching the widened constant at 0xa86d50',
    target: 'Math.fround(180 / Math.fround(Math.PI))',
    replacement: 'Math.fround(180 / Math.PI)',
  },
  {
    id: 'flick.inch-precision',
    file: 'src/engines/siglus/flick.ts',
    area: 'input',
    description: 'Replace the widened conversion at 0xa86c00 with an exact decimal',
    target: 'Math.fround(0.0254)',
    replacement: '0.0254',
  },
  {
    id: 'flick.rotate-boundary',
    file: 'src/engines/siglus/flick.ts',
    area: 'input',
    description: 'Reject exactly ten milliseconds at 0x6c06e1',
    target: '((tick - this.latest.tick) | 0) < 10',
    replacement: '((tick - this.latest.tick) | 0) <= 10',
  },
  {
    id: 'flick.reset-history',
    file: 'src/engines/siglus/input-state.ts',
    area: 'input',
    description: 'Erase measured velocity on mouse.clear despite the write set at 0x6c0a10',
    target: 'if (reset) {\n      key.flickActive = false;',
    replacement: 'if (true) {\n      key.flickActive = false;',
  },
  // --- vm.ts ---
  {
    id: 'vm.div-by-zero-guard',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Drop division-by-zero guard in binary op 4 (returns Infinity/0 bug)',
    target: 'return divisor === 0 ? 0 : Math.trunc((Number(a) | 0) / divisor) | 0;',
    replacement: 'return divisor === 0 ? 1 : Math.trunc((Number(a) | 0) / divisor) | 0;',
  },
  {
    id: 'vm.mod-by-zero-guard',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Corrupt modulo-by-zero guard in binary op 5',
    target: 'return divisor === 0 ? 0 : ((Number(a) | 0) % divisor) | 0;',
    replacement: 'return divisor === 0 ? 1 : ((Number(a) | 0) % divisor) | 0;',
  },
  {
    id: 'vm.imul-32bit-wrap',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Replace signed 32-bit Math.imul with JS float multiply',
    target: 'return Math.imul(Number(a), Number(b));',
    replacement: 'return Number(a) * Number(b);',
  },
  {
    id: 'vm.read-args-reverse',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Omit stack-argument reversal in Frame.readArguments',
    target: 'return count > 1 ? args.reverse() : args;',
    replacement: 'return args;',
  },
  {
    id: 'vm.checkpoint-active-frame',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Ignore sceneJumps activeFrame mapping in SiglusVm.checkpoint',
    target: '.map((original) => this.sceneJumps.get(original) ?? original);',
    replacement: '.map((original) => original);',
  },
  {
    id: 'vm.trailing-read-flag-global',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm',
    description: 'Always return false for single-element global readFlag check',
    target: 'if (path.length === 1) return readFlagGlobalRoots.has(path[0]!);',
    replacement: 'if (path.length === 1) return false;',
  },

  {
    id: 'audio.channel-level-clamped-readback',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio',
    description: 'Clamp the saved script level before get_volume can read it',
    target: 'this.channelLevels.set(channel, level | 0);',
    replacement: 'this.channelLevels.set(channel, Math.max(0, Math.min(255, level | 0)));',
  },
  {
    id: 'audio.channel-level-unclamped-mixer',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio',
    description: 'Mix the signed script level without clipping it to the channel range',
    target: 'const level = Math.max(0, Math.min(255, this.channelLevel(channel)));',
    replacement: 'const level = this.channelLevel(channel);',
  },
  {
    id: 'display.selected-button-hover-precedence',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/objbutton',
    description: 'Draw the hovered graphic over a script-selected stage button',
    target:
      "state === 'rest' || object.buttonState === 'select'\n                ? restingState()\n                : actionStates[state]",
    replacement:
      "state === 'rest'\n                ? restingState()\n                : actionStates[state]",
  },
  {
    id: 'display.compositor-layer-redraw-commit',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/compositor',
    description: 'SiglusLayerRedraw.commit must move reused static bitmaps to their new parents',
    target: '    for (const [parent, canvas] of this.moves) parent.append(canvas);',
    replacement: '    void this.moves;',
  },
  {
    id: 'display.compositor-system-stale-draw-guard',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/compositor',
    description: 'showSystemObjects must discard a superseded pending draw generation',
    target: '  if (systemLayerDrawsOf(state).get(container) !== draw) return;',
    replacement: '  void draw;',
  },
  {
    id: 'display.compositor-preload-hidden-skip',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/compositor',
    description: 'preloadObjectGraphics must not decode cuts for invisible objects',
    target: '      if (!object.visible) continue;',
    replacement: '      if (false) continue;',
  },
  {
    id: 'display.compositor-draw-root-stage-flag',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/compositor',
    description: 'drawObjects must tag root stage slots (draw order/layer/object id)',
    target:
      '  await appendObjectsOf(state, next, list, button, animate, [], true, [0, 0], layerScope, redraw);',
    replacement:
      '  await appendObjectsOf(state, next, list, button, animate, [], false, [0, 0], layerScope, redraw);',
  },
  {
    id: 'display.message-flow-reveal-node',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'display/message-flow',
    description: 'appendRun reveal must rewrite the live text node, not only the fragment',
    target: 'fragment.text = node.data = visible;',
    replacement: 'fragment.text = visible;',
  },
  {
    id: 'display.message-flow-native-top',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'display/message-flow',
    description: 'selectMessageWindow must extend the native canvas above the window (min, not max)',
    target:
      'state.nativeTextTop = Math.min(0, nameTop, layout.textY - layout.rubySize - layout.rubySpace);',
    replacement:
      'state.nativeTextTop = Math.max(0, nameTop, layout.textY - layout.rubySize - layout.rubySpace);',
  },
  {
    id: 'display.message-flow-warm-anchor',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'display/message-flow',
    description: 'warmSceneCastAtlases must dedup a repeat warm at the same 48-step anchor',
    target: 'if (previous?.literals === literals && anchor <= previous.anchor) return;',
    replacement: 'if (previous?.literals === literals && anchor < previous.anchor) return;',
  },
  {
    id: 'display.message-flow-preload-abort',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'display/message-flow',
    description: 'preloadCastFaces must stop staging reads once its signal aborts',
    target: 'if ((signal ?? state.signal)?.aborted || pending.length === limit) break;',
    replacement: 'if (pending.length === limit) break;',
  },
  {
    id: 'display.message-flow-decorative-call',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'display/message-flow',
    description: 'A WAKU none button carrying a CALL must stay interactive, not decorative',
    target: "const decorative = type === 'none' && !call;",
    replacement: "const decorative = type === 'none';",
  },
  {
    id: 'display.object-hover-after-rebuild',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/objbutton',
    description: 'Leave the old hover state in place after replacing the stage DOM',
    target:
      '  trackHovered(state, target && state.stage.contains(target) ? target : null);\n}\n\nexport function siglusTrackHoveredButton(',
    replacement: '  void target;\n}\n\nexport function siglusTrackHoveredButton(',
  },
  {
    id: 'display.object-hover-retain-highlight',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/objbutton',
    description: 'Leave a live stage button painted as hovered after losing the hit',
    target: "void state.objectButtonViews?.get(previous)?.paint?.('rest');",
    replacement: 'void previous;',
  },
  {
    id: 'display.editbox-create-does-not-focus',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'display/editbox',
    description: 'Leave focus on the stage when the script creates an edit box',
    target: '    input.focus({preventScroll: true});',
    replacement: '      void input;',
  },

  // --- format decoders ---
  {
    id: 'tonecurve.trust-record-length',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'formats/tonecurve',
    description: 'Reject a complete fixed-width record when its unused length word disagrees',
    target: '    if (offset + plainSize + mode * 4 > bytes.length)',
    replacement:
      '    if (view.getUint32(offset + 4, true) < plainSize + mode * 4 || offset + plainSize + mode * 4 > bytes.length)',
  },
  {
    id: 'tonecurve.header-count-unsigned',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'formats/tonecurve',
    description: 'Read the upper-bound check as an unsigned count',
    target: 'if (view.getInt32(4, true) > curveCount)',
    replacement: 'if (view.getUint32(4, true) > curveCount)',
  },
  {
    id: 'tonecurve.unknown-mode-rejects-file',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'formats/tonecurve',
    description: 'Fail the entire file on an unknown tone curve mode',
    target: 'if (mode > 1) continue;',
    replacement: "if (mode > 1) throw new Error('Unknown tone curve mode');",
  },
  {
    id: 'gan.positive-sequence-count',
    file: 'src/formats/siglus/gan.ts',
    area: 'formats/gan',
    description: 'Apply a byte-length check even for a negative sequence count',
    target: 'if (count > 0) checkRange(bytes.length, offset, count * 8);',
    replacement: 'checkRange(bytes.length, offset, count * 8);',
  },
  {
    id: 'gan.positive-frame-count',
    file: 'src/formats/siglus/gan.ts',
    area: 'formats/gan',
    description: 'Apply a byte-length check even for a negative frame count',
    target: 'if (frameCount > 0) checkRange(bytes.length, offset, frameCount * 4);',
    replacement: 'checkRange(bytes.length, offset, frameCount * 4);',
  },

  // --- player.ts ---
  {
    id: 'player.msgbk-default-capacity',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'Set the default backlog capacity to 1000 rows',
    target: "const count = configIntPrefix(config.get('MSGBK.HISTORY_CNT'), 256);",
    replacement: "const count = configIntPrefix(config.get('MSGBK.HISTORY_CNT'), 1000);",
  },
  {
    id: 'player.msgbk-bypass-capacity',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'Keep all inserted history rows after the ring fills',
    target: 'if (excess > 0) state.backlog.splice(0, excess);',
    replacement: 'if (excess < 0) state.backlog.splice(0, excess);',
  },
  {
    id: 'player.msgbk-next-reservation',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'Append visible empty history rows on every go_next_msg call',
    target:
      'if (last && last.text.some((fragment) => fragment.text.length > 0)) state.historyNext = true;',
    replacement: "appendSiglusHistory(state, {name: '', text: [], voices: []}, capacity);",
  },
  {
    id: 'player.msgbk-reservation-save',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/msgbk',
    description: 'Drop the reserved backlog row from the save checkpoint',
    target:
      'return {...base, ...siglusSaveHistorySlice(state), historyNext: state.historyNext || undefined};',
    replacement: 'return {...base, ...siglusSaveHistorySlice(state)};',
  },
  {
    id: 'player.savecount-ignore-max',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Accept out-of-range SAVE.CNT values instead of retaining the preset (validator 0x6a2d80)',
    target: 'return val >= min && val <= max ? val : preset;',
    replacement: 'return val >= min ? val : preset;',
  },
  {
    id: 'player.object-persisted-requires-save',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Ignore OBJECT.nnn.SAVE=0 when deciding save serialization (bytes +0x22420/+0x22421, loops 0x600cc9/0x600d39)',
    target: 'return !noUse.has(id) && !noSave.has(id);',
    replacement: 'return !noUse.has(id);',
  },
  {
    id: 'player.unified-slot-ignore-total-bound',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Skip the unified total bound so out-of-range slots alias the end-save map (getter 0x6b2360, 0x6b23bf)',
    target: '  const abs = absRaw | 0;\n  if (abs < 0 || abs >= total) return undefined;',
    replacement: '  const abs = absRaw | 0;\n  if (abs < 0) return undefined;',
  },
  {
    id: 'player.default-fan-mask-resolution',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/wipe',
    description: 'Use a low-resolution mask when the script omits the fan options',
    target: 'if (wipeType === 60) {',
    replacement: 'if (wipeType === 60 && options.length > 0) {',
  },
  {
    id: 'player.objbtngroup-retain-decision',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player/objbtngroup',
    description: 'Consume the latched decision when get_decided_no reads it',
    target: '      return {value: state.decisions.get(group) ?? -2, syncActive: false};',
    replacement:
      '      { const id = state.decisions.get(group) ?? -2; state.decisions.delete(group); return {value: id, syncActive: false}; }',
  },
  {
    id: 'player.objbtngroup-result-code',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player/objbtngroup',
    description: 'Store the button ID in place of the confirmation or cancellation code',
    target: 'state.lastGroupResults?.set(group, cancelled ? -1 : 1);',
    replacement: 'state.lastGroupResults?.set(group, id);',
  },
  {
    id: 'player.objbtngroup-reset-retained',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player/objbtngroup',
    description: 'Reset only active button groups and leak their latched results across allocation',
    target: 'if (group >= EXCALL_GROUP_OFFSET === excall) {',
    replacement: 'if (group >= EXCALL_GROUP_OFFSET === excall && state.activeGroups.has(group)) {',
  },
  {
    id: 'player.objbtngroup-end-retain-result',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player/objbtngroup',
    description: 'Clear the stored result when ending the group',
    target: '      if (command === 4) {\n        state.lastGroupResults?.delete(group);',
    replacement: '      state.lastGroupResults?.delete(group);\n      if (command === 4) {',
  },
  {
    id: 'player.frame-action-restore-clock',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/frame_action',
    description: 'Restart a restored frame action at time zero',
    target: 'started: restoreNow - elapsed, modalFront: false',
    replacement: 'started: restoreNow - elapsed * 0, modalFront: false',
  },
  {
    id: 'save.axis-infinite-loop-flag',
    file: 'src/engines/siglus/object-events.ts',
    area: 'player/save-equivalence',
    description:
      'Serialize infinite axis iterations as Infinity (JSON null) instead of the loop flag the native block copy at 0x5f67e0 preserves',
    target: '{from: ev.from, elapsed, loop: true as const, time: {...ev.time, iterations: undefined}}',
    replacement: '{from: ev.from, elapsed, time: {...ev.time}}',
  },
  {
    id: 'save.opacity-restored-clock',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/save-equivalence',
    description:
      'Restore anchored opacity without a running clock, losing the transparency event start copied at 0x5f6936',
    target: 'opacityStarted: anchored && saved.opacity ? now - saved.opacity.elapsed : undefined,',
    replacement: 'opacityStarted: undefined,',
  },
  {
    id: 'save.gan-restored-clock',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/save-equivalence',
    description: 'Restore anchored gan without resuming its elapsed clock at the restore instant',
    target: '{...saved.gan, started: anchored ? now : undefined}',
    replacement: '{...saved.gan}',
  },
  {
    id: 'save.world-int-event-endat',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence',
    description:
      'Give perpetual restored world intEvents a finite endAt; native 0x5d3d40 expires only mode 0',
    target: 'ev.mode === 0 ? started + Math.max(0, ev.duration + ev.delay) : Infinity,',
    replacement: 'started + Math.max(0, ev.duration + ev.delay),',
  },
  {
    id: 'player.dirty-guard-visible',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player',
    description: 'Remove no-op write guard on object.visible (causes spurious DOM dirtying)',
    target: 'if (value !== undefined && object.visible !== Boolean(value)) {',
    replacement: 'if (value !== undefined) {',
  },
  {
    id: 'player.counter-pause-retain',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player',
    description: 'Skip setting pausedAt on counter.pause (member 4)',
    target: 'if (counter) counter.pausedAt ??= now;',
    replacement: 'if (counter) { /* dropped pause */ }',
  },
  {
    id: 'player.counter-resume-offset',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player',
    description: 'Fail to clear pausedAt on counter.resume (member 5)',
    target: 'counter.start += now - counter.pausedAt;\n        delete counter.pausedAt;',
    replacement: 'counter.start += now - counter.pausedAt;',
  },
  {
    id: 'player.counter-check-active-paused',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player',
    description: 'Ignore pausedAt === undefined in counter.check_active (member 14)',
    target: 'return Number(Boolean(counter && counter.pausedAt === undefined));',
    replacement: 'return Number(Boolean(counter));',
  },
  {
    id: 'player.excall-release-frameactions-scope',
    file: 'src/engines/siglus/player.ts',
    area: 'player',
    description: 'Delete story frameActions too on EXCALL releaseSystemObjects',
    target: 'if (action.path[0] === 65) {\n          this.frameActions.delete(key);',
    replacement: 'if (action.path[0] !== -1) {\n          this.frameActions.delete(key);',
  },
  {
    id: 'player.excall-release-groups-scope',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player',
    description: 'Clear story button groups (< 100000) during EXCALL releaseSystemObjects',
    target: '    if (group >= EXCALL_GROUP_OFFSET) {\n      state.activeGroups.delete(group);',
    replacement: '    if (group >= 0) {\n      state.activeGroups.delete(group);',
  },
  {
    id: 'player.excall-joypad-fallback',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'player',
    description: 'Drop defaultMode fallback in EXCALL joypadModeActive',
    target: '? excallMode === 1 || (excallMode !== 0 && defaultMode !== 0)',
    replacement: '? excallMode === 1',
  },
  {
    id: 'player.object-hit-state-disabled',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'player',
    description: 'Ignore disabled flag in object.get_button_hit_state (123)',
    target:
      '  if (btn.group < 0 || object.disabled || !state.activeGroups?.has(btn.group)) return 0;',
    replacement: '  if (btn.group < 0 || !state.activeGroups?.has(btn.group)) return 0;',
  },

  // --- display.ts ---
  {
    id: 'display.wheel-sign',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display',
    description: 'Invert mouse.wheel delta sign (+Math.sign -> -Math.sign)',
    target: 'state.wheelDelta += Math.sign(event.deltaY);',
    replacement: 'state.wheelDelta -= Math.sign(event.deltaY);',
  },
  {
    id: 'display.hover-se-dedup',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display',
    description: 'Drop hover SE deduplication guard in enterButtonHover',
    target: 'if (state.hoveredControlKey === key) return;',
    replacement: 'if (false && state.hoveredControlKey === key) return;',
  },
  {
    id: 'display.leave-hover-inert-guard',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display',
    description: 'Drop detached/inert node guard in leaveButtonHover',
    target: "if (!element.isConnected || element.closest('[inert]')) return;",
    replacement: 'if (false && !element.isConnected) return;',
  },
  {
    id: 'display.button-hit-path-empty-bounds',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'display',
    description: 'Corrupt empty-bounds hit path in buttonHitPath',
    target: "if (right <= left || bottom <= top) return 'inset(100%)';",
    replacement: "if (right <= left || bottom <= top) return 'inset(0px)';",
  },
  {
    id: 'display.number-cache-cap',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'display',
    description: 'Disable LRU eviction cap (> 256) in numberGraphicCache',
    target: 'if (numberGraphicCacheOf(state).size > 256)',
    replacement: 'if (numberGraphicCacheOf(state).size > 1_000_000)',
  },
  {
    id: 'display.serialize-opacity-elapsed',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display',
    description: 'Always drop active opacity event in serializeDrawObject',
    target: '      object.opacity && opacityElapsed < object.opacity[1] + object.opacity[2]',
    replacement:
      '      false && object.opacity && opacityElapsed < object.opacity[1] + object.opacity[2]',
  },
  {
    id: 'display.serialize-offset-event-expiry',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display',
    description: 'Invert offsetEvent expiry check (>= -> <) in serializeDrawObject',
    target:
      '        !infinite &&\n        elapsed + 1e-6 >= Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)',
    replacement:
      '        !infinite &&\n        elapsed + 1e-6 < Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)',
  },

  // --- mwnd.ts ---
  {
    id: 'mwnd.vertical-mode-flag',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'Break vertical text mode detection (TATEYOKO_MODE === 1 -> === 2)',
    target: "const vertical = parseNativeInt(config.get('TATEYOKO_MODE'), 0) === 1;",
    replacement: "const vertical = parseNativeInt(config.get('TATEYOKO_MODE'), 0) === 2;",
  },
  {
    id: 'mwnd.name-align-right-sign',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'Add instead of subtract nameMsgX for NAME_WINDOW_ALIGN == 2',
    target:
      'nameAlign === 0 ? originX + nameMsgX : nameAlign === 2 ? originX - nameMsgX : originX;',
    replacement:
      'nameAlign === 0 ? originX + nameMsgX : nameAlign === 2 ? originX + nameMsgX : originX;',
  },

  // --- wipe.ts ---
  {
    id: 'wipe.softness-upper-clamp',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe',
    description: 'Return 0 instead of 1 when wipe softness option exceeds table length',
    target: 'if (option >= wipeSoftnessTable.length) return 1;',
    replacement: 'if (option >= wipeSoftnessTable.length) return 0;',
  },
  {
    id: 'wipe.g00-mask-reverse',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe',
    description: 'Drop reverse polarity inversion in g00MaskValues',
    target: 'values[i] = reverse ? 255 - lum : lum;',
    replacement: 'values[i] = lum;',
  },
  {
    id: 'wipe.pcm-event-2x-weight',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe',
    description: 'Weight non-previous PCM event entries 1x instead of native 2x',
    target: 'total += i === previousIndex ? p : p * 2;',
    replacement: 'total += p;',
  },

  // --- audio.ts ---
  {
    id: 'audio.dsound-volume-curve-scale',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio',
    description: 'Corrupt DirectSound log-dB scale factor (5000 -> 2000)',
    target: 'Math.min(0, Math.trunc((Math.log(normalized) / Math.fround(Math.LN10)) * 5000)),',
    replacement: 'Math.min(0, Math.trunc((Math.log(normalized) / Math.fround(Math.LN10)) * 2000)),',
  },

  // --- formats/siglus/* ---
  {
    id: 'g00.type1-palette-bounds',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Drop invalid palette index bounds check in G00 Type 1 decoder',
    target:
      "if (paletteOffset + 4 > this.data.length) throw new Error('Invalid G00 palette index');",
    replacement: "if (color >= paletteSize) throw new Error('Invalid G00 palette index');",
  },
  {
    id: 'g00.type2-negative-dedup-length',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Drop Math.abs on deduplicated negative Type 2 cut length',
    target: 'const length = Math.abs(view.getInt32(8 + index * 8, true));',
    replacement: 'const length = view.getInt32(8 + index * 8, true);',
  },
  {
    id: 'dbs.getnum-type-guard',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'Drop type === "V" guard in SiglusDbs.getNum',
    target: 'if (rIdx < 0 || cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x56) return 0;',
    replacement: 'if (rIdx < 0 || cIdx < 0) return 0;',
  },
  {
    id: 'dbs.checkcolumn-code',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'Swap int/string return codes (2 : 1 -> 1 : 2) in SiglusDbs.checkColumn',
    target: 'return col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;',
    replacement: 'return col.typeCode === 0x56 ? 2 : col.typeCode === 0x53 ? 1 : 0;',
  },
  {
    id: 'dbs.findstr-case-sensitivity',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'Always fold case in SiglusDbs.findStr (breaks find_str_real 105.-1.*.7)',
    target: 'const target = caseSensitive ? value : foldDbsAsciiLower(value);',
    replacement: 'const target = value.toLowerCase();',
  },
  {
    id: 'player.database-check-item-member',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/database',
    description: 'Reintroduce off-by-one member ID (3 -> 2) for database.check_item_no',
    target: 'if (path[3] === 3) return Number(db.hasRow(n(0)));',
    replacement: 'if (path[3] === 2) return Number(db.hasRow(n(0)));',
  },
  {
    id: 'player.cgtable-disable-gate',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'player/cgtable',
    description: 'Drop cgTableDisabled guard in recordCgSeen (breaks cgtable.set_disable 78.7)',
    target: 'if (state.cgTableDisabled || !name || !state.cgTable.size) return;',
    replacement: 'if (!name || !state.cgTable.size) return;',
  },
  {
    id: 'player.math-sqrt-negative-clamp',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/math',
    description: 'Take sqrt(abs(v)) instead of clamping negative inputs to 0 in math.sqrt (39.14)',
    target: 'return v <= 0 ? 0 : siglusTruncateInt32(Math.sqrt(v) * scale);',
    replacement: 'return siglusTruncateInt32(Math.sqrt(Math.abs(v)) * scale);',
  },
  {
    id: 'player.pcmevent-random-prob-slot',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/pcmevent',
    description:
      'Read probability from entry[3] instead of native entry[1] in pcmevent.start_random',
    target: 'const probability = entry.length >= 2 ? Number(entry[1] ?? 1) : 1;',
    replacement: 'const probability = entry.length >= 4 ? Number(entry[3] ?? 1) : 1;',
  },
  {
    id: 'vm.callstack-prune-propagate',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/callstack',
    description: 'Skip pruned-frame propagation after farcall return (breaks del_call_stack 138)',
    target:
      'if (this.prunedFrames.has(initial)) return value;\n              pushResult(value);\n              break;',
    replacement: 'pushResult(value);\n              break;',
  },
  {
    id: 'player.msgbk-clear-member',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'No-op msgbk.clear (145.6) backlog clear',
    target: '    // clear (0x555b20 case 6).\n    clearSiglusHistory(state);',
    replacement: '    // clear (0x555b20 case 6): mutated no-op',
  },
  {
    id: 'cgtable.v2-stride',
    file: 'src/formats/siglus/cgtable.ts',
    area: 'formats/cgtable',
    description: 'Use v1 stride (36) instead of v2 stride (60) for CGTABLE2',
    target: 'version = 2;\n    stride = 60;',
    replacement: 'version = 2;\n    stride = 36;',
  },
  {
    id: 'compression.lzss-backref-count',
    file: 'src/formats/siglus/compression.ts',
    area: 'formats/compression',
    description: 'Corrupt LZSS back-reference minimum match length (+ 2 -> + 3)',
    target: 'let count = (word & 15) + 2;',
    replacement: 'let count = (word & 15) + 3;',
  },
  {
    id: 'compression.xor-unaligned-prefix',
    file: 'src/formats/siglus/compression.ts',
    area: 'formats/compression',
    description: 'Skip unaligned prefix bytes in xorByteInPlace',
    target: 'for (; i < prefix; i++) bytes[i] = bytes[i]! ^ k;',
    replacement: 'i = prefix;',
  },
  {
    id: 'scene-pack.string-table-xor-key',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'formats/scene-pack',
    description: 'Corrupt Scene.pck UTF-16 string table XOR key mask',
    target: 'const key = (i * multiplier) & 0xffff;',
    replacement: 'const key = ((i + 1) * multiplier) & 0xffff;',
  },
  // --- Phase 5 Batch 4: dispatcher.object (0x5593a0) ---
  {
    id: 'player.object-create-string-disp',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description: 'Revert 1-arg create_string (39) visible default from false back to true',
    target:
      "      type: 3,\n      name: '',\n      frames: [],\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,",
    replacement:
      "      type: 3,\n      name: '',\n      frames: [],\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length === 1 || Boolean(n(1)),",
  },
  {
    id: 'player.object-color-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/object',
    description: 'Drop [0, 255] clamping on object color properties (28..34, 57..59)',
    target:
      '        // Native FUN_00558b00..FUN_00558ce0 clamp all 10 color fields to [0, 255].\n        const next = Math.min(255, Math.max(0, Number(value) | 0));',
    replacement: '        // Mutated: no clamp\n        const next = Number(value) | 0;',
  },
  {
    id: 'player.object-tr-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/object',
    description: 'Drop [0, 255] clamping on object transparency property (27)',
    target: ": field === 'transparency'\n          ? Math.min(255, Math.max(0, raw))",
    replacement: ": field === 'transparency'\n          ? raw",
  },
  {
    id: 'player.object-pixel-default-pat0',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'player/object',
    description: 'Use object.pattern instead of native pat=0 for 2-arg get_pixel_color (100..103)',
    target:
      '    // 1.1.141.3 0x55aa4b..0x55ab72: 2-arg overload always pushes pat=0 (NOT object.pattern).\n    const pattern = args.length >= 3 ? n(2) : 0;',
    replacement:
      '    // Mutated: use object.pattern\n    const pattern = args.length >= 3 ? n(2) : object.pattern;',
  },
  {
    id: 'player.object-init-param-world',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description: 'Reset world to 0 instead of native -1 in object.init_param (37)',
    target: '  object.layer = 0;\n  object.world = -1;',
    replacement: '  object.layer = 0;\n  object.world = 0;',
  },
  // --- Phase 5 Batch 5: dispatcher.syscom (0x569f60) ---
  {
    id: 'player.syscom-msg-speed-clamp',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description: 'Revert syscom.set_message_speed (46) upper clamp from native 100 back to 255',
    target: '  messageSpeed: 100,\n  autoCharacterWait: 500,\n  autoMinimumWait: 5000,',
    replacement: '  messageSpeed: 255,\n  autoCharacterWait: 500,\n  autoMinimumWait: 5000,',
  },
  {
    id: 'player.syscom-auto-min-wait-clamp',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'Revert syscom.set_auto_mode_min_wait (54) upper clamp from native 5000 back to 10000',
    target: '  autoCharacterWait: 500,\n  autoMinimumWait: 5000,\n  voiceDuckLevel: 255,',
    replacement: '  autoCharacterWait: 500,\n  autoMinimumWait: 10000,\n  voiceDuckLevel: 255,',
  },
  {
    id: 'player.syscom-koe-mode-clamp',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'Drop {0,1,2} clamp in syscom.set_koe_mode (148)',
    target: '    state.voiceMode = mode === 0 || mode === 1 || mode === 2 ? mode : 0;',
    replacement: '    state.voiceMode = mode;',
  },
  {
    id: 'player.syscom-quick-save-value-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'Read normal slot instead of quick slot in syscom.get_quick_save_value (184)',
    target: '    const targetSave = member === 183 ? slot : quick;',
    replacement: '    const targetSave = slot;',
  },
  // --- Phase 5 Batch 6+7: Gameexe defaults, effect clamps, pcmch/bgm, VM fixes ---
  {
    id: 'player.config-onoff-dot',
    file: 'src/engines/siglus/player.ts',
    area: 'player/config',
    description: 'Revert CONFIG.<NAME>.ONOFF dot normalization back to broken underscore lookup',
    target: "    const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');",
    replacement: "    const configKey = 'CONFIG.' + option;",
  },
  {
    id: 'player.syscom-extra-str-value',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'Drop CNT bounds check in syscom.get_system_extra_str_value (331)',
    target: "    if (idx < 0 || idx >= systemExtraValueCount(state)) return '';",
    replacement: "    if (idx < 0 || idx > systemExtraValueCount(state)) return '';",
  },
  {
    id: 'player.syscom-mouse-cursor-hide-time',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'Ignore CONFIG.MOUSE_CURSOR_HIDE_TIME default in syscom 319',
    target: "configIntPrefix(state.game.config.get('CONFIG.MOUSE_CURSOR_HIDE_TIME'), 5000)",
    replacement: '0',
  },
  {
    id: 'player.syscom-read-skip-menu-gate',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'READ_SKIP menu setters (202/204) must re-gate readSkipEnabled via leaf 0x66b750 (0x56a1f3)',
    target:
      "      if (menu === 'READ_SKIP' && !readSkipAvailableOf(state)) state.readSkipEnabled = false;",
    replacement: '      void 0;',
  },
  {
    id: 'player.syscom-extra-int-count',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'syscom 330 must bound idx by SYSTEM.EXTRA_INT_VALUE.CNT (cfg+0x194, 0x56d9b9)',
    target: '    if (idx < 0 || idx >= systemExtraValueCount(state)) return 0;',
    replacement: '    if (idx < 0 || idx > systemExtraValueCount(state)) return 0;',
  },
  {
    id: 'player.effect-color-clamp',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Drop [0, 255] clamping on effect properties 3..13 (0x54e240)',
    target: '  if (prop >= 3 && prop <= 13) return Math.min(255, Math.max(0, raw));',
    replacement: '  if (prop >= 3 && prop <= 13) return raw;',
  },
  {
    id: 'player.pcmch-stop-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description: 'Revert pcmch.stop() 0-arg default fade from 100ms back to 0ms',
    target: 'state.audio.stop(key, positionalCount >= 1 ? Math.max(0, n(0)) : 100);',
    replacement: 'state.audio.stop(key, Math.max(0, n(0)));',
  },
  {
    id: 'vm.include-pruned-return',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/call-stack',
    description: 'Drop prunedFrames check after user-defined include command returns',
    target:
      '              } finally {\n                frame.pendingRetForm = undefined;\n              }\n              if (this.prunedFrames.has(initial)) return value;\n              pushResult(value);\n            } else throw',
    replacement:
      '              } finally {\n                frame.pendingRetForm = undefined;\n              }\n              pushResult(value);\n            } else throw',
  },
  {
    id: 'vm.str-search-last-empty',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string',
    description:
      'Return -1 instead of native receiver.length for str.search_last("") (0x55e792..0x55e7df)',
    target: '        return foldAscii(receiver).lastIndexOf(needle);',
    replacement:
      '        return needle.length === 0 ? -1 : foldAscii(receiver).lastIndexOf(needle);',
  },
  // --- Final Audit: math.angle (39.22) & intlist bit16/bit8 mapping (0x55d587..0x55d629) ---
  {
    id: 'math.angle-quadrant-wrap',
    file: 'src/engines/siglus/math.ts',
    area: 'math',
    description:
      'Drop +3600 modulo wrap in siglusAngle (39.22, 0x55f2c0) so Q3/Q4 angles go negative',
    target: '  return ((rounded + 3600) % 3600) | 0;',
    replacement: '  return rounded | 0;',
  },
  {
    id: 'player.intlist-bit16-vs-bit8',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/intlist',
    description: 'Swap native 6=bit16 and 7=bit8 widths in INTLIST_BIT_WIDTH (0x55d5ed/0x55d60f)',
    target:
      'const INTLIST_BIT_WIDTH: Readonly<Record<number, number>> = {3: 1, 4: 2, 5: 4, 6: 16, 7: 8};',
    replacement:
      'const INTLIST_BIT_WIDTH: Readonly<Record<number, number>> = {3: 1, 4: 2, 5: 4, 6: 8, 7: 16};',
  },
  {
    id: 'player.z-bit16-alias',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/intlist',
    description:
      'Restrict system (31) bit-view aliasing back to 1-bit (list===3) only, breaking Z.bit16 (31.6.-1.*)',
    target:
      '  if (\n    page === 31 &&\n    list !== undefined &&\n    INTLIST_BIT_WIDTH[list] &&\n    array === -1 &&\n    path[3] !== undefined\n  ) {',
    replacement:
      '  if (\n    page === 31 &&\n    list === 3 &&\n    array === -1 &&\n    path[3] !== undefined\n  ) {',
  },
  {
    id: 'display.key-edge-frame-sync',
    file: 'src/engines/siglus/input-state.ts',
    area: 'minigame-input',
    description:
      'virtualKeyState(vk, 1) must read vkSampledPressed non-destructively rather than deleting on read (disc-026, 0x553230)',
    target: `    case 1: // on_down ([edx+0x04] == 1)
      return Number(bank.vkSampledPressed.has(vk));`,
    replacement: `    case 1: {
      const v = bank.vkSampledPressed.has(vk);
      bank.vkSampledPressed.delete(vk);
      return Number(v);
    }`,
  },
  {
    id: 'display.clear-input-clears-keys',
    file: 'src/engines/siglus/display-input.ts',
    area: 'minigame-input',
    description:
      'input.clear() (0x6c0e20) must clear keyboard edges via clearKeyInput() as well as mouse edges (disc-026)',
    target: `  const key = methodOf(state, 'clearKeyInput');
  if (key) key.call(state, reset);
  else siglusClearKeyInput(state, reset);`,
    replacement: `  const key = methodOf(state, 'clearKeyInput');
  if (reset && key) key.call(state, reset);
  else if (reset) siglusClearKeyInput(state, reset);`,
  },
  {
    id: 'display.consumed-pointer-per-pointer',
    file: 'src/engines/siglus/display-input.ts',
    area: 'dom-input',
    description:
      'A consumed trailing click belongs to one pointerId; clearing all consumption loses the other in-flight press (DOM parity hazard 5)',
    target: '    pointers.delete(pointerId);',
    replacement: '    pointers.clear();',
  },
  {
    id: 'display.held-release-left-only',
    file: 'src/engines/siglus/display-input.ts',
    area: 'dom-input',
    description:
      'heldButton is armed only by a left-button pointerdown; a right release sharing the mouse pointerId must not decide it (DOM parity hazard 1)',
    target: `        // heldButton is only ever armed by a left-button content pointerdown.
        if (event.button !== 0) return;`,
    replacement: `        // heldButton is only ever armed by a left-button content pointerdown.
        if (false) return;`,
  },
  {
    id: 'display.track-pointer-rebuild-hit',
    file: 'src/engines/siglus/display-input.ts',
    area: 'dom-input',
    description:
      'After a layer rebuild the release targets the common ancestor; skipping the pointerup re-hit-test loses the replacement hover (DOM parity hazard 1)',
    target: `(event.type === 'pointerup' && !target?.closest?.('[data-siglus-button]'))`,
    replacement: 'false',
  },
  {
    id: 'display.cancel-tracked-pointer-only',
    file: 'src/engines/siglus/display-input.ts',
    area: 'dom-input',
    description:
      'Only a pointercancel for a tracked pointer resets held mouse input; an unrelated touch cancel must not drop the mouse press (DOM parity hazard 3)',
    target: `          if (
            !wasLeftPointer &&
            state.buttonPointers.get(2) !== event.pointerId &&
            state.heldButton?.pointerId !== event.pointerId
          )
            return;`,
    replacement: '          if (false) return;',
  },
  {
    id: 'weather.particle-canvas-pointer-events',
    file: 'src/engines/siglus/weather.ts',
    area: 'dom-input',
    description:
      'Particle canvases must explicitly opt out of hit testing so snow overlays never intercept title/menu buttons (DOM parity hazard 4)',
    target: `            canvas.style.pointerEvents = 'none';`,
    replacement: `            canvas.style.pointerEvents = 'auto';`,
  },
  {
    id: 'weather.particle-node-pointer-events',
    file: 'src/engines/siglus/weather.ts',
    area: 'dom-input',
    description:
      'Particle nodes must explicitly opt out of hit testing so weather overlays never intercept title/menu buttons (DOM parity hazard 4)',
    target: `    node.style.cssText =
      'position:absolute;left:0px;top:0px;transform-origin:0 0;pointer-events:none';`,
    replacement: `    node.style.cssText = 'position:absolute;left:0px;top:0px;transform-origin:0 0';`,
  },
  {
    id: 'player.objbtngroup-start-resets-cancel',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'minigame-objbtngroup',
    description:
      'objbtngroup.start (case 2, 0x5668e0 -> 0x5d1900) must clear prior start_cancel flag and stale decision (disc-027)',
    target: `      } else {
        state.cancelGroups.delete(group);
        state.groupCancelSe?.delete(group);
      }
      state.decisions.delete(group);`,
    replacement: `      } else {
        state.groupCancelSe?.delete(group);
      }`,
  },
  {
    id: 'display.missing-g00-nonfatal',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'minigame-assets',
    description:
      'objectGraphic must return undefined (not throw) for missing G00 matching native 0x636220 (disc-029)',
    target: '    if (error instanceof MissingSiglusImageError) return undefined;',
    replacement: '    if (error instanceof MissingSiglusImageError) throw error;',
  },
  {
    id: 'player.object-162-163-flags',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'minigame-object',
    description:
      'object.162/163 (0x55c61f) must clear renderFlags on 163 and set bit 0 from named arg 0 (disc-030)',
    target: '    let flags = command === 163 ? 0 : (object.renderFlags ?? 0);',
    replacement: '    let flags = object.renderFlags ?? 0;',
  },
  {
    id: 'player.rep-eve-turn-alternate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'minigame-object',
    description:
      'x_rep_eve/y_rep_eve turn (op 2/9) must use alternate direction (disc-031, 0x55db90)',
    target: "const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';",
    replacement: "const direction = 'normal';",
  },
  {
    id: 'player.effect-layer-defaults',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description:
      'effect begin_layer (33) / end_layer (34) must default to INT32_MIN / INT32_MAX (disc-032, 0x609350)',
    target: '  if (prop === 33) return -2147483648;\n  if (prop === 34) return 2147483647;',
    replacement: '  if (prop === 33) return 0;\n  if (prop === 34) return 0;',
  },
  {
    id: 'player.effect-wipe-promote',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description:
      'stage wipe must promote back effects (37.*) to front (38.*) honoring wipe_copy/wipe_erase (disc-032, 0x616060)',
    target: '    if (frontWipeCopy === 0 || backWipeErase === 1) {',
    replacement: '    if (false && (frontWipeCopy === 0 || backWipeErase === 1)) {',
  },
  {
    id: 'player.quake-compass-bounds',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/screen',
    description:
      'quake dir_idx outside [0..7] must yield [0, 0] rather than wrapping (disc-033, 0x60a3a0)',
    target: "          dirIdx >= 0 && dirIdx <= 7 ? directions[dirIdx]! : [0, 0];",
    replacement: "          directions[dirIdx & 7]!;",
  },
  {
    id: 'display.quake-zoom-formula',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'display/screen',
    description: 'zoom quake peak must use 0x3e800/(256-power) (disc-033, 0x60a3a0)',
    target: '  const peak = Math.trunc(0x3e800 / (256 - clampedPower));',
    replacement: '  const peak = 1000 + clampedPower;',
  },
  {
    id: 'player.koe-stop-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/global',
    description:
      'global.koe_stop (68) 0-arg overload must default fade to 100ms (disc-034, 0x54fc20)',
    target: "    state.audio.stop('voice', args.length ? Math.max(0, n(0)) : 100);",
    replacement: "    state.audio.stop('voice', 0);",
  },
  {
    id: 'player.wipe-default-500ms',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/global',
    description: 'global.wipe (7/23) omitted duration must default to 500ms (disc-034, 0x56e0d0)',
    target: "        const duration = wipeType === 1 ? 0 : Number(parameter(1) ?? 500);",
    replacement: "        const duration = wipeType === 1 ? 0 : Number(parameter(1) ?? 0);",
  },
  {
    id: 'player.local-extra-switch-default',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'syscom 301 must read 3rd field default_onoff from SYSCOMMENU.LOCAL_EXTRA_SWITCH.%03d (disc-035, 0x699d00)',
    target: '      return state.localExtraSwitches.get(idx) ?? cfgField(2);',
    replacement: '      return state.localExtraSwitches.get(idx) ?? 0;',
  },
  {
    id: 'player.wipe-order-range-preserve',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'player/wipe',
    description:
      'wipe must stage only in-range or back-active front objects and install the back slot honoring front wipe_copy, back type/children, and back wipe_erase (disc-036, 0x616060 gates at 0x61610a/0x61613c/0x616145/0x616165/0x616167)',
    target:
      'const install = staged && (!object.wipeCopy || backTyped || backChildren || backErase);',
    replacement: 'const install = staged && (!object.wipeCopy || backTyped || backErase);',
  },
  {
    id: 'player.mask-wipe-named-time',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/wipe',
    description:
      'mask_wipe (50/51) must honor named arg 1 (time) over positional default (disc-036, 0x56e0d0)',
    target: "        const rawTime = Number(named(1) ?? (positional >= 3 ? args[2] : 500));",
    replacement: "        const rawTime = Number(positional >= 3 ? args[2] : 500);",
  },
  {
    id: 'player.effect-event-loop-turn',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description:
      'stage.effect loop/turn (op 1/2/8/9) must set mode 1/2 rather than one-shot mode 0 (disc-037, 0x5d3d40)',
    target: '      slot.events.set(channel, {\n        mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      slot.events.set(channel, {\n        mode: 0,',
  },
  {
    id: 'player.effect-begin-layer',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Ignore the lower layer at the first draw order (0x61fe78)',
    target: '    startLayer: props.get(33) ?? siglusEffectPropertyDefault(33),',
    replacement: '    startLayer: siglusEffectPropertyDefault(33),',
  },
  {
    id: 'player.effect-end-layer',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Ignore the upper layer at the last draw order (0x61fe9e)',
    target: '    endLayer: props.get(34) ?? siglusEffectPropertyDefault(34),',
    replacement: '    endLayer: siglusEffectPropertyDefault(34),',
  },
  {
    id: 'player.effect-order-affect-all',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description:
      'stage.effect (38.4.*) with endOrder < mwndOrder must stay stage-scoped (affectAll=false) (disc-037)',
    target: "      if (key.startsWith('70.') || effectRange(props)(...coords)) affectAll = true;",
    replacement: '      affectAll = true;',
  },
  {
    id: 'player.quake-start-all-order',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/screen',
    description:
      'screen.quake start_all (ops 4..7) and endOrder >= mwndOrder must set shakeAll=true (disc-038, 0x54ea00)',
    target: "      const shakeAll = endOrder >= mwndOrder || beginOrder < 0;",
    replacement: "      const shakeAll = false;",
  },
  {
    id: 'display.composite-revsub-clamp',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display/blend',
    description:
      'compositeReverseSubtract (blend mode 2) must subtract src*sa/255 and clamp at 0 (disc-039)',
    target:
      '      dstData[di] = Math.max(0, dstData[di]! - Math.trunc((srcData[si]! * sa) / 255));',
    replacement:
      '      dstData[di] = Math.min(255, dstData[di]! + Math.trunc((srcData[si]! * sa) / 255));',
  },
  {
    id: 'audio.volume-fade-remaining',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/fade',
    description:
      'setChannelLevel(fade > 0) must record volumeFadeEnds so wait_fade waits for volume ramps (disc-040, 0x612990)',
    target: '    if (fadeSec > 0) this.volumeFadeEnds?.set(channel, time + fadeSec);',
    replacement: '    if (false && fadeSec > 0) this.volumeFadeEnds?.set(channel, time + fadeSec);',
  },
  {
    id: 'player.pcmch-play-named-wait',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'pcmch.play (44.-1.*.0) must honor named(1) wait_flag (disc-040, 0x5644d0/0x60f820)',
    target: '      const waitFlag = !isReady && Boolean(namedNumber(1));',
    replacement: '      const waitFlag = false;',
  },
  {
    id: 'player.mask-eve-wait-mode0',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/mask',
    description:
      'mask.x_eve/y_eve wait (op 4/10) must only delay on one-shot mode===0 events (disc-041/069)',
    target: "      const ev = state.maskEvents.get(evKey);\n      if (ev && ev.mode === 0) {",
    replacement: "      const ev = state.maskEvents.get(evKey);\n      if (ev) {",
  },
  {
    id: 'player.mask-eve-loop-mode',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/mask',
    description:
      'mask.x_eve/y_eve loop/turn (op 1/2/8/9) must record mode 1/2 rather than mode 0 (disc-041)',
    target:
      "        const ev: ObjectIntEvent = {\n          mode: op === 1 || op === 8 ? 1 : 2,",
    replacement: "        const ev: ObjectIntEvent = {\n          mode: 0,",
  },
  {
    id: 'player.object-click-disable-dirty',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/object',
    description:
      'object.click_disable (prop 139) must mark objects dirty when toggled (disc-042, 0x5594ef)',
    target:
      '      if (Boolean(object.clickDisable) !== next) {\n        object.clickDisable = next;\n        markObjectsDirtyOf(state, path);\n      }',
    replacement:
      '      if (Boolean(object.clickDisable) !== next) {\n        object.clickDisable = next;\n      }',
  },
  {
    id: 'player.exkoe-named-play-speed',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'global.exkoe_play (87..89) must apply voiceSpeedRate/100 when named(4) is set (disc-043, 0x550a80)',
    target: 'const playbackRate = Boolean(namedNumber(4)) ? state.voiceSpeedRate / 100 : 1;',
    replacement: '          const playbackRate = 1;',
  },
  {
    id: 'player.capture-to-file-dimensions',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/capture',
    description:
      'global.capture_to_file (144) must honor named(3)=width and named(4)=height (disc-044, 0x54fc20)',
    target:
      "        const width = Math.max(0, namedNum(3, 0));\n        const height = Math.max(0, namedNum(4, 0));",
    replacement: "        const width = 0;\n        const height = 0;",
  },
  {
    id: 'player.wipe-start-time-phase',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'player/wipe',
    description: 'Restart a wipe at phase zero after subtracting its authored start_time',
    target: 'run = siglusWipe(state, duration, spec, speedMode, range, startTime);',
    replacement: 'run = siglusWipe(state, duration - startTime, spec, speedMode, range, 0);',
  },
  {
    id: 'wipe.ease-after-quantization',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe',
    description: 'Quantize time before applying quadratic wipe acceleration',
    target: 'if (speedMode === 1) return truncate((time * time * 65536) / duration / duration);',
    replacement:
      'if (speedMode === 1) return truncate(Math.trunc(time * 65536 / duration) ** 2 / 65536);',
  },
  {
    id: 'player.wipe-key-wait-mode-override',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'player/wipe',
    description:
      'wipe/wait_wipe key_wait_mode=0 must disable wipe skip even when SKIP_WIPE_ANIME_ONOFF is on (disc-045, 0x6b3800)',
    target:
      '  if (state.wipeKeyWaitMode === 0) return false;\n  if (state.wipeKeyWaitMode === 1) return true;',
    replacement:
      '  if (state.wipeKeyWaitMode === 0) return true;\n  if (state.wipeKeyWaitMode === 1) return true;',
  },
  {
    id: 'player.msgbk-scene-lookup-guard',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'msgbk named(0)=scene must reject unknown scene names (disc-046, 0x555860)',
    target: '    return sceneNames.some((name) => name.toLowerCase() === lower);',
    replacement: '    return true;',
  },
  {
    id: 'display.ordered-objects-child-sort-type',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display/object',
    description: 'orderedObjects must honor childSortType === 1 descending z order (disc-047)',
    target: '        (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||',
    replacement: '        (childSortType === 1 ? (first.z ?? 0) - (second.z ?? 0) : 0) ||',
  },
  {
    id: 'selbtn.named-arg-4-sync-type',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'global.selbtn must map named(4) to syncType per native 0x54fc20 case 0x4c (disc-048)',
    target: "    else if (id === 4 && typeof value === 'number') syncType = value | 0;",
    replacement: "    else if (id === 4 && typeof value === 'number') syncType = 0;",
  },
  {
    id: 'selbtn.template-line-width',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description: 'readSelbtnTemplate must parse SELBTN.nnn.LINE_WIDTH (disc-048, 0x69d250)',
    target: "  const lineWidth = intOpt('LINE_WIDTH', 100);",
    replacement: '  const lineWidth = 0;',
  },
  {
    id: 'player.syscom-local-extra-mode-check',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'syscom.check_local_extra_mode_enable (64) must require both exist && enable (disc-049, 0x66cc50)',
    target:
      '    const exist = state.localExtraModeExist.get(idx) ?? cfgField(0);\n    const enable = state.localExtraModeEnable.get(idx) ?? cfgField(1);\n    return Number(Boolean(exist && enable));',
    replacement:
      '    const exist = state.localExtraModeExist.get(idx) ?? cfgField(0);\n    const enable = state.localExtraModeEnable.get(idx) ?? cfgField(1);\n    return Number(Boolean(exist || enable));',
  },
  {
    id: 'mwnd.name-color-cascade',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description:
      'parseMwndColors must apply NAME_MOJI_COLOR before MWND.MOJI_COLOR fallback (disc-050, 0x5ef2b0)',
    target: "    nameMojiColor: readName('NAME_MOJI_COLOR', 'MOJI_COLOR'),",
    replacement: '    nameMojiColor: mojiColor,',
  },
  {
    id: 'mwnd.nameplate-window-align',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'mwnd',
    description: 'Place the speaker frame at the window anchor without center or right alignment',
    target: 'let left = computeAlignedNameLeft(x, layout.nameAlign, width);',
    replacement: 'let left = x;',
  },
  {
    id: 'mwnd.name-palette-global-fallback',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'Use per-window dialogue colors for a missing name palette index',
    target: "return v >= 0 ? v : readInt('MWND.' + suffix);",
    replacement: 'return v >= 0 ? v : read(suffix);',
  },
  {
    id: 'mwnd.dom-name-outline-color',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'mwnd',
    description: 'Draw a DOM speaker name with a black outline instead of its palette entry',
    target: 'const outline = name ? state.messageColors.nameFuchi : state.messageColors.fuchi;',
    replacement: "const outline = name ? '#000' : state.messageColors.fuchi;",
  },
  {
    id: 'player.novel-mode-preserve-text',
    file: 'src/engines/siglus/player.ts',
    area: 'player/mwnd',
    description: 'beginMessage must skip clearText when MWND.nnn.NOVEL_MODE=1 (disc-051, 0x6a1f20)',
    target:
      '    if (!parseMwndLayout(this.game.config, this.display.messageWindow).novelMode) {\n      this.display.clearText();\n    }',
    replacement: '    this.display.clearText();',
  },
  {
    id: 'mwnd.waku-page-icon-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'parseWakuConfig must parse WAKU.nnn.PAGE_ICON_NO (disc-052, 0x6a1210)',
    target: "  const pageIconNo = parseNativeInt(config.get(prefix + 'PAGE_ICON_NO'), -1);",
    replacement: '  const pageIconNo = -1;',
  },
  {
    id: 'player.koe-mode-text-only-suppress',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'global.koe (18) must suppress voice playback when voiceMode === 1 (disc-053, 0x62f190)',
    target:
      'if (state.voiceMode === 1 || (state.skipping && !(op === 9 && namedFlag(1)))) return 0;',
    replacement: 'if (state.skipping && !(op === 9 && namedFlag(1))) return 0;',
  },
  {
    id: 'player.release-system-front-objects',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall',
    description: 'releaseSystemObjects must clear systemFrontObjects on EXCALL exit (disc-055)',
    target:
      '      this.systemBackObjects = undefined;\n      this.systemFrontObjects = undefined;\n      this.systemFrontObjectsDirty = false;',
    replacement:
      '      this.systemBackObjects = undefined;\n      this.systemFrontObjectsDirty = false;',
  },
  // --- Batch 2 (disc-056..063): VM string/intlist, intEvent base preservation, object init_param/string_param, objbtngroup, bgm/pcmch, script flags ---
  {
    id: 'vm.str-upper-ascii-only',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string',
    description: 'str.upper must fold ASCII a-z only, not fullwidth/Unicode (disc-056, 0x6bba90)',
    target:
      '        return receiver.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32));',
    replacement: '        return receiver.toUpperCase();',
  },
  {
    id: 'vm.str-get-code-oob',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string',
    description: 'str.get_code must return -1 (not 0) when out of bounds (disc-056, 0x55e7f1)',
    target:
      '        return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : -1;',
    replacement:
      '        return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : 0;',
  },
  {
    id: 'vm.str-tonum-no-space-skip',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string',
    description:
      'str.tonum must not skip leading whitespace and must wrap signed 32-bit (disc-056, 0x6bd940)',
    target: '        if (first < 0 || first > 9) return 0;',
    replacement: '        if (first < 0 || first > 9) return Number.parseInt(receiver, 10) || 0;',
  },
  {
    id: 'vm.str-mid-len-negative-start',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string',
    description:
      'str.mid_len must use raw signed start for limit = rawStart + len (disc-056, 0x55e150)',
    target: '        const limit = (rawStart + (Number(args[1] ?? 0) | 0)) | 0;',
    replacement: '        const limit = (Math.max(0, rawStart) + (Number(args[1] ?? 0) | 0)) | 0;',
  },
  {
    id: 'vm.intlist-curcall-bit-view',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/intlist',
    description: 'isIntListReceiver must allow cur_call.L [83, 0] bit views (disc-057, 0x55d3d0)',
    target:
      '    if (receiver.length === 2 && receiver[0] === localRoot && receiver[1] === 0) return true;',
    replacement:
      '    if (receiver.length === 2 && receiver[0] === localRoot && receiver[1] === 0) return false;',
  },
  {
    id: 'display.intevent-unknown-easing',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display/intevent',
    description:
      'evalObjectIntEvent must return undefined on unknown easing != 0,1,2 (disc-058, 0x5d3d40)',
    target:
      '  if (ev.easing === 2) {\n    const rem = (t - ev.duration) | 0;\n    return siglusTruncateInt32(ev.target - (delta * rem * rem) / ev.duration / ev.duration);\n  }\n  return undefined;',
    replacement:
      '  if (ev.easing === 2) {\n    const rem = (t - ev.duration) | 0;\n    return siglusTruncateInt32(ev.target - (delta * rem * rem) / ev.duration / ev.duration);\n  }\n  return ev.target;',
  },
  {
    id: 'player.intevent-loop-preserves-base',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'player/intevent',
    description:
      'intEvent.loop/turn (op 1/2) must not overwrite base_value with target (disc-058, 0x5d2100/0x5d2140)',
    target: "    const easing = n(4) | 0;\n    const now = objectEventNowOf(state, excall);\n    events.set(key, {",
    replacement: "    const easing = n(4) | 0;\n    const now = objectEventNowOf(state, excall);\n    setVal(target);\n    events.set(key, {",
  },
  {
    id: 'player.intevent-end-preserves-base',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'player/intevent',
    description:
      'intEvent.end (op 3) must not overwrite base_value with ev.target (disc-058, 0x55db90)',
    target:
      '    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    events.delete(key);',
    replacement:
      '    const evEnd = events.get(key);\n    if (evEnd) setVal(evEnd.target);\n    events.delete(key);',
  },
  {
    id: 'player.intevent-wait-keeps-loop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'player/intevent',
    description:
      'intEvent.wait (op 4) must only delete mode===0 events, preserving active loop/turn (disc-058)',
    target: "    if (ev && ev.mode === 0) {\n      // Unanchored back-stage events run on the frozen stage clock (the\n      // same conversion check op 5 below applies): remaining is the full\n      // duration+delay, not wall-clock time since the set. Native wait\n      // leaf 0x67dd50 evaluates against that stage clock.\n      const rem =\n        !ev.anchored && backStage\n          ? ev.duration + ev.delay\n          : Math.ceil(ev.endAt - objectEventNowOf(state, excall));\n      let skipped = 0;\n      if (rem > 0) {\n        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);\n      }\n      events.delete(key);\n      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;\n    }\n    return 0;",
    replacement: "    if (ev && ev.mode === 0 && !state.skipping) {\n      const rem =\n        !ev.anchored && backStage\n          ? ev.duration + ev.delay\n          : Math.ceil(ev.endAt - objectEventNowOf(state, excall));\n      let skipped = 0;\n      if (rem > 0) {\n        skipped = await state.delay(rem, op === 10);\n      }\n      events.delete(key);\n      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;\n    }\n    events.delete(key);\n    clearDomAnim();\n    return 0;",
  },
  {
    id: 'player.object-init-param-clears-flags-gan',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description:
      'object.init_param (37) must clear flags, gan, and frameActions (disc-059, 0x5f5730)',
    target: '  object.flags?.fill(0);\n  object.gan = undefined;',
    replacement: '  object.gan = object.gan;',
  },
  {
    id: 'player.objbtngroup-get-result',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'player/objbtngroup',
    description: 'Discard the saved object button result on read',
    target: '      return {value: state.lastGroupResults?.get(group) ?? 0, syncActive: false};',
    replacement: '      return {value: 0, syncActive: false};',
  },
  {
    id: 'player.object-set-string-param-arg-order',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'player/object',
    description:
      'object.set_string_param (104) arg6=shadowMode and arg7=outlineColor (disc-061, 0x55bbad)',
    target:
      '  object.text.shadowMode = longForm ? n(6) | 0 : -1;\n  object.text.outlineColor = args.length >= 8 ? n(7) | 0 : defaults.fuchiColor;',
    replacement:
      '  object.text.outlineColor = args.length >= 7 ? n(6) | 0 : defaults.fuchiColor;\n  object.text.shadowMode = args.length >= 8 ? n(7) | 0 : -1;',
  },
  {
    id: 'player.object-button-hit-action-bounds',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'player/object',
    description:
      'object button hit query (123) must bounds-check action_no before hover (0x55c529 js at 0x55c531, count jle at 0x55c548)',
    target:
      '  const actionNo = btn.actionNo;\n  if (actionNo !== undefined && (actionNo < 0 || actionNo >= buttonActionCountOf(state))) return 0;\n  if (btn.group < 0 || object.disabled || !state.activeGroups?.has(btn.group)) return 0;',
    replacement:
      '  if (btn.group < 0 || object.disabled || !state.activeGroups?.has(btn.group)) return 0;',
  },
  {
    id: 'player.object-weather-type-gate',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'player/object',
    description:
      'object weather params (130/131) must no-op unless type is 4 (0x55bf0b/0x55c16b cmp +0x1ac,4)',
    target: '  if (object.type !== 4) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'player.object-gan-start-sequence-int32',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'player/object',
    description:
      'object.start_gan (0x1000001) must store the sequence as int32 (0x6923b6 dword store +0x28)',
    target: '    sequence: argNumber(args, 0) | 0,',
    replacement: '    sequence: argNumber(args, 0),',
  },
  {
    id: 'player.bgm-play-wait-forces-nonloop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description: 'bgm.play with wait_flag=1 must force loop=false (disc-062, 0x563ce0)',
    target:
      'const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));',
    replacement: 'const loop = Boolean(named(1) ?? (member === 0 || member === 16));',
  },
  {
    id: 'player.script-75-flag-only',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/script',
    description:
      'script.75 must read skipUnreadOverride only, not config playback.skipUnread (disc-063, 0x56334b)',
    target: 'return Number(Boolean(state.skipUnreadOverride));',
    replacement:
      'return Number(Boolean(state.skipUnreadOverride || (state as unknown as {playback?: {skipUnread?: boolean}}).playback?.skipUnread));',
  },
  // --- Batch 3 (disc-064..070): stage.mwnd parity, koe_dont_stop, bgm idempotency, pcmevent named args, counter.set, mask wait ---
  {
    id: 'player.mwnd-moji-cnt-xy-order',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd case 76 reads cnt_y and case 77 reads cnt_x (disc-064, 0x55530f/0x5552ff)',
    target:
      '      if (op === 76) return ov?.mojiCnt ? ov.mojiCnt[1] : layout.rows;\n      if (op === 77) return ov?.mojiCnt ? ov.mojiCnt[0] : layout.columns;',
    replacement:
      '      if (op === 76) return ov?.mojiCnt ? ov.mojiCnt[0] : layout.columns;\n      if (op === 77) return ov?.mojiCnt ? ov.mojiCnt[1] : layout.rows;',
  },
  {
    id: 'player.mwnd-check-open-65',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd.check_open (65) must report display.isMessageOpen() (disc-064, 0x5540bc)',
    target: '      return idx === display?.messageWindow ? Number(display?.isMessageOpen()) : 0;',
    replacement: '      return 0;',
  },
  {
    id: 'player.mwnd-anime-getter-override',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd anime getters (38/46/47/48) must return active override over config default (disc-064, 0x5553e7)',
    target:
      '      return op === 38 || op === 48 ? (ov?.type ?? base.type) : (ov?.time ?? base.time);',
    replacement: '      return op === 38 || op === 48 ? base.type : base.time;',
  },
  {
    id: 'mwnd.end-close-closed-preserves-faces',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd end_close (14) must exit before clearing faces when already closed (0x5540df/0x5540e6)',
    target: '      if (op === 14 && !display?.isMessageOpen()) return 0;',
    replacement: '      if (false && op === 14 && !display?.isMessageOpen()) return 0;',
  },
  {
    id: 'mwnd.color-queued',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd color (8) must queue behind a pending reveal like size (0x554d43 layer store)',
    target: '      queueMessageActionOf(state, () => display?.setMessageTextColor(color, idx));',
    replacement: '      display?.setMessageTextColor(color, idx);',
  },
  {
    id: 'world.alloc-returns-old-count',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/world',
    description:
      'stage.world_list alloc (member 8 elem 1) must push the old count (0x566771..0x566782)',
    target: '        worlds.push(world);\n        return index;',
    replacement: '        worlds.push(world);\n        return index + 1;',
  },
  {
    id: 'player.koe-dont-stop-script-flags',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/audio',
    description:
      'shouldStopVoiceOnClear must check scriptKoeDontStopOn (+0x379) and scriptKoeDontStopOff (+0x37a) (disc-065, 0x55424e)',
    target:
      "    !state.scriptKoeDontStopOn &&\n    (state.scriptKoeDontStopOff || !systemOptionFor(state, 'KOE_DONT_STOP_ONOFF'))",
    replacement: "    !systemOptionFor(state, 'KOE_DONT_STOP_ONOFF')",
  },
  {
    id: 'audio.bgm-same-loop-noop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm',
    description:
      'SiglusAudio.bgm() must be a no-op when re-playing the same looping track (disc-066, 0x60dba0)',
    target: '    if (loop && this.isLoopingBgm(name)) return;',
    replacement: '    if (false && loop && this.isLoopingBgm(name)) return;',
  },
  {
    id: 'player.bgm-same-loop-noop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'bgm.play (42.0) must skip bgmStart when same track is already looping (disc-066, 0x60dba0)',
    target: 'if (loop && state.audio.isLoopingBgm?.(name)) return 0;',
    replacement: 'if (false && loop && state.audio.isLoopingBgm?.(name)) return 0;',
  },
  {
    id: 'player.pcmevent-voltype-clamp',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'pcmevent named(3) volumeType must default to 2 when outside [-1..31] (disc-067, 0x5652f0)',
    target: 'result = raw >= -1 && raw <= 31 ? raw | 0 : (result ?? 2);',
    replacement: 'result = raw;',
  },
  {
    id: 'player.pcmevent-named-fade-target',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/audio',
    description:
      'pcmevent must honor named(4) bgm_fade_target alongside named(5) (disc-067, 0x5652f0)',
    target:
      '    const opts = {\n      volumeType,\n      bgmFadeTarget: Boolean(namedNumber(4)) || Boolean(namedNumber(5)),',
    replacement:
      '    const opts = {\n      volumeType,\n      bgmFadeTarget: Boolean(namedNumber(5)),',
  },
  {
    id: 'player.counter-set-frame-mode-preserve',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/counter',
    description:
      'counter.set(v) in frame_mode must preserve range and inverse-map elapsed (disc-068, 0x5c9290)',
    target: '      if (counter?.range) {',
    replacement: '      if (false && counter?.range) {',
  },
  {
    id: 'player.mwnd-koe-wait-flag',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd.koe named(0) must bypass the voice wait in auto mode (disc-070, 0x67da98)',
    target: 'state.voiceAutoWaitBypassWindow = op === 9 && namedFlag(0) ? window : undefined;',
    replacement: 'state.voiceAutoWaitBypassWindow = undefined;',
  },
  {
    id: 'math.linear-int32-overflow',
    file: 'src/engines/siglus/math.ts',
    area: 'math/linear',
    description:
      'math.linear (39.9) must return INT32_MIN on overflow via siglusTruncateInt32 (disc-075, 0x55f333)',
    target: '  return siglusTruncateInt32((startY | 0) + (dy * dx) / span);',
    replacement: '  return Math.trunc((startY | 0) + (dy * dx) / span) | 0;',
  },
  {
    id: 'timing.timetable-mul-before-div',
    file: 'src/engines/siglus/timing.ts',
    area: 'timing/timetable',
    description:
      'math.timetable must multiply by time offset before dividing by duration (disc-076, 0x55f431)',
    target: '    if (mode === 0) value += (distance * sinceStart) / duration;',
    replacement: '    if (mode === 0) value += distance * (sinceStart / duration);',
  },
  {
    id: 'math.trig-fround-intermediate',
    file: 'src/engines/siglus/math.ts',
    area: 'math/trig',
    description:
      'siglusScaledTrig must fround intermediate angle division before trig (disc-077, 0x55f107)',
    target: '  const radians = Math.fround(scaledRadians / 10);',
    replacement: '  const radians = scaledRadians / 10;',
  },
  {
    id: 'audio.chrkoe-group-bounds',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/chrkoe',
    description:
      'hasCharacterGroup must enforce [0..characterGroupCount-1] bounds (disc-078, 0x695883)',
    target: '    return Number.isInteger(group) && group >= 0 && group < this.characterGroupCount;',
    replacement: '    return Number.isInteger(group);',
  },
  {
    id: 'display.g00buf-retain-resource',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'display/g00buf',
    description:
      'SiglusDisplay.resource() must return retained G00 buffer across cache eviction (disc-080, 0x5d1050)',
    target:
      '    for (const buffer of g00BuffersOf(state).values()) {\n      if (buffer.path === path) return buffer.image;\n    }',
    replacement:
      '    for (const buffer of g00BuffersOf(state).values()) {\n      if (false && buffer.path === path) return buffer.image;\n    }',
  },
  {
    id: 'player.syscom-hide-mwnd-script-veto',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description: 'hideMwndAvailable must honor scriptHideMwndDisabled veto (disc-083, 0x66b7f0)',
    target: '  return flags[0] && flags[1] && !scriptHideMwndDisabled;',
    replacement: '  return flags[0] && flags[1];',
  },
  {
    id: 'player.syscom-read-skip-available',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'readSkipAvailable must check pageAlreadyRead or unread-skip permission (disc-084, 0x66b750)',
    target:
      '  return flags[0] && flags[1] && (pageAlreadyRead || skipUnreadOverride || skipUnreadOption);',
    replacement: '  return flags[0] && flags[1] && true;',
  },
  {
    id: 'math.log2-f32-divisor',
    file: 'src/engines/siglus/math.ts',
    area: 'math/log',
    description: 'siglusLog base-2 must divide by float32 logf(2) (disc-086, 0x55f090)',
    target: '        ? Math.log(input) / Math.fround(Math.log(2))',
    replacement: '        ? Math.log2(input)',
  },
  {
    id: 'player.syscom-save-exist-flag',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'saveAvailable must require both exist and enable flags alongside savePoint (disc-087, 0x66bad0)',
    target: '  return flags[0] && flags[1] && hasSavePoint;',
    replacement: '  return flags[1] && hasSavePoint;',
  },
  {
    id: 'player.syscom-load-exist-flag',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description: 'loadAvailable must require both exist and enable flags (disc-088, 0x66bc50)',
    target:
      'export function isSyscomLoadAvailable(flags: SyscomMenuFlags): boolean {\n  return flags[0] && flags[1];',
    replacement:
      'export function isSyscomLoadAvailable(flags: SyscomMenuFlags): boolean {\n  return (Boolean(flags[0]) && false) || flags[1];',
  },
  {
    id: 'player.syscom-msg-back-exist-flag',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'msgBackAvailable must require exist, enable, !scriptMsgBackDisabled, and backlog > 0 (disc-089, 0x66b8d0)',
    target: '  return flags[0] && flags[1] && !scriptMsgBackDisabled && backlogLength > 0;',
    replacement: '  return flags[1] && !scriptMsgBackDisabled && backlogLength > 0;',
  },
  {
    id: 'player.g-init-clears-gallery',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/intlist',
    description: 'G.init (32.10) must clear galleryFlags (disc-090, 0x560c70)',
    target: "  if (root === 32 && member === 10) {",
    replacement: "  if (false && root === 32 && member === 10) {",
  },
  {
    id: 'player.math-limit-swap-bounds',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/math',
    description: 'math.limit (39.10) must swap bounds when min > max (disc-091, 0x55ef5b)',
    target:
      '    const lo = Math.min(a, b);\n    const hi = Math.max(a, b);\n    return Math.min(Math.max(val, lo), hi) | 0;',
    replacement: '    return Math.min(Math.max(val, a), b) | 0;',
  },
  {
    id: 'player.math-sqrt-scale',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/math',
    description:
      'math.sqrt (39.14) must multiply sqrt(val) by arg1 scale before truncation (disc-091, 0x55efec)',
    target: '    return v <= 0 ? 0 : siglusTruncateInt32(Math.sqrt(v) * scale);',
    replacement: '    return v <= 0 ? 0 : siglusTruncateInt32(Math.sqrt(v));',
  },
  {
    id: 'player.screen-direct-prop-alias',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/screen',
    description: 'direct screen (root 70) props must alias screen.effect[0] (disc-092, 0x54d970)',
    target:
      "    if (mappedProp !== undefined) return effectPropertyOf(state, '70.0', mappedProp, value);",
    replacement:
      "    if (false && mappedProp !== undefined) return effectPropertyOf(state, '70.0', mappedProp, value);",
  },
  {
    id: 'player.mov-play-nonblocking',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/mov',
    description: 'mov.play (20.0) must start non-blocking playback (disc-093, 0x565100)',
    target: '  if (member === 0) {\n    await siglusStartMovie(state, s(0));',
    replacement: '  if (false && member === 0) {\n    await siglusStartMovie(state, s(0));',
  },
  {
    id: 'player.keylist-bounds-256',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/input',
    description:
      'keylist (24.-1.key) must reject key >= 256 without querying virtualKeyState (disc-094, 0x552ff0)',
    target: "      if (key < 0 || key >= 256) return 0;",
    replacement: "      if (false && (key < 0 || key >= 256)) return 0;",
  },
  {
    id: 'player.frame-action-end-counter',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/frame_action',
    description:
      'runFrameActionEnd must pin counter to endTime (or 0 for -1) before callback (disc-095, 0x5d0090)',
    target: '  const endCounter = action.endTime === -1 ? 0 : action.endTime;',
    replacement: '  const endCounter = 999999;',
  },
  {
    id: 'player.frame-action-is-end-flag',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/frame_action',
    description:
      'isFrameActionEnding (member 4) must return 1 during end_action callback (disc-095, 0x5607e9)',
    target:
      '  return Number(Boolean(state.endingFrameActions?.has(siglusFrameActionKey(state, faPath))));',
    replacement: '  return 0;',
  },
  {
    id: 'player.syscom-return-sel-gameexe',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'returnSelAvailable must check SYSCOMMENU.RETURN_SEL exist & enable alongside selectionSaves (disc-096, 0x66c970)',
    target: '  return flags[0] && flags[1] && selectionCount > 0;',
    replacement: '  return flags[1] && selectionCount > 0;',
  },
  {
    id: 'player.syscom-config-btn-flags',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/syscom',
    description:
      'CONFIG frame button must require SYSCOMMENU.CONFIG exist & enable (disc-098, 0x602670)',
    target:
      "Boolean(state.game?.config?.has('CONFIG_SCENE')) && menuFlags('CONFIG').every(Boolean);",
    replacement: "Boolean(state.game?.config?.has('CONFIG_SCENE'));",
  },
  {
    id: 'player.syscom-init-flag-local-extra',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'syscom 5 (init_syscom_flag) must clear localExtraSwitches and runtime toggles (disc-099, 0x66b460)',
    target: '    state.localExtraSwitches?.clear();',
    replacement: '    // mutant: skip clearing localExtraSwitches',
  },
  {
    id: 'player.syscom-replay-koe-jitan-switch',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/koe',
    description:
      'syscom 288 (replay_koe) must use voiceSpeedSwitches[2] (+0x156), not switch 0 (disc-100, 0x66cb40)',
    target:
      '  if (member === 288) {\n    // 1.1.141.3 0x56a946 -> 0x66cb40: replay latest koe with replay jitan switch (+0x156 = voiceSpeedSwitches[2]).\n    if (state.lastKoeNo >= 0) {\n      const rate = state.voiceSpeedSwitches[2] ? state.voiceSpeedRate / 100 : 1;',
    replacement:
      '  if (member === 288) {\n    // 1.1.141.3 0x56a946 -> 0x66cb40: replay latest koe with replay jitan switch (+0x156 = voiceSpeedSwitches[2]).\n    if (state.lastKoeNo >= 0) {\n      const rate = state.voiceSpeedSwitches[0] ? state.voiceSpeedRate / 100 : 1;',
  },
  {
    id: 'player.koe-clear-on-message-wait',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/koe',
    description: 'clearMessageWaitState must reset lastKoeNo to -1 (disc-100, 0x5542e0)',
    target:
      '  // 1.1.141.3 0x5542e0/0x5542ea: clear latest replayable koe (+0x338/+0x33c) on message clear.\n  state.lastKoeNo = -1;',
    replacement:
      '  // 1.1.141.3 0x5542e0/0x5542ea: clear latest replayable koe (+0x338/+0x33c) on message clear.\n  state.lastKoeNo = state.lastKoeNo;',
  },
  {
    id: 'player.syscom-quick-append-dir',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'syscom 322 must return quick-save append_dir (disc-101, 0x56bd71)',
    target:
      "  if (member === 322) return quick ? (quick.appendDir ?? state.game.appendDir ?? '') : '';",
    replacement: "  if (member === 322) return '';",
  },
  {
    id: 'player.wipe60-negative-softness',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/wipe',
    description:
      'wipe mode 60 must use wipeSoftness() so negative softness maps to 0 (disc-102, 0x61c210)',
    target:
      "            // 1.1.141.3 0x61c210: negative softness maps to 0 (sharp edge), not 1.\n            softness: wipeSoftness(softness),",
    replacement:
      "            // 1.1.141.3 0x61c210: negative softness maps to 0 (sharp edge), not 1.\n            softness: softness < 0 || softness >= 8 ? 1 : 1 - 2 ** -softness,",
  },
  {
    id: 'player.qsave-requires-quick-save-cnt',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/syscom',
    description: 'qsave frame button must check QUICK_SAVE.CNT > 0 (disc-102, 0x602670)',
    target: "saveAvailable() && siglusFrameActionSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000) > 0;",
    replacement: 'saveAvailable();',
  },
  {
    id: 'audio.sound-level-aliases-mix-kinds',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/volume',
    description: 'soundLevel(0..4) must alias BGM/KOE/PCM/SE/MOV mix slots (disc-103, 0x619580)',
    target: '    if (type < soundTypeKinds.length) return this.level(soundTypeKinds[type]!);',
    replacement:
      '    if (false && type < soundTypeKinds.length) return this.level(soundTypeKinds[type]!);',
  },
  {
    id: 'audio.playback-volume-type-neg1',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/volume',
    description: 'playbackVolume with volumeType=-1 must use ALL volume only (disc-103, 0x681dc8)',
    target: '    } else if (volumeType === -1) {\n      esi = allSlot;',
    replacement: '    } else if (volumeType === -1) {\n      esi = 0;',
  },
  {
    id: 'audio.se-koe-uses-se-kind',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/se',
    description:
      'se.play_by_koe_no (channel=se) must start with kind SE, not KOE (disc-103, 0x564e00)',
    target: "      this.start(channel, buffer, isSe ? 'SE' : 'KOE', {",
    replacement: "      this.start(channel, buffer, 'KOE', {",
  },
  {
    id: 'audio.chrkoe-multi-group-product',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/chrkoe',
    description: 'characterFactor must accumulate all matching CHRKOE groups (disc-104, 0x62f2a0)',
    target: '      vol = Math.trunc((vol * this.characterLevel(group)) / 255);',
    replacement: '      vol = this.characterLevel(group);',
  },
  {
    id: 'audio.set-enabled-gameexe-default',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/volume',
    description:
      'setEnabled(kind, undefined) must restore CONFIG.VOLUME.<kind>_ONOFF default (disc-105, 0x56c52f)',
    target:
      "enabled ?? parseNativeInt(this.config?.get('CONFIG.VOLUME.' + kind + '_ONOFF'), 1) !== 0;",
    replacement: 'enabled ?? true;',
  },
  {
    id: 'player.object-init-param-render-flags',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description: 'object.init_param (37) must reset renderFlags (+0x9d8) (disc-106, 0x5f5730)',
    target: '  object.renderFlags = undefined;',
    replacement: '  // mutant: preserve renderFlags',
  },
  {
    id: 'player.object-create-clears-frame-actions',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description:
      'object.create_string (39) must clear stale frameActions on the slot (disc-106, 0x5f5010)',
    target: '  if (command === 39) {\n    clearObjectFrameActionsOf(state, objectPath);',
    replacement: '  if (command === 39) {\n    // mutant: leak frame actions',
  },
  {
    id: 'player.object-yrep-marks-dirty',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'player/object',
    description: 'object.y_rep (63) must mark stage objects dirty (disc-107, 0x55d9f0)',
    target: '  if (command !== 175 && command !== 48 && !isReadOnlyObjectCommand)',
    replacement:
      '  if (command !== 175 && command !== 63 && command !== 48 && !isReadOnlyObjectCommand)',
  },
  {
    id: 'player.object-clip-use-normalize',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description: 'object.set_clip (160) must normalize clip_use to 0 | 1 (disc-107, 0x559c8e)',
    target: '    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement: '    object.clip = [n(0), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'player.object-create-empty-name',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'player/object',
    description:
      'object.create (38) with empty filename must delete slot without throwing (disc-108, 0x55ac12)',
    target:
      "    clearObjectFrameActionsOf(state, objectPath);\n    const name = String(args[0] ?? '');\n    if (!name) {\n      page.delete(id!);\n      return 0;\n    }\n    recordCgSeenOf(state, name);",
    replacement:
      "    clearObjectFrameActionsOf(state, objectPath);\n    const name = String(args[0] ?? '');\n    if (false && !name) {\n      page.delete(id!);\n      return 0;\n    }\n    recordCgSeenOf(state, name);",
  },
  {
    id: 'vm.flag-cnt-default-1000',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/flags',
    description:
      'parseSiglusFlagCounts must default FLAG.CNT to 1000, not 2000 (disc-109, 0x6963e1)',
    target: "    flag: parse('FLAG.CNT', 1000, 10000),",
    replacement: "    flag: parse('FLAG.CNT', 2000, 10000),",
  },
  {
    id: 'vm.call-flag-cnt-default-50',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/flags',
    description:
      'parseSiglusFlagCounts must default CALL_FLAG.CNT to 50 with max 256 (disc-109, 0x6963ff)',
    target: "    callFlag: parse('CALL_FLAG.CNT', 50, 256),",
    replacement: "    callFlag: parse('CALL_FLAG.CNT', 50, 10000),",
  },
  {
    id: 'vm.strlist-get-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/lists',
    description:
      'S/M strlist.get_size (34.4/35.4) must distinguish FLAG.CNT vs GLOBAL_FLAG.CNT (disc-109, 0x55dfe0)',
    target: '                pushResult(path[0] === 34 ? this.flagCount : this.globalFlagCount);',
    replacement: '                pushResult(this.flagCount);',
  },
  {
    id: 'vm.cd-return-type-coerce',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/call',
    description:
      'CD_RETURN (op 21) must coerce mismatched return type to 0/"" (disc-110, 0x67fea0)',
    target:
      "            if (frame.expectedRetForm === 20) return typeof value === 'string' ? value : '';",
    replacement: '            if (false && frame.expectedRetForm === 20) return value ?? "";',
  },
  {
    id: 'vm.str-mid-int32-wrap',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/str',
    description: 'str.mid (3) must wrap rawStart + len as signed 32-bit int (disc-110, 0x55e150)',
    target:
      '        const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len) | 0));',
    replacement:
      '        const end = Math.max(clampedStart, Math.min(receiver.length, rawStart + len));',
  },
  {
    id: 'audio.voice-duck-requires-audible-koe',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/duck',
    description:
      'isVoiceDucking must require effective KOE volume > 0 for voice-triggered ducking (disc-111, 0x682386)',
    target: "    if (voice && this.volume('KOE', voice.character) > 0) return true;",
    replacement: '    if (voice) return true;',
  },
  {
    id: 'player.script-bgm-fade-persistent',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/script',
    description:
      'script.start_bgm_fade / end_bgm_fade (64.36/37) must toggle scriptBgmFade without clobbering voiceDuck (disc-111, 0x5637ec)',
    target:
      '    state.scriptBgmFade = member === 36;\n    state.audio?.setScriptBgmFade?.(state.scriptBgmFade);',
    replacement:
      '    state.scriptBgmFade = member === 36;\n    state.audio?.setVoiceDuck?.(member === 36 ? 128 : 255);',
  },
  {
    id: 'player.script-get-mwnd-anime-off',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/script',
    description:
      'script.get_mwnd_anime_off (64.9) must read scriptMessageAnimationsDisabled (disc-112, 0x563678)',
    target: '  if (member === 9) return Number(state.scriptMessageAnimationsDisabled);',
    replacement: '  if (member === 9) return 0;',
  },
  {
    id: 'system.debug-msgbox-members-noop',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/system',
    description:
      'system debug msgbox members 8/9/10 (92.8..10) must return 0 in release (debug byte gate 0x56995e/0x5699e8)',
    target:
      '    member === 2 ||\n    member === 7 ||\n    member === 8 ||\n    member === 9 ||\n    member === 10 ||\n    member === 11 ||\n    member === 13',
    replacement:
      '    member === 2 ||\n    member === 7 ||\n    member === 11 ||\n    member === 13',
  },
  {
    id: 'script.flag30-persisted',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/script',
    description:
      'script members 30/31 must store the +0x352 flag (0x5632ed/0x5632fe, save copy 0x5a9537)',
    target: '    state.scriptFlag30 = member === 30;',
    replacement: '    state.scriptFlag30 = false;',
  },
  {
    id: 'math.rand-int32-span-wrap',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/math',
    description:
      'math.rand (39.0) must wrap hi-lo+1 to int32 before idiv (0x55efdc); full-range span 0 returns lo',
    target: '    const span = (hi - lo + 1) | 0;',
    replacement: '    const span = hi - lo + 1;',
  },
  {
    id: 'g00buf.cnt-config-prefix',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'player/g00buf',
    description:
      'G00BUF.CNT must parse %d prefix like the loader (0x69d862), not Number() whole-string',
    target: "  const parsed = configIntPrefix(state.game?.config?.get('G00BUF.CNT'), 16);",
    replacement: "  const parsed = Number(state.game?.config?.get('G00BUF.CNT') ?? 16);",
  },
  {
    id: 'timing.timetable-overflow-int32min',
    file: 'src/engines/siglus/timing.ts',
    area: 'timing/timetable',
    description: 'math.timetable rounding must saturate cvttsd2si overflow to INT32_MIN (0x55f4ba)',
    target:
      '    return rounded >= -0x80000000 && rounded <= 0x7fffffff ? rounded || 0 : -0x80000000;',
    replacement: '    return rounded || 0;',
  },
  {
    id: 'display.intevent-trunc-int',
    file: 'src/engines/siglus/object-events.ts',
    area: 'display/intevent',
    description:
      'evalObjectIntEvent must truncate linear interpolation to integer (disc-113, 0x5d3d40)',
    target:
      '  if (ev.easing === 0) return siglusTruncateInt32((delta * t) / ev.duration + ev.from);',
    replacement: '  if (ev.easing === 0) return (delta * t) / ev.duration + ev.from;',
  },
  {
    id: 'player.intevent-wait-clears-dom-anim',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'player/intevent',
    description:
      'siglusRunObjectIntEvent wait (4/10) must clear positionEvents/scaleEvents/horizontalMotion (disc-113, 0x677bc0)',
    target:
      '      events.delete(key);\n      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
    replacement:
      '      events.delete(key);\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
  },
  // --- Slice 25: extracted subsystems (slices 01-20) & anemoi parity fixes (21-24) ---
  {
    id: 'syscom.config-int-prefix-ascii-whitespace',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'configIntPrefix %d leaf must skip only ASCII whitespace (0x6be110 via skip leaf 0x6bd7c0), not JS whitespace',
    target: "while (i < raw.length && ' \\t\\n\\v\\f\\r'.includes(raw[i]!)) i++;",
    replacement: 'while (i < raw.length && /\\s/.test(raw[i]!)) i++;',
  },
  {
    id: 'syscom.koe-mode-default-clamp',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description: 'CONFIG.KOE_MODE default must clamp to {0,1,2} else 0 (0x56c7fd/0x56c823)',
    target: '  return mode === 0 || mode === 1 || mode === 2 ? mode : 0;',
    replacement: '  return mode;',
  },
  {
    id: 'syscom.init-defaults-bgmfade-range',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'BGMFADE_VOLUME must validate unsigned 0..255 retaining preset 192 (validator 0x6a2b40 called at 0x69afc0)',
    target:
      '      voiceDuckLevel: bgmFadeVolume >= 0 && bgmFadeVolume <= 255 ? bgmFadeVolume : 192,',
    replacement: '      voiceDuckLevel: bgmFadeVolume,',
  },
  {
    id: 'syscom.format-numbered-stem-sign-width',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description: 'formatNumberedStem %0<width>d must count the minus sign in width (0x68d160)',
    target:
      "  return sign + String(Math.abs(size)).padStart(Math.max(0, width - sign.length), '0');",
    replacement: "  return sign + String(Math.abs(size)).padStart(Math.max(0, width), '0');",
  },
  {
    id: 'syscom.resize-count-bound',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'siglusResizeCount must accept size == max (unsigned resize callees 0x562399/0x56297b)',
    target:
      '  if (size < 0 || size > max) throw new Error(`Siglus vector too long: ${what} resize ${size}`);',
    replacement:
      '  if (size < 0 || size >= max) throw new Error(`Siglus vector too long: ${what} resize ${size}`);',
  },
  {
    id: 'math.truncate-int32-overflow',
    file: 'src/engines/siglus/math.ts',
    area: 'math',
    description:
      'siglusTruncateInt32 must saturate out-of-range to INT32_MIN like cvttsd2si (0x55f107 tail)',
    target:
      '  return integer >= -0x80000000 && integer <= 0x7fffffff ? integer || 0 : -0x80000000;',
    replacement: '  return integer >= -0x80000000 && integer <= 0x7fffffff ? integer || 0 : 0;',
  },
  {
    id: 'math.asin-ratio-clamp',
    file: 'src/engines/siglus/math.ts',
    area: 'math/trig',
    description: 'math.asin (0x55f187) must clamp num/den ratio to [-1,1] before asin',
    target:
      '  const ratio = Math.max(-1, Math.min(1, (num | 0) / d));\n  return siglusRoundHalfAway(Math.asin(ratio) * RAD_TO_DEG_F32 * 10);',
    replacement:
      '  const ratio = (num | 0) / d;\n  return siglusRoundHalfAway(Math.asin(ratio) * RAD_TO_DEG_F32 * 10);',
  },
  {
    id: 'math.tostr-pad-int32min-digits',
    file: 'src/engines/siglus/math.ts',
    area: 'math/tostr',
    description:
      'siglusTostrPad digit count for INT32_MIN is 0 (leaf 0x6c31f0, jle at 0x6c3208), pads fill full width',
    target: '    const digitCount = n === -0x80000000 ? 0 : String(negated).length;',
    replacement: '    const digitCount = String(negated).length;',
  },
  {
    id: 'timing.event-easing-mode-swap',
    file: 'src/engines/siglus/timing.ts',
    area: 'timing/easing',
    description:
      'eventEasing mode 1 (ease-in bezier) and mode 2 (ease-out bezier) must not be swapped',
    target:
      "  if (mode === 1) return 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)';\n  if (mode === 2) return 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)';",
    replacement:
      "  if (mode === 1) return 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)';\n  if (mode === 2) return 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)';",
  },
  {
    id: 'timing.timetable-mode2-since-end',
    file: 'src/engines/siglus/timing.ts',
    area: 'timing/timetable',
    description:
      'math.timetable mode 2 must use squared remaining time (sinceEnd), not elapsed since start (0x55f431 family)',
    target:
      '    else if (mode === 2) value = target - (distance * sinceEnd * sinceEnd) / duration / duration;',
    replacement:
      '    else if (mode === 2) value = target - (distance * sinceStart * sinceStart) / duration / duration;',
  },
  {
    id: 'display.quake-decay-infinite',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'display/screen',
    description:
      'Quake decay factor must stay 1 while infinite (skip at 0x60a79b in calc 0x60a3a0)',
    target: '  if (infinite) return 1;',
    replacement: '  if (infinite) return 0;',
  },
  {
    id: 'display.zoom-quake-power-clamp',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'display/screen',
    description:
      'Zoom quake power must clamp to [0,255] before peak idiv (cmovg at 0x60a6e1, idiv at 0x60a6f1)',
    target: '  const clampedPower = Math.max(0, Math.min(255, power | 0));',
    replacement: '  const clampedPower = power | 0;',
  },
  {
    id: 'namae.token-two-letter-id',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'player/namae',
    description: 'Two-letter namae id is (l1+1)*26+l2 (imul 0x1a at 0x5ce29a in leaf 0x5ce060)',
    target:
      '  const id = letters.length === 1 ? letters[0]! : (letters[0]! + 1) * 26 + letters[1]!;',
    replacement:
      '  const id = letters.length === 1 ? letters[0]! : letters[0]! * 26 + letters[1]!;',
  },
  {
    id: 'world.fresh-member2-minus1000',
    file: 'src/engines/siglus/world-state.ts',
    area: 'player/world',
    description:
      'freshSiglusWorld/reset member 2 must be -1000 and member 7 must be 1 (reset leaf 0x617ad0)',
    target: '    values: [0, 0, -1000, 0, 0, 0, 0, 1, 0],',
    replacement: '    values: [0, 0, 0, 0, 0, 0, 0, 1, 0],',
  },
  {
    id: 'world.counter-loop-modulo',
    file: 'src/engines/siglus/world-state.ts',
    area: 'player/counter',
    description:
      'Counter loop mode must wrap via q % diff signed remainder (0x5c9249..0x5c9252 in 0x5c91e0)',
    target: '    return (fromI + (q % diff)) | 0;',
    replacement: '    return (fromI + q) | 0;',
  },
  {
    id: 'world.wipe-range-start-layer-inclusive',
    file: 'src/engines/siglus/world-state.ts',
    area: 'player/world',
    description:
      'Wipe range start-layer bound is inclusive (0x616060 lexicographic (order,layer) check)',
    target:
      '    (range.startOrder < order || (range.startOrder === order && range.startLayer <= layer)) &&',
    replacement:
      '    (range.startOrder < order || (range.startOrder === order && range.startLayer < layer)) &&',
  },
  {
    id: 'dbs.getstr-type-guard',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'SiglusDbs.getStr must guard full type dword 0x53 (0x5b9eb0, guard 0x55fcb6)',
    target: "    if (rIdx < 0 || cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x53) return '';",
    replacement: "    if (rIdx < 0 || cIdx < 0) return '';",
  },
  {
    id: 'dbs.hasrow-int32-coerce',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'SiglusDbs.hasRow must coerce rowId to int32 dword before scan (0x5983a0)',
    target: '    return this.rowIds.includes(rowId | 0);',
    replacement: '    return this.rowIds.includes(rowId);',
  },
  {
    id: 'selbtn.presentation-disabled-flag',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'selbtn dispFlag 2 must present as disabled, not hidden (draw 0x58b520, hit-test flag 1 at 0x5882db)',
    target: "  return dispFlag === 1 ? 'enabled' : dispFlag === 2 ? 'disabled' : 'hidden';",
    replacement: "  return dispFlag === 1 ? 'enabled' : dispFlag === 2 ? 'hidden' : 'hidden';",
  },
  {
    id: 'selbtn.args-template-int32',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description: 'global.selbtn template index argstruct slot is an int32 dword (0x54da44)',
    target: '    templateNo = args[0] | 0;',
    replacement: '    templateNo = args[0];',
  },
  {
    id: 'save-slots.address-quick-offset',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Unified quick-save addressing must subtract SAVE.CNT from the absolute slot (0x660cf0 family)',
    target: '    return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, number - count];',
    replacement: '    return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, number];',
  },
  {
    id: 'save-slots.newest-tie-later-wins',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Newest-slot scan exact tie (timestamp+title) must accept the later slot (compare leaf 0x65c760)',
    target: '      (timestamp === bestTimestamp && title >= bestTitle)',
    replacement: '      (timestamp === bestTimestamp && title > bestTitle)',
  },
  {
    id: 'save-slots.history-slice-count',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Save history slice must keep only the last MESSAGE_BACK_SAVE.CNT rows (loader 0x69cd56)',
    target:
      "  const history = backlog.slice(\n    Math.max(0, backlog.length - siglusSaveCount(state, 'MESSAGE_BACK_SAVE.CNT', 0, 10000)),\n  );",
    replacement: '  const history = backlog.slice(0);',
  },
  {
    id: 'save-restore.capture-history-points-gate',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-restore',
    description:
      'Keep historyPoints when captureSave excludes history (recorder gate 0x65a905 skips history entirely)',
    target: 'historyPoints: history ? historyPoints : undefined,',
    replacement: 'historyPoints,',
  },
  {
    id: 'save-restore.restore-speed-override',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-restore',
    description:
      'Ignore the saved message-speed override on restore and fall back to the raw speed field',
    target: 'state.speed = save.controls?.messageSpeedOverride ?? (save.speed || -1);',
    replacement: 'state.speed = save.speed || -1;',
  },
  {
    id: 'save-restore.readflags-flush-debounce',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-restore',
    description: 'Flush read flags immediately instead of after the 1500 ms debounce window',
    target:
      '  state.readFlagsTimer = setTimeout(() => {\n    state.readFlagsTimer = undefined;\n    siglusFlushReadFlags(state);\n  }, 1500);',
    replacement:
      '  state.readFlagsTimer = setTimeout(() => {\n    state.readFlagsTimer = undefined;\n    siglusFlushReadFlags(state);\n  }, 0);',
  },
  {
    id: 'save-restore.update-slots-end-kind',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-restore',
    description:
      'Store end-save records under the ordinary saves: key prefix (unified getter leaf 0x660cf0 end range)',
    target: "slots === state.quickSaves ? 'quick-saves:' : 'end-saves:'",
    replacement: "slots === state.quickSaves ? 'quick-saves:' : 'saves:'",
  },
  {
    id: 'save-restore.playtime-int64-wrap',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-restore',
    description:
      'Drop the int64 wrap on total play time so overflow past INT64_MAX stops wrapping to negative',
    target:
      '  return BigInt.asIntN(\n    64,\n    state.playTimeBase +\n      BigInt(Math.trunc(siglusRealNow(state as unknown as SiglusClockState)) - startedAt),\n  );',
    replacement:
      '  return (\n    state.playTimeBase +\n      BigInt(Math.trunc(siglusRealNow(state as unknown as SiglusClockState)) - startedAt)\n  );',
  },
  {
    id: 'scene-runner.call-system-scene-missing-throw',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description:
      'Silently return when a system-scene config key is missing instead of throwing Missing Siglus',
    target: "  if (!name) throw new Error(`Missing Siglus ${key}`);",
    replacement: '  if (!name) return;',
  },
  {
    id: 'scene-runner.pageinput-skip-trigger-disarm',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description:
      'Keep skip_trigger armed across pageInput (native leaf disarms +0x378 at 0x67d6b7)',
    target: '  state.skipTriggerArmed = false;',
    replacement: '  state.skipTriggerArmed = state.skipTriggerArmed;',
  },
  {
    id: 'scene-runner.wait-page-shortcut-wake',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description: 'Drop the pending shortcut system-scene call on a result-7 page wake',
    target: '      if (shortcut) await callSystemSceneOf(state, shortcut);',
    replacement: '      if (shortcut) await Promise.resolve();',
  },
  {
    id: 'scene-runner.cast-shortname-resolve',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description:
      'Keep an unresolved two-letter cast code as-is instead of resolving it to none',
    target: "(state.currentCast.find((previous) => spriteActor(previous) === name) ?? 'none')",
    replacement: "(state.currentCast.find((previous) => spriteActor(previous) === name) ?? name)",
  },
  {
    id: 'scene-runner.render-objects-time-stopped-gate',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description:
      'Refresh main stage objects while time is stopped instead of leaving them dirty',
    target: '  if (state.objectsDirty && !state.timeStopped) {',
    replacement: '  if (state.objectsDirty) {',
  },
  {
    id: 'scene-runner.sprite-costume-default-01',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description: 'Default a missing $bs_dress_info costume to 99 instead of 01',
    target: "return String(state.stageProperties.get('$bs_dress_info.-1.' + slot) || '01');",
    replacement: "return String(state.stageProperties.get('$bs_dress_info.-1.' + slot) || '99');",
  },
  {
    id: 'scene-runner.preload-shared-cast-once-gate',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'player/scene-runner',
    description: 'Re-preload shared __lib_bs cast graphics on every page instead of once',
    target: '  if (state.sharedCastPreloadStarted) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'player-bootstrap.open-game-missing-throw',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Drop the missing Scene.pck/Gameexe.dat guard when opening a game folder',
    target: "  if (!scenes || !configuration) throw new Error('Choose the Siglus game folder.');",
    replacement: "  if (!scenes || !configuration) throw new Error('Missing game files.');",
  },
  {
    id: 'player-bootstrap.sample-input-order',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Sample the joypad before DOM input instead of after it',
    target: '  state.display.sampleInput();\n  sampleJoypadOf(state);',
    replacement: '  sampleJoypadOf(state);\n  state.display.sampleInput();',
  },
  {
    id: 'player-bootstrap.flick-button-index',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Map the left flick button to index 1 so left flicks never fire a scene',
    target: '      buttonIndex = event.button === 0 ? 0 : 1;',
    replacement: '      buttonIndex = event.button === 0 ? 1 : 0;',
  },
  {
    id: 'player-bootstrap.reveal-skip-whole-page',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Ignore skipping during reveal instead of completing the whole page',
    target: '      if (skippingOf(state) || state.revealWholePage) {',
    replacement: '      if (state.revealWholePage) {',
  },
  {
    id: 'player-bootstrap.reveal-printing-flag',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Leave printing set after revealRun finishes instead of clearing it',
    target: '    state.printing = false;',
    replacement: '    state.printing = true;',
  },
  {
    id: 'player-bootstrap.capture-format-gate',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Accept any capture format instead of only bmp/png',
    target: "  if (format !== 'bmp' && format !== 'png') return 0;",
    replacement: "  if (format === 'bmp' && format === 'png') return 0;",
  },
  {
    id: 'player-bootstrap.capture-bounds-clamp',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Drop the intlist-size clamp on the capture flag count (0x66de1c..0x66de7f)',
    target: '  const count = requested <= 0 ? 0 : Math.max(0, Math.min(start + requested, limit) - offset);',
    replacement: '  const count = requested <= 0 ? 0 : Math.max(0, start + requested - offset);',
  },
  {
    id: 'player-bootstrap.history-disabled-gate',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/player-bootstrap',
    description: 'Open the backlog despite the script history-access flag (0x6348d4)',
    target: '  if (state.scriptMsgBackDisabled || !state.backlog.length) return;',
    replacement: '  if (state.scriptMsgBackDisabled && !state.backlog.length) return;',
  },
  {
    id: 'display-input.focusout-internal-move',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'Focus moving inside the stage must not reset held input (relatedTarget containment gate)',
    target: '  if (state.stage.contains(event.relatedTarget as Node | null)) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'display-input.hover-key-change-clear',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'Moving hover to a different control must clear the previous hover key before re-entering',
    target:
      '    (state.hoveredControlKey !== undefined && state.hoveredControlKey !== controlKey)',
    replacement:
      '    (false && state.hoveredControlKey !== undefined && state.hoveredControlKey !== controlKey)',
  },
  {
    id: 'display-input.enter-hover-dedup',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description: 'Re-entering the same hover key must not replay the hit sound',
    target: '  if (state.hoveredControlKey === key) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'display-input.button-state-miss-minus1',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description: 'buttonState for a group with no hovered/pressed button must be -1, not 0',
    target: '  return button?.group === group ? button.id : -1;',
    replacement: '  return button?.group === group ? button.id : 0;',
  },
  {
    id: 'display-input.group-inert-inverted',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'syncObjectButtonGroups must inert controls outside the active groups, not inside them',
    target: '    control.inert = !groups.has(Number(control.dataset.siglusGroup));',
    replacement: '    control.inert = groups.has(Number(control.dataset.siglusGroup));',
  },
  {
    id: 'display-input.clear-mouse-consume-trailing',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'Browser mouse reset must consume the tracked pointer so its trailing click cannot advance',
    target: '    if (pointer !== undefined) consumeOf(state, pointer);',
    replacement: '    if (false) consumeOf(state, pointer);',
  },
  {
    id: 'display-input.sample-wheel-zero',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'mouse.next (0x6c0b60) must sample the accumulated wheel delta before zeroing it',
    target: '  state.sampledWheel = state.wheelDelta;',
    replacement: '  state.sampledWheel = 0;',
  },
  {
    id: 'display-input.guard-detail-zero',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'Trailing-click guard must leave detail-0 (keyboard/programmatic) clicks alone',
    target: '  if (!event.isTrusted || event.detail === 0 || event.button !== 0) return;',
    replacement: '  if (!event.isTrusted || event.button !== 0) return;',
  },
  {
    id: 'display-input.release-gesture-pairing',
    file: 'src/engines/siglus/display-input.ts',
    area: 'display/input',
    description:
      'A flick measurement must pair only with a trailing queued release, never a press',
    target: '  if (pending.at(-1) === false) pending[pending.length - 1] = measurement;',
    replacement: '  if (pending.at(-1) === true) pending[pending.length - 1] = measurement;',
  },
  {
    id: 'display-stage.weather-mode-zero',
    file: 'src/engines/siglus/weather.ts',
    area: 'display/stage',
    description: 'Weather objects with mode 0 must mount no weather layer (renderWeather mode gate)',
    target: '    (weather.mode !== 1 && weather.mode !== 2) ||',
    replacement: '    false ||',
  },
  {
    id: 'display-stage.gan-object-zero-duration',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description:
      'Object GAN with total <= 0 must still draw frame 0 statically (signed jle at 0x692440)',
    target:
      '  if (duration <= 0) {\n    // Native tick 0x69243c: total <= 0 (signed jle) still selects and',
    replacement:
      '  if (duration < 0) {\n    // Native tick 0x69243c: total <= 0 (signed jle) still selects and',
  },
  {
    id: 'display-stage.gan-default-slot-200',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'A staged GAN without an explicit slot must use slot 200',
    target: '  const slot = checkpoint.slot ?? 200;',
    replacement: '  const slot = checkpoint.slot ?? 201;',
  },
  {
    id: 'display-stage.fade-geometry-exemption',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'fadeStageEffects must not retire rectangle (geometry) effects',
    target:
      "    if (!('geometry' in effect) && !pendingOf(state).has(slot)) pendingOf(state).set(slot, null);",
    replacement: '    if (!pendingOf(state).has(slot)) pendingOf(state).set(slot, null);',
  },
  {
    id: 'display-stage.retire-end-exclusive',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'retireStageEffects range end (first+count) is exclusive',
    target: '    if (slot >= first && slot < first + count && !pendingOf(state).has(slot))',
    replacement: '    if (slot >= first && slot <= first + count && !pendingOf(state).has(slot))',
  },
  {
    id: 'display-stage.save-gan-loop-modulo',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'Saved looping GAN elapsed must wrap modulo the animation duration',
    target: '    const elapsed = duration && checkpoint.loop ? time % duration : time;',
    replacement: '    const elapsed = duration && checkpoint.loop ? time : time;',
  },
  {
    id: 'display-stage.save-rect-retire-flag',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'Saved rectangle effects must carry retire=true while retirement is pending',
    target: '    retire: pendingOf(state).get(geometry.slot) === null || undefined,',
    replacement: '    retire: undefined,',
  },
  {
    id: 'display-stage.load-movie-omv-only',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description:
      'OMV resolver 0x61db90 tries only <name>.omv, never the extensionless name',
    target: "  const source = state.files.get(basename + '.omv');",
    replacement: '  const source = state.files.get(basename);',
  },
  {
    id: 'display-stage.preload-movie-dedup',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description: 'A second preloadMovie call must not replace the pending speculative load',
    target: '  if (state.preloadedMovie) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'display-stage.screen-effect-affectall-target',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description:
      'Screen effects with affectAll must target sceneLayers, otherwise stageContent (signed routing at 0x61fe60)',
    target: '    (effectState.affectAll ? state.sceneLayers : state.stageContent) ?? state.sceneLayers;',
    replacement: '    (effectState.affectAll ? state.stageContent : state.sceneLayers) ?? state.sceneLayers;',
  },
  {
    id: 'display-stage.render-color-byte-wrap',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description:
      'Animated screen color values keep only the low byte (movzx at 0x61fd9c), wrapping instead of clamping',
    target: '        const clamped = prop >= 3 && prop <= 13 ? Math.trunc(v) & 0xff : Math.trunc(v);',
    replacement: '        const clamped = prop >= 3 && prop <= 13 ? Math.trunc(v) : Math.trunc(v);',
  },
  {
    id: 'display-stage.apply-outgoing-retention',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/stage',
    description:
      'During a timed wipe the retired effect layer moves to the outgoing page instead of being removed',
    target: "      if (outgoing && 'layer' in previous) outgoing.append(previous.layer);",
    replacement: "      if (false) outgoing.append(previous.layer);",
  },
  {
    id: 'cursor.effective-bound-exclusive',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'display/cursor',
    description:
      'Script cursor number equal to CNT must fall back to arrow (-1) (jle at 0x68cf39 in updater 0x68cf29)',
    target: '  return no >= 0 && no < table.count ? no : -1;',
    replacement: '  return no >= 0 && no <= table.count ? no : -1;',
  },
  {
    id: 'cursor.hide-boundary-inclusive',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'display/cursor',
    description:
      'Timed cursor hide must trigger at exact hide-time equality (signed jge hides at 0x68cf07..0x68cf18)',
    target: '  if (now - (state.mouseCursorLastMoveAt ?? now) >= hideTime) return true;',
    replacement: '  if (now - (state.mouseCursorLastMoveAt ?? now) > hideTime) return true;',
  },
  {
    id: 'cursor.keyboard-shortcut-clamp-256',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'player/input',
    description:
      'Keyboard SHORTCUT scan count must clamp to 256 loader entries (0x69a64a in bank 0x632ce0)',
    target:
      "  const count = configIntPrefix(config.get('SHORTCUT.CNT'), 0);\n  for (let index = 0; index < Math.min(count, 256); index++) {",
    replacement:
      "  const count = configIntPrefix(config.get('SHORTCUT.CNT'), 0);\n  for (let index = 0; index < count; index++) {",
  },
  {
    id: 'cgtable.code-exist-clamp-5',
    file: 'src/formats/siglus/cgtable.ts',
    area: 'formats/cgtable',
    description: 'CGTABLE2 codeExistCnt must clamp to codes[0..4] (0x68a008..0x68a215)',
    target: '      const codeExistCnt = Math.min(5, Math.max(0, view.getInt32(off + 56, true)));',
    replacement: '      const codeExistCnt = Math.max(0, view.getInt32(off + 56, true));',
  },
  {
    id: 'cgtable.byname-first-wins',
    file: 'src/formats/siglus/cgtable.ts',
    area: 'formats/cgtable',
    description:
      'CGTABLE byName must keep the first entry for a duplicate name (insert skip at 0x68a6ca)',
    target:
      '    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), flagNo);',
    replacement: '    if (name) byName.set(name.toLowerCase(), flagNo);',
  },
  {
    id: 'tonecurve.adjustment-clamp',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'formats/tonecurve',
    description: 'Tone curve mode-1 adjustment must clamp to [-100,0] percent (0x5c50ab)',
    target: '    const percent = 100 + Math.max(-100, Math.min(0, adjustment));',
    replacement: '    const percent = 100 + Math.max(-100, adjustment);',
  },
  {
    id: 'effect.clamp-wipecopy-setne',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description:
      'Effect props 31/32 (wipe_copy/wipe_erase) must store only 0|1 via setne (0x54e2c6..0x54e2cc)',
    target: '  if (prop === 31 || prop === 32) return raw !== 0 ? 1 : 0;',
    replacement: '  if (prop === 31 || prop === 32) return raw;',
  },
  {
    id: 'display.object-clip-inset-right',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'display/object',
    description:
      'Static clip inset right must be width-right, not the raw right edge (siglusApplyObjectClip)',
    target:
      '    element.style.clipPath = `inset(${Math.max(0, top)}px ${Math.max(0, width - right)}px ${Math.max(0, height - bottom)}px ${Math.max(0, left)}px)`;',
    replacement:
      '    element.style.clipPath = `inset(${Math.max(0, top)}px ${Math.max(0, right)}px ${Math.max(0, height - bottom)}px ${Math.max(0, left)}px)`;',
  },
  // --- objcore (06-contracts-object-core): stage.object core transforms/
  // color/clip/init pinned in tests/siglus-contracts-object-core.test.mjs ---
  {
    id: 'objcore.init-param-tr-255',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'object.init_param (37 -> 0x5f5730) resets transparency to 255 at +0x7ac (0x5f61ef), not 0',
    target: '  object.transparency = 255;',
    replacement: '  object.transparency = 0;',
  },
  {
    id: 'objcore.init-param-mask-minus1',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'object.init_param resets mask to -1 at +0x9b8 (0x5f670d), not 0',
    target: '  object.mask = -1;',
    replacement: '  object.mask = 0;',
  },
  {
    id: 'objcore.free-resource-type-zero',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'object.free (36 -> 0x5f5100) clears type +0x1ac at 0x5f5120, not type 2',
    target: '  object.type = 0;',
    replacement: '  object.type = 2;',
  },
  {
    id: 'objcore.free-text-size-12',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'object.free resets moji size to 12 at 0x5f5131, not 0',
    target: '    object.text.size = 12;',
    replacement: '    object.text.size = 0;',
  },
  {
    id: 'objcore.set-pos-z-preserved',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'set_pos 2-arg form (0x55972b edi=0) leaves z at +0x408 untouched, not zeroed',
    target: 'const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: 'const nextZ = args.length >= 3 ? n(2) | 0 : 0;',
  },
  {
    id: 'objcore.set-scale-z-conditional',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'set_scale 2-arg form (0x559a25) leaves scale_z at its prior value, not arg2 default 0',
    target: 'if (args.length >= 3) object.scaleZ = n(2) | 0;',
    replacement: 'object.scaleZ = n(2) | 0;',
  },
  {
    id: 'objcore.set-rotate-z-conditional',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'set_rotate 2-arg form (0x559b23) leaves rotate_z untouched, not zeroed',
    target: 'if (args.length >= 3) object.rotateZ = n(2) | 0;',
    replacement: 'object.rotateZ = n(2) | 0;',
  },
  {
    id: 'objcore.set-center-z-conditional',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'set_center 2-arg form (0x559829) leaves center_z untouched, not zeroed',
    target: 'if (args.length >= 3) object.centerZ = n(2) | 0;',
    replacement: 'object.centerZ = n(2) | 0;',
  },
  {
    id: 'objcore.set-center-rep-z-conditional',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description: 'set_center_rep 2-arg form (0x559927) leaves center_rep_z untouched',
    target: 'if (args.length >= 3) object.centerRepZ = n(2) | 0;',
    replacement: 'object.centerRepZ = n(2) | 0;',
  },
  {
    id: 'objcore.set-clip-bounds-order',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'set_clip (160 -> 0x559c8e) stores arg2..arg5 to +0x648/+0x674/+0x6a0/+0x6cc in order',
    target: 'object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement: 'object.clip = [Number(Boolean(n(0))), n(2) | 0, n(1) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'objcore.copy-self-reset',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'copy (41 -> 0x55ba3b) inits the target before resolving the source, so self-copy resets',
    target: 'if (object && object !== page.get(id!)) {',
    replacement: 'if (object) {',
  },
  {
    id: 'objcore.tr-rep-resize-prunes-eve',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'object/core',
    description:
      'tr_rep resize (141 -> 0x561640) destroys truncated slot eve structs at the boundary',
    target:
      "if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= size) object.intEvents?.delete(key);",
    replacement:
      "if (key.startsWith('tr_rep:') && Number(key.slice(7)) > size) object.intEvents?.delete(key);",
  },
  {
    id: 'objcore.z-rep-eve-resize-prunes-eve',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'z_rep_eve resize (114 via 0x55dea0) destroys truncated slot events at the boundary',
    target:
      "if (key.startsWith('z_rep:') && Number(key.slice(6)) >= count) object.intEvents?.delete(key);",
    replacement:
      "if (key.startsWith('z_rep:') && Number(key.slice(6)) > count) object.intEvents?.delete(key);",
  },
  {
    id: 'objcore.z-rep-resize-prunes-eve',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'z_rep resize (110 via 0x55d9f0) truncates the shared +0xb54 vector incl. eve structs',
    target:
      "if (key.startsWith('z_rep:') && Number(key.slice(6)) >= offsets.length)",
    replacement:
      "if (key.startsWith('z_rep:') && Number(key.slice(6)) > offsets.length)",
  },
  {
    id: 'objcore.dst-clip-eve-edge',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'dst_clip eve 105..108 read clip[edge+1] (lea +0x644..+0x6c8), not clip[edge]',
    target: '      () => clip[edge + 1]!,',
    replacement: '      () => clip[edge]!,',
  },
  {
    id: 'objcore.scale-eve-from-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'scale_x eve (67 -> 0x55a478, value +0x53c) defaults its from-value to the 1000 init scale',
    target: 'const previousScale = object.scale ?? ([1000, 1000] as const);',
    replacement: 'const previousScale = object.scale ?? ([0, 0] as const);',
  },
  {
    id: 'objcore.intevent-turn-mode-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'intEvent loop (op1/8 -> 0x5d2100) is mode 1 and turn (op2/9 -> 0x5d2140) is mode 2',
    target: 'mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: 'mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'objcore.intevent-set-explicit-from',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'intEvent set with arg5 stores it as the from-value (0x55db90 arg vector), not the base',
    target: "    const {\n      target,\n      duration,\n      delay: waitDelay,\n      easing,\n      from,\n    } = parseIntEventSetArgs(args, named, getVal);",
    replacement: "    const {\n      target,\n      duration,\n      delay: waitDelay,\n      easing,\n    } = parseIntEventSetArgs(args, named, getVal);\n    const from = getVal();",
  },
  {
    id: 'objcore.all-eve-end-clears-events',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'all_eve.end (91.0 -> 0x5fff20) clears every intEvent channel, preserving base values',
    target: '  object.opacityElapsed = undefined;\n  object.intEvents?.clear();\n}',
    replacement: '  object.opacityElapsed = undefined;\n}',
  },
  {
    id: 'objcore.patno-eve-from',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'patno eve (90 -> 0x55a297, value +0x374) reads the current pattern as its from-value',
    target: 'if (command === 90) return object.pattern;',
    replacement: 'if (command === 90) return 0;',
  },
  {
    id: 'objcore.blend-clamp-4',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description: 'blend setter 0x558d10 clamps to [0,4] (cmovg at 0x558d2f), not [0,255]',
    target: '? Math.min(4, Math.max(0, raw))',
    replacement: '? Math.min(255, Math.max(0, raw))',
  },
  {
    id: 'objcore.tonecurve-default-minus1',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description: 'tonecurve_no getter defaults to -1 (0x5f671d), not 0',
    target: 'return object.tonecurveNo ?? -1;',
    replacement: 'return object.tonecurveNo ?? 0;',
  },
  {
    id: 'objcore.mask-default-minus1',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description: 'mask getter defaults to -1 (0x5f670d), not 0',
    target: 'return object.mask ?? -1;',
    replacement: 'return object.mask ?? 0;',
  },
  {
    id: 'objcore.color-rate-clamp-255',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description: 'color_rate setter 0x558c50 clamps to [0,255], not 128',
    target:
      '      const next = Math.min(255, Math.max(0, Number(value) | 0));\n      if ((cp.colorRate ?? 0) !== next) {',
    replacement:
      '      const next = Math.min(128, Math.max(0, Number(value) | 0));\n      if ((cp.colorRate ?? 0) !== next) {',
  },
  {
    id: 'objcore.scale-prop-default-1000',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description:
      'scale_x/scale_y property getters default to 1000 (0x5f5bd7), not 0',
    target: 'return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];',
    replacement: 'return (object.scale ?? [0, 0])[property === 12 ? 0 : 1];',
  },
  {
    id: 'objcore.tr-rep-prop-oob-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'object/core',
    description:
      'tr_rep property OOB reads push 0 (bound leaf 0x561710), not the 255 slot default',
    target: 'return idx >= 0 && idx < limit ? (trs[idx] ?? 255) : 0;',
    replacement: 'return idx >= 0 && idx < limit ? (trs[idx] ?? 255) : 255;',
  },
  {
    id: 'objcore.eval-mode0-expiry-boundary',
    file: 'src/engines/siglus/object-events.ts',
    area: 'object/core',
    description:
      'evalObjectIntEvent mode 0 expires at t == duration (0x5d3d40), not only past it',
    target: 'if (ev.mode === 0 && t >= ev.duration) return undefined;',
    replacement: 'if (ev.mode === 0 && t > ev.duration) return undefined;',
  },
  {
    id: 'objcore.eval-ease-in-quadratic',
    file: 'src/engines/siglus/object-events.ts',
    area: 'object/core',
    description:
      'evalObjectIntEvent easing 1 is quadratic (0x5d3de4 path), not linear',
    target:
      'return siglusTruncateInt32((delta * t * t) / ev.duration / ev.duration + ev.from);',
    replacement: 'return siglusTruncateInt32((delta * t) / ev.duration + ev.from);',
  },
  {
    id: 'objcore.copy-int-events-deep',
    file: 'src/engines/siglus/object-events.ts',
    area: 'object/core',
    description:
      'copy (0x5f9b80) deep-copies intEvent structs; sharing them leaks target writes',
    target:
      'intEvents: object.intEvents && new Map([...object.intEvents].map(([k, v]) => [k, {...v}])),',
    replacement:
      'intEvents: object.intEvents && new Map([...object.intEvents].map(([k, v]) => [k, v])),',
  },
  {
    id: 'objcore.prune-expiry-boundary',
    file: 'src/engines/siglus/object-events.ts',
    area: 'object/core',
    description:
      'pruneExpiredSiglusObjectEvents drops mode-0 events at elapsed == duration+delay',
    target: 'if (elapsed >= ev.duration + ev.delay) object.intEvents.delete(key);',
    replacement: 'if (elapsed > ev.duration + ev.delay) object.intEvents.delete(key);',
  },
  {
    id: 'objmedia.button-state-select-code',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_button_select stores state 3 at +0x34c (0x55c4fb), not normal',
    target: "object.buttonState = 'select';",
    replacement: "object.buttonState = 'normal';",
  },
  {
    id: 'objmedia.button-pushkeep-trunc',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_button_push_keep stores the raw dword at +0x348 (0x55c4aa)',
    target: 'object.pushKeep = argNumber(args, 0) | 0;',
    replacement: 'object.pushKeep = argNumber(args, 0);',
  },
  {
    id: 'objmedia.button-group-negative-minus1',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'get_button_group_no returns -1 when the count was cleared (0x602570)',
    target: 'return raw < 0 ? -1 : raw;',
    replacement: 'return raw;',
  },
  {
    id: 'objmedia.button-action-default-minus1',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Reset action_no defaults to -1 at +0x2bc in leaf 0x602380, not 0',
    target: 'return object?.button?.actionNo ?? -1;',
    replacement: 'return object?.button?.actionNo ?? 0;',
  },
  {
    id: 'objmedia.button-hit-count-boundary',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Hit query rejects action_no == BUTTON_ACTION count (jle at 0x55c548)',
    target:
      'if (actionNo !== undefined && (actionNo < 0 || actionNo >= buttonActionCountOf(state))) return 0;',
    replacement:
      'if (actionNo !== undefined && (actionNo < 0 || actionNo > buttonActionCountOf(state))) return 0;',
  },
  {
    id: 'objmedia.button-result-touch-gate',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Result query returns 0 when the MWND touch gate byte is clear (0x602810)',
    target: 'if (!state.mwndBtnTouchEnabled) return 0;',
    replacement: 'if (false) return 0;',
  },
  {
    id: 'objmedia.button-call-empty-clears',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_button_call with an empty command clears the call (0x602490)',
    target: 'object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;',
    replacement: 'object.buttonCall = {scene, command: cmdName};',
  },
  {
    id: 'objmedia.gan-start-loop-flag',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'start_gan stores the loop byte at GAN +0x33 (0x6923cf), not false',
    target: 'loop: (argNumber(args, 1) | 0) !== 0,',
    replacement: 'loop: false,',
  },
  {
    id: 'objmedia.gan-load-clears-sequence',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'load_gan clears playback via 0x691ea0 before loading (0x55c922)',
    target: "object.gan = {file: String(args[0] ?? '')};",
    replacement:
      "object.gan = {file: String(args[0] ?? ''), sequence: object.gan?.sequence, loop: object.gan?.loop, started: object.gan?.started};",
  },
  {
    id: 'objmedia.movie-time-signed-remainder',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'get_movie_time is the signed idiv remainder (0x55c2cb), not Euclidean',
    target: 'return (movie.rawTime | 0) % duration;',
    replacement: 'return (((movie.rawTime | 0) % duration) + duration) % duration;',
  },
  {
    id: 'objmedia.movie-autofree-setne',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_movie_auto_free stores setne(arg) at +0x269 (0x55c344)',
    target: '}).autoFree = Boolean(\n    argNumber(args, 0),\n  );',
    replacement: '}).autoFree = Boolean(argNumber(args, 0) === 0);',
  },
  {
    id: 'objmedia.movie-seek-trunc',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_movie_seek stores a truncating dword at +0x15f8 (0x55c284)',
    target: 'object.movie?.seek(argNumber(args, 0) | 0);',
    replacement: 'object.movie?.seek(argNumber(args, 0));',
  },
  {
    id: 'objmedia.emote-slot-upper-bound',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_emote_slot rejects index 8 via unsigned cmp edi,7 (0x6005d6)',
    target: 'if (idx < 0 || idx > 7) return;',
    replacement: 'if (idx < 0 || idx > 8) return;',
  },
  {
    id: 'objmedia.emote-rep-y-default',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'emote_rep_y defaults to 0 at +0x298 (0x55c872), not -1',
    target: 'return object.emoteRepY ?? 0;',
    replacement: 'return object.emoteRepY ?? -1;',
  },
  {
    id: 'objmedia.emote-create-short-visible',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Short create_emote leaves disp at the init default false (0x55b652)',
    target: 'object.visible = args.length > 3 ? en(3) !== 0 : false;',
    replacement: 'object.visible = args.length > 3 ? en(3) !== 0 : true;',
  },
  {
    id: 'objmedia.string-param-shadowmode-default',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Short set_string_param defaults shadowMode to -1 (0x55bbb8)',
    target: 'object.text.shadowMode = longForm ? n(6) | 0 : -1;',
    replacement: 'object.text.shadowMode = longForm ? n(6) | 0 : 0;',
  },
  {
    id: 'objmedia.string-param-spacex-minargs',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_string_param stores spaceX from arg 1 onward (0x55bcde)',
    target: 'if (args.length >= 2) object.text.spaceX = n(1) | 0;',
    replacement: 'if (args.length >= 3) object.text.spaceX = n(1) | 0;',
  },
  {
    id: 'objmedia.number-value-change-rebuild',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_number stores the new value at +0x1f0 (0x55bd42) and rebuilds',
    target: 'if (spec.value !== nextVal) {',
    replacement: 'if (false) {',
  },
  {
    id: 'objmedia.weather-typeb-ignores-id6',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Type B ignores named id 6 (table entry 0x55c158 continues), keeps id 5',
    target: '(command === 131 && id === 6)',
    replacement: '(command === 131 && id === 5)',
  },
  {
    id: 'objmedia.weather-mode-swap',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'set_weather_param_type_a sets mode 1 at +0x20c (0x55bf9d), type B sets 2',
    target: 'weather.mode = command === 130 ? 1 : 2;',
    replacement: 'weather.mode = command === 130 ? 2 : 1;',
  },
  {
    id: 'objmedia.weather-clock-restart',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'object/media',
    description: 'Weather handlers restart the spawn clock via 0x6055c0 (0x55bfd0)',
    target: "  weather.started = now;\n}",
    replacement: "  weather.started = weather.started;\n}",
  },
  {
    id: 'objmedia.weather-wrap-negative',
    file: 'src/engines/siglus/weather.ts',
    area: 'object/media',
    description: 'Cartesian draw wraps negative drift back into the stage (0x605f80)',
    target: 'return value > 0 ? value % size : size - (-value % size);',
    replacement: 'return value % size;',
  },
  {
    id: 'objmedia.weather-cut-zero-period',
    file: 'src/engines/siglus/weather.ts',
    area: 'object/media',
    description: 'Cut selector mode 1 with period 0 yields cut 0, not the range low',
    target: 'return period > 0 ? lo + Math.trunc((count * (t % period)) / period) : 0;',
    replacement: 'return period > 0 ? lo + Math.trunc((count * (t % period)) / period) : lo;',
  },
  {
    id: 'objmedia.emoji-negative-overflow-guard',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'object/media',
    description: 'Emoji digit accumulation rejects int32-negative overflow (0x65b390)',
    target: 'if (digits > 0 && num >= 0) {',
    replacement: 'if (digits > 0) {',
  },
  {
    id: 'objmedia.hanging-indent-nesting',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'object/media',
    description: 'Repeated line-head openers deepen hanging indent (0x5ee9aa chain)',
    target: '} else if (state.indentMoji === code) {\n      state.indentCnt++;',
    replacement: '} else if (state.indentMoji === code) {\n      state.indentCnt--;',
  },
  // --- syscomcfg (08-contracts-syscom-config): root-63 config/playback/
  // volume/sound_onoff/voice/koe_mode/jitan/font/screen/cursor-hide/
  // dialog-confirm/extra switches pinned in
  // tests/siglus-contracts-syscom-config.test.mjs (dispatcher 0x569f60,
  // jump table 0x56db3c, clamp leaf 0x54ef90) ---
  {
    id: 'syscomcfg.fullscreen-arg-gate',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_fullscreen (4 -> 0x56c1f6) acts only on arg 0/1; other args hit the success tail with no state change',
    target: '      if (arg !== 0 && arg !== 1) return 0;',
    replacement: '      if (false) return 0;',
  },
  {
    id: 'syscomcfg.auto-char-reset-raw',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_auto_char_wait (52 -> 0x56cc1b) jmps into the set tail at 0x56cbfb, so the cfg value clamps [0..500]',
    target:
      '      Math.max(\n        0,\n        Math.min(\n          playbackLimits.autoCharacterWait,\n          member === 51 ? n(0) : state.playbackDefaults.autoCharacterWait,\n        ),\n      ),',
    replacement:
      '      member === 51\n        ? Math.max(0, Math.min(playbackLimits.autoCharacterWait, n(0)))\n        : state.playbackDefaults.autoCharacterWait,',
  },
  {
    id: 'syscomcfg.auto-min-reset-raw',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_auto_min_wait (55 -> 0x56cc65) jmps into the set tail at 0x56cc45, so the cfg value clamps [0..5000]',
    target:
      '      Math.max(\n        0,\n        Math.min(\n          playbackLimits.autoMinimumWait,\n          member === 54 ? n(0) : state.playbackDefaults.autoMinimumWait,\n        ),\n      ),',
    replacement:
      '      member === 54\n        ? Math.max(0, Math.min(playbackLimits.autoMinimumWait, n(0)))\n        : state.playbackDefaults.autoMinimumWait,',
  },
  {
    id: 'syscomcfg.msg-speed-reset-clamp',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_message_speed (47 -> 0x56cb75) copies cfg+0xf838 RAW, unlike the clamped set (46)',
    target: '        : state.playbackDefaults.messageSpeed,',
    replacement:
      '        : Math.max(0, Math.min(playbackLimits.messageSpeed, state.playbackDefaults.messageSpeed)),',
  },
  {
    id: 'syscomcfg.duck-reset-clamp',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_voice_duck_level (95 -> 0x56c797) copies cfg+0xf7d8 RAW, unlike the clamped set (94)',
    target: '        : state.playbackDefaults.voiceDuckLevel,',
    replacement: '        : Math.max(0, Math.min(255, state.playbackDefaults.voiceDuckLevel)),',
  },
  {
    id: 'syscomcfg.koe-init-raw-copy',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_koe_mode (149 -> 0x56c823) copies cfg+0xf858 raw with no {0,1,2} re-clamp (field preset 0 at 0x695874)',
    target: "state.voiceMode = configIntPrefix(state.game?.config?.get('CONFIG.KOE_MODE'), 0);",
    replacement: 'state.voiceMode = 0;',
  },
  {
    id: 'syscomcfg.voice-speed-clamp-max',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_voice_speed (152 -> 0x56caf8) clamps [100..300] via leaf 0x54ef90 (ecx=0x64, push 0x12c)',
    target: 'Math.max(100, Math.min(300, n(0) | 0))',
    replacement: 'Math.max(100, Math.min(500, n(0) | 0))',
  },
  {
    id: 'syscomcfg.voice-speed-reset-preset',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_voice_speed (162 -> 0x56cb21) copies cfg+0xf854 preset 100 (0x69586a), not 300',
    target: '    state.voiceSpeedRate = member === 152 ? Math.max(100, Math.min(300, n(0) | 0)) : 100;',
    replacement:
      '    state.voiceSpeedRate = member === 152 ? Math.max(100, Math.min(300, n(0) | 0)) : 300;',
  },
  {
    id: 'syscomcfg.jitan-reset-clears',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_voice_speed_switch (154/157/160 -> 0x56ca31..) copies cfg preset byte 0 (+0xf850..52), clearing the switch',
    target: '    state.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : false;',
    replacement: '    state.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : true;',
  },
  {
    id: 'syscomcfg.volume-reset-forward',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init volume levels (40/24/27/30/33/264 -> 0x56c47e..) forward undefined so audio restores the cfg dword',
    target: '      state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement: '      state.audio.setLevel(kind, member === set ? n(0) : 0);',
  },
  {
    id: 'syscomcfg.sound-switch-reset-forward',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init sound onoff (101..105/267 -> 0x56c52f..) forwards undefined so audio restores the cfg byte',
    target: '      state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));',
    replacement: '      state.audio.setEnabled(kind, member === reset ? false : Boolean(n(0)));',
  },
  {
    id: 'syscomcfg.sound-onoff-init-true',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_sound_onoff (281 -> 0x56c5d1) writes byte 1 at +0xed+ch, not 0',
    target: '    state.audio.setSoundEnabled(n(0), member === 280 ? Boolean(n(1)) : true);',
    replacement: '    state.audio.setSoundEnabled(n(0), member === 280 ? Boolean(n(1)) : false);',
  },
  {
    id: 'syscomcfg.font-bold-setne',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description: 'set_font_bold (296 -> 0x56d3eb) stores setne(arg), so 5 reads back 1',
    target: '    state.messageFont.bold = Boolean(n(0));',
    replacement: '    state.messageFont.bold = n(0) === 1;',
  },
  {
    id: 'syscomcfg.font-shadow-raw',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_font_shadow (297 -> 0x56d43a) stores the raw dword at +0x138, negatives included',
    target: '    state.messageFont.shadow = n(0) | 0;',
    replacement: '    state.messageFont.shadow = Math.max(0, n(0) | 0);',
  },
  {
    id: 'syscomcfg.font-search-exact',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'check_font_name (285 -> 0x56d389) exact-searches the registered font list (leaf 0x53df10), case-sensitive',
    target: 'font.name === s(0)',
    replacement: 'font.name.toLowerCase() === s(0).toLowerCase()',
  },
  {
    id: 'syscomcfg.dialog-init-preset',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_dialog_confirm (108 -> 0x56d08d) copies cfg byte +0x145f4 whose preset word is 1 (0x696189)',
    target: '    state.dialogConfirmEnabled = member === 80 ? Boolean(n(0)) : true;',
    replacement: '    state.dialogConfirmEnabled = member === 80 ? Boolean(n(0)) : false;',
  },
  {
    id: 'syscomcfg.cursor-hide-time-trunc',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_mouse_cursor_hide_time (317 -> 0x56ccd8) stores the int32 dword at +0x150 (truncation)',
    target: '    state.mouseCursorHideTime = member === 317 ? n(0) | 0 : undefined;',
    replacement: '    state.mouseCursorHideTime = member === 317 ? n(0) : undefined;',
  },
  {
    id: 'syscomcfg.local-switch-default-field',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'get_local_extra_switch (301 -> leaf 0x66cbe0) falls back to field 2 default_onoff of SYSCOMMENU.LOCAL_EXTRA_SWITCH.%03d',
    target: '      return state.localExtraSwitches.get(idx) ?? cfgField(2);',
    replacement: '      return state.localExtraSwitches.get(idx) ?? cfgField(1);',
  },
  {
    id: 'syscomcfg.local-switch-set-bound',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_local_extra_switch (300 -> 0x56a461) bounds idx unsigned <=3 (cmp 3, ja success)',
    target:
      '      if (idx >= 0 && idx <= 3) state.localExtraSwitches.set(idx, Number(Boolean(n(1))));',
    replacement:
      '      if (idx >= 0 && idx <= 4) state.localExtraSwitches.set(idx, Number(Boolean(n(1))));',
  },
  {
    id: 'syscomcfg.local-mode-value-raw',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_local_extra_mode (23 -> 0x56a564) stores the raw dword at +0x34+8*idx, not a boolean',
    target: '      if (idx >= 0 && idx <= 3) state.localExtraModeValues.set(idx, n(1) | 0);',
    replacement:
      '      if (idx >= 0 && idx <= 3) state.localExtraModeValues.set(idx, Number(Boolean(n(1))));',
  },
  {
    id: 'syscomcfg.local-mode-default-field',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'get_local_extra_mode (57 -> 0x56a587) falls back to field 2 default_value of SYSCOMMENU.LOCAL_EXTRA_MODE.%03d',
    target: '      return state.localExtraModeValues.get(idx) ?? cfgField(2);',
    replacement: '      return state.localExtraModeValues.get(idx) ?? cfgField(0);',
  },
  {
    id: 'syscomcfg.global-switch-get-bound',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'get_global_extra_switch (17 -> 0x56cf96) bounds slot signed < vector size 4 (preset CNT at 0x695b04) else 0',
    target:
      '      return Number(slot >= 0 && slot <= 3 ? globalExtraSwitchOf(state, slot) : false);',
    replacement:
      '      return Number(slot >= 0 && slot <= 4 ? globalExtraSwitchOf(state, slot) : false);',
  },
  {
    id: 'syscomcfg.global-mode-set-raw',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_global_extra_mode (164 -> 0x56cfba) stores the raw dword in the +0x188 vector, not a boolean',
    target: '      if (member === 164) map.set(idx, n(1) | 0);',
    replacement: '      if (member === 164) map.set(idx, Number(Boolean(n(1))));',
  },
  {
    id: 'syscomcfg.object-disp-set-setne',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_object_disp_flag (189 -> 0x56ce7b) stores setne(arg) byte in the +0x170 vector',
    target: '      if (member === 189) map.set(idx, Number(Boolean(n(1))));',
    replacement: '      if (member === 189) map.set(idx, n(1) | 0);',
  },
  {
    id: 'syscomcfg.system-extra-count-max',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'SYSTEM.EXTRA_INT_VALUE.CNT loader-validates [0..256] inclusive (0x69a3ea push 0x100, leaf 0x6a2d80); 256 admits idx 255',
    target: '  return cnt >= 0 && cnt <= 256 ? cnt : 0;',
    replacement: '  return cnt >= 0 && cnt < 256 ? cnt : 0;',
  },
  {
    id: 'syscomcfg.init5-clears-local-mode',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'init_syscom_flag (5 -> leaf 0x66b460) restores local extra mode state from cfg, clearing runtime values',
    target: '    state.localExtraModeValues?.clear();',
    replacement: '    void 0;',
  },
  {
    id: 'syscomcfg.state-auto-char-limit',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'playbackLimits.autoCharacterWait is the native clamp 500 (push 0x1f4 at 0x56cbfb, leaf 0x54ef90)',
    target: '  messageSpeed: 100,\n  autoCharacterWait: 500,\n  autoMinimumWait: 5000,',
    replacement: '  messageSpeed: 100,\n  autoCharacterWait: 1000,\n  autoMinimumWait: 5000,',
  },
  {
    id: 'syscomcfg.state-duck-limit',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'playbackLimits.voiceDuckLevel is the native clamp 255 (push 0xff at 0x56c75c, leaf 0x54ef90)',
    target: '  autoMinimumWait: 5000,\n  voiceDuckLevel: 255,',
    replacement: '  autoMinimumWait: 5000,\n  voiceDuckLevel: 100,',
  },
  {
    id: 'syscomcfg.state-init-autochar-preset',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'siglusInitDefaults autoCharacterWait preset is 70 (cfg+0xf840 preset at 0x695835 remapped to runtime defaults)',
    target: '      autoCharacterWait: 70,',
    replacement: '      autoCharacterWait: 700,',
  },
  {
    id: 'syscomcfg.state-init-shadow-range',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'player/syscom',
    description:
      'CONFIG.FONT.SHADOW loader-validates unsigned 0..3 else preset 2 (stored at 0x69b182 region)',
    target: '    fontShadow: shadowValue >= 0 && shadowValue <= 3 ? shadowValue : 2,',
    replacement: '    fontShadow: shadowValue >= 0 && shadowValue <= 9 ? shadowValue : 2,',
  },
  // --- syscomsaves (09-contracts-syscom-saves): root-63 save/load/quick/
  // inner/end slot addressing over the unified space, title/comment/
  // append/custom-value getters, newest scans, SYSCOMMENU availability,
  // and the 228/235/242 return/end confirms pinned in
  // tests/siglus-contracts-syscom-saves.test.mjs (dispatcher 0x569f60,
  // getter 0x65cf60, exist 0x65d000, leaves 0x66bc70..0x66caa0) ---
  {
    id: 'syscomsaves.unified-total-excludes-end',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Unified total is SAVE+QUICK+END (getter 0x65cf83..0x65cf8f c000 counts all three fields); dropping END makes the end slot unreachable',
    target: "const total = saveCnt + quickCnt + siglusSaveCount(state, 'END_SAVE.CNT', 0, 1);",
    replacement: 'const total = saveCnt + quickCnt;',
  },
  {
    id: 'syscomsaves.unified-bound-inclusive',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Unified getter fails when total <= abs (jle at 0x65cf97 / 0x660d76); an inclusive bound admits abs == total',
    target: '  const abs = absRaw | 0;\n  if (abs < 0 || abs >= total) return undefined;',
    replacement: '  const abs = absRaw | 0;\n  if (abs < 0 || abs > total) return undefined;',
  },
  {
    id: 'syscomsaves.quick-offset-quick-count',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Quick forms add SAVE.CNT (+0x1482c) before the unified check (0x66bf7f, 0x56b7b0), not QUICK_SAVE.CNT',
    target:
      "return siglusUnifiedSlot(state, ((rel | 0) + siglusSaveCount(state, 'SAVE.CNT', 10, 10000)) | 0);",
    replacement:
      "return siglusUnifiedSlot(state, ((rel | 0) + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000)) | 0);",
  },
  {
    id: 'syscomsaves.newest-tie-strict',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Compare leaf 0x65c760 accepts on greater-or-equal (exact tie keeps the later slot); strict > keeps the earlier slot',
    target: '(timestamp === bestTimestamp && title >= bestTitle)',
    replacement: '(timestamp === bestTimestamp && title > bestTitle)',
  },
  {
    id: 'syscomsaves.newest-save-bound-total',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Overall save scan 0x6b2630 bounds by SAVE.CNT only (cmp +0x1482c at 0x6b2666); bounding by the unified total admits quick-range strays',
    target:
      "const bound = base === 0 ? saveCnt : saveCnt + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000);",
    replacement:
      "const bound = base === 0 ? saveCnt + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000) : saveCnt + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000);",
  },
  {
    id: 'syscomsaves.parse-int32-no-wrap',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      '%d leaf 0x6be110 accumulates and sign-applies in int32 (imul wrap at 0x6be262): 4294967296 parses to 0 and passes validation',
    target: '  return Math.imul(acc, sign);',
    replacement: '  return acc * sign;',
  },
  {
    id: 'syscomsaves.count-max-exclusive',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Validator 0x6a2d80 accepts min <= val <= max inclusive (push 0x64 for INNER_SAVE.CNT admits 100); exclusive max retains the preset',
    target: '  return val >= min && val <= max ? val : preset;',
    replacement: '  return val >= min && val < max ? val : preset;',
  },
  {
    id: 'syscomsaves.ranged-quick-found-accepts',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/syscom',
    description:
      'Ranged quick 0x65d130 skips found slots (getter success jne at 0x65d1d8) and returns the last missing; accepting found slots returns the last slot',
    target: '      if (addr && addr[0].get(addr[1])) continue;\n      newest = slot;',
    replacement: '      newest = slot;',
  },
  {
    id: 'syscomsaves.save-menu-gate-restored',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Save leaves 0x66bc70/0x66bf30 read no SYSCOMMENU bytes (snapshot stack only); gating on SAVE enable blocks native writes',
    target:
      "    if (!state.savePoint) return 0;\n    // Native 0x56ad88 -> 0x66bc70 (save) & 0x56adf1 -> 0x66bf30 (quick_save,",
    replacement:
      "    if (!syscomMenuFlagsOf(state, 'SAVE')[1] || !state.savePoint) return 0;\n    // Native 0x56ad88 -> 0x66bc70 (save) & 0x56adf1 -> 0x66bf30 (quick_save,",
  },
  {
    id: 'syscomsaves.load-se-wipe-swap',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Load 256: arg2 is the SE.005 flag ([ebp+8] at 0x66bf04) and arg3 the LOAD.WIPE flag ([ebp+0xc] at 0x66beea); swapping them misroutes both',
    target:
      '      state.pendingLoadSound = Boolean(n(2));\n      state.pendingLoadWipe = args.length >= 4 && Boolean(n(3));\n      if (state.systemCallActive) {\n        state.selectedSave = save;\n        state.vm.returnFromHostScene();\n      } else loadSaveOf(state, save);\n    }\n    return 0;\n  }\n  for (const [index, [set, reset, get]]',
    replacement:
      '      state.pendingLoadSound = Boolean(n(3));\n      state.pendingLoadWipe = args.length >= 4 && Boolean(n(2));\n      if (state.systemCallActive) {\n        state.selectedSave = save;\n        state.vm.returnFromHostScene();\n      } else loadSaveOf(state, save);\n    }\n    return 0;\n  }\n  for (const [index, [set, reset, get]]',
  },
  {
    id: 'syscomsaves.load-confirm-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Load leaf 0x66be60 prompts cfg+0x1476c when arg1 and +0x19b are set (0x66beb3); IDNO cancels before wipe/SE/load queue',
    target:
      '      // LOAD.WIPE ([ebp+0xc] at 0x66beea / 0x66c1e9).\n      if (\n        n(1) &&\n        state.dialogConfirmEnabled &&\n        state.loadConfirm &&\n        !(await state.loadConfirm())\n      )\n        return 0;',
    replacement: '      // LOAD.WIPE ([ebp+0xc] at 0x66beea / 0x66c1e9).\n      if (false)\n        return 0;',
  },
  {
    id: 'syscomsaves.quick-save-uses-unified',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Quick_save adds SAVE.CNT (0x66bf7f) before the unified save leaf; using the raw index writes the ordinary map',
    target: '    const addr = member === 249 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));',
    replacement: '    const addr = unifiedSlot(n(0));',
  },
  {
    id: 'syscomsaves.end-exist-direct-map',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'End_exist 270 probes abs = arg0 + QUICK + SAVE through exist leaf 0x65d000 (0x56be0b); a direct end-map lookup breaks arg0=-1',
    target: '    return Number(Boolean(addr && addr[0].has(addr[1])));',
    replacement: '    return Number(state.endSaves.has(n(0) | 0));',
  },
  {
    id: 'syscomsaves.end-save-wrong-map',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'End_save leaf 0x66c370 writes the unified end index SAVE+QUICK via 0x66c230; writing the ordinary map loses the end slot',
    target:
      '    await writeSlotOf(state, state.endSaves, 0, {...state.savePoint, timestamp: Date.now()});\n    if (n(1)) await playSystemSoundOf(state, 4);',
    replacement:
      '    await writeSlotOf(state, state.saves, 0, {...state.savePoint, timestamp: Date.now()});\n    if (n(1)) await playSystemSoundOf(state, 4);',
  },
  {
    id: 'syscomsaves.inner-bound-inclusive',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Inner vector size check fails when size <= idx (jle at 0x56aede/0x56b064); an inclusive bound writes past INNER_SAVE.CNT',
    target: '    const valid = index >= 0 && index < count;',
    replacement: '    const valid = index >= 0 && index <= count;',
  },
  {
    id: 'syscomsaves.title-quick-receiver',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Title 179 reads the quick receiver (+SAVE.CNT at 0x56b9fa) and 78 the unified getter; swapping receivers cross-reads the maps',
    target:
      "  if (member === 78 || member === 179) return (member === 78 ? slot : quick)?.title ?? '';",
    replacement:
      "  if (member === 78 || member === 179) return (member === 78 ? quick : slot)?.title ?? '';",
  },
  {
    id: 'syscomsaves.append-dir-wrong-receiver',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Append_dir 320 reads the save record +0x28 (0x56b721); reading the quick record returns the wrong receiver field',
    target:
      "  if (member === 320) return slot ? (slot.appendDir ?? state.game.appendDir ?? '') : '';",
    replacement:
      "  if (member === 320) return slot ? (quick?.appendDir ?? state.game.appendDir ?? '') : '';",
  },
  {
    id: 'syscomsaves.save-count-68-preset',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Member 68 reads SAVE.CNT preset 10 (store imm at 0x696318, field +0x1482c at 0x56b157); a preset of 3 misreports absent keys',
    target: "  if (member === 68) return saveCountOf(state, 'SAVE.CNT', 10, 10000);",
    replacement: "  if (member === 68) return saveCountOf(state, 'SAVE.CNT', 3, 10000);",
  },
  {
    id: 'syscomsaves.newest-quick-base-zero',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Overall quick 170 offsets by SAVE.CNT with QUICK_SAVE.CNT steps (0x6b2725/0x6b2716); base 0 bounds by SAVE.CNT and misses high rel slots',
    target: "      member === 79 ? 0 : saveCountOf(state, 'SAVE.CNT', 10, 10000),",
    replacement: '      member === 79 ? 0 : 0,',
  },
  {
    id: 'syscomsaves.return-menu-wipe-arg',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Return_to_menu arg2 queues LOAD.WIPE ([ebp+8] at 0x66ca3f); reading arg1 (the SE.006 flag) misroutes the wipe',
    target:
      '    state.pendingLoadWipe = args.length >= 3 && Boolean(n(2));\n    if (n(1)) await playSystemSoundOf(state, 6);',
    replacement:
      '    state.pendingLoadWipe = args.length >= 3 && Boolean(n(1));\n    if (n(1)) await playSystemSoundOf(state, 6);',
  },
  {
    id: 'syscomsaves.return-sel-confirm-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Return_sel leaf 0x66c8f0 prompts cfg+0x147fc on arg0 (test cl 0x66c8fa); IDNO cancels before pop, wipe queue, and SE.007',
    target:
      '    if (n(0) && state.returnSelConfirm && !(await state.returnSelConfirm())) return 0;',
    replacement: '    if (false) return 0;',
  },
  {
    id: 'syscomsaves.return-menu-confirm-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Return_to_menu leaf 0x66c9a0 prompts cfg+0x147e4 on arg0 (test cl 0x66c9ce); IDNO cancels before the title transition',
    target:
      '    if (n(0) && state.returnMenuConfirm && !(await state.returnMenuConfirm())) return 0;',
    replacement: '    if (false) return 0;',
  },
  {
    id: 'syscomsaves.endgame-end-save-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'End_game leaf 0x66caa0 writes the end save via 0x66c230 when the snapshot stack is nonempty (cmp 0x66cb12); dropping it loses the end slot',
    target:
      "    if (\n      state.savePoint &&\n      saveCountOf(state, 'END_SAVE.CNT', 0, 1) > 0 &&\n      typeof state.writeSlot === 'function'\n    )\n      await writeSlotOf(state, state.endSaves, 0, {...state.savePoint, timestamp: Date.now()});",
    replacement:
      "    if (false)\n      await writeSlotOf(state, state.endSaves, 0, {...state.savePoint, timestamp: Date.now()});",
  },
  {
    id: 'syscomsaves.inner-load-confirm-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'Inner_load leaf 0x66c560 prompts cfg+0x1476c when arg1 and +0x19b are set (0x66c5b5); IDNO returns 0 before the load queue',
    target:
      '      // arg2=se_flag ([ebp+8] at 0x66c606), arg3=wipe_flag ([ebp+0xc] at 0x66c5ec).\n      if (\n        n(1) &&\n        state.dialogConfirmEnabled &&\n        state.loadConfirm &&\n        !(await state.loadConfirm())\n      )\n        return 0;',
    replacement: '      // arg2=se_flag ([ebp+8] at 0x66c606), arg3=wipe_flag ([ebp+0xc] at 0x66c5ec).\n      if (false)\n        return 0;',
  },
  {
    id: 'syscomsaves.end-load-confirm-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'End_load leaf 0x66c480 prompts cfg+0x1476c on arg0 with the +0x19b gate (0x66c4da); IDNO cancels before wipe queue and SE.005',
    target:
      '    if (n(0) && state.dialogConfirmEnabled && state.loadConfirm && !(await state.loadConfirm()))\n      return 0;',
    replacement: '    if (false)\n      return 0;',
  },
  // --- 10-contracts-mwnd-selbtn: stage.mwnd/selbtn/msgbk/mwnd-flow pinned
  // in tests/siglus-contracts-mwnd-selbtn.test.mjs (0x553e80/0x5c1d10/0x555b20) ---
  {
    id: 'mwnd.open-wait-skips-join',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd open (1)/open_wait (15) must join the animation wait (0x554036/0x554095 -> 0x681370); open_nowait (16) must not',
    target: '        if (op !== 16) await opening;',
    replacement: '        if (false) await opening;',
  },
  {
    id: 'mwnd.close-nowait-animates',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd close_nowait (22) must close immediately, never via the close anime (0x554fe8)',
    target: '      if (op === 2 || op === 13) {',
    replacement: '      if (op === 2 || op === 13 || op === 22) {',
  },
  {
    id: 'mwnd.clear-nonactive-touches-text',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd clear (3) on a non-active window must not clear active text/voices (0x55424e)',
    target:
      '      if (idx === display?.messageWindow) {\n        display?.clearText();\n        state.pageVoices = [];\n        state.pendingText = false;\n      }',
    replacement:
      '      display?.clearText();\n      state.pageVoices = [];\n      state.pendingText = false;',
  },
  {
    id: 'mwnd.pen-offset-arg-order',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd pen offset (84) setter arg order is (x, y) pushed arg1-then-arg0 (0x554c9b/0x554ca1)',
    target:
      '        else if (args.length === 2) display?.setMwndPenOffset(n(0) | 0, n(1) | 0);',
    replacement:
      '        else if (args.length === 2) display?.setMwndPenOffset(n(1) | 0, n(0) | 0);',
  },
  {
    id: 'mwnd.layer-tuple-forms-swap',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd layer tuple (86): () clears only flag +0x1a7, valued forms store the tuple (0x554dd8)',
    target:
      '        if (args.length === 0) display?.clearMwndLayerTupleFlag();\n        else if (args.length <= 4) display?.setMwndLayerTuple([n(0), n(1), n(2), n(3)]);',
    replacement:
      '        if (args.length === 0) display?.setMwndLayerTuple([n(0), n(1), n(2), n(3)]);\n        else if (args.length <= 4) display?.clearMwndLayerTupleFlag();',
  },
  {
    id: 'mwnd.layer-order-defaults-swap',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd layer (10) defaults to field +0x128 preset 0 while order (11) defaults to MWND.ORDER (0x5550c6/0x5550f4)',
    target:
      "        if (op === 10) return cur?.layer ?? 0;\n        return cur?.order ?? Number(configOf(state).get('MWND.ORDER') ?? 200) | 0;",
    replacement:
      "        if (op === 10) return cur?.order ?? Number(configOf(state).get('MWND.ORDER') ?? 200) | 0;\n        return cur?.layer ?? 0;",
  },
  {
    id: 'mwnd.window-pos-reset-clears-size',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd window_pos reset (66) must restore only pos fields, leaving the size override (0x55518e)',
    target: '      if (op === 66) {\n        if (ov) delete ov.pos;\n        return 0;\n      }',
    replacement: '      if (op === 66) {\n        if (ov) delete ov.size;\n        return 0;\n      }',
  },
  {
    id: 'mwnd.waku-set-empty-fallback',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'stage.mwnd set_waku_file (78) stores the argument verbatim; empty must not fall back to Gameexe (0x553f8c)',
    target: '      if (op === 78) files.set(idx, file);\n      else files.delete(idx);',
    replacement: '      if (file) files.set(idx, file);\n      else files.delete(idx);',
  },
  {
    id: 'mwnd.button-pos-axis-swap',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'MWND button position events: sub 51 is x and sub 64 is y via the object receiver (0x555122)',
    target: "    const axis = path[7] === 51 ? 'x' : 'y';",
    replacement: "    const axis = path[7] === 51 ? 'y' : 'x';",
  },
  {
    id: 'mwnd.button-delay-clamped',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/mwnd',
    description:
      'MWND button position-event delay is stored raw signed, never clamped at 0 (0x55db90 op0)',
    target: '        duration: Math.max(0, n(1) | 0),\n        delay: n(2) | 0,',
    replacement: '        duration: Math.max(0, n(1) | 0),\n        delay: Math.max(0, n(2) | 0),',
  },
  {
    id: 'mwndflow.auto-char-wait-negative-script',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'Auto char wait: script override -1 falls back to config (jns at 0x62f146 in leaf 0x62f130)',
    target: '  if (state.scriptAutoMode && (state.scriptAutoModeMojiWait ?? -1) >= 0)',
    replacement: '  if (state.scriptAutoMode && (state.scriptAutoModeMojiWait ?? -1) >= -1)',
  },
  {
    id: 'mwndflow.auto-min-wait-zero-fallback',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'Auto minimum wait: script override 0 wins over config (jns at 0x62f176 in leaf 0x62f160)',
    target: '  if (state.scriptAutoMode && (state.scriptAutoModeMinWait ?? -1) >= 0)',
    replacement: '  if (state.scriptAutoMode && (state.scriptAutoModeMinWait ?? -1) > 0)',
  },
  {
    id: 'mwndflow.auto-voice-wait-script-min',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'Voice-end auto timer must use the raw configured minimum +0x148, not the script-aware getter (0x67daec)',
    target:
      'export function siglusAutoModeVoiceWaitMs(state: SiglusMwndFlowState): number {\n  return state.playback?.autoMinimumWait ?? 0;\n}',
    replacement:
      'export function siglusAutoModeVoiceWaitMs(state: SiglusMwndFlowState): number {\n  return siglusAutoMinimumWait(state);\n}',
  },
  {
    id: 'mwndflow.clear-async-once-always',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'Message clear clears the async word at +0x375 only when the once flag +0x376 is set (0x554276/0x554286)',
    target:
      '  if (state.msgAsyncModeOnce) {\n    state.msgAsyncMode = false;\n    state.msgAsyncModeOnce = false;\n  }',
    replacement: '  state.msgAsyncMode = false;\n  state.msgAsyncModeOnce = false;',
  },
  {
    id: 'mwndflow.force-open-applies-to-close',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'scriptMwndOpenAnimeForce forces only the open animation, never the close animation',
    target: "  const forceOpen = kind === 'open' && state.scriptMwndOpenAnimeForce;",
    replacement: '  const forceOpen = state.scriptMwndOpenAnimeForce;',
  },
  {
    id: 'mwndflow.reveal-count-no-first-glyph',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description: 'Reveal shows the first glyph immediately: visible count is 1 + floor(elapsed/speed)',
    target: '  return Math.min(totalCharacters, 1 + Math.floor(elapsedMs / speed));',
    replacement: '  return Math.min(totalCharacters, Math.floor(elapsedMs / speed));',
  },
  {
    id: 'mwndflow.auto-wait-no-int32-wrap',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/mwnd',
    description:
      'Auto wait imul/lea pair wraps signed 32-bit (0x67db23/0x67db26); dropping the wrap breaks absurd counts',
    target:
      '    (Math.imul(siglusAutoCharacterWait(state), siglusAutoModeChars(state)) +\n      siglusAutoMinimumWait(state)) |\n    0',
    replacement:
      '    Math.imul(siglusAutoCharacterWait(state), siglusAutoModeChars(state)) +\n      siglusAutoMinimumWait(state)',
  },
  {
    id: 'mwnd.novel-mode-inverted',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description:
      'MWND.nnn.NOVEL_MODE nonzero enables novel mode (raw %d store at 0x6a200a, field +0xa32868)',
    target: "  const novelMode = parseNativeInt(config.get(prefix + 'NOVEL_MODE'), 0) !== 0;",
    replacement: "  const novelMode = parseNativeInt(config.get(prefix + 'NOVEL_MODE'), 0) === 0;",
  },
  {
    id: 'mwnd.anime-config-clamped',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description:
      'MWND anime config parser stores raw %d pairs with no >=0 clamp (stores at 0x6a2a2a/0x6a2a68)',
    target: '  return {\n    type: type | 0,\n    time: time | 0,\n  };',
    replacement: '  return {\n    type: Math.max(0, type | 0),\n    time: Math.max(0, time | 0),\n  };',
  },
  {
    id: 'mwnd.moji-cnt-defaults-swapped',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'MOJI_CNT preset pair is (32, 3) = (columns, rows) in the parser at 0x6a21b5',
    target:
      "  const [columns, rows] = parseNumbers(config, prefix + 'MOJI_CNT', [32, 3]) as [number, number];",
    replacement:
      "  const [columns, rows] = parseNumbers(config, prefix + 'MOJI_CNT', [3, 32]) as [number, number];",
  },
  {
    id: 'mwnd.extend-type-origin-swapped',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description:
      'EXTEND_TYPE 0 reads MESSAGE_POS while nonzero types read MESSAGE_MARGIN (0x5e83a4 branch)',
    target:
      '  const textX = extendType === 0 ? msgX : margin[0]!;\n  const textY = extendType === 0 ? msgY : margin[1]!;',
    replacement:
      '  const textX = extendType === 0 ? margin[0]! : msgX;\n  const textY = extendType === 0 ? margin[1]! : msgY;',
  },
  {
    id: 'mwnd.filter-config-color-default-off',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd',
    description: 'WAKU FILTER_CONFIG_COLOR/FILTER_CONFIG_TR preset to 1 when the key is absent',
    target:
      "    filterConfigColor: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_COLOR'), 1) !== 0,",
    replacement:
      "    filterConfigColor: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_COLOR'), 0) !== 0,",
  },
  {
    id: 'selbtn.anime-clamped',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'SELBTN OPEN_ANIME parser stores the raw %d pair with no >=0 clamp (stores at 0x69f1d3/0x69f1dd)',
    target: '    openAnime: [openAnime[0] | 0, openAnime[1] | 0],',
    replacement: '    openAnime: [Math.max(0, openAnime[0] | 0), Math.max(0, openAnime[1] | 0)],',
  },
  {
    id: 'selbtn.layout-cursor-unwrapped',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'Selbtn layout cursor adds REP_POS in signed 32-bit (0x5c1d96); unwrapped sums break extreme strides',
    target: '    x = (x + template.repX) | 0;',
    replacement: '    x = x + template.repX;',
  },
  {
    id: 'selbtn.args-nonstring-becomes-item',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'Selbtn positional parser skips non-string entries outside the disp/color slots (loop at 0x551850)',
    target: "    if (typeof entry !== 'string') continue;",
    replacement: '    // mutated: non-string entries fall through to item creation',
  },
  {
    id: 'selbtn.template-mozi-size-default',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'selbtn',
    description:
      'SELBTN MOJI_SIZE quad preset is 25; a short value fails the gated parse and keeps it (0xa7767c, 0x69eedf)',
    target: "  const fontSize = parseNumbers(config, prefix + 'MOJI_SIZE', [25, 0, 0, 0])[0]!;",
    replacement: "  const fontSize = parseNumbers(config, prefix + 'MOJI_SIZE', [36, 0, 0, 0])[0]!;",
  },
  {
    id: 'msgbk.add-koe-negative-id-accepted',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'msgbk add_koe (145.4) js-guards negative ids before touching the entry (0x680da3 in leaf 0x680d90)',
    target: '      if (id >= 0) ensureLast().voices.push({id, character});',
    replacement: '      ensureLast().voices.push({id, character});',
  },
  {
    id: 'msgbk.add-msg-empty-creates-entry',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'msgbk add_msg (145.3) skips entry creation for an empty string (length cmp at 0x65a85d)',
    target: '    if (hasValidScene() && s(0)) ensureLast().text.push({text: s(0)});',
    replacement: '    if (hasValidScene()) ensureLast().text.push({text: s(0)});',
  },
  {
    id: 'msgbk.scene-lookup-case-sensitive',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'msgbk named(0) scene lookup must match scene-table entries case-insensitively (helper 0x555860 lookup 0x6a5140)',
    target: '    return sceneNames.some((name) => name.toLowerCase() === lower);',
    replacement: '    return sceneNames.some((name) => name === namedScene);',
  },
  {
    id: 'msgbk.nosave-point-transfer-always',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'msgbk named(2) no_save_flag must drop the history-point transfer to the mutated row',
    target: '      if (point && !noSaveFlag) state.historyPoints.set(mutable, point);',
    replacement: '      if (point) state.historyPoints.set(mutable, point);',
  },
  // --- 11-contracts-audio: bgm/pcm/pcmch/pcmevent/koe/bgmtable pinned in
  // tests/siglus-contracts-audio.test.mjs (0x563ce0/0x60dba0, 0x5644d0/0x60f820,
  // 0x5652f0/0x607760, 0x60e7a0/0x659976, bgmtable case 0x5501e6) ---
  {
    id: 'aud.bgm-wait-flag-loop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm wait_flag must force loop=false (leaf arg1=0 pushed at 0x563e42) even when named(1)=1',
    target: 'const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));',
    replacement: 'const loop = Boolean(named(1) ?? (member === 0 || member === 16));',
  },
  {
    id: 'aud.named-last-wins',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'Native named scans (0x563db1 bgm, 0x5645b5 pcmch, 0x5655a1 pcmevent) overwrite on every occurrence, so the last named value wins',
    target: '  return named.lastIndexOf(id);',
    replacement: '  return named.indexOf(id);',
  },
  {
    id: 'aud.volumetype-upper-bound',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'volumeType accepts (val+1) unsigned <= 0x20, i.e. 31 is in range (lea/cmp 0x20/cmova at 0x5645e8)',
    target: '    result = raw >= -1 && raw <= 31 ? raw | 0 : (result ?? 2);',
    replacement: '    result = raw >= -1 && raw < 31 ? raw | 0 : (result ?? 2);',
  },
  {
    id: 'aud.volumetype-default',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'Absent or all-invalid named(3) keeps the stored default 2 (0x564551/0x564892/0x56550e), not 5',
    target: '  return result ?? 2;',
    replacement: '  return result ?? 5;',
  },
  {
    id: 'aud.bgm-resume-delay-clamp',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm.resume named(0) delay clamps negatives to 0 via cmovns at 0x5641c1',
    target: '        delay = raw < 0 ? 0 : raw;',
    replacement: '        delay = raw;',
  },
  {
    id: 'aud.bgm-ready16-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm.ready (16) old-track fade slot defaults to 100ms (mov ecx,0x64 at 0x563fee), not 0',
    target: 'named(5) ?? (member === 16 ? (positional > 1 ? n(1) : 100) : positional > 2 ? n(2) : 0),',
    replacement: 'named(5) ?? (member === 16 ? (positional > 1 ? n(1) : 0) : positional > 2 ? n(2) : 0),',
  },
  {
    id: 'aud.bgm-ready17-fade-arg',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm.ready_oneshot (17) old-track fade is positional arg2 (push [+0x2d0] at 0x564103), not arg1',
    target: 'named(5) ?? (member === 16 ? (positional > 1 ? n(1) : 100) : positional > 2 ? n(2) : 0),',
    replacement: 'named(5) ?? (member === 16 ? (positional > 1 ? n(1) : 100) : positional > 2 ? n(1) : 0),',
  },
  {
    id: 'aud.bgm-waitfade-key-skippable',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm.wait_fade_key (15) waits skippably on the fade remainder (pump args 1,1 at 0x56430c), unlike wait_fade (5)',
    target: "return state.delay!(state.audio.fadeRemaining('bgm'), member === 15);",
    replacement: "return state.delay!(state.audio.fadeRemaining('bgm'), false);",
  },
  {
    id: 'aud.pcmch-pause-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'pcmch.pause (10) with no positional fade defaults to 100ms like stop (0x5644d0 family)',
    target: 'state.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 100);',
    replacement: 'state.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 0);',
  },
  {
    id: 'aud.pcmch-resume-delay',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'pcmch.resume (9) takes its delay from the last named(0) occurrence (scan at 0x564935)',
    target: '      delayedIndex >= 0 ? n(positional + delayedIndex) : 0,',
    replacement: '      0,',
  },
  {
    id: 'aud.pcmch-resource-precedence',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'pcmch source precedence is file > bgm_name > koe_no > se_no (scan resolution at 0x56465e); koe must not beat bgm_name',
    target:
      '    const resource =\n      (typeof file === \'string\' && file ? file : undefined) ?? bgmName ?? voice ?? seFile;',
    replacement:
      '    const resource =\n      (typeof file === \'string\' && file ? file : undefined) ?? voice ?? bgmName ?? seFile;',
  },
  {
    id: 'aud.pcmch-wait-flag',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'pcmch.play named(1) wait_flag must park on the channel after pcmStart (0x5644d0 play block)',
    target: '      const waitFlag = !isReady && Boolean(namedNumber(1));',
    replacement: '      const waitFlag = false;',
  },
  {
    id: 'aud.pcmch-loop-opcode2',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmch',
    description:
      'pcmch.play_loop (opcode 2) pushes loop=1 into leaf 0x60f820 (push 1 at 0x564780)',
    target: '        loop: opcode === 2 || opcode === 16 || Boolean(namedNumber(0)),',
    replacement: '        loop: opcode === 16 || Boolean(namedNumber(0)),',
  },
  {
    id: 'aud.pcmevent-stop-fade-gate',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmevent',
    description:
      'pcmevent.stop (op3) fades 100ms only when arg0 != 0 (cmp [eax+8],0 at 0x565369); no-arg form stays silent',
    target: '    stopSiglusPcmEvent(state, slot, args.length > 0 ? Boolean(n(0)) : false);',
    replacement: '    stopSiglusPcmEvent(state, slot, true);',
  },
  {
    id: 'aud.pcmevent-fadesource-named12',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmevent',
    description:
      'pcmevent bgmFadeSource is named(12) -> event +0xb2 (0x5655f5), not named(11)',
    target: '      bgmFadeSource: Boolean(namedNumber(12)),',
    replacement: '      bgmFadeSource: Boolean(namedNumber(11)),',
  },
  {
    id: 'aud.pcmevent-clipduration-named11',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmevent',
    description:
      'pcmevent addClipDuration is named(11) -> event +0xb4 gating the tick duration (cmovne 0x60798f), not named(12)',
    target: '      addClipDuration: Boolean(namedNumber(11)),',
    replacement: '      addClipDuration: Boolean(namedNumber(12)),',
  },
  {
    id: 'aud.pcmevent-wait-mode',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/pcmevent',
    description:
      'pcmevent wait (op4/op6) parks only while the event mode is oneshot (0x565408 block); non-oneshot or finished events exit 0, not the abort code',
    target: "      if (!active || active.config.mode !== 'oneshot') break;",
    replacement: "      if (!active || active.config.mode !== 'oneshot') return 1;",
  },
  {
    id: 'aud.exkoe-wait-default-88',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/koe',
    description:
      'exkoe_play_wait (88) defaults wait_flag on in the shared case 0x550a53 (byte [ebp-0x274]=1 preseed), like 89',
    target: '      namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 88 || root === 89;',
    replacement: '      namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 89;',
  },
  {
    id: 'aud.exkoe-keywait-default-89',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/koe',
    description:
      'exkoe_play_wait_key (89) defaults key_wait_flag on (pump arg at 0x550b50); 87/88 stay keyless',
    target: '    const keyWaitFlag = namedNumber(3) !== undefined ? Boolean(namedNumber(3)) : root === 89;',
    replacement: '    const keyWaitFlag = namedNumber(3) !== undefined ? Boolean(namedNumber(3)) : false;',
  },
  {
    id: 'aud.exkoe-skipping-gate',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/koe',
    description:
      'exkoe under skip is fully suppressed before any stop/play (gate branch returns at 0x550b3f path)',
    target:
      '    const playbackRate = Boolean(namedNumber(4)) ? state.voiceSpeedRate / 100 : 1;\n    if (state.skipping) return 0;',
    replacement:
      '    const playbackRate = Boolean(namedNumber(4)) ? state.voiceSpeedRate / 100 : 1;\n    if (false) return 0;',
  },
  {
    id: 'aud.koe-voicemode-precedence',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/koe',
    description:
      'koe_mode==1 (gate cmp [ecx+0x15c],1 at 0x62f205) precedes the named(1) skip bypass at 0x659976',
    target: '  if (state.voiceMode === 1 || (state.skipping && !(op === 9 && namedFlag(1)))) return 0;',
    replacement: '  if (state.skipping && !(op === 9 && namedFlag(1))) return 0;',
  },
  {
    id: 'aud.koe-op27-skippable',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/koe',
    description:
      'koe_play_wait_key (op27) waits skippably, unlike koe_play_wait (op26) at 0x55157c/0x55158b',
    target: "  return waitForAudio(state, 'voice', op === 27);",
    replacement: "  return waitForAudio(state, 'voice', false);",
  },
  {
    id: 'aud.bgmtable-unknown-minus1',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgmtable',
    description:
      'bgmtable.check returns -1 when the Gameexe track lookup fails (cmp eax,-1 at 0x550252), not 0',
    target: '    return state.audio.hasBgmTrack(key) ? Number(state.bgmListened.has(key)) : -1;',
    replacement: '    return state.audio.hasBgmTrack(key) ? Number(state.bgmListened.has(key)) : 0;',
  },
  {
    id: 'aud.bgmtable-setall-invert',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgmtable',
    description:
      'bgmtable.set_all (case 0x5501e6) stores setne(arg0) into every track listened flag, not its negation',
    target: '    const listened = Boolean(n(0));',
    replacement: '    const listened = !Boolean(n(0));',
  },
  {
    id: 'aud.bgm-resume-wait',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'contracts-audio/bgm',
    description:
      'bgm.resume_wait (12) parks on the bgm channel after resuming (wait pump 0x60df90 at 0x56424c), not a bare success',
    target:
      "    state.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0);\n    return waitForAudio(state, 'bgm', false);",
    replacement: '    state.audio.resumeBgm(positional ? Math.max(0, n(0)) : 0);\n    return 0;',
  },
  // --- contracts-global-script (0x54fc20 / 0x5631d0 / 0x5692e0 / 0x56e560 /
  // 0x5c91e0 / 0x560a20 / 0x55fb30 / 0x68a4d0 / 0x5ce060) ---
  {
    id: 'gs.script-automode-member-swap',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/script',
    description: 'script auto-mode members swap: 0x563365 sets +0x355=1, 0x563376 sets 0',
    target: 'state.scriptAutoMode = member === 0;',
    replacement: 'state.scriptAutoMode = member === 1;',
  },
  {
    id: 'gs.script-keywait-disable-invert',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/script',
    description: 'script key_wait_disable_on (0x563853) sets +0x499=1; inverting the pair breaks it',
    target: 'state.keyWaitDisabled = member === 49;',
    replacement: 'state.keyWaitDisabled = member === 50;',
  },
  {
    id: 'gs.script-joypad-reset-sentinel',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/script',
    description: 'script 99 (0x563a4a) resets the joypad override to -1 (Gameexe default), not 0',
    target: 'state.joypadModeOverride = member === 98 ? n(0) | 0 : -1;',
    replacement: 'state.joypadModeOverride = member === 98 ? n(0) | 0 : 0;',
  },
  {
    id: 'gs.script-speed-get-default',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/script',
    description: 'script speed getter (0x5634c7) defers with -1 before any set, not 0',
    target: 'if (member === 26) return state.speed ?? -1;',
    replacement: 'if (member === 26) return state.speed ?? 0;',
  },
  {
    id: 'gs.system-calendar-month',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/system',
    description: 'system.get_calendar (0x569322) stores the 1-based SYSTEMTIME month, not raw getMonth()',
    target: 'now.getMonth() + 1',
    replacement: 'now.getMonth()',
  },
  {
    id: 'gs.system-msgbox-int-trunc',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/system',
    description: 'system msgbox int text goes through the %d itos at 0x569886 (truncation), not String(double)',
    target: "const text = typeof args[0] === 'number' ? String(n(0) | 0) : s(0);",
    replacement: "const text = typeof args[0] === 'number' ? String(n(0)) : s(0);",
  },
  {
    id: 'gs.timewait-int32-wrap',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/global',
    description: 'global timewait (0x54ffec) deadlines wrap arg0 through int32 at 0x550011 before adding the base',
    target: 'const ms = n(0) | 0;',
    replacement: 'const ms = n(0);',
  },
  {
    id: 'gs.movie-mci-scale',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'contracts-global-script/mov',
    description: 'mov MCI attenuation uses trunc(slot*1000/255)/1000 at 0x5db419, not the percent scale',
    target: 'Math.trunc((slot * 1000) / 255) / 1000',
    replacement: 'Math.trunc((slot * 1000) / 255) / 100',
  },
  {
    id: 'gs.wipe-canskip-mode0',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'contracts-global-script/wipe',
    description: 'wait_wipe key_wait_mode 0 forces a non-skippable wait (test at 0x6b386b), not skippable',
    target: 'if (state.wipeKeyWaitMode === 0) return false;',
    replacement: 'if (state.wipeKeyWaitMode === 0) return true;',
  },
  {
    id: 'gs.wipe-duration-noanime',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'contracts-global-script/wipe',
    description: 'NO_WIPE_ANIME config byte (+0x195 at 0x6b3796) collapses the display duration to 0',
    target: "return state.skipping || siglusWipeSystemOption(state, 'NO_WIPE_ANIME_ONOFF') ? 0 : ms;",
    replacement: 'return state.skipping ? 0 : ms;',
  },
  {
    id: 'gs.wipe-procedural-key-trunc',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'contracts-global-script/wipe',
    description: 'Procedural mask cache keys truncate options to int32 (dword args), so 0.9 collides with 0',
    target: "options.map((value) => value | 0).join(',')",
    replacement: "options.map((value) => value).join(',')",
  },
  {
    id: 'gs.wipe-promote-modal-skip',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'contracts-global-script/wipe',
    description: 'Main-stage wipe promotion skips modal-front frame actions instead of re-keying them to 38.*',
    target: 'if (action.modalFront) continue;',
    replacement: 'if (false) continue;',
  },
  {
    id: 'gs.wipe-cancel-false-clear',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'contracts-global-script/wipe',
    description: 'Back button group with cancel=false clears the front cancel flag on promotion',
    target: 'else state.cancelGroups.delete(group);',
    replacement: 'else state.cancelGroups.add(group);',
  },
  {
    id: 'gs.world-fresh-extra234',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/world',
    description: 'Fresh world +0x234 is 450 from reset leaf 0x617ad0 (imm 0x1c2 at 0x617eb8), not 0',
    target: 'extra234: 450,',
    replacement: 'extra234: 0,',
  },
  {
    id: 'gs.world-reset-extra234',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/world',
    description: 'World reset (sub 15, 0x56e5b0) restores +0x234 = 450 through leaf 0x617ad0',
    target: 'world.extra234 = 450;',
    replacement: 'world.extra234 = 0;',
  },
  {
    id: 'gs.world-reset-view-retained',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/world',
    description: 'Reset leaf 0x617ad0 never stores +0x240/+0x244/+0x24c, so view fields survive a reset',
    target: 'world.extraBc = 0;',
    replacement: 'world.extraBc = 0;\n  world.view240 = 0;',
  },
  {
    id: 'gs.world-counter-duration-zero',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/counter',
    description: 'Counter get leaf 0x5c91e0 returns `to` for duration <= 0 (jg at 0x5c91f5), including zero',
    target: 'if (range.duration <= 0) return range.to | 0;',
    replacement: 'if (range.duration < 0) return range.to | 0;',
  },
  {
    id: 'gs.world-counter-loop-modulo',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/counter',
    description: 'Loop counter wraps via signed q % diff (idiv at 0x5c924a), not the raw quotient',
    target: 'return (fromI + (q % diff)) | 0;',
    replacement: 'return (fromI + q) | 0;',
  },
  {
    id: 'gs.world-wipe-range-end-inclusive',
    file: 'src/engines/siglus/world-state.ts',
    area: 'contracts-global-script/world',
    description: 'Wipe range end layer is inclusive (0x616060 lexicographic test), not exclusive',
    target: '(order === range.endOrder && layer <= range.endLayer)',
    replacement: '(order === range.endOrder && layer < range.endLayer)',
  },
  {
    id: 'gs.cgflagcount-max',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/cgtable',
    description: 'CGTABLE_FLAG_CNT validator max 0x2710 at 0x69d7ed is inclusive, not exclusive',
    target: 'return parsed >= 0 && parsed <= 10000 ? parsed : 1000;',
    replacement: 'return parsed >= 0 && parsed < 10000 ? parsed : 1000;',
  },
  {
    id: 'gs.maskcnt-preset',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/mask',
    description: 'MASK.CNT invalid values retain the preset 16 (0x69654c), not 0',
    target: 'return parsed >= 0 && parsed <= 256 ? parsed : 16;',
    replacement: 'return parsed >= 0 && parsed <= 256 ? parsed : 0;',
  },
  {
    id: 'gs.databasecnt-preset',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/database',
    description: 'DATABASE.CNT invalid values retain the preset 0 (parser 0x69d561), not 16',
    target: 'return value >= 0 && value <= 256 ? value : 0;',
    replacement: 'return value >= 0 && value <= 256 ? value : 16;',
  },
  {
    id: 'gs.namae-key-107',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/namae',
    description: 'Namae root 107 (\\uff0a) keys offset by 1000 from root 106 in the merged value map',
    target: 'return (root === 107 ? 1000 : 0) + id;',
    replacement: 'return (root === 107 ? 0 : 0) + id;',
  },
  {
    id: 'gs.cgseen-paren-skip',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/cgtable',
    description: 'Cg auto-record skips `(`-prefixed composite segments instead of marking their flags',
    target: "if (partName && !partName.startsWith('(')) mark(partName);",
    replacement: 'if (partName) mark(partName);',
  },
  {
    id: 'gs.database-load-precedence',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'contracts-global-script/database',
    description: 'DATABASE.<nnn> lookup prefers dat/<name>.dbs over dat/<name> (0x5500d0 resolution order)',
    target: "        state.game.files.get(`dat/${lower}.dbs`) ??\n        state.game.files.get(`dat/${lower}`) ??",
    replacement: "        state.game.files.get(`dat/${lower}`) ??\n        state.game.files.get(`dat/${lower}.dbs`) ??",
  },
  {
    id: 'gs.counter-set-loop-clamp',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'contracts-global-script/counter',
    description: 'Counter set in loop frame mode clamps elapsed to duration-1 (0x5c92db), not duration',
    target:
      'const raw = Math.trunc(Math.imul(range.duration, val - from) / (range.to - from));\n          const maxElapsed = range.loop ? range.duration - 1 : range.duration;',
    replacement:
      'const raw = Math.trunc(Math.imul(range.duration, val - from) / (range.to - from));\n          const maxElapsed = range.loop ? range.duration : range.duration;',
  },
  {
    id: 'gs.counter-checkvalue-inclusive',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'contracts-global-script/counter',
    description: 'Counter check_value (case 7 at 0x5602d2) is >= target, not strict >',
    target: 'return Number(evalSiglusCounterValue(counter, elapsed) >= target);',
    replacement: 'return Number(evalSiglusCounterValue(counter, elapsed) > target);',
  },
  {
    id: 'gs.frameaction-key-modal79',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'contracts-global-script/frameaction',
    description: 'siglusFrameActionKey prefixes root 79 actions as modal-front, not plain',
    target: 'const modal = (path[0] === 38 || path[0] === 53 || path[0] === 79) && state.modalFrontObjects;',
    replacement: 'const modal = (path[0] === 38 || path[0] === 53) && state.modalFrontObjects;',
  },
  {
    id: 'gs.frameaction-end-minus1',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'contracts-global-script/frameaction',
    description: 'Frame-action end pin maps endTime -1 to counter 0 (0x5c9290 via 0x5d0102), not -1',
    target: 'const endCounter = action.endTime === -1 ? 0 : action.endTime;',
    replacement: 'const endCounter = action.endTime;',
  },
  {
    id: 'gs.frameaction-tick-expiry-inclusive',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'contracts-global-script/frameaction',
    description: 'Frame-action tick expiry compares counter-get >= endTime (signed jl skip), not strict >',
    target: 'evalSiglusCounterValue(counter, counterElapsed) >= action.endTime',
    replacement: 'evalSiglusCounterValue(counter, counterElapsed) > action.endTime',
  },
  // --- contracts-excall-input (slice 13): input-state.ts ---
  {
    id: 'ei.mouse-phase-repress-gate',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'Mouse down_up_phase 0->1 must not gate on the previous down flag (0x6c0710 cmp +0x0c)',
    target: '      if (next) {\n        if ((key.downUpPhase ?? 0) === 0) key.downUpPhase = 1;',
    replacement: '      if (next && !key.down) {\n        if ((key.downUpPhase ?? 0) === 0) key.downUpPhase = 1;',
  },
  {
    id: 'ei.key-phase-repress-gate',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/key',
    description: 'Key down_up_phase 0->1 must fire even when the entry was already down (0x6c0710)',
    target:
      '        if (!bank.vkDown.has(vk)) bank.vkPressed.add(vk);\n        // 0x6c0710 sets down_up_phase 0->1 whenever it is 0, even when the\n        // entry was already marked down (keylist.clear kept +0x00 down).\n        if ((phases.get(vk) ?? 0) === 0) phases.set(vk, 1);',
    replacement:
      '        if (!bank.vkDown.has(vk)) {\n          bank.vkPressed.add(vk);\n          if ((phases.get(vk) ?? 0) === 0) phases.set(vk, 1);\n        }',
  },
  {
    id: 'ei.key-repeat-suppression',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/key',
    description: 'Autorepeat keydown must exit before the leaf (lParam bit 0x40000000 at 0x6c0cd9)',
    target: '      if (!event.repeat) {',
    replacement: '      if (true) {',
  },
  {
    id: 'ei.key-op0-angle',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/key',
    description: 'Key op 0 reads the angle double at +0x38 (always 0 for keys) -> 1800 at 0x5533a5',
    target: '    case 0:\n      return 1800;',
    replacement: '    case 0:\n      return 0;',
  },
  {
    id: 'ei.mouse-stray-release-edge',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'Stray mouse release still sets on_up (0x6c0770 sets +0x08 unconditionally)',
    target:
      '    key.edge =\n      next === undefined ? undefined : next !== key.down || next === false ? next : undefined;',
    replacement: '    key.edge =\n      next !== undefined && next !== key.down ? next : undefined;',
  },
  {
    id: 'ei.mouse-op0-angle-constant',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'Mouse op 0 is trunc((180-angle/pi*180)*10) with the 0xa86d68 operand at 0x5533be',
    target:
      'return Math.trunc((180 - ((key.flick?.angle ?? 0) / Math.fround(Math.PI)) * 180) * 10);',
    replacement:
      'return Math.trunc((179 - ((key.flick?.angle ?? 0) / Math.fround(Math.PI)) * 180) * 10);',
  },
  {
    id: 'ei.mouse-flick-gate-180',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'Flick gate is comisd >= 180 ordered (jb skip at 0x6c08ec), not strict >',
    target: "key.flickActive = typeof event === 'object' && event.millimetresPerSecond >= 180;",
    replacement: "key.flickActive = typeof event === 'object' && event.millimetresPerSecond > 180;",
  },
  {
    id: 'ei.mouse-op14-overflow-bound',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'cvttsd2si at 0x5533dd overflows above INT32_MAX to the indefinite value',
    target: 'return value >= -2147483648 && value <= 2147483647 ? value : -2147483648;',
    replacement: 'return value >= -2147483648 && value <= 4294967295 ? value : -2147483648;',
  },
  {
    id: 'ei.key-op5-sampled-not-released',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/key',
    description: 'Key op 5 reads down_up_phase==2 at 0x55332f, not the released edge',
    target:
      '    case 5: // on_down_up ([edx+0x0c] == 2)\n      return Number(\n        bank.vkSampledDownUp !== undefined\n          ? bank.vkSampledDownUp.has(vk)\n          : bank.vkSampledReleased.has(vk),\n      );',
    replacement: '    case 5: // on_down_up ([edx+0x0c] == 2)\n      return Number(bank.vkSampledReleased.has(vk));',
  },
  {
    id: 'ei.key-sample-phase2-persist',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/key',
    description: 'Keylist next deletes the completed phase after sampling it (0x6c0c38)',
    target: '          bank.vkDownUpPhase.delete(vk);',
    replacement: '          bank.vkDownUpPhase.set(vk, 2);',
  },
  {
    id: 'ei.mouse-clear-phase',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/mouse',
    description: 'Mouse clear zeroes down_up_phase (+0x0c) at 0x6c0a10, suppressing a later down_up',
    target: '    key.edge = undefined;\n    key.downUpPhase = 0;',
    replacement: '    key.edge = undefined;\n    void key.downUpPhase;',
  },
  {
    id: 'ei.confirm-op7-pad-invert',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/aggregate',
    description: 'Confirm is_up requires the pad NOT down (op 6 inverted conjunction at 0x645280)',
    target: '        reader.joypadState(padCode, 6) !== 1,',
    replacement: '        reader.joypadState(padCode, 6) === 1,',
  },
  {
    id: 'ei.confirm-op16-mouse-consume',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/aggregate',
    description: 'Confirm hold consumes the mouse source first in list order (0x645280 pass 2)',
    target: '      reader.consumeMouseHold(member) === 1 ||',
    replacement: '      false ||',
  },
  {
    id: 'ei.direction-keys-swap',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/aggregate',
    description: 'Direction VK seeds are up/down/left/right 38/40/37/39 (0x645bc7..0x645d1c)',
    target: 'export const SIGLUS_DIRECTION_KEYS: readonly number[] = [38, 40, 37, 39];',
    replacement: 'export const SIGLUS_DIRECTION_KEYS: readonly number[] = [40, 38, 37, 39];',
  },
  {
    id: 'ei.confirm-keys-x-code',
    file: 'src/engines/siglus/input-state.ts',
    area: 'contracts-excall-input/aggregate',
    description: 'Confirm keyboard codes are VK_RETURN and X (13/88 in the array at 0xa87540)',
    target: "export const SIGLUS_CONFIRM_KEYS: readonly number[] = [13, 88]; // VK_RETURN, 'X'",
    replacement: "export const SIGLUS_CONFIRM_KEYS: readonly number[] = [13, 89]; // VK_RETURN, 'X'",
  },
  // --- contracts-excall-input (slice 13): cursor-shortcuts.ts ---
  {
    id: 'ei.joypad-history-defer',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'contracts-excall-input/cursor',
    description: 'History MSGBK_ALLOW -1 defers to ALLOW_JOYPAD_MODE (je at 0x62f544)',
    target: '      ? (historyMode === -1 ? defaultMode : historyMode) !== 0',
    replacement: '      ? (historyMode === -1 ? 0 : historyMode) !== 0',
  },
  {
    id: 'ei.cursor-effective-negative',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'contracts-excall-input/cursor',
    description: 'Negative script cursor number takes the js at 0x68cf31 to IDC_ARROW',
    target: '  return no >= 0 && no < table.count ? no : -1;',
    replacement: '  return no < table.count ? no : -1;',
  },
  {
    id: 'ei.cursor-hidden-excall-skip',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'contracts-excall-input/cursor',
    description: 'EXCALL-active byte skips cursor hiding entirely (jne at 0x68cec6)',
    target: '  if (state.systemCallActive || state.historyOpen) return false;',
    replacement: '  if (state.historyOpen) return false;',
  },
  {
    id: 'ei.cursor-stick-code-offset',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'contracts-excall-input/cursor',
    description: 'Direction stick codes are 16+dir (0x210+dir list entries at 0x645c09)',
    target: '      stick ? state.joypad?.state(16 + direction, command) : undefined,',
    replacement: '      stick ? state.joypad?.state(direction, command) : undefined,',
  },
  {
    id: 'ei.cursor-hidden-script-time',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'contracts-excall-input/cursor',
    description: 'Script hide time -1 defers to the config time (cmp -1 at 0x68cf0d)',
    target: '  const hideTime =\n    scriptTime !== undefined && scriptTime !== -1',
    replacement: '  const hideTime =\n    scriptTime !== undefined',
  },
  // --- contracts-excall-input (slice 13): joypad.ts ---
  {
    id: 'ei.joypad-trigger-threshold',
    file: 'src/engines/siglus/joypad.ts',
    area: 'contracts-excall-input/joypad',
    description: 'Trigger bytes at exactly 128 count as down (setae at 0x6c17da)',
    target: '(input?.value ?? 0) >= 128 / 255',
    replacement: '(input?.value ?? 0) > 128 / 255',
  },
  {
    id: 'ei.joypad-hold-peek-repeat-boundary',
    file: 'src/engines/siglus/joypad.ts',
    area: 'contracts-excall-input/joypad',
    description: 'Hold peek in state 1 fires at exactly 30ms accum (setae at 0x6c092e)',
    target: '  if (entry.state === 1) return entry.accum >>> 0 >= 30 ? 1 : 0;',
    replacement: '  if (entry.state === 1) return entry.accum >>> 0 > 30 ? 1 : 0;',
  },
  {
    id: 'ei.joypad-op5-released-vs-pressed',
    file: 'src/engines/siglus/joypad.ts',
    area: 'contracts-excall-input/joypad',
    description: 'Joypad op 5 (on_down_up) reads the released sample, not pressed (0x55332f phase)',
    target: '      case 4:\n      case 5:\n        return Number(this.released.has(index));',
    replacement:
      '      case 4:\n        return Number(this.released.has(index));\n      case 5:\n        return Number(this.pressed.has(index));',
  },
  // --- contracts-excall-input (slice 13): button-groups.ts ---
  {
    id: 'ei.group-excall-offset',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'contracts-excall-input/groups',
    description: 'EXCALL group partition starts at 100000, so group 99999 stays front',
    target: 'export const EXCALL_GROUP_OFFSET = 100_000;',
    replacement: 'export const EXCALL_GROUP_OFFSET = 1_000;',
  },
  {
    id: 'ei.group-back-decided-leak',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'contracts-excall-input/groups',
    description: 'Back-page get_decided_no always reports -2 during a wipe (0x566ab4 isolated)',
    target: '      case 3:\n        return {value: -2, syncActive: false};',
    replacement: '      case 3:\n        return {value: state.decisions.get(group) ?? -2, syncActive: false};',
  },
  // --- contracts-vm-formats (0x67f335..0x67ffde, 0x55d3d0, 0x55e284..0x55e6fc; pinned in tests/siglus-contracts-vm-formats.test.mjs) ---
  {
    id: 'vm2.add-wrap',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Drop the int32 wrap on binary add (lea at 0x67f6d0 wraps)',
    target: "return typeof a === 'string' || typeof b === 'string' ? String(a) + b : (a + b) | 0;",
    replacement: "return typeof a === 'string' || typeof b === 'string' ? String(a) + b : a + b;",
  },
  {
    id: 'vm2.sub-wrap',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Drop the int32 wrap on binary subtract (sub at 0x67f6dd wraps)',
    target: 'return (Number(a) - Number(b)) | 0;',
    replacement: 'return Number(a) - Number(b);',
  },
  {
    id: 'vm2.div-trunc-zero',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Floor instead of truncating idiv toward zero (cdq/idiv at 0x67f839)',
    target: 'return divisor === 0 ? 0 : Math.trunc((Number(a) | 0) / divisor) | 0;',
    replacement: 'return divisor === 0 ? 0 : Math.floor((Number(a) | 0) / divisor) | 0;',
  },
  {
    id: 'vm2.mod-dividend-sign',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Make the idiv remainder unsigned instead of keeping the dividend sign (0x67f888)',
    target: 'return divisor === 0 ? 0 : ((Number(a) | 0) % divisor) | 0;',
    replacement: 'return divisor === 0 ? 0 : Math.abs(((Number(a) | 0) % divisor) | 0);',
  },
  {
    id: 'vm2.shl-count-mask',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Multiply instead of shl edx,cl so shift counts stop masking to 5 bits (0x67f7ce)',
    target: 'return Number(a) << Number(b);',
    replacement: 'return (Number(a) * 2 ** Number(b)) | 0;',
  },
  {
    id: 'vm2.sar-as-shr',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Use logical shr instead of arithmetic sar for subop 53 (0x67f7de)',
    target: 'return Number(a) >> Number(b);',
    replacement: 'return (Number(a) >>> Number(b)) | 0;',
  },
  {
    id: 'vm2.cmp-gt-strict',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Make subop 18 non-strict >= instead of signed setg > (0x67f71c)',
    target: 'return Number(a > b);',
    replacement: 'return Number(a >= b);',
  },
  {
    id: 'vm2.and-as-or',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Make logical AND (subop 32) behave as OR (test/jz chain at 0x67f760)',
    target: 'return Number(Boolean(a && b));',
    replacement: 'return Number(Boolean(a || b));',
  },
  {
    id: 'vm2.bitand-as-or',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Make bitwise AND (subop 49) behave as OR (and edx,esi at 0x67f7a2)',
    target: 'return Number(a) & Number(b);',
    replacement: 'return Number(a) | Number(b);',
  },
  {
    id: 'vm2.strcmp-fold',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Skip the ASCII case fold before string comparisons in leaf 0x67f9f0',
    target:
      "  if (op >= 16 && op <= 21 && typeof a === 'string' && typeof b === 'string') {\n    a = foldAscii(a);\n    b = foldAscii(b);\n  }",
    replacement: "  if (op >= 16 && op <= 21 && typeof a === 'string' && typeof b === 'string') {\n  }",
  },
  {
    id: 'vm2.unary-not',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Negate instead of bitwise-not for unary subop 48 (not ecx at 0x67f3df)',
    target: 'else if (op === 48) frame.stack.push(~value);',
    replacement: 'else if (op === 48) frame.stack.push(-value | 0);',
  },
  {
    id: 'vm2.gosub-list-swap',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Bind gosub string args to the int list and vice versa (inc ebx 0x67fe52 / inc edi 0x67fe87)',
    target: "const list = typeof value === 'string' ? 1 : 0;",
    replacement: "const list = typeof value === 'string' ? 0 : 1;",
  },
  {
    id: 'vm2.str-tonum-sign',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Drop the sign multiplication in str.tonum (imul edx,ebx at 0x6bd9b6)',
    target: 'return Math.imul(acc, sign);',
    replacement: 'return acc;',
  },
  {
    id: 'vm2.str-getcode-bound',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Return a code unit at index == length instead of -1 (jge at 0x55e7ff)',
    target: 'return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : -1;',
    replacement: 'return index >= 0 && index <= receiver.length ? receiver.charCodeAt(index) : -1;',
  },
  {
    id: 'vm2.intlist-bitmask',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm-formats/vm',
    description: 'Drop the -1 so bit views read one bit too wide (widths 1/2/4/8/16 at 0x55d587..0x55d629)',
    target: 'const mask = (1 << bitWidth) - 1;',
    replacement: 'const mask = 1 << bitWidth;',
  },
  {
    id: 'fmt2.g00-type4-empty',
    file: 'src/formats/siglus/g00.ts',
    area: 'vm-formats/formats',
    description: 'Route type 4 through the pixel path instead of the empty success exit (0x6f1150 chain)',
    target: 'if (type >= 4) {',
    replacement: 'if (type > 4) {',
  },
  {
    id: 'fmt2.g00-type2-negative-count',
    file: 'src/formats/siglus/g00.ts',
    area: 'vm-formats/formats',
    description: 'Keep a negative signed Type-2 cut count instead of clamping to zero (0x6f1186)',
    target: 'const count = type === 2 ? Math.max(0, view.getInt32(5, true)) : 1;',
    replacement: 'const count = type === 2 ? view.getInt32(5, true) : 1;',
  },
  {
    id: 'fmt2.g00-type1-palette-stride',
    file: 'src/formats/siglus/g00.ts',
    area: 'vm-formats/formats',
    description: 'Halve the Type-1 palette entry stride (4 bytes per dword entry at 0x6f15a0)',
    target: 'const paletteOffset = 2 + color * 4;',
    replacement: 'const paletteOffset = 2 + color * 2;',
  },
  {
    id: 'fmt2.sound-owp-key',
    file: 'src/formats/siglus/sound.ts',
    area: 'vm-formats/formats',
    description: 'Corrupt the OWP XOR key derivation from the first byte against 0x4f (\'O\')',
    target: 'const key = (bytes[0] ?? 0) ^ 0x4f;',
    replacement: 'const key = (bytes[0] ?? 0) ^ 0x4e;',
  },
  {
    id: 'fmt2.sound-ovk-first-wins',
    file: 'src/formats/siglus/sound.ts',
    area: 'vm-formats/formats',
    description: 'Let later duplicate OVK ids overwrite the first match (first-match scan 0x6119e3)',
    target: 'if (!entries.has(id)) entries.set(id, {offset: word(chunk, 4), size: word(chunk, 0)});',
    replacement: 'entries.set(id, {offset: word(chunk, 4), size: word(chunk, 0)});',
  },
  {
    id: 'fmt2.sound-ovk-count-signed',
    file: 'src/formats/siglus/sound.ts',
    area: 'vm-formats/formats',
    description: 'Read the OVK entry count unsigned so -1 becomes a huge table (jle at 0x6119e3)',
    target: 'const count = initial.byteLength >= 4 ? byteDataView(initial).getInt32(0, true) : 0;',
    replacement: 'const count = initial.byteLength >= 4 ? byteDataView(initial).getUint32(0, true) : 0;',
  },
  {
    id: 'fmt2.sound-nwa8-scale',
    file: 'src/formats/siglus/sound.ts',
    area: 'vm-formats/formats',
    description: 'Drop the <<8 expansion of 8-bit NWA samples in the PCM leaf (0x7343cc)',
    target: 'for (let i = 0; i < frames; i++) output[i] = (bytes[i]! - 128) << 8;',
    replacement: 'for (let i = 0; i < frames; i++) output[i] = bytes[i]! - 128;',
  },
  {
    id: 'fmt2.omv-header-257',
    file: 'src/formats/siglus/omv-index.ts',
    area: 'vm-formats/formats',
    description: 'Accept header word 256 instead of the native 257 byte pair (0x6f6930/0x6f693a)',
    target: 'if (bytes.length < omvHeaderSize || header.getUint16(4, true) !== 257)',
    replacement: 'if (bytes.length < omvHeaderSize || header.getUint16(4, true) !== 256)',
  },
  {
    id: 'fmt2.omv-table-stride',
    file: 'src/formats/siglus/omv-index.ts',
    area: 'vm-formats/formats',
    description: 'Shrink the OMV page-entry stride so the data offset lands one byte early per page',
    target: 'const offset = omvHeaderSize + pages * pageEntrySize + frames * frameEntrySize;',
    replacement: 'const offset = omvHeaderSize + pages * (pageEntrySize - 1) + frames * frameEntrySize;',
  },
  {
    id: 'fmt2.dbs-findnum-guard',
    file: 'src/formats/siglus/dbs.ts',
    area: 'vm-formats/formats',
    description: 'Drop the full-dword 0x56 type guard in find_num so S columns match as ints (0x55fb30 case 5)',
    target: "if (cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x56) return -1;\n    const target = value | 0;",
    replacement: "if (cIdx < 0) return -1;\n    const target = value | 0;",
  },
  {
    id: 'fmt2.dbs-encoding-nonzero',
    file: 'src/formats/siglus/dbs.ts',
    area: 'vm-formats/formats',
    description: 'Select UTF-16 cells only for encoding dword 1 instead of any nonzero (0x5c9ed9 jne)',
    target: 'if (this.encodingType !== 0) {',
    replacement: 'if (this.encodingType === 1) {',
  },
  {
    id: 'fmt2.cgtable-v1-stride',
    file: 'src/formats/siglus/cgtable.ts',
    area: 'vm-formats/formats',
    description: 'Use the 60-byte v2 stride for CGTABLE v1 records (parser 0x689e7c)',
    target: '    stride = 36;',
    replacement: '    stride = 60;',
  },
  {
    id: 'fmt2.gan-alpha-mask',
    file: 'src/formats/siglus/gan.ts',
    area: 'vm-formats/formats',
    description: 'Store the raw GAN alpha field instead of masking to a byte (field 30104, 0x6924ec)',
    target: 'frame.alpha = next() & 255;',
    replacement: 'frame.alpha = next();',
  },
  {
    id: 'fmt2.tonecurve-adjustment-clamp',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'vm-formats/formats',
    description: 'Skip the [-100,0] adjustment clamp so positive values invert the monochrome mix (0x5c50ab)',
    target: 'const percent = 100 + Math.max(-100, Math.min(0, adjustment));',
    replacement: 'const percent = 100 + adjustment;',
  },
  {
    id: 'fmt2.scene-pack-raw-gate',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'vm-formats/formats',
    description: 'Take the decrypt branch at word22 == 0 instead of the signed raw-copy gate (cmp/jle 0x6a411a)',
    target: 'this.rawScenes = (header[22]! | 0) <= 0;',
    replacement: 'this.rawScenes = (header[22]! | 0) < 0;',
  },
  // --- fxcomp (15-contracts-stage-effects-composition): overlapping
  // stage-effect composition in compose leaf 0x637ef0, byte-copy wrap in
  // 0x61fcf0, EXCALL pass gate 0x62036b, per-window message coords.
  // Pinned in tests/siglus-contracts-effects-composition.test.mjs. ---
  {
    id: 'fxcomp.screen-blend-rounds',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Round instead of truncating the 0x80808081 /255 division (0x6380d3)',
    target: '  return 255 - Math.trunc(((255 - x) * (255 - y)) / 255);',
    replacement: '  return 255 - Math.round(((255 - x) * (255 - y)) / 255);',
  },
  {
    id: 'fxcomp.screen-blend-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Replace screen blend with max for mono/reverse/bright/dark/rate (0x637ef0)',
    target: '  return 255 - Math.trunc(((255 - x) * (255 - y)) / 255);',
    replacement: '  return Math.max(x, y);',
  },
  {
    id: 'fxcomp.color-byte-clamp',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Clamp channel currents instead of taking the low byte (movzx 0x61fd9c)',
    target: '  return (value | 0) & 0xff;',
    replacement: '  return Math.min(255, Math.max(0, value | 0));',
  },
  {
    id: 'fxcomp.saturating-add-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Replace saturating add_r/g/b with max (cmova clamp 0x638276)',
    target: '  return Math.min(255, siglusEffectColorByte(a) + siglusEffectColorByte(b));',
    replacement: '  return Math.max(siglusEffectColorByte(a), siglusEffectColorByte(b));',
  },
  {
    id: 'fxcomp.tint-weight-raw',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Use the raw src rate as tint weight instead of the idiv share (0x638191)',
    target: '  const wSrc = Math.trunc((s * 65025) / denom);',
    replacement: '  const wSrc = s;',
  },
  {
    id: 'fxcomp.tint-channel-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Replace truncating weighted tint channel with max (0x6381c7)',
    target: '(siglusEffectColorByte(src) * wSrc + siglusEffectColorByte(dst) * wDst) / 255',
    replacement: 'Math.max(siglusEffectColorByte(src), siglusEffectColorByte(dst))',
  },
  {
    id: 'fxcomp.rate-fold-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Fold color_rate with max instead of screen blend (+0x80, 0x638235)',
    target: '        agg.colorRate = siglusScreenBlendEffectByte(agg.colorRate, rateByte);',
    replacement: '        agg.colorRate = Math.max(agg.colorRate, rateByte);',
  },
  {
    id: 'fxcomp.mono-fold-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Fold mono with max instead of screen blend (+0x79, 0x6380b1)',
    target: '    agg.mono = siglusScreenBlendEffectByte(agg.mono, mono);',
    replacement: '    agg.mono = Math.max(agg.mono, siglusEffectColorByte(mono));',
  },
  {
    id: 'fxcomp.bright-fold-add',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Fold bright with saturating add instead of screen blend (+0x7b, 0x638113)',
    target: '    agg.bright = siglusScreenBlendEffectByte(agg.bright, bright);',
    replacement: '    agg.bright = siglusSaturatingAddEffectByte(agg.bright, bright);',
  },
  {
    id: 'fxcomp.add-fold-max',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Fold add_r with max instead of saturating add (+0x81, 0x638266)',
    target: '    agg.addR = siglusSaturatingAddEffectByte(agg.addR, addR);',
    replacement: '    agg.addR = Math.max(agg.addR, siglusEffectColorByte(addR));',
  },
  {
    id: 'fxcomp.rate-byte-zero',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Drop the slot rate byte so tint folds/retention never engage (+0x80)',
    target: '    const rateByte = siglusEffectColorByte(rate);',
    replacement: '    const rateByte = 0;',
  },
  {
    id: 'fxcomp.tint-retention-off',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Skip RGB retention for zero-base rates with animating rate events (0x61fcf0 currents)',
    target: '      if (agg.colorRate === 0 && rateByte === 0) {',
    replacement: '      if (false) {',
  },
  {
    id: 'fxcomp.xyz-last-wins',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Let later slots overwrite x instead of summing translations (temp +0x18 addss 0x638019)',
    target: '      agg.x = (agg.x ?? 0) + x;',
    replacement: '      agg.x = x;',
  },
  {
    id: 'fxcomp.excall-gate-ignored',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Apply EXCALL front slots even before allocation (gate [ae1a54]+0x868 at 0x620370)',
    target: '  const excallAllowed = state.excallAllocated !== false;',
    replacement: '  const excallAllowed = true;',
  },
  {
    id: 'fxcomp.excall-front-prefix',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Route EXCALL back slots (65.2.*) as front instead of 65.1.* (pass at 0x6204d7)',
    target: "    key.startsWith('38.') || (excallAllowed && key.startsWith('65.1.'));",
    replacement: "    key.startsWith('38.') || (excallAllowed && key.startsWith('65.2.'));",
  },
  {
    id: 'fxcomp.aggregate-excludes-excall',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Exclude EXCALL front slots from the combined aggregate (0x637ef0 fold)',
    target: "    if (!key.startsWith('38.') && !key.startsWith('65.1.') && !key.startsWith('70.')) continue;",
    replacement: "    if (!key.startsWith('38.') && !key.startsWith('70.')) continue;",
  },
  {
    id: 'fxcomp.message-layer-default',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Default the message layer to 1 instead of the native 0 (+0x128)',
    target: '    return [override?.order ?? mwndOrder, override?.layer ?? 0];',
    replacement: '    return [override?.order ?? mwndOrder, override?.layer ?? 1];',
  },
  {
    id: 'fxcomp.message-override-ignored',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'player/effect',
    description: 'Ignore per-window order/layer overrides for message coords (+0x128/+0x12c)',
    target: '    const override = state.mwndWindowOverrides?.get(index);',
    replacement: '    const override = undefined;',
  },
  {
    id: 'fxcomp.display-clamp-not-wrap',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'display/screen',
    description: 'Clamp animated color currents to [0,255] instead of the movzx low byte (0x61fd9c)',
    target: '        const clamped = prop >= 3 && prop <= 13 ? Math.trunc(v) & 0xff : Math.trunc(v);',
    replacement:
      '        const clamped =\n          prop >= 3 && prop <= 13 ? Math.max(0, Math.min(255, Math.trunc(v))) : Math.trunc(v);',
  },
  {
    id: 'fxcomp.matrix-dark-sign',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'display/screen',
    description: 'Add darkness instead of subtracting it in stage A (color - g_C0.w at 0xa83fa0)',
    target: '    let bias = (1 - mono) * rev + bright - dark;',
    replacement: '    let bias = (1 - mono) * rev + bright + dark;',
  },
  // --- cross-version contracts (16-contracts-cross-version): shared syscom
  // clamps verified in all 7 unpacked PEs (inline test/cmovg up to
  // 1.1.137.0, leaf 0x54ef90 in 1.1.141.3) and pinned at runtime in
  // tests/siglus-cross-version-contracts.test.mjs ---
  {
    id: 'xver.message-speed-lower-bound',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/syscom',
    description:
      'set_message_speed (46) clamps [0..100] in every revision (inline mov eax,100/cmovg pre-1.1.141.3, push 100 leaf 0x54ef90 in 1.1.141.3); dropping the lower bound keeps negatives',
    target: '        ? Math.max(0, Math.min(playbackLimits.messageSpeed, n(0)))',
    replacement: '        ? Math.min(playbackLimits.messageSpeed, n(0))',
  },
  // --- objsplit (21): object-commands.ts router delegation to
  // object-create-commands.ts / object-event-commands.ts, pinned in
  // tests/siglus-object-event-commands.test.mjs ---
  {
    id: 'objsplit.event-unhandled-sentinel',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description:
      'siglusObjectIntEventCommand must return the UNHANDLED sentinel on fallthrough so the router continues to pixel/change_file/final setters',
    target:
      '  return SIGLUS_OBJECT_EVENT_UNHANDLED;\n}\n\nexport async function siglusObjectFrameActionCommand(',
    replacement: '  return 0;\n}\n\nexport async function siglusObjectFrameActionCommand(',
  },
  {
    id: 'objsplit.alleve-check-running',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description: 'all_eve.check (91.2 -> 0x600170) must report 1 while a one-shot event still has time remaining',
    target: '      if (op === 2) return Number(maxRem > 0);',
    replacement: '      if (op === 2) return 0;',
  },
  {
    id: 'objsplit.alleve-wait-skipping',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/core',
    description: 'all_eve.wait (91.1) must not call delay while skipping',
    target: '      if (maxRem > 0 && !state.skipping) await state.delay(maxRem, false);',
    replacement: '      if (maxRem > 0) await state.delay(maxRem, false);',
  },
  {
    id: 'objsplit.create-unhandled-sentinel',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'siglusObjectCreateCommand must return the UNHANDLED sentinel on fallthrough so non-create commands reach materialization/media branches',
    target:
      '  return SIGLUS_OBJECT_CREATE_UNHANDLED;\n}\n\n/**\n * Every create/init/copy branch',
    replacement: '  return 0;\n}\n\n/**\n * Every create/init/copy branch',
  },
  {
    id: 'objsplit.transform-unhandled-sentinel',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/core',
    description:
      'siglusObjectTransformCommand must return the UNHANDLED sentinel for non-transform commands so the final setter chain (104/60/42/...) still runs',
    target: '  } else return SIGLUS_OBJECT_CREATE_UNHANDLED;',
    replacement: '  } else return 0;',
  },
  // --- Phase 4 batch 1: high-call burn-down (tests/siglus-high-call-batch1.test.mjs) ---
  {
    id: 'hc1.dark76-get-base',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 dark_eve base must read dark (+0x858), not bright',
    target: 'if (command === 76) return object.colorProps?.dark ?? 0;',
    replacement: 'if (command === 76) return object.colorProps?.bright ?? 0;',
  },
  {
    id: 'hc1.dark76-set-field',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 dark_eve set must write dark, not bright',
    target: 'else if (command === 76) (object.colorProps ??= {}).dark = v;',
    replacement: 'else if (command === 76) (object.colorProps ??= {}).bright = v;',
  },
  {
    id: 'hc1.scaley68-scale-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.68.0 scale_y_eve must take the scale branch, not position',
    target: 'const scale = command === 67 || command === 68;',
    replacement: 'const scale = command === 67;',
  },
  {
    id: 'hc1.scaley68-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.68.0 scale_y_eve must animate the y axis, not x',
    target: "const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "const axis = 'x';",
  },
  {
    id: 'hc1.counter13-loop-flag',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'high-call-batch1',
    description: 'cmd:40.-1.*.13 start_frame_loop_real must store loop=true (flags 0x01010101)',
    target:
      'range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0, loop: true},',
    replacement:
      'range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0, loop: false},',
  },
  {
    id: 'hc1.counter13-dur0-to',
    file: 'src/engines/siglus/world-state.ts',
    area: 'high-call-batch1',
    description: 'cmd:40.-1.*.13 counter get with duration<=0 must return to (0x5c91ed), not from',
    target: 'if (range.duration <= 0) return range.to | 0;',
    replacement: 'if (range.duration <= 0) return range.from | 0;',
  },
  {
    id: 'hc1.loadgan-child-sequence',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.16777216 load_gan must store only the file, no sequence',
    target: "object.gan = {file: String(args[0] ?? '')};\n}",
    replacement: "object.gan = {file: String(args[0] ?? ''), sequence: 0};\n}",
  },
  {
    id: 'hc1.loadgan-child-branch',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.16777216 object.load_gan branch must dispatch (0x55c914)',
    target: '  if (command === 0x1000000) {',
    replacement: '  if (false) {',
  },
  {
    id: 'hc1.startgan-noarg-loop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:38.2.-1.*.93.-1.*.16777217 no-arg start_gan overload>=2 must loop (preset at 0x55c996)',
    target: 'if (args.length === 0) object.gan.loop = true;',
    replacement: 'if (args.length === 0) object.gan.loop = false;',
  },
  {
    id: 'hc1.startgan-file-preserve',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.16777217 start_gan must preserve the loaded GAN file',
    target: 'file: object.gan?.file || object.name,',
    replacement: 'file: object.name,',
  },
  {
    id: 'hc1.rate83-get-base',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.83.0 color_rate_eve base must read colorRate (+0x90c)',
    target: 'if (command === 83) return object.colorProps?.colorRate ?? 0;',
    replacement: 'if (command === 83) return object.colorProps?.dark ?? 0;',
  },
  {
    id: 'hc1.rate83-set-field',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.83.0 color_rate_eve set must write colorRate, not dark',
    target: 'else if (command === 83) (object.colorProps ??= {}).colorRate = v;',
    replacement: 'else if (command === 83) (object.colorProps ??= {}).dark = v;',
  },
  {
    id: 'hc1.gan93-child-walk',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216 93 child deref must walk into children',
    target: 'while (path[index] === -1 && path[index + 2] === 93) {',
    replacement: 'while (false) {',
  },
  {
    id: 'hc1.gan93-materialize',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216 load_gan on a missing child must materialize it',
    target: '      command === 0x1000000 ||\n      command === 0x1000001)',
    replacement: '      command === 0x1000001)',
  },
  {
    id: 'hc1.gan-start-stamp',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217 start_gan must stamp the start clock',
    target: "    real: args.length >= 3 ? (argNumber(args, 2) | 0) !== 0 : false,\n    started: now,",
    replacement: "    real: args.length >= 3 ? (argNumber(args, 2) | 0) !== 0 : false,\n    started: 0,",
  },
  {
    id: 'hc1.gan-loop-explicit',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217 start_gan loop must follow slot1, not always true',
    target: 'loop: (argNumber(args, 1) | 0) !== 0,',
    replacement: 'loop: true,',
  },
  {
    id: 'hc1.fa52-fapath',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:38.2.-1.*.93.-1.*.52.1 frame_action path must include the 52 element',
    target: 'const faPath = path.slice(0, index + 3);',
    replacement: 'const faPath = path.slice(0, index + 2);',
  },
  {
    id: 'hc1.fa52-sysmark',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:38.2.-1.*.93.-1.*.52.1 $sys_change_mark must arm the pattern cycle, not start an action',
    target: "if (op === 1 && args[1] === '$sys_change_mark') {",
    replacement: 'if (false) {',
  },
  {
    id: 'hc1.create38-pattern',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 create must load pattern arg4 (0x5ff2c0)',
    target: 'const pattern = n(4) | 0;',
    replacement: 'const pattern = 0;',
  },
  {
    id: 'hc1.create38-visible',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 create must store visible from arg1',
    target:
      'frames[pattern] = await state.display.objectGraphic(name, pattern);\n    page.set(id!, {\n      type: 2,\n      name,\n      frames,\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,',
    replacement:
      'frames[pattern] = await state.display.objectGraphic(name, pattern);\n    page.set(id!, {\n      type: 2,\n      name,\n      frames,\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: false,',
  },
  {
    id: 'hc1.scalex67-get-base',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 scale_x_eve base must read scale[0] (+0x53c)',
    target: '() => (scale ? previousScale[axisIdx] : object[axis])',
    replacement: '() => (scale ? previousScale[axisIdx === 0 ? 1 : 0] : object[axis])',
  },
  {
    id: 'hc1.scalex67-set-preserve',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 scale_x_eve set must preserve scale[1]',
    target:
      'object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement: 'object.scale = axisIdx === 0 ? [target, target] : [previousScale[0], target];',
  },
  {
    id: 'hc1.prop3-field',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description: 'prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 must map to x (+0x3b0), not y',
    target: ": property === 3\n          ? 'x'",
    replacement: ": property === 3\n          ? 'y'",
  },
  {
    id: 'hc1.prop3-dirty',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description: 'prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 x writes must invalidate objects',
    target:
      "field === 'x' || field === 'y' || (field === 'transparency' && canPatchSprite(object))",
    replacement: "field === 'y' || (field === 'transparency' && canPatchSprite(object))",
  },
  {
    id: 'hc1.prop12-branch',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description: 'prop:49.-1.*.2.-1.*.93.-1.*.12 must handle scale_x (12), not only 13',
    target: 'if (property === 12 || property === 13) {',
    replacement: 'if (property === 13) {',
  },
  {
    id: 'hc1.prop12-index',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description: 'prop:49.-1.*.2.-1.*.93.-1.*.12 must read scale[0] (+0x53c), not scale[1]',
    target: 'return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];',
    replacement: 'return (object.scale ?? [1000, 1000])[property === 12 ? 1 : 0];',
  },
  {
    id: 'hc1.init35-delete',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 init must drop the grandchild slot (0x5f5010)',
    target:
      'page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }\n  if (command === 36) {',
    replacement:
      'void id;\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }\n  if (command === 36) {',
  },
  {
    id: 'hc1.init35-clear-fa',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 init must clear the grandchild frame actions',
    target: 'clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }\n  if (command === 36) {',
    replacement: 'return 0;\n  }\n  if (command === 36) {',
  },
  {
    id: 'hc1.setpos48-z',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.48 set_pos 3-arg form must store z (+0x408), not keep the old z',
    target: 'const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: 'const nextZ = object.z;',
  },
  {
    id: 'hc1.setpos48-y',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description: 'cmd:65.-1.*.1.2.-1.*.48 set_pos must store y from slot1 (+0x3dc)',
    target: 'const nextY = n(1) | 0;',
    replacement: 'const nextY = nextX;',
  },
  {
    id: 'hc1.setpos93-reorder',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.48 child set_pos z change on a sorted parent must force reorder',
    target: 'const reorder = parent?.childSortType === 1 && (object.z ?? 0) !== (nextZ ?? 0);',
    replacement: 'const reorder = false;',
  },
  {
    id: 'hc1.setpos93-change-gate',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.48 child set_pos with unchanged values must stay clean',
    target: 'if (object.x !== nextX || object.y !== nextY || object.z !== nextZ) {',
    replacement: 'if (true) {',
  },
  {
    id: 'hc1.cur21-decl-form',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152021 declared-local form must come from its declaration index',
    target: 'return [...frame.declarations.values()][elementIndex(member)];',
    replacement: 'return [...frame.declarations.values()][elementIndex(member) + 1];',
  },
  {
    id: 'hc1.cur21-element-index',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152021 element index must be the low 16 bits (movzx si at 0x54cf0d)',
    target: 'const elementIndex = (code: number): number => code & 0xffff;',
    replacement: 'const elementIndex = (code: number): number => (code & 0xffff) + 1;',
  },
  {
    id: 'hc1.cur22-local-root',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152022 cur_call root 83 must own local storage (dispatcher 0x54ce20)',
    target: 'const localRoot = 83;',
    replacement: 'const localRoot = 84;',
  },
  {
    id: 'hc1.cur22-call-property',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152022 call-property owner 125 must resolve declared locals (0x7d mask)',
    target: 'const callProperty = 125;',
    replacement: 'const callProperty = 124;',
  },
  {
    id: 'hc1.cur23-list-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152023 declared intlist size must read its declaration size',
    target:
      'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];\n        return declKey !== undefined ? (frame.localListSizes.get(declKey) ?? 0) : 0;',
    replacement:
      'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];\n        return declKey !== undefined ? (frame.localListSizes.get(declKey) ?? 0) + 1 : 0;',
  },
  {
    id: 'hc1.cur23-decl-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch1',
    description: 'prop:83.2097152023 intlist declaration must record its initial size',
    target: 'frame.localListSizes.set(index, initialSize);',
    replacement: 'frame.localListSizes.set(index, 99);',
  },
  {
    id: 'hc1.grp13-prop-store',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch1',
    description: 'prop:65.-1.*.1.6.-1.*.13 layer store must write the raw value (+0x128)',
    target: '(state.groupProps ??= new Map()).set(key, Number(value) | 0);',
    replacement: '(state.groupProps ??= new Map()).set(key, (Number(value) | 0) + 1);',
  },
  {
    id: 'hc1.grp13-leaf-key',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'high-call-batch1',
    description:
      'prop:65.-1.*.1.6.-1.*.13 command leaf must key layer by member 13, not order 8',
    target: 'const key = `${propKeyPrefix}.${command}`;',
    replacement: 'const key = `${propKeyPrefix}.8`;',
  },
  // --- Phase 4 batch 3: high-call burn-down (tests/siglus-high-call-batch3.test.mjs) ---
  {
    id: 'hc3.cmd8-select-arg',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:8 must select the window from arg0 (native form-1 slot0 dword)',
    target: 'state.display.selectMessageWindow(window);',
    replacement: 'state.display.selectMessageWindow(0);',
  },
  {
    id: 'hc3.cmd8-dirty',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:8 must flag messageObjectsDirty on window switch',
    target: 'state.messageObjectsDirty = true;',
    replacement: 'state.messageObjectsDirty = false;',
  },
  {
    id: 'hc3.cmd8-render',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:8 must render message objects after selecting the window',
    target: 'await state.renderMessageObjects();',
    replacement: '',
  },
  {
    id: 'hc3.cmd72-clearface',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:72 (mwnd22 leaf 0x5e9e80) must clear the display face layer',
    target:
      'state.messageFaces.delete(state.display.messageWindow);\n        state.display.clearFace();',
    replacement: 'state.messageFaces.delete(state.display.messageWindow);',
  },
  {
    id: 'hc3.cmd72-faces-delete',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:72 must drop the current window face slots, not only the layer',
    target:
      'state.messageFaces.delete(state.display.messageWindow);\n        state.display.clearFace();',
    replacement: 'state.display.clearFace();',
  },
  {
    id: 'hc3.cmd93-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:93 next_msg router boundary must return success 0',
    target:
      'case 93: // global.next_msg (0x5da150: multi-message sub-block advance)\n        break;',
    replacement:
      'case 93: // global.next_msg (0x5da150: multi-message sub-block advance)\n        return 7;',
  },
  {
    id: 'hc3.cmd95-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:95 async block router boundary must return success 0',
    target: 'state.msgAsyncMode377 = true;\n        break;',
    replacement: 'state.msgAsyncMode377 = true;\n        return 7;',
  },
  {
    id: 'hc3.se-play-id',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:45.0 se.play must forward arg0 as the system-sound id (leaf 0x60efe0)',
    target: 'await state.playSystemSound(n(0));',
    replacement: 'await state.playSystemSound(n(0) + 1);',
  },
  {
    id: 'hc3.se-member9',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:45.9 must share the se.play leaf with member 0 (cmp 9 at 0x564f77)',
    target: 'if (member === 0 || member === 9) {',
    replacement: 'if (member === 0) {',
  },
  {
    id: 'hc3.fa53-end',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:53.-1.*.2 must end the frame-action channel (leaf 0x5cfff0)',
    target:
      'await state.endFrameAction(faPath);\n      if (path[2] === state.messagePointerAction?.channel) {',
    replacement: 'if (path[2] === state.messagePointerAction?.channel) {',
  },
  {
    id: 'hc3.fa53-pointer',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:53.-1.*.2 must clear the pointer action only for its own channel',
    target: 'if (path[2] === state.messagePointerAction?.channel) {',
    replacement: 'if (false) {',
  },
  {
    id: 'hc3.fa53-ending',
    file: 'src/engines/siglus/command-router.ts',
    area: 'high-call-batch3',
    description: 'cmd:53.-1.*.4 must report is-ending, not fall through to start',
    target: 'if (path[3] === 4) return state.isFrameActionEnding(faPath);',
    replacement: 'if (path[3] === 3) return state.isFrameActionEnding(faPath);',
  },
  {
    id: 'hc3.cmd3-guard',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'cmd:3 form 1 (scene only) must take the named-scene branch (cmp ecx,1)',
    target: 'if (args.length) this.returnToMenu(String(args[0]), Number(args[1] ?? 0));',
    replacement: 'if (args.length > 1) this.returnToMenu(String(args[0]), Number(args[1] ?? 0));',
  },
  {
    id: 'hc3.cmd3-entry',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'cmd:3 form 2 must pass the slot1 entry dword (0x16c at 0x550bd9)',
    target: 'this.returnToMenu(String(args[0]), Number(args[1] ?? 0));',
    replacement: 'this.returnToMenu(String(args[0]), 0);',
  },
  {
    id: 'hc3.cur-decl-form',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'prop:83 declared locals 11/12 must resolve form by declaration index (stride)',
    target: 'return [...frame.declarations.values()][elementIndex(member)];',
    replacement: 'return [...frame.declarations.values()][elementIndex(member) + 1];',
  },
  {
    id: 'hc3.cur-decl-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'prop:83 slot 11 member 9 must report its declared intlist size',
    target: 'pushResult(declaredSize);',
    replacement: 'pushResult(declaredSize + 1);',
  },
  {
    id: 'hc3.f29-size-swap',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'prop:29 member 9 must report FLAG.CNT, roots >30 GLOBAL_FLAG.CNT',
    target: 'pushResult(path[0]! <= 30 ? this.flagCount : this.globalFlagCount);',
    replacement: 'pushResult(path[0]! <= 30 ? this.globalFlagCount : this.flagCount);',
  },
  {
    id: 'hc3.f29-clear',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'prop:29 member 10 must clear F elements for roots <= 30',
    target: 'if (path[1] === 10 && path[0]! <= 30) {',
    replacement: 'if (path[1] === 10 && path[0]! <= 28) {',
  },
  {
    id: 'hc3.f29-bound',
    file: 'src/engines/siglus/vm.ts',
    area: 'high-call-batch3',
    description: 'prop:29.-1.* elements must bound against FLAG.CNT (leaf 0x560da0)',
    target:
      'if (r >= 25 && r <= 30) return this.flagCount;\n      if (r === 31 || r === 32) return this.globalFlagCount;\n      if (r === 34) return this.flagCount;',
    replacement:
      'if (r >= 25 && r <= 30) return this.globalFlagCount;\n      if (r === 31 || r === 32) return this.globalFlagCount;\n      if (r === 34) return this.flagCount;',
  },
  {
    id: 'hc3.clip21-index',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...21 must write clip[3] (+0x6a0), the fourth clip field',
    target: 'const index = property - 18;',
    replacement: 'const index = property - 17;',
  },
  {
    id: 'hc3.clip21-raw',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...21 clip rect store must be a raw int32 dword, no [0,255] clamp',
    target: 'const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;',
    replacement:
      'const next = index === 0 ? Number(Boolean(value)) : Math.min(255, Math.max(0, Number(value) | 0));',
  },
  {
    id: 'hc3.clip21-dirty',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...21 changed clip value must invalidate objects',
    target:
      'if (value !== undefined && clip[index] !== next) {\n      clip[index] = next;\n      markObjectsDirtyOf(state, path);\n    }',
    replacement:
      'if (value !== undefined && clip[index] !== next) {\n      clip[index] = next;\n    }',
  },
  {
    id: 'hc3.rep54-axis',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...54.-1.* must address the x_rep list (+0x9dc), not y_rep',
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'y' : property === 63 ? 'x' : 'z';",
  },
  {
    id: 'hc3.rep54-bound',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...54.-1.* index == size must keep the bound-leaf default 0',
    target: 'if (value !== undefined && offsets && index >= 0 && index < offsets.length) {',
    replacement: 'if (value !== undefined && offsets && index >= 0 && index <= offsets.length) {',
  },
  {
    id: 'hc3.rep54-store',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...54.-1.* store must write the raw int32 list value',
    target: 'offsets[index] = next;',
    replacement: 'offsets[index] = next + 1;',
  },
  {
    id: 'hc3.child-pattern-field',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...93.-1.*.1 child pattern must map to the pattern field (+0x374)',
    target: "? 'pattern'\n      : property === 2",
    replacement: "? 'layer'\n      : property === 2",
  },
  {
    id: 'hc3.child-y-field',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'high-call-batch3',
    description: 'prop:...93.-1.*.4 child y must map to the y field (+0x3dc)',
    target: "? 'y'\n            : property === 27",
    replacement: "? 'x'\n            : property === 27",
  },
  {
    id: 'hc3.width24-swap',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description:
      'cmd:...24 must return frame width, cmd 25 frame height (leaves 0x5ff3a0/0x5ff5c0)',
    target: 'return (command === 24 ? frame?.width : frame?.height) ?? 0;',
    replacement: 'return (command === 24 ? frame?.height : frame?.width) ?? 0;',
  },
  {
    id: 'hc3.width24-movie',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...24 movie branch must return movie width, not height',
    target: 'if (object.movie) return command === 24 ? object.movie.width : object.movie.height;',
    replacement:
      'if (object.movie) return command === 24 ? object.movie.height : object.movie.width;',
  },
  {
    id: 'hc3.width24-pattern0',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...24 form 0 must default to pattern 0, not reject it',
    target: 'if (pattern < 0) return 0;',
    replacement: 'if (pattern <= 0) return 0;',
  },
  {
    id: 'hc3.width24-form0',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...24 supplied pattern index must be used as-is (slot0 dword)',
    target: '    if (args.length >= 2) return 0;\n    const pattern = n(0) | 0;',
    replacement: '    if (args.length >= 2) return 0;\n    const pattern = (n(0) | 0) + 1;',
  },
  {
    id: 'hc3.width24-load',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...24 type-2 child must load the requested pattern frame',
    target:
      '(object.type === 2 && object.name\n        ? (object.frames[pattern] = await state.display.objectGraphic(object.name, pattern))\n        : undefined);',
    replacement:
      '(object.type === 2 && object.name\n        ? (object.frames[pattern] = await state.display.objectGraphic(object.name, 0))\n        : undefined);',
  },
  {
    id: 'hc3.childcount-fallback',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...93.3 without a recorded count must report max child id + 1',
    target: 'return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: 'return parent?.childCount ?? Math.max(-1, ...page.keys()) + 2;',
  },
  {
    id: 'hc3.childcount-resize',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...93.4 resize must record the exact new vector size',
    target: 'parent.childCount = length;',
    replacement: 'parent.childCount = length + 1;',
  },
  {
    id: 'hc3.childcount-missing',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...93.3 on a missing parent must read 0 (receiver NULL path)',
    target: "return path.at(-1) === 62 ? '' : 0;",
    replacement: "return path.at(-1) === 62 ? '' : 7;",
  },
  {
    id: 'hc3.create38-visible',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...38 visible must come from arg1, defaulting false',
    target: 'visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,\n    });',
    replacement: 'visible: args.length >= 2 ? Boolean(n(1)) : true,\n      pattern,\n    });',
  },
  {
    id: 'hc3.create38-xy',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...38 x/y must store arg2/arg3 (+0x3b0/+0x3dc), not swapped',
    target:
      'x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,',
    replacement:
      'x: n(3) | 0,\n      y: n(2) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,',
  },
  {
    id: 'hc3.create38-pattern',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...38 pattern must come from arg4 (patno setter 0x5ff2c0)',
    target: 'const pattern = n(4) | 0;',
    replacement: 'const pattern = n(3) | 0;',
  },
  {
    id: 'hc3.scale67-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:37...67.0 scale_x_eve must write axis 0 (+0x538), not axis 1',
    target: "const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "const axis = command === 51 || command === 67 ? 'y' : 'x';",
  },
  {
    id: 'hc3.scale68-store',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:37...68.0 scale_y_eve must store the target on axis 1 (+0x564)',
    target:
      'object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement:
      'object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], 0];',
  },
  {
    id: 'hc3.scale-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...67.0 on an unscaled object must base from the 1000 default',
    target: 'const previousScale = object.scale ?? ([1000, 1000] as const);',
    replacement: 'const previousScale = object.scale ?? ([0, 0] as const);',
  },
  {
    id: 'hc3.tr72-clamp',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...72.0 tr_eve target must store raw, never clamped to 255',
    target: "      const opacityTuple: NonNullable<DrawObject['opacity']> = [\n        target,\n        duration,",
    replacement: "      const opacityTuple: NonNullable<DrawObject['opacity']> = [\n        Math.min(255, target),\n        duration,",
  },
  {
    id: 'hc3.tr72-from',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...72.0 base must default to current transparency (255 when unset)',
    target: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);",
    replacement: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 0);",
  },
  {
    id: 'hc3.tr72-store',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...72.0 set form must write the target into transparency',
    target:
      'object.opacityStarted = started;\n      object.opacityElapsed = undefined;\n      object.transparency = target;',
    replacement:
      'object.opacityStarted = started;\n      object.opacityElapsed = undefined;\n      object.transparency = from;',
  },
  {
    id: 'hc3.tr72-endat',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'high-call-batch3',
    description: 'cmd:...72.0 end time must be start + duration + signed delay',
    target: 'endAt: started + duration + waitDelay,',
    replacement: 'endAt: started + duration + waitDelay + 1,',
  },
  {
    id: "gep.mwnd-novel-fallback",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.NOVEL_MODE missing retains preset 0/off (loader %d setne), not 1",
    target: "parseNativeInt(config.get(prefix + 'NOVEL_MODE'), 0) !== 0",
    replacement: "parseNativeInt(config.get(prefix + 'NOVEL_MODE'), 1) !== 0",
  },
  {
    id: "gep.mwnd-name-disp-fallback",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.NAME_DISP_MODE absent defaults 0, not 2",
    target: "parseNativeInt(config.get(prefix + 'NAME_DISP_MODE'), 0) | 0",
    replacement: "parseNativeInt(config.get(prefix + 'NAME_DISP_MODE'), 2) | 0",
  },
  {
    id: "gep.mwnd-name-moji-cnt-fallback",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.NAME_MOJI_CNT absent defaults 0, not 9",
    target: "parseNativeInt(config.get(prefix + 'NAME_MOJI_CNT'), 0)",
    replacement: "parseNativeInt(config.get(prefix + 'NAME_MOJI_CNT'), 9)",
  },
  {
    id: "gep.mwnd-name-window-size-fallback",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.NAME_WINDOW_SIZE absent defaults [0,0], not [0,8]",
    target: "prefix + 'NAME_WINDOW_SIZE', [0, 0]",
    replacement: "prefix + 'NAME_WINDOW_SIZE', [0, 8]",
  },
  {
    id: "gep.mwnd-ruby-size-preset",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.RUBY_SIZE preset is 13 (0x69d250 loader), not 14",
    target: "parseNativeInt(config.get(prefix + 'RUBY_SIZE'), 13)",
    replacement: "parseNativeInt(config.get(prefix + 'RUBY_SIZE'), 14)",
  },
  {
    id: "gep.mwnd-ruby-space-preset",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.NNN.RUBY_SPACE preset is 2, not 3",
    target: "parseNativeInt(config.get(prefix + 'RUBY_SPACE'), 2)",
    replacement: "parseNativeInt(config.get(prefix + 'RUBY_SPACE'), 3)",
  },
  {
    id: "gep.mwnd-layer-face-preset",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.FACE_LAYER_REP preset 20, not 21",
    target: "num('MWND.FACE_LAYER_REP', 20)",
    replacement: "num('MWND.FACE_LAYER_REP', 21)",
  },
  {
    id: "gep.mwnd-layer-filter-preset",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.FILTER_LAYER_REP preset 0, not 1",
    target: "num('MWND.FILTER_LAYER_REP', 0)",
    replacement: "num('MWND.FILTER_LAYER_REP', 1)",
  },
  {
    id: "gep.mwnd-layer-waku-preset",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:MWND.WAKU_LAYER_REP preset 10, not 11",
    target: "num('MWND.WAKU_LAYER_REP', 10)",
    replacement: "num('MWND.WAKU_LAYER_REP', 11)",
  },
  {
    id: "gep.mwnd-icon-speed-retain",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:ICON.NNN.SPEED=0 retains preset 120, not stored 0",
    target: "speed: Number.isFinite(speed) && speed > 0 ? speed : 120,",
    replacement: "speed: Number.isFinite(speed) && speed >= 0 ? speed : 120,",
  },
  {
    id: "gep.mwnd-icon-count-retain",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:ICON.NNN.CNT=0 retains preset 1, not stored 0",
    target: "count: Number.isFinite(count) && count > 0 ? count | 0 : 1,",
    replacement: "count: Number.isFinite(count) && count >= 0 ? count | 0 : 1,",
  },
  {
    id: "gep.mwnd-btnse-legacy-decide",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "gameexe:BUTTON.SE.NNN.DECIDE legacy mode returns decide=index, not -1",
    target: "if (!anyButtonSe) return {hit: -1, push: -1, decide: index};",
    replacement: "if (!anyButtonSe) return {hit: -1, push: -1, decide: -1};",
  },
  {
    id: "gep.mwnd-btnaction-alpha-clamp",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "BUTTON.ACTION alpha clamps to 255 (0x699d00 loader family), not 254",
    target: "alpha: Math.max(0, Math.min(255, alpha! | 0)),",
    replacement: "alpha: Math.max(0, Math.min(254, alpha! | 0)),",
  },
  {
    id: "gep.mwnd-btnaction-bright-clamp",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "BUTTON.ACTION bright clamps to [0,255]; a 9 cap loses bright=10",
    target: "bright: Math.max(0, Math.min(255, bright! | 0)),",
    replacement: "bright: Math.max(0, Math.min(9, bright! | 0)),",
  },
  {
    id: "gep.mwnd-btnaction-dark-clamp",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "BUTTON.ACTION dark clamps to [0,255]; floor 1 lifts negative dark",
    target: "dark: Math.max(0, Math.min(255, dark! | 0)),",
    replacement: "dark: Math.max(1, Math.min(255, dark! | 0)),",
  },
  {
    id: "gep.mwnd-waku-face-slots",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "WAKU face slot loop covers 16 slots (0..15), not 15",
    target: "for (let slot = 0; slot < 16; slot++) {",
    replacement: "for (let slot = 0; slot < 15; slot++) {",
  },
  {
    id: "gep.mwnd-waku-indices-blind",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "listConfiguredWakuIndices keeps index 1; dropping it loses WAKU.001",
    target: "if (index >= 0) indices.add(index);",
    replacement: "if (index > 1) indices.add(index);",
  },
  {
    id: "gep.mwnd-anim-override-type",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "MWND.NNN.OPEN_ANIME_TYPE override type wins over config, not override time",
    target: "const type = override?.type ?? (Number.isFinite(configType) ? configType : 0);",
    replacement: "const type = override?.time ?? (Number.isFinite(configType) ? configType : 0);",
  },
  {
    id: "gep.mwnd-anim-open-close-swap",
    file: "src/engines/siglus/mwnd.ts",
    area: 'gameexe-property',
    description: "MWND.NNN.OPEN_ANIME_*/CLOSE_ANIME_* keys must not swap",
    target: "kind === 'open' ? 'OPEN' : 'CLOSE'",
    replacement: "kind === 'open' ? 'CLOSE' : 'OPEN'",
  },
  {
    id: "gep.hist-disp-margin-preset",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK.DISP_MARGIN preset [20,20,20,20], not bottom 21",
    target: "numbers('MSGBK.DISP_MARGIN', [20, 20, 20, 20])",
    replacement: "numbers('MSGBK.DISP_MARGIN', [20, 20, 20, 21])",
  },
  {
    id: "gep.hist-mozi-cnt-preset",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK.MOJI_CNT preset rows 15, not 16",
    target: "numbers('MSGBK.MOJI_CNT', [20, 15])",
    replacement: "numbers('MSGBK.MOJI_CNT', [20, 16])",
  },
  {
    id: "gep.hist-mozi-space-preset",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK.MOJI_SPACE preset letterSpace -1, not 0",
    target: "numbers('MSGBK.MOJI_SPACE', [-1, 10])",
    replacement: "numbers('MSGBK.MOJI_SPACE', [0, 10])",
  },
  {
    id: "gep.hist-scroll-height-floor",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "MSGBK scrollHeight floor is 100 (0x69d250 layout), not 1000",
    target: "const scrollHeight = Math.max(100, wh - top - bottom);",
    replacement: "const scrollHeight = Math.max(1000, wh - top - bottom);",
  },
  {
    id: "gep.hist-filter-file-key",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK.FILTER_FILE read, not BACK_FILE",
    target: "filterFile: quoted('MSGBK.FILTER_FILE'),",
    replacement: "filterFile: quoted('MSGBK.BACK_FILE'),",
  },
  {
    id: "gep.selbtn-max-y-count",
    file: "src/engines/siglus/selbtn.ts",
    area: 'gameexe-property',
    description: "SELBTN MAX_Y_CNT stores the %d verbatim, not +1",
    target: "const maxYCount = intOpt('MAX_Y_CNT', 0);",
    replacement: "const maxYCount = intOpt('MAX_Y_CNT', 0) + 1;",
  },
  {
    id: "gep.selbtn-open-anime-preset",
    file: "src/engines/siglus/selbtn.ts",
    area: 'gameexe-property',
    description: "SELBTN OPEN_ANIME preset [1,500], not [1,501]",
    target: "pair('OPEN_ANIME', [1, 500])",
    replacement: "pair('OPEN_ANIME', [1, 501])",
  },
  {
    id: "gep.chrkoe-cnt-bound",
    file: "src/engines/siglus/audio.ts",
    area: 'gameexe-property',
    description: "gameexe:CHRKOE.CNT validator bound is [0,256] (0x69cf7e), not <2",
    target: "parsedChrKoe <= 256",
    replacement: "parsedChrKoe < 2",
  },
  {
    id: "gep.chrkoe-level-clamp",
    file: "src/engines/siglus/audio.ts",
    area: 'gameexe-property',
    description: "gameexe:CHRKOE.NNN level clamps to 255, not 254",
    target: "level: Math.max(0, Math.min(255, Number(defaults[2]))),",
    replacement: "level: Math.max(0, Math.min(254, Number(defaults[2]))),",
  },
  {
    id: "gep.chrkoe-enabled-setne",
    file: "src/engines/siglus/audio.ts",
    area: 'gameexe-property',
    description: "gameexe:CHRKOE.NNN enabled is setne(%d): -1 on, not ===1",
    target: "enabled: Number(defaults[1]) !== 0,",
    replacement: "enabled: Number(defaults[1]) === 1,",
  },
  {
    id: "gep.init-fullscreen-invert",
    file: "src/engines/siglus/syscom-state.ts",
    area: 'gameexe-property',
    description: "CONFIG.WINDOW_MODE fullscreen is ==1 (0x69b254 family), not inverted",
    target: "fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1,",
    replacement: "fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) !== 1,",
  },
  {
    id: "gep.init-message-speed-preset",
    file: "src/engines/siglus/syscom-state.ts",
    area: 'gameexe-property',
    description: "CONFIG.MESSAGE_SPEED preset 20, not 21",
    target: "messageSpeed: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 20),",
    replacement: "messageSpeed: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 21),",
  },
  {
    id: "gep.shake-cnt-preset",
    file: "src/engines/siglus/command-router.ts",
    area: 'gameexe-property',
    description: "gameexe:SHAKE.CNT preset 16 (ctor 0x697d57); 15 rejects idx 15 at 0x54da10",
    target: "let shakeCnt = 16;",
    replacement: "let shakeCnt = 15;",
  },
  {
    id: "gep.shake-nbsp-ws",
    file: "src/engines/siglus/command-router.ts",
    area: 'gameexe-property',
    description: "gameexe:SHAKE.CNT %d leaf skips ASCII ws only (0x6be110); \\s admits NBSP",
    target: "const cntMatch = /^[ \\t\\n\\v\\f\\r]*([+-]?)(\\d+)/",
    replacement: "const cntMatch = /^\\s*([+-]?)(\\d+)/",
  },
  {
    id: "gep.wakubtn-action-number",
    file: "src/engines/siglus/display-message-flow.ts",
    area: 'gameexe-property',
    description: "gameexe:WAKU.NNN.BTN.NNN.ACTION is %d (digit prefix); Number gives NaN for '1abc'",
    target: "actionIdRaw !== undefined ? parseNativeInt(actionIdRaw, -1) : undefined,",
    replacement: "actionIdRaw !== undefined ? Number(actionIdRaw) : undefined,",
  },
  {
    id: "gep.wakubtn-se-number",
    file: "src/engines/siglus/display-message-flow.ts",
    area: 'gameexe-property',
    description: "WAKU BTN SE is %d (digit prefix); Number gives NaN for '7abc'",
    target: "sound: parseNativeInt(state.config.get(prefix + 'SE'), -1),",
    replacement: "sound: Number(state.config.get(prefix + 'SE') ?? -1),",
  },
  {
    id: "gep.wakubtn-call-decorative",
    file: "src/engines/siglus/display-message-flow.ts",
    area: 'gameexe-property',
    description: "gameexe:WAKU.NNN.BTN.NNN.CALL presence makes type none interactive (decorative = none && !call)",
    target: "const decorative = type === 'none' && !call;",
    replacement: "const decorative = type === 'none' && !!call;",
  },
  {
    id: "gep.msgbk-item-se-hit",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK_ITEM.CLOSE_BTN.SE hover plays spec.se, not -1",
    target: "if (spec.se >= 0) state.onButtonSound?.(spec.se, 'hit');",
    replacement: "if (spec.se >= 0) state.onButtonSound?.(-1, 'hit');",
  },
  {
    id: "gep.msgbk-item-action-plus1",
    file: "src/engines/siglus/display-ui.ts",
    area: 'gameexe-property',
    description: "gameexe:MSGBK_ITEM.CLOSE_BTN.ACTION template index is the %d verbatim, not +1",
    target: "actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,",
    replacement: "actionRaw !== undefined ? parseNativeInt(actionRaw, -1) + 1 : 0,",
  },
  {
    id: "gep.obj-wipecopy-setne",
    file: "src/engines/siglus/object-properties.ts",
    area: 'gameexe-property',
    description: "prop:65.-1.*.1.2.-1.*.56 wipe_copy setne at 0x5594a8: 2 -> 1, not ===1",
    target: "if (value !== undefined) object.wipeCopy = Boolean(value);",
    replacement: "if (value !== undefined) object.wipeCopy = value === 1;",
  },
  {
    id: "gep.obj-layer-field-swap",
    file: "src/engines/siglus/object-properties.ts",
    area: 'gameexe-property',
    description: "prop:37.2.-1.*.2 layer field (JT[2] +0x3a0), not x",
    target: "property === 2\n        ? 'layer'",
    replacement: "property === 2\n        ? 'x'",
  },
  {
    id: "gep.obj-y-field-swap",
    file: "src/engines/siglus/object-properties.ts",
    area: 'gameexe-property',
    description: "prop:37.2.-1.*.4 y field (JT[4] +0x3dc), not x",
    target: "property === 4\n            ? 'y'",
    replacement: "property === 4\n            ? 'x'",
  },
  {
    id: "gep.obj63-axis-swap",
    file: "src/engines/siglus/object-properties.ts",
    area: 'gameexe-property',
    description: "prop:38.2.-1.*.93.-1.*.63.-1.* is the y offset list (JT[63] +0xa98), not z",
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'x' : property === 63 ? 'z' : 'z';",
  },
  {
    id: "gep.obj63-oob-bound",
    file: "src/engines/siglus/object-properties.ts",
    area: 'gameexe-property',
    description: "prop:63.-1.* offset list bound is offsets.length (leaf 0x55d9f0), not fixed 10",
    target: "const offsets = object.positionOffsets?.[axis];\n    if (value !== undefined && offsets && index >= 0 && index < offsets.length) {",
    replacement: "const offsets = object.positionOffsets?.[axis];\n    if (value !== undefined && offsets && index >= 0 && index < 10) {",
  },
  {
    id: "gep.vm-list-bound-offbyone",
    file: "src/engines/siglus/vm.ts",
    area: 'gameexe-property',
    description: "prop:83.2097152001.-1.* element bound is idx>=size (0x560da0 jle); > admits idx==size",
    target: "if (size !== undefined && (idx < 0 || idx >= size)) {",
    replacement: "if (size !== undefined && (idx < 0 || idx > size)) {",
  },
  {
    id: "gep.vm-root28-size",
    file: "src/engines/siglus/vm.ts",
    area: 'gameexe-property',
    description: "prop:28.-1.* bank size is FLAG.CNT, not FLAG.CNT+1",
    target: "const r = receiver[0]!;\n      if (r >= 25 && r <= 30) return this.flagCount;",
    replacement: "const r = receiver[0]!;\n      if (r >= 25 && r <= 30) return this.flagCount + 1;",
  },
  {
    id: "gep.vm-root35-size",
    file: "src/engines/siglus/vm.ts",
    area: 'gameexe-property',
    description: "prop:35.-1.* bank size is GLOBAL_FLAG.CNT, not +1",
    target: "if (r === 35) return this.globalFlagCount;",
    replacement: "if (r === 35) return this.globalFlagCount + 1;",
  },
  {
    id: "gep.vm-decl-form-shift",
    file: "src/engines/siglus/vm.ts",
    area: 'gameexe-property',
    description: "prop:83.2097152013 declared form resolves by ordinal (movzx si at 0x54cf0d), not +2",
    target: "return [...frame.declarations.values()][elementIndex(member)];",
    replacement: "return [...frame.declarations.values()][elementIndex(member) + 2];",
  },
  {
    id: "gep.tablecolor-pad-width",
    file: "src/engines/siglus/display-message-text.ts",
    area: 'gameexe-property',
    description: "gameexe:COLOR_TABLE.NNN padStart(3,'0') key, not width 2",
    target: "state.config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`)",
    replacement: "state.config.get(`COLOR_TABLE.${String(index).padStart(2, '0')}`)",
  },
  {
    id: "gep.tablecolor-component-swap",
    file: "src/engines/siglus/display-message-text.ts",
    area: 'gameexe-property',
    description: "gameexe:COLOR_TABLE.NNN rgb components in order, not swapped",
    target: "return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;",
    replacement: "return m ? `rgb(${m[2]},${m[1]},${m[3]})` : undefined;",
  },
  {
    id: "gep.extra-switch-onoff-eq1",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'gameexe-property',
    description: "gameexe:CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF setne(%d) at 0x69b3c5: '2' on, not ===1",
    target: "state.game?.config?.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),\n      0,\n    ) !== 0",
    replacement: "state.game?.config?.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),\n      0,\n    ) === 1",
  },
  {
    id: "p16.omv-seek-trunc",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "seek stores raw signed dword +0x15f8 (jt[137] 0x55c284), truncation to int32 not float passthrough",
    target: "this.pausedAt = time | 0;",
    replacement: "this.pausedAt = time;",
  },
  {
    id: "p16.omv-play-double-guard",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "second play() while started must not rebase the clock",
    target: "if (this.disposed || this.startedAt !== undefined) return;",
    replacement: "if (this.disposed && this.startedAt !== undefined) return;",
  },
  {
    id: "p16.omv-pause-raw-clock",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "pause freezes raw clock +0x15f8 including overshoot, not clamped/wrapped elapsed",
    target: "this.pausedAt = this.rawTime;",
    replacement: "this.pausedAt = this.elapsed;",
  },
  {
    id: "p16.omv-active-end-boundary",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "active is false at exactly duration (check_movie 0x5f58a0)",
    target: "    return this.elapsed < this.info.duration;",
    replacement: "    return this.elapsed <= this.info.duration;",
  },
  {
    id: "p16.omv-needs-end-check-loop",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "looping movies never need an end check",
    target: "return !this.disposed && !this.loop && this.startedAt !== undefined;",
    replacement: "return !this.disposed && this.startedAt !== undefined;",
  },
  {
    id: "p16.omv-frame-boundary-ceil",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "frame search 0x6f78f0 returns first frame with end >= time (cmp/jle 0x6f7970), boundary belongs to earlier frame",
    target: "Math.ceil(Math.trunc(elapsed) / frameTime) - 1",
    replacement: "Math.ceil(Math.trunc(elapsed) / frameTime)",
  },
  {
    id: "p16.omv-degenerate-frametime-guard",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "frameTime 0 must gate to frame 0 in the 0x6f78f0 selection",
    target: "if (!(frameTime > 0) || !(duration > 0)) return 0;",
    replacement: "if (!(frameTime >= 0) || !(duration > 0)) return 0;",
  },
  {
    id: "p16.omv-end-loop-guard",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "set_movie_end_loop jt[171] at 0x55c31b applies only to looping movies",
    target: "if (!this.loop) return;",
    replacement: "if (this.loop) return;",
  },
  {
    id: "p16.omv-end-loop-seek-elapsed",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "looping-to-one-shot conversion seeks to wrapped cycle position (jt[171] 0x55c32b clears loop byte only)",
    target: "this.seek(elapsed);",
    replacement: "this.seek(this.rawTime);",
  },
  {
    id: "p16.omv-pump-pending-guard",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "worker requests must serialize behind the pending reply",
    target: "    if (this.pending) return;",
    replacement: "    if (this.pending && false) return;",
  },
  {
    id: "p16.omv-seek-rebases-playing",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "seek while playing must rebase startedAt (raw store jt[137] 0x55c284)",
    target: "if (this.startedAt !== undefined) this.startedAt = performance.now() - this.pausedAt;",
    replacement: "if (this.startedAt === undefined) this.startedAt = performance.now() - this.pausedAt;",
  },
  {
    id: "p16.omv-loop-elapsed-modulo",
    file: "src/video/siglus-omv-playback.ts",
    area: "omv-playback",
    description: "looping elapsed wraps by duration (native render wrap 0x6034fa), raw clock unbounded",
    target: "time % this.info.duration",
    replacement: "time % this.info.frameTime",
  },
  {
    id: "p16.pcm-seek-align-invert",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "seek must reject unaligned byte offsets and accept aligned ones",
    target: "if (command.byteOffset % this.frameBytes !== 0)",
    replacement: "if (command.byteOffset % this.frameBytes === 0)",
  },
  {
    id: "p16.pcm-notification-range-boundary",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "notification offset == buffer length is outside the buffer (0xffffffff sentinel exempt)",
    target: "offset >= this.bytes.length && offset !== 0xffffffff",
    replacement: "offset > this.bytes.length && offset !== 0xffffffff",
  },
  {
    id: "p16.pcm-volume-floor-boundary",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "volume -10000 dB is the valid DirectSound silence floor, not out of range",
    target: "      case 'volume':\n        if (\n          !Number.isInteger(command.decibels) ||\n          command.decibels < -10000 ||",
    replacement: "      case 'volume':\n        if (\n          !Number.isInteger(command.decibels) ||\n          command.decibels <= -10000 ||",
  },
  {
    id: "p16.pcm-stop-sentinel-offset",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "stop queues the 0xffffffff sentinel notification, not offset 0",
    target: "this.notify(0xffffffff);",
    replacement: "this.notify(0);",
  },
  {
    id: "p16.pcm-advance-notify-boundary",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "notification fires when the advance lands exactly on the offset",
    target: "offset > this.cursor && offset <= next && offset < this.bytes.length",
    replacement: "offset > this.cursor && offset < next && offset < this.bytes.length",
  },
  {
    id: "p16.pcm-volume-db-divisor",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "DirectSound volume law is 10^(centibel-dB/2000)",
    target: "this.volume = command.decibels <= -10000 ? 0 : Math.pow(10, command.decibels / 2000);",
    replacement: "this.volume = command.decibels <= -10000 ? 0 : Math.pow(10, command.decibels / 1000);",
  },
  {
    id: "p16.pcm-write-wrap-min",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "ring write splits at buffer end with the shorter first span",
    target: "const first = Math.min(bytes.length, this.bytes.length - offset);",
    replacement: "const first = Math.max(bytes.length, this.bytes.length - offset);",
  },
  {
    id: "p16.pcm-seek-phase-reset",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "seek resets rational interpolation phase so no fractional leak crosses the seek",
    target: "        this.cursor = command.byteOffset;\n        this.phase = 0;",
    replacement: "        this.cursor = command.byteOffset;",
  },
  {
    id: "p16.pcm-8bit-divisor",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "unsigned 8-bit PCM centers at 128 scaled by 128",
    target: "return (value - 128) / 128;",
    replacement: "return (value - 128) / 127;",
  },
  {
    id: "p16.pcm-16bit-divisor",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "signed 16-bit PCM divisor is 32768",
    target: "((value << 16) >> 16) / 32768",
    replacement: "((value << 16) >> 16) / 32767",
  },
  {
    id: "p16.pcm-24bit-shift",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "24-bit sign extension shifts left 8 then arithmetic right 8",
    target: "((value << 8) >> 8) / 8388608",
    replacement: "((value << 9) >> 8) / 8388608",
  },
  {
    id: "p16.pcm-interp-end-guard",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "non-looping interpolation at the final frame must hold it, not sample past the end",
    target: "            const second =\n              next < this.bytes.length || this.looping",
    replacement: "            const second =\n              next <= this.bytes.length || this.looping",
  },
  {
    id: "p16.pcm-pan-channel-swap",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "pan left gain applies to channel 0, right gain to channel 1",
    target: "channel === 0 ? this.left : channel === 1 ? this.right : 1",
    replacement: "channel === 0 ? this.right : channel === 1 ? this.left : 1",
  },
  {
    id: "p16.pcm-phase-floor-ceil",
    file: "src/audio/mutable-pcm-core.ts",
    area: "mutable-pcm",
    description: "whole source frames consumed per output frame is floor(phase/rate)",
    target: "const frames = Math.floor(this.phase / this.outputRate);",
    replacement: "const frames = Math.ceil(this.phase / this.outputRate);",
  },
  {
    id: "p16.sched-start-guard",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "start() must launch the fill loop exactly once; dropping the launch schedules nothing",
    target: "this.started = true;\n    void this.fill();",
    replacement: "this.started = true;",
  },
  {
    id: "p16.sched-channel-data-index0",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "each output channel reads its own buffer plane, not channel 0 for every channel",
    target: "const output = buffer.getChannelData(channel);",
    replacement: "const output = buffer.getChannelData(0);",
  },
  {
    id: "p16.sched-refill-delay-2500",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "horizon refill is scheduled after 250ms, not 2500ms",
    target: "        this.cancelRefill = scheduleFrameDeadline(250, () => {\n          void this.fill();\n        });",
    replacement: "        this.cancelRefill = scheduleFrameDeadline(2500, () => {\n          void this.fill();\n        });",
  },
  {
    id: "p16.sched-chunk-count-1p5",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "non-looping chunks are 1.5 seconds of frames",
    target: "        const count =\n          this.loopFrame === undefined\n            ? Math.min(Math.ceil(rate * 1.5), this.endFrame - this.cursor)\n            : Math.ceil(rate * 1.5);",
    replacement: "        const count =\n          this.loopFrame === undefined\n            ? Math.min(Math.ceil(rate * 1.0), this.endFrame - this.cursor)\n            : Math.ceil(rate * 1.5);",
  },
  {
    id: "p16.sched-post-read-abort-guard",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "a read resolving after abort must schedule nothing",
    target: "if (signal.aborted || at >= this.stopAt) break;",
    replacement: "if (at >= this.stopAt) break;",
  },
  {
    id: "p16.sched-late-start-shift",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "late chunk starts at at+skip/rate on the timeline, not at the stale slot time",
    target: "node.start(at + skip / rate, skip / rate);",
    replacement: "node.start(at, skip / rate);",
  },
  {
    id: "p16.sched-deinterleave-channel",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "deinterleaving indexes frame*channels+channel",
    target: "output[frame] = pcm[frame * channels + channel]! / 32768;",
    replacement: "output[frame] = pcm[frame * channels]! / 32768;",
  },
  {
    id: "p16.sched-onended-schedule-guard-drop",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "range finishes via last node onended only after the schedule ended, not whenever the node set empties",
    target: "if (this.scheduleEnded && !this.nodes.size) this.finish();",
    replacement: "if (!this.nodes.size) this.finish();",
  },
  {
    id: "p16.sched-first-buffer-sent",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "firstBuffer callback fires once for the first audible buffer only",
    target: "          if (!this.firstBufferSent) {\n            this.firstBufferSent = true;",
    replacement: "          if (!this.firstBufferSent) {",
  },
  {
    id: "p16.sched-refill-ended-guard",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "refill is scheduled while the schedule is unfinished or a finite stop is pending",
    target: "else if (!this.scheduleEnded || Number.isFinite(this.stopAt))",
    replacement: "else if (this.scheduleEnded || Number.isFinite(this.stopAt))",
  },
  {
    id: "p16.sched-read-tail-min",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "tail read is clamped to the frames remaining before the loop end",
    target: "const tail = Math.min(count, this.endFrame - this.cursor);",
    replacement: "const tail = Math.max(count, this.endFrame - this.cursor);",
  },
  {
    id: "p16.sched-loop-cursor-modulo",
    file: "src/audio/scheduled-pcm-range.ts",
    area: "scheduled-pcm",
    description: "cursor after a crossing chunk wraps modulo the loop length, not the chunk count",
    target: "this.cursor = loop + (rest % length);",
    replacement: "this.cursor = loop + (rest % count);",
  },
  {
    id: "p16.cp932-decode-fallback",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "undefined CP932 codes decode to U+30FB, not '?'",
    target: "mapping(CP932_TO_UNICODE, 0x30fb)",
    replacement: "mapping(CP932_TO_UNICODE, 0x3f)",
  },
  {
    id: "p16.cp932-encode-fallback",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "characters without a CP932 code encode as '?' (0x3f)",
    target: "mapping(UNICODE_TO_CP932, 0x3f)",
    replacement: "mapping(UNICODE_TO_CP932, 0x30fb)",
  },
  {
    id: "p16.cp932-lead-9f-boundary",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "IsDBCSLeadByteEx(932) first lead range ends at 0x9f inclusive",
    target: "byte <= 0x9f",
    replacement: "byte < 0x9f",
  },
  {
    id: "p16.cp932-lead-fc-boundary",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "IsDBCSLeadByteEx(932) second lead range ends at 0xfc inclusive",
    target: "byte <= 0xfc",
    replacement: "byte < 0xfc",
  },
  {
    id: "p16.cp932-zero-trail-rule",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "lead byte followed by 0x00 decodes on its own; the zero is its own code",
    target: "bytes[offset + 1] !== 0",
    replacement: "bytes[offset + 1] === 0",
  },
  {
    id: "p16.cp932-pair-offset-increment",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "consuming a double-byte pair advances past the trail byte",
    target: "table[(first << 8) | bytes[++offset]!]",
    replacement: "table[(first << 8) | bytes[offset]!]",
  },
  {
    id: "p16.cp932-decode-mask",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "decodeCp932Code masks the code to a WORD (0xffff) instead of a byte",
    target: "cp932Decode()[code & 0xffff]!",
    replacement: "cp932Decode()[code & 0xff]!",
  },
  {
    id: "p16.cp932-encode-mask",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "encodeCp932Unit masks the UTF-16 unit to a WORD (0xffff)",
    target: "cp932Encode()[unit & 0xffff]!",
    replacement: "cp932Encode()[unit & 0xff]!",
  },
  {
    id: "p16.cp932-doublebyte-threshold",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "only codes above 0xff emit a lead byte; 0xff is a single byte",
    target: "if (code > 0xff) bytes.push(code >>> 8);",
    replacement: "if (code >= 0xff) bytes.push(code >>> 8);",
  },
  {
    id: "p16.cp932-exact-roundtrip-invert",
    file: "src/text/cp932.ts",
    area: "cp932",
    description: "encodeCp932Exact returns bytes only when every character round-trips",
    target: "decodeCp932(bytes) === text ? bytes : null",
    replacement: "decodeCp932(bytes) !== text ? bytes : null",
  },
  {
    id: "p16.gdivert-form-dx-dy-swap",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "vertical-form spec field 3 is dx, field 4 is dy",
    target: "dx: Number(match[3]),",
    replacement: "dx: Number(match[4]),",
  },
  {
    id: "p16.gdivert-mincho-face-regex",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "mincho designs selected by Japanese name or the latin 'mincho' (EnumFontFamiliesExW 0x6bec23 context)",
    target: "/明朝|mincho/i",
    replacement: "/明朝/i",
  },
  {
    id: "p16.gdivert-rotate-source-index",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "clockwise rotation reads each source column bottom-up",
    target: "levels[(height - 1 - column) * width + row]!",
    replacement: "levels[(height - column) * width + row]!",
  },
  {
    id: "p16.gdivert-square-guard",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "only non-square (half-width) cells are rotated clockwise",
    target: "if (cell.width !== cell.height) return rotateCellClockwise(cell);",
    replacement: "if (cell.width === cell.height) return rotateCellClockwise(cell);",
  },
  {
    id: "p16.gdivert-design-ternary-swap",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "design selects the matching face's vertical-form table",
    target: "(design === 'mincho' ? MINCHO : GOTHIC).get(character)",
    replacement: "(design === 'mincho' ? GOTHIC : MINCHO).get(character)",
  },
  {
    id: "p16.gdivert-dx-scale-240",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "form offsets are measured in 1/240 of the cell (GDI at 240px)",
    target: "const dx = Math.round((form.dx * n) / 240),",
    replacement: "const dx = Math.round((form.dx * n) / 241),",
  },
  {
    id: "p16.gdivert-dy-round-floor",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "dy scaling rounds to nearest, not floor",
    target: "dy = Math.round((form.dy * n) / 240);",
    replacement: "dy = Math.floor((form.dy * n) / 240);",
  },
  {
    id: "p16.gdivert-turn-r-sy",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "R is a clockwise quarter turn: source (y, n-1-x)",
    target: "        case 'R':\n          sx = y;\n          sy = n - 1 - x;",
    replacement: "        case 'R':\n          sx = y;\n          sy = x;",
  },
  {
    id: "p16.gdivert-turn-t-sx",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "T mirrors across the main diagonal: source (y, x)",
    target: "        case 'T':\n          sx = y;\n          sy = x;",
    replacement: "        case 'T':\n          sx = x;\n          sy = x;",
  },
  {
    id: "p16.gdivert-clip-tx-zero",
    file: "src/text/gdi-vertical-forms.ts",
    area: "gdi-vertical",
    description: "pixels landing on column 0 are inside the cell",
    target: "if (tx >= 0 && tx < n && ty >= 0 && ty < n)",
    replacement: "if (tx > 0 && tx < n && ty >= 0 && ty < n)",
  },
  {
    id: "p16.legacy-includes-ternary-swap",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "legacy-include gate for named commands at global dispatcher 0x54fc20; swapped ternary inverts both paths",
    target: "if (command.name) return state.usesLegacyIncludes ? state.include(command) : undefined;",
    replacement: "if (command.name) return state.usesLegacyIncludes ? undefined : state.include(command);",
  },
  {
    id: "p16.gallery-value-arg-index",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "gallery flag range 32.3.8 applies arg2 as flag value (native 0x55d3d0); arg1 is last",
    target: "const value = n(2);",
    replacement: "const value = n(1);",
  },
  {
    id: "p16.cgtable-lowercase-drop",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "cgtable member 1 case-insensitive name lookup (native 0x55f780)",
    target: "return state.cgTable.get(s(0).toLowerCase()) ?? -1;",
    replacement: "return state.cgTable.get(s(0)) ?? -1;",
  },
  {
    id: "p16.frame-counter-slice-end",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "early frame-action counter route strips channel/op tail via slice(0,-2)",
    target: "return state.frameActionCounter(path.slice(0, -2), path.at(-1)!, args);",
    replacement: "return state.frameActionCounter(path.slice(0, -1), path.at(-1)!, args);",
  },
  {
    id: "p16.counter-wait-elapsed-member",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "scene counter-list wait op 8 reads elapsed via counter member 1 before delay (native 0x55fff9)",
    target: "const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;",
    replacement: "const elapsed = state.counter(state.sceneCounters, id, 2, []) ?? 0;",
  },
  {
    id: "p16.mask-eve-endat-minus-delay",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "one-shot mask eve op 0 stores endAt = now+duration+waitDelay (intevent leaf 0x55db90)",
    target: "endAt: now + duration + waitDelay,",
    replacement: "endAt: now + duration - waitDelay,",
  },
  {
    id: "p16.syscom-root63-gate-to-64",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "root 63 syscom delegation gate (native syscom dispatcher 0x569f60, test pin 0x56a0e3)",
    target: "if (root === 63) {",
    replacement: "if (root === 64) {",
  },
  {
    id: "p16.mouse-pointer-axis-mod-drop",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "mouse root 46 members 0..3 map to pointer axis member%2 (native 0x552e20)",
    target: "return state.display.pointerPosition(member % 2);",
    replacement: "return state.display.pointerPosition(member);",
  },
  {
    id: "p16.se-wait10-skippable-arg",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "SE member 10 wait passes skippable=true via (member === 10) to waitAudio",
    target: "if (member === 8 || member === 10) return state.waitAudio('se', member === 10);",
    replacement: "if (member === 8 || member === 10) return state.waitAudio('se', member === 8);",
  },
  {
    id: "p16.excall-font-bold-field-swap",
    file: "src/engines/siglus/command-router.ts",
    area: "command-router",
    description: "EXCALL script font op 90 set_font_futoku stores the bold override (native 0x54d24e)",
    target: "font.bold = n(0) | 0;",
    replacement: "font.shadow = n(0) | 0;",
  },
  {
    id: "p16.bootstrap-title-split-index",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "openSiglusGame GAMENAME parsing: index 1 is the quoted title, index 0 is the empty prefix",
    target: "const title = config.get('GAMENAME')?.split('\"')[1]?.normalize('NFKC') ?? 'SiglusEngine';",
    replacement: "const title = config.get('GAMENAME')?.split('\"')[0]?.normalize('NFKC') ?? 'SiglusEngine';",
  },
  {
    id: "p16.history-slice-end-off-by-one",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "history checkpoint selection slices backlog through the selected entry inclusive (backlog open native 0x6348d4)",
    target: "const slicedHistory = state.backlog.slice(0, state.backlog.indexOf(selected) + 1);",
    replacement: "const slicedHistory = state.backlog.slice(0, state.backlog.indexOf(selected));",
  },
  {
    id: "p16.reveal-first-glyph-index",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "siglusRevealRun appends first glyph characters[0] when no ruby is pending (async reveal gate native 0x65a79e)",
    target: "const first = characters.length > 0 && !state.display.hasPendingRuby ? characters[0]! : '';",
    replacement: "const first = characters.length > 0 && !state.display.hasPendingRuby ? characters[1]! : '';",
  },
  {
    id: "p16.capture-excall-limit-typeof-invert",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "[65,7] capture-file flag limit source is excallFlagCount() for the native clamp 0x66de1c..0x66de7f",
    target: "limit = typeof state.excallFlagCount === 'function' ? state.excallFlagCount() : 1000;",
    replacement: "limit = typeof state.excallFlagCount !== 'function' ? state.excallFlagCount() : 1000;",
  },
  {
    id: "p16.reveal-controls-readskipping-true",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "siglusRevealRun shows controls with readSkipping=false",
    target: "showMessageControlsOf(state, false, false);",
    replacement: "showMessageControlsOf(state, false, true);",
  },
  {
    id: "p16.flick-waiting-gate-invert",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "flick release gate requires an armed page wait before the FLICK_SCENE shortcut (native measurement 0x6c0770, scene scan 0x633d90)",
    target: "!state.waitingForPage ||",
    replacement: "state.waitingForPage ||",
  },
  {
    id: "p16.bootstrap-savekey-join-separator",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "saveKey hex digest joins bytes with no separator",
    target: "Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');",
    replacement: "Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('-');",
  },
  {
    id: "p16.samplejoypad-guard-key",
    file: "src/engines/siglus/player-bootstrap.ts",
    area: "player-bootstrap",
    description: "sampleJoypadOf dispatches to state.sampleJoypad helper when present before navigator fallback",
    target: "if (hasFunction(state, 'sampleJoypad')) {",
    replacement: "if (hasFunction(state, 'sampleJoypadX')) {",
  },
  {
    id: "p16.show-phase-swap",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "siglusShow root phase title/scene swap",
    target: "state.root.dataset.phase = title ? 'title' : 'scene';",
    replacement: "state.root.dataset.phase = title ? 'scene' : 'title';",
  },
  {
    id: "p16.preload-sparse-invert",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "preload queueFrame skips cuts already resolved in frames but must look up sparse slots",
    target: "if (pattern in frames) return;",
    replacement: "if (!(pattern in frames)) return;",
  },
  {
    id: "p16.system-container-swap",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "front system pages publish to systemFrontLayer, others to systemLayer",
    target: "const container = front ? state.systemFrontLayer : state.systemLayer;",
    replacement: "const container = front ? state.systemLayer : state.systemFrontLayer;",
  },
  {
    id: "p16.stage-slot-order-layer-swap",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "root stage slot datasets copy object order/layer (native object compose tick 0x5fe5b0 context)",
    target: "el.dataset.siglusDrawOrder = String(object.order ?? 0);\n    el.dataset.siglusDrawLayer = String(object.layer ?? 0);",
    replacement: "el.dataset.siglusDrawOrder = String(object.layer ?? 0);\n    el.dataset.siglusDrawLayer = String(object.order ?? 0);",
  },
  {
    id: "p16.title-btn-supported-prefix",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "__sys_title_btn_* sprites supported only for start/prol/exit/load/music/config roles",
    target: "const supported =\n        !object.name.startsWith('__sys_title_btn_') ||",
    replacement: "const supported =\n        !object.name.startsWith('sys_title_btn_') ||",
  },
  {
    id: "p16.system-crossfade-opacity-swap",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "incoming system page crossfades opacity 0->1 over the requested duration",
    target: "animations.push(next.animate({opacity: [0, 1]}, {duration, easing, fill: 'backwards'}));",
    replacement: "animations.push(next.animate({opacity: [1, 0]}, {duration, easing, fill: 'backwards'}));",
  },
  {
    id: "p16.spacehide-visibility-invert",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "space-hidden root slots visibility-hidden only while no message is displayed (compose tick 0x5fe5b0 context)",
    target: "      if (!state.messageDisplayed) {\n        if (!deferStyle) el.style.visibility = 'hidden';",
    replacement: "      if (state.messageDisplayed) {\n        if (!deferStyle) el.style.visibility = 'hidden';",
  },
  {
    id: "p16.text-shadow-inherit-mode",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "object.text shadowMode -1 inherits system messageShadow (string-sprite builder 0x604e89, drop shadow 0x604ea5, outline 0x605120)",
    target: "const resolvedShadowMode =\n        shadowMode === -1\n          ? state.messageShadow",
    replacement: "const resolvedShadowMode =\n        shadowMode === -2\n          ? state.messageShadow",
  },
  {
    id: "p16.button-hoverkey-swap",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "object-button hover key is obj:<layerScope>:<group>:<id>",
    target: "const hoverKey = `obj:${layerScope}:${target.group}:${target.id}`;",
    replacement: "const hoverKey = `obj:${layerScope}:${target.id}:${target.group}`;",
  },
  {
    id: "p16.weather-mode-off-by-one",
    file: "src/engines/siglus/display-compositor.ts",
    area: "display-compositor",
    description: "weather objects with mode>0 mount the weather layer",
    target: "if (object.weather && object.weather.mode > 0) {",
    replacement: "if (object.weather && object.weather.mode > 1) {",
  },
  {
    id: "p16.cast-base-direction-arm-swap",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "cast atlas base name is actorPrefix_base<direction><arm>, not base<arm><direction>",
    target: "const base = [`${actorPrefix}_basex${arm}`, `${actorPrefix}_base${direction}${arm}`].find(exists);",
    replacement: "const base = [`${actorPrefix}_basex${arm}`, `${actorPrefix}_base${arm}${direction}`].find(exists);",
  },
  {
    id: "p16.pen-shift-xy-swap",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "currentPenShiftOf subtracts textMetrics origin from pen offset per-axis",
    target: "return {x: o.x - state.textMetrics.x, y: o.y - state.textMetrics.y};",
    replacement: "return {x: o.y - state.textMetrics.y, y: o.x - state.textMetrics.x};",
  },
  {
    id: "p16.warm-budget-boundary",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "warm-scene file admitted while cumulative size does not exceed the 24MB budget (equality admitted)",
    target: "if (!file || files.has(file) || size + file.size > CAST_ATLAS_WARM_BYTES) continue;",
    replacement: "if (!file || files.has(file) || size + file.size >= CAST_ATLAS_WARM_BYTES) continue;",
  },
  {
    id: "p16.font-proportional-invert",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "bundled font flagged proportional when iiii/WWWW measures differ (font enumeration 0x6beb80 context)",
    target: "context.measureText('iiii').width !== context.measureText('WWWW').width;",
    replacement: "context.measureText('iiii').width === context.measureText('WWWW').width;",
  },
  {
    id: "p16.text-metrics-xy-swap",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "selectMessageWindow maps layout textX/textY into textMetrics x/y",
    target: "state.textMetrics = {\n    x: layout.textX,\n    y: layout.textY,",
    replacement: "state.textMetrics = {\n    x: layout.textY,\n    y: layout.textX,",
  },
  {
    id: "p16.cast-bytes-total-drop",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "LRU byte accounting starts from the new file size before summing stored entries",
    target: "let total = file.size;",
    replacement: "let total = 0;",
  },
  {
    id: "p16.frame-btn-sort-reverse",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "frame-action buttons sorted ascending by BTN id",
    target: "buttonConfigs.sort((a, b) => a.id - b.id);",
    replacement: "buttonConfigs.sort((a, b) => b.id - a.id);",
  },
  {
    id: "p16.window-color-index-plus1",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "appendRun color defaults from per-window messageTextColors keyed by windowIndex",
    target: "color ??= state.messageTextColors?.get(state.windowIndex) ?? -1;",
    replacement: "color ??= state.messageTextColors?.get(state.windowIndex + 1) ?? -1;",
  },
  {
    id: "p16.preload-pair-gate",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "cast preload stages compressed reads in settled pairs so two reads start together",
    target: "if (pending.length % 2 === 0) await Promise.allSettled(pending.slice(-2));",
    replacement: "if (pending.length % 2 === 1) await Promise.allSettled(pending.slice(-2));",
  },
  {
    id: "p16.frame-anchor-zero-boundary",
    file: "src/engines/siglus/display-message-flow.ts",
    area: "display-message-flow",
    description: "frame-action POS anchor 0 is valid within the 0..3 range",
    target: "anchor === undefined ||\n      Number.isNaN(anchor) ||\n      anchor < 0 ||\n      anchor > 3 ||",
    replacement: "anchor === undefined ||\n      Number.isNaN(anchor) ||\n      anchor < 1 ||\n      anchor > 3 ||",
  },
  {
    id: "webgl.shader-mono-weight-green",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "g_Mono green weight is the literal at 0xa8333c (0.5886), not 0.5786",
    target: "export const SIGLUS_MONO_WEIGHTS: readonly [number, number, number] = [0.2989, 0.5886, 0.1145];",
    replacement: "export const SIGLUS_MONO_WEIGHTS: readonly [number, number, number] = [0.2989, 0.5786, 0.1145];",
  },
  {
    id: "webgl.shader-constants-div255",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "constant packing divides record bytes by 255.0 (divss at 0x70e829), not 256",
    target: "const b = (v: number | undefined) => siglusShaderByte(v) / 255;",
    replacement: "const b = (v: number | undefined) => siglusShaderByte(v) / 256;",
  },
  {
    id: "webgl.shader-float-byte-round-half-up",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "RGBA8 conversion rounds half up floor(v*255+0.5), not truncation",
    target: "return Math.floor(clamped * 255 + 0.5);",
    replacement: "return Math.floor(clamped * 255);",
  },
  {
    id: "webgl.shader-mrbd-mono-from-original",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "MRBDColor at 0xa83fa0 dots g_Mono from the original texel org, not the reversed texel",
    target: "  const monoY =\n    SIGLUS_MONO_WEIGHTS[0] * org[0] +\n    SIGLUS_MONO_WEIGHTS[1] * org[1] +\n    SIGLUS_MONO_WEIGHTS[2] * org[2];",
    replacement: "  const monoY =\n    SIGLUS_MONO_WEIGHTS[0] * (1 - org[0]) +\n    SIGLUS_MONO_WEIGHTS[1] * (1 - org[1]) +\n    SIGLUS_MONO_WEIGHTS[2] * (1 - org[2]);",
  },
  {
    id: "webgl.shader-rgb-tint-adds",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "RGBColor at 0xa840c0 adds g_C2 after the tint lerp",
    target: "const rgb = [0, 1, 2].map((ch) => color[ch]! + (c1[ch]! - color[ch]!) * c1[3] + c2[ch]!);",
    replacement: "const rgb = [0, 1, 2].map((ch) => color[ch]! + (c1[ch]! - color[ch]!) * c1[3]);",
  },
  {
    id: "webgl.shader-tonecurve-alpha-retained",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "tonecurve stage retains sprite alpha through the LUT lookup",
    target: "  const rgb = [0, 1, 2].map((ch) => {\n    const mixed = color[ch]! + (lum - color[ch]!) * mono;\n    return curve.channels[ch]![siglusToneCurveIndex(mixed)]! / 255;\n  });\n  return [rgb[0]!, rgb[1]!, rgb[2]!, color[3]];",
    replacement: "  const rgb = [0, 1, 2].map((ch) => {\n    const mixed = color[ch]! + (lum - color[ch]!) * mono;\n    return curve.channels[ch]![siglusToneCurveIndex(mixed)]! / 255;\n  });\n  return [rgb[0]!, rgb[1]!, rgb[2]!, 1];",
  },
  {
    id: "webgl.shader-mask-factor-alpha",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "mask factor multiplies mask luminance by the mask alpha byte",
    target: "return lum * (maskTexel[3] / 255);",
    replacement: "return lum;",
  },
  {
    id: "webgl.shader-blend-fallback-normal",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "blend setter 0x70e010 default path at 0x70e128 is NORMAL for indices outside 1..4",
    target: "return SIGLUS_BLEND_GL_STATES[BLEND_BY_NATIVE_INDEX[mode] ?? 'NORMAL'];",
    replacement: "return SIGLUS_BLEND_GL_STATES[BLEND_BY_NATIVE_INDEX[mode] ?? 'ADD'];",
  },
  {
    id: "webgl.shader-alpha-test-greaterequal",
    file: "src/engines/siglus/webgl/shaders.ts",
    area: "webgl-shaders",
    description: "native alpha test is GREATEREQUAL ref 1 (0x70a07d..0x70a096): alpha equal to ref passes",
    target: "if (refByte > 0 && alpha < refByte / 255) return null;",
    replacement: "if (refByte > 0 && alpha <= refByte / 255) return null;",
  },
  {
    id: "webgl.frame-tuple-quad-in",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "tuple easing 1 is quadratic-in delta*t*t/dur/dur, not linear",
    target: "if (easing === 1) return siglusTruncateInt32((delta * t * t) / dur / dur + from);",
    replacement: "if (easing === 1) return siglusTruncateInt32((delta * t) / dur + from);",
  },
  {
    id: "webgl.frame-tuple-quad-out",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "tuple easing 2 is quadratic-out mirrored from the target, not beyond it",
    target: "if (easing === 2) return siglusTruncateInt32(to - (delta * (t - dur) * (t - dur)) / dur / dur);",
    replacement: "if (easing === 2) return siglusTruncateInt32(to + (delta * (t - dur) * (t - dur)) / dur / dur);",
  },
  {
    id: "webgl.frame-tuple-unknown-easing-holds",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "unknown tuple easing holds the start value until the finish, not the target",
    target: "if (easing === 2) return siglusTruncateInt32(to - (delta * (t - dur) * (t - dur)) / dur / dur);\n  return from;",
    replacement: "if (easing === 2) return siglusTruncateInt32(to - (delta * (t - dur) * (t - dur)) / dur / dur);\n  return to;",
  },
  {
    id: "webgl.frame-transparency-trunc255",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "transparency rep chain truncates by 255 per level (compose tick 0x5feb3f), not 256",
    target: "const trunc255Mul = (a: number, b: number): number => Math.trunc(Math.imul(a | 0, b | 0) / 255);",
    replacement: "const trunc255Mul = (a: number, b: number): number => Math.trunc(Math.imul(a | 0, b | 0) / 256);",
  },
  {
    id: "webgl.frame-gan-cumulative-ge",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "GAN tick 0x69243c selects the first cumulative end >= phase (jge at 0x6924b9)",
    target: "if (cumulative >= clock) {",
    replacement: "if (cumulative > clock) {",
  },
  {
    id: "webgl.frame-gan-nonpositive-first",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "GAN tick 0x69243c still selects frame 0 for a nonpositive total (jle at 0x692440)",
    target: "phase = 0;\n    frameIndex = 0;",
    replacement: "phase = 0;\n    frameIndex = frames.length - 1;",
  },
  {
    id: "webgl.frame-easing-steps-jumpstart",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "steps jump-start reports (step+1)/count, not step/count",
    target: "return jumpStart ? Math.min(1, (step + 1) / count) : step / count;",
    replacement: "return jumpStart ? Math.min(1, step / count) : step / count;",
  },
  {
    id: "webgl.frame-alternate-odd-iteration",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "WAAPI alternate direction reverses odd iterations, not even ones",
    target: "if (alternate && iteration % 2 === 1) fraction = 1 - fraction;",
    replacement: "if (alternate && iteration % 2 === 0) fraction = 1 - fraction;",
  },
  {
    id: "webgl.frame-rotate-tenths-div10",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "quadGeometry converts rotate tenths by /10 then deg2rad via the toRad helper (0x5fe745), not /100",
    target: "const toRad = (tenths: number): number => (tenths / 10) * (Math.PI / 180);",
    replacement: "const toRad = (tenths: number): number => (tenths / 100) * (Math.PI / 180);",
  },
  {
    id: "webgl.frame-alpha-byte-low-byte",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-frame-clock",
    description: "sprite copy keeps the transparency low byte (0x6388e6): alphaByte wraps mod 256",
    target: "const alphaByte = transparency & 0xff;",
    replacement: "const alphaByte = transparency;",
  },
  {
    id: "webgl.texcache-tonecurve-nearest",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "tonecurve LUT textures sample NEAREST like masks, not LINEAR",
    target: "return kind === 'mask' || kind === 'toneCurve';",
    replacement: "return kind === 'mask';",
  },
  {
    id: "webgl.texcache-lut-alpha-255",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "256x1 tonecurve LUT texels pack alpha 255",
    target: "bytes[texel + 3] = 255;",
    replacement: "bytes[texel + 3] = 0;",
  },
  {
    id: "webgl.texcache-lut-channel-256",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "tonecurve loader caps channels at exactly 256 entries (0x6b319e cmp 0x100)",
    target: "channels.some((channel) => !channel || channel.length !== 256)",
    replacement: "channels.some((channel) => !channel || channel.length !== 255)",
  },
  {
    id: "webgl.texcache-get-promotes-mru",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "get() promotes the hit to most-recently-used so it survives eviction",
    target: "    this.hits++;\n    this.entries.delete(key);\n    this.entries.set(key, handle);\n    return handle;",
    replacement: "    this.hits++;\n    this.entries.delete(key);\n    return handle;",
  },
  {
    id: "webgl.texcache-pinned-skipped",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "budget eviction skips pinned entries",
    target: "if (key !== protectedKey && !this.pinned.has(key)) {",
    replacement: "if (key !== protectedKey) {",
  },
  {
    id: "webgl.texcache-no-premultiply",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "uploads stay straight-alpha: UNPACK_PREMULTIPLY_ALPHA_WEBGL=false",
    target: "gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);",
    replacement: "gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);",
  },
  {
    id: "webgl.texcache-tonecurve-key",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "uploadToneCurve stores under tone-curve:<toneCurveNo> verbatim",
    target: "const key = siglusToneCurveTextureKey(toneCurveNo);",
    replacement: "const key = siglusToneCurveTextureKey(toneCurveNo + 1);",
  },
  {
    id: "webgl.texcache-handle-bytes-rgba",
    file: "src/engines/siglus/webgl/texture-cache.ts",
    area: "webgl-texture-cache",
    description: "handle byte accounting is width*height*4 RGBA8 bytes",
    target: "bytes: resolved.width * resolved.height * 4,",
    replacement: "bytes: resolved.width * resolved.height * 3,",
  },
  {
    id: "webgl.xform-rotation-z-sign",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "RotationZ row-vector form gives x'=cos*x-sin*y (subss at 0x637fb5)",
    target: "return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];",
    replacement: "return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];",
  },
  {
    id: "webgl.xform-rotation-y-sign",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "RotationY D3DX form stores -s at _13 and +s at _31",
    target: "return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];",
    replacement: "return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];",
  },
  {
    id: "webgl.xform-scale-permille-div1000",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "scale permille divides by 1000.0 (divss at 0x5fe6f8), not 100",
    target: "return Math.fround(Math.fround(permille) / SIGLUS_TRANSFORM_CONSTANTS.scaleDivisor);",
    replacement: "return Math.fround(Math.fround(permille) / 100);",
  },
  {
    id: "webgl.xform-rotate-tenths-div10",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "rotation tenths divide by 10.0 (divss at 0x5fe745), not 100",
    target: "const degrees = Math.fround(Math.fround(tenths) / SIGLUS_TRANSFORM_CONSTANTS.tenthsDivisor);",
    replacement: "const degrees = Math.fround(Math.fround(tenths) / 100);",
  },
  {
    id: "webgl.xform-lookat-x-translation",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "LookAtLH translation is -dot(axis,eye) at 0x403888, not +dot",
    target: "    -vec3Dot(xaxis, eye),",
    replacement: "    vec3Dot(xaxis, eye),",
  },
  {
    id: "webgl.xform-fovlh-nz-sign",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "PerspectiveFovLH _43 is -zn*zf/(zf-zn) (0x403a65), not positive",
    target: "return [yScale / aspect, 0, 0, 0, 0, yScale, 0, 0, 0, 0, zScale, 1, 0, 0, -zn * zScale, 0];",
    replacement: "return [yScale / aspect, 0, 0, 0, 0, yScale, 0, 0, 0, 0, zScale, 1, 0, 0, zn * zScale, 0];",
  },
  {
    id: "webgl.xform-offcenter-x31",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "PerspectiveOffCenterLH _31 is (l+r)/(l-r) (0x403ad9), not inverted",
    target: "    (left + right) / (left - right),",
    replacement: "    (left - right) / (left + right),",
  },
  {
    id: "webgl.xform-project-y-flip",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "screen projection flips NDC Y: y=((1-ndcY)/2)*height",
    target: "y: ((1 - ndcY) / 2) * viewport.height,",
    replacement: "y: ((ndcY + 1) / 2) * viewport.height,",
  },
  {
    id: "webgl.xform-compose-record-scale-mul",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "record compose 0x638350 multiplies child scale by parent scale, not adds",
    target: "child.scale[0]! * parent.scale[0]!,",
    replacement: "child.scale[0]! + parent.scale[0]!,",
  },
  {
    id: "webgl.xform-default-camera-far-minus-near",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-transforms",
    description: "default camera k uses far-near 9999 (0x6212a1/0x621409 zn=1 zf=10000), not 10000",
    target: "farMinusNear: 9999,",
    replacement: "farMinusNear: 10000,",
  },
  {
    id: "webgl.wipe-slope-span-254",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "mask transfer slope span is 254 (slope 255-254*softness), not 255",
    target: "slopeSpan: 254,",
    replacement: "slopeSpan: 255,",
  },
  {
    id: "webgl.wipe-slope-intercept-plus1",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "mask intercept is (slope+1)*progress-slope, not slope*progress-slope",
    target: "return Object.freeze({slope, intercept: (slope + 1) * clamp01(progress01) - slope});",
    replacement: "return Object.freeze({slope, intercept: slope * clamp01(progress01) - slope});",
  },
  {
    id: "webgl.wipe-starttime-seed",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "wipe clock seeds elapsed from startTime (0x630f54 copy), not zero",
    target: "const elapsed = Math.trunc(startTime) + Math.max(0, Math.trunc(now - spec.started));",
    replacement: "const elapsed = Math.max(0, Math.trunc(now - spec.started));",
  },
  {
    id: "webgl.wipe-finished-at-duration",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "wipe finish gate fires when elapsed reaches duration (0x630ff1), not only past it",
    target: "finished: duration <= 0 || elapsed >= duration,",
    replacement: "finished: duration <= 0 || elapsed > duration,",
  },
  {
    id: "webgl.wipe-fan-quadrant-range",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "fan wipe quadrant accepts 0..3 (clamped [0,4)), so quadrant 3 is valid",
    target: "quadrant: quadrant >= 0 && quadrant < 4 ? Math.trunc(quadrant) : 0,",
    replacement: "quadrant: quadrant >= 0 && quadrant < 3 ? Math.trunc(quadrant) : 0,",
  },
  {
    id: "webgl.wipe-mask-rgba-alpha-channel",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "mask RGBA expansion writes the mask byte into alpha (+3), not red",
    target: "for (let i = 0; i < values.length; i++) rgba[i * 4 + 3] = values[i]!;",
    replacement: "for (let i = 0; i < values.length; i++) rgba[i * 4] = values[i]!;",
  },
  {
    id: "webgl.wipe-blend-front-alpha",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "wipe blend scales front contribution by front alpha (fa=a*front.a)",
    target: "const fa = a * (front[3]! / 255);",
    replacement: "const fa = a;",
  },
  {
    id: "webgl.wipe-quake-offset-y-sign",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "quake uv offset Y is -dy/H (stage Y down vs GL uv Y up), not +dy/H",
    target: "plusZero(-quake.dy / size.height),",
    replacement: "plusZero(quake.dy / size.height),",
  },
  {
    id: "webgl.wipe-quake-sample-center",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-wipes",
    description: "quake sample uv is center+(uv-center-offset)/zoom, not offset-only",
    target: "  return Object.freeze([\n    cu! + (uv[0]! - cu! - ou!) / uniforms.zoom,\n    cv! + (uv[1]! - cv! - ov!) / uniforms.zoom,\n  ] as const);",
    replacement: "  return Object.freeze([\n    cu! + (uv[0]! - ou!) / uniforms.zoom,\n    cv! + (uv[1]! - ov!) / uniforms.zoom,\n  ] as const);",
  },
  {
    id: "webgl.hit-alpha-threshold-one",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "button alpha test threshold is byte 1 (setne copy at 0x5fe427): byte 1 hits, byte 0 misses",
    target: "export const SIGLUS_HIT_ALPHA_THRESHOLD = 1;",
    replacement: "export const SIGLUS_HIT_ALPHA_THRESHOLD = 2;",
  },
  {
    id: "webgl.hit-draw-state-order",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "draw state reads decided/pushed (2) before sticky hit (1) at 0x6027f7",
    target: "  if (input.decided || input.stickyPushed) return 2;\n  if (input.stickyHit) return 1;",
    replacement: "  if (input.stickyHit) return 1;\n  if (input.decided || input.stickyPushed) return 2;",
  },
  {
    id: "webgl.hit-contains-right-clamp",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "button hit bounds clamp content right to frame width with min, not max",
    target: "const right = Math.min(input.width, cutRight!);",
    replacement: "const right = Math.max(input.width, cutRight!);",
  },
  {
    id: "webgl.hit-clip-right-exclusive",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "destination clip covers [left,right): a point on the right edge is outside",
    target: "return x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom;",
    replacement: "return x >= clip.left && x <= clip.right && y >= clip.top && y < clip.bottom;",
  },
  {
    id: "webgl.hit-rect-alpha-boundary",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "rect button alpha byte 1 passes the alpha test (threshold is < 1 misses)",
    target: "if (info.alphaTest && rect.a < SIGLUS_HIT_ALPHA_THRESHOLD) return null;",
    replacement: "if (info.alphaTest && rect.a <= SIGLUS_HIT_ALPHA_THRESHOLD) return null;",
  },
  {
    id: "webgl.hit-transformed-scalez",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "a scaled ancestor (scaleZ included) marks children transformed for picking",
    target: "    quad.scale[1] !== 1000 ||\n    quad.scaleZ !== 1000 ||\n    quad.rotateX !== 0 ||",
    replacement: "    quad.scale[1] !== 1000 ||\n    quad.rotateX !== 0 ||",
  },
  {
    id: "webgl.hit-gan-quads-skip",
    file: "src/engines/siglus/webgl/hit-test.ts",
    area: "webgl-hit-test",
    description: "GAN quads are never button candidates",
    target: "if (quad.gan) return null;",
    replacement: "if (false) return null;",
  },
  {
    id: "webgl.composer-clip-left-max",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "clip intersection takes max of lefts (cmovl at 0x6382c9), not min",
    target: "left: Math.max(a.left, b.left),",
    replacement: "left: Math.min(a.left, b.left),",
  },
  {
    id: "webgl.composer-clip-empty-strict",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "a clip with right==left covers no pixels and is empty",
    target: "return !(clip.right > clip.left) || !(clip.bottom > clip.top);",
    replacement: "return !(clip.right >= clip.left) || !(clip.bottom >= clip.top);",
  },
  {
    id: "webgl.composer-corners-br",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "rect corners are TL TR BR BL: BR is (x+width, y+height)",
    target: "    [x + width, y + height],",
    replacement: "    [x + width, y],",
  },
  {
    id: "webgl.composer-resolve-ranged-gate",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "ranged effects fold only when (order,layer) is in range incl. the includes set (gate 0x61fe60)",
    target: "if (siglusComposerEffectInRange(ranged.range, order, layer, ranged.includes))\n      overlays.push(ranged.bytes);",
    replacement: "if (!siglusComposerEffectInRange(ranged.range, order, layer, ranged.includes))\n      overlays.push(ranged.bytes);",
  },
  {
    id: "webgl.composer-resolve-alpha-default",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "resolveColor defaults the transparency byte to 255 (opaque)",
    target: "transparency: siglusShaderByte(input.alphaByte ?? 255),",
    replacement: "transparency: siglusShaderByte(input.alphaByte ?? 0),",
  },
  {
    id: "webgl.composer-effect-range-swap",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "effect range tests (order, layer) in that order (0x61fe6e/0x61fe78), not swapped",
    target: "return isInSiglusWipeRange(order, layer, range);",
    replacement: "return isInSiglusWipeRange(layer, order, range);",
  },
  {
    id: "webgl.composer-effect-bytes-dark",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-composer",
    description: "composer effect bytes carry the dark byte through verbatim",
    target: "dark: effect.dark,",
    replacement: "dark: 0,",
  },
  {
    id: "p6live.dirty-saved-elapsed-frozen",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dirty-loop",
    description: "Saved-elapsed (frozen) clocks must not need continuous frames: liveElapsed returns undefined for staged clocks",
    target: "  if (savedElapsed !== undefined) return undefined;",
    replacement: "  if (false) return undefined;",
  },
  {
    id: "p6live.dirty-intevent-finish-boundary",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dirty-loop",
    description: "A mode-0 intEvent is settled at t == duration (native finish gate 0x5d3d70), not only past it",
    target: "    if (t >= duration) return false;",
    replacement: "    if (t > duration) return false;",
  },
  {
    id: "p6live.dirty-waapi-infinite",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dirty-loop",
    description: "Infinite-iteration WAAPI events need continuous frames forever",
    target: "  if (!Number.isFinite(iterations)) return true;",
    replacement: "  if (!Number.isFinite(iterations)) return false;",
  },
  {
    id: "p6live.dirty-tuple-boundary",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dirty-loop",
    description: "A tuple channel settles at elapsed == duration+delay, not only past it",
    target: "  return elapsed !== undefined && elapsed < duration + delay;",
    replacement: "  return elapsed !== undefined && elapsed <= duration + delay;",
  },
  {
    id: "p6live.dirty-weather-mode",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dirty-loop",
    description: "Weather with mode != 0 needs continuous frames; inverted gate paints weather only when off",
    target: "    (weather.mode === 1 || weather.mode === 2) &&",
    replacement: "    (weather.mode !== 1 && weather.mode !== 2) &&",
  },
  {
    id: "p6live.dirty-gan-finite-total-boundary",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-masks-gan",
    description: "A finite GAN settles once its elapsed reaches the sequence total (tick 0x69243c), not past it",
    target: "else if (objectGanElapsed(gan, now) < total) {",
    replacement: "else if (objectGanElapsed(gan, now) <= total) {",
  },
  {
    id: "p6live.dirty-gan-looping-frames",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-masks-gan",
    description: "A looping GAN with a loaded frame table wraps modulo its total forever (idiv at 0x6924a7)",
    target: "        if (gan.loop) out.push({reason: 'gan', kind: 'gan'});",
    replacement: "        if (false) out.push({reason: 'gan', kind: 'gan'});",
  },
  {
    id: "p6live.dirty-scene-quake-active",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-live-quakes",
    description: "An evaluated scene with an active quake needs continuous frames",
    target: "  if (scene.quake?.active) out.add('quakes');",
    replacement: "  if (false) out.add('quakes');",
  },
  {
    id: "p6live.dirty-wipe-finished-invert",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Wipe continuity is the negation of finished (progress leaf finish gate 0x630ff1)",
    target: "    return (\n      !candidate.finished &&\n      candidate.duration > 0 &&\n      candidate.elapsed < candidate.duration\n    );",
    replacement: "    return candidate.finished;",
  },
  {
    id: "p6live.dirty-quake-array-active",
    file: "src/engines/siglus/display-webgl-quakes.ts",
    area: "webgl-p6-live-quakes",
    description: "Quake spec arrays need continuous frames exactly while evaluateSiglusQuakeFrame reports active",
    target: "      return evaluateSiglusQuakeFrame(quakes, now).active;",
    replacement: "      return !evaluateSiglusQuakeFrame(quakes, now).active;",
  },
  {
    id: "p6live.dirty-mask-xevent",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-masks-gan",
    description: "Live mask xEvent currents keep the dirty loop ticking while they run",
    target: "      ((source.xEvent && siglusIntEventNeedsContinuousFrames(source.xEvent, now)) ||\n        (source.yEvent && siglusIntEventNeedsContinuousFrames(source.yEvent, now))) &&",
    replacement: "      (source.yEvent && siglusIntEventNeedsContinuousFrames(source.yEvent, now)) &&",
  },
  {
    id: "p6live.dirty-loop-double-schedule",
    file: "src/engines/siglus/clock.ts",
    area: "webgl-p6-dirty-loop",
    description: "The frame loop must not schedule a second tick while one is already pending",
    target:
      "    if (this.disposed || this.rafHandle !== undefined || !this.hasRunnableSubscriber()) return;",
    replacement: "    if (this.disposed || !this.hasRunnableSubscriber()) return;",
  },
  {
    id: "p6live.dirty-present-starts-loop",
    file: "src/engines/siglus/display-webgl.ts",
    area: "webgl-p6-dirty-loop",
    description: "A present that still needs continuous frames must actually schedule the next rAF tick",
    target: "      state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;\n      const counts = {...(state.webglContinuousReasons ?? {})};\n      for (const reason of continuousReasons) counts[reason] = (counts[reason] ?? 0) + 1;\n      state.webglContinuousReasons = counts;\n      startWebGlFrameLoop(state);",
    replacement: "      state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;\n      const counts = {...(state.webglContinuousReasons ?? {})};\n      for (const reason of continuousReasons) counts[reason] = (counts[reason] ?? 0) + 1;\n      state.webglContinuousReasons = counts;\n      void 0;",
  },
  {
    id: "p6live.dirty-settled-stops-loop",
    file: "src/engines/siglus/display-webgl.ts",
    area: "webgl-p6-dirty-loop",
    description: "A settled present must stop the frame loop instead of scheduling another tick",
    target: "      state.webglIdleFramesSkipped = (state.webglIdleFramesSkipped ?? 0) + 1;\n      siglusStopWebGlFrameLoop(state);",
    replacement: "      state.webglIdleFramesSkipped = (state.webglIdleFramesSkipped ?? 0) + 1;\n      startWebGlFrameLoop(state);",
  },
  {
    id: "p6live.dirty-epoch-bump",
    file: "src/engines/siglus/display-webgl.ts",
    area: "webgl-p6-dirty-loop",
    description: "Each successful steady present bumps the dirty epoch exactly once",
    target: "    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;\n    state.webglFailed = false;\n    state.compositorFallbackReason = undefined;\n    syncWebGlDomVisibility(state, drawn, liveQuakes);",
    replacement: "    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 0;\n    state.webglFailed = false;\n    state.compositorFallbackReason = undefined;\n    syncWebGlDomVisibility(state, drawn, liveQuakes);",
  },
  {
    id: "p6live.owned-mask-gate",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-dom-skip",
    description: "A masked sprite stays DOM-owned until its mask graphic is decoded",
    target: "  if (object.mask !== undefined && assets?.maskAvailable !== true) return false;",
    replacement: "  if (false) return false;",
  },
  {
    id: "p6live.owned-gan-gate-invert",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-dom-skip",
    description: "A GAN sprite is GPU-owned only when its frame table is loaded, not the inverse",
    target: "  if ((object.gan?.file || object.gan?.sequence !== undefined) && assets?.ganAvailable !== true)",
    replacement: "  if ((object.gan?.file || object.gan?.sequence !== undefined) && assets?.ganAvailable === true)",
  },
  {
    id: "p6live.owned-pattern-cycle",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-dom-skip",
    description: "Pattern-cycle objects stay DOM-owned (WAAPI), never GPU-owned",
    target: "  if (object.patternCycle) return false;",
    replacement: "  if (false) return false;",
  },
  {
    id: "p6live.owned-ch90-gate",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-dom-skip",
    description: "ch:90 step-sequence objects stay DOM-owned, never GPU-owned",
    target: "  if (object.intEvents?.has('ch:90')) return false;",
    replacement: "  if (false) return false;",
  },
  {
    id: "p6live.owned-tone-gate-invert",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-dom-skip",
    description: "A tone-curved sprite stays DOM-owned when no LUT is uploaded (toneAvailable !== true)",
    target: "toneCurveAvailable !== true",
    replacement: "toneCurveAvailable !== false",
  },
  {
    id: "p6live.dom-skip-failed-gate",
    file: "src/engines/siglus/display-webgl-dom-skip.ts",
    area: "webgl-p6-dom-skip",
    description: "DOM paints may be skipped only while the presenter is live and not in failed fallback",
    target: "  return !!state?.webglPresenter && !state.webglDisposed && !state.webglFailed;",
    replacement: "  return !!state?.webglPresenter && !state.webglDisposed;",
  },
  {
    id: "p6live.live-assets-mask-lowercase",
    file: "src/engines/siglus/display-webgl-masks-gan.ts",
    area: "webgl-p6-dom-skip",
    description: "Mask graphics resolve by exact name first, then the lowercase key the loader stashes",
    target: "  return state.maskGraphics.get(name) ?? state.maskGraphics.get(name.toLowerCase());",
    replacement: "  return state.maskGraphics.get(name);",
  },
  {
    id: "p6live.live-assets-gan-key-sequence",
    file: "src/engines/siglus/display-webgl-masks-gan.ts",
    area: "webgl-p6-dom-skip",
    description: "GAN availability follows the exact siglusGanSequenceKey(file, sequence), not the next sequence",
    target: "ganAvailable = !!state?.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence))?.length;",
    replacement: "ganAvailable = !!state?.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence + 1))?.length;",
  },
  {
    id: "p6live.live-mask-sources-preference",
    file: "src/engines/siglus/display-webgl-masks-gan.ts",
    area: "webgl-p6-dom-skip",
    description: "An explicit masks map wins over objectMasks entries entirely",
    target: "  return state?.masks ?? state?.objectMasks;",
    replacement: "  return state?.objectMasks ?? state?.masks;",
  },
  {
    id: "p6live.zorder-barrier-first-dom",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "The hybrid barrier is the FIRST DOM-owned object in draw order (comparator 0x6143c0), not the first GL one",
    target: "  const barrierIndex = entries.findIndex((entry) => !entry.glOwned);",
    replacement: "  const barrierIndex = entries.findIndex((entry) => entry.glOwned);",
  },
  {
    id: "p6live.zorder-tuple-or-sequence",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "GL-below-barrier needs both sequence position AND (order,layer) tuple strictly below the barrier",
    target: "    if (index < barrierIndex && tupleCmp < 0) glBelowBarrier.push(entry.object);",
    replacement: "    if (index < barrierIndex || tupleCmp < 0) glBelowBarrier.push(entry.object);",
  },
  {
    id: "p6live.zorder-childsort-descending",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "childSortType 1 parents sort children by descending z first, like orderedObjects",
    target: "        (childSortType === 1 ? (b.object.z ?? 0) - (a.object.z ?? 0) : 0) ||",
    replacement: "        (childSortType === 1 ? (a.object.z ?? 0) - (b.object.z ?? 0) : 0) ||",
  },
  {
    id: "p6live.zorder-invisible-filter",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "Invisible objects (and their subtrees) never participate in the hybrid partition",
    target: "      .filter((sibling) => sibling.object.visible !== false)",
    replacement: "      .filter((sibling) => sibling.object.visible === false)",
  },
  {
    id: "p6live.zorder-barrier-tuple-order",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "The hybrid barrier tuple is (order, layer) in that order, never swapped",
    target: "  const barrier: readonly [number, number] | undefined = barrierEntry\n    ? Object.freeze([barrierEntry.order, barrierEntry.layer] as const)",
    replacement: "  const barrier: readonly [number, number] | undefined = barrierEntry\n    ? Object.freeze([barrierEntry.layer, barrierEntry.order] as const)",
  },
  {
    id: "p6live.zorder-wrapper-not-barrier",
    file: "src/engines/siglus/display-webgl-zorder.ts",
    area: "webgl-p6-zorder",
    description: "An empty visual wrapper is neither GL-owned nor a barrier; inverting makes real DOM layers GL-owned",
    target: "  return !siglusStageObjectHasVisualContent(object);",
    replacement: "  return siglusStageObjectHasVisualContent(object);",
  },
  {
    id: "p6live.effects-screen-aggregate-gate",
    file: "src/engines/siglus/display-webgl-effects.ts",
    area: "webgl-p6-live-effects",
    description: "A content-bearing setScreenEffect aggregate must synthesize the 70.0 screen slot",
    target: "  if (screen && screenEffectHasContent(screen))",
    replacement: "  if (false)",
  },
  {
    id: "p6live.effects-ranged-slot-key",
    file: "src/engines/siglus/display-webgl-effects.ts",
    area: "webgl-p6-live-effects",
    description: "Range-carrying ranged aggregates synthesize 38.<i> front slots the frame clock can range-gate",
    target: "      slots.set(`38.${index}`, slotFromScreenEffect(ranged.value, ranged.range));",
    replacement: "      slots.set(`38x${index}`, slotFromScreenEffect(ranged.value, ranged.range));",
  },
  {
    id: "p6live.effects-predicate-offset",
    file: "src/engines/siglus/display-webgl-effects.ts",
    area: "webgl-p6-live-effects",
    description: "Predicate-only ranged effects carry their evaluated x/y offset into the compositor corners",
    target: "      offset: [current.x ?? 0, current.y ?? 0],",
    replacement: "      offset: [0, 0],",
  },
  {
    id: "p6live.effects-slot-event-prop-offset",
    file: "src/engines/siglus/display-webgl-effects.ts",
    area: "webgl-p6-live-effects",
    description: "Aggregate effect events are stored at prop+14, the slotCurrent lookup offset in the frame clock",
    target: "    if (prop >= 0 && prop <= 13) events.set(prop + 14, event);",
    replacement: "    if (prop >= 0 && prop <= 13) events.set(prop + 15, event);",
  },
  {
    id: "p6live.fc-excall-gate",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-effects",
    description: "65.1.* front slots fold only while EXCALL is allocated (gate 0x62036b), never unconditionally",
    target: "  return key.startsWith('38.') || (context.excallAllocated !== false && key.startsWith('65.1.'));",
    replacement: "  return key.startsWith('38.') || key.startsWith('65.1.');",
  },
  {
    id: "p6live.fc-effect-end-order-prop",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-effects",
    description: "The ranged end order is prop 29 (+0x310), not the begin-order prop 28",
    target: "    endOrder: props.get(29) ?? 0,",
    replacement: "    endOrder: props.get(28) ?? 0,",
  },
  {
    id: "p6live.fc-screen-slot-prefix",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-effects",
    description: "Scene screen effects compose only from 70.* slots, not 71.*",
    target: "key.startsWith('70.')",
    replacement: "key.startsWith('71.')",
  },
  {
    id: "p6live.fc-front-range-gate-invert",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live",
    description: "Front slots fold only for in-range (order,layer) records (gate 0x61fe60), not out-of-range ones",
    target: "    if (!isInSiglusWipeRange(order, layer, range)) continue;",
    replacement: "    if (isInSiglusWipeRange(order, layer, range)) continue;",
  },
  {
    id: "p6live.fc-tint-rate-gate",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-effects",
    description: "The tint fold runs when either rate is nonzero (je at 0x638185 skips only when both are zero)",
    target: "    if (slotRate !== 0 || colorRate !== 0) {",
    replacement: "    if (slotRate !== 0 && colorRate !== 0) {",
  },
  {
    id: "p6live.composer-screen-offset-drop",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-p6-live-effects",
    description: "The scene screen effect x/y offset must shift drawn corners in renderScene",
    target: ": [scene.effect.x, scene.effect.y];",
    replacement: ": [0, 0];",
  },
  {
    id: "p6live.composer-gan-alpha-source",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-p6-masks-gan",
    description: "GAN frame alpha folds into the sprite alpha byte trunc-by-255, not ignored",
    target: "((quad.gan.alpha ?? 255) | 0)",
    replacement: "255",
  },
  {
    id: "p6live.composer-scene-mask-offset-sign",
    file: "src/engines/siglus/webgl/composer.ts",
    area: "webgl-p6-masks-gan",
    description: "Scene mask uv offset is -((mask-origin)/maskSize); dropping the sign mirrors the mask",
    target: "        -(((quad.mask?.x ?? mask.x ?? 0) - originX) / mask.width),",
    replacement: "        (((quad.mask?.x ?? mask.x ?? 0) - originX) / mask.width),",
  },
  {
    id: "p6live.fc-fold-scale-pivot-axis",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Compose-B scales the child x about the parent centreRep by parent scaleX (mulss at 0x6383b0), not scaleY",
    target: "      pivot[0]! + (ownPos[0]! - pivot[0]!) * parentScale[0]!,",
    replacement: "      pivot[0]! + (ownPos[0]! - pivot[0]!) * parentScale[1]!,",
  },
  {
    id: "p6live.fc-fold-rotate-sign",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Compose-B rotates x' = cos*dx - sin*dy + parentPos (subss at 0x63843a), not plus",
    target: "      pivot[0]! + cosZ * dx - sinZ * dy + ancestor.pos[0]!,",
    replacement: "      pivot[0]! + cosZ * dx + sinZ * dy + ancestor.pos[0]!,",
  },
  {
    id: "p6live.fc-fold-scale-multiply",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Child scales multiply the ancestor permille totals (0x6384bd), not add to them",
    target: "      (ownScale[0]! * ancestor.scalePermille[0]!) / 1000,",
    replacement: "      (ownScale[0]! + ancestor.scalePermille[0]!) / 1000,",
  },
  {
    id: "p6live.fc-fold-rotate-add",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Child rotations add the ancestor totals (0x6384ea); subtracting breaks rotated hierarchies",
    target: "      ownRotateZ + ancestor.rotateTenths[2]!,",
    replacement: "      ownRotateZ - ancestor.rotateTenths[2]!,",
  },
  {
    id: "p6live.fc-fold-transparency",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Ancestor transparency multiplies trunc-by-255 per level (0x638575), not ignored",
    target: "    transparency = trunc255Multiply(ownTransparency, ancestor.transparency);",
    replacement: "    transparency = ownTransparency;",
  },
  {
    id: "p6live.fc-fold-clip-intersect",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-parent-child",
    description: "Ancestor dst-clips intersect child clips (gate 0x638517), not replaced by the child clip",
    target: "    clip = foldDestinationClip(ancestor.clip, ownClip);",
    replacement: "    clip = ownClip;",
  },
  {
    id: "p6live.tf-compose-scale-multiply",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-p6-parent-child",
    description: "siglusComposeTransformRecord multiplies child x parent scales component-wise (0x6384bd)",
    target: "      child.scale[0]! * parent.scale[0]!,",
    replacement: "      child.scale[0]! + parent.scale[0]!,",
  },
  {
    id: "p6live.tf-fold-chain-order",
    file: "src/engines/siglus/webgl/transforms.ts",
    area: "webgl-p6-parent-child",
    description: "Chain folding composes root->leaf in order; swapping parent/child inverts every level",
    target: "  for (const record of rest) folded = siglusComposeTransformRecord(folded, record);",
    replacement: "  for (const record of rest) folded = siglusComposeTransformRecord(record, folded);",
  },
  {
    id: "p6live.fc-gan-loop-disable",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-masks-gan",
    description: "Looping GAN clocks wrap modulo the total (idiv at 0x6924a7); disabling rests on the last frame",
    target: "  const loop = Boolean(gan.loop);",
    replacement: "  const loop = false;",
  },
  {
    id: "p6live.fc-gan-cumulative-boundary",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-masks-gan",
    description: "GAN selection takes the first cumulative end >= phase (jge at 0x6924b9), inclusive at the boundary",
    target: "      if (cumulative >= clock) {",
    replacement: "      if (cumulative > clock) {",
  },
  {
    id: "p6live.fc-gan-nonpositive-frame",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-masks-gan",
    description: "A nonpositive GAN total still selects frame 0 (jle at 0x692440), not the last frame",
    target: "    // Native tick 0x69243c: a nonpositive total still selects frame 0.\n    phase = 0;\n    frameIndex = 0;",
    replacement: "    // Native tick 0x69243c: a nonpositive total still selects frame 0.\n    phase = 0;\n    frameIndex = frames.length - 1;",
  },
  {
    id: "p6live.fc-mask-xevent-ignore",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-masks-gan",
    description: "Mask x comes from the live xEvent current when present (eval leaf 0x5d3d40), not the base",
    target: "        x: source.xEvent ? (evalIntEvent(source.xEvent, now) ?? source.x) : source.x,",
    replacement: "        x: source.x,",
  },
  {
    id: "p6live.fc-mask-y-source-swap",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-masks-gan",
    description: "Mask y falls back to source.y (not source.x) when no yEvent current exists",
    target: "        y: source.yEvent ? (evalIntEvent(source.yEvent, now) ?? source.y) : source.y,",
    replacement: "        y: source.yEvent ? (evalIntEvent(source.yEvent, now) ?? source.y) : source.x,",
  },
  {
    id: "p6live.fc-quake-zoom-center-offset",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-quakes",
    description: "The first zoom spec centre offset is the zoom pivot for every quad corner",
    target: "        zoomCenterOffset = [spec.centerX ?? 0, spec.centerY ?? 0];",
    replacement: "        zoomCenterOffset = [0, 0];",
  },
  {
    id: "p6live.fc-quake-steps-axis-swap",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-quakes",
    description: "Steps quakes add stepX to dx (SHAKE step pattern), not stepY",
    target: "          dx += Math.trunc(stepX * factor) || 0;",
    replacement: "          dx += Math.trunc(stepY * factor) || 0;",
  },
  {
    id: "p6live.fc-quake-expiry-boundary",
    file: "src/engines/siglus/webgl/frame-clock.ts",
    area: "webgl-p6-live-quakes",
    description: "Finite quakes expire at rawElapsed == total (imul gate 0x60a3f1), not only past it",
    target: "    const expired = !infinite && rawElapsed >= total;",
    replacement: "    const expired = !infinite && rawElapsed > total;",
  },
  {
    id: "p6live.wipe-quake-offset-y-sign",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Wipe quake UV offset y is -dy/height (stage y down vs GL uv y up), not +dy",
    target: "      plusZero(-quake.dy / size.height),",
    replacement: "      plusZero(quake.dy / size.height),",
  },
  {
    id: "p6live.wipe-quake-zoom-permille-scale",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Wipe quake zoom uniform is permille/1000 verbatim, not /100",
    target: "    zoom: quake.zoomPermille / 1000,",
    replacement: "    zoom: quake.zoomPermille / 100,",
  },
  {
    id: "p6live.wipe-quake-center-y-flip",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Wipe quake centre uv y is 1 - cy/height (GL flip), not cy/height",
    target: "    centerUv: Object.freeze([centerX / size.width, 1 - centerY / size.height] as const),",
    replacement: "    centerUv: Object.freeze([centerX / size.width, centerY / size.height] as const),",
  },
  {
    id: "p6live.wipe-state-starttime-seed",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Wipe elapsed starts at the authored startTime (seed copied at 0x630f54), not at zero",
    target: "  const elapsed = Math.trunc(startTime) + Math.max(0, Math.trunc(now - spec.started));",
    replacement: "  const elapsed = Math.max(0, Math.trunc(now - spec.started));",
  },
  {
    id: "p6live.wipe-presentframe-mask-mode",
    file: "src/engines/siglus/webgl/wipes.ts",
    area: "webgl-p6-masks-gan",
    description: "A prepared mask wipe must composite in mask mode, not crossfade",
    target: "        mode = 'mask';",
    replacement: "        mode = 'crossfade';",
  },
  {
    id: "p6live.wipe-drive-unfinished-ticks",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "An unfinished wipe frame must schedule the next rAF tick to keep compositing",
    target: "  state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;\n  startWebGlFrameLoop(state);\n  return true;",
    replacement: "  state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;\n  void 0;\n  return true;",
  },
  {
    id: "p6live.wipe-start-dom-stub-gate",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "A DOM wipe stub on the state blocks GPU wipe start (DOM transition untouched)",
    target: "  // A DOM wipe animation (or injected legacy stub) owns the stage.\n  if (state.wipe !== undefined) return undefined;",
    replacement: "  // A DOM wipe animation (or injected legacy stub) owns the stage.\n  if (false) return undefined;",
  },
  {
    id: "p6live.wipe-start-instant-gate",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Instant (type 1) wipe requests start no GPU wipe session",
    target: "  if (source.kind === 'instant') return undefined;",
    replacement: "  if (false) return undefined;",
  },
  {
    id: "p6live.wipe-source-values-kind",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Stage specs carrying values are custom mask wipes, not fan/procedural fallbacks",
    target: "    if ('values' in fan) return siglusMaskWipeSource(fan);",
    replacement: "    if (false) return siglusMaskWipeSource(fan);",
  },
  {
    id: "p6live.wipe-source-fan-quadrant",
    file: "src/engines/siglus/display-webgl-wipes.ts",
    area: "webgl-p6-live-wipes",
    description: "Fan stage specs pass their quadrant through siglusWipeSourceForNativeType(60, ...) verbatim",
    target: "    return siglusWipeSourceForNativeType(60, [spec.softness, spec.quadrant, spec.reverse ? 1 : 0]);",
    replacement: "    return siglusWipeSourceForNativeType(60, [spec.softness, 0, spec.reverse ? 1 : 0]);",
  },
  {
    id: "p6live.quake-uniforms-unsupported-identity",
    file: "src/engines/siglus/display-webgl-quakes.ts",
    area: "webgl-p6-live-quakes",
    description: "Live quake uniforms are identity whenever any entry is unsupported, even with valid specs present",
    target: "  if (live.hasUnsupportedQuake || !live.specs.length) return SIGLUS_WIPE_IDENTITY_QUAKE;",
    replacement: "  if (!live.specs.length) return SIGLUS_WIPE_IDENTITY_QUAKE;",
  },
  {
    id: "p6live.quake-resolve-paused-unsupported",
    file: "src/engines/siglus/display-webgl-quakes.ts",
    area: "webgl-p6-live-quakes",
    description: "Paused quake entries are unsupported on GPU (DOM transform frozen), not spec-resolved",
    target: "  if (playState === 'paused') return {kind: 'unsupported'};",
    replacement: "  if (false) return {kind: 'unsupported'};",
  },
  {
    id: "p6live.quake-resolve-finished-settled",
    file: "src/engines/siglus/display-webgl-quakes.ts",
    area: "webgl-p6-live-quakes",
    description: "Finished/idle quake entries are settled and never resurrect a GPU quake",
    target: "  if (playState === 'finished' || playState === 'idle') return {kind: 'settled'};",
    replacement: "  if (false) return {kind: 'settled'};",
  },
  {
    id: "p6live.quake-normalize-type-guard",
    file: "src/engines/siglus/display-webgl-quakes.ts",
    area: "webgl-p6-live-quakes",
    description: "Quake spec types outside 0/1/2/steps are unsupported and must not normalize",
    target: "  if (spec.type !== 0 && spec.type !== 1 && spec.type !== 2) return undefined;",
    replacement: "  if (spec.type !== 0 && spec.type !== 1 && spec.type !== 2 && spec.type !== 3) return undefined;",
  },
  {
    id: "syscomcov.touch-gate-polarity",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 133/134 must keep 133 = touch enabled and 134 = touch disabled (63.133/63.134, 0x56a1b5/0x56a1c6)",
    target: "if (member === 133 || member === 134) state.mwndBtnTouchEnabled = member === 133;",
    replacement: "if (member === 133 || member === 134) state.mwndBtnTouchEnabled = member === 134;",
  },
  {
    id: "syscomcov.filter-clamp-max",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 82 filter red set clamp upper bound is 255 (63.82, 0x56cd24 push 0xff)",
    target: "? Math.max(0, Math.min(255, n(0) | 0))",
    replacement: "? Math.max(0, Math.min(100, n(0) | 0))",
  },
  {
    id: "syscomcov.filter-trunc",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 82 truncates the raw int32 argument before clamping (63.82, 0x56cd29)",
    target: "Math.min(255, n(0) | 0)",
    replacement: "Math.min(255, n(0))",
  },
  {
    id: "syscomcov.filter-getter-index",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 91/92/93 must read their own filter channel bytes +0x116/+0x115/+0x118 (63.91/63.92/63.93, 0x56ce39..0x56ce65)",
    target: "if (member === get) return state.filterColor[index]!;",
    replacement: "if (member === get) return state.filterColor[(index + 1) % 4]!;",
  },
  {
    id: "syscomcov.system-option-set-invert",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 110/113/116/122/125 setters store setne(arg), not inverted (63.110/63.113/63.116/63.122/63.125, 0x56d0c2..0x56d29c)",
    target: "member === set ? Boolean(n(0)) : resetValue,",
    replacement: "member === set ? !Boolean(n(0)) : resetValue,",
  },
  {
    id: "syscomcov.system-option-get-invert",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 112/115/124/127 getters return the runtime config byte value (63.112/63.115/63.124/63.127, 0x56d0f7..0x56d2d1)",
    target: "if (member === get) return Number(systemOptionOf(state, option));",
    replacement: "if (member === get) return Number(!systemOptionOf(state, option));",
  },
  {
    id: "syscomcov.system-option-reset-cfg-drop",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 109/114/117/123/126 resets restore Gameexe CONFIG bytes, not false (63.109/63.114/63.117/63.123/63.126, 0x56d12b..0x56d2b6)",
    target: "member === set ? Boolean(n(0)) : resetValue,",
    replacement: "member === set ? Boolean(n(0)) : false,",
  },
  {
    id: "syscomcov.play-silent-default-cfg",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 243 PLAY_SILENT_SOUND defaults to runtime byte 0, not Gameexe CONFIG fallback (63.243, 0x56d310/0x56d302)",
    target: "if (option === 'PLAY_SILENT_SOUND_ONOFF') return state.options?.get(option) ?? false;",
    replacement: "if (option === 'PLAY_SILENT_SOUND_ONOFF') return state.options?.get(option) ?? (configIntPrefix(state.game?.config?.get('CONFIG.PLAY_SILENT_SOUND.ONOFF'), 0) !== 0);",
  },
  {
    id: "syscomcov.play-silent-reset-true",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 257 PLAY_SILENT_SOUND reset writes false/0 at 0x56d302 (63.243/63.250)",
    target: "option === 'PLAY_SILENT_SOUND_ONOFF' ? false : undefined;",
    replacement: "option === 'PLAY_SILENT_SOUND_ONOFF' ? true : undefined;",
  },
  {
    id: "syscomcov.user-hidden-set-false",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 221 writes setne(arg) to user hidden flag [0xae19e0]+2 (63.221, 0x56a3c5)",
    target: "    const hidden = Boolean(n(0));\n    state.userMessageHidden = hidden;",
    replacement: "    const hidden = Boolean(n(0));\n    state.userMessageHidden = false;",
  },
  {
    id: "syscomcov.user-hidden-clears-toggles",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 221 does not clear read-skip/auto toggles (63.221, 0x56a3c5)",
    target: "    state.userMessageHidden = hidden;\n    state.display?.setMessageDisplayed(!hidden && !state.messageHidden);",
    replacement: "    if (hidden) state.readSkipEnabled = state.autoEnabled = false;\n    state.userMessageHidden = hidden;\n    state.display?.setMessageDisplayed(!hidden && !state.messageHidden);",
  },
  {
    id: "syscomcov.auto-skip-set-false",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 207 stores setne(arg) in auto-skip flag [0xae19e0]+1 (63.207, 0x56a287)",
    target: "state.autoSkipEnabled = Boolean(n(0));",
    replacement: "state.autoSkipEnabled = false;",
  },
  {
    id: "syscomcov.user-hidden-getter-zero",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 222 returns user hidden byte [0xae19e0]+2 (63.222, 0x56a3dc)",
    target: "if (member === 222) return Number(state.userMessageHidden);",
    replacement: "if (member === 222) return 0;",
  },
  {
    id: "syscomcov.history-open-getter-zero",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 329 returns history open byte [0xae1a90]+0x168 (63.329, 0x56a6eb)",
    target: "if (member === 329) return Number(Boolean(state.historyOpen));",
    replacement: "if (member === 329) return 0;",
  },
  {
    id: "syscomcov.voice-speed-switch-index0",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 158 reads voice speed switch 1 byte [0xae1a24]+0x155 (63.158, 0x56ca97)",
    target: "if (op === 2) return Number(state.voiceSpeedSwitches[index]);",
    replacement: "if (op === 2) return Number(state.voiceSpeedSwitches[0]);",
  },
  {
    id: "syscomcov.voice-speed-reset-noop",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 157 resets voice speed switch 1 to cfg preset 0 (63.158 family, 0x56ca7c)",
    target: "state.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : false;",
    replacement: "state.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : state.voiceSpeedSwitches[index];",
  },
  {
    id: "syscomcov.modal-screen-live-state",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 138 screen modal opens from live windowDisplay fullscreen/layout (63.138, 0x56c08a)",
    target: "fullscreen: windowDisplayOf(state).isExpanded,",
    replacement: "fullscreen: false,",
  },
  {
    id: "syscomcov.modal-screen-not-applied",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 138 screen modal callback applies chosen settings (63.138, 0x56c08a)",
    target: "        state.screenSettings = settings;\n        applyScreenSettingsOf(state);",
    replacement: "        applyScreenSettingsOf(state);",
  },
  {
    id: "syscomcov.modal-auto-char-zero",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 140 auto-mode modal applies autoCharacterWait (63.140, 0x56c16a)",
    target: "state.playback.autoCharacterWait = settings.autoCharacterWait;",
    replacement: "state.playback.autoCharacterWait = 0;",
  },
  {
    id: "syscomcov.modal-auto-min-zero",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 140 auto-mode modal applies autoMinimumWait (63.140, 0x56c16a)",
    target: "state.playback.autoMinimumWait = settings.autoMinimumWait;",
    replacement: "state.playback.autoMinimumWait = 0;",
  },
  {
    id: "syscomcov.modal-font-ignored",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 142 font modal applies chosen font settings (63.142, 0x56c186)",
    target: "state.messageFont = settings;",
    replacement: "state.messageFont = {...state.messageFont};",
  },
  {
    id: "syscomcov.modal-joypad-ignored",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 334 joypad modal applies chosen joypad settings (63.334, 0x56c1da)",
    target: "state.joypad.settings = settings;",
    replacement: "state.joypad.settings = {...state.joypad.settings};",
  },
  {
    id: "syscomcov.modal-movie-not-assigned",
    file: "src/engines/siglus/syscom-commands.ts",
    area: 'player/syscom',
    description: "syscom 167 movie-player modal stores the chosen player (63.167, 0x56c1be)",
    target: "state.moviePlayer = await state.configuration.moviePlayer(state.moviePlayer);",
    replacement: "await state.configuration.moviePlayer(state.moviePlayer);",
  },
  {
    id: "mwndcov.op30-53-delegation",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "stage.mwnd child-object delegation must keep both op30 message objects and op53 faces (0x55516a/0x555146, cmd:38.3.-1.*.30.-1.*.48 / cmd:38.3.-1.*.53.-1.*.49)",
    target: "if (path[4] === 30 || path[4] === 53) return objectCommandOf(state, {...command, path});",
    replacement: "if (path[4] === 30) return objectCommandOf(state, {...command, path});",
  },
  {
    id: "mwndcov.button-pointer-state-path",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button pointer state is child op 124 (0x555122 -> 0x559200, cmd:38.3.-1.*.32.-1.*.124)",
    target: "if (path.length === 8 && path[2] === -1 && path[4] === 32 && path[5] === -1 && path[7] === 124) {",
    replacement: "if (path.length === 8 && path[2] === -1 && path[4] === 32 && path[5] === -1 && path[7] === 125) {",
  },
  {
    id: "mwndcov.button-count-op",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button count is child op 3 (0x555122 -> 0x559315, cmd:38.3.-1.*.32.3)",
    target: "if (path.length === 6 && path[2] === -1 && path[4] === 32 && path[5] === 3) {",
    replacement: "if (path.length === 6 && path[2] === -1 && path[4] === 32 && path[5] === 4) {",
  },
  {
    id: "mwndcov.button-event-axis",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND y_rep_eve (113) maps to y_rep list 63 and x_rep_eve (112) to x_rep list 54 (0x555122, cmd:38.3.-1.*.32.-1.*.113.-1.*.0)",
    target: "const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 54 : 63];",
    replacement: "const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 63 : 54];",
  },
  {
    id: "mwndcov.button-event-target-trunc",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND rep-list event target stores an int32 dword (0x55db90, cmd:38.3.-1.*.32.-1.*.113.-1.*.0)",
    target: "offsets[slot] = n(0) | 0;",
    replacement: "offsets[slot] = n(0);",
  },
  {
    id: "mwndcov.button-event-negative-slot",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND rep-list event rejects negative slot indices (0x55db90, cmd:38.3.-1.*.32.-1.*.113.-1.*.0)",
    target: "if (slot < 0) return 0;",
    replacement: "if (slot < -1000) return 0;",
  },
  {
    id: "mwndcov.button-event-duration-trunc",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND rep-list event duration truncates int32 (0x55db90, cmd:38.3.-1.*.32.-1.*.113.-1.*.0)",
    target: "const duration = Math.max(0, n(1) | 0);",
    replacement: "const duration = Math.max(0, n(1));",
  },
  {
    id: "mwndcov.button-event-delay-trunc",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND rep-list event delay stores raw int32 (0x55db90, cmd:38.3.-1.*.32.-1.*.113.-1.*.0)",
    target: "              duration,\n              delay: n(2) | 0,",
    replacement: "              duration,\n              delay: n(2),",
  },
  {
    id: "mwndcov.button-resize-trunc",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button x_rep/y_rep resize truncates int32 count (0x5596ed/0x55d9f0, cmd:38.3.-1.*.32.-1.*.63.2)",
    target: "offsets.length = Math.max(0, n(0) | 0);",
    replacement: "offsets.length = Math.max(0, n(0));",
  },
  {
    id: "mwndcov.button-event-active-check",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button y position event active check returns the display event state (0x552e20, cmd:38.3.-1.*.32.-1.*.64.5)",
    target: "if (path[8] === 5)\n      return Number(display?.messageButtonPositionEventActive(window, button, axis));",
    replacement: "if (path[8] === 5) return 0;",
  },
  {
    id: "mwndcov.button-event-end-path",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button position event end is child op 3 (0x552e20, cmd:38.3.-1.*.32.-1.*.64.3)",
    target: "if (path[8] === 3) {",
    replacement: "if (path[8] === 4) {",
  },
  {
    id: "mwndcov.button-event-axis64",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button position event op 51 is x and 64 is y (0x552e20, cmd:38.3.-1.*.32.-1.*.64.7)",
    target: "const axis = path[7] === 51 ? 'x' : 'y';",
    replacement: "const axis = path[7] === 51 ? 'y' : 'x';",
  },
  {
    id: "mwndcov.button-event-pos-trunc",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button position event target truncates int32 (0x55db90, cmd:38.3.-1.*.32.-1.*.64.7)",
    target: "display?.offsetMessageButton(window, button, axis, n(0) | 0, {",
    replacement: "display?.offsetMessageButton(window, button, axis, n(0), {",
  },
  {
    id: "mwndcov.button-event-duration-clamp64",
    file: "src/engines/siglus/mwnd-commands.ts",
    area: 'mwnd-cov',
    description: "MWND button position event duration truncates before negative clamp (0x55db90, cmd:38.3.-1.*.32.-1.*.64.7)",
    target: "duration: Math.max(0, n(1) | 0),",
    replacement: "duration: Math.max(0, n(1)),",
  },
  {
    id: "routercov.mouse-button-map",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "mouse member 7 is left key bank 0 and member 6 is right key bank 1 (0x552e20 -> 0x553230, cmd:46.7.6 / cmd:46.6.5)",
    target: "const button = member === 6 ? 1 : 0;",
    replacement: "const button = member === 6 ? 0 : 1;",
  },
  {
    id: "routercov.mouse-axis-alias",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "mouse members 0/2 share x and 1/3 share y (0x552e8d/0x552ea5, cmd:46.0..46.3)",
    target: "return state.display.pointerPosition(member % 2);",
    replacement: "return state.display.pointerPosition((member + 1) % 2);",
  },
  {
    id: "routercov.mouse-wheel",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "mouse.wheel returns the sampled wheel delta (0x552f53, cmd:46.5)",
    target: "if (root === 46 && member === 5) return state.display.inputWheel();",
    replacement: "if (root === 46 && member === 5) return 0;",
  },
  {
    id: "routercov.mouse-move-int32",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "mouse.set_pos truncates both coordinates to int32 (0x552ef6, cmd:46.10)",
    target: "state.display.movePointer(n(0) | 0, n(1) | 0);",
    replacement: "state.display.movePointer(n(0), n(1));",
  },
  {
    id: "routercov.counter-wait-elapsed",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "counter wait op 6/8 delays target minus member-1 elapsed and renders first (0x560090, cmd:40.-1.*.6)",
    target: "      const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;\n      return state.delay(n(0) - Number(elapsed), operation === 8);",
    replacement: "      const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;\n      return state.delay(n(0) + Number(elapsed), operation === 8);",
  },
  {
    id: "routercov.mwnd-root-route",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "global root 38 member 3 routes stage.mwnd commands into the mwnd receiver (0x54ff27 -> 0x553e80, cmd:38.3.-1.*.30.-1.*.38)",
    target: "if ((root === 37 || root === 38) && member === 3) {",
    replacement: "if (root === 37 && member === 3) {",
  },
  {
    id: "routercov.counter-ops-delegate",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "counter indexed operations 0..14 dispatch to executeSiglusCounterCommand (0x560090, cmd:40.-1.*.2 / .3 / .9 / .11)",
    target: "return state.counter(state.sceneCounters, id, operation, args);",
    replacement: "return 0;",
  },
  {
    id: "routercov.editbox-root-route",
    file: "src/engines/siglus/command-router.ts",
    area: 'mwnd-cov',
    description: "global root 97 routes editbox commands to siglusEditboxCommand (0x5503b4, cmd:97.-1.*.2)",
    target: "if (root === 97) {",
    replacement: "if (root === 98) {",
  },
  {
    id: "audiocov.bgm-state-channel",
    file: "src/engines/siglus/audio-dispatch.ts",
    area: 'mwnd-cov',
    description: "bgm member 18 returns audio.channelState('bgm') (0x563ce0 -> 0x60e130, cmd:42.18)",
    target: "if (member === 18) return state.audio.channelState('bgm');",
    replacement: "if (member === 18) return 0;",
  },
  {
    id: "audiocov.bgm-wait-skippable",
    file: "src/engines/siglus/audio-dispatch.ts",
    area: 'mwnd-cov',
    description: "bgm member 14 waits skippably while member 3 waits non-skippably (0x563ce0 -> 0x60df90, cmd:42.14)",
    target: "if (member === 3 || member === 14) return waitForAudio(state, 'bgm', member === 14);",
    replacement: "if (member === 3 || member === 14) return waitForAudio(state, 'bgm', false);",
  },
  {
    id: "audiocov.bgm-wait-flag-forces-nonloop",
    file: "src/engines/siglus/audio-dispatch.ts",
    area: 'mwnd-cov',
    description: "bgm.play named(2) wait_flag forces loop=false (0x563ce0, cmd:42.0)",
    target: "const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));",
    replacement: "const loop = Boolean(named(1) ?? (member === 0 || member === 16));",
  },
  {
    id: "audiocov.bgm-wait-flag-named2",
    file: "src/engines/siglus/audio-dispatch.ts",
    area: 'mwnd-cov',
    description: "bgm.play named(2) wait_flag triggers the wait (0x563ce0, cmd:42.0)",
    target: "const waitFlag = !ready && Boolean(named(2));",
    replacement: "const waitFlag = !ready && !Boolean(named(2));",
  },
  {
    id: "audiocov.wait-audio-skippable",
    file: "src/engines/siglus/audio-dispatch.ts",
    area: 'mwnd-cov',
    description: "waitSiglusAudio forwards its skippable flag to delay (0x60df90, cmd:42.14)",
    target: "if (await state.delay!(Math.min(200, Math.max(16, remaining)), skippable)) return 1;",
    replacement: "if (await state.delay!(Math.min(200, Math.max(16, remaining)), false)) return 1;",
  },
  {
    id: "cursorcov.effective-bound",
    file: "src/engines/siglus/cursor-shortcuts.ts",
    area: 'mwnd-cov',
    description: "script cursor number must be strictly below MOUSE_CURSOR.CNT (0x68cf29/0x68cf39)",
    target: "return no >= 0 && no < table.count ? no : -1;",
    replacement: "return no >= 0 && no <= table.count ? no : -1;",
  },
  {
    id: "cursorcov.excall-hide-skip",
    file: "src/engines/siglus/cursor-shortcuts.ts",
    area: 'mwnd-cov',
    description: "EXCALL active skips cursor auto-hide (0x68cec6)",
    target: "if (state.systemCallActive || state.historyOpen) return false;",
    replacement: "if (state.historyOpen) return false;",
  },
  {
    id: "cursorcov.hide-mode-gate",
    file: "src/engines/siglus/cursor-shortcuts.ts",
    area: 'mwnd-cov',
    description: "auto-hide proceeds only when mode != 1 and (mode != 0 and main enabled) (0x68cefc..0x68cf07)",
    target: "if (mode !== 1 && !(mode !== 0 && mainEnabled)) return forceHidden;",
    replacement: "if (mode !== 1 && (mode !== 0 && mainEnabled)) return forceHidden;",
  },
  {
    id: "editboxcov.clear-branch",
    file: "src/engines/siglus/system-commands.ts",
    area: 'mwnd-cov',
    description: "editbox.clear_input is member 1 only (0x550433, cmd:97.1)",
    target: "if (member === 1 && path.length === 2) {",
    replacement: "if (member === 2 && path.length === 2) {",
  },
  {
    id: "editboxcov.slot-lower-bound",
    file: "src/engines/siglus/system-commands.ts",
    area: 'mwnd-cov',
    description: "editbox slot 0 is in range (0x553860, cmd:97.-1.*.2)",
    target: "return idx >= 0 && idx < siglusEditboxCount(state)",
    replacement: "return idx > 0 && idx < siglusEditboxCount(state)",
  },
  {
    id: "editboxcov.oob-get-empty",
    file: "src/engines/siglus/system-commands.ts",
    area: 'mwnd-cov',
    description: "out-of-range editbox get_text pushes empty string (0x5503fa/0x553860, cmd:97.-1.*.3)",
    target: "      : path[3] === 3\n        ? ''\n        : 0;",
    replacement: "      : path[3] === 3\n        ? 'bad'\n        : 0;",
  },
  {
    id: "editboxcov.args-int32-trunc",
    file: "src/engines/siglus/system-commands.ts",
    area: 'mwnd-cov',
    description: "editbox dword arguments truncate to int32 (0x5536c8..0x5536ed, cmd:97.-1.*.0)",
    target: "const n = (index: number): number => rawN(index) | 0;",
    replacement: "const n = (index: number): number => rawN(index);",
  },
  {
    id: "editboxcov.clear-invokes-display",
    file: "src/engines/siglus/system-commands.ts",
    area: 'mwnd-cov',
    description: "editbox.clear_input clears display box results (0x550433, cmd:97.1)",
    target: "state.display?.clearEditBoxInputs();",
    replacement: "void 0;",
  },
  {
    id: "mwndpropcov.child-window-map",
    file: "src/engines/siglus/object-properties.ts",
    area: 'mwnd-cov',
    description: "MWND op30 child objects map to messageObjects and op53 faces to messageFaces (0x55516a/0x555146)",
    target: "const front = path[4] === 30 ? state.messageObjects : state.messageFaces;",
    replacement: "const front = path[4] === 30 ? state.messageFaces : state.messageObjects;",
  },
  {
    id: "mwndpropcov.button-rep-axis-validate",
    file: "src/engines/siglus/object-properties.ts",
    area: 'mwnd-cov',
    description: "MWND button offset list accepts only x/y axes 54/63 (0x555122 -> 0x5596ce/0x5596ed)",
    target: "    (axis !== 54 && axis !== 63)\n  )",
    replacement: "    (axis !== 54 && axis !== 55)\n  )",
  },
  {
    id: "mwndpropcov.button-rep-write-trunc",
    file: "src/engines/siglus/object-properties.ts",
    area: 'mwnd-cov',
    description: "MWND button rep list property write truncates int32 (0x55d9f0, prop:38.3.-1.*.32.-1.*.63.-1.*)",
    target: "offsets[index] = Number(value) | 0;",
    replacement: "offsets[index] = Number(value);",
  },
  {
    id: "mwndpropcov.button-rep-index-bound",
    file: "src/engines/siglus/object-properties.ts",
    area: 'mwnd-cov',
    description: "MWND button rep list property write ignores out-of-range indices (0x55d9f0, prop:38.3.-1.*.32.-1.*.63.-1.*)",
    target: "if (value !== undefined && index >= 0 && index < offsets.length) {",
    replacement: "if (value !== undefined && index >= 0) {",
  },
  {
    id: "mwndpropcov.button-rep-sum-holes",
    file: "src/engines/siglus/object-properties.ts",
    area: 'mwnd-cov',
    description: "MWND button rep offset sum treats unset vector holes as zero (0x55db90 rep sum)",
    target: "list.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0),",
    replacement: "list.reduce((sum, value) => sum + value, 0),",
  },
  {
    id: "countercov.check-active-started-byte",
    file: "src/engines/siglus/frame-actions.ts",
    area: 'mwnd-cov',
    description: "counter check_active reads the started byte alone, not range expiry (0x5603b6, cmd:40.-1.*.14)",
    target: "return Number(Boolean(counter && counter.pausedAt === undefined));",
    replacement: "return Number(Boolean(counter && counter.pausedAt === undefined && (!counter.range || counter.range.loop || elapsed < counter.range.duration)));",
  },
  {
    id: "countercov.reset-deletes-counter",
    file: "src/engines/siglus/frame-actions.ts",
    area: 'mwnd-cov',
    description: "counter reset 2 clears started/frame_mode/elapsed state (0x560104, cmd:40.-1.*.2)",
    target: "    case 2: // reset\n      counters.delete(id);\n      return 0;",
    replacement: "    case 2: // reset\n      void id;\n      return 0;",
  },
  {
    id: "countercov.start-frame-real-trunc",
    file: "src/engines/siglus/frame-actions.ts",
    area: 'mwnd-cov',
    description: "counter start_frame_real stores int32 from/to/duration (0x5601f5, cmd:40.-1.*.11)",
    target: "range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},",
    replacement: "range: {to: Number(args[1] ?? 0), duration: Number(args[2] ?? 0) | 0},",
  },
  // --- excall-btngroup-untested-coverage (slice 01): button-groups.ts,
  // command-router.ts excall branches, frame-actions.ts counters, player.ts select ---
  {
    id: 'btngroupcov.negative-index-noop',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Group lookup rejects negative indices before dispatch (0x566dc0 js, cmd:38.6.-1.*.2 / cmd:65.1.6.-1.*.3)',
    target: 'if (group < 0) return {value: undefined, syncActive: false};',
    replacement: 'if (false) return {value: undefined, syncActive: false};',
  },
  {
    id: 'btngroupcov.start-clears-result',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Start leaf 0x5d1900 clears the retained result +0x138 (cmd:65.1.6.-1.*.2 / cmd:65.-1.*.1.6.-1.*.2)',
    target: 'state.decisions.delete(group);\n      state.lastGroupResults?.delete(group);',
    replacement: 'state.decisions.delete(group);',
  },
  {
    id: 'btngroupcov.cancel-se-int32',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'start_cancel stores the cancel SE as a raw dword +0x130 (0x566a76, cmd:65.1.6.-1.*.10)',
    target: 'const cancelSe = args.length >= 1 ? Number(args[0]) | 0 : -1;',
    replacement: 'const cancelSe = args.length >= 1 ? Number(args[0]) : -1;',
  },
  {
    id: 'btngroupcov.decided-default-minus2',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Undecided get_decided_no reads -2 from +0x134 (0x566ab4, cmd:65.1.6.-1.*.3 / cmd:65.-1.*.1.6.-1.*.3)',
    target: 'state.decisions.get(group) ?? -2',
    replacement: 'state.decisions.get(group) ?? 0',
  },
  {
    id: 'btngroupcov.hit-sticky-zero',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Sticky hit_no +0x1cc accepts button 0 as a real hit (0x602976, cmd:65.1.6.-1.*.6)',
    target: 'if (liveHit >= 0) (state.groupHitNos ??= new Map()).set(group, liveHit);',
    replacement: 'if (liveHit > 0) (state.groupHitNos ??= new Map()).set(group, liveHit);',
  },
  {
    id: 'btngroupcov.pushed-sticky-zero',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Sticky pushed_no +0x1d0 accepts button 0 as a real push (0x602a00, cmd:65.1.6.-1.*.7 / cmd:65.-1.*.1.6.-1.*.7)',
    target: 'if (livePushed >= 0) (state.groupPushedNos ??= new Map()).set(group, livePushed);',
    replacement: 'if (livePushed > 0) (state.groupPushedNos ??= new Map()).set(group, livePushed);',
  },
  {
    id: 'btngroupcov.init-clears-cancel-priority',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Init leaf 0x5d1860 zeroes cancel_priority +0x12c alongside order/layer (cmd:65.1.6.-1.*.4)',
    target: 'for (const member of [8, 13, 14]) state.groupProps?.delete(`${prefix}.${member}`);',
    replacement: 'for (const member of [8, 13]) state.groupProps?.delete(`${prefix}.${member}`);',
  },
  {
    id: 'btngroupcov.end-clears-decided',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'End resets decided to -2 at 0x566a7e while retaining the result (cmd:65.1.6.-1.*.5 / cmd:65.-1.*.1.6.-1.*.5)',
    target:
      'state.cancelGroups.delete(group);\n      state.groupCancelSe?.delete(group);\n      state.decisions.delete(group);\n      if (command === 4) {',
    replacement:
      'state.cancelGroups.delete(group);\n      state.groupCancelSe?.delete(group);\n      if (command === 4) {',
  },
  {
    id: 'btngroupcov.decide-clears-stickies',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Decide clears sticky hit/pushed fields +0x1cc/+0x1d0 (0x602a55, cmd:65.1.6.-1.*.6)',
    target: 'state.groupHitNos?.delete(group);\n  state.groupPushedNos?.delete(group);\n  return true;',
    replacement: 'state.groupPushedNos?.delete(group);\n  return true;',
  },
  {
    id: 'btngroupcov.decide-inactive-gate',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Decide on an inactive group records nothing (active byte gate 0x5d1973, cmd:38.6.-1.*.3)',
    target: 'if (!state.activeGroups.delete(group)) return false;',
    replacement: 'state.activeGroups.delete(group);',
  },
  {
    id: 'btngroupcov.reset-clears-excall-props',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'EXCALL list alloc/free clears 65.1/65.2 receiver props (0x566ce0, cmd:65.1.6.-1.*.8)',
    target:
      "for (const page of excall ? ['65.1', '65.2'] : ['38']) clearGroupPageProperties(state, page);",
    replacement:
      "for (const page of excall ? [] : ['38']) clearGroupPageProperties(state, page);",
  },
  {
    id: 'btngroupcov.release-clears-excall-props',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'EXCALL free releases every 65.* group property (0x5cb710 receiver, cmd:65.1.6.-1.*.8)',
    target: "if (key.startsWith('65.')) state.groupProps.delete(key);",
    replacement: "if (key.startsWith('65.999')) state.groupProps.delete(key);",
  },
  {
    id: 'btngroupcov.start-clears-cancel-priority',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'btngroupcov',
    description:
      'Start leaf 0x5d1900 zeroes cancel_priority +0x12c (cmd:65.-1.*.1.6.-1.*.2)',
    target: 'if (propKeyPrefix) state.groupProps?.delete(`${propKeyPrefix}.14`);',
    replacement: 'if (false) state.groupProps?.delete(`${propKeyPrefix}.14`);',
  },
  {
    id: 'btngroupcov.excall-counter-guard',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'EXCALL counters exit silently while unallocated (0x54d089, cmd:65.6.-1.*.9)',
    target:
      '// (it logs at 0xa50a04 only when that context byte is set).\n      if (state.excallAllocated === false) return 0;',
    replacement: '// (it logs at 0xa50a04 only when that context byte is set).',
  },
  {
    id: 'btngroupcov.excall-group-guard',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'EXCALL stage group forms exit silently while unallocated (0x54d089, cmd:65.1.6.-1.*.2)',
    target:
      '// command (e.g. __lib_input start_cancel 65.1.6.-1.*.10).\n      if (state.excallAllocated === false) return 0;',
    replacement: '// command (e.g. __lib_input start_cancel 65.1.6.-1.*.10).',
  },
  {
    id: 'btngroupcov.excall-list-guard',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'EXCALL objbtngroup list alloc form is guarded too (0x54d089 -> 0x566580, cmd:65.1.6.1)',
    target: 'if (state.excallAllocated === false) return 0;\n      state.resetButtonGroups(true);',
    replacement: 'state.resetButtonGroups(true);',
  },
  {
    id: 'anemoideep.counter-guard-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL counter guard must return the handled zero result while unallocated (0x54d089 -> 0x54d3ff, cmd:65.6.-1.*.0)',
    target:
      '// (it logs at 0xa50a04 only when that context byte is set).\n      if (state.excallAllocated === false) return 0;',
    replacement:
      '// (it logs at 0xa50a04 only when that context byte is set).\n      if (state.excallAllocated === false) return undefined;',
  },
  {
    id: 'anemoideep.group-guard-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL objbtngroup guard must return the handled zero result while unallocated (0x54d089 -> 0x54d3ff, cmd:65.1.6.-1.*.10)',
    target:
      '// command (e.g. __lib_input start_cancel 65.1.6.-1.*.10).\n      if (state.excallAllocated === false) return 0;',
    replacement:
      '// command (e.g. __lib_input start_cancel 65.1.6.-1.*.10).\n      if (state.excallAllocated === false) return undefined;',
  },
  {
    id: 'anemoideep.list-guard-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL objbtngroup list guard must return the handled zero result while unallocated (0x54d089 -> 0x54d3ff, cmd:65.1.6.1)',
    target: 'if (state.excallAllocated === false) return 0;\n      state.resetButtonGroups(true);',
    replacement: 'if (state.excallAllocated === false) return undefined;\n      state.resetButtonGroups(true);',
  },
  {
    id: 'anemoideep.counter-guard-length',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL counter guard covers the indexed 5-segment form (cmd:65.6.-1.*.9)',
    target: 'if (member === 6 && path.length === 5 && path[2] === -1) {',
    replacement: 'if (member === 6 && path.length === 4 && path[2] === -1) {',
  },
  {
    id: 'anemoideep.group-guard-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL objbtngroup guard fires only while unallocated (0x54d089, cmd:65.1.6.-1.*.10)',
    target:
      'if (state.excallAllocated === false) return 0;\n      // Native lookup 0x566dc0 treats the index as a signed dword (js at',
    replacement:
      'if (state.excallAllocated === true) return 0;\n      // Native lookup 0x566dc0 treats the index as a signed dword (js at',
  },
  {
    id: 'anemoideep.group-select-cancel-arg',
    file: 'src/engines/siglus/command-router.ts',
    area: 'anemoideep',
    description:
      'EXCALL objbtngroup op 1 is the cancel-capable select (cmd:65.1.6.-1.*.1)',
    target: 'return state.selectGroup(group, path[5] === 1, args, propKeyPrefix);',
    replacement: 'return state.selectGroup(group, false, args, propKeyPrefix);',
  },
  {
    id: 'anemoideep.selectgroup-cancel-map',
    file: 'src/engines/siglus/player.ts',
    area: 'anemoideep',
    description:
      'selectGroup maps cancel to start_cancel op 10 and plain to start op 2 (0x566a4b/0x566a20)',
    target: 'this.groupCommand(group, cancel ? 10 : 2, args, propKeyPrefix);',
    replacement: 'this.groupCommand(group, cancel ? 2 : 10, args, propKeyPrefix);',
  },
  {
    id: 'anemoideep.startcancel-cancel-flag',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'anemoideep',
    description:
      'start_cancel sets the cancel flag byte +0x143 (0x566a6f, cmd:65.1.6.-1.*.10)',
    target: 'state.cancelGroups.add(group);',
    replacement: 'state.cancelGroups.delete(group);',
  },
  {
    id: 'anemoideep.startcancel-se-store',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'anemoideep',
    description:
      'start_cancel stores the explicit cancel SE at +0x130 (0x566a76, cmd:65.1.6.-1.*.10)',
    target:
      'if (cancelSe >= 0) (state.groupCancelSe ??= new Map()).set(group, cancelSe);',
    replacement:
      'if (cancelSe >= 0) (state.groupCancelSe ??= new Map()).set(group, -1);',
  },
  {
    id: 'anemoideep.msgback310-selectedsave',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'anemoideep',
    description:
      'msg_back_load inside a system call queues selectedSave (0x66c750 dialog YES path)',
    target: 'state.selectedSave = state.historyTarget;',
    replacement: 'state.selectedSave = undefined;',
  },
  {
    id: 'anemoideep.msgback310-unwind',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'anemoideep',
    description:
      'msg_back_load inside a system call unwinds the host scene (returnFromHostScene)',
    target: 'state.selectedSave = state.historyTarget;\n        state.vm.returnFromHostScene();',
    replacement: 'state.selectedSave = state.historyTarget;',
  },
  {
    id: 'anemoideep.msgback310-gate',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'anemoideep',
    description:
      'msg_back_load acts only with a pinned historyTarget (0x66c750, MSGBK.LOAD_CALL)',
    target: 'if (state.historyTarget) {',
    replacement: 'if (!state.historyTarget) {',
  },
  {
    id: 'btngroupcov.excall-group-offset',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'EXCALL groups live in the +100000 partition, disjoint from front groups (cmd:65.1.6.-1.*.2)',
    target: 'const group = (100_000 + index) | 0;',
    replacement: 'const group = index | 0;',
  },
  {
    id: 'btngroupcov.front-negative-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'Front group lookup rejects negative dword indices (0x566dc0 js, cmd:38.6.-1.*.0)',
    target: 'if (group < 0) return 0;\n    const propKeyPrefix = `${root}.6.-1.${group}`;',
    replacement: 'const propKeyPrefix = `${root}.6.-1.${group}`;',
  },
  {
    id: 'btngroupcov.excall-index-negative-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'EXCALL index -1 must not alias front group 99999 (0x566dc0 js, cmd:65.1.6.-1.*.3)',
    target: 'const index = path[4]! | 0;\n      if (index < 0) return 0;',
    replacement: 'const index = path[4]! | 0;',
  },
  {
    id: 'btngroupcov.counter-bounds-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'Out-of-range excall counter ids return the handled 0 (0x55ff80 lookup, cmd:65.6.-1.*.14)',
    target:
      'if (id < 0 || id >= limit) return 0;\n      if (operation === 6 || operation === 8) {\n        await state.renderObjects();\n        const elapsed = state.counter(state.systemCounters, id, 1, []) ?? 0;',
    replacement:
      'if (id < 0 || id >= limit) return -1;\n      if (operation === 6 || operation === 8) {\n        await state.renderObjects();\n        const elapsed = state.counter(state.systemCounters, id, 1, []) ?? 0;',
  },
  {
    id: 'btngroupcov.counter-wait-elapsed',
    file: 'src/engines/siglus/command-router.ts',
    area: 'btngroupcov',
    description:
      'Counter wait op 8 delays target minus the live member-1 elapsed (0x560268, cmd:65.6.-1.*.8)',
    target: 'const elapsed = state.counter(state.systemCounters, id, 1, []) ?? 0;',
    replacement: 'const elapsed = 0;',
  },
  {
    id: 'btngroupcov.counter-start-real',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'btngroupcov',
    description:
      'start_real op 9 zeroes the counter and sets started bytes (0x56014c, cmd:65.6.-1.*.9)',
    target: 'case 3: // start\n    case 9: // start_real\n      counters.set(id, {start: now, from: 0});',
    replacement: 'case 3: // start\n      counters.set(id, {start: now, from: 0});',
  },
  {
    id: 'btngroupcov.counter-frame-loop-flag',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'btngroupcov',
    description:
      'start_frame_loop op 12 sets the loop byte +0xa3 so get wraps (0x5601c8, cmd:65.6.-1.*.12)',
    target: 'range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0, loop: true},',
    replacement: 'range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},',
  },
  {
    id: 'btngroupcov.counter-frame-from',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'btngroupcov',
    description:
      'start_frame_real op 11 stores arg0 as from +0xa4 (0x5601f5, cmd:65.6.-1.*.11)',
    target:
      'from: Number(args[0] ?? 0) | 0,\n        range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},\n      });\n      if (isReal) realTimeCounters.add(counters.get(id)!);\n      return 0;\n    case 12:',
    replacement:
      'from: 0,\n        range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},\n      });\n      if (isReal) realTimeCounters.add(counters.get(id)!);\n      return 0;\n    case 12:',
  },
  {
    id: 'btngroupcov.select-poll-decided',
    file: 'src/engines/siglus/player.ts',
    area: 'btngroupcov',
    description:
      'Blocking select polls get_decided_no until it leaves -2 (cmd:38.6.-1.*.0 / cmd:38.6.-1.*.1)',
    target: "if (typeof result === 'number' && result !== -2) return result;",
    replacement: "if (typeof result === 'number' && result !== -1) return result;",
  },
  {
    id: 'btngroupcov.select-finally-end',
    file: 'src/engines/siglus/player.ts',
    area: 'btngroupcov',
    description:
      'Blocking select ends the group in finally, clearing the decision (cmd:38.6.-1.*.0)',
    target: '} finally {\n      this.groupCommand(group, 5);\n    }',
    replacement: '} finally {\n      void group;\n    }',
  },
  {
    id: 'fxfa.channel-map-off-by-one',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Intevent channels 14..27 map to props channel-14 at 0x54e5b7..0x54e723 (cmd:38.4.-1.*.18.0)',
    target: 'const prop = channel >= 14 && channel <= 27 ? channel - 14 : -1;',
    replacement: 'const prop = channel >= 14 && channel <= 27 ? channel - 13 : -1;',
  },
  {
    id: 'fxfa.set-target-clamped',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Intevent set stores the raw target to the base prop at 0x55dc48, no [0,255] clamp (cmd:38.4.-1.*.18.0)',
    target: 'slot.props.set(prop, target);',
    replacement: 'slot.props.set(prop, clampSiglusEffectValue(prop, target));',
  },
  {
    id: 'fxfa.set-endat-ignores-delay',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Intevent set end is duration+delay (eval 0x5d3d56 subtracts delay) (cmd:38.4.-1.*.19.0)',
    target: 'endAt: now + Math.max(0, duration + waitDelay),',
    replacement: 'endAt: now + Math.max(0, duration),',
  },
  {
    id: 'fxfa.wait-clears-loop',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Wait (case 4 at 0x55dd41) never clears loop/turn events (cmd:38.4.-1.*.19.4)',
    target: 'if (ev && ev.mode === 0) {',
    replacement:
      'if (ev && ev.mode !== 0) { slot.events.delete(channel); notifySiglusScreenEffects(state); return 0; }\n      if (ev && ev.mode === 0) {',
  },
  {
    id: 'fxfa.promote-erase-default',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Unset back wipe_erase reads 0 so front wipe_copy=1 blocks promotion (cmp 1 at 0x616558, cmd:37.4.-1.*.17.0)',
    target: 'const backWipeErase = back?.props.get(32) ?? 0;',
    replacement: 'const backWipeErase = back?.props.get(32) ?? 1;',
  },
  {
    id: 'fxfa.init-keeps-events',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Effect init (tail 30 at 0x54e296 -> 0x609350) clears intevents e.g. screen rate wait slot (cmd:70.31.-1.*.30)',
    target:
      'if (tail.length === 1 && tail[0] === 30) {\n    slot.props.clear();\n    slot.events.clear();',
    replacement: 'if (tail.length === 1 && tail[0] === 30) {\n    slot.props.clear();',
  },
  {
    id: 'fxfa.color-byte-negative-wrap',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Compose currents take the low byte via movzx at 0x61fd9c, negatives wrap (prop:70.31.-1.*.33 range)',
    target: 'return (value | 0) & 0xff;',
    replacement: 'return (value | 0) % 256;',
  },
  {
    id: 'fxfa.tint-weight-rounds',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Tint weight idiv truncates at 0x6381a6, not rounds (cmd:38.4.-1.*.24.0 compose)',
    target: 'const wSrc = Math.trunc((s * 65025) / denom);',
    replacement: 'const wSrc = Math.round((s * 65025) / denom);',
  },
  {
    id: 'fxfa.begin-order-default-one',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effects-mask-fa',
    description:
      'Unset begin_order defaults 0 so order 0 is inside the gate (0x61fe6e jl, prop:70.31.-1.*.33)',
    target: 'startOrder: props.get(28) ?? 0,',
    replacement: 'startOrder: props.get(28) ?? 1,',
  },
  {
    id: 'fxfa.effect-route-tail-slice',
    file: 'src/engines/siglus/command-router.ts',
    area: 'effects-mask-fa',
    description:
      'Stage/screen effect route forwards path.slice(4) as the intevent tail (cmd:70.31.-1.*.24.4)',
    target: 'return state.effectCommand(`${root}.${path[3]}`, path.slice(4), args);',
    replacement: 'return state.effectCommand(`${root}.${path[3]}`, path.slice(5), args);',
  },
  {
    id: 'fxfa.fa53-startreal-flag',
    file: 'src/engines/siglus/command-router.ts',
    area: 'effects-mask-fa',
    description:
      'frame_action_ch op 3 is start_real (push 1 at 0x5607b8) (cmd:53.-1.*.3)',
    target:
      'await state.startFrameAction(faPath, command.scene, n(0), s(1), args.slice(2), path[3] === 3);',
    replacement:
      'await state.startFrameAction(faPath, command.scene, n(0), s(1), args.slice(2), false);',
  },
  {
    id: 'fxfa.fa79-startreal-flag',
    file: 'src/engines/siglus/command-router.ts',
    area: 'effects-mask-fa',
    description: 'Global frame_action member 3 is start_real (cmd:79.3)',
    target: 'await state.startFrameAction([79], command.scene, n(0), s(1), args.slice(2), member === 3);',
    replacement: 'await state.startFrameAction([79], command.scene, n(0), s(1), args.slice(2), false);',
  },
  {
    id: 'fxfa.counter-route-guard',
    file: 'src/engines/siglus/command-router.ts',
    area: 'effects-mask-fa',
    description:
      'Early counter route keys on the 0 segment (path.at(-2)===0) (cmd:53.-1.*.0.4)',
    target: 'path.at(-2) === 0 &&',
    replacement: 'path.at(-2) === 1 &&',
  },
  {
    id: 'fxfa.mask-clear-keeps-y-event',
    file: 'src/engines/siglus/command-router.ts',
    area: 'effects-mask-fa',
    description:
      'Mask clear (135.-1.slot.1) drops the y intevent together with the slot (prop:135.-1.*.5)',
    target: 'state.maskEvents.delete(`${slot}.y`);',
    replacement: 'void slot;',
  },
  {
    id: 'fxfa.mask-y-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'effects-mask-fa',
    description:
      'Mask prop 5 is y at +0xe8 (cmp 5 at 0x560b2f), prop 4 is x (prop:135.-1.*.5)',
    target: "const axis = path[3] === 4 ? 'x' : 'y';",
    replacement: "const axis = path[3] === 4 ? 'y' : 'x';",
  },
  {
    id: 'fxfa.screen-prop-key-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'effects-mask-fa',
    description:
      'Screen effect props key the slot by path[3] (prop:70.31.-1.*.33)',
    target: 'return effectPropertyOf(state, `${path[0]}.${path[3]}`, path[4]!, value);',
    replacement: 'return effectPropertyOf(state, `${path[0]}.${path[3] + 1}`, path[4]!, value);',
  },
  {
    id: 'fxfa.tick-expiry-elapsed',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'effects-mask-fa',
    description:
      'Tick expiry compares the counter-get value (0x5c91e0 at 0x6311cc), not elapsed (cmd:53.-1.*.3)',
    target: 'evalSiglusCounterValue(counter, counterElapsed) >= action.endTime',
    replacement: 'counterElapsed >= action.endTime',
  },
  {
    id: 'fxfa.start-counter-from',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'effects-mask-fa',
    description:
      'Frame-action start zeroes the counter base (end leaf 0x5d0001 zeroes +0x2b8, cmd:79.3)',
    target: 'state.frameActionCounters.set(key, {start: now, from: 0});',
    replacement: 'state.frameActionCounters.set(key, {start: now, from: 999});',
  },
  {
    id: 'fxfa.counter-set-stopped-flag',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'effects-mask-fa',
    description:
      'Counter set on a stopped/absent counter stays stopped (0x5c92ff writes elapsed only, cmd:53.-1.*.0.0)',
    target: '...(!counter || counter.pausedAt !== undefined ? {pausedAt: now} : {}),',
    replacement: '...{},',
  },
  {
    id: 'fxfa.counter-resume-create-from',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'effects-mask-fa',
    description:
      'Counter resume with no counter starts from 0 (0x56022c started byte, cmd:53.-1.*.0.5)',
    target: 'if (!counter) {\n        counters.set(id, {start: now, from: 0});',
    replacement: 'if (!counter) {\n        counters.set(id, {start: now, from: 555});',
  },
  {
    id: 'fxfa.modal-key-prefix',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'effects-mask-fa',
    description:
      'Modal front frame_action_ch slots key with the modal: prefix (cmd:53.-1.*.3 modal)',
    target: "return (modal ? 'modal:' : '') + path.join('.');",
    replacement: "return path.join('.');",
  },
  {
    id: 'fxfa.mask-offset-rounds',
    file: 'src/engines/siglus/display-masks.ts',
    area: 'effects-mask-fa',
    description:
      'Mask offsets truncate via cvttsd2si at 0x5d3de4, not round (prop:135.-1.*.5)',
    target: 'entry[axis] = siglusTruncateInt32(value);',
    replacement: 'entry[axis] = Math.round(value);',
  },
  {
    id: 'fxfa.mask-clear-keeps-entry',
    file: 'src/engines/siglus/display-masks.ts',
    area: 'effects-mask-fa',
    description:
      'Mask clear deletes the display slot entry (0x5d3e80 init leaf, prop:135.-1.*.5)',
    target: 'masks.delete(slot);',
    replacement: 'void slot;',
  },
  {
    id: 'ark.se-max-level',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'se set_volume_max pushes level 0xff at 0x565046 (cmd:45.2)',
    target: 'member === 1 ? n(0) : member === 2 ? 255 : 0,',
    replacement: 'member === 1 ? n(0) : member === 2 ? 254 : 0,',
  },
  {
    id: 'ark.se-play-file-channel',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'se play_by_file_name starts the SE voice bank via 0x60ee80 (cmd:45.5)',
    target: "state.audio.effectStart('se', s(0));",
    replacement: "state.audio.effectStart('pcm', s(0));",
  },
  {
    id: 'ark.se-wait-skippable',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'se wait (case 8) pushes skippable 0 at 0x564fc6 while wait_key (10) pushes 1 (cmd:45.8)',
    target: "if (member === 8 || member === 10) return state.waitAudio('se', member === 10);",
    replacement: "if (member === 8 || member === 10) return state.waitAudio('se', false);",
  },
  {
    id: 'ark.se-check-level',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'se check returns channel state from 0x60f220, not the volume level (cmd:45.11)',
    target: "if (member === 11) return state.audio.channelState('se');",
    replacement: "if (member === 11) return state.audio.channelLevel('se');",
  },
  {
    id: 'ark.koe91-op',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio-roots',
    description:
      'koe_play_wait_key is mwnd member 27 (0x55158b sets 0x1b), the key-skippable wait (cmd:91)',
    target: 'if (root === 91) return executeSiglusMessageVoice(state, command, 27, messageWindow);',
    replacement: 'if (root === 91) return executeSiglusMessageVoice(state, command, 26, messageWindow);',
  },
  {
    id: 'ark.koe154-min-level',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio-roots',
    description:
      'koe_set_volume_min pushes level 0 at 0x5515f5 (cmd:154)',
    target: 'root === 152 ? n(0) : root === 153 ? 255 : 0,',
    replacement: 'root === 152 ? n(0) : root === 153 ? 255 : 255,',
  },
  {
    id: 'ark.msgbox-cancel-normalize',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'message_box normalizes raw IDCANCEL (2) to result 1, IDOK (1) to 0 (cmd:0)',
    target: 'return raw === 2 ? 1 : 0;',
    replacement: 'return raw === 1 ? 1 : 0;',
  },
  {
    id: 'ark.msgbox-numeric-text',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'message_box formats numeric args through the %d leaf instead of dropping them (cmd:0)',
    target: "const text = typeof args[0] === 'number' ? String(n(0)) : s(0);",
    replacement: "const text = '';",
  },
  {
    id: 'ark.root112-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'check_savepoint returns 1 exactly when the checkpoint vector is nonempty (cmd:112)',
    target: 'return Number(Boolean(state.savePoint));',
    replacement: 'return Number(!state.savePoint);',
  },
  {
    id: 'ark.root113-keeps',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'clear savepoint drops the checkpoint via leaf 0x65ca00 (cmd:113)',
    target: 'case 113:\n        state.savePoint = undefined;\n        break;',
    replacement: 'case 113:\n        break;',
  },
  {
    id: 'ark.root122-slide-arg',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'mwnd member 60 resets the slide with no time argument (cmd:122)',
    target: 'state.display.setMessageSlide();',
    replacement: 'state.display.setMessageSlide(0);',
  },
  {
    id: 'ark.root22-frame-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'global 22 forwards arg0 as the mwnd frame index (member 22 at 0x554fe8) (cmd:22)',
    target: 'state.display.setMessageFrame(n(0));',
    replacement: 'state.display.setMessageFrame(0);',
  },
  {
    id: 'ark.frame96-samples-input',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio-roots',
    description:
      'frame (96) shares the disp body but never samples input (case 96 at 0x550fb9) (cmd:96)',
    target: 'if (root === 6 && !state.inputSampled) {',
    replacement: 'if (!state.inputSampled) {',
  },
  {
    id: 'ark.intlist-set-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'dispatcher.intlist_event',
    description:
      'intlist set writes consecutive entries starting exactly at the start index (cmd:26.1)',
    target: 'const targetIdx = (base + index) | 0;',
    replacement: 'const targetIdx = (base + index + 1) | 0;',
  },
  {
    id: 'ark.intlist-init-scope',
    file: 'src/engines/siglus/vm.ts',
    area: 'dispatcher.intlist_event',
    description:
      'intlist init deletes only its own root keys via leaf 0x560c70 (cmd:25.10)',
    target:
      "if (path[1] === 10 && path[0]! <= 30) {\n                for (const key of this.globals.keys()) {\n                  if (key.startsWith(path[0] + '.')) this.globals.delete(key);",
    replacement:
      "if (path[1] === 10 && path[0]! <= 30) {\n                for (const key of this.globals.keys()) {\n                  if (key.startsWith('29.')) this.globals.delete(key);",
  },
  {
    id: 'ark.intlist-clear-fill-default',
    file: 'src/engines/siglus/vm.ts',
    area: 'dispatcher.intlist_event',
    description:
      'intlist clear without a value arg fills 0 (case 8 at 0x55d720) (cmd:31.8)',
    target:
      'if (path[1] === 8 && (args.length === 2 || args.length === 3)) {\n                // Native 1.1.141.3 0x55d3d0 lines 555-582: no-op when last < first; skips < 0 via 0x560da0.\n                const first = Math.max(0, Number(args[0]) | 0);\n                const last = Number(args[1]) | 0;\n                const fill = args.length >= 3 ? Number(args[2]) | 0 : 0;',
    replacement:
      'if (path[1] === 8 && (args.length === 2 || args.length === 3)) {\n                // Native 1.1.141.3 0x55d3d0 lines 555-582: no-op when last < first; skips < 0 via 0x560da0.\n                const first = Math.max(0, Number(args[0]) | 0);\n                const last = Number(args[1]) | 0;\n                const fill = args.length >= 3 ? Number(args[2]) | 0 : 1;',
  },
  {
    id: 'ark.string-left-clamp',
    file: 'src/engines/siglus/vm.ts',
    area: 'audio-roots',
    description:
      'str.left clamps the count into [0,len] (jns/cmovg at 0x55e2c4) (cmd:34.-1.*.2)',
    target: 'return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement: 'return receiver.slice(0, Math.min(receiver.length, arg0));',
  },
  {
    id: 'ark.string-cnt-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'audio-roots',
    description:
      'str.cnt returns the exact UTF-16 code-unit count (cmd:34.-1.*.6)',
    target: 'case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement: 'case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 1;',
  },
  {
    id: 'ark.joypad-op5-pressed',
    file: 'src/engines/siglus/joypad.ts',
    area: 'audio-roots',
    description:
      'joypad op5 tests the +0xc==2 press-cycle flag from the release leaf (cmd:188.0.-1.*.5)',
    target: 'case 4:\n      case 5:\n        return Number(this.released.has(index));',
    replacement:
      'case 4:\n        return Number(this.released.has(index));\n      case 5:\n        return Number(this.pressed.has(index));',
  },
  {
    id: 'ark.quake-waitflag-op5',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.quakelist',
    description:
      'quake op5 (start_all wait) waits like ops 1/2/6 in the 0x54ea00 waitFlag set',
    target: 'const waitFlag = operation === 1 || operation === 2 || operation === 5 || operation === 6;',
    replacement: 'const waitFlag = operation === 1 || operation === 2 || operation === 6;',
  },
  {
    id: 'ark.quake-container-screen',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.quakelist',
    description:
      'screen quake route (70.25.-1) keys slots in the screen container (+0x168)',
    target: "? {container: 'screen', slot: path[3]!, operation: path[4]!}",
    replacement: "? {container: 'back', slot: path[3]!, operation: path[4]!}",
  },
  {
    id: 'ark.pcmch-wait-key',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'dispatcher.pcmchlist',
    description:
      'pcmch opcode 6 is wait_key (skippable), opcode 3 is plain wait (0x5644d0)',
    target: 'if (opcode === 3 || opcode === 6) return waitForAudio(state, key, opcode === 6);',
    replacement: 'if (opcode === 3 || opcode === 6) return waitForAudio(state, key, opcode === 3);',
  },
  {
    id: 'ark.calllist-del-gate',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.calllist',
    description:
      'del_call_stack forwards only positive counts to the 0x5c71f0 leaf (cmd:138)',
    target: 'if (n(0) > 0) state.vm?.delCallStack(n(0) | 0);',
    replacement: 'if (n(0) >= 0) state.vm?.delCallStack(n(0) | 0);',
  },
  {
    id: 'ark.g00-split-path',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'decoder.g00_loader',
    description:
      'g00 loader probes the split candidate g00/<name>___NNN.g00 before the base atlas (0x61b1f0)',
    target: 'if (filesOf(state).has(`g00/${split.toLowerCase()}.g00`)) return graphicOf(state, split);',
    replacement:
      'if (filesOf(state).has(`g00/${name.toLowerCase()}.g00`)) return graphicOf(state, split);',
  },
  {
    id: 'ark.scene-pack-string-key',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'loader.scene_pck',
    description:
      'scene string i XORs each u16 with (i*0x7087)&0xffff (loader 0x639550)',
    target: 'const key = (i * multiplier) & 0xffff;',
    replacement: 'const key = ((i + 1) * multiplier) & 0xffff;',
  },
  {
    id: 'ark.scene-pack-raw-gate',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'loader.scene_pck',
    description:
      'signed word22 gate at 0x6a411a: word22==0 still takes the raw-copy branch',
    target: 'this.rawScenes = (header[22]! | 0) <= 0;',
    replacement: 'this.rawScenes = (header[22]! | 0) < 0;',
  },
  {
    id: 'ark.extra-cnt-bound',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'parser.gameexe.extended',
    description:
      'extra-value CNT fields validate to [0..256] at the loader (cfg+0x194)',
    target: 'return cnt >= 0 && cnt <= 256 ? cnt : 0;',
    replacement: 'return cnt >= 0 && cnt <= 255 ? cnt : 0;',
  },
  {
    id: 'ark.extra-str-quote',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'parser.gameexe.extended',
    description:
      'extra string getter returns only the first quoted span (syscom 331 at 0x56d9d6)',
    target: `return raw?.match(/"([^"]*)"/)?.[1] ?? '';`,
    replacement: "return raw ?? '';",
  },
  {
    id: 'ark.objectlist-count-default',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'dispatcher.objectlist',
    description:
      'object list get_size defaults to 256 when OBJECT.CNT is absent (0x559200 family)',
    target: 'return Number.isFinite(count) ? count : 256;',
    replacement: 'return Number.isFinite(count) ? count : 255;',
  },
  // --- Phase 7 Option B slice 04-cur-call-batch1-top60: cur_call locals ---
  {
    id: 'curcall.str-toint-sign',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.toInt (member 12, 0x55e81e -> 0x6bb960) applies the optional minus sign',
    target: '        return Math.imul(acc, sign);',
    replacement: '        return acc;',
  },
  {
    id: 'curcall.str-find-case-fold',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.find (member 10, cmp at 0x55e6d9) folds case on the needle as well as the receiver (0x6bbaf0)',
    target:
      "        return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
    replacement:
      "        return foldAscii(receiver).indexOf(typeof args[0] === 'string' ? args[0] : '');",
  },
  {
    id: 'curcall.str-rfind-last',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.rfind (member 11, cmp at 0x55e73c) returns the last index, not the first',
    target:
      "        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');\n        return foldAscii(receiver).lastIndexOf(needle);",
    replacement:
      "        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');\n        return foldAscii(receiver).indexOf(needle);",
  },
  {
    id: 'curcall.str-lower-ascii-only',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.lower (member 1, cmp at 0x55e22a) folds ASCII A-Z only via 0x6bbaf0, leaving non-ASCII unchanged',
    target: '        return foldAscii(receiver);',
    replacement: '        return receiver.toLowerCase();',
  },
  {
    id: 'curcall.str-right-start',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.right (member 4, cmp at 0x55e3a7) starts exactly at clamp(len-count,0,len)',
    target:
      '        const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));\n        return receiver.slice(pos);',
    replacement:
      '        const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));\n        return receiver.slice(pos + 1);',
  },
  {
    id: 'curcall.str-leftcol-inclusive',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str left-by-column (member 7, cmp at 0x55e30c) includes a char landing exactly on the column limit',
    target:
      '        for (let index = 0; index < receiver.length; index++) {\n          width += charWidth(receiver[index]!);\n          if (width > limit) break;\n          end = index + 1;\n        }',
    replacement:
      '        for (let index = 0; index < receiver.length; index++) {\n          width += charWidth(receiver[index]!);\n          if (width >= limit) break;\n          end = index + 1;\n        }',
  },
  {
    id: 'curcall.str-mid-singlearg',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'str.mid (member 3, cmp at 0x55e55d) single-arg form slices from the start to the end',
    target: '        if (args.length <= 1) return receiver.slice(clampedStart);',
    replacement: '        if (args.length <= 1) return receiver.slice(clampedStart, clampedStart);',
  },
  {
    id: 'curcall.intlist-getsize-member',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/intlist',
    description:
      'declared intlist get_size is member 9 (cmp at 0x55d659), not member 8',
    target: '              ((form === 11 && member === 9) || (form === 21 && member === 4))',
    replacement: '              ((form === 11 && member === 8) || (form === 21 && member === 4))',
  },
  {
    id: 'curcall.strlist-getsize-member',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/strlist',
    description:
      'declared strlist get_size is member 4 (cmp at 0x55e0bb), not member 9',
    target:
      '              declaredSize !== undefined &&\n              ((form === 11 && member === 9) || (form === 21 && member === 4))',
    replacement:
      '              declaredSize !== undefined &&\n              ((form === 11 && member === 9) || (form === 21 && member === 9))',
  },
  {
    id: 'curcall.declared-resize-member',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/lists',
    description:
      'declared list resize is member 2 with exactly one arg (0x55d642 / 0x55e0a9)',
    target:
      '              if (member === 2 && args.length === 1) {\n                const nextSize = Math.max(0, Number(args[0]) | 0);\n                if (localDeclaration !== undefined)',
    replacement:
      '              if (member === 3 && args.length === 1) {\n                const nextSize = Math.max(0, Number(args[0]) | 0);\n                if (localDeclaration !== undefined)',
  },
  {
    id: 'curcall.declared-clear-restores-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/lists',
    description:
      'declared-local clear restores the initial size (clear leaves 0x560c70/0x560f70, initial at +0xb0)',
    target:
      '              if (\n                localDeclaration !== undefined &&\n                frame.localListInitialSizes.has(localDeclaration)\n              ) {\n                frame.localListSizes.set(\n                  localDeclaration,\n                  frame.localListInitialSizes.get(localDeclaration)!,\n                );\n              }',
    replacement:
      '              if (\n                localDeclaration !== undefined &&\n                frame.localListInitialSizes.has(localDeclaration)\n              ) {\n                frame.localListSizes.set(localDeclaration, 0);\n              }',
  },
  {
    id: 'curcall.propertyform-k-strlist',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/property',
    description:
      'propertyForm maps cur_call member 1 (K) to strlist form 21 and L (0) to intlist form 11',
    target: '      return member === 1 ? 21 : 11;',
    replacement: '      return member === 1 ? 11 : 21;',
  },
  {
    id: 'curcall.listsize-declared-key',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/lists',
    description:
      'listSize bounds declared locals by their own declaration-order key (stride 0x16c at 0x54cf10)',
    target:
      '        const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];',
    replacement:
      '        const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!) + 1];',
  },
  {
    id: 'curcall.k-getsize-resized',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/strlist',
    description:
      'cur_call.K get_size (member 4 on [83,1]) reports the resized size, defaulting to CALL_FLAG.CNT',
    target: '                pushResult(frame.callStrListSize ?? this.callFlagCount);',
    replacement: '                pushResult(this.callFlagCount);',
  },
  {
    id: 'curcall.strlist-member1-invalid',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/strlist',
    description:
      'declared strlist member 1 is the invalid-command no-op (0x55dfe0 cmp chain 3/2/4 only), never host-dispatched',
    target: '              if (member === 1 && form === 21) {',
    replacement: '              if (member === 99 && form === 21) {',
  },
  {
    id: 'curcall.frame-locals-isolation',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/frame',
    description:
      'cur_call property storage is per-frame locals (dispatcher 0x54ce20 frame vector), not shared globals',
    target: '    const store = root === localRoot ? frame.locals : this.globals;',
    replacement: '    const store = this.globals;',
  },
  {
    id: 'curcall.checkpoint-locals',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/checkpoint',
    description:
      'checkpoint captures frame locals so save/load restores cur_call declared slots',
    target: '      locals: [...frame.locals],',
    replacement: '      locals: [],',
  },
  // --- Phase 7 Option B slice 05-cur-call-batch2-remaining: cur_call rest ---
  {
    id: 'curcall2.str-midlen-raw-start-limit',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152000.8 str.mid_len (member 8, cmp at 0x55e5fa) uses the raw signed start in limit = rawStart + len (add at 0x55e68c, jg at 0x55e691)',
    target: '        const limit = (rawStart + (Number(args[1] ?? 0) | 0)) | 0;',
    replacement: '        const limit = (Math.max(0, rawStart) + (Number(args[1] ?? 0) | 0)) | 0;',
  },
  {
    id: 'curcall2.str-midlen-skip-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152000.8 str.mid_len skips only while col < rawStart (signed jl at 0x55e65e), including a char starting exactly at the start column',
    target: '          if (col < rawStart) {',
    replacement: '          if (col <= rawStart) {',
  },
  {
    id: 'curcall2.str-code-oob-minus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152000.13 str.code (member 13, cmp at 0x55e7f1) pushes -1 when the index is out of bounds (jge at 0x55e7ff, or ecx,-1 at 0x55e814)',
    target:
      '        return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : -1;',
    replacement:
      '        return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : 0;',
  },
  {
    id: 'curcall2.str-cnt-codeunits',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152003.6 str.cnt (member 6, cmp at 0x55e249) returns the UTF-16 code-unit count at [edi+0x10] (0x55e24e)',
    target:
      '        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 1;',
  },
  {
    id: 'curcall2.str-len-column-width',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.1.-1.*.5 str.len (member 5, cmp at 0x55e25b) sums display-column widths per code unit (loop at 0x55e284), not 1 per unit',
    target:
      '        for (let index = 0; index < receiver.length; index++) width += charWidth(receiver[index]!);',
    replacement:
      '        for (let index = 0; index < receiver.length; index++) width += 1;',
  },
  {
    id: 'curcall2.str-rightbycol-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152006.9 str right-by-column (member 9, cmp at 0x55e3ec) includes a unit landing exactly on the column limit',
    target:
      '        while (begin > 0) {\n          width += charWidth(chars[begin - 1]!);\n          if (width > limit) break;',
    replacement:
      '        while (begin > 0) {\n          width += charWidth(chars[begin - 1]!);\n          if (width >= limit) break;',
  },
  {
    id: 'curcall2.str-leftbycol-end-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152000.7 str left-by-column (member 7, cmp at 0x55e30c) slices to end = index + 1 for an included unit (jg at 0x55e384)',
    target: '          if (width > limit) break;\n          end = index + 1;',
    replacement: '          if (width > limit) break;\n          end = index;',
  },
  {
    id: 'curcall2.str-find-receiver-fold',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152004.10 str.find (member 10, cmp at 0x55e6d9) folds case on the receiver as well as the needle (0x6bbaf0)',
    target:
      "        return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
    replacement:
      "        return receiver.indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
  },
  {
    id: 'curcall2.str-rfind-missing-needle',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      "cmd:83.2097152003.11 str.rfind (member 11, cmp at 0x55e73c) reads a missing needle as the default '' entry, so rfind() returns the receiver length",
    target:
      "        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');\n        return foldAscii(receiver).lastIndexOf(needle);",
    replacement:
      "        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : 'x');\n        return foldAscii(receiver).lastIndexOf(needle);",
  },
  {
    id: 'curcall2.str-toint-nondigit-start',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string',
    description:
      'cmd:83.2097152000.12 str.toInt (member 12, cmp at 0x55e81e -> 0x6bb960) returns 0 when the first post-sign char is not an ASCII digit',
    target: '        const first = receiver.charCodeAt(i) - 0x30;\n        if (first < 0 || first > 9) return 0;',
    replacement: '        const first = receiver.charCodeAt(i) - 0x30;\n        if (first < 0 || first > 9) return 1;',
  },
  {
    id: 'curcall2.declared-clearrange-fill-default',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/intlist',
    description:
      'cmd:83.2097152000.8 declared intlist clear-range (member 8, cmp at 0x55d720) fills with the default 0 entry when the value arg is missing',
    target: '                const rawValue = args.length >= 3 ? args[2] : 0;',
    replacement: '                const rawValue = args.length >= 3 ? args[2] : 7;',
  },
  {
    id: 'curcall2.declared-clear-routing-swap',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/lists',
    description:
      'cmd:83.2097152006.10/cmd:83.2097152005.3 declared clear is member 10 for intlist form 11 (cmp at 0x55d631) and member 3 for strlist form 21 (cmp at 0x55e09d)',
    target: '              ((member === 10 && form === 11) || (member === 3 && form === 21))',
    replacement: '              ((member === 3 && form === 11) || (member === 10 && form === 21))',
  },
  {
    id: 'curcall2.strlist-member1-invalid-result',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/strlist',
    description:
      'cmd:83.2097152012.1 declared strlist member 1 is the invalid-command no-op pushing the handled 0 (0x55dfe0 cmp chain 3/2/4 only)',
    target:
      '              if (member === 1 && form === 21) {\n                // Strlist member 1 does not exist natively (dispatcher\n                // 0x55dfe0 cmp chain 3/2/4 only): handled invalid-command\n                // log, nothing stored. Intlist member 1 (forms 11/14) sets.\n                pushResult(0);',
    replacement:
      '              if (member === 1 && form === 21) {\n                // Strlist member 1 does not exist natively (dispatcher\n                // 0x55dfe0 cmp chain 3/2/4 only): handled invalid-command\n                // log, nothing stored. Intlist member 1 (forms 11/14) sets.\n                pushResult(1);',
  },
  {
    id: 'curcall2.property-element-oob-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/property',
    description:
      'prop:83.2097152012.-1.* element leaves reject idx >= size (signed jle at 0x560dfc/0x561112), so the element at exactly size stays unset',
    target: '      if (size !== undefined && (idx < 0 || idx >= size)) {',
    replacement: '      if (size !== undefined && (idx < 0 || idx > size)) {',
  },
  {
    id: 'curcall2.declared-resize-shrink-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/lists',
    description:
      'cmd:83.2097152010.1 declared resize (member 2) drops stored elements at idx >= nextSize, so a shrink-then-regrow boundary element reads fresh',
    target: '                  if (idx >= nextSize) store.delete(key);',
    replacement: '                  if (idx > nextSize) store.delete(key);',
  },
  {
    id: 'curcall2.propertyform-declared-index-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/property',
    description:
      'prop:83.2097152033 propertyForm resolves a declared local by its declaration index (movzx si stride 0x16c at 0x54cf0d), not index + 1',
    target: '        return [...frame.declarations.values()][elementIndex(member)];',
    replacement: '        return [...frame.declarations.values()][elementIndex(member) + 1];',
  },
  // --- stage-object-props-all70 (06): 70 untested property:stage.object entries ---
  {
    id: 'so70.wipe-copy-get-invert',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.56 wipe_copy getter returns the stored setne flag (+0x1b0 at 0x559487), not its negation',
    target: 'return Number(Boolean(object.wipeCopy));',
    replacement: 'return Number(!Boolean(object.wipeCopy));',
  },
  {
    id: 'so70.center-rep-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.9 center_rep_x (+0x4b8 at 0x5598b4) preserves center_rep_y, not the swapped preserve',
    target: 'object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.centerRep = property === 9 ? [cur[0], next] : [next, cur[1]];',
  },
  {
    id: 'so70.center-axis-reset',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.7 center_y (+0x460 at 0x5597ea) preserves center_x instead of resetting it to 0',
    target: 'object.center = property === 6 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.center = property === 6 ? [next, 0] : [0, next];',
  },
  {
    id: 'so70.scale-axis-reset',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.13 scale_y (+0x568 at 0x5599e6) preserves a non-default scale_x instead of resetting it to 1000',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [next, 1000] : [1000, next];',
  },
  {
    id: 'so70.rotatez-moved-gate',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.17 rotate_z dirty passes the moved object only for patchable sprites (canPatchSprite gate)',
    target: 'property === 17 && canPatchSprite(object) ? object : undefined',
    replacement: 'property === 17 ? object : undefined',
  },
  {
    id: 'so70.order-store-plus1',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.55 order stores the raw dword at +0x39c (0x5595f3), not value + 1',
    target: 'object.order = Number(value) | 0;',
    replacement: 'object.order = (Number(value) | 0) + 1;',
  },
  {
    id: 'so70.tonecurve-dirty-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.109 tonecurve_no (+0x9bc at 0x55a13f) change must invalidate objects',
    target:
      'object.tonecurveNo = Number(value) | 0;\n      markObjectsDirtyOf(state, path);',
    replacement: 'object.tonecurveNo = Number(value) | 0;',
  },
  {
    id: 'so70.f111-bound-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.111.-1.* f[] element at idx == size is rejected by bound leaf 0x560da0 and reads 0',
    target: 'if (idx < 0 || idx >= flags.length) return 0;',
    replacement: 'if (idx < 0) return 0;',
  },
  {
    id: 'so70.source-bound-index',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.152 source-clip bound stores at bounds[2] (+0x754 at 0x559db0), not bounds[1]',
    target: 'const idx = property - 150;',
    replacement: 'const idx = property - 151;',
  },
  {
    id: 'so70.stage49-back-front-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:49.-1.*.2.-1.*.0 stage index 0 routes to the back page (37) via 0x566580 member 2, not the front page',
    target: 'if (path[2] === 0) return [37, ...path.slice(3)];',
    replacement: 'if (path[2] === 0) return [38, ...path.slice(3)];',
  },
  {
    id: 'so70.child-walk-index',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.3 child (93) walk advances three path slots per level to the property index',
    target: 'index += 3;',
    replacement: 'index += 2;',
  },
  {
    id: 'so70.trrep-dirty-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.141.-1.* tr_rep (+0xc10 via 0x55d9f0) change must invalidate objects',
    target: 'trs[idx] = next;\n        markObjectsDirtyOf(state, path);',
    replacement: 'trs[idx] = next;',
  },
  {
    id: 'so70.xrep-event-cancel-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.54.-1.* x_rep write cancels the slot offset event (delete at the rep index)',
    target:
      "const hadEvent = axis !== 'z' && Boolean(object.offsetEvents?.[axis]?.delete(index));",
    replacement: 'const hadEvent = false;',
  },
  {
    id: 'so70.transparency-default',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:49.-1.*.2.-1.*.27 transparency (+0x7ac via 0x558ad0) defaults to 255 on a fresh object, not 0',
    target: "field === 'transparency' ? 255 : 0",
    replacement: "field === 'transparency' ? 0 : 0",
  },
  {
    id: 'so70.center-return-index',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.7 center_y getter reads center[1] (+0x460), not center[0]',
    target: 'return (object.center ?? [0, 0])[property === 6 ? 0 : 1];',
    replacement: 'return (object.center ?? [0, 0])[property === 6 ? 1 : 0];',
  },
  {
    id: 'so70.colorrate-dirty-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.23 color_rate (+0x90c via 0x558c50) change must invalidate objects',
    target: 'cp.colorRate = next;\n        markObjectsDirtyOf(state, path);',
    replacement: 'cp.colorRate = next;',
  },
  {
    id: 'so70.visible-moved-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage-object-props70',
    description:
      'prop:49.-1.*.2.-1.*.0 visible (+0x36c setne at 0x559556) toggle on a patchable sprite dirties with the moved object',
    target:
      'object.visible = Boolean(value);\n      markObjectsDirtyOf(state, path, canPatchSprite(object) ? object : undefined);',
    replacement: 'object.visible = Boolean(value);\n      markObjectsDirtyOf(state, path);',
  },
  {
    id: 'so70.serialize-clip-drop',
    file: 'src/engines/siglus/object-events.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.21 clip rect survives serializeDrawObject into the save slot',
    target: 'clip: object.clip ? [...object.clip] : undefined,',
    replacement: 'clip: undefined,',
  },
  {
    id: 'so70.serialize-tonecurve-drop',
    file: 'src/engines/siglus/object-events.ts',
    area: 'stage-object-props70',
    description:
      'prop:37.2.-1.*.93.-1.*.109 tonecurve_no survives serializeDrawObject into the save slot',
    target: 'tonecurveNo: object.tonecurveNo,',
    replacement: 'tonecurveNo: undefined,',
  },
  {
    id: 'so70.serialize-sourcebounds-drop',
    file: 'src/engines/siglus/object-events.ts',
    area: 'stage-object-props70',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.152 source-clip bounds survive serializeDrawObject into the save slot',
    target:
      'sourceClipBounds: object.sourceClipBounds ? [...object.sourceClipBounds] : undefined,',
    replacement: 'sourceClipBounds: undefined,',
  },
  // --- stage-object-cmds-batch1-top75 (07): top-75 untested command:stage.object ---
  {
    id: 'sob1.size24-form2-drop',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.93.-1.*.24 size_x with >=2 supplied args pushes int 0 (JT[24] 0x55a987 overload edi>=2 xor at 0x55a997), not the arg0 cel width',
    target: '    if (args.length >= 2) return 0;',
    replacement: '    if (false) return 0;',
  },
  {
    id: 'sob1.rect-tail-trunc-drop',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.40 create_rect tail x stores the int32 arg dword (JT[40] 0x55acd6), not the untruncated double',
    target: '    const x = args.length >= 11 ? n(9) | 0 : 0;',
    replacement: '    const x = args.length >= 11 ? n(9) : 0;',
  },
  {
    id: 'sob1.yeve-dom-mirror-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.64.0 y_eve.set mirrors the DOM position event on the y axis (specialized 51/64 path), not dropped',
    target: '        object.positionEvents = {...object.positionEvents, [axis]: event};',
    replacement: '        object.positionEvents = {...object.positionEvents};',
  },
  {
    id: 'sob1.scaleeve-axis-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.93.-1.*.67.0 scale_x_eve.set writes scale[0] preserving scale[1] (+0x538 at 0x55a478), not the swapped axis',
    target:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement:
      '        object.scale = axisIdx === 0 ? [previousScale[0], target] : [target, previousScale[1]];',
  },
  {
    id: 'sob1.darkeve-channel-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.76.0 dark_eve.set stores colorProps.dark raw (+0x858 at 0x55a737 -> 0x55db90), not bright',
    target: '      else if (command === 76) (object.colorProps ??= {}).dark = v;',
    replacement: '      else if (command === 76) (object.colorProps ??= {}).bright = v;',
  },
  {
    id: 'sob1.treve-raw-clamp',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.72.7 tr_eve.set_real stores the target unclamped into transparency (0x55a67e -> leaf 0x55db90 stores at 0x55dc48), not clamped to 255',
    target: '      object.transparency = target;',
    replacement: '      object.transparency = Math.min(255, Math.max(0, target));',
  },
  {
    id: 'sob1.dstclip-edge-shift',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.107.0 dst_clip_eve.set writes clip[3] (edge 2, lea +0x69c at 0x55a5b2), not clip[2]',
    target: '    const edge = command - 105;',
    replacement: '    const edge = command - 104;',
  },
  {
    id: 'sob1.alleve-wait-loop-clear',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.91.1 all_eve.wait clears only one-shot (mode 0) intEvents, loop events survive (0x55a85f -> 0x67de60)',
    target: '        if (ev.mode === 0) object.intEvents!.delete(k);',
    replacement: '        if (ev.mode === 1) object.intEvents!.delete(k);',
  },
  {
    id: 'sob1.xrepeve-from-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.113.-1.*.0 y_rep_eve slot set defaults from to the current offset (0x55a350 -> 0x55dea0), not 999',
    target: "    const parsed112 = parseIntEventSetArgs(args, named, () => offsets[indexInList] ?? 0);",
    replacement: "    const parsed112 = parseIntEventSetArgs(args, named, () => offsets[indexInList] ?? 999);",
  },
  {
    id: 'sob1.framech-resize-bound',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.115.1 frame_action_ch.resize purges channels at/above the new size (JT[115] 0x55c371), not only strictly above',
    target: '        if (ch >= size) {',
    replacement: '        if (ch > size) {',
  },
  {
    id: 'sob1.syschange-count',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.52.1 frame_action $sys_change_mark special form sets patternCycle count 11, not 12',
    target: '        count: 11,',
    replacement: '        count: 12,',
  },
  {
    id: 'sob1.buttonstate-disable-value',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:49.-1.*.2.-1.*.93.-1.*.97 button state disable stores state 4 (0x55c50a +0x34c), not select',
    target: "    object.buttonState = 'disable';",
    replacement: "    object.buttonState = 'select';",
  },
  {
    id: 'sob1.setbutton-shortform-action',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.42 set_button 1-arg form leaves action_no at the 0 initializer (0x55c39c), not the -1 reset default',
    target: '    actionNo: positional >= 3 ? n(2) | 0 : 0,',
    replacement: '    actionNo: positional >= 3 ? n(2) | 0 : -1,',
  },
  {
    id: 'sob1.stringparam-mode-default',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.104 set_string_param 4-arg form defaults shadowMode to -1 (0x55bbad), not 0',
    target: '  object.text.shadowMode = longForm ? n(6) | 0 : -1;',
    replacement: '  object.text.shadowMode = longForm ? n(6) | 0 : 0;',
  },
  {
    id: 'sob1.setnumber-change-gate',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.133 set_number rebuilds the digit graphic when the value changes (0x55bd36), not never',
    target: '    if (spec.value !== nextVal) {',
    replacement: '    if (false) {',
  },
  {
    id: 'sob1.weather-mode-swap',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.93.-1.*.130 set_weather_param_type_a sets mode 1 (0x55bdc8), not mode 2',
    target: '  weather.mode = command === 130 ? 1 : 2;',
    replacement: '  weather.mode = command === 130 ? 2 : 1;',
  },
  {
    id: 'sob1.movieloop-flag-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.93.-1.*.121 create_movie_loop opens with loop=true (shared handler 0x55b3ec, cmp 0x79 at 0x55b41e), not loop=false',
    target: '    const movie = await state.display.openMovie(name, command === 121);',
    replacement: '    const movie = await state.display.openMovie(name, command === 120);',
  },
  {
    id: 'sob1.startgan-noarg-loop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:37.2.-1.*.16777217 start_gan no-arg overload presets loop=1 at 0x55c996, not false',
    target: '  if (args.length === 0) object.gan.loop = true;',
    replacement: '  if (args.length === 0) object.gan.loop = false;',
  },
  {
    id: 'sob1.buttonresult-select-code',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b1',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.124 button result returns 3 for script select state (0x55c570 -> 0x602670), not 0',
    target: "  if (object.buttonState === 'select') return 3;",
    replacement: "  if (object.buttonState === 'select') return 0;",
  },
  // --- stage-object-cmds-batch2-next75 (08): next-75 untested command:stage.object ---
  {
    id: 'sob2.backwait-generic-frozen',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:49.-1.*.2.-1.*.93.-1.*.67.4 scale_x_eve.wait on an unanchored back-stage event waits the full duration+delay on the frozen stage clock (wait leaf 0x67dd50), not wall-clock remaining',
    target: "      const rem =\n        !ev.anchored && backStage\n          ? ev.duration + ev.delay\n          : Math.ceil(ev.endAt - objectEventNowOf(state, excall));",
    replacement: "      const rem =\n        false && backStage\n          ? ev.duration + ev.delay\n          : Math.ceil(ev.endAt - objectEventNowOf(state, excall));",
  },
  {
    id: 'sob2.backwait-repeve-frozen',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:37.2.-1.*.112.-1.*.4 x_rep_eve slot wait on an unanchored back-stage event delays the full duration+delay (0x55dea0 -> 0x55db90 wait), not wall-clock remaining',
    target:
      '      const effectiveRemaining =\n        !event.anchored && isBackStagePathOf(state, path)\n          ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)\n          : remaining;',
    replacement:
      '      const effectiveRemaining =\n        false && isBackStagePathOf(state, path)\n          ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)\n          : remaining;',
  },
  {
    id: 'sob2.backwait-tr-frozen',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:37.2.-1.*.72.4 tr_eve.wait on an unanchored back-stage opacity waits the full duration+delay, not wall-clock elapsed since the set (0x55a67e channel)',
    target:
      '        const unanchoredBack =\n          isBackStagePathOf(state, path) && !state.anchoredOpacities?.has(animation);',
    replacement: '        const unanchoredBack = false;',
  },
  {
    id: 'sob2.rotatex-from-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.69.0 rotate_x_eve.set defaults from to rotateX (JT[69] 0x55a4e7 -> leaf 0x55db90), not rotateY',
    target: '      if (command === 69) return object.rotateX ?? 0;',
    replacement: '      if (command === 69) return object.rotateY ?? 0;',
  },
  {
    id: 'sob2.loop-mode-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:37.2.-1.*.90.1 patno_eve.loop stores mode 1 (leaf 0x5d2100), turn stores mode 2 (leaf 0x5d2140); swapping them breaks loop/turn waits and checks',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'sob2.bright-setval-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.75.4 bright_eve.set stores colorProps.bright raw (JT[75] 0x55a712 -> 0x55db90), not dark',
    target: '      else if (command === 75) (object.colorProps ??= {}).bright = v;',
    replacement: '      else if (command === 75) (object.colorProps ??= {}).dark = v;',
  },
  {
    id: 'sob2.xrep-resize-plusone',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.54.2 x_rep.resize sets the exact int32 count (JT[54] 0x5596ce -> rep leaf 0x55d9f0 op 2), not count+1',
    target: '    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;',
    replacement:
      '    const length = Math.max(0, (n(0) | 0) + 1);\n    offsets.length = length;',
  },
  {
    id: 'sob2.childcount-sparse-zero',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.3 children-vector size reports max child id + 1 for sparse ids (list dispatcher 0x559200 case 3 at 0x559315), not 0',
    target: '    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: '    return parent?.childCount ?? 0;',
  },
  {
    id: 'sob2.childresize-count-plusone',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.4 children resize records the exact new vector size (list dispatcher case 4 at 0x559303), not size+1',
    target: '    if (parent) parent.childCount = length;',
    replacement: '    if (parent) parent.childCount = length + 1;',
  },
  {
    id: 'sob2.changefile-pattern-zero',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.53 change_file reloads the current pattern frame (JT[53] 0x55baa5 -> reload 0x5fa3e0), not pattern 0',
    target: '    const pattern = Math.max(0, object.pattern);',
    replacement: '    const pattern = 0;',
  },
  {
    id: 'sob2.weather131-id6-kept',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:37.2.-1.*.93.-1.*.131 weather params type_b ignores named id 6 (JT[6] -> 0x55c158 no-op in table 0x55cd4c), not stored',
    target: '    if (id < 0 || id > maxNamedId || (command === 131 && id === 6)) continue;',
    replacement: '    if (id < 0 || id > maxNamedId) continue;',
  },
  {
    id: 'sob2.pushkeep-trunc-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.98 set_button_push_keep stores the int32 arg dword at +0x348 (0x55c49e), not the untruncated double',
    target: '  object.pushKeep = argNumber(args, 0) | 0;',
    replacement: '  object.pushKeep = argNumber(args, 0);',
  },
  {
    id: 'sob2.alphatest-raw-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.175 set_button_alpha_test stores the raw int at +0x368 (0x55c4c5), not a boolean-normalized 0/1',
    target: '  object.alphaTest = argNumber(args, 0) | 0;',
    replacement: '  object.alphaTest = Boolean(argNumber(args, 0)) ? 1 : 0;',
  },
  {
    id: 'sob2.gan-sequence-trunc-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.16777217 start_gan stores the sequence as an int32 dword (detour 0x55c934 -> leaf 0x6923b6), not the untruncated double',
    target: '    sequence: argNumber(args, 0) | 0,',
    replacement: '    sequence: argNumber(args, 0),',
  },
  {
    id: 'sob2.type-query-invert',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:49.-1.*.2.-1.*.174 type query returns 1 exactly when the type field (+0x1ac) is nonzero (setne at 0x55bada), not the inverse',
    target: '    if (existing.type !== undefined) return Number(existing.type !== 0);',
    replacement: '    if (existing.type !== undefined) return Number(existing.type === 0);',
  },
  {
    id: 'sob2.setclip-use-raw',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:49.-1.*.2.-1.*.160 set_clip normalizes the use flag to 0|1 via setne at 0x559c9c, not the raw arg value',
    target:
      '    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement: '    object.clip = [n(0) | 0, n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'sob2.sourceclip-enable-invert',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.161 set_source_clip stores the enable flag from arg0 (setne at 0x559dfd), not its inverse',
    target: '    object.sourceClipEnabled = Boolean(n(0));',
    replacement: '    object.sourceClipEnabled = !Boolean(n(0));',
  },
  {
    id: 'sob2.buttonresult-decided-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:38.2.-1.*.93.-1.*.124 button result returns 2 when the group decision matches the button id (0x55c570 -> 0x602670), not 0',
    target: '  if (state.decisions?.get(btn.group) === btn.id) return 2;',
    replacement: '  if (state.decisions?.get(btn.group) === btn.id) return 0;',
  },
  {
    id: 'sob2.setnumparam-keta-plusone',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b2',
    description:
      'cmd:37.2.-1.*.134 set_number_param stores the exact int32 ketaMax (0x55bd5d), not ketaMax+1',
    target: 'spec.ketaMax = nextKeta;',
    replacement: 'spec.ketaMax = nextKeta + 1;',
  },
  // --- stage-object-cmds-batch3-remaining (09): last 63 untested command:stage.object ---
  {
    id: 'sob3.width-2arg-zero',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.24 width and .25 height with >= 2 args push 0 via xor eax at 0x55a997/0x55a9e3 without calling the width/height leaves, not the pattern value',
    target: 'if (args.length >= 2) return 0;',
    replacement: 'if (false) return 0;',
  },
  {
    id: 'sob3.setstring99-typegate-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:49.-1.*.2.-1.*.93.-1.*.99 set_string assigns the string block only behind the type-3 gate (cmp [esi+0x1ac],3 at 0x55bb03), not on type-2 objects',
    target: 'if (object.text && (object.type === undefined || object.type === 3))',
    replacement: 'if (object.text)',
  },
  {
    id: 'sob3.setbutton42-short-action-minus1',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:37.2.-1.*.93.-1.*.42 set_button short forms leave action_no at the 0 initializer (zeroed arg slots at 0x55c3a6 in JT[42] 0x55c39c), not -1',
    target: 'actionNo: positional >= 3 ? n(2) | 0 : 0,',
    replacement: 'actionNo: positional >= 3 ? n(2) | 0 : -1,',
  },
  {
    id: 'sob3.copy41-alias-source',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.41 copy deep-copies the resolved source (JT[41] 0x55ba3b -> copy leaf 0x5f9b80), not an alias of the source object',
    target: 'const copy = copyObjectOf(state, object);',
    replacement: 'const copy = object;',
  },
  {
    id: 'sob3.setscale49-z-always',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.49 set_scale 2-arg form preserves scaleZ (JT[49] 0x559a25 stores z only in the 3-arg overload), not overwritten with arg2-as-0',
    target: 'if (args.length >= 3) object.scaleZ = n(2) | 0;',
    replacement: 'object.scaleZ = n(2) | 0;',
  },
  {
    id: 'sob3.changefile53-frames-keep',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:37.2.-1.*.93.-1.*.53 change_file clears the frame vector (0x5f5460 at 0x55bab5) before reloading the current pattern, not kept',
    target: 'object.frames = [];',
    replacement: 'void object.frames;',
  },
  {
    id: 'sob3.movie128-nomovie-undefined',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.128 movie_wait on a movie-less object returns 0 (JT[128] 0x55c2fb -> wait leaf 0x6036e0(0,0) runs unconditionally; null movie +0x15f0 is never playing), not undefined',
    target: '} else if (command === 128 || command === 142) {',
    replacement: '} else if (command === 999) {',
  },
  {
    id: 'sob3.movie128-autofree-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.128 movie_wait completion drops an auto_free child slot and releases the handle (wait leaf 0x6036e0), not kept',
    target: 'if (object.movieMeta?.autoFree && page.get(id) === object) {',
    replacement: 'if (false) {',
  },
  {
    id: 'sob3.xeve51-loop-cleardom-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.51.1 x_eve.loop/turn replaces the DOM x mirror and horizontal motion (JT[51] 0x55a2bc -> leaf 0x55db90 loop/turn), not kept',
    target:
      'object.horizontalMotion = undefined;\n        if (object.positionEvents) delete object.positionEvents.x;',
    replacement: 'object.horizontalMotion = undefined;',
  },
  {
    id: 'sob3.yeve64-turn-cleardom-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.64.2 y_eve.turn and .64.3 end drop the DOM y mirror (JT[64] 0x55a2e1), not the x mirror',
    target: '} else if (command === 64 && object.positionEvents) delete object.positionEvents.y;',
    replacement: '} else if (command === 64 && object.positionEvents) delete object.positionEvents.x;',
  },
  {
    id: 'sob3.scalex67-turn-cleardom-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.67.2 scale_x_eve.turn drops the DOM scale-x mirror (JT[67] 0x55a478), not the scale-y mirror',
    target: 'else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;',
    replacement: 'else if (command === 67 && object.scaleEvents) delete object.scaleEvents.y;',
  },
  {
    id: 'sob3.scaley68-turn-cleardom-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.68.2 scale_y_eve.turn drops the DOM scale-y mirror (JT[68] 0x55a49d), not the scale-x mirror',
    target: 'else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;',
    replacement: 'else if (command === 68 && object.scaleEvents) delete object.scaleEvents.x;',
  },
  {
    id: 'sob3.rotz71-setval-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.71.0 rotate_z_eve.set stores rotateZ raw (JT[71] 0x55a531 lea [esi+0x614] -> leaf 0x55db90), not rotateY',
    target: 'else if (command === 71) object.rotateZ = v;',
    replacement: 'else if (command === 71) object.rotateY = v;',
  },
  {
    id: 'sob3.colorrate83-setval-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.83.3 color_rate_eve.set stores colorProps.colorRate raw (JT[83] 0x55a7cb lea [esi+0x908] -> leaf 0x55db90), not bright',
    target: 'else if (command === 83) (object.colorProps ??= {}).colorRate = v;',
    replacement: 'else if (command === 83) (object.colorProps ??= {}).bright = v;',
  },
  {
    id: 'sob3.tr72-turn-opacity-keep',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.72.2 tr_eve.turn replaces the one-shot opacity event (JT[72] 0x55a67e -> leaf 0x55db90 op 2), dropping the opacity tuple, not kept',
    target:
      'if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {\n      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.\n      object.opacity = undefined;',
    replacement:
      'if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {\n      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.\n      object.opacity = object.opacity;',
  },
  {
    id: 'sob3.alleve91-clearint-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.91.0 all_eve.end clears every intEvent channel (JT[91] 0x55a85f op 0 -> end leaf 0x5fff20 loop_type -1 stores), not kept',
    target: 'object.intEvents?.clear();',
    replacement: 'void object.intEvents;',
  },
  {
    id: 'sob3.xrepeve112-setreal-from-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.112.-1.*.7 x_rep_eve[slot].set_real defaults from to the current slot offset (JT[112] 0x55a32b -> 0x55dea0 -> leaf 0x55db90), not 0',
    target: "      from: parsed112.from,",
    replacement: "      from: 0,",
  },
  {
    id: 'sob3.trrep140-setval-255',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.140.-1.*.0 tr_rep_eve[slot].set stores the target into trOffsets[slot] (JT[140] 0x55a6a3 lea [esi+0xc10] -> rep leaf 0x55dea0), not the 255 default',
    target: 'trs[slot] = v;',
    replacement: 'trs[slot] = 255;',
  },
  {
    id: 'sob3.trrep141-padding-zero',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.141.2 tr_rep.resize grows with the 255 transparency default (JT[141] 0x559e7c lea [esi+0xc10] -> rep leaf 0x55d9f0), not 0',
    target: 'while (trs.length < size) trs.push(255);',
    replacement: 'while (trs.length < size) trs.push(0);',
  },
  {
    id: 'sob3.sourceclip156-edge-shift',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.93.-1.*.156.0 source_clip_right_eve.set writes bounds[2] (JT[156] 0x55a634 lea [esi+0x750] -> leaf 0x55db90, edge = 156-154), not bounds[1]',
    target: 'const edge = command - 154;',
    replacement: 'const edge = command - 155;',
  },
  {
    id: 'sob3.framech115-resize-purge-gt',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.115.1 frame_action_ch.resize purges channels at/above the new size (JT[115] 0x55c371 -> channel leaf 0x560440), not only above it',
    target: 'if (ch >= size) {',
    replacement: 'if (ch > size) {',
  },
  {
    id: 'sob3.framech115-end-guard-gt',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.115.-1.*.2 frame_action_ch[slot].end never reaches the end leaf for slot >= allocated count (channel lookup 0x5619a0 returns NULL), not slot > count',
    target: 'if (channel < 0 || channel >= (object.frameActionChannelCount ?? 0)) return 0;',
    replacement: 'if (channel < 0 || channel > (object.frameActionChannelCount ?? 0)) return 0;',
  },
  {
    id: 'sob3.getfilename62-always-empty',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      "cmd:38.2.-1.*.93.-1.*.93.-1.*.62 get_file_name returns the name field (+0xd84 at 0x55ab73), not always empty",
    target: "if (command === 62) return object?.name ?? '';",
    replacement: "if (command === 62) return '';",
  },
  {
    id: 'sob3.setnumber133-value-plusone',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:37.2.-1.*.93.-1.*.93.-1.*.133 set_number stores the exact int32 value at +0x1f0 (JT[133] 0x55bd36), not value+1',
    target: 'spec.value = nextVal;',
    replacement: 'spec.value = nextVal + 1;',
  },
  {
    id: 'sob3.setclip160-bounds-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage-object-cmds-b3',
    description:
      'cmd:38.2.-1.*.93.-1.*.160 set_clip stores bounds in arg order (JT[160] 0x559c8e LTRB stores), not swapped args 3/4',
    target:
      'object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement:
      'object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(4) | 0, n(3) | 0];',
  },
  // --- excallobj (slice 10-excall-stage-object-props-all56) ---
  {
    id: 'excallobj.alloc-guard-systemcall',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'EXCALL allocation guard (native +0x868 byte at 0x54d089) must admit the system-call bypass; dropping it breaks syscom-time writes',
    target: 'if (!state.excallAllocated && !state.systemCallActive && !state.systemObjects) return;',
    replacement: 'if (!state.excallAllocated && !state.systemObjects) return;',
  },
  {
    id: 'excallobj.stagepath-idx0-front-to-back',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusStagePath [65,-1,0,1,...] routes to main front [38,...] (0x54d1ec receiver +0x8fc), not back',
    target: 'if (rest[0] === 1) return [38, ...rest.slice(1)];',
    replacement: 'if (rest[0] === 1) return [37, ...rest.slice(1)];',
  },
  {
    id: 'excallobj.stagepath-idx0-back-to-front',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusStagePath [65,-1,0,2,...] routes to main back [37,...] (0x54d19e), not front',
    target: 'if (rest[0] === 2) return [37, ...rest.slice(1)];',
    replacement: 'if (rest[0] === 2) return [38, ...rest.slice(1)];',
  },
  {
    id: 'excallobj.stagepath-idx0-sel1-to-back',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusStagePath [65,-1,0,0,-1,1,...] routes to main front [38,...], not back',
    target: 'if (rest[2] === 1) return [38, ...rest.slice(3)];',
    replacement: 'if (rest[2] === 1) return [37, ...rest.slice(3)];',
  },
  {
    id: 'excallobj.zeroalias-sel0-to-front',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusStagePath [65,0,-1,0,...] routes to excall back [65,2,...], not excall front',
    target: 'if (path[3] === 0) return [65, 2, ...path.slice(4)];',
    replacement: 'if (path[3] === 0) return [65, 1, ...path.slice(4)];',
  },
  {
    id: 'excallobj.zeroalias-sel1-to-back',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusStagePath [65,0,-1,1,...] routes to excall front [65,1,...], not excall back',
    target: 'if (path[3] === 1) return [65, 1, ...path.slice(4)];',
    replacement: 'if (path[3] === 1) return [65, 2, ...path.slice(4)];',
  },
  {
    id: 'excallobj.address-front-page-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusObjectAddress [65,1,2,...] resolves the front systemObjects page (receiver +0x8fc at 0x54d1ec), not the back page',
    target: 'if (path[1] === 1) page = state.systemObjects ??= new Map();',
    replacement: 'if (path[1] === 1) page = state.systemBackObjects ??= new Map();',
  },
  {
    id: 'excallobj.address-back-page-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusObjectAddress [65,2,2,...] resolves the back systemBackObjects page (0x54d19e), not the front page',
    target: 'else page = state.systemBackObjects ??= new Map();',
    replacement: 'else page = state.systemObjects ??= new Map();',
  },
  {
    id: 'excallobj.markdirty-front-member',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusMarkObjectsDirty sets the EXCALL system dirty flag only for member 1 (front); member 2 must not touch it',
    target: '  if (root === 65 && member === 1) {',
    replacement: '  if (root === 65 && member === 2) {',
  },
  {
    id: 'excallobj.clip-index-shift',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'clip fields 18..22 address clip[property-18] (18=+0x640 setne at 0x559bb0, 19..22 raw rect); shifting by one misplaces every field',
    target: 'const index = property - 18;',
    replacement: 'const index = property - 19;',
  },
  {
    id: 'excallobj.wipe-copy-to-wipe-erase',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'wipe_copy (56) stores +0x1b0 (setne at 0x5594a8), not wipe_erase +0x1b4',
    target: 'if (value !== undefined) object.wipeCopy = Boolean(value);',
    replacement: 'if (value !== undefined) object.wipeErase = Boolean(value);',
  },
  {
    id: 'excallobj.srcbound-index-shift',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'source-clip bounds 150..153 address bounds[property-150] (+0x6fc/+0x728/+0x754/+0x780); shifting by one misplaces every bound',
    target: 'const idx = property - 150;',
    replacement: 'const idx = property - 151;',
  },
  {
    id: 'excallobj.rep-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'x_rep (54) addresses the x offset list (+0x9dc) and y_rep (63) the y list (+0xa98); swapping axes cross-wires them',
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'y' : property === 63 ? 'x' : 'z';",
  },
  {
    id: 'excallobj.rotate-z-to-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'rotate_z (17) stores +0x618 (0x559aef); routing it to rotateX corrupts the x rotation',
    target: "const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';",
    replacement: "const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateX';",
  },
  {
    id: 'excallobj.scale-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'scale_x (12) writes scale[0] (+0x53c) preserving scale_y, scale_y (13) writes scale[1]; swapping axes cross-wires them',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [cur[0], next] : [next, cur[1]];',
  },
  {
    id: 'excallobj.f-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'object.f (111) bound leaf 0x560da0 rejects idx >= size; admitting idx == size expands the flag list',
    target:
      '    if (idx < 0 || idx >= flags.length) return 0;\n    if (value !== undefined) flags[idx] = Number(value) | 0;',
    replacement:
      '    if (idx < 0 || idx > flags.length) return 0;\n    if (value !== undefined) flags[idx] = Number(value) | 0;',
  },
  {
    id: 'excallobj.modal-front-gate-invert',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'siglusModalFrontObjects exposes the modal front page only while unallocated and frame-action depth differs from system-call depth',
    target:
      'if (!state.excallAllocated && state.mainFrameActionDepth !== state.systemCallDepth)',
    replacement:
      'if (!state.excallAllocated && state.mainFrameActionDepth === state.systemCallDepth)',
  },
  {
    id: 'excallobj.centerrep-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall-object',
    description:
      'center_rep_x (9, +0x4b8) writes centerRep[0] preserving y, center_rep_y (10) writes [1]; swapping axes cross-wires them',
    target: 'object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.centerRep = property === 9 ? [cur[0], next] : [next, cur[1]];',
  },
  {
    id: 'excallobj.alloc-command-stays-freed',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall-object',
    description:
      'excall alloc command ([65,4]) sets the allocated flag and fresh pages; leaving it freed keeps every excall property guarded',
    target: '      state.excallAllocated = true;\n      state.systemObjects = new Map();',
    replacement: '      state.excallAllocated = false;\n      state.systemObjects = new Map();',
  },
  {
    id: 'excallobj.free-command-stays-allocated',
    file: 'src/engines/siglus/player.ts',
    area: 'excall-object',
    description:
      'releaseSystemObjects (native free path via 0x5cb710) clears the allocated flag with the pages; leaving it set reopens guarded writes',
    target: '      this.excallAllocated = false;\n      this.systemObjects = undefined;',
    replacement: '      this.excallAllocated = true;\n      this.systemObjects = undefined;',
  },
  // --- excall-object-cmds-b1 (slice 11-excall-stage-object-cmds-batch1-top77) ---
  {
    id: 'exb1.thumb116-visible-needs-frame',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.116 create_save_thumb stores visible from arg1 via setne (0x55b357) whether or not a thumbnail loaded; requiring a frame hides thumbnail-less slots',
    target:
      '      frames,\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern: 0,\n    });\n    return 0;\n  }\n  if (command === 170) {',
    replacement:
      '      frames,\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: frames.length > 0 && args.length >= 2 && Boolean(n(1)),\n      pattern: 0,\n    });\n    return 0;\n  }\n  if (command === 170) {',
  },
  {
    id: 'exb1.setbutton42-excall-flag-invert',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.2.2.-1.*.93.-1.*.42 set_button on EXCALL pages offsets the group by 100000 (path[0]===65 after routing); inverting the flag cross-wires excall and main button groups',
    target: 'siglusSetObjectButton(object, args, named, path[0] === 65);',
    replacement: 'siglusSetObjectButton(object, args, named, path[0] !== 65);',
  },
  {
    id: 'exb1.resize93-purge-off-by-one',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.93.4 child-list resize destroys removed elements at key >= length (native vector resize); admitting key == length keeps a dropped child alive',
    target: '    for (const key of page.keys())\n      if (key >= length) {',
    replacement: '    for (const key of page.keys())\n      if (key > length) {',
  },
  {
    id: 'exb1.size25-two-arg-keeps-frame',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.25 size_y overload >=2 pushes int 0 (xor eax at 0x55a9e3), it does not query the pattern frame',
    target: 'if (args.length >= 2) return 0;',
    replacement: 'if (args.length >= 3) return 0;',
  },
  {
    id: 'exb1.create38-pattern-zero',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.38 create loads the arg4 pattern frame (handler 0x55abed); forcing pattern 0 loads the wrong cel',
    target: 'const pattern = n(4) | 0;',
    replacement: 'const pattern = 0;',
  },
  {
    id: 'exb1.init35-keeps-frame-actions',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.35 init runs 0x5f5010(1) which clears frame-action storage with the slot; skipping the clear leaks actions for the dead object',
    target:
      '    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }\n  if (command === 36) {',
    replacement: '    page.delete(id!);\n    return 0;\n  }\n  if (command === 36) {',
  },
  {
    id: 'exb1.setpos48-z-always-zero',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.2.2.-1.*.93.-1.*.48 set_pos 2-arg form preserves z (native stores z only in the 3-arg overload at 0x559782); zeroing z on every write corrupts depth',
    target: 'const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: 'const nextZ = args.length >= 3 ? n(2) | 0 : 0;',
  },
  {
    id: 'exb1.tr72-from-default-255',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.72.0 tr_eve.set defaults from to the current transparency (leaf 0x55db90 base value); defaulting to 255 fades from the wrong start',
    target: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);",
    replacement: "      } = parseIntEventSetArgs(args, named, () => 255);",
  },
  {
    id: 'exb1.xeve51-excall-branch-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.51.0 x_eve.set on EXCALL pages ([65,...]) writes horizontalMotion with stage-clock anchoring; routing it to the main-stage branch loses the excall mirror',
    target: "if (path[0] === 65 && command === 51 && args.length >= 2) {",
    replacement: "if (path[0] === 38 && command === 51 && args.length >= 2) {",
  },
  {
    id: 'exb1.yrep63-resize-axis-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.63.2 y_rep.resize addresses the y offset list (+0xa98 via 0x55d9f0); addressing x truncates the wrong list',
    target:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';",
    replacement:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'x' : 'z';",
  },
  {
    id: 'exb1.repeve112-wait-backclock-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.4 x_rep_eve slot wait on unanchored back-stage events measures the frozen stage clock (full duration+delay, native wait leaf 0x67dd50); using wall-clock remaining skips the delay',
    target:
      '      const effectiveRemaining =\n        !event.anchored && isBackStagePathOf(state, path)\n          ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)\n          : remaining;',
    replacement: '      const effectiveRemaining = remaining;',
  },
  {
    id: 'exb1.button96-select-to-normal',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.0.-1.*.2.-1.*.93.-1.*.96 set_button_state select stores state 3 at +0x34c (0x55c4fb); storing normal loses the selected highlight',
    target:
      "  } else if (command === 96) {\n    object.disabled = false;\n    object.buttonState = 'select';",
    replacement:
      "  } else if (command === 96) {\n    object.disabled = false;\n    object.buttonState = 'normal';",
  },
  {
    id: 'exb1.stringparam104-color-default-swap',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.104 set_string_param 4-arg form defaults color to MWND.MOJI_COLOR; defaulting to the shadow color recolors the text',
    target: 'object.text.color = longForm ? n(4) | 0 : defaults.mojiColor;',
    replacement: 'object.text.color = longForm ? n(4) | 0 : defaults.shadowColor;',
  },
  {
    id: 'exb1.setnumber133-change-invert',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.133 set_number rebuilds the digit graphic only when the value changes (0x55bd36); inverting the gate rebuilds same-value writes and skips real changes',
    target: 'if (spec.value !== nextVal) {',
    replacement: 'if (spec.value === nextVal) {',
  },
  {
    id: 'exb1.frameaction52-path-short',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.52.1 frame_action.start registers under the object frame-action path (...52 at 0x55c352 -> leaf 0x560590); shortening the path registers the wrong owner',
    target: 'const faPath = path.slice(0, index + 3);',
    replacement: 'const faPath = path.slice(0, index + 2);',
  },
  {
    id: 'exb1.alleve91-clear-loop-events',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.91.1 all_eve.wait clears only mode-0 one-shot events (handler 0x55a85f op1); clearing loops instead kills repeating animations',
    target: 'if (ev.mode === 0) object.intEvents!.delete(k);',
    replacement: 'if (ev.mode !== 0) object.intEvents!.delete(k);',
  },
  {
    id: 'exb1.ganstart-noarg-loop-clear',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.16777217 start_gan no-arg overload presets loop=1 at 0x55c996; clearing it stops a gan that should loop',
    target: 'if (args.length === 0) object.gan.loop = true;',
    replacement: 'if (args.length === 0) object.gan.loop = false;',
  },
  {
    id: 'exb1.centerrep159-z-from-y',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 set_center_rep 3-arg form stores arg2 as centerRepZ (0x559927); taking arg1 corrupts the depth',
    target: 'if (args.length >= 3) object.centerRepZ = n(2) | 0;',
    replacement: 'if (args.length >= 3) object.centerRepZ = n(1) | 0;',
  },
  {
    id: 'exb1.f111-getsize-plusone',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.1.2.-1.*.111.9 f.get_size returns the flag vector length (intlist dispatcher 0x55d3d0 op 9); adding one overstates the list size',
    target: 'return (object.flags ?? []).length;',
    replacement: 'return (object.flags ?? []).length + 1;',
  },
  {
    id: 'exb1.createrect40-red-nowrap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.40 create_rect reads color args as bytes (mov byte at 0x55ace8), so r wraps modulo 256; keeping the raw int overflows the channel',
    target: 'const r = n(4) & 0xff;',
    replacement: 'const r = n(4) | 0;',
  },
  {
    id: 'exb1.loadgan-name-file',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b1',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.16777216 load_gan loads arg0 as the gan file (0x55c914 -> 0x6922a0); substituting the object name loads the wrong animation',
    target: "object.gan = {file: String(args[0] ?? '')};",
    replacement: 'object.gan = {file: object.name};',
  },
  // --- excall-object-cmds-b2 (slice 12-excall-stage-object-cmds-batch2-remaining) ---
  {
    id: 'exb2.free36-type-not-zeroed',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.36 free zeroes the type field +0x1ac (0x5f5120 in leaf 0x5f5100); leaving type 2 keeps the freed slot a live PCT object',
    target: "  object.type = 0;\n  object.name = '';",
    replacement: "  object.type = 2;\n  object.name = '';",
  },
  {
    id: 'exb2.free36-emote-kept',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.36 free zeroes the emote block with the resource leaf 0x5f5100(1); keeping it leaves stale emote slots on the freed object',
    target: '  object.emote = undefined;',
    replacement: '  object.emote = object.emote;',
  },
  {
    id: 'exb2.setscale49-z-from-y',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.49 set_scale 3-arg form stores arg2 as scaleZ (JT[49] 0x559a25); taking arg1 corrupts the depth',
    target: 'if (args.length >= 3) object.scaleZ = n(2) | 0;',
    replacement: 'if (args.length >= 3) object.scaleZ = n(1) | 0;',
  },
  {
    id: 'exb2.cut169-type5-drop',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.2.2.-1.*.93.-1.*.169 get_cut_count returns the cut count for type-5 number objects too (cmp 5 at 0x55a95a in JT[169] 0x55a94f); dropping type 5 reads 0',
    target: 'object?.type === 2 || object?.type === 5',
    replacement: 'object?.type === 2',
  },
  {
    id: 'exb2.patno90-setter-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.90.0 patno_eve.set stores the target into the pattern field (+0x370 leaf 0x55db90); zeroing it snaps the sprite to pattern 0',
    target: 'else if (command === 90) object.pattern = v;',
    replacement: 'else if (command === 90) object.pattern = 0;',
  },
  {
    id: 'exb2.framech115-count-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.115.2 frame_action_ch count on an unresized object reports 0 allocated channels (leaf 0x560440 count query); defaulting to -1 corrupts the query',
    target: 'return object.frameActionChannelCount ?? 0;',
    replacement: 'return object.frameActionChannelCount ?? -1;',
  },
  {
    id: 'exb2.createmovie120-visible-invert',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.120 create_movie stores disp from arg1 via setne in the shared tail (JT[120] 0x55b3ec); inverting it hides a shown movie',
    target: 'visible: positional >= 2 ? Boolean(n(1)) : false,',
    replacement: 'visible: positional >= 2 ? !Boolean(n(1)) : false,',
  },
  {
    id: 'exb2.movieresume126-pause',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.126 movie resume clears the pause byte +0x26b (0x55c26c); pausing instead keeps the movie frozen',
    target: 'object.movie?.play();',
    replacement: 'object.movie?.pause();',
  },
  {
    id: 'exb2.sourceclip157-edge-shift',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.157.0 source_clip_bottom_eve.set writes bounds[3] (JT[157] 0x55a659 lea [esi+0x77c] -> leaf 0x55db90, edge = 157-154); shifting the edge writes the wrong bound',
    target: 'const edge = command - 154;',
    replacement: 'const edge = command - 156;',
  },
  {
    id: 'exb2.setcenter158-z-from-y',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.158 set_center 3-arg form stores arg2 as centerZ (JT[158] 0x559829); taking arg1 corrupts the depth',
    target: 'if (args.length >= 3) object.centerZ = n(2) | 0;',
    replacement: 'if (args.length >= 3) object.centerZ = n(1) | 0;',
  },
  {
    id: 'exb2.xrep54-resize-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.54.2 x_rep.resize addresses the x offset list (+0x9dc via 0x55d9f0); addressing y truncates the wrong list',
    target:
      "    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;",
    replacement:
      "    const axis = command === 54 ? 'y' : command === 63 ? 'y' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;",
  },
  {
    id: 'exb2.capture170-stem-width',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.93.-1.*.170 create_capture formats the stem with %010d (leaf 0x637d10 via JT[170] 0x55b36b); width 4 probes the wrong capture file',
    target: 'const stem = formatNumberedStem(n(0), 10);',
    replacement: 'const stem = formatNumberedStem(n(0), 4);',
  },
  {
    id: 'exb2.thumb116-slot-plus',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.116 create_save_thumb loads the thumbnail for slot arg0 (JT[116] 0x55b259 -> 0x5fa910); loading arg0+1 reads the wrong save',
    target: 'const save = saveSlotOf(state, n(0));',
    replacement: 'const save = saveSlotOf(state, n(0) + 1);',
  },
  {
    id: 'exb2.button95-normal-to-select',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.95 set_button_state normal stores state 0 at +0x34c (0x55c4ec); storing select leaves the button highlighted',
    target: "  } else {\n    object.disabled = false;\n    object.buttonState = 'normal';",
    replacement: "  } else {\n    object.disabled = false;\n    object.buttonState = 'select';",
  },
  {
    id: 'exb2.alleve91-render-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.91.1 all_eve.wait renders first (JT[91] 0x55a85f op1); dropping the render shows a stale frame before the wait',
    target: 'if (op === 1) await state.renderObjects();',
    replacement: 'if (false) await state.renderObjects();',
  },
  {
    id: 'exb2.getfilename62-missing-parent',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.62 get_file_name on a missing parent returns the empty string (child-access guard in dispatcher 0x5593a0); answering 0 breaks the string result',
    target: "return path.at(-1) === 62 ? '' : 0;",
    replacement: "return path.at(-1) === 63 ? '' : 0;",
  },
  {
    id: 'exb2.changfile53-arg0-undefined',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      "cmd:65.-1.*.1.2.-1.*.93.-1.*.53 change_file with no arg slot defaults the name to the empty string slot (JT[53] 0x55baa5 name assign +0xd84); String(undefined) names the file 'undefined'",
    target: "    const name = String(args[0] ?? '');\n    object.name = name;",
    replacement: '    const name = String(args[0]);\n    object.name = name;',
  },
  {
    id: 'exb2.tr72-waitkey-skip-drop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.1.2.-1.*.93.-1.*.72.10 tr_eve.wait_key reports 1 when key-skipped (JT[72] 0x55a67e op10 -> wait leaf 0x67dd50); always returning 0 hides the skip',
    target: 'return event === 10 ? Number(Boolean(skipped)) : 0;',
    replacement: 'return 0;',
  },
  {
    id: 'exb2.size24-typegate-drop',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.1.2.-1.*.24 size_x on rect (type 1) and billboard (type 7) objects reads 0: the width leaf 0x5ff3a0 falls through to xor eax at 0x5ff596 for those types; dropping the gate returns the TS frame width',
    target: '    if (object.type === 1 || object.type === 7) return 0;',
    replacement: '    if (false) return 0;',
  },
  {
    id: 'exb2.ganstart-real-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'excall-object-cmds-b2',
    description:
      'cmd:65.-1.*.2.2.-1.*.93.-1.*.16777217 start_gan 3-arg overload stores slot2 as the real-time byte (+0x33 in leaf 0x6923b0); dropping it loses the real-clock selection',
    target: 'real: args.length >= 3 ? (argNumber(args, 2) | 0) !== 0 : false,',
    replacement: 'real: false,',
  },
  {
    id: 'gep2.emoji-cnt-preset-16',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:EMOJI.CNT absent retains preset 16 (0x696556), not fallback 0",
    target: "const parsedCount = parseNativeInt(config.get('EMOJI.CNT'), 16) | 0;",
    replacement: "const parsedCount = parseNativeInt(config.get('EMOJI.CNT'), 0) | 0;",
  },
  {
    id: 'gep2.emoji-entry-size-gate',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:EMOJI.NNN entry without numeric size is dropped (sscanf gate 0x69d98b), not kept with size 0",
    target: "const size = parseNativeInt(afterQuote.slice(1), NaN);",
    replacement: "const size = parseNativeInt(afterQuote.slice(1), 0);",
  },
  {
    id: 'gep2.msgbk-mozi-preset',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MSGBK.MOJI_COLOR inherits MWND.MOJI_COLOR (preset 1 when absent), not hardcoded 3",
    target: "const textColor = resolveColor(num('MSGBK.MOJI_COLOR', mwndMojiColor)) ?? 'white';",
    replacement: "const textColor = resolveColor(num('MSGBK.MOJI_COLOR', 3)) ?? 'white';",
  },
  {
    id: 'gep2.msgbk-fuchi-preset',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MSGBK.MOJI_FUCHI_COLOR inherits MWND.FUCHI_COLOR (preset 0 when absent), not hardcoded 1",
    target: "const fuchiColor = resolveColor(num('MSGBK.MOJI_FUCHI_COLOR', mwndFuchiColor)) ?? 'black';",
    replacement: "const fuchiColor = resolveColor(num('MSGBK.MOJI_FUCHI_COLOR', 1)) ?? 'black';",
  },
  {
    id: 'gep2.msgbk-filter-alpha-preset',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MSGBK.FILTER_COLOR preset alpha is 0 (zero-init dword), not 255",
    target: "const filterColor = numbers('MSGBK.FILTER_COLOR', [0, 0, 0, 0]).map((v) => v & 0xff);",
    replacement: "const filterColor = numbers('MSGBK.FILTER_COLOR', [0, 0, 0, 255]).map((v) => v & 0xff);",
  },
  {
    id: 'gep2.msgbk-filter-byte-trunc',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MSGBK.FILTER_COLOR components byte-truncate (pack 0x55d360), not raw 300",
    target: ".map((v) => v & 0xff);",
    replacement: ";",
  },
  {
    id: 'gep2.bgmfade2-volume-clamp',
    file: 'src/engines/siglus/audio.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:BGMFADE2.VOLUME is raw %d (store 0x6a101b), not clamped to 255",
    target: "this.bgmFadeVolume = parseNativeInt(config.get('BGMFADE2.VOLUME'), 0);",
    replacement: "this.bgmFadeVolume = Math.min(255, parseNativeInt(config.get('BGMFADE2.VOLUME'), 0));",
  },
  {
    id: 'gep2.bgmfade2-out-start-key',
    file: 'src/engines/siglus/audio.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:BGMFADE2.OUT_START_TIME drives the out delay, not OUT_TIME_LEN",
    target: "this.bgmFadeOutStart = readMs('BGMFADE2.OUT_START_TIME', 0);",
    replacement: "this.bgmFadeOutStart = readMs('BGMFADE2.OUT_TIME_LEN', 0);",
  },
  {
    id: 'gep2.flick-ascii-ws',
    file: 'src/engines/siglus/flick.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:FLICK_SCENE.NNN.ANGLE %d leaf skips ASCII ws only (0x6be110); \\s admits NBSP",
    target: "const match = /^[ \\t\\n\\v\\f\\r]*([+-]?)(\\d+)/.exec(raw);",
    replacement: "const match = /^\\s*([+-]?)(\\d+)/.exec(raw);",
  },
  {
    id: 'gep2.flick-cnt-validate',
    file: 'src/engines/siglus/flick.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:FLICK_SCENE.CNT>256 retains preset 0 (validator 0x69a547), not scanned raw",
    target: "const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 0;",
    replacement: "const count = parsedCount;",
  },
  {
    id: 'gep2.joypad-cnt-validate',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:JOYPAD.SHORTCUT.CNT>256 retains preset 0 (validator 0x69a916), not clamped scan",
    target: "const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 0;",
    replacement: "const count = parsedCount;",
  },
  {
    id: 'gep2.joypad-empty-scene',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:JOYPAD.SHORTCUT.NNN.SCENE empty string never fires (cmp [],0 at 0x632e6e)",
    target:
      "      sceneRaw !== '' &&\n      sceneRaw !== '\"\"' &&\n      state.joypad?.state(button, condition === 0 ? 1 : 5)",
    replacement: "      state.joypad?.state(button, condition === 0 ? 1 : 5)",
  },
  {
    id: 'gep2.mouse-cnt-preset',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MOUSE_CURSOR.CNT absent retains preset 16 (0x694fe6), not 0",
    target: "const count = cntRaw >= 0 && cntRaw <= 256 ? cntRaw : 16;",
    replacement: "const count = cntRaw >= 0 && cntRaw <= 256 ? cntRaw : 0;",
  },
  {
    id: 'gep2.mouse-speed-preset',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MOUSE_CURSOR.NNN.SPEED preset is 100 per entry (0x694ff0), not 0",
    target: "for (const idx of entries.keys()) if (!speeds.has(idx)) speeds.set(idx, 100);",
    replacement: "for (const idx of entries.keys()) if (!speeds.has(idx)) speeds.set(idx, 0);",
  },
  {
    id: 'gep2.font-neg-index',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:FONT_FILE.NNN.NAME wrapped-negative index rejected (js in validator 0x6a2fc0 at 0x69da74)",
    target: "fontIndex < 0 || fontIndex >= fontFileCount",
    replacement: "fontIndex >= fontFileCount",
  },
  {
    id: 'gep2.font-cnt-invalid',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:FONT_FILE.CNT>256 retains preset 0 (validator 0x69da0f), not raw bound",
    target: "return parsed >= 0 && parsed <= 256 ? parsed : 0;",
    replacement: "return parsed;",
  },
  {
    id: 'gep2.cutno-digit-prefix',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:WAKU.NNN.BTN.NNN.CUT_NO is %d digit-prefix; Number gives NaN for '2abc'",
    target: "const baseCut = parseNativeInt(state.config.get(prefix + 'CUT_NO'), 0);",
    replacement: "const baseCut = Number(state.config.get(prefix + 'CUT_NO') ?? 0);",
  },
  {
    id: 'gep2.interval-clamp',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MESSAGE_BACK_SAVE.INTERVAL clamps to min 1 (cmovl 0x65a95c), not raw 0",
    target: "return value < 1 ? 1 : value;",
    replacement: "return value;",
  },
  {
    id: 'gep2.interval-gate',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MESSAGE_BACK_SAVE.INTERVAL capture only at counter % interval == 0 (idiv 0x65a968), not inverted",
    target: "return counter % siglusMessageBackSaveInterval(config) === 0;",
    replacement: "return counter % siglusMessageBackSaveInterval(config) !== 0;",
  },
  {
    id: 'gep2.slider-se-preset',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MSGBK_ITEM.SLIDER.SE preset is 0 (0x697b13), not silent -1",
    target: "const sliderSe = parseNativeInt(config.get('MSGBK_ITEM.SLIDER.SE'), 0);",
    replacement: "const sliderSe = parseNativeInt(config.get('MSGBK_ITEM.SLIDER.SE'), -1);",
  },
  {
    id: 'gep2.waku-filter-trunc',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:WAKU.NNN.FILTER_COLOR components byte-truncate (pack 0x6a146a), not raw 300",
    target:
      "filterColor: parseNumbers(config, prefix + 'FILTER_COLOR', [0, 0, 255, 128]).map(\n      (v) => v & 0xff,\n    ),",
    replacement: "filterColor: parseNumbers(config, prefix + 'FILTER_COLOR', [0, 0, 255, 128]),",
  },
  {
    id: 'gep2.selbtn-linewidth-clamp',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:SELBTN.NNN.LINE_WIDTH is stored raw %d (0x69eeab), not clamped at 0",
    target: "const lineWidth = intOpt('LINE_WIDTH', 100);",
    replacement: "const lineWidth = Math.max(0, intOpt('LINE_WIDTH', 100));",
  },
  {
    id: 'gep2.overflow-margin-gate',
    file: 'src/engines/siglus/display-mwnd.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:MWND.NNN.OVERFLOW_CHECK_SIZE gate is skipped at margin <= 0 (caller check), not only negative",
    target: "if (margin <= 0) return true;",
    replacement: "if (margin < 0) return true;",
  },
  {
    id: 'gep2.chrcolor-key',
    file: 'src/engines/siglus/player.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:CONFIG.MESSAGE_CHRCOLOR.ONOFF dot-form key (loader 0x69b2b1), not underscore form",
    target: "const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');",
    replacement: "const configKey = 'CONFIG.' + option;",
  },
  {
    id: 'gep2.waku-btn-pos-prefix',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:WAKU.NNN.BTN.NNN.POS components are %d digit-prefix (0x6a1705); Number gives NaN for '1abc'",
    target:
      "      .map((part) => parseNativeInt(part, Number.NaN));",
    replacement: "      .map((part) => Number(part));",
  },
  {
    id: 'gep2.btn-file-unquoted',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'gameexe-remaining-143',
    description: "gameexe:WAKU.NNN.BTN.NNN.FILE unquoted %s value accepted (0x6a1660), not quote-only split",
    target: "const file = fileRaw?.split('\"')[1] ?? fileRaw?.trim();",
    replacement: "const file = fileRaw?.split('\"')[1];",
  },
  {
    id: 'saveeq.bgm-level-swap',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Capture the voice channel level as the BGM level (audio checkpoints are per-channel descriptors)',
    target: "bgmLevel: state.audio.channelLevel('bgm'),",
    replacement: "bgmLevel: state.audio.channelLevel('voice'),",
  },
  {
    id: 'saveeq.koe-char-gate',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Persist an orphan KOE character even when no voice number is active (lastKoeChar gated on lastKoeNo)',
    target: 'lastKoeChar: state.lastKoeNo >= 0 ? state.lastKoeChar : undefined,',
    replacement: 'lastKoeChar: state.lastKoeChar >= 0 ? state.lastKoeChar : undefined,',
  },
  {
    id: 'saveeq.excall-flags-capture-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop EXCALL flags from the save blob (native story slot persists excall.f values)',
    target: 'excallFlags: state.excallFlags.size ? [...state.excallFlags] : undefined,',
    replacement: 'excallFlags: undefined,',
  },
  {
    id: 'saveeq.pcm-event-mode-force',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Force every saved PCM event sequence to oneshot mode regardless of its configured mode',
    target: 'mode: ev.config.mode,',
    replacement: "mode: 'oneshot',",
  },
  {
    id: 'saveeq.namae-values-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop namae (name-string) values from the save blob',
    target: 'namaeValues: state.namaeValues.size ? [...state.namaeValues] : undefined,',
    replacement: 'namaeValues: undefined,',
  },
  {
    id: 'saveeq.object-masks-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop object masks from the save blob (display.saveObjectMasks captured verbatim)',
    target: 'return masks.length ? masks : undefined;',
    replacement: 'return undefined;',
  },
  {
    id: 'saveeq.stage-effect-props-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop stage-effect property values at capture, keeping only the slot keys',
    target: '[k, [...v.props]]',
    replacement: '[k, []]',
  },
  {
    id: 'saveeq.world-event-elapsed-zero',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Zero world intEvent elapsed clocks at capture (native block copy at 0x5f67e0 preserves clocks)',
    target: 'const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);',
    replacement: 'const elapsed = 0;',
  },
  {
    id: 'saveeq.buttonstate-restore-drop',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop buttonState on DrawObject deserialize (loader 0x5f8900 restores blocks verbatim)',
    target: 'buttonState: saved.buttonState,',
    replacement: 'buttonState: undefined,',
  },
  {
    id: 'saveeq.weather-restore-drop',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop weather mode/params on DrawObject deserialize instead of restoring the saved block',
    target:
      '    weather: saved.weather\n      ? {\n          mode: saved.weather.mode,\n          params: {...saved.weather.params},\n          // Rebase the emitter clock so the restored particles resume\n          // at the saved phase; legacy blobs without elapsed restart.\n          started: now - Math.max(0, saved.weather.elapsed ?? 0),\n        }\n      : undefined,',
    replacement: '    weather: undefined,',
  },
  {
    id: 'saveeq.modal-frame-action-leak',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Leak modal-front frame actions into the saved story slot (only 65.* EXCALL actions stay excluded)',
    target: 'if (modalFront || path[0] === 65) continue;',
    replacement: 'if (path[0] === 65) continue;',
  },
  {
    id: 'saveeq.excall-flags-restore-zero',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Restore every EXCALL flag as zero instead of its saved value',
    target: 'for (const [slot, val] of save.excallFlags ?? []) state.excallFlags.set(slot, val);',
    replacement: 'for (const [slot, val] of save.excallFlags ?? []) state.excallFlags.set(slot, 0);',
  },
  {
    id: 'saveeq.mask-event-endat',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Give perpetual restored mask intEvents a finite endAt; native 0x5d3d40 expires only mode 0',
    target:
      '      endAt: savedEv.mode === 0 ? started + savedEv.duration + savedEv.delay : Infinity,\n    };\n    state.maskEvents.set(key, ev);',
    replacement: '      endAt: started + savedEv.duration + savedEv.delay,\n    };\n    state.maskEvents.set(key, ev);',
  },
  {
    id: 'saveeq.vm-locals-drop',
    file: 'src/engines/siglus/vm.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop frame locals (83.* lists, 127.* user props) from VM checkpoints',
    target: 'locals: [...frame.locals],',
    replacement: 'locals: [],',
  },
   {
    id: 'anemoi-save.capture-scriptflag10-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop scriptFlag10 (+0x49a, copied at 0x5a96b4) from the save blob',
    target: 'scriptFlag10: state.scriptFlag10 || undefined,',
    replacement: 'scriptFlag10: undefined,',
  },
  {
    id: 'anemoi-save.capture-scriptautomode-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop scriptAutoMode (+0x355, copied at 0x5a9564) from the save blob',
    target: 'scriptAutoMode: state.scriptAutoMode || undefined,',
    replacement: 'scriptAutoMode: undefined,',
  },
  {
    id: 'anemoi-save.capture-msgasyncmode-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop msgAsyncMode (+0x375, copied at 0x5a9591) from the save blob',
    target: 'msgAsyncMode: state.msgAsyncMode || undefined,',
    replacement: 'msgAsyncMode: undefined,',
  },
  {
    id: 'anemoi-save.capture-skiptriggerarmed-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop skipTriggerArmed (+0x378, copied at 0x5a95af) from the save blob',
    target: 'skipTriggerArmed: state.skipTriggerArmed || undefined,',
    replacement: 'skipTriggerArmed: undefined,',
  },
  {
    id: 'anemoi-save.capture-mwndforce-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop scriptMwndOpenAnimeForce (+0x37d, copied at 0x5a95fa) from the save blob',
    target: 'scriptMwndOpenAnimeForce: state.scriptMwndOpenAnimeForce || undefined,',
    replacement: 'scriptMwndOpenAnimeForce: undefined,',
  },
  {
    id: 'anemoi-save.capture-mousemove-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop mouseMoveByKeyDisabled (+0x38d, copied at 0x5a9663) from the save blob',
    target: 'mouseMoveByKeyDisabled: state.mouseMoveByKeyDisabled || undefined,',
    replacement: 'mouseMoveByKeyDisabled: undefined,',
  },
  {
    id: 'anemoi-save.capture-messagehidden-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop messageHidden (+0x37f, copied at 0x5a9618) from the save blob',
    target: 'messageHidden: state.messageHidden || undefined,',
    replacement: 'messageHidden: undefined,',
  },
  {
    id: 'anemoi-save.restore-scriptflag10-zero',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Restore scriptFlag10 as false instead of its saved value',
    target: 'state.scriptFlag10 = save.controls?.scriptFlag10 ?? false;',
    replacement: 'state.scriptFlag10 = false;',
  },
  {
    id: 'anemoi-save.restore-msgasyncmode-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset msgAsyncMode on load instead of restoring the saved +0x375 byte',
    target: 'state.msgAsyncMode = save.controls?.msgAsyncMode ?? false;',
    replacement: 'state.msgAsyncMode = false;',
  },
  {
    id: 'anemoi-save.restore-messagehidden-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset messageHidden on load instead of restoring the saved +0x37f byte',
    target: 'state.messageHidden = save.controls?.messageHidden ?? false;',
    replacement: 'state.messageHidden = false;',
  },
  {
    id: 'anemoi-save.restore-automode-waits-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset scriptAutoMode and both auto waits on load (waits +0x358/+0x35c are outside the native copy block and stay live)',
    target: 'state.scriptAutoMode = save.controls?.scriptAutoMode ?? false;',
    replacement:
      'state.scriptAutoMode = false;\n  state.scriptAutoModeMojiWait = -1;\n  state.scriptAutoModeMinWait = -1;',
  },
  {
    id: 'anemoi-save.restore-once-keywait-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset msgAsyncModeOnce (+0x376) and keyWaitDisabled (+0x499) on load instead of leaving the live bytes untouched',
    target: 'state.scriptMwndOpenAnimeForce = save.controls?.scriptMwndOpenAnimeForce ?? false;',
    replacement:
      'state.scriptMwndOpenAnimeForce = save.controls?.scriptMwndOpenAnimeForce ?? false;\n  state.msgAsyncModeOnce = false;\n  state.keyWaitDisabled = false;',
  },
  {
    id: 'anemoi-save.restore-groupprops-keep',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Keep live groupProps across a load instead of clearing them (group init zeroes +0x124/+0x128/+0x12c)',
    target: 'state.groupProps?.clear();',
    replacement: "state.groupProps?.delete('__never__');",
  },
  {
    id: 'anemoi-save.restore-displayed-force',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Force the message displayed on load even when the saved +0x37f byte hides it',
    target: 'state.display.setMessageDisplayed(!state.messageHidden && !state.userMessageHidden);',
    replacement: 'state.display.setMessageDisplayed(true);',
  },
  {
    id: 'hoshiori-save.capture-377-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop the MWND async byte (+0x377/+0x347, copied at 0x59c945/0x625db5) from the save blob',
    target: 'msgAsyncMode377: state.msgAsyncMode377 || undefined,',
    replacement: 'msgAsyncMode377: undefined,',
  },
  {
    id: 'hoshiori-save.restore-377-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset the MWND async byte on load instead of restoring the saved value',
    target: 'state.msgAsyncMode377 = save.controls?.msgAsyncMode377 ?? false;',
    replacement: 'state.msgAsyncMode377 = false;',
  },
  {
    id: 'hoshiori-save.mwnd31-noop',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'player/save-equivalence-harness',
    description:
      'MWND member 31 no longer sets the async byte (0x554a19/0x5507f5/0x640afe)',
    target: 'state.msgAsyncMode377 = true;',
    replacement: "state.msgAsyncMode377 = state.msgAsyncMode377 ?? false;",
  },
  {
    id: 'hoshiori-save.clear-377-keep',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Message clear keeps the MWND async byte instead of zeroing it (0x55427d/0x651088/0x57e708)',
    target: 'if (state.msgAsyncMode377) state.msgAsyncMode377 = false;',
    replacement: 'if (state.msgAsyncMode377) state.msgAsyncMode377 = state.msgAsyncMode377;',
  },
  {
    id: 'hoshiori-save.print-gate-377-drop',
    file: 'src/engines/siglus/player.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reveal gate ignores the MWND async byte (+0x377 cmp at 0x65a7a7) and blocks',
    target: 'if (this.msgAsyncMode || this.msgAsyncMode377) {',
    replacement: 'if (this.msgAsyncMode) {',
  },
  {
    id: 'hoshiori-save.restore-flag96-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap byte scriptFlag96 (+0x495/+0x48f) on load instead of leaving the live byte untouched',
    target:
      'if (save.controls?.scriptFlag96 !== undefined) state.scriptFlag96 = save.controls.scriptFlag96;',
    replacement: 'state.scriptFlag96 = save.controls?.scriptFlag96 ?? false;',
  },
  {
    id: 'hoshiori-save.restore-flag68-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap byte scriptFlag68 (+0x49d) on load instead of leaving the live byte untouched',
    target:
      'if (save.controls?.scriptFlag68 !== undefined) state.scriptFlag68 = save.controls.scriptFlag68;',
    replacement: 'state.scriptFlag68 = save.controls?.scriptFlag68 ?? false;',
  },
  {
    id: 'hoshiori-save.restore-flag69-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap byte scriptFlag69 (+0x49e) on load instead of leaving the live byte untouched',
    target:
      'if (save.controls?.scriptFlag69 !== undefined) state.scriptFlag69 = save.controls.scriptFlag69;',
    replacement: 'state.scriptFlag69 = save.controls?.scriptFlag69 ?? false;',
  },
  {
    id: 'hoshiori-save.restore-flag70-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap byte scriptFlag70 (+0x49f) on load instead of leaving the live byte untouched',
    target:
      'if (save.controls?.scriptFlag70 !== undefined) state.scriptFlag70 = save.controls.scriptFlag70;',
    replacement: 'state.scriptFlag70 = save.controls?.scriptFlag70 ?? false;',
  },
  {
    id: 'hoshiori-save.restore-hideonoff-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap dword scriptMouseCursorHideOnoff (+0x364) on load instead of leaving it live',
    target:
      'if (save.controls?.scriptMouseCursorHideOnoff !== undefined)\n    state.scriptMouseCursorHideOnoff = save.controls.scriptMouseCursorHideOnoff;',
    replacement:
      'state.scriptMouseCursorHideOnoff = save.controls?.scriptMouseCursorHideOnoff ?? -1;',
  },
  {
    id: 'hoshiori-save.restore-hidetime-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset gap dword scriptMouseCursorHideTime (+0x368) on load instead of leaving it live',
    target:
      'if (save.controls?.scriptMouseCursorHideTime !== undefined)\n    state.scriptMouseCursorHideTime = save.controls.scriptMouseCursorHideTime;',
    replacement:
      'state.scriptMouseCursorHideTime = save.controls?.scriptMouseCursorHideTime ?? -1;',
  },
  {
    id: 'hoshiori-save.capture-quake-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop quakeStopped (tail pos27: +0x454/+0x48e/+0x494) from the save blob',
    target: 'quakeStopped: state.quakeStopped || undefined,',
    replacement: 'quakeStopped: undefined,',
  },
  {
    id: 'hoshiori-save.capture-cg-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop cgTableDisabled (tail pos28: +0x455/+0x490/+0x496) from the save blob',
    target: 'cgTableDisabled: state.cgTableDisabled || undefined,',
    replacement: 'cgTableDisabled: undefined,',
  },
  {
    id: 'hoshiori-save.capture-autosave-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop scriptAutoSavePointDisabled (tail pos30: +0x457/+0x492/+0x498) from the save blob',
    target: 'scriptAutoSavePointDisabled: state.scriptAutoSavePointDisabled || undefined,',
    replacement: 'scriptAutoSavePointDisabled: undefined,',
  },
  {
    id: 'tsukiginharu-save.capture-bgmfade-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop scriptBgmFade (tail pos29) from the save blob; copied in 1.1.102.1 at +0x46e and in 1.1.134.0 at +0x490/+0x491',
    target: 'scriptBgmFade: state.scriptBgmFade || undefined,',
    replacement: 'scriptBgmFade: undefined,',
  },
  {
    id: 'tsukiginharu-save.restore-quake-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset quakeStopped (tail pos27) on load instead of restoring the saved byte',
    target: 'state.quakeStopped = save.controls?.quakeStopped ?? false;',
    replacement: 'state.quakeStopped = false;',
  },
  {
    id: 'tsukiginharu-save.restore-cg-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset cgTableDisabled (tail pos28) on load instead of restoring the saved byte',
    target: 'state.cgTableDisabled = save.controls?.cgTableDisabled ?? false;',
    replacement: 'state.cgTableDisabled = false;',
  },
  {
    id: 'tsukiginharu-save.btnsel-page-anchor',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Anchor back-page (37) selection-button objects on load instead of keeping their clocks staged',
    target: 'page !== 37',
    replacement: 'page !== 36',
  },
  {
    id: 'tsukiginharu-save.frame-restore-modal',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Restore story frame actions as modal-front instead of clearing modalFront (loaded via 0x5d0250)',
    target: 'state.frameActions.set(key, {...action, started: restoreNow - elapsed, modalFront: false});',
    replacement:
      'state.frameActions.set(key, {...action, started: restoreNow - elapsed, modalFront: true});',
  },
  {
    id: 'tsukiginharu-save.capture-lastkoe-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop lastKoeNo from the save blob controls',
    target: 'lastKoeNo: state.lastKoeNo >= 0 ? state.lastKoeNo : undefined,',
    replacement: 'lastKoeNo: undefined,',
  },
  {
    id: 'tsukiginharu-save.restore-autosave-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset scriptAutoSavePointDisabled (tail pos30) on load instead of restoring the saved byte',
    target:
      'state.scriptAutoSavePointDisabled = save.controls?.scriptAutoSavePointDisabled ?? false;',
    replacement: 'state.scriptAutoSavePointDisabled = false;',
  },
  {
    id: 'tsukiginharu-save.capture-koeon-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop scriptKoeDontStopOn (pos15, +0x379/+0x361) from the save blob',
    target: 'scriptKoeDontStopOn: state.scriptKoeDontStopOn || undefined,',
    replacement: 'scriptKoeDontStopOn: undefined,',
  },
  {
    id: 'tsukiginharu-save.restore-lastkoe-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset lastKoeNo on load instead of restoring the saved value',
    target: 'state.lastKoeNo = save.controls?.lastKoeNo ?? -1;',
    replacement: 'state.lastKoeNo = -1;',
  },
  {
    id: 'tsukiginharu-save.capture-speed-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop messageSpeedOverride (speed dword pos10) from the save blob',
    target: 'messageSpeedOverride: state.speed !== -1 ? state.speed : undefined,',
    replacement: 'messageSpeedOverride: undefined,',
  },
  {
    id: 'tsukiginharu-save.capture-touch-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Capture the MWND touch gate (pos18, +0x37c) as always-enabled instead of the live value',
    target: 'mwndBtnTouchEnabled: state.mwndBtnTouchEnabled,',
    replacement: 'mwndBtnTouchEnabled: true,',
  },
  {
    id: 'tsukiginharu-save.restore-touch-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset the MWND touch gate on load instead of restoring the saved value',
    target: 'state.mwndBtnTouchEnabled = save.controls?.mwndBtnTouchEnabled ?? true;',
    replacement: 'state.mwndBtnTouchEnabled = true;',
  },
  {
    id: 'tsukiginharu-save.capture-joypad-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop joypadModeOverride from the save blob controls',
    target: 'joypadModeOverride: state.joypadModeOverride === -1 ? undefined : state.joypadModeOverride,',
    replacement: 'joypadModeOverride: undefined,',
  },
  {
    id: 'tsukiginharu-save.history-capacity-ignore',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Ignore MSGBK.HISTORY_CNT (preset 256, validator [0,1024] in 1.1.102.1/1.1.134.0) and always return 256',
    target: 'return count >= 0 && count <= 1024 ? count : 256;',
    replacement: 'return 256;',
  },
  {
    id: 'fortuneangel.restore-historynext-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Drop historyNext on load instead of restoring the saved continuation flag',
    target: 'state.historyNext = save.historyNext ?? false;',
    replacement: 'state.historyNext = false;',
  },
  {
    id: 'fortuneangel.restore-msgback-current',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Pin the last restored history point as current instead of only the point at historyCurrentIndex',
    target: 'if (index === currentIndex) state.msgbackCurrentPoint = point;',
    replacement: 'state.msgbackCurrentPoint = point;',
  },
  {
    id: 'fortuneangel.capture-currentindex-drop',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Never record historyCurrentIndex during capture; the msgback current point is lost across CNT slicing (fortune CNT=200)',
    target: 'if (point === state.msgbackCurrentPoint) historyCurrentIndex = index;',
    replacement: 'if (point === state.msgbackCurrentPoint) historyCurrentIndex = -1;',
  },
  {
    id: 'fortuneangel.restore-scriptfont-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop the script font override on load instead of restoring the saved font',
    target: 'state.scriptFont = save.controls?.scriptFont && {...save.controls.scriptFont};',
    replacement: 'state.scriptFont = undefined;',
  },
  {
    id: 'fortuneangel.restore-font-apply-skip',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Skip applyMessageFont on load after restoring/clearing the script font override',
    target: 'state.applyMessageFont?.();',
    replacement: 'void state.scriptFont;',
  },
  {
    id: 'fortuneangel.restore-wipekeywait-keep',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Reset wipeKeyWaitMode to 0 on load instead of the native -1 fallthrough (wait_wipe leaf 0x6b3800)',
    target: 'state.wipeKeyWaitMode = -1;',
    replacement: 'state.wipeKeyWaitMode = 0;',
  },
  {
    id: 'fortuneangel.restore-skiptriggerfired-keep',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description:
      'Keep the live skipTriggerFired byte across a load instead of resetting the transient trigger',
    target: 'state.skipTriggerFired = false;',
    replacement: 'state.skipTriggerFired = state.skipTriggerFired;',
  },
  {
    id: 'fortuneangel.restore-pagevoices-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop messagePause voices on load instead of restoring pageVoices',
    target: 'state.pageVoices = [...(save.messagePause?.voices ?? [])];',
    replacement: 'state.pageVoices = [];',
  },
  {
    id: 'fortuneangel.restore-pagereadflags-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop messagePause read flags on load instead of restoring pageReadFlags',
    target: 'state.pageReadFlags = [...(save.messagePause?.readFlags ?? [])];',
    replacement: 'state.pageReadFlags = [];',
  },
  {
    id: 'fortuneangel.restore-revealwholepage-keep',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Keep revealWholePage across a load instead of forcing it off',
    target: 'state.revealWholePage = false;',
    replacement: 'state.revealWholePage = state.revealWholePage;',
  },
  {
    id: 'fortuneangel.restore-mousecursor-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset mouseCursorNo on load instead of restoring the synced cursor number',
    target: 'state.mouseCursorNo = save.controls?.mouseCursorNo ?? 0;',
    replacement: 'state.mouseCursorNo = 0;',
  },
  {
    id: 'fortuneangel.restore-cursorforcehidden-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset scriptMouseCursorForceHidden on load instead of restoring the saved byte',
    target: 'state.scriptMouseCursorForceHidden = save.controls?.scriptMouseCursorForceHidden ?? false;',
    replacement: 'state.scriptMouseCursorForceHidden = false;',
  },
  {
    id: 'fortuneangel.restore-backgroups-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Delete back-button groups on load instead of restoring the saved pending groups',
    target: 'state.backButtonGroups.set(group, cancel);',
    replacement: 'state.backButtonGroups.delete(group);',
  },
  {
    id: 'fortuneangel.restore-disabledbuttons-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Drop disabled message buttons on load instead of restoring the saved set',
    target: 'for (const id of save.controls?.disabledButtons ?? []) state.disabledMessageButtons.add(id);',
    replacement:
      'for (const id of save.controls?.disabledButtons ?? []) state.disabledMessageButtons.delete(id);',
  },
  {
    id: 'fortuneangel.restore-flag30-drop',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/save-equivalence-harness',
    description: 'Reset scriptFlag30 on load instead of restoring the copied flag byte',
    target: 'state.scriptFlag30 = save.controls?.scriptFlag30 ?? false;',
    replacement: 'state.scriptFlag30 = false;',
  },
  {
    id: 'midtrans.pause-repeat-resets-instant',
    file: 'src/engines/siglus/clock.ts',
    area: 'player/mid-transition-equivalence',
    description:
      'Reset the pause instant on a repeated pause instead of keeping the original freeze point 0x630f6c clock',
    target: 'target.webglPausedAt ??= readRawFromHost(target);',
    replacement: 'target.webglPausedAt = readRawFromHost(target);',
  },
  {
    id: 'midtrans.pause-span-dropped',
    file: 'src/engines/siglus/clock.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Drop the paused span on resume so GPU clocks jump by the whole pause duration',
    target: 'target.webglPauseOffset = (target.webglPauseOffset ?? 0) + span;',
    replacement: 'target.webglPauseOffset = (target.webglPauseOffset ?? 0);',
  },
  {
    id: 'midtrans.adjusted-now-unpins',
    file: 'src/engines/siglus/clock.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Stop pinning the presenter clock at the pause instant while paused',
    target:
      'return pausedAt === undefined ? value - offset : pausedAt - offset;',
    replacement: 'return pausedAt === undefined ? value - offset : value - offset;',
  },
  {
    id: 'midtrans.quake-adjusted-raw',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Anchor quake specs on the raw clock, desyncing them from paused WAAPI keyframes after resume',
    target: 'const value = raw ?? quakeRawNow(state);',
    replacement: 'const value = raw ?? quakeRawNow(state);\n  if (raw === undefined) return value;',
  },
  {
    id: 'midtrans.savequake-keeps-finished',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Serialize finished/idle quake entries so a settled quake resurrects after reload',
    target: "if (playState === 'finished' || playState === 'idle') continue;",
    replacement: 'if (false) continue;',
  },
  {
    id: 'midtrans.savequake-elapsed-wrong',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Save the spec anchor instead of the elapsed span, breaking waveform phase after reload',
    target: 'const elapsed = Math.max(0, now - spec.started);',
    replacement: 'const elapsed = Math.max(0, spec.started);',
  },
  {
    id: 'midtrans.savequake-expiry-boundary',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Keep a finite quake at exactly its imul total (0x60a3f1) instead of settling it',
    target: 'if (Number.isFinite(total) && elapsed >= total && !entry.ending) continue;',
    replacement: 'if (Number.isFinite(total) && elapsed > total && !entry.ending) continue;',
  },
  {
    id: 'midtrans.savequake-drops-paused',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Drop the paused flag so a quake saved mid-pause resumes running after reload',
    target: '...(paused ? {paused: true} : {}),',
    replacement: '...(false ? {paused: true} : {}),',
  },
  {
    id: 'midtrans.clearquakes-keeps-map',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Cancel quake animations on load but retain the entries so stale specs keep shaking the page',
    target: 'quakes.clear();',
    replacement: 'void quakes.size;',
  },
  {
    id: 'midtrans.restorequake-no-rebase',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Restart a restored quake at phase 0 instead of rebasing its anchor to now - elapsed (0x60a170)',
    target: 'mutableSpec.started = now - elapsed;',
    replacement: 'mutableSpec.started = now;',
  },
  {
    id: 'midtrans.restorequake-no-seek',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Leave the restored WAAPI quake animation at time 0 while the GPU spec replays elapsed',
    target: 'entry.animation.currentTime = elapsed;',
    replacement: 'entry.animation.currentTime = 0;',
  },
  {
    id: 'midtrans.restorequake-keeps-expired',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Rebuild a checkpoint already past its finite total instead of settling it on restore',
    target: 'if (Number.isFinite(total) && elapsed >= total && !checkpoint.ending) {',
    replacement: 'if (false) {',
  },
  {
    id: 'midtrans.restorequake-end-not-rebased',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Restart a restored ending fade at endElapsed 0 instead of now - endElapsed (end leaf 0x60a2a0)',
    target: 'mutableEndingSpec.endStarted = now - endElapsed;',
    replacement: 'mutableEndingSpec.endStarted = now;',
  },
  {
    id: 'midtrans.finishwipe-skips-paused-list',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Leave paused wipeAnimations stuck behind the incoming page on a mid-pause skip/load',
    target: "if (anim.playState === 'running' || anim.playState === 'paused') {",
    replacement: "if (anim.playState === 'running') {",
  },
  {
    id: 'midtrans.finishwipe-skips-paused-primary',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Refuse to finish a paused primary DOM wipe, leaving it frozen over the incoming page',
    target: "if (state.wipe?.playState !== 'running' && state.wipe?.playState !== 'paused') return false;",
    replacement: "if (state.wipe?.playState !== 'running') return false;",
  },
  {
    id: 'midtrans.savegans-drops-pending',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Drop a pending GAN staged for the incoming page from the save checkpoint',
    target:
      "bySlot.set(checkpoint.slot ?? 200, {...checkpoint, elapsed});\n  };\n  for (const effect of activeOf(state).values()) collect(effect);\n  for (const effect of pendingOf(state).values()) if (effect) collect(effect);",
    replacement:
      "bySlot.set(checkpoint.slot ?? 200, {...checkpoint, elapsed});\n  };\n  for (const effect of activeOf(state).values()) collect(effect);\n  for (const effect of pendingOf(state).values()) void effect;",
  },
  {
    id: 'midtrans.savemovies-drops-pending',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Drop a pending movie effect staged for the incoming page from the save checkpoint',
    target:
      "bySlot.set(effect.checkpoint.slot, {...effect.checkpoint, elapsed: effect.movie.elapsed});\n  };\n  for (const effect of activeOf(state).values()) collect(effect);\n  for (const effect of pendingOf(state).values()) if (effect) collect(effect);",
    replacement:
      "bySlot.set(effect.checkpoint.slot, {...effect.checkpoint, elapsed: effect.movie.elapsed});\n  };\n  for (const effect of activeOf(state).values()) collect(effect);\n  for (const effect of pendingOf(state).values()) void effect;",
  },
  {
    id: 'midtrans.saverects-drops-pending',
    file: 'src/engines/siglus/display-stage.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Ignore staged rectangle geometry so the stale active rectangle wins the slot after reload',
    target: "if (effect && 'geometry' in effect) bySlot.set(effect.geometry.slot, {...effect.geometry});",
    replacement: "if (effect && 'geometry' in effect) void effect.geometry;",
  },
  {
    id: 'midtrans.weather-elapsed-zero',
    file: 'src/engines/siglus/object-events.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Restart the weather emitter phase on save instead of carrying its elapsed clock (0x605e10)',
    target: 'elapsed: Math.max(0, now - (object.weather.started ?? now)),',
    replacement: 'elapsed: 0,',
  },
  {
    id: 'midtrans.weather-no-rebase',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Restart restored weather at phase 0 instead of rebasing started to now - elapsed',
    target: 'started: now - Math.max(0, saved.weather.elapsed ?? 0),',
    replacement: 'started: now,',
  },
  {
    id: 'midtrans.capture-raw-now',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Capture elapsed values in the raw clock so saves taken after a pause jump by the paused span',
    target: 'const now = siglusGameNow(state as unknown as SiglusClockState);',
    replacement: 'const now = siglusRealNow(state as unknown as SiglusClockState);',
  },
  {
    id: 'midtrans.capture-drops-quakes',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Omit live quakes from the save blob (native save leaf 0x60a0d0 copies them verbatim)',
    target: 'quakes: state.display.saveQuakes?.(),',
    replacement: '',
  },
  {
    id: 'midtrans.restore-raw-now',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Rebase restored event clocks in the raw clock instead of the pause-frozen presenter domain',
    target: 'const restoreNow = siglusGameNow(state as unknown as SiglusClockState);',
    replacement: 'const restoreNow = siglusRealNow(state as unknown as SiglusClockState);',
  },
  {
    id: 'midtrans.load-keeps-quakes',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Keep pre-load quakes shaking the restored page (native load re-inits blocks at 0x60a1e0)',
    target: 'state.display.clearQuakes?.();',
    replacement: 'void state.display;',
  },
  {
    id: 'midtrans.load-drops-saved-quakes',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Never rebuild saved quakes after load so a mid-quake checkpoint settles to identity',
    target: 'state.display.restoreQuakes?.(save.quakes);',
    replacement: 'void state.display;',
  },
  {
    id: 'midtrans.presenter-now-raw',
    file: 'src/engines/siglus/display.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Report the raw clock from presenterNow so save capture loses the pause freeze',
    target:
      '  presenterNow(): number {\n    return (this.clock ?? siglusClockOf(this as unknown as SiglusClockState)).gameNow();',
    replacement:
      '  presenterNow(): number {\n    return (this.clock ?? siglusClockOf(this as unknown as SiglusClockState)).realNow();',
  },
  {
    id: 'midtrans.setpaused-no-freeze',
    file: 'src/engines/siglus/display-present.ts',
    area: 'player/mid-transition-equivalence',
    description: 'Pause WAAPI animations without freezing the GL presenter clock, so GPU wipe/quake/intEvent channels keep advancing',
    target: 'siglusSetWebGlScenePaused(state as unknown as SiglusDisplayWebGlState, paused);',
    replacement: 'void paused;',
  },
  {
    id: 'excalliso.alloc-keeps-effects',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description:
      'Keep 65.* stage effects across EXCALL alloc so a stale system-menu effect survives into the next menu',
    target: "if (key.startsWith('65.')) state.stageEffects.delete(key);",
    replacement: "if (key.startsWith('65.')) void key;",
  },
  {
    id: 'excalliso.alloc-keeps-flags',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description: 'Retain excall.f values across EXCALL alloc instead of clearing the flag list (0x5cb5f0 resize)',
    target:
      '      state.excallAllocated = true;\n      state.systemObjects = new Map();\n      state.systemBackObjects = new Map();\n      state.excallFlags.clear();',
    replacement:
      '      state.excallAllocated = true;\n      state.systemObjects = new Map();\n      state.systemBackObjects = new Map();',
  },
  {
    id: 'excalliso.alloc-keeps-world651',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL world page 651 across alloc so stale system-menu worlds leak into the next menu',
    target: 'state.worldsByPage?.delete(651);',
    replacement: 'void state.worldsByPage;',
  },
  {
    id: 'excalliso.alloc-keeps-world652',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL world page 652 across alloc so stale system-menu worlds leak into the next menu',
    target: 'state.worldsByPage?.delete(652);',
    replacement: 'void state.worldsByPage;',
  },
  {
    id: 'excalliso.alloc-keeps-btnsel651',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL btnsel page 651 across alloc instead of discarding the previous menu items',
    target: 'state.btnSelItemsByPage?.delete(651);',
    replacement: 'void state.btnSelItemsByPage;',
  },
  {
    id: 'excalliso.alloc-keeps-btnsel652',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL btnsel page 652 across alloc instead of discarding the previous menu items',
    target: 'state.btnSelItemsByPage?.delete(652);',
    replacement: 'void state.btnSelItemsByPage;',
  },
  {
    id: 'excalliso.alloc-keeps-quakes',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description:
      'Keep live EXCALL quakes across alloc so a stale system-menu shake keeps shaking the new menu (0x566580 member 7)',
    target: 'state.display.clearExcallQuakes?.();',
    replacement: 'void state.display;',
  },
  {
    id: 'excalliso.btnsel-routed-to-main',
    file: 'src/engines/siglus/command-router.ts',
    area: 'player/excall-isolation',
    description:
      'Route EXCALL btnsel items onto main front page 38 instead of EXCALL pages 651/652, overwriting story btnsel state (0x54d1ec -> 0x566580 member 5)',
    target: 'const btnPage = 650 + member;',
    replacement: 'const btnPage = 38;',
  },
  {
    id: 'excalliso.free-keeps-effects',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description:
      'Keep 65.* stage effects after EXCALL free so the system-menu tint/offset keeps applying to the story stage (free leaf 0x5cb710)',
    target: "if (key.startsWith('65.')) this.stageEffects.delete(key);",
    replacement: "if (key.startsWith('65.')) void key;",
  },
  {
    id: 'excalliso.free-keeps-world651',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL world page 651 after free so unallocated world reads return stale system-menu values',
    target: 'this.worldsByPage?.delete(651);',
    replacement: 'void this.worldsByPage;',
  },
  {
    id: 'excalliso.free-keeps-btnsel651',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL btnsel page 651 after free so stale menu items survive into the story',
    target: 'this.btnSelItemsByPage?.delete(651);',
    replacement: 'void this.btnSelItemsByPage;',
  },
  {
    id: 'excalliso.free-keeps-btnsel652',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description: 'Retain EXCALL btnsel page 652 after free so stale menu items survive into the story',
    target: 'this.btnSelItemsByPage?.delete(652);',
    replacement: 'void this.btnSelItemsByPage;',
  },
  {
    id: 'excalliso.free-keeps-quakes',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description:
      'Keep EXCALL quake entries after free so the GL presenter keeps shaking the story stage (stage-group destroy 0x5cbcf0)',
    target: 'this.display.clearExcallQuakes?.();',
    replacement: 'void this.display;',
  },
  {
    id: 'excalliso.free-keeps-counters',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description: 'Retain system counters after EXCALL free so the next menu inherits live timers (free leaf 0x5cb710)',
    target: 'this.systemCounters.clear();',
    replacement: 'void this.systemCounters.size;',
  },
  {
    id: 'excalliso.free-keeps-flags',
    file: 'src/engines/siglus/player.ts',
    area: 'player/excall-isolation',
    description: 'Retain excall.f values after EXCALL free so unallocated flag reads return stale menu state',
    target: 'this.excallFlags.clear();',
    replacement: 'void this.excallFlags.size;',
  },
  {
    id: 'excalliso.capture-keeps-worlds',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description:
      'Serialize EXCALL world pages 651/652 into the story checkpoint taken inside the system menu (load reinit 0x6321f0)',
    target: '[...state.worldsByPage].filter(([page]) => page !== 651 && page !== 652)',
    replacement: '[...state.worldsByPage].filter(() => true)',
  },
  {
    id: 'excalliso.capture-keeps-btnsel',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description: 'Serialize EXCALL btnsel pages 651/652 into the story checkpoint taken inside the system menu',
    target: '[...state.btnSelItemsByPage].filter(([page]) => page !== 651 && page !== 652)',
    replacement: '[...state.btnSelItemsByPage].filter(() => true)',
  },
  {
    id: 'excalliso.capture-keeps-effects',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description:
      'Serialize 65.* stage effects into the story checkpoint taken inside the system menu (outside the story slot, disc-124)',
    target: "[...state.stageEffects].filter(([key]) => !key.startsWith('65.'));",
    replacement: '[...state.stageEffects].filter(() => true);',
  },
  {
    id: 'excalliso.capture-keeps-effect-events',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description: 'Serialize 65.* stage-effect intevents into the story checkpoint taken inside the system menu',
    target: "        if (k.startsWith('65.')) continue;",
    replacement: '        if (false) continue;',
  },
  {
    id: 'excalliso.restore-keeps-worlds',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description:
      'Resurrect EXCALL world pages 651/652 from a legacy checkpoint after the load-time G_excall reinit freed them',
    target:
      '    // blob carrying them must not resurrect EXCALL worlds after the\n    // load-time G_excall reinit already freed the partition.\n    if (page === 651 || page === 652) continue;',
    replacement:
      '    // blob carrying them must not resurrect EXCALL worlds after the\n    // load-time G_excall reinit already freed the partition.\n    if (false) continue;',
  },
  {
    id: 'excalliso.restore-keeps-btnsel',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description: 'Resurrect EXCALL btnsel pages 651/652 from a legacy checkpoint onto the restored story',
    target:
      '  for (const [page, items] of save.btnSelItems ?? []) {\n    if (page === 651 || page === 652) continue;',
    replacement: '  for (const [page, items] of save.btnSelItems ?? []) {\n    if (false) continue;',
  },
  {
    id: 'excalliso.restore-keeps-effects',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'player/excall-isolation',
    description: 'Resurrect 65.* stage effects from a legacy checkpoint so the menu tint applies to the restored story',
    target: "    if (key.startsWith('65.')) continue;",
    replacement: '    if (false) continue;',
  },
  {
    id: 'excalliso.savequake-keeps-excall',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/excall-isolation',
    description:
      'Serialize EXCALL quake containers into the story checkpoint so a mid-menu save resurrects the shake (free leaf 0x5cb710)',
    target: '    // serialize them into a story checkpoint.\n    if (isExcallQuakeContainer(container)) continue;',
    replacement: '    // serialize them into a story checkpoint.\n    if (false) continue;',
  },
  {
    id: 'excalliso.restorequake-keeps-excall',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/excall-isolation',
    description: 'Rebuild EXCALL quakes from a legacy checkpoint onto the restored page',
    target:
      '    // must not resurrect a shake onto the restored page.\n    if (isExcallQuakeContainer(container)) continue;',
    replacement: '    // must not resurrect a shake onto the restored page.\n    if (false) continue;',
  },
  {
    id: 'excalliso.clear-keeps-entries',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'player/excall-isolation',
    description:
      'Cancel EXCALL quake animations on free but retain the entries so stale specs keep shaking the story stage',
    target: '    cancelQuakeEntryAnimations(entry);\n    quakes.delete(key);',
    replacement: '    cancelQuakeEntryAnimations(entry);\n    void key;',
  },
  {
    id: 'excalliso.btnsel-address-rejects-excall',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'player/excall-isolation',
    description:
      'Refuse EXCALL btnsel item objects at pages 651/652 in the object-address resolver (0x55576d item receiver)',
    target: '(path[0] === 37 || path[0] === 38 || path[0] === 651 || path[0] === 652) &&',
    replacement: '(path[0] === 37 || path[0] === 38) &&',
  },
  // --- bkql (08-backlog-jump-and-quickload-history-equivalence) ---
  {
    id: 'bkql.interval-phase-postincrement',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'Recorder remainder must use the pre-increment counter (idiv 0x65a968 before +1 store 0x65a96d), not counter+1',
    target: 'const counter = state.messageBackSaveCounter ?? 0;',
    replacement: 'const counter = (state.messageBackSaveCounter ?? 0) + 1;',
  },
  {
    id: 'bkql.interval-counter-stuck',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'Recorder counter must advance every call (lea +1 at 0x65a96a), not stay frozen',
    target: 'state.messageBackSaveCounter = counter + 1;',
    replacement: 'state.messageBackSaveCounter = counter;',
  },
  {
    id: 'bkql.capacity-zero-clears-reservation',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'Zero HISTORY_CNT exits before the +0x158 clear (je 0x5e3cb6), so historyNext survives; capacity<0 admits 0 into the ring',
    target: 'if (capacity <= 0) return;',
    replacement: 'if (capacity < 0) return;',
  },
  {
    id: 'bkql.capacity-validator-max-1000',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'MSGBK.HISTORY_CNT validator max is 1024 (0x69f2e7), not 1000',
    target: 'return count >= 0 && count <= 1024 ? count : 256;',
    replacement: 'return count >= 0 && count <= 1000 ? count : 256;',
  },
  {
    id: 'bkql.merge-ignores-insert-nl',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'Same-speaker merge requires MSG_BACK_INSERT_NL off (0x6a1f20); ignoring it collapses every same-name row',
    target: 'if (!state.historyNext && !insertNl && last && last.name === entry.name)',
    replacement: 'if (!state.historyNext && last && last.name === entry.name)',
  },
  {
    id: 'bkql.merge-drops-new-voices',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'Merged rows must accumulate voices from both pages for history replay',
    target: 'voices: [...last.voices, ...entry.voices],',
    replacement: 'voices: [...last.voices],',
  },
  {
    id: 'bkql.add-koe-default-character',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description: 'add_koe positional!=1/2 defaults character to -1 (0x555bd9 edi=-1), not 0',
    target: 'let character: number | undefined = -1;',
    replacement: 'let character: number | undefined = 0;',
  },
  {
    id: 'bkql.msgbk-empty-scene-rejected',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'player/msgbk',
    description:
      'Empty scene_name keeps the current scene (len je 0x555a15); rejecting it drops unnamed script rows',
    target: 'if (!namedScene) return true;',
    replacement: 'if (!namedScene) return false;',
  },
  {
    id: 'bkql.slice-pin-inverted',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/history',
    description: 'Slice current index must follow the entry whose point is msgbackCurrentPoint',
    target: 'if (point === state.msgbackCurrentPoint) historyCurrentIndex = index;',
    replacement: 'if (point !== state.msgbackCurrentPoint) historyCurrentIndex = index;',
  },
  {
    id: 'bkql.attach-drops-historynext',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/history',
    description: 'Attached saves must carry the live historyNext reservation into the checkpoint',
    target: 'historyNext: state.historyNext || undefined',
    replacement: 'historyNext: undefined',
  },
  {
    id: 'bkql.unified-quick-offset-offbyone',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/slots',
    description: 'Unified quick index subtracts SAVE.CNT exactly (getter 0x660cf0), not SAVE.CNT+1',
    target: 'return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, abs - saveCnt];',
    replacement: 'return [(state.quickSaves ?? EMPTY_SLOTS) as Map<number, TSave>, abs - saveCnt - 1];',
  },
  {
    id: 'bkql.quick-relative-wrong-count',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/slots',
    description: 'Quick forms add SAVE.CNT to the relative index (0x66bf7f), not QUICK_SAVE.CNT',
    target: "((rel | 0) + siglusSaveCount(state, 'SAVE.CNT', 10, 10000)) | 0",
    replacement: "((rel | 0) + siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000)) | 0",
  },
  {
    id: 'bkql.newest-exact-tie-keeps-earlier',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/slots',
    description: 'Exact timestamp+title ties accept the later slot (0x65c760 >=), not keep the earlier',
    target: '(timestamp === bestTimestamp && title >= bestTitle)',
    replacement: '(timestamp === bestTimestamp && title > bestTitle)',
  },
  {
    id: 'bkql.ranged-quick-accepts-found',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'save/slots',
    description:
      'Ranged quick scan skips found slots and returns the last missing (0x65d1d8); accepting found returns the last present slot',
    target: 'if (addr && addr[0].get(addr[1])) continue;',
    replacement: 'if (addr && addr[0].get(addr[1])) newest = slot;',
  },
  {
    id: 'bkql.restore-pin-inverted',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save/history',
    description: 'Restore pin must match historyCurrentIndex exactly, not every other point',
    target: 'if (index === currentIndex) state.msgbackCurrentPoint = point;',
    replacement: 'if (index !== currentIndex) state.msgbackCurrentPoint = point;',
  },
  {
    id: 'bkql.restore-pagevoices-aliased',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save/history',
    description: 'Restored page voices must copy the blob array, not alias it for later pushes',
    target: 'state.pageVoices = [...(save.messagePause?.voices ?? [])];',
    replacement: 'state.pageVoices = save.messagePause?.voices ?? [];',
  },
  {
    id: 'bkql.readflags-flush-inverted',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save/readflags',
    description: 'Read-flag flush must write when dirty and skip when clean, not the inverse',
    target: 'if (!state.readFlagsDirty) return;',
    replacement: 'if (state.readFlagsDirty) return;',
  },
  {
    id: 'bkql.msgbk-load-equality-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/msgbk',
    description:
      'msg_back_load no-ops only when target point equals the current snapshot (0x66c7e6); inverting reloads the current page and skips real jumps',
    target: 'state.historyTargetPoint === state.msgbackCurrentPoint',
    replacement: 'state.historyTargetPoint !== state.msgbackCurrentPoint',
  },
  {
    id: 'bkql.msgbk-load-confirm-removed',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'player/msgbk',
    description:
      'msg_back_load arg0 must prompt cfg+0x1479c with the +0x19b gate (0x66c7f2); removing it loads despite IDNO',
    target:
      '      if (\n        n(0) &&\n        state.dialogConfirmEnabled &&\n        state.loadConfirm &&',
    replacement:
      '      if (\n        false &&\n        state.dialogConfirmEnabled &&\n        state.loadConfirm &&',
  },
  {
    id: 'bkql.inner-save-not-cloned',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'save/slots',
    description: 'inner_save must snapshot-copy savePoint (0x65aa90); aliasing leaks later savePoint rebinding',
    target: 'state.innerSaves.set(index, {...state.savePoint});',
    replacement: 'state.innerSaves.set(index, state.savePoint);',
  },
  {
    id: 'bkql.inner-bounds-offbyone',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'save/slots',
    description: 'Inner indexes bound by vector size (index < count, 0x56aedc cmp/jle); <= admits slot CNT',
    target: 'const valid = index >= 0 && index < count;',
    replacement: 'const valid = index >= 0 && index <= count;',
  },
  {
    id: 'bkql.end-save-cnt-gate-removed',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'save/slots',
    description: 'end_save must refuse when END_SAVE.CNT=0 (bounds inside 0x660cf0 via leaf 0x66c370)',
    target: 'if (endCount <= 0 || !state.savePoint) return 0;',
    replacement: 'if (!state.savePoint) return 0;',
  },
  {
    id: 'bkql.quick-save-comment-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'save/slots',
    description: 'Overwrite saves preserve the existing slot comment (record fields copied at 0x66bc70)',
    target: 'comment: slots.get(index)?.comment,',
    replacement: 'comment: undefined,',
  },
  {
    id: 'bkql.history-jump-slice-excludes-target',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/msgbk',
    description: 'Jump target slices the backlog inclusive of the selected row (indexOf+1)',
    target: 'state.backlog.indexOf(selected) + 1',
    replacement: 'state.backlog.indexOf(selected)',
  },
  {
    id: 'bkql.voice-replay-waits-for-failed',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'player/msgbk',
    description:
      'A voice that fails to start skips its wait so the next KOE plays immediately; waiting stalls replay',
    target: "if (!(await playVoiceSafeOf(state, id, 'history-voice', character))) continue;",
    replacement: "await playVoiceSafeOf(state, id, 'history-voice', character);",
  },
  // --- skfd (slice 09-skip-auto-fastforward-determinism) ---
  {
    id: 'skfd.tnm-read-bypass-removed',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'tnm_is_skipping (0x62f0a0): the read-skip byte +0xce at 0x62f0cb bypasses skip_disable; dropping it blocks read-skip pages under skip_disable',
    target: 'if (state.skip || state.readSkipEnabled) return true;',
    replacement: 'if (state.skip) return true;',
  },
  {
    id: 'skfd.script-trigger-before-disable',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'is_skipping (0x62f000): skip_disable +0x350 at 0x62f02b must gate the fired trigger +0x1a5 at 0x62f037, not the reverse order',
    target: `  if (state.skip) return true;
  if (state.systemSkipDisabled) return false;
  if (state.skipTriggerFired) return true;`,
    replacement: `  if (state.skip) return true;
  if (state.skipTriggerFired) return true;
  if (state.systemSkipDisabled) return false;`,
  },
  {
    id: 'skfd.voice-end-script-getter',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Voice-end auto wait uses the raw configured minimum [eax+0x148] at 0x67daec, not the script-aware getter 0x62f160',
    target: `export function siglusAutoModeVoiceWaitMs(state: SiglusMwndFlowState): number {
  return state.playback?.autoMinimumWait ?? 0;
}`,
    replacement: `export function siglusAutoModeVoiceWaitMs(state: SiglusMwndFlowState): number {
  return siglusAutoMinimumWait(state);
}`,
  },
  {
    id: 'skfd.autoconnt-negative-count',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Auto char count uses the script count only when strictly positive (jle at 0x67db21); zero/negative falls back to the page delta',
    target: 'return cnt > 0 ? cnt : (state.pageCharacters ?? 0);',
    replacement: 'return cnt !== 0 ? cnt : (state.pageCharacters ?? 0);',
  },
  {
    id: 'skfd.readskipping-ctrl-counted',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Read-skipping requires the read byte without physical Ctrl (controls stay alive only for read-skip); counting Ctrl hides the page controls decision',
    target: 'return skippingNow(state) && Boolean(state.readSkipEnabled) && !state.skip;',
    replacement: 'return skippingNow(state) && Boolean(state.readSkipEnabled);',
  },
  {
    id: 'skfd.disable-readskip-ignores-unread-config',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Read-skip disables on unread pages only when SKIP_UNREAD is off; ignoring the config byte keeps skipping unread pages',
    target: 'return !pageAlreadyRead && !skipUnread;',
    replacement: 'return !pageAlreadyRead;',
  },
  {
    id: 'skfd.koe-dont-stop-off-ignored',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Message-clear voice stop (0x5542a4): script koe_dont_stop_off +0x37a overrides config KOE_DONT_STOP +0x199; dropping it keeps voice playing',
    target: "(state.scriptKoeDontStopOff || !systemOptionFor(state, 'KOE_DONT_STOP_ONOFF'))",
    replacement: "(!systemOptionFor(state, 'KOE_DONT_STOP_ONOFF'))",
  },
  {
    id: 'skfd.clear-keeps-trigger',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Message clear resets the fired skip trigger +0x1a5 at 0x554294; leaving it set fast-forwards the next page',
    target: 'state.skipTriggerFired = false;',
    replacement: 'state.skipTriggerFired = true;',
  },
  {
    id: 'skfd.skipunread-override-ignored',
    file: 'src/engines/siglus/mwnd-flow.ts',
    area: 'skip/auto',
    description: 'Skip-unread permission: script override +0x354 wins over CONFIG.SKIP_UNREAD_MESSAGE; ignoring it flips unread page behaviour',
    target: "return state.skipUnreadOverride ?? systemOptionFor(state, 'SKIP_UNREAD_MESSAGE_ONOFF');",
    replacement: "return systemOptionFor(state, 'SKIP_UNREAD_MESSAGE_ONOFF');",
  },
  {
    id: 'skfd.pagewait-no-skip-flush',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'skip/auto',
    description: 'Page wait flushes one frame-action tick pass before returning under skip (native main-loop expiry 0x6311cc); dropping it loses end actions under read/ctrl skip',
    target: 'if (skippingOf(state) && needsFrameTickOf(state)) await tickFrameActionsOf(state);',
    replacement: 'if (false) await tickFrameActionsOf(state);',
  },
  {
    id: 'skfd.auto-ignores-hidden',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'skip/auto',
    description: 'Auto page wait pauses while the message window is hidden by the user; ignoring HIDE_MWND advances pages invisibly',
    target: 'siglusAutoModeEnabled(state as unknown as SiglusMwndFlowState) && !state.userMessageHidden',
    replacement: 'siglusAutoModeEnabled(state as unknown as SiglusMwndFlowState)',
  },
  {
    id: 'skfd.voice-stop-inverted',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'skip/auto',
    description: 'Page clear stops voice (100ms fade 0x612760 at 0x5542c9) unless koe_dont_stop gates hold; inverting the gate plays stopped voice and keeps stopped voice',
    target: 'if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState)) {',
    replacement: 'if (!shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState)) {',
  },
  {
    id: 'skfd.hide-mwnd-gate-inverted',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'skip/auto',
    description: 'HIDE_MWND availability gates hiding the message window; inverting it hides when disabled and refuses when enabled',
    target: "if (hidden && !syscomMenuFlagsOf(state, 'HIDE_MWND')[1]) return;",
    replacement: "if (hidden && syscomMenuFlagsOf(state, 'HIDE_MWND')[1]) return;",
  },
  {
    id: 'skfd.timewait-no-skip-flush',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'skip/auto',
    description: 'Skipped timewait/timewait_key flushes frame-action ticks before returning (native expiry pass 0x6311cc); dropping it loses end actions under skip',
    target: 'if (state.needsFrameTick && state.tickFrameActions) await state.tickFrameActions();',
    replacement: 'if (false) await state.tickFrameActions();',
  },
  {
    id: 'skfd.timewait-ret-zero',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'skip/auto',
    description: 'Skipped timewait_key returns the skipped status to the script; always returning 0 breaks script branches on the result',
    target: 'return skippedResult;',
    replacement: 'return 0;',
  },
  {
    id: 'skfd.script-auto-inverted',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'skip/auto',
    description: 'Script auto mode ops 64.0/64.1 set +0x355 (0x563365/0x563376) with member 0 enabling; inverting swaps on/off',
    target: 'state.scriptAutoMode = member === 0;',
    replacement: 'state.scriptAutoMode = member === 1;',
  },
  {
    id: 'skfd.skip-disable-swap',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'skip/auto',
    description: 'Script ops 64.2/64.5 set skip_disable +0x350 (0x56322f/0x563240) with member 2 enabling; swapping them inverts enforcement',
    target: 'state.systemSkipDisabled = member === 2;',
    replacement: 'state.systemSkipDisabled = member === 5;',
  },
  {
    id: 'skfd.voice-plays-under-skip',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'skip/auto',
    description: 'Koe leaf 0x659930: playback is suppressed while skipping unless named(1) ([ebp+0x24] at 0x659976) bypasses; playing under skip doubles voice starts',
    target: 'if (state.voiceMode === 1 || (state.skipping && !(op === 9 && namedFlag(1)))) return 0;',
    replacement: 'if (state.voiceMode === 1) return 0;',
  },
  {
    id: 'skfd.koe-record-dropped',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'skip/auto',
    description: 'Koe leaf always records the latest cue at +0x338/+0x33c (stored at 0x659a63/0x659a69) even when suppressed; dropping the record breaks koe_play replay',
    target: 'state.lastKoeNo = id | 0;',
    replacement: 'state.lastKoeNo = -1;',
  },
  {
    id: 'skfd.wipe-duration-not-instant-under-skip',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'skip/auto',
    description: 'Effective wipe duration is 0 while tnm-skipping (SKIP_WIPE bypass at 0x6b387e); keeping the authored time animates skipped wipes',
    target: "return state.skipping || siglusWipeSystemOption(state, 'NO_WIPE_ANIME_ONOFF') ? 0 : ms;",
    replacement: "return siglusWipeSystemOption(state, 'NO_WIPE_ANIME_ONOFF') ? 0 : ms;",
  },
  {
    id: 'skfd.can-skip-wipe-mode1-inverted',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'skip/auto',
    description: 'wait_wipe key_wait_mode 1 forces skippable (cmp at 0x6b3874 -> result byte 1); inverting it pins mode-1 wipes unskippable',
    target: 'if (state.wipeKeyWaitMode === 1) return true;',
    replacement: 'if (state.wipeKeyWaitMode === 1) return false;',
  },
  {
    id: 'alc.bgm-prepared-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'Paused BGM checkpoint must fold the frozen branch cursor into startSec; dropping it reloads at the configured track start',
    target: '...(paused ? {startSec: this.preparedBgm.start} : {}),',
    replacement: '...(paused ? {} : {}),',
  },
  {
    id: 'alc.bgm-playing-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'Playing looping BGM checkpoint must fold the advancing cursor (mid-fade save); dropping startSec restarts at the configured start',
    target: '...(folded !== playing.bgm.start ? {startSec: folded} : {}),',
    replacement: '...(folded !== playing.bgm.start ? {} : {}),',
  },
  {
    id: 'alc.bgm-restore-ready-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'restoreBgm ready path must patch the prepared track start to the saved cursor before a later resume',
    target: 'this.preparedBgm = {...this.preparedBgm, start: checkpoint.startSec};',
    replacement: 'this.preparedBgm = this.preparedBgm;',
  },
  {
    id: 'alc.bgm-restore-playing-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'restoreBgm playing path must reopen at checkpoint.startSec, not the configured track start',
    target: 'if (track) this.playBgmTrack({...track, start: checkpoint.startSec}, 0, 0);',
    replacement: 'if (track) this.playBgmTrack({...track, start: track.start}, 0, 0);',
  },
  {
    id: 'alc.bgm-stop-keeps-pending-resume',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'bgm stop (0x612760) clears the branch incl. its delayed-resume countdown; keeping it resurrects BGM after stop',
    target: '      this.pendingBgmResume = undefined;\n      this.pendingBgm = undefined;',
    replacement: '      this.pendingBgm = undefined;',
  },
  {
    id: 'alc.bgm-pause-ignores-pending-resume',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'pauseBgm during a delayed-resume countdown (0x60df00) must cancel it and freeze the branch prepared; ignoring it lets the countdown fire past the pause',
    target: '    if (this.pendingBgmResume) {\n      // Delayed resume (0x60df00 countdown) has not started the branch',
    replacement: '    if (false && this.pendingBgmResume) {\n      // Delayed resume (0x60df00 countdown) has not started the branch',
  },
  {
    id: 'alc.bgm-ready-keeps-pending-resume',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'readyBgm replaces the branch buffer; a stale delayed-resume countdown must not start the previous track afterwards',
    target: '    this.pendingBgmResume = undefined;\n    const request = {};',
    replacement: '    const request = {};',
  },
  {
    id: 'alc.bgm-newplay-keeps-pending-resume',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'A fresh bgm() play replaces the branch (0x60dba0); the previous delayed-resume countdown must not fire during the new decode',
    target: '    this.pendingBgmResume = undefined;\n    this.pendingBgmPaused = false;',
    replacement: '    this.pendingBgmPaused = false;',
  },
  {
    id: 'alc.reset-keeps-lip-curve',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'resetPlayback release (0x6f28b0) must clear the voice lip curve vector (+0x150) like the voice stop leaf 0x610ac0',
    target: '    this.voiceLipCurve = [];\n    this.playing.clear();',
    replacement: '    this.playing.clear();',
  },
  {
    id: 'alc.reset-keeps-script-fade',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'resetPlayback must clear scriptBgmFade (+0x497); leaking it keeps duck1 engaged after a load',
    target: '    this.scriptBgmFade = false;',
    replacement: '    this.scriptBgmFade = this.scriptBgmFade;',
  },
  {
    id: 'alc.pcm-prepared-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'pausePcm folds the absolute cursor into prepared.start; the checkpoint must carry it as startSec or reload restarts the segment',
    target: '...(prepared.start !== undefined ? {startSec: prepared.start} : {}),',
    replacement: '...(prepared.start !== undefined ? {} : {}),',
  },
  {
    id: 'alc.pcm-playing-cursor-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'Playing looping PCMCH checkpoint must fold the (loop-wrapped) cursor; dropping startSec restarts the loop at its segment start',
    target: '...(folded !== prevStart ? {startSec: folded} : {}),',
    replacement: '...(folded !== prevStart ? {} : {}),',
  },
  {
    id: 'alc.restorepcm-cursor-patch-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'restorePcm must patch the saved cursor into the prepared segment before resuming; skipping the patch restarts at the segment start',
    target: '      if (startSec !== undefined) {\n        const key = `pcm${channel}`;',
    replacement: '      if (false && startSec !== undefined) {\n        const key = `pcm${channel}`;',
  },
  {
    id: 'alc.restorepcm-ready-resume-drop',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'restorePcm must resume non-ready entries after preparing them; dropping the resume leaves playing PCMCH silent after reload',
    target: 'if (!ready) this.resumePcm(channel, 0);',
    replacement: 'if (false && !ready) this.resumePcm(channel, 0);',
  },
  {
    id: 'alc.soundlevel-not-persisted',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'setSoundLevel slots 5..31 must persist with the mix record like types 0..4; without saveMix they revert on next boot',
    target: '    // write silently reverted on the next boot.\n    this.saveMix();',
    replacement: '    // write silently reverted on the next boot.',
  },
  {
    id: 'alc.soundenabled-not-persisted',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'setSoundEnabled slots 5..31 must persist with the mix record; without saveMix the mute reverts on next boot',
    target: "    this.updateGains('ALL');\n    this.saveMix();\n  }\n\n  private holdAndCancelGain",
    replacement: "    this.updateGains('ALL');\n  }\n\n  private holdAndCancelGain",
  },
  {
    id: 'alc.soundlevels-not-loaded',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'Constructor must load persisted soundLevels slots 5..31 into the mixer; ignoring them resets extended volumes to 255',
    target: 'this.soundLevels.set(entry[0], Math.max(0, Math.min(255, entry[1])));',
    replacement: 'this.soundLevels.set(entry[0], 255);',
  },
  {
    id: 'alc.character-factor-ignores-mute',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/lifecycle',
    description: 'CHRKOE factor (0x62f200): any muted group zeroes the voice; ignoring the off check plays muted characters',
    target: '      if (!this.characterEnabled(group)) return 0;',
    replacement: '      if (false && !this.characterEnabled(group)) return 0;',
  },
  {
    id: 'alc.pcmevent-stop-fade-value',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/lifecycle',
    description: 'PCMEVENT sequence cancel must fade the channel 100ms when stopSound is set (native stop leaf); fading 0 clicks and breaks the stop contract',
    target: "  let index = 0;\n  const cancel = (stopSound = true): void => {\n    cancelled = true;\n    if (timer !== undefined) clearTimeout(timer);\n    if (stopSound) {\n      state.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 100);",
    replacement: "  let index = 0;\n  const cancel = (stopSound = true): void => {\n    cancelled = true;\n    if (timer !== undefined) clearTimeout(timer);\n    if (stopSound) {\n      state.audio.stop(pcmchNo >= 0 ? `pcm${pcmchNo}` : 'se', 0);",
  },
  {
    id: 'alc.voice-rate-auto-switch-inverted',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/lifecycle',
    description: 'Jitan rate (0x659930): auto mode reads switch[1], normal reads switch[0] (+0x154/+0x155 at 0x65999c/0x6599a5); inverting picks the wrong rate',
    target: 'state.voiceSpeedSwitches[auto ? 1 : 0]',
    replacement: 'state.voiceSpeedSwitches[auto ? 0 : 1]',
  },
  {
    id: 'alc.capture-drops-pcm-level',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'audio/lifecycle',
    description: 'siglusCaptureSave must record the root-43 pcm channel level alongside voice/se; hardcoding 255 loses the script set_volume across reload',
    target: "    pcmLevel: state.audio.channelLevel('pcm'),",
    replacement: '    pcmLevel: 255,',
  },
  {
    id: 'p9.g00-chip-stride',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Type 2 chip records are 92-byte headers (C_g00::set_data 0x6f11f6); an 91-byte stride misreads every chip after the first',
    target: '      p += 92;\n      const chipBytes = cw * ch * 4;\n      if (left === 0 && cw === w) {',
    replacement: '      p += 91;\n      const chipBytes = cw * ch * 4;\n      if (left === 0 && cw === w) {',
  },
  {
    id: 'p9.g00-chip-count-offset',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Type 2 chip count is the u16 at cut+2; reading at +3 drops the low byte and expands zero chips',
    target: 'const chips = cut.getUint16(2, true);',
    replacement: 'const chips = cut.getUint16(3, true);',
  },
  {
    id: 'p9.g00-content-bounds-swap',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Content bounds are [left, top, left+contentW, top+contentH]; swapping w/h corrupts placement bounds',
    target: 'contentBounds: [left, top, left + contentWidth, top + contentHeight]',
    replacement: 'contentBounds: [left, top, left + contentHeight, top + contentWidth]',
  },
  {
    id: 'p9.g00-type1-index-start',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Type 1 index stream starts after the u16 count plus 4-byte palette entries (expansion 0x6f15a0); a 3-byte stride reads palette bytes as indices',
    target: 'const pixels = 2 + paletteSize * 4;',
    replacement: 'const pixels = 2 + paletteSize * 3;',
  },
  {
    id: 'p9.g00-type0-short-data',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00',
    description: 'Type 0 expansion copies width*height dwords and rejects short buffers (0x6f1476..0x6f1507); dropping the check returns a truncated frame',
    target: "if (this.data.length < size) throw new Error('Invalid G00 pixel data length');",
    replacement: "if (false) throw new Error('Invalid G00 pixel data length');",
  },
  {
    id: 'p9.gan-duration-field',
    file: 'src/formats/siglus/gan.ts',
    area: 'formats/gan',
    description: 'GAN field 30103 is the frame duration; zeroing it freezes every sequence timeline',
    target: 'frame.duration = next();',
    replacement: 'frame.duration = 0;',
  },
  {
    id: 'p9.gan-pattern-field',
    file: 'src/formats/siglus/gan.ts',
    area: 'formats/gan',
    description: 'GAN field 30100 is the frame pattern/cut index; zeroing it always shows cut 0',
    target: 'frame.pattern = next();',
    replacement: 'frame.pattern = 0;',
  },
  {
    id: 'p9.dbs-fold-z-boundary',
    file: 'src/formats/siglus/dbs.ts',
    area: 'formats/dbs',
    description: 'Native fold leaf 0x6bbaf0 maps U+0041..U+005A inclusive; shrinking the bound to 0x59 leaves Z unfolded so find_str misses Z-prefixed cells',
    target: 'code >= 0x41 && code <= 0x5a',
    replacement: 'code >= 0x41 && code <= 0x59',
  },
  {
    id: 'p9.tonecurve-count-256',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'formats/tonecurve',
    description: 'Tone-curve count guard rejects only count > 256 (0x6b319e); >= wrongly discards a full 256-slot table',
    target: 'if (view.getInt32(4, true) > curveCount) return curves;',
    replacement: 'if (view.getInt32(4, true) >= curveCount) return curves;',
  },
  {
    id: 'p9.omv-frame-entry-size',
    file: 'src/formats/siglus/omv-index.ts',
    area: 'formats/omv',
    description: 'OMV frame table entries are 32 bytes (loader 0x6f67f0); a 31-byte stride shifts the data offset and every frame record',
    target: 'const frameEntrySize = 32;',
    replacement: 'const frameEntrySize = 31;',
  },
  {
    id: 'p9.ovk-partial-entry-ceil',
    file: 'src/formats/siglus/sound.ts',
    area: 'formats/ovk',
    description: 'OVK table walk covers a trailing partial entry (fread short-read zero-fill, 0x611370); floor drops the partial entry id',
    target: 'const presentEntries = Math.min(count, Math.ceil(present / 16));',
    replacement: 'const presentEntries = Math.min(count, Math.floor(present / 16));',
  },
  {
    id: 'p9.corpus-ovk-magic-parens',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'tools/corpus-sweep',
    description: 'OVK entry magic must compare the XOR-decoded byte; dropping parentheses lets !== bind tighter than ^ and rejects every shipped voice bank',
    target: '(bank[entry.offset] ^ keyByte) !== 0x4f',
    replacement: 'bank[entry.offset] ^ keyByte !== 0x4f',
  },
  {
    id: 'p9h95.router-async-byte-off',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global95/mwnd31',
    description: 'Global 95 aliases mwnd 31 whose body sets the async byte at script+0x377 (0x554a19 store at 0x554a1e, reveal gate cmp at 0x65a7a7); clearing it makes following text reveal synchronously',
    target: 'state.msgAsyncMode377 = true;',
    replacement: 'state.msgAsyncMode377 = false;',
  },
  {
    id: 'p9h95.mwnd-async-byte-off',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'global95/mwnd31',
    description: 'Stage mwnd member 31 shares the global-95 async-byte store (0x554a19); clearing instead of setting drops async reveal for indexed windows too',
    target: 'state.msgAsyncMode377 = true;',
    replacement: 'state.msgAsyncMode377 = false;',
  },
  {
    id: 'p9h.grp-excall-negative-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'objbtngroup/excall',
    description: 'EXCALL group lookup 0x566dc0 rejects negative indices (js at 0x566df3) to the handled success tail; returning undefined surfaces as an unsupported-command throw in the VM',
    target: 'if (index < 0) return 0;',
    replacement: 'if (index < 0) return undefined;',
  },
  {
    id: 'p9h.grp-excall-overflow-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'objbtngroup/excall',
    description: 'The EXCALL partition offset (100000+index) wraps int32 negative for INT32_MAX and the same lookup rejects it; returning undefined throws instead of the handled zero result',
    target: 'const propKeyPrefix = `${path[0]}.${member}.6.-1.${index}`;\n      if (group < 0) return 0;',
    replacement: 'const propKeyPrefix = `${path[0]}.${member}.6.-1.${index}`;\n      if (group < 0) return undefined;',
  },
  {
    id: 'p9h.grp-front-negative-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'objbtngroup/stage',
    description: 'Front/back stage groups share lookup 0x566dc0 (js at 0x566df3); a negative stage group index is a handled no-op, returning undefined throws in the VM',
    target: 'const group = path[3]! | 0;\n    if (group < 0) return 0;',
    replacement: 'const group = path[3]! | 0;\n    if (group < 0) return undefined;',
  },
  {
    id: 'p9h.quake-scalar-params-power',
    file: 'src/engines/siglus/command-router.ts',
    area: 'quake/args',
    description: 'Quake leaf 0x54ea00 reads the last argstruct element count; a scalar parameter list has count 0 and takes power/dir defaults (0x54ecb4 jl -> 0x54ecc9). Substituting a filler element starts the quake at power 999',
    target: 'const parameters: readonly Argument[] = Array.isArray(rawParameters) ? rawParameters : [];',
    replacement: 'const parameters: readonly Argument[] = Array.isArray(rawParameters) ? rawParameters : [999];',
  },
  {
    id: 'p9h.quake-op5-no-wait',
    file: 'src/engines/siglus/command-router.ts',
    area: 'quake/ops',
    description: 'Quake op 5 (start_all, wait) sets the wait byte at 0x54ec68 like ops 1/2/6; dropping op 5 from the wait set returns before the quake finishes',
    target: 'const waitFlag = operation === 1 || operation === 2 || operation === 5 || operation === 6;',
    replacement: 'const waitFlag = operation === 1 || operation === 2 || operation === 6;',
  },
  {
    id: 'p9h.cg-oob-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'cgtable/intlist',
    description: 'CGTABLE member-0 delegates to intlist dispatcher 0x55d3d0; out-of-bounds indexed writes are skipped by bound leaf 0x560da0 and reach the handled success tail, not an undefined throw',
    target: 'if (idx < 0 || idx >= count) return 0;',
    replacement: 'if (idx < 0 || idx >= count) return args.length ? undefined : 0;',
  },
  {
    id: 'p9h.cg-set-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'cgtable/intlist',
    description: 'An in-bounds CGTABLE indexed set stores the raw dword and completes handled (success tail, zero result); returning undefined throws in the VM command form',
    target: '          return 0;\n        }\n        return state.cgFlags.get(idx) ?? 0;',
    replacement: '          return undefined;\n        }\n        return state.cgFlags.get(idx) ?? 0;',
  },
  {
    id: 'p9h.cg-bitset-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'cgtable/intlist',
    description: 'CGTABLE bit-view indexed sets recursively use the intlist dispatcher 0x55d3d0 success tail; returning undefined throws instead of the handled zero result',
    target: '            setBit(idx, n(0) | 0);\n            persist();\n            return 0;',
    replacement: '            setBit(idx, n(0) | 0);\n            persist();\n            return undefined;',
  },
  {
    id: 'p9h.cg-bitset-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'cgtable/intlist',
    description: 'Dropping the bit-view indexed store leaves the flag word unchanged across save/reload; the set must write the bit word before persisting',
    target: 'setBit(idx, n(0) | 0);',
    replacement: 'void n(0);',
  },
  {
    id: 'p9h.sweep-excall-snapshot-off',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'tools/corpus-sweep',
    description: 'EXCALL system scenes never reach pageInput and free objects before the end snapshot; skipping the decision-point snapshot makes EXCALL WebGL validation vacuous again (0 snapshots)',
    target: 'if (isExcall) takeWebGlSnapshot(`${scene}@decision${group}`);',
    replacement: 'if (false) takeWebGlSnapshot(`${scene}@decision${group}`);',
  },
  {
    id: 'p9g.excall-guard-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/guard',
    description: 'EXCALL dispatcher guard 0x54d085..0x54d096 (allocated byte [eax+0x868] clear -> success tail 0x54d3ff) must hold stage dispatches only while unallocated; inverting it dispatches objects on a freed stage and blocks them once allocated (65.4)',
    target: '(member === 1 || member === 2) && state.excallAllocated === false',
    replacement: '(member === 1 || member === 2) && state.excallAllocated === true',
  },
  {
    id: 'p9g.excall-guard-member2-only',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/guard',
    description: 'The native guard precedes every stage route (members 1 and 2 both funnel to 0x566580 at 0x54d195/0x54d1c7); guarding only member 2 lets unallocated front-stage touches dispatch on freed maps',
    target: '(member === 1 || member === 2) && state.excallAllocated === false',
    replacement: '(member === 2) && state.excallAllocated === false',
  },
  {
    id: 'p9g.excall-guard-return-one',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/guard',
    description: 'The guard jumps to the success tail with the result slot at its zero default (mov al,1 at 0x54d3ff, no store); returning 1 pollutes the slot script reads back as a hit/count',
    target: 'faulted here (`65.0...93.-1.30.38`) before this guard.\n      return 0;',
    replacement: 'faulted here (`65.0...93.-1.30.38`) before this guard.\n      return 1;',
  },
  {
    id: 'p9g.excall-allocated-object-skip',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/object',
    description: 'Once allocated (65.4) the member-2 route reaches the stage dispatcher 0x566580 (call at 0x54d1ba); short-circuiting it to 0 drops every EXCALL object create/query in system menus',
    target: 'if ((member === 1 || member === 2) && path[2] === 2)\n      return state.objectCommand({...command, path});',
    replacement: 'if ((member === 1 || member === 2) && path[2] === 2)\n      return 0;',
  },
  {
    id: 'p9g.excall-allocated-world-skip',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/world',
    description: 'Allocated EXCALL world_list (member 8) must reach 0x56e560 via worldCommand on pages 651/652; returning 0 directly leaves menus without their world layers',
    target: 'return state.worldCommand(650 + member, 8, [650 + member, ...path.slice(2)], args);',
    replacement: 'return 0;',
  },
  {
    id: 'p9g.mask-unknown-op-undefined',
    file: 'src/engines/siglus/command-router.ts',
    area: 'mask/intevent',
    description: 'Mask dispatcher 0x560a20 funnels unknown ops into intevent leaf 0x55db90 whose default logs sev2 (0xa51234) and reaches success tail 0x55de77; returning undefined throws Unsupported in the VM',
    target: 'an unsupported throw.\n    return 0;',
    replacement: 'an unsupported throw.\n    return undefined;',
  },
  {
    id: 'p9g.mask-op0-no-install',
    file: 'src/engines/siglus/command-router.ts',
    area: 'mask/intevent',
    description: 'Mask x_eve/y_eve set (op 0) installs the one-shot event through leaf 0x55db90 (stores at 0x55db90 entry channels +0xb8/+0xe4); disabling the install branch leaves mask animations frozen at their base offset',
    target: 'if (duration + waitDelay > 0 && !state.skipping) {',
    replacement: 'if (false) {',
  },
  {
    id: 'p9g.effect-channel-return-one',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effect/handler',
    description: 'Effect handler 0x54e240 out-of-range/default channels reach the success tail 0x54e82f with the result slot untouched (0); returning 1 reports a phantom active channel to scripts',
    target: 'if (prop < 0) return 0;',
    replacement: 'if (prop < 0) return 1;',
  },
  {
    id: 'p9g.effect-unknown-op-undefined',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effect/intevent',
    description: 'Effect intevent channels delegate to leaf 0x55db90; unknown ops take the sev2-log default (0xa51234 at 0x55de4a) to success tail 0x55de77. Returning undefined throws instead of the handled zero result',
    target: 'slot untouched. Unknown ops (e.g. 6) are handled no-ops (0).\n    return 0;',
    replacement: 'slot untouched. Unknown ops (e.g. 6) are handled no-ops (0).\n    return undefined;',
  },
  {
    id: 'p9g.effect-set-no-base-store',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'effect/intevent',
    description: 'Intevent set (op 0/7) overwrites the base prop (+0x04) with the target (leaf stores at 0x55dc06..0x55dc48) so a finished one-shot evaluates back to the target; dropping the store snaps back to the stale base',
    target: 'slot.props.set(prop, target);',
    replacement: 'void target;',
  },
  {
    id: 'p9g.intobject-op6-undefined',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/intevent',
    description: 'siglusRunObjectIntEvent mirrors leaf 0x55db90: ops outside the cmp chain (0/7,1/8,2/9,3,4,10,5) sev-log at 0x55de52 and succeed at 0x55de77 with result 0; returning undefined surfaces as an unsupported throw',
    target: 'never an unsupported throw.\n  return 0;',
    replacement: 'never an unsupported throw.\n  return undefined;',
  },
  {
    id: 'p9g.intobject-op6-clears-event',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/intevent',
    description: 'The leaf default only logs; it never touches the running event (loop_type +0x20 unchanged). Clearing the event on unknown ops kills in-flight object animations the script never ended',
    target: 'never an unsupported throw.\n  return 0;',
    replacement: 'never an unsupported throw.\n  events.delete(key);\n  return 0;',
  },
  {
    id: 'p9g.offset-op-default-undefined',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'object/rep-intevent',
    description: 'x_rep/y_rep indexed events share leaf 0x55db90 via receiver 0x55dea0; unknown ops take the log default to the success tail. Returning undefined throws in the VM instead of the handled zero result',
    target: 'if (operation !== 0 && operation !== 7) return 0;',
    replacement: 'if (operation !== 0 && operation !== 7) return undefined;',
  },
  {
    id: 'p9t.excall-prop-guard-undefined',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'EXCALL dispatcher guard 0x54d085..0x54d096 -> success tail 0x54d3ff precedes property access too: unallocated stage-object reads must yield the zero result slot and writes must echo without storing. Returning undefined records unhandled-property telemetry (tsukikana _03_sl_common -> _00grp:814)',
    target: "!state.systemObjects\n    )\n      return value === undefined ? 0 : value;",
    replacement: "!state.systemObjects\n    )\n      return undefined;",
  },
  {
    id: 'p9t.excall-prop-guard-read-value',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'Guard reads take the success tail with the result slot untouched (0); returning the (absent) write value pushes undefined into script reads of transparency/x/layer on a freed stage',
    target: "(list === 1 || list === 2) &&\n      array === 2 &&\n      !state.excallAllocated",
    replacement: "(list === 1 || list === 2) &&\n      array === 2 &&\n      !state.excallAllocated && value !== undefined || (list === 1 || list === 2) && array === 2 && !state.excallAllocated && value === undefined && false",
  },
  {
    id: 'p9t.excall-prop-guard-front-only',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'The guard precedes both stage routes (member 1 at 0x54d1c7 and member 2 at 0x54d195 -> 0x566580); guarding only the front page leaves back-page (65.2...) property touches unhandled',
    target: "(list === 1 || list === 2) &&\n      array === 2 &&",
    replacement: "(list === 1) &&\n      array === 2 &&",
  },
  {
    id: 'p9t.excall-prop-guard-syscall-broken',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'A live system call (systemCallActive) bypasses the unallocated guard in siglusObjectAddress and materializes EXCALL pages on demand; dropping that term makes syscom-menu object writes guarded echoes that store nothing',
    target: 'if (!state.excallAllocated && !state.systemCallActive && !state.systemObjects) return;',
    replacement: 'if (!state.excallAllocated && !state.systemObjects) return;',
  },
  {
    id: 'p9t.excall-prop-guard-inverted',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'The guard keys on the allocated flag byte [eax+0x868] being clear (0x54d089 cmp 0); inverting it blocks allocated EXCALL property writes and lets unallocated touches fall through unhandled',
    target: "!state.excallAllocated &&\n      !state.systemCallActive",
    replacement: "state.excallAllocated &&\n      !state.systemCallActive",
  },
  {
    id: 'p9t.excall-prop-guard-array',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'excall/property-guard',
    description: 'Stage object lists are member 2 (path[2]===2 -> 0x566580 object receiver); keying the guard on member 3 lets unallocated object-property touches escape to the unhandled recorder',
    target: "array === 2 &&\n      !state.excallAllocated",
    replacement: "array === 3 &&\n      !state.excallAllocated",
  },
  {
    id: 'p9t.g00-height-cap-restored',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'Native G00 loaders 0x6f1150/0x6f1270 store u16 dims unchecked (movzx at 0x6f13a3/0x6f13a9); restoring a 16384 height cap rejects legal tall type-2 atlases (1920x17280 = 16 stacked cuts)',
    target: 'if (width <= 0 || height <= 0 || width * height > 67_108_864)',
    replacement: 'if (width <= 0 || height <= 0 || height > 16384 || width * height > 67_108_864)',
  },
  {
    id: 'p9t.g00-width-cap-restored',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'There is no per-axis width cap natively either; restoring width > 16384 rejects wide single-cut atlases the loader accepts',
    target: 'width * height > 67_108_864',
    replacement: 'width > 16384 || width * height > 67_108_864',
  },
  {
    id: 'p9t.g00-pixel-cap-lowered',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'The validator bound is the decoder pixel cap (g00.ts pixelBytes 67,108,864 px); lowering it below a shipped tall atlas product (1920*17280) rejects decodable data',
    target: 'width * height > 67_108_864',
    replacement: 'width * height > 16_777_216',
  },
  {
    id: 'p9t.g00-pixel-cap-strict',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'pixelBytes rejects only products strictly greater than 67,108,864 (width*height > cap throws); a >= bound rejects atlases sitting exactly at the cap the decoder accepts',
    target: 'width * height > 67_108_864',
    replacement: 'width * height >= 67_108_864',
  },
  {
    id: 'p9t.g00-zero-width-passed',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'Zero width is invalid G00 data (decoder pixelBytes throws for width<=0); relaxing to width<0 lets a zero-width header pass validation',
    target: 'if (width <= 0 || height <= 0 || width * height > 67_108_864)',
    replacement: 'if (width < 0 || height <= 0 || width * height > 67_108_864)',
  },
  {
    id: 'p9t.g00-zero-height-passed',
    file: 'tools/siglus-corpus-sweep.mjs',
    area: 'assets/g00-validator',
    description: 'Zero height is invalid G00 data (decoder pixelBytes throws for height<=0); relaxing to height<0 lets a zero-height header pass validation',
    target: 'if (width <= 0 || height <= 0 || width * height > 67_108_864)',
    replacement: 'if (width <= 0 || height < 0 || width * height > 67_108_864)',
  },
  {
    id: 'p9s.ready-missing-rethrows',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-ready-missing',
    description: 'Native branch-open 0x611200 false -> play leaf je 0x60dcf9 cleanup tail: awaited readyBgm on an unshipped Gameexe track (SSR bgm134 template entries) must resolve silently; rethrowing faults the $bgm.ready dispatch (member 16/17)',
    target:
      "if (!(error instanceof MissingSiglusSoundError)) throw error;\n      if (this.preparedBgm?.name.toLowerCase() === name.toLowerCase()) this.preparedBgm = undefined;",
    replacement:
      "throw error;\n      if (this.preparedBgm?.name.toLowerCase() === name.toLowerCase()) this.preparedBgm = undefined;",
  },
  {
    id: 'p9s.ready-missing-keeps-stale',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-ready-missing',
    description: 'A failed ready of the same name must drop the stale prepared branch, otherwise restore/resume replays it at the missing track cursor; disabling the clear keeps bgmCheckpoint ready after the file vanished',
    target:
      'if (this.preparedBgm?.name.toLowerCase() === name.toLowerCase()) this.preparedBgm = undefined;',
    replacement:
      'if (false) this.preparedBgm = undefined;',
  },
  {
    id: 'p9s.restore-missing-rethrows',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-restore-missing',
    description: 'Checkpoints captured while a missing track load was pending name an unshipped file; native loader open-false restores silence. Rethrowing in the plain-loop restore branch faults save loading',
    target:
      "// open (0x611200 false) restores silence, not a fault.\n        if (!(error instanceof MissingSiglusSoundError)) throw error;",
    replacement: "// open (0x611200 false) restores silence, not a fault.\n        throw error;",
  },
  {
    id: 'p9s.restore-resume-stale-guard',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-restore-missing',
    description: 'Resume-delay restore must only consume a prepared branch whose name matches the checkpoint; taking any prepared branch replays the previous track at the missing track resume cursor',
    target:
      "// tail 0x60dcf9); never replay a differently-named stale branch.\n      const track =\n        this.preparedBgm?.name.toLowerCase() === checkpoint.name.toLowerCase()\n          ? this.preparedBgm\n          : undefined;",
    replacement:
      "// tail 0x60dcf9); never replay a differently-named stale branch.\n      const track =\n        true\n          ? this.preparedBgm\n          : undefined;",
  },
  {
    id: 'p9s.prefetch-missing-rethrows',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-prefetch-missing',
    description: 'Speculative prefetch of unshipped BGM/SE assets is silent (native open-false cleanup); rethrowing MissingSiglusSoundError faults the scene-runner preload path for template BGM entries',
    target:
      "// entry with no file, or a BGM_LIST.dbs template row) is silent,\n      // mirroring the native branch-open false -> cleanup-tail path.\n      if (!(error instanceof MissingSiglusSoundError)) throw error;",
    replacement:
      "// entry with no file, or a BGM_LIST.dbs template row) is silent,\n      // mirroring the native branch-open false -> cleanup-tail path.\n      throw error;",
  },
  {
    id: 'p9s.losound-generic-error',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-ready-missing',
    description: 'Missing sound files raise the dedicated MissingSiglusSoundError so awaited ready/restore/prefetch can distinguish absence from decode corruption; a generic Error escapes every tolerance catch',
    target: "throw new MissingSiglusSoundError(`Missing Siglus sound ${path}`);",
    replacement: "throw new Error(`Missing Siglus sound ${path}`);",
  },
  {
    id: 'p9s.bgm-table-regex-case',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-table',
    description: 'Gameexe BGM registrations are exactly BGM.<digits> keys (case-sensitive scan); a case-insensitive regex admits lowercase bgm.nnn junk keys into the track table',
    target: "if (!/^BGM\\.\\d+$/.test(key)) continue;",
    replacement: "if (!/^bgm\\.\\d+$/i.test(key)) continue;",
  },
  {
    id: 'p9s.bgm-table-name-field',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-table',
    description: 'The track name is Gameexe field 0 (display name quoted), while field 1 is the file stem; keying the table by field 1 merges distinct tracks sharing a file and loses the script-visible name',
    target: "const name = value.split('\"')[1]?.toLowerCase();",
    replacement: "const name = value.split(',')[1]?.split('\"')[1]?.toLowerCase();",
  },
  {
    id: 'p9s.hasbgmtrack-always',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-table',
    description: 'hasBgmTrack gates the music-room listened record to Gameexe-registered tracks; always-true records BGM_LIST.dbs template rows (BGM37/91/100...) that were never playable',
    target: 'return this.bgmTable.has(name.toLowerCase());',
    replacement: 'return true;',
  },
  {
    id: 'p9s.bgmrange-loopneg-zero',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-range',
    description: 'Gameexe loop end -1 means loop to the decoded duration (whole-track loop); mapping it to 0 collapses loopEnd and silences the tail of every -1 track (SSR template entries bgm101 etc.)',
    target: 'const loopEnd = end < 0 ? duration : Math.min(duration, end / sourceRate);',
    replacement: 'const loopEnd = end < 0 ? 0 : Math.min(duration, end / sourceRate);',
  },
  {
    id: 'p9s.composite-pattern-default',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-spec',
    description: 'Composite layer pattern defaults to cut 0 when omitted (and explicit +0 parses to 0); defaulting to 1 selects the wrong cut for patternless layers in shipped specs like CG_MR18_BASE|...|cg_mr18_face2(0,0,+0)',
    target: 'pattern: Number(layer[4] ?? 0),',
    replacement: 'pattern: Number(layer[4] ?? 1),',
  },
  {
    id: 'p9s.graphic-missing-throws',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/missing-asset',
    description: 'Native album load 0x636220 returns an empty album for missing G00 assets, so siglusObjectGraphic yields undefined; rethrowing faults scenes referencing unshipped graphics (ny_effects _ny_ef01)',
    target: 'if (error instanceof MissingSiglusImageError) return undefined;',
    replacement: 'if (error instanceof MissingSiglusImageError) throw error;',
  },
  {
    id: 'p9s.mask-missing-throws',
    file: 'src/engines/siglus/display-masks.ts',
    area: 'graphics/missing-mask',
    description: 'A missing mask graphic keeps the slot entry (name updated, position retained, no url) so the sprite stays DOM-owned; skipping the tolerant branch rethrows and faults ny_effects mask sets',
    target: 'if (error instanceof MissingSiglusImageError) {',
    replacement: 'if (error instanceof MissingSiglusImageError && slot < 0) {',
  },
  {
    id: 'p9ab.composite-layer-neg-clamp',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/composite-cut-clamp',
    description: 'Composite layer cuts clamp into [0, count-1] before drawing (1.1.102.1 0x6c4bae): angel-beats _sc_bs_com first-appearance specs carry face pattern -1 (yr0101_f(0, 0, -1)); dropping the lower clamp feeds cut -1 to the frame loader instead of cut 0',
    target: 'pattern = Math.max(0, Math.min(pattern, resource.count - 1));',
    replacement: 'pattern = Math.min(pattern, resource.count - 1);',
  },
  {
    id: 'p9ab.object-graphic-neg-guard',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/negative-pattern',
    description: 'A negative pattern on a non-composite graphic resolves undefined without consulting the loader; weakening the guard to <-1 lets pattern -1 probe split files and load the base atlas as a phantom frame',
    target: 'if (pattern < 0 && !compositeLayer) return;',
    replacement: 'if (pattern < -1 && !compositeLayer) return;',
  },
  {
    id: 'p9ab.graphic-cutcount-missing',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/cut-count',
    description: 'siglusGraphicCutCount resolves 0 for a missing G00 (native empty album 0x636220) so script-side loops over cuts terminate; rethrowing faults bare-entry scenes whose first-appearance body names are unshipped (bs2_kn0901)',
    target: 'if (error instanceof MissingSiglusImageError) return 0;',
    replacement: 'if (error instanceof MissingSiglusImageError) throw error;',
  },
  {
    id: 'p9ab.composite-missing-layer',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/composite-missing-layer',
    description: 'Any missing composite layer voids the whole composition (native album semantics): skipping the layer instead renders a partial portrait missing its face/body layer under the short bare-entry names angel-beats builds',
    target: 'if (!frame) return undefined;',
    replacement: 'if (!frame) continue;',
  },
  {
    id: 'p9ab.composite-cutcount-one',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/cut-count',
    description: 'Composite specifications report exactly one composed cut without a loader lookup; reporting 0 breaks script loops that query pattern counts on _sc_bs_com specs (bs2_kn0101|bs2_kn0101_f(0, 0, 0))',
    target: 'if (isCompositeGraphic(name)) return 1;',
    replacement: 'if (isCompositeGraphic(name)) return 0;',
  },
  {
    id: 'p9ab.split-pattern-pad',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/split-file',
    description: 'Split-file candidates are probed as <name>___NNN with a 3-digit zero pad; padding to 2 digits misses shipped split cuts (evcm_17_base___005) and falls through to a missing base atlas',
    target: "const split = `${name}___${String(pattern).padStart(3, '0')}`;",
    replacement: "const split = `${name}___${String(pattern).padStart(2, '0')}`;",
  },
  {
    id: 'p9ab.pixel-channel-bounds',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/pixel-channel',
    description: 'siglusGraphicPixelChannel returns 0 on the frame boundary (x == width is outside): angel-beats map spots pixel-sample frames via commands 101-103 and an off-by-one reads the next row as a hit',
    target: 'if (ix < 0 || iy < 0 || ix >= graphic.width || iy >= graphic.height) return 0;',
    replacement: 'if (ix < 0 || iy < 0 || ix > graphic.width || iy >= graphic.height) return 0;',
  },
  {
    id: 'p9ab.g00-buffer-missing-swallow',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/g00-buffer',
    description: 'siglusSetG00Buffer keeps the slot for live resources (0x5d1050) but tolerates a missing graphic by dropping the slot; inverting the guard throws on missing assets while swallowing real decode corruption',
    target: 'if (!(error instanceof MissingSiglusImageError)) throw error;',
    replacement: 'if (error instanceof MissingSiglusImageError) throw error;',
  },
  {
    id: 'p9ab.composite-space-strip',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-spec',
    description: 'Native 0x6bc150 removes every U+0020 before splitting a composite spec on |; stripping only double spaces keeps stray spaces in layer names (angel-beats specs are written "(0, 0, -1)" with single spaces)',
    target: ".replaceAll(' ', '')",
    replacement: ".replaceAll('  ', '')",
  },
  {
    id: 'p9ab.composite-explicit-dim-swap',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-spec',
    description: 'An explicit (W,H) composite prefix parses width from field 1 and height from field 2; swapping them transposes every explicitly-sized composition',
    target: '{width: Number(explicitMatch[1]), height: Number(explicitMatch[2])}',
    replacement: '{width: Number(explicitMatch[2]), height: Number(explicitMatch[1])}',
  },
  {
    id: 'p9ab.composite-layout-base',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-layout',
    description: 'Without an explicit size the base layer draws at its own dx/dy while later layers offset by the base center; dropping the base special case shifts every portrait body by (centerX-frame.x, centerY-frame.y)',
    target: 'drawX: !explicitDim && idx === 0 ? dx : dx + baseCenterX + frame.x - frame.centerX,',
    replacement: 'drawX: dx + baseCenterX + frame.x - frame.centerX,',
  },
  {
    id: 'p9ab.input-op7-every-key',
    file: 'src/engines/siglus/input-state.ts',
    area: 'input/aggregate-op7',
    description: 'Confirm is_up (op 7) is a conjunction over the mouse and EVERY confirm key (1.1.80.7/1.1.102.x 0x530330): angel-beats title/map loops gate click branches on 86.0.7, so some() instead of every() reports is_up while X is still held',
    target: 'keys.every((vk) => reader.virtualKeyState(vk, 7) === 1)',
    replacement: 'keys.some((vk) => reader.virtualKeyState(vk, 7) === 1)',
  },
  {
    id: 'p9rf.pen-offset-two-arg',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/pen-offset-151',
    description: 'Global 151 aliases mwnd 84 (1.1.141.3 stub 0x551504 stores 0x54; leaf 0x554c3c): exactly 2 args set the pen offset, 0 args reset it, other arities are handled no-ops. Gating the set on 1 arg instead makes fortune scenes (151 exercised) lose their 2-arg pen positioning',
    target: "else if (args.length === 2) state.display.setMwndPenOffset?.(n(0) | 0, n(1) | 0);",
    replacement: "else if (args.length === 1) state.display.setMwndPenOffset?.(n(0) | 0, n(1) | 0);",
  },
  {
    id: 'p9rf.savepoint-check-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/savepoint-exists-112',
    description: 'Global 112 (leaf 0x550e29) reports whether a checkpoint savepoint is stored; inverting the boolean makes rikka/fortune savepoint-gated branches take the wrong path in both states',
    target: 'return Number(Boolean(state.savePoint));',
    replacement: 'return Number(!state.savePoint);',
  },
  {
    id: 'p9rf.savepoint-clear-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/savepoint-clear-113',
    description: 'Global 113 (leaf 0x550e1f) clears the stored savepoint; self-assigning instead leaves a stale checkpoint that global 112 then reports as present after a clear',
    target: 'state.savePoint = undefined;',
    replacement: 'state.savePoint = state.savePoint;',
  },
  {
    id: 'p9rf.selpoint-check-always',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/selpoint-check-110',
    description: 'Global 110 check_selpoint (leaf 0x550ea2) is 1 only when a selection save exists; >= 0 reports 1 unconditionally, breaking backlog-jump guards in both titles',
    target: 'return Number(state.selectionSaves.length > 0);',
    replacement: 'return Number(state.selectionSaves.length >= 0);',
  },
  {
    id: 'p9rf.message-window-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/message-window-116',
    description: 'Global 116 (leaf 0x551305) returns the current message window index verbatim; returning 0 misaddresses every multi-window script query in rikka/fortune scenes',
    target: 'return state.display.messageWindow;',
    replacement: 'return 0;',
  },
  {
    id: 'p9rf.scene-name-empty',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/scene-name-131',
    description: 'Global 131 (leaf 0x550d5a) returns the executing scene name; returning empty breaks gallery/menu scenes that branch on their caller scene (fortune _extra_music form)',
    target: 'return command.scene;',
    replacement: "return '';",
  },
  {
    id: 'p9rf.day-change-hook-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/savepoint-36-day-hook',
    description: 'Global 36 captures the checkpoint savepoint, and only the __sys_day_change scene first resets day objects (beginDayObjects); inverting the scene guard resets day objects on ordinary saves and skips the reset on the day-change save (fortune exercised form)',
    target: "if (command.scene === '__sys_day_change') state.beginDayObjects();",
    replacement: "if (command.scene !== '__sys_day_change') state.beginDayObjects();",
  },
  {
    id: 'p9rf.last-selection-empty',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/last-selection-162',
    description: 'Global 162 (leaf 0x551acb) returns the last selection message text; returning empty erases the text both titles echo after a selection',
    target: 'return state.lastSelectionMessage;',
    replacement: "return '';",
  },
  {
    id: 'p9rf.clear-history-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/clear-history-118',
    description: 'Global 118 (leaf 0x5516e8) clears the message backlog history; reading the method length instead leaves stale history visible after a clear in scene-reset paths',
    target: 'state.clearHistory();',
    replacement: 'state.clearHistory.length;',
  },
  {
    id: 'p9rf.font-futoku-default',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/font-futoku-get',
    description: 'EXCALL get_font_futoku (65.13.92, 0x54d24e dispatch) defaults to -1 when unset; defaulting to 0 makes fortune config scenes read a cleared futoku override as explicitly off',
    target: 'return font.bold ?? -1;',
    replacement: 'return font.bold ?? 0;',
  },
  {
    id: 'p9rf.joypad-reset-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/joypad-override-reset',
    description: 'EXCALL joypad override op 99 resets the override to -1 (unset sentinel, 65.13.100 default); resetting to 0 pins joypad mode 0 after a reset in fortune system scenes',
    target: 'state.excallJoypadModeOverride = operation === 98 ? n(0) | 0 : -1;',
    replacement: 'state.excallJoypadModeOverride = operation === 98 ? n(0) | 0 : 0;',
  },
  {
    id: 'p9rf.se-stop-default-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'audio/se-stop-default-fade',
    description: 'SE stop (root 45 member 7, native 0x564f98) uses a 100 ms fade when no positional arg is given (named-only al0 form); defaulting to 0 cuts the fade on nameless SE stops both titles issue',
    target: "state.audio.stop('se', sePositional >= 1 ? Math.max(0, n(0)) : 100);",
    replacement: "state.audio.stop('se', sePositional >= 1 ? Math.max(0, n(0)) : 0);",
  },
  {
    id: 'p9rf.composite-plus-pattern',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-spec',
    description: 'Composite layer fields accept an optional sign on every integer (native 0x6bc150 parser); dropping + from the pattern group makes rikka ny_effects specs written "(0,0,+0)" fail to parse at all',
    target: "/^([^()]+?)(?:\\(\\s*([+-]?\\d+)\\s*,\\s*([+-]?\\d+)(?:\\s*,\\s*([+-]?\\d+))?(?:\\s*,\\s*blend\\s*=\\s*([+-]?\\d+))?\\s*\\))?$/;",
    replacement: "/^([^()]+?)(?:\\(\\s*([+-]?\\d+)\\s*,\\s*([+-]?\\d+)(?:\\s*,\\s*(-?\\d+))?(?:\\s*,\\s*blend\\s*=\\s*([+-]?\\d+))?\\s*\\))?$/;",
  },
  {
    id: 'p9rf.mwnd-extend-size',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd/extend-type-1-size',
    description: 'EXTEND_TYPE=1 windows fill the screen from WINDOW_POS (native test at 0x5e83a4; fortune 1920x1080 form): sizing from the pos itself instead of screen-pos collapses the message window to a 16x16 corner',
    target: 'extendType === 1 ? [Math.max(0, screenW - wx), Math.max(0, screenH - wy)] : [1906, 353];',
    replacement: 'extendType === 1 ? [Math.max(0, wx), Math.max(0, wy)] : [1906, 353];',
  },
  {
    id: 'p10ca.vm-form20-dispatch',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/string-receiver-form',
    description: 'Native slot dispatcher 0x680060 routes by the slot form dword ([ecx+4] at 0x68008d; form 0x14 -> 0x55e150 at 0x6800ec), so a form-20 string local holding int 0 still answers str.cnt (anemoi __ui_thumbnail_list:319-320). Dispatching only on the stored JS type throws Unsupported Siglus command 83.* in the gallery scene',
    target: "typeof receiver === 'string' || (form === 20 && !Array.isArray(receiver))",
    replacement: "typeof receiver === 'string'",
  },
  {
    id: 'p10ca.resource-casefold',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/resource-casefold',
    description: 'siglusResource keys the file map by the lowercased name (native loader 0x637c00 -> 0x636220 builds g00/<name> against the case-insensitive Windows FS); dropping the fold makes mixed-case script names (BS2_KN0101) miss shipped files',
    target: 'const key = name.toLowerCase();',
    replacement: 'const key = name;',
  },
  {
    id: 'p10ca.split-pad-width',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/split-cut-name',
    description: 'Split cuts probe the zero-padded ___NNN file (atlas___001.g00 for pattern 1); padding to 2 digits probes atlas___01.g00 and misses every shipped split set',
    target: "String(pattern).padStart(3, '0')",
    replacement: "String(pattern).padStart(2, '0')",
  },
  {
    id: 'p10ca.embedded-cut-guard',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/embedded-cut',
    description: 'embeddedCut only rewrites name___NNN to atlas cut N when the literal ___NNN file is absent; inverting the guard splits literal split files (atlas___002.g00) into atlas cut 2 and draws the wrong cel',
    target: 'if (files.has(`g00/${name.toLowerCase()}.g00`)) return;',
    replacement: 'if (!files.has(`g00/${name.toLowerCase()}.g00`)) return;',
  },
  {
    id: 'p10ca.composite-clamp-max',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/composite-clamp',
    description: 'Composite layers clamp the cut to [0, count-1] before drawing (native 1.1.102.1 0x6c4bae); dropping the upper clamp lets face(0,0,99) layers read past the atlas on direct-entry portrait composites',
    target: 'pattern = Math.max(0, Math.min(pattern, resource.count - 1));',
    replacement: 'pattern = Math.max(0, pattern);',
  },
  {
    id: 'p10ca.composite-negative-gate',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/composite-negative',
    description: 'Negative patterns are rejected for plain objects but clamped to cut 0 for composite layers (1.1.102.1 0x6c4bae; angel-beats bare-entry _f(0,0,-1) layers); gating all negatives drops every -1 composite face layer',
    target: 'if (pattern < 0 && !compositeLayer) return;',
    replacement: 'if (pattern < 0) return;',
  },
  {
    id: 'p10ca.missing-graphic-throws',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/missing-empty-album',
    description: 'Native album loader 0x636220 zeroes the album on lookup failure (test at 0x636347, mov [esi],0 at 0x6363a0), so siglusObjectGraphic yields undefined for unshipped graphics; rethrowing faults every ny_effects-style dev reference',
    target: 'if (error instanceof MissingSiglusImageError) return undefined;',
    replacement: 'if (error instanceof MissingSiglusImageError) throw error;',
  },
  {
    id: 'p10ca.missing-cutcount',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/missing-cutcount',
    description: 'siglusGraphicCutCount resolves 0 for a missing G00 (native empty album 0x636220) so script cut loops terminate; resolving 1 makes loops read a phantom cut 0 of unshipped atlases',
    target: 'if (error instanceof MissingSiglusImageError) return 0;',
    replacement: 'if (error instanceof MissingSiglusImageError) return 1;',
  },
  {
    id: 'p10ca.loose-shadow-guard',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/loose-shadow',
    description: 'Loose .bmp/.png loads (native 0x636220) apply only when no g00/<name>.g00 exists; dropping the negation lets a root loose file shadow the shipped G00 atlas',
    target: '!filesOf(state).has(`g00/${name.toLowerCase()}.g00`)',
    replacement: 'filesOf(state).has(`g00/${name.toLowerCase()}.g00`)',
  },
  {
    id: 'p10ca.loose-bmp-extension',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/loose-extensions',
    description: 'The loose-file branch accepts .bmp and .png names (native 0x636220 numbered/root loads); narrowing to .png makes shipped .bmp billboards (0008.bmp pattern) resolve to nothing',
    target: '/\\.(bmp|png)$/i.test(name) &&',
    replacement: '/\\.png$/i.test(name) &&',
  },
  {
    id: 'p10ca.g00buf-path-case',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'graphics/g00buf-path',
    description: 'G00BUF slot paths are stored case-folded (slot retention 0x5d1050 over the shared resource 0x637c00); keeping the raw case desyncs the slot path from siglusResource lookups for mixed-case buffer names',
    target: 'const buffer = {path: `g00/${name.toLowerCase()}.g00`, image: resourceOf(state, name)};',
    replacement: 'const buffer = {path: `g00/${name}.g00`, image: resourceOf(state, name)};',
  },
  {
    id: 'p10ca.is-composite-or',
    file: 'src/engines/siglus/text-layout.ts',
    area: 'graphics/composite-detect',
    description: 'A graphic is composite when it contains | OR ends in a parenthesized layer spec (native spec parse 0x6bc150 via lookup 0x635b60); requiring both misses single-layer parenthesized specs like face(0,0,7)',
    target: "trimmed.includes('|') ||",
    replacement: "trimmed.includes('|') &&",
  },
  {
    id: 'p10ca.bgm-table-case',
    file: 'src/engines/siglus/audio.ts',
    area: 'audio/bgm-table-casefold',
    description: 'Gameexe BGM table names fold to lowercase keys ("BGM01" -> bgm01) matching script bgm() calls; keeping raw case makes every shipped-game BGM row unfindable by its lowercase script name',
    target: "const name = value.split('\"')[1]?.toLowerCase();",
    replacement: "const name = value.split('\"')[1];",
  },
  {
    id: 'p10ca.g00-type4-empty',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00-type4',
    description: 'Native file-set leaf 0x6f1150 is an equality chain 0/1/2/3: type >= 4 loads as an empty resource (0 cuts); treating type 4 as type 0/1 data invents a phantom cut from the payload',
    target: 'if (type >= 4) {',
    replacement: 'if (type > 4) {',
  },
  {
    id: 'p10ca.g00-type2-negcount',
    file: 'src/formats/siglus/g00.ts',
    area: 'formats/g00-type2-count',
    description: 'Type-2 cut count is a signed int32 clamped at 0 (native 0x6f1186/0x6f11e7; <= 0 -> 0 cuts); using it raw underflows the payload start offset on corrupt/negative headers',
    target: 'const count = type === 2 ? Math.max(0, view.getInt32(5, true)) : 1;',
    replacement: 'const count = type === 2 ? view.getInt32(5, true) : 1;',
  },
  {
    id: 'p11r.capture-limit-layer',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/capture-limit',
    description: 'Capture limit is inclusive at the limit tuple (order == limit && layer <= limit layer, mirroring the DOM include in captureStage and the capture writer order 0x66ce20); making the layer arm exclusive drops at-limit sprites from the GL base',
    target: 'return order < limit[0] || (order === limit[0] && layer <= limit[1]);',
    replacement: 'return order < limit[0] || (order === limit[0] && layer < limit[1]);',
  },
  {
    id: 'p11r.capture-prune-children',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/capture-limit-nested',
    description: 'The GL capture limit prunes recursively so a child above the limit is excluded under a below-limit parent (DOM include parity); keeping children unpruned leaks above-limit nested sprites into captures',
    target: 'const kept = pruneForLimit(child);',
    replacement: 'const kept = child;',
  },
  {
    id: 'p11r.barrier-tuple-layer',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/hybrid-barrier-tuple',
    description: 'A GL sprite exactly at the barrier (order, layer) is at-or-above and withheld (comparator 0x6143c0 draw records); making the layer arm exclusive lets a same-tuple duplicate draw behind the DOM layer and vanish under it',
    target: 'return order > barrier[0] || (order === barrier[0] && layer >= barrier[1]);',
    replacement: 'return order > barrier[0] || (order === barrier[0] && layer > barrier[1]);',
  },
  {
    id: 'p11r.partition-index-arm',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/hybrid-barrier-sequence',
    description: 'GL-safe requires BOTH sequence position before the barrier and a strictly lower (order, layer) tuple (depth-first native sequence, comparator 0x6143c0); dropping the index arm draws below-tuple sprites that flatten after a DOM subtree',
    target: 'if (index < barrierIndex && tupleCmp < 0) glBelowBarrier.push(entry.object);',
    replacement: 'if (tupleCmp < 0) glBelowBarrier.push(entry.object);',
  },
  {
    id: 'p11r.quake-type-gate',
    file: 'src/engines/siglus/display-webgl-quakes.ts',
    area: 'webgl/quake-spec-type',
    description: 'GPU quake specs are only native types 0/1/2 plus steps (calc 0x60a3a0); accepting an unknown type invents a shader shake where the DOM quake must own the surface',
    target: 'if (spec.type !== 0 && spec.type !== 1 && spec.type !== 2) return undefined;',
    replacement: 'if (false) return undefined;',
  },
  {
    id: 'p11r.quake-uniforms-unsupported',
    file: 'src/engines/siglus/display-webgl-quakes.ts',
    area: 'webgl/quake-uniforms',
    description: 'Any quake entry without GPU parameters forces identity wipe-composite uniforms (the DOM animation owns the transform, display-quake retarget); evaluating the valid specs anyway double-shakes the composite',
    target: 'if (live.hasUnsupportedQuake || !live.specs.length) return SIGLUS_WIPE_IDENTITY_QUAKE;',
    replacement: 'if (!live.specs.length) return SIGLUS_WIPE_IDENTITY_QUAKE;',
  },
  {
    id: 'p11r.gan-unresolved',
    file: 'src/engines/siglus/display-webgl-masks-gan.ts',
    area: 'webgl/gan-ownership',
    description: 'A GAN without a loaded frame table (tick 0x69243c cannot resolve a frame) is not GPU-available, so it stays DOM-owned and forms the hybrid barrier at its tuple; forcing availability erases the barrier and lets the DOM builder skip its paint',
    target: 'ganAvailable = !!state?.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence))?.length;',
    replacement: 'ganAvailable = true;',
  },
  {
    id: 'p11r.mask-unresolved',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/mask-ownership',
    description: 'A masked sprite without a decoded mask graphic stays DOM-owned (CSS mask viewport, mask currents from eval leaf 0x5d3d40); unlocking it draws the sprite unmasked on GPU',
    target: 'if (object.mask !== undefined && assets?.maskAvailable !== true) return false;',
    replacement: 'if (object.mask !== undefined && assets?.maskAvailable !== true && false) return false;',
  },
  {
    id: 'p11r.finite-gan-boundary',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/gan-settle',
    description: 'A finite GAN settles exactly at its sequence total (tick 0x69243c rests on the last frame; looping wraps via idiv at 0x6924a7); keeping it live at the total schedules redundant rAF ticks forever at the boundary',
    target: 'else if (objectGanElapsed(gan, now) < total) {',
    replacement: 'else if (objectGanElapsed(gan, now) <= total) {',
  },
  {
    id: 'p11r.wipe-zero-duration',
    file: 'src/engines/siglus/display-webgl-wipes.ts',
    area: 'webgl/wipe-duration',
    description: 'A zero-duration wipe is an instant transition, not a GPU session (duration test at the progress leaf 0x630f6c); admitting it leaves a zombie session composited over the incoming page',
    target: 'if (duration <= 0 || startTime >= duration) return undefined;',
    replacement: 'if (duration < 0 || startTime >= duration) return undefined;',
  },
  {
    id: 'p11r.effect-range-start',
    file: 'src/engines/siglus/display-webgl-effects.ts',
    area: 'webgl/effect-range',
    description: 'Synthesized ranged slots store the begin order at prop 28 for the gate at 0x61fe60..0x61fea0; storing the end order collapses the range and drops every interior quad fold through compose leaf 0x637ef0',
    target: 'props.set(28, range.startOrder);',
    replacement: 'props.set(28, range.endOrder);',
  },
  {
    id: 'p11r.wipe-finish-present',
    file: 'src/engines/siglus/display-webgl-wipes.ts',
    area: 'webgl/wipe-finish',
    description: 'finishWipe settles at progress 1 and presents the incoming page (finish gate 0x630ff1); settling without the final present strands the canvas on a mid-wipe composite',
    target: "return settleSiglusWebGlWipe(state, 'finished', true);",
    replacement: "return settleSiglusWebGlWipe(state, 'finished', false);",
  },
  {
    id: 'p11r.childsort-descending',
    file: 'src/engines/siglus/display-webgl-zorder.ts',
    area: 'webgl/hybrid-childsort',
    description: 'Children of a childSortType 1 parent draw in descending z order before the (order, layer, slot) keys (comparator 0x6143c0); ascending z inverts the subtree in both GL and DOM fallback sets',
    target: '(childSortType === 1 ? (b.object.z ?? 0) - (a.object.z ?? 0) : 0) ||',
    replacement: '(childSortType === 1 ? (a.object.z ?? 0) - (b.object.z ?? 0) : 0) ||',
  },
  {
    id: 'p11r.int-event-boundary',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/int-event-settle',
    description: 'A mode-0 intEvent is finished (base current) once truncated elapsed minus delay reaches duration (eval leaf 0x5d3d40 mode-0 gate at 0x5d3d70); keeping the exact boundary live spins the dirty loop one tick past settle',
    target: '    if (t >= duration) return false;',
    replacement: '    if (t > duration) return false;',
  },
  {
    id: 'p10idle.int-event-invalid-mode-settled',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A finished intEvent latched to loop_type -1 (native 0x5d3d70) is settled, not a continuous loop',
    target: "  } else {\n    // Native eval leaf latches loop_type = -1 on finish (0x5d3d70);\n    // any value outside 0/1/2 is a settled event, not a loop.\n    return false;\n  }",
    replacement: "  } else {\n    return true;\n  }",
  },
  {
    id: 'p10idle.stage-effect-range-gate',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Ranged 38.* slot events outside the signed inclusive (order, layer) gate 0x61fe60..0x61fea0 do not fold any rendered record',
    target: '      if (!inRange) continue;',
    replacement: '      if (false) continue;',
  },
  {
    id: 'p10idle.alpha-zero-gate',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A fully transparent record (alphaByte 0) only ticks for alpha/GAN channels that can raise its alpha',
    target: '    alphaZero: alphaByte === 0,',
    replacement: '    alphaZero: false,',
  },
  {
    id: 'p10idle.empty-frames-unrendered',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Empty/missing frames are unrendered and cannot keep the rAF loop alive',
    target: '  const ownVisual = weatherLive || hasRect || domVisual || hasGeometry;',
    replacement: '  const ownVisual = weatherLive || hasRect || domVisual || hasGeometry || true;',
  },
  {
    id: 'p10idle.no-frames-pattern-filter',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'When no frame exists in the whole table, pattern/geometry channels cannot draw pixels and must settle',
    target: "  if (!hasAnyFrame && !hasRectOrDom) return [];",
    replacement: "  if (!hasAnyFrame && !hasRectOrDom) return entries;",
  },
  {
    id: 'p10idle.clip-empty-subtree',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'An empty destination clip (0x6382c9 intersection gate) skips the record and subtree; only dstClip animation can open it',
    target: "        if (gate.clipEmpty) {\n          if (hasLiveClipChannel(node, at)) reasons.add('intEvents');\n          return;\n        }",
    replacement: "        if (false) {\n          if (hasLiveClipChannel(node, at)) reasons.add('intEvents');\n          return;\n        }",
  },
  {
    id: 'p10idle.offstage-gate',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Off-stage geometry (projection helper 0x703e30 corners outside the stage) only ticks for channels that can bring it on-stage',
    target: "(box.maxX <= 0 || box.minX >= dims.width || box.maxY <= 0 || box.minY >= dims.height);\n  const zeroAreaScale =",
    replacement: "false;\n  const zeroAreaScale =",
  },
  {
    id: 'p10idle.pattern-single-frame',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A one-frame patternCycle never changes its pattern index and settles',
    target: '    cycle.count > 1 &&',
    replacement: '    cycle.count > 0 &&',
  },
  {
    id: 'p10idle.pattern-nonpositive-duration',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A patternCycle with duration/interval <= 0 falls back to the base pattern and settles',
    target: "    cycle.duration > 0\n  ) {\n    out.push({reason: 'patternCycle', kind: 'pattern'});",
    replacement: "    cycle.duration >= 0\n  ) {\n    out.push({reason: 'patternCycle', kind: 'pattern'});",
  },
  {
    id: 'p10idle.weather-zero-particles',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Weather with zero particles (draw leaf 0x605f80 count gate at 0x605feb/0x605fee) draws nothing and settles',
    target: '    (Number(weather.params?.[0]) || 0) > 0',
    replacement: '    true',
  },
  {
    id: 'p10idle.gan-single-frame',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A one-frame loaded GAN table never changes its selected frame and settles',
    target: '      if (frames.length > 1 && total > 0) {',
    replacement: '      if (frames.length > 0 && total > 0) {',
  },
  {
    id: 'p10idle.gan-nonpositive-total',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A loaded GAN table with nonpositive total selects frame 0 statically (0x692440 jle) and settles',
    target: '      if (frames.length > 1 && total > 0) {',
    replacement: '      if (frames.length > 1 && total >= 0) {',
  },
  {
    id: 'p10idle.stage-effect-back-slot',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Back stage-effect slots 37.* / 65.2.* never reach the presenter front compose and must not schedule ticks',
    target: "  if (key.startsWith('70.') || key.startsWith('38.')) return true;",
    replacement: '  return true;',
  },
  {
    id: 'p10idle.stage-effect-excall-gate',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'EXCALL front slots 65.1.* apply only while allocated (native gate 0x62036b), not when excallAllocated is false',
    target: "  if (key.startsWith('65.1.')) return excallAllocated !== false;",
    replacement: "  if (key.startsWith('65.1.')) return true;",
  },
  {
    id: 'p10idle.mask-unused-filter',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A mask event on a slot no rendered object references cannot change the frame and settles',
    target: '  return !referenced || referenced.has(slot);',
    replacement: '  return true;',
  },
  {
    id: 'p10idle.snapshot-visible-skip',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Evaluated snapshot quads with visible === false are skipped by the composer and must not tick',
    target: "  if (quad.visible === false) {\n    return {\n      visible: false,",
    replacement: "  if (false) {\n    return {\n      visible: false,",
  },
  {
    id: 'p10idle.snapshot-alpha-skip',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Evaluated snapshot quads with alphaByte 0 only tick for alpha channels',
    target: '  const alphaZero = quadEffectiveAlphaByte(quad) === 0;',
    replacement: '  const alphaZero = false;',
  },
  {
    id: 'p10idle.stats-reasons-counter',
    file: 'src/engines/siglus/display-webgl.ts',
    area: 'webgl/idle-frame-precision',
    description: 'Each continuous present increments its per-channel diagnostic reason counters',
    target: '      for (const reason of continuousReasons) counts[reason] = (counts[reason] ?? 0) + 1;',
    replacement: '      for (const reason of continuousReasons) counts[reason] = counts[reason] ?? 0;',
  },
  {
    id: 'p10idle.stats-reasons-frozen',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/idle-frame-precision',
    description: 'The compositorStats reason breakdown is an independent frozen snapshot',
    target: '    continuousReasons: Object.freeze({...(state.webglContinuousReasons ?? {})}),',
    replacement: '    continuousReasons: {...(state.webglContinuousReasons ?? {})},',
  },
  {
    id: 'p10idle.wipe-stale-finished',
    file: 'src/engines/siglus/display-webgl-wipes.ts',
    area: 'webgl/idle-frame-precision',
    description: 'A wipe whose elapsed reached duration is settled by the 0x630ff1 finish gate even if finished is stale false',
    target: '      !candidate.finished &&\n      candidate.duration > 0 &&\n      candidate.elapsed < candidate.duration',
    replacement: '      true',
  },
  // --- p10churn (slice 06-eliminate-residual-drawObjects-dom-churn) ---
  {
    id: 'p10churn.leaf-gate',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'Only childless plain GL-owned sprites take the marker-only fast path; routing parent sprites there loses their DOM group fallback',
    target: 'if (webglOwned && !object.children && object.button === undefined && !object.movie) {',
    replacement:
      'if (webglOwned && Boolean(object.children) && object.button === undefined && !object.movie) {',
  },
  {
    id: 'p10churn.marker-sprite-name',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The minimal GL placeholder keeps the sprite-name marker the visibility sync resolves drawn names against',
    target: 'marker.dataset.siglusWebglSprite = object.name;',
    replacement: "marker.dataset.siglusWebglSprite = '';",
  },
  {
    id: 'p10churn.position-target-origin',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The marker position target records the frame placement origin so in-place moves and fallback restore position the sprite correctly',
    target:
      'targets.set(marker, {object, originX: placement.originX, originY: placement.originY});',
    replacement: 'targets.set(marker, {object, originX: 0, originY: 0});',
  },
  {
    id: 'p10churn.space-hide-deferred',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'Space-hide visibility is deferred on GL markers (tagStageSlot deferStyle) and applied only when the fallback viewport is materialised',
    target: 'const spaceHidden = tagStageSlot(marker, object, true);',
    replacement: 'const spaceHidden = tagStageSlot(marker, object, false);',
  },
  {
    id: 'p10churn.clip-deferred-wrapper',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'Destination clip/mask viewport creation is deferred into the fallback descriptor; dropping it loses clipPath/mask viewport on context loss',
    target: 'const clipLayer = destinationClipLayerOf(state, object, deferredOrigin);',
    replacement: 'const clipLayer = undefined;',
  },
  {
    id: 'p10churn.clip-stage-tags-transfer',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'When the deferred clip viewport materialises, root draw-order/object-id/space-hide tags move from the marker to the viewport like DOM mode',
    target: 'clipLayer.viewport.dataset[key] = marker.dataset[key];',
    replacement: 'void key;',
  },
  {
    id: 'p10churn.fallback-wrapper-cssText',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor rebuilds the exact absolute placement wrapper cssText deferred from the GL-owned build',
    target:
      'marker.style.cssText = `position:absolute;left:${fresh.placedX}px;top:${fresh.placedY}px;width:${frame.width}px;height:${frame.height}px;border:0;padding:0;background:none;pointer-events:none`;',
    replacement:
      "marker.style.cssText = `position:absolute;left:${fresh.placedY}px;top:${fresh.placedX}px;width:${frame.width}px;height:${frame.height}px;border:0;padding:0;background:none;pointer-events:none`;",
  },
  {
    id: 'p10churn.fallback-scale-filters',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor replays scale/rotate/color-filter/tone-curve DOM work deferred while GL owned the transformed sprite',
    target: 'applyObjectScaleOf(state, marker, object, [fresh.pivotX, fresh.pivotY]);',
    replacement: 'void fresh.pivotX;',
  },
  {
    id: 'p10churn.fallback-object-name',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor restores the data-siglus-object name marker the DOM-mode wrapper always carries',
    target: 'if (object.name) marker.dataset.siglusObject = object.name;',
    replacement: 'if (false) marker.dataset.siglusObject = object.name;',
  },
  {
    id: 'p10churn.fallback-blend-target',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'Blend modes on clipped sprites target the outer clip viewport (outside the transform) exactly like the DOM path',
    target: 'const blendTarget = clipLayer && !object.children ? clipLayer.viewport : marker;',
    replacement: 'const blendTarget = marker;',
  },
  {
    id: 'p10churn.fallback-position',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor replays object position offsets/pivot origin through applyObjectPosition',
    target: 'applyObjectPositionOf(state, marker, object, fresh.originX, fresh.originY);',
    replacement: 'applyObjectPositionOf(state, marker, object, 0, 0);',
  },
  {
    id: 'p10churn.fallback-source-clip',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor reapplies the texture-space sourceClip inset deferred from the GL-owned build',
    target:
      "        if (sourceBounds)\n          applyObjectClipOf(\n            state,\n            marker,\n            object,\n            'sourceClip',\n            sourceBounds,\n            frame.width,\n            frame.height,\n          );",
    replacement: '        if (sourceBounds) void sourceBounds;',
  },
  {
    id: 'p10churn.fallback-horizontal-motion',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor recreates the horizontal-motion WAAPI animation deferred while GL carried the movement',
    target:
      "        if (object.horizontalMotion) {\n          const {from, duration, delay, easing, started} = object.horizontalMotion;\n          const elapsed = Math.max(0, compositorClockNow(state, false) - started);\n          if (duration >= 0 && elapsed < duration + delay) {\n            const animation = marker.animate(\n              [\n                {translate: `${from - object.x}px 0px`, composite: 'add'},\n                {translate: '0px 0px', composite: 'add'},\n              ],\n              {duration, delay, easing: eventEasing(easing), fill: 'both'},\n            );\n            animation.currentTime = elapsed;\n          }\n        }",
    replacement: '        if (object.horizontalMotion) void object.horizontalMotion;',
  },
  {
    id: 'p10churn.fallback-opacity',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor replays leaf opacity/fade WAAPI work deferred while GL owned the sprite',
    target: 'applyLeafOpacityOf(state, marker, object, animate, deferredParentOpacity);',
    replacement: 'void animate;',
  },
  {
    id: 'p10churn.fallback-movement',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The fallback descriptor recreates the vertical movement tuple WAAPI animation deferred while GL owned the sprite',
    target:
      "        if (object.movement) {\n          const [target, time, delay, mode, start] = object.movement;\n          const elapsed =\n            object.movementStarted === undefined\n              ? 0\n              : Math.max(0, compositorClockNow(state, false) - object.movementStarted);\n          if (\n            (animate || object.movementStarted !== undefined) &&\n            time >= 0 &&\n            elapsed < time + delay\n          ) {\n            const animation = marker.animate(\n              [\n                {translate: `0px ${start}px`, composite: 'add'},\n                {translate: `0px ${target}px`, composite: 'add'},\n              ],\n              {duration: time, delay, easing: eventEasing(mode), fill: 'both'},\n            );\n            animation.currentTime = elapsed;\n          }\n        }",
    replacement: '        if (object.movement) void object.movement;',
  },
  {
    id: 'p10churn.prepare-register-descriptor',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The marker registers its deferred fallback descriptor together with the skipped graphic so restore replay runs',
    target: 'siglusRegisterWebGlSkippedGraphic(marker, frame as Graphic, prepareFallback);',
    replacement: 'siglusRegisterWebGlSkippedGraphic(marker, frame as Graphic);',
  },
  {
    id: 'p10churn.prepare-invocation',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'paintSkippedGraphic must invoke the deferred fallback descriptor before painting the canvas back',
    target: '    if (prepare) prepare();',
    replacement: '    if (false && prepare) prepare();',
  },
  {
    id: 'p10churn.prepare-consumed',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'Successful fallback paint consumes the skipped-graphic registration so repeated restores are no-ops',
    target: '  skippedDomGraphics.delete(element);',
    replacement: '  void element;',
  },
  {
    id: 'p10churn.prepare-canvas-position',
    file: 'src/engines/siglus/display-webgl-dom-skip.ts',
    area: 'webgl/dom-churn-zero',
    description:
      'The restored fallback canvas is absolutely positioned at the marker origin like siglusNode canvases',
    target: "    canvas.style.position = 'absolute';",
    replacement: '    void canvas;',
  },

  // --- Phase 10 slice 07: native wipe types parity ---
  {
    id: 'wipe07.type10-pattern-row',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Corrupt the native type-10 16-byte stack pattern row (0x62789b)',
    target:
      'const row = [255, 64, 192, 32, 96, 160, 128, 160, 192, 0, 224, 64, 128, 160, 96, 160];',
    replacement:
      'const row = [0, 64, 192, 32, 96, 160, 128, 160, 192, 0, 224, 64, 128, 160, 96, 160];',
  },
  {
    id: 'wipe07.type10-tile-clamp',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Clamp type-10 tile sizes to 64 instead of native 128 (tiler 0x650550)',
    target:
      'const tileW = Math.max(1, Math.min(128, opt(1, 0)));\n      const tileH = Math.max(1, Math.min(128, opt(2, 0)));\n      const row = [255, 64',
    replacement:
      'const tileW = Math.max(1, Math.min(64, opt(1, 0)));\n      const tileH = Math.max(1, Math.min(128, opt(2, 0)));\n      const row = [255, 64',
  },
  {
    id: 'wipe07.softness-transfer-va',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Mis-cite the anemoi softness transfer VA 0x629540',
    target: 'softnessTransferAnemoi: 0x629540,',
    replacement: 'softnessTransferAnemoi: 0x61c210,',
  },
  {
    id: 'wipe07.type10-row-va',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Swap type-10 and type-11 stack pattern row VAs',
    target: 'type10PatternRow: 0x62789b,',
    replacement: 'type10PatternRow: 0x6278e2,',
  },
  {
    id: 'wipe07.corpus-type-301',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Drop type 301 from the corpus wipe-type census',
    target: '  214, 220, 221, 230, 231, 240, 241, 242, 301, 900, 901,',
    replacement: '  214, 220, 221, 230, 231, 240, 241, 242, 302, 900, 901,',
  },
  {
    id: 'wipe07.type2-instant',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Route native wipe type 2 through the procedural/fallback path',
    target: 'if (type === 1 || type === 2) return Object.freeze({kind: \'instant\' as const});',
    replacement: 'if (type === 1) return Object.freeze({kind: \'instant\' as const});',
  },
  {
    id: 'wipe07.mode-blind',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Drop blind mode membership for corpus type 150',
    target: 'blind: Object.freeze([102, 150, 151, 152]),',
    replacement: 'blind: Object.freeze([102]),',
  },
  {
    id: 'wipe07.mode-scroll',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Drop scroll mode membership for corpus type 301',
    target: 'scroll: Object.freeze([200, 300, 301]),',
    replacement: 'scroll: Object.freeze([200, 300]),',
  },
  {
    id: 'wipe07.type50-direction',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Read type-50 direction from option[0] instead of native option[1]',
    target:
      'const direction = type === 50 || type === 230 || type === 231 ? opt(1, 0) : opt(0, 0);',
    replacement: 'const direction = type === 230 || type === 231 ? opt(1, 0) : opt(0, 0);',
  },
  {
    id: 'wipe07.type231-split-axis',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Force split/curtain types 230/231 onto the vertical axis',
    target: 'const vertical = (direction & 1) === 0;',
    replacement: 'const vertical = true;',
  },
  {
    id: 'wipe07.type301-undefined',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Drop native type 301 from the special transition family switch',
    target: '    case 230:\n    case 231:\n    case 300:\n    case 301: {',
    replacement: '    case 230:\n    case 231:\n    case 300: {',
  },
  {
    id: 'wipe07.type90-pattern-table',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Collapse 90/91/92 pattern table selection to a single table',
    target: 'const table = WIPE_PATTERN_TABLES[20 + ((type - 90) % 3)]!;',
    replacement: 'const table = WIPE_PATTERN_TABLES[20]!;',
  },
  {
    id: 'wipe07.type141-defined',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Drop quadrant-ramp variant type 141 from the switch',
    target: '    case 141:\n    case 142: {',
    replacement: '    case 142: {',
  },
  {
    id: 'wipe07.softness-negative',
    file: 'src/engines/siglus/wipe.ts',
    area: 'wipe/native-types',
    description: 'Map negative softness to 1 instead of native 0 (0x61c210 / 0x629540)',
    target: 'if (!Number.isFinite(option) || option <= 0) return 0;',
    replacement: 'if (!Number.isFinite(option) || option <= 0) return 1;',
  },
  {
    id: 'wipe07.slope-span',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Use 255 instead of native 254 as the mask softness slope span',
    target: 'slopeSpan: 254,',
    replacement: 'slopeSpan: 255,',
  },
  {
    id: 'wipe07.slope-sharp',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/wipes',
    description: 'Shift the sharp mask slope constant 255 -> 254',
    target: 'slopeAtSharp: 255,',
    replacement: 'slopeAtSharp: 254,',
  },
  // --- Phase 10 slice 08: D3D9 shader/blend/FBO-alpha/3D-projection fidelity ---
  {
    id: 'shader08.normal-alpha-factor',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Square NORMAL destination alpha by reusing SRC_ALPHA on alpha',
    target:
      '      GL_SRC_ALPHA,\n      GL_ONE_MINUS_SRC_ALPHA,\n      GL_FUNC_ADD,\n      GL_ONE,\n      GL_ONE_MINUS_SRC_ALPHA,',
    replacement:
      '      GL_SRC_ALPHA,\n      GL_ONE_MINUS_SRC_ALPHA,\n      GL_FUNC_ADD,\n      GL_SRC_ALPHA,\n      GL_ONE_MINUS_SRC_ALPHA,',
  },
  {
    id: 'shader08.add-alpha-factor',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Square ADD alpha coverage by using SRC_ALPHA instead of ONE',
    target:
      "'ADD',\n      1,\n      'SRCALPHA',\n      'ONE',\n      'ADD',\n      GL_SRC_ALPHA,\n      GL_ONE,\n      GL_FUNC_ADD,\n      GL_ONE,\n      GL_ONE,",
    replacement:
      "'ADD',\n      1,\n      'SRCALPHA',\n      'ONE',\n      'ADD',\n      GL_SRC_ALPHA,\n      GL_ONE,\n      GL_FUNC_ADD,\n      GL_SRC_ALPHA,\n      GL_ONE,",
  },
  {
    id: 'shader08.revsub-alpha-factor',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Use SRC_ALPHA for REVSUBTRACT alpha instead of coverage ONE',
    target:
      "'REVSUBTRACT',\n      2,\n      'SRCALPHA',\n      'ONE',\n      'REVSUBTRACT',\n      GL_SRC_ALPHA,\n      GL_ONE,\n      GL_FUNC_REVERSE_SUBTRACT,\n      GL_ONE,\n      GL_ONE,",
    replacement:
      "'REVSUBTRACT',\n      2,\n      'SRCALPHA',\n      'ONE',\n      'REVSUBTRACT',\n      GL_SRC_ALPHA,\n      GL_ONE,\n      GL_FUNC_REVERSE_SUBTRACT,\n      GL_SRC_ALPHA,\n      GL_ONE,",
  },
  {
    id: 'shader08.unpremultiply-shader',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Disable the FBO composite unpremultiply division in GLSL',
    target: 'if (uUnpremultiply && color.a > 0.0) color.rgb /= color.a;',
    replacement: 'if (uUnpremultiply && color.a > 0.0) color.rgb /= 1.0;',
  },
  {
    id: 'shader08.unpremultiply-helper',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Drop the alpha divide in the unpremultiply CPU oracle',
    target:
      '    siglusFloatToByte(texel[0] / 255 / a),\n    siglusFloatToByte(texel[1] / 255 / a),\n    siglusFloatToByte(texel[2] / 255 / a),',
    replacement:
      '    siglusFloatToByte(texel[0] / 255),\n    siglusFloatToByte(texel[1] / 255),\n    siglusFloatToByte(texel[2] / 255),',
  },
  {
    id: 'shader08.alpha-test-float',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Quantize alpha before the GREATEREQUAL threshold (old oracle bug)',
    target: 'if (refByte > 0 && alpha < refByte / 255) return null;',
    replacement: 'if (refByte > 0 && siglusFloatToByte(alpha) < refByte) return null;',
  },
  {
    id: 'shader08.effect-tone-adopt',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Stop adopting toneCurveNo (+0x84) when child is unset',
    target:
      'if ((baseTone === undefined || baseTone === -1) && overlay.toneCurveNo !== undefined) {',
    replacement: 'if (baseTone === -99 && overlay.toneCurveNo !== undefined) {',
  },
  {
    id: 'shader08.effect-blend-adopt',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Stop adopting blend (+0x98) when child is 0/NORMAL',
    target:
      'if ((baseBlend === undefined || baseBlend === 0) && overlay.blend !== undefined) {',
    replacement: 'if (baseBlend === -99 && overlay.blend !== undefined) {',
  },
  {
    id: 'shader08.tint-rate-screen',
    file: 'src/engines/siglus/webgl/shaders.ts',
    area: 'webgl/shaders',
    description: 'Overwrite colorRate instead of screen-blending it in 0x637ef0',
    target: 'out.colorRate = siglusScreenBlendEffectByte(dstRate, srcRate);',
    replacement: 'out.colorRate = srcRate;',
  },
  {
    id: 'composer08.composite-unpremultiply',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Do not unpremultiply the FBO texture on dst_clip group resolve',
    target: "        blend: 'NORMAL',\n        unpremultiply: true,",
    replacement: "        blend: 'NORMAL',\n        unpremultiply: false,",
  },
  {
    id: 'composer08.unpremultiply-state',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Drop the per-quad unpremultiply state flag',
    target: 'unpremultiply: item.unpremultiply === true,',
    replacement: 'unpremultiply: false,',
  },
  {
    id: 'composer08.group-clear-alpha',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Clear dst_clip FBOs opaque instead of transparent [0,0,0,0]',
    target: '    gl.clearColor(0, 0, 0, 0);\n    gl.clear(gl.COLOR_BUFFER_BIT);',
    replacement: '    gl.clearColor(0, 0, 0, 1);\n    gl.clear(gl.COLOR_BUFFER_BIT);',
  },
  {
    id: 'composer08.cull-disable',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Stop disabling face culling for mirrored/3D-tilted sprites',
    target:
      '    if (gl.CULL_FACE !== undefined) gl.disable(gl.CULL_FACE);\n    if (gl.DEPTH_TEST !== undefined) gl.disable(gl.DEPTH_TEST);\n    if (options.clear !== false) {',
    replacement:
      '    if (gl.DEPTH_TEST !== undefined) gl.disable(gl.DEPTH_TEST);\n    if (options.clear !== false) {',
  },
  {
    id: 'composer08.depth-disable',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Stop disabling depth test for painter-ordered stage draws',
    target:
      '    if (gl.DEPTH_TEST !== undefined) gl.disable(gl.DEPTH_TEST);\n    if (options.clear !== false) {',
    replacement: '    if (options.clear !== false) {',
  },
  {
    id: 'composer08.resolve-blend-adopt',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/composer',
    description: 'Ignore adopted overlay blend +0x98 in drawQuad',
    target: 'const blend = siglusBlendGlState(resolved.blend ?? 0);',
    replacement: 'const blend = siglusBlendGlState(item.blend ?? 0);',
  },
  {
    id: 'transform08.project-behind-w',
    file: 'src/engines/siglus/webgl/transforms.ts',
    area: 'webgl/transforms',
    description: 'Project w<0 points behind the eye instead of returning null',
    target: 'if (!(clip[3] > 0)) return null;',
    replacement: 'if (clip[3] === 0) return null;',
  },
  {
    id: 'transform08.record-tone-adopt',
    file: 'src/engines/siglus/webgl/transforms.ts',
    area: 'webgl/transforms',
    description: 'Stop adopting parent toneCurveNo when child is unset',
    target:
      '(child.toneCurveNo === undefined || child.toneCurveNo === -1) &&',
    replacement: '(child.toneCurveNo === -99) &&',
  },
  {
    id: 'transform08.record-blend-adopt',
    file: 'src/engines/siglus/webgl/transforms.ts',
    area: 'webgl/transforms',
    description: 'Stop adopting parent blend dword when child blend is 0/NORMAL',
    target:
      'const blend = childBlend === 0 && parent.blend !== undefined ? parent.blend : child.blend;',
    replacement: 'const blend = child.blend;',
  },
  // --- Phase 10 slice 09: WebGL2 VRAM & resource lifecycle hardening ---
  {
    id: 'vram09.tc-lazy-loss-invalidate',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A lazily detected context loss must invalidate every cache record before throwing so stale textures never survive restore',
    target:
      "    if (this.glLost()) {\n      this.invalidateAll();\n      throw new Error('Siglus texture cache context is lost');\n    }",
    replacement:
      "    if (this.glLost()) {\n      throw new Error('Siglus texture cache context is lost');\n    }",
  },
  {
    id: 'vram09.tc-tone-assert-usable',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'The byte-identical tonecurve LUT memo fast path must check liveness before returning a cached handle',
    target: '    this.assertUsable();\n    const key = siglusToneCurveTextureKey(toneCurveNo);',
    replacement:
      '    // mutated: tonecurve fast path skips the liveness check\n    const key = siglusToneCurveTextureKey(toneCurveNo);',
  },
  {
    id: 'vram09.tc-tone-memo-inplace-delete',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A generic in-place texture update must invalidate the tonecurve LUT byte memo for that key',
    target:
      '      // A generic in-place update invalidates any tonecurve memo for the\n      // key (uploadToneCurve re-stamps it after its own upload below).\n      this.toneLutBytes.delete(key);',
    replacement:
      '      // A generic in-place update invalidates any tonecurve memo for the\n      // key (uploadToneCurve re-stamps it after its own upload below).\n      void key;',
  },
  {
    id: 'vram09.tc-create-entry-cleanup',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A failed texture upload after createTexture must delete the just-allocated GL texture',
    target:
      '    } catch (error) {\n      // A failed upload must not leak the just-allocated GL texture.\n      gl.deleteTexture(texture);\n      throw error;\n    }',
    replacement: '    } catch (error) {\n      throw error;\n    }',
  },
  {
    id: 'vram09.tc-unpin-drain',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'Releasing the last pin must drain a temporarily over-budget working set back to the exact budget',
    target: '    if (this.pinned.size === 0) this.enforceBudget(undefined);',
    replacement: '    if (this.pinned.size === 0) void 0;',
  },
  {
    id: 'vram09.tc-get-sync-loss',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'Cache get() must lazily detect a lost context and drop stale records instead of returning dead handles',
    target: '  get(key: string): SiglusTextureHandle | undefined {\n    this.syncContextLoss();',
    replacement: '  get(key: string): SiglusTextureHandle | undefined {\n    // mutated: skip lazy loss sync',
  },
  {
    id: 'vram09.tc-has-sync-loss',
    file: 'src/engines/siglus/webgl/texture-cache.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'Cache has() must lazily detect a lost context and report stale keys as absent',
    target: '  has(key: string): boolean {\n    this.syncContextLoss();',
    replacement: '  has(key: string): boolean {\n    // mutated: skip lazy loss sync',
  },
  {
    id: 'vram09.composer-resize-purge',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'Changing the stage width/height must eagerly invalidate off-size pooled FBOs',
    target:
      '    if (\n      this.lastFrameSize &&\n      (this.lastFrameSize.width !== width || this.lastFrameSize.height !== height)\n    ) {\n      this.invalidateFboPool();\n    }',
    replacement: '    if (false) {\n      this.invalidateFboPool();\n    }',
  },
  {
    id: 'vram09.composer-group-release',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A dst_clip group composite failure must still release its pooled FBO entry',
    target: '    } finally {\n      this.releaseFbo(group.entry);\n    }',
    replacement: '    } finally {\n      void group;\n    }',
  },
  {
    id: 'vram09.composer-lazy-setup-cleanup',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A failed lazy post-restore setup must clean up partial program/VAO/buffer/texture objects',
    target: '        this.cleanupSetupResources();\n        throw error;',
    replacement: '        throw error;',
  },
  {
    id: 'vram09.wipes-lazy-loss-invalidate',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A lazily detected lost context must invalidate wipe-presenter records before throwing',
    target:
      "    if (this.glLost()) {\n      this.invalidateAll();\n      throw new Error('Siglus wipe presenter context is lost');\n    }",
    replacement:
      "    if (this.glLost()) {\n      throw new Error('Siglus wipe presenter context is lost');\n    }",
  },
  {
    id: 'vram09.wipes-back-page-cleanup',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A failed back-page FBO allocation must delete the already-created front page',
    target:
      '      // A failed back-page allocation must not leak the already\n      // created front surface.\n      this.deletePairSurface(front);',
    replacement:
      '      // mutated: leak the already-created front surface\n      void front;',
  },
  {
    id: 'vram09.wipes-mask-upload-cleanup',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A failed wipe mask texImage must delete the just-allocated mask texture',
    target:
      '    } catch (error) {\n      gl.deleteTexture(texture);\n      throw error;\n    }',
    replacement: '    } catch (error) {\n      throw error;\n    }',
  },
  {
    id: 'vram09.wipes-custom-mask-bounded',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'Custom wipe masks must participate in the bounded mask cache eviction',
    target: '    this.maskCache.set(entry.key, entry);',
    replacement: "    if (source.kind !== 'mask') this.maskCache.set(entry.key, entry);",
  },
  {
    id: 'vram09.wipes-setup-partial-cleanup',
    file: 'src/engines/siglus/webgl/wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A partial wipe setup failure must delete an already-created VAO',
    target: '        if (vao) gl.deleteVertexArray(vao);',
    replacement: '        void vao;',
  },
  {
    id: 'vram09.display-restored-handler',
    file: 'src/engines/siglus/display-webgl.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'The display must re-present the remembered scene on webglcontextrestored to resume stopped loops',
    target:
      "    canvas.addEventListener?.('webglcontextrestored', onContextRestored as EventListener);",
    replacement: '    void onContextRestored;',
  },
  {
    id: 'vram09.display-wipe-presenter-reuse',
    file: 'src/engines/siglus/display-webgl-wipes.ts',
    area: 'webgl/vram-lifecycle',
    description:
      'A context-lost wipe presenter must be reused rather than replaced and leaking its canvas listeners',
    target:
      '  const existing = presenter.wipePresenter;\n  if (existing) return existing.isDisposed ? undefined : existing;',
    replacement:
      '  const existing = presenter.wipePresenter;\n  if (existing && !existing.isDisposed && !existing.contextLost) return existing;\n  if (existing?.isDisposed) return undefined;',
  },
  ...LANE1_MUTANTS,
  ...LANE2_MUTANTS,
  ...LANE3_MUTANTS,
  ...LANE4_MUTANTS,
  ...W2_LANE1_MUTANTS,
  ...W2_LANE2_MUTANTS,
  ...W2_LANE3_MUTANTS,
  ...W2_LANE4_MUTANTS,
  ...P11_MUTANTS,
];

function sha256(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, {recursive: true});
  for (const entry of fs.readdirSync(src, {withFileTypes: true})) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

/**
 * Compile a mutated TS source string in isolation and verify zero syntax/transpile diagnostics.
 */
function compileMutatedTs(mutatedTsSource, relTsPath) {
  const res = ts.transpileModule(mutatedTsSource, {
    fileName: relTsPath,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      isolatedModules: true,
    },
  });
  const errors = (res.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) {
    return {
      ok: false,
      error: errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; '),
    };
  }
  return {ok: true, outputText: res.outputText};
}

/**
 * Create an isolated runnable workspace copy in tmpdir so the real repo is NEVER modified.
 */
function prepareIsolatedWorkspace() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siglus-mutate-'));
  // Copy dist/ so we can safely overwrite one mutated .js file at a time
  copyDirRecursive(path.join(REPO_ROOT, 'dist'), path.join(workDir, 'dist'));
  // COPY test files and helpers (NEVER symlink tests/, otherwise Node ESM resolves
  // ../dist/* against the realpath in REPO_ROOT instead of workDir/dist!)
  fs.mkdirSync(path.join(workDir, 'tests'), {recursive: true});
  for (const relTest of FAST_SIGLUS_TESTS) {
    fs.copyFileSync(path.join(REPO_ROOT, relTest), path.join(workDir, relTest));
  }
  copyDirRecursive(path.join(REPO_ROOT, 'tests/helpers'), path.join(workDir, 'tests/helpers'));
  fs.symlinkSync(path.join(REPO_ROOT, 'tests/fixtures'), path.join(workDir, 'tests/fixtures'));
  fs.symlinkSync(path.join(REPO_ROOT, 'ui'), path.join(workDir, 'ui'));
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(workDir, 'node_modules'));
  fs.symlinkSync(path.join(REPO_ROOT, 'package.json'), path.join(workDir, 'package.json'));
  fs.symlinkSync(path.join(REPO_ROOT, 'src'), path.join(workDir, 'src'));
  // Copy tools/ because the catalog mutates tools/siglus-corpus-sweep.mjs;
  // a symlink would write through to the real checkout and race workers.
  copyDirRecursive(path.join(REPO_ROOT, 'tools'), path.join(workDir, 'tools'));
  return workDir;
}

export function runSingleMutant(mutant, workDir, {timeoutMs = 20000, testFiles = FAST_SIGLUS_TESTS} = {}) {
  const absTs = path.join(REPO_ROOT, mutant.file);
  if (!fs.existsSync(absTs)) {
    return {id: mutant.id, status: 'invalid', reason: `Missing source file ${mutant.file}`};
  }
  const origTs = fs.readFileSync(absTs, 'utf8');
  const firstIdx = origTs.indexOf(mutant.target);
  if (firstIdx < 0) {
    return {id: mutant.id, status: 'invalid', reason: 'Mutation target substring not found'};
  }
  if (origTs.indexOf(mutant.target, firstIdx + 1) >= 0) {
    return {
      id: mutant.id,
      status: 'invalid',
      reason: 'Mutation target matched multiple locations (ambiguous)',
    };
  }

  const mutatedTs =
    origTs.slice(0, firstIdx) + mutant.replacement + origTs.slice(firstIdx + mutant.target.length);
  const compiled = compileMutatedTs(mutatedTs, mutant.file);
  if (!compiled.ok) {
    // STRICT: compilation failure is `invalid`, NEVER `killed`!
    return {id: mutant.id, status: 'invalid', reason: `Compilation error: ${compiled.error}`};
  }

  const relJs = mutant.file.replace(/^src\//, 'dist/').replace(/\.ts$/, '.js');
  const isoJs = path.join(workDir, relJs);
  const origJs = fs.readFileSync(isoJs, 'utf8');

  // Verify JS syntax validity using node --check before running tests
  fs.writeFileSync(isoJs, compiled.outputText);
  try {
    const syntax = spawnSync(process.execPath, ['--check', isoJs], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (syntax.status !== 0) {
      return {
        id: mutant.id,
        status: 'invalid',
        reason: `Emitted JS syntax error: ${(syntax.stderr ?? '').trim().slice(0, 200)}`,
      };
    }

    const t0 = Date.now();
    const testRun = spawnSync(process.execPath, ['--test', ...testFiles], {
      cwd: workDir,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: {...process.env, SIGLUS_MUTATION_RUN: '1'},
    });
    const durationMs = Date.now() - t0;

    if (
      testRun.error?.code === 'ETIMEDOUT' ||
      testRun.signal === 'SIGTERM' ||
      testRun.signal === 'SIGKILL'
    ) {
      return {id: mutant.id, status: 'timed_out', durationMs};
    }
    if (testRun.status !== 0) {
      const output = (testRun.stdout ?? '') + '\n' + (testRun.stderr ?? '');
      // Extract first failing test name
      const failLine = output
        .split('\n')
        .find((l) => l.includes('✖ ') && !l.includes('failing tests:'));
      return {
        id: mutant.id,
        status: 'killed',
        durationMs,
        killedBy: failLine ? failLine.trim().slice(0, 140) : `exit=${testRun.status}`,
      };
    }
    if (mutant.equivalentReason) {
      return {
        id: mutant.id,
        status: 'equivalent',
        durationMs,
        justification: mutant.equivalentReason,
      };
    }
    return {id: mutant.id, status: 'surviving', durationMs};
  } finally {
    fs.writeFileSync(isoJs, origJs);
  }
}

const P11_PREFIX_TESTS = {
  p11s: ['tests/siglus-summer-pockets-save-equivalence.test.mjs'],
  p11c: ['tests/siglus-nested-child-objects-parity.test.mjs'],
  p11x: ['tests/siglus-summer-pockets-subsystems.test.mjs'],
  p11d: ['tests/siglus-sp-coverage-direct.test.mjs'],
  p11e: ['tests/siglus-sp-coverage-child-d1.test.mjs'],
  p11f: ['tests/siglus-sp-coverage-child-d23.test.mjs'],
  p11g: ['tests/siglus-sp-regression-mutants.test.mjs'],
};

function extractKillerTestTitle(killedBy) {
  return (killedBy ?? '')
    .replace(/^✖ /, '')
    .replace(/ \([0-9.]+ms\)$/, '')
    .trim();
}

function computeCandidateStages(mutant, activeTests, priorById, fileContents) {
  const stages = [];
  const addStage = (files) => {
    const filtered = files.filter((f) => activeTests.includes(f));
    if (!filtered.length) return;
    const key = filtered.join('\0');
    if (stages.some((s) => s.join('\0') === key)) return;
    stages.push(filtered);
  };

  // Stage 1: the test that killed this mutant in the prior published report,
  // or the dedicated P11 suite for a new P11 mutant.
  const prev = priorById.get(mutant.id);
  if (prev?.killedBy) {
    const title = extractKillerTestTitle(prev.killedBy);
    let hits = activeTests.filter((f) => fileContents.get(f)?.includes(title));
    if (!hits.length && title.length > 35) {
      hits = activeTests.filter((f) => fileContents.get(f)?.includes(title.slice(0, 35)));
    }
    addStage(hits);
  }
  const prefix = String(mutant.id).split('.')[0];
  if (P11_PREFIX_TESTS[prefix]) addStage(P11_PREFIX_TESTS[prefix]);

  // Stage 2: synthetic/fast subset (mounted corpus suites excluded).
  addStage(activeTests.filter((f) => !SLOW_MOUNTED_TESTS.has(f)));
  // Stage 3: the complete active suite, guaranteeing an identical verdict.
  addStage(activeTests);
  return stages;
}

function runMutantStages(mutant, workDir, stages, timeoutMs) {
  let totalMs = 0;
  let finalResult = null;
  for (let i = 0; i < stages.length; i++) {
    const res = runSingleMutant(mutant, workDir, {timeoutMs, testFiles: stages[i]});
    totalMs += res.durationMs ?? 0;
    if (res.status === 'invalid') return res;
    if (res.status === 'timed_out' && i === stages.length - 1) return res;
    finalResult = res;
    if (res.status === 'killed') {
      return {...res, durationMs: totalMs};
    }
  }
  return {...finalResult, durationMs: totalMs};
}

function runMutationWorker() {
  const workDir = prepareIsolatedWorkspace();
  let activeTests = FAST_SIGLUS_TESTS;
  let timeoutMs = 60000;
  process.on('message', (msg) => {
    if (msg?.type === 'init') {
      activeTests = msg.activeTests;
      timeoutMs = msg.timeoutMs;
      process.send({type: 'ready'});
      return;
    }
    if (msg?.type === 'exit') {
      fs.rmSync(workDir, {recursive: true, force: true});
      process.exit(0);
      return;
    }
    if (msg?.type === 'task') {
      try {
        const stages = msg.stages.map((files) => files.filter((f) => activeTests.includes(f)));
        const res = runMutantStages(msg.mutant, workDir, stages, timeoutMs);
        process.send({type: 'result', cacheKey: msg.cacheKey, res});
      } catch (err) {
        process.send({
          type: 'result',
          cacheKey: msg.cacheKey,
          res: {
            id: msg.mutant.id,
            status: 'invalid',
            reason: `Worker error: ${err?.stack ?? err}`,
          },
        });
      }
    }
  });
  process.on('disconnect', () => {
    fs.rmSync(workDir, {recursive: true, force: true});
    process.exit(0);
  });
}

function persistCheckpoint(checkpoint) {
  try {
    fs.mkdirSync(path.dirname(CHECKPOINT_PATH), {recursive: true});
    fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(checkpoint, null, 2) + '\n');
  } catch {
    // Checkpoint is a resumable cache only; its directory may live on
    // an unmounted evidence volume (broken targetgame symlink).
  }
}

export async function runMutationSuite({ids = null, force = false, timeoutMs = 120000, testFiles = null} = {}) {
  const activeTests = testFiles && testFiles.length ? testFiles : FAST_SIGLUS_TESTS;
  // Compute suite + source fingerprint for resumable caching
  const testFingerprint = sha256(
    activeTests.map((f) => `${f}:${sha256(fs.readFileSync(path.join(REPO_ROOT, f)))}`).join(
      '\n',
    ),
  );
  let checkpoint = {testFingerprint, results: {}};
  if (!force && fs.existsSync(CHECKPOINT_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8'));
      if (prev.testFingerprint === testFingerprint) checkpoint = prev;
    } catch {
      // Ignore corrupt checkpoint
    }
  }

  const selected = ids ? MUTATION_CATALOG.filter((m) => ids.includes(m.id)) : MUTATION_CATALOG;
  let priorById = new Map();
  if (fs.existsSync(REPORT_OUT_PATH)) {
    try {
      const prior = JSON.parse(fs.readFileSync(REPORT_OUT_PATH, 'utf8'));
      priorById = new Map((prior.results ?? []).map((x) => [x.id, x]));
    } catch {
      // Ignore a malformed prior report; full-suite fallback still runs.
    }
  }
  const fileContents = new Map(
    activeTests.map((f) => [f, fs.readFileSync(path.join(REPO_ROOT, f), 'utf8')]),
  );
  const baselineDir = prepareIsolatedWorkspace();
  const resultsById = new Map();

  try {
    // Baseline sanity check: unmutated isolated workspace MUST pass 100% of active tests!
    const base = spawnSync(process.execPath, ['--test', ...activeTests], {
      cwd: baselineDir,
      encoding: 'utf8',
      timeout: timeoutMs * 2,
      maxBuffer: 16 * 1024 * 1024,
      env: {...process.env, SIGLUS_MUTATION_RUN: '1'},
    });
    if (base.status !== 0) {
      throw new Error(
        `Unmutated baseline test suite failed in isolated workspace:\n${base.stdout}\n${base.stderr}`,
      );
    }
  } finally {
    fs.rmSync(baselineDir, {recursive: true, force: true});
  }

  const pending = [];
  for (const m of selected) {
    const srcHash = sha256(fs.readFileSync(path.join(REPO_ROOT, m.file)));
    const cacheKey = `${m.id}:${srcHash}:${sha256(m.target + '->' + m.replacement)}`;
    const cached = checkpoint.results[cacheKey];
    if (cached) {
      console.log(`  [cached] ${m.id.padEnd(38)} -> ${cached.status}`);
      resultsById.set(m.id, cached);
    } else {
      pending.push({
        mutant: m,
        cacheKey,
        stages: computeCandidateStages(m, activeTests, priorById, fileContents),
      });
    }
  }

  if (pending.length) {
    const concurrency = Math.max(
      1,
      Math.min(
        Number(process.env.SIGLUS_MUTATE_CONCURRENCY) ||
          Math.min(4, Math.max(1, os.availableParallelism() - 1)),
        pending.length,
      ),
    );
    const workers = [];
    const readyPromises = [];
    const pendingByKey = new Map(pending.map((p) => [p.cacheKey, p]));
    for (let i = 0; i < concurrency; i++) {
      const child = fork(import.meta.filename, ['--worker'], {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      const ready = new Promise((resolve, reject) => {
        const onReady = (msg) => {
          if (msg?.type === 'ready') {
            child.off('message', onReady);
            resolve();
          }
        };
        child.on('message', onReady);
        child.once('exit', (code) => reject(new Error(`Mutation worker exited early (${code})`)));
      });
      child.send({type: 'init', activeTests, timeoutMs});
      workers.push(child);
      readyPromises.push(ready);
    }
    try {
      await Promise.all(readyPromises);
      let nextTask = 0;
      let completed = 0;
      await new Promise((resolve, reject) => {
        const giveWork = (child) => {
          if (nextTask >= pending.length) return;
          const task = pending[nextTask++];
          child.send({type: 'task', ...task});
        };
        const onMessage = (child) => (msg) => {
          if (msg?.type !== 'result') return;
          const res = msg.res;
          checkpoint.results[msg.cacheKey] = res;
          persistCheckpoint(checkpoint);
          const m = pendingByKey.get(msg.cacheKey).mutant;
          resultsById.set(m.id, res);
          completed++;
          console.log(
            `  [${res.status.padEnd(9)}] ${m.id.padEnd(38)} (${res.durationMs ?? 0}ms)` +
              (res.killedBy
                ? ` ${res.killedBy.slice(0, 70)}`
                : res.reason
                  ? ` ${res.reason.slice(0, 70)}`
                  : ''),
          );
          if (completed === pending.length) {
            resolve();
            return;
          }
          giveWork(child);
        };
        const onExit = (child) => (code) => {
          if (completed < pending.length) {
            reject(new Error(`Mutation worker exited unexpectedly (${code})`));
          }
        };
        for (const child of workers) {
          child.on('message', onMessage(child));
          child.on('exit', onExit(child));
          giveWork(child);
        }
      });
    } finally {
      for (const child of workers) {
        try {
          child.send({type: 'exit'});
        } catch {
          // Already gone.
        }
      }
      await Promise.all(
        workers.map(
          (child) =>
            new Promise((resolve) => {
              if (child.exitCode !== null) return resolve();
              child.once('exit', resolve);
              setTimeout(() => {
                child.kill();
                resolve();
              }, 5000).unref();
            }),
        ),
      );
    }
  }

  const results = selected.map((m) => ({
    id: m.id,
    file: m.file,
    area: m.area,
    description: m.description,
    ...resultsById.get(m.id),
  }));

  const counts = {
    total: results.length,
    killed: 0,
    surviving: 0,
    equivalent: 0,
    invalid: 0,
    timed_out: 0,
  };
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const denom = counts.killed + counts.surviving + counts.timed_out;
  counts.killRatePct = denom > 0 ? Number(((counts.killed / denom) * 100).toFixed(1)) : 0;

  const report = {
    schema: 'siglus-mutation-report/v1',
    generatedAt: new Date().toISOString(),
    testSuites: FAST_SIGLUS_TESTS,
    summary: counts,
    results,
  };
  if (selected.length === MUTATION_CATALOG.length && !testFiles) {
    fs.mkdirSync(path.dirname(REPORT_OUT_PATH), {recursive: true});
    fs.writeFileSync(REPORT_OUT_PATH, JSON.stringify(report, null, 2) + '\n');
  }
  console.log('\nMutation Summary:', JSON.stringify(counts));
  return report;
}

if (process.argv.includes('--worker')) {
  runMutationWorker();
} else if (import.meta.url === `file://${process.argv[1]}`) {
  let ids = null;
  let force = false;
  let timeoutMs = 120000;
  let testFiles = null;
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--ids')
      ids = process.argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--force') force = true;
    else if (a === '--timeout-ms') timeoutMs = Number(process.argv[++i]);
    else if (a === '--test-file')
      testFiles = process.argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  }
  await runMutationSuite({ids, force, timeoutMs, testFiles});
}
