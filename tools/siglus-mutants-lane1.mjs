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
    target:
      "    offsets.length = length;\n    // Native 54/63/110 (0x55d9f0) and 112/113/114 (0x55dea0) address the\n    // same per-axis rep-slot vector; keep the shared slot count in sync.\n    (object.offsetEventCounts ??= {})[axis] = length;\n    if (axis !== 'z') {",
    replacement:
      "    offsets.length = length + 1;\n    // Native 54/63/110 (0x55d9f0) and 112/113/114 (0x55dea0) address the\n    // same per-axis rep-slot vector; keep the shared slot count in sync.\n    (object.offsetEventCounts ??= {})[axis] = length;\n    if (axis !== 'z') {",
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
  {
    id: 'l1s2.obj-back-child-set-pos-z',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Back child set_pos command 37.2.-1.*.93.-1.*.48 ignores the z argument and keeps the previous z value',
    target: '    const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: '    const nextZ = object.z;',
  },
  {
    id: 'l1s2.obj-set-string-drop',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child set_string command 38.2.-1.*.93.-1.*.99 stores an empty string instead of the argument',
    target: "    object.text.value = String(args[0] ?? '');",
    replacement: "    object.text.value = '';",
  },
  {
    id: 'l1s2.prop-alias-child-pattern',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias child pattern property 65.-1.*.1.2.-1.*.93.-1.*.1 writes the layer field instead of the pattern field',
    target: "  const field =\n    property === 1\n      ? 'pattern'",
    replacement: "  const field =\n    property === 1\n      ? 'layer'",
  },
  {
    id: 'l1s2.cmd-bright-75-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage bright intevent set 37.2.-1.*.75.0 stores 0 instead of the target brightness',
    target: '      else if (command === 75) (object.colorProps ??= {}).bright = v;',
    replacement: '      else if (command === 75) (object.colorProps ??= {}).bright = 0;',
  },
  {
    id: 'l1s2.alias-story-front-route',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Story alias 65.-1.*.1.2.-1.*.2 routes the front stage to the back object page',
    target: '        if (rest[0] === 1) return [38, ...rest.slice(1)];',
    replacement: '        if (rest[0] === 1) return [37, ...rest.slice(1)];',
  },
  {
    id: 'l1s2.prop-alias-order-getter-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias flat object order property 65.-1.*.1.2.-1.*.55 returns 0 instead of the stored order',
    target:
      '    return object.order ?? 0;\n  }\n  if (property === 6 || property === 7) {',
    replacement: '    return 0;\n  }\n  if (property === 6 || property === 7) {',
  },
  {
    id: 'l1s2.weather-type-a-id-bound',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'Weather type_a command 38.2.-1.*.130 accepts named ids above 0xe (type_b bound) instead of capping at 0xe',
    target: '  const maxNamedId = command === 130 ? 0xe : 0x13;',
    replacement: '  const maxNamedId = command === 130 ? 0x13 : 0xe;',
  },
  {
    id: 'l1s2.prop-child-blend-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description: 'Child blend property 37.2.-1.*.93.-1.*.46 clamps to 5 instead of 4',
    target: '        ? Math.min(4, Math.max(0, raw))',
    replacement: '        ? Math.min(5, Math.max(0, raw))',
  },
  {
    id: 'l1s2.btn-select-state-normal',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias child button state command 49.-1.*.2.-1.*.93.-1.*.96 stores normal instead of select',
    target:
      "  } else if (command === 96) {\n    object.disabled = false;\n    object.buttonState = 'select';",
    replacement:
      "  } else if (command === 96) {\n    object.disabled = false;\n    object.buttonState = 'normal';",
  },
  {
    id: 'l1s2.opacity-wait-zero-rem',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Story alias flat opacity wait 65.-1.*.1.2.-1.*.72.4 computes zero remaining time and skips the delay',
    target: "        const rem =\n          animation[1] +\n          animation[2] -\n          (unanchoredBack ? 0 : objectEventNowOf(state, path[0] === 65) - object.opacityStarted);",
    replacement: "        const rem = 0;",
  },
  {
    id: 'l1s2.child-scale-z-zero',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child set_scale 38.2.-1.*.93.-1.*.49 stores z scale 0 instead of the third argument',
    target:
      '    if (args.length >= 3) object.scaleZ = n(2) | 0;\n  } else if (command === 50)',
    replacement:
      '    if (args.length >= 3) object.scaleZ = 0;\n  } else if (command === 50)',
  },
  {
    id: 'l1s2.next-alias-front-route-back',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Next-stage alias 49.-1.*.2.-1.*.38 routes front alias creates to the back stage page',
    target: '  if (path[2] === 1) return [38, ...path.slice(3)];',
    replacement: '  if (path[2] === 1) return [37, ...path.slice(3)];',
  },
  {
    id: 'l1s2.prop-grandchild-detached-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Grandchild property path 38.2.-1.*.93.-1.*.93.-1.*.1 resolves into a detached child map instead of the parent children map',
    target: '    page = parent.children ??= new Map();\n    index += 3;',
    replacement: '    page = new Map();\n    index += 3;',
  },
  {
    id: 'l1s2.excall-clip-use-raw',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child clip_use property 65.1.2.-1.*.93.-1.*.18 stores the raw value instead of normalizing to 0/1',
    target: '    const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;',
    replacement: '    const next = Number(value) | 0;',
  },
  {
    id: 'l1s2.excall-clip-index-off',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child clip bound property 65.1.2.-1.*.93.-1.*.19 maps to the wrong clip slot',
    target: '    const index = property - 18;',
    replacement: '    const index = property - 19;',
  },
  {
    id: 'l1s2.excall-clip-store-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child clip bound property 65.1.2.-1.*.93.-1.*.20 stores 0 instead of the bound value',
    target: '      clip[index] = next;',
    replacement: '      clip[index] = 0;',
  },
  {
    id: 'l1s2.excall-clip-22-unhandled',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child clip bound property 65.1.2.-1.*.93.-1.*.22 is rejected by the clip range guard',
    target: '  if (property !== undefined && property >= 18 && property <= 22) {',
    replacement: '  if (property !== undefined && property >= 18 && property <= 21) {',
  },
  {
    id: 'l1s2.excall-back-child-setpos-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL back child set_pos 65.2.2.-1.*.93.-1.*.48 swaps x and y coordinates',
    target: '      object.x = nextX;\n      object.y = nextY;\n      object.z = nextZ;',
    replacement: '      object.x = nextY;\n      object.y = nextX;\n      object.z = nextZ;',
  },
  {
    id: 'l1s2.prop-color-rate-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description: 'Back object color_rate property 37.2.-1.*.23 clamps to 254 instead of 255',
    target:
      '      const next = Math.min(255, Math.max(0, Number(value) | 0));\n      if ((cp.colorRate ?? 0) !== next) {',
    replacement:
      '      const next = Math.min(254, Math.max(0, Number(value) | 0));\n      if ((cp.colorRate ?? 0) !== next) {',
  },
  {
    id: 'l1s2.prop-transparency-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias child transparency property 49.-1.*.2.-1.*.93.-1.*.27 clamps to 254 instead of 255',
    target: "        : field === 'transparency'\n          ? Math.min(255, Math.max(0, raw))",
    replacement: "        : field === 'transparency'\n          ? Math.min(254, Math.max(0, raw))",
  },
  {
    id: 'l1s2.opacity-wait-keeps-event',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias child opacity wait 65.-1.*.1.2.-1.*.93.-1.*.72.4 leaves the ch:72 one-shot event installed after waiting',
    target:
      "        if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');",
    replacement: "        if (false) object.intEvents.delete('ch:72');",
  },
  {
    id: 'l1s2.alias-child-create-frames-zero',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Next-stage alias child create 49.-1.*.2.-1.*.93.-1.*.38 loads pattern 0 instead of the requested pattern frame',
    target: '    frames[pattern] = await state.display.objectGraphic(name, pattern);',
    replacement: '    frames[0] = await state.display.objectGraphic(name, 0);',
  },
  {
    id: 'l1s2.prop-child-wipe-copy-invert',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Front child wipe_copy property 38.2.-1.*.93.-1.*.56 stores the inverted boolean',
    target: '    if (value !== undefined) object.wipeCopy = Boolean(value);',
    replacement: '    if (value !== undefined) object.wipeCopy = Boolean(!value);',
  },
  {
    id: 'l1s2.excall-front-layer-to-back',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front flat layer property 65.1.2.-1.*.2 routes writes to the EXCALL back object page',
    target: '    if (path[1] === 1) page = state.systemObjects ??= new Map();',
    replacement: '    if (path[1] === 1) page = state.systemBackObjects ??= new Map();',
  },
  {
    id: 'l1s3.center-158-back-rep',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage child set_center 37.2.-1.*.93.-1.*.158 stores center_rep instead of center',
    target: '    if (command === 158) {\n      object.center = center;',
    replacement: '    if (command === 158) {\n      object.centerRep = center;',
  },
  {
    id: 'l1s3.center-swap-xy',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage flat set_center 38.2.-1.*.158 swaps the x and y center coordinates',
    target: '    const center: [number, number] = [n(0) | 0, n(1) | 0];',
    replacement: '    const center: [number, number] = [n(1) | 0, n(0) | 0];',
  },
  {
    id: 'l1s3.scale-y-event-keep-x',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage child scale_y event 37.2.-1.*.93.-1.*.68.0 overwrites the x scale with the y target',
    target:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement: '        object.scale = [target, target];',
  },
  {
    id: 'l1s3.scale-y-event-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage child scale_y event 38.2.-1.*.93.-1.*.68.0 writes the x axis instead of y',
    target: "      const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "      const axis = 'x';",
  },
  {
    id: 'l1s3.excall-back-alias-route',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias back flat create 65.0.-1.*.2.-1.*.38 routes to the front system page',
    target: '      if (path[3] === 0) return [65, 2, ...path.slice(4)];',
    replacement: '      if (path[3] === 0) return [65, 1, ...path.slice(4)];',
  },
  {
    id: 'l1s3.button-97-normal',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias child button disable command 65.0.-1.*.2.-1.*.93.-1.*.97 stores normal state',
    target:
      "  if (command === 97) {\n    object.disabled = true;\n    object.buttonState = 'disable';",
    replacement:
      "  if (command === 97) {\n    object.disabled = false;\n    object.buttonState = 'normal';",
  },
  {
    id: 'l1s3.opacity-72-from-arg',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front child opacity event 65.1.2.-1.*.93.-1.*.72.0 ignores the from argument and defaults to 255',
    target: "        waitDelay,\n        easing,\n        from,\n      ];\n      if (anchored) (state.anchoredOpacities",
    replacement: "        waitDelay,\n        easing,\n        255,\n      ];\n      if (anchored) (state.anchoredOpacities",
  },
  {
    id: 'l1s3.child-resize-boundary',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Story alias child vector resize 65.-1.*.1.2.-1.*.93.4 keeps the child at the new length boundary',
    target: '      if (key >= length) {',
    replacement: '      if (key > length) {',
  },
  {
    id: 'l1s3.prop-tonecurve-store-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back-stage tonecurve_no property 37.2.-1.*.109 stores 0 instead of the written value',
    target: '      object.tonecurveNo = Number(value) | 0;',
    replacement: '      object.tonecurveNo = 0;',
  },
  {
    id: 'l1s3.child-rect-width-clamp',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-stage child create_rect 37.2.-1.*.93.-1.*.40 drops the zero clamp on reversed rectangle extents',
    target:
      '    const width = Math.max(0, right - left);\n    const height = Math.max(0, bottom - top);',
    replacement:
      '    const width = right - left;\n    const height = bottom - top;',
  },
  {
    id: 'l1s3.rect-color-byte-wrap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage flat create_rect 38.2.-1.*.40 stores the raw red argument instead of wrapping it to a byte',
    target: '    const r = n(4) & 0xff;',
    replacement: '    const r = n(4);',
  },
  {
    id: 'l1s3.child-113-resize-count',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage child y-offset event reserve 38.2.-1.*.93.-1.*.113.1 stores count + 1 instead of the requested count',
    target: '      (object.offsetEventCounts ??= {})[axis] = count;',
    replacement: '      (object.offsetEventCounts ??= {})[axis] = count + 1;',
  },
  {
    id: 'l1s3.child-size-default',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage child vector size query 38.2.-1.*.93.3 returns the max child id instead of max id + 1 when childCount is unset',
    target: '    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: '    return parent?.childCount ?? Math.max(-1, ...page.keys());',
  },
  {
    id: 'l1s3.alias-centerrep-y-store',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Story alias flat center_rep_y property 65.-1.*.1.2.-1.*.10 overwrites the x center_rep with the y value',
    target:
      '        object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement:
      '        object.centerRep = property === 9 ? [next, cur[1]] : [next, cur[1]];',
  },
  {
    id: 'l1s3.alias-centerrep-x-read',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Story alias flat center_rep_x property 65.-1.*.1.2.-1.*.9 reads the y center_rep axis',
    target: '    return (object.centerRep ?? [0, 0])[property === 9 ? 0 : 1];',
    replacement: '    return (object.centerRep ?? [0, 0])[property === 9 ? 1 : 0];',
  },
  {
    id: 'l1s3.excall-flags-bound',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'EXCALL front object.f[] property 65.1.2.-1.*.111.-1.* allows an out-of-range index equal to the vector length',
    target: '    if (idx < 0 || idx >= flags.length) return 0;',
    replacement: '    if (idx < 0 || idx > flags.length) return 0;',
  },
  {
    id: 'l1s3.all-eve-int-events',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage child all_eve.end 38.2.-1.*.93.-1.*.91.0 leaves intEvents installed',
    target: '  object.intEvents?.clear();',
    replacement: '  void object.intEvents;',
  },
  {
    id: 'l1s3.grandchild-create-pattern',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage grandchild create 38.2.-1.*.93.-1.*.93.-1.*.38 loads frame 0 instead of the requested pattern frame',
    target:
      '    const frames = [];\n    frames[pattern] = await state.display.objectGraphic(name, pattern);',
    replacement:
      '    const frames = [];\n    frames[0] = await state.display.objectGraphic(name, 0);',
  },
  {
    id: 'l1s3.excall-grandchild-number-type',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias grandchild create_number 65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.132 stores graphic type 2 instead of number type 5',
    target:
      '    const frame = await state.display.numberGraphic(name, spec);\n    page.set(id!, {\n      type: 5,',
    replacement:
      '    const frame = await state.display.numberGraphic(name, spec);\n    page.set(id!, {\n      type: 2,',
  },
  {
    id: 'l1s3.grandchild-number-param-keta',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias grandchild set_number_param 65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.134 stores ketaMax + 1 instead of the requested width',
    target: '      spec.ketaMax = nextKeta;\n      spec.dispZero = nextZero;',
    replacement: '      spec.ketaMax = nextKeta + 1;\n      spec.dispZero = nextZero;',
  },
  {
    id: 'l1s3.back-xrep-index-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back-stage x_rep offset property 37.2.-1.*.54.-1.* rejects writes to index 0',
    target: '    if (value !== undefined && offsets && index >= 0 && index < offsets.length) {',
    replacement: '    if (value !== undefined && offsets && index > 0 && index < offsets.length) {',
  },
  {
    id: 'l1s3.front-scale-x-event-type',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front-stage flat scale_x event 38.2.-1.*.67.0 is routed as a position event instead of a scale event',
    target: '      const scale = command === 67 || command === 68;',
    replacement: '      const scale = command === 68;',
  },
  {
    id: 'l1s3.nested-alias-back-route',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Nested EXCALL alias back branch 65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 routes grandchild creates to the front stage',
    target:
      '        if (rest[0] === 0 && rest[1] === -1) {\n          if (rest[2] === 0) return [37, ...rest.slice(3)];\n          if (rest[2] === 1) return [38, ...rest.slice(3)];\n        }',
    replacement:
      '        if (rest[0] === 0 && rest[1] === -1) {\n          if (rest[2] === 0) return [38, ...rest.slice(3)];\n          if (rest[2] === 1) return [38, ...rest.slice(3)];\n        }',
  },
  {
    id: 'l1s3.alias-event-end-cleanup',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Story alias flat scale_x event end 65.-1.*.1.2.-1.*.67.0 leaves scaleEvents.x installed',
    target:
      '      if (command === 51) {\n        object.horizontalMotion = undefined;\n        if (object.positionEvents) delete object.positionEvents.x;\n      } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;\n      else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;\n      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;',
    replacement:
      '      if (command === 51) {\n        object.horizontalMotion = undefined;\n        if (object.positionEvents) delete object.positionEvents.x;\n      } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;\n      else if (command === 67 && object.scaleEvents) void object.scaleEvents.x;\n      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;',
  },
  {
    id: 'l1s4.deep-back-child-create-visible',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Back-alias third-level child create 65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 drops the explicit visible flag and always stores hidden',
    target: '      visible: args.length >= 2 ? Boolean(n(1)) : false,\n      pattern,',
    replacement: '      visible: false,\n      pattern,',
  },
  {
    id: 'l1s4.alias-child-resize-boundary',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'lane1-objects',
    description:
      'Alias child-vector resize 49.-1.*.2.-1.*.93.4 keeps a child whose id equals the new length',
    target: 'if (key >= length) {',
    replacement: 'if (key > length) {',
  },
  {
    id: 'l1s4.excall-grandchild-set-string-arg',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias grandchild set_string 65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.99 reads argument 1 instead of argument 0',
    target: "object.text.value = String(args[0] ?? '');",
    replacement: "object.text.value = String(args[1] ?? '');",
  },
  {
    id: 'l1s4.excall-back-child-create-type',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL back child create 65.2.2.-1.*.93.-1.*.38 stores graphic type 1 instead of type 2',
    target: '    page.set(id!, {\n      type: 2,',
    replacement: '    page.set(id!, {\n      type: 1,',
  },
  {
    id: 'l1s4.front-child-offset-event-clear',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Front child x-offset property 38.2.-1.*.93.-1.*.54.-1.* stops clearing the matching offset event on write',
    target:
      "const hadEvent = axis !== 'z' && Boolean(object.offsetEvents?.[axis]?.delete(index));",
    replacement: 'const hadEvent = false;',
  },
  {
    id: 'l1s4.front-child-scale-y-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child scale_y event 38.2.-1.*.93.-1.*.68.0 writes the x scale axis instead of y',
    target: "const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement:
      "const axis = command === 51 || command === 67 || command === 68 ? 'x' : 'y';",
  },
  {
    id: 'l1s4.excall-alias-x-event-motion',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias x position event 65.0.-1.*.2.-1.*.51.0 requires 5 args and drops horizontalMotion for the 4-arg form',
    target: "if (path[0] === 65 && command === 51 && args.length >= 2) {",
    replacement: "if (path[0] === 65 && command === 51 && args.length >= 5) {",
  },
  {
    id: 'l1s4.alias-back-layer-route',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back-alias flat layer 65.-1.*.2.2.-1.*.2 routes root 2 to the front stage instead of back',
    target: 'if (rest[0] === 2) return [37, ...rest.slice(1)];',
    replacement: 'if (rest[0] === 2) return [38, ...rest.slice(1)];',
  },
  {
    id: 'l1s4.alias-back-order-setter',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back-alias flat order property 65.-1.*.2.2.-1.*.55 drops setter writes',
    target: 'if (property === 55) {',
    replacement: 'if (property === 55 && value === undefined) {',
  },
  {
    id: 'l1s4.alias-back-wipe-copy-set',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back-alias flat wipe_copy property 65.-1.*.2.2.-1.*.56 drops setter writes',
    target: 'if (property === 56) {',
    replacement: 'if (property === 56 && value === undefined) {',
  },
  {
    id: 'l1s4.excall-alias-child-create-xy',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias child create 65.0.-1.*.2.-1.*.93.-1.*.38 swaps x and y coordinates',
    target:
      '    page.set(id!, {\n      type: 2,\n      name,\n      frames,\n      x: n(2) | 0,\n      y: n(3) | 0,',
    replacement:
      '    page.set(id!, {\n      type: 2,\n      name,\n      frames,\n      x: n(3) | 0,\n      y: n(2) | 0,',
  },
  {
    id: 'l1s4.back-flat-y-offset-axis',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Back flat y-offset property 37.2.-1.*.63.-1.* writes the x offset vector instead of y',
    target: 'const offsets = object.positionOffsets?.[axis];',
    replacement: 'const offsets = object.positionOffsets?.x;',
  },
  {
    id: 'l1s4.back-add-r-event-set',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Back flat addR event 37.2.-1.*.84.0 stores the target into addG instead of addR',
    target: 'else if (command === 84) (object.colorProps ??= {}).addR = v;',
    replacement: 'else if (command === 84) (object.colorProps ??= {}).addG = v;',
  },
  {
    id: 'l1s4.grandchild-layer-field-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Front grandchild layer property 38.2.-1.*.93.-1.*.93.-1.*.2 writes order instead of layer',
    target: "property === 2\n        ? 'layer'",
    replacement: "property === 2\n        ? 'order'",
  },
  {
    id: 'l1s4.alias-flat-wipe-copy-set',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias flat wipe_copy property 49.-1.*.2.-1.*.56 always stores false on write',
    target: 'if (value !== undefined) object.wipeCopy = Boolean(value);',
    replacement: 'if (value !== undefined) object.wipeCopy = false;',
  },
  {
    id: 'l1s4.alias-child-center-rep-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias child center_rep_x property 49.-1.*.2.-1.*.93.-1.*.9 swaps x and y axes on write',
    target: 'object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.centerRep = property === 9 ? [cur[0], next] : [next, cur[1]];',
  },
  {
    id: 'l1s4.front-grandchild-init-command',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'Front grandchild init command 38.2.-1.*.93.-1.*.93.-1.*.35 falls through as unhandled',
    target: 'if (command === 35) {',
    replacement: 'if (command === 35 && false) {',
  },
  {
    id: 'l1s4.excall-alias-flat-init-delete',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'lane1-objects',
    description:
      'EXCALL alias flat init 65.0.-1.*.2.-1.*.35 clears the whole page instead of deleting only the target id',
    target:
      '// then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);',
    replacement: '// then init_param(0)); the TS slot is dropped wholesale.\n    page.clear();',
  },
  {
    id: 'l1s4.alias-flat-x-map',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Alias flat x property 49.-1.*.2.-1.*.3 maps the field to y instead of x',
    target: "property === 3\n          ? 'x'",
    replacement: "property === 3\n          ? 'y'",
  },
  {
    id: 'l1s4.front-child-opacity-wait-cleanup',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child opacity wait 38.2.-1.*.93.-1.*.72.4 leaks the ch:72 intEvent after clearing the animation',
    target: "if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');",
    replacement: "if (false) object.intEvents.delete('ch:72');",
  },
  {
    id: 'l1s4.front-grandchild-wipe-copy-read',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'lane1-objects',
    description:
      'Front grandchild wipe_copy getter 38.2.-1.*.93.-1.*.93.-1.*.56 returns the inverted flag',
    target: 'return Number(Boolean(object.wipeCopy));',
    replacement: 'return Number(!object.wipeCopy);',
  },
  {
    id: 'l1s4.back-weather-type-a-bounds',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'Back flat weather type_a 37.2.-1.*.130 accepts named ids above 0xe',
    target: 'const maxNamedId = command === 130 ? 0xe : 0x13;',
    replacement: 'const maxNamedId = command === 130 ? 0x13 : 0x13;',
  },
  {
    id: 'l1s4.back-add-b-event-set',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'lane1-objects',
    description:
      'Back flat addB event 37.2.-1.*.86.0 stores the target into addG instead of addB',
    target: 'else if (command === 86) (object.colorProps ??= {}).addB = v;',
    replacement: 'else if (command === 86) (object.colorProps ??= {}).addG = v;',
  },
  {
    id: 'l1s4.front-child-set-button-args',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'lane1-objects',
    description:
      'Front child set_button 38.2.-1.*.93.-1.*.42 swaps action_no and se_no arguments',
    target:
      '    actionNo: positional >= 3 ? n(2) | 0 : 0,\n    seNo: positional >= 4 ? n(3) | 0 : 0,',
    replacement:
      '    actionNo: positional >= 3 ? n(3) | 0 : 0,\n    seNo: positional >= 4 ? n(2) | 0 : 0,',
  },
];
