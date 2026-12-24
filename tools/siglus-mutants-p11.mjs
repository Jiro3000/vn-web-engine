/**
 * Phase 11 slice 03 targeted mutants: Summer Pockets REFLECTION BLUE and
 * Sunnyside save/restore, EXCALL and mid-transition equivalence invariants.
 *
 * Each target matches exactly once in its source file and is killed by
 * tests/siglus-summer-pockets-save-equivalence.test.mjs.
 */
export const P11_MUTANTS = [
  {
    id: 'p11s.active-koe-capture-no',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'SPRB active voice triple koe_get_no/chara/jitan (global 159/160/161) must survive save capture; dropping the active koe number resets the triple on reload',
    target: 'activeKoeNo: state.activeKoeNo | 0,',
    replacement: 'activeKoeNo: -1,',
  },
  {
    id: 'p11s.active-koe-restore-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'Restore must reinstate the saved active voice number rather than resetting the table-tennis koe triple to -1',
    target: 'state.activeKoeNo = save.controls?.activeKoeNo ?? -1;',
    replacement: 'state.activeKoeNo = -1;',
  },
  {
    id: 'p11s.active-koe-jitan-reset',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'Restore must reinstate the saved jitan/play-speed flag read by global 161 rather than resetting it to 0',
    target: 'state.activeKoeJitanFlag = save.controls?.activeKoeJitanFlag ?? 0;',
    replacement: 'state.activeKoeJitanFlag = 0;',
  },
  {
    id: 'p11s.no-save-front-leak',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/no-save-slot',
    description:
      'Front-stage capture must skip Gameexe OBJECT.nnn.SAVE=0 slots (Sunnyside slot 512 scratch staging); dropping the persisted/save filter serializes slot 512 into the blob',
    target:
      '            [...state.objects[0]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))',
    replacement: '            [...state.objects[0]!]',
  },
  {
    id: 'p11s.no-save-back-leak',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/no-save-slot',
    description:
      'Back-stage capture must skip OBJECT.nnn.SAVE=0 slots; dropping the persisted/save filter leaks back slot 512 scratch objects into the blob',
    target:
      '            [...state.objects[1]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))',
    replacement: '            [...state.objects[1]!]',
  },
  {
    id: 'p11s.page-characters-emoji',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/message-metrics',
    description:
      'Restored pageCharacters counts an emoji token as one glyph (matching print/reveal tokenization) while plain fragments count code points; counting the token characters diverges from live auto/skip timing',
    target:
      "      (count, {text, emoji}) =>\n        count + (emoji ? 1 : Array.from(text.replaceAll('\\n', '')).length),",
    replacement: "      (count, {text}) => count + Array.from(text.replaceAll('\\n', '')).length,",
  },
  {
    id: 'p11s.page-already-read-empty',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/page-read-state',
    description:
      'pageAlreadyRead requires at least one read flag (live pageInput 839-841 length>0 && every); an empty messagePause readFlags list must not mark the restored continuation page read',
    target:
      '    state.pageAlreadyRead =\n      !save.messagePause ||\n      (state.pageReadFlags.length > 0 &&\n        state.pageReadFlags.every(({scene, flag}) => state.readFlags.get(scene)?.has(flag)));',
    replacement:
      '    state.pageAlreadyRead =\n      !save.messagePause ||\n      state.pageReadFlags.every(({scene, flag}) => state.readFlags.get(scene)?.has(flag));',
  },
  {
    id: 'p11s.legacy-window-select-skip',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/message-window',
    description:
      'A non-waiting restore must always select the saved message window, even for legacy blobs without a WAKU override; skipping leaves the live receiver on the previous window',
    target: '    state.display.selectMessageWindow?.(save.message.index);',
    replacement: '    void save.message.index;',
  },
  {
    id: 'p11s.namae-ids-stale-clear',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/legacy-namae',
    description:
      'namaeIds must clear on every load (including legacy blobs without the field) so stale live name-id bindings do not survive; restoring only when present leaks them',
    target:
      '  state.namaeIds.clear();\n  for (const [key, id] of save.namaeIds ?? []) state.namaeIds.set(key, id);',
    replacement:
      '  if (save.namaeIds) {\n    state.namaeIds.clear();\n    for (const [key, id] of save.namaeIds) state.namaeIds.set(key, id);\n  }',
  },
  {
    id: 'p11s.back-message-objects-anchored',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/back-message-objects',
    description:
      'Restored back message object pages are staged/frozen (anchored=false) until the wipe promotes them; anchoring back-page events at restore starts them early',
    target:
      '    for (const [id, obj] of savedObjects)\n      objects.set(id, await deserializeDrawObjectOf(state, obj, false));',
    replacement:
      '    for (const [id, obj] of savedObjects)\n      objects.set(id, await deserializeDrawObjectOf(state, obj, true));',
  },
  {
    id: 'p11s.front-message-objects-unanchored',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/front-message-objects',
    description:
      'Restored front message object pages run on the story clock (anchored=true); restoring them frozen leaves message sprites stuck at saved elapsed until another wipe',
    target:
      '    for (const [id, obj] of savedObjects)\n      objs.set(id, await deserializeDrawObjectOf(state, obj, true));',
    replacement:
      '    for (const [id, obj] of savedObjects)\n      objs.set(id, await deserializeDrawObjectOf(state, obj, false));',
  },
  {
    id: 'p11s.back-message-objects-capture',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/back-message-objects',
    description:
      'Back message object pages must be serialized into the save blob (messageObjects/backMessageObjects are separate MWND object pages on Sunnyside); omitting the back page loses staged message objects',
    target: '    backMessageObjects: state.backMessageObjects?.size',
    replacement: '    backMessageObjects: false',
  },
  {
    id: 'p11s.message-objects-legacy-clear',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/legacy-message-objects',
    description:
      'Legacy restores without messageObjects must clear the live front message object pages; retaining them leaks the previous scene page',
    target: '  state.messageObjects?.clear();',
    replacement: '  void state.messageObjects;',
  },
  {
    id: 'p11s.back-message-objects-legacy-clear',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/legacy-message-objects',
    description:
      'Legacy restores without backMessageObjects must clear the live back message object pages; retaining them leaks the previous staged page',
    target: '  state.backMessageObjects?.clear();',
    replacement: '  void state.backMessageObjects;',
  },
  {
    id: 'p11s.message-pause-pending-text',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/message-pause',
    description:
      'A restored continuation pause keeps pendingText true so the next text block appends to the existing message; clearing it starts a fresh message box',
    target: '  state.pendingText = Boolean(save.messagePause);',
    replacement: '  state.pendingText = false;',
  },
  {
    id: 'p11s.mwnd-op0-default-frame',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/waku-swap',
    description:
      'MWND op0 arg -2 selects the configured Gameexe WAKU frame (handler 0x554f4c, callee cmp eax,-2 at 0x5e91bd); treating -2 as a raw layer index breaks -2/default frame swaps',
    target: '        (argCount === 1 || argCount === 2) && n(0) !== -2 ? n(0) | 0 : layout.wakuNo;',
    replacement: '        (argCount === 1 || argCount === 2) ? n(0) | 0 : layout.wakuNo;',
  },
  {
    id: 'p11s.mwnd-op0-default-name',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/waku-swap',
    description:
      'MWND op0 arg -2 selects the configured Gameexe WAKU nameplate (callee cmp edi,-2 at 0x5e91cb); treating -2 as a raw layer index hides the nameplate on -2/default swaps',
    target: '      const name = argCount === 2 && n(1) !== -2 ? n(1) | 0 : layout.nameWakuNo;',
    replacement: '      const name = argCount === 2 ? n(1) | 0 : layout.nameWakuNo;',
  },
  {
    id: 'p11s.mwnd-op0-argc-clamp',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/waku-swap',
    description:
      'Native MWND op0 reads arguments only for argc 1/2 (0x554f53..0x554f6c); clamping argc lets an invalid >2 argument call override the configured layers',
    target: '      const argCount = args.length;',
    replacement: '      const argCount = Math.min(2, args.length);',
  },
  {
    id: 'p11s.display-waku-frame-apply',
    file: 'src/engines/siglus/display.ts',
    area: 'display/waku-swap',
    description:
      'setMessageWakus must apply the swapped frame to the live MWND receiver when frameIndex changes; skipping the apply leaves the old frame layers/blocks visible',
    target: '    if (this.frameIndex !== frame) this.applyMessageFrame(frame);',
    replacement: '    void frame;',
  },
  {
    id: 'p11s.display-waku-nameplate-mount',
    file: 'src/engines/siglus/display.ts',
    area: 'display/waku-swap',
    description:
      'setMessageWakus must mount the swapped nameplate WAKU index (not the frame index) so the speaker nameplate follows the separate name layer',
    target: '    this.mountNameplate(name);',
    replacement: '    this.mountNameplate(frame);',
  },
  {
    id: 'p11s.counter-system-real-clock',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'excall/counter-clock',
    description:
      'EXCALL system counters (including the __sys_saveload 750 ms overlay counter) run on the real clock while the story clock is paused; dropping defaultRealTime freezes them with the story clock',
    target: '    defaultRealTime ||\n',
    replacement: '    false ||\n',
  },
  {
    id: 'p11c.frame-child-sort-type',
    file: 'src/engines/siglus/webgl/frame-clock.ts',
    area: 'webgl/nested-child-order',
    description:
      'childSortType 1 parents must draw children by descending z before (order, layer, slot) (comparator 0x6143c0) in the frame clock',
    target: '      (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||',
    replacement: '      (childSortType === 1 ? (first.z ?? 0) - (second.z ?? 0) : 0) ||',
  },
  {
    id: 'p11c.frame-hidden-ancestor-fold',
    file: 'src/engines/siglus/webgl/frame-clock.ts',
    area: 'webgl/nested-child-visibility',
    description:
      'compose-B folds ancestor visibility (0x638373..0x638386); hidden root disp==0 must clear descendants at depth 2..3',
    target: '  const recordVisible = (ancestor ? ancestor.visible : true) && object.visible !== false;',
    replacement: '  const recordVisible = object.visible !== false;',
  },
  {
    id: 'p11c.frame-child-visible-propagation',
    file: 'src/engines/siglus/webgl/frame-clock.ts',
    area: 'webgl/nested-child-visibility',
    description:
      'a quad under an ancestor whose composed visible bit is 0 must report visible false at every depth',
    target: '      visible: ancestor && !ancestor.visible ? false : object.visible,',
    replacement: '      visible: object.visible,',
  },
  {
    id: 'p11c.frame-scale-lane-default-nan',
    file: 'src/engines/siglus/webgl/frame-clock.ts',
    area: 'webgl/nested-child-geometry',
    description:
      'missing child scale lanes default to 1000 as in native init; NaN leaks into folded corners otherwise',
    target:
      '    object.scale?.[0] === undefined || object.scale?.[0] === null ? 1000 : object.scale![0]!,',
    replacement:
      '    object.scale?.[0] === undefined || object.scale?.[0] === null ? Number.NaN : object.scale![0]!,',
  },
  {
    id: 'p11c.composer-transparency-zero-subtree',
    file: 'src/engines/siglus/webgl/composer.ts',
    area: 'webgl/nested-child-transparency',
    description:
      'composed transparency dword 0 exits disp_proc 0x5fc8d5 before drawing and must prune the whole composed subtree',
    target:
      '    // (0x638575), so skipping the subtree matches native order.\n    if (quad.transparency === 0) return;',
    replacement:
      '    // (0x638575), so skipping the subtree matches native order.\n    if (false) return;',
  },
  {
    id: 'p11c.hit-child-sort-type',
    file: 'src/engines/siglus/webgl/hit-test.ts',
    area: 'webgl/nested-child-order',
    description:
      'WebGL hit-testing pairs evaluated child quads with childSortType 1 descending z order, matching both frame-clock and DOM',
    target: '      (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||',
    replacement: '      (childSortType === 1 ? (first.z ?? 0) - (second.z ?? 0) : 0) ||',
  },
  {
    id: 'p11c.hit-transparency-zero-subtree',
    file: 'src/engines/siglus/webgl/hit-test.ts',
    area: 'webgl/nested-child-transparency',
    description:
      'a quad whose composed transparency is 0 skips disp_proc before button registration; its unfurled descendants must not yield a pick',
    target:
      '    // every descendant zero too, so the subtree cannot yield a hit.\n    if (quad.transparency === 0) return null;',
    replacement:
      '    // every descendant zero too, so the subtree cannot yield a hit.\n    if (false) return null;',
  },
  {
    id: 'p11c.dom-own-zero-opacity-button',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/nested-child-transparency',
    description:
      'a depth 3/leaf button with composed transparency 0 must stay pointer-events:none; own and ancestor zero-opacity markers both gate it',
    target:
      '      const ancestorZeroOpacity =\n        hasSiglusZeroOpacityMarker(content) || hasSiglusZeroOpacityMarker(parent);',
    replacement: '      const ancestorZeroOpacity = false;',
  },
  {
    id: 'p11c.dom-clip-stage-space-transform',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/nested-child-clip',
    description:
      'destination clips are stage-space (0x638517 fold) and must not inherit ancestor CSS scale/rotate transforms',
    target: '  if (affineIsTranslation(containerAffine)) return;',
    replacement: '  if (true) return;',
  },
  {
    id: 'p11c.dom-nested-child-composed-transform',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/nested-child-geometry',
    description:
      'nested CSS wrappers must emit the native (Rz_total * S_total) child transform order instead of multiplying ancestor/nested matrices',
    target:
      '      children.style.transform = `matrix(${local.a},${local.b},${local.c},${local.d},0,0)`;',
    replacement: '      void local;',
  },
  {
    id: 'p11c.pixel-2arg-default-pattern',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'object/child-pixel-poll',
    description:
      'get_pixel_color_a 100..103 2-arg overload reads pattern 0, not object.pattern (0x55aa4b branch)',
    target: '    const pattern = args.length >= 3 ? n(2) : 0;',
    replacement: '    const pattern = args.length >= 3 ? n(2) : object.pattern;',
  },
  {
    id: 'p11c.child-shrink-movie-release',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'excall/nested-child-teardown',
    description:
      'child vector resize 93.4 destroys removed subtrees and releases orphan child movie handles (0x55d040 dtor)',
    target: '    if (removed) releaseUnusedMoviesOf(state);',
    replacement: '    if (removed) void state;',
  },
  {
    id: 'p11c.create-command-movie-release',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'object/child-media-lifecycle',
    description:
      'every create/init/copy branch runs init(1) and must release replaced or deleted child movie playbacks on exit',
    target: '  } finally {\n    releaseUnusedObjectMoviesOf(state);\n  }',
    replacement: '  } finally {\n    void state;\n  }',
  },

  // --- Phase 11 slice 05: FLICK_SCENE, BUTTON.ACTION, WORLD/TONECURVE/
  //     G00BUF/DATABASE, Sunnyside MWND/fonts/global helpers and story clock ---
  {
    id: 'p11x.flick-outside-nan',
    file: 'src/engines/siglus/flick.ts',
    area: 'flick/regions',
    description:
      'FLICK_SCENE outside angle regions skip unordered NaN comparisons like native COMISD at 0x633e58..0x633f3b',
    target:
      '    if (Number.isNaN(angle)) continue;\n    if ((angle >= start && angle < end) !== outside) result = key;',
    replacement: '    if ((angle >= start && angle < end) !== outside) result = key;',
  },
  {
    id: 'p11x.flick-threshold-gt',
    file: 'src/engines/siglus/flick.ts',
    area: 'flick/threshold',
    description:
      'The 180 mm/s flick threshold at 0x6c08ec is inclusive (comisd + jb), so exactly 180 fires',
    target: 'if (!(millimetresPerSecond >= 180)) return;',
    replacement: 'if (!(millimetresPerSecond > 180)) return;',
  },
  {
    id: 'p11x.flick-sampler-zero-tick',
    file: 'src/engines/siglus/flick.ts',
    area: 'flick/sampler',
    description:
      'SiglusFlickSampler.release exits when the previous tick is zero (0x6c07a5 guard)',
    target: 'if (!previous?.tick || !latest) return;',
    replacement: 'if (!previous || !latest) return;',
  },
  {
    id: 'p11x.mouse-up-phase-down',
    file: 'src/engines/siglus/input-state.ts',
    area: 'input/mouse-phase',
    description:
      '0x6c0770 sets down_up_phase 1->2 on every up leaf without requiring +0x00 down',
    target:
      '      } else if (!next) {\n        // 0x6c0770 sets phase 1->2 on every up leaf; it does not inspect +0x00.\n        if (key.downUpPhase === 1) key.downUpPhase = 2;\n      }',
    replacement:
      '      } else if (!next && key.down) {\n        if (key.downUpPhase === 1) key.downUpPhase = 2;\n      }',
  },
  {
    id: 'p11x.flick-history-gate',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'flick/modal',
    description:
      'Open history backlog suppresses FLICK_SCENE dispatch (native modal gate at 0x633d90)',
    target: '        state.historyOpen ||\n        state.userMessageHidden ||',
    replacement: '        state.userMessageHidden ||',
  },
  {
    id: 'p11x.button-partial-template',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'button-action/template',
    description:
      'BUTTON.ACTION loader parses each state line independently, so HIT/PUSH/SELECT/DISABLE work without NORMAL',
    target:
      '    if ((!hasTemplate && !hasPartialTemplate) || !key || !config.has(key)) {',
    replacement: '    if (!hasTemplate || !key || !config.has(key)) {',
  },
  {
    id: 'p11x.waku-frame-negative',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'button-action/waku',
    description:
      'WAKU frame-action BUTTON.ACTION negative cut offsets hide the canvas instead of clamping to cut 0',
    target: '      const hiddenCut = rawCut < 0;',
    replacement: '      const hiddenCut = false;',
  },
  {
    id: 'p11x.selection-negative',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'button-action/selection',
    description:
      'Selection button negative HIT/PUSH cut offsets clear and hide the background sprite',
    target:
      '      if (!bgCanvas) return;\n      const hidden = spec.cutOffset < 0;\n      const ctx = bgCanvas.getContext(\'2d\');',
    replacement:
      "      if (!bgCanvas) return;\n      const hidden = false;\n      const ctx = bgCanvas.getContext('2d');",
  },
  {
    id: 'p11x.history-opacity',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'button-action/history',
    description:
      'History button painter applies BUTTON.ACTION alpha as canvas opacity',
    target: "      canvas.style.opacity = hidden ? '0' : st.alpha < 255 ? String(st.alpha / 255) : '';",
    replacement: "      canvas.style.opacity = hidden ? '0' : '';",
  },
  {
    id: 'p11x.slider-negative-hide',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'button-action/history',
    description:
      'History slider thumb hides on a negative BUTTON.ACTION cut offset',
    target: '      icon.hidden = hidden;',
    replacement: '      icon.hidden = false;',
  },
  {
    id: 'p11x.compositor-negative-hide',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'button-action/stage',
    description:
      'DOM stage object button content hides when BUTTON.ACTION selects a negative cut',
    target: '            content.hidden = hiddenCut;',
    replacement: '            content.hidden = false;',
  },
  {
    id: 'p11x.webgl-negative-hide',
    file: 'src/engines/siglus/display-webgl-stage-assets.ts',
    area: 'button-action/webgl',
    description:
      'WebGL stage button visual maps negative BUTTON.ACTION cut offsets to hidden pattern -1',
    target: '  if (visual.cut < 0) {',
    replacement: '  if (false) {',
  },
  {
    id: 'p11x.font-index-order',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'fonts/order',
    description:
      'FONT_FILE slots load in numeric index order regardless of Gameexe Map order',
    target: '  fontEntries.sort((a, b) => a.index - b.index);',
    replacement: '  fontEntries.sort((a, b) => b.index - a.index);',
  },
  {
    id: 'p11x.db-empty-missing',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'database/empty-slot',
    description:
      'A configured DATABASE slot whose file is missing still materializes an empty table with -1 find results',
    target: '      if (!file) return createEmptySiglusDbs();',
    replacement: '      if (!file) return undefined;',
  },
  {
    id: 'p11x.db-corrupt-catch',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'database/corrupt-slot',
    description:
      'A corrupt DATABASE file resolves to the empty table instead of rejecting the slot lookup',
    target: '      } catch {\n        return createEmptySiglusDbs();\n      }',
    replacement: '      } catch (error) {\n        throw error;\n      }',
  },
  {
    id: 'p11x.global-sel-mwnd',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/sel',
    description:
      'Global 19 dispatches through the active MWND selection handler when the receiver provides it (0x55173c -> op5)',
    target:
      '        if (typeof state.mwndCommand === \'function\') return state.mwndCommand(command);',
    replacement: '        if (false) return state.mwndCommand(command);',
  },
  {
    id: 'p11x.mwnd-op5-sel',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/sel',
    description:
      'Stage.mwnd op5 executes the native selection command path instead of falling through',
    target: '      return siglusRunSelbtn(state, command, false);',
    replacement: '      return undefined;',
  },
  {
    id: 'p11x.pause-message-subtree',
    file: 'src/engines/siglus/display-present.ts',
    area: 'mwnd/story-clock',
    description:
      'Scene pause freezes descendant message/portrait WAAPI animations through getAnimations({subtree:true})',
    target: 'state.message ? state.message.getAnimations({subtree: true}) : []',
    replacement: 'state.message ? state.message.getAnimations() : []',
  },
  {
    id: 'p11x.world-reset-flags',
    file: 'src/engines/siglus/world-state.ts',
    area: 'world/reset',
    description:
      'World reset clears the four boolean world flags at +0x250..+0x25c (0x617ad0)',
    target: '  world.flags = [false, false, false, false];',
    replacement: '  void world.flags;',
  },
  {
    id: 'p11x.world-sub27',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'world/channels',
    description:
      'World sub 27 snapshots old channel values before overwriting them (0x56e560)',
    target: '      world.extraBc = world.values[0]!;',
    replacement: '      world.extraBc = 0;',
  },
  {
    id: 'p11x.tonecurve-count-negative',
    file: 'src/formats/siglus/tonecurve.ts',
    area: 'tonecurve/header',
    description:
      'Tonecurve negative record counts still scan the full offset table (only >256 rejects)',
    target: '  if (view.getInt32(4, true) > curveCount) return curves;',
    replacement:
      '  if (view.getInt32(4, true) < 0 || view.getInt32(4, true) > curveCount) return curves;',
  },
  {
    id: 'p11x.g00buf-slot-upper',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'g00buf/bounds',
    description:
      'G00BUF slot index is valid only below the configured count (signed jle at 0x561bd0)',
    target:
      '      if (slot >= 0 && slot < count)\n        await state.display?.setG00Buffer(slot, op === 0 ? s(0) : undefined);',
    replacement:
      '      if (slot >= 0 && slot <= count)\n        await state.display?.setG00Buffer(slot, op === 0 ? s(0) : undefined);',
  },
  {
    id: 'p11x.dbs-check-column-full',
    file: 'src/formats/siglus/dbs.ts',
    area: 'database/columns',
    description:
      'check_column compares the full type dword, so 0x00010053 is not an S column',
    target:
      "    return col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;",
    replacement:
      "    return String.fromCharCode(col.typeCode & 0xffff) === 'V' ? 1 : String.fromCharCode(col.typeCode & 0xffff) === 'S' ? 2 : 0;",
  },
];
