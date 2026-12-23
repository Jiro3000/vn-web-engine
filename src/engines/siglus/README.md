# SiglusEngine

## Summer Pockets REFLECTION BLUE

Build with `npm run build`, run `npm start`, and open the
[SiglusEngine player](http://127.0.0.1:8000/siglus.html). Select the game
folder containing `Gameexe.dat`, `Scene.pck`, and `SiglusEngine.exe`, then
click **Play**. The 1.1.134.0 release runs its native VisualArts/Key script
macros directly on the WebGL2 compositor (pointer-polled title/quick/config/save
menus, island map, Table Tennis and Shimamon Fight minigames, and `objbtngroup`
Extras). See the
[release notes and verification guide](../../../docs/siglus/summer-pockets-rb.md)
for release hashes, runtime notes, and verification commands.

## Summer Pockets Sunnyside Stories

Build with `npm run build`, run `npm start`, and open the
[SiglusEngine player](http://127.0.0.1:8000/siglus.html). Select
`StartData/GameData` and click **Play**. The 1.1.142.1 release uses
script-controlled speaker frames and separate front and back message
sprites. The [release notes and verification guide](../../../docs/siglus/sunnyside.md)
cover the installation, command handlers, story replay and remaining
browser checks.

## 月の彼方で逢いましょう SweetSummerRainbow

Build with `npm run build`, serve with `npm start`, and open the
[SiglusEngine player](http://127.0.0.1:8000/siglus.html). Choose the original
folder containing `Scene.pck`, `Gameexe.dat`, and `SiglusEngine.exe`, then
click **Play**. After the logo, warning and first-run prompt, **New Game**
opens the original four-story menu.

The tested installation has `Scene.pck` SHA-256
`980950e0c439c9fdba57b6e990c82a60e9f930e23ed8b6315bb8b916f9e27553`.
The player reads the key embedded in the archive. The VM executes the
original `__start`, `_01menu` and `_01story` scenes. The Gameexe table
configures BGM looping for the installation's OWP files. Sound effects
can use NWA or Ogg, and voices use the original OVK banks.

The player composites split G00 cuts and decodes OMV 1.1 scene effects
with the shared Theora decoder. Siglus OMV modes 0 and 1 store B, G and R
directly in the decoded planes. Mode 1 stores alpha after the visible
rows, and mode 2 uses full-range BT.601.
[OMV format and native decode notes](https://github.com/N0zoM1z0/siglusengine-reverse-engineering/blob/main/docs/RE_NOTES.md#video-omv)

Headless Brave tests cover the first-run prompt, title, story chooser and
at least 12 pages from each of the four stories. The probes check decoded
audio and the first transparent magic effect in the school story.

Later story scenes and menus need further coverage. The VM still needs the
scripted `selbtn` choice interface. A save round trip for this title also
needs to capture and restore the scripted stage objects and portraits.
For further scene coverage, extract a local disassembly with
`siglus-ssu --const-profile 2 -x --disam` and use the `siglus-trace` query
parameter. Errors report the scene and bytecode offset of each fault.

## FORTUNE×WORLD

Build with `npm run build`, run `npm start`, and select the original
FORTUNE×WORLD folder in the SiglusEngine player. The player also accepts
`StartData/GameData`. The executable for the tested installation has SHA-256
`5a8d3539530e73ad10c07a3757d2081ccb9265cb08455df998ac2a66d3da18a2`.

### Route from a fresh profile

1. Click **Play**. Advance the startup prompts and mandatory prologue.
2. Click **New Game** at the first title screen.
3. Advance chapters 01 through 08. The chapters contain no interactive story
   choices. The first play of each of the five movies runs to completion.
4. After the ending credits, advance the fade if it is still running. The
   script selects the cleared title layout and plays the cleared title music.

The controlling scene is `00シナリオフロー`. It calls chapter 01 entry 0
for the prologue. That entry calls `_titlemenu_dmy`, where the New Game
button returns decision 1. The scenario then calls chapter 01 entry 2 and
chapters 02 through 08 entry 0. The first-view movie order is OP, CHAPTER1,
CHAPTER2, CHAPTER3, ED. Chapter 08 sets `G[1575]` after ED, and the controlling
scene sets `G[1007]=3` and `G[1009]=1` before `returnmenu`. The menu
configured in Gameexe.dat is `_titlemenu` entry 0.

The browser defaults to Native text. Select DOM text in the player options
to highlight dialogue by dragging. Click or press Enter to reveal a page
that is still printing. Use the next input to advance the completed page.
Hold Control to skip where the script enables Control skip. The original Save
and Load controls in the message frame open the scripted slot browser, which
is also available from the title’s Load button. Saves and system flags are
stored in the browser under the SHA-256 of Scene.pck. Slots use IndexedDB.
The player migrates earlier browser-only slot records on first opening.

### Verification

Use [SiglusSceneScriptUtility](https://github.com/Jirehlov/SiglusSceneScriptUtility)
to disassemble the original archive independently.

```sh
siglus-ssu --const-profile 2 -x --disam /path/to/GameData/Scene.pck /tmp/siglus-reference
npm run build
node tools/verify-siglus.mjs /path/to/FORTUNE×WORLD "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" /tmp/siglus-reference/output_...
```

The verifier launches headless Chromium-compatible Brave with a temporary
profile, `--incognito`, and `--mute-audio`. It uses browser input events,
checks browser errors, and compares script tag positions, named argument
IDs, literal command arguments and text SHA-256 values against the
disassembly. The route check includes save and load, movie completion,
chapter order, all scripted day-change call sites, and the return to the
cleared title. It checks the saved dialogue hash after loading and verifies
persistence of the prologue, movie and clear flags. Audio checks use decoded
PCM lengths, sample rates, peak amplitudes
and RMS levels with browser output muted. The route checks that each
movie drew frames and reached the end of its decoded duration. Set
`SIGLUS_FFPROBE=ffprobe` to compare the original WMV durations independently.
The verifier reports decoded movie positions, displayed and dropped frames,
clock stalls and maximum presentation lateness. It fails on audio or video
clock stalls.
The final title plays one of the ending-specific voice lines and clears
the one-shot request G[1009]. The verifier then reopens the player in
the same temporary profile, checks the regular cleared-title voice,
enters the unlocked Music screen and returns to the title.
The page audit checks dialogue at the VM's input checkpoints, including
checkpoints reached with Control held. It checks the active text layer
against the stage bounds and inspects the alpha channel of each drawn
Native dialogue row or the bounds of base text in DOM Text. The audit
counts Native rows with ink. Ruby readings are excluded from both checks. Failures include
the scene, bytecode offset, page and font size. The full pass requires
at least one scripted `size()` reset to have been exercised.
Set `SIGLUS_TEXT_MODE=dom` on the full-route command to select DOM Text
before Play and verify that it stays active throughout the route.

Set `SIGLUS_OPENING_ONLY=1` for the first 50 text tags and the DOM selection
check. Set `SIGLUS_ALIGNMENT_ONLY=1` to compare the DOM and Native
baselines on the same pages through the prologue and the first 20 input
checkpoints after New Game. It uses the canvas draw calls and browser
text ranges to measure dialogue rows and speaker names in game pixels.
It requires matching line counts and a baseline difference of at most
1/32 of a game pixel for each row and speaker name. It also checks
that ruby appears above its base, that the base text matches the
disassembly at chapter 01 offset `0x0f40`, and that a click at `pp()` at
`0x0fc2` appends the next fragment to the same message.
The probe measured 87 checkpoints, including 29 with a speaker name,
nine with multiple dialogue rows and two with ruby. All line counts
matched. The largest measured baseline difference was 0.000104 game
pixels. This measures baselines in the bundled font at those checkpoints.
Set `SIGLUS_CAST_LAYERS_ONLY=1` to check the two-character formation at
Chapter 07 offset `0x22888`. The temporary slot starts at `0x22476`.
The probe checks numeric layer order, the sprite origins, and the
dialogue hash before and after saving and reopening through title Load.

Set `SIGLUS_CLIPBOARD_ONLY=1` to check DOM Text at the first ruby in the
prologue. It drags across the base and following fragment, reads the
browser's clipboard after the Copy shortcut, and compares the contents
with the two original text tags at `0xf40` and `0xfae`. The caret at the
base glyph resolves to the original text node. Copy keeps the page at
`0xfc2`, and an ordinary click continues to `0x1015`.

Set `SIGLUS_THUMBNAIL_ONLY=1` to check normal Save and title Load in
Chapter 01. The probe saves the same page with its message window visible
and hidden, compares the PNG dimensions and changed pixel counts, and
checks that Load draws both stored thumbnails and restores the dialogue.
Run it with `SIGLUS_TEXT_MODE=dom` to exercise capture in DOM Text.

Set `SIGLUS_GAN_ONLY=1` to check the first Chapter 01 line effect.
The probe uses a temporary slot at `0x15359`. It checks that the GAN remains
offscreen while the back page is prepared, belongs to the incoming page
during the 1,000 ms wipe, and stays on the outgoing page during the 250 ms
wipe after `$ef_end`. It also samples computed alpha
and the active G00 pattern at each side of a frame boundary, checks the
asset size and origin, and seeks to 121 ms before saving in another slot.
It reloads that slot from the title after reopening the player, verifies
the restored 21 ms phase, and checks the dialogue around the effect by
SHA-256. It checks the subsequent screen quake at Chapter 01 offset
`0x161bc` and follows it through `_effect_basic:0x8fbc` to
`screen.quake[0].start_all(1,100,1,1,[60,0])` at `0x375`. At 14 time
samples the background and cast move by the same integer pixel offsets
inside the fixed viewport. The curve, decay and translation are derived
from the embedded Siglus PE at `0x5fd210` and `0x5fd940`. The story
chapters contain 174 calls with this preset.

Set `SIGLUS_RECOLLECT_ONLY=1` to load the two Chapter 01 recollections from
temporary slots at `0x4451` and `0x4dc63`. The probe follows the original
background wipe, checks the movie name, slot and dimensions, saves each
effect and reloads it from the title. It compares dialogue SHA-256 values
and the exact decoded RGBA of the first and restored movie frame. It also
checks that the outgoing page keeps the movie until the 1,000 ms exit wipe
finishes. `SIGLUS_TEXT_MODE=dom` runs the same checks with selectable text.

Set `SIGLUS_CINEMA_ONLY=1` to compare the first wide-screen transition
in Chapter 01 at `0x7010`. The probe checks the two opaque 1920 × 150
rectangles at (0, 0) and (0, 930) on the incoming page. It saves and
restores them through title Load. After `$sc_cinemascope_off` at
`0x7628`, it checks that the outgoing page retains the rectangles
until the background wipe finishes. A Chapter 03 checkpoint at
`0xaa42` also checks that a black fade at `0xaa91` covers the
rectangles while their object remains on both wipe pages.

Set `SIGLUS_FAN_WIPE_ONLY=1` to check the chapter 06 transition at
`0x291be`. The probe loads a temporary slot at `0x29112` through the
original title menu. It checks the mode and arguments emitted by
`_wipe:0x1930b`, the 1,000 ms duration, the four interior mask bytes,
and the alpha produced at 500 ms. The synthetic alpha sample contains
no game imagery. The following dialogue must match Scene.pck at
`0x2938a` and appear over `bg12a`. The probe accepts both text modes.

Set `SIGLUS_PAUSE_SAVE_ONLY=1` to save and load at `pp()` at `0x48c8`
through the original slot menu and verify the restored prefix and following
fragment by hash.
Set `SIGLUS_SLIDE_ONLY=1` to check the long message in chapter 02 that ends
at `0x344f8`. The probe starts from a cleared-title checkpoint and skips to
the message while checking page visibility. It compares the seven text hashes
to Scene.pck and checks the final row using Native canvas alpha or DOM
bounds with `SIGLUS_TEXT_MODE=dom`.
Set `SIGLUS_DIAGNOSTIC_PAGES=1000` for a focused regression check of the
first message size resets. The command advances the mandatory prologue
with normal input, starts New Game and holds Control to reach the target.
The 50th fragment in the opening-only check is at chapter 01 offset
`0x50d4`. The first `size()` reset is at `0xc30d`, after `size(48)` at
`0xc228`. An empty argument list restores the message window's configured
font size.
The diagnostic probe also checks the chapter 01 costume change at `0x28f75`
by comparing the body resource, dimensions and subsequent dialogue hash
at `0x29486`.
The browser calls the original `$bs_dress_init` and `$dress_control`
commands for costume selection and preserves the resulting state in saves.
It runs `$sys_set_gsd` from `__sys_scdata_init` to initialize the authored
cast anchors and uses the local `$$bs_wipe_ready01` command from `_bs_com`
to place the standing sprites. The diagnostic probe measures sprite
origins in game pixels. The single formation is (960, 350), and the
paired formation is (600, 350) and (1320, 350). The corresponding
`_bs_com` assignments are at `0x8687`, `0x820e` and `0x83a6`, and
`__sys_scdata_init:0x958` initializes the common y origin.
Set `SIGLUS_TYPING_ONLY=1` to measure character reveal on the first two
prologue replies governed by `script.set_message_speed(60)`. It checks
partial text, completion by click, natural completion in DOM Text and the
finished dialogue SHA-256 values at Scene.pck offsets `0x2bdc` and
`0x2c2f` in chapter 01. Configuration's text sample scales its counter
duration by the character count. The browser applies that interval to
story text, yields between characters and presents a ruby group together.
Set `SIGLUS_MUSIC_ONLY=1` for the Music check. It uses a cleared-title
checkpoint in the temporary browser profile and exercises track selection,
Next, Stop, Play, the volume slider, and the return button with mouse input.
It exits the game and reopens the player at the same origin in the same
browser profile, then checks the restored volume against the slider position.
The BGM16 selection verifies the configured source-sample start 44,100,
repeat start 853,475, and end 4,885,472 from Gameexe.dat.

Set `SIGLUS_CONFIG_ONLY=1` to diagnose the original Configuration scene. The
probe clicks the title button, enters the scene from Gameexe.dat, and checks
the wheel-to-advance and window/fullscreen controls in the System tab. It
checks window scaling, synchronous custom fullscreen scaling, position,
restoring defaults, and reopening at the selected window size.
It opens the movie dialog, changes the selected mode and checks the restored
choice and keyboard focus after reopening.
It switches the dialogue from the default Kosugi Maru to the bundled Kosugi
font through the Text tab and checks the detailed font selector, bold text
and outline with shadow. It plays the seven volume tests and the first
character's sample in the Sound tab, and returns to the title with a
right-click. It reopens the player in the same temporary profile and checks
that the selected font is still applied. Only that profile starts with
the character's Chapter 02 unlock flag set. Add `SIGLUS_CONFIG_FRESH=1` to
test from the first title after the mandatory prologue in a clean profile.
That run uses the original character voice availability. Audio checks cover the sample IDs,
volume types, applied gain, decoded frames, sample rate, peak and RMS. It compares command
offsets, opcodes and argument counts with the disassembly. For Configuration,
the trace uses offsets as source locations because branches can skip line markers.

The probe also changes text timing, the red component of the message
background, Auto timing and the amount and switch for BGM attenuation
under voice. After reopening it checks the original slider coordinates
against the stored settings and the script's interpolation. These preferences
are stored per installation independently of save slots. The Auto button
still controls the reading session's active mode.

The System and Text tabs execute `syscom.set_window_mode` (4) and
`syscom.set_font_name` (283) in `__sys_menu_config01`. The browser maps the
configured fullscreen mode to the shared window display host and stores
the selected mode and font with the installation's other options. The
advanced dialogs call separate engine commands (138, 142, 167). The
installed SiglusEngine.exe contains a second PE32 image from file offset
`0x1c000` to EOF, with SHA-256
`3b04dfc1d4b1e0abd6d1b526b82591acc5206c5054d0d07cfa2acb887092daf6`.
That image contains Japanese screen and movie dialog templates (PE
resources 127 and 124, language 1041). The outer PE resource 103 is the
SdWrap version dialog. StartData/Config.exe contains the support tool's
separate dialog. The embedded templates provide control labels and
bounds. The browser handles movie configuration command 167 using template
124, its original control IDs and dialog units. It persists the MCI or
Windows Media Player selection. Both choices play through the same browser
host, which chooses the decoder by the file format.
In the embedded image, the screen modal wrapper at `0x5481b0` uses the
`cfg_wnd_modal_screen` key and calls `DialogBoxParamW` with template 127
at `0x548248`. Commands at `0x540640` through `0x540679`
set the scale ranges to 50–300% and the position ranges to −100–100%.
The browser places these controls using the template's dialog units.
Window sizes are bounded by the available browser area. Physical display
resolution and monitor switching are unavailable to the web player, so that
section reports the current browser display with the native change controls
disabled. Custom offsets are percentages of the available viewport.
The font modal references `cfg_wnd_modal_font`
at `0x54757c` and opens the empty base template 240 at `0x5475cb`.
Initializer `0x5396e0` creates the font list, proportional filter, bold
control and four shadow controls. Handler `0x53a770` applies the settings
on input, including the four values for no shadow, shadow, outline and
outline plus shadow. The browser uses the recovered Japanese labels,
lists the bundled fonts, applies changes to Native and DOM Text, and
stores the settings in the installation profile. It uses browser controls
and CSS/Canvas effects, with approximate geometry and font rasterization.
The browser font list currently covers the installation's bundled fonts.

Set `SIGLUS_LOAD_ONLY=1` for the Save and Load round trip. It starts at the
cleared-title checkpoint and starts a new game. It uses the in-game Load
menu to enter Configuration, then switches to Save and saves a live page
in slot 0. It overwrites the slot on the first page with a standing sprite,
then goes from Save
through Configuration to Load. These transitions use the script's bottom
menu buttons and jumps within the current system call. The browser creates
the thumbnail when the original `capture` command runs in
`__sys_system_call.$excall_ready`, so the thumbnail is also available when
Save is reached from a different menu. The probe reopens
the player in the same private browser session and loads the same slot from the
original title menu. The probe confirms the three types of prompts and checks
thumbnail dimensions, dialogue hashes, stage identifiers, the cast's
restored coordinates and script tag offsets against the disassembly.
Both loads verify that Web Audio starts the saved
BGM track at the source sample configured in Gameexe.dat. After loading
from the title, the probe opens and closes both the message history and
the original Save menu on the restored page before advancing.
Gameexe.dat names `__sys_load_after` as `LOAD_AFTER_CALL`. The embedded
PE parser at `0x68f591` and `0x68f5cf` accepts the scene name with or
without a numeric label. The player runs that scene on the restored VM
stack before continuing dialogue. Both loads verify the callback's command
order and the 24 button offset list initializers in `__sys_scdata_init`
against Scene.pck.

Set `SIGLUS_QUICK_ONLY=1` to check the original frame’s Quick Save and Quick
Load controls. The probe uses the cleared-title checkpoint, confirms two
quick saves on distinct pages and checks the stored slot order. Quick Load
restores the newest entry. The scripted Quick tab draws both thumbnails and
loads the older entry through its confirmation dialog. Gameexe.dat places
quick slots after the 1,010 regular and automatic slots in the menu’s numbering.

Set `SIGLUS_AUTOSAVE_ONLY=1` to check the first two day saves from the
cleared-title checkpoint. The probe compares the original day-scene command
order and arguments, reads the seven rendered layers and their motion
durations, delays and distances, and verifies the two 354 × 199 PNG thumbnails.
It loads slot 1000 through the original Auto tab in-game and after reopening
the player. Both loads replay the day transition, preserve the rotated slots
and continue at the next dialogue with the expected SHA-256 hash.

The browser executes the original `__sys_day_change` scene, including the
two wipes and the save rotation. In the embedded PE, native command 36 at
`0x54cd3e` pushes 1 through `0x678ae0`, serializes the checkpoint via
`0x659d80`, and replaces the live result with 0. The browser stores the same
result at `__sys_day_change:0x5e` after `savepoint()` at `0x4d`.
The pre-existing browser saves that resume after the day transition are
still accepted.

Set `SIGLUS_SLOT_MANAGEMENT_ONLY=1` to check the original comment editor,
lock persistence after reopening the player, exchange of occupied slots, and
deletion confirmation with test saves.

Set `SIGLUS_CANCEL_ONLY=1` to check right-click in dialogue. The probe opens
and dismisses the quick menu and saves through it. It starts and stops Auto
through the quick menu and through the message frame's two configured buttons,
then opens Configuration from the message frame and assigns right-click to
Hide. It verifies that a normal click reveals the same page. The probe checks
that Return to Selection is disabled on the linear route and that Read Skip
is disabled on an unread page. With `SIGLUS_TEXT_MODE=dom`, it checks that
the dialogue stops receiving pointer hits while hidden and that revealing it
restores the same text hash and pointer hits.

Set `SIGLUS_READ_SKIP_ONLY=1` to verify the quick menu’s Read Skip. The probe
reads ahead of a save, reopens the player in the same profile, loads the save,
and checks that Read Skip advances over two read pages and stops at the first
unread page. It then loads the save after reading farther ahead, starts Read
Skip from the message frame, and stops it by clicking the active button.
Read flags are scoped to the scene and the installation’s Scene.pck.
Save records also restore the script’s menu and skip permissions.

The message frame uses the position, graphics, click sound and `CALL` from
`WAKU.000.BTN`. The embedded PE parses `read_skip`, `auto_mode` and
`return_sel` at `0x695f5e`, `0x695f9c` and `0x6960c2`. The Auto
variants execute `__sys_system_call` offsets `0xd6c6` and `0xd8a4`.
The Read Skip variants execute `0xda5d` and `0xdc16`. The browser
keeps the active Read Skip button available for one browser frame per
skipped page so a click can interrupt playback.

Set `SIGLUS_FRAME_LOCK_ONLY=1` to check the two message frame locks. The probe
clicks both Gameexe.dat `global_switch` variants, moves the pointer across
their scripted reveal regions, and checks that the positions and lock state
survive saving, reopening and loading. `__sys_system_call` updates switches
2 and 3 from G[1010] and G[1011] at `0x16a57` and `0x16baa`. The browser
runs the `__sys_scdata_init` watchers at `0xa3d8` and `0xb371` when the
pointer or lock state changes at a dialogue checkpoint. They move the
bottom row by 70 pixels and the side column by 150, with a 300 ms hide
and a 250 ms reveal. The embedded PE evaluates the integer events at
`0x5c2d50`. Modes 1 and 2 use quadratic progress, which the browser
represents with cubic Bézier timing functions. Browser positions can
differ from the truncated native coordinates by less than one game pixel.

Set `SIGLUS_FRAME_EXIT_ONLY=1` to check Return to Title and Exit from the
message frame. The probe cancels both scripted confirmations, checks the
unchanged dialogue, then confirms Return to Title and confirms Exit after
starting another game. It checks that each click lands on drawn button art
and tests the tint blend numerically with the original texture. On Exit the
browser returns to the player.
Gameexe.dat buttons 11 and 12 use `TYPE = "none"` with named calls to the
shared Scene.pck exports `$sys_returnmenu_btn` and `$sys_gameend_btn`.
The embedded PE resolves the two strings at `0x5f4620` and checks for a
registered named call at `0x5f4d16` before dispatching the button type.
The original confirmation scenes call `syscom.return_to_menu(0, 0, 0)`
at `0x1099d` and `syscom.end_game(0)` at `0x13816`.
They draw the dialog on the front page at `0xe2f0` and `0x11158`. The
browser composites those objects above the active scene. Blend mode 3
uses `ZERO` and `SRCCOLOR` at `0x6fa26e` through `0x6fa2ab`. The
embedded `EFFECT` shader at file offset `0x870f70` multiplies the
backdrop by `1 + alpha × (source RGB − 1)` for a white vertex tint.
Here `alpha` is texture alpha multiplied by vertex alpha.
The browser uses `multiply` and applies the parent opacity to each leaf,
following the per-object alpha inheritance in the PE at `0x5f0075`.
Title object buttons use the rectangle recorded in the G00 cut.
The embedded PE reads the rectangle at `0x6ddf98` through `0x6ddfb3`
and sizes the cut texture to those bounds at `0x6f5d68` through
`0x6f5dd0`. The rectangular hit test is at `0x67e70e`. Opcode 175
sets the alpha-test flag at `0x5579f0`, which enables per-pixel
testing at `0x67e6fd`. The probe clicks a transparent pixel just inside
the New Game cut, checks the adjacent outside boundary and starts New
Game again from the horizontal title layout after returning.

Set `SIGLUS_PCM_LOAD_ONLY=1` to check which audio state a slot preserves.
The probe saves normally at the one-shot PCM effect `tin` in chapter 01
and checks that the effect is omitted from the slot. The reachable story
uses one-shot PCM. The probe adds a loop, a delayed one-shot PCM,
prepared PCM and BGM, and non-default levels to its test slot. It
reopens the player, loads through the title, and compares decoded
length, sample start, RMS and gain. A second save checks the prepared
sources and levels.

Set `SIGLUS_HISTORY_ONLY=1` to open the original message history button,
compare displayed text with script hashes, replay a stored voice, and verify
that closing history restores keyboard focus to the same page. The browser
uses the original MSGBK resources and stores recent history and rewind
checkpoints in each save. The probe reloads the slot after reopening the player
and checks both No and Yes in the original resume confirmation.

The clean-profile DOM Text route on `b71bce8` checked 21,210 input
checkpoints, including nine scrolled messages and 40 size resets.
The independent disassembly comparison matched 154,497 tags,
86,182 literal command arguments and all 158 day-change call sites with
their automatic saves. The run checked 8,552 decoded audio buffers
and used the scripted save and load menus. It completed all five movies,
matched their durations against FFprobe, verified the clear flags and
entered Music after reopening. The opening reported one dropped frame.
The other movies reported zero dropped frames. All five reported zero
audio or video clock stalls. The run reported zero browser console
errors and text failures.

The clean-profile Native route on `b71bce8` matched 152,295 command and
message tags, 85,823 literal command arguments and 158 day changes with
their automatic saves. It checked 8,553 decoded audio buffers with zero
browser console errors. All 21,210 dialogue checkpoints and 23,400 drawn
rows passed the Native render check, including the pages following 40
scripted size resets. Save and load were exercised on page 70. The run
finished all five movies, verified the clear flags and entered Music
after reopening. All movie durations matched FFprobe. The opening reported
one dropped frame. The other movies reported zero dropped frames. All
five reported zero audio or video clock stalls. `npm test` had the same
48 failing test names as `main` at `15f2bee`.

The embedded PE implements `math.timetable` at `0x55a7cc`. Each list
argument is a segment with its own start, end, target and optional
interpolation mode. The command applies its time origin before evaluating
the lists. It rounds the result to the nearest integer with half values
away from zero, including positions used by the Configuration sliders.

### Scripted interface in the original

The following entries identify the UI in the tested archive. The table
describes the original scripts and configuration.

| Entry point                                | Access and state                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_start:0` → `00シナリオフロー:0`          | First startup runs the prologue. Once the prologue flag is set, startup goes to `_titlemenu:0`.                                                                                                                                                                                                 |
| `_titlemenu_dmy:0`                         | New Game (button 1) resumes the opening flow. Configuration (3) returns to this title. Exit (4) requests game shutdown.                                                                                                                                                                         |
| `_titlemenu:0/1/2`                         | Prologue (0), New Game (1), Load (2), Configuration (3), Music (4), Exit (5). Layout state 0 shows Start, Configuration and Exit; states 1 and 2 add Prologue and Load; state 3 also shows Music. Load is disabled when there is no save. New Game from startup enters the scenario flow at 90. |
| `_extra_music:0`                           | Music opens from the cleared title. Its exit jumps to `_titlemenu:1`.                                                                                                                                                                                                                           |
| `__sys_menu_cancel00:0`                    | In-game cancel action uses the current configuration: quick menu, hide message window, Save, Load, or Configuration. The script checks title state, map/replay state, and save/load permission.                                                                                                 |
| `__sys_menu_config00:0`                    | Starts a system call and transfers to `__sys_menu_config01:0`.                                                                                                                                                                                                                                  |
| `__sys_menu_save_load00:0/1`               | Save and Load select their mode, then transfer to `__sys_menu_save_load01:0`. Save checks title and replay state; Load checks replay state.                                                                                                                                                     |
| `WAKU.000.BTN` in Gameexe.dat              | Message frame actions include quick save/load, slot save/load, return to selection, auto, read skip, title, exit, configuration, hide, replay voice and backlog. Button resources and positions are in the configuration.                                                                       |
| `__sys_system_call` and `__sys_day_change` | Quick saves rotate through numbered positions. Day changes can invoke the scripted day save, gated by script state and configuration.                                                                                                                                                           |

These entry points are from Scene.pck SHA-256
`98ce9b7f4e16b65f47871af6068b43a07b8717ddf22a4e49ccd6a312979cd523`
and Gameexe.dat SHA-256
`492bccbb33ca3ce6e6ff074fe66d52281bb1e80dca5d528696494574b3cb892f`.

### Acceptance status

The full-route results above are the control runs. Each targeted probe
below covers a particular subsystem. Final acceptance uses one build and
two fresh profiles after the open gameplay and presentation differences
are addressed.

| Requirement                                                                | Status             | Evidence or open comparison                                                                                                                                  |
| -------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Clean Play, mandatory prologue, first title and New Game                   | Confirmed          | The opening probe exercised the original startup and title through chapter 01.                                                                               |
| Reachable story, movies, ending, clearing and reopening                    | Confirmed          | The control runs executed the linear chapter 01–08 flow, five movies, clear flags and Music unlock.                                                          |
| Title resources, hit areas and input                                       | Confirmed          | The opening and frame exit probes use the title buttons and check the original G00 cut bounds.                                                               |
| Configuration, history, quick menu, message hide, Auto and Read Skip       | Confirmed          | The individual probes exercise the original calls, availability, input and state changes.                                                                    |
| Configuration dialog presentation and complete font list                   | Difference         | The browser dialog geometry and rasterization are approximate. Font choices cover the bundled fonts.                                                         |
| Return, Exit, message frame locks and Music                                | Confirmed          | The scripted confirmation, lock and Music probes cover their input, persistence and return paths.                                                            |
| Ordinary, quick and automatic slots and confirmations                      | Confirmed          | The respective probes use the game's slot menu and restore dialogue, stage and continuation on their sampled paths.                                          |
| Visible and hidden dialogue in save thumbnails                             | Confirmed          | The Chapter 01 probe checks the message layer and the two stored thumbnails after reopening in both text modes.                                              |
| Native capture effects and resampling                                      | Needs verification | Compare transition masks, stage effects and the native reduction to the configured size.                                                                     |
| Post-load sound, flags, settings and clear state                           | Confirmed          | Slot, PCM, Configuration and control-route probes check the documented persistence and source-sample behavior.                                               |
| Native dialogue rows, ruby, reveal and slide                               | Confirmed          | The route render audit and targeted text probes check these behaviors in the covered states.                                                                 |
| Native glyph rasterization and wrapping across all branches and settings   | Needs verification | The alignment probe compares the two browser text modes at the opening. Exact Windows glyph coverage and wrapping outside those samples need comparison.     |
| Cast formation and costume                                                 | Confirmed          | The opening diagnostic measures standing sprite origins and verifies the scripted costume resource. The Load probe compares the restored origin numerically. |
| Cast body layers in standard formations                                    | Confirmed          | The Chapter 07 probe checks script-derived layers 220 and 248 and verifies the same result after title Load.                                                 |
| Relative pose offsets and cast animations                                  | Difference         | The browser still approximates the remaining staging passes in `_bs_com`.                                                                                    |
| Chapter 06 mode-60 wipe                                                    | Confirmed          | The checkpoint probe verifies the authored parameters, four interior mask bytes, half-time alpha and the following page in both text modes.                  |
| Chapter 01 line-effect GAN frame sequence and save phase                   | Confirmed          | The checkpoint compares pattern order, clock boundaries, loop, alpha, G00 bounds and saved phase.                                                            |
| Chapter 01 line effect during stage transitions                            | Confirmed          | The checkpoint checks effect membership on both pages, wipe durations and the resulting layer opacity at half time.                                          |
| Story screen quake preset 0                                                | Confirmed          | The Chapter 01 probe checks the original command chain, 200 ms duration and integer translations of the background and cast.                                 |
| Recollection OMV effects                                                   | Confirmed          | The Chapter 01 probe checks both original clips, alpha, scripted scale, slot, wipe membership and the frame restored after title Load.                       |
| Cinemascope bars during scene wipes                                        | Confirmed          | The probe verifies the authored horizontal rectangles on their wipe pages, after title Load, and below an opaque fade object.                                |
| Dizziness effect                                                           | Difference         | Chapter 01 at `0x523f4` animates five scaled background copies on a 7,500 ms timetable. The browser currently animates a blur filter.                        |
| Other transition masks, effects and in-flight audio and animation behavior | Difference         | The browser's documented approximations remain in the rendering and save paths.                                                                              |
| DOM Text selection, click and focus                                        | Confirmed          | The opening probe checks drag and click. The history, menu and typing probes exercise input during continuation.                                             |
| DOM Text hiding and restoration                                            | Confirmed          | The right-click probe checks pointer hits before hiding and after revealing the same page, and checks that the hidden text stops receiving hits.             |
| DOM Text clipboard and ruby base hit target                                | Confirmed          | The prologue probe compares the trusted Copy result and the browser caret hit with the original base text.                                                   |
| Dictionary extension integration                                           | Needs verification | The probe checks the browser's text hit target. A dictionary extension session still needs verification.                                                     |

The chapter 06 call `$wipe(121)` runs the original command in
`_wipe`. It selects native wipe mode 60 and 1,000 ms
(`0x8ba4` and `0x8be4`). The embedded PE dispatches the global wipe
command through `0x54cfe7`. Mode 60 selects the mask constructor at
`0x61b3a4`. The mask generator at `0x646da0` uses four successive
64-value bands and the integer centers calculated by `0x646ab0`.
The browser generates the same fan geometry. Its scanline edge
rounding still needs a pixel-level comparison with `0x64e8f0`.

The pixel shader at file offset `0x7bb8ac` and its `FXLC` block
compute the incoming alpha from mask value `m`, normalized time `p`,
and softness `s`. The coefficient is `k = 255 - 254 × s`, and the
alpha multiplier is `clamp(k × m + (k + 1) × p - k, 0, 1)`. The
embedded renderer converts 16.16 time to a fraction at `0x61c7c1`.
The browser applies this transfer to the incoming layer when the wipe
is active. The preshader operand and opcode decoding follows the
[MojoShader decoder](https://github.com/icculus/mojoshader/blob/main/mojoshader.c#L2442).

Chapter 01 calls `$ef_line_start1(0, 200, 0)` at `0x15396`.
The original `_effect` routine creates the back object at `(-64, -60)`,
then issues `load_gan` and `start_gan(0, 1)` at `0x04ed` and `0x0557`.
The selected GAN contains five G00 patterns and five 20 ms durations.
The native dispatcher at `0x557d2f` reads the repeat argument.
The update at `0x68809e` reduces elapsed milliseconds modulo the
sequence duration and selects the first frame with a cumulative
end greater than or equal to that phase. The native clock derives
integer deltas from `timeGetTime` at `0x624a3b` through `0x624e08`.
The save reader restores the elapsed counter at `0x687ce2`.
The browser implements the boundaries as discrete opacity changes
for each G00 pattern, with a 1 µs tolerance for browser rounding.
The Save and Load menus preserve the loop phase.

Standing cast placement uses the original `$$bs_far_decide`,
`$$bs_repeat_decide`, and `$$bs_wipe_ready01` routines. The initial
body layers for `hm` and `hh` are 20 and 48 in
`__sys_scdata_init:0x13ce` and `0x1596`. The medium-size branch at
`_bs_com:0x89ee` adds 200, and `0x8b40` records the resulting layer
used at `0xd4a2`. The native render-list comparator at `0x6143c0`
sorts in ascending layer order. The browser maps those layers onto
body-and-face groups while preserving each sprite's original slot origin.

The original sets the effect's back-page `wipe_copy` flag at
`_effect:0x0623` and clears the front object's flag at `_effect:0x0183`.
The Chapter 01 calls to `$bs_disp_in` at `0x15a3e` and `0x16153`
run the wipe through `_bs_com:0x1891c`. Before each wipe the script
sets `$wipe_wait` to zero at `_bs_com:0x188a6`. The wipe uses
mode 0 with durations set at `_wipe:0x2178` and `0x1fda`.
The incoming background, cast and new GAN share one fade layer.
A retiring GAN stays with the outgoing background and cast until
that layer is removed. The Chapter 01 script starts its explicit
skippable wait at `0x15aed` while the incoming wipe is still active.

### Known differences

- The browser uses fractional inherited opacity. The native renderer
  divides multiplied parent and child alpha by 255 with integer truncation
  at each level. Mode 2 reverse subtraction uses exact pixel subtraction
  (`dst - trunc(src * a / 255)`) for composite G00 layers and an inverted
  RGB matrix with `mix-blend-mode: multiply` (`dst * (1 - a * src)`) on live
  DOM sprite/GAN layers. The return and exit scenes wait out the scripted
  confirmation fade.

- History can resume a stored checkpoint from the current runtime or a newer
  browser save. The browser keeps checkpoints per page within the configured
  history limit. Native checkpoint sampling and line breaking still need
  comparison.

- Day transitions use the script's layers and motion parameters. The
  browser uses the native quadratic easing curves and maps blend mode 4
  to CSS/Canvas `screen`. The native mode uses `ONE` and `INVSRCCOLOR`
  with a premultiplied shader, which gives the screen equation over an
  opaque backdrop. The browser interpolates subpixel positions.
- The slot script calls `capture()` at `__sys_system_call:0x6f` before
  setting the message window off flag at `0x161`. Native capture at
  `0x54ce1c` requests a redraw through `0x662300`. The capture pass
  at `0x613e46` uses `0x614210`, which submits the message renderer
  at `0x6142cb` when the window is visible. Browser capture composites
  the scene and message at stage resolution and then reduces the result
  to the configured slot dimensions. It uses the native dialogue canvas,
  or rasterizes the current dialogue through the same drawing routine
  when DOM Text is selected. FORTUNE×WORLD sets `SAVE_THUMB.TYPE = 1`.
  The native filename resolver at `0x6828eb` selects PNG for that setting.
  The browser still needs the native capture pass for masks and stage
  effects, and its reduction filter needs comparison with the original.
- Loading restores the VM, current message, background and cast. Browser
  saves record the BGM level and preserve looping, prepared and queued
  tracks. Playback starts at the configured sample, including for older browser records
  with a playback cursor. The embedded Windows PE writes the
  track name at `0x6009f3`, followed by the level, resume countdown
  and loop and ready flags. The updater at `0x600c50` counts down to
  resuming playback. The loader tests the countdown or flags at
  `0x600bcd` and opens the saved track with zero delay and sample
  argument `-1` at `0x600c06`. The player resolves that
  argument at `0x60527c` to the start sample from the BGM table populated
  by the Gameexe.dat parser at `0x695112`. The Windows sound loader
  applies the saved voice level at `0x5ff350`. The PCM reader at
  `0x604440` restores levels and checks the saved loop flag, ready flag
  and resume countdown at `0x604759` through `0x604776`. The file
  playback helper skips starting a prepared source at `0x604bb1`.
  Both loaders reopen delayed tracks immediately. Prepared sources stay
  silent until resumed. A BGM stop clears the registered name and loop
  flag at `0x601000` through `0x601010`, so a stopped track fading out
  does not reopen from the slot. The browser implements live delayed
  playback with the Web Audio clock and approximates a live BGM pause
  at the scheduled fade-out endpoint. The slot format preserves the
  line-effect GAN phase. Other in-flight animations and transient
  voice playback continue with the next script command.
- Two close-up body poses for the `ko` costume `04` have no `bs3_`
  resources in this installation. When the requested size is absent,
  the browser uses the available `bs2_` body and face for the same costume
  and pose. Windows behavior for those missing resources is unverified.
- Character stacking, relative pose offsets and motion still use browser
  approximations. The browser's text layout, day cards, transition masks,
  dizziness and motion effects approximate the script's native
  compositing. Translation (`type 0/1`) and zoom (`type 2`,
  `0x3e800 / (256 - power)`) quakes follow the native `0x54ea00`/`0x60a3a0`
  waveforms and order-scoped `start` vs `start_all` targets; the exact result
  of opening a system menu during a quake still needs verification.
  The embedded PE sets the message slide flag and duration at `0x550813`
  and schedules a line offset at `0x5da999`. The browser slides the text
  within the configured row count and keeps the full message for history.
  The browser settles the offset at its input checkpoint. The embedded
  PE dispatches `pp()` at `0x54d4dd` to the message wait handler at
  `0x672a20`. The browser waits on the current text and keeps the current
  message open for the next fragment.

The 54 story calls to `$sc_recollect` select a looping
`ef_rec_white00.omv` or `ef_rec_black00.omv` in back-page slot 210.
The independent `_effect` disassembly sets layer 5000 at `0x355c`,
retains the effect across wipes at `0x361a`, creates the selected
movie at `0x36c3` or `0x3751`, and applies scale 1875 × 2109 in
thousandths at `0x3826`. The two mode-1 resources are 1024 × 512
with a 33,333 µs frame period. Independent FFmpeg decoding of the Ogg
payload and the browser decoder agree byte for byte on all RGBA
channels of the first frame of each clip. The browser saves the
loop phase and decodes the saved frame before presenting the loaded
scene. Browser presentation cadence under load still needs comparison.

All 158 authored `$sc_cinemascope` calls use the horizontal preset.
`_effect_basic:0x71c2` and `0x730a` create the two children of
back-page object 163. Its layer is 0. The embedded PE dispatches
opcode 40 at `0x556b02` and passes the coordinates, size and four
color bytes to `0x5eb870`. The off command clears the front-page
copy flag at `0x8d3a` and `0x8d83`. The browser composites the
rectangle objects above the background and below the standing
sprites. The retirement flag takes effect on the next wipe.
Vertical and custom-layer presets have not been verified.

The browser renders system-call objects above the retained game stage. This
keeps scene animations and message visibility separate from the system menu.
The capture commands used by Configuration retain the scene for this overlay.
Standalone capture surfaces still need implementation. Save thumbnails
composite the retained scene layers as described above.
