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
];
