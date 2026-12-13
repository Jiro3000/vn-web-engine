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

| Surface              | Binary evidence                                                                                            | Runtime checks                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Math                 | 24 targets at `0x55f714`, constants referenced by `0x55f1d6`, `0x55f305` and `0x55eea9`                    | One fixture per member and 36,864 inverse-angle comparisons using the PE constants              |
| Object button groups | 17 targets at `0x566bc8`, including shared fallback targets, and reset stores in `0x5d1860` and `0x5d1900` | Independent front/back state, start versus init, cancel sound across a wipe                     |
| Flicks               | Widened inch conversion at `0xa86c00`, sample rotation at `0x6c0670` and release at `0x6c0770`             | Per-axis DPI, 32-bit tick wrap, threshold boundaries and clear versus reset                     |
| Stage effects        | 35 targets at `0x54e84c`, layer defaults at `0x609968` and signed comparisons at `0x61fe60..0x61fea0`      | Inclusive endpoints, inverted ranges, wipe promotion, independent sprites and message overrides |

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

## Verification limits

The angle comparisons share JavaScript transcendental functions with the
runtime. They check conversion, clamping and rounding against the disassembly.
They cannot establish bit equality with the native math library. The VM,
renderer, fonts, codecs and timing under browser load need independent checks.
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

- `display.ts` owns browser presses and their trailing clicks. A press used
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
node --test tests/siglus-{native-contracts,anemoi-gameexe,audit-invariants,stateful-interactions,system-commands,cursor-shortcuts}.test.mjs
node tools/siglus-mutate.mjs --force --ids math.inverse-pi-precision,flick.inch-precision,flick.rotate-boundary,flick.reset-history,group.back-init,group.cancel-sound-zero,player.objbtngroup-start-resets-cancel
node tools/siglus-inventory/ledger.mjs check --strict-stale
node tools/siglus-anemoi-sweep.mjs --reference-pages
node tools/siglus-anemoi-sweep.mjs --minigames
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
The message and controls currently share one order and layer. Separate message
parts, EXCALL stages, overlapping color matrix composition and frame timing
still need independent native comparisons. An isolated Chrome run with the Anemoi profile exercised a temporary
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

The 55-scene minigame sweep reports 285 unresolved scene/graphic pairs.
These are lookup results, not a count of distinct missing files or confirmed
gameplay bugs. Start with `makeG00MetaCache` and `createHeadlessDisplay` in
`tools/siglus-anemoi-sweep.mjs`. Compare each requested pattern against
`siglusObjectGraphic` in `display-graphics.ts`, including split cuts and
composite layers. Check whether a normal entry path initializes resource
names differently from direct scene entry before changing runtime fallbacks.
