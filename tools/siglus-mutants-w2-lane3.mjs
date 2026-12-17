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
];
