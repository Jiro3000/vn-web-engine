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
    target:
      '      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: performance.now(),',
    replacement:
      '      object.patternCycle = {\n        count: 11,\n        duration: 900,\n        started: performance.now(),',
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
];
