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
  {
    id: 'p11d.roots-9-21-156-mapping',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/root-mapping',
    description:
      'Global 9/21/156 dispatch to mwnd open/wait/name members (cmd:9 cmd:21 cmd:156; native tail 0x5523a6 -> 0x553e80)',
    target:
      '          [38, 3, -1, state.display.messageWindow, root === 9 ? 1 : root === 21 ? 18 : 85],',
    replacement: '          [38, 3, -1, state.display.messageWindow, 1],',
  },
  {
    id: 'p11d.root-19-mwnd-selection',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/root-19',
    description:
      'global.sel (cmd:19) delegates to the active mwnd selection receiver (0x55173c -> 0x554ae1)',
    target:
      '        if (typeof state.mwndCommand === \'function\') return state.mwndCommand(command);',
    replacement:
      '        if (false && typeof state.mwndCommand === \'function\') return state.mwndCommand(command);',
  },
  {
    id: 'p11d.root-33-wipe-end',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/root-33',
    description:
      'global.wipe_end (cmd:33) finishes the active wipe before awaiting the pending run (0x55123b -> 0x6b37b0)',
    target: '      case 33: // global.wipe_end (0x6a7ff0)\n        state.display.finishWipe();',
    replacement: '      case 33: // global.wipe_end (0x6a7ff0)',
  },
  {
    id: 'p11d.root-75-title',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/root-75',
    description: 'global.get_title (cmd:75) returns the stored save title (0x550de0)',
    target: "      case 75:\n        return state.saveTitle ?? '';",
    replacement: "      case 75:\n        return '';",
  },
  {
    id: 'p11d.root-159-active-koe',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'koe/root-159',
    description:
      'global 159 reads the active koe_no slot with -1 default (cmd:159, 0x551688)',
    target: '  if (root === 159) return state.activeKoeNo ?? -1;',
    replacement: '  if (root === 159) return -1;',
  },
  {
    id: 'p11d.system-92-5-shell',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'system/shell-open',
    description:
      'system.shell_open_web (cmd:92.5) forwards ShellExecuteW(open, url) through the host (0x569738)',
    target:
      "    await state.shellExecuteHost?.shellExecuteW(null, 'open', s(0), null, null, 1);",
    replacement: '    void state.shellExecuteHost;',
  },
  {
    id: 'p11d.mov-20-1-stop',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'mov/stop',
    description:
      'mov.stop (cmd:20.1) closes the fullscreen movie and clears the dataset marker (0x565100 case 1)',
    target: '  if (member === 1) {\n    siglusStopMovie(state);\n    return 0;\n  }',
    replacement: '  if (member === 1) return 0;',
  },
  {
    id: 'p11d.keylist-24-5-query',
    file: 'src/engines/siglus/command-router.ts',
    area: 'keylist/query',
    description:
      'keylist 24.-1.*.5 returns the sampled virtual key state within 0..255 (cmd:24.-1.*.5, 0x552ff0)',
    target: '      return state.display.virtualKeyState(key, operation);',
    replacement: '      return 0;',
  },
  {
    id: 'p11d.excall-counter-65-4',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/counter',
    description:
      'excall counter member 4 pauses the allocated system counter (cmd:65.6.-1.*.4, 0x560090 case 4)',
    target: '      return state.counter(state.systemCounters, id, operation, args);',
    replacement: '      return 0;',
  },
  {
    id: 'p11d.input-86-1-6-cancel',
    file: 'src/engines/siglus/input-state.ts',
    area: 'input/cancel-keys',
    description:
      'Cancel input (cmd:86.1.6) uses the VK_RBUTTON/VK_ESCAPE/Z cancel bank (0x645a20)',
    target:
      '  const rawKeys = member === 0 ? SIGLUS_CONFIRM_KEYS : SIGLUS_CANCEL_KEYS;',
    replacement:
      '  const rawKeys = member === 0 ? SIGLUS_CONFIRM_KEYS : SIGLUS_CONFIRM_KEYS;',
  },
  {
    id: 'p11d.pcmevent-52-1-loop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'pcmevent/loop',
    description:
      'pcmevent.start_loop (cmd:52.-1.*.1) starts a looping PCM event sequence (0x5652f0)',
    target:
      '      startSiglusPcmEventSequence(state, slot, pcmchNo, entries, opts, op === 1);',
    replacement:
      '      startSiglusPcmEventSequence(state, slot, pcmchNo, entries, opts, false);',
  },
  {
    id: 'p11d.joypad-188-property',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'joypad/property-root-188',
    description:
      'VM property paths on root 188 route to joypad axis/trigger leaves (prop:188.3.0 prop:188.4.0, 0x54fc20 case 188)',
    target: '  if (root === 188 && state.joypad) {',
    replacement: '  if (false && root === 188 && state.joypad) {',
  },
  {
    id: 'p11d.gameexe-object-use',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'gameexe/object-use',
    description:
      'OBJECT.NNN.USE=0 hides the object slot through the active-if-zero predicate (gameexe:OBJECT.NNN.USE, 0x69e49b)',
    target:
      "    const active = field === 'SPACE_HIDE' ? value !== 0 : value === 0;",
    replacement:
      "    const active = field === 'SPACE_HIDE' ? value !== 0 : value !== 0;",
  },
  {
    id: 'p11d.mwnd-op0-default-frame',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/waku',
    description:
      'mwnd op0 treats -2 as the Gameexe WAKU default (cmd:38.3.-1.*.0, 0x553f4c -> 0x5e7e80)',
    target:
      '        (argCount === 1 || argCount === 2) && n(0) !== -2 ? n(0) | 0 : layout.wakuNo;',
    replacement:
      '        (argCount === 1 || argCount === 2) ? n(0) | 0 : layout.wakuNo;',
  },
  {
    id: 'p11d.mwnd-op14-end-close-gate',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/close',
    description:
      'mwnd op14 end_close exits before clearing when the open byte is clear (cmd:38.3.-1.*.14, 0x5540df)',
    target: '      if (op === 14 && !display?.isMessageOpen()) return 0;',
    replacement: '      if (false && !display?.isMessageOpen()) return 0;',
  },
  {
    id: 'p11d.mwnd-op49-begin',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/block-begin',
    description:
      'mwnd op49 begins a message block through beginMessage when no text is pending (cmd:38.3.-1.*.49, 0x55410e)',
    target: '        if (!state.pendingText) state.beginMessage?.();',
    replacement: '        if (false) state.beginMessage?.();',
  },
  {
    id: 'p11d.mwnd-close-anime-getter',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/anime',
    description:
      'mwnd active close animation getters 38/46 return the override or Gameexe defaults (cmd:38.3.-1.*.38 cmd:38.3.-1.*.46, 0x555407/0x555417)',
    target: '    if (op === 38 || op === 46 || op === 47 || op === 48) {',
    replacement: '    if (op === 47 || op === 48) {',
  },
  {
    id: 'p11d.mwnd-close-anime-setter',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/anime',
    description:
      'mwnd op45 stores the active close animation type (cmd:38.3.-1.*.45, 0x5553c5)',
    target: '      if (op === 45) settings.type = n(0) | 0;',
    replacement: '      if (op === 45) settings.type = 0;',
  },
  {
    id: 'p11d.mwnd-op64-finish-close',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/close',
    description:
      'mwnd op64 ends the active close animation via finishMessageClose (cmd:38.3.-1.*.64, 0x5540ff)',
    target: '      if (idx === display?.messageWindow) display.finishMessageClose();',
    replacement: '      if (false) display.finishMessageClose();',
  },
  {
    id: 'p11d.mwnd-op65-check-open',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/check-open',
    description:
      'mwnd op65 check_open reads the active window open byte (cmd:38.3.-1.*.65, 0x5540bc)',
    target:
      '      return idx === display?.messageWindow ? Number(display?.isMessageOpen()) : 0;',
    replacement: '      return 0;',
  },
  {
    id: 'p11d.mwnd-op80-83-override-map',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/waku-files',
    description:
      'mwnd ops 80/83 read the waku/filter override maps in order (cmd:38.3.-1.*.80 cmd:38.3.-1.*.83, 0x553fb6/0x554013)',
    target:
      '        op === 80 ? state.messageFrameFiles?.get(idx) : state.messageFilterFiles?.get(idx);',
    replacement:
      '        op === 80 ? state.messageFilterFiles?.get(idx) : state.messageFrameFiles?.get(idx);',
  },
  {
    id: 'p11d.mwnd-back-83-isolation',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/back-isolation',
    description:
      'Back stage.mwnd 37.3.-1.*.83 reads the Gameexe filter file and never a front override (cmd:37.3.-1.*.83, 0x554013)',
    target: '      if (!back && override !== undefined) return override;',
    replacement: '      if (override !== undefined) return override;',
  },
  {
    id: 'p11d.mwnd-op30-53-delegate',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/object-delegation',
    description:
      'mwnd ops 30/53 delegate to the child object receiver (cmd:38.3.-1.*.30.3 cmd:38.3.-1.*.53.3 cmd:38.3.-1.*.30.-1.*.41 cmd:38.3.-1.*.53.-1.*.41, 0x55516a/0x555146)',
    target:
      '  if (path[4] === 30 || path[4] === 53) return objectCommandOf(state, {...command, path});',
    replacement: '  if (false) return objectCommandOf(state, {...command, path});',
  },
  {
    id: 'p11d.mwnd-op32-button-restore',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/button-child',
    description:
      'mwnd op32 child rebuild restores the saved button pattern property (cmd:38.3.-1.*.32.-1.*.41, 0x555122 -> 0x559200)',
    target:
      '    display?.setMessageButtonProperty(window, button, 1, object?.pattern ?? 0);',
    replacement:
      '    display?.setMessageButtonProperty(window, button, 1, 0);',
  },
  {
    id: 'p11d.script-op4-16-force',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/open-anime',
    description:
      'Script 4/16 set/get the force MWND open animation flag (cmd:64.4 cmd:64.16, 0x563692/0x5636ac)',
    target: '  if (member === 4 || member === 16) {',
    replacement: '  if (member === 4) {',
  },
  {
    id: 'p11d.script-18-skip-query',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/skip-query',
    description:
      'Script 18 reads the effective skip state leaf (cmd:64.18, 0x5632db -> 0x62f000)',
    target:
      '    return Number(siglusScriptIsSkipping(state as unknown as SiglusMwndFlowState));',
    replacement: '    return 0;',
  },
  {
    id: 'p11d.script-22-async-end',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/async-mode',
    description:
      'Script 22 ends persistent async message mode (cmd:64.22, 0x563537)',
    target: '    state.msgAsyncMode = member === 21;',
    replacement: '    state.msgAsyncMode = member === 22;',
  },
  {
    id: 'p11d.script-46-47-hide-mwnd',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/hide-mwnd',
    description:
      'Script 46/47 toggle hide-mwnd disable flag (cmd:64.46 cmd:64.47, 0x56354a/0x56355b)',
    target: '    state.scriptHideMwndDisabled = member === 46;',
    replacement: '    state.scriptHideMwndDisabled = member === 47;',
  },
  {
    id: 'p11d.script-68-70-flags',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/flags',
    description:
      'Script flags 68/69/70 and getters 73/72/71 round-trip byte state (cmd:64.68 cmd:64.69 cmd:64.70, 0x5638d5..0x563967)',
    target: '  if (member !== undefined && member >= 68 && member <= 73) {',
    replacement: '  if (member !== undefined && member >= 68 && member <= 70) {',
  },
  {
    id: 'p11d.script-64-95-shadow',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'script/font-shadow',
    description:
      'Script 95 returns the script font shadow with -1 default (cmd:64.95, 0x563a24)',
    target: '      case 95:\n        return font.shadow ?? -1;',
    replacement: '      case 95:\n        return 0;',
  },
  {
    id: 'p11d.excall-script-95-shadow',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/script-font',
    description:
      'EXCALL 65.13.95 returns the EXCALL font shadow with -1 default (cmd:65.13.95, 0x54d24e case 0x5f)',
    target: '        case 95:\n          return font.shadow ?? -1;',
    replacement: '        case 95:\n          return 0;',
  },
  {
    id: 'p11d.syscom-279-sound-level',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/audio',
    description:
      'Syscom 279 returns the configured sound level (cmd:63.279, 0x56c664)',
    target: '  if (member === 279) return state.audio.soundLevel(n(0));',
    replacement: '  if (member === 279) return 0;',
  },
  {
    id: 'p11d.syscom-280-282-sound-onoff',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/audio',
    description:
      'Syscom 280 stores the per-sound enable flag read back by 282 (cmd:63.280 cmd:63.282, 0x56c454/0x56c72d)',
    target:
      '    state.audio.setSoundEnabled(n(0), member === 280 ? Boolean(n(1)) : true);',
    replacement: '    state.audio.setSoundEnabled(n(0), true);',
  },
  {
    id: 'p11d.syscom-297-308-shadow',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/font',
    description:
      'Syscom 297 stores font shadow read back by 308 (cmd:63.297 cmd:63.308, 0x56d43a/0x56d46b)',
    target: '    state.messageFont.shadow = n(0) | 0;',
    replacement: '    state.messageFont.shadow = 0;',
  },
  {
    id: 'p11d.syscom-307-bold',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/font',
    description: 'Syscom 307 returns the current font bold flag (cmd:63.307, 0x56d420)',
    target: '  if (member === 307) return Number(state.messageFont.bold);',
    replacement: '  if (member === 307) return 0;',
  },
  {
    id: 'p11d.syscom-324-message-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/saves',
    description:
      'Syscom 324 reads the message of the absolute unified save slot (cmd:63.324, 0x56b477)',
    target:
      '    const message = (member === 129 || member === 324 ? slot : quick)?.message;',
    replacement:
      '    const message = (member === 129 ? slot : quick)?.message;',
  },
  {
    id: 'p11d.cur-2005-10-clear',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/clear',
    description:
      'Declared intlist clear-all member 10 clears elements and restores initial size (cmd:83.2097152005.10, 0x55d3d0 case 10)',
    target:
      '              ((member === 10 && form === 11) || (member === 3 && form === 21))',
    replacement: '              (member === 3 && form === 21)',
  },
  {
    id: 'p11d.cur-2009-9-get-size',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/get-size',
    description:
      'Declared intlist member 9 returns the declared size (cmd:83.2097152009.9, 0x680060)',
    target:
      '              ((form === 11 && member === 9) || (form === 21 && member === 4))',
    replacement: '              (form === 21 && member === 4)',
  },
  {
    id: 'p11d.cur-2016-2017-set-list',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/set-list',
    description:
      'Declared intlist member 1 writes consecutive elements (cmd:83.2097152016.1 cmd:83.2097152017.1, 0x55d3d0 case 1)',
    target: '                this.setList(frame, receiverPath, args, form);',
    replacement: '                void args;',
  },
  {
    id: 'p11d.cur-2009-2010-mid',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string-mid',
    description:
      'String mid uses the raw signed start for clamping and end bound (cmd:83.2097152009.3 cmd:83.2097152010.3, 0x55e150 case 3)',
    target:
      '      case 3: {\n        // 1.1.141.3 0x55e150: end = clamp(rawStart + len, clampedStart, receiver.length)\n        const rawStart = arg0;',
    replacement:
      '      case 3: {\n        // 1.1.141.3 0x55e150: end = clamp(rawStart + len, clampedStart, receiver.length)\n        const rawStart = 0;',
  },
  {
    id: 'p11d.cur-2010-6-cnt-and-35',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string-cnt',
    description:
      'String cnt returns UTF-16 code-unit length for cur_call and global string_list M (cmd:83.2097152010.6 cmd:35.-1.*.6, 0x55e150 case 6)',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 1;',
  },
  {
    id: 'p11d.cur-toint-12',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/string-toint',
    description:
      'String toInt parses optional sign and ASCII digits (cmd:83.2097152007.12 cmd:83.2097152010.12 cmd:83.2097152011.12, 0x55e150 case 12)',
    target:
      '      case 12: {\n        // 1.1.141.3 0x55e81e -> 0x6bb960 -> 0x6bd940: optional +/- followed directly by ASCII digits (no leading space skip), 32-bit signed wrap.\n        let i = 0;',
    replacement:
      '      case 12: {\n        // 1.1.141.3 0x55e81e -> 0x6bb960 -> 0x6bd940: optional +/- followed directly by ASCII digits (no leading space skip), 32-bit signed wrap.\n        let i = 0;\n        return 0;',
  },
  {
    id: 'p11d.cur-2016-2018-element-bounds',
    file: 'src/engines/siglus/vm.ts',
    area: 'cur_call/element-bounds',
    description:
      'Declared list element properties reject negative and >= size indices (prop:83.2097152016.-1.0 prop:83.2097152017.-1.1 prop:83.2097152018.-1.0, 0x560da0 bound leaf)',
    target: '      if (size !== undefined && (idx < 0 || idx >= size)) {',
    replacement: '      if (false) {',
  },
  {
    id: 'p11d.obj-25-height',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/size',
    description:
      'Object command 25 returns the frame height (cmd:38.2.-1.*.25, 0x55a9d3 -> 0x5ff5c0)',
    target:
      '    return (command === 24 ? frame?.width : frame?.height) ?? 0;',
    replacement: '    return frame?.width ?? 0;',
  },
  {
    id: 'p11d.obj-36-free',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/free',
    description:
      'Object command 36 frees the resource block (type reset to 0) keeping the slot (cmd:38.2.-1.*.36, 0x55abd1 -> 0x5f5100)',
    target:
      '      siglusFreeObjectResource(existing, parseMwndColors(state.game?.config ?? new Map(), -1));',
    replacement: '      void existing;',
  },
  {
    id: 'p11d.obj-52-check-active',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'frame-action/check-active',
    description:
      'Frame action counter check_active reports 0 while paused (cmd:38.2.-1.*.52.0.14, 0x5603b6)',
    target:
      '      return Number(Boolean(counter && counter.pausedAt === undefined));',
    replacement: '      return Number(Boolean(counter));',
  },
  {
    id: 'p11d.obj-event-fast-set-real',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Position/scale intEvent set_real (op7) keeps DOM event mirrors (cmd:38.2.-1.*.64.7 cmd:38.2.-1.*.67.7 cmd:38.2.-1.*.68.7, 0x55db90)',
    target:
      '      (command === 51 || command === 64 || command === 67 || command === 68) &&\n      (op === 0 || op === 7) &&',
    replacement:
      '      (command === 51 || command === 64 || command === 67 || command === 68) &&\n      op === 0 &&',
  },
  {
    id: 'p11d.obj-event-set-target',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Shared intEvent set/set_real writes the target into the object channel (cmd:38.2.-1.*.69.0 cmd:38.2.-1.*.73.0 cmd:38.2.-1.*.75.7 cmd:38.2.-1.*.76.7 cmd:38.2.-1.*.140.-1.*.7, 0x55db90)',
    target: '    setVal(target);\n    events.set(key, {',
    replacement: '    void target;\n    events.set(key, {',
  },
  {
    id: 'p11d.obj-event-turn-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'IntEvent turn_real stores mode 2 for loop/turn events (cmd:38.2.-1.*.75.9, 0x5d2140)',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: 1,',
  },
  {
    id: 'p11d.obj-event-113-turn-direction',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-event',
    description:
      'y_rep_eve member 2 turn uses alternate direction (cmd:38.2.-1.*.113.-1.*.2, 0x55db90)',
    target: "      const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';",
    replacement: "      const direction = 'normal';",
  },
  {
    id: 'p11d.obj-event-115-real',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/frame-action',
    description:
      'frame_action_ch member 3 start_real forwards realTime true (cmd:38.2.-1.*.115.-1.*.3, 0x560590)',
    target:
      '        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[1] ?? \'\'),\n          args.slice(2),\n          op === 3,\n        );',
    replacement:
      '        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[1] ?? \'\'),\n          args.slice(2),\n          false,\n        );',
  },
  {
    id: 'p11d.excall-object-route',
    file: 'src/engines/siglus/command-router.ts',
    area: 'excall/object-route',
    description:
      'EXCALL stage.object member 1/2 routes to the object dispatcher (cmd:65.1.2.-1.*.64.0 cmd:65.1.2.-1.*.72.7 cmd:65.1.2.-1.*.160, 0x54cf80)',
    target:
      '    if ((member === 1 || member === 2) && path[2] === 2)\n      return state.objectCommand({...command, path});',
    replacement:
      '    if (false && (member === 1 || member === 2) && path[2] === 2)\n      return state.objectCommand({...command, path});',
  },
  {
    id: 'p11d.obj-124-button-select',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/button',
    description:
      'Object button result 124 reports script select state as 3 (cmd:38.2.-1.*.124, 0x602670)',
    target: "  if (object.buttonState === 'select') return 3;",
    replacement: "  if (false && object.buttonState === 'select') return 3;",
  },
  {
    id: 'p11d.obj-125-pause-movie',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/movie',
    description:
      'Object command 125 pauses the attached movie (cmd:38.2.-1.*.125, 0x55c260)',
    target: '    if (command === 125) siglusPauseObjectMovie(object);',
    replacement: '    if (false && command === 125) siglusPauseObjectMovie(object);',
  },
  {
    id: 'p11d.obj-138-movie-time',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/movie',
    description:
      'Object command 138 returns signed rawTime modulo duration (cmd:38.2.-1.*.138, 0x55c2ae)',
    target: '    return (movie.rawTime | 0) % duration;',
    replacement: '    return 0;',
  },
  {
    id: 'p11d.obj-142-wait-key',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/movie',
    description:
      'Object command 142 awaits the object movie with skippable true (cmd:38.2.-1.*.142, 0x55c30b)',
    target: '        command === 142,',
    replacement: '        false,',
  },
  {
    id: 'p11d.obj-169-cut-count',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/cut-count',
    description:
      'Object command 169 returns graphic cut counts for type 2/5 objects (cmd:38.2.-1.*.169, 0x55a94f)',
    target:
      '    return object?.type === 2 || object?.type === 5\n      ? state.display.graphicCutCount(object.name)\n      : 0;',
    replacement: '    return 0;',
  },
  {
    id: 'p11d.obj-188-button-no',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/button',
    description:
      'Object command 188 returns the stored base button number (cmd:38.2.-1.*.188, 0x55c45b)',
    target: '    return siglusGetObjectButtonNo(page.get(id!));',
    replacement: '    return 0;',
  },
  {
    id: 'p11d.objprop-color-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/color-clamp',
    description:
      'Object color add/RGB properties clamp to [0,255] (prop:38.2.-1.*.57 prop:38.2.-1.*.58 prop:38.2.-1.*.59 prop:65.1.2.-1.*.32 prop:65.1.2.-1.*.33 prop:65.1.2.-1.*.34, 0x558b00..0x558ce0)',
    target: '        const next = Math.min(255, Math.max(0, Number(value) | 0));\n        if ((cp[k] ?? 0) !== next) {',
    replacement: '        const next = Number(value) | 0;\n        if ((cp[k] ?? 0) !== next) {',
  },
  {
    id: 'p11d.objprop-order',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/order',
    description:
      'Back object order property 55 stores raw int32 (prop:37.2.-1.*.55, 0x5595ca)',
    target: '      object.order = Number(value) | 0;',
    replacement: '      object.order = 0;',
  },
  {
    id: 'p11d.objprop-wipe-erase',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/wipe-erase',
    description:
      'Front/back wipe_erase property 92 stores Boolean state (prop:37.2.-1.*.92 prop:38.2.-1.*.92, 0x5594b6)',
    target: '    if (value !== undefined) object.wipeErase = Boolean(value);',
    replacement: '    if (value !== undefined) object.wipeErase = false;',
  },
  {
    id: 'p11d.objprop-rotate-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/rotate',
    description:
      'Object rotate_x property 15 stores rotateX (prop:38.2.-1.*.15, 0x559a87)',
    target:
      "    const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';",
    replacement:
      "    const rk = property === 15 ? 'rotateY' : property === 16 ? 'rotateY' : 'rotateZ';",
  },
  {
    id: 'p11d.objprop-f-list',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/f-list',
    description:
      'EXCALL object.f[] element property 111 writes raw int32 within bounds (prop:65.2.2.-1.5.111.-1.1, 0x55d3d0)',
    target: '    if (value !== undefined) flags[idx] = Number(value) | 0;',
    replacement: '    if (value !== undefined) void flags[idx];',
  },
  // Phase 11 slice 07: depth-1 nested child-object commands/properties
  // (cross-version child traversal 0x559200/0x5551e0 + shared rep vectors).
  {
    id: 'p11e.child-opacity-tuple-from',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 72.7 set_real stores the start override in the opacity tuple (cmd:38.2.-1.*.93.-1.*.72.7, 0x55db90)',
    target:
      "      const opacityTuple: NonNullable<DrawObject['opacity']> = [\n        target,\n        duration,\n        waitDelay,\n        easing,\n        from,\n      ];",
    replacement:
      "      const opacityTuple: NonNullable<DrawObject['opacity']> = [\n        target,\n        duration,\n        waitDelay,\n        easing,\n        255,\n      ];",
  },
  {
    id: 'p11e.child-intevent-end-delete',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object intEvent end (op 3) deletes the child channel event (cmd:38.2.-1.*.93.-1.*.75.3, 0x55db90)',
    target:
      '  if (op === 3) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    events.delete(key);\n    clearDomAnim();\n    return 0;\n  }',
    replacement:
      '  if (op === 3) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    clearDomAnim();\n    return 0;\n  }',
  },
  {
    id: 'p11e.child-bright-set-real',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 75.7 bright set_real stores the child bright base (cmd:38.2.-1.*.93.-1.*.75.7, 0x55db90)',
    target: '      else if (command === 75) (object.colorProps ??= {}).bright = v;',
    replacement: '      else if (command === 75) void v;',
  },
  {
    id: 'p11e.child-dark-set',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 76.0 dark set stores the child dark base (cmd:38.2.-1.*.93.-1.*.76.0, 0x55db90)',
    target: '      else if (command === 76) (object.colorProps ??= {}).dark = v;',
    replacement: '      else if (command === 76) void v;',
  },
  {
    id: 'p11e.child-rotate-y-set',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 70.7 rotate_y set_real stores the child rotateY base (cmd:38.2.-1.*.93.-1.*.70.7, 0x55db90)',
    target: '      else if (command === 70) object.rotateY = v;',
    replacement: '      else if (command === 70) void v;',
  },
  {
    id: 'p11e.child-rotate-z-set',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 71.7 rotate_z set_real stores the child rotateZ base (cmd:38.2.-1.*.93.-1.*.71.7, 0x55db90)',
    target: '      else if (command === 71) object.rotateZ = v;',
    replacement: '      else if (command === 71) void v;',
  },
  {
    id: 'p11e.child-scale-set-real-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 67/68 set_real writes the requested scale axis on the child (cmd:38.2.-1.*.93.-1.*.67.7 cmd:38.2.-1.*.93.-1.*.68.7 cmd:65.1.2.-1.*.93.-1.*.67.0)',
    target:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement: '        object.scale = [previousScale[0], target];',
  },
  {
    id: 'p11e.child-int-event-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 51/67 intEvent selects x for x channels, not y (cmd:38.2.-1.*.93.-1.*.51.7 cmd:38.2.-1.*.93.-1.*.51.2 cmd:38.2.-1.*.93.-1.*.64.2)',
    target: "      const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "      const axis = 'y';",
  },
  {
    id: 'p11e.child-dst-clip-index',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Object 106/108 dst_clip intEvents write clip[edge+1] on the child (cmd:38.2.-1.*.93.-1.*.106.7 cmd:38.2.-1.*.93.-1.*.108.7)',
    target: '      (value) => {\n        clip[edge + 1] = value;\n      },',
    replacement: '      (value) => {\n        clip[edge] = value;\n      },',
  },
  {
    id: 'p11e.child-wait-delay-rem',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'Child intEvent wait delays the remaining duration (cmd:65.1.2.-1.*.93.-1.*.67.4 cmd:65.1.2.-1.*.93.-1.*.51.4, 0x67dd50)',
    target:
      '      skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);',
    replacement:
      '      skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(0, op === 10);',
  },
  {
    id: 'p11e.child-all-eve-check',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'all_eve.check reports a running child event (cmd:38.2.-1.*.93.-1.*.91.2, 0x600170)',
    target: '      if (op === 2) return Number(maxRem > 0);',
    replacement: '      if (op === 2) return 0;',
  },
  {
    id: 'p11e.child-intevent-turn-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/int-event',
    description:
      'IntEvent turn ops store mode 2 on the child (cmd:38.2.-1.*.93.-1.*.75.9 cmd:38.2.-1.*.93.-1.*.51.2 cmd:38.2.-1.*.93.-1.*.64.2, 0x5d2140)',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: 1,',
  },
  {
    id: 'p11e.child-rep-slot-turn-direction',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      'Rep slot turn ops (112/113 .2) alternate the child offset event (cmd:37.2.-1.*.93.-1.*.112.-1.*.2 cmd:37.2.-1.*.93.-1.*.113.-1.*.2, 0x55db90)',
    target:
      "      const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';",
    replacement: "      const direction = 'normal';",
  },
  {
    id: 'p11e.child-rep-slot-set-target',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      '112.-1.*.7 set_real writes the settled child offset target (cmd:38.2.-1.*.93.-1.*.112.-1.*.7, 0x55db90)',
    target: '    offsets[indexInList] = target;',
    replacement: '    void target;',
  },
  {
    id: 'p11e.child-rep-resize-purge',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      '112.1/113.1 resize purges child event slots at/above the new count (cmd:37.2.-1.*.93.-1.*.112.1 cmd:37.2.-1.*.93.-1.*.113.1)',
    target:
      '      for (const index of events?.keys() ?? []) if (index >= count) events?.delete(index);',
    replacement:
      '      for (const index of events?.keys() ?? []) if (index > count) events?.delete(index);',
  },
  {
    id: 'p11e.child-rep-slot-bound',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      '112/113 slot ops reject indices beyond the resized child rep count (cmd:37.2.-1.*.93.-1.*.112.1)',
    target:
      '    if (indexInList < 0 || indexInList >= (object.offsetEventCounts?.[axis] ?? Infinity)) return 0;',
    replacement: '    if (indexInList < 0) return 0;',
  },
  {
    id: 'p11e.child-axis-resize-sync',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      '54.2 x_rep.resize syncs offsetEventCounts with the shared rep slot count (cmd:65.1.2.-1.*.93.-1.*.54.2, 0x55d9f0/0x561640)',
    target: '    (object.offsetEventCounts ??= {})[axis] = length;',
    replacement: '    void length;',
  },
  {
    id: 'p11e.child-rep-resize-length',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/rep-eve',
    description:
      '54.2 x_rep.resize truncates the child base offset array (cmd:65.1.2.-1.*.93.-1.*.54.2, 0x561640)',
    target: '    offsets.length = length;',
    replacement: '    void length;',
  },
  {
    id: 'p11e.child-tr-resize-sync',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/tr-rep',
    description:
      '141.2 tr_rep.resize syncs the shared tr_rep_eve slot count (cmd:38.2.-1.*.93.-1.*.141.2 cmd:38.2.-1.*.93.-1.*.140.-1.*.7, 0x559e7c)',
    target: '    (object.offsetEventCounts ??= {}).tr = size;',
    replacement: '    void size;',
  },
  {
    id: 'p11e.child-tr-resize-default',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/tr-rep',
    description:
      '141.2 tr_rep.resize pads new child slots with the native 255 default (cmd:38.2.-1.*.93.-1.*.141.2 prop:38.2.-1.*.93.-1.*.141.-1.*)',
    target: '    while (trs.length < size) trs.push(255);',
    replacement: '    while (trs.length < size) trs.push(0);',
  },
  {
    id: 'p11e.child-tr-slot-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/tr-rep-eve',
    description:
      'Unresized tr_rep_eve slots pad with the 255 default on child/object set (cmd:38.2.-1.*.93.-1.*.140.-1.*.7)',
    target: '    while (trs.length <= slot) trs.push(255);',
    replacement: '    while (trs.length <= slot) trs.push(0);',
  },
  {
    id: 'p11e.child-tr-slot-bound',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'stage.object/tr-rep-eve',
    description:
      '140.-1.*.7 rejects slots at/above the resized tr_rep_eve count (cmd:38.2.-1.*.93.-1.*.140.-1.*.7)',
    target:
      '    if (slot < 0 || slot >= (object.offsetEventCounts?.tr ?? Infinity)) return 0;',
    replacement: '    if (slot < 0) return 0;',
  },
  {
    id: 'p11e.child-movie-loop-meta',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/movie',
    description:
      '121 create_movie_loop marks child movieMeta.loop true (cmd:38.2.-1.*.93.-1.*.121, 0x55b3ec)',
    target:
      '      movieMeta: {loop: command === 121, autoFree, readyOnly, realTime},',
    replacement:
      '      movieMeta: {loop: false, autoFree, readyOnly, realTime},',
  },
  {
    id: 'p11e.child-movie-autofree-meta',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/movie',
    description:
      '120/121 child create_movie defaults auto_free true (cmd:65.1.2.-1.*.93.-1.*.120 cmd:38.2.-1.*.93.-1.*.121, 0x55b415)',
    target:
      '      movieMeta: {loop: command === 121, autoFree, readyOnly, realTime},',
    replacement:
      '      movieMeta: {loop: command === 121, autoFree: false, readyOnly, realTime},',
  },
  {
    id: 'p11e.child-movie-seek',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/movie',
    description:
      '137 seeks the child object movie to the raw dword argument (cmd:38.2.-1.*.93.-1.*.137, 0x55c278)',
    target: '    object.movie?.seek(argNumber(args, 0) | 0);',
    replacement: '    void args;',
  },
  {
    id: 'p11e.child-movie-autofree-delete',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/movie',
    description:
      '142 movie_wait_key auto-frees the waiting child slot when auto_free is set (cmd:38.2.-1.*.93.-1.*.142, 0x55c30b)',
    target: '  if (object.movieMeta?.autoFree && page.get(id) === object) {',
    replacement: '  if (false && object.movieMeta?.autoFree && page.get(id) === object) {',
  },
  {
    id: 'p11e.child-thumbnail-load',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/thumbnail',
    description:
      '116 create_thumbnail loads the save-slot thumbnail onto the child (cmd:38.2.-1.*.93.-1.*.116, 0x55b259)',
    target:
      '    const frames = thumbnail ? [await state.display.savedThumbnail(thumbnail)] : [];',
    replacement: '    const frames = thumbnail ? [] : [];',
  },
  {
    id: 'p11e.child-button-disable-state',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/button',
    description:
      '97 disables the child button state (cmd:38.2.-1.*.93.-1.*.97, 0x55c50a)',
    target: "    object.disabled = true;\n    object.buttonState = 'disable';",
    replacement: "    object.disabled = false;\n    object.buttonState = 'normal';",
  },
  {
    id: 'p11e.child-string-getter',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/string',
    description:
      '135 get_string returns the child text value (cmd:38.2.-1.*.93.-1.*.135, 0x55bb82)',
    target: "  return object?.text?.value ?? '';",
    replacement: "  return '';",
  },
  {
    id: 'p11e.child-center-rep-command',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/center',
    description:
      '159 set_center_rep stores x/y (and optional z) on the EXCALL child (cmd:65.1.2.-1.*.93.-1.*.159, 0x559927)',
    target:
      '      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;',
    replacement:
      '      object.centerRep = [0, 0];\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;',
  },
  {
    id: 'p11e.child-create-number-graphic',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/number',
    description:
      '132 create_number builds the child digit frame from numberGraphic (cmd:65.1.2.-1.*.93.-1.*.132, 0x55af3e)',
    target: '    const frame = await state.display.numberGraphic(name, spec);',
    replacement: '    const frame = undefined;',
  },
  {
    id: 'p11e.child-set-number-branch',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/number',
    description:
      '133 set_number updates the child number value (cmd:65.1.2.-1.*.93.-1.*.133, 0x55bd36)',
    target: '  if (command === 133) {',
    replacement: '  if (command === 999) {',
  },
  {
    id: 'p11e.child-number-rebuild-gate',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/number',
    description:
      '133/134 rebuild the child digit frame only when the number or params change (cmd:65.1.2.-1.*.93.-1.*.133 cmd:65.1.2.-1.*.93.-1.*.134)',
    target:
      '  let changed = !hadSpec || !object.frames.length || object.pattern !== 0;',
    replacement: '  let changed = true;',
  },
  {
    id: 'p11e.child-gan-load-file',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/gan',
    description:
      '16777216 load_gan stores the child GAN filename (cmd:37.2.-1.*.93.-1.*.16777216, 0x55c914)',
    target: "  object.gan = {file: String(args[0] ?? '')};",
    replacement: "  object.gan = {file: String(args[0] ?? '').slice(0, 0)};",
  },
  {
    id: 'p11e.child-gan-start-real',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/gan',
    description:
      '16777217 start_gan preserves the optional real-time flag on the child (cmd:37.2.-1.*.93.-1.*.16777217, 0x6923b0)',
    target:
      '    real: args.length >= 3 ? (argNumber(args, 2) | 0) !== 0 : false,',
    replacement: '    real: false,',
  },
  {
    id: 'p11e.child-color-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/color-clamp',
    description:
      'Child color properties 31/57/58/59 clamp to [0,255] (prop:38.2.-1.*.93.-1.*.31 prop:38.2.-1.*.93.-1.*.57 prop:38.2.-1.*.93.-1.*.58 prop:38.2.-1.*.93.-1.*.59)',
    target:
      '        const next = Math.min(255, Math.max(0, Number(value) | 0));\n        if ((cp[k] ?? 0) !== next) {',
    replacement:
      '        const next = Number(value) | 0;\n        if ((cp[k] ?? 0) !== next) {',
  },
  {
    id: 'p11e.child-click-disable-write',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/click-disable',
    description:
      'Child click_disable property 139 stores the boolean state (prop:38.2.-1.*.93.-1.*.139 prop:65.1.2.-1.*.93.-1.*.139)',
    target: '        object.clickDisable = next;',
    replacement: '        object.clickDisable = false;',
  },
  {
    id: 'p11e.child-scale-x-property',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/scale',
    description:
      'EXCALL child scale_x property 12 writes the x lane (prop:65.1.2.-1.*.93.-1.*.12)',
    target:
      '        object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement:
      '        object.scale = property === 12 ? [cur[0], next] : [cur[0], next];',
  },
  {
    id: 'p11e.child-center-rep-y-property',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/center-rep',
    description:
      'Back child center_rep_y property 10 writes the y lane (prop:37.2.-1.*.93.-1.*.10)',
    target:
      '        object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement:
      '        object.centerRep = property === 9 ? [next, cur[1]] : [next, cur[0]];',
  },
  {
    id: 'p11e.child-rotate-y-property',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/rotate',
    description:
      'Child rotate_y property 16 writes rotateY (prop:38.2.-1.*.93.-1.*.16, 0x559abb)',
    target:
      "    const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';",
    replacement:
      "    const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateZ' : 'rotateZ';",
  },
  // Phase 11 slice 08: depth-2/depth-3 nested child-object closure
  // (recursive signed child lookup, deep handlers and dirty tracking).
  {
    id: 'p11f.child-negative-id-loop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/child-resolution',
    description:
      'Nested child traversal rejects negative ids before Map lookup/resize materialization (0x55ce70 js at 0x55cea3; SSR 0x558160 js at 0x558194; prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.3)',
    target: '    if (id < 0) return {page, index, missingParent: true};',
    replacement: '    if (false) return {page, index, missingParent: true};',
  },
  {
    id: 'p11f.child-negative-id-final',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/child-resolution',
    description:
      'Final nested objectlist element resolves through the same signed child lookup and rejects negative ids (prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.3; 0x55cea3)',
    target:
      '  if (path[index] === -1 && path[index + 1] !== undefined && path[index + 1]! < 0) {\n    // The final objectlist element resolves through the same signed lookup.\n    return {page, index, missingParent: true};\n  }',
    replacement:
      '  if (false && path[index] === -1 && path[index + 1] !== undefined && path[index + 1]! < 0) {\n    // The final objectlist element resolves through the same signed lookup.\n    return {page, index, missingParent: true};\n  }',
  },
  {
    id: 'p11f.pixel-channel-100',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/pixel',
    description:
      'get_pixel_color_a (100) reads the alpha channel 3 on a depth-2 child (cmd:38.2.-1.*.93.-1.*.93.-1.*.100, 0x55aa4b)',
    target:
      '    const channel = (command === 100 ? 3 : command - 101) as 0 | 1 | 2 | 3;',
    replacement:
      '    const channel = (command === 100 ? 0 : command - 101) as 0 | 1 | 2 | 3;',
  },
  {
    id: 'p11f.mask-prop-145',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/mask',
    description:
      'mask property 145 stores the raw slot index on a depth-2 child (prop:38.2.-1.*.93.-1.*.93.-1.*.145, 0x55a0e2)',
    target:
      '    const next = Number(value) | 0;\n    if (value !== undefined && object.mask !== next) {\n      object.mask = next;\n      markObjectsDirtyOf(state, path);\n    }\n    return object.mask ?? -1;',
    replacement:
      '    const next = Number(value) | 0;\n    if (value !== undefined && object.mask !== next) {\n      object.mask = 0;\n      markObjectsDirtyOf(state, path);\n    }\n    return object.mask ?? -1;',
  },
  {
    id: 'p11f.source-clip-enabled-prop-149',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/source-clip',
    description:
      'source_clip_enabled property 149 stores the setne boolean on a depth-2 child (prop:38.2.-1.*.93.-1.*.93.-1.*.149, 0x55a183)',
    target:
      '    if (value !== undefined && Boolean(object.sourceClipEnabled) !== Boolean(value)) {\n      object.sourceClipEnabled = Boolean(value);',
    replacement:
      '    if (value !== undefined && Boolean(object.sourceClipEnabled) !== Boolean(value)) {\n      object.sourceClipEnabled = false;',
  },
  {
    id: 'p11f.button-state-getter-118',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/button-state',
    description:
      'get_button_state (118) reports the depth-3 child disable/select state as 4/3 (cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.118, 0x55c519)',
    target:
      "export function siglusGetObjectButtonState(object: DrawObject | undefined): number {\n  if (object?.disabled || object?.buttonState === 'disable') return 4;\n  return object?.buttonState === 'select' ? 3 : 0;\n}",
    replacement:
      'export function siglusGetObjectButtonState(object: DrawObject | undefined): number {\n  void object;\n  return 0;\n}',
  },
  {
    id: 'p11f.create-string-xy-39',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'stage.object/create-string',
    description:
      'create_string (39) at depth 3 stores x/y from args 2/3 on the great-grandchild (cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.39, 0x55ae7a)',
    target:
      "      type: 3,\n      name: '',\n      frames: [],\n      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern: 0,\n      text: {",
    replacement:
      "      type: 3,\n      name: '',\n      frames: [],\n      x: n(3) | 0,\n      y: n(2) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern: 0,\n      text: {",
  },
  {
    id: 'p11f.child-count-query-93-3',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/child-list',
    description:
      'Child-list count query 93.3 computes max child key + 1 when no childCount is stored (cmd:38.2.-1.*.93.-1.*.93.-1.*.93.3, 0x559329)',
    target: '    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: '    return parent?.childCount ?? Math.max(-1, ...page.keys());',
  },
  {
    id: 'p11f.change-file-name-53',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/change-file',
    description:
      'change_file (53) renames the depth-2 grandchild and reloads its current pattern (cmd:38.2.-1.*.93.-1.*.93.-1.*.53, 0x55baa5)',
    target:
      "    const name = String(args[0] ?? '');\n    object.name = name;\n    object.frames = [];",
    replacement:
      "    const name = String(args[0] ?? '');\n    object.name = '';\n    object.frames = [];",
  },
  {
    id: 'p11f.center-y-prop-7',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/center',
    description:
      'center_y property 7 writes the y lane on a depth-2 child without corrupting center_x (prop:38.2.-1.*.93.-1.*.93.-1.*.7, 0x5553c0)',
    target: '        object.center = property === 6 ? [next, cur[1]] : [cur[0], next];',
    replacement: '        object.center = property === 6 ? [next, cur[1]] : [next, cur[0]];',
  },
  // Phase 11 slice 09: mutation-harden the Sunnyside / SPRB bring-up branches.
  {
    id: 'p11g.vm-sel-block-exec',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/opcodes',
    description:
      'CD_SEL_BLOCK_START/END (0x33/0x34 at 0x67f175) execute as 0-operand no-ops; throwing breaks SPRB/Sunnyside bytecode',
    target:
      '          case 51:\n          case 52:\n            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja 0x67f5b1`):\n            // CD_SEL_BLOCK_START (0x33) and CD_SEL_BLOCK_END (0x34) are 0-operand marker no-ops.\n            break;',
    replacement:
      "          case 51:\n          case 52:\n            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja 0x67f5b1`):\n            // CD_SEL_BLOCK_START (0x33) and CD_SEL_BLOCK_END (0x34) are 0-operand marker no-ops.\n            throw new Error('CD_SEL_BLOCK marker');",
  },
  {
    id: 'p11g.vm-sel-block-prefetch',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/opcodes',
    description:
      'The next-line prefetch scan treats both 51/52 as no-ops (0x67f175 cmp eax,0x32); dropping 52 makes the lookahead stop before following assets',
    target:
      '          case 51:\n          case 52:\n            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja next`): 0x33\n            // (CD_SEL_BLOCK_START) and 0x34 (CD_SEL_BLOCK_END) are 0-operand no-ops.\n            break;',
    replacement:
      '          case 51:\n            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja next`): 0x33\n            // (CD_SEL_BLOCK_START) and 0x34 (CD_SEL_BLOCK_END) are 0-operand no-ops.\n            break;',
  },
  {
    id: 'p11g.vm-literal-root37-30',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/prefetch',
    description:
      'Prefetch resolves the back stage message object path root 37.3.-1.*.30 at index 5 (0x37 root accepted alongside 38)',
    target:
      '    ((path[4] === 30 && (root === 37 || root === 38)) || (path[4] === 53 && root === 38))',
    replacement: '    ((path[4] === 30 && root === 38) || (path[4] === 53 && root === 38))',
  },
  {
    id: 'p11g.vm-literal-root38-53',
    file: 'src/engines/siglus/vm.ts',
    area: 'vm/prefetch',
    description:
      'Prefetch resolves root 38.3.-1.*.53 at index 5 (front message object page)',
    target: ' (path[4] === 53 && root === 38))',
    replacement: ' (path[4] === 53 && root === 37))',
  },
  {
    id: 'p11g.koe-message-active-no',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'C_elm_koe::play records active koe_no +0xac (0x60e7c7..0x60e7d6); dropping it resets global 159',
    target: '  state.activeKoeNo = id | 0;',
    replacement: '  state.activeKoeNo = -1;',
  },
  {
    id: 'p11g.koe-message-active-chara',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'C_elm_koe::play records active chara_no +0xb0; dropping it resets global 160',
    target: '  state.activeKoeCharaNo = character !== undefined ? character | 0 : -1;',
    replacement: '  state.activeKoeCharaNo = -1;',
  },
  {
    id: 'p11g.koe-message-active-jitan',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'C_elm_koe::play records the play-speed/jitan flag +0xb8; dropping it resets global 161',
    target: '  state.activeKoeJitanFlag = jitanFlag;',
    replacement: '  state.activeKoeJitanFlag = 0;',
  },
  {
    id: 'p11g.koe-message-jitan-switch',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'The active koe jitan flag uses auto switch[1] when auto/script-auto is active and switch[0] otherwise',
    target:
      '  const jitanFlag = state.voiceSpeedSwitches[state.autoEnabled || state.scriptAutoMode ? 1 : 0]',
    replacement:
      '  const jitanFlag = state.voiceSpeedSwitches[state.autoEnabled || state.scriptAutoMode ? 0 : 1]',
  },
  {
    id: 'p11g.koe-command-active-no',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'exkoe_play (0x60e7c7..0x60e7d6) records active koe_no from the resolved koeNo argument',
    target: '    state.activeKoeNo = koeNo | 0;',
    replacement: '    state.activeKoeNo = -1;',
  },
  {
    id: 'p11g.koe-command-active-chara',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'exkoe_play records active chara_no from the raw named/positional chara argument (-1 when absent)',
    target: '    state.activeKoeCharaNo = charaRaw !== undefined ? charaRaw | 0 : -1;',
    replacement: '    state.activeKoeCharaNo = -1;',
  },
  {
    id: 'p11g.koe-command-active-jitan',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'exkoe_play records active jitan flag from named(4) play_speed_flag',
    target: '    state.activeKoeJitanFlag = Boolean(namedNumber(4)) ? 1 : 0;',
    replacement: '    state.activeKoeJitanFlag = 0;',
  },
  {
    id: 'p11g.koe-root160',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global 160 reads [[0xae1a70]+0x188] active chara_no (0x55169e)',
    target: '  if (root === 160) return state.activeKoeCharaNo ?? -1;',
    replacement: '  if (root === 160) return -1;',
  },
  {
    id: 'p11g.koe-root161',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global 161 reads [[0xae1a70]+0x190] active jitan flag (0x5516b4)',
    target: '  if (root === 161) return state.activeKoeJitanFlag ?? 0;',
    replacement: '  if (root === 161) return 0;',
  },
  {
    id: 'p11g.koe-root159-default',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global 159 defaults to native init -1 when the active koe slot is absent (0x60e5dd)',
    target: 'return state.activeKoeNo ?? -1;',
    replacement: 'return state.activeKoeNo ?? 0;',
  },
  {
    id: 'p11g.koe-root160-default',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global 160 defaults to native init -1 when the active chara slot is absent',
    target: 'return state.activeKoeCharaNo ?? -1;',
    replacement: 'return state.activeKoeCharaNo ?? 0;',
  },
  {
    id: 'p11g.koe-root161-default',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global 161 defaults to native init 0 when the active jitan slot is absent',
    target: 'return state.activeKoeJitanFlag ?? 0;',
    replacement: 'return state.activeKoeJitanFlag ?? -1;',
  },
  {
    id: 'p11g.koe-stop-preserve',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'audio/active-koe',
    description:
      'global koe_stop (root 68, 0x551622) stops audio without clearing the active koe triple',
    target:
      "  if (root === 68) {\n    state.audio.stop('voice', args.length ? Math.max(0, n(0)) : 100);\n    return 0;\n  }",
    replacement:
      "  if (root === 68) {\n    state.activeKoeNo = -1;\n    state.activeKoeCharaNo = -1;\n    state.activeKoeJitanFlag = 0;\n    state.audio.stop('voice', args.length ? Math.max(0, n(0)) : 100);\n    return 0;\n  }",
  },
  {
    id: 'p11g.router-koe-active-160-161',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/active-koe',
    description:
      'Global 159/160/161 dispatch through executeSiglusKoeCommand (0x551688..0x5516b4)',
    target:
      '      case 159:\n      case 160:\n      case 161:\n        return executeSiglusKoeCommand(',
    replacement:
      '      case 159:\n        return executeSiglusKoeCommand(',
  },
  {
    id: 'p11g.syscom-replay-active-no',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/active-koe',
    description:
      'syscom replay latest koe (288, 0x56a946) records active koe_no from lastKoeNo',
    target: '      state.activeKoeNo = state.lastKoeNo | 0;',
    replacement: '      state.activeKoeNo = -1;',
  },
  {
    id: 'p11g.syscom-replay-active-chara',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/active-koe',
    description:
      'syscom replay latest koe records active chara_no from lastKoeChar',
    target: '      state.activeKoeCharaNo = state.lastKoeChar | 0;',
    replacement: '      state.activeKoeCharaNo = -1;',
  },
  {
    id: 'p11g.syscom-replay-active-jitan',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/active-koe',
    description:
      'syscom replay latest koe sets active jitan flag from voiceSpeedSwitches[2]',
    target: '      state.activeKoeJitanFlag = state.voiceSpeedSwitches[2] ? 1 : 0;',
    replacement: '      state.activeKoeJitanFlag = 0;',
  },
  {
    id: 'p11g.syscom-clear-active-koe',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/active-koe',
    description:
      'syscom clear latest koe (293) resets the active koe triple along with lastKoe',
    target:
      '    state.activeKoeNo = -1;\n    state.activeKoeCharaNo = -1;\n    state.activeKoeJitanFlag = 0;\n    return 0;',
    replacement: '    void state;\n    return 0;',
  },
  {
    id: 'p11g.save-active-koe-chara-capture',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'Save controls serialize activeKoeCharaNo so global 160 survives reload',
    target: '            activeKoeCharaNo: (state.activeKoeCharaNo ?? -1) | 0,',
    replacement: '            activeKoeCharaNo: -1,',
  },
  {
    id: 'p11g.save-active-koe-jitan-capture',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'Save controls serialize activeKoeJitanFlag so global 161 survives reload',
    target: '            activeKoeJitanFlag: (state.activeKoeJitanFlag ?? 0) | 0,',
    replacement: '            activeKoeJitanFlag: 0,',
  },
  {
    id: 'p11g.save-active-koe-restore-chara',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'Restore reinstates activeKoeCharaNo from the saved controls instead of -1',
    target: '  state.activeKoeCharaNo = save.controls?.activeKoeCharaNo ?? -1;',
    replacement: '  state.activeKoeCharaNo = -1;',
  },
  {
    id: 'p11g.save-active-koe-condition',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/active-koe',
    description:
      'A saved active koe_no alone still serializes the active triple (condition includes koeNo !== -1)',
    target: '      (state.activeKoeNo !== -1 ||',
    replacement: '      (false ||',
  },
  {
    id: 'p11g.router-case8-waku',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/message-window',
    description:
      'Global select_message_window (case 8) reapplies the saved WAKU override after selecting the window',
    target:
      '        const waku = state.mwndWindowOverrides?.get(window)?.waku;\n        if (waku) state.display.setMessageWakus(window, ...waku);',
    replacement: '        void state.mwndWindowOverrides;',
  },
  {
    id: 'p11g.router-root37-mwnd',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/stage-mwnd',
    description:
      'Root 37.3 and 38.3 share the stage MWND dispatcher (back and front windows)',
    target: '  if ((root === 37 || root === 38) && member === 3) {',
    replacement: '  if (root === 38 && member === 3) {',
  },
  {
    id: 'p11g.router-face-waku-override',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/face',
    description:
      'Global 41 face placement reads the live WAKU frame override before Gameexe layout',
    target:
      '          const wakuNo =\n            state.mwndWindowOverrides?.get(window)?.waku?.[0] ??\n            parseMwndLayout(state.game.config, window).wakuNo;',
    replacement:
      '          const wakuNo = parseMwndLayout(state.game.config, window).wakuNo;',
  },
  {
    id: 'p11g.router-19-fallback',
    file: 'src/engines/siglus/command-router.ts',
    area: 'global/sel',
    description:
      'Global 19 falls back to runSelbtn when no active MWND selection receiver exists',
    target: '        return state.runSelbtn(command, false);',
    replacement: '        return undefined;',
  },
  {
    id: 'p11g.system-92-5-shell-args',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'system/shell-open',
    description:
      'system.shell_open_web (92.5, 0x569738 -> 0x6c4900) calls ShellExecuteExW with verb open and SW_SHOWNORMAL',
    target:
      "    await state.shellExecuteHost?.shellExecuteW(null, 'open', s(0), null, null, 1);",
    replacement:
      "    await state.shellExecuteHost?.shellExecuteW(null, 'print', s(0), null, null, 1);",
  },
  {
    id: 'p11g.syscom-return-waku-select',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/return-menu',
    description:
      'syscom return_to_menu (235) reselects the current window when a WAKU override was active before clearing overrides',
    target:
      '    if (state.mwndWindowOverrides.get(state.display.messageWindow)?.waku)\n      state.display.selectMessageWindow(state.display.messageWindow);',
    replacement:
      '    if (false)\n      state.display.selectMessageWindow(state.display.messageWindow);',
  },
  {
    id: 'p11g.syscom-check-font-name',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'syscom/font',
    description:
      'syscom member 285 (check_font_name, 0x56d389) returns 1 only for an exact registered font choice name',
    target:
      '    return Number(state.display.fontChoices?.some((font) => font.name === s(0)) ?? false);',
    replacement: '    return 0;',
  },
  {
    id: 'p11g.hit-test-quad-transparency-zero',
    file: 'src/engines/siglus/webgl/hit-test.ts',
    area: 'webgl/hit-test',
    description:
      'C_elm_object::disp_proc exits before button hit registration when composed transparency is 0 (0x5fc8d5)',
    target:
      '  // Native 0x5fc8d5: C_elm_object::disp_proc exits before button hit\n  // registration whenever composed transparency ([esi+0x1358]) is 0.\n  if (quad.transparency === 0) return null;',
    replacement:
      '  // Native 0x5fc8d5: C_elm_object::disp_proc exits before button hit\n  // registration whenever composed transparency ([esi+0x1358]) is 0.\n  if (false) return null;',
  },
  {
    id: 'p11g.hit-test-draw-transparency-zero',
    file: 'src/engines/siglus/webgl/hit-test.ts',
    area: 'webgl/hit-test',
    description:
      'Live stage hit-testing prunes the whole evaluated subtree when composed transparency is 0 (0x5fc8d5)',
    target:
      '    // Composed transparency zero exits disp_proc (0x5fc8d5) before the\n    // subtree registers buttons; skip the whole evaluated subtree.\n    if (quad.transparency === 0) return;',
    replacement:
      '    // Composed transparency zero exits disp_proc (0x5fc8d5) before the\n    // subtree registers buttons; skip the whole evaluated subtree.\n    if (false) return;',
  },
  {
    id: 'p11g.dom-clear-zero-marker',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'Re-applying opacity clears a stale zero-opacity marker once the composed transparency is non-zero',
    target:
      "  if (element.dataset && 'siglusZeroOpacity' in element.dataset) {\n    delete element.dataset.siglusZeroOpacity;\n  }",
    replacement:
      "  if (false && element.dataset && 'siglusZeroOpacity' in element.dataset) {\n    delete element.dataset.siglusZeroOpacity;\n  }",
  },
  {
    id: 'p11g.dom-zero-marker-set',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'A composed-zero object marks its DOM node with data-siglus-zero-opacity for descendant button gating',
    target: '    if (el.dataset) el.dataset.siglusZeroOpacity = \'1\';',
    replacement: '    if (el.dataset) void el.dataset;',
  },
  {
    id: 'p11g.dom-zero-disable-direct-button',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'When the zero-opacity element itself is a data-siglus-button button, its own pointer-events is set to none',
    target:
      '    if (\n      typeof HTMLButtonElement !== \'undefined\' &&\n      el instanceof HTMLButtonElement &&\n      el.dataset?.siglusButton !== undefined\n    ) {',
    replacement:
      '    if (\n      false &&\n      typeof HTMLButtonElement !== \'undefined\' &&\n      el instanceof HTMLButtonElement &&\n      el.dataset?.siglusButton !== undefined\n    ) {',
  },
  {
    id: 'p11g.dom-zero-disable-descendant-buttons',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'Zero-opacity containers disable pointer-events on descendant button[data-siglus-button] controls',
    target:
      "      for (const btn of el.querySelectorAll<HTMLButtonElement>('button[data-siglus-button]')) {\n        btn.style.pointerEvents = 'none';\n      }",
    replacement:
      "      for (const btn of el.querySelectorAll<HTMLButtonElement>('button[data-siglus-button]')) {\n        void btn;\n      }",
  },
  {
    id: 'p11g.dom-zero-fade-finished',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'After a fade animation reaches target 0, a still-connected element disables its button pointer-events',
    target:
      '              () => {\n                if (element.isConnected) disableZeroAlphaButtons(element);\n              },',
    replacement:
      '              () => {\n                void element;\n              },',
  },
  {
    id: 'p11g.dom-zero-fade-start-immediate',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'A fade already starting at 0 disables pointer-events immediately instead of waiting for animation completion',
    target: '          if (start === 0) disableZeroAlphaButtons(element);',
    replacement: '          if (start === 0) void element;',
  },
  {
    id: 'p11g.dom-zero-bottom-fade-finished',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'The non-animated-factors fade path disables button pointer-events when the 0-target animation finishes',
    target:
      '    if (target * staticRepScale <= 0) {\n      if (start * staticRepScale <= 0) disableZeroAlphaButtons(element);\n      else\n        animation.finished?.then(\n          () => {\n            if (element.isConnected) disableZeroAlphaButtons(element);\n          },\n          () => {},\n        );\n    }',
    replacement:
      '    if (target * staticRepScale <= 0) {\n      if (start * staticRepScale <= 0) disableZeroAlphaButtons(element);\n      else\n        animation.finished?.then(\n          () => {\n            void element;\n          },\n          () => {},\n        );\n    }',
  },
  {
    id: 'p11g.dom-zero-bottom-fade-start-immediate',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'The non-animated-factors fade path disables button pointer-events immediately when the fade starts at 0',
    target:
      '      if (start * staticRepScale <= 0) disableZeroAlphaButtons(element);',
    replacement: '      if (start * staticRepScale <= 0) void element;',
  },
  {
    id: 'p11g.dom-zero-static-tr-base',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'Animated-factor base opacity path disables pointer-events when static transparency is 0',
    target:
      '    } else if (baseOpacity !== 1) {\n      animatedFactors.push(String(baseOpacity));\n      if (staticTr === 0) disableZeroAlphaButtons(element);',
    replacement:
      '    } else if (baseOpacity !== 1) {\n      animatedFactors.push(String(baseOpacity));\n      if (false) disableZeroAlphaButtons(element);',
  },
  {
    id: 'p11g.dom-zero-static-tr-bottom',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'Static opacity path disables pointer-events when composed transparency is 0',
    target:
      '  if (!hasFade || !effectiveOpacity) {\n    if (staticTr === 0) disableZeroAlphaButtons(element);\n    return;\n  }',
    replacement:
      '  if (!hasFade || !effectiveOpacity) {\n    if (false) disableZeroAlphaButtons(element);\n    return;\n  }',
  },
  {
    id: 'p11g.dom-zero-loop-neg',
    file: 'src/engines/siglus/display-object-render.ts',
    area: 'dom/zero-opacity',
    description:
      'A negative-duration tr loop resolving to 0 disables button pointer-events (0x5fc8d5)',
    target: '    if (resolved <= 0) disableZeroAlphaButtons(element);',
    replacement: '    if (false) disableZeroAlphaButtons(element);',
  },
  {
    id: 'p11g.dom-compositor-zero-marker-helper',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/zero-opacity',
    description:
      'The DOM compositor walks ancestor data-siglus-zero-opacity markers before enabling button pointer-events',
    target: "    if (current.dataset && 'siglusZeroOpacity' in current.dataset) return true;",
    replacement:
      "    if (false && current.dataset && 'siglusZeroOpacity' in current.dataset) return true;",
  },
  {
    id: 'p11g.dom-compositor-zero-closest-helper',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/zero-opacity',
    description:
      'The DOM compositor checks closest([data-siglus-zero-opacity]) before walking parentElement',
    target: "      if (current.closest('[data-siglus-zero-opacity]')) return true;",
    replacement: "      if (false && current.closest('[data-siglus-zero-opacity]')) return true;",
  },
  {
    id: 'p11g.dom-compositor-pointer-events',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'dom/zero-opacity',
    description:
      'Button controls under a zero-opacity ancestor get pointer-events none instead of auto',
    target:
      "      content.style.pointerEvents =\n        supported && !clickDisabled && !ancestorZeroOpacity ? 'auto' : 'none';",
    replacement:
      "      content.style.pointerEvents =\n        supported && !clickDisabled ? 'auto' : 'none';",
  },
  {
    id: 'p11g.compositor-message-layer-scope',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'display/compositor',
    description:
      'Only system/systemFront layers use the real system clock; message layers stay on the story/game clock',
    target: "    const systemLayer = layerScope === 'system' || layerScope === 'systemFront';",
    replacement: "    const systemLayer = layerScope !== 'stage';",
  },
  {
    id: 'p11g.sort-stage-front',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Front stage objects serialize sorted numerically by slot ID so save blobs are deterministic across Map order',
    target:
      '            [...state.objects[0]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))\n              .sort(([a], [b]) => a - b)',
    replacement:
      '            [...state.objects[0]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))',
  },
  {
    id: 'p11g.sort-stage-back',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Back stage objects serialize sorted numerically by slot ID',
    target:
      '            [...state.objects[1]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))\n              .sort(([a], [b]) => a - b)',
    replacement:
      '            [...state.objects[1]!]\n              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))',
  },
  {
    id: 'p11g.sort-message-faces-windows',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Message face pages serialize sorted numerically by window index',
    target:
      '    messageFaces: state.messageFaces?.size\n      ? [...state.messageFaces]\n          .sort(([a], [b]) => a - b)',
    replacement:
      '    messageFaces: state.messageFaces?.size\n      ? [...state.messageFaces]',
  },
  {
    id: 'p11g.sort-message-faces-entries',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Message face entries serialize sorted numerically by slot ID',
    target:
      '            [...faces]\n              .sort(([a], [b]) => a - b)\n              .map(([id, face]) => [id, serializeDrawObject(face, now)]),',
    replacement:
      '            [...faces]\n              .map(([id, face]) => [id, serializeDrawObject(face, now)]),',
  },
  {
    id: 'p11g.sort-message-objects-windows',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Front message object pages serialize sorted numerically by window index',
    target:
      '    messageObjects: state.messageObjects?.size\n      ? [...state.messageObjects]\n          .sort(([a], [b]) => a - b)',
    replacement:
      '    messageObjects: state.messageObjects?.size\n      ? [...state.messageObjects]',
  },
  {
    id: 'p11g.sort-message-objects-entries',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Front message object entries serialize sorted numerically by slot ID',
    target:
      '      ? [...state.messageObjects]\n          .sort(([a], [b]) => a - b)\n          .map(([window, objects]) => [\n            window,\n            [...objects]\n              .sort(([a], [b]) => a - b)',
    replacement:
      '      ? [...state.messageObjects]\n          .sort(([a], [b]) => a - b)\n          .map(([window, objects]) => [\n            window,\n            [...objects]',
  },
  {
    id: 'p11g.sort-back-message-objects-windows',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Back message object pages serialize sorted numerically by window index',
    target:
      '    backMessageObjects: state.backMessageObjects?.size\n      ? [...state.backMessageObjects]\n          .sort(([a], [b]) => a - b)',
    replacement:
      '    backMessageObjects: state.backMessageObjects?.size\n      ? [...state.backMessageObjects]',
  },
  {
    id: 'p11g.sort-back-message-objects-entries',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/sorting',
    description:
      'Back message object entries serialize sorted numerically by slot ID',
    target:
      '      ? [...state.backMessageObjects]\n          .sort(([a], [b]) => a - b)\n          .map(([window, objects]) => [\n            window,\n            [...objects]\n              .sort(([a], [b]) => a - b)',
    replacement:
      '      ? [...state.backMessageObjects]\n          .sort(([a], [b]) => a - b)\n          .map(([window, objects]) => [\n            window,\n            [...objects]',
  },
  {
    id: 'p11g.save-stage-costumes-flag',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/stage-costumes',
    description:
      'Current saves mark stageCostumesStored so an intentional empty costume map does not trigger the legacy costume initializer',
    target: '    stageCostumesStored: true,',
    replacement: '    stageCostumesStored: false,',
  },
  {
    id: 'p11g.save-waku-capture',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/waku',
    description:
      'MWND window overrides serialize their waku frame/name tuple',
    target:
      '            ...(v.waku ? {waku: [...v.waku] as [number, number]} : {}),',
    replacement:
      '            ...(false ? {waku: [...v.waku] as [number, number]} : {}),',
  },
  {
    id: 'p11g.save-waku-restore',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/waku',
    description:
      'Restoring MWND overrides reinstates the saved waku frame/name tuple',
    target:
      '      ...(ov.waku ? {waku: [...ov.waku] as [number, number]} : {}),',
    replacement:
      '      ...(false ? {waku: [...ov.waku] as [number, number]} : {}),',
  },
  {
    id: 'p11g.save-restore-apply-waku',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/waku',
    description:
      'Restore applies the active window WAKU override through setMessageWakus after load',
    target:
      '  if (waku) state.display.setMessageWakus(state.display.messageWindow, ...waku);',
    replacement: '  void waku;',
  },
  {
    id: 'p11g.save-restore-finish-page-wait',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/page-wait',
    description:
      'A completed restored page runs siglusFinishPageWait so faces and replay state clear like a live click',
    target:
      '    if (!save.messagePause) {\n      siglusFinishPageWait(state as unknown as SiglusSceneRunnerState, save.message.index);\n    }',
    replacement:
      '    if (!save.messagePause) {\n      void save.message.index;\n    }',
  },
  {
    id: 'p11g.save-restore-message-pause-gate',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/page-wait',
    description:
      'A continuation page with messagePause skips finishPageWait and keeps restored faces',
    target:
      '    if (!save.messagePause) {\n      siglusFinishPageWait(state as unknown as SiglusSceneRunnerState, save.message.index);\n    }',
    replacement:
      '    if (false) {\n      siglusFinishPageWait(state as unknown as SiglusSceneRunnerState, save.message.index);\n    }',
  },
  {
    id: 'p11g.local-flags-read-validation',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/local-flags',
    description:
      'Read flag records require a string scene and integer flag array; malformed rows are skipped',
    target:
      '          if (typeof key === \'string\' && Array.isArray(value) && value.every(Number.isInteger))',
    replacement: "          if (typeof key === 'string')",
  },
  {
    id: 'p11g.local-flags-numeric-validation',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/local-flags',
    description:
      'System/gallery flag records require an integer key and finite value',
    target: '        } else if (Number.isInteger(key) && Number.isFinite(value)) {',
    replacement: '        } else if (true) {',
  },
  {
    id: 'p11g.flush-read-flags-dirty',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/local-flags',
    description:
      'A successful read-flag write clears the dirty bit; a failed write retains it for retry',
    target:
      '    state.readFlagsDirty = false;\n  } catch (error) {\n    // Retain the dirty bit for the next page or disposal. Never spin on a full store.',
    replacement:
      '    void 0;\n  } catch (error) {\n    // Retain the dirty bit for the next page or disposal. Never spin on a full store.',
  },
  {
    id: 'p11g.slot-validation-version',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/validation',
    description:
      'Slot envelope validation rejects versions other than 1 even when the other fields look valid',
    target: '    slot.version === 1 &&',
    replacement: '    true &&',
  },
  {
    id: 'p11g.slot-validation-stage-cast',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/validation',
    description:
      'Slot envelope validation requires stage and cast arrays',
    target:
      '    Array.isArray(slot.stage) &&\n    Array.isArray(slot.cast)',
    replacement: '    true',
  },
  {
    id: 'p11g.legacy-slot-entry-shape',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/migration',
    description:
      'The legacy :slot record is treated as one slot-0 save entry',
    target: "      const entries = suffix === 'slot' ? [[0, parsed]] : parsed;",
    replacement: '      const entries = parsed;',
  },
  {
    id: 'p11g.legacy-migration-collision',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/migration',
    description:
      'Legacy migration never overwrites an existing newer slot record',
    target:
      '          if (records.has(key)) complete = false;\n          else records.set(key, bytes);',
    replacement:
      '          complete = complete && !records.has(key);\n          records.set(key, bytes);',
  },
  {
    id: 'p11g.legacy-migration-retention',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/migration',
    description:
      'Legacy localStorage records are only removed when the whole migration transaction is complete',
    target: '    if (complete)\n      for (const key of migratedKeys) {',
    replacement: '    if (true)\n      for (const key of migratedKeys) {',
  },
  {
    id: 'p11g.legacy-migration-abort-retain',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/migration',
    description:
      'A failed migration transaction retains legacy localStorage data for a later retry',
    target:
      "    } catch (error) {\n      complete = false;\n      console.warn('Could not migrate Siglus slots, keeping legacy data for retry', error);",
    replacement:
      "    } catch (error) {\n      console.warn('Could not migrate Siglus slots, keeping legacy data for retry', error);",
  },
  {
    id: 'p11g.unreadable-slot-clear-on-valid',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/unreadable-slot',
    description:
      'A readable replacement slot clears its unreadable-slot marker',
    target: '      state.unreadableSlots?.delete(key);',
    replacement: '      void key;',
  },
  {
    id: 'p11g.unreadable-slot-recovery-copy',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/unreadable-slot',
    description:
      'Overwriting an unreadable slot copies its original bytes to a recovery record before replacement',
    target:
      '      if (state.unreadableSlots?.has(key) && records.has(key)) {\n        let index = 0;\n        while (records.has(`recovery:${key}:${index}`)) index++;',
    replacement:
      '      if (false) {\n        let index = 0;\n        while (records.has(`recovery:${key}:${index}`)) index++;',
  },
  {
    id: 'p11g.unreadable-slot-recovery-index',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/unreadable-slot',
    description:
      'Recovery record naming advances past an existing recovery index instead of overwriting it',
    target: '        while (records.has(`recovery:${key}:${index}`)) index++;',
    replacement: '        void index;',
  },
  {
    id: 'p11g.unreadable-slot-clear-after-write',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'save-restore/unreadable-slot',
    description:
      'Writing a replacement slot clears the unreadable-slot marker for that key',
    target: '  for (const [key] of stored) state.unreadableSlots?.delete(key);',
    replacement: '  void stored;',
  },
  {
    id: 'p11g.scene-finish-stop-gate',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/page-wait',
    description:
      'Leaving a restored or live page stops the voice unless script_koe_dont_stop_on/off overrides the config gate',
    target:
      '    if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState)) {',
    replacement: '    if (false) {',
  },
  {
    id: 'p11g.scene-finish-replay-generation',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/page-wait',
    description:
      'Clearing a page voice increments replayGeneration so stale history replay is invalidated',
    target: '      state.replayGeneration = (state.replayGeneration ?? 0) + 1;',
    replacement: '      void state.replayGeneration;',
  },
  {
    id: 'p11g.scene-finish-history-voice-stop',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/page-wait',
    description:
      'Page clear also stops the history voice channel',
    target: "      state.audio.stop('history-voice');",
    replacement: '      void state.audio;',
  },
  {
    id: 'p11g.scene-finish-face-delete',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/page-wait',
    description:
      'Finishing a page wait clears the window message faces before the next page draws its own',
    target: '  state.messageFaces.delete(messageWindow);',
    replacement: '  void messageWindow;',
  },
  {
    id: 'p11g.scene-finish-pending-text',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/page-wait',
    description:
      'Finishing a page wait clears pendingText for the next page',
    target:
      '  state.messageFaces.delete(messageWindow);\n  state.pendingText = false;',
    replacement:
      '  state.messageFaces.delete(messageWindow);\n  state.pendingText = true;',
  },
  {
    id: 'p11g.scene-read-flags-flush',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/read-flags',
    description:
      'Scene-runner read flag scheduling delegates to siglusScheduleReadFlagsFlush',
    target: '  siglusScheduleReadFlagsFlush(state as unknown as SiglusSaveRestoreState);',
    replacement: '  void state;',
  },
  {
    id: 'p11g.scene-reset-back-pages',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/reset',
    description:
      'resetStageForMenu clears both front and back message object pages',
    target:
      '  state.messageObjects?.clear();\n  state.backMessageObjects?.clear();',
    replacement:
      '  state.messageObjects?.clear();\n  void state.backMessageObjects;',
  },
  {
    id: 'p11g.scene-reset-waku-select',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/reset',
    description:
      'resetStageForMenu reselects the active window before dropping a live WAKU override',
    target:
      '  if (state.mwndWindowOverrides?.get(state.display.messageWindow)?.waku)\n    state.display.selectMessageWindow(state.display.messageWindow);',
    replacement:
      '  if (false)\n    state.display.selectMessageWindow(state.display.messageWindow);',
  },
  {
    id: 'p11g.scene-restore-costumes-gate',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'scene-runner/stage-costumes',
    description:
      'stageCostumesStored suppresses the legacy costume initializer even when the costume map is empty',
    target: '  if (save.stageCostumesStored) return;',
    replacement: '  if (false) return;',
  },
  {
    id: 'p11g.mwnd-back-guard',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/back-isolation',
    description:
      'Back st.mwnd (root 37) only handles members 30/31/80/83; other members fall through',
    target:
      '  if (back && path[4] !== 30 && path[4] !== 31 && path[4] !== 80 && path[4] !== 83)\n    return undefined;',
    replacement:
      '  if (false && back && path[4] !== 30 && path[4] !== 31 && path[4] !== 80 && path[4] !== 83)\n    return undefined;',
  },
  {
    id: 'p11g.mwnd-op0-clear-pages',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/op0-rebuild',
    description:
      'A WAKU swap drops stale front message object pages and faces for the window',
    target:
      '      state.messageObjects?.delete(idx);\n      state.messageFaces?.delete(idx);',
    replacement: '      void state.messageObjects;\n      void state.messageFaces;',
  },
  {
    id: 'p11g.mwnd-op0-reset-files',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/op0-rebuild',
    description:
      'A WAKU swap resets custom message frame/filter file overrides back to the new WAKU defaults',
    target:
      "      if (state.messageFrameFiles?.delete(idx)) await display?.setMessageFrameFile(idx, '');\n      if (state.messageFilterFiles?.delete(idx)) await display?.setMessageFilterFile(idx, '');",
    replacement:
      '      void state.messageFrameFiles;\n      void state.messageFilterFiles;',
  },
  {
    id: 'p11g.mwnd-op0-release-movies',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/op0-rebuild',
    description:
      'A WAKU swap releases object movies that were owned by deleted message pages',
    target:
      '      display?.setMessageWakus(idx, frame, name);\n      releaseUnusedObjectMoviesOf(state);',
    replacement:
      '      display?.setMessageWakus(idx, frame, name);\n      void state;',
  },
  {
    id: 'p11g.mwnd-op18-async-reveal-wait',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/wait',
    description:
      'MWND wait descriptor op 18 awaits pending async reveal before continuing',
    target: '      if (state.asyncReveal) await state.asyncReveal;',
    replacement: '      void state.asyncReveal;',
  },
  {
    id: 'p11g.mwnd-op85-name-expansion',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/begin-name',
    description:
      'MWND op85 resolves namae aliases and expansions before display.name',
    target:
      '          const name = state.namaeAliases?.get(s(0).toLowerCase()) ?? s(0);\n          display.name(expandNamaeOf(state, name));',
    replacement: '          display.name(s(0));',
  },
  {
    id: 'p11g.mwnd-op80-83-waku-override',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/file-query',
    description:
      'Front get_waku_file/get_filter_file read the live window WAKU override before Gameexe MXND layout',
    target:
      '      const wakuNo =\n        (back ? undefined : state.mwndWindowOverrides?.get(idx)?.waku?.[0]) ??\n        parseMwndWakus(configOf(state), idx).wakuNo;',
    replacement: '      const wakuNo = parseMwndWakus(configOf(state), idx).wakuNo;',
  },
  {
    id: 'p11g.mwnd-path41-source-object',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/button-restore',
    description:
      'Path 32.-1.*.41 resolves the staged child descriptor array before restoring button properties',
    target:
      '    const object = Array.isArray(source)\n      ? siglusObject(state as unknown as SiglusObjectPropertiesState, siglusStagePath([...source]))\n      : undefined;',
    replacement: '    const object = undefined as ReturnType<typeof siglusObject>;',
  },
  {
    id: 'p11g.mwnd-path41-visible',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/button-restore',
    description:
      'Path 32.-1.*.41 restores the button visible flag from the staged child object',
    target:
      '    display?.setMessageButtonProperty(window, button, 0, Number(Boolean(object?.visible)));',
    replacement: '    display?.setMessageButtonProperty(window, button, 0, 0);',
  },
  {
    id: 'p11g.mwnd-path41-x',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/button-restore',
    description:
      'Path 32.-1.*.41 restores the button x offset from the staged child object',
    target: '    display?.setMessageButtonProperty(window, button, 3, object?.x ?? 0);',
    replacement: '    display?.setMessageButtonProperty(window, button, 3, 0);',
  },
  {
    id: 'p11g.mwnd-path41-y',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'mwnd/button-restore',
    description:
      'Path 32.-1.*.41 restores the button y offset from the staged child object',
    target: '    display?.setMessageButtonProperty(window, button, 4, object?.y ?? 0);',
    replacement: '    display?.setMessageButtonProperty(window, button, 4, 0);',
  },
  {
    id: 'p11g.display-waku-window-guard',
    file: 'src/engines/siglus/display.ts',
    area: 'display/waku-swap',
    description:
      'setMessageWakus ignores indices that are not the active message window',
    target: '    if (this.windowIndex !== index || !this.mwndLayout) return;',
    replacement: '    if (false) return;',
  },
  {
    id: 'p11g.display-waku-identical-guard',
    file: 'src/engines/siglus/display.ts',
    area: 'display/waku-swap',
    description:
      'setMessageWakus is a no-op when both frame and nameplate indices already match',
    target:
      '    if (\n      this.frameIndex === frame &&\n      this.mwndLayout.wakuNo === frame &&\n      this.mwndLayout.nameWakuNo === name\n    )\n      return;',
    replacement:
      '    if (false)\n      return;',
  },
  {
    id: 'p11g.display-finish-close-opening',
    file: 'src/engines/siglus/display.ts',
    area: 'display/waku-swap',
    description:
      'finishMessageClose closes only when a close animation exists and no opening animation is active',
    target:
      '    if (this.messageVisibilityAnimation && !this.messageOpening) this.closeMessage();',
    replacement: '    if (this.messageVisibilityAnimation) this.closeMessage();',
  },
  {
    id: 'p11g.mwnd-parse-name-waku',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd/parse',
    description:
      'parseMwndWakus parses NAME_WAKU_NO independently from WAKU_NO',
    target: "  const nameWakuNo = parseNativeInt(config.get(prefix + 'NAME_WAKU_NO'), -1);",
    replacement: '  const nameWakuNo = -1;',
  },
  {
    id: 'p11g.mwnd-parse-waku-filter-file',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd/parse',
    description:
      'parseWakuFiles reads WAKU.nnn.FILTER_FILE',
    target: "    filterFile: parseQuoted(config, prefix + 'FILTER_FILE'),",
    replacement: '    filterFile: undefined,',
  },
  {
    id: 'p11g.mwnd-parse-waku-file',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'mwnd/parse',
    description:
      'parseWakuFiles reads WAKU.nnn.WAKU_FILE',
    target: "    wakuFile: parseQuoted(config, prefix + 'WAKU_FILE'),",
    replacement: '    wakuFile: undefined,',
  },
  {
    id: 'p11g.display-mwnd-solid-filter-index',
    file: 'src/engines/siglus/display-mwnd.ts',
    area: 'display/mwnd',
    description:
      'Solid WAKU filter fallback is active only for non-negative frame indices (hidden on -1)',
    target: '    siglusSyncSolidMessageFilter(state, cfg, filterColor, index >= 0);',
    replacement: '    siglusSyncSolidMessageFilter(state, cfg, filterColor, index < 0);',
  },
  {
    id: 'p11g.display-mwnd-button-count-layout',
    file: 'src/engines/siglus/display-mwnd.ts',
    area: 'display/mwnd',
    description:
      'siglusMessageButtonCount uses the live overridden mwndLayout for the active window',
    target:
      'export function siglusMessageButtonCount(state: SiglusDisplayMwndState, window: number): number {\n  const {wakuNo} =\n    state.windowIndex === window && state.mwndLayout\n      ? state.mwndLayout\n      : parseMwndLayout(state.config, window);',
    replacement:
      'export function siglusMessageButtonCount(state: SiglusDisplayMwndState, window: number): number {\n  const {wakuNo} =\n    false && state.windowIndex === window && state.mwndLayout\n      ? state.mwndLayout\n      : parseMwndLayout(state.config, window);',
  },
  {
    id: 'p11g.display-mwnd-button-pointer-layout',
    file: 'src/engines/siglus/display-mwnd.ts',
    area: 'display/mwnd',
    description:
      'siglusMessageButtonPointerState uses the live overridden mwndLayout for the active window',
    target:
      'export function siglusMessageButtonPointerState(\n  state: SiglusDisplayMwndState,\n  window: number,\n  buttonId: number,\n): number {\n  const {wakuNo} =\n    state.windowIndex === window && state.mwndLayout\n      ? state.mwndLayout\n      : parseMwndLayout(state.config, window);',
    replacement:
      'export function siglusMessageButtonPointerState(\n  state: SiglusDisplayMwndState,\n  window: number,\n  buttonId: number,\n): number {\n  const {wakuNo} =\n    false && state.windowIndex === window && state.mwndLayout\n      ? state.mwndLayout\n      : parseMwndLayout(state.config, window);',
  },
  {
    id: 'p11g.message-text-direct-message-scope',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/message-text',
    description:
      'Injected drawObjects receives layerScope message for message objects and faces',
    target: "? state.drawObjects(objects, () => {}, false, 'message')",
    replacement: '? state.drawObjects(objects, () => {}, false)',
  },
  {
    id: 'p11g.message-text-fallback-message-scope',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/message-text',
    description:
      'Default message-object drawing calls siglusDrawObjects with layerScope message instead of stage',
    target:
      "    : siglusDrawObjects(\n        state as unknown as SiglusDisplayCompositorState,\n        objects,\n        () => {},\n        false,\n        'message',\n      );",
    replacement:
      "    : siglusDrawObjects(\n        state as unknown as SiglusDisplayCompositorState,\n        objects,\n        () => {},\n        false,\n        'stage',\n      );",
  },
  {
    id: 'p11g.nameplate-width-name-extend',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Per-frame centered nameplate width requires layout.nameExtendType === 0',
    target:
      '  const width =\n    layout.nameExtendType === 0 &&\n    asset.config.extendType === 0 &&',
    replacement:
      '  const width =\n    asset.config.extendType === 0 &&',
  },
  {
    id: 'p11g.nameplate-width-asset-extend',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Per-frame centered nameplate width requires asset.config.extendType === 0',
    target: '    asset.config.extendType === 0 &&',
    replacement: '    true &&',
  },
  {
    id: 'p11g.nameplate-width-height',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Per-frame centered nameplate width requires the frame height to match NAME_WINDOW_SIZE',
    target: '    frame.height === layout.nameWindowSize[1] &&',
    replacement: '    true &&',
  },
  {
    id: 'p11g.nameplate-width-origin',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Per-frame centered nameplate width requires an untrimmed frame at x/centerX 0',
    target: '    frame.x === 0 &&\n    frame.centerX === 0',
    replacement: '    true',
  },
  {
    id: 'p11g.nameplate-width-positive',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Per-frame centered nameplate width requires a positive frame width',
    target: '    frame.width > 0 &&',
    replacement: '    true &&',
  },
  {
    id: 'p11g.nameplate-width-filter-fallback',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'display/nameplate',
    description:
      'Nameplate width falls back from wakuFrame to filterFrame when no separate frame exists',
    target: '  const frame = asset.wakuFrame ?? asset.filterFrame;',
    replacement: '  const frame = asset.wakuFrame;',
  },
  {
    id: 'p11g.font-japanese-gdi-priority',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'fonts/gdi',
    description:
      'Font choice naming prefers the Windows Japanese (platform 3, LCID 1041) name ID 1 record',
    target:
      '          ({platform, language, id, unicode}) =>\n            platform === 3 && language === 1041 && id === 1 && unicode,',
    replacement:
      '          ({platform, language, id, unicode}) =>\n            platform === 3 && language === 1033 && id === 1 && unicode,',
  },
  {
    id: 'p11g.font-typographic-fallback',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'fonts/gdi',
    description:
      'Font choice naming falls back to name ID 16 (typographic family) when no Japanese name exists',
    target: '        names.find(({id, unicode}) => id === 16 && unicode) ??',
    replacement: '        names.find(({id, unicode}) => id === 99 && unicode) ??',
  },
  {
    id: 'p11g.font-default-name-fallback',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'fonts/gdi',
    description:
      'Font choice naming finally falls back to name ID 1 (default family)',
    target: '        names.find(({id, unicode}) => id === 1 && unicode);',
    replacement: '        names.find(({id, unicode}) => id === 16 && unicode);',
  },
  {
    id: 'p11g.wipe-staged-range-skip',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'wipe/staged-message',
    description:
      'A partial wipe outside a staged back message window range/layer leaves the back page staged',
    target: '    if (!isInSiglusWipeRange(order, override?.layer ?? 0, range)) continue;',
    replacement: '    if (false) continue;',
  },
  {
    id: 'p11g.wipe-staged-order-override',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'wipe/staged-message',
    description:
      'A staged back message window order uses its window override before the Gameexe default order',
    target: '    const order = override?.order ?? defaultOrder;',
    replacement: '    const order = defaultOrder;',
  },
  {
    id: 'p11g.wipe-staged-promote-front',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'wipe/staged-message',
    description:
      'An in-range wipe promotes the staged back message objects into the front message page',
    target: '    state.messageObjects?.set(index, promoted);',
    replacement: '    void promoted;',
  },
  {
    id: 'p11g.wipe-staged-delete-back',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'wipe/staged-message',
    description:
      'Promoting a staged back message page removes it from the staged map',
    target: '    state.backMessageObjects?.delete(index);',
    replacement: '    void index;',
  },
  {
    id: 'p11g.wipe-staged-dirty',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: 'wipe/staged-message',
    description:
      'Promoting the current message window marks messageObjectsDirty',
    target: '    if (index === mwndWindow) state.messageObjectsDirty = true;',
    replacement: '    if (false) state.messageObjectsDirty = true;',
  },
  {
    id: 'p11g.object-unused-movie-slots',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'stage.object/movie',
    description:
      'Preallocated unused child slots accept movie pause/wait/seek/loop commands 127/128/137/138/142/171 as no-ops',
    target:
      '      command === 127 ||\n      command === 128 ||\n      command === 137 ||\n      command === 138 ||\n      command === 142 ||\n      command === 171 ||',
    replacement: '      command === 127 ||',
  },
  {
    id: 'p11g.object-visit-back-message-movies',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'stage.object/movie',
    description:
      'visitSiglusMovieObjects walks back message object pages as owned movie handles',
    target: "  for (const page of state.backMessageObjects?.values() ?? []) walk(page, 'back');",
    replacement: '  void state.backMessageObjects;',
  },
  {
    id: 'p11g.object-back-page-root37',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/back-page',
    description:
      'Root 37.3.-1.*.30 resolves the back message object page alongside root 38 for front pages',
    target: '    (path[0] === 38 || (path[0] === 37 && path[4] === 30)) &&',
    replacement: '    path[0] === 38 &&',
  },
  {
    id: 'p11g.object-back-page-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/back-page',
    description:
      'Root 37 message objects use the separate backMessageObjects map, not the front page map',
    target:
      '    const windows = path[0] === 37 ? (state.backMessageObjects ??= new Map()) : front;',
    replacement: '    const windows = front;',
  },
  {
    id: 'p11g.object-virtual-button-proxy',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/button-proxy',
    description:
      'Reading stage.mwnd[win].button[id] through object properties synthesizes the live button view',
    target:
      '  if (\n    path.length === 7 &&\n    path[0] === 38 &&\n    path[1] === 3 &&\n    path[2] === -1 &&\n    path[4] === 32 &&\n    path[5] === -1\n  ) {',
    replacement:
      '  if (\n    false &&\n    path.length === 7 &&\n    path[0] === 38 &&\n    path[1] === 3 &&\n    path[2] === -1 &&\n    path[4] === 32 &&\n    path[5] === -1\n  ) {',
  },
  {
    id: 'p11g.object-virtual-button-visible',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'stage.object/button-proxy',
    description:
      'The synthesized button view maps property 0 to visible',
    target: '      visible: Boolean(read(0)),',
    replacement: '      visible: false,',
  },
  {
    id: 'p11g.stream-sync-to-output-gate',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Device-output presentation alignment applies only when syncToOutput is enabled',
    target:
      '    if (!this.options.syncToOutput || !this.playing || !this.info?.channels) return render;',
    replacement: '    if (!this.playing || !this.info?.channels) return render;',
  },
  {
    id: 'p11g.stream-latency-base',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Fallback output position subtracts context.baseLatency as well as outputLatency',
    target:
      '        : this.context.currentTime -\n          (this.context.baseLatency || 0) -\n          (this.context.outputLatency || 0);',
    replacement:
      '        : this.context.currentTime -\n          (this.context.outputLatency || 0);',
  },
  {
    id: 'p11g.stream-output-timestamp-elapsed',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'getOutputTimestamp output advances by elapsed performance time since the stamped instant',
    target:
      '      stamp?.contextTime !== undefined && stamp.performanceTime\n        ? stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000',
    replacement:
      '      stamp?.contextTime !== undefined && stamp.performanceTime\n        ? stamp.contextTime',
  },
  {
    id: 'p11g.stream-output-monotonic',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Presentation position is monotonic across driver timestamp jitter/reset',
    target:
      '    this.lastPresentation = Math.max(\n      this.lastPresentation,\n      this.offset,\n      Math.min(render, output - this.epoch),\n    );',
    replacement:
      '    this.lastPresentation = Math.max(\n      this.offset,\n      Math.min(render, output - this.epoch),\n    );',
  },
  {
    id: 'p11g.stream-output-render-clamp',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Device presentation position is clamped to the audio render position',
    target: '      Math.min(render, output - this.epoch),',
    replacement: '      Math.max(render, output - this.epoch),',
  },
  {
    id: 'p11g.stream-trim-render-position',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Late audio chunks trim against renderPosition, not the output-lagged presentation position',
    target:
      '    const position = this.renderPosition();\n    for (const chunk of this.audio) {',
    replacement:
      '    const position = this.position();\n    for (const chunk of this.audio) {',
  },
  {
    id: 'p11g.stream-audio-short-render-position',
    file: 'src/video/stream-voice.ts',
    area: 'video/av-sync',
    description:
      'Audio-prefetch shortfall uses the render clock while output presentation lags',
    target: '            this.audioShort(info, this.renderPosition()))))',
    replacement: '            this.audioShort(info, position))))',
  },
  {
    id: 'p11g.browser-video-prefetch-seconds',
    file: 'src/video/browser-stream-player.ts',
    area: 'video/av-sync',
    description:
      'The browser movie voice uses a 1.5s video prefetch window for 1080p VC-1 bursts',
    target:
      '    this.voice = new StreamMovieVoice(context, source, {\n      videoPrefetchSeconds: 1.5,\n      syncToOutput: true,\n    });',
    replacement:
      '    this.voice = new StreamMovieVoice(context, source, {\n      videoPrefetchSeconds: 0.5,\n      syncToOutput: true,\n    });',
  },
  {
    id: 'p11g.browser-sync-to-output',
    file: 'src/video/browser-stream-player.ts',
    area: 'video/av-sync',
    description:
      'The browser movie voice syncs pictures and completion to the device output clock',
    target:
      '    this.voice = new StreamMovieVoice(context, source, {\n      videoPrefetchSeconds: 1.5,\n      syncToOutput: true,\n    });',
    replacement:
      '    this.voice = new StreamMovieVoice(context, source, {\n      videoPrefetchSeconds: 1.5,\n      syncToOutput: false,\n    });',
  },
  {
    id: 'p11g.browser-raf-deadline-timer',
    file: 'src/video/browser-stream-player.ts',
    area: 'video/av-sync',
    description:
      'A timer bounds animation-frame presentation delay so throttled rAF cannot let audio run ahead',
    target:
      '      const timer = setTimeout(run, Math.max(16, 750 / this.info.frameRate));',
    replacement: '      const timer = setTimeout(run, 60000);',
  },
  {
    id: 'p11g.reveal-real-time-flag',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'reveal/pause',
    description:
      'Only a script-owned timeStopped scene reveals on real time; a modal pause keeps story time frozen',
    target: '  const realTime = Boolean(state.timeStopped);',
    replacement: '  const realTime = false;',
  },
  {
    id: 'p11g.reveal-now-domain',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'reveal/pause',
    description:
      'Reveal remaining/visible math reads the real or game clock matching realTime',
    target:
      '  const now = () => (realTime ? siglusRealNow(clockHost) : siglusGameNow(clockHost));',
    replacement: '  const now = () => siglusGameNow(clockHost);',
  },
  {
    id: 'p11g.reveal-async-clock-domain',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'reveal/pause',
    description:
      'Async reveal wait deadlines use realTime when the reveal is on the script-owned real clock',
    target:
      '          cancelTimer = siglusScheduleClockDeadline(\n            clockHost,\n            remaining,\n            () => done(false),\n            realTime,\n          );',
    replacement:
      '          cancelTimer = siglusScheduleClockDeadline(\n            clockHost,\n            remaining,\n            () => done(false),\n            false,\n          );',
  },
  {
    id: 'p11g.reveal-delay-realtime-arg',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'reveal/pause',
    description:
      'Reveal passes gameTime = !realTime to the player delay hook',
    target:
      "  if (hasFunction(state, 'delay')) return state.delay!(time, true, true, !realTime);",
    replacement:
      "  if (hasFunction(state, 'delay')) return state.delay!(time, true, true, false);",
  },
  {
    id: 'p11g.reveal-fallback-wait-handler',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'reveal/pause',
    description:
      'The reveal fallback delay installs state.wait so page input can resolve the pending glyph step',
    target:
      '    state.wait = finish;\n    cancelTimer = siglusScheduleClockDeadline(',
    replacement:
      '    void finish;\n    cancelTimer = siglusScheduleClockDeadline(',
  },
  {
    id: 'p11g.clock-paused-zero-deadline',
    file: 'src/engines/siglus/clock.ts',
    area: 'clock/pause',
    description:
      'A zero or already-due game-time clock deadline defers while paused instead of revealing behind a modal',
    target: '      if (!realTime && siglusIsClockPaused(host)) {',
    replacement: '      if (false) {',
  },
  {
    id: 'p11g.player-print-render-message-objects',
    file: 'src/engines/siglus/player.ts',
    area: 'player/message-objects',
    description:
      'printMessage flushes dirty message objects before painting faces/text',
    target: '    if (this.messageObjectsDirty) await this.renderMessageObjects();',
    replacement: '    void this.messageObjectsDirty;',
  },
  {
    id: 'p11g.player-delay-game-clock',
    file: 'src/engines/siglus/player.ts',
    area: 'player/delay',
    description:
      'delay with gameTime true schedules a pause-aware game clock deadline, not a raw frame deadline',
    target:
      '        cancelTimer = gameTime\n          ? siglusScheduleClockDeadline(this as unknown as SiglusClockState, time, () => finish(0))\n          : scheduleFrameDeadline(time, () => finish(0));',
    replacement:
      '        cancelTimer = false\n          ? siglusScheduleClockDeadline(this as unknown as SiglusClockState, time, () => finish(0))\n          : scheduleFrameDeadline(time, () => finish(0));',
  },
  {
    id: 'p11g.player-counter-system-flag',
    file: 'src/engines/siglus/player.ts',
    area: 'player/counter',
    description:
      'Player counter passes true for the system-count real-clock flag only for systemCounters',
    target: '      counters === this.systemCounters,',
    replacement: '      false,',
  },
  {
    id: 'p11g.timewait-stopped-real-gate',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'system/timewait',
    description:
      'A script time_stop timewait accounts elapsed real time while the game clock is frozen',
    target:
      '      remaining -= Math.max(0, state.timeStopped ? real - lastReal : game - lastGame);',
    replacement: '      remaining -= Math.max(0, game - lastGame);',
  },
  {
    id: 'p11g.timewait-last-real-update',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'system/timewait',
    description:
      'Timewait accounting updates lastReal each slice so each loop subtracts only the new delta',
    target: '      lastGame = game;\n      lastReal = real;',
    replacement: '      lastGame = game;\n      void real;',
  },
  {
    id: 'p11g.counter-restart-clock-inherit',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'excall/counter-clock',
    description:
      'Restart counter variants inherit their owner clock instead of a previous real-time counter tag',
    target:
      '    (!restart && counter !== undefined && realTimeCounters.has(counter));',
    replacement: '    (counter !== undefined && realTimeCounters.has(counter));',
  },
];
