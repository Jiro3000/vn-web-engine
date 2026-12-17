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
    target: '      weather: {mode: 0, params: {}, started: performance.now()},',
    replacement: '      weather: {mode: 1, params: {}, started: performance.now()},',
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
    target:
      '    if (ev.mode === 0 && performance.now() >= ev.endAt) {\n      events.delete(key);\n      clearDomAnim();\n      return 0;\n    }\n    return 1;',
    replacement:
      '    if (ev.mode === 0 && performance.now() >= ev.endAt) {\n      events.delete(key);\n      clearDomAnim();\n      return 0;\n    }\n    return 0;',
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
];
