/**
 * Lane 3 (Syscom + System + Audio: syscom-commands.ts + system-commands.ts + audio-dispatch.ts) semantic mutation catalog.
 * Populated by parallel worker 3 and spread into MUTATION_CATALOG in tools/siglus-mutate.mjs.
 */
export const LANE3_MUTANTS = [
  {
    id: 'l3s2.math-abs-negated',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'math.abs (39.5) must negate negative int32 arguments at 0x55ef9f',
    target: 'if (member === 5) return Math.abs(n(0) | 0) | 0;',
    replacement: 'if (member === 5) return n(0) | 0;',
  },
  {
    id: 'l3s2.script-autosave-reset',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 39 (64.39) must clear scriptAutoSavePointDisabled set by script 38 (0x56321e)',
    target: 'state.scriptAutoSavePointDisabled = member === 38;',
    replacement: 'state.scriptAutoSavePointDisabled = true;',
  },
  {
    id: 'l3s2.syscom-message-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom 129 (63.129) must read the normal save-slot message, not the quick slot',
    target: '(member === 129 || member === 324 ? slot : quick)?.message;',
    replacement: 'quick?.message;',
  },
  {
    id: 'l3s2.syscom-date-seconds',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter 76 (63.76) must return seconds',
    target: 'date.getSeconds(),',
    replacement: 'date.getMinutes(),',
  },
  {
    id: 'l3s2.syscom-date-weekday',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter 73 (63.73) must return day of week',
    target: 'date.getDay(),',
    replacement: 'date.getDate(),',
  },
  {
    id: 'l3s2.syscom-date-milliseconds',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter 77 (63.77) must return milliseconds',
    target: 'date.getMilliseconds(),',
    replacement: 'date.getMilliseconds() / 1000,',
  },
  {
    id: 'l3s2.syscom-bgm-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom BGM sound switch getter 42 (63.42) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'BGM' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.system-unix-seconds',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'system 15 (92.15) must return FILETIME-converted Unix seconds, not minutes',
    target: 'if (member === 15) return Math.floor(Date.now() / 1000) | 0;',
    replacement: 'if (member === 15) return Math.floor(Date.now() / 60000) | 0;',
  },
  {
    id: 'l3s2.syscom-koe-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom KOE sound switch getter 43 (63.43) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'KOE' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.syscom-bgm-level-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom BGM volume getter 25 (63.25) must read the BGM mix slot',
    target: 'if (member === get) return state.audio.level(kind);',
    replacement: "if (member === get) return state.audio.level(kind === 'BGM' ? 'SE' : kind);",
  },
  {
    id: 'l3s2.syscom-pcm-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom PCM sound switch getter 44 (63.44) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'PCM' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.syscom-se-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom SE sound switch getter 45 (63.45) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'SE' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.syscom-nowait-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom message_nowait getter 50 (63.50) must return playback.messageNowait',
    target: 'if (member === 50) return Number(state.playback.messageNowait);',
    replacement: 'if (member === 50) return Number(state.playback.voiceDuckEnabled);',
  },
  {
    id: 'l3s2.syscom-all-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom ALL sound switch getter 61 (63.61) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'ALL' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.syscom-quick-newest-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom quick newest-slot getter 170 (63.170) must scan quickSaves',
    target: 'member === 79 ? state.saves : state.quickSaves,',
    replacement: 'state.saves,',
  },
  {
    id: 'l3s2.syscom-all-volume-movie',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom ALL volume setter 39 (63.39) must refresh playing movie attenuation (0x682050)',
    target: "if (kind === 'ALL' || kind === 'MOV') applyMovieVolumeOf(state);",
    replacement: "if (kind === 'MOV') applyMovieVolumeOf(state);",
  },
  {
    id: 'l3s2.mov-playwait-skippable',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'mov.play_wait_key 3 (20.3) must run the skippable wait loop',
    target: 'if (member === 2 || member === 3) return siglusPlayMovie(state, s(0), member === 3);',
    replacement: 'if (member === 2 || member === 3) return siglusPlayMovie(state, s(0), false);',
  },
  {
    id: 'l3s2.syscom-comment-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom comment getter 131 (63.131) must read the normal save-slot comment',
    target: "(member === 131 ? slot : quick)?.comment ?? '';",
    replacement: "(member === 132 ? slot : quick)?.comment ?? '';",
  },
  {
    id: 'l3s2.syscom-load-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom load 256 (63.256) must select the normal slot, not the quick slot',
    target: 'const save = member === 256 ? slot : quick;',
    replacement: 'const save = quick;',
  },
  {
    id: 'l3s2.syscom-mov-switch-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom MOV sound switch getter 268 (63.268) must return mixer enabled state',
    target: 'if (member === get) return Number(state.audio.enabled(kind));',
    replacement:
      "if (member === get) return Number(kind === 'MOV' ? !state.audio.enabled(kind) : state.audio.enabled(kind));",
  },
  {
    id: 'l3s2.script-message-hidden',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 8 (64.8) must gate display visibility on both messageHidden and userMessageHidden',
    target: 'state.display?.setMessageDisplayed(!state.messageHidden && !state.userMessageHidden);',
    replacement: 'state.display?.setMessageDisplayed(!state.messageHidden);',
  },
  {
    id: 'l3s2.syscom-window-expanded',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom window expanded getter 9 (63.9) must report windowDisplay.isExpanded',
    target: 'if (member === 9) return Number(windowDisplayOf(state).isExpanded);',
    replacement: 'if (member === 9) return Number(!windowDisplayOf(state).isExpanded);',
  },
  {
    id: 'l3s2.pcmch-resume-named-delay',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'lane3-syscom-audio',
    description: 'pcmch resume 44.-1.*.9 must forward the last named(0) delay to audio.resumePcm',
    target: 'const delayedIndex = lastNamedIndex(command.named, 0);',
    replacement: 'const delayedIndex = -1;',
  },
  {
    id: 'l3s2.syscom-koe-level-set',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom KOE volume setter 26 (63.26) must write the KOE mix slot, not SE',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement:
      "state.audio.setLevel(kind === 'KOE' ? 'SE' : kind, member === set ? n(0) : undefined);",
  },
  // --- Lane 3 slice 1 (interaction + semantic mutation coverage) ---
  {
    id: 'l3s1.timewait-key-skippable',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'global timewait_key cmd:55 (path 55, 0x550057) must pass skippable=true to state.delay so key-skipped waits return early',
    target: 'const skippedResult = await state.delay(ms, true);',
    replacement: 'const skippedResult = await state.delay(ms, false);',
  },
  {
    id: 'l3s1.timewait-nonskippable-delay',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'global timewait cmd:54 (path 54, 0x54ffec) must call state.delay(ms) without the skippable flag',
    target: 'await state.delay(ms);',
    replacement: 'await state.delay(ms, true);',
  },
  {
    id: 'l3s1.system-active-focus',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'system.is_active cmd:92.0 must require both !doc.hidden and doc.hasFocus() on the ownerDocument',
    target: 'return doc ? Number(!doc.hidden && doc.hasFocus()) : 0;',
    replacement: 'return doc ? Number(!doc.hidden) : 0;',
  },
  {
    id: 'l3s1.pcm-stop-100ms',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'lane3-syscom-audio',
    description:
      'pcm.stop cmd:43.1 (path 43.1) must fade the pcm channel out over the native 100ms duration',
    target: "state.audio.stop('pcm', 100);",
    replacement: "state.audio.stop('pcm', 0);",
  },
  {
    id: 'l3s1.syscom-290-capture-buffer',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom capture_to_file cmd:63.290 must assign the stored capture to state.captureBuffer',
    target: 'if (capture) state.captureBuffer = capture;',
    replacement: 'if (capture) void capture;',
  },
  {
    id: 'l3s1.koe-wait-key-skippable',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'lane3-syscom-audio',
    description:
      'global koe_wait_key cmd:99 (path 99, 0x55165d) must wait skippably on the voice channel',
    target: "if (root === 99) return waitForAudio(state, 'voice', true);",
    replacement: "if (root === 99) return waitForAudio(state, 'voice', false);",
  },
  {
    id: 'l3s1.script-history-off',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 64.34 (cmd:64.34) must set scriptHistoryRecordingDisabled to suppress page history recording',
    target: 'state.scriptHistoryRecordingDisabled = member === 34;',
    replacement: 'state.scriptHistoryRecordingDisabled = member === 35;',
  },
  {
    id: 'l3s1.script-cursor-force-hidden',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 64.14 (cmd:64.14) must force-hide the mouse cursor by setting scriptMouseCursorForceHidden',
    target: 'state.scriptMouseCursorForceHidden = member === 14;',
    replacement: 'state.scriptMouseCursorForceHidden = member === 15;',
  },
  {
    id: 'l3s1.script-history-on',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'script 64.35 (cmd:64.35) must handle the history-recording re-enable branch',
    target: 'if (member === 34 || member === 35) {',
    replacement: 'if (member === 34) {',
  },
  {
    id: 'l3s1.script-skip-disable',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 64.6 (cmd:64.6) must clear skipAllowed (ctrl_disable) while 64.7 restores it',
    target: 'state.skipAllowed = member === 7;',
    replacement: 'state.skipAllowed = member === 6;',
  },
  {
    id: 'l3s1.script-cursor-show',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 64.15 (cmd:64.15) must handle the cursor force-hide clear branch and refresh the cursor',
    target: 'if (member === 14 || member === 15) {',
    replacement: 'if (member === 14) {',
  },
  {
    id: 'l3s1.script-speed-reset',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'script 64.27 (cmd:64.27) must reset the message reveal speed override to -1',
    target: 'if (member === 25 || member === 27) {',
    replacement: 'if (member === 25) {',
  },
  {
    id: 'l3s1.script-speed-set',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'script 64.25 (cmd:64.25) must store the argument into the message speed override',
    target: 'state.speed = member === 25 ? n(0) | 0 : -1;',
    replacement: 'state.speed = member === 25 ? 0 : -1;',
  },
  {
    id: 'l3s1.syscom-joypad-mode',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom joypad_mode_active cmd:63.333 must report joypadModeActive from config, overrides and device state',
    target: 'if (member === 333) return Number(joypadModeActiveOf(state));',
    replacement: 'if (member === 333) return Number(!joypadModeActiveOf(state));',
  },
  {
    id: 'l3s1.koe-wait-nonskippable',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'lane3-syscom-audio',
    description:
      'global koe_wait cmd:85 (path 85, 0x55164f) must wait non-skippably on the voice channel',
    target:
      "  if (root === 85) {\n    await waitForAudio(state, 'voice', false);\n    return 0;\n  }",
    replacement:
      "  if (root === 85) {\n    await waitForAudio(state, 'voice', true);\n    return 0;\n  }",
  },
  {
    id: 'l3s1.editbox-clear-result-dispatch',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'editbox element op 7 (cmd:97.-1.*.7) must forward result-clear to display.editBox rather than set_text',
    target: '? state.display?.editBox(idx, path[3]!, n, s)',
    replacement: '? state.display?.editBox(idx, path[3] === 7 ? 2 : path[3]!, n, s)',
  },
  {
    id: 'l3s1.syscom-mov-level-get',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom MOV volume getter cmd:63.265 must read the MOV mix slot from the soundLevels table',
    target: 'if (member === get) return state.audio.level(kind);',
    replacement: "if (member === get) return state.audio.level(kind === 'MOV' ? 'SE' : kind);",
  },
  {
    id: 'l3s1.script-autosave-disable',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script 64.38 (cmd:64.38) must handle the automatic page save-point disable branch',
    target: 'if (member === 38 || member === 39) {',
    replacement: 'if (member === 39) {',
  },
  {
    id: 'l3s1.syscom-end-game-confirm',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom end_game cmd:63.242 must abort SE/write/dispose when the confirm prompt is declined',
    target: 'if (n(0) && state.endGameConfirm && !(await state.endGameConfirm())) return 0;',
    replacement: 'if (n(0) && state.endGameConfirm && !(await state.endGameConfirm())) { void 0; }',
  },
  {
    id: 'l3s1.syscom-date-year',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter cmd:63.70 must return the local full year',
    target: 'date.getFullYear(),',
    replacement: 'date.getMonth() + 1,',
  },
  {
    id: 'l3s1.syscom-date-month',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter cmd:63.71 must return the local 1-based month',
    target: 'date.getMonth() + 1,',
    replacement: 'date.getMonth(),',
  },
  {
    id: 'l3s1.syscom-date-day',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter cmd:63.72 must return the local day of month',
    target: 'date.getDate(),',
    replacement: 'date.getDay(),',
  },
  {
    id: 'l3s1.syscom-date-hour',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter cmd:63.74 must return the local hour',
    target: 'date.getHours(),',
    replacement: 'date.getMinutes(),',
  },
  {
    id: 'l3s1.syscom-date-minute',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom save timestamp getter cmd:63.75 must return the local minute',
    target: 'date.getMinutes(),',
    replacement: 'date.getSeconds(),',
  },
  // --- Lane 3 slice 3 (multi-subsystem interaction + semantic mutation coverage) ---
  {
    id: 'l3s3.filter-alpha-set-branch',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom filter alpha setter cmd:63.87 must apply the clamped argument, not reset to filterDefaults',
    target:
      '      const value =\n        member === set\n          ? Math.max(0, Math.min(255, n(0) | 0))\n          : state.filterDefaults[index]!;',
    replacement:
      '      const value =\n        member === reset\n          ? Math.max(0, Math.min(255, n(0) | 0))\n          : state.filterDefaults[index]!;',
  },
  {
    id: 'l3s3.filter-red-getter-alias',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom filter red getter cmd:63.84 must read filterColor[0], not the alpha lane',
    target: 'if (member === get) return state.filterColor[index]!;',
    replacement: 'if (member === get) return state.filterColor[index === 0 ? 3 : index]!;',
  },
  {
    id: 'l3s3.global-extra-switch-getter-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom global extra switch getter cmd:63.17 must return the slot state, not its inverse',
    target: 'return Number(slot >= 0 && slot <= 3 ? globalExtraSwitchOf(state, slot) : false);',
    replacement:
      'return Number(slot >= 0 && slot <= 3 ? !globalExtraSwitchOf(state, slot) : false);',
  },
  {
    id: 'l3s3.all-level-getter-wrong-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom ALL volume getter cmd:63.41 must read the ALL mix slot, not SE',
    target: 'if (member === get) return state.audio.level(kind);',
    replacement: "if (member === get) return state.audio.level(kind === 'ALL' ? 'SE' : kind);",
  },
  {
    id: 'l3s3.se-level-getter-wrong-slot',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom SE volume getter cmd:63.34 must read the SE mix slot, not KOE',
    target: 'if (member === get) return state.audio.level(kind);',
    replacement: "if (member === get) return state.audio.level(kind === 'SE' ? 'KOE' : kind);",
  },
  {
    id: 'l3s3.bgm-level-reset-wrong-value',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom BGM volume reset cmd:63.24 must restore the mixer default, not a hardcoded 1',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement:
      "state.audio.setLevel(kind, member === set ? n(0) : kind === 'BGM' ? 1 : undefined);",
  },
  {
    id: 'l3s3.koe-level-reset-wrong-value',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom KOE volume reset cmd:63.27 must restore the mixer default, not a hardcoded 1',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement:
      "state.audio.setLevel(kind, member === set ? n(0) : kind === 'KOE' ? 1 : undefined);",
  },
  {
    id: 'l3s3.mov-level-reset-wrong-value',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom MOV volume reset cmd:63.264 must restore the mixer default, not a hardcoded 1',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement:
      "state.audio.setLevel(kind, member === set ? n(0) : kind === 'MOV' ? 1 : undefined);",
  },
  {
    id: 'l3s3.all-level-reset-wrong-value',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom ALL volume reset cmd:63.40 must restore the mixer default, not a hardcoded 1',
    target: 'state.audio.setLevel(kind, member === set ? n(0) : undefined);',
    replacement:
      "state.audio.setLevel(kind, member === set ? n(0) : kind === 'ALL' ? 1 : undefined);",
  },
  {
    id: 'l3s3.bgm-switch-set-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom BGM sound switch setter cmd:63.35 must store the supplied on/off value',
    target: 'state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));',
    replacement: 'state.audio.setEnabled(kind, member === reset ? undefined : !Boolean(n(0)));',
  },
  {
    id: 'l3s3.bgm-switch-reset-disabled',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom BGM sound switch reset cmd:63.102 must restore the enabled default',
    target: 'state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));',
    replacement:
      "state.audio.setEnabled(kind, member === reset ? (kind === 'BGM' ? false : undefined) : Boolean(n(0)));",
  },
  {
    id: 'l3s3.pcm-switch-reset-disabled',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom PCM sound switch reset cmd:63.104 must restore the enabled default',
    target: 'state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));',
    replacement:
      "state.audio.setEnabled(kind, member === reset ? (kind === 'PCM' ? false : undefined) : Boolean(n(0)));",
  },
  {
    id: 'l3s3.se-switch-reset-disabled',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'syscom SE sound switch reset cmd:63.105 must restore the enabled default',
    target: 'state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));',
    replacement:
      "state.audio.setEnabled(kind, member === reset ? (kind === 'SE' ? false : undefined) : Boolean(n(0)));",
  },
  {
    id: 'l3s3.nowait-set-inverted',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom message_nowait setter cmd:63.49 must store the supplied flag, not negate it',
    target: 'member === 49 ? Boolean(n(0)) : state.playbackDefaults.messageNowait,',
    replacement: 'member === 49 ? !Boolean(n(0)) : state.playbackDefaults.messageNowait,',
  },
  {
    id: 'l3s3.run-system-scene-params-unfiltered',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom call_scene cmd:63.236 must forward only int/string scene parameters to runSystemScene',
    target: "? values.filter((value) => typeof value === 'number' || typeof value === 'string')",
    replacement: '? values',
  },
  {
    id: 'l3s3.comment-write-dropped',
    file: 'src/engines/siglus/syscom-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'syscom save comment writer cmd:63.180 must store s(1) as the slot comment (not drop it)',
    target: 'if (addr) await writeSlotOf(state, addr[0], addr[1], {...save, comment: s(1)});',
    replacement: 'if (addr) await writeSlotOf(state, addr[0], addr[1], {...save});',
  },
  {
    id: 'l3s3.math-max-min',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'math.max cmd:39.3 must return the larger signed int32 argument, not the smaller',
    target: 'if (member === 3) return Math.max(n(0) | 0, n(1) | 0); // 0x55ef25',
    replacement: 'if (member === 3) return Math.min(n(0) | 0, n(1) | 0); // 0x55ef25',
  },
  {
    id: 'l3s3.script-quake-stopped-inverted',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script quake-stop setter cmd:64.11 must store Boolean(n(0)) into quakeStopped, not its inverse',
    target: 'state.quakeStopped = Boolean(n(0)); // 0x563784 (+0x494 set)',
    replacement: 'state.quakeStopped = !Boolean(n(0)); // 0x563784 (+0x494 set)',
  },
  {
    id: 'l3s3.script-quake-stopped-get-inverted',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'script quake-stop getter cmd:64.23 must return quakeStopped, not its inverse',
    target: 'if (member === 23) return Number(state.quakeStopped); // 0x56379e (+0x494 get)',
    replacement: 'if (member === 23) return Number(!state.quakeStopped); // 0x56379e (+0x494 get)',
  },
  {
    id: 'l3s3.script-time-stopped-pause-dropped',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script time-stop setter cmd:64.66 must also pause the display via setScenePaused(timeStopped)',
    target:
      '    state.timeStopped = Boolean(n(0));\n    state.display?.setScenePaused(state.timeStopped);',
    replacement: '    state.timeStopped = Boolean(n(0));',
  },
  {
    id: 'l3s3.script-save-flag31-ignored',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script save-state flag cmd:64.31 must clear scriptFlag30 rather than leaving it set',
    target: 'state.scriptFlag30 = member === 30;',
    replacement: 'state.scriptFlag30 = true;',
  },
  {
    id: 'l3s3.script-joypad-override-reset-zero',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description:
      'script joypad override reset cmd:64.99 must restore the -1 Gameexe sentinel, not 0',
    target: 'state.joypadModeOverride = member === 98 ? n(0) | 0 : -1;',
    replacement: 'state.joypadModeOverride = member === 98 ? n(0) | 0 : 0;',
  },
  {
    id: 'l3s3.mov-playwait-member2-dropped',
    file: 'src/engines/siglus/system-commands.ts',
    area: 'lane3-syscom-audio',
    description: 'mov.play_wait cmd:20.2 must dispatch the non-skippable play-wait movie member',
    target: 'if (member === 2 || member === 3) return siglusPlayMovie(state, s(0), member === 3);',
    replacement: 'if (member === 3) return siglusPlayMovie(state, s(0), member === 3);',
  },
  {
    id: 'l3s3.pcmch-enable-level-254',
    file: 'src/engines/siglus/audio-dispatch.ts',
    area: 'lane3-syscom-audio',
    description: 'pcmch channel enable cmd:44.-1.*.14 must set the channel level to 255',
    target: 'opcode === 13 ? n(0) : opcode === 14 ? 255 : 0,',
    replacement: 'opcode === 13 ? n(0) : opcode === 14 ? 254 : 0,',
  },
];
