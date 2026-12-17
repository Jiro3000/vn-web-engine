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
      '      case 8:\n        state.display.selectMessageWindow(n(0));\n        state.messageObjectsDirty = true;\n        await state.renderMessageObjects();\n        break;',
    replacement:
      '      case 8:\n        state.display.selectMessageWindow(n(0));\n        state.messageObjectsDirty = false;\n        await state.renderMessageObjects();\n        break;',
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
];
