// Wave 2 Lane 3 slice 1 semantic mutants (audio-dispatch.ts, object-properties.ts)
export const W2_LANE3_MUTANTS = [
  {
    id: 'w2l3s1.bgmtable-get-listened-flip',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:123.1 bgmtable.get_listened inverts the listened bit for declared tracks',
    target: 'return state.audio.hasBgmTrack(key) ? Number(state.bgmListened.has(key)) : -1;',
    replacement: 'return state.audio.hasBgmTrack(key) ? Number(!state.bgmListened.has(key)) : -1;',
  },
  {
    id: 'w2l3s1.bgmtable-set-listened-invert',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:123.2 bgmtable.set_listened inverts the add/delete branch',
    target: '    if (n(1)) state.bgmListened.add(key);\n    else state.bgmListened.delete(key);',
    replacement:
      '    if (!n(1)) state.bgmListened.add(key);\n    else state.bgmListened.delete(key);',
  },
  {
    id: 'w2l3s1.bgmtable-set-all-invert',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:123.4 bgmtable.set_all inverts the listened flag applied to every track',
    target:
      '      if (listened) state.bgmListened.add(track);\n      else state.bgmListened.delete(track);',
    replacement:
      '      if (!listened) state.bgmListened.add(track);\n      else state.bgmListened.delete(track);',
  },
  {
    id: 'w2l3s1.bgm-play-oneshot-loop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:42.1 bgm.play_oneshot (member 1) defaults loop=true',
    target: 'const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 16));',
    replacement:
      'const loop = waitFlag ? false : Boolean(named(1) ?? (member === 0 || member === 1 || member === 16));',
  },
  {
    id: 'w2l3s1.bgm-resume-delay-clamp',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:42.11 bgm.resume drops positive named(0) delay and keeps negatives',
    target: 'delay = raw < 0 ? 0 : raw;',
    replacement: 'delay = raw < 0 ? raw : 0;',
  },
  {
    id: 'w2l3s1.bgm-ready17-fade-shift',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:42.17 bgm.ready_loop (member 17) uses arg1 instead of arg2 for fadeOut',
    target: 'member === 16 ? (positional > 1 ? n(1) : 100) : positional > 2 ? n(2) : 0',
    replacement: 'member === 16 ? (positional > 1 ? n(1) : 100) : positional > 1 ? n(1) : 0',
  },
  {
    id: 'w2l3s1.bgm-name-empty',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:42.19 bgm.name returns an empty string instead of the current track',
    target: 'if (member === 19) return state.audio.bgmName();',
    replacement: "if (member === 19) return '';",
  },
  {
    id: 'w2l3s1.bgm-stop-fade-zero',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:42.4 bgm.stop ignores the 100ms default fade',
    target: "if (member === 4) state.audio.stop('bgm', fade);",
    replacement: "if (member === 4) state.audio.stop('bgm', 0);",
  },
  {
    id: 'w2l3s1.pcm-play-channel',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:43.0 pcm.play starts the effect on the se channel instead of pcm',
    target: "state.audio.effectStart('pcm', s(0));",
    replacement: "state.audio.effectStart('se', s(0));",
  },
  {
    id: 'w2l3s1.pcmch-play-wait-loop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:44.-1.*.1 pcmch play_oneshot waits with loop=true',
    target: 'state.audio.pcmStart(channel, {resource: s(0), loop: false}, false, fade);',
    replacement: 'state.audio.pcmStart(channel, {resource: s(0), loop: true}, false, fade);',
  },
  {
    id: 'w2l3s1.pcmch-pause-default-fade',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:44.-1.*.10 pcmch.pause drops the 100ms default fade',
    target: 'state.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 100);',
    replacement: 'state.audio.pausePcm(channel, positionalCount >= 1 ? Math.max(0, n(0)) : 0);',
  },
  {
    id: 'w2l3s1.pcmch-mute-level',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:44.-1.*.15 pcmch set volume/mute swaps the 255 enable and 0 mute levels',
    target: '      opcode === 13 ? n(0) : opcode === 14 ? 255 : 0,',
    replacement: '      opcode === 13 ? n(0) : opcode === 14 ? 0 : 255,',
  },
  {
    id: 'w2l3s1.pcmch-resume-wait-clamp',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:44.-1.*.17 pcmch resume_wait no longer clamps a negative fade to zero',
    target: 'state.audio.resumePcm(channel, args.length ? Math.max(0, n(0)) : 0);',
    replacement: 'state.audio.resumePcm(channel, args.length ? n(0) : 0);',
  },
  {
    id: 'w2l3s1.pcmevent-oneshot-loop',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:52.-1.*.0 pcmevent start_oneshot selects loop mode',
    target: 'startSiglusPcmEventSequence(state, slot, pcmchNo, entries, opts, op === 1);',
    replacement: 'startSiglusPcmEventSequence(state, slot, pcmchNo, entries, opts, op !== 1);',
  },
  {
    id: 'w2l3s1.pcmevent-stop-gate',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:52.-1.*.3 pcmevent stop fades the pcm channel even when arg0 is 0 or absent',
    target: 'stopSiglusPcmEvent(state, slot, args.length > 0 ? Boolean(n(0)) : false);',
    replacement: 'stopSiglusPcmEvent(state, slot, true);',
  },
  {
    id: 'w2l3s1.pcmevent-check-invert',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:52.-1.*.5 pcmevent check reports the inverse of slot liveness',
    target: 'if (op === 5) return Number(state.pcmEvents.has(slot));',
    replacement: 'if (op === 5) return Number(!state.pcmEvents.has(slot));',
  },
  {
    id: 'w2l3s1.chrkoe-init-enable',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.144 syscom chrkoe enable init swaps explicit enable and reset values',
    target: 'state.audio.setCharacterEnabled(n(0), member === 143 ? Boolean(n(1)) : undefined);',
    replacement:
      'state.audio.setCharacterEnabled(n(0), member === 143 ? undefined : Boolean(n(1)));',
  },
  {
    id: 'w2l3s1.chrkoe-init-level',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.187 syscom chrkoe level init swaps explicit level and reset values',
    target: 'state.audio.setCharacterLevel(n(0), member === 186 ? n(1) : undefined);',
    replacement: 'state.audio.setCharacterLevel(n(0), member === 186 ? undefined : n(1));',
  },
  {
    id: 'w2l3s1.koe-check-channel',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:69 global koe_check reads the bgm channel instead of voice',
    target: "if (root === 69) return state.audio.channelState('voice');",
    replacement: "if (root === 69) return state.audio.channelState('bgm');",
  },
  {
    id: 'w2l3s1.exkoe-play87-waits',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:87 exkoe_play defaults waitFlag true like the wait variants',
    target:
      '    const waitFlag =\n      namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 88 || root === 89;',
    replacement:
      '    const waitFlag =\n      namedNumber(2) !== undefined ? Boolean(namedNumber(2)) : root === 87 || root === 88 || root === 89;',
  },
  {
    id: 'w2l3s1.koe-90-immediate-branch',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:90 koe_play_wait message voice op26 takes the immediate voiceStart branch instead of waiting',
    target:
      "  if (op === 9) {\n    state.audio.voiceStart(id, 'voice', character, undefined, rate);",
    replacement:
      "  if (op === 26) {\n    state.audio.voiceStart(id, 'voice', character, undefined, rate);",
  },
  {
    id: 'w2l3s1.zflag-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:31.-1.* Z flag bound allows index == GLOBAL_FLAG.CNT',
    target:
      '  if (page === 31 && list === -1 && array !== undefined) {\n' +
      '    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op\n' +
      '    // (`js` at 0x560de7, word-count `cmp/jle` at 0x560dfa..0x560dfc). The\n' +
      '    // native dispatcher loads idx from the element after -1 and ignores\n' +
      '    // any tail (0x55d426..0x55d434), so the bound applies at every length.\n' +
      '    if (array < 0 || array >= globalFlagCountOf(state)) return 0;',
    replacement:
      '  if (page === 31 && list === -1 && array !== undefined) {\n' +
      '    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op\n' +
      '    // (`js` at 0x560de7, word-count `cmp/jle` at 0x560dfa..0x560dfc). The\n' +
      '    // native dispatcher loads idx from the element after -1 and ignores\n' +
      '    // any tail (0x55d426..0x55d434), so the bound applies at every length.\n' +
      '    if (array < 0 || array > globalFlagCountOf(state)) return 0;',
  },
  {
    id: 'w2l3s1.gflag-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:32.-1.* S gallery flag bound allows index == GLOBAL_FLAG.CNT',
    target:
      '  if (page === 32 && list === -1 && array !== undefined && path.length === 3) {\n' +
      '    // Both G[] and the G bit view address the same list (1.1.141.3 at 0x54fe1f).\n' +
      '    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op.\n' +
      '    if (array < 0 || array >= globalFlagCountOf(state)) return 0;',
    replacement:
      '  if (page === 32 && list === -1 && array !== undefined && path.length === 3) {\n' +
      '    // Both G[] and the G bit view address the same list (1.1.141.3 at 0x54fe1f).\n' +
      '    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op.\n' +
      '    if (array < 0 || array > globalFlagCountOf(state)) return 0;',
  },
  {
    id: 'w2l3s1.gflag-bit-clear',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:32.3.-1.* S bit1 store ORs without clearing the previous bit',
    target:
      '      const cur = (state.galleryFlags ??= new Map()).get(wordIdx) ?? 0;\n' +
      '      const next = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);',
    replacement:
      '      const cur = (state.galleryFlags ??= new Map()).get(wordIdx) ?? 0;\n' +
      '      const next = cur | ((Number(value) & mask) << shift);',
  },
  {
    id: 'w2l3s1.excall-f-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:65.7.-1.* excall.f bound allows index == excallFlagCount()',
    target:
      '  if (page === 65 && list === 7 && array === -1 && path.length === 4) {\n' +
      '    // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 -> 0x560da0: excall.f bounded to [0, excallFlagCount()).\n' +
      '    const slot = path[3]! | 0;\n' +
      '    const limit = excallFlagCountOf(state);\n' +
      '    if (slot < 0 || slot >= limit) return 0;',
    replacement:
      '  if (page === 65 && list === 7 && array === -1 && path.length === 4) {\n' +
      '    // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 -> 0x560da0: excall.f bounded to [0, excallFlagCount()).\n' +
      '    const slot = path[3]! | 0;\n' +
      '    const limit = excallFlagCountOf(state);\n' +
      '    if (slot < 0 || slot > limit) return 0;',
  },
  {
    id: 'w2l3s2.obj-pattern-maps-layer',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.1 prop:37.2.-1.*.1 prop:65.-1.*.1.2.-1.*.1 object.pattern writes/reads layer instead of pattern',
    target: "property === 1\n      ? 'pattern'",
    replacement: "property === 1\n      ? 'layer'",
  },
  {
    id: 'w2l3s2.obj-center-rep-y-writes-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:37.2.-1.*.10 prop:38.2.-1.*.10 object.center_rep_y stores the x axis instead of y',
    target: 'object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.centerRep = property === 9 ? [next, cur[1]] : [next, cur[1]];',
  },
  {
    id: 'w2l3s2.obj-tonecurve-default-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:38.2.-1.*.109 object.tonecurve_no default is 0 instead of -1',
    target: 'return object.tonecurveNo ?? -1;',
    replacement: 'return object.tonecurveNo ?? 0;',
  },
  {
    id: 'w2l3s2.obj-flags-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.111.-1.* prop:65.-1.*.1.2.-1.*.111.-1.* prop:65.-1.*.2.2.-1.*.111.-1.* object.f bound allows index == length',
    target: 'if (idx < 0 || idx >= flags.length) return 0;',
    replacement: 'if (idx < 0 || idx > flags.length) return 0;',
  },
  {
    id: 'w2l3s2.obj-scale-x-writes-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.12 prop:37.2.-1.*.12 object.scale_x stores the y axis instead of x',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [cur[0], next] : [cur[0], next];',
  },
  {
    id: 'w2l3s2.obj-scale-y-writes-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.13 prop:37.2.-1.*.13 object.scale_y stores the x axis instead of y',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [next, cur[1]] : [next, cur[1]];',
  },
  {
    id: 'w2l3s2.obj-tr-rep-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.141.-1.* object.tr_rep bound allows index == length and expands the vector',
    target: 'if (value !== undefined && idx >= 0 && idx < trs.length) {',
    replacement: 'if (value !== undefined && idx >= 0 && idx <= trs.length) {',
  },
  {
    id: 'w2l3s2.obj-mask-default-zero',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:37.2.-1.*.145 prop:38.2.-1.*.145 object.mask default is 0 instead of -1',
    target: 'return object.mask ?? -1;',
    replacement: 'return object.mask ?? 0;',
  },
  {
    id: 'w2l3s2.obj-rotate-z-maps-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.17 prop:37.2.-1.*.17 prop:65.-1.*.1.2.-1.*.17 object.rotate_z writes/reads rotateY instead of rotateZ',
    target: "const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';",
    replacement:
      "const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateY';",
  },
  {
    id: 'w2l3s2.obj-clip-use-unnormalized',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.1.2.-1.*.18 prop:49.-1.*.2.-1.*.18 object.clip_use stores raw value instead of Boolean normalization',
    target: 'const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;',
    replacement: 'const next = index === 0 ? Number(value) | 0 : Number(value) | 0;',
  },
  {
    id: 'w2l3s2.obj-clip-index-shift',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:38.2.-1.*.19 object.clip left bound addresses clip[2] instead of clip[1]',
    target: 'const index = property - 18;',
    replacement: 'const index = property - 17;',
  },
  {
    id: 'w2l3s2.obj-layer-maps-pattern',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.2 prop:49.-1.*.2.-1.*.2 prop:65.-1.*.0.-1.*.2.-1.*.2 prop:65.2.2.-1.*.2 object.layer writes/reads pattern instead of layer',
    target: ": property === 2\n        ? 'layer'",
    replacement: ": property === 2\n        ? 'pattern'",
  },
  {
    id: 'w2l3s2.obj-clip-right-excluded',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.21 object.clip right bound (property 21) falls through as unhandled',
    target: 'if (property !== undefined && property >= 18 && property <= 22) {',
    replacement: 'if (property !== undefined && property >= 18 && property <= 20) {',
  },
  {
    id: 'w2l3s2.obj-color-rate-negative-unclamped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.23 prop:37.2.-1.*.23 object.color_rate accepts negative values instead of clamping to zero',
    target:
      'const next = Math.min(255, Math.max(0, Number(value) | 0));\n      if ((cp.colorRate ?? 0) !== next)',
    replacement:
      'const next = Math.min(255, Number(value) | 0);\n      if ((cp.colorRate ?? 0) !== next)',
  },
  {
    id: 'w2l3s2.obj-color-mono-maps-bright',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:49.-1.*.2.-1.*.28 object.color mono property writes/reads the bright slot',
    target: "28: 'mono',",
    replacement: "28: 'bright',",
  },
  {
    id: 'w2l3s2.obj-color-bright-maps-mono',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:49.-1.*.2.-1.*.30 object.color bright property writes/reads the mono slot',
    target: "30: 'bright',",
    replacement: "30: 'mono',",
  },
  {
    id: 'w2l3s2.obj-color-dark-maps-bright',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:49.-1.*.2.-1.*.31 object.color dark property writes/reads the bright slot',
    target: "31: 'dark',",
    replacement: "31: 'bright',",
  },
  {
    id: 'w2l3s2.obj-x-maps-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.3 prop:37.2.-1.*.3 prop:65.0.-1.*.2.-1.*.3 prop:65.1.2.-1.*.3 prop:65.-1.*.2.2.-1.*.3 prop:65.-1.*.1.2.-1.*.3 object.x writes/reads y instead of x',
    target: ": property === 3\n          ? 'x'",
    replacement: ": property === 3\n          ? 'y'",
  },
  {
    id: 'w2l3s2.obj-y-maps-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.4 prop:49.-1.*.2.-1.*.4 prop:65.1.2.-1.*.4 prop:65.-1.*.2.2.-1.*.4 prop:65.-1.*.1.2.-1.*.4 object.y writes/reads x instead of y',
    target: ": property === 4\n            ? 'y'",
    replacement: ": property === 4\n            ? 'x'",
  },
  {
    id: 'w2l3s2.obj-x-rep-bound-off-by-one',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.54.-1.* prop:49.-1.*.2.-1.*.54.-1.* prop:65.1.2.-1.*.54.-1.* object.x_rep bound allows index == length and expands the vector',
    target: 'if (value !== undefined && offsets && index >= 0 && index < offsets.length) {',
    replacement: 'if (value !== undefined && offsets && index >= 0 && index <= offsets.length) {',
  },
  {
    id: 'w2l3s2.obj-order-drops-write',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.0.-1.*.2.-1.*.55 prop:65.1.2.-1.*.55 object.order write stores zero instead of the value',
    target: 'object.order = Number(value) | 0;',
    replacement: 'object.order = 0;',
  },
  {
    id: 'w2l3s2.obj-wipe-copy-inverted',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.56 prop:37.2.-1.*.56 prop:65.-1.*.0.-1.*.2.-1.*.56 prop:65.1.2.-1.*.56 prop:65.2.2.-1.*.56 object.wipe_copy stores the inverse boolean',
    target: 'object.wipeCopy = Boolean(value);',
    replacement: 'object.wipeCopy = !Boolean(value);',
  },
  {
    id: 'w2l3s2.obj-center-x-writes-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'prop:38.2.-1.*.6 object.center_x stores the y axis instead of x',
    target: 'object.center = property === 6 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.center = property === 6 ? [cur[0], next] : [cur[0], next];',
  },
  {
    id: 'w2l3s2.obj-y-rep-axis-swap',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:49.-1.*.2.-1.*.63.-1.* prop:38.2.-1.*.63.-1.* object.y_rep axes swaps y to x',
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'x' : property === 63 ? 'x' : 'z';",
  },
  {
    id: 'w2l3s2.obj-center-rep-x-dropped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:37.2.-1.*.9 prop:38.2.-1.*.9 object.center_rep_x property falls through as unhandled',
    target: 'if (property === 9 || property === 10) {',
    replacement: 'if (property === 10) {',
  },
  {
    id: "w2l3s3.nested-child-pattern-maps-layer",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.1.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.1 prop:65.0.-1.*.2.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.1 prop:49.-1.*.2.-1.*.93.-1.*.1 prop:65.-1.*.2.2.-1.*.93.-1.*.1 nested child pattern writes/reads layer instead of pattern",
    target: "property === 1\n      ? 'pattern'",
    replacement: "property === 1\n      ? 'layer'",
  },
  {
    id: "w2l3s3.nested-child-tonecurve-store-zero",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.109 prop:37.2.-1.*.93.-1.*.109 nested child tonecurve_no stores 0 instead of the value",
    target: "object.tonecurveNo = Number(value) | 0;",
    replacement: "object.tonecurveNo = 0;",
  },
  {
    id: "w2l3s3.nested-child-scale-x-read-y",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:49.-1.*.2.-1.*.93.-1.*.12 prop:38.2.-1.*.93.-1.*.12 prop:65.-1.*.1.2.-1.*.93.-1.*.12 prop:37.2.-1.*.93.-1.*.12 nested child scale_x reads the y axis back",
    target: "return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];",
    replacement: "return (object.scale ?? [1000, 1000])[property === 12 ? 1 : 0];",
  },
  {
    id: "w2l3s3.nested-child-scale-y-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.13 prop:37.2.-1.*.93.-1.*.13 nested child scale_y property falls through as unhandled",
    target: "if (property === 12 || property === 13) {",
    replacement: "if (property === 12) {",
  },
  {
    id: "w2l3s3.nested-child-mask-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.145 nested child mask property falls through as unhandled",
    target: "if (property === 145) {",
    replacement: "if (property === 245) {",
  },
  {
    id: "w2l3s3.nested-child-source-clip-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.149 nested child source_clip property falls through as unhandled",
    target: "if (property === 149) {",
    replacement: "if (property === 249) {",
  },
  {
    id: "w2l3s3.nested-child-rotate-x-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.15 prop:37.2.-1.*.93.-1.*.15 nested child rotate_x property falls through as unhandled",
    target: "if (property === 15 || property === 16 || property === 17) {",
    replacement: "if (property === 16 || property === 17) {",
  },
  {
    id: "w2l3s3.nested-child-source-clip-bounds-index-shift",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.152 nested child source_clip bounds index shifts by one slot",
    target: "const idx = property - 150;",
    replacement: "const idx = property - 151;",
  },
  {
    id: "w2l3s3.nested-child-source-clip-bound153-off-by-one",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.153 nested child source_clip bound 153 rejected by off-by-one upper bound",
    target: "property !== undefined && property >= 150 && property <= 153",
    replacement: "property !== undefined && property >= 150 && property <= 152",
  },
  {
    id: "w2l3s3.nested-child-rotate-z-maps-y",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:37.2.-1.*.93.-1.*.17 prop:38.2.-1.*.93.-1.*.17 nested child rotate_z writes/reads rotate_y instead",
    target: "property === 16 ? 'rotateY' : 'rotateZ';",
    replacement: "property === 16 ? 'rotateY' : 'rotateY';",
  },
  {
    id: "w2l3s3.nested-child-clip-use-unnormalized",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.0.-1.*.2.-1.*.93.-1.*.18 prop:37.2.-1.*.93.-1.*.18 nested child clip_use stores raw value instead of Boolean normalization",
    target: "const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;",
    replacement: "const next = index === 0 ? Number(value) | 0 : Number(value) | 0;",
  },
  {
    id: "w2l3s3.nested-child-clip-left-index-shift",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.0.-1.*.2.-1.*.93.-1.*.19 prop:37.2.-1.*.93.-1.*.19 nested child clip left bound addresses clip[2] instead of clip[1]",
    target: "const index = property - 18;",
    replacement: "const index = property - 17;",
  },
  {
    id: "w2l3s3.nested-child-clip-top-index-shift",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.0.-1.*.2.-1.*.93.-1.*.20 prop:37.2.-1.*.93.-1.*.20 nested child clip top bound addresses clip[1] instead of clip[2]",
    target: "const index = property - 18;",
    replacement: "const index = property - 19;",
  },
  {
    id: "w2l3s3.nested-child-clip-right-index-shift",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.0.-1.*.2.-1.*.93.-1.*.21 prop:37.2.-1.*.93.-1.*.21 prop:38.2.-1.*.93.-1.*.21 nested child clip right bound addresses clip[1] instead of clip[3]",
    target: "const index = property - 18;",
    replacement: "const index = property - 20;",
  },
  {
    id: "w2l3s3.nested-child-clip-bottom-index-shift",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.0.-1.*.2.-1.*.93.-1.*.22 prop:37.2.-1.*.93.-1.*.22 nested child clip bottom bound addresses clip[1] instead of clip[4]",
    target: "const index = property - 18;",
    replacement: "const index = property - 21;",
  },
  {
    id: "w2l3s3.nested-child-x-maps-y",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.1.2.-1.*.93.-1.*.3 prop:38.2.-1.*.93.-1.*.3 prop:65.0.-1.*.2.-1.*.93.-1.*.3 prop:65.-1.*.1.2.-1.*.93.-1.*.3 prop:49.-1.*.2.-1.*.93.-1.*.3 prop:65.2.2.-1.*.93.-1.*.3 nested child x writes/reads y instead",
    target: ": property === 3\n          ? 'x'",
    replacement: ": property === 3\n          ? 'y'",
  },
  {
    id: "w2l3s3.nested-child-y-maps-x",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.1.2.-1.*.93.-1.*.4 prop:38.2.-1.*.93.-1.*.4 prop:49.-1.*.2.-1.*.93.-1.*.4 prop:65.-1.*.1.2.-1.*.93.-1.*.4 prop:37.2.-1.*.93.-1.*.4 prop:65.2.2.-1.*.93.-1.*.4 nested child y writes/reads x instead",
    target: ": property === 4\n            ? 'y'",
    replacement: ": property === 4\n            ? 'x'",
  },
  {
    id: "w2l3s3.nested-child-blend-unclamped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.46 prop:65.1.2.-1.*.93.-1.*.46 prop:49.-1.*.2.-1.*.93.-1.*.46 nested child blend drops the [0,4] clamp",
    target: "field === 'blend'\n        ? Math.min(4, Math.max(0, raw))",
    replacement: "field === 'blend'\n        ? raw",
  },
  {
    id: "w2l3s3.nested-child-x-rep-maps-y",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.54.-1.* prop:49.-1.*.2.-1.*.93.-1.*.54.-1.* prop:37.2.-1.*.93.-1.*.54.-1.* prop:65.1.2.-1.*.93.-1.*.54.-1.* nested child x_rep routes to the y axis",
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'y' : property === 63 ? 'y' : 'z';",
  },
  {
    id: "w2l3s3.nested-child-center-x-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:37.2.-1.*.93.-1.*.6 prop:38.2.-1.*.93.-1.*.6 nested child center_x property falls through as unhandled",
    target: "if (property === 6 || property === 7) {",
    replacement: "if (property === 7) {",
  },
  {
    id: "w2l3s3.nested-child-y-rep-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.2.2.-1.*.93.-1.*.63.-1.* prop:49.-1.*.2.-1.*.93.-1.*.63.-1.* nested child y_rep property falls through as unhandled",
    target: "if ((property === 54 || property === 63 || property === 110) && path[address.index + 3] === -1) {",
    replacement: "if ((property === 54 || property === 110) && path[address.index + 3] === -1) {",
  },
  {
    id: "w2l3s3.nested-child-center-rep-x-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.9 nested child center_rep_x property falls through as unhandled",
    target: "if (property === 9 || property === 10) {",
    replacement: "if (property === 10) {",
  },
  {
    id: "w2l3s3.nested-grandchild-visible-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.0 nested grandchild visible property falls through as unhandled",
    target: "if (property === 0) {",
    replacement: "if (property === 100) {",
  },
  {
    id: "w2l3s3.nested-grandchild-pattern-maps-x",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.1 prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.93.-1.*.1 nested grandchild pattern writes/reads x instead",
    target: "property === 1\n      ? 'pattern'",
    replacement: "property === 1\n      ? 'x'",
  },
  {
    id: "w2l3s3.nested-grandchild-center-rep-y-dropped",
    file: "src/engines/siglus/object-properties.ts",
    area: "w2-lane3-objprop-syscom-audio",
    description:
      "prop:38.2.-1.*.93.-1.*.93.-1.*.10 nested grandchild center_rep_y property falls through as unhandled",
    target: "if (property === 9 || property === 10) {",
    replacement: "if (property === 9) {",
  },
  {
    id: 'w2l3s4.grandchild-scale-x-writes-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.12 grandchild scale_x writes the y axis instead of x',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [cur[0], next] : [cur[0], next];',
  },
  {
    id: 'w2l3s4.grandchild-scale-y-dropped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.13 grandchild scale_y property falls through as unhandled',
    target: 'if (property === 12 || property === 13) {',
    replacement: 'if (property === 12) {',
  },
  {
    id: 'w2l3s4.grandchild-layer-maps-pattern',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.2 grandchild layer writes and reads pattern instead',
    target: ": property === 2\n        ? 'layer'",
    replacement: ": property === 2\n        ? 'pattern'",
  },
  {
    id: 'w2l3s4.grandchild-transparency-unclamped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.27 grandchild transparency drops its [0,255] clamp',
    target: "field === 'transparency'\n          ? Math.min(255, Math.max(0, raw))",
    replacement: "field === 'transparency'\n          ? raw",
  },
  {
    id: 'w2l3s4.grandchild-x-maps-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.3 prop:38.2.-1.*.93.-1.*.93.-1.*.3 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.3 grandchild x writes and reads y instead',
    target: ": property === 3\n          ? 'x'",
    replacement: ": property === 3\n          ? 'y'",
  },
  {
    id: 'w2l3s4.grandchild-y-maps-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.4 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.4 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.4 grandchild y writes and reads x instead',
    target: ": property === 4\n            ? 'y'",
    replacement: ": property === 4\n            ? 'x'",
  },
  {
    id: 'w2l3s4.grandchild-blend-unclamped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.46 grandchild blend drops its [0,4] clamp',
    target: "field === 'blend'\n        ? Math.min(4, Math.max(0, raw))",
    replacement: "field === 'blend'\n        ? raw",
  },
  {
    id: 'w2l3s4.child-x-rep-maps-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* child x_rep routes to the y axis',
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'y' : property === 63 ? 'y' : 'z';",
  },
  {
    id: 'w2l3s4.grandchild-wipe-copy-inverted',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.56 grandchild wipe_copy stores the inverse boolean',
    target: 'object.wipeCopy = Boolean(value);',
    replacement: 'object.wipeCopy = !Boolean(value);',
  },
  {
    id: 'w2l3s4.grandchild-center-x-writes-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.6 grandchild center_x writes the y axis instead of x',
    target: 'object.center = property === 6 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.center = property === 6 ? [cur[0], next] : [cur[0], next];',
  },
  {
    id: 'w2l3s4.child-y-rep-maps-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.63.-1.* child y_rep routes to the x axis',
    target: "const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';",
    replacement: "const axis = property === 54 ? 'x' : property === 63 ? 'x' : 'z';",
  },
  {
    id: 'w2l3s4.great-grandchild-visible-dropped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.0 great-grandchild visible property falls through as unhandled',
    target: 'if (property === 0) {',
    replacement: 'if (property === 100) {',
  },
  {
    id: 'w2l3s4.great-grandchild-pattern-maps-layer',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.93.-1.*.93.-1.*.1 great-grandchild pattern writes and reads layer instead',
    target: "property === 1\n      ? 'pattern'",
    replacement: "property === 1\n      ? 'layer'",
  },
  {
    id: 'w2l3s4.great-grandchild-scale-x-read-y',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.12 great-grandchild scale_x reads the y axis back',
    target: 'return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];',
    replacement: 'return (object.scale ?? [1000, 1000])[property === 12 ? 1 : 0];',
  },
  {
    id: 'w2l3s4.great-grandchild-scale-y-writes-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.13 great-grandchild scale_y writes the x axis instead of y',
    target: 'object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];',
    replacement: 'object.scale = property === 12 ? [next, cur[1]] : [next, cur[1]];',
  },
  {
    id: 'w2l3s4.great-grandchild-layer-maps-x',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.2 great-grandchild layer writes and reads x instead',
    target: ": property === 2\n        ? 'layer'",
    replacement: ": property === 2\n        ? 'x'",
  },
  {
    id: 'w2l3s4.great-grandchild-blend-upper-clamp',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.46 great-grandchild blend drops its upper [0,4] clamp',
    target: "field === 'blend'\n        ? Math.min(4, Math.max(0, raw))",
    replacement: "field === 'blend'\n        ? Math.max(0, raw)",
  },
  {
    id: 'w2l3s4.grandchild-front-wipe-copy-dropped',
    file: 'src/engines/siglus/object-properties.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'prop:38.2.-1.*.93.-1.*.93.-1.*.56 grandchild wipe_copy drops stored true values',
    target: 'object.wipeCopy = Boolean(value);',
    replacement: 'object.wipeCopy = false;',
  },
  {
    id: 'w2l3s4.syscom-cancel-scene-routes-save',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.0 syscom system-menu scene key 0 routes CANCEL_SCENE to SAVE_SCENE',
    target: 'const sceneKey = member === undefined ? undefined : sceneKeys[member];',
    replacement:
      'const sceneKey = member === undefined ? undefined : sceneKeys[member === 0 ? 1 : member];',
  },
  {
    id: 'w2l3s4.syscom-save-scene-routes-cancel',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.1 syscom system-menu scene key 1 routes SAVE_SCENE to CANCEL_SCENE',
    target: 'const sceneKey = member === undefined ? undefined : sceneKeys[member];',
    replacement:
      'const sceneKey = member === undefined ? undefined : sceneKeys[member === 1 ? 0 : member];',
  },
  {
    id: 'w2l3s4.syscom-106-voice-duck-reset-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.106 syscom voice-duck enabled reset inverts the configured default',
    target:
      "  if (member === 97 || member === 106) {\n" +
      '    setPlaybackOptionOf(\n' +
      '      state,\n' +
      "      'voiceDuckEnabled',\n" +
      '      member === 97 ? Boolean(n(0)) : state.playbackDefaults.voiceDuckEnabled,\n' +
      '    );',
    replacement:
      "  if (member === 97 || member === 106) {\n" +
      '    setPlaybackOptionOf(\n' +
      '      state,\n' +
      "      'voiceDuckEnabled',\n" +
      '      member === 97 ? Boolean(n(0)) : !state.playbackDefaults.voiceDuckEnabled,\n' +
      '    );',
  },
  {
    id: 'w2l3s4.syscom-11-message-buttons-global-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.11 syscom message-buttons global enable stores the inverse flag',
    target: 'state.messageButtonsEnabled = member === 11;',
    replacement: 'state.messageButtonsEnabled = member !== 11;',
  },
  {
    id: 'w2l3s4.syscom-119-wheel-next-set-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.119 syscom WHEEL_NEXT_MESSAGE_ONOFF set stores the inverted flag',
    target:
      '      setSystemOptionOf(\n' +
      '        state,\n' +
      '        option,\n' +
      '        member === set ? Boolean(n(0)) : resetValue,\n' +
      '      );',
    replacement:
      '      setSystemOptionOf(\n' +
      '        state,\n' +
      '        option,\n' +
      '        member === set ? !Boolean(n(0)) : resetValue,\n' +
      '      );',
  },
  {
    id: 'w2l3s4.syscom-12-message-button-id-bound',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.12 syscom per-button disable accepts out-of-range id 256',
    target: 'if (id >= 0 && id < 256) {',
    replacement: 'if (id >= 0 && id <= 256) {',
  },
  // Wave 2 Lane 3 slice 5 semantic mutants (syscom save slots, menu gates,
  // voice/mix/character controls).
  {
    id: 'w2l3s5.syscom-128-quick-copy-source',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.128 syscom copy_quick_save reads the destination quick slot as the copy source',
    target: 'const save = srcSlots.get(srcIndex);',
    replacement: 'const save = dstSlots.get(dstIndex);',
  },
  {
    id: 'w2l3s5.syscom-14-global-switch-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.14 cmd:63.15 cmd:63.17 syscom global extra-switch set stores the inverted flag',
    target: 'else state.globalExtraSwitches.set(slot, Boolean(n(1)));',
    replacement: 'else state.globalExtraSwitches.set(slot, !Boolean(n(1)));',
  },
  {
    id: 'w2l3s5.chrkoe-145-enabled-inverted',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.145 syscom chrkoe enabled getter inverts the per-character mixer flag',
    target: 'if (member === 145) return Number(state.audio.characterEnabled(n(0)));',
    replacement: 'if (member === 145) return Number(!state.audio.characterEnabled(n(0)));',
  },
  {
    id: 'w2l3s5.voice-speed-155-index-divisor',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.155 cmd:63.161 syscom voice-speed switch getter maps members 155/161 to the wrong switch slot',
    target: 'const index = Math.trunc((member - 153) / 3);',
    replacement: 'const index = Math.trunc((member - 153) / 2);',
  },
  {
    id: 'w2l3s5.voice-speed-161-op-modulus',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.155 cmd:63.161 syscom voice-speed switch operation mapping treats getters 155/161 as setters',
    target: 'const op = (member - 153) % 3;',
    replacement: 'const op = (member - 153) % 2;',
  },
  {
    id: 'w2l3s5.voice-speed-163-rate-shifted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.163 syscom voice speed rate getter reports an off-by-one rate',
    target: 'if (member === 163) return state.voiceSpeedRate;',
    replacement: 'if (member === 163) return state.voiceSpeedRate + 1;',
  },
  {
    id: 'w2l3s5.syscom-168-quick-count-key',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.168 syscom quick save count reads the regular save count key instead of the quick save count key',
    target: "if (member === 168) return saveCountOf(state, 'QUICK_SAVE.CNT', 3, 10000);",
    replacement: "if (member === 168) return saveCountOf(state, 'SAVE.CNT', 3, 10000);",
  },
  {
    id: 'w2l3s5.syscom-169-quick-exists-swapped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.169 cmd:63.69 syscom slot existence probes swap quick-slot and unified-save lookups',
    target:
      'if (member === 69 || member === 169)\n' +
      '    return Number(Boolean(member === 69 ? saveSlotOf(state, n(0)) : quickSlotAt(n(0))));',
    replacement:
      'if (member === 69 || member === 169)\n' +
      '    return Number(Boolean(member === 69 ? quickSlotAt(n(0)) : saveSlotOf(state, n(0))));',
  },
  {
    id: 'w2l3s5.syscom-18-quick-save-address',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.18 cmd:63.249 syscom quick_save resolves the quick range through regular unified addressing',
    target: 'const addr = member === 249 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));',
    replacement: 'const addr = member === 249 ? unifiedSlot(n(0)) : unifiedSlot(n(0));',
  },
  {
    id: 'w2l3s5.syscom-185-quick-custom-address',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.185 cmd:63.182 syscom quick custom-values writer resolves the regular save address instead of the quick slot',
    target: 'const addr = member === 185 ? quickUnifiedSlot(n(0)) : unifiedSlot(n(0));',
    replacement: 'const addr = member === 185 ? unifiedSlot(n(0)) : unifiedSlot(n(0));',
  },
  {
    id: 'w2l3s5.chrkoe-188-level-wrong-char',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.188 syscom chrkoe level getter reads character 0 instead of the requested character',
    target: 'if (member === 188) return state.audio.characterLevel(n(0));',
    replacement: 'if (member === 188) return state.audio.characterLevel(0);',
  },
  {
    id: 'w2l3s5.syscom-19-delete-missing-returns-one',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.19 cmd:63.65 syscom delete reports success for absent save slots',
    target: 'if (!slots.has(index)) return 0;',
    replacement: 'if (!slots.has(index)) return 1;',
  },
  {
    id: 'w2l3s5.syscom-194-menu-enable-exist-swap',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.194 syscom set menu enable writes the existence flag instead of the enabled flag',
    target:
      'const flags: SyscomMenuFlags =\n' +
      '        operation === 0 ? [exists, Boolean(n(0))] : [Boolean(n(0)), enabled];',
    replacement:
      'const flags: SyscomMenuFlags =\n' +
      '        operation === 0 ? [Boolean(n(0)), enabled] : [exists, Boolean(n(0))];',
  },
  {
    id: 'w2l3s5.syscom-20-quick-load-wrong-map',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.20 cmd:63.256 syscom quick_load selects the regular save slot instead of the quick slot',
    target: 'const save = member === 256 ? slot : quick;',
    replacement: 'const save = member === 256 ? slot : slot;',
  },
  {
    id: 'w2l3s5.syscom-200-readskip-drops-gate',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.200 cmd:63.201 syscom read-skip setter stores the flag without the availability gate',
    target: 'state.readSkipEnabled = Boolean(n(0)) && readSkipAvailableOf(state);',
    replacement: 'state.readSkipEnabled = Boolean(n(0));',
  },
  {
    id: 'w2l3s5.syscom-201-readskip-getter-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.201 syscom read-skip getter inverts the stored flag',
    target: 'if (member === 201) return Number(state.readSkipEnabled);',
    replacement: 'if (member === 201) return Number(!state.readSkipEnabled);',
  },
  {
    id: 'w2l3s5.syscom-208-autoskip-getter-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.208 syscom auto-skip getter inverts the stored flag',
    target: 'if (member === 208) return Number(state.autoSkipEnabled);',
    replacement: 'if (member === 208) return Number(!state.autoSkipEnabled);',
  },
  {
    id: 'w2l3s5.syscom-21-bgm-level-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.21 cmd:63.24 cmd:63.25 syscom BGM volume setter resets to default instead of applying the level',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement: 'state.audio.setLevel(kind, member === set ? undefined : undefined);',
  },
  {
    id: 'w2l3s5.syscom-213-check-uses-or',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.213 syscom auto-skip availability check returns exists OR enable instead of exists AND enable',
    target:
      "if (menu === 'LOAD') return Number(loadAvailableOf(state));\n" +
      '        return Number(exists && enabled);',
    replacement:
      "if (menu === 'LOAD') return Number(loadAvailableOf(state));\n" +
      '        return Number(exists || enabled);',
  },
  {
    id: 'w2l3s5.syscom-214-auto-set-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.214 syscom auto-mode setter stores the inverted flag',
    target: 'state.autoEnabled = Boolean(n(0));',
    replacement: 'state.autoEnabled = !Boolean(n(0));',
  },
  {
    id: 'w2l3s5.syscom-215-auto-getter-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description: 'cmd:63.215 syscom auto-mode getter returns the inverse flag',
    target: 'if (member === 215) return Number(state.autoEnabled);',
    replacement: 'if (member === 215) return Number(!state.autoEnabled);',
  },
  {
    id: 'w2l3s5.syscom-22-swap-same-guard-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.22 cmd:63.66 syscom swap rejects distinct slots that share the same save map',
    target: 'if (slots === other && first === second) return 0;',
    replacement: 'if (slots === other && first !== second) return 0;',
  },
  {
    id: 'w2l3s5.syscom-220-menu-block-boundary',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.220 syscom auto-mode availability check falls outside the five-member menu block',
    target: ').find(([, first]) => member >= first && member <= first + 4);',
    replacement: ').find(([, first]) => member >= first && member <= first + 3);',
  },
  {
    id: 'w2l3s5.syscom-223-menu-state-spread-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.223 cmd:63.194 syscom menu write replaces the stored menu map and drops prior menu flags',
    target: 'state.syscomMenus = {...state.syscomMenus, [menu]: flags};',
    replacement: 'state.syscomMenus = {[menu]: flags};',
  },
  {
    id: 'w2l3s5.syscom-224-get-enable-reads-exist',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'w2-lane3-objprop-syscom-audio',
    description:
      'cmd:63.224 syscom get menu enable returns the existence flag instead of the enabled flag',
    target: 'if (operation === 1) return Number(enabled);',
    replacement: 'if (operation === 1) return Number(exists);',
  },
];
