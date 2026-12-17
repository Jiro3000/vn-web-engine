/**
 * Lane 1 (Objects: object-commands.ts + object-properties.ts) semantic mutation catalog.
 * Populated by parallel worker 1 and spread into MUTATION_CATALOG in tools/siglus-mutate.mjs.
 */
export const LANE1_MUTANTS = [
  {
    id: 'l1s1.prop-54-offset-axis',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias child x-offset property 65.0.-1.*.2.-1.*.93.-1.*.54.-1.* writes the y vector instead of x',
    target: "    const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "    const axis = property === 54 ? 'y' : property === 63 ? 'y' : 'z';",
  },
  {
    id: 'l1s1.cmd-38-grandchild-pattern',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias grandchild create 65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.38 drops the frame pattern argument and always loads pattern 0',
    target: '    const pattern = n(4) | 0;',
    replacement: '    const pattern = 0;',
  },
  {
    id: 'l1s1.cmd-120-movie-readyonly',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage movie create 37.2.-1.*.120 defaults ready_only to true instead of starting playback',
    target: '    const readyOnly = readyIdx >= 0 ? Boolean(n(positional + readyIdx)) : false;',
    replacement: '    const readyOnly = true;',
  },
  {
    id: 'l1s1.cmd-35-excall-back-delete',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL-back child init 65.-1.*.2.2.-1.*.93.-1.*.35 keeps the freed child slot instead of deleting it',
    target:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
    replacement:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    void page;\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
  },
  {
    id: 'l1s1.cmd-4-childcount',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage child-vector resize 37.2.-1.*.93.4 reports childCount 0 instead of the requested length',
    target:
      "    const length = siglusResizeCount(Number(args[0] ?? 0), 0xb9c93, 'object children');\n    if (parent) parent.childCount = length;",
    replacement:
      "    const length = siglusResizeCount(Number(args[0] ?? 0), 0xb9c93, 'object children');\n    if (parent) parent.childCount = 0;",
  },
  {
    id: 'l1s1.prop-38-child-layer-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Front-stage child layer property 38.2.-1.*.93.-1.*.2 aliases order instead of layer',
    target: "      : property === 2\n        ? 'layer'\n        : property === 3",
    replacement: "      : property === 2\n        ? 'order'\n        : property === 3",
  },
  {
    id: 'l1s1.prop-37-child-layer-write',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description: 'Back-stage child layer property 37.2.-1.*.93.-1.*.2 drops the stored field write',
    target: '    if (object[field] !== next) {\n      object[field] = next;',
    replacement: '    if (false) {\n      object[field] = next;',
  },
  {
    id: 'l1s1.cmd-49-back-scale-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description: 'Back-stage child set_scale 37.2.-1.*.93.-1.*.49 swaps x and y scale axes',
    target: '  } else if (command === 49) {\n    object.scale = [n(0) | 0, n(1) | 0];',
    replacement: '  } else if (command === 49) {\n    object.scale = [n(1) | 0, n(0) | 0];',
  },
  {
    id: 'l1s1.cmd-126-resume-pause',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage movie resume command 38.2.-1.*.126 pauses the playback instead of calling play',
    target: '    if (command === 126) siglusResumeObjectMovie(object);',
    replacement: '    if (command === 126) siglusPauseObjectMovie(object);',
  },
  {
    id: 'l1s1.cmd-95-media-normal',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias child button state 95 (65.0.-1.*.2.-1.*.93.-1.*.95) stores select instead of normal',
    target: "    object.buttonState = 'normal';",
    replacement: "    object.buttonState = 'select';",
  },
  {
    id: 'l1s1.prop-excall-child-offset-drop',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child y-offset property 65.1.2.-1.*.93.-1.*.63.-1.* drops all offset writes',
    target:
      '      if ((offsets[index] ?? 0) !== next || hadEvent) {\n        offsets[index] = next;',
    replacement: '      if (false) {\n        offsets[index] = next;',
  },
  {
    id: 'l1s1.prop-excall-grandchild-offset-index0',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL grandchild y-offset property 65.1.2.-1.*.93.-1.*.93.-1.*.63.-1.* rejects index 0 writes',
    target: '    if (value !== undefined && offsets && index >= 0 && index < offsets.length) {',
    replacement:
      '    if (value !== undefined && offsets && index >= 1 && index < offsets.length) {',
  },
  {
    id: 'l1s1.cmd-72-opacity-transparency',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front opacity event 65.1.2.-1.*.72.0 stores the from transparency instead of the target transparency',
    target:
      '      object.opacity = opacityTuple;\n      object.opacityStarted = started;\n      object.opacityElapsed = undefined;\n      object.transparency = target;',
    replacement:
      '      object.opacity = opacityTuple;\n      object.opacityStarted = started;\n      object.opacityElapsed = undefined;\n      object.transparency = from;',
  },
  {
    id: 'l1s1.prop-55-order-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description: 'Front-stage order property 38.2.-1.*.55 stores an off-by-one order value',
    target:
      '  if (property === 55) {\n    if (value !== undefined && object.order !== (Number(value) | 0)) {\n      object.order = Number(value) | 0;',
    replacement:
      '  if (property === 55) {\n    if (value !== undefined && object.order !== (Number(value) | 0)) {\n      object.order = (Number(value) | 0) + 1;',
  },
  {
    id: 'l1s1.cmd-95-dispatch-drop',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias child button state 95 (49.-1.*.2.-1.*.93.-1.*.95) falls through as unhandled',
    target:
      '  else if (command === 95 || command === 96 || command === 97) {\n    siglusSetObjectButtonState(object, command);',
    replacement:
      '  else if (command === 96 || command === 97) {\n    siglusSetObjectButtonState(object, command);',
  },
  {
    id: 'l1s1.cmd-49-flat-scaled-mutation',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage flat set_scale 38.2.-1.*.49 ignores the z scale argument and stores 1000',
    target: '    if (args.length >= 3) object.scaleZ = n(2) | 0;\n  } else if (command === 50)',
    replacement: '    if (args.length >= 3) object.scaleZ = 1000;\n  } else if (command === 50)',
  },
  {
    id: 'l1s1.cmd-63-resize-off-by-one',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child y-offset resize 38.2.-1.*.93.-1.*.63.2 keeps one extra element and stale offset event',
    target: "    offsets.length = Math.max(0, n(0) | 0);\n    if (axis !== 'z') {",
    replacement: "    offsets.length = Math.max(0, n(0) | 0) + 1;\n    if (axis !== 'z') {",
  },
  {
    id: 'l1s1.cmd-71-rotatez-dropped',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias object rotate_z event 65.-1.*.1.2.-1.*.71.0 writes 0 instead of the target angle',
    target: '      else if (command === 71) object.rotateZ = v;',
    replacement: '      else if (command === 71) object.rotateZ = 0;',
  },
  {
    id: 'l1s1.cmd-64-child-event-y',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description: 'Front child y event 38.2.-1.*.93.-1.*.64.0 drops the DOM position event record',
    target:
      '        object.positionEvents = {...object.positionEvents, [axis]: event};\n        object[axis] = target;',
    replacement: '        object[axis] = target;',
  },
  {
    id: 'l1s1.prop-alias-child-offset-value',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias child y-offset property 65.-1.*.1.2.-1.*.93.-1.*.63.-1.* stores an off-by-one offset value',
    target:
      "        offsets[index] = next;\n        if (axis !== 'z') markObjectsDirtyOf(state, path, hadEvent ? undefined : object);",
    replacement:
      "        offsets[index] = next + 1;\n        if (axis !== 'z') markObjectsDirtyOf(state, path, hadEvent ? undefined : object);",
  },
  {
    id: 'l1s1.cmd-35-requires-arg',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias object init command 65.-1.*.1.2.-1.*.35 requires an argument and becomes unhandled for the normal no-arg form',
    target: '  if (command === 35) {\n    // Native JT[35] 0x55abc3',
    replacement: '  if (command === 35 && args.length > 0) {\n    // Native JT[35] 0x55abc3',
  },
  {
    id: 'l1s1.prop-excall-child-layer-dirty',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child layer property 65.1.2.-1.*.93.-1.*.2 drops the systemObjectsDirty mark',
    target: '    state.systemObjectsDirty = true;',
    replacement: '    state.systemObjectsDirty = false;',
  },
  {
    id: 'l1s1.cmd-113-offset-event-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child y-offset event 38.2.-1.*.93.-1.*.113.-1.*.0 stores offset 0 instead of the target value',
    target: '    offsets[indexInList] = target;',
    replacement: '    offsets[indexInList] = 0;',
  },
  {
    id: 'l1s1.cmd-35-front-child-clear-all',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child init 38.2.-1.*.93.-1.*.35 clears every sibling child instead of only the target slot',
    target:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
    replacement:
      '  if (command === 35) {\n    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,\n    // then init_param(0)); the TS slot is dropped wholesale.\n    page.clear();\n    clearObjectFrameActionsOf(state, objectPath);\n    return 0;\n  }',
  },
];
