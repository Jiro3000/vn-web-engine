/**
 * Lane 2 (MWND: mwnd.ts + mwnd-commands.ts) semantic mutation catalog.
 * Populated by parallel worker 2 and spread into MUTATION_CATALOG in tools/siglus-mutate.mjs.
 */
export const LANE2_MUTANTS = [
  // --- stage.mwnd face receiver properties (prop:38.3.-1.*.53.-1.*.*) ---
  {
    id: 'l2s2.face-layer-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.2 face layer property must map to object.layer, not object.order',
    target: ": property === 2\n        ? 'layer'",
    replacement: ": property === 2\n        ? 'order'",
  },
  {
    id: 'l2s2.face-mono-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.28 face mono property must store colorProps.mono, not colorProps.reverse',
    target: "      28: 'mono',",
    replacement: "      28: 'reverse',",
  },
  {
    id: 'l2s2.face-dark-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.31 face dark property must store colorProps.dark, not colorProps.bright',
    target: "      31: 'dark',",
    replacement: "      31: 'bright',",
  },
  {
    id: 'l2s2.face-blend-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.46 face blend clamps to [0,4] (0x558d10), not [0,5]',
    target: "      field === 'blend'\n        ? Math.min(4, Math.max(0, raw))",
    replacement: "      field === 'blend'\n        ? Math.min(5, Math.max(0, raw))",
  },
  {
    id: 'l2s2.face-add-r-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.57 face addR property must store colorProps.addR, not colorProps.addG',
    target: "      57: 'addR',",
    replacement: "      57: 'addG',",
  },
  {
    id: 'l2s2.face-add-g-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.58 face addG property must store colorProps.addG, not colorProps.addB',
    target: "      58: 'addG',",
    replacement: "      58: 'addB',",
  },
  {
    id: 'l2s2.face-add-b-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.59 face addB property must store colorProps.addB, not colorProps.addR',
    target: "      59: 'addB',",
    replacement: "      59: 'addR',",
  },

  // --- stage.mwnd child commands ---
  {
    id: 'l2s2.msgobj-sysmark-duration',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.30.-1.*.52.1 message-object $sys_change_mark patternCycle keeps duration 1000ms, not 900ms',
    target: "      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: objectEventNowOf(state, path[0] === 65),",
    replacement: "      object.patternCycle = {\n        count: 11,\n        duration: 900,\n        started: objectEventNowOf(state, path[0] === 65),",
  },
  {
    id: 'l2s2.mwnd-init-filter-keeps-override',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.82 init_filter_file must drop the runtime filter override so get_filter_file falls back to the WAKU Gameexe file',
    target:
      '      if (op === 81) files.set(idx, file);\n      else files.delete(idx);\n      await display?.setMessageFilterFile(idx, file);',
    replacement:
      '      if (op === 81) files.set(idx, file);\n      else files.set(idx, file);\n      await display?.setMessageFilterFile(idx, file);',
  },

  // --- Gameexe BGM / fade tables (real audio module) ---
  {
    id: 'l2s2.bgm-cnt-admitted-track',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:BGM.CNT capacity key must never be registered as a BGM.NNN track even when its value carries quoted text',
    target: '    if (!/^BGM\\.\\d+$/.test(key)) continue;',
    replacement: '    if (!/^BGM\\.\\w+$/.test(key)) continue;',
  },
  {
    id: 'l2s2.bgm-nnn-name-case',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:BGM.NNN track names are lower-cased from the first quoted field; upper-casing breaks hasBgmTrack lookups',
    target: "    if (name) table.set(name, value.split(','));",
    replacement: "    if (name) table.set(name.toUpperCase(), value.split(','));",
  },
  {
    id: 'l2s2.bgmfade2-in-start-key',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BGMFADE2.IN_START_TIME drives bgmFadeInStart, not the IN_TIME_LEN length',
    target: "    this.bgmFadeInStart = readMs('BGMFADE2.IN_START_TIME', 0);",
    replacement: "    this.bgmFadeInStart = readMs('BGMFADE2.IN_TIME_LEN', 0);",
  },
  {
    id: 'l2s2.bgmfade2-in-len-default',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BGMFADE2.IN_TIME_LEN absent retains the 500ms preset, not 250ms',
    target: "    this.bgmFadeInLen = readMs('BGMFADE2.IN_TIME_LEN', 500);",
    replacement: "    this.bgmFadeInLen = readMs('BGMFADE2.IN_TIME_LEN', 250);",
  },
  {
    id: 'l2s2.bgmfade2-out-start-key',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BGMFADE2.OUT_START_TIME drives bgmFadeOutStart, not IN_START_TIME',
    target: "    this.bgmFadeOutStart = readMs('BGMFADE2.OUT_START_TIME', 0);",
    replacement: "    this.bgmFadeOutStart = readMs('BGMFADE2.IN_START_TIME', 0);",
  },
  {
    id: 'l2s2.bgmfade2-out-len-key',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BGMFADE2.OUT_TIME_LEN drives bgmFadeOutLen, not IN_TIME_LEN',
    target: "    this.bgmFadeOutLen = readMs('BGMFADE2.OUT_TIME_LEN', 500);",
    replacement: "    this.bgmFadeOutLen = readMs('BGMFADE2.IN_TIME_LEN', 500);",
  },

  // --- Gameexe BUTTON.ACTION templates (mwnd.ts) ---
  {
    id: 'l2s2.btnaction-cnt-bounds-template',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:BUTTON.ACTION.CNT is a native capacity key and must not bound BUTTON.ACTION.NNN.NORMAL template lookup',
    target:
      "  const hasTemplate =\n    actionIndex !== undefined &&\n    actionIndex >= 0 &&\n    config.has(`BUTTON.ACTION.${String(actionIndex).padStart(3, '0')}.NORMAL`);",
    replacement:
      "  const hasTemplate =\n    actionIndex !== undefined &&\n    actionIndex >= 0 &&\n    actionIndex < parseNativeInt(config.get('BUTTON.ACTION.CNT'), 0) &&\n    config.has(`BUTTON.ACTION.${String(actionIndex).padStart(3, '0')}.NORMAL`);",
  },
  {
    id: 'l2s2.btnaction-normal-reads-hit',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.ACTION.NNN.NORMAL must parse the NORMAL row, not the HIT row',
    target: "  const normal = parseState('NORMAL', 0, hasTemplate);",
    replacement: "  const normal = parseState('HIT', 0, hasTemplate);",
  },
  {
    id: 'l2s2.btnaction-hit-reads-push',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.ACTION.NNN.HIT must parse the HIT row, not the PUSH row',
    target: "    hit: parseState('HIT', 1, hasTemplate),",
    replacement: "    hit: parseState('PUSH', 1, hasTemplate),",
  },
  {
    id: 'l2s2.btnaction-push-reads-disable',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.ACTION.NNN.PUSH must parse the PUSH row, not the DISABLE row',
    target: "    push: parseState('PUSH', 2, hasTemplate),",
    replacement: "    push: parseState('DISABLE', 2, hasTemplate),",
  },
  {
    id: 'l2s2.btnaction-disable-reads-hit',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.ACTION.NNN.DISABLE must parse the DISABLE row, not the HIT row',
    target: "    disable: parseState('DISABLE', 3, hasTemplate),",
    replacement: "    disable: parseState('HIT', 3, hasTemplate),",
  },
  {
    id: 'l2s2.btnaction-select-reads-push',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.ACTION.NNN.SELECT must parse the SELECT row, not the PUSH row',
    target:
      "    hasTemplate && selectKey && config.has(selectKey) ? parseState('SELECT', 0, true) : {...normal};",
    replacement:
      "    hasTemplate && selectKey && config.has(selectKey) ? parseState('PUSH', 0, true) : {...normal};",
  },

  // --- Gameexe BUTTON.SE table (mwnd.ts) ---
  {
    id: 'l2s2.btnse-cnt-bounds-index',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:BUTTON.SE.CNT is a capacity key and must not bound BUTTON.SE.NNN.HIT/PUSH/DECIDE index lookup',
    target:
      "  const index = seIndex | 0;\n  const prefix = `BUTTON.SE.${String(index).padStart(3, '0')}.`;",
    replacement:
      "  const index = seIndex | 0;\n  if (config.has('BUTTON.SE.CNT') && index >= parseNativeInt(config.get('BUTTON.SE.CNT'), 0))\n    return {hit: -1, push: -1, decide: -1};\n  const prefix = `BUTTON.SE.${String(index).padStart(3, '0')}.`;",
  },
  {
    id: 'l2s2.btnse-hit-reads-push',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.SE.NNN.HIT must resolve the HIT row, not the PUSH row',
    target: "    hit: read('HIT'),",
    replacement: "    hit: read('PUSH'),",
  },
  {
    id: 'l2s2.btnse-decide-reads-push',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description: 'gameexe:BUTTON.SE.NNN.DECIDE must resolve the DECIDE row, not the PUSH row',
    target: "    decide: read('DECIDE'),",
    replacement: "    decide: read('PUSH'),",
  },

  // --- Lane 2 slice 1 targets (stage.mwnd receiver families) ---
  {
    id: 'l2s1.button-prop-4-guard',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.32.-1.*.4 button property 4 must stay in the mwnd button property guard alongside 0/1/3',
    target: '    (path[7] === 0 || path[7] === 1 || path[7] === 3 || path[7] === 4)',
    replacement: '    (path[7] === 0 || path[7] === 1 || path[7] === 3)',
  },
  {
    id: 'l2s1.button-y-offset-axis',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.32.-1.*.64.0 command 64 must target the y button axis, not invert x/y',
    target: "    const axis = path[7] === 51 ? 'x' : 'y';",
    replacement: "    const axis = path[7] === 51 ? 'y' : 'x';",
  },
  {
    id: 'l2s1.mwnd-op42-init-time-type',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.42 init_open_anime_time deletes the time override, not the type override',
    target: '      if (op === 42) delete settings.time;',
    replacement: '      if (op === 42) delete settings.type;',
  },
  {
    id: 'l2s1.msgobj-transparency-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.30.-1.*.27 message object transparency maps to transparency, not blend',
    target: "            : property === 27\n              ? 'transparency'",
    replacement: "            : property === 27\n              ? 'blend'",
  },
  {
    id: 'l2s1.msgobj-pattern-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.30.-1.*.1 message object pattern property maps to pattern, not layer',
    target: "    property === 1\n      ? 'pattern'",
    replacement: "    property === 1\n      ? 'layer'",
  },
  {
    id: 'l2s1.mwnd-op33-open-time-kind',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.33 default open anime time (op 33) must parse the open kind, not close',
    target: "        op === 33 || op === 36 ? 'open' : 'close',",
    replacement: "        op === 36 ? 'open' : 'close',",
  },
  {
    id: 'l2s1.face-free-drop-slot',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.53.-1.*.35 face free command 35 must delete the face slot from the map',
    target:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
    replacement:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
  },
  {
    id: 'l2s1.face-tonecurve-default',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.109 face tonecurve_no default remains -1, not 0',
    target: '    return object.tonecurveNo ?? -1;',
    replacement: '    return object.tonecurveNo ?? 0;',
  },
  {
    id: 'l2s1.face-xrep-property-axis',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.54.-1.* face x_rep property 54 must address the x offset list',
    target: "    const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "    const axis = property === 54 ? 'y' : property === 63 ? 'x' : 'z';",
  },
  {
    id: 'l2s1.face-yrep-property-default',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.63.-1.* face y_rep out-of-range reads return 0, not 1',
    target: '    return offsets?.[index] ?? 0;',
    replacement: '    return offsets?.[index] ?? 1;',
  },
  {
    id: 'l2s1.button-xrep-eve-axis-map',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.32.-1.*.112.-1.*.0 button x_rep_eve (112) must map to the 54 x list, not 63 y',
    target: '    const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 54 : 63];',
    replacement: '    const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 63 : 54];',
  },
  {
    id: 'l2s1.msgobj-layer-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.30.-1.*.2 message object layer property maps to layer, not x',
    target: "      : property === 2\n        ? 'layer'",
    replacement: "      : property === 2\n        ? 'x'",
  },
  {
    id: 'l2s1.button-xrep-offset-bounds',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.32.-1.*.54.-1.* button x_rep element write rejects index === length without growing the list',
    target: '      if (value !== undefined && index >= 0 && index < offsets.length) {',
    replacement: '      if (value !== undefined && index >= 0 && index <= offsets.length) {',
  },
  {
    id: 'l2s1.face-mask-default',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.145 face mask default remains -1, not 0',
    target: '    return object.mask ?? -1;',
    replacement: '    return object.mask ?? 0;',
  },
  {
    id: 'l2s1.mwnd-op1-open-wait',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.1 open (op 1) must await the message open animation promise like op 15',
    target: '        if (op !== 16) await opening;',
    replacement: '        if (op === 15) await opening;',
  },
  {
    id: 'l2s1.face-create-xy-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.53.-1.*.38 face create stores x from arg 2 and y from arg 3, not swapped',
    target:
      '      x: n(2) | 0,\n      y: n(3) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,',
    replacement:
      '      x: n(3) | 0,\n      y: n(2) | 0,\n      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,',
  },
  {
    id: 'l2s1.face-visible-dirty',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description:
      'prop:38.3.-1.*.53.-1.*.0 face visible property change must mark message objects dirty',
    target:
      '  if (property === 0) {\n    if (value !== undefined && object.visible !== Boolean(value)) {\n      object.visible = Boolean(value);\n      markObjectsDirtyOf(state, path, canPatchSprite(object) ? object : undefined);\n    }\n    return Number(object.visible);\n  }',
    replacement:
      '  if (property === 0) {\n    if (value !== undefined && object.visible !== Boolean(value)) {\n      object.visible = Boolean(value);\n    }\n    return Number(object.visible);\n  }',
  },
  {
    id: 'l2s1.face-x-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.3 face x property maps to x, not y',
    target: "        : property === 3\n          ? 'x'",
    replacement: "        : property === 3\n          ? 'y'",
  },
  {
    id: 'l2s1.face-y-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane2-mwnd',
    description: 'prop:38.3.-1.*.53.-1.*.4 face y property maps to y, not x',
    target: "          : property === 4\n            ? 'y'",
    replacement: "          : property === 4\n            ? 'x'",
  },
  {
    id: 'l2s1.button-xrep-resize-offbyone',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.32.-1.*.54.2 button x_rep resize keeps the full int32 count, not count minus one',
    target:
      '      // Native object y_rep/x_rep resize (0x55d9f0 -> 0x561640) stores an int32 count.\n      offsets.length = Math.max(0, n(0) | 0);',
    replacement:
      '      // Native object y_rep/x_rep resize (0x55d9f0 -> 0x561640) stores an int32 count.\n      offsets.length = Math.max(0, (n(0) | 0) - 1);',
  },
  {
    id: 'l2s1.face-xrep-resize-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.53.-1.*.54.2 face x_rep resize axis must map command 54 to x, not y',
    target:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';",
    replacement:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'y' : command === 63 ? 'x' : 'z';",
  },
  {
    id: 'l2s1.face-yrep-resize-count',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.53.-1.*.63.2 face y_rep resize stores the exact int32 count, not count plus one',
    target:
      '    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;',
    replacement:
      '    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, (n(0) | 0) + 1);\n    offsets.length = length;',
  },
  {
    id: 'l2s1.msgobj-type-invert',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.30.-1.*.174 message object type query reports nonzero types as 1, not inverted',
    target: '    if (existing.type !== undefined) return Number(existing.type !== 0);',
    replacement: '    if (existing.type !== undefined) return Number(existing.type === 0);',
  },
  {
    id: 'l2s1.msgobj-free-framaction-clear',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane2-mwnd',
    description:
      'cmd:38.3.-1.*.30.-1.*.35 message object free command 35 must clear its frame actions',
    target:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);',
    replacement:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    void objectPath;',
  },

  // --- Lane 2 slice 3: Gameexe key interaction + semantic mutation targets ---
  {
    id: 'l2s3.btnse-push-row',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:BUTTON.SE.NNN.PUSH must resolve the PUSH row, not the HIT row',
    target: "    push: read('PUSH'),",
    replacement: "    push: read('HIT'),",
  },
  {
    id: 'l2s3.cancel-scene-dispatch',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CANCEL_SCENE system-menu member 0 must dispatch the configured CANCEL_SCENE, not SAVE_SCENE',
    target: '  const sceneKey = member === undefined ? undefined : sceneKeys[member];',
    replacement:
      '  const sceneKey = member === undefined ? undefined : sceneKeys[member === 0 ? 1 : member];',
  },
  {
    id: 'l2s3.chrkoe-default-enabled',
    file: 'src/engines/siglus/audio.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CHRKOE.NNN default enabled flag must treat nonzero as enabled, not inverted',
    target: '          enabled: Number(defaults[1]) !== 0,',
    replacement: '          enabled: Number(defaults[1]) === 0,',
  },
  {
    id: 'l2s3.color-table-cnt-bounds',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:COLOR_TABLE.CNT is a capacity key and must not bound COLOR_TABLE.NNN palette lookups',
    target:
      'export function siglusDisplayTableColor(\n  state: MessageTextState,\n  index: number,\n): string | undefined {\n  if (index < 0) return undefined;',
    replacement:
      "export function siglusDisplayTableColor(\n  state: MessageTextState,\n  index: number,\n): string | undefined {\n  if (index < 0) return undefined;\n  if (\n    state.config.has('COLOR_TABLE.CNT') &&\n    index >= Number(state.config.get('COLOR_TABLE.CNT'))\n  )\n    return undefined;",
  },
  {
    id: 'l2s3.color-table-channel-order',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:COLOR_TABLE.NNN parses the component list in r,g,b channel order',
    target: '  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;',
    replacement: '  return m ? `rgb(${m[3]},${m[2]},${m[1]})` : undefined;',
  },
  {
    id: 'l2s3.config-bgmfade-onoff-invert',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.BGMFADE_ONOFF maps nonzero to voiceDuckEnabled true and absent retains preset 1',
    target: "      voiceDuckEnabled: configIntPrefix(config.get('CONFIG.BGMFADE_ONOFF'), 1) !== 0,",
    replacement: "      voiceDuckEnabled: configIntPrefix(config.get('CONFIG.BGMFADE_ONOFF'), 1) === 0,",
  },
  {
    id: 'l2s3.config-bgmfade-volume-bound',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.BGMFADE_VOLUME accepts 255 and rejects out-of-range values to preset 192',
    target:
      '      voiceDuckLevel: bgmFadeVolume >= 0 && bgmFadeVolume <= 255 ? bgmFadeVolume : 192,',
    replacement:
      '      voiceDuckLevel: bgmFadeVolume >= 0 && bgmFadeVolume < 255 ? bgmFadeVolume : 192,',
  },
  {
    id: 'l2s3.config-filter-color-reset',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.FILTER_COLOR parsed defaults must feed the syscom filter reset instead of hardcoded [0,0,0,128]',
    target:
      '      const value =\n        member === set\n          ? Math.max(0, Math.min(255, n(0) | 0))\n          : state.filterDefaults[index]!;',
    replacement:
      '      const value =\n        member === set\n          ? Math.max(0, Math.min(255, n(0) | 0))\n          : [0, 0, 0, 128][index]!;',
  },
  {
    id: 'l2s3.config-font-name-prepare',
    file: 'src/engines/siglus/display-message-text.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.FONT.NAME quoted name must drive siglusDisplayPrepare setMessageFont',
    target: `  if (typeof state.setMessageFont === 'function')
    state.setMessageFont(state.config.get('CONFIG.FONT.NAME')?.split('"')[1]);
  else siglusDisplaySetMessageFont(state, state.config.get('CONFIG.FONT.NAME')?.split('"')[1]);`,
    replacement: `  if (typeof state.setMessageFont === 'function')
    state.setMessageFont(state.config.get('CONFIG.FONT.NAME')?.split('"')[0]);
  else siglusDisplaySetMessageFont(state, state.config.get('CONFIG.FONT.NAME')?.split('"')[0]);`,
  },
  {
    id: 'l2s3.config-font-futoku-invert',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.FONT.FUTOKU nonzero sets fontBold true and absent retains preset false',
    target: "    fontBold: configIntPrefix(config.get('CONFIG.FONT.FUTOKU'), 0) !== 0,",
    replacement: "    fontBold: configIntPrefix(config.get('CONFIG.FONT.FUTOKU'), 0) === 0,",
  },
  {
    id: 'l2s3.config-font-shadow-range',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.FONT.SHADOW accepts 0..3 and falls back to preset 2 outside range',
    target: '    fontShadow: shadowValue >= 0 && shadowValue <= 3 ? shadowValue : 2,',
    replacement: '    fontShadow: shadowValue >= 0 && shadowValue < 3 ? shadowValue : 2,',
  },
  {
    id: 'l2s3.config-font-type-no-consumer',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.FONT.TYPE has no runtime consumer and must not gate CONFIG.WINDOW_MODE fullscreen defaults',
    target: "    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1,",
    replacement:
      "    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1 && configIntPrefix(config.get('CONFIG.FONT.TYPE'), 0) === 0,",
  },
  {
    id: 'l2s3.global-extra-switch-read',
    file: 'src/engines/siglus/player.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF nonzero config default must read as enabled (setne)',
    target:
      "      configIntPrefix(\n        this.game.config.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),\n        0,\n      ) !== 0",
    replacement:
      "      configIntPrefix(\n        this.game.config.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),\n        0,\n      ) === 0",
  },
  {
    id: 'l2s3.message-chrcolor-option',
    file: 'src/engines/siglus/player.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.MESSAGE_CHRCOLOR.ONOFF setne read through player systemOption must map nonzero to true',
    target:
      "    return (\n      this.options.get(option) ??\n      configIntPrefix(\n        this.game.config.get(configKey) ?? this.game.config.get('CONFIG.' + option),\n        0,\n      ) !== 0\n    );",
    replacement:
      "    return (\n      this.options.get(option) ??\n      configIntPrefix(\n        this.game.config.get(configKey) ?? this.game.config.get('CONFIG.' + option),\n        0,\n      ) === 0\n    );",
  },
  {
    id: 'l2s3.config-message-speed-raw',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.MESSAGE_SPEED raw loader store (preset 20) must not clamp or alter the preset at load',
    target:
      "      messageSpeed: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 20),",
    replacement:
      "      messageSpeed: Math.max(0, Math.min(playbackLimits.messageSpeed, configIntPrefix(config.get('CONFIG.MESSAGE_SPEED'), 20))),",
  },
  {
    id: 'l2s3.config-nowait-onoff-invert',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF setne nonzero true and absent preset false',
    target:
      "      messageNowait: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF'), 0) !== 0,",
    replacement:
      "      messageNowait: configIntPrefix(config.get('CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF'), 0) === 0,",
  },
  {
    id: 'l2s3.config-window-mode-fullscreen',
    file: 'src/engines/siglus/syscom-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:CONFIG.WINDOW_MODE stores fullscreen only for value 1, not any nonzero value',
    target: "    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) === 1,",
    replacement: "    fullscreen: configIntPrefix(config.get('CONFIG.WINDOW_MODE'), 0) !== 0,",
  },
  {
    id: 'l2s3.effect-cnt-capacity-bounds',
    file: 'src/engines/siglus/screen-effects.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:EFFECT.CNT is a capacity key and must not block dynamic stage effect slot allocation',
    target:
      '  state.stageEffects ??= new Map<string, SiglusStageEffectSlot>();\n  let slot = state.stageEffects.get(key);',
    replacement:
      "  state.stageEffects ??= new Map<string, SiglusStageEffectSlot>();\n  if (Number(state.game?.config?.get('EFFECT.CNT') ?? 1) <= 0)\n    return {props: new Map(), events: new Map()};\n  let slot = state.stageEffects.get(key);",
  },
  {
    id: 'l2s3.emoji-count-offbyone',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:EMOJI.NNN entries at index >= EMOJI.CNT (preset 16) must be rejected',
    target: '    if (index < 0 || index >= count) continue;',
    replacement: '    if (index < 0 || index > count) continue;',
  },
  {
    id: 'l2s3.flick-scene-cnt-bound',
    file: 'src/engines/siglus/flick.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FLICK_SCENE.CNT out of [0,256] retains preset 0 and scans no entries',
    target: '  const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 0;',
    replacement: '  const count = parsedCount >= 0 ? parsedCount : 0;',
  },
  {
    id: 'l2s3.flick-scene-angle-offset',
    file: 'src/engines/siglus/flick.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FLICK_SCENE.NNN.ANGLE values 5/6/7/8 index the up/right/down/left region table by angle-1',
    target: '    const region = regions[flickInt(config.get(`${prefix}.ANGLE`)) - 1];',
    replacement: '    const region = regions[flickInt(config.get(`${prefix}.ANGLE`)) - 2];',
  },
  {
    id: 'l2s3.flick-scene-region-match',
    file: 'src/engines/siglus/flick.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FLICK_SCENE.NNN.SCENE matches the inside/outside region predicate and last match wins',
    target: '    if ((angle >= start && angle < end) !== outside) result = key;',
    replacement: '    if ((angle >= start && angle < end) === outside) result = key;',
  },
  {
    id: 'l2s3.font-file-cnt-bounds',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FONT_FILE.CNT bounds FONT_FILE.NNN.NAME loads; index >= CNT must be dropped',
    target:
      '    if (fontFileCount !== undefined && (fontIndex < 0 || fontIndex >= fontFileCount)) continue;',
    replacement:
      '    if (fontFileCount !== undefined && (fontIndex < 0 || fontIndex > fontFileCount)) continue;',
  },
  {
    id: 'l2s3.font-file-name-case',
    file: 'src/engines/siglus/display-message-flow.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FONT_FILE.NNN.NAME quoted file name must be lower-cased for dat/ lookup',
    target: `    const name = value.split('"')[1]?.toLowerCase();`,
    replacement: `    const name = value.split('"')[1];`,
  },

  // --- Lane 2 slice 4: remaining 24 high-priority Gameexe key mutants ---
  {
    id: 'l2s4.frame-action-ch-count-offbyone',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:FRAME_ACTION_CH.CNT capacity key leaves object.frame_action_ch channel count dynamic; resize to 2 must store 2, not size-1',
    target:
      "      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');\n      object.frameActionChannelCount = size;",
    replacement:
      "      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');\n      object.frameActionChannelCount = Math.max(0, size - 1);",
  },
  {
    id: 'l2s4.gameid-quoted-value',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:GAMEID quoted value must drop surrounding quotes when opening the game',
    target: "  const gameId = config.get('GAMEID')?.split('\"')[1];",
    replacement: "  const gameId = config.get('GAMEID');",
  },
  {
    id: 'l2s4.gamename-nfkc-normalized',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:GAMENAME title must be NFKC-normalized after quote extraction and keep the SiglusEngine fallback',
    target:
      "  const title = config.get('GAMENAME')?.split('\"')[1]?.normalize('NFKC') ?? 'SiglusEngine';",
    replacement: "  const title = config.get('GAMENAME')?.split('\"')[1] ?? 'SiglusEngine';",
  },
  {
    id: 'l2s4.icon-cnt-bounds-index',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:ICON.CNT capacity key must not bound parseIconConfig index lookup for ICON.NNN.FILE/SPEED/CNT',
    target: "  const prefix = `ICON.${String(Math.max(0, index)).padStart(3, '0')}.`;",
    replacement:
      "  if (config.has('ICON.CNT') && index >= parseNativeInt(config.get('ICON.CNT'), 0))\n" +
      "    return {index, file: undefined, speed: 120, count: 1};\n" +
      "  const prefix = `ICON.${String(Math.max(0, index)).padStart(3, '0')}.`;",
  },
  {
    id: 'l2s4.icon-nnn-cnt-default',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:ICON.NNN.CNT <=0 retains the 1-frame preset instead of 2',
    target: '    count: Number.isFinite(count) && count > 0 ? count | 0 : 1,',
    replacement: '    count: Number.isFinite(count) && count > 0 ? count | 0 : 2,',
  },
  {
    id: 'l2s4.icon-nnn-file-quoted',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:ICON.NNN.FILE quoted filename must be unquoted by parseIconConfig',
    target: "    file: parseQuoted(config, prefix + 'FILE'),",
    replacement: "    file: config.get(prefix + 'FILE'),",
  },
  {
    id: 'l2s4.icon-nnn-speed-default',
    file: 'src/engines/siglus/mwnd.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:ICON.NNN.SPEED zero or negative retains preset 120, not 0',
    target: '    speed: Number.isFinite(speed) && speed > 0 ? speed : 120,',
    replacement: '    speed: Number.isFinite(speed) && speed >= 0 ? speed : 120,',
  },
  {
    id: 'l2s4.msgback-allow-digit-prefix',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.MSGBK_ALLOW_JOYPAD_MODE uses %d digit-prefix grammar so 0abc disables history joypad mode',
    target:
      "  const historyMode = configIntPrefix(config?.get('JOYPAD.MSGBK_ALLOW_JOYPAD_MODE'), -1);",
    replacement:
      "  const historyMode = Number(config?.get('JOYPAD.MSGBK_ALLOW_JOYPAD_MODE') ?? -1);",
  },
  {
    id: 'l2s4.msgback-dpad-excall-bypass',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.MSGBK_DPAD_CONTROL_MODE is bypassed while EXCALL/systemCallActive is active',
    target:
      '  const resolved = historyOpen && !systemCallActive && history !== -1 ? history : normal;',
    replacement: '  const resolved = historyOpen && history !== -1 ? history : normal;',
  },
  {
    id: 'l2s4.msgback-stick-explicit-zero',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.MSGBK_LEFT_STICK_CONTROL_MODE explicit 0 is selected in history and rewritten to 1',
    target:
      '  const resolved = historyOpen && !systemCallActive && history !== -1 ? history : normal;',
    replacement:
      '  const resolved = historyOpen && !systemCallActive && history > 0 ? history : normal;',
  },
  {
    id: 'l2s4.joypad-shortcut-cnt-range',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.SHORTCUT.CNT outside [0,256] retains preset 0 and scans no entries',
    target: '  const count = parsedCount >= 0 && parsedCount <= 256 ? parsedCount : 0;',
    replacement: '  const count = parsedCount >= 0 ? parsedCount : 0;',
  },
  {
    id: 'l2s4.joypad-shortcut-cond-op',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.SHORTCUT.NNN.COND 0 queries press op 1 and 1 queries click op 5',
    target: '      state.joypad?.state(button, condition === 0 ? 1 : 5)',
    replacement: '      state.joypad?.state(button, condition === 0 ? 5 : 1)',
  },
  {
    id: 'l2s4.joypad-shortcut-key-bound',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.SHORTCUT.NNN.KEY accepts button 255 and skips values above 0xff',
    target: '    if (!(button >= 0 && button <= 255)) continue;',
    replacement: '    if (!(button >= 0 && button < 255)) continue;',
  },
  {
    id: 'l2s4.joypad-shortcut-scene-key',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:JOYPAD.SHORTCUT.NNN.SCENE resolves to the ledger key path, not the raw Gameexe value',
    target:
      "      sceneRaw !== '\"\"' &&\n      state.joypad?.state(button, condition === 0 ? 1 : 5)\n    )\n      return scene;",
    replacement:
      "      sceneRaw !== '\"\"' &&\n      state.joypad?.state(button, condition === 0 ? 1 : 5)\n    )\n      return sceneRaw;",
  },
  {
    id: 'l2s4.load-after-call-entry-label',
    file: 'src/engines/siglus/save-restore.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:LOAD_AFTER_CALL restores and calls the configured scene with its numeric entry label',
    target: '      await state.vm.callScene(scene, Number(label || 0));',
    replacement: '      await state.vm.callScene(scene, 0);',
  },
  {
    id: 'l2s4.menu-scene-string-entry',
    file: 'src/engines/siglus/scene-runner.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MENU_SCENE quoted scene and quoted string entry label resolve through siglusCallSystemScene',
    target:
      '  await runSystemSceneOf(state, name, label?.split(\'"\')[1] ?? Number(label ?? 0));',
    replacement: '  await runSystemSceneOf(state, name, Number(label ?? 0));',
  },
  {
    id: 'l2s4.message-back-save-cnt-slice',
    file: 'src/engines/siglus/save-slots.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MESSAGE_BACK_SAVE.CNT trims saved backlog history to the configured row count',
    target:
      "    Math.max(0, backlog.length - siglusSaveCount(state, 'MESSAGE_BACK_SAVE.CNT', 0, 10000)),",
    replacement: '    Math.max(0, backlog.length),',
  },
  {
    id: 'l2s4.message-back-save-interval-clamp',
    file: 'src/engines/siglus/backlog-state.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MESSAGE_BACK_SAVE.INTERVAL clamps values <=0 to 1 so every page captures a history point',
    target: '  return value < 1 ? 1 : value;',
    replacement: '  return value < 1 ? 2 : value;',
  },
  {
    id: 'l2s4.close-btn-action-template',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.CLOSE_BTN.ACTION selects its BUTTON.ACTION template index for history close button states',
    target:
      '    const actionStates = parseButtonActionStates(\n      config,\n      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,\n    );',
    replacement: '    const actionStates = parseButtonActionStates(config, 0);',
  },
  {
    id: 'l2s4.close-btn-file-lookup',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.CLOSE_BTN.FILE must resolve the button graphic file instead of dropping the button',
    target: "    const file = quoted(key + 'FILE');",
    replacement: "    const file = '';",
  },
  {
    id: 'l2s4.close-btn-pos-offset',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.CLOSE_BTN.POS drives the history close button stage placement',
    target: "    const [bx, by] = numbers(key + 'POS', [0, 0]);",
    replacement: '    const [bx, by] = [0, 0];',
  },
  {
    id: 'l2s4.close-btn-se-grammar',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.CLOSE_BTN.SE uses %d digit-prefix parsing for the hover/push SE index',
    target: "      se: num(key + 'SE', -1),",
    replacement: "      se: Number(config.get(key + 'SE') ?? -1),",
  },
  {
    id: 'l2s4.koe-btn-action-preset-zero',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.KOE_BTN.ACTION absent selects BUTTON.ACTION.000 template preset 0, not legacy cuts',
    target: '      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : 0,',
    replacement: '      actionRaw !== undefined ? parseNativeInt(actionRaw, -1) : -1,',
  },
  {
    id: 'l2s4.koe-btn-file-spec',
    file: 'src/engines/siglus/display-ui.ts',
    area: 'lane2-mwnd',
    description:
      'gameexe:MSGBK_ITEM.KOE_BTN.FILE feeds the history replay button spec',
    target: "  const replaySpec = await loadButtonSpec('KOE_BTN');",
    replacement: "  const replaySpec = await loadButtonSpec('LOAD_BTN');",
  },
];
