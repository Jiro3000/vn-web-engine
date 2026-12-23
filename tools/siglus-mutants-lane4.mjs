/**
 * Lane 4 (VM + Router + Groups/Input/Actions: vm.ts + command-router.ts + button-groups.ts + cursor-shortcuts.ts + input-state.ts + frame-actions.ts) semantic mutation catalog.
 * Populated by parallel worker 4 and spread into MUTATION_CATALOG in tools/siglus-mutate.mjs.
 */
export const LANE4_MUTANTS = [
  // --- vm.ts: cur_call local declarations / properties ----------------------
  {
    id: 'l4s2.cur-call-string-mid-single-arg',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'string.mid single-arg form must slice from the clamped start; returning the whole receiver breaks cmd:83.2097152000.3',
    target: '        if (args.length <= 1) return receiver.slice(clampedStart);',
    replacement: '        if (args.length <= 1) return receiver;',
  },
  {
    id: 'l4s2.cur-call-element-bound-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'List element bound leaf rejects idx >= size; admitting idx == size leaks OOB writes for prop:83.2097152003.-1.*',
    target: '      if (size !== undefined && (idx < 0 || idx >= size)) {',
    replacement: '      if (size !== undefined && (idx < 0 || idx > size)) {',
  },
  {
    id: 'l4s2.cur-call-strlist-oob-zero',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'OOB strlist (form 21) element getters return the empty string, not int 0, for prop:83.2097152005.-1.*',
    target:
      "        const form =\n          this.propertyForm(frame, path) ??\n          (root === 34 || root === 35 || root === 106 || root === 107 ? 20 : 0);\n        return form === 20 || form === 21 ? '' : 0;",
    replacement:
      "        const form =\n          this.propertyForm(frame, path) ??\n          (root === 34 || root === 35 || root === 106 || root === 107 ? 20 : 0);\n        return form === 20 ? '' : 0;",
  },
  {
    id: 'l4s2.cur-call-declared-list-size-receiver',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared local intlist/strlist receiver sizing must recognize localRoot 83 so prop:83.2097152007.-1.* enforces the declared size',
    target: '    if (receiver.length === 2 && receiver[0] === localRoot) {',
    replacement: '    if (receiver.length === 2 && receiver[0] === -1) {',
  },
  {
    id: 'l4s2.cur-call-element-size-slice',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Element bound resolution must strip the -1 index segment (path.slice(0,-2)) so prop:83.2097152008.-1.* sees its declared size',
    target: '      const size = this.listSize(frame, path.slice(0, -2));',
    replacement: '      const size = this.listSize(frame, path.slice(0, -1));',
  },
  {
    id: 'l4s2.cur-call-scalar-store-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Scalar local property writes must persist in frame locals, not only return the value, for prop:83.2097152017',
    target:
      '    if (value !== undefined) {\n      store.set(key, value);\n      return value;\n    }',
    replacement: '    if (value !== undefined) {\n      return value;\n    }',
  },
  {
    id: 'l4s2.cur-call-scalar-path-key-collision',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Two-segment scalar local property keys must include the member id; collapsing them to the root aliases prop:83.2097152018 with sibling slots',
    target:
      '    const pathKey =\n      path.length === 2\n        ? `${root}.${path[1]}`\n        : path.length === 3',
    replacement:
      '    const pathKey =\n      path.length === 2\n        ? `${root}`\n        : path.length === 3',
  },
  {
    id: 'l4s2.cur-call-stored-scalar-read',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Stored scalar local properties must read back the stored value; returning 0 breaks prop:83.2097152019',
    target: '    const stored = store.get(key);\n    if (stored !== undefined) return stored;',
    replacement: '    const stored = store.get(key);\n    if (stored !== undefined) return 0;',
  },
  {
    id: 'l4s2.cur-call-set-list-index-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Intlist set-list writes consecutive indices from start; shifting by +1 corrupts cmd:83.2097152003.1',
    target: '      const targetIdx = (base + index) | 0;',
    replacement: '      const targetIdx = (base + index + 1) | 0;',
  },

  // --- input-state.ts: confirm/cancel aggregation ---------------------------
  {
    id: 'l4s2.input-confirm-cancel-pad-swap',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane4-vm-router',
    description:
      'Confirm member 0 aggregates pad A (code 4) and cancel member 1 pad B (code 5); swapping them breaks cmd:86.0.5',
    target: 'const padCode = member === 0 ? 4 : 5;',
    replacement: 'const padCode = member === 0 ? 5 : 4;',
  },
  {
    id: 'l4s2.input-confirm-cancel-key-swap',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane4-vm-router',
    description:
      'Confirm member 0 uses the confirm VK table and member 1 the cancel VK table; swapping them breaks cmd:86.1.5',
    target: 'const rawKeys = member === 0 ? SIGLUS_CONFIRM_KEYS : SIGLUS_CANCEL_KEYS;',
    replacement: 'const rawKeys = member === 0 ? SIGLUS_CANCEL_KEYS : SIGLUS_CONFIRM_KEYS;',
  },

  // --- command-router.ts -----------------------------------------------------
  {
    id: 'l4s2.router-mask-set-clear-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Mask op 0 installs the named mask and op 1 clears it; inverting the name argument breaks cmd:135.-1.*.0',
    target: 'await state.display.setObjectMask(slot, path[3] === 0 ? s(0) : undefined);',
    replacement: 'await state.display.setObjectMask(slot, path[3] === 0 ? undefined : s(0));',
  },
  {
    id: 'l4s2.router-mask-clear-event-retention',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Mask clear (op 1) deletes the router x/y intEvents; inverted guard leaves stale events for cmd:135.-1.*.1',
    target:
      '    if (path[3] === 1) {\n      state.maskEvents.delete(`${slot}.x`);\n      state.maskEvents.delete(`${slot}.y`);\n    }',
    replacement:
      '    if (path[3] !== 1) {\n      state.maskEvents.delete(`${slot}.x`);\n      state.maskEvents.delete(`${slot}.y`);\n    }',
  },
  {
    id: 'l4s2.router-global-pp-drops-continue',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global pp (root 115) enters pageInput(true) like mwnd 0x36; dropping the continue flag breaks cmd:115',
    target:
      '      case 13:\n      case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)\n        await state.pageInput(true);\n        break;',
    replacement:
      '      case 13:\n      case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)\n        await state.pageInput();\n        break;',
  },
  {
    id: 'l4s2.router-excall-allocated-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'EXCALL allocation query (root 65 member 8) returns the live allocated flag; inverting it breaks cmd:65.8',
    target: 'if (path.length === 2 && member === 8) return Number(state.excallAllocated);',
    replacement: 'if (path.length === 2 && member === 8) return Number(!state.excallAllocated);',
  },
  {
    id: 'l4s2.router-counter-wait-skippable-flag',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Counter op 8 is the skippable wait_key twin while op 6 is the blocking wait; mislabeling it breaks cmd:40.-1.*.8',
    target:
      '      const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;\n      return state.delay(n(0) - Number(elapsed), operation === 8);',
    replacement:
      '      const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;\n      return state.delay(n(0) - Number(elapsed), operation === 6);',
  },
  {
    id: 'l4s2.router-capture-free-result',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'capture_free (root 81) resolves 0 without touching the save point; returning -1 breaks cmd:81',
    target: '      case 81: // capture_free\n        return 0;',
    replacement: '      case 81: // capture_free\n        return -1;',
  },
  {
    id: 'l4s2.router-capture-system-call-branch-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'capture (root 80) refreshes only the thumbnail outside a system call and rebuilds the save point inside one; inverting the branch breaks cmd:80',
    target: 'if (state.savePoint && !state.systemCallActive) {',
    replacement: 'if (state.savePoint && state.systemCallActive) {',
  },
  {
    id: 'l4s2.router-counter-id-bound-off-by-one',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Scene counter ids must reject id >= COUNTER.CNT before starting real/frame counters; admitting id == limit breaks cmd:40.-1.*.9',
    target:
      '    const id = path[2]! | 0;\n    const operation = path[3]!;\n    const limit = typeof state.counterCount === \'function\' ? state.counterCount() : 16;\n    if (id < 0 || id >= limit) return 0;',
    replacement:
      '    const id = path[2]! | 0;\n    const operation = path[3]!;\n    const limit = typeof state.counterCount === \'function\' ? state.counterCount() : 16;\n    if (id < 0 || id > limit) return 0;',
  },
  {
    id: 'l4s2.router-joypad-state-args-swapped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Joypad indexed state (188.0.-1.code.op) passes the code then operation to the sampler; swapping them breaks cmd:188.0.-1.*.6',
    target: 'return state.joypad.state(path[3]!, path[4]!);',
    replacement: 'return state.joypad.state(path[4]!, path[3]!);',
  },
  {
    id: 'l4s2.router-frame-root-misroute',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Only disp (root 6) samples input; frame (root 96) never calls nextInput/sampleInputNow, so misrouting the root breaks cmd:96',
    target: 'if (root === 6 && !state.inputSampled) {',
    replacement: 'if (root === 96 && !state.inputSampled) {',
  },

  // --- cursor-shortcuts.ts: pointer idle tracker -----------------------------
  {
    id: 'l4s2.cursor-pointer-x-only-move-ignored',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane4-vm-router',
    description:
      'Pointer movement on either axis must reset the cursor idle timestamp; requiring both axes to change hides early after an x-only move for cmd:46.2',
    target: 'if (!last || last[0] !== px || last[1] !== py) {',
    replacement: 'if (!last || (last[0] !== px && last[1] !== py)) {',
  },

  // --- button-groups.ts: EXCALL stage groups ---------------------------------
  {
    id: 'l4s2.btngroup-start-cancel-absent-se-zero',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'lane4-vm-router',
    description:
      'start_cancel with no SE argument stores no cancel SE (sentinel -1), not sound 0, for cmd:65.-1.*.1.6.-1.*.10',
    target: 'const cancelSe = args.length >= 1 ? Number(args[0]) | 0 : -1;',
    replacement: 'const cancelSe = args.length >= 1 ? Number(args[0]) | 0 : 0;',
  },
  {
    id: 'l4s2.btngroup-init-retains-results-props',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'lane4-vm-router',
    description:
      'Group init (command 4) clears retained results/actions/sticky fields and order/layer/cancel-priority props; treating it as end retains them for cmd:65.-1.*.1.6.-1.*.4',
    target:
      '      if (command === 4) {\n        state.lastGroupResults?.delete(group);',
    replacement:
      '      if (command === 5) {\n        state.lastGroupResults?.delete(group);',
  },

  // --- Slice 1: vm-router high-priority interaction + mutation coverage ------
  {
    id: 'l4s1.router-message84-returns-success',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global message-block boundary 84 must fall through to the success return 0; returning 1 breaks cmd:84',
    target:
      '      case 84:\n        break; // Message-block boundaries delimit CD_NAME / CD_TEXT.',
    replacement:
      '      case 84:\n        return 1; // Message-block boundaries delimit CD_NAME / CD_TEXT.',
  },
  {
    id: 'l4s1.router-global13-misroute',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 13 and 115 share the continuing pageInput(true) branch; dropping case 13 breaks cmd:13',
    target:
      '      case 13:\n      case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)',
    replacement:
      '      case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)',
  },
  {
    id: 'l4s1.vm-bank27-init-no-clear',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Global intlist 27 init ([27,10]) must delete the bank 27 keys; skipping the clear breaks prop:27.-1.*',
    target: '              if (path[1] === 10 && path[0]! <= 30) {',
    replacement: '              if (path[1] === 10 && path[0]! < 25) {',
  },
  {
    id: 'l4s1.router-scene131-return',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 131 returns the current command scene string; returning empty breaks cmd:131',
    target: '      case 131:\n        return command.scene;',
    replacement: "      case 131:\n        return '';",
  },
  {
    id: 'l4s1.router-line158-offset',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 158 returns the command line number; returning line+1 breaks cmd:158',
    target:
      '      case 158: // global.get_line_no (0x54cd14)\n        return command.line;',
    replacement:
      '      case 158: // global.get_line_no (0x54cd14)\n        return command.line + 1;',
  },
  {
    id: 'l4s1.router-ruby61-skip-begin',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 61 ruby annotation must begin a message for nonempty ruby; inverting the guard breaks cmd:61',
    target:
      '        const ruby = s(0);\n        if (ruby) state.beginMessage();\n        state.queueMessageAction(() => state.display.annotate(ruby));',
    replacement:
      '        const ruby = s(0);\n        if (!ruby) state.beginMessage();\n        state.queueMessageAction(() => state.display.annotate(ruby));',
  },
  {
    id: 'l4s1.cursor-pointer-y-ignored',
    file: 'src/engines/siglus/cursor-shortcuts.ts',
    area: 'lane4-vm-router',
    description:
      'Cursor idle tracking must reset on any pointer position, including y-only movement reported by 46.1; ignoring y breaks cmd:46.1',
    target: '  if (px !== undefined && py !== undefined) {',
    replacement: '  if (px !== undefined && py === 0) {',
  },
  {
    id: 'l4s1.framaction-realtime-inverted',
    file: 'src/engines/siglus/frame-actions.ts',
    area: 'lane4-vm-router',
    description:
      'frame_action start at 53.-1.*.1 stores the real-time bit from its path suffix; inverting it breaks cmd:53.-1.*.1',
    target: '    endTime,\n    realTime,\n    started: now,',
    replacement: '    endTime,\n    realTime: !realTime,\n    started: now,',
  },
  {
    id: 'l4s1.router-savetitle74-dropped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 74 stores the save title read back by global 75; dropping the store breaks cmd:74',
    target: '      case 74:\n        state.saveTitle = s(0);\n        break;',
    replacement: '      case 74:\n        break;',
  },
  {
    id: 'l4s1.vm-bank26-setlist-receiver',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Intlist set ([26,1]) writes into the bank receiver [26], not the truncated path [26,1]; keeping member 1 breaks prop:26.-1.*',
    target: 'this.setList(frame, path.slice(0, 1), args);',
    replacement: 'this.setList(frame, path, args);',
  },
  {
    id: 'l4s1.router-pen151-reset-set-swap',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 151 resets the pen offset with no args and sets it with two args; swapping the branches breaks cmd:151',
    target:
      '        if (args.length === 0) state.display.resetMwndPenOffset?.();\n        else if (args.length === 2) state.display.setMwndPenOffset?.(n(0) | 0, n(1) | 0);',
    replacement:
      '        if (args.length === 2) state.display.resetMwndPenOffset?.();\n        else if (args.length === 0) state.display.setMwndPenOffset?.(n(0) | 0, n(1) | 0);',
  },
  {
    id: 'l4s1.router-image114-coord-source',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 114 backlog image entry reads imageX from argument 1 when present; using argument 0 breaks cmd:114',
    target:
      "        const imageX = args.length >= 2 ? n(1) | 0 : 0;\n        state.appendHistory({name: '', text: [{text: '', image: s(0), imageX}], voices: []});",
    replacement:
      "        const imageX = args.length >= 2 ? n(0) | 0 : 0;\n        state.appendHistory({name: '', text: [{text: '', image: s(0), imageX}], voices: []});",
  },
  {
    id: 'l4s1.router-selection162-empty',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 162 returns the last selection message; returning empty breaks cmd:162',
    target: '      case 162:\n        return state.lastSelectionMessage;',
    replacement: "      case 162:\n        return '';",
  },
  {
    id: 'l4s1.router-face72-clear-face-skipped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 72 clears the active message face and invokes display.clearFace; skipping clearFace breaks cmd:72',
    target:
      '      case 72:\n        state.messageFaces.delete(state.display.messageWindow);\n        state.display.clearFace();\n        break;',
    replacement:
      '      case 72:\n        state.messageFaces.delete(state.display.messageWindow);\n        break;',
  },
  {
    id: 'l4s1.router-return3-drop-menu-fallback',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'VM global 3 with no arguments returns to the configured menu scene/entry; dropping the fallback breaks cmd:3',
    target:
      '            if (id === 3) {\n              if (args.length) this.returnToMenu(String(args[0]), Number(args[1] ?? 0));\n              this.returnToMenu();\n            }',
    replacement:
      '            if (id === 3) {\n              if (args.length) this.returnToMenu(String(args[0]), Number(args[1] ?? 0));\n            }',
  },
  {
    id: 'l4s1.router-jump4-default-entry',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'VM global 4 jump with a scene-only argument defaults to target entry 0; defaulting to entry 1 breaks cmd:4',
    target:
      '            if (id === 4) {\n              frame = this.entry(String(args[0]), Number(args[1] ?? 0), args.slice(2));\n              this.sceneJumps.set(initial, frame);\n              break;\n            }',
    replacement:
      '            if (id === 4) {\n              frame = this.entry(String(args[0]), Number(args[1] ?? 1), args.slice(2));\n              this.sceneJumps.set(initial, frame);\n              break;\n            }',
  },
  {
    id: 'l4s1.router-window8-dirty-flag',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 8 select_message_window marks message objects dirty before rendering; clearing the flag breaks cmd:8',
    target:
      '        if (waku) state.display.setMessageWakus(window, ...waku);\n        state.messageObjectsDirty = true;\n        await state.renderMessageObjects();\n        break;',
    replacement:
      '        if (waku) state.display.setMessageWakus(window, ...waku);\n        state.messageObjectsDirty = false;\n        await state.renderMessageObjects();\n        break;',
  },
  {
    id: 'l4s1.router-nextmsg93-returns-error',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 93 next_msg message-block boundary is a no-op returning 0; returning 1 breaks cmd:93',
    target:
      '      case 93: // global.next_msg (0x5da150: multi-message sub-block advance)\n        break;',
    replacement:
      '      case 93: // global.next_msg (0x5da150: multi-message sub-block advance)\n        return 1;',
  },
  {
    id: 'l4s1.router-asyncmsg95-cleared',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 95 sets the async-message reveal byte msgAsyncMode377; clearing it breaks cmd:95',
    target: 'state.msgAsyncMode377 = true;',
    replacement: 'state.msgAsyncMode377 = false;',
  },
  {
    id: 'l4s1.router-selpoint1-drop-remember',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 1 selpoint captures a savepoint into selection history when SAVE is enabled; dropping rememberSelection breaks cmd:1',
    target:
      "if (state.syscomMenuFlags('SAVE')[1]) state.rememberSelection(state.captureSave());",
    replacement: "if (state.syscomMenuFlags('SAVE')[1]) state.captureSave();",
  },
  {
    id: 'l4s1.input86-clear-leaves-sampled',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane4-vm-router',
    description:
      'keylist.clear (cmd:86.2) must clear sampled keyboard edges as well as pending ones; leaving sampledPressed breaks cmd:86.2',
    target:
      'export function clearSiglusKeyBank(bank: SiglusKeyBankState, reset = false): void {\n  bank.vkPressed.clear();\n  bank.vkReleased.clear();\n  bank.vkSampledPressed.clear();',
    replacement:
      'export function clearSiglusKeyBank(bank: SiglusKeyBankState, reset = false): void {\n  bank.vkPressed.clear();\n  bank.vkReleased.clear();',
  },
  {
    id: 'l4s1.input86-next-drops-key-press',
    file: 'src/engines/siglus/input-state.ts',
    area: 'lane4-vm-router',
    description:
      'keylist.next promotes pending vkPressed into vkSampledPressed; dropping the promotion breaks cmd:86.3',
    target:
      '  bank.vkSampledPressed.clear();\n  for (const vk of bank.vkPressed) bank.vkSampledPressed.add(vk);\n  bank.vkPressed.clear();',
    replacement:
      '  bank.vkSampledPressed.clear();\n  bank.vkPressed.clear();',
  },
  {
    id: 'l4s1.vm-curcall-list-decl-index',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared cur_call intlist element bounds resolve size by their declaration slot; off-by-one breaks prop:83.2097152004.-1.*',
    target: 'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];',
    replacement:
      'const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!) + 1];',
  },
  {
    id: 'l4s1.vm-curcall-scalar16-form-index',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared cur_call scalar property form lookup uses the declaration slot; off-by-one breaks prop:83.2097152016',
    target: 'return [...frame.declarations.values()][elementIndex(member)];',
    replacement: 'return [...frame.declarations.values()][elementIndex(member) + 1];',
  },

  // --- Slice 3: vm-router high-priority interaction + mutation coverage ------
  {
    id: 'l4s3.curcall-slot0-cnt-len',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared slot 0 string cnt (member 6) returns the UTF-16 code-unit length; adding one breaks cmd:83.2097152000.6',
    target:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length;',
    replacement:
      '      case 6:\n        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.\n        return receiver.length + 1;',
  },
  {
    id: 'l4s3.curcall-slot2-mid-clamp',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared slot 2 string mid (member 3) clamps a negative raw start to zero; retaining the negative start breaks cmd:83.2097152002.3',
    target: '        const clampedStart = Math.max(0, rawStart);',
    replacement: '        const clampedStart = rawStart;',
  },
  {
    id: 'l4s3.curcall-slot3-left-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared slot 3 string left (member 2) clamps the count to receiver.length; admitting one extra unit breaks cmd:83.2097152003.2',
    target:
      '        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement:
      '        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0 + 1)));',
  },
  {
    id: 'l4s3.curcall-slot4-setlist-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared intlist slot 4 set-list (member 1) takes its start index from args[0]; dropping the start argument drops all writes past the declared size for cmd:83.2097152004.1',
    target:
      '              if (member === 1 && form !== 21) {\n                this.setList(frame, receiverPath, args, form);',
    replacement:
      '              if (member === 1 && form !== 21) {\n                this.setList(frame, receiverPath, args.slice(1), form);',
  },
  {
    id: 'l4s3.curcall-slot5-lower-fold',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared slot 5 string lower (member 1) folds ASCII letters to lowercase; returning the receiver unchanged breaks cmd:83.2097152005.1',
    target:
      "      case 1:\n        // Native 1.1.141.3 0x6bbaf0: folds ASCII 'A'..'Z' only (not fullwidth/Unicode).\n        return foldAscii(receiver);",
    replacement:
      "      case 1:\n        // Native 1.1.141.3 0x6bbaf0: folds ASCII 'A'..'Z' only (not fullwidth/Unicode).\n        return receiver;",
  },
  {
    id: 'l4s3.curcall-slot20-form-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 20 property uses the declaration form at its own slot index; shifting the form lookup breaks prop:83.2097152020 defaults',
    target:
      '    if (root === localRoot) {\n      if (elementOwner(member) === callProperty)\n        return [...frame.declarations.values()][elementIndex(member)];',
    replacement:
      '    if (root === localRoot) {\n      if (elementOwner(member) === callProperty)\n        return [...frame.declarations.values()][elementIndex(member) + 1];',
  },
  {
    id: 'l4s3.curcall-slot24-store-off-by-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 24 stores its exact int value in frame locals; incrementing numeric stores breaks prop:83.2097152024',
    target: '      store.set(key, value);',
    replacement: "      store.set(key, typeof value === 'number' ? value + 1 : value);",
  },
  {
    id: 'l4s3.curcall-slot25-default-form-swap',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 25 defaults to 0 for form 10; swapping string/int defaults breaks prop:83.2097152025',
    target:
      "    const stringRoot = root === 34 || root === 35 || root === 106 || root === 107;\n    const form = this.propertyForm(frame, path) ?? (stringRoot ? 20 : 0);\n    return form === 20 || form === 21 ? '' : 0;",
    replacement:
      "    const stringRoot = root === 34 || root === 35 || root === 106 || root === 107;\n    const form = this.propertyForm(frame, path) ?? (stringRoot ? 20 : 0);\n    return form === 20 || form === 21 ? 0 : '';",
  },
  {
    id: 'l4s3.curcall-slot26-store-type-key',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared string local slot 26 stores under its path key independent of the stored value type; appending typeof value breaks prop:83.2097152026 readback',
    target:
      '    const key = sceneProperty ? `${frame.scene.name}:${pathKey}` : pathKey;\n    if (value !== undefined) {',
    replacement:
      '    const key = sceneProperty\n      ? `${frame.scene.name}:${pathKey}`\n      : `${pathKey}:${typeof value}`;\n    if (value !== undefined) {',
  },
  {
    id: 'l4s3.curcall-slot27-locals-globals-swap',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 27 stores into frame locals so the checkpoint captures it; routing locals to globals breaks prop:83.2097152027',
    target: '    const store = root === localRoot ? frame.locals : this.globals;',
    replacement: '    const store = root === localRoot ? this.globals : frame.locals;',
  },
  {
    id: 'l4s3.curcall-slot28-form-truncated-path',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 28 default form lookup uses the full local member path; truncating the path breaks prop:83.2097152028 and sibling form-20 defaults',
    target: '    const form = this.propertyForm(frame, path) ?? (stringRoot ? 20 : 0);',
    replacement:
      '    const form = this.propertyForm(frame, path.slice(0, -1)) ?? (stringRoot ? 20 : 0);',
  },
  {
    id: 'l4s3.curcall-slot29-string-store-dropped',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared string local slot 29 must persist string writes in frame locals; skipping string stores breaks prop:83.2097152029',
    target:
      '    if (value !== undefined) {\n      store.set(key, value);\n      return value;\n    }',
    replacement:
      "    if (value !== undefined) {\n      if (typeof value === 'string') return value;\n      store.set(key, value);\n      return value;\n    }",
  },
  {
    id: 'l4s3.curcall-slot30-pathkey-member-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 30 path key includes its exact member id; shifting the member id aliases slot 31 and breaks prop:83.2097152030',
    target:
      "    const pathKey =\n      path.length === 2\n        ? `${root}.${path[1]}`\n        : path.length === 3\n          ? `${root}.${path[1]}.${path[2]}`\n          : path.join('.');",
    replacement:
      "    const pathKey =\n      path.length === 2\n        ? `${root}.${(path[1]! + 1) | 0}`\n        : path.length === 3\n          ? `${root}.${path[1]}.${path[2]}`\n          : path.join('.');",
  },
  {
    id: 'l4s3.curcall-slot31-stored-int-plus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call declared scalar local slot 31 reads back its stored int value; adding one on read breaks prop:83.2097152031',
    target:
      '    const stored = store.get(key);\n    if (stored !== undefined) return stored;\n    const stringRoot = root === 34 || root === 35 || root === 106 || root === 107;',
    replacement:
      '    const stored = store.get(key);\n    if (stored !== undefined)\n      return typeof stored === \'number\' ? (stored | 0) + 1 : stored;\n    const stringRoot = root === 34 || root === 35 || root === 106 || root === 107;',
  },
  {
    id: 'l4s3.btngroup-excall-init-keeps-active',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'lane4-vm-router',
    description:
      'EXCALL raw front route 65.0.-1.*.6.-1.*.4 group init (command 4) must clear the active group flag; keeping it active breaks cmd:65.0.-1.*.6.-1.*.4',
    target:
      '    case 4: // init (0x5668e0 -> 0x5d1860: also resets order/layer/cancel_priority +0x124..+0x12c)\n    case 5: // end (0x566a7e: only clears active flag and decision)\n      state.activeGroups.delete(group);',
    replacement:
      '    case 4: // init (0x5668e0 -> 0x5d1860: also resets order/layer/cancel_priority +0x124..+0x12c)\n    case 5: // end (0x566a7e: only clears active flag and decision)\n      if (command === 5) state.activeGroups.delete(group);',
  },
  {
    id: 'l4s3.btngroup-excall-init-order-prop',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'lane4-vm-router',
    description:
      'EXCALL group init must delete the order property member 8; dropping member 8 from initGroupProperties leaves prop:65.-1.*.1.6.-1.*.8 stale',
    target:
      '  for (const member of [8, 13, 14]) state.groupProps?.delete(`${prefix}.${member}`);',
    replacement:
      '  for (const member of [13, 14]) state.groupProps?.delete(`${prefix}.${member}`);',
  },
  {
    id: 'l4s3.router-excall-counter-route-reset',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'EXCALL system counter (root 65 member 6) routes operation 2 reset through the counter dispatcher; hardcoding get breaks cmd:65.6.-1.*.2',
    target:
      '      return state.counter(state.systemCounters, id, operation, args);',
    replacement: '      return state.counter(state.systemCounters, id, 1, args);',
  },
  {
    id: 'l4s3.router-excall-systemcall-query-invert',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'EXCALL system-call query 65.12 returns the live system-call flag; inverting it breaks cmd:65.12',
    target:
      '    if (path.length === 2 && member === 12) {\n      // 1.1.102.1 (0x522300): the system-call flag differs from EXCALL allocation.\n      return Number(state.systemCallActive);\n    }',
    replacement:
      '    if (path.length === 2 && member === 12) {\n      // 1.1.102.1 (0x522300): the system-call flag differs from EXCALL allocation.\n      return Number(!state.systemCallActive);\n    }',
  },
  {
    id: 'l4s3.router-se-stop-clamp',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'SE stop 45.7 defaults the fade to 100ms and clamps an explicit fade to >=0; dropping the clamp breaks cmd:45.7',
    target:
      "      state.audio.stop('se', sePositional >= 1 ? Math.max(0, n(0)) : 100);",
    replacement: "      state.audio.stop('se', sePositional >= 1 ? n(0) : 100);",
  },
  {
    id: 'l4s3.router-history-clear-noop',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 118 clears backlog entries, historyNext and the current point via clearHistory; making it a no-op breaks cmd:118',
    target: '      case 118:\n        state.clearHistory();\n        break;',
    replacement: '      case 118:\n        break;',
  },
  {
    id: 'l4s3.router-counter-scene-route-get',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Scene counter operations (root 40) route the requested operation to the counter dispatcher; hardcoding get breaks cmd:40.-1.*.3 start',
    target: '    return state.counter(state.sceneCounters, id, operation, args);',
    replacement: '    return state.counter(state.sceneCounters, id, 1, args);',
  },
  {
    id: 'l4s3.router-savepoint-presence-invert',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 112 returns 1 iff a save point exists; inverting the presence check breaks cmd:112',
    target:
      '      case 112:\n        return Number(Boolean(state.savePoint));',
    replacement:
      '      case 112:\n        return Number(!state.savePoint);',
  },
  {
    id: 'l4s3.router-message-slide-option-guard',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 120 forces slide time 0 when message animations are disabled or CONFIG.NO_MWND_ANIME is on; weakening OR to AND breaks cmd:120',
    target:
      "          state.scriptMessageAnimationsDisabled || state.systemOption('NO_MWND_ANIME_ONOFF')",
    replacement:
      "          state.scriptMessageAnimationsDisabled && state.systemOption('NO_MWND_ANIME_ONOFF')",
  },
  {
    id: 'l4s3.router-capture164-overlay-dropped',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 164 mode-5 capture passes the configured TWITTER.OVERLAP_IMAGE overlay to capturePng; dropping the overlay breaks cmd:164',
    target:
      "          overlay: state.game.config.get('TWITTER.OVERLAP_IMAGE')?.split('\"')[1],",
    replacement: '          overlay: undefined,',
  },

  // --- Slice 4: vm-router high-priority interaction + mutation coverage ------
  {
    id: 'l4s4.router-165-capture-keeps-share',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 165 frees the separate mode-5 share capture by clearing shareCapture to undefined; storing an empty buffer breaks cmd:165',
    target:
      '      case 165: // 1.1.102.1 (0x635b30) frees the separate mode-5 capture.\n        state.shareCapture = undefined;\n        break;',
    replacement:
      '      case 165: // 1.1.102.1 (0x635b30) frees the separate mode-5 capture.\n        state.shareCapture = new Uint8Array(0);\n        break;',
  },
  {
    id: 'l4s4.router-22-frame-index-zero',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 22 selects the message frame index from argument 0; hardcoding frame 0 breaks cmd:22',
    target:
      '      case 22:\n        state.display.setMessageFrame(n(0));\n        break;',
    replacement:
      '      case 22:\n        state.display.setMessageFrame(0);\n        break;',
  },
  {
    id: 'l4s4.router-111-staged-save-retained',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Global 111 clear_selpoint clears selectionSaves and stagedSelectionSave; leaving the staged save breaks cmd:111',
    target:
      '      case 111: // global.clear_selpoint (0x54cdcf)\n        state.selectionSaves.length = 0;\n        state.stagedSelectionSave = undefined;\n        break;',
    replacement:
      '      case 111: // global.clear_selpoint (0x54cdcf)\n        state.selectionSaves.length = 0;\n        break;',
  },
  {
    id: 'l4s4.router-188-joypad-member0-route',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Joypad member-0 state query 188.0.-1.code.op must accept the -1 index segment; rejecting it breaks cmd:188.0.-1.*.1',
    target:
      '  if (root === 188 && member === 0 && path.length === 5 && path[2] === -1)\n    return state.joypad.state(path[3]!, path[4]!);',
    replacement:
      '  if (root === 188 && member === 0 && path.length === 5 && path[2] === 0)\n    return state.joypad.state(path[3]!, path[4]!);',
  },
  {
    id: 'l4s4.router-24-key-is-down-inverted',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Keylist indexed state (24.-1.key.op) reads operation 6 is_down directly from display.virtualKeyState; mapping op 6 to is_up breaks cmd:24.-1.*.6',
    target:
      '      // 1.1.141.3 0x552ff0 0x55302d–0x55304c rejects any key index above 0xFF; only the\n      // input receiver (root 86) resolves 0x400..0x405 through 0x645a20.\n      if (key < 0 || key >= 256) return 0;\n      return state.display.virtualKeyState(key, operation);',
    replacement:
      '      // 1.1.141.3 0x552ff0 0x55302d–0x55304c rejects any key index above 0xFF; only the\n      // input receiver (root 86) resolves 0x400..0x405 through 0x645a20.\n      if (key < 0 || key >= 256) return 0;\n      return state.display.virtualKeyState(key, operation === 6 ? 7 : operation);',
  },
  {
    id: 'l4s4.router-excall-group-init-as-end',
    file: 'src/engines/siglus/command-router.ts',
    area: 'lane4-vm-router',
    description:
      'Indirect EXCALL group command 65.-1.*.6.-1.*.4 init must dispatch command 4 (clearing results/sticky/props); routing init to end leaves stale state for cmd:65.-1.*.6.-1.*.4',
    target:
      '      if (path[5] === 0 || path[5] === 1)\n        return state.selectGroup(group, path[5] === 1, args, propKeyPrefix);\n      return state.groupCommand(group, path[5]!, args, propKeyPrefix);',
    replacement:
      '      if (path[5] === 0 || path[5] === 1)\n        return state.selectGroup(group, path[5] === 1, args, propKeyPrefix);\n      return state.groupCommand(group, path[5] === 4 ? 5 : path[5]!, args, propKeyPrefix);',
  },
  {
    id: 'l4s4.btngroup-hit-no-not-sticky',
    file: 'src/engines/siglus/button-groups.ts',
    area: 'lane4-vm-router',
    description:
      'Button-group get_hit_no (65.-1.*.1.6.-1.*.6) returns the sticky hit number recorded from live buttons; returning only the live read drops stickiness after hover ends',
    target:
      '    case 6: // get_hit_no (+0x1cc sticky field read at 0x566a94)\n      return {\n        value: stickySiglusGroupHitNo(state, group, readLiveButton(group, false)),\n        syncActive: false,\n      };',
    replacement:
      '    case 6: // get_hit_no (+0x1cc sticky field read at 0x566a94)\n      return {\n        value: readLiveButton(group, false),\n        syncActive: false,\n      };',
  },
  {
    id: 'l4s4.string-slot2-left-minus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String left member 2 clamps count to [0, length]; returning arg0-1 units breaks cmd:83.2097152002.2',
    target:
      '      case 2:\n        // Native 1.1.141.3 0x55e2b9..0x55e2cf: clamp int32 count to [0, len].\n        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));',
    replacement:
      '      case 2:\n        // Native 1.1.141.3 0x55e2b9..0x55e2cf: clamp int32 count to [0, len].\n        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0 - 1)));',
  },
  {
    id: 'l4s4.string-mid-end-plus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String mid member 3 clamps end to receiver length (rawStart+len); adding one unit breaks cmd:83.2097152003.3',
    target:
      '        const len = Number(args[1] ?? 0) | 0;\n        const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len) | 0));\n        return receiver.slice(clampedStart, end);',
    replacement:
      '        const len = Number(args[1] ?? 0) | 0;\n        const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len + 1) | 0));\n        return receiver.slice(clampedStart, end);',
  },
  {
    id: 'l4s4.string-case5-width-code-units',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String len member 5 returns display-column width (halfwidth 1/fullwidth 2); returning UTF-16 code-unit length breaks cmd:83.2097152000.5 cmd:83.2097152001.5',
    target:
      '      case 5: {\n        // 1.1.80.8 0x645ac3: str.len returns halfwidth(1)/fullwidth(2) display-column width.\n        // Native iterates UTF-16 code units (0x55e284 `add esi,2` loop), so a\n        // surrogate pair contributes 2+2 rather than one code point\'s width.\n        let width = 0;\n        for (let index = 0; index < receiver.length; index++) width += charWidth(receiver[index]!);\n        return width;\n      }',
    replacement:
      '      case 5: {\n        // 1.1.80.8 0x645ac3: str.len returns halfwidth(1)/fullwidth(2) display-column width.\n        // Native iterates UTF-16 code units (0x55e284 `add esi,2` loop), so a\n        // surrogate pair contributes 2+2 rather than one code point\'s width.\n        return receiver.length;\n      }',
  },
  {
    id: 'l4s4.string-charwidth-halfwidth-kana-two',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String display width counts halfwidth katakana (0xff61..0xff9f) as one column; treating them as fullwidth breaks cmd:83.2097152002.5 cmd:83.2097152003.5',
    target: '      return code <= 0x7f || (code >= 0xff61 && code <= 0xff9f) ? 1 : 2;',
    replacement: '      return code <= 0x7f ? 1 : 2;',
  },
  {
    id: 'l4s4.string-right-drops-first-char',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String right member 9 returns the trailing display-column slice; skipping the first scanned character breaks cmd:83.2097152002.9 cmd:83.2097152003.9 cmd:83.2097152005.9',
    target:
      "        let width = 0;\n        let begin = chars.length;\n        while (begin > 0) {\n          width += charWidth(chars[begin - 1]!);\n          if (width > limit) break;\n          begin--;\n        }\n        return chars.slice(begin).join('');",
    replacement:
      "        let width = 0;\n        let begin = chars.length;\n        while (begin > 0) {\n          width += charWidth(chars[begin - 1]!);\n          if (width > limit) break;\n          begin--;\n        }\n        return chars.slice(begin + 1).join('');",
  },
  {
    id: 'l4s4.string-find-case-sensitive',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String find member 10 folds ASCII case on the receiver as well as the needle; leaving the receiver unfolded breaks cmd:83.2097152003.10',
    target:
      "        return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
    replacement:
      "        return receiver.indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));",
  },
  {
    id: 'l4s4.string-parse-int-sign-ignored',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'String parse-int member 12 applies the leading minus sign; ignoring it breaks cmd:83.2097152002.12',
    target:
      '        if (receiver.charCodeAt(i) === 0x2b) i++;\n        else if (receiver.charCodeAt(i) === 0x2d) {\n          i++;\n          sign = -1;\n        }',
    replacement:
      '        if (receiver.charCodeAt(i) === 0x2b) i++;\n        else if (receiver.charCodeAt(i) === 0x2d) {\n          i++;\n          sign = 1;\n        }',
  },
  {
    id: 'l4s4.intlist-resize-keeps-boundary-element',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared intlist resize member 2 drops elements at and past the new size; retaining index == nextSize breaks cmd:83.2097152004.2 cmd:83.2097152007.2 cmd:83.2097152008.2',
    target:
      "                const store = receiverPath[0] === localRoot ? frame.locals : this.globals;\n                const prefix = (listKey ?? receiverPath.join('.')) + '.-1.';\n                for (const key of store.keys()) {\n                  if (!key.startsWith(prefix)) continue;\n                  const idx = Number(key.slice(prefix.length));\n                  if (idx >= nextSize) store.delete(key);\n                }",
    replacement:
      "                const store = receiverPath[0] === localRoot ? frame.locals : this.globals;\n                const prefix = (listKey ?? receiverPath.join('.')) + '.-1.';\n                for (const key of store.keys()) {\n                  if (!key.startsWith(prefix)) continue;\n                  const idx = Number(key.slice(prefix.length));\n                  if (idx > nextSize) store.delete(key);\n                }",
  },
  {
    id: 'l4s4.intlist-resize-size-plus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared intlist resize member 2 stores the requested new size; storing nextSize+1 breaks cmd:83.2097152008.2 cmd:83.2097152008.9',
    target:
      '                if (localDeclaration !== undefined)\n                  frame.localListSizes.set(localDeclaration, nextSize);',
    replacement:
      '                if (localDeclaration !== undefined)\n                  frame.localListSizes.set(localDeclaration, nextSize + 1);',
  },
  {
    id: 'l4s4.intlist-get-size-plus-one',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Declared intlist get_size member 9 returns the declared local size; adding one breaks cmd:83.2097152008.9',
    target:
      '            if (\n              declaredSize !== undefined &&\n              ((form === 11 && member === 9) || (form === 21 && member === 4))\n            ) {\n              // 1.1.102.1 local declaration 0x64a2f0 uses the usual list\n              // dispatchers. Intlist member 9 (0x531241) and strlist member 4 return its length.\n              pushResult(declaredSize);\n              break;\n            }',
    replacement:
      '            if (\n              declaredSize !== undefined &&\n              ((form === 11 && member === 9) || (form === 21 && member === 4))\n            ) {\n              // 1.1.102.1 local declaration 0x64a2f0 uses the usual list\n              // dispatchers. Intlist member 9 (0x531241) and strlist member 4 return its length.\n              pushResult(declaredSize + 1);\n              break;\n            }',
  },
  {
    id: 'l4s4.cur-call-L-setlist-shift',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'cur_call.L set-list member 1 (83.0.1) passes the start index and values to setList; dropping the start shifts every write and breaks cmd:83.0.1',
    target:
      '              if (member === 1 && form !== 21) {\n                this.setList(frame, receiverPath, args, form);\n                pushResult(0);\n                break;\n              }',
    replacement:
      '              if (member === 1 && form !== 21) {\n                this.setList(frame, receiverPath, args.slice(1), form);\n                pushResult(0);\n                break;\n              }',
  },
  {
    id: 'l4s4.flag-bank29-clear-skipped',
    file: 'src/engines/siglus/vm.ts',
    area: 'lane4-vm-router',
    description:
      'Story flag bank 29 clear ([29,10]) removes all root-29 globals while keeping siblings; excluding root 29 from clear breaks cmd:29.10',
    target:
      '              if (path[1] === 10 && path[0]! <= 30) {\n                for (const key of this.globals.keys()) {\n                  if (key.startsWith(path[0] + \'.\')) this.globals.delete(key);\n                }\n                pushResult(0);\n                break;\n              }',
    replacement:
      '              if (path[1] === 10 && path[0]! <= 28) {\n                for (const key of this.globals.keys()) {\n                  if (key.startsWith(path[0] + \'.\')) this.globals.delete(key);\n                }\n                pushResult(0);\n                break;\n              }',
  },
];
