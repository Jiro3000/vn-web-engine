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
];
