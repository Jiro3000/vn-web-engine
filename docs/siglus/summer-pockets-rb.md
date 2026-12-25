# Summer Pockets REFLECTION BLUE

Choose the game installation directory in the SiglusEngine player. It contains
`Gameexe.dat`, `Scene.pck`, `SiglusEngine.exe`, and the data subdirectories
(`bgm/`, `g00/`, `koe/`, `mov/`, `se/`, `dbs/`, `gan/`, `tcr/`). The library
recognizes the installation from those markers and the scene archive header.
The browser executes the scene bytecode directly; the Windows executable is
never run.

## Release identity

The test profile is `tools/siglus-profiles/sprb.json`. The binary corpus
registers `sprb` with file version `1.1.134.0` as a direct PE image whose code
and read-only sections (`.text`, `.rdata`, `.tls`, `_RDATA`, `.rsrc`, `.reloc`)
are byte-identical to the `1.1.134.0` `ssr` binary.

| File             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Scene.pck        | `01203f74f3b368876328d365810abae9b5f7d980197c15287fbca2c6d5ceec56` |
| Gameexe.dat      | `4e37403fe828f215ccef40173fd168eb9fe2f3fded1d23625df5a282b6414ec7` |
| SiglusEngine.exe | `a4ba33502ca36ad489e8881364006cf4613730bdba787593c9cb7ac8446bf636` |

## Runtime behavior

The title menu (`_rb_titlemenu`) and quick/config/save-load menus
(`__sys_menu_cancel00`, `__sys_menu_config01`, `__sys_menu_save_load01`) poll
pointer coordinates and `get_pixel_color_a` over WebGL2-composited stage
sprites rather than registering `objbtngroup` buttons. On a fresh profile
(`Z[1000] == 0`), `_start` jumps into `00_シナリオフロー` → `80_幻想パート`
(a 114.5-second particle cutscene); once `Z[1000] != 0`, startup proceeds to
`_rb_titlemenu`, which runs a 25.6-second skippable intro loop (line 734)
before entering its interactive menu loop at line 957.

The extras menu (`__sys_extra_main`) uses `objbtngroup` 20 (`CG`, `Record`,
`Chara`, `Title`, and the built-in music player). It places a full-screen
`bg_kuro` button on front stage slot 351 at order `99999999` and fades it out
via `tr_eve.set(0, 2000, 0, 0)`. Both WebGL2 hit-testing (`webgl/hit-test.ts`)
and DOM button `pointer-events` (`display-object-render.ts`,
`display-compositor.ts`) enforce the native `C_elm_object::disp_proc` check
(`0x5fc8d5`: composed transparency `== 0` skips draw and button registration)
so the faded curtain stops intercepting clicks once `tr` reaches `0`.

The scene pack defines its own VisualArts/Key macro library (`$bg_disp_in`,
`$bs_disp_in`, `$check_file_exist`, `$se_play`, `$fade`, etc., without the
legacy `$$auto_centering` macro), so the VM executes all user-defined scene
commands natively rather than routing through legacy include shortcuts.

The bundled fonts `font02.ttf` (`モトヤLシータ゛3等幅`) and `font01.ttf`
(`モトヤLマルベリ3等幅`) expose their Windows Japanese GDI family names
(name table platform 3, LCID 1041, ID 1) in `fontChoices` so
`syscom.check_font_name` in `__sys_menu_config01` matches `CONFIG.FONT.NAME`.

| Native dispatch / behavior                                | Web implementation                                                                                                                                                                                             |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VM opcodes `51`, `52` (`CD_SEL_BLOCK_START`/`END`)        | `vm.ts` treats opcodes 51 and 52 as no-op delimiters in both prefetch and execution, matching native `0x67f175` loop continuation.                                                                             |
| Global `159`, `160`, `161` (`koe_get_no`/`chara`/`jitan`) | `audio-dispatch.ts`, `command-router.ts`, `player.ts`, and `save-restore.ts` track the active voice triple (`-1`/`-1`/`0`), updated on `koe_play` and preserved across `koe_stop` (used by `90_卓球シナリオ`). |
| Global `19` (`sel`) and `75` (`get_title`)                | `command-router.ts` routes `global.sel` to active MWND member 5 and returns `state.saveTitle ?? ''` for `global.get_title` (used by `rb10_美希_0801`).                                                         |
| System `92.5` (`system.shell_open_web`)                   | `system-commands.ts` delegates through `WindowsShellExecuteHost` (`src/platform/windows-process.ts`), wired in `ui/runtimes/siglus.ts`.                                                                        |
| Object `disp_proc` `0x5fc8d5` (`tr == 0` button skip)     | `webgl/hit-test.ts`, `display-object-render.ts`, and `display-compositor.ts` skip hit-testing and disable `pointer-events` when composed `tr === 0`.                                                           |
| Serialized stage/message object map ordering              | `save-restore.ts` sorts `stageObjects`, `messageFaces`, `messageObjects`, and `backMessageObjects` by numeric ID so `object.init()` + `create()` churn preserves save equivalence (`80_神社0001`..`0010`).     |

## Nonvisual checks

Run from the repository root with the installation mounted. The release test
accepts `SIGLUS_SPRB_DIR` to override the path in `tools/siglus-profiles/sprb.json`.

```sh
npm run build
node --test tests/siglus-sprb.test.mjs tests/siglus-sprb-assets-minigames.test.mjs tests/siglus-webgl-hit-test.test.mjs
node tools/siglus-contract-audit.mjs --strict
node tools/siglus-save-equivalence-fuzzer.mjs --game sprb --strict --save-at 37 --advance 13
node tools/siglus-corpus-sweep.mjs --game=sprb --assets
node tools/siglus-corpus-sweep.mjs --game=sprb --scenes --choices --excall --webgl-snapshots
```

The archive contains 517 scenes (419 story, 98 underscore/system), 5,258,997
instructions, and 917 built-in command paths; stack analysis reaches 5,241,598
instructions. `Gameexe.dat` contains 990 entries across 310 schemas on a
1920 × 1080 stage with 6 message windows, 11 `WAKU` templates, 400 object
slots, 4 worlds, and 4 flick scenes. Assets include 7,464 `.g00`, 91 `.omv`
(87 mode 1, 4 mode 2), 2 `.wmv` (`OP00.wmv`, `OP01.wmv`), 413 `.ovk` voice
banks, 68 `.owp` BGM files, 11 `.dbs` databases (table tennis, CG diff/info,
music info, and 7 Shimamon Fight tables), `mode.cgm` (304 entries),
`tcdata.tcr` (7 curves), and 6 `.gan` animations.

## Nonvisual scene sweep

```sh
node tools/siglus-corpus-sweep.mjs --game=sprb --scenes --choices \
  --excall --webgl-snapshots
```

No browser is launched and no screenshot or rendered frame is captured. The
sweep runs all 419 story scenes (including `00_シナリオフロー`, `10_プロローグ*`,
`10_日常*`, `11_バッドエンド`, `20_しろは*`, `30_蒼*`, `40_鴎*`, `50_紬*`,
`60_うみ*`, `70_終章*`, `80_幻想パート`, `80_神社*`, `80_秘密基地*`,
`80_駄菓子屋*`, `99_マップ選択`, `rb10_美希*`, `rb20_静久*`, `rb30_識*`,
`rb40_うみ*`, `rb70_エピローグ`, `rb80_突然のコイ`, `rb80_食堂*`,
`rb99_羽依里音声`, `smp_capture`), all 23 EXCALL candidates, and the
remaining 74 helper/start/menu underscore scenes (98 underscore/system scenes
total). All 517 scenes are present: 419 story, 97 system, and `_start`.

| Sweep result                                         | Count                |
| ---------------------------------------------------- | -------------------- |
| Story runs (incl. alt-branch picks)                  | 573 (140 alt-branch) |
| Story commands / pages                               | 5,601,151 / 66,700   |
| EXCALL commands                                      | 32,730               |
| WebGL2 snapshots (story + EXCALL)                    | 209,954 + 8          |
| WebGL2 quads / hit probes                            | 245,847 / 629,862    |
| NaN/Infinity geometry, WebGL2 violations/errors      | 0                    |
| Unhandled commands/properties, unknown display calls | 0 / 0 / 0            |
| EXCALL post-free leaks                               | 0                    |

Targeted runs also cover every non-zero scene entry index (1,470 runs across
all 517 scenes with route/scene flags seeded: 6,539,235 commands, 72,911
pages, 210,900 WebGL2 snapshots), every `99_マップ選択` entry index (36
indices across three flag seed sets and two choice picks), and the 11 entry
points of `00_シナリオフロー` used by `_start` (`1` plus route entries `20`,
`40`, `60`, `80`, `110`, `150`, `170`, `188`, `210`, `230`) under three flag
seed sets and two choice picks. All targeted runs report zero runtime errors,
NaN geometry, unhandled operations, or WebGL2 snapshot violations.

The only runtime error is the unreachable developer scene `smp_capture` at
choice pick 3: `smp_capture:119 @ f18: Missing Siglus scene smp_top`. No
`Gameexe.dat` value or `Scene.pck` string references `smp_capture`; its
`BG001` / `cgm_ak10` images and `smp_top` scene are not shipped. Native
1.1.134.0 scene-name lookup at `0x6a3f00` scans the scene table (`cmp dword
ptr [ebx+ecx],6` at `0x6a3f72`) and compares names through `0x537540` at
`0x6a3f96` (`test eax,eax` / `jne` at `0x6a3f9b..0x6a3f9d`). No engine source
change is required; `tests/siglus-sprb-all-scenes.test.mjs` preserves the
entry dispatch and missing-scene diagnosis and runs mounted route-family
checks.

The sweep also records 24 bare-entry missing-graphic warnings
(`80_神社0006`, `90_卓球シナリオ`, `rb30_識_0808_u7/u9`, `smp_capture`,
`__sys_day_change`); they are layered composites whose base names are absent
from the shipped G00 set or blank base strings, tolerated by the native
empty-album load path. Direct-entry minigame runs add caller-incomplete
table-tennis composites (`_rb_mng_table_tennis` entries 3/4, result,
staffroll, `_mng_table_tennis`); `docs/siglus/corpus-sweep-report.md`
classifies them against the shipped files. Missing-audio references are zero;
the only unshipped Gameexe BGM row is `bgm97` (unreferenced, with shipped
`bgm97b.owp`). The full `--assets` sweep decodes every one of the 7,464 G00
files without a `--g00-limit` and reports zero decoder failures.

## Verified coverage

| Area                       | Verified coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assets                     | 7,464/7,464 `.g00` files decoded; 91/91 `.omv` (87 mode 1, 4 mode 2), 2/2 `.wmv`, 11/11 `.dbs`, 413/413 `.ovk` (42,524 entries), 68/68 `.owp`, 6/6 `.gan`, `dat/mode.cgm` (304 entries) and `dat/tcdata.tcr` (7 curves) validated with zero decoder failures. The Gameexe BGM table has 74 rows with 73 shipped files; the sole absent row `bgm97` is unreferenced by any scene and its shipped variant `bgm97b.owp` is present.                                                                                       |
| Scenes                     | 517/517 pack scenes (419 story, 97 system, `_start`), 5,258,997 instructions, 917 command paths and 5,241,598 stack-reached instructions. All 11 `00_シナリオフロー` entry points, all 36 `99_マップ選択` entry indices across two flag sets and two choice picks, 22 representative route-prefix scenes, all 98 underscore/system scenes, and 1,470 targeted entry runs over all 517 scenes complete with zero unhandled commands/properties, NaN geometry, WebGL2 violations or EXCALL leaks.                        |
| Minigames and systems      | Every shipped Table Tennis scene/entry (singles, partner select, free match, tournament/rally, legacy `_mng_table_tennis`, `rb90_卓球シナリオ`, `90_卓球シナリオ`) and all 10 Table Tennis feature/export scenes; all 14 Shimamon/Shimaking entry/pick flows plus capture, feed, deck, battle, library, ranking, user-data and export probes; all 7 `sfight_*.dbs` tables over every row and column; all 36 island map entries, both day-change scenes, shopping, record menus, extras, CG table and capture branches. |
| Save equivalence           | Mounted save/reload parity across 9 SPRB route checkpoints, 10 `80_神社` object-churn scenes, the `90_卓球シナリオ` active-voice triple across `koe_stop`, and 9 menu/island/minigame/EXCALL command-boundary round-trips; synthetic save-restore tests cover active voices, no-save slot 512, WAKU swaps, front/back message object pages, continuation pauses and EXCALL clocks.                                                                                                                                     |
| Mutation                   | The complete catalog of 3,126 mutants is killed: 3,126/3,126 (100%, 0 surviving, 0 equivalent, 0 invalid, 0 timed_out), including 320 P11 mutants for Summer Pockets save/restore, nested child objects, subsystems, ledger coverage and SPRB/Sunnyside regressions. Published in `docs/siglus/mutation-report.json`.                                                                                                                                                                                                  |
| Ledger and native evidence | 2,314 entries, `Stale=0`; all 2,208 actionable entries carry 100% unit, interaction, mutation and native-verification coverage, and all 2,314 entries are statically verified and unit tested.                                                                                                                                                                                                                                                                                                                         |

```sh
npm run build
node --test tests/siglus-sprb.test.mjs tests/siglus-sunnyside.test.mjs tests/siglus-sprb-all-scenes.test.mjs tests/siglus-sprb-assets-minigames.test.mjs tests/siglus-summer-pockets-save-equivalence.test.mjs tests/siglus-nested-child-objects-parity.test.mjs tests/siglus-summer-pockets-subsystems.test.mjs tests/siglus-sp-coverage-direct.test.mjs tests/siglus-sp-coverage-child-d1.test.mjs tests/siglus-sp-coverage-child-d23.test.mjs tests/siglus-sp-regression-mutants.test.mjs tests/tooling-siglus-inventory.test.mjs
node tools/siglus-contract-audit.mjs --strict
node tools/siglus-inventory/ledger.mjs build
node tools/siglus-inventory/ledger.mjs check --strict-stale
node tools/siglus-mutate.mjs --force
```

## Browser verification

Build the site first and run browser checks sequentially with a disposable
profile:

```sh
node tools/siglus-audit.mjs tools/siglus-profiles/sprb.json systems
TEXT_MODE=native node tools/siglus-audit.mjs tools/siglus-profiles/sprb.json systems
node tools/siglus-audit.mjs tools/siglus-profiles/sprb.json extras
node tools/siglus-audit.mjs tools/siglus-profiles/sprb.json crawl 0 45
node tools/siglus-motion-oracle.mjs --game sprb
```

The `systems` checks (DOM and native text modes) verify title hover SE
(`title_hit`), title BGM (`bgm32`), title Config (`__sys_menu_config01`), live
prologue dialogue (`10_プロローグ0725`), bundled Japanese fonts, story voice
`513200014` (`koe/z5132.ovk`), Space hide/unhide, right-click/Esc quick menu
round-trips, nested Save/Config menus, wheel backlog, Save/Load UI parity, and
WMV/OMV decode (`OP00`, `OP01`, `ED01`, `ED02`, `ED03`, `__sys_map_effect01`).
The `extras` check verifies `__sys_extra_main` button hit-tests after the
`bg_kuro` curtain fades out, tab switching (`Record`, `CG`), and return to
title. The 45-second `crawl` advances 861 pages across 15 scenes, 12 choices,
and 11 OMV effects with zero errors or unhandled commands.
