# SiglusEngine Multi-Layer Verification Coverage

Generated: `2026-12-25T00:34:23.190Z`

> Coverage layers are strictly separate. Matching hashes, CFG shape, or passing browser smoke tests never count as `statically_verified` without pinned Ghidra evidence.

In [verified-evidence.json](verified-evidence.json), `verifiedAt` dates the original native review and `sourceReviewedAt` dates the mapping to current handlers and dependencies. Entries without a reviewed snapshot remain unverified and do not contribute to the stale count.

Run `node tools/siglus-inventory/ledger.mjs check --strict-stale` to check the committed ledger against the source tree and evidence records. Add `--native` with the game executables and Ghidra inventories mounted to verify binary identities and function bytes. These checks never rewrite the evidence.

## Binary Corpus (10 Revisions)

| ID | Title | FileVersion | Container | Discovered Functions | Analyzed SHA-256 (prefix) |
| --- | --- | --- | --- | ---: | --- |
| `angel-beats` | Angel Beats! -1st beat- | `1.1.80.7` | `packed-pe` | 5 | `c39fb9f8e9486d4f` |
| `hoshiori-rikka` | Hoshi Ori Yume Mirai - Rikka to Anata | `1.1.80.8` | `direct-pe` | 21,432 | `251c57cecde9613a` |
| `ginharu` | GinHaru | `1.1.102.1` | `direct-pe` | 26,011 | `da87e1ac7e7138de` |
| `tsukikana` | Tsuki no Kanata de Aimashou | `1.1.134.0` | `direct-pe` | 31,265 | `2fd87b8186d76849` |
| `ssr` | Tsuki no Kanata de Aimashou SweetSummerRainbow | `1.1.134.0` | `direct-pe` | 31,268 | `5b1eb99e8bc9c2f1` |
| `sprb` | Summer Pockets REFLECTION BLUE | `1.1.134.0` | `direct-pe` | 0 | `a4ba33502ca36ad4` |
| `hoshiori-pe` | Hoshi Ori Yume Mirai - Perfect Edition | `1.1.137.0` | `direct-pe` | 31,231 | `e34f5b020a85e210` |
| `fortune-world` | FORTUNE×WORLD | `1.1.137.0` | `sdwrap-embedded-pe` | 31,231 | `3b04dfc1d4b1e0ab` |
| `anemoi` | anemoi | `1.1.141.3` | `direct-pe` | 21,067 | `778e27f4e629ce8b` |
| `sunnyside` | Summer Pockets Sunnyside Stories | `1.1.142.1` | `sdwrap-embedded-pe` | 0 | `5047a601cbb896fc` |

## Multi-Layer Coverage Summary

| Layer / Kind | total | discovered | cross_version_matched | understood | implemented | statically_verified | unit_tested | interaction_tested | mutation_tested | browser_verified | leaf_verified | wrapper_dispatch | platform_boundary | stale |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Overall** | 2,314 | 2,314 | 2,314 | 2,246 | 2,309 | 2,246 | 2,266 | 2,161 | 2,156 | 1,457 | 2,140 | 0 | 106 | 0 |
| `asset_decoder` | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 0 | 0 | 0 |
| `native_function` | 48 | 48 | 48 | 48 | 47 | 48 | 48 | 47 | 47 | 30 | 47 | 0 | 1 | 0 |
| `command` | 1,439 | 1,439 | 1,439 | 1,389 | 1,435 | 1,389 | 1,406 | 1,386 | 1,387 | 869 | 1,377 | 0 | 12 | 0 |
| `property` | 439 | 439 | 439 | 421 | 439 | 421 | 424 | 422 | 421 | 313 | 421 | 0 | 0 | 0 |
| `gameexe_key` | 381 | 381 | 381 | 381 | 381 | 381 | 381 | 299 | 294 | 238 | 288 | 0 | 93 | 0 |

## Targeted Mutation Testing Summary

- Generated: `2026-12-18T01:11:45.307Z`
- Total Mutants: **2806** | Killed: **2806** | Surviving: **0** | Equivalent: **0** | Invalid: **0** | Timed Out: **0**
- Effective Kill Rate (killed / (killed + surviving + timed_out)): **100%**

## Top Priority Burn-Down Queue (Unverified / Stale / Modified in 1.1.141.3)

| Priority | Entry ID | Kind | Surface | Calls (8 games) | Games | Modified in 1.1.141.3 | Stale |
| ---: | --- | --- | --- | ---: | ---: | --- | --- |
| 368 | `prop:38.2.-1.*.93.-1.*.93.-1.*.111.-1.*` | `property` | `stage.object` | 29 | 1 | yes | no |
| 364 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.53` | `command` | `stage.object` | 27 | 1 | yes | no |
| 348 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.63.2` | `command` | `stage.object` | 21 | 1 | yes | no |
| 333 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.51.0` | `command` | `stage.object` | 16 | 1 | yes | no |
| 329 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.72.2` | `command` | `stage.object` | 4 | 2 | yes | no |
| 322 | `prop:38.2.-1.*.93.-1.*.93.-1.*.30` | `property` | `stage.object` | 13 | 1 | yes | no |
| 318 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.127` | `command` | `stage.object` | 12 | 1 | yes | no |
| 318 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.120` | `command` | `stage.object` | 12 | 1 | yes | no |
| 316 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.64.2` | `command` | `stage.object` | 2 | 2 | yes | no |
| 316 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.51.2` | `command` | `stage.object` | 2 | 2 | yes | no |
| 310 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.99` | `command` | `stage.object` | 10 | 1 | yes | no |
| 310 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.112.-1.*.0` | `command` | `stage.object` | 10 | 1 | yes | no |
| 310 | `prop:37.2.-1.*.93.-1.*.93.-1.*.46` | `property` | `stage.object` | 10 | 1 | yes | no |
| 301 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.51.5` | `command` | `stage.object` | 8 | 1 | yes | no |
| 301 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104` | `command` | `stage.object` | 8 | 1 | yes | no |
| 301 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.126` | `command` | `stage.object` | 8 | 1 | yes | no |
| 301 | `cmd:37.2.-1.*.93.-1.*.93.-1.*.120` | `command` | `stage.object` | 8 | 1 | yes | no |
| 296 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.54.2` | `command` | `stage.object` | 7 | 1 | yes | no |
| 296 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.39` | `command` | `stage.object` | 7 | 1 | yes | no |
| 296 | `prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.3` | `property` | `stage.object` | 7 | 1 | yes | no |
| 296 | `prop:38.2.-1.*.93.-1.*.93.-1.*.54.-1.*` | `property` | `stage.object` | 7 | 1 | yes | no |
| 291 | `cmd:37.2.-1.*.93.-1.*.93.-1.*.159` | `command` | `stage.object` | 6 | 1 | yes | no |
| 291 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.67.0` | `command` | `stage.object` | 6 | 1 | yes | no |
| 291 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.68.0` | `command` | `stage.object` | 6 | 1 | yes | no |
| 285 | `cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.132` | `command` | `stage.object` | 5 | 1 | yes | no |

## Tier C Cross-Version Semantic Verification Summary (8 Revisions)

- **Monotonic additive dispatcher evolution (`1.1.80.8` → `1.1.141.3`)**: Direct disassembly across all 7 unpacked revisions (`hoshiori-rikka` `1.1.80.8`, `ginharu` `1.1.102.1`, `tsukikana`/`ssr` `1.1.134.0`, `hoshiori-pe`/`fortune-world` `1.1.137.0`, `anemoi` `1.1.141.3`) confirms strictly monotonic switch-table growth (`global`: `149→151→152→155`, `object`: `173→173→181→182→188`, `syscom`: `324→330→332→341`, `script`: `82→86→95→97→100`, `mwnd`: `79→81`, `system`: `14→17→18`) with zero case-ID renumbering across revisions.
- **Byte-identical `1.1.137.0` pair**: `hoshiori-pe` (`direct-pe`) and `fortune-world` (`sdwrap-embedded-pe`) share 100% byte-identical engine code across all 55 structural anchors.
- **Direct cross-version clamp & handler verification**: Identical `syscom` clamps (`message_speed <= 100`, `auto_moji <= 500`, `auto_min <= 5000`, `koe_mode in {0,1,2}`) verified directly in `1.1.80.8`, `1.1.134.0`, and `1.1.141.3`; identical `syscom 330/331` (`get_system_extra_int/str_value`) verified in `1.1.134.0` (`0x569351`/`0x569381`) and `1.1.141.3` (`0x56d9a5`/`0x56d9d6`).
- **Packed-binary static boundary (`angel-beats`, `1.1.80.7`)**: Preserved explicitly as `packed_binary_blocker` without fabricated matches; validated programmatically against its real `Scene.pck`/`Gameexe.dat` corpus and headless browser audit.

## Unresolved Coverage Gaps & Indirect-Call Frontiers

- **Packed binary blocker** (`angel-beats` `1.1.80.7`): On-disk executable is statically packed; static analysis cannot expose unpacked engine dispatchers without execution (prohibited).
- **Indirect-call frontier** (`hoshiori-rikka` `1.1.80.8`): reachable lower bound `>= 2913` functions; **551** reachable functions contain **2072** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`ginharu` `1.1.102.1`): reachable lower bound `>= 2986` functions; **582** reachable functions contain **2139** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`tsukikana` `1.1.134.0`): reachable lower bound `>= 3177` functions; **632** reachable functions contain **2334** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`ssr` `1.1.134.0`): reachable lower bound `>= 3176` functions; **632** reachable functions contain **2335** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`hoshiori-pe` `1.1.137.0`): reachable lower bound `>= 3168` functions; **640** reachable functions contain **2347** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`fortune-world` `1.1.137.0`): reachable lower bound `>= 3168` functions; **640** reachable functions contain **2347** unresolved indirect-call / vtable / function-pointer sites.
- **Indirect-call frontier** (`anemoi` `1.1.141.3`): reachable lower bound `>= 2958` functions; **546** reachable functions contain **2472** unresolved indirect-call / vtable / function-pointer sites.
- **Cross-version unresolved** (`angel-beats` → `hoshiori-rikka`): **2913** functions left explicitly unresolved (packed binary blocker).
- **Cross-version unresolved** (`hoshiori-rikka` → `ginharu`): **613** functions left explicitly unresolved.
- **Cross-version unresolved** (`ginharu` → `tsukikana`): **769** functions left explicitly unresolved.
- **Cross-version unresolved** (`tsukikana` → `ssr`): **317** functions left explicitly unresolved.
- **Cross-version unresolved** (`ssr` → `hoshiori-pe`): **259** functions left explicitly unresolved.
- **Cross-version unresolved** (`fortune-world` → `anemoi`): **4055** functions left explicitly unresolved.

## Confirmed & Resolved Discrepancies

- `disc-001-database-member-ids` [fixed]: player.ts dispatched database.check_item_no on member 2 and check_column_no on member 3, and omitted members 5 (find_num), 6 (find_str case-insensitive, 0x5ca130), and 7 (find_str_real case-sensitive, 0x5ca2d0). Native 0x55fb30 maps 3=check_item_no, 4=check_column_no, 5=find_num, 6=find_str, 7=find_str_real.
- `disc-002-cgtable-disable-and-reverse-lookup` [fixed]: cgtable members 7 (set_disable) and 8 (set_enable) were no-ops instead of toggling automatic CG flag recording (+0x496), and member 10 (get_name_by_flag_no) was missing.
- `disc-003-counter-frame-and-check-value` [fixed]: counter handler omitted cases 10 (start_frame), 12 (start_frame_loop), and 7 (check_value: returns 1 iff current counter value >= target).
- `disc-004-math-tostr-tan-zen-zero-sqrt` [fixed]: math handler omitted 2-arg tostr(val, width) (0x55e8a0), tan (member 8 -> 0x562eb0), tostr_zen_zero (member 13), and sqrt (member 14, negative clamped to 0).
- `disc-005-pcmevent-random-tuple-and-stop-arg` [fixed]: player.ts parsed pcmevent.start_random (52.-1.*.2, 258 calls across 5 games) as [file, minTime, maxTime, probability] instead of native [file, probability, minTime, maxTime], and unconditionally stopped audio on pcmevent.stop (52.-1.*.3) instead of gating the 100ms fade-stop on arg0 != 0.
- `disc-006-global-call-stack-vs-backlog` [fixed]: player.ts mapped global commands 138/139/140/141 (0x8a..0x8d -> 0x5c71f0 on DAT_00ae1a68 call_list) to message backlog mutations, wiping dialogue history on del_call_stack/clear_call_stack instead of pruning VM farcall frames.
- `disc-007-msgbk-clear-member-6` [fixed]: msgbk dispatcher (root 145) omitted member 6 (msgbk.clear) which clears message history entries.
- `disc-008-database-cnt-member-1` [fixed]: database root 105 omitted member 1 (database.cnt, 0x54fc20 case 0x69 member 1).
- `disc-009` [fixed]: 1-arg create_string/create_number/create_weather/create_save_thumb/create_movie default disp=0 (FUN_005f5010->0x5f5730), create_movie auto_free defaults true (0x55b415), and create_number sets type=5 for get_pat_cnt (0x55a94f).
- `disc-010` [fixed]: object.get_pixel_color_a/r/g/b (100..103, 0x55aa4b..0x55ab72) 2-arg overload pushes pat=0, not object.pattern.
- `disc-011` [fixed]: All 12 object color/transparency setters (27, 28..34, 23, 57..59) clamp strictly to [0, 255] via FUN_00558ad0..FUN_00558ce0.
- `disc-012` [fixed]: Added native object.init_param (37, FUN_005f5730(1)), get_string (135), get_number (136), clear_button_call (60), set_rotate (50), 3-arg z overloads, get_button_group/action/se/push_keep/alpha_test (189/190/191/119/176), get_size_z (47), child_sort_type (166/167).
- `disc-013` [fixed]: Added object 3D/flag properties (5/8/11/14/44/92/139/144/146/147/148/168/186/187), missing intevent channels (65/66/79/82/114), object.f sets/clear/init/bit-views (111), and x_rep/y_rep/z_rep/tr_rep clear (8).
- `disc-014` [fixed]: syscom message_speed upper clamp was 255 instead of native 100 (0x64), and auto_minimum_wait upper clamp was 10000 instead of native 5000 (0x1388).
- `disc-015` [fixed]: syscom set_koe_mode (148) did not clamp values outside {0, 1, 2} to 0 as native 0x56c7fd does.
- `disc-016` [fixed]: syscom get_quick_save_value (184) was missing from player.ts.
- `disc-017` [fixed]: Added uncalled Tier B syscom handlers: sound_onoff (280..282 with 0..31 bounds and playbackVolume gating), font_bold/shadow/init_font_name, local_extra_switch/mode, auto_mode_wait_onoff, mwnd_filter_mode, dialog confirm toggle, and msg_back getters.
- `disc-018` [fixed]: player.ts systemOption() looked up CONFIG.<NAME>_ONOFF (underscore) instead of native Gameexe.dat dot-form CONFIG.<NAME>.ONOFF, breaking all 8 CONFIG.*.ONOFF defaults including WHEEL_NEXT_MESSAGE.ONOFF across 6 games and SKIP_WIPE_ANIME.ONOFF in anemoi.
- `disc-019` [fixed]: syscom 330 (get_system_extra_int_value) and 331 (get_system_extra_str_value) were missing in player.ts despite tsukikana and ssr defining 22 SYSTEM.EXTRA_STR_VALUE entries.
- `disc-020` [fixed]: syscom 164..166 (global_extra_mode), 189..191 (object_disp_flag, separated from local_extra_switch 300/301), 311..313 (mouse_cursor_hide_onoff), and 317..319 (mouse_cursor_hide_time) now initialize and reset from their real Gameexe.dat CONFIG.* defaults.
- `disc-021` [fixed]: effect properties 3..13 now clamp strictly to [0, 255], props 31/32 normalize to boolean 0|1, and effect intevent channels 14..16 now map to x/y/z (props 0..2) in addition to 17..27.
- `disc-022` [fixed]: pcmch.stop() (5) 0-arg overload now defaults fade to 100ms, added missing pcmch.pause() (10, 100ms default) + SiglusAudio.pausePcm(), pcmch.play now supports named(9) se_no and clamps named(3) volumeType to [-1..31] else 2, and bgm.play now supports named(2) wait_flag.
- `disc-023` [fixed]: Fixed VM user-command (include >= 0) call unwinding when intermediate caller is pruned by del_call_stack/clear_call_stack, fixed str.mid negative start clamping end=clamp(rawStart+len, clampedStart, len), and fixed str.search_last("") returning native -1.
- `disc-024` [fixed]: CFG scanner uncovered cmd:39.22 (math.angle / atan2(y2-y1, x2-x1) in [0..3599] tenths of a degree) called in fortune-world:__va_effect_ss_cmd_particle, which was missing in player.ts; also implemented Tier B math.asin (16), math.acos (17), and math.atan (18) with native round-half-away-from-zero (0x55eea0).
- `disc-025` [fixed]: Native intlist dispatcher 0x55d3d0 maps member 6 to bit16 (16-bit unsigned) and member 7 to bit8 (8-bit unsigned), NOT 1<<(m-3). player.ts omitted 31.6.-1.* (Z.bit16, 30 occurrences across tsukikana & ssr) leaving it unaliased to this.system and unpersisted, and swapped 6/7 in object.f bit views. Fixed across Z (31), G (32), object.f (111), and VM A..F (25..30).
- `disc-032` [fixed]: effect.begin_layer (prop 33) and end_layer (prop 34) defaulted to 0 instead of native INT32_MIN (-2147483648) / INT32_MAX (2147483647), and stage wipe never promoted back-stage effects (37.4.-1.*) to front (38.4.-1.*) with wipe_copy (31) / wipe_erase (32) semantics.
- `disc-033` [fixed]: screen.quake type 0 wrongly parsed parameter[1] as degrees instead of the native 8-way compass table (0..7, out-of-range -> [0,0]), type 1 lacked bidirectional centered [-power/2..+power/2] waveform, and type 2 zoom quake used sine scaling instead of native quadratic 0x3e800/(256-power).
- `disc-034` [fixed]: global.koe_stop (68) ignored both its 100ms 0-arg default fade and explicit arg0 fade, and global.wipe/wipe_all/mask_wipe (7/23/50/51) defaulted omitted duration to 0ms instead of native 500ms.
- `disc-035` [fixed]: syscom 301 (get_local_extra_switch_onoff) returned 0 instead of reading the 3rd-field default_onoff from SYSCOMMENU.LOCAL_EXTRA_SWITCH.%03d, and SiglusDisplay.showHistory omitted MSGBK.MOJI_SHADOW_COLOR, ACTIVE_MOJI_{FUCHI,SHADOW}_COLOR, FILTER_MARGIN, and SEPARATOR_{TOP,BOTTOM}_FILE.
- `disc-036` [fixed]: global.mask_wipe/mask_wipe_all (50/51) omitted named arg parsing (type=0, time=1, speed_mode=2, option=3, start/end_order=4/5, start/end_layer=6/7) and wipeType=1 instant behavior, and wipe/wipe_all (7/23) ignored 0x616060 (startOrder,startLayer)..(endOrder,endLayer) front-object preservation.
- `disc-037` [fixed]: stage.effect (37.4/38.4/70.31) snapped intevent values immediately instead of animating over duration via 0x5d3d40/0x609bb0 (missing loop/turn ops 1/2/8/9), dropped x/y offsets, and applied stage-scoped color filters over message/system layers instead of stageContent.
- `disc-038` [fixed]: screen.quake[] (70.25.-1.*, 0x54ea00) shook message/system overlays even on stage-only ops 0..3 (default order [0, 0]) and ignored explicit overload 2+ begin_order/end_order (args 4/5); ops 0..3 now animate stageContent while start_all (ops 4..7) and endOrder>=MWND.ORDER animate sceneLayers.
- `disc-039` [fixed]: Object blend mode 2 (D3DBLENDOP_REVSUBTRACT) was unimplemented on stage objects/GAN layers and composite G00 layers (which also omitted blend=4 screen); added pixel-exact compositeReverseSubtract and inverted-RGB multiply SVG filter.
- `disc-040` [fixed]: SiglusAudio.setChannelLevel/start did not track volumeFadeEnds for wait_fade (0x612990, bgm 42.5/15 & pcmch 44.-1.*.7/8), and pcmch.play/ready (44.-1.*.0/11, 0x5644d0/0x60f820) rejected named(1) wait_flag and named(5) bgm_fade2_target.
- `disc-041` [fixed]: global.mask[].x_eve/y_eve (135.-1.*.2/3, 0x55be20->0x5590e0) snapped mask offsets immediately instead of animating maskPosition via ObjectIntEvent, and wait (op 4/10) awaited Infinity on looping mode 1/2 mask events.
- `disc-042` [fixed]: object.click_disable (prop 139, 0x5594ef) did not mark stage objects dirty when toggled and SiglusDisplay never disabled pointer/click hit-testing on clickDisable buttons.
- `disc-043` [fixed]: global.exkoe_play/wait/wait_key (87..89, 0x54fc20 cases 0x57..0x59 -> 0x60e7a0) ignored named args 0..4 and checked args.length > 1 instead of positional > 1, misinterpreting named(4)=play_speed_flag as chara_no and dropping playbackRate.
- `disc-044` [fixed]: global.capture_to_file (144, 0x54fc20 case 0x90) hardcoded capture dimensions 0x0 and ignored named(3)=width and named(4)=height passed by camera capture scenes.
- `disc-045` [fixed]: global.wipe/wipe_all/mask_wipe/mask_wipe_all (7/23/50/51, 0x56e0d0 -> 0x6b3640 -> 0x6b3800) dropped named(9)=key_wait_mode and named(11)=start_time, and global.wait_wipe (103, 0x54fc20 case 0x67) dropped named(0)=key_wait_mode.
- `disc-046` [fixed]: msgbk (145, 0x555b20 -> 0x555860) ignored named(0)=scene_name, named(1)=line_no, and named(2)=no_save_flag (and add_koe misread named args as chara_no), and object.create_movie (120..143, 0x55b415..0x55b551) dropped named(1)=real_time_flag.
- `disc-047` [fixed]: serializeDrawObject/captureSave omitted live DrawObject animations (intEvents, scaleEvents, positionEvents, patternCycle, horizontalMotion, movement), stageEffects[].events, and maskEvents across save/load round-trips, and orderedObjects ignored object.childSortType.
- `disc-048` [fixed]: parseSelbtnArgs() mis-mapped global.selbtn/mwnd.selbtn named args (native: named(1)=captureFlag, named(2)=selStartCallScene, named(3)=selStartCallZNo, named(4)=syncType; previously 1=syncType, 3=templateNo, 4 dropped), and readSelbtnTemplate()/showSelbtn() omitted SELBTN.nnn.{LINE_WIDTH, MOJI_SHADOW_COLOR, MOJI_FUCHI_COLOR, MOJI_HIT_SHADOW_COLOR, MOJI_HIT_FUCHI_COLOR}.
- `disc-049` [fixed]: Implemented missing syscom local_extra_mode commands (23, 57, 58, 59, 62, 63, 64) and local_extra_switch enable/exist/check commands (302..306) with 0..3 bounds checks, SYSCOMMENU.LOCAL_EXTRA_{MODE,SWITCH}.%03d config defaults, and save/load serialization.
- `disc-050` [fixed]: Implemented NAME_{MOJI,SHADOW,FUCHI}_COLOR for separate speaker names and MWND.DEFAULT_MWND_NO and MWND.DEFAULT_SEL_MWND_NO defaults.
- `disc-051` [fixed]: Parsed and applied MWND.nnn.{NOVEL_MODE, MSG_BACK_INSERT_NL, FACE_HIDE_NAME, TALK_MARGIN, OVERFLOW_CHECK_SIZE, NAME_WINDOW_SIZE}: NOVEL_MODE preserves text across beginMessage(), MSG_BACK_INSERT_NL=0 merges same-speaker backlog lines, and FACE_HIDE_NAME suppresses speaker name while face portrait is shown.
- `disc-052` [fixed]: Parsed WAKU.nnn.{PAGE_ICON_NO, ICON_POS_TYPE}; preloaded pageIconNo into waitIcons and honored page-vs-key icon selection and positioning in updateWaitIcon().
- `disc-053` [fixed]: global.koe (18/90/91) and playVoiceSafe() now suppress voice playback when voiceMode===1 (text-only) and apply jitan voiceSpeedRate/100 according to voiceSpeedSwitches[auto ? 1 : 0].
- `disc-054` [fixed]: Parsed and wired LOAD.WIPE (with syscom.load 256 args[3] wipe flag -> pendingLoadWipe), CHRKOE.NOT_LOOK_NAME_STR, MSGBK.MSG_CLICK_ACTION (1=voice replay, 2=jump), EXCALL/MSGBK/MWND.ORDER and MWND.*_LAYER_REP, EMOJI.NNN, and CONFIG.MESSAGE_CHRCOLOR.ONOFF.
- `disc-055` [fixed]: Removed dead write-only fields (lastInputSampleAt, lastInputSampleScene, filter, filterFrame), added script 64.20 mouseMoveByKeyDisabled clear alongside 64.19, and hardened releaseSystemObjects() to clear systemFrontObjects, systemFrontObjectsDirty, and EXCALL backButtonGroups (>=100000).
- `disc-056` [fixed]: Aligned SiglusVm string leaf commands to native x86: ASCII-only upper/lower folding, get_code out-of-bounds returning -1, tonum without leading whitespace skip + 32-bit signed wrap, mid_len negative-start raw limit, and search_last('') returning receiver.length (correcting Ghidra __fastcall omission in disc-023).
- `disc-057` [fixed]: Extended intlist bit views (bit/bit2/bit4/bit16/bit8) and recursive sets/clear/get_size to all intlist containers (A..F, cur_call.L, declared local/scene/global intlists), made out-of-bounds clear/setList non-throwing, defaulted unset G[] to 0, and coerced Z[] writes to signed 32-bit int.
- `disc-058` [fixed]: Preserved intEvent base_value (+0x04) across loop/turn and end across all 4 surfaces (runObjectIntEvent, x_rep_eve/y_rep_eve via offsetEvents.to, effectCommand, maskEvents), kept active loop/turn events alive on wait/wait_key, cleared finished tr_eve opacity on wait, and returned undefined in evalObjectIntEvent for unknown easing != 0/1/2.
- `disc-059` [fixed]: object.init_param (command 37) now also clears object.flags, object.gan, frameActionChannelCount, and object-scoped frameActions/frameActionCounters.
- `disc-060` [fixed]: Implemented objbtngroup get_result (15) & get_result_button_action (16), init (4) resetting groupProps, optional cancel_se_no on start_cancel (10)/sel_cancel (1), stage.objbtngroup alloc(1)/free(2), and EXCALL groupCancelSe/lastGroupResults/lastGroupActions cleanup in releaseSystemObjects().
- `disc-061` [fixed]: Fixed swapped args[6] (shadowMode) vs args[7] (outlineColor) and 4-arg/7-arg MWND color defaults on object.set_string_param (command 104).
- `disc-062` [fixed]: bgm.play with named(2) wait_flag=1 now forces loop=false so playback finishes; pcmch.play/ready guards positional file on positional > 0 and applies native source precedence (file > bgm_name > koe_no > se_no).
- `disc-063` [fixed]: script.75 now reads only script flag +0x354 (skipUnreadOverride) independently of config playback.skipUnread.
- `disc-064` [fixed]: Completed stage.mwnd[idx] native parity: open_wait/open_nowait/close_wait/close_nowait/end_close/clear/size/check_open(65), full open/close anime getters/setters/resets (33..48), waku/filter getters/resets (78..83), layer/order (10..11), and window_pos/size/moji_cnt (66..77 with verified native 76=cnt_y [esi+0x164] vs 77=cnt_x [esi+0x160]).
- `disc-065` [fixed]: Implemented script 64.42..45 (set/get koe_dont_stop_on & koe_dont_stop_off) and wired native voice-stop precedence ((!+0x379) && (+0x37a || !KOE_DONT_STOP_ONOFF)) with 100ms fade on page advance and global/mwnd clear.
- `disc-066` [fixed]: SiglusAudio.bgm() and bgm.play (42.0) now treat re-playing the same track (ASCII case-insensitive) with both old and new loop=true as a no-op instead of restarting or fading out the playing BGM.
- `disc-067` [fixed]: Validated pcmevent named(3) volumeType to [-1..31] (else default 2), wired named(4) bgm_fade_target and named(11) bgm_fade_source, and cleared prior pcmevent timers on restart without stopping unrelated SE.
- `disc-068` [fixed]: counter.set(v) (case 0) now preserves active frame_mode range (+0xa2) and inverse-maps v to clamped elapsed time [0, loop ? duration-1 : duration] instead of destroying the frame range.
- `disc-069` [fixed]: mask[slot].x_eve/y_eve wait/wait_key (op 4/10) now only clears one-shot (mode===0) events, preserving active loop/turn mask animations.
- `disc-070` [fixed]: Global and indexed message-window koe use the cue's read flag before checking skip. Named argument 0 bypasses the voice portion of the later auto page wait. Named argument 1 bypasses skip suppression. The explicit wait commands wait at the voice command.
- `disc-071` [fixed]: Message-window open and open_wait await the opening animation. open_nowait starts the same animation and returns. Reopening cancels a pending close.
- `disc-072` [fixed]: Global and indexed message-window clear reset the fired skip trigger, one-shot async text mode, and auto character count.
- `disc-073` [fixed]: bgmtable.get_listened returns -1 for undeclared tracks. Listened state is recorded only for declared Gameexe tracks.
- `disc-074` [fixed]: CG completion counts table entries, including multiple entries sharing a flag. Stored flags without a table entry do not affect completion.
- `disc-075` [fixed]: Math command 39.9 uses signed 32-bit differences and returns INT32_MIN when integer conversion overflows.
- `disc-076` [fixed]: math.timetable follows the native multiplication and division order for linear and quadratic easing to preserve half-step rounding.
- `disc-077` [fixed]: math.sin and math.cos round the argument and the scaled result at each single-precision operation before truncation.
- `disc-078` [fixed]: Character voice controls use Gameexe CHRKOE defaults at startup and reset. Invalid group queries return zero and invalid setters leave the settings alone.
- `disc-079` [fixed]: Voices and PCM sources with an unlisted character number no longer inherit settings from a group with the same number.
- `disc-080` [fixed]: G00 preload slots retain the shared image resource for all cuts until the last slot releases it. Slot operations validate indices against the Gameexe count, which defaults to 16.
- `disc-081` [fixed]: Auto Skip availability uses separate Gameexe presence and enable flags. Syscom 209–213 can update and query both flags, including the combined check.
- `disc-082` [fixed]: Auto Mode availability uses separate Gameexe presence and enable flags through syscom 216–220. The message-frame Auto button tests both.
- `disc-083` [fixed]: Hide Message Window availability requires both Gameexe menu flags and permits a script veto. The script query, message-frame button, and Space shortcut all honor that state.
- `disc-084` [fixed]: Read Skip requires both menu flags and either a read page or permission to skip unread text. Syscom setters, the availability query, and the message-frame button honor those checks.
- `disc-085` [fixed]: Syscom 199 and 229 read and set the accumulated clock as signed days, hours, minutes, seconds, and milliseconds. The clock advances during the session and is saved per game.
- `disc-086` [fixed]: Math commands 39.19 through 39.21 use signed truncation with INT32_MIN on overflow. The base-2 handler divides the double-precision natural logarithm by single-precision logf(2).
- `disc-087` [fixed]: Save menu availability uses separate Gameexe SYSCOMMENU.SAVE exist and enable flags alongside an active save checkpoint through syscom 251–255, frame buttons, and syscom 5 reset.
- `disc-088` [fixed]: Load menu availability uses separate Gameexe SYSCOMMENU.LOAD exist and enable flags through syscom 258–262 independently of save slots, while quick-load frame buttons also require an existing quick save.
- `disc-089` [fixed]: Message Back menu availability combines Gameexe SYSCOMMENU.MSG_BACK exist and enable flags, non-empty backlog, and script prohibition across syscom 194–198, message-frame buttons, and wheel/PageUp navigation.
- `disc-090` [fixed]: Global intlist (A..F, Z, G) supports member 9 (get_size=2000), G.init (32.10) clears galleryFlags, and removed erroneous 23..28 no-op fallthrough in player.ts.
- `disc-091` [fixed]: math.rand (39.0) and math.limit (39.10) swap reversed bounds; math.sqrt (39.14) multiplies sqrt(val) by scale (arg1) before truncation; added math.tochar (39.23).
- `disc-092` [fixed]: Direct screen (root 70) effect properties (0, 2..8, 10, 19..21, 26, 27) and intEvent channels (11..18, 22..24, 28..30) alias screen.effect[0] (slot 70.0).
- `disc-093` [fixed]: Added non-blocking mov.play (20.0) and mov.stop (20.1) alongside blocking mov.play_wait (20.2) and mov.play_wait_key (20.3).
- `disc-094` [fixed]: Added input wait/wait_key (86.4/5), directional queries up/down/left/right (86.6..9), get_last_input_device (86.10), key.wait_key (24.1), and keylist < 256 bounds check.
- `disc-095` [fixed]: frame_action end/overwrite/expiration invoke final callback with is_end_action()=1 (member 4) and counter pinned to endTime (or 0 when -1); added system.get_language (92.16) and msgbox/debug ops (92.17..21).
- `disc-096` [fixed]: RETURN_SEL (syscom 230..234) unified into syscomMenus reading Gameexe SYSCOMMENU.RETURN_SEL exist/enable defaults, checked by returnSelAvailable() in both syscom 234 and return_sel frame button, with legacy save migration.
- `disc-097` [fixed]: RETURN_MENU (syscom 237..241) unified into syscomMenus reading Gameexe SYSCOMMENU.RETURN_MENU and properly reset by syscom 5 (init_syscom_flag), with legacy save migration.
- `disc-098` [fixed]: Added GAME_END menu controls (syscom 244..248) reading SYSCOMMENU.GAME_END, and made CONFIG message-frame button enforce SYSCOMMENU.CONFIG exist/enable alongside CONFIG_SCENE.
- `disc-099` [fixed]: syscom 5 (init_syscom_flag) now resets runtime toggles (*DAT_00ae19e0 = 0: readSkipEnabled, autoSkipEnabled, userMessageHidden), all SYSCOMMENU exist/enable flags, and all 6 local_extra switch/mode maps back to Gameexe defaults.
- `disc-100` [fixed]: Added replay_koe suite (syscom 288/289/291/292/293), unconditional lastKoeNo/lastKoeChar recording in messageVoice (even when muted/skipping), reset on clearMessageWaitState and return_to_menu, voiceSpeedSwitches[2] (+0x156) jitan rate on replay, and koe_play frame button parity.
- `disc-101` [fixed]: Added syscom 322/323 (get_quick_save_append_dir/name) and syscom 294/295 (current save-point title [0xae1aa4+0x40] and message [0xae1aa4+0x58]).
- `disc-102` [fixed]: Wipe mode 60 now uses wipeSoftness() so negative softness maps to 0 (sharp edge) instead of 1, and qsave/qload frame buttons enforce QUICK_SAVE.CNT > 0.
- `disc-103` [fixed]: Unified sound_volume[0..4]/sound_onoff[0..4] with BGM/KOE/PCM/SE/MOV mix slots; matched native playbackVolume volumeType dispatch (-1=ALL only, 0..4=BGM..MOV, 5..15=255, 16..31=ALL*sound_volume[t]); routed se.play_by_koe_no (channel=se) to SE mix kind instead of KOE.
- `disc-104` [fixed]: Supported multi-group CHRKOE membership per character ID: characterFactor multiplies all matching groups via Math.trunc((vol * groupLevel) / 255) and mutes when any matching group is disabled.
- `disc-105` [fixed]: Initialized SiglusAudio disabled mix channels from CONFIG.VOLUME.{ALL,BGM,KOE,PCM,SE,MOV}_ONOFF and restored Gameexe *_ONOFF defaults on syscom init_*_onoff (101..105, 267).
- `disc-106` [fixed]: object.init_param (37) now resets renderFlags (+0x9d8); object.init/free (35/36), init_param (37), and all create* commands (38/39/40/41/116/120..122/129/132/143/170) now clear stale object frameActions.
- `disc-107` [fixed]: Removed erroneous y_rep (63) dirty-marking exclusion; materialized emptyDrawObject() on container-slot mutations (set_clip/rep/etc.); defaulted 1-arg x_rep/y_rep/z_rep/tr_rep.clear end index to length-1; normalized clip[0] (clip_use) to 0|1 in both property 18 and command 160.
- `disc-108` [fixed]: object.create (38) with an empty filename now clears the slot and its frameActions cleanly instead of throwing or leaving stale state.
- `disc-109` [fixed]: Parsed FLAG.CNT (default 1000, [0..10000]), GLOBAL_FLAG.CNT (default 1000, [0..10000]), and CALL_FLAG.CNT (default 50, [0..256]) into SiglusVm instead of hardcoding 2000; added strlist.get_size (34.4, 35.4, 83.1.4), cur_call.L.get_size (83.0.9), cur_call.L/K dynamic resize/init (83.0.2/10, 83.1.2/3), and configured word-count scaling for bit-view get_size.
- `disc-110` [fixed]: CD_RETURN (op 21) now type-checks the returned scalar against expectedRetForm (10=int, 20=str), coercing mismatched return types to 0 or empty string; str.mid wraps rawStart+len as a signed 32-bit integer.
- `disc-111` [fixed]: script.start_bgm_fade / end_bgm_fade (64.36/37) now maintain a persistent scriptBgmFade (+0x497) flag on SiglusAudio/PlayerSave instead of clobbering voiceDuck; voice-triggered BGM ducking now requires effective KOE volume > 0.
- `disc-112` [fixed]: Implemented missing script (root 64) flags and getters with save/load persistence: 64.9 (get_mwnd_anime_off, +0x37e), 64.56/57 (+0x381), 64.68..73 (+0x49d..+0x49f), and 64.77..82 (mouse_cursor_hide_onoff +0x364 & hide_time +0x368 overrides with -1 reset).
- `disc-113` [fixed]: evalObjectIntEvent now truncates evaluated values to signed integers matching native (int) casts and preserves signed delay_time (allowing negative pre-advance); runObjectIntEvent wait/wait_key (4/10) now clears stale DOM positionEvents/scaleEvents/horizontalMotion.
- `disc-114` [fixed]: input[0]/input[1] (86.0/86.1) now aggregate the native confirm/cancel source lists: confirm = {VK_LBUTTON, VK_RETURN, 'X', pad A 0x204} and cancel = {VK_RBUTTON, VK_ESCAPE, 'Z', pad B 0x205}, built at 0x645df4/0x645ebf from 0xa87540/0xa87550 and matched as a disjunction by 0x645280. Previously only the pointer surface was read, so X/Z and pad A/B never registered and Space incorrectly did.
- `disc-115` [fixed]: Mouse button queries (46.6/46.7 operations 1/4/5/6/7) now read only the native mouse button slice; the shared input state previously also carried Enter/Space/Escape presses, so mouse.left.is_down was true while Return was held and mouse.right.is_down while Escape was held. Keyboard state is recorded exclusively in the 0x6c0c00 keylist.
- `disc-116` [fixed]: Directional input (86.6..86.9) now ORs the keyboard, d-pad and stick entries of the 0x645a20 list for every state, including is_up (op 7); the previous code AND-ed the enabled pad sources and AND-ed the controller result with the keyboard for op 7. key[0x402..0x405] (root 24) no longer invents a directional remap because 0x552ff0 rejects key indices above 0xFF.
- `disc-117` [fixed]: Mouse flick angle command (46.6/46.7 op 0) now uses native cvttsd2si((180.0 - (angle / float(pi)) * 180.0) * 10.0) returning 0..1800 tenths of a degree instead of 0..10.
- `disc-118` [fixed]: The display ignored NAME_WAKU_NO and drew separate speaker text without its authored nameplate. The nameplate now follows NAME_WINDOW_POS and NAME_WINDOW_ALIGN independently of the text offset and is visible in both text modes when a separate name is visible. Regression disc-118 and disc-120 in siglus-stateful-interactions.test.mjs. Mutant mwnd.nameplate-window-align.
- `disc-119` [fixed]: Missing separate-name fill, shadow, and outline colors previously inherited the current dialogue window palette. Native uses the global MWND colors for missing name palette entries. Regression disc-119 in siglus-mwnd-layout.test.mjs. Mutant mwnd.name-palette-global-fallback.
- `disc-120` [fixed]: DOM text used a black shadow and outline even when the native glyph record selected separate name palette colors. DOM speaker names now use the resolved fill, shadow, and outline colors. Regression disc-118 and disc-120 in siglus-stateful-interactions.test.mjs. Mutant mwnd.dom-name-outline-color.
- `disc-121` [fixed]: Object button decisions deactivate the group and remain readable until a start, end, or reset. Stage free also discards decisions from groups that already deactivated. Regression disc-121 in siglus-stateful-interactions.test.mjs. Mutants player.objbtngroup-retain-decision and player.objbtngroup-reset-retained.
- `disc-122` [fixed]: Object button groups expose result code 0 before a decision, 1 on confirmation, and -1 on cancel. The result button is the selected ID or the hovered ID at cancellation. Regression disc-122 in siglus-stateful-interactions.test.mjs. Mutant player.objbtngroup-result-code.
- `disc-123` [fixed]: Object button group end clears its decision and active flag while preserving both result fields. Regression disc-123 in siglus-stateful-interactions.test.mjs. Mutant player.objbtngroup-end-retain-result.
- `disc-124` [fixed]: Story frame action callbacks, arguments, and elapsed counter state now survive saves and loads. Story saves exclude EXCALL and modal-front actions. Regression disc-124 in siglus-audit-invariants.test.mjs. Mutant player.frame-action-restore-clock.
- `disc-125` [fixed]: Wipes begin at the signed start_time on the original timeline. Previously the player shortened the duration and began from phase zero. Regression disc-125 in siglus-stateful-interactions.test.mjs. Mutant player.wipe-start-time-phase.
- `disc-126` [fixed]: Mask progress applies the quadratic curve before native 16.16 truncation. Unknown speed modes hold until the wipe finishes. Regression disc-126 in siglus-graphics.test.mjs. Mutant wipe.ease-after-quantization.
- `disc-127` [fixed]: GAN parsing treats signed nonpositive sequence and frame counts as empty lists, preserving the position of any following sequences. Regression disc-127 in siglus-graphics.test.mjs. Mutants gan.positive-sequence-count and gan.positive-frame-count.
- `disc-128` [fixed]: BGM, PCM, SE and voice volume getters retain the signed script value. Only the channel level sent to the mixer is clamped to 0–255. Regression disc-128 in siglus-audio-checkpoint.test.mjs. Mutants audio.channel-level-clamped-readback and audio.channel-level-unclamped-mixer.
- `disc-129` [fixed]: Creating an edit box moves focus to the new field after it is shown, so typing works immediately. Regression disc-129 in siglus-stateful-interactions.test.mjs. Mutant display.editbox-create-does-not-focus.
- `disc-130` [fixed]: Mode-60 fan wipes use stage-sized masks even when the option list is omitted. Regression disc-130 in siglus-stateful-interactions.test.mjs. Mutant player.default-fan-mask-resolution.
- `disc-131` [fixed]: Advancing message history once reserves the next row. Another advance before insertion leaves the row reserved, and checkpoints preserve the pending state. Regression disc-131 in siglus-stateful-interactions.test.mjs. Mutants player.msgbk-next-reservation and player.msgbk-reservation-save.
- `disc-132` [fixed]: The backlog ring defaults to 256 entries. Both dialogue and explicit insertions evict the oldest row at the configured capacity. Regression disc-132 in siglus-stateful-interactions.test.mjs. Mutants player.msgbk-default-capacity and player.msgbk-bypass-capacity.
- `disc-133` [fixed]: The signed tone curve count is an upper-bound guard. The loader always scans the 256 indexed offsets. Regression disc-133 in siglus-graphics.test.mjs. Mutant tonecurve.header-count-unsigned.
- `disc-134` [fixed]: An unknown tone curve mode leaves its slot unavailable and allows the engine to load other supported slots. Regression disc-134 in siglus-graphics.test.mjs. Mutant tonecurve.unknown-mode-rejects-file.
- `disc-135` [fixed]: Stage button highlights follow the currently mounted pointer target. A redraw during pointer exit clears the highlight immediately, and a stationary pointer across replacements retains one hover sound. Regression disc-135 in siglus-graphics.test.mjs. Mutants display.object-hover-after-rebuild and display.object-hover-retain-highlight.
- `disc-136` [fixed]: A script-selected stage button retains its selected graphic when the pointer enters or presses it. Regression disc-136 in siglus-graphics.test.mjs. Mutant display.selected-button-hover-precedence.
- `disc-137` [fixed]: A tone curve record uses its mode to determine the fixed-width data it needs. The unused word at offset 4 cannot reject a complete record, and truncated records still fail bounds validation. Regression disc-137 in siglus-graphics.test.mjs. Mutant tonecurve.trust-record-length.
