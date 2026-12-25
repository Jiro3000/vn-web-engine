// Wave 2 Lane 1 semantic mutants (object-commands.ts + object event/create/media leaves)
export const W2_LANE1_MUTANTS = [
  {
    id: 'w2l1s1.dst-clip-105-range',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'dst_clip_left_eve cmd:38.2.-1.*.105.0 must dispatch under the 105..108 range gate',
    target:
      '  if (command !== undefined && command >= 105 && command <= 108 && path.length === index + 4) {',
    replacement:
      '  if (command !== undefined && command > 105 && command <= 108 && path.length === index + 4) {',
  },
  {
    id: 'w2l1s1.dst-clip-106-edge',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'dst_clip_top_eve cmd:38.2.-1.*.106.0 must map clip slot edge+1 (command-105), not the right/top edge',
    target: '    const edge = command - 105;',
    replacement: '    const edge = command === 106 ? command - 104 : command - 105;',
  },
  {
    id: 'w2l1s1.dst-clip-108-slot',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'dst_clip_bottom_eve cmd:38.2.-1.*.108.0 must write clip[edge+1] (bottom bound), not clip[edge]',
    target: '        clip[edge + 1] = value;',
    replacement: '        clip[edge] = value;',
  },
  {
    id: 'w2l1s1.objf-resize-truncate',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'object.f.resize cmd:38.2.-1.*.111.2 cmd:65.1.2.-1.*.111.2 must truncate the flag vector on shrink',
    target: '    while (flags.length < size) flags.push(0);\n    flags.length = size;',
    replacement: '    while (flags.length < size) flags.push(0);',
  },
  {
    id: 'w2l1s1.objf-get-size-zero',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'object.f.get_size cmd:38.2.-1.*.111.9 cmd:65.1.2.-1.*.111.9 cmd:65.-1.*.1.2.-1.*.111.9 cmd:65.2.2.-1.*.111.9 must return the flag vector length',
    target:
      '  if (command === 111 && path[index + 3] === 9) {\n    return (object.flags ?? []).length;\n  }',
    replacement: '  if (command === 111 && path[index + 3] === 9) {\n    return 0;\n  }',
  },
  {
    id: 'w2l1s1.xrep-eve-set-offset',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_rep_eve set cmd:38.2.-1.*.112.-1.*.0 cmd:37.2.-1.*.112.-1.*.0 cmd:65.1.2.-1.*.112.-1.*.0 must store the settled target offset',
    target:
      '      ...(anchored ? {anchored: true} : {}),\n    });\n    offsets[indexInList] = target;\n    return 0;',
    replacement: '      ...(anchored ? {anchored: true} : {}),\n    });\n    return 0;',
  },
  {
    id: 'w2l1s1.xrep-eve-wait-clear',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_rep_eve wait cmd:38.2.-1.*.112.-1.*.4 cmd:37.2.-1.*.112.-1.*.4 cmd:65.1.2.-1.*.112.-1.*.4 must delete the completed slot event',
    target:
      '      // Native 0x67dd50 / 0x67de41: marks loop_type = -1 when wait finishes or is key-skipped.\n      object.offsetEvents?.[axis]?.delete(indexInList);',
    replacement:
      '      // Native 0x67dd50 / 0x67de41: marks loop_type = -1 when wait finishes or is key-skipped.\n      void indexInList;',
  },
  {
    id: 'w2l1s1.xrep-eve-resize-prune',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_rep_eve resize cmd:38.2.-1.*.112.1 must prune slot events at index >= new count',
    target:
      '      (object.offsetEventCounts ??= {})[axis] = count;\n      const events = object.offsetEvents?.[axis];\n      for (const index of events?.keys() ?? []) if (index >= count) events?.delete(index);',
    replacement:
      '      (object.offsetEventCounts ??= {})[axis] = count;\n      const events = object.offsetEvents?.[axis];\n      for (const index of events?.keys() ?? []) if (index > count) events?.delete(index);',
  },
  {
    id: 'w2l1s1.yrep-eve-axis-swap',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y_rep_eve set cmd:38.2.-1.*.113.-1.*.0 cmd:37.2.-1.*.113.-1.*.0 must target the y offset vector, not x',
    target: "    const axis = command === 112 ? 'x' : 'y';",
    replacement: "    const axis = command === 112 ? 'y' : 'x';",
  },
  {
    id: 'w2l1s1.yrep-eve-wait-clock',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y_rep_eve wait cmd:38.2.-1.*.113.-1.*.4 cmd:37.2.-1.*.113.-1.*.4 must use the frozen stage clock for unanchored back-stage events',
    target:
      '      const effectiveRemaining =\n        !event.anchored && isBackStagePathOf(state, path)\n          ? Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0)\n          : remaining;',
    replacement: '      const effectiveRemaining = remaining;',
  },
  {
    id: 'w2l1s1.yrep-eve-set-real',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y_rep_eve set_real cmd:38.2.-1.*.113.-1.*.7 cmd:37.2.-1.*.113.-1.*.7 must accept op 7 as a set',
    target: '    if (operation !== 0 && operation !== 7) return 0;',
    replacement: '    if (operation !== 0 && operation !== 8) return 0;',
  },
  {
    id: 'w2l1s1.yrep-eve-resize-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y_rep_eve resize cmd:38.2.-1.*.113.1 must clamp the event count to zero and purge every slot',
    target:
      '      const count = Math.max(0, n(0) | 0);\n      (object.offsetEventCounts ??= {})[axis] = count;',
    replacement:
      '      const count = Math.max(1, n(0) | 0);\n      (object.offsetEventCounts ??= {})[axis] = count;',
  },
  {
    id: 'w2l1s1.frame-action-channel-bound',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action_ch start cmd:38.2.-1.*.115.-1.*.1 cmd:37.2.-1.*.115.-1.*.1 must reject channel == count',
    target: '      if (channel < 0 || channel >= (object.frameActionChannelCount ?? 0)) return 0;',
    replacement:
      '      if (channel < 0 || channel > (object.frameActionChannelCount ?? 0)) return 0;',
  },
  {
    id: 'w2l1s1.frame-action-end-noop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action_ch end cmd:38.2.-1.*.115.-1.*.2 cmd:65.1.2.-1.*.115.-1.*.2 must end the registered frame action',
    target:
      '      if (op === 2) {\n        await endFrameActionOf(state, faPath);\n        return 0;\n      }',
    replacement: '      if (op === 2) {\n        return 0;\n      }',
  },
  {
    id: 'w2l1s1.frame-action-resize-count',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action_ch resize cmd:37.2.-1.*.115.1 must store the exact resized channel count',
    target:
      "      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');\n      object.frameActionChannelCount = size;",
    replacement:
      "      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');\n      object.frameActionChannelCount = size + 1;",
  },
  {
    id: 'w2l1s1.frame-action-count-zero',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action_ch count cmd:38.2.-1.*.115.2 cmd:65.1.2.-1.*.115.2 must return the allocated channel count',
    target: '      return object.frameActionChannelCount ?? 0;',
    replacement: '      return 0;',
  },
  {
    id: 'w2l1s1.movie-create-loop-invert',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'movie create cmd:38.2.-1.*.120 cmd:65.1.2.-1.*.120 must open a non-looping movie',
    target: '    const movie = await state.display.openMovie(name, command === 121);',
    replacement: '    const movie = await state.display.openMovie(name, command === 120);',
  },
  {
    id: 'w2l1s1.movie-create-loop-meta',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'movie create cmd:37.2.-1.*.121 cmd:38.2.-1.*.121 must record loop=true in movieMeta',
    target: '      movieMeta: {loop: command === 121, autoFree, readyOnly, realTime},',
    replacement: '      movieMeta: {loop: false, autoFree, readyOnly, realTime},',
  },
  {
    id: 'w2l1s1.movie-resume-pauses',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'movie resume cmd:37.2.-1.*.126 cmd:65.1.2.-1.*.126 must resume playback instead of pausing',
    target: '    if (command === 126) siglusResumeObjectMovie(object);',
    replacement: '    if (command === 126) siglusPauseObjectMovie(object);',
  },
  {
    id: 'w2l1s1.movie-active-field',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'movie active cmd:38.2.-1.*.127 must read the active flag, not the playing flag',
    target: '  return Number(object?.movie?.active ?? false);',
    replacement: '  return Number(object?.movie?.playing ?? false);',
  },
  {
    id: 'w2l1s1.movie-wait-skippable',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'movie wait cmd:38.2.-1.*.128 must call the wait leaf as non-skippable (command 142 only is key-wait)',
    target: '        command === 142,',
    replacement: '        true,',
  },
  {
    id: 'w2l1s1.weather-create-mode',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'weather create cmd:38.2.-1.*.129 cmd:37.2.-1.*.129 must start in mode 0 until parameters arrive',
    target: "      weather: {\n        mode: 0,\n        params: {},\n        started:",
    replacement: "      weather: {\n        mode: 1,\n        params: {},\n        started:",
  },
  {
    id: 'w2l1s1.weather-typeb-id6',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'weather type B cmd:38.2.-1.*.131 cmd:37.2.-1.*.131 must ignore named id 6',
    target: '    if (id < 0 || id > maxNamedId || (command === 131 && id === 6)) continue;',
    replacement: '    if (id < 0 || id > maxNamedId) continue;',
  },
  {
    id: 'w2l1s1.number-create-type',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'number create cmd:37.2.-1.*.132 must create a type-5 number object',
    target:
      '    const frame = await state.display.numberGraphic(name, spec);\n    page.set(id!, {\n      type: 5,',
    replacement:
      '    const frame = await state.display.numberGraphic(name, spec);\n    page.set(id!, {\n      type: 2,',
  },
  {
    id: 'w2l1s1.number-set-rebuild',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'number set_number cmd:37.2.-1.*.133 must rebuild the digit graphic when the value changes',
    target:
      '    if (spec.value !== nextVal) {\n      spec.value = nextVal;\n      changed = true;\n    }',
    replacement:
      '    if (spec.value !== nextVal) {\n      spec.value = nextVal;\n      changed = false;\n    }',
  },
  {
    id: 'w2l1s1.movie-seek-arg',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'movie seek cmd:38.2.-1.*.137 must seek to the first argument',
    target: '  object.movie?.seek(argNumber(args, 0) | 0);',
    replacement: '  object.movie?.seek(argNumber(args, 1) | 0);',
  },
  {
    id: 'w2l1s1.trrep-eve-default-from',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_rep_eve set cmd:38.2.-1.*.140.-1.*.0 must pad missing tr_rep slots with the native 255 transparency',
    target: '    while (trs.length <= slot) trs.push(255);',
    replacement: '    while (trs.length <= slot) trs.push(0);',
  },
  {
    id: 'w2l1s1.trrep-resize-fill',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_rep resize cmd:38.2.-1.*.141.2 must pad grown slots with the native 255 default',
    target: '    while (trs.length < size) trs.push(255);',
    replacement: '    while (trs.length < size) trs.push(0);',
  },
  {
    id: 'w2l1s2.center-158-swap',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_center cmd:37.2.-1.*.158 cmd:49.-1.*.2.-1.*.158 must write object.center/centerZ, not centerRep',
    target:
      '    if (command === 158) {\n      object.center = center;\n      if (args.length >= 3) object.centerZ = n(2) | 0;\n    } else {\n      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;\n    }',
    replacement:
      '    if (command === 158) {\n      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;\n    } else {\n      object.center = center;\n      if (args.length >= 3) object.centerZ = n(2) | 0;\n    }',
  },
  {
    id: 'w2l1s2.center-rep-159-z',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_center_rep cmd:37.2.-1.*.159 cmd:38.2.-1.*.159 must store centerRepZ from the 3rd argument',
    target:
      '      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;',
    replacement:
      '      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = 0;',
  },
  {
    id: 'w2l1s2.clip-160-normalize',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_clip cmd:37.2.-1.*.160 cmd:49.-1.*.2.-1.*.160 must normalize clip_use with setne semantics',
    target: '    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement: '    object.clip = [n(0), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'w2l1s2.cut-count-169-type5',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'get_cut_count cmd:65.1.2.-1.*.169 cmd:37.2.-1.*.169 must report cuts for both type-2 and type-5 objects',
    target:
      '    return object?.type === 2 || object?.type === 5\n      ? state.display.graphicCutCount(object.name)\n      : 0;',
    replacement:
      '    return object?.type === 2\n      ? state.display.graphicCutCount(object.name)\n      : 0;',
  },
  {
    id: 'w2l1s2.movie-autofree-172-invert',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_movie_auto_free cmd:38.2.-1.*.172 must store the boolean arg value, not its inverse',
    target:
      '  (object.movieMeta ??= {loop: false, autoFree: false, readyOnly: false}).autoFree = Boolean(\n    argNumber(args, 0),\n  );',
    replacement:
      '  (object.movieMeta ??= {loop: false, autoFree: false, readyOnly: false}).autoFree = !Boolean(\n    argNumber(args, 0),\n  );',
  },
  {
    id: 'w2l1s2.type-query-174-invert',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'require_type cmd:38.2.-1.*.174 cmd:49.-1.*.2.-1.*.174 must return type != 0 with setne semantics',
    target: '    if (existing.type !== undefined) return Number(existing.type !== 0);',
    replacement: '    if (existing.type !== undefined) return Number(existing.type === 0);',
  },
  {
    id: 'w2l1s2.alpha-test-175-bool',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_button_alpha_test cmd:37.2.-1.*.175 must store the raw int32 argument, not a boolean byte',
    target: '  object.alphaTest = argNumber(args, 0) | 0;',
    replacement: '  object.alphaTest = argNumber(args, 0) ? 1 : 0;',
  },
  {
    id: 'w2l1s2.size-x-24-movie-swap',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'size_x cmd:37.2.-1.*.24 cmd:38.2.-1.*.24 cmd:65.-1.*.1.2.-1.*.24 must read movie.width for movie objects',
    target:
      '    if (object.movie) return command === 24 ? object.movie.width : object.movie.height;',
    replacement:
      '    if (object.movie) return command === 24 ? object.movie.height : object.movie.width;',
  },
  {
    id: 'w2l1s2.size-y-25-width',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'size_y cmd:37.2.-1.*.25 cmd:65.-1.*.1.2.-1.*.25 must read frame.height, not frame.width',
    target: '    return (command === 24 ? frame?.width : frame?.height) ?? 0;',
    replacement: '    return frame?.width ?? 0;',
  },
  {
    id: 'w2l1s2.button-call-26-scene',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_button_call cmd:38.2.-1.*.26 must store the call command name, not the scene name',
    target: '  object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;',
    replacement: '  object.buttonCall = cmdName ? {scene, command: scene} : undefined;',
  },
  {
    id: 'w2l1s2.free-35-keep-slot',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'init/free cmd:38.2.-1.*.35 cmd:37.2.-1.*.35 cmd:65.1.2.-1.*.35 cmd:49.-1.*.2.-1.*.35 cmd:65.-1.*.2.2.-1.*.35 cmd:65.-1.*.0.-1.*.2.-1.*.35 cmd:65.2.2.-1.*.35 must delete the addressed slot',
    target: '    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);',
    replacement: '    clearObjectFrameActionsOf(state, objectPath);',
  },
  {
    id: 'w2l1s2.create-38-pattern-arg',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'create cmd:37.2.-1.*.38 cmd:65.-1.*.1.2.-1.*.38 must read pattern from argument slot 4',
    target: '    const pattern = n(4) | 0;',
    replacement: '    const pattern = n(3) | 0;',
  },
  {
    id: 'w2l1s2.rect-40-width-reverse',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'create_rect cmd:37.2.-1.*.40 cmd:65.-1.*.1.2.-1.*.40 must clamp width to right - left',
    target: '    const width = Math.max(0, right - left);',
    replacement: '    const width = Math.max(0, left - right);',
  },
  {
    id: 'w2l1s2.copy-41-shallow',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'copy cmd:37.2.-1.*.41 cmd:38.2.-1.*.41 cmd:65.-1.*.2.2.-1.*.41 must deep-copy the source object',
    target: '      const copy = copyObjectOf(state, object);',
    replacement: '      const copy = object;',
  },
  {
    id: 'w2l1s2.button-42-excall-offset',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_button cmd:37.2.-1.*.42 cmd:65.-1.*.1.2.-1.*.42 must add the 100000 EXCALL group offset',
    target: '    group: (excall ? 100_000 : 0) + (n(1) | 0),',
    replacement: '    group: n(1) | 0,',
  },
  {
    id: 'w2l1s2.pos-48-swap-xy',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_pos cmd:37.2.-1.*.48 cmd:38.2.-1.*.48 cmd:65.-1.*.1.2.-1.*.48 cmd:65.-1.*.2.2.-1.*.48 cmd:65.-1.*.0.-1.*.2.-1.*.48 must store x and y without swapping',
    target: '      object.x = nextX;\n      object.y = nextY;\n      object.z = nextZ;',
    replacement: '      object.x = nextY;\n      object.y = nextX;\n      object.z = nextZ;',
  },
  {
    id: 'w2l1s2.scale-49-swap-xy',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set_scale cmd:37.2.-1.*.49 cmd:49.-1.*.2.-1.*.49 must store scale x/y in argument order',
    target: '    object.scale = [n(0) | 0, n(1) | 0];',
    replacement: '    object.scale = [n(1) | 0, n(0) | 0];',
  },
  {
    id: 'w2l1s2.x-eve-51-set-wrong-target',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_eve set cmd:38.2.-1.*.51.0 cmd:37.2.-1.*.51.0 must settle the base x to the target value',
    target: '        object[axis] = target;',
    replacement: '        object[axis] = event.from;',
  },
  {
    id: 'w2l1s2.x-eve-51-turn-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_eve turn cmd:37.2.-1.*.51.2 cmd:38.2.-1.*.51.2 must store mode 2 while loop stores mode 1',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'w2l1s2.x-eve-51-end-keep-event',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_eve end cmd:38.2.-1.*.51.3 must delete the channel event while preserving the base x',
    target:
      '    events.delete(key);\n    clearDomAnim();\n    return 0;\n  }\n  if (op === 4 || op === 10) {',
    replacement: '    clearDomAnim();\n    return 0;\n  }\n  if (op === 4 || op === 10) {',
  },
  {
    id: 'w2l1s2.x-eve-51-wait-keep-event',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_eve wait cmd:65.0.-1.*.2.-1.*.51.4 cmd:38.2.-1.*.51.4 cmd:65.-1.*.1.2.-1.*.51.4 must clear the completed one-shot event',
    target:
      '      events.delete(key);\n      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
    replacement: '      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
  },
  {
    id: 'w2l1s2.x-eve-51-check-invert',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_eve check cmd:38.2.-1.*.51.5 must return 1 while a one-shot event is still active',
    target: "    if (ev.mode === 0 && objectEventNowOf(state, excall) >= ev.endAt) {\n      events.delete(key);\n      clearDomAnim();\n      return 0;\n    }\n    return 1;",
    replacement: "    if (ev.mode === 0 && objectEventNowOf(state, excall) >= ev.endAt) {\n      events.delete(key);\n      clearDomAnim();\n      return 0;\n    }\n    return 0;",
  },
  {
    id: 'w2l1s2.x-eve-51-set-real-cond',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'x_eve set_real cmd:38.2.-1.*.51.7 must take the specialized mirror path like set',
    target:
      '      (command === 51 || command === 64 || command === 67 || command === 68) &&\n      (op === 0 || op === 7) &&',
    replacement:
      '      (command === 51 || command === 64 || command === 67 || command === 68) &&\n      (op === 0) &&',
  },
  {
    id: 'w2l1s2.frame-action-52-start-mark-count',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action change-mark cmd:38.2.-1.*.52.1 cmd:37.2.-1.*.52.1 must set the 11-frame pattern cycle',
    target: '      object.patternCycle = {\n        count: 11,',
    replacement: '      object.patternCycle = {\n        count: 10,',
  },
  {
    id: 'w2l1s2.frame-action-52-end-noop',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action end cmd:38.2.-1.*.52.2 cmd:65.-1.*.1.2.-1.*.52.2 cmd:65.1.2.-1.*.52.2 must terminate the frame action',
    target:
      '    if (op === 2) {\n      await endFrameActionOf(state, faPath);\n      return 0;\n    }',
    replacement: '    if (op === 2) {\n      return 0;\n    }',
  },
  {
    id: 'w2l1s2.frame-action-52-real-flag',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame_action start_real cmd:37.2.-1.*.52.3 cmd:38.2.-1.*.52.3 must pass realTime=true',
    target:
      "    if (op === 1 || op === 3) {\n      await startFrameActionOf(\n        state,\n        faPath,\n        scene,\n        n(0),\n        String(args[1] ?? ''),\n        args.slice(2),\n        op === 3,\n      );\n      return 0;\n    }\n    return undefined;",
    replacement:
      "    if (op === 1 || op === 3) {\n      await startFrameActionOf(\n        state,\n        faPath,\n        scene,\n        n(0),\n        String(args[1] ?? ''),\n        args.slice(2),\n        false,\n      );\n      return 0;\n    }\n    return undefined;",
  },
  {
    id: 'w2l1s2.change-file-53-pattern-clamp',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'change_file cmd:37.2.-1.*.53 cmd:38.2.-1.*.53 must clamp a negative stored pattern to 0',
    target: '    const pattern = Math.max(0, object.pattern);',
    replacement: '    const pattern = object.pattern;',
  },
  {
    id: 'w2l1s2.rep-resize-54-prune',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x_rep resize cmd:38.2.-1.*.54.2 cmd:37.2.-1.*.54.2 cmd:65.1.2.-1.*.54.2 must prune slot events at or above the new length',
    target:
      '      const events = object.offsetEvents?.[axis];\n      for (const index of events?.keys() ?? []) if (index >= offsets.length) events?.delete(index);',
    replacement:
      '      const events = object.offsetEvents?.[axis];\n      for (const index of events?.keys() ?? []) if (index > offsets.length) events?.delete(index);',
  },
  {
    id: 'w2l1s3.file-name-62-return-empty',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'get_file_name cmd:38.2.-1.*.62 cmd:37.2.-1.*.62 cmd:65.-1.*.1.2.-1.*.62 must return the object name field',
    target: "  if (command === 62) return object?.name ?? '';",
    replacement: "  if (command === 62) return '';",
  },
  {
    id: 'w2l1s3.yrep-63-2-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_rep.resize cmd:37.2.-1.*.63.2 must resize the y position-offset vector, not x',
    target:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);",
    replacement:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'x' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);",
  },
  {
    id: 'w2l1s3.yeve-64-0-axis',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_eve.set cmd:37.2.-1.*.64.0 cmd:38.2.-1.*.64.0 must animate the y axis, not x',
    target:
      "      const axis = command === 51 || command === 67 ? 'x' : 'y';\n      const scale = command === 67 || command === 68;",
    replacement:
      "      const axis = command === 51 || command === 67 || command === 64 ? 'x' : 'y';\n      const scale = command === 67 || command === 68;",
  },
  {
    id: 'w2l1s3.yeve-64-1-loop-branch',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_eve.loop cmd:37.2.-1.*.64.1 must create the mode-1 loop event',
    target: '  if (op === 1 || op === 8 || op === 2 || op === 9) {',
    replacement: '  if (op === 8 || op === 2 || op === 9) {',
  },
  {
    id: 'w2l1s3.yeve-64-10-wait-key-skip',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_eve.wait_key cmd:38.2.-1.*.64.10 must return 1 when a skipped wait completes',
    target:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);',
    replacement: '        skipped = state.skipping ? 0 : await state.delay(rem, op === 10);',
  },
  {
    id: 'w2l1s3.yeve-64-2-turn-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_eve.turn cmd:37.2.-1.*.64.2 cmd:38.2.-1.*.64.2 must store mode 2',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 2 || op === 9 ? 1 : 2,',
  },
  {
    id: 'w2l1s3.yeve-64-4-wait-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'y_eve.wait cmd:38.2.-1.*.64.4 must delay for and clear the one-shot event',
    target:
      '  if (op === 4 || op === 10) {\n    // intevent.wait (4) / wait_key (10) (0x67dd50): only waits/clears one-shot (mode=0) events;',
    replacement:
      '  if (op === 10) {\n    // intevent.wait (4) / wait_key (10) (0x67dd50): only waits/clears one-shot (mode=0) events;',
  },
  {
    id: 'w2l1s3.scalex-67-0-assignment',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale_x_eve.set cmd:37.2.-1.*.67.0 must store scale x in slot 0 and preserve slot 1',
    target:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement:
      '        object.scale = axisIdx === 0 ? [previousScale[1], target] : [target, previousScale[0]];',
  },
  {
    id: 'w2l1s3.scalex-67-5-check-expiry',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale_x_eve.check cmd:38.2.-1.*.67.5 must return 1 while the one-shot is active and 0 once expired',
    target: "    if (ev.mode === 0 && objectEventNowOf(state, excall) >= ev.endAt) {",
    replacement: "    if (ev.mode === 0 && objectEventNowOf(state, excall) < ev.endAt) {",
  },
  {
    id: 'w2l1s3.scaley-68-0-scale-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale_y_eve.set cmd:37.2.-1.*.68.0 cmd:65.-1.*.1.2.-1.*.68.0 cmd:38.2.-1.*.68.0 must take the scale-event path',
    target: '      const scale = command === 67 || command === 68;',
    replacement: '      const scale = command === 67;',
  },
  {
    id: 'w2l1s3.rotatez-71-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'rotate_z_eve.set cmd:38.2.-1.*.71.0 cmd:37.2.-1.*.71.0 must store the exact target in rotateZ',
    target: '      else if (command === 71) object.rotateZ = v;',
    replacement: '      else if (command === 71) object.rotateZ = v + 1;',
  },
  {
    id: 'w2l1s3.rotatez-71-4-wait-clear',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'rotate_z_eve.wait cmd:65.-1.*.1.2.-1.*.71.4 must delete the completed one-shot event',
    target:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);\n      }\n      events.delete(key);',
    replacement:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);\n      }',
  },
  {
    id: 'w2l1s3.treve-72-0-from-default',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.set cmd:38.2.-1.*.72.0 cmd:37.2.-1.*.72.0 cmd:65.0.-1.*.2.-1.*.72.0 cmd:49.-1.*.2.-1.*.72.0 must default the start transparency to the native 255',
    target: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);",
    replacement: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 0);",
  },
  {
    id: 'w2l1s3.treve-72-10-wait-key-skip',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.wait_key cmd:65.1.2.-1.*.72.10 cmd:38.2.-1.*.72.10 must return 1 when a skipped wait completes',
    target:
      '          skipped = state.skipping ? (event === 10 ? 1 : 0) : await state.delay(rem, event === 10);',
    replacement:
      '          skipped = state.skipping ? (event === 4 ? 1 : 0) : await state.delay(rem, event === 10);',
  },
  {
    id: 'w2l1s3.treve-72-2-turn-clear-opacity',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.turn cmd:37.2.-1.*.72.2 cmd:38.2.-1.*.72.2 must drop the one-shot opacity animation tuple',
    target:
      '    if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {\n      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.\n      object.opacity = undefined;',
    replacement:
      '    if (event === 3 || event === 1 || event === 8 || event === 9) {\n      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.\n      object.opacity = undefined;',
  },
  {
    id: 'w2l1s3.treve-72-4-clear-channel',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.wait cmd:38.2.-1.*.72.4 cmd:65.1.2.-1.*.72.4 cmd:65.0.-1.*.2.-1.*.72.4 cmd:49.-1.*.2.-1.*.72.4 must delete the completed ch:72 event',
    target:
      "        if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');",
    replacement: '        void 0;',
  },
  {
    id: 'w2l1s3.treve-72-7-set-real-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.set_real cmd:38.2.-1.*.72.7 cmd:37.2.-1.*.72.7 must use the canonical opacity-tuple path',
    target: "    if (\n      (event === 0 || event === 7) &&",
    replacement: "    if (\n      (event === 0 || event === 8) &&",
  },
  {
    id: 'w2l1s3.bright-75-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'bright_eve.set cmd:38.2.-1.*.75.0 must store colorProps.bright',
    target: '      else if (command === 75) (object.colorProps ??= {}).bright = v;',
    replacement: '      else if (command === 75) (object.colorProps ??= {}).dark = v;',
  },
  {
    id: 'w2l1s3.bright-75-10-wait-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'bright_eve.wait_key cmd:38.2.-1.*.75.10 must wait for and delete the one-shot mode-0 event',
    target: '    if (ev && ev.mode === 0) {',
    replacement: '    if (ev && ev.mode !== 0) {',
  },
  {
    id: 'w2l1s3.bright-75-2-turn-axes',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'bright_eve.turn cmd:38.2.-1.*.75.2 cmd:37.2.-1.*.75.2 must read start before target from args 0/1',
    target:
      '    const from = n(0) | 0;\n    const target = n(1) | 0;\n    const duration = n(2) | 0;\n    const waitDelay = n(3) | 0;\n    const easing = n(4) | 0;',
    replacement:
      '    const from = n(1) | 0;\n    const target = n(0) | 0;\n    const duration = n(2) | 0;\n    const waitDelay = n(3) | 0;\n    const easing = n(4) | 0;',
  },
  {
    id: 'w2l1s3.bright-75-3-end-gate',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'bright_eve.end cmd:38.2.-1.*.75.3 must delete the ch:75 event while preserving settled bright',
    target:
      '  if (op === 3) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    events.delete(key);',
    replacement:
      '  if (op === 6) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    events.delete(key);',
  },
  {
    id: 'w2l1s3.dark-76-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'dark_eve.set cmd:38.2.-1.*.76.0 cmd:65.-1.*.1.2.-1.*.76.0 must store colorProps.dark',
    target: '      else if (command === 76) (object.colorProps ??= {}).dark = v;',
    replacement: '      else if (command === 76) (object.colorProps ??= {}).bright = v;',
  },
  {
    id: 'w2l1s3.colorrate-83-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'color_rate_eve.set cmd:38.2.-1.*.83.0 must store colorProps.colorRate',
    target: '      else if (command === 83) (object.colorProps ??= {}).colorRate = v;',
    replacement: '      else if (command === 83) (object.colorProps ??= {}).bright = v;',
  },
  {
    id: 'w2l1s3.colorrate-83-2-turn-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'color_rate_eve.turn cmd:38.2.-1.*.83.2 must store mode 2 for turn events',
    target:
      '    events.set(key, {\n      mode: op === 1 || op === 8 ? 1 : 2,\n      from,\n      target,\n      duration,\n      delay: waitDelay,\n      easing,\n      started: now,\n      endAt: Infinity,',
    replacement:
      '    events.set(key, {\n      mode: op === 1 || op === 8 ? 1 : 1,\n      from,\n      target,\n      duration,\n      delay: waitDelay,\n      easing,\n      started: now,\n      endAt: Infinity,',
  },
  {
    id: 'w2l1s3.addr-84-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'add_r_eve.set cmd:38.2.-1.*.84.0 must store colorProps.addR',
    target: '      else if (command === 84) (object.colorProps ??= {}).addR = v;',
    replacement: '      else if (command === 84) (object.colorProps ??= {}).addG = v;',
  },
  {
    id: 'w2l1s3.addg-85-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'add_g_eve.set cmd:38.2.-1.*.85.0 must store colorProps.addG',
    target: '      else if (command === 85) (object.colorProps ??= {}).addG = v;',
    replacement: '      else if (command === 85) (object.colorProps ??= {}).addB = v;',
  },
  {
    id: 'w2l1s3.addb-86-0-setter',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'add_b_eve.set cmd:38.2.-1.*.86.0 must store colorProps.addB',
    target: '      else if (command === 86) (object.colorProps ??= {}).addB = v;',
    replacement: '      else if (command === 86) (object.colorProps ??= {}).addR = v;',
  },
  {
    id: 'w2l1s4.pattern-loop-90-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'pattern loop cmd:38.2.-1.*.90.1 cmd:37.2.-1.*.90.1 cmd:65.1.2.-1.*.90.1 must create a mode-1 loop event',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'w2l1s4.pattern-end-90-clears',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'pattern loop end cmd:65.1.2.-1.*.90.3 must delete the ch:90 event channel',
    target:
      '  if (op === 3) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    events.delete(key);\n    clearDomAnim();\n    return 0;\n  }',
    replacement:
      '  if (op === 3) {\n    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).\n    clearDomAnim();\n    return 0;\n  }',
  },
  {
    id: 'w2l1s4.all-eve-end-91-clears',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'object.all_eve.end cmd:38.2.-1.*.91.0 cmd:37.2.-1.*.91.0 must clear event channels on both stage pages',
    target: '  object.intEvents?.clear();',
    replacement: '  void object.intEvents;',
  },
  {
    id: 'w2l1s4.all-eve-check-91-2',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description: 'object.all_eve.check cmd:38.2.-1.*.91.2 must report active events with 1',
    target: '      if (op === 2) return Number(maxRem > 0);',
    replacement: '      if (op === 2) return Number(maxRem <= 0);',
  },
  {
    id: 'w2l1s4.child-string-param-104',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'object.set_string_param cmd:65.1.2.-1.*.93.-1.*.104 cmd:38.2.-1.*.93.-1.*.104 cmd:49.-1.*.2.-1.*.93.-1.*.104 must read outline color from argument 7',
    target:
      '  object.text.outlineColor = args.length >= 8 ? n(7) | 0 : defaults.fuchiColor;',
    replacement:
      '  object.text.outlineColor = args.length >= 8 ? n(6) | 0 : defaults.fuchiColor;',
  },
  {
    id: 'w2l1s4.xrep-child-set-offset-112-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child x_rep_eve set cmd:38.2.-1.*.93.-1.*.112.-1.*.0 cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.0 cmd:49.-1.*.2.-1.*.93.-1.*.112.-1.*.0 must settle the target offset',
    target: '    offsets[indexInList] = target;',
    replacement: '    offsets[indexInList] = offsets[indexInList] ?? 0;',
  },
  {
    id: 'w2l1s4.xrep-child-wait-112-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child x_rep_eve wait cmd:38.2.-1.*.93.-1.*.112.-1.*.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.4 must delay and clear the one-shot event',
    target: '    if (operation === 4 || operation === 10) {',
    replacement: '    if (operation === 10) {',
  },
  {
    id: 'w2l1s4.yrep-child-axis-113-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child y_rep_eve set cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.0 must target the y offset vector',
    target: "    const axis = command === 112 ? 'x' : 'y';",
    replacement: "    const axis = command === 112 ? 'y' : 'x';",
  },
  {
    id: 'w2l1s4.yrep-child-wait-skip-113-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child y_rep_eve wait cmd:38.2.-1.*.93.-1.*.113.-1.*.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.4 must await the remaining duration',
    target:
      '        skipped = state.skipping\n          ? operation === 10\n            ? 1\n            : 0\n          : await state.delay(effectiveRemaining, operation === 10);',
    replacement: '        skipped = 0;',
  },
  {
    id: 'w2l1s4.frame-action-child-start-115',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child frame_action_ch start cmd:38.2.-1.*.93.-1.*.115.-1.*.1 cmd:37.2.-1.*.93.-1.*.115.-1.*.1 must pass argument 1 as the callback command',
    target:
      '      if (op === 1 || op === 3) {\n        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[1] ?? \'\'),\n          args.slice(2),\n          op === 3,\n        );\n        return 0;\n      }',
    replacement:
      '      if (op === 1 || op === 3) {\n        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[0] ?? \'\'),\n          args.slice(2),\n          op === 3,\n        );\n        return 0;\n      }',
  },
  {
    id: 'w2l1s4.frame-action-child-resize-115-1',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child frame_action_ch resize cmd:37.2.-1.*.93.-1.*.115.1 cmd:38.2.-1.*.93.-1.*.115.1 must prune actions at channel >= new count',
    target: '        if (ch >= size) {',
    replacement: '        if (ch > size) {',
  },
  {
    id: 'w2l1s4.movie-child-create-120',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child movie create cmd:38.2.-1.*.93.-1.*.120 cmd:37.2.-1.*.93.-1.*.120 must start playback when not ready-only',
    target: '    if (!readyOnly) movie.play();',
    replacement: '    if (readyOnly) movie.play();',
  },
  {
    id: 'w2l1s4.movie-child-resume-126',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child movie resume cmd:38.2.-1.*.93.-1.*.126 cmd:37.2.-1.*.93.-1.*.126 must resume playback',
    target: '  object.movie?.play();',
    replacement: '  object.movie?.pause();',
  },
  {
    id: 'w2l1s4.weather-child-create-129',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child weather create cmd:38.2.-1.*.93.-1.*.129 cmd:37.2.-1.*.93.-1.*.129 must start in mode 0',
    target: "      weather: {\n        mode: 0,\n        params: {},\n        started:",
    replacement: "      weather: {\n        mode: 1,\n        params: {},\n        started:",
  },
  {
    id: 'w2l1s4.weather-child-mode-130',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child weather type A cmd:37.2.-1.*.93.-1.*.130 cmd:38.2.-1.*.93.-1.*.130 must set mode 1',
    target: '  weather.mode = command === 130 ? 1 : 2;',
    replacement: '  weather.mode = command === 130 ? 2 : 1;',
  },
  {
    id: 'w2l1s4.weather-child-named-bound-131',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child weather cmd:37.2.-1.*.93.-1.*.131 cmd:38.2.-1.*.93.-1.*.131 must bound named ids at 0x13 for type B and 0xe for type A',
    target: '  const maxNamedId = command === 130 ? 0xe : 0x13;',
    replacement: '  const maxNamedId = command === 130 ? 0x13 : 0xe;',
  },
  {
    id: 'w2l1s4.number-child-create-132',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child number create cmd:38.2.-1.*.93.-1.*.132 cmd:37.2.-1.*.93.-1.*.132 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.132 must store the number spec',
    target: '      number: spec,',
    replacement: '      number: undefined,',
  },
  {
    id: 'w2l1s4.number-child-value-133',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_number cmd:38.2.-1.*.93.-1.*.133 cmd:37.2.-1.*.93.-1.*.133 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.133 must read the value from argument 0',
    target: '    const nextVal = n(0) | 0;',
    replacement: '    const nextVal = n(1) | 0;',
  },
  {
    id: 'w2l1s4.number-child-param-keta-134',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_number_param cmd:38.2.-1.*.93.-1.*.134 cmd:37.2.-1.*.93.-1.*.134 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.134 must store ketaMax from argument 0',
    target: '      spec.ketaMax = nextKeta;',
    replacement: '      spec.ketaMax = nextKeta + 1;',
  },
  {
    id: 'w2l1s4.trrep-child-set-140',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child tr_rep_eve set cmd:38.2.-1.*.93.-1.*.140.-1.*.0 cmd:37.2.-1.*.93.-1.*.140.-1.*.0 must settle the target transparency slot',
    target: '      (v) => {\n        trs[slot] = v;\n      },',
    replacement: '      (v) => {\n        trs[slot] = v + 1;\n      },',
  },
  {
    id: 'w2l1s4.trrep-child-resize-prune-141',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child tr_rep resize cmd:37.2.-1.*.93.-1.*.141.2 must prune slot events at index >= new size',
    target:
      "      if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= size) object.intEvents?.delete(key);",
    replacement:
      "      if (key.startsWith('tr_rep:') && Number(key.slice(7)) > size) object.intEvents?.delete(key);",
  },
  {
    id: 'w2l1s4.source-clip-child-wait-157-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child source clip cmd:65.-1.*.1.2.-1.*.93.-1.*.157.4 must dispatch command 157 to source clip edge 3',
    target: '    const edge = command - 154;',
    replacement: '    const edge = command - 155;',
  },
  {
    id: 'w2l1s4.child-center-rep-159',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_center_rep cmd:38.2.-1.*.93.-1.*.159 cmd:37.2.-1.*.93.-1.*.159 must be dispatched by the center handler',
    target: '  if (command === 158 || command === 159) {',
    replacement: '  if (command === 158 || command === 160) {',
  },
  {
    id: 'w2l1s4.child-set-clip-160',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_clip cmd:38.2.-1.*.93.-1.*.160 cmd:49.-1.*.2.-1.*.93.-1.*.160 cmd:37.2.-1.*.93.-1.*.160 must store LTRB clip bounds in argument order',
    target:
      '    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement:
      '    object.clip = [Number(Boolean(n(0))), n(2) | 0, n(1) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'w2l1s4.child-source-clip-161',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_source_clip cmd:38.2.-1.*.93.-1.*.161 cmd:49.-1.*.2.-1.*.93.-1.*.161 cmd:37.2.-1.*.93.-1.*.161 must store the source clip enabled flag',
    target: '    object.sourceClipEnabled = Boolean(n(0));',
    replacement: '    object.sourceClipEnabled = !Boolean(n(0));',
  },
  {
    id: 'w2l1s4.child-load-gan-16777216',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child load_gan cmd:38.2.-1.*.93.-1.*.16777216 cmd:65.-1.*.1.2.-1.*.93.-1.*.16777216 cmd:65.-1.*.2.2.-1.*.93.-1.*.16777216 must store the GAN filename from argument 0',
    target: "  object.gan = {file: String(args[0] ?? '')};",
    replacement: "  object.gan = {file: String(args[1] ?? '')};",
  },
  {
    id: 'w2l1s4.child-cut-count-169',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child get_cut_count cmd:65.-1.*.1.2.-1.*.93.-1.*.169 cmd:65.-1.*.2.2.-1.*.93.-1.*.169 must return the graphic cut count',
    target: '      ? state.display.graphicCutCount(object.name)\n      : 0;',
    replacement: '      ? 0\n      : 0;',
  },
  {
    id: 'w2l1s4.child-type-query-174',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child require_type cmd:38.2.-1.*.93.-1.*.174 must return 0 for a missing nested slot',
    target:
      '  if (command === 174) {\n    // Siglus 1.1.134.0 tests the type field with SETNZ at 0x557448.\n    const existing = page.get(id!);\n    if (!existing) return 0;',
    replacement:
      '  if (command === 174) {\n    // Siglus 1.1.134.0 tests the type field with SETNZ at 0x557448.\n    const existing = page.get(id!);\n    if (!existing) return 1;',
  },
  {
    id: 'w2l1s5.size-width-swap-24',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'size width cmd:65.1.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.24 cmd:37.2.-1.*.93.-1.*.24 must read frame.width for command 24',
    target: '    return (command === 24 ? frame?.width : frame?.height) ?? 0;',
    replacement: '    return (command === 24 ? frame?.height : frame?.width) ?? 0;',
  },
  {
    id: 'w2l1s5.size-height-rect-gate-25',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'size height cmd:38.2.-1.*.93.-1.*.25 cmd:37.2.-1.*.93.-1.*.25 cmd:65.-1.*.1.2.-1.*.93.-1.*.25 must return 0 for rect type 1 objects',
    target: '    if (object.type === 1 || object.type === 7) return 0;',
    replacement: '    if (object.type === 7) return 0;',
  },
  {
    id: 'w2l1s5.button-call-arg-26',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'button call cmd:38.2.-1.*.93.-1.*.26 cmd:37.2.-1.*.93.-1.*.26 must store the call command name from argument 0',
    target: "  const cmdName = String(args[0] ?? '');",
    replacement: "  const cmdName = String(args[1] ?? '');",
  },
  {
    id: 'w2l1s5.free-child-delete-35',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'init/free cmd:65.-1.*.1.2.-1.*.93.-1.*.35 cmd:37.2.-1.*.93.-1.*.35 cmd:49.-1.*.2.-1.*.93.-1.*.35 cmd:65.1.2.-1.*.93.-1.*.35 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.35 must drop the addressed child slot',
    target:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);',
    replacement:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    void id;',
  },
  {
    id: 'w2l1s5.free-resource-type-36',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'free resource cmd:38.2.-1.*.93.-1.*.36 cmd:65.1.2.-1.*.93.-1.*.36 must reset the resource type to 0',
    target: '  object.type = 0;',
    replacement: '  object.type = 3;',
  },
  {
    id: 'w2l1s5.create-child-type-38',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'create child cmd:65.1.2.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.38 cmd:37.2.-1.*.93.-1.*.38 cmd:65.-1.*.1.2.-1.*.93.-1.*.38 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 cmd:65.-1.*.2.2.-1.*.93.-1.*.38 must create type 2 graphic objects',
    target: '    page.set(id!, {\n      type: 2,\n      name,\n      frames,',
    replacement: '    page.set(id!, {\n      type: 1,\n      name,\n      frames,',
  },
  {
    id: 'w2l1s5.create-text-value-39',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'create text cmd:49.-1.*.2.-1.*.93.-1.*.39 must store argument 0 as the text value',
    target: "        value: String(args[0] ?? ''),",
    replacement: "        value: String(args[1] ?? ''),",
  },
  {
    id: 'w2l1s5.rect-green-wrap-40',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'create rect cmd:38.2.-1.*.93.-1.*.40 cmd:65.-1.*.1.2.-1.*.93.-1.*.40 cmd:65.0.-1.*.2.-1.*.93.-1.*.40 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.40 must wrap the green color byte modulo 256',
    target: '    const g = n(5) & 0xff;',
    replacement: '    const g = n(5);',
  },
  {
    id: 'w2l1s5.copy-self-guard-41',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'copy cmd:38.2.-1.*.93.-1.*.41 cmd:37.2.-1.*.93.-1.*.41 must drop the target on a self-copy',
    target: '    if (object && object !== page.get(id!)) {',
    replacement: '    if (object) {',
  },
  {
    id: 'w2l1s5.set-button-groupno-42',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set button cmd:65.2.2.-1.*.93.-1.*.42 cmd:65.0.-1.*.2.-1.*.93.-1.*.42 cmd:65.-1.*.1.2.-1.*.93.-1.*.42 cmd:37.2.-1.*.93.-1.*.42 must store the raw group number from argument 1',
    target: '    groupNo: n(1) | 0,',
    replacement: '    groupNo: (n(1) | 0) + 1,',
  },
  {
    id: 'w2l1s5.set-pos-z-arg-48',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'set pos cmd:65.-1.*.2.2.-1.*.93.-1.*.48 cmd:65.-1.*.1.2.-1.*.93.-1.*.48 cmd:65.1.2.-1.*.93.-1.*.48 cmd:38.2.-1.*.93.-1.*.48 cmd:65.0.-1.*.2.-1.*.93.-1.*.48 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.48 must store z from argument 2',
    target: '    const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: '    const nextZ = args.length >= 3 ? n(1) | 0 : object.z;',
  },
  {
    id: 'w2l1s5.x-eve-excall-from-51-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x eve set cmd:38.2.-1.*.93.-1.*.51.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.51.0 cmd:65.1.2.-1.*.93.-1.*.51.0 cmd:37.2.-1.*.93.-1.*.51.0 must read the explicit from value from argument 4',
    target: "      if (path[0] === 65 && command === 51 && args.length >= 2) {\n        object.horizontalMotion = {\n          from,",
    replacement: "      if (path[0] === 65 && command === 51 && args.length >= 2) {\n        object.horizontalMotion = {\n          from: 0,",
  },
  {
    id: 'w2l1s5.x-eve-wait-51-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x eve wait cmd:65.-1.*.1.2.-1.*.93.-1.*.51.4 must delay for positive remaining time',
    target:
      '      if (rem > 0) {\n        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);\n      }',
    replacement:
      '      if (rem < 0) {\n        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);\n      }',
  },
  {
    id: 'w2l1s5.frame-action-start-gate-52-1',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame action start cmd:38.2.-1.*.93.-1.*.52.1 cmd:65.1.2.-1.*.93.-1.*.52.1 cmd:37.2.-1.*.93.-1.*.52.1 must dispatch on path length index + 4',
    target: '  if (command === 52 && path.length === index + 4) {',
    replacement: '  if (command === 52 && path.length === index + 5) {',
  },
  {
    id: 'w2l1s5.frame-action-end-path-52-2',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame action end cmd:65.1.2.-1.*.93.-1.*.52.2 cmd:38.2.-1.*.93.-1.*.52.2 must end the action at the full object path including command 52',
    target:
      '  if (command === 52 && path.length === index + 4) {\n    const faPath = path.slice(0, index + 3);',
    replacement:
      '  if (command === 52 && path.length === index + 4) {\n    const faPath = path.slice(0, index + 2);',
  },
  {
    id: 'w2l1s5.frame-action-real-flag-52-3',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'frame action start_real cmd:38.2.-1.*.93.-1.*.52.3 must pass realTime=true for op 3',
    target:
      "        String(args[1] ?? ''),\n        args.slice(2),\n        op === 3,\n      );\n      return 0;\n    }\n    return undefined;\n  }\n  return SIGLUS_OBJECT_EVENT_UNHANDLED;",
    replacement:
      "        String(args[1] ?? ''),\n        args.slice(2),\n        false,\n      );\n      return 0;\n    }\n    return undefined;\n  }\n  return SIGLUS_OBJECT_EVENT_UNHANDLED;",
  },
  {
    id: 'w2l1s5.change-file-pattern-53',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'change file cmd:38.2.-1.*.93.-1.*.53 cmd:65.-1.*.1.2.-1.*.93.-1.*.53 cmd:65.2.2.-1.*.93.-1.*.53 cmd:37.2.-1.*.93.-1.*.53 must reload the stored pattern frame',
    target:
      '      object.frames[pattern] = await state.display.objectGraphic(name, pattern);',
    replacement:
      '      object.frames[0] = await state.display.objectGraphic(name, 0);',
  },
  {
    id: 'w2l1s5.xrep-resize-zero-54-2',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'x rep resize cmd:49.-1.*.2.-1.*.93.-1.*.54.2 cmd:37.2.-1.*.93.-1.*.54.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.54.2 cmd:65.0.-1.*.2.-1.*.93.-1.*.54.2 must clamp a non-positive count to zero',
    target: '    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;',
    replacement: '    const length = Math.max(1, n(0) | 0);\n    offsets.length = length;',
  },
  {
    id: 'w2l1s5.reset-button-61',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'reset button cmd:38.2.-1.*.93.-1.*.61 must clear the child button record fields',
    target: '    siglusResetObjectButton(object);',
    replacement: '    void object;',
  },
  {
    id: 'w2l1s5.file-name-missing-62',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'get file name cmd:38.2.-1.*.93.-1.*.62 cmd:37.2.-1.*.93.-1.*.62 must return an empty string when the parent is missing',
    target: "    return path.at(-1) === 62 ? '' : 0;",
    replacement: '    return 0;',
  },
  {
    id: 'w2l1s5.yrep-resize-axis-63-2',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y rep resize cmd:65.-1.*.1.2.-1.*.93.-1.*.63.2 cmd:65.0.-1.*.2.-1.*.93.-1.*.63.2 cmd:37.2.-1.*.93.-1.*.63.2 cmd:65.-1.*.2.2.-1.*.93.-1.*.63.2 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.63.2 cmd:49.-1.*.2.-1.*.93.-1.*.63.2 must resize the y position-offset vector',
    target:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;",
    replacement:
      "  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {\n    const axis = command === 54 ? 'x' : command === 63 ? 'z' : 'z';\n    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);\n    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;",
  },
  {
    id: 'w2l1s5.yeve-from-x-64-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y eve set cmd:37.2.-1.*.93.-1.*.64.0 must default the event start value from the y axis',
    target: "      } = parseIntEventSetArgs(args, named, () => (scale ? previousScale[axisIdx] : object[axis]));",
    replacement: "      } = parseIntEventSetArgs(args, named, () => (scale ? previousScale[axisIdx] : object.x));",
  },
  {
    id: 'w2l1s5.yeve-end-mirror-64-3',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y eve end cmd:38.2.-1.*.93.-1.*.64.3 must delete the y position mirror, not the x mirror',
    target:
      '      } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;',
    replacement:
      '      } else if (command === 64 && object.positionEvents) delete object.positionEvents.x;',
  },
  {
    id: 'w2l1s5.yeve-wait-skippable-64-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y eve wait cmd:38.2.-1.*.93.-1.*.64.4 must await a non-skippable delay',
    target:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);',
    replacement:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, true);',
  },
  {
    id: 'w2l1s5.yeve-check-expiry-64-5',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'y eve check cmd:38.2.-1.*.93.-1.*.64.5 must report 1 while the one-shot event has not expired',
    target: "    if (ev.mode === 0 && objectEventNowOf(state, excall) >= ev.endAt) {",
    replacement: "    if (ev.mode === 0 && objectEventNowOf(state, excall) <= ev.endAt) {",
  },
  {
    id: 'w2l1s5.scalex-axis-index-67-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale x eve set cmd:37.2.-1.*.93.-1.*.67.0 cmd:38.2.-1.*.93.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 cmd:49.-1.*.2.-1.*.93.-1.*.67.0 must write scale slot 0',
    target: "      const axisIdx = axis === 'x' ? 0 : 1;",
    replacement: "      const axisIdx = axis === 'x' ? 1 : 0;",
  },
  {
    id: 'w2l1s5.scalex-wait-mirror-67-4',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale x eve wait cmd:65.-1.*.1.2.-1.*.93.-1.*.67.4 cmd:49.-1.*.2.-1.*.93.-1.*.67.4 must clear the x scale mirror',
    target:
      "    else if (key === 'ch:67' && object.scaleEvents) delete object.scaleEvents.x;",
    replacement:
      "    else if (key === 'ch:67' && object.scaleEvents) delete object.scaleEvents.y;",
  },
  {
    id: 'w2l1s5.scaley-previous-scale-68-0',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale y eve set cmd:65.-1.*.1.2.-1.*.93.-1.*.68.0 must preserve the previous x scale when writing slot 1',
    target: '      const previousScale = object.scale ?? ([1000, 1000] as const);',
    replacement: '      const previousScale = [0, 0] as const;',
  },
  {
    id: 'w2l1s6.scaley-68-4-wait-mirror',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'scale_y_eve wait cmd:65.-1.*.1.2.-1.*.93.-1.*.68.4 must clear the y scale mirror event',
    target:
      "    else if (key === 'ch:68' && object.scaleEvents) delete object.scaleEvents.y;",
    replacement:
      "    else if (key === 'ch:68' && object.scaleEvents) delete object.scaleEvents.x;",
  },
  {
    id: 'w2l1s6.rotatez-71-1-loop-mode',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'rotate_z_eve loop cmd:37.2.-1.*.93.-1.*.71.1 must store mode 1, not turn mode 2',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'w2l1s6.treve-72-0-from-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.set cmd:65.0.-1.*.2.-1.*.93.-1.*.72.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.72.0 cmd:49.-1.*.2.-1.*.93.-1.*.72.0 cmd:37.2.-1.*.93.-1.*.72.0 must default the start transparency to native 255',
    target: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);",
    replacement: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 0);",
  },
  {
    id: 'w2l1s6.treve-72-10-wait-key-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.wait_key cmd:65.1.2.-1.*.93.-1.*.72.10 cmd:38.2.-1.*.93.-1.*.72.10 must return 1 when a skipped wait completes',
    target:
      '          skipped = state.skipping ? (event === 10 ? 1 : 0) : await state.delay(rem, event === 10);',
    replacement:
      '          skipped = state.skipping ? (event === 4 ? 1 : 0) : await state.delay(rem, event === 10);',
  },
  {
    id: 'w2l1s6.treve-72-2-turn-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.turn cmd:38.2.-1.*.93.-1.*.72.2 must drop the one-shot opacity animation tuple',
    target:
      '    if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {',
    replacement:
      '    if (event === 3 || event === 1 || event === 8 || event === 9) {',
  },
  {
    id: 'w2l1s6.treve-72-4-wait-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.wait cmd:65.1.2.-1.*.93.-1.*.72.4 cmd:49.-1.*.2.-1.*.93.-1.*.72.4 must delete the completed ch:72 event',
    target:
      "        if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');",
    replacement: '        void 0;',
  },
  {
    id: 'w2l1s6.treve-72-7-set-real-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'tr_eve.set_real cmd:37.2.-1.*.93.-1.*.72.7 must use the canonical opacity-tuple path',
    target: "    if (\n      (event === 0 || event === 7) &&",
    replacement: "    if (\n      (event === 0 || event === 8) &&",
  },
  {
    id: 'w2l1s6.bright-75-0-setter-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'bright_eve.set cmd:38.2.-1.*.93.-1.*.75.0 must store colorProps.bright, not dark',
    target: '      else if (command === 75) (object.colorProps ??= {}).bright = v;',
    replacement: '      else if (command === 75) (object.colorProps ??= {}).dark = v;',
  },
  {
    id: 'w2l1s6.bright-75-2-turn-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'bright_eve.turn cmd:38.2.-1.*.93.-1.*.75.2 must read start before target from args 0/1',
    target:
      '    const from = n(0) | 0;\n    const target = n(1) | 0;\n    const duration = n(2) | 0;\n    const waitDelay = n(3) | 0;\n    const easing = n(4) | 0;',
    replacement:
      '    const from = n(1) | 0;\n    const target = n(0) | 0;\n    const duration = n(2) | 0;\n    const waitDelay = n(3) | 0;\n    const easing = n(4) | 0;',
  },
  {
    id: 'w2l1s6.dark-76-4-wait-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'dark_eve.wait cmd:65.-1.*.1.2.-1.*.93.-1.*.76.4 must await a non-skippable delay and clear the ch:76 event',
    target:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);',
    replacement:
      '        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, true);',
  },
  {
    id: 'w2l1s6.colorrate-83-2-turn-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'color_rate_eve.turn cmd:38.2.-1.*.93.-1.*.83.2 must store mode 2 for turn events',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 1 : 1,',
  },
  {
    id: 'w2l1s6.colorrate-83-4-wait-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'color_rate_eve.wait cmd:38.2.-1.*.93.-1.*.83.4 must delete the completed ch:83 event after delaying',
    target:
      '      events.delete(key);\n      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
    replacement:
      '      clearDomAnim();\n      return op === 10 ? Number(Boolean(skipped)) : 0;',
  },
  {
    id: 'w2l1s6.pattern-90-0-setter-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'pattern_eve.set cmd:38.2.-1.*.93.-1.*.90.0 must store the requested pattern',
    target: '      else if (command === 90) object.pattern = v;',
    replacement: '      else if (command === 90) object.pattern = v + 1;',
  },
  {
    id: 'w2l1s6.pattern-90-1-loop-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'pattern_eve.loop cmd:37.2.-1.*.93.-1.*.90.1 cmd:38.2.-1.*.93.-1.*.90.1 must create a mode-1 loop event preserving base pattern',
    target: '  if (op === 1 || op === 8 || op === 2 || op === 9) {',
    replacement: '  if (op === 2 || op === 8 || op === 9) {',
  },
  {
    id: 'w2l1s6.text-104-outline-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'object.set_string_param cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.104 cmd:38.2.-1.*.93.-1.*.93.-1.*.104 must read outline color from argument 7',
    target:
      '  object.text.outlineColor = args.length >= 8 ? n(7) | 0 : defaults.fuchiColor;',
    replacement:
      '  object.text.outlineColor = args.length >= 8 ? n(6) | 0 : defaults.fuchiColor;',
  },
  {
    id: 'w2l1s6.yrep-113-0-axis-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested y_rep_eve.set cmd:65.1.2.-1.*.93.-1.*.93.-1.*.113.-1.*.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.113.-1.*.0 must target the y offset vector',
    target: "    const axis = command === 112 ? 'x' : 'y';",
    replacement: "    const axis = command === 112 ? 'y' : 'x';",
  },
  {
    id: 'w2l1s6.yrep-113-3-end-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested y_rep_eve.end cmd:38.2.-1.*.93.-1.*.93.-1.*.113.-1.*.3 must delete the slot event preserving the settled offset',
    target:
      '    if (operation === 3) {\n      object.offsetEvents?.[axis]?.delete(indexInList);\n      return 0;\n    }',
    replacement: '    if (operation === 3) {\n      return 0;\n    }',
  },
  {
    id: 'w2l1s6.frame-action-115-1-nested',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested frame_action_ch start cmd:38.2.-1.*.93.-1.*.93.-1.*.115.-1.*.1 must pass argument 1 as the callback command',
    target:
      '      if (op === 1 || op === 3) {\n        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[1] ?? \'\'),\n          args.slice(2),\n          op === 3,\n        );\n        return 0;\n      }',
    replacement:
      '      if (op === 1 || op === 3) {\n        await startFrameActionOf(\n          state,\n          faPath,\n          scene,\n          n(0),\n          String(args[0] ?? \'\'),\n          args.slice(2),\n          op === 3,\n        );\n        return 0;\n      }',
  },
  {
    id: 'w2l1s6.frame-action-115-2-nested',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested frame_action_ch end cmd:38.2.-1.*.93.-1.*.93.-1.*.115.-1.*.2 must end the registered nested frame action',
    target:
      '      if (op === 2) {\n        await endFrameActionOf(state, faPath);\n        return 0;\n      }',
    replacement: '      if (op === 2) {\n        return 0;\n      }',
  },
  {
    id: 'w2l1s6.number-132-type-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested number create cmd:65.2.2.-1.*.93.-1.*.93.-1.*.132 cmd:37.2.-1.*.93.-1.*.93.-1.*.132 must create a type-5 number object',
    target: '      type: 5,',
    replacement: '      type: 2,',
  },
  {
    id: 'w2l1s6.number-133-value-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_number cmd:65.2.2.-1.*.93.-1.*.93.-1.*.133 cmd:37.2.-1.*.93.-1.*.93.-1.*.133 must store argument 0 as the digit value',
    target: '      spec.value = nextVal;',
    replacement: '      spec.value = nextVal + 1;',
  },
  {
    id: 'w2l1s6.number-134-param-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_number_param cmd:65.2.2.-1.*.93.-1.*.93.-1.*.134 cmd:37.2.-1.*.93.-1.*.93.-1.*.134 must store the spacing parameters with the requested values',
    target: '      spec.space = nextSpace;',
    replacement: '      spec.space = nextSpace + 1;',
  },
  {
    id: 'w2l1s6.source-clip-161-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_source_clip cmd:38.2.-1.*.93.-1.*.93.-1.*.161 must store LTRB sourceClipBounds in argument order',
    target:
      '    object.sourceClipBounds = [n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];',
    replacement:
      '    object.sourceClipBounds = [n(2) | 0, n(1) | 0, n(3) | 0, n(4) | 0];',
  },
  {
    id: 'w2l1s6.load-gan-16777216-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested load_gan cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.16777216 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.16777216 must store the GAN filename from argument 0',
    target: "  object.gan = {file: String(args[0] ?? '')};",
    replacement: "  object.gan = {file: String(args[1] ?? '')};",
  },
  {
    id: 'w2l1s6.start-gan-16777217-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested start_gan cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.16777217 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.16777217 must store the requested sequence dword',
    target: '    sequence: argNumber(args, 0) | 0,',
    replacement: '    sequence: (argNumber(args, 0) | 0) + 1,',
  },
  {
    id: 'w2l1s6.alpha-test-175-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_button_alpha_test cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.175 cmd:38.2.-1.*.93.-1.*.93.-1.*.175 must store the raw int32 argument',
    target: '  object.alphaTest = argNumber(args, 0) | 0;',
    replacement: '  object.alphaTest = (argNumber(args, 0) | 0) + 1;',
  },
  {
    id: 'w2l1s6.size-height-25-93',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested size height cmd:38.2.-1.*.93.-1.*.93.-1.*.25 must return frame height for 0/1-arg queries and 0 for the >=2 arg overload',
    target: '    if (args.length >= 2) return 0;',
    replacement: '    if (args.length >= 3) return 0;',
  },
  {
    id: 'w2l1s7.button-call-26-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_button_call cmd:38.2.-1.*.93.-1.*.93.-1.*.26 must store the command name in object.buttonCall',
    target: 'object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;',
    replacement: "object.buttonCall = cmdName ? {scene, command: ''} : undefined;",
  },
  {
    id: 'w2l1s7.init-35-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested init cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.35 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.35 cmd:37.2.-1.*.93.-1.*.93.-1.*.35 must drop the addressed depth-3 object',
    target: `  if (command === 35) {
    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,
    // then init_param(0)); the TS slot is dropped wholesale.
    page.delete(id!);
    clearObjectFrameActionsOf(state, objectPath);
    return 0;
  }`,
    replacement: `  if (command === 35) {
    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,
    // then init_param(0)); the TS slot is dropped wholesale.
    clearObjectFrameActionsOf(state, objectPath);
    return 0;
  }`,
  },
  {
    id: 'w2l1s7.create-38-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested create cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.38 cmd:37.2.-1.*.93.-1.*.93.-1.*.38 must create a type-2 object at the requested pattern',
    target: `    const pattern = n(4) | 0;
    const frames = [];
    frames[pattern] = await state.display.objectGraphic(name, pattern);
    page.set(id!, {
      type: 2,`,
    replacement: `    const pattern = n(3) | 0;
    const frames = [];
    frames[pattern] = await state.display.objectGraphic(name, pattern);
    page.set(id!, {
      type: 2,`,
  },
  {
    id: 'w2l1s7.create-rect-40-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested create_rect cmd:38.2.-1.*.93.-1.*.93.-1.*.40 must compute width as right-left and height as bottom-top',
    target: `    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);`,
    replacement: `    const width = Math.max(0, left - right);
    const height = Math.max(0, bottom - top);`,
  },
  {
    id: 'w2l1s7.copy-41-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested copy cmd:37.2.-1.*.93.-1.*.93.-1.*.41 cmd:38.2.-1.*.93.-1.*.93.-1.*.41 must deep-copy the source object',
    target: '      const copy = copyObjectOf(state, object);',
    replacement: '      const copy = object;',
  },
  {
    id: 'w2l1s7.set-button-42-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_button cmd:38.2.-1.*.93.-1.*.93.-1.*.42 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.42 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.42 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.42 must add the EXCALL group offset on EXCALL aliases only',
    target: '    group: (excall ? 100_000 : 0) + (n(1) | 0),',
    replacement: '    group: (excall ? 0 : 100_000) + (n(1) | 0),',
  },
  {
    id: 'w2l1s7.set-pos-48-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_pos cmd:38.2.-1.*.93.-1.*.93.-1.*.48 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.48 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.48 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.48 cmd:37.2.-1.*.93.-1.*.93.-1.*.48 must store z from argument 2 in the 3-arg form',
    target: '    const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: '    const nextZ = args.length >= 3 ? n(1) | 0 : object.z;',
  },
  {
    id: 'w2l1s7.set-scale-49-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_scale cmd:37.2.-1.*.93.-1.*.93.-1.*.49 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.49 cmd:38.2.-1.*.93.-1.*.93.-1.*.49 must store scale x/y in argument order',
    target: `  } else if (command === 49) {
    object.scale = [n(0) | 0, n(1) | 0];
    if (args.length >= 3) object.scaleZ = n(2) | 0;`,
    replacement: `  } else if (command === 49) {
    object.scale = [n(1) | 0, n(0) | 0];
    if (args.length >= 3) object.scaleZ = n(2) | 0;`,
  },
  {
    id: 'w2l1s7.x-eve-set-51-0-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested x_eve set cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.0 must take the EXCALL horizontalMotion branch',
    target: "      if (path[0] === 65 && command === 51 && args.length >= 2) {",
    replacement: "      if (path[0] === 65 && command === 52 && args.length >= 2) {",
  },
  {
    id: 'w2l1s7.x-eve-wait-51-4-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested x_eve wait cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.4 must delay and clear the horizontalMotion mirror',
    target: `      events.delete(key);
      clearDomAnim();
      return op === 10 ? Number(Boolean(skipped)) : 0;`,
    replacement: `      events.delete(key);
      return op === 10 ? Number(Boolean(skipped)) : 0;`,
  },
  {
    id: 'w2l1s7.frame-action-end-52-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested frame_action end cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.2 must end the registered frame action and fire the VM callback',
    target: "    const faPath = path.slice(0, index + 3);\n    const op = path[index + 3];\n    if (op === 1 && args[1] === '$sys_change_mark') {\n      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: objectEventNowOf(state, path[0] === 65),\n        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),\n      };\n      markObjectsDirtyOf(state, path);\n      return 0;\n    }\n    if (op === 2) {\n      await endFrameActionOf(state, faPath);\n      return 0;\n    }",
    replacement: "    const faPath = path.slice(0, index + 3);\n    const op = path[index + 3];\n    if (op === 1 && args[1] === '$sys_change_mark') {\n      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: objectEventNowOf(state, path[0] === 65),\n        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),\n      };\n      markObjectsDirtyOf(state, path);\n      return 0;\n    }\n    if (op === 2) {\n      return 0;\n    }",
  },
  {
    id: 'w2l1s7.frame-action-start-real-52-3-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested frame_action start_real cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.3 must start the frame action with realTime=true',
    target: "  if (command === 52 && path.length === index + 4) {\n    const faPath = path.slice(0, index + 3);\n    const op = path[index + 3];\n    if (op === 1 && args[1] === '$sys_change_mark') {\n      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: objectEventNowOf(state, path[0] === 65),\n        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),\n      };\n      markObjectsDirtyOf(state, path);\n      return 0;\n    }\n    if (op === 2) {\n      await endFrameActionOf(state, faPath);\n      return 0;\n    }\n    if (op === 4) return isFrameActionEndingOf(state, faPath);\n    if (op === 1 || op === 3) {\n      await startFrameActionOf(\n        state,\n        faPath,\n        scene,\n        n(0),\n        String(args[1] ?? ''),\n        args.slice(2),\n        op === 3,\n      );\n      return 0;\n    }",
    replacement: "  if (command === 52 && path.length === index + 4) {\n    const faPath = path.slice(0, index + 3);\n    const op = path[index + 3];\n    if (op === 1 && args[1] === '$sys_change_mark') {\n      object.patternCycle = {\n        count: 11,\n        duration: 1000,\n        started: objectEventNowOf(state, path[0] === 65),\n        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),\n      };\n      markObjectsDirtyOf(state, path);\n      return 0;\n    }\n    if (op === 2) {\n      await endFrameActionOf(state, faPath);\n      return 0;\n    }\n    if (op === 4) return isFrameActionEndingOf(state, faPath);\n    if (op === 1 || op === 3) {\n      await startFrameActionOf(\n        state,\n        faPath,\n        scene,\n        n(0),\n        String(args[1] ?? ''),\n        args.slice(2),\n        op === 1,\n      );\n      return 0;\n    }",
  },
  {
    id: 'w2l1s7.x-rep-resize-54-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested x_rep resize cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.54.2 must honor the requested offset count',
    target: '    const length = Math.max(0, n(0) | 0);\n    offsets.length = length;',
    replacement: '    const length = Math.max(0, (n(0) | 0) - 1);\n    offsets.length = length;',
  },
  {
    id: 'w2l1s7.file-name-62-93',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested get_file_name cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.62 cmd:38.2.-1.*.93.-1.*.93.-1.*.62 must return the object file name',
    target: "  if (command === 62) return object?.name ?? '';",
    replacement: "  if (command === 62) return object?.name ? 'renamed' : '';",
  },
  {
    id: 'w2l1s7.y-rep-resize-63-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested y_rep resize cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.63.2 must size the y offset vector, not x',
    target: `  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {
    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';`,
    replacement: `  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {
    const axis = command === 54 ? 'x' : command === 63 ? 'x' : 'z';`,
  },
  {
    id: 'w2l1s7.y-eve-set-64-0-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested y_eve set cmd:37.2.-1.*.93.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.64.0 must store the y position event',
    target: "      const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "      const axis = command === 51 || command === 67 || command === 64 ? 'x' : 'y';",
  },
  {
    id: 'w2l1s7.scale-x-turn-67-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested scale_x_eve turn cmd:38.2.-1.*.93.-1.*.93.-1.*.67.2 must clear the x scale event and preserve scale_x',
    target:
      '      else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;',
    replacement:
      '      else if (command === 67 && object.scaleEvents) delete object.scaleEvents.y;',
  },
  {
    id: 'w2l1s7.scale-y-turn-68-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested scale_y_eve turn cmd:38.2.-1.*.93.-1.*.93.-1.*.68.2 must clear the y scale event and preserve scale_y',
    target:
      '      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;',
    replacement:
      '      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.x;',
  },
  {
    id: 'w2l1s7.rotate-z-set-71-0-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested rotate_z_eve set cmd:38.2.-1.*.93.-1.*.93.-1.*.71.0 must store the target angle in rotateZ',
    target: '      else if (command === 71) object.rotateZ = v;',
    replacement: '      else if (command === 71) object.rotateZ = v + 1;',
  },
  {
    id: 'w2l1s7.rotate-z-loop-71-1-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested rotate_z_eve loop cmd:38.2.-1.*.93.-1.*.93.-1.*.71.1 must store loop mode 1 and preserve base rotateZ',
    target: '      mode: op === 1 || op === 8 ? 1 : 2,',
    replacement: '      mode: op === 1 || op === 8 ? 2 : 1,',
  },
  {
    id: 'w2l1s7.tr-eve-set-72-0-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested tr_eve set cmd:65.1.2.-1.*.93.-1.*.93.-1.*.72.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.72.0 must default from to the current transparency (255)',
    target: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 255);",
    replacement: "      } = parseIntEventSetArgs(args, named, () => object.transparency ?? 0);",
  },
  {
    id: 'w2l1s7.bright-turn-75-2-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested bright turn cmd:38.2.-1.*.93.-1.*.93.-1.*.75.2 must store arg1 as the target with loop mode 2',
    target: `    const from = n(0) | 0;
    const target = n(1) | 0;`,
    replacement: `    const from = n(0) | 0;
    const target = n(0) | 0;`,
  },
  {
    id: 'w2l1s7.bright-end-75-3-93',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested bright end cmd:38.2.-1.*.93.-1.*.93.-1.*.75.3 must delete the bright intEvent and preserve the settled bright property',
    target: `  if (op === 3) {
    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).
    events.delete(key);
    clearDomAnim();
    return 0;
  }`,
    replacement: `  if (op === 3) {
    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).
    clearDomAnim();
    return 0;
  }`,
  },
  {
    id: 'w2l1s7.string-param-104-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_string_param cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104 must store shadowMode from argument 6',
    target: '  object.text.shadowMode = longForm ? n(6) | 0 : -1;',
    replacement: '  object.text.shadowMode = longForm ? n(5) | 0 : -1;',
  },
  {
    id: 'w2l1s7.create-thumb-116-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested create_save_thumb cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.116 must load the saved thumbnail frame',
    target: '    const thumbnail = save?.thumbnail;',
    replacement: '    const thumbnail = undefined;',
  },
  {
    id: 'w2l1s7.create-number-132-93',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested create_number cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.132 must create a type-5 number object with a loaded frame',
    target: '    const frame = await state.display.numberGraphic(name, spec);',
    replacement: '    const frame = undefined;',
  },
  {
    id: 'w2l1s7.set-number-133-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_number cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.133 must store argument 0 as the digit value',
    target: '      spec.value = nextVal;',
    replacement: '      spec.value = nextVal + 1;',
  },
  {
    id: 'w2l1s7.set-number-param-134-93',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested set_number_param cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.134 must store the spacing parameters with the requested values',
    target: '      spec.space = nextSpace;',
    replacement: '      spec.space = nextSpace + 1;',
  },
  {
    id: 'w2l1s8.center-rep-159',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep center_rep cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 must store object.centerRep rather than object.center',
    target:
      '    } else {\n      object.centerRep = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;\n    }',
    replacement:
      '    } else {\n      object.center = center;\n      if (args.length >= 3) object.centerRepZ = n(2) | 0;\n    }',
  },
  {
    id: 'w2l1s8.width-height-25',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep height cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 must return frame height, not width',
    target: '    return (command === 24 ? frame?.width : frame?.height) ?? 0;',
    replacement: '    return (command === 24 ? frame?.height : frame?.width) ?? 0;',
  },
  {
    id: 'w2l1s8.button-call-26',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep set_button_call cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.26 must clear buttonCall on an empty command name',
    target: '  object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;',
    replacement: '  object.buttonCall = {scene, command: cmdName};',
  },
  {
    id: 'w2l1s8.free-init-35',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep free cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 must delete the addressed slot',
    target:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    page.delete(id!);\n    clearObjectFrameActionsOf(state, objectPath);',
    replacement:
      '    // then init_param(0)); the TS slot is dropped wholesale.\n    clearObjectFrameActionsOf(state, objectPath);',
  },
  {
    id: 'w2l1s8.create-pattern-38',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep create cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 must store and load the requested pattern',
    target:
      '    const pattern = n(4) | 0;\n    const frames = [];\n    frames[pattern] = await state.display.objectGraphic(name, pattern);',
    replacement:
      '    const pattern = 0;\n    const frames = [];\n    frames[pattern] = await state.display.objectGraphic(name, pattern);',
  },
  {
    id: 'w2l1s8.set-button-42',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep set_button cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.42 must read seNo from argument 3, not argument 2',
    target:
      '    actionNo: positional >= 3 ? n(2) | 0 : 0,\n    seNo: positional >= 4 ? n(3) | 0 : 0,',
    replacement:
      '    actionNo: positional >= 3 ? n(2) | 0 : 0,\n    seNo: positional >= 4 ? n(2) | 0 : 0,',
  },
  {
    id: 'w2l1s8.set-pos-z-48',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep set_pos cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.48 must preserve the existing z on the 2-arg overload',
    target: '    const nextZ = args.length >= 3 ? n(2) | 0 : object.z;',
    replacement: '    const nextZ = args.length >= 3 ? n(2) | 0 : 0;',
  },
  {
    id: 'w2l1s8.set-scale-49',
    file: 'src/engines/siglus/object-create-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep set_scale cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.49 must store y scale from argument 1',
    target: '    object.scale = [n(0) | 0, n(1) | 0];',
    replacement: '    object.scale = [n(0) | 0, n(0) | 0];',
  },
  {
    id: 'w2l1s8.change-file-pattern-53',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep change_file cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.53 must reload the current non-negative pattern',
    target: '    const pattern = Math.max(0, object.pattern);',
    replacement: '    const pattern = 0;',
  },
  {
    id: 'w2l1s8.scale-x-eve-axis-67',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep scale_x_eve cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.67.0 must target the x scale axis',
    target: "      const axis = command === 51 || command === 67 ? 'x' : 'y';",
    replacement: "      const axis = command === 51 || command === 67 ? 'y' : 'x';",
  },
  {
    id: 'w2l1s8.scale-y-eve-write-68',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep scale_y_eve cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.68.0 must write the y scale slot while preserving x',
    target:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];',
    replacement:
      '        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [target, previousScale[1]];',
  },
  {
    id: 'w2l1s8.tr-eve-opacity-72',
    file: 'src/engines/siglus/object-event-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep tr_eve set cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.72.0 must store the target transparency',
    target: '      object.transparency = target;',
    replacement: '      object.transparency = from;',
  },
  {
    id: 'w2l1s8.set-string-gate-99',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep set_string cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.99 must update type-3 text objects',
    target: '  if (object.text && (object.type === undefined || object.type === 3))',
    replacement: '  if (object.text && (object.type === undefined || object.type === 2))',
  },
  {
    id: 'w2l1s8.grandchild-array-count-93-3a',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep grandchild array count cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.3 must include the +1 high-water key bound',
    target: '    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: '    return parent?.childCount ?? Math.max(-1, ...page.keys());',
  },
  {
    id: 'w2l1s8.resize-prune-93-4a',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'deep grandchild resize cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 must prune children at keys >= length',
    target:
      '    let removed = false;\n    for (const key of page.keys())\n      if (key >= length) {\n        clearObjectFrameActionsOf(state, [...path.slice(0, index), -1, key]);\n        page.delete(key);\n        removed = true;\n      }',
    replacement:
      '    let removed = false;\n    for (const key of page.keys())\n      if (key > length) {\n        clearObjectFrameActionsOf(state, [...path.slice(0, index), -1, key]);\n        page.delete(key);\n        removed = true;\n      }',
  },
  {
    id: 'w2l1s8.child-resize-count-93-4b',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child resize cmd:65.-1.*.1.2.-1.*.93.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.4 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.4 cmd:37.2.-1.*.93.-1.*.93.4 must store the exact childCount length',
    target: '    if (parent) parent.childCount = length;',
    replacement: '    if (parent) parent.childCount = length + 1;',
  },
  {
    id: 'w2l1s8.child-array-resize-93-4c',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'root array resize cmd:38.2.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.4 cmd:65.1.2.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.4 cmd:65.-1.*.0.-1.*.2.-1.*.93.4 cmd:65.2.2.-1.*.93.4 must resize to the exact requested count',
    target:
      "    const length = siglusResizeCount(Number(args[0] ?? 0), 0xb9c93, 'object children');",
    replacement:
      "    const length = Math.max(0, siglusResizeCount(Number(args[0] ?? 0), 0xb9c93, 'object children') - 1);",
  },
  {
    id: 'w2l1s8.child-array-count-93-3b',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child array count cmd:38.2.-1.*.93.-1.*.93.3 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.3 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.3 must fall back to the high-water key bound',
    target: '    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;',
    replacement: '    return parent ? (parent.childCount ?? 0) : 0;',
  },
  {
    id: 'w2l1s8.button-normal-95a',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child button state cmd:38.2.-1.*.93.-1.*.95 must set the normal state',
    target: "    object.disabled = false;\n    object.buttonState = 'normal';",
    replacement: "    object.disabled = false;\n    object.buttonState = 'select';",
  },
  {
    id: 'w2l1s8.button-normal-root-95b',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'root button state cmd:38.2.-1.*.95 cmd:65.1.2.-1.*.95 must clear disabled in the normal branch',
    target:
      "  } else {\n    object.disabled = false;\n    object.buttonState = 'normal';\n  }",
    replacement:
      "  } else {\n    object.disabled = true;\n    object.buttonState = 'normal';\n  }",
  },
  {
    id: 'w2l1s8.button-select-96a',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested child button state cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.96 must set the select state',
    target: "    object.buttonState = 'select';",
    replacement: "    object.buttonState = 'normal';",
  },
  {
    id: 'w2l1s8.button-select-disable-96b',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'root button state cmd:65.1.2.-1.*.96 cmd:38.2.-1.*.96 cmd:65.2.2.-1.*.96 must clear disabled in the select branch',
    target:
      "  } else if (command === 96) {\n    object.disabled = false;\n    object.buttonState = 'select';",
    replacement:
      "  } else if (command === 96) {\n    object.disabled = true;\n    object.buttonState = 'select';",
  },
  {
    id: 'w2l1s8.button-disable-97a',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'nested grandchild button state cmd:37.2.-1.*.93.-1.*.93.-1.*.97 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.97 must dispatch the disable state branch',
    target: '  if (command === 97) {',
    replacement: '  if (command === 96) {',
  },
  {
    id: 'w2l1s8.button-disable-flag-97b',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child button state cmd:65.2.2.-1.*.93.-1.*.97 cmd:37.2.-1.*.93.-1.*.97 must mark the object disabled',
    target: '    object.disabled = true;',
    replacement: '    object.disabled = false;',
  },
  {
    id: 'w2l1s8.button-disable-state-97c',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'root button state cmd:38.2.-1.*.97 cmd:37.2.-1.*.97 must store the disable script state',
    target: "    object.buttonState = 'disable';",
    replacement: "    object.buttonState = 'select';",
  },
  {
    id: 'w2l1s8.button-push-keep-98',
    file: 'src/engines/siglus/object-media-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'child set_button_push_keep cmd:37.2.-1.*.93.-1.*.98 must store argument 0',
    target: '  object.pushKeep = argNumber(args, 0) | 0;',
    replacement: '  object.pushKeep = argNumber(args, 1) | 0;',
  },
  {
    id: 'w2l1s8.object-count-38-2-3',
    file: 'src/engines/siglus/object-commands.ts',
    area: 'w2-lane1-obj-cmd',
    description:
      'stage object count cmd:38.2.3 must return the configured OBJECT.CNT value',
    target: '      return Number.isFinite(count) ? count : 256;',
    replacement: '      return Number.isFinite(count) ? count + 1 : 256;',
  },
];
