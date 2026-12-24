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
];
