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
  {
    id: 'w2l4s4.mouse-left-down-up-phase-one',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:46.7.5 left mouse button op 5 must report completed down_up phase 2, not the held phase 1',
    target:
      '    case 5: // on_down_up ([edx+0x0c] == 2)\n      return Number(key.downUpPhase !== undefined ? key.downUpPhase === 2 : key.edge === false);',
    replacement:
      '    case 5: // on_down_up ([edx+0x0c] == 2)\n      return Number(key.downUpPhase !== undefined ? key.downUpPhase === 1 : key.edge === false);',
  },
  {
    id: 'w2l4s4.mouse-next-samples-keys',
    file: 'src/engines/siglus/command-router.ts',
    area: AREA,
    description:
      'cmd:46.8 mouse.next must sample the mouse buttons and wheel through display.sampleMouseInput, not the keyboard bank',
    target: 'state.display.sampleMouseInput();',
    replacement: 'state.display.sampleKeyInput();',
  },
  {
    id: 'w2l4s4.mouse-set-position-axes-swapped',
    file: 'src/engines/siglus/command-router.ts',
    area: AREA,
    description:
      'cmd:46.9 mouse.set_pos reference assignment must write pointer axis 0 to ref0 and axis 1 to ref1, not swap them',
    target:
      'state.vm.assign(ref as readonly number[], state.display.pointerPosition(axis));',
    replacement:
      'state.vm.assign(ref as readonly number[], state.display.pointerPosition(1 - axis));',
  },
  {
    id: 'w2l4s4.input-confirm-cancel-keys-swapped',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:86.0.1 input.decide.on_down must query the confirm key table (VK_RETURN, X), not the cancel key table',
    target: 'const rawKeys = member === 0 ? SIGLUS_CONFIRM_KEYS : SIGLUS_CANCEL_KEYS;',
    replacement: 'const rawKeys = member === 0 ? SIGLUS_CANCEL_KEYS : SIGLUS_CONFIRM_KEYS;',
  },
  {
    id: 'w2l4s4.input-decide-is-down-reads-is-up',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:86.0.6 input.decide.is_down must evaluate operation 6 (is_down), not redirect it to operation 7 (is_up)',
    target:
      '  return Number(\n    reader.mouseState(member, operation) === 1 ||\n      keys.some((vk) => reader.virtualKeyState(vk, operation) === 1) ||\n      reader.joypadState(padCode, operation) === 1,\n  );',
    replacement:
      '  return Number(\n    reader.mouseState(member, operation === 6 ? 7 : operation) === 1 ||\n      keys.some((vk) => reader.virtualKeyState(vk, operation === 6 ? 7 : operation) === 1) ||\n      reader.joypadState(padCode, operation === 6 ? 7 : operation) === 1,\n  );',
  },
  {
    id: 'w2l4s4.input-cancel-pad-code-swapped',
    file: 'src/engines/siglus/input-state.ts',
    area: AREA,
    description:
      'cmd:86.1.1 input.cancel.on_down must aggregate pad B (code 5), not pad A (code 4)',
    target: 'const padCode = member === 0 ? 4 : 5;',
    replacement: 'const padCode = member === 0 ? 5 : 4;',
  },
  {
    id: 'w2l4s4.namae-resolve-hit-miss-inverted',
    file: 'src/engines/siglus/namae-cgtable.ts',
    area: AREA,
    description:
      'cmd:108 global.namae must resolve a valid token to [root, id] and a miss to [108, 0], not invert them',
    target: 'return parsed ? [parsed.root, parsed.id] : [108, 0];',
    replacement: 'return parsed ? [108, 0] : [parsed.root, parsed.id];',
  },
  {
    id: 'w2l4s4.history-open-guard-uses-and',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: AREA,
    description:
      'cmd:63.192 syscom open_history must return early when script-disabled OR backlog is empty, not only when both hold',
    target: 'if (state.scriptMsgBackDisabled || !state.backlog.length) return;',
    replacement: 'if (state.scriptMsgBackDisabled && !state.backlog.length) return;',
  },
  {
    id: 'w2l4s4.capture-314-bmp-format-inverted',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: AREA,
    description:
      'cmd:63.314 syscom capture_to_file must treat format bmp as the BMP flag-capable path, not invert the format test',
    target: "const bmp = format === 'bmp';",
    replacement: "const bmp = format !== 'bmp';",
  },
  {
    id: 'w2l4s4.capture-315-offset-one',
    file: 'src/engines/siglus/player-bootstrap.ts',
    area: AREA,
    description:
      'cmd:63.315 syscom load_bmp_flags must write imported BMP trailer flags starting at the clamped offset, not offset plus one',
    target: 'state.vm.writeIntList(reference as readonly number[], offset, flags);',
    replacement: 'state.vm.writeIntList(reference as readonly number[], offset + 1, flags);',
  },
  {
    id: 'w2l4s4.bgmtable-set-listened-inverted',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'dispatcher.bgmtable',
    description:
      'bgmtable member 2 set_listened must add the track when the flag is nonzero and delete it when zero, not invert the branch',
    target:
      '    if (n(1)) state.bgmListened.add(key);\n    else state.bgmListened.delete(key);',
    replacement:
      '    if (!n(1)) state.bgmListened.add(key);\n    else state.bgmListened.delete(key);',
  },
  {
    id: 'w2l4s4.btnselitem-index-always-zero',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'dispatcher.btnselitem',
    description:
      'btnselitem indexed member -1 must resolve the addressed item slot, not always item zero',
    target: 'const item = items[path[3]!];',
    replacement: 'const item = items[0];',
  },
  {
    id: 'w2l4s4.btnselitem-list-resize-off-by-one',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'dispatcher.btnselitem_list',
    description:
      'btnselitem_list alloc/resize must create exactly the requested item count, not count plus one',
    target:
      "      byPage.set(\n        page,\n        Array.from({length: count}, () => ({name: ''})),\n      );",
    replacement:
      "      byPage.set(\n        page,\n        Array.from({length: count + 1}, () => ({name: ''})),\n      );",
  },
  {
    id: 'w2l4s4.group-decided-default-one',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'dispatcher.group',
    description:
      'objbtngroup get_decided_no must default to -2 before any decision, not -1',
    target: 'return {value: state.decisions.get(group) ?? -2, syncActive: false};',
    replacement: 'return {value: state.decisions.get(group) ?? -1, syncActive: false};',
  },
  {
    id: 'w2l4s4.key-is-down-inverted',
    file: 'src/engines/siglus/input-state.ts',
    area: 'dispatcher.key',
    description:
      'dispatcher.key key[vk] is_down operation 6 must report whether the sampled key is down, not its inverse',
    target:
      '    case 6: // is_down ([edx+0x00] == 1)\n      return Number(bank.vkDown.has(vk));',
    replacement:
      '    case 6: // is_down ([edx+0x00] == 1)\n      return Number(!bank.vkDown.has(vk));',
  },

  // --- Wave 2 lane 4 slice 5: cur_call routing, cmd:6 render flow and
  // mouse/pcm/quake/stage/world_list anchor mutants --------------------------
  {
    id: 'w2l4s5.curcall-l-clear-keeps-size',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.0.10 cur_call.L clear-all must drop stored L entries and restore the default CALL_FLAG.CNT size (50), not retain a prior resize',
    target: '                frame.callIntListSize = undefined;',
    replacement:
      '                frame.callIntListSize = frame.callIntListSize ?? this.callFlagCount;',
  },
  {
    id: 'w2l4s5.curcall-k-left-clamp-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.1.-1.*.2 cur_call.K element str.left must clamp to the requested code-unit count, not one fewer',
    target: 'return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement: 'return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0 - 1)));',
  },
  {
    id: 'w2l4s5.curcall-k-mid-end-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.1.-1.*.3 cur_call.K element str.mid must end at rawStart+len, not one code unit later',
    target:
      'const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len) | 0));',
    replacement:
      'const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len + 1) | 0));',
  },
  {
    id: 'w2l4s5.curcall-k-right-start-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.1.-1.*.4 cur_call.K element str.right must start at len-count, not len-count+1',
    target: `        const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));
        return receiver.slice(pos);`,
    replacement: `        const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0 + 1) | 0));
        return receiver.slice(pos);`,
  },
  {
    id: 'w2l4s5.curcall-slot1-right-return-shift',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152001.4 declared slot1 str.right must return receiver from pos, not skip one more unit',
    target: 'return receiver.slice(pos);',
    replacement: 'return receiver.slice(Math.min(receiver.length, pos + 1));',
  },
  {
    id: 'w2l4s5.curcall-k-cnt-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.1.-1.*.6 cur_call.K element str.cnt must return the UTF-16 code-unit count, not count plus one',
    target: `      case 6:
        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.
        return receiver.length;`,
    replacement: `      case 6:
        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.
        return receiver.length + 1;`,
  },
  {
    id: 'w2l4s5.curcall-slot1-cnt-off-by-two',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152001.6 declared slot1 str.cnt must return receiver.length, not add two code units',
    target: 'return receiver.length;',
    replacement: 'return receiver.length + 2;',
  },
  {
    id: 'w2l4s5.curcall-slot0-rightcol-limit-inclusive',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152000.9 declared slot0 str.right-by-column must include a unit landing exactly on the limit column (width > limit break)',
    target: `        const limit = arg0;
        const chars = receiver.split('');
        let width = 0;
        let begin = chars.length;
        while (begin > 0) {
          width += charWidth(chars[begin - 1]!);
          if (width > limit) break;
          begin--;
        }`,
    replacement: `        const limit = arg0;
        const chars = receiver.split('');
        let width = 0;
        let begin = chars.length;
        while (begin > 0) {
          width += charWidth(chars[begin - 1]!);
          if (width >= limit) break;
          begin--;
        }`,
  },
  {
    id: 'w2l4s5.curcall-slot1-rfind-first',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152001.11 declared slot1 str.rfind must return the last case-folded match index, not the first',
    target: `        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');
        return foldAscii(receiver).lastIndexOf(needle);`,
    replacement: `        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');
        return foldAscii(receiver).indexOf(needle);`,
  },
  {
    id: 'w2l4s5.curcall-slot1-toint-drops-minus',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152001.12 declared slot1 str.toInt must apply the optional minus sign, not discard it',
    target: `        else if (receiver.charCodeAt(i) === 0x2d) {
          i++;
          sign = -1;
        }`,
    replacement: `        else if (receiver.charCodeAt(i) === 0x2d) {
          i++;
          sign = 1;
        }`,
  },
  {
    id: 'w2l4s5.scene-runner-time-stop-guard-dropped',
    file: 'src/engines/siglus/scene-runner.ts',
    area: AREA,
    description:
      'cmd:6 disp/frame renderObjects must stay frozen under time_stop instead of refreshing stage objects while timeStopped',
    target: 'if (state.objectsDirty && !state.timeStopped) {',
    replacement: 'if (state.objectsDirty) {',
  },
  {
    id: 'w2l4s5.mouse-pointer-axes-swapped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.mouse',
    description:
      'dispatcher.mouse root 46 pointer axes must map member 0/1 to x/y in order, not swap pointerPosition axes',
    target: 'return state.display.pointerPosition(member % 2);',
    replacement: 'return state.display.pointerPosition(1 - (member % 2));',
  },
  {
    id: 'w2l4s5.pcm-stop-fade-zero',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'dispatcher.pcm',
    description:
      'dispatcher.pcm root 43 member 1 stop must use the native 100ms fade, not an instant zero-fade stop',
    target: `  if (member === 1) {
    state.audio.stop('pcm', 100);
    return 0;
  }`,
    replacement: `  if (member === 1) {
    state.audio.stop('pcm', 0);
    return 0;
  }`,
  },
  {
    id: 'w2l4s5.quake-front-container-swapped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.quake',
    description:
      'dispatcher.quake root 38 stage quake container must route front (member 7) quakes to the front list, not the back list; quakelist slot namespace stays separate',
    target: `      : (root === 37 || root === 38) && member === 7 && path[2] === -1 && path.length === 5
        ? {container: root === 37 ? 'back' : 'front', slot: path[3]!, operation: path[4]!}`,
    replacement: `      : (root === 37 || root === 38) && member === 7 && path[2] === -1 && path.length === 5
        ? {container: root === 37 ? 'back' : 'back', slot: path[3]!, operation: path[4]!}`,
  },
  {
    id: 'w2l4s5.stage-member2-route-dropped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'dispatcher.stage',
    description:
      'dispatcher.stage must route root 37/38 member 2 objectlist/object commands to objectCommand, not fall through as unhandled',
    target:
      '  if ((root === 37 || root === 38) && member === 2) return state.objectCommand({...command, path});',
    replacement:
      '  if ((root === 37 || root === 38) && member === 20) return state.objectCommand({...command, path});',
  },
  {
    id: 'w2l4s5.world-list-free-pops-front',
    file: 'src/engines/siglus/mwnd-commands.ts',
    area: 'dispatcher.world_list',
    description:
      'dispatcher.world_list free (member 8 elem 2) must pop the last world from the page list, not shift away world 0',
    target: 'if (worlds.length) worlds.pop();',
    replacement: 'if (worlds.length) worlds.shift();',
  },
  {
    id: 'w2l4s6.slot1-rightcol-width-unit',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152001.9 declared slot1 str.right_by_column must weight fullwidth characters at 2 display columns, not 1',
    target: 'width += charWidth(chars[begin - 1]!);',
    replacement: 'width += 1;',
  },
  {
    id: 'w2l4s6.slot2-find-last-index',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152002.10 declared slot2 str.find must return the first case-folded match index, not the last',
    target:
      "return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
    replacement:
      "return foldAscii(receiver).lastIndexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
  },
  {
    id: 'w2l4s6.slot2-right-start-from-arg',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152002.4 declared slot2 str.right must start at length-arg0, not at arg0',
    target:
      'const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));',
    replacement: 'const pos = Math.max(0, Math.min(receiver.length, arg0));',
  },
  {
    id: 'w2l4s6.slot2-cnt-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152002.6 declared slot2 str.cnt must return the UTF-16 code-unit count, not count+1',
    target: 'return receiver.length;',
    replacement: 'return receiver.length + 1;',
  },
  {
    id: 'w2l4s6.slot2-leftcol-exact-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152002.7 declared slot2 str.left_by_column must include characters landing exactly on the width limit',
    target: `          width += charWidth(receiver[index]!);
          if (width > limit) break;
          end = index + 1;`,
    replacement: `          width += charWidth(receiver[index]!);
          if (width >= limit) break;
          end = index + 1;`,
  },
  {
    id: 'w2l4s6.slot3-toint-drops-minus',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152003.12 declared slot3 str.toInt must apply the leading minus sign, not discard it',
    target: `        else if (receiver.charCodeAt(i) === 0x2d) {
          i++;
          sign = -1;
        }`,
    replacement: `        else if (receiver.charCodeAt(i) === 0x2d) {
          i++;
          sign = 1;
        }`,
  },
  {
    id: 'w2l4s6.slot3-leftcol-drops-last-unit',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152003.7 declared slot3 str.left_by_column must keep the last admitted UTF-16 code unit',
    target: 'end = index + 1;',
    replacement: 'end = index;',
  },
  {
    id: 'w2l4s6.slot4-toint-first-digit-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152004.12 declared slot4 str.toInt must accept an ASCII digit at the current index',
    target: 'const first = receiver.charCodeAt(i) - 0x30;',
    replacement: 'const first = receiver.charCodeAt(i) + 0x30;',
  },
  {
    id: 'w2l4s6.slot4-mid-ignores-start',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152004.3 declared slot4 str.mid must compute end from rawStart+len, not just len',
    target:
      'const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len) | 0));',
    replacement:
      'const end = Math.max(clampedStart, Math.min(receiver.length, len));',
  },
  {
    id: 'w2l4s6.slot4-right-returns-prefix',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152004.4 declared slot4 str.right must return the suffix from pos, not the prefix',
    target: 'return receiver.slice(pos);',
    replacement: 'return receiver.slice(0, pos);',
  },
  {
    id: 'w2l4s6.slot4-cnt-doubled',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152004.6 declared slot4 str.cnt must return the code-unit count, not twice it',
    target: `      case 6:
        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.
        return receiver.length;`,
    replacement: `      case 6:
        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.
        return receiver.length * 2;`,
  },
  {
    id: 'w2l4s6.slot4-rightcol-returns-prefix',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152004.9 declared slot4 str.right_by_column must return the suffix from begin, not the prefix',
    target: "return chars.slice(begin).join('');",
    replacement: "return chars.slice(0, begin).join('');",
  },
  {
    id: 'w2l4s6.slot5-elem-mid-start-zero',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.-1.*.3 declared slot5 strlist element str.mid must clamp a positive start to itself, not zero',
    target: 'const clampedStart = Math.max(0, rawStart);',
    replacement: 'const clampedStart = Math.min(0, rawStart);',
  },
  {
    id: 'w2l4s6.slot5-toint-subtracts-digits',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.12 declared slot5 str.toInt must accumulate digits positively before applying sign',
    target: '          acc = (Math.imul(acc, 10) + digit) | 0;',
    replacement: '          acc = (Math.imul(acc, 10) - digit) | 0;',
  },
  {
    id: 'w2l4s6.slot5-left-returns-suffix',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.2 declared slot5 str.left must return the prefix of clamped count characters, not the suffix',
    target:
      'return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement:
      'return receiver.slice(Math.max(0, Math.min(receiver.length, arg0)));',
  },

  // --- Wave 2 lane 4 slice 7: cur_call declared-local slot 5-8 string/element
  // semantics and string helpers ---------------------------------------------
  {
    id: 'w2l4s7.slot5-str-len-width',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.5 declared slot5 str.len must sum display-column widths (fullwidth 2), not count each UTF-16 code unit as 1',
    target:
      'for (let index = 0; index < receiver.length; index++) width += charWidth(receiver[index]!);',
    replacement: 'for (let index = 0; index < receiver.length; index++) width += 1;',
  },
  {
    id: 'w2l4s7.slot5-str-cnt-offset',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.6 declared slot5 str.cnt must return the UTF-16 code-unit count, not count plus three',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 3;',
  },
  {
    id: 'w2l4s7.slot5-str-left-col-boundary',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152005.7 declared slot5 str.left_by_column must include a unit landing exactly on the limit column, not break early',
    target:
      '          width += charWidth(receiver[index]!);\n          if (width > limit) break;\n          end = index + 1;',
    replacement:
      '          width += charWidth(receiver[index]!);\n          if (width >= limit) break;\n          end = index + 1;',
  },
  {
    id: 'w2l4s7.slot6-str-toint-drops-sign',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.12 declared slot6 str.toInt must apply the parsed sign, not return the unsigned accumulator',
    target: 'return Math.imul(acc, sign);',
    replacement: 'return acc;',
  },
  {
    id: 'w2l4s7.slot6-str-left-negative-clamp',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.2 declared slot6 str.left must clamp negative counts to 0, not pass them to slice',
    target: 'return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement: 'return receiver.slice(0, Math.min(receiver.length, arg0));',
  },
  {
    id: 'w2l4s7.slot6-str-mid-length-arg',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.3 declared slot6 str.mid must read its length from args[1], not args[0]',
    target: 'const len = Number(args[1] ?? 0) | 0;',
    replacement: 'const len = Number(args[0] ?? 0) | 0;',
  },
  {
    id: 'w2l4s7.slot6-str-len-code-units',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.5 declared slot6 str.len must return display-column width, not code-unit length',
    target:
      '        let width = 0;\n        for (let index = 0; index < receiver.length; index++) width += charWidth(receiver[index]!);\n        return width;',
    replacement: '        return receiver.length;',
  },
  {
    id: 'w2l4s7.slot6-str-cnt-minus-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.6 declared slot6 str.cnt must return the code-unit count, not count minus one',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length - 1;',
  },
  {
    id: 'w2l4s7.slot6-str-left-col-extra-unit',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152006.7 declared slot6 str.left_by_column must stop at the computed end, not include one extra code unit',
    target: 'return receiver.slice(0, end);',
    replacement: 'return receiver.slice(0, end + 1);',
  },
  {
    id: 'w2l4s7.slot7-element-cnt-offset',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152007.-1.*.6 cmd:83.2097152007.-1.0.6 declared slot7 strlist element str.cnt must return the element length, not length plus five',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 5;',
  },
  {
    id: 'w2l4s7.slot7-str-lower-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152007.1 declared slot7 str.lower must fold ASCII uppercase to lowercase, not return receiver unchanged',
    target: 'return foldAscii(receiver);',
    replacement: 'return receiver;',
  },
  {
    id: 'w2l4s7.slot7-str-right-col-start-short',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152007.9 declared slot7 str.right_by_column must scan from the final code unit, not start one unit short',
    target:
      "        const limit = arg0;\n        const chars = receiver.split('');\n        let width = 0;\n        let begin = chars.length;",
    replacement:
      "        const limit = arg0;\n        const chars = receiver.split('');\n        let width = 0;\n        let begin = chars.length - 1;",
  },
  {
    id: 'w2l4s7.slot8-str-lower-unicode',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.1 declared slot8 str.lower must fold only ASCII uppercase, not lowercase non-ASCII through toLowerCase',
    target: 'return foldAscii(receiver);',
    replacement: 'return receiver.toLowerCase();',
  },
  {
    id: 'w2l4s7.slot8-str-find-unfolded-receiver',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.10 declared slot8 str.find must fold the receiver as well as the needle case, not search the raw receiver',
    target:
      "return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
    replacement:
      "return receiver.indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
  },
  {
    id: 'w2l4s7.slot8-str-toint-base-100',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.12 declared slot8 str.toInt must accumulate decimal digits base 10, not base 100',
    target:
      '          if (digit < 0 || digit > 9) break;\n          acc = (Math.imul(acc, 10) + digit) | 0;\n          i++;',
    replacement:
      '          if (digit < 0 || digit > 9) break;\n          acc = (Math.imul(acc, 100) + digit) | 0;\n          i++;',
  },

  // --- Wave 2 lane 4 slice 8: cur_call slot 8-11 scalar/element ops,
  // global flag/strlist element properties and wait_wipe mode ----------------
  {
    id: 'w2l4s8.curcall-slot8-mid-start-zero',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.3 declared slot8 str.mid must preserve a positive start offset, not clamp it to zero',
    target: 'const clampedStart = Math.max(0, rawStart);',
    replacement: 'const clampedStart = Math.min(0, rawStart);',
  },
  {
    id: 'w2l4s8.curcall-slot8-right-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.4 declared slot8 str.right must take the final arg0 code units, not start one unit later',
    target:
      'const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));',
    replacement:
      'const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0 + 1) | 0));',
  },
  {
    id: 'w2l4s8.curcall-slot8-cnt-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152008.6 declared slot8 str.cnt must return the UTF-16 code-unit count, not count plus one',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 1;',
  },
  {
    id: 'w2l4s8.curcall-slot9-lower-unicode',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152009.1 declared slot9 str.lower must fold ASCII uppercase only, not lowercase non-ASCII characters',
    target: '        return foldAscii(receiver);',
    replacement: '        return receiver.toLowerCase();',
  },
  {
    id: 'w2l4s8.curcall-slot9-toint-sign-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152009.12 declared slot9 str.toInt must apply the leading minus sign, not drop the sign',
    target: 'return Math.imul(acc, sign);',
    replacement: 'return acc;',
  },
  {
    id: 'w2l4s8.curcall-slot9-cnt-off-by-two',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152009.6 declared slot9 str.cnt must return the UTF-16 code-unit count, not count plus two',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 2;',
  },
  {
    id: 'w2l4s8.curcall-slot10-left-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152010.2 declared slot10 str.left must take the first arg0 code units, not arg0 plus one',
    target:
      '        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement:
      '        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0 + 1)));',
  },
  {
    id: 'w2l4s8.curcall-slot11-lower-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'cmd:83.2097152011.1 declared slot11 str.lower must fold ASCII uppercase to lowercase, not return the receiver unchanged',
    target: '        return foldAscii(receiver);',
    replacement: '        return receiver;',
  },
  {
    id: 'w2l4s8.prop25-element-bound-inclusive',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:25.-1.* root 25 A flag bank element at index FLAG.CNT must be out of bounds, not accepted for writes and reads',
    target: '      if (size !== undefined && (idx < 0 || idx >= size)) {',
    replacement: '      if (size !== undefined && (idx < 0 || idx > size)) {',
  },
  {
    id: 'w2l4s8.prop30-list-size-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:30.-1.* root 30 F flag bank elements must remain bounded by FLAG.CNT through the list-size root range',
    target:
      '    if (receiver.length === 1) {\n      const r = receiver[0]!;\n      if (r >= 25 && r <= 30) return this.flagCount;\n      if (r === 31 || r === 32) return this.globalFlagCount;\n      if (r === 34) return this.flagCount;',
    replacement:
      '    if (receiver.length === 1) {\n      const r = receiver[0]!;\n      if (r >= 25 && r <= 29) return this.flagCount;\n      if (r === 31 || r === 32) return this.globalFlagCount;\n      if (r === 34) return this.flagCount;',
  },
  {
    id: 'w2l4s8.prop34-list-size-zero',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:34.-1.* root 34 S strlist elements must be bounded by FLAG.CNT, not collapse to a zero-sized list',
    target: '      if (r === 34) return this.flagCount;',
    replacement: '      if (r === 34) return 0;',
  },
  {
    id: 'w2l4s8.prop83-l-list-size-zero',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:83.0.-1.* cur_call.L default element count must come from CALL_FLAG.CNT, not collapse to zero',
    target:
      '      if (receiver[1] === 0) return frame.callIntListSize ?? this.callFlagCount;',
    replacement:
      '      if (receiver[1] === 0) return frame.callIntListSize ?? 0;',
  },
  {
    id: 'w2l4s8.prop83-k-list-size-zero',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:83.1.-1.* cur_call.K default element count must come from CALL_FLAG.CNT, not collapse to zero',
    target:
      '      if (receiver[1] === 1) return frame.callStrListSize ?? this.callFlagCount;',
    replacement:
      '      if (receiver[1] === 1) return frame.callStrListSize ?? 0;',
  },
  {
    id: 'w2l4s8.prop83-slot6-strlist-declkey-shift',
    file: 'src/engines/siglus/vm.ts',
    area: AREA,
    description:
      'prop:83.2097152006.-1.* declared slot6 strlist element bounds must resolve declaration index 6, not the previous slot',
    target:
      'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];',
    replacement:
      'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!) - 1];',
  },
  {
    id: 'w2l4s8.wait-wipe-mode0-skip-inverted',
    file: 'src/engines/siglus/wipe-pipeline.ts',
    area: AREA,
    description:
      'cmd:103 wait_wipe key_wait_mode 0 must force the pending wipe skip flag off even when SKIP_WIPE_ANIME_ONOFF is enabled',
    target: '  if (state.wipeKeyWaitMode === 0) return false;',
    replacement: '  if (state.wipeKeyWaitMode === 0) return true;',
  },
];
