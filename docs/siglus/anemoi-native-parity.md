# Anemoi native parity

## What counts as evidence

Buriko binds script operations to a native table for a specific executable.
Siglus can apply the same rule to individual dispatchers. The unit of review
is a script member, its native case, any shared leaves and the observable
state at the end of a call. A dispatcher address alone cannot distinguish two
cases routed to the wrong operation.

`tests/siglus-native-contracts.test.mjs` checks the SHA-256 of the installed
1.1.141.3 executable before reading its PE sections. The binary is never
executed. The tests cover the following bounded contracts.

| Surface                 | Binary evidence                                                                                                                                                                                                                                                                                                                                       | Runtime checks                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Math                    | 24 targets at `0x55f714`, constants referenced by `0x55f1d6`, `0x55f305` and `0x55eea9`                                                                                                                                                                                                                                                               | One fixture per member and 36,864 inverse-angle comparisons using the PE constants                                                                                             |
| Object button groups    | 17 targets at `0x566bc8`, including shared fallback targets, and reset stores in `0x5d1860` and `0x5d1900`                                                                                                                                                                                                                                            | Independent front/back state, start versus init, cancel sound across a wipe                                                                                                    |
| Flicks                  | Widened inch conversion at `0xa86c00`, sample rotation at `0x6c0670` and release at `0x6c0770`                                                                                                                                                                                                                                                        | Per-axis DPI, 32-bit tick wrap, threshold boundaries and clear versus reset                                                                                                    |
| Stage effects           | 35 targets at `0x54e84c`, layer defaults at `0x609968` and signed comparisons at `0x61fe60..0x61fea0`                                                                                                                                                                                                                                                 | Inclusive endpoints, inverted ranges, wipe promotion, independent sprites and message overrides                                                                                |
| Object core             | Dispatcher `0x5593a0`, table `0x55ca08` (`cmp [ecx],0xc1` at `0x559468`, `jmp [4*edx+0x55ca08]` at `0x559476`)                                                                                                                                                                                                                                        | Transforms, scale/rotate/center arity, color and clip clamps on `0x558ad0..0x558d10`, init/init_param/copy per receiver                                                        |
| Object media            | Same object table, GAN detour `0x559456..0x55c994`; movie child call at `0x5fba6d`                                                                                                                                                                                                                                                                    | Button, GAN (`0x1000000`/`0x1000001`), movie, text/number, emote and weather members interleaved front/back                                                                    |
| Syscom config           | Dispatcher `0x569f60`, table `0x56db3c` (`cmp eax,0x154` at `0x569f9c`, `jmp` at `0x569fa7`); clamp leaf `0x54ef90`                                                                                                                                                                                                                                   | Playback/voice/volume/font clamps, `koe_mode` {0,1,2} at `0x56c7fd`, local/global extra switches, system extra values 330/331                                                  |
| Syscom saves            | Same syscom table; unified getter `0x65cf60`, exist `0x65d000`                                                                                                                                                                                                                                                                                        | Save/quick/end/inner slots, newest, comments, custom values, `SYSCOMMENU.*` availability 194..262, return/end commands                                                         |
| Mwnd / selbtn / msgbk   | Mwnd element dispatcher `0x553e80`, table `0x555520` (92 entries, 81 targets); selbtn case `0x5517c0`, layout leaf `0x5c1d10`; msgbk chain `0x555b20`, helper `0x555860`                                                                                                                                                                              | Open/close/wait forms, layout and animation getters, selbtn named args, backlog insert/clear and named-arg gates                                                               |
| Audio roots             | Global dispatcher `0x54fc20`, table `0x551e5c`: bgm `0x5504cb`→`0x563ce0`, pcm `0x55057e`, pcmch `0x5505fe`→`0x5644d0`, pcmevent `0x5506cd`→`0x5652f0`, bgmtable `0x55017c`; voice leaf `0x659930`, exkoe `0x550a53`→`0x60e7a0`                                                                                                                       | Named-arg tables, `volumeType` clamps, wait/fade forms, chrkoe/bgmtable members and voice-rate helpers                                                                         |
| Global/script/system    | Script root 64 at `0x5631d0`; system root 92 at `0x5692e0` (calendar `0x569322`); world `0x56e560`/reset `0x617ad0`; counter `0x560090`/get `0x5c91e0`; mask `0x5502dc`→`0x561d60`→`0x560a20`; database `0x55fb30`; cgtable `0x55f780`; namae resolve `0x5ce060`                                                                                      | Script flags, calendar/msgbox, wipe routing, counter frame arithmetic, cgtable/database bounds and namae keys                                                                  |
| EXCALL / input / joypad | EXCALL `0x54cf80`, stage `0x566580`; mouse `0x552e20`, key `0x552ff0`, unified receiver `0x553230`, aggregate matcher `0x645280`; joypad resolvers `0x62f450`/`0x62f4b0`, mode gate `0x62f510`; cursor updater `0x68cd60`                                                                                                                             | EXCALL/stage isolation, mouse/key edge matrices, hold peek/consume, confirm/cancel and direction aggregates, cursor hide precedence                                            |
| VM and formats          | VM leaves `0x67f335`, `0x67f660` (tables `0x67f95c`/`0x67f9ac`), `0x67f9f0`, gosub `0x67fd50`, return `0x67fea0..0x68005f`; intlist `0x55d3d0`; string cases `0x55e284..0x55e88e`; loaders G00 `0x6f1150`/`0x6f1420`, NWA `0x734320`, OMV `0x6f67f0`, DBS `0x5b98b0`, CGTABLE `0x689b30`, GAN `0x6924ec`, tone curve `0x6b30f0`, Scene.pck `0x6a3ecc` | Opcode arithmetic/shift/return typing, intlist bit views, string leaves, and each binary format loader's signed-count and stride gates                                         |
| Effect composition      | Compose leaf `0x637ef0` (magic `0x80808081` at `0x63809e`, tint weight `0xfe01` at `0x638193`/`0x6381a2`, saturating add at `0x638276`); ranged applier `0x61fcf0`; shaders `0xa83fa0`/`0xa840c0`                                                                                                                                                     | Overlapping front slots fold by screen-blend/weighted/saturating arithmetic in slot order; EXCALL slots join only while allocated (gate `0x620370`); per-window message coords |
| Cross-version           | Same syscom shapes in 1.1.80.8 (`0x65030f`, inline `mov eax,100` at `0x65032b`), 1.1.134.0, 1.1.137.0 and 1.1.141.3 (`set_message_speed` `0x56cb52`, `push 100` at `0x56cb57`)                                                                                                                                                                        | Dispatcher bounds recorded per revision; clamp magnitudes and the `koe_mode` gate are identical where the handler is inline or a leaf call                                     |
| Save serializer         | Save loop `0x600ca0` → serializer `0x5f67e0` at `0x600ce8`; load loop `0x600d10` → loader `0x5f8900` at `0x600d58`; frame-action save `0x5d0130`, load `0x5d0250`                                                                                                                                                                                     | Event blocks, loop flags and story frame-action clocks survive a save/load round trip verbatim                                                                                 |

## Mask animation

Anemoi 1.1.141.3 uses the integer event evaluator at `0x5d3d40`. Ghidra's
lift shows a base-to-current copy at `0x5d3d47`, followed by a start-value
override while elapsed time minus delay is nonpositive for active events.
An unknown easing exits at `0x5d3e34` with the base intact after that delay.
The three interpolation paths truncate at `0x5d3de4`, `0x5d3e29` and
`0x5d3e6b`. Both axes use this integer result before viewport translation.

The turn initializer at `0x5d2140` stores a signed duration. The evaluator
doubles it in four bytes at `0x5d3d97`, takes a signed remainder at
`0x5d3d9b`, and reflects only when the four-byte difference is positive.
For a wrapped divisor of zero the web player uses the zero-duration fallback
instead of raising a processor exception.

`tests/siglus-native-contracts.test.mjs` pins both function bodies.
`tests/siglus-display-masks.test.mjs` samples the 500 ms ease-out used in
the prologue and covers synthetic turn and unsupported-easing cases.

## Weather

Anemoi 1.1.141.3 initializes a fresh set of named arguments for each
weather command. The tables at `0x55cd10` and `0x55cd4c` map indices 0–4
to count, cut selection, first cut, last cut and cycle duration. Type A
uses 5 and 6 as signed motion divisors and 12 and 13 as scale in thousandths.
Type B uses 5 for radial travel and ignores 6. Its origin is at 11 and 12,
with spread at 13, growth at 14 and 15, and twist at 16.

The lifted spawn, tick and draw functions at `0x605930`, `0x605e10` and
`0x605f80` share a particle stride of 88 bytes. The draw path selects a cut
before splitting into wrapped Cartesian and radial motion. The phase clock
includes a random initial delay, 1000 ms fades and a variable hold.
`weather.ts` uses a repeatable random stream per particle so stage redraws
preserve the distribution. Exact positions depend on the native process's
shared random stream. The renderer uses browser elapsed time for both clock
flags. Save restoration starts a fresh weather clock.

## Object color and screen tint

The embedded shader at `0xa83fa0` blends toward the original pixel's
luminance, then adds brightness and subtracts darkness. Static sprites and
animated color channels use the same sRGB matrix. In `071_同棲編0030` at
line 1419 the background combines monochrome 128 and darkness 96. A neutral
gray input of 128 produces approximately 32 in each channel.

Screen tint stores RGB independently of its rate. During a fade to zero
the base rate already holds the destination, while the active event supplies
the current rate. A delayed instantaneous move similarly retains the start
position until the delay expires.

## Frame actions and movie clocks

Timed waits 54 and 55 retain their original deadline while the suspended VM
runs frame callbacks. A frame timeout during dialogue refreshes the display
without acknowledging the page. Callbacks run serially, and waits inside a
callback cannot reenter the callback pass. In `060_六花0826` lines 606–628
this drives the scale and opacity changes on the eight children of object 90.

The headless sweep driver must preserve that cadence when it stubs the
frame-slice wait: returning immediately without advancing
`performance.now()` makes deadline loops busy-spin frame callbacks inside
one wall-clock window. `tools/siglus-sweep-clock.mjs` advances a virtual
clock by each simulated slice (115 ticks for the 1833 ms wait in
`__lib_bs` line 1429, native descriptor at `0x54ffec`/`0x550057`), and the
sweep's 600-poll budget counts consecutive polls without a page wait, so
cumulative cinematic waits between pages are not mistaken for a stuck
scene. `tests/siglus-reference-pages.test.mjs` pins both behaviours.

The 1.1.141.3 object tick at `0x5fb290` advances the raw movie counter at
`+0x15f8` until paused. At completion it tests auto-free at `+0x269` and
either frees the object or sets the pause flag at `+0x26b`. The recursive
call at `0x5fba6d` visits children with the same clock deltas. In
`071_同棲編0030` line 3145 the non-looping wind clip on object 92, child 0,
retains its final frame. The raw counter includes the final tick's overshoot,
while the frame index remains clamped. The browser schedules active waits
in slices of up to 16 ms, so the overshoot depends on scheduling.

Browser saves store the raw position and playback state for each object
movie, including children. Loading decodes the saved frame before playback
resumes. A completed wind clip therefore stays on its last frame. Older
saves lack these fields and use the original ready-only flag at frame zero.

## Expanded PE contract suites

Each suite below checks the Anemoi SHA-256 (`778e27f4…406d28`, 1.1.141.3) before
any `PeImage` read, pins jump-table entries and leaf operands in the binary, then
drives the public script path with authored fixtures interleaved across two
receivers. No suite executes the binary.

- `tests/siglus-contracts-object-core.test.mjs` pins the object table at
  `0x55ca08`: 2-arg forms preserve `z` while 3-arg forms set it (center case at
  `0x559829`, center_rep at `0x559927`), color setters clamp through
  `0x558ad0..0x558ce0` while the matching `*_eve` channels store raw values, clip
  use normalizes with `setne` at `0x559c9c`, and init/init_param/copy touch only
  their own receiver slot.
- `tests/siglus-contracts-object-media.test.mjs` pins button members
  42/26/60/61/95–98/118–119/175–176/188–191, GAN load/start through the signed
  `0x1000000`/`0x1000001` detour, movie pause/resume/seek/auto-free leaves, and
  the recursive child advance at `0x5fba6d` with identical clock deltas.
- `tests/siglus-contracts-syscom-config.test.mjs` pins every clamp immediate
  reached through leaf `0x54ef90`: message speed 100 (`push 100` at `0x56cb57`),
  auto character wait 500 (`0x56cbfb`), auto minimum wait 5000 (`0x56cc45`),
  `koe_mode` outside {0,1,2} reset at `0x56c807`/`0x56c80c`, voice speed
  [100,300], and the six volume kinds. Out-of-range `sound_onoff` channels are
  no-ops whose getters return 255/true, matching `audio.ts`.
- `tests/siglus-contracts-syscom-saves.test.mjs` pins the unified slot space
  SAVE [0,2), QUICK [2,4), END [4,5) over getter `0x65cf60` and exist `0x65d000`,
  the overwrite-confirm gate at `0x66bcc3`, and the separate
  `SYSCOMMENU.*` exist/enable byte pairs behind syscom 194..262.
- `tests/siglus-contracts-mwnd-selbtn.test.mjs` pins all 92 stage.mwnd table
  entries (81 distinct targets, members -5..86), the `open_nowait`/`close_nowait`
  non-awaiting forms, selbtn named args 1..4 (capture, scene, int, int at
  `0x551936..0x551962`), and msgbk named args 0..2 (scene, line, no_save) through
  helper `0x555860`. The `0x55be20` address cited in older notes is the weather
  named-arg initializer inside the global dispatcher, not the mask path.
- `tests/siglus-contracts-audio.test.mjs` pins each audio root case in table
  `0x551e5c` and its named-arg table: bgm `0x564498`/`0x5644b0`, pcmch scan
  bounds `0x564d94`/`0x564dc4` for the `volumeType` clamp, pcmevent table
  `0x565cb8` with tick `0x607760`, and the bgmtable `set_all` compare at
  `0x5501e6`. Duplicate named ids are last-wins and unknown ids are ignored.
- `tests/siglus-contracts-global-script.test.mjs` pins script root 64 flag
  offsets, system calendar field order at `0x569322`, world reset leaf
  `0x617ad0` (index stored at `+0xa0`), counter get leaf `0x5c91e0`
  (duration ≤ 0, loop wrap, clamp), mask dispatch `0x560a20`, database bounds at
  `0x55fb30`, and cgtable counting through builder `0x68a4d0`.
- `tests/siglus-contracts-excall-input.test.mjs` pins EXCALL member chain
  `0x54cf80` (alloc `0x5cb5f0`, free `0x5cb710`, allocated byte `+0x868`,
  script-op table `0x54d42c`): the `[65,-1,0|1,…]` forms recurse with the front
  or EXCALL receiver and never share groups, flags or joypad mode. Mouse/key
  entries share stride `0x60`; hold peek `0x6c0910`, keylist next `0x6c0c00`, and
  autorepeat suppression follow the `lParam` bit `0x40000000` test in handler
  `0x6c0cd0`.
- `tests/siglus-contracts-vm-formats.test.mjs` pins VM shift counts masked to
  5 bits (`shl`/`sar`/`shr …,cl` at `0x67f7ce`), signed division truncation
  toward zero, gosub argument binding at `0x67fd50` into separate int/string
  slots, and `CD_RETURN` type coercion at `0x67fea0`. Format fixtures pin
  signed counts before any allocation: G00 Type-2 count, GAN alpha/frame
  defaults, tone-curve adjustment clamp at `0x6b319e`, and the Scene.pck raw
  gate at `0x6a40f3`.
- `tests/siglus-contracts-effects-composition.test.mjs` replaces the earlier
  open question about overlapping effects: front slots fold in slot order with
  the truncating `/255` magic at `0x63809d`, a later tint slot carries the
  larger share (weight `0xfe01` = 255×255), adds saturate at `0x638276` rather
  than taking the max, mono 100+100 screen-blends to 161 (byte at `0x6380b1`),
  and intevent currents above 255 wrap to the low byte (`+0x13c` read at
  `0x61fd9c`). The screen applier `0x61fee0` gates on order only; the ranged
  applier `0x61fcf0` gates on order then layer at the endpoint orders.

## Cross-version contracts

`tests/siglus-cross-version-contracts.test.mjs` applies the same SHA-256 rule
to the seven unpacked revisions in `tools/siglus-inventory/corpus.json`:
`hoshiori-rikka` 1.1.80.8, `ginharu` 1.1.102.1, `tsukikana` and `ssr` 1.1.134.0,
`hoshiori-pe` and `fortune-world` 1.1.137.0, and `anemoi` 1.1.141.3. The packed
`angel-beats` 1.1.80.7 binary exposes no static engine code and stays an
explicit blocker; no matches are fabricated for it.

Dispatcher bounds grow monotonically with zero case-ID renumbering (global
149→151→152→155 unique targets, object 173→173→181→182→188, syscom 324→330→332→341,
script 82→86→95→97→100, mwnd 79→81, system 14→17→18). The two 1.1.137.0 builds are
byte-identical across all 55 structural anchors despite different containers
(`direct-pe` vs `sdwrap-embedded-pe`). Where an older build inlines a clamp
(`mov eax,100` at `0x65032b`, `cmovg` at `0x650332` in 1.1.80.8) instead of
calling leaf `0x54ef90`, the suite pins the immediate and branch rather than the
call, so the runtime keeps one semantic per member across revisions. Syscom
330/331 are pinned at `0x569351`/`0x569381` in 1.1.134.0 and `0x56d9a5`/`0x56d9d6`
in 1.1.141.3.

## Extracted modules

Large receivers keep their public surface and delegate to extracted modules;
the original file re-exports every previously exported symbol, and extracted
functions accept a plain-object state passed directly (`this as unknown as …State`
through `.call()`), so existing prototype-`.call()` callers are unchanged.

| Module                      | Former owner         | Contents                                                                            |
| --------------------------- | -------------------- | ----------------------------------------------------------------------------------- |
| `save-restore.ts`           | `player.ts`          | capture/restore serialization, save-point state and persistence coordination        |
| `scene-runner.ts`           | `player.ts`          | scene/page lifecycle, cast and background helpers                                   |
| `command-router.ts`         | `player.ts`          | the global `command()` dispatch router (global dispatcher `0x54fc20`)               |
| `player-bootstrap.ts`       | `player.ts`          | game open, input sampling, flick install, capture and history open                  |
| `display-input.ts`          | `display.ts`         | DOM pointer, keyboard, focus, blur, hover and captured-press handling               |
| `display-stage.ts`          | `display.ts`         | stage layers, transitions, GAN/movie/weather mounting and screen-effect application |
| `display-compositor.ts`     | `display.ts`         | object append/draw, commit and system-object presentation                           |
| `display-message-flow.ts`   | `display.ts`         | run appending, frame-action preparation, message-window selection and cast preload |
| `object-create-commands.ts` | `object-commands.ts` | create/clone/free slot allocation                                                   |
| `object-event-commands.ts`  | `object-commands.ts` | intEvent/offsetEvent/`all_eve`/frame-action timed event commands                    |
| `object-media-commands.ts`  | (already separate)   | button, GAN, movie, text, number and weather members                                |
| `object-properties.ts`      | (already separate)   | property reads/writes over the same receivers                                       |

`tools/siglus-contract-audit.mjs`, `tools/siglus-inventory/ledger.mjs` and
`tools/siglus-mutate.mjs` name the extracted files as the mutant and audit
targets, so a relocated handler is still killed by its mutant and still mapped
in the ledger. Module-level suites
`tests/siglus-save-restore-module.test.mjs`,
`tests/siglus-scene-runner.test.mjs`, `tests/siglus-display-input.test.mjs`,
`tests/siglus-display-stage.test.mjs` and
`tests/siglus-object-event-commands.test.mjs` drive the extracted functions
through plain-object receivers interleaved front/back.

## Fuzzing, sweeps and DOM checks

All of these checks are non-visual: they count decisions, page events and
observable state; none renders a frame or displays a game asset.

- **Save/reload equivalence.** `tests/siglus-save-equivalence.test.mjs` freezes
  the clock, then requires `captureSave()` → JSON round trip → `restoreSave()`
  to reproduce draw objects, stage effects, mask events, backlog and movie
  state exactly. Native ground truth: per-object serializer `0x5f67e0` copies
  whole event blocks verbatim (transparency block at `+0x1bc`, copied at
  `0x5f6936`), loops wrap through the signed remainder at `0x5d3d9b` and never
  expire, and story frame actions restore verbatim through `0x5d0250` while
  EXCALL/modal frame actions stay outside the saved story slot.
- **Lifecycle fuzzer.** `node tools/siglus-anemoi-sweep.mjs --fuzz` runs the
  combinatorial save/load/rewind/multi-slot/mid-wipe/config-toggle/`syscom`-reset
  sequence inside a live headless playthrough and asserts slot comments, unified
  getters and restored event clocks at each step.
- **All-scene sweep.** `--story --sys --minigames --extra-scenes` covers all
  538 anemoi scenes; `tests/siglus-anemoi-scene-sweep.test.mjs` pins the ops
  that coverage reached only superficially, including global roots 60/115/17
  (table entries `0x551e30`, `0x5514f5`, `0x551522`), mwnd ops 8/`0x36` (cases
  `0x554d43`, `0x55481a`) and system 15 (unix time, case `0x569656`).
- **Multi-game equivalence.** `tests/siglus-multigame-equivalence.test.mjs`
  (helper `tests/helpers/siglus-headless-boot.mjs`) boots every mounted corpus
  game from its Gameexe `START_SCENE` or pack-order entry, reaches a bounded
  dialogue budget with zero crashes and zero non-finite geometry, and verifies
  exact save round trips at pages 10, 25, 50 and 60 at a frozen clock.
- **DOM input parity.** `tests/siglus-dom-input-parity.test.mjs` drives the real
  `SiglusDisplay` listeners with a fake DOM: captured-button release after a
  layer rebuild, blur/hidden-document/real focus loss versus synchronous focus
  restoration, pointer drag and flick across a page transition, particle
  overlays over title controls, and exact decision/advance counts per physical
  press. The extracted `display-input.ts` helpers are the system under test.

The mutation catalog in `tools/siglus-mutate.mjs` holds 825 mutants; the full
sweep report in `docs/siglus/mutation-report.json` records 825 killed, 0
surviving, 0 equivalent, 0 invalid and 0 timed out. The ledger counts ledger
entries, not mutants: 362 of 2096 entries are `mutation_tested`, 1181 are
`unit_tested` and 558 are `interaction_tested`, with `stale` 0. Regenerate both
with the ledger commands in the verification block below; a targeted mutant run
(`--force --ids …`) is not a full sweep and its report must be restored
afterwards.

## Phase 4 media, lifecycle and high-call verification

Shared media, lifecycle and formerly unexercised operations are verified by
the same rule as the PE contract suites above: pin the native or format
specification, then drive the public path with synthetic fixtures. None of
these suites displays a game asset or executes the reference binary.

- **Video and OMV.** `tests/video-siglus-omv-playback.test.mjs` covers
  `SiglusOmvPlayback`, the fullscreen and stream movie players,
  `readMovieBatch` and the I420→RGBA conversion, and
  `tests/video-stream-and-wmv.test.mjs` covers `StreamMovieVoice`, the
  Windows Media and WebM decoders and the YUV renderer. Fixtures use frozen
  mock clocks, fake workers, fake WebCodecs and a fake WebGL context, so
  frame timing is asserted on the simulated clock rather than on measured
  wall-clock milliseconds.
- **Audio codecs and mixer.** `tests/audio-codecs-pcm.test.mjs` mirrors the
  native libogg packet path at `0x6f8f30`, which rejects a nonzero
  stream-version byte at `0x6f915d` and a serial mismatch at `0x6f9151`;
  PCM16 quantisation follows libvorbisfile `ov_read` (`float * 32768`, round
  half to even, clamp) and Opus lengths follow RFC 6716 packet-duration
  rules. `tests/audio-mixer-transport.test.mjs` drives the shared mixer,
  scheduled PCM ranges, transport and looping buffers on frozen clocks with
  `Math.abs(actual - expected) < 1e-6` float comparisons.
- **Text, fonts and player UI.** `tests/text-fonts-and-layout.test.mjs`
  pins CP932 conversion against Windows `MultiByteToWideChar` semantics,
  GDI font enumeration in anemoi 1.1.141.3 (`EnumFontFamiliesExW` through
  the import at `0x6bec23`, callback `0x6bee60`, `lfCharSet 0x80` at
  `0x6bebf7`, rejecting non-TrueType faces and handling `@` vertical faces),
  glyph slots, raster text planes and the clipboard text hook.
  `tests/ui-player-controls.test.mjs` transpiles the real `ui/` modules
  (save-file adapters, browser audio controls, fullscreen, runtime state
  and last-played) and drives them directly, so shared player controls are
  tested where they live rather than on a copy.
- **Memory and lifecycle.** `tests/siglus-memory-lifecycle.test.mjs` pins
  the native lifecycle leaves with `PeImage`, then churns the bounded
  caches: 1000-entry graphic LRU pressure with in-flight de-duplication,
  composite, media, number-graphic and cast-atlas caches, 300 rapid scene
  switches and `showCast` churn, fan-wipe and GAN animation cancellation on
  abort, OMV stage effects closing exactly once on replace/clear, 300 EXCALL
  enter/exit cycles (release leaf `0x5cb710`), 2000 backlog inserts, 300
  save/load slot swaps, and idempotent display/player dispose. Cache bounds
  are asserted by entry counts and store sizes, never by wall-clock time.
- **High-call burn-down.** `tests/siglus-high-call-coverage.test.mjs` and
  `tests/siglus-high-call-batch{1,2,3}.test.mjs` consume the contract
  audit's zero-test queue in corpus-call order (Top 10, then batches of 20,
  25 and 25 entries). Each entry pins its jump-table target and leaf in the
  SHA-256-checked anemoi binary before driving the public command or
  property path across two receivers. `tests/siglus-gameexe-property-
  coverage.test.mjs` applies the same treatment to the remaining unexercised
  Gameexe keys and object/mwnd properties (CNT boundaries, retain-on-overflow
  defaults and per-slot declared-local sizes). After the burn-down the
  audit's highest zero-test entry reaches only 20 corpus calls.
- **Cross-game save fuzz.** `tests/siglus-multigame-equivalence.test.mjs`
  boots every mounted corpus game and verifies exact save round trips at
  pages 10, 25, 50 and 60 at a frozen clock, and the sweep's `--fuzz` mode
  interleaves mid-choice, EXCALL, wipe and movie save/reload steps inside a
  live headless playthrough across all eight revisions.

## Verification limits

The angle comparisons share JavaScript transcendental functions with the
runtime. They check conversion, clamping and rounding against the disassembly.
They cannot establish bit equality with the native math library. The VM opcode,
format-loader and effect-composition contracts above pin their integer
semantics against the PE; the renderer, fonts, codecs and timing under browser
load still need independent checks.
A source hash update in the ledger records a reviewed mapping to current
code. It does not establish a new native observation or a browser pass.

For another subsystem, identify the executable first. Use its dispatch
table to enumerate case addresses, include shared tails, and inspect stores
on each exit. Exercise the public script path with boundary values and
interleaved state from two receivers. Add a mutation that restores the
incorrect behavior. Record which values came from the binary and which
came from a fixture. Retain separate mappings for other binary versions.

## Where input state lives

Buriko centralizes focus loss in `native/main-dom-input.ts` and coordinates
the message pump with VM execution in `native/production-frame-coordinator.ts`.
Siglus scripts have independent mouse, keyboard and combined sampling commands.
Keep those boundaries intact. Sampling every device on each browser redraw
can consume a transition before the script reads it.

- `display-input.ts` (re-exported through `display.ts`) owns browser presses and their trailing clicks. A press used
  to advance dialogue, a captured control release or a dispatched flick
  consumes the matching click. Keyboard activation remains independent.
  Window blur, a hidden document and actual stage focus loss reset held
  input and stop gesture sampling. Replacing a focused control inside the
  stage preserves input if focus returns synchronously.
- `input-state.ts` queues each measured flick with its mouse release.
  Both mouse.next and input.next advance this queue. The flick edge lasts
  one sample and can be read repeatedly within it. Script clears discard
  queued events and preserve the last measured doubles. The next sample
  expires the flick flag. A browser reset drops the measurements too.
- `player.ts` routes configured flick scenes and polls page shortcuts.
  Games with a keyboard shortcut bank sample it before checking the joypad.
  Anemoi configures four flick directions and a joypad quick menu.

## Nonvisual checks

After building, run the following from the repository root.

```sh
npm run build
node --test tests/siglus-native-contracts.test.mjs tests/siglus-subsystems.test.mjs tests/siglus-audit-invariants.test.mjs tests/siglus-stateful-interactions.test.mjs tests/tooling-siglus-inventory.test.mjs
node --test tests/siglus-{contracts-object-core,contracts-object-media,contracts-syscom-config,contracts-syscom-saves,contracts-mwnd-selbtn,contracts-audio,contracts-global-script,contracts-excall-input,contracts-vm-formats,contracts-effects-composition,cross-version-contracts,dom-input-parity,save-equivalence,anemoi-scene-sweep,multigame-equivalence,mutation-killers,anemoi,high-call-coverage,high-call-batch1,high-call-batch2,high-call-batch3,gameexe-property-coverage,memory-lifecycle,command-router,player-bootstrap,display-compositor,display-message-flow}.test.mjs tests/video-siglus-omv-playback.test.mjs tests/video-stream-and-wmv.test.mjs tests/audio-mixer-transport.test.mjs tests/audio-codecs-pcm.test.mjs tests/text-fonts-and-layout.test.mjs tests/ui-player-controls.test.mjs
node tools/siglus-contract-audit.mjs --strict
# Run the fast Siglus/media/text/UI/tooling suites twice back-to-back; both runs must report 0 failures.
node tools/siglus-inventory/ledger.mjs build
node tools/siglus-inventory/ledger.mjs report
node tools/siglus-inventory/ledger.mjs check --strict-stale
node tools/siglus-anemoi-sweep.mjs --reference-pages --minigames --fuzz
node tools/siglus-mutate.mjs --force --ids math.inverse-pi-precision,flick.inch-precision,flick.rotate-boundary,flick.reset-history,group.back-init,group.cancel-sound-zero,player.objbtngroup-start-resets-cancel
git checkout -- docs/siglus/mutation-report.json
```

Set `SIGLUS_ANEMOI_EXE` to an explicit path to require the PE checks on a
machine without the corpus mount. The installed-game gesture test reads Gameexe.dat and uses synthetic pointer
events. The minigame sweep uses a headless display. Neither exercises trusted
browser clicks or verifies rendered output. Browser checks should cover
releasing a captured button after a layer change, switching tabs while holding
Control, and dragging across a page transition. Count decisions and page
events per physical press. No screenshots are needed.

## Stage effect routing

The draw loop compares order first. Layer only matters on an endpoint order.
For example, the range from (10, 4) to (12, -5) includes every layer at order 11. Each front slot selects its own stage roots. The screen receiver remains
global. The display uses additive Web Animations so an effect can be removed
without resetting a sprite's transform or filter.

`tests/siglus-screen-effects.test.mjs` checks bindings with synthetic elements.
`tests/siglus-contracts-effects-composition.test.mjs` pins the overlapping
composition arithmetic (leaf `0x637ef0`), the EXCALL allocation gate at
`0x62036b`, and per-window message coordinate overrides against the PE. The
message and controls currently share one order and layer in the web DOM, and
browser frame timing still needs independent native comparisons. An isolated Chrome run with the Anemoi profile exercised a temporary
front slot with both endpoints at (0, 0) and mono set to 255. At
`__sys_menu:81` the landscape turned gray while the characters retained
color. Clearing the slot restored the landscape color. At
`010_プロローグ0701:126` only the (0, 0) root acquired the SVG filter.
The (0, 50), (0, 1200) and (4, 0) roots remained unfiltered. The background
was black, so the identical before, during and after frames only check for
spill onto the blue dialogue window. This probe used an injected effect
and has no corresponding native capture.

## Dialogue comparison

The [GAME Watch PC review](https://game.watch.impress.co.jp/docs/feature/2102628.html)
shows the dialogue window in the [Rikka capture](https://game.watch.impress.co.jp/img/gmw/docs/2102/628/html/ane_re01.jpg.html)
and the [Spica capture](https://game.watch.impress.co.jp/img/gmw/docs/2102/628/html/ane_re03.jpg.html).
The publication does not identify the exact executable or user settings.
The Chrome comparison replayed the story objects and dialogue at
1920 × 1080 in an isolated player. Both published JPEGs are 1917 × 1080.
The artwork aligned within four pixels in the regions checked. Differences
in compression, cropping and the web player's controls limit pixel comparisons.
The prologue input check at line 126 showed that hovering near the bottom
restores the toolbar.

The nonvisual `--reference-pages` check runs from the following script
entries. Page numbers count input waits from each entry, starting at one.

| Reference | Scene                | Entry | Page | Setup                                                          |
| --------- | -------------------- | ----: | ---: | -------------------------------------------------------------- |
| Rikka     | `010_プロローグ0709` |     0 |   50 | First occurrence of the line, before the later camera movement |
| Spica     | `020_スピカ0009`     |    10 |   14 | Set A[107] and A[108] to 1 before execution                    |

Spica changes pose between text dispatch and the input wait on line 122.
Compare the front-stage objects at the wait. The check decodes the actual
G00 cuts for the expected visible objects and checks their placement, layer,
speaker and dialogue. The ordinary sweep's estimated image centers cannot
establish placement. Neither check requires stored screenshots.

- At 1920 × 1080 the fixed window starts at (45, 720) and the dialogue
  origin is (410, 848). The opening quotation mark has its own side bearing.
  The branch at `0x5e840c` selects the position or the extending margins.
  Adding both would displace the text by (32, 32).
- The wait icon in the Rikka capture follows the closing quotation mark.
  The dispatch at `0x5ebdbb` selects the text pen for mode 1. The 68-cut
  animation starts transparent. Its 1 × 1 decoded placeholder must give
  way to the visible 81 × 41 frames. Check the animation over a full cycle
  because individual screenshots can land on transparent frames.
- Both canvas and DOM text showed a visible indicator. DOM placement follows
  browser font metrics and can differ by a few pixels. Matched saves and
  executable captures are still needed to compare control availability,
  wrapping, glyph rasterization, and animation timing.

## Unresolved graphics references

The 55-scene minigame sweep (`--minigames`, 0 errors, 0 NaNs) reports 297
unresolved scene/graphic pairs. These are lookup results, not a count of
distinct missing files. Breakdown by requested name:

- 294 pairs request disabled-minigame assets: 198 `__mng_ur_*`, 63
  `__mng_hp_*`, 21 `_mng_ur_*`, 7 `_mng_df_*`, 2 masks
  (`mask:__mng_ur_library_scroll_mask`,
  `mask:__mng_ur_paddock_practice_mask`), 2 `urace_library_new_mark`, and
  1 `sample_test` (both from `___mng_urace_grp_test`).
- 3 pairs from `102_小詠play05ミニゲーム` request the composite portrait
  `bs0_1_base01(0, 0, 0) | bs0_1_face1(0, 0, 18)` (and the `base03`/cut 14
  and cut 1 variants).

No runtime lookup bug explains either group:

- The retail install ships 3,489 files in `g00/`; none contains `mng`,
  `rewards`, `levelup`, or a matching stem for any of the 294 names, under
  any tested prefix variant. The `___mng_hhp*` and `___mng_urace*` scenes
  are disabled in this build: `_bbs` registers requests 1301/1302 only
  after `$$hhp_enable`/`$$urace_enable` checks, and both local functions
  return the literal 0 (see
  `docs/investigations/anemoi-minigames-2026-12-12/report.md`). Forced
  direct entry is diagnostic coverage only.
- Native missing-asset semantics return an empty album: the loader at
  `0x636220` (reached from the G00 resource loader with `call 0x636220`
  at `0x637c99`) calls its lookup at `0x63633f`, tests the result byte at
  `0x636347`, and on failure zeroes the album pointers at
  `0x6363a0`/`0x6363a6`. `siglusObjectGraphic` reproduces this
  (`undefined` result, `siglusGraphicCutCount` 0); see
  `tests/siglus-minigame-graphics.test.mjs`.
- The `bs0_` composites are a sweep entry artifact, not a runtime
  fallback case. The story caller `050_小詠play05` (line 457) initializes
  the variables the portrait name is built from; the sweep's
  `runSceneUnit` creates a fresh player and enters the scene directly, so
  those variables hold their zero defaults and the built name is
  `bs0_1_*`, which matches no shipped file (`bs1_`/`bs2_`/`bs3_` prefixes
  exist). A normally booted player renders the portrait. Native object
  loading has no size-prefix substitution, so inventing a `bs2_` fallback
  in `siglusObjectGraphic` would diverge from native behavior; the
  medium-size fallback in `siglusShowCast` is a separate path.

The sweep harness itself diverged from `siglusObjectGraphic` and is now
aligned, without synthesizing assets: `makeG00MetaCache` in
`tools/siglus-anemoi-sweep.mjs` resolves split files
(`<name>___<pad3(pattern)>`), embedded cuts (`<base>___<digits>` when the
literal file is absent), loose root `.bmp`/`.png` files at pattern 0, and
ordinary pattern bounds, while composite layers clamp out-of-range cuts
instead of failing. `createHeadlessDisplay` forwards the requested
pattern to the meta cache. None of the 297 names resolves under these
rules, so the count is unchanged and now means exactly what the runtime
would report.
