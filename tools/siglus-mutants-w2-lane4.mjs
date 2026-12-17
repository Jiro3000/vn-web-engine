// Wave 2 Lane 4 semantic mutants (vm-router-core slice 1: command-router.ts, backlog-state.ts)
const AREA = 'w2-lane4-vm-router-core';
const ROUTER = 'src/engines/siglus/command-router.ts';

export const W2_LANE4_MUTANTS = [
  {
    id: 'w2l4s1.msgbk-add-namae-drops-name',
    file: 'src/engines/siglus/backlog-state.ts',
    area: AREA,
    description:
      'cmd:145.5 msgbk.add_namae must store the supplied speaker name on the current/new backlog entry',
    target: "ensureLast().name = s(0);",
    replacement: "ensureLast().name = '';",
  },
  {
    id: 'w2l4s1.close-uses-open-animation',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:10 global message close must resolve the configured close animation, not the open animation',
    target: "const anime = siglusMessageAnimation(state as unknown as SiglusMwndFlowState, 'close');",
    replacement:
      "const anime = siglusMessageAnimation(state as unknown as SiglusMwndFlowState, 'open');",
  },
  {
    id: 'w2l4s1.database-get-str-swapped-args',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:105.-1.*.1 database get_str must read (row, column) in native order, not swapped',
    target: 'if (path[3] === 1) return db.getStr(n(0), n(1));',
    replacement: 'if (path[3] === 1) return db.getStr(n(1), n(0));',
  },
  {
    id: 'w2l4s1.database-check-item-inverted',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:105.-1.*.3 database check_item_no must report row presence, not its negation',
    target: 'if (path[3] === 3) return Number(db.hasRow(n(0)));',
    replacement: 'if (path[3] === 3) return Number(!db.hasRow(n(0)));',
  },
  {
    id: 'w2l4s1.clear-voice-stop-guard-inverted',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:11 global.clear must stop the voice channel with the native 100ms fade when script/config allow it',
    target: 'if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState))',
    replacement: 'if (!shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState))',
  },
  {
    id: 'w2l4s1.message-window-query-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:116 global message window query must return the active display window index, not zero',
    target: 'return state.display.messageWindow;',
    replacement: 'return 0;',
  },
  {
    id: 'w2l4s1.print-message-empty-arg',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:12 global message text must print arg0 through the router, not an empty string',
    target: 'await state.printMessage(s(0));',
    replacement: "await state.printMessage('');",
  },
  {
    id: 'w2l4s1.mask-y-eve-stop-op-ignored',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:135.-1.*.2.3 mask y_eve stop op3 must delete the active mask event, clear the display event and invalidate objects',
    target: 'if (op === 3) {',
    replacement: 'if (op === 30) {',
  },
  {
    id: 'w2l4s1.page-wait-forces-continuation',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:14 global page wait must call pageInput without the continuation flag',
    target: 'await state.pageInput();',
    replacement: 'await state.pageInput(true);',
  },
  {
    id: 'w2l4s1.capture-width-floored-to-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:144 capture_to_file must forward the named width argument (named id 3), not floor it to zero',
    target: 'const width = Math.max(0, namedNum(3, 0));',
    replacement: 'const width = Math.min(0, namedNum(3, 0));',
  },
  {
    id: 'w2l4s1.staged-checkpoint-aliases-live-save',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:149 staged selection checkpoint must shallow-copy savePoint so later live thumbnail edits do not leak',
    target: 'state.stagedSelectionSave = state.savePoint ? {...state.savePoint} : undefined;',
    replacement: 'state.stagedSelectionSave = state.savePoint ? state.savePoint : undefined;',
  },
  {
    id: 'w2l4s1.newline-dropped',
    file: ROUTER,
    area: AREA,
    description: 'cmd:15 global newline must enqueue display.newline, not a no-op',
    target: 'state.queueMessageAction(() => state.display.newline());',
    replacement: 'state.queueMessageAction(() => {});',
  },
  {
    id: 'w2l4s1.commit-selection-drops-remember',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:150 commit staged selection checkpoint must rememberSelection before clearing the staged slot',
    target: 'if (state.stagedSelectionSave) state.rememberSelection(state.stagedSelectionSave);',
    replacement: 'if (state.stagedSelectionSave) void state.stagedSelectionSave;',
  },
  {
    id: 'w2l4s1.text-size-arg-swapped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:16 global text size must pass the first argument (and undefined when omitted), not swap them',
    target: 'const textSize = args.length ? n(0) : undefined;',
    replacement: 'const textSize = args.length ? undefined : n(0);',
  },
  {
    id: 'w2l4s1.text-color-default-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:17 global text color must default to -1 (reset) when no argument is supplied, not 0',
    target: 'const color = args.length ? n(0) : -1;',
    replacement: 'const color = args.length ? n(0) : 0;',
  },
  {
    id: 'w2l4s1.owari-skips-return-to-menu',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:2 global.owari must return through VM returnToMenu (title menu transition), not plain 0',
    target: 'return state.vm.returnToMenu();',
    replacement: 'return 0;',
  },
  {
    id: 'w2l4s2.keylist-op1-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:24.-1.*.1 keylist[key].on_down (operation 1) must read the sampled press edge from display.virtualKeyState, not return zero',
    target: 'return state.display.virtualKeyState(key, operation);',
    replacement: 'return state.display.virtualKeyState(key, operation === 1 ? 0 : operation);',
  },
  {
    id: 'w2l4s2.keylist-wait-member0-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:24.0 keylist.wait (member 0) must enter waitAtPage like member 1 wait_key, not fall through as unhandled',
    target:
      '    if (member === 0 || member === 1) {\n      // 1.1.141.3 0x552ff0 lines 463-491: 0=wait, 1=wait_key.\n      await state.waitAtPage();',
    replacement:
      '    if (member === 1) {\n      // 1.1.141.3 0x552ff0 lines 463-491: 0=wait, 1=wait_key.\n      await state.waitAtPage();',
  },
  {
    id: 'w2l4s2.story-counter-get-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:40.-1.*.1 cmd:65.-1.*.6.-1.*.1 scene counter.get (operation 1) must dispatch the getter, not reset the counter',
    target: 'return state.counter(state.sceneCounters, id, operation, args);',
    replacement: 'return state.counter(state.sceneCounters, id, operation === 1 ? 2 : operation, args);',
  },
  {
    id: 'w2l4s2.face-visible-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:41 face command must store visibility Boolean(name) on the active window face object, not force hidden',
    target: 'object.visible = Boolean(name);',
    replacement: 'object.visible = false;',
  },
  {
    id: 'w2l4s2.se-wait-key-flag-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:45.10 se.wait_key must pass skippable=true to waitAudio, not the plain wait flag',
    target:
      "if (member === 8 || member === 10) return state.waitAudio('se', member === 10);",
    replacement: "if (member === 8 || member === 10) return state.waitAudio('se', false);",
  },
  {
    id: 'w2l4s2.se-set-volume-min-nonzero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:45.3 se.set_volume_min must push level 0 at 0x564e00 case 3, not 255',
    target: 'member === 1 ? n(0) : member === 2 ? 255 : 0,',
    replacement: 'member === 1 ? n(0) : member === 2 ? 255 : 255,',
  },
  {
    id: 'w2l4s2.se-play-koe-wrong-channel',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:45.6 se.play_koe must start the voice on the SE mixer channel, not the story voice channel',
    target: "state.audio.voiceStart(n(0), 'se');",
    replacement: "state.audio.voiceStart(n(0), 'voice');",
  },
  {
    id: 'w2l4s2.global-close-skips-close-message',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:57 global close must invoke display.closeMessage before clearing the active window face/page state, not clearText',
    target:
      '      case 57: // The 1.1.141.3 MWND receiver closes the active message (0x5540df).\n        state.display.closeMessage();',
    replacement:
      '      case 57: // The 1.1.141.3 MWND receiver closes the active message (0x5540df).\n        state.display.clearText();',
  },
  {
    id: 'w2l4s2.root60-returns-failure',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:60 global no-op must return success 0 (native 0x551e30), not -1',
    target:
      '      case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.\n        return 0;',
    replacement:
      '      case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.\n        return -1;',
  },
  {
    id: 'w2l4s2.newline-case62-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:62 global newline must queue display.newline on the shared message-action path, not fall through as unsupported',
    target:
      '      case 15:\n      case 62:\n        state.queueMessageAction(() => state.display.newline());',
    replacement:
      '      case 15:\n      case 620:\n        state.queueMessageAction(() => state.display.newline());',
  },
  {
    id: 'w2l4s2.excall-counter-get-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.-1.*.6.-1.*.1 cmd:65.6.-1.*.1 EXCALL counter.get must dispatch the getter on systemCounters, not reset the counter',
    target: 'return state.counter(state.systemCounters, id, operation, args);',
    replacement:
      'return state.counter(state.systemCounters, id, operation === 1 ? 2 : operation, args);',
  },
  {
    id: 'w2l4s2.excall-counter-start-real-wrong-op',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.-1.*.6.-1.*.9 cmd:65.6.-1.*.9 EXCALL counter.start_real must run operation 9 elapsed clock, not start_frame operation 10',
    target: 'return state.counter(state.systemCounters, id, operation, args);',
    replacement:
      'return state.counter(state.systemCounters, id, operation === 9 ? 10 : operation, args);',
  },
  {
    id: 'w2l4s2.excall-font-name-init-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.89 EXCALL init_font_name must clear systemFont.name back to undefined, not retain the prior override',
    target: '        case 89:\n          font.name = undefined;\n          return 0;',
    replacement: '        case 89:\n          return 0;',
  },
  {
    id: 'w2l4s2.excall-font-bold-set-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.90 EXCALL set_font_futoku must store the supplied bold value, not always zero',
    target: '        case 90:\n          font.bold = n(0) | 0;\n          return 0;',
    replacement: '        case 90:\n          font.bold = 0;\n          return 0;',
  },
  {
    id: 'w2l4s2.excall-font-bold-init-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.91 EXCALL init_font_futoku must clear systemFont.bold back to undefined, not retain the prior value',
    target: '        case 91:\n          font.bold = undefined;\n          return 0;',
    replacement: '        case 91:\n          return 0;',
  },
  {
    id: 'w2l4s3.excall-font-shadow-set-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.93 EXCALL.set_font_shadow must store the supplied shadow value (op 93), not force zero',
    target: '        case 93:\n          font.shadow = n(0) | 0;\n          return 0;',
    replacement: '        case 93:\n          font.shadow = 0;\n          return 0;',
  },
  {
    id: 'w2l4s3.excall-font-shadow-init-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.94 EXCALL.init_font_shadow must clear systemFont.shadow back to undefined, not keep the prior override',
    target: '        case 94:\n          font.shadow = undefined;\n          return 0;',
    replacement: '        case 94:\n          return 0;',
  },
  {
    id: 'w2l4s3.excall-joypad-override-set-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.98 EXCALL.set_joypad_mode_override must store the supplied override value, not always zero',
    target: 'state.excallJoypadModeOverride = operation === 98 ? n(0) | 0 : -1;',
    replacement: 'state.excallJoypadModeOverride = operation === 98 ? 0 : -1;',
  },
  {
    id: 'w2l4s3.excall-joypad-override-reset-dropped',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.13.99 EXCALL.init_joypad_mode_override must reset the override to -1, not leave the stored value',
    target: 'if (operation === 98 || operation === 99) {',
    replacement: 'if (operation === 98) {',
  },
  {
    id: 'w2l4s3.excall-counter-get-redirected',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.6.-1.*.1 cmd:65.6.-1.0.1 cmd:65.6.-1.2.1 EXCALL counter get (operation 1) must read the elapsed counter value, not reset it',
    target: '      return state.counter(state.systemCounters, id, operation, args);',
    replacement:
      '      return state.counter(state.systemCounters, id, operation === 1 ? 2 : operation, args);',
  },
  {
    id: 'w2l4s3.excall-counter-start-redirected',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:65.6.-1.*.3 cmd:65.6.-1.0.3 cmd:65.6.-1.2.3 EXCALL counter start (operation 3) must start the counter, not reset it',
    target:
      '      if (state.excallAllocated === false) return 0;\n      const id = path[3]! | 0;\n      const operation = path[4]!;',
    replacement:
      '      if (state.excallAllocated === false) return 0;\n      const id = path[3]! | 0;\n      const operation = path[4] === 3 ? 2 : path[4]!;',
  },
  {
    id: 'w2l4s3.selbtn-cancelable-inverted',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:76 global.selbtn must keep cancelable=false; a disabled-only choice list must return -1 without opening the selection UI',
    target: 'return state.runSelbtn(command, root === 77);',
    replacement: 'return state.runSelbtn(command, root === 76);',
  },
  {
    id: 'w2l4s3.cgtable-look-percent-denominator',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:78.6 cgtable.get_look_percent must divide viewed rows by the table row count, not row count plus one',
    target:
      '      return Math.max(1, Math.trunc(Math.imul(viewed, 100) / flags.length));',
    replacement:
      '      return Math.max(1, Math.trunc(Math.imul(viewed, 100) / (flags.length + 1)));',
  },
  {
    id: 'w2l4s3.cgtable-set-all-zero',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:78.9 cgtable.set_all_flag_value must store the supplied value into every row flag, not zero',
    target:
      '        if (flagNo !== undefined && flagNo >= 0 && flagNo < count) state.cgFlags.set(flagNo, value);',
    replacement:
      '        if (flagNo !== undefined && flagNo >= 0 && flagNo < count) state.cgFlags.set(flagNo, 0);',
  },
  {
    id: 'w2l4s3.mask-x-y-axis-swapped',
    file: 'src/engines/siglus/object-properties.ts',
    area: AREA,
    description:
      'prop:135.-1.*.4 prop:135.-1.1.4 prop:135.-1.2.4 global.mask[].x must address the x offset, not swap x and y',
    target: "    const axis = path[3] === 4 ? 'x' : 'y';",
    replacement: "    const axis = path[3] === 4 ? 'y' : 'x';",
  },
  {
    id: 'w2l4s3.mouse-clear-drops-mouse-state',
    file: ROUTER,
    area: AREA,
    description:
      'cmd:46.4 mouse.clear must clear mouse button edges/wheel through display.clearMouseInput, not clear keyboard state',
    target: '    state.display.clearMouseInput();',
    replacement: '    state.display.clearKeyInput();',
  },
  {
    id: 'w2l4s3.mouse-angle-zero',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:46.7.0 mouse button op 0 must return the flick angle mapping (1800 unset, 900 at 90 degrees), not zero',
    target:
      '      return Math.trunc((180 - ((key.flick?.angle ?? 0) / Math.fround(Math.PI)) * 180) * 10);',
    replacement: '      return 0;',
  },
  {
    id: 'w2l4s3.mouse-on-down-inverted',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:46.7.1 mouse button op 1 must report the on_down edge, not the on_up edge',
    target: '      return Number(key.edge === true);',
    replacement: '      return Number(key.edge === false);',
  },
  {
    id: 'w2l4s3.mouse-flick-active-zero',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:46.7.10 mouse button op 10 must report the flickActive flag set by the mm/s threshold, not zero',
    target: '      return Number(key.flickActive ?? false);',
    replacement: '      return 0;',
  },
  {
    id: 'w2l4s3.mouse-flick-op14-swapped',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:46.7.14 mouse button op 14 must return pixelsPerSecond flick velocity, not millimetresPerSecond',
    target:
      '      const value = Math.trunc(\n        (command === 14 ? key.flick?.pixelsPerSecond : key.flick?.millimetresPerSecond) ?? 0,\n      );',
    replacement:
      '      const value = Math.trunc(\n        (command === 14 ? key.flick?.millimetresPerSecond : key.flick?.pixelsPerSecond) ?? 0,\n      );',
  },
];
