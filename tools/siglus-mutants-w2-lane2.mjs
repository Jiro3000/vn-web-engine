// Wave 2 Lane 2 semantic mutants (button-groups.ts, frame-actions.ts, mwnd-commands.ts, mwnd.ts, object-properties.ts, namae-cgtable.ts)
export const W2_LANE2_MUTANTS = [
  // --- stage / excall objbtngroup (button-groups.ts) ---
  {
    id: 'w2l2s1.btngroup-select-cancel-se',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'button-groups start_cancel default SE stays -1 (not 0) for cmd:38.6.-1.*.1 cmd:65.-1.*.1.6.-1.*.1 cmd:65.0.-1.*.6.-1.*.1',
    target: 'const cancelSe = command === 10 && args.length ? Number(args[0]) | 0 : -1;',
    replacement: 'const cancelSe = command === 10 && args.length ? Number(args[0]) | 0 : 0;',
  },
  {
    id: 'w2l2s1.btngroup-start-cancel-flag',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'button-groups start_cancel must record the cancel group flag (cmd:65.1.6.-1.*.10 cmd:38.6.-1.*.10)',
    target: 'state.cancelGroups.add(group);',
    replacement: 'state.cancelGroups.delete(group);',
  },
  {
    id: 'w2l2s1.btngroup-start-active',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'button-groups start/start_cancel must activate the group (cmd:37.6.-1.*.2 cmd:65.-1.*.1.6.-1.*.2)',
    target: 'state.activeGroups.add(group);\n      if (command === 10) {',
    replacement: 'state.activeGroups.delete(group);\n      if (command === 10) {',
  },
  {
    id: 'w2l2s1.btngroup-init-props',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'button-groups init must clear receiver order/layer/cancel_priority props (cmd:38.6.-1.*.4 cmd:65.1.6.-1.*.4)',
    target:
      '      if (command === 4) {\n        state.lastGroupResults?.delete(group);\n        state.lastGroupActions?.delete(group);\n        state.groupHitNos?.delete(group);\n        state.groupPushedNos?.delete(group);\n        if (propKeyPrefix) initGroupProperties(state, propKeyPrefix);\n      }',
    replacement:
      '      if (command === 4) {\n        state.lastGroupResults?.delete(group);\n        state.lastGroupActions?.delete(group);\n        state.groupHitNos?.delete(group);\n        state.groupPushedNos?.delete(group);\n      }',
  },
  {
    id: 'w2l2s1.btngroup-pushed-zero',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'button-groups sticky pushed_no must record live value 0 as sticky (cmd:38.6.-1.*.7 cmd:65.1.6.-1.*.7 cmd:65.-1.*.1.6.-1.*.7)',
    target: 'if (livePushed >= 0) (state.groupPushedNos ??= new Map()).set(group, livePushed);',
    replacement: 'if (livePushed > 0) (state.groupPushedNos ??= new Map()).set(group, livePushed);',
  },

  // --- frame_action (frame-actions.ts) ---
  {
    id: 'w2l2s1.frameaction-overwrite-end',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'frame-actions overwriting an active frame_action must end the previous action first (cmd:79.1)',
    target: 'if (previous) await runSiglusFrameActionEnd(state, key, previous);',
    replacement: 'if (previous) void previous;',
  },
  {
    id: 'w2l2s1.frameaction-end-counter',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'frame-actions end callback pins the counter to endTime, not endTime+1 (cmd:79.2)',
    target: 'const endCounter = action.endTime === -1 ? 0 : action.endTime;',
    replacement: 'const endCounter = action.endTime === -1 ? 0 : action.endTime + 1;',
  },

  // --- stage.mwnd commands (mwnd-commands.ts) ---
  {
    id: 'w2l2s1.mwnd-close-op2',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd close op 2 must route through the close/close_wait branch (cmd:38.3.-1.*.2)',
    target: 'if (op === 2 || op === 13 || op === 14 || op === 22) {',
    replacement: 'if (op === 13 || op === 14 || op === 22) {',
  },
  {
    id: 'w2l2s1.mwnd-button-event-active',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd button position event active query 51.5 returns the display event state (cmd:38.3.-1.*.32.-1.*.51.5)',
    target:
      '    if (path[8] === 5)\n      return Number(display?.messageButtonPositionEventActive(window, button, axis));',
    replacement: '    if (path[8] === 5) return 0;',
  },
  {
    id: 'w2l2s1.mwnd-button-event-set7',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd button position event set accepts op 7 as well as op 0 (cmd:38.3.-1.*.32.-1.*.51.7)',
    target: 'if (path[8] === 0 || path[8] === 7) {',
    replacement: 'if (path[8] === 0) {',
  },
  {
    id: 'w2l2s1.mwnd-open-anime-time',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd set_open_anime_time stores the supplied time instead of 0 (cmd:38.3.-1.*.34)',
    target: 'if (op === 34) settings.time = n(0) | 0;',
    replacement: 'if (op === 34) settings.time = 0;',
  },
  {
    id: 'w2l2s1.mwnd-close-anime-time',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd set_close_anime_time stores the supplied time instead of 0 (cmd:38.3.-1.*.35)',
    target: 'if (op === 35) settings.time = n(0) | 0;',
    replacement: 'if (op === 35) settings.time = 0;',
  },
  {
    id: 'w2l2s1.mwnd-close-default-time',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd default close anime time getter returns cfg.time instead of 0 (cmd:38.3.-1.*.39)',
    target: 'return op === 36 || op === 40 ? cfg.type : cfg.time;',
    replacement: 'return op === 36 || op === 40 ? cfg.type : 0;',
  },
  {
    id: 'w2l2s1.mwnd-init-close-type',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd init_close_anime_type deletes the type override instead of storing 0 (cmd:38.3.-1.*.43)',
    target: 'if (op === 43) delete settings.type;',
    replacement: 'if (op === 43) settings.type = 0;',
  },
  {
    id: 'w2l2s1.mwnd-init-close-time',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd init_close_anime_time deletes the time override instead of storing 0 (cmd:38.3.-1.*.44)',
    target: 'if (op === 44) delete settings.time;',
    replacement: 'if (op === 44) settings.time = 0;',
  },
  {
    id: 'w2l2s1.mwnd-set-waku-file',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'stage.mwnd set_waku_file stores the supplied filename override (cmd:38.3.-1.*.78)',
    target: "const file = op === 78 ? s(0) : '';",
    replacement: "const file = '';",
  },

  // --- stage.mwnd button properties (object-properties.ts) ---
  {
    id: 'w2l2s1.mwnd-prop-visible',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'prop:38.3.-1.*.32.-1.*.0 mwnd button visible property routes to the display button receiver',
    target: '(path[7] === 0 || path[7] === 1 || path[7] === 3 || path[7] === 4)',
    replacement: '(path[7] === 1 || path[7] === 3 || path[7] === 4)',
  },
  {
    id: 'w2l2s1.mwnd-prop-pattern',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'prop:38.3.-1.*.32.-1.*.1 mwnd button pattern property routes to the display button receiver',
    target: 'path[7] === 1 || path[7] === 3',
    replacement: 'path[7] === 3',
  },
  {
    id: 'w2l2s1.mwnd-prop-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'prop:38.3.-1.*.32.-1.*.3 mwnd button x property routes to the display button receiver',
    target: 'path[7] === 3 || path[7] === 4',
    replacement: 'path[7] === 4',
  },

  // --- Gameexe keys (real parsers / runtime consumers) ---
  {
    id: 'w2l2s1.gameexe-cgtable-file',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CGTABLE_FILE unquotes the configured filename before loading dat/<file>',
    target: "const raw = state.game.config.get('CGTABLE_FILE')?.split('\"')[1];",
    replacement: "const raw = state.game.config.get('CGTABLE_FILE');",
  },
  {
    id: 'w2l2s1.gameexe-chrkoe-not-look-name',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CHRKOE.NOT_LOOK_NAME_STR missing key retains the native default ？？？',
    target: "return parseQuoted(config, 'CHRKOE.NOT_LOOK_NAME_STR') ?? '？？？';",
    replacement: "return parseQuoted(config, 'CHRKOE.NOT_LOOK_NAME_STR') ?? '';",
  },
  {
    id: 'w2l2s1.gameexe-config-scene',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG_SCENE presence gates the frame-action config button',
    target:
      "Boolean(state.game?.config?.has('CONFIG_SCENE')) && menuFlags('CONFIG').every(Boolean);",
    replacement: "menuFlags('CONFIG').every(Boolean);",
  },

  // --- Wave 2 slice 2: Gameexe key runtime consumers -----------------------
  {
    id: 'w2l2s2.gameexe-global-extra-mode',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.GLOBAL_EXTRA_MODE.NNN.MODE syscom member 166 getter falls back to the configured mode, not 0',
    target:
      "      const configured = state.game.config.get(\n        `CONFIG.GLOBAL_EXTRA_MODE.${String(idx).padStart(3, '0')}.MODE`,\n      );\n      return map.get(idx) ?? (Number.parseInt(configured ?? '0', 10) || 0);",
    replacement:
      "      const configured = state.game.config.get(\n        `CONFIG.GLOBAL_EXTRA_MODE.${String(idx).padStart(3, '0')}.MODE`,\n      );\n      return map.get(idx) ?? 0;",
  },
  {
    id: 'w2l2s2.gameexe-mouse-cursor-hide-onoff',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.MOUSE_CURSOR_HIDE_ONOFF nonzero enables the timed cursor hide tail',
    target:
      "  const mainEnabled =\n    state.mouseCursorHideEnabled ??\n    configIntPrefix(state.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF'), 0) !== 0;",
    replacement:
      "  const mainEnabled =\n    state.mouseCursorHideEnabled ??\n    configIntPrefix(state.game?.config?.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF'), 0) === 0;",
  },
  {
    id: 'w2l2s2.gameexe-object-disp',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.OBJECT_DISP.NNN.ONOFF syscom member 191 getter maps a nonzero ONOFF default to 1',
    target:
      "          configIntPrefix(\n            state.game.config.get(`CONFIG.OBJECT_DISP.${String(idx).padStart(3, '0')}.ONOFF`),\n            0,\n          ) !== 0,",
    replacement:
      "          configIntPrefix(\n            state.game.config.get(`CONFIG.OBJECT_DISP.${String(idx).padStart(3, '0')}.ONOFF`),\n            0,\n          ) === 0,",
  },
  {
    id: 'w2l2s2.gameexe-volume-all',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.ALL syscom member 41 getter aliases the ALL volume slot',
    target: "    ['ALL', 39, 40, 41],",
    replacement: "    ['ALL', 39, 40, 42],",
  },
  {
    id: 'w2l2s2.gameexe-volume-bgm',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.BGM syscom member 25 getter aliases the BGM volume slot',
    target: "    ['BGM', 21, 24, 25],",
    replacement: "    ['BGM', 21, 24, 26],",
  },
  {
    id: 'w2l2s2.gameexe-volume-koe',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.KOE syscom member 28 getter aliases the KOE volume slot',
    target: "    ['KOE', 26, 27, 28],",
    replacement: "    ['KOE', 26, 27, 29],",
  },
  {
    id: 'w2l2s2.gameexe-volume-pcm',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.PCM syscom member 31 getter aliases the PCM volume slot',
    target: "    ['PCM', 29, 30, 31],",
    replacement: "    ['PCM', 29, 30, 32],",
  },
  {
    id: 'w2l2s2.gameexe-volume-se',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.SE syscom member 34 getter aliases the SE volume slot',
    target: "    ['SE', 32, 33, 34],",
    replacement: "    ['SE', 32, 33, 35],",
  },
  {
    id: 'w2l2s2.gameexe-volume-mov',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:CONFIG.VOLUME.MOV syscom member 265 getter aliases the MOV volume slot',
    target: "    ['MOV', 263, 264, 265],",
    replacement: "    ['MOV', 263, 264, 266],",
  },
  {
    id: 'w2l2s2.gameexe-database',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:DATABASE.NNN indexes zero-padded three-digit slots for .dbs loading',
    target:
      "      const entry = state.game.config.get(`DATABASE.${String(index).padStart(3, '0')}`);",
    replacement: '      const entry = state.game.config.get(`DATABASE.${index}`);',
  },
  {
    id: 'w2l2s2.gameexe-editbox-cnt',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:EDITBOX.CNT validates [0,256], retaining preset 4 for out-of-range counts',
    target:
      "export function siglusEditboxCount(state: SiglusSystemCommandsState): number {\n  const parsed = configIntPrefix(state.game?.config?.get('EDITBOX.CNT'), 4);\n  return parsed >= 0 && parsed <= 256 ? parsed : 4;\n}",
    replacement:
      "export function siglusEditboxCount(state: SiglusSystemCommandsState): number {\n  const parsed = configIntPrefix(state.game?.config?.get('EDITBOX.CNT'), 4);\n  return parsed >= 0 ? parsed : 4;\n}",
  },
  {
    id: 'w2l2s2.gameexe-excall-order',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:EXCALL.ORDER defaults to 100 when the key is absent',
    target: "excallOrder: num('EXCALL.ORDER', 100),",
    replacement: "excallOrder: num('EXCALL.ORDER', 0),",
  },
  {
    id: 'w2l2s2.gameexe-joypad-allow',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:JOYPAD.ALLOW_JOYPAD_MODE is the default mode consulted by joypadModeActive',
    target:
      "  const defaultMode = configIntPrefix(config?.get('JOYPAD.ALLOW_JOYPAD_MODE'), 0);",
    replacement:
      "  const defaultMode = configIntPrefix(config?.get('JOYPAD.DPAD_CONTROL_MODE'), 0);",
  },
  {
    id: 'w2l2s2.gameexe-joypad-dpad',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:JOYPAD.DPAD_CONTROL_MODE selects the d-pad direction mode resolver',
    target: "        'DPAD_CONTROL_MODE',\n        state.historyOpen ?? false,",
    replacement: "        'LEFT_STICK_CONTROL_MODE',\n        state.historyOpen ?? false,",
  },
  {
    id: 'w2l2s2.gameexe-joypad-left-stick',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:JOYPAD.LEFT_STICK_CONTROL_MODE selects the left-stick direction mode resolver',
    target: "        'LEFT_STICK_CONTROL_MODE',\n        state.historyOpen ?? false,",
    replacement: "        'DPAD_CONTROL_MODE',\n        state.historyOpen ?? false,",
  },
  {
    id: 'w2l2s2.gameexe-load-scene',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:LOAD_SCENE is the member-2 scene key dispatched by syscom',
    target:
      "  const sceneKeys = ['CANCEL_SCENE', 'SAVE_SCENE', 'LOAD_SCENE', 'CONFIG_SCENE'] as const;",
    replacement:
      "  const sceneKeys = ['CANCEL_SCENE', 'LOAD_SCENE', 'SAVE_SCENE', 'CONFIG_SCENE'] as const;",
  },
  {
    id: 'w2l2s2.gameexe-msgbk-item-koe-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.KOE_BTN.POS offsets the history replay button vertically from its configured POS',
    target: '    const offset = computeSpriteOffset(spec.bx, spec.by, spec.frame);',
    replacement: '    const offset = computeSpriteOffset(spec.bx, 0, spec.frame);',
  },
  {
    id: 'w2l2s2.gameexe-msgbk-item-koe-se',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.KOE_BTN.SE supplies the history replay button hover/press sound index',
    target: "      se: num(key + 'SE', -1),",
    replacement: '      se: -1,',
  },
  {
    id: 'w2l2s2.gameexe-msgbk-item-load-action',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.LOAD_BTN.ACTION selects the button action template for the jump button',
    target:
      "    const actionStates = parseButtonActionStates(\n      config,\n      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,\n    );",
    replacement: '    const actionStates = parseButtonActionStates(config, 0);',
  },
  {
    id: 'w2l2s2.gameexe-msgbk-item-load-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.LOAD_BTN.FILE unquotes the configured history jump button graphic file',
    target: "    const file = quoted(key + 'FILE');",
    replacement: "    const file = config.get(key + 'FILE');",
  },
  {
    id: 'w2l2s2.gameexe-msgbk-item-load-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.LOAD_BTN.POS places the history jump button at its configured coordinates',
    target: "    const [bx, by] = numbers(key + 'POS', [0, 0]);",
    replacement: '    const [bx, by] = [0, 0];',
  },

  // --- Wave 2 slice 3: MSGBK history layout/backlog/button keys -----------
  {
    id: 'w2l2s3.msgbk-item-load-se',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.LOAD_BTN.SE supplies the history jump button hover/press SE index',
    target: "    se: num(key + 'SE', -1),",
    replacement: '    se: -1,',
  },
  {
    id: 'w2l2s3.msgbk-item-msg-up-action',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_UP_BTN.ACTION selects the BUTTON.ACTION template cuts for the history up button',
    target:
      '    const actionStates = parseButtonActionStates(\n      config,\n      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,\n    );',
    replacement: '    const actionStates = parseButtonActionStates(config, 0);',
  },
  {
    id: 'w2l2s3.msgbk-item-msg-down-action',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.ACTION selects the configured template cut for the history down button',
    target:
      '      const g = spec.cuts[Math.max(0, Math.min(spec.cuts.length - 1, st.cutOffset))] ?? spec.frame;',
    replacement: '      const g = spec.frame;',
  },
  {
    id: 'w2l2s3.msgbk-item-msg-up-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_UP_BTN.FILE builds the history up button from its configured graphic',
    target:
      "  const up = await makeButton('MSG_UP_BTN', 'Scroll history up', () => step(-1));",
    replacement:
      "  const up = await makeButton('MSG_DOWN_BTN', 'Scroll history up', () => step(-1));",
  },
  {
    id: 'w2l2s3.msgbk-item-msg-down-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.FILE builds the history down button from its configured graphic',
    target:
      "  const down = await makeButton('MSG_DOWN_BTN', 'Scroll history down', () => step(1));",
    replacement:
      "  const down = await makeButton('MSG_UP_BTN', 'Scroll history down', () => step(1));",
  },
  {
    id: 'w2l2s3.msgbk-item-msg-up-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_UP_BTN.POS places the history up button at its configured coordinates',
    target: "    const [bx, by] = numbers(key + 'POS', [0, 0]);",
    replacement: '    const [bx, by] = [0, 0];',
  },
  {
    id: 'w2l2s3.msgbk-item-msg-down-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.POS places the history down button at its configured coordinates',
    target: '      bx: bx!,\n      by: by!,',
    replacement: '      bx: 0,\n      by: by!,',
  },
  {
    id: 'w2l2s3.msgbk-item-msg-up-se',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_UP_BTN.SE plays the configured hover SE for the history up button',
    target: "      if (spec.se >= 0) state.onButtonSound?.(spec.se, 'hit');",
    replacement: "      if (spec.se < 0) state.onButtonSound?.(spec.se, 'hit');",
  },
  {
    id: 'w2l2s3.msgbk-item-msg-down-se',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.SE plays the configured press SE for the history down button',
    target:
      "      if (event.button === 0 && spec.se >= 0) state.onButtonSound?.(spec.se, 'push');",
    replacement:
      "      if (event.button === 0 && spec.se >= 0) state.onButtonSound?.(spec.se, 'hit');",
  },
  {
    id: 'w2l2s3.msgbk-item-slider-action',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.SLIDER.ACTION selects the slider thumb BUTTON.ACTION template states',
    target:
      '    const sliderActionStates = parseButtonActionStates(\n      config,\n      sliderActionRaw !== undefined ? parseNativeInt(sliderActionRaw, -1) : 0,\n    );',
    replacement: '    const sliderActionStates = parseButtonActionStates(config, 0);',
  },
  {
    id: 'w2l2s3.msgbk-item-slider-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.SLIDER.FILE unquotes the configured slider thumb graphic before building the track',
    target: "  const sliderFile = quoted('MSGBK_ITEM.SLIDER.FILE');",
    replacement: "  const sliderFile = config.get('MSGBK_ITEM.SLIDER.FILE');",
  },
  {
    id: 'w2l2s3.msgbk-item-slider-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK_ITEM.SLIDER.POS positions and sizes the slider track from its configured x/from/to triple',
    target:
      "    const [sx, from, to] = numbers('MSGBK_ITEM.SLIDER.POS', [0, 0, 0]);",
    replacement: '    const [sx, from, to] = [0, 0, 0];',
  },
  {
    id: 'w2l2s3.msgbk-active-moji-color',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.ACTIVE_MOJI_COLOR resolves the hovered history row active text color',
    target:
      "  const effectiveActiveTextColor =\n    resolveColor(num('MSGBK.ACTIVE_MOJI_COLOR', 7)) ?? effectiveTextColor;",
    replacement:
      "  const effectiveActiveTextColor =\n    resolveColor(num('MSGBK.MOJI_COLOR', mwndMojiColor)) ?? effectiveTextColor;",
  },
  {
    id: 'w2l2s3.msgbk-active-moji-fuchi-color',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.ACTIVE_MOJI_FUCHI_COLOR resolves the hovered history row active outline color',
    target:
      "      ? (resolveColor(num('MSGBK.ACTIVE_MOJI_FUCHI_COLOR', 0)) ?? fuchiColor)",
    replacement: '      ? fuchiColor',
  },
  {
    id: 'w2l2s3.msgbk-active-moji-shadow-color',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.ACTIVE_MOJI_SHADOW_COLOR resolves the hovered history row active shadow color',
    target:
      "      ? (resolveColor(num('MSGBK.ACTIVE_MOJI_SHADOW_COLOR', 0)) ?? shadowColor)",
    replacement: '      ? shadowColor',
  },
  {
    id: 'w2l2s3.msgbk-back-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.BACK_FILE unquotes and loads the history backdrop graphic',
    target: "    backdrop: quoted('MSGBK.BACK_FILE'),",
    replacement: '    backdrop: undefined,',
  },
  {
    id: 'w2l2s3.msgbk-filter-margin',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.FILTER_MARGIN offsets the history filter canvas by its left/top margin',
    target: "  const filterMargin = numbers('MSGBK.FILTER_MARGIN', [0, 0, 0, 0]);",
    replacement: '  const filterMargin = [0, 0, 0, 0];',
  },
  {
    id: 'w2l2s3.msgbk-message-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.MESSAGE_POS sets the history dialogue/name left inset',
    target: "  const textLeft = num('MSGBK.MESSAGE_POS', 30);",
    replacement: '  const textLeft = 30;',
  },
  {
    id: 'w2l2s3.msgbk-moji-shadow-color',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.MOJI_SHADOW_COLOR resolves the normal history text hard shadow color',
    target:
      "  const shadowColor = resolveColor(num('MSGBK.MOJI_SHADOW_COLOR', mwndShadowColor));",
    replacement: '  const shadowColor = resolveColor(mwndShadowColor);',
  },
  {
    id: 'w2l2s3.msgbk-moji-size',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.MOJI_SIZE sets the history font size and row spacing',
    target: "  const fontSize = num('MSGBK.MOJI_SIZE', 24);",
    replacement: '  const fontSize = 24;',
  },
  {
    id: 'w2l2s3.msgbk-msg-click-action',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.MSG_CLICK_ACTION enables click-to-replay/load behavior on history rows',
    target: "  const msgClickAction = num('MSGBK.MSG_CLICK_ACTION', 0);",
    replacement: '  const msgClickAction = 0;',
  },
  {
    id: 'w2l2s3.msgbk-order',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.ORDER resolves the message-back layer order in parseLayerOrders',
    target: "    msgbkOrder: num('MSGBK.ORDER', 90),",
    replacement: "    msgbkOrder: num('MWND.ORDER', 90),",
  },

  // --- Wave 2 slice 4: history separators/window + MWND layout/animation ---
  {
    id: 'w2l2s4.separator-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.SEPARATOR_FILE loads the between-entry history separator graphic',
    target: "const separator = await loadSeparator('MSGBK.SEPARATOR_FILE');",
    replacement: 'const separator = undefined;',
  },
  {
    id: 'w2l2s4.separator-top-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.SEPARATOR_TOP_FILE loads the leading history separator graphic',
    target: "const separatorTop = await loadSeparator('MSGBK.SEPARATOR_TOP_FILE');",
    replacement: 'const separatorTop = undefined;',
  },
  {
    id: 'w2l2s4.separator-bottom-file',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MSGBK.SEPARATOR_BOTTOM_FILE loads the trailing history separator graphic',
    target: "const separatorBottom = await loadSeparator('MSGBK.SEPARATOR_BOTTOM_FILE');",
    replacement: 'const separatorBottom = undefined;',
  },
  {
    id: 'w2l2s4.msgbk-window-pos',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MSGBK.WINDOW_POS positions the history clip rectangle',
    target: "const windowPos = numbers('MSGBK.WINDOW_POS', [10, 10]);",
    replacement: 'const windowPos = [10, 10];',
  },
  {
    id: 'w2l2s4.msgbk-window-size',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MSGBK.WINDOW_SIZE sizes the history clip rectangle',
    target: "const windowSize = numbers('MSGBK.WINDOW_SIZE', [780, 580]);",
    replacement: 'const windowSize = [780, 580];',
  },
  {
    id: 'w2l2s4.msgtbn-cnt-spaced',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      "gameexe:MSGBTN.CNT resolves the native spaced-dot declaration '#MSGBTN . CNT = 0'",
    target: '.map((part) => part.trim())',
    replacement: '.map((part) => part)',
  },
  {
    id: 'w2l2s4.mwnd-cnt-trim',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'w2-lane2-mwnd-btn',
    description: "gameexe:MWND.CNT declaration value is trimmed ('#MWND.CNT= 2 ' -> '2')",
    target: 'const value = match[2]!.trim();',
    replacement: 'const value = match[2]!;',
  },
  {
    id: 'w2l2s4.mwnd-default-mwnd-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.DEFAULT_MWND_NO selects the default message window via parseDefaultMwndNo',
    target: "const n = parseNativeInt(config.get('MWND.DEFAULT_MWND_NO'), 0);",
    replacement: "const n = parseNativeInt(config.get('MWND.DEFAULT_SEL_MWND_NO'), 0);",
  },
  {
    id: 'w2l2s4.mwnd-default-sel-mwnd-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.DEFAULT_SEL_MWND_NO selects the selection message window via parseDefaultSelMwndNo',
    target: "const n = parseNativeInt(config.get('MWND.DEFAULT_SEL_MWND_NO'), 0);",
    replacement: "const n = parseNativeInt(config.get('MWND.DEFAULT_MWND_NO'), 0);",
  },
  {
    id: 'w2l2s4.mwnd-fuchi-color-global',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.FUCHI_COLOR is the global outline fallback in parseMwndColors',
    target: "return perWin >= 0 ? perWin : readInt('MWND.' + suffix);",
    replacement: "return perWin >= 0 ? perWin : readInt('MWND.MOJI_COLOR');",
  },
  {
    id: 'w2l2s4.mwnd-fuchi-layer-rep',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.FUCHI_LAYER_REP resolves the outline layer offset',
    target: "    fuchiLayerRep: num('MWND.FUCHI_LAYER_REP', 40),",
    replacement: "    fuchiLayerRep: num('MWND.SHADOW_LAYER_REP', 40),",
  },
  {
    id: 'w2l2s4.mwnd-moji-layer-rep',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.MOJI_LAYER_REP resolves the glyph layer offset',
    target: "    mojiLayerRep: num('MWND.MOJI_LAYER_REP', 50),",
    replacement: "    mojiLayerRep: num('MWND.FUCHI_LAYER_REP', 50),",
  },
  {
    id: 'w2l2s4.mwnd-close-anime-time',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.NNN.CLOSE_ANIME_TIME resolves the close animation duration',
    target: "  const configTime = parseNativeInt(config.get(prefix + 'TIME'), 0);",
    replacement: "  const configTime = parseNativeInt(config.get(prefix + 'TYPE'), 0);",
  },
  {
    id: 'w2l2s4.mwnd-close-anime-type',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.NNN.CLOSE_ANIME_TYPE resolves the close animation type',
    target: "  const configType = parseNativeInt(config.get(prefix + 'TYPE'), 0);",
    replacement: "  const configType = parseNativeInt(config.get(prefix + 'TIME'), 0);",
  },
  {
    id: 'w2l2s4.mwnd-extend-type',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.EXTEND_TYPE switches extending windows to screen-minus-pos size and MESSAGE_MARGIN text origin',
    target: "  const extendType = parseNativeInt(config.get(prefix + 'EXTEND_TYPE'), 0) | 0;",
    replacement: '  const extendType = 0;',
  },
  {
    id: 'w2l2s4.mwnd-face-hide-name',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.FACE_HIDE_NAME hides the separate speaker name while faces are visible',
    target:
      "  const faceHideName = parseNativeInt(config.get(prefix + 'FACE_HIDE_NAME'), 0) !== 0;",
    replacement: '  const faceHideName = false;',
  },
  {
    id: 'w2l2s4.mwnd-fuchi-color-window',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.NNN.FUCHI_COLOR overrides the per-window outline palette',
    target: "  const fuchiColor = read('FUCHI_COLOR');",
    replacement: "  const fuchiColor = read('MOJI_COLOR');",
  },
  {
    id: 'w2l2s4.mwnd-message-margin',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.MESSAGE_MARGIN supplies the extending-window text origin margins',
    target:
      "  const margin = parseNumbers(\n    config,\n    prefix + 'MESSAGE_MARGIN',\n    index === 0 ? [32, 32, 0, 0] : [0, 0, 0, 0],\n  );",
    replacement:
      "  const margin = parseNumbers(\n    config,\n    prefix + 'NAME_MESSAGE_MARGIN',\n    index === 0 ? [32, 32, 0, 0] : [0, 0, 0, 0],\n  );",
  },
  {
    id: 'w2l2s4.mwnd-message-pos',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.MESSAGE_POS supplies the fixed-window text origin position',
    target:
      "  const [msgX, msgY] = parseNumbers(config, prefix + 'MESSAGE_POS', defaultMsgPos) as [",
    replacement:
      "  const [msgX, msgY] = parseNumbers(config, prefix + 'NAME_MESSAGE_POS', defaultMsgPos) as [",
  },
  {
    id: 'w2l2s4.mwnd-moji-cnt',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.NNN.MOJI_CNT supplies the message columns and rows',
    target:
      "  const [columns, rows] = parseNumbers(config, prefix + 'MOJI_CNT', [32, 3]) as [number, number];",
    replacement:
      "  const [columns, rows] = parseNumbers(config, prefix + 'NAME_MOJI_CNT', [32, 3]) as [number, number];",
  },
  {
    id: 'w2l2s4.mwnd-moji-color',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description: 'gameexe:MWND.NNN.MOJI_COLOR overrides the per-window text palette',
    target: "  const mojiColor = read('MOJI_COLOR');",
    replacement: "  const mojiColor = read('FUCHI_COLOR');",
  },

  // --- Wave 2 slice 5: MWND layout/name/color/animation keys --------------
  {
    id: 'w2l2s5.gameexe-mwnd-moji-size',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.MOJI_SIZE absent key retains native default 38, not 0',
    target: "const mojiSize = parseNativeInt(config.get(prefix + 'MOJI_SIZE'), 38);",
    replacement: "const mojiSize = parseNativeInt(config.get(prefix + 'MOJI_SIZE'), 0);",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-moji-space',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.MOJI_SPACE absent key retains native line spacing 18, not 0',
    target:
      "const [spacing, lineSpace] = parseNumbers(config, prefix + 'MOJI_SPACE', [0, 18]) as [",
    replacement:
      "const [spacing, lineSpace] = parseNumbers(config, prefix + 'MOJI_SPACE', [0, 0]) as [",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-msg-back-insert-nl',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.MSG_BACK_INSERT_NL absent key defaults to inserting a newline (true), not false',
    target:
      '    msgBackInsertNlRaw === undefined ? true : parseNativeInt(msgBackInsertNlRaw, 0) !== 0;',
    replacement:
      '    msgBackInsertNlRaw === undefined ? false : parseNativeInt(msgBackInsertNlRaw, 0) !== 0;',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-bracket',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_BRACKET=1 wraps the inline NAME_DISP_MODE=2 speaker name as 【name】',
    target:
      "const nameBracket = parseNativeInt(config.get(prefix + 'NAME_BRACKET'), 0) !== 0;",
    replacement: 'const nameBracket = false;',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-extend-type',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_EXTEND_TYPE selects extending name anchor margins and measured-width placement',
    target:
      "const nameExtendType = parseNativeInt(config.get(prefix + 'NAME_EXTEND_TYPE'), 0) | 0;",
    replacement: 'const nameExtendType = 0;',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-message-margin',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_MESSAGE_MARGIN feeds the extending name anchor/placement, not MESSAGE_MARGIN',
    target: "    prefix + 'NAME_MESSAGE_MARGIN',",
    replacement: "    prefix + 'MESSAGE_MARGIN',",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-message-pos',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_MESSAGE_POS fallback without NAME_WINDOW_POS anchors y at MESSAGE_POS.y - MOJI_SIZE',
    target: '    hasNameWindowPos ? [0, 0] : [msgX, msgY - mojiSize],',
    replacement: '    hasNameWindowPos ? [0, 0] : [msgX, msgY],',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-message-pos-rep',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_MESSAGE_POS_REP offsets the name window origin by its repeat delta',
    target:
      "  const [nameRepX, nameRepY] = parseNumbers(config, prefix + 'NAME_MESSAGE_POS_REP', [0, 0]) as [\n    number,\n    number,\n  ];",
    replacement: '  const nameRepX = 0;\n  const nameRepY = 0;',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-moji-size',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_MOJI_SIZE absent key retains native default 36, not 0',
    target:
      "const nameMojiSize = parseNativeInt(config.get(prefix + 'NAME_MOJI_SIZE'), 36);",
    replacement:
      "const nameMojiSize = parseNativeInt(config.get(prefix + 'NAME_MOJI_SIZE'), 0);",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-moji-space',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_MOJI_SPACE supplies the speaker spacing pair instead of zero',
    target:
      "  const nameMojiSpace = parseNumbers(config, prefix + 'NAME_MOJI_SPACE', [0, 0]) as [\n    number,\n    number,\n  ];",
    replacement: '  const nameMojiSpace = [0, 0] as [number, number];',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-name-newline',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.NAME_NEWLINE=1 appends a newline after the inline NAME_DISP_MODE=2 name',
    target:
      "const nameNewline = parseNativeInt(config.get(prefix + 'NAME_NEWLINE'), 0) !== 0;",
    replacement: 'const nameNewline = false;',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-open-anime-time',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.OPEN_ANIME_TIME/TYPE parse OPEN_ANIME_* for open animations, not CLOSE_*',
    target:
      "  const prefix = `MWND.${String(Math.max(0, mwndIndex)).padStart(3, '0')}.${kind === 'open' ? 'OPEN' : 'CLOSE'}_ANIME_`;",
    replacement:
      "  const prefix = `MWND.${String(Math.max(0, mwndIndex)).padStart(3, '0')}.${kind === 'open' ? 'CLOSE' : 'OPEN'}_ANIME_`;",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-per-window-shadow-color',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.SHADOW_COLOR overrides the per-window shadow palette instead of reusing MOJI_COLOR',
    target: "  const shadowColor = read('SHADOW_COLOR');",
    replacement: "  const shadowColor = read('MOJI_COLOR');",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-talk-margin',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.TALK_MARGIN parses the TALK_MARGIN quad into layout.talkMargin, not MESSAGE_MARGIN',
    target: "  const talkMargin = parseNumbers(config, prefix + 'TALK_MARGIN', [0, 0, 0, 0]) as [",
    replacement:
      "  const talkMargin = parseNumbers(config, prefix + 'MESSAGE_MARGIN', [0, 0, 0, 0]) as [",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-waku-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.WAKU_NO absent key defaults to -1 (no WAKU binding), not 0',
    target: "  const wakuNo = parseNativeInt(config.get(prefix + 'WAKU_NO'), -1);",
    replacement: "  const wakuNo = parseNativeInt(config.get(prefix + 'WAKU_NO'), 0);",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-window-pos',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.WINDOW_POS absent key retains native default [7,727], not [0,0]',
    target:
      "  const [wx, wy] = parseNumbers(config, prefix + 'WINDOW_POS', [7, 727]) as [number, number];",
    replacement:
      "  const [wx, wy] = parseNumbers(config, prefix + 'WINDOW_POS', [0, 0]) as [number, number];",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-window-size',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.NNN.WINDOW_SIZE absent fixed window retains native height 353, not 0',
    target:
      '    extendType === 1 ? [Math.max(0, screenW - wx), Math.max(0, screenH - wy)] : [1906, 353];',
    replacement:
      '    extendType === 1 ? [Math.max(0, screenW - wx), Math.max(0, screenH - wy)] : [1906, 0];',
  },
  {
    id: 'w2l2s5.gameexe-mwnd-global-shadow-color',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.SHADOW_COLOR supplies the history fallback shadow palette when MSGBK shadow colors are absent',
    target: "  const mwndShadowColor = num('MWND.SHADOW_COLOR', 0);",
    replacement: "  const mwndShadowColor = num('MWND.MOJI_COLOR', 0);",
  },
  {
    id: 'w2l2s5.gameexe-mwnd-shadow-layer-rep',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:MWND.SHADOW_LAYER_REP resolves the shadow layer offset, not FUCHI_LAYER_REP',
    target: "    shadowLayerRep: num('MWND.SHADOW_LAYER_REP', 30),",
    replacement: "    shadowLayerRep: num('MWND.FUCHI_LAYER_REP', 30),",
  },

  // --- Wave 2 slice 5: NAMAE / OBJBTNGROUP.CNT / OBJECT.SAVE / WAKU --------
  {
    id: 'w2l2s5.gameexe-namae-repeatable',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:NAMAE preserves repeatable NAMAE and NAMAE.nnn alias declarations in config.nameEntries',
    target: '      if (/^NAMAE(?:\\.\\d+)?$/.test(key)) names.push(value);',
    replacement: '      if (/^NAMAE$/.test(key)) names.push(value);',
  },
  {
    id: 'w2l2s5.gameexe-objbtngroup-cnt',
    file: 'src/formats/siglus/scene-pack.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJBTNGROUP.CNT resolves case-insensitive/spaced-dot Gameexe declarations into canonical upper-case keys',
    target: "        .join('.')\n        .toUpperCase();",
    replacement: "        .join('.');",
  },
  {
    id: 'w2l2s5.gameexe-object-save-range',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-127.SAVE=0 marks the inclusive range no-save and later SAVE=1 restores persistence',
    target: '    const active = field === \'SPACE_HIDE\' ? value !== 0 : value === 0;',
    replacement: '    const active = value !== 0;',
  },

  // --- Wave 2 Lane 2 slice 6: OBJECT flags, capacity/count keys, SE -------
  {
    id: 'w2l2s6.object-000-127-use',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-127.USE later single-slot USE=1 restores the slot instead of being re-added to no-use',
    target: 'else ids.delete(id);',
    replacement: 'else ids.add(id);',
  },
  {
    id: 'w2l2s6.object-000-309-save',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-309.SAVE inclusive range end stays at 309 and is not shifted past the 310-slot CNT boundary',
    target: 'const last = parseNativeInt(match[2], first);',
    replacement: 'const last = parseNativeInt(match[2], first) + 1;',
  },
  {
    id: 'w2l2s6.object-000-309-use',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-309.USE range writes USE=0 into the no-use set rather than the no-save set',
    target:
      "const ids = field === 'USE' ? flags.noUse : field === 'SAVE' ? flags.noSave : flags.spaceHide;",
    replacement:
      "const ids = field === 'USE' ? flags.noSave : field === 'SAVE' ? flags.noSave : flags.spaceHide;",
  },
  {
    id: 'w2l2s6.object-000-399-save',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-399.SAVE inclusive loop includes the final slot 399',
    target: 'for (let id = first; id <= last; id++) {',
    replacement: 'for (let id = first; id < last; id++) {',
  },
  {
    id: 'w2l2s6.object-000-399-use',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-399.USE value 0 marks USE slots no-use (USE/SAVE active when value === 0)',
    target: "const active = field === 'SPACE_HIDE' ? value !== 0 : value === 0;",
    replacement: "const active = field === 'SPACE_HIDE' ? value !== 0 : value !== 0;",
  },
  {
    id: 'w2l2s6.object-000-511-save',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-511.SAVE accepts OBJECT.CNT=512 so the 512-slot range parses',
    target: 'if (value >= 0 && value <= 1024) count = value;',
    replacement: 'if (value >= 0 && value <= 256) count = value;',
  },
  {
    id: 'w2l2s6.object-000-511-use',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.000-511.USE rejects an out-of-range range ending at OBJECT.CNT instead of accepting last==count',
    target: 'if (first < 0 || last < first || last >= count) continue;',
    replacement: 'if (first < 0 || last < first || last > count) continue;',
  },
  {
    id: 'w2l2s6.object-35-38-space-hide',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.35-38.SPACE_HIDE range SPACE_HIDE directives are parsed alongside USE/SAVE',
    target:
      'const match = /^OBJECT\\.([+-]?\\d+)(?:\\s*-\\s*([+-]?\\d+))?\\.(USE|SAVE|SPACE_HIDE)$/.exec(key);',
    replacement:
      'const match = /^OBJECT\\.([+-]?\\d+)(?:\\s*-\\s*([+-]?\\d+))?\\.(USE|SAVE)$/.exec(key);',
  },
  {
    id: 'w2l2s6.object-60-62-space-hide',
    file: 'src/engines/siglus/display-compositor.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      "gameexe:OBJECT.60-62.SPACE_HIDE compositor tags stage slots with data-siglus-space-hide='1'",
    target: "el.dataset.siglusSpaceHide = '1';",
    replacement: "el.dataset.siglusSpaceHide = '0';",
  },
  {
    id: 'w2l2s6.object-nnn-save',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.NNN.SAVE single-slot key starts at its parsed id instead of slot 0',
    target: 'const first = parseNativeInt(match[1], -1);',
    replacement: 'const first = 0;',
  },
  {
    id: 'w2l2s6.object-nnn-space-hide',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:OBJECT.NNN.SPACE_HIDE=1 adds the slot to space-hide while =0 removes it',
    target: 'if (active) ids.add(id);',
    replacement: 'if (!active) ids.add(id);',
  },
  {
    id: 'w2l2s6.gameexe-pcmch-cnt',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:PCMCH.CNT capacity hint does not bound pcmch channels; pcmch stop on channel pcm99 defaults fade to 100ms',
    target: 'state.audio.stop(key, positionalCount >= 1 ? Math.max(0, n(0)) : 100);',
    replacement: 'state.audio.stop(key, positionalCount >= 1 ? Math.max(0, n(0)) : 0);',
  },
  {
    id: 'w2l2s6.gameexe-pcmevent-cnt',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:PCMEVENT.CNT capacity hint does not bound pcmevent slots; op 5 reports whether the slot is active',
    target: 'if (op === 5) return Number(state.pcmEvents.has(slot));',
    replacement: 'if (op === 5) return Number(!state.pcmEvents.has(slot));',
  },
  {
    id: 'w2l2s6.gameexe-quake-cnt',
    file: 'src/engines/siglus/display-quake.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:QUAKE.CNT capacity hint does not bound quake slots; quakeCheck reports active quake 1 and ending fade 2',
    target: 'return q.ending ? 2 : 1;',
    replacement: 'return q.ending ? 1 : 2;',
  },
  {
    id: 'w2l2s6.gameexe-save-history-cnt',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SAVE_HISTORY.CNT bounds the debug save-history ring to exactly the configured capacity',
    target: "const capacity = saveCountOf(state, 'SAVE_HISTORY.CNT', 100, 10000);",
    replacement: "const capacity = saveCountOf(state, 'SAVE_HISTORY.CNT', 100, 10000) + 1;",
  },
  {
    id: 'w2l2s6.gameexe-save-thumb-size',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SAVE_THUMB.SIZE accepts a thumbnail exactly matching the stage width',
    target: 'if (!width || !height || width > state.width! || height > state.height!) return;',
    replacement:
      'if (!width || !height || width >= state.width! || height > state.height!) return;',
  },
  {
    id: 'w2l2s6.gameexe-save-thumb-type',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SAVE_THUMB.TYPE=1 selects the PNG data URL and 0 selects JPEG',
    target: "return configIntPrefix(state.config?.get('SAVE_THUMB.TYPE'), 0) === 1",
    replacement: "return configIntPrefix(state.config?.get('SAVE_THUMB.TYPE'), 0) !== 1",
  },
  {
    id: 'w2l2s6.gameexe-save-thumb-use',
    file: 'src/engines/siglus/display-graphics.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SAVE_THUMB.USE=1 enables thumbnail capture while 0 suppresses it',
    target: "if (configIntPrefix(state.config?.get('SAVE_THUMB.USE'), 0) === 0) return;",
    replacement: "if (configIntPrefix(state.config?.get('SAVE_THUMB.USE'), 0) !== 0) return;",
  },
  {
    id: 'w2l2s6.gameexe-screen-size',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SCREEN_SIZE supplies stage dimensions consumed by extending MWND window sizing',
    target:
      "const [screenW, screenH] = parseNumbers(config, 'SCREEN_SIZE', [1920, 1080]) as [number, number];",
    replacement:
      "const [screenW, screenH] = parseNumbers(config, 'SCREEN_SIZE.INVALID', [1920, 1080]) as [number, number];",
  },
  {
    id: 'w2l2s6.gameexe-se-cnt',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SE.CNT capacity hint does not bound SE.NNN lookup; selection fallback plays SE.001/SE.002',
    target: "if (name) state.audio?.effectStart?.('se', name);",
    replacement: "if (!name) state.audio?.effectStart?.('se', name);",
  },
  {
    id: 'w2l2s6.gameexe-se-nnn',
    file: 'src/engines/siglus/player.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SE.NNN zero-pads the sound id key (SE.005) for Player.playSystemSound',
    target:
      "    const name = this.game.config.get(`SE.${String(id).padStart(3, '0')}`)?.split('\"')[1];",
    replacement: "    const name = this.game.config.get(`SE.${String(id)}`)?.split('\"')[1];",
  },

  // --- Wave 2 Slice 7/8: SELBTN / SEL_SAVE.CNT / SHAKE.NNN gameexe keys ---
  {
    id: 'w2l2s7.gameexe-sel-save-cnt',
    file: 'src/engines/siglus/player.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SEL_SAVE.CNT bounds the selection checkpoint history to the configured count',
    target: "const count = this.saveCount('SEL_SAVE.CNT', 1, 100, 1);",
    replacement: "const count = this.saveCount('SEL_SAVE.CNT', 1, 100, 1) + 1;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-cnt',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.CNT template slots resolve zero-padded SELBTN.NNN.* keys for NNN 000/001',
    target: "const prefix = `SELBTN.${String(Math.max(0, templateNo | 0)).padStart(3, '0')}.`;",
    replacement:
      "const prefix = `SELBTN.${String(Math.max(0, templateNo | 0)).padStart(2, '0')}.`;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-align',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.ALIGN x/y alignment offsets choice columns and rows',
    target: "const [alignX, alignY] = pair('ALIGN', [0, 0]);",
    replacement: "const [alignY, alignX] = pair('ALIGN', [0, 0]);",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-back-file',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.BACK_FILE extracts the quoted backdrop G00 name for selection rendering',
    target:
      "const backFile = backFileRaw?.split('\"')[1] ?? backFileRaw?.trim() ?? '';",
    replacement: "const backFile = backFileRaw?.trim() ?? '';",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-base-file',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.BASE_FILE extracts the quoted base G00 name for choice cuts',
    target: "const baseFile = config.get(prefix + 'BASE_FILE')?.split('\"')[1] ?? '';",
    replacement: "const baseFile = config.get(prefix + 'BASE_FILE') ?? '';",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-base-pos',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.BASE_POS anchors choice layout and rendered button coordinates',
    target: "const [baseX, baseY] = pair('BASE_POS', [0, 0]);",
    replacement: "const [baseY, baseX] = pair('BASE_POS', [0, 0]);",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-btn-action',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.BTN_ACTION selects the BUTTON.ACTION.nnn template index',
    target: "const btnAction = intOpt('BTN_ACTION', 0);",
    replacement: "const btnAction = (intOpt('BTN_ACTION', 0) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-close-anime',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.CLOSE_ANIME pair orders close animation type and duration',
    target: "const closeAnime = pair('CLOSE_ANIME', [1, 500]);",
    replacement:
      "const closeAnime = pair('CLOSE_ANIME', [1, 500]).reverse() as [number, number];",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-decide-anime',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.DECIDE_ANIME pair orders decide animation type and duration',
    target: "const decideAnime = pair('DECIDE_ANIME', [1, 500]);",
    replacement:
      "const decideAnime = pair('DECIDE_ANIME', [1, 500]).reverse() as [number, number];",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-max-y-cnt',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MAX_Y_CNT is the exact per-column row count before wrapping',
    target: "const maxYCount = intOpt('MAX_Y_CNT', 0);",
    replacement: "const maxYCount = (intOpt('MAX_Y_CNT', 0) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-align',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_ALIGN x/y label alignment maps to text-align and transform',
    target: "const [textAlignX, textAlignY] = pair('MOJI_ALIGN', [0, 0]);",
    replacement: "const [textAlignY, textAlignX] = pair('MOJI_ALIGN', [0, 0]);",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_COLOR selects the normal label palette index',
    target: "const textColor = intOpt('MOJI_COLOR', 0);",
    replacement: "const textColor = (intOpt('MOJI_COLOR', 0) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-fuchi-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_FUCHI_COLOR selects the normal label outline cross color',
    target: "const textFuchiColor = intOpt('MOJI_FUCHI_COLOR', -1);",
    replacement: "const textFuchiColor = (intOpt('MOJI_FUCHI_COLOR', -1) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-hit-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_HIT_COLOR selects the hover label palette index',
    target: "const textHitColor = intOpt('MOJI_HIT_COLOR', 5);",
    replacement: "const textHitColor = (intOpt('MOJI_HIT_COLOR', 5) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-hit-fuchi-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_HIT_FUCHI_COLOR selects the hover outline cross color',
    target: "const textHitFuchiColor = intOpt('MOJI_HIT_FUCHI_COLOR', -1);",
    replacement: "const textHitFuchiColor = (intOpt('MOJI_HIT_FUCHI_COLOR', -1) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-hit-shadow-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_HIT_SHADOW_COLOR selects the hover label shadow color',
    target: "const textHitShadowColor = intOpt('MOJI_HIT_SHADOW_COLOR', -1);",
    replacement:
      "const textHitShadowColor = (intOpt('MOJI_HIT_SHADOW_COLOR', -1) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-pos',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_POS offsets the positioned label x/y from the frame pivot',
    target: "const [textX, textY] = pair('MOJI_POS', [0, 0]);",
    replacement: "const [textY, textX] = pair('MOJI_POS', [0, 0]);",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-shadow-color',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_SHADOW_COLOR selects the normal label shadow color',
    target: "const textShadowColor = intOpt('MOJI_SHADOW_COLOR', -1);",
    replacement: "const textShadowColor = (intOpt('MOJI_SHADOW_COLOR', -1) + 1) | 0;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-moji-size',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.MOJI_SIZE uses the first component of the 4-int quad as font size',
    target: "const fontSize = parseNumbers(config, prefix + 'MOJI_SIZE', [25, 0, 0, 0])[0]!;",
    replacement:
      "const fontSize = parseNumbers(config, prefix + 'MOJI_SIZE', [25, 0, 0, 0])[1]!;",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-open-anime',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.OPEN_ANIME pair orders open animation type and duration',
    target: "const openAnime = pair('OPEN_ANIME', [1, 500]);",
    replacement:
      "const openAnime = pair('OPEN_ANIME', [1, 500]).reverse() as [number, number];",
  },
  {
    id: 'w2l2s7.gameexe-selbtn-rep-pos',
    file: 'src/engines/siglus/selbtn.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SELBTN.NNN.REP_POS row/column step controls choice spacing in layoutSelbtnItems',
    target: "const [repX, repY] = pair('REP_POS', [0, 0]);",
    replacement: "const [repY, repX] = pair('REP_POS', [0, 0]);",
  },
  {
    id: 'w2l2s7.gameexe-shake-nnn',
    file: 'src/engines/siglus/command-router.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:SHAKE.NNN zero-padded step-pattern keys drive screen 70.9 dispatcher startShakeSteps',
    target:
      "const raw = state.game.config.get(`SHAKE.${String(idx).padStart(3, '0')}`) ?? '';",
    replacement: "const raw = state.game.config.get(`SHAKE.${String(idx)}`) ?? '';",
  },

  // --- Wave 2 Lane 2 slice 8: startup/cursor/WAKU/world/history layout ------
  {
    id: 'w2l2s8.gameexe-start-scene',
    file: 'src/engines/siglus/player.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:START_SCENE selects the configured first VM scene entered by Player.start instead of hardcoding _start',
    target: 'await this.vm.run(this.startScene);',
    replacement: "await this.vm.run('_start');",
  },
  {
    id: 'w2l2s8.gameexe-twitter-initial-tweet-text',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:TWITTER.INITIAL_TWEET_TEXT unquotes the configured tweet text passed to configuration.shareCapture from syscom 327',
    target: "state.game.config.get('TWITTER.INITIAL_TWEET_TEXT')?.split('\"')[1] ?? '',",
    replacement: "'',",
  },
  {
    id: 'w2l2s8.gameexe-waku-btn-cnt',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.BTN.CNT capacity hint does not bound the WAKU button scan; ascending BTN id ordering builds all configured buttons',
    target: 'buttonConfigs.sort((a, b) => a.id - b.id);',
    replacement: 'buttonConfigs.sort((a, b) => b.id - a.id);',
  },
  {
    id: 'w2l2s8.gameexe-waku-cnt',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.CNT capacity hint does not bound configured WAKU indices; listConfiguredWakuIndices includes slot 0',
    target: 'if (index >= 0) indices.add(index);',
    replacement: 'if (index > 0) indices.add(index);',
  },
  {
    id: 'w2l2s8.gameexe-waku-face-cnt',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.FACE.CNT capacity hint does not truncate the fixed 16-slot WAKU FACE.NNN.POS parse',
    target: 'for (let slot = 0; slot < 16; slot++) {',
    replacement: 'for (let slot = 0; slot < 1; slot++) {',
  },
  {
    id: 'w2l2s8.gameexe-waku-btn-se',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.BTN.NNN.SE supplies the WAKU button sound index used on hover/press',
    target: "sound: parseNativeInt(state.config.get(prefix + 'SE'), -1),",
    replacement: 'sound: -1,',
  },
  {
    id: 'w2l2s8.gameexe-waku-btn-type',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.BTN.NNN.TYPE must be a known frame-action type; unknown type values are skipped',
    target: 'if (!type || !Object.hasOwn(labels, type)) continue;',
    replacement: 'if (!type) continue;',
  },
  {
    id: 'w2l2s8.gameexe-waku-extend-type',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.EXTEND_TYPE parses the raw WAKU extend type instead of forcing 0',
    target: "extendType: parseNativeInt(config.get(prefix + 'EXTEND_TYPE'), 0) | 0,",
    replacement: 'extendType: 0,',
  },
  {
    id: 'w2l2s8.gameexe-waku-face-pos',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.FACE.NNN.POS populates per-slot face offsets consumed by set_face',
    target: '    facePosList.push(parseNumbers(config, key, [0, 0]) as [number, number]);',
    replacement: '    facePosList.push([0, 0]);',
  },
  {
    id: 'w2l2s8.gameexe-waku-filter-config-color',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.FILTER_CONFIG_COLOR gates whether filter RGB offsets are added to the message filter canvas',
    target:
      "filterConfigColor: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_COLOR'), 1) !== 0,",
    replacement:
      "filterConfigColor: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_COLOR'), 1) === 0,",
  },
  {
    id: 'w2l2s8.gameexe-waku-filter-config-tr',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.FILTER_CONFIG_TR gates whether filter alpha sets the message filter canvas opacity',
    target: "filterConfigTr: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_TR'), 1) !== 0,",
    replacement: "filterConfigTr: parseNativeInt(config.get(prefix + 'FILTER_CONFIG_TR'), 1) === 0,",
  },
  {
    id: 'w2l2s8.gameexe-waku-filter-file',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.FILTER_FILE unquotes the configured filter graphic for WAKU preparation and get_filter_file',
    target: "filterFile: parseQuoted(config, prefix + 'FILTER_FILE'),",
    replacement: "filterFile: parseQuoted(config, prefix + 'WAKU_FILE'),",
  },
  {
    id: 'w2l2s8.gameexe-waku-filter-margin',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.FILTER_MARGIN parses the configured quad instead of the zero preset',
    target: "filterMargin: parseNumbers(config, prefix + 'FILTER_MARGIN', [0, 0, 0, 0]),",
    replacement: 'filterMargin: [0, 0, 0, 0],',
  },
  {
    id: 'w2l2s8.gameexe-waku-waku-file',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.WAKU_FILE unquotes the configured frame graphic for WAKU preparation and get_waku_file',
    target: "wakuFile: parseQuoted(config, prefix + 'WAKU_FILE'),",
    replacement: "wakuFile: parseQuoted(config, prefix + 'FILTER_FILE'),",
  },
  {
    id: 'w2l2s8.gameexe-waku-icon-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.ICON_NO selects the non-page wait icon loaded during WAKU preparation',
    target: "const iconNo = parseNativeInt(config.get(prefix + 'ICON_NO'), -1);",
    replacement: 'const iconNo = -1;',
  },
  {
    id: 'w2l2s8.gameexe-waku-page-icon-no',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.PAGE_ICON_NO overrides the wait icon on page waits when >= 0',
    target: "const pageIconNo = parseNativeInt(config.get(prefix + 'PAGE_ICON_NO'), -1);",
    replacement: 'const pageIconNo = -1;',
  },
  {
    id: 'w2l2s8.gameexe-waku-icon-pos',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.ICON_POS positions the wait icon relative to the configured window anchor',
    target:
      "const iconPos = parseNumbers(config, prefix + 'ICON_POS', [0, 0, 0]) as [number, number, number];",
    replacement: 'const iconPos = [0, 0, 0] as [number, number, number];',
  },
  {
    id: 'w2l2s8.gameexe-waku-icon-pos-type',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.NNN.ICON_POS_TYPE=1 places the wait icon at the text pen instead of the window corner',
    target: "const iconPosType = parseNativeInt(config.get(prefix + 'ICON_POS_TYPE'), 0);",
    replacement: 'const iconPosType = 0;',
  },
  {
    id: 'w2l2s8.gameexe-waku-object-cnt',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WAKU.OBJECT.CNT capacity hint does not bound configured WAKU layer preparation',
    target: 'for (const wakuIndex of listConfiguredWakuIndices(state.config)) {',
    replacement: 'for (const wakuIndex of listConfiguredWakuIndices(state.config).slice(0, 1)) {',
  },
  {
    id: 'w2l2s8.gameexe-world-cnt',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:WORLD.CNT capacity hint does not bound the dynamic stage world list; alloc indexes sequentially',
    target: 'const index = worlds.length;',
    replacement: 'const index = 0;',
  },
  {
    id: 'w2l2s8.gameexe-x-menu-scene',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'w2-lane2-mwnd-btn',
    description:
      'gameexe:X_MENU_SCENE enables the joypad button-6 menu shortcut only when joypad mode is active',
    target:
      "if (config.has('X_MENU_SCENE') && joypadModeActive(state) && state.joypad?.state(6, 5))",
    replacement: 'if (state.joypad?.state(6, 5))',
  },
];
