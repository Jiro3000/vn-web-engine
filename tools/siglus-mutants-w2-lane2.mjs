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
];
