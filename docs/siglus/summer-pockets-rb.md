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
node --test tests/siglus-sprb.test.mjs tests/siglus-webgl-hit-test.test.mjs
node tools/siglus-contract-audit.mjs --strict
node tools/siglus-save-equivalence-fuzzer.mjs --game sprb --strict --save-at 37 --advance 13
node tools/siglus-corpus-sweep.mjs --game=sprb --scenes --choices --excall --webgl-snapshots --assets --g00-limit=200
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
