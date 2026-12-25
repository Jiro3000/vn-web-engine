# Summer Pockets Sunnyside Stories

Choose the original `StartData/GameData` directory in the SiglusEngine player.
It contains `Gameexe.dat`, `Scene.pck`, `SiglusEngine.exe`, and the data
subdirectories. The library recognizes the installation by those markers and
the scene archive header. The browser runs the scene bytecode. The Windows
program is never executed.

## Release identity

The test profile is `tools/siglus-profiles/sunnyside.json`. The binary corpus
identifies file version 1.1.142.1, with a PE image at offset `0x1c000` in
the wrapper. All virtual addresses below refer to that image.

| File or image    | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Scene.pck        | `fbd61056f16c4eeedc617bd1e3af407d314af40121a4616f4bcc3acbb52296de` |
| Gameexe.dat      | `e50f5f92f882a12371e09d40978691279e77887a3dc27d1d95599fd557bc2d5f` |
| SiglusEngine.exe | `e76378e9ed08b309a2b412f01a18ffb59831f5e775908dd4f4dca8f742fbed2b` |
| Embedded PE      | `5047a601cbb896fc9d3068e97f76b8426912bdb3a82ea3a2f8ac7827e09a6fbf` |

## Runtime behavior

The script handles speaker changes in `app_name_window`. It temporarily
copies faces, message buttons and sprites into children of stage slot 512,
rebuilds the window with separate frame and nameplate numbers, restores the
objects, then sets the speaker. Slot 512 is in the game's no-save list.
The next-line scanner can preload the graphic for a staged message sprite.
The selected frames and the two message object pages belong to the save.
Reopening an older save without these fields restores the configured defaults.

The centered nameplate uses fixed G00 frames from 276 to 580 pixels wide.
The speaker and the plate share the anchor at x = 618 within the window.
The 556-pixel logical name window stays constant across frame swaps.
The filter and the frame use the same origin.
Portraits and message sprites use the story clock. The message window
paints these layers itself, even when WebGL composites the stage. The
speaker's face should be present on story 01 page 17 both before a save
and after loading it.

The save menu runs on the EXCALL clock. At `__sys_saveload` line 1750 it
starts system counter 0 and polls it during the 750 ms saving overlay.
The story clock remains paused until the menu closes.

| Native dispatch                                  | Web implementation                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Global table `0x552e5c`, entries 9, 21, 156      | `command-router.ts` sends open, glyph wait and speaker name to the active message window.                                                                                                                                                  |
| MWND table `0x556520`, indexed by member + 5     | `mwnd-commands.ts` handles rebuild at `0x554f4c`, guarded begin at `0x55510e`, close completion at `0x5550ff` and speaker assignment at `0x555e74`. A frame value of −2 selects the configured default. A value of −1 disables that layer. |
| Wait descriptor `0x19` at `0x664d38`             | The glyph wait drains the queued text reveal without advancing the page.                                                                                                                                                                   |
| MWND members 30, 32, 53, 80, 83                  | `object-properties.ts` and `mwnd-commands.ts` resolve sprites, buttons, faces and frame files. Back-page queries stay independent of live overrides. `wipe-pipeline.ts` promotes staged sprites within the wipe's order and layer range.   |
| Object table `0x55da08`, entry 137 at `0x55d278` | `object-commands.ts` accepts movie seeks on unused child slots. Story 11 uses this in `_ef_app_macro`.                                                                                                                                     |

The PE contract tests read the binary directly. `docs/siglus/COVERAGE.md`
includes this release's bytecode, Gameexe, and browser-observed coverage
while keeping Ghidra `statically_verified` counts pinned to the eight
exported revisions.

## Nonvisual checks

Run from the repository root with the installation mounted. The title test
also accepts `SIGLUS_SUNNYSIDE_DIR` pointing at a different copy of
`GameData`. Corpus tools use the paths recorded in the profile and corpus.

```sh
npm run build
node --test tests/siglus-sunnyside.test.mjs tests/siglus-cross-version-contracts.test.mjs
SIGLUS_SUNNYSIDE_FULL=1 node --test tests/siglus-sunnyside.test.mjs
node tools/siglus-corpus-sweep.mjs --game=sunnyside --scenes --choices --excall --webgl-snapshots --assets
node tools/siglus-save-equivalence-fuzzer.mjs --game sunnyside --strict --save-at 37 --advance 13
```

The archive contains 116 scenes, 1,006,669 instructions and 759 built-in
command paths. Stack analysis reaches 1,005,000 instructions. The configuration
has four windows, 19 frame definitions and a 1920 × 1080 stage.

The default test uses the title for story 01, checks 15 pages per story
with a save round trip at page 10, and runs the epilogue. Full mode runs
from the title through all 16 stories, the staff roll and the epilogue
until the script returns to the title. The 7,124 page waits use a virtual
clock, synthetic input, graphic metadata and simulated media I/O.

The map offers story 14 only after the other 15 stories are complete.
The game adds its button after the persistent save and settings buttons.
The test selects a visible story button in the active group, leaving
unlock flags to the script. In the default selection order, the unlock
occurs at page 6,721. Story 14 adds 403 pages and leads directly into
the epilogue.

Fresh-player save checks compare story 02 at page 37 through page 50 and
story 11 at page 164 through page 176. The latter crosses the movie
seek on an unused child slot. Both use the game's page checkpoint.

The asset sweep decodes all 2,181 G00 files and checks 73 OMV files, one
WMV, 19 voice banks, 50 OWP files and five GAN files. The BGM table has
17 entries without matching files, including aliases. The replay checks the
OWP filename for each requested track against the installation. Direct entry into
`__sys_record` asks for 17 absent graphics. Its configured button
`WAKU.000.BTN.012` has type `none` and no file.

## Verified coverage

| Area                       | Verified coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assets                     | 2,181/2,181 `.g00` files decoded; 73/73 `.omv`, 1/1 `.wmv`, 19/19 `.ovk`, 50/50 `.owp`, 5/5 `.gan`, `dat/mode.cgm` (545 entries) and `dat/tcdata.tcr` (7 curves) validated with zero decoder failures. The Gameexe BGM table has 68 rows with 51 shipped files; all tracks requested by the 16 stories and epilogue ship, and the 17 absent rows are unreferenced aliases. The 23 bounded missing graphics are the 17 absent trophy/record graphics in `__sys_record` and 6 placeholder slots in `__sys_extra_mode_select`; all live story and menu references resolve.                                                                                                                                   |
| Scenes                     | 116/116 pack scenes, 1,006,669 instructions, 759 command paths, 1,005,000 stack-reached instructions and 333 Gameexe schemas, with 17 chapters (16 stories plus epilogue). The full story run covers all 7,124 page waits through the staff roll and return to title; the corpus sweep covers all 42 story runs (5 alternate branches) and 654,905 commands with zero runtime errors, NaNs, unhandled commands/properties, unknown display calls or WebGL2 violations. No standalone minigame system scenes ship in this release; chapter 08 (`08.卓球道、その始まり＜加納天善＞`) is a story chapter, and every scene is a story, epilogue, menu or system scene covered by the sweep and mounted tests. |
| Save equivalence           | Mounted save/reload convergence across chapters 01..17 (16 story checkpoints plus the epilogue boundary), `app_name_window` `-2`/`-1`/custom WAKU swaps, slot 512 isolation, front and back message object pages and legacy-load clearing, story 11 page 164→176 movie-seek checkpoint, and `__sys_saveload` EXCALL command-boundary round-trip; all produce zero save-round-trip diffs. Synthetic tests additionally cover active-voice triples, continuation pauses, EXCALL real-time counters and mid-reveal clock freezing.                                                                                                                                                                           |
| Mutation                   | The complete catalog of 3,126 mutants is killed: 3,126/3,126 (100%, 0 surviving, 0 equivalent, 0 invalid, 0 timed_out), including 320 P11 mutants for Summer Pockets save/restore, nested child objects, subsystems, ledger coverage and SPRB/Sunnyside regressions. Published in `docs/siglus/mutation-report.json`.                                                                                                                                                                                                                                                                                                                                                                                     |
| Ledger and native evidence | 2,314 entries, `Stale=0`; all 2,208 actionable entries carry 100% unit, interaction, mutation and native-verification coverage, and all 2,314 entries are statically verified and unit tested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

```sh
npm run build
SIGLUS_SUNNYSIDE_FULL=1 node --test tests/siglus-sunnyside.test.mjs
node --test tests/siglus-sprb.test.mjs tests/siglus-sunnyside.test.mjs tests/siglus-sprb-all-scenes.test.mjs tests/siglus-sprb-assets-minigames.test.mjs tests/siglus-summer-pockets-save-equivalence.test.mjs tests/siglus-nested-child-objects-parity.test.mjs tests/siglus-summer-pockets-subsystems.test.mjs tests/siglus-sp-coverage-direct.test.mjs tests/siglus-sp-coverage-child-d1.test.mjs tests/siglus-sp-coverage-child-d23.test.mjs tests/siglus-sp-regression-mutants.test.mjs tests/tooling-siglus-inventory.test.mjs
node tools/siglus-contract-audit.mjs --strict
node tools/siglus-inventory/ledger.mjs build
node tools/siglus-inventory/ledger.mjs check --strict-stale
node tools/siglus-mutate.mjs --force
```

## Browser verification

Build the site first. Run these checks separately so the browser has the
decoder and disk bandwidth to itself. Each run uses a disposable profile.

```sh
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json systems
TEXT_MODE=native node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json systems
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json extras
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json crawl 0 45
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json crawl 0 45 300 config-volume-slider
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json movies
node tools/siglus-audit.mjs tools/siglus-profiles/sunnyside.json story
node tools/siglus-motion-oracle.mjs --game sunnyside
node tools/siglus-browser-wave3.mjs --game=sunnyside
node tools/siglus-browser-wave4.mjs --game=sunnyside
```

The systems check follows Start into story 01, checks the bundled fonts,
auto-hide message bar, backlog jump confirmation, and speaker alignment,
and measures voice 100048 against the first text glyph. It checks
WebGL-owned sprites as well as visible DOM layers.
After the first manual save, a second IndexedDB connection reads back
the checkpoint. Slot 1000 can already contain an automatic save.
The check advances the story, reloads through the menu, compares the
script position, speaker, portrait, text and layers, and checks the music
clock. The sidebar in stage slot 506 gains a date and a new-save marker.
These indicators reflect the current save list.

The `extras`, `crawl`, `config-volume-slider`, `wave3`, and `wave4`
checks exercise gallery tabs, sound-room BGM playback, volume slider
dragging (`ALL` 210 to 150), auto/skip/fast-forward toggles, backlog
scrolling/voice replay/jump, and record observed commands, properties,
and Gameexe keys in `docs/siglus/browser-observed.json`. The motion
oracle verifies WebGL2 presentation, GPU wipe frames, monotonic
animations across modal pauses, and slow/fast/instant text reveal speed.

The movie check plays the complete 104.6-second opening through the
fullscreen player. It checks for stalls, measures frame selection lateness
and requires the canvas to draw at least 95% of decoded pictures.
Fullscreen playback buffers up to 1.5 seconds ahead within the decoder's
frame limit. Audio scheduling uses the Web Audio render clock. Video follows
`getOutputTimestamp()` when available and otherwise uses the render clock
adjusted for the browser's reported latency.

The systems check also exercises the OMV effects and the staff roll decoder.
Voice timing measures the playback event relative to the first glyph
submitted to the renderer. Neither check measures physical speaker or
display timing.

### Full story and persistent extras

The `story` check launches a new browser profile with empty game storage.
It requires Chapter and Extras to be unavailable on the initial title.
The script draws disabled buttons, so only controls that respond to a
pointer hit count. The audit holds Control to skip dialogue, sends Enter
during movies and staff rolls, and clicks the available map buttons in
the order recorded in the profile. It checks the chapter sequence and
counts both page entries and input waits through the return to the title.

After completion the audit checks the story flags, visits every gallery
page, opens a thumbnail, returns to the gallery and plays a music track.
It exits the browser process, keeps the temporary profile and the same
local server address, and launches a new browser. Before Play, the stored
unlock records must match byte for byte. After Play, the player must load
the flags and expose the same gallery entries and music controls.
The test repeats the menu interactions and checks for nonzero decoded
audio. It never writes completion flags or loads a prepared save.

The headless Brave run in DOM text mode covers all 7,124 waits, including
the map unlock at 6,721, followed by the final staff roll and epilogue.
The opening drew all 3,124 decoded frames without audio or video stalls.
Across the browser restart the 36 system entries, 27 gallery entries and
46 listened-track identifiers matched exactly. Chapter and Extras remained
clickable. A separate restart with no story progression left both locked.

Both sessions exposed the same 51 clickable thumbnails across nine pages
and 48 music buttons. The check enters the viewer from the last page
and verifies playback of `bgm01`. The separate `cgtable` remained empty
in this release, so the gallery check uses the game's interactive controls.
The 48 music buttons and the 46 identifiers in the listening history are
independent counts.

The full run measures script progression and browser state without
capturing images. It samples layout during play and checks one viewer
entry and one song in each session. Individual artwork variants and the
other tracks still need separate playback checks.
