# Siglus Corpus Sweep Report — 10 Games, 2,903 Scenes

Unified headless sweep of the complete corpus in
`tools/siglus-inventory/corpus.json`:

```
node tools/siglus-corpus-sweep.mjs --game=all --scenes --choices \
  --excall --assets --webgl-snapshots
```

No browser or Chromium is launched; no rendered frame or game asset image
is captured or inspected. Scene discovery (story/system split, start and
menu scenes, EXCALL candidates), data directories (including nested
`1st_beat/` and `StartData/GameData/`), and flag seeds are derived from
`corpus.json`, `Gameexe.dat`, and `Scene.pck` only — never from a game
display name.

## Totals

| Metric                                     |                                         Count |
| ------------------------------------------ | --------------------------------------------: |
| Games mounted                              |                                       10 / 10 |
| Pack scenes                                |                                         2,903 |
| Story runs (incl. alt-branch picks)        |                      4,009 (1,739 alt-branch) |
| Story commands executed                    |                                    41,809,346 |
| EXCALL commands executed                   |                            461,228 (144 runs) |
| Scenes visited                             |                                 2,613 / 2,903 |
| Runtime errors (post-fix)                  |                               1‡ (classified) |
| NaN / Infinity geometry values             |                                             0 |
| Unhandled commands / properties (post-fix) |                                         0 / 0 |
| Unknown display proxy calls                |                                             0 |
| EXCALL post-free leaks                     |                                             0 |
| WebGL2 snapshots (story + EXCALL)          |                               523,483 + 2,107 |
| WebGL2 quads / hit probes                  |                           794,320 / 1,636,137 |
| WebGL2 violations / errors                 |                                         0 / 0 |
| Asset files validated                      | every DBS/CGM/TCT/GAN/OVK/OWP/OMV/WMV shipped |
| G00 files fully decoded                    |                               32,503 / 32,503 |
| Asset decoder failures                     |                                             0 |

The pre-fix run reported exactly two hard failures — the same anemoi
fault in both the story and EXCALL phases (`hardFailures=2` counting
phases). After the fix below, an anemoi-only re-run of
`--scenes --choices --excall --webgl-snapshots` reports
`hardFailures=0`, 0 unhandled commands, and the gallery scene completes
its thumbnail-list path. Per-game rows use the post-fix anemoi counts;
all other games are unchanged between the two runs. Asset validation
(100% of shipped files, including full G00 decodes) was performed in the
first run and is not repeated in the re-run.

SPRB (`1.1.134.0`) was swept separately with
`node tools/siglus-corpus-sweep.mjs --game=sprb --scenes --choices --excall
--webgl-snapshots`: 517 pack scenes (419 story, 97 system, `_start`), 566 story
runs (133 alt-branch), 5,506,566 story commands, 65,676 pages, 32,730 EXCALL
commands, 207,536 story + 8 EXCALL WebGL2 snapshots, 241,690 quads, 622,608 hit
probes, zero NaN/Infinity values, zero unhandled commands/properties, zero
unknown display calls and zero EXCALL leaks. A separate
`node tools/siglus-corpus-sweep.mjs --game=sprb --assets` run (no
`--g00-limit`) fully decoded all 7,464 G00 files and validated 91 OMV
(87 mode 1, 4 mode 2), 2 WMV, 11 DBS, 413 OVK (42,524 entries), 68 OWP, 6 GAN,
`dat/mode.cgm` (CGTABLE2 v2, 304 entries) and `dat/tcdata.tcr` (7 curves) with
zero decoder failures.

‡ SPRB's single runtime error is the dead developer capture harness
`smp_capture` at choice pick 3:
`smp_capture:119 @ f18: Missing Siglus scene smp_top`. No Gameexe.dat value or
Scene.pck string references `smp_capture`; its `BG001` / `cgm_ak10` graphics
and `smp_top` scene are not shipped. Native 1.1.134.0 scene-name lookup scans
the scene table at `0x6a3f00` (`cmp dword ptr [ebx+ecx],6` at `0x6a3f72`, name
compare `0x537540` at `0x6a3f96`, `test eax,eax` / `jne` at `0x6a3f9b..0x6a3f9d`)
and returns no scene for the unshipped name, matching the port's missing-scene
fault. All live SPRB story/system routes are error-free.

## Per-game results

| Game (version)            | Scenes | Story runs (+alt) |   Commands | Runtime errs | NaNs | Unhandled cmd/prop | WebGL snapshots | G00 decoded | Asset failures | BGM table shipped | Missing gfx/audio (bounded) | Bugs fixed |
| ------------------------- | -----: | ----------------: | ---------: | -----------: | ---: | ------------------ | --------------: | ----------: | -------------: | ----------------- | --------------------------- | ---------: |
| angel-beats (1.1.80.7)    |    183 |        270 (+116) |  1,839,548 |            0 |    0 | 0/0                |      27,059 + 6 | 2,621/2,621 |              0 | 120/120           | 160 / 0                     |          0 |
| hoshiori-rikka (1.1.80.8) |     53 |            6 (+3) |     61,123 |            0 |    0 | 0/0                |     2,085 + 138 |     264/264 |              0 | 11/55             | 4 / 0                       |          0 |
| ginharu (1.1.102.1)       |    442 |      1,268 (+888) | 13,605,241 |            0 |    0 | 0/0                |  93,082 + 1,435 | 3,359/3,359 |              0 | 65/65             | 4 / 0                       |          0 |
| tsukikana (1.1.134.0)     |    326 |         286 (+15) |  2,171,147 |            0 |    0 | 0/0                |     62,060 + 95 | 4,509/4,509 |              0 | 49/51             | 4 / 0                       |          0 |
| ssr (1.1.134.0)           |    169 |         134 (+16) |  1,287,826 |            0 |    0 | 0/0                |     24,125 + 95 | 3,657/3,657 |              0 | 49/61             | 4 / 0                       |          0 |
| hoshiori-pe (1.1.137.0)   |    510 |        959 (+512) | 10,006,296 |            0 |    0 | 0/0                |    68,201 + 138 | 3,895/3,895 |              0 | 55/56             | 0 / 0                       |          0 |
| fortune-world (1.1.137.0) |     49 |           21 (+6) |    198,160 |            0 |    0 | 0/0                |       9,055 + 3 | 1,064/1,064 |              0 | 22/32             | 0 / 0                       |          0 |
| anemoi (1.1.141.3)        |    538 |         457 (+45) |  6,478,534 |          0\* |    0 | 0/0\*              |    28,318 + 121 | 3,489/3,489 |              0 | 71/71             | 9 / 0                       |          1 |
| sprb (1.1.134.0)          |    517 |        566 (+133) |  5,506,566 |           1‡ |    0 | 0/0                |     207,536 + 8 | 7,464/7,464 |              0 | 73/74             | 24 / 0                      |          0 |
| sunnyside (1.1.142.1)     |    116 |           42 (+5) |    654,905 |            0 |    0 | 0/0                |      1,962 + 68 | 2,181/2,181 |              0 | 51/68             | 23 / 0                      |          0 |

\* Pre-fix anemoi reported 1 runtime error in each phase, both
`__sys_extra_character -> __ui_thumbnail_list:320:
Unsupported Siglus command 83.2097152006.6` (see Bugs fixed). Post-fix
re-run: 0 errors, 0 unhandled, visited 470/538 scenes, 534 unique
commands / 234 unique properties observed.

Asset buckets per game (all `ok/total`, zero failures in every bucket):
DBS (SPRB 11 tables), CGM (entries: angel-beats 304, fortune-world 228,
SPRB 304, anemoi 545), TCT (tone-curve slots: 10/4/5/2/2/4/7/3 in corpus
order plus SPRB 7), GAN (SPRB 6 sequences), OVK (entries: 19,217 / 0 /
40,768 / 28,836 / 12,373 / 37,882 / 7,800 / 40,231 / 42,524), OWP
(tsukikana/ssr 49 each, anemoi 71, SPRB 68), OMV (SPRB 91: 87 mode 1 +
4 mode 2), WMV (SPRB 2), and G00 (type counts: type 0 and type 2
everywhere plus type 3 — one type-3 JPEG G00 in tsukikana, one in ssr,
and 388 in SPRB: 384 type 0 + 6,692 type 2 + 388 type 3). BGM table
columns above count Gameexe BGM rows whose audio file ships; the
shortfalls are classified below.

## Bugs fixed

### 1. String-member dispatch by declared slot form (anemoi gallery)

`__sys_extra_character` faulted in `__ui_thumbnail_list` at line 320
with `Unsupported Siglus command 83.2097152006.6`. The script stores
int `0` into a form-20 (string) call-local at line 319 and then calls
member 6 (str.cnt) on it at line 320. The port dispatched string-member
commands only when the stored JS scalar was a string, so the
int-stored receiver fell through to the command router, which rejects
root 83.

Native evidence (anemoi SiglusEngine.exe 1.1.141.3, `/usr/bin/objdump
-d --x86-asm-syntax=intel`): the call-local slot dispatcher `0x680060`
loads the slot form dword (`mov eax, [ecx+4]` at `0x68008d`) and routes
form `0x14` to the string dispatcher `0x55e150` (`cmp eax, 0x14` at
`0x6800dd`, call at `0x6800ec`; member 6 cnt compare at `0x55e249`),
independent of the last stored scalar. `SiglusVm` now routes
form-20 receivers to `stringCommand`, coercing non-string stored
scalars to their decimal string form. Locked by synthetic bytecode
tests in `tests/siglus-corpus-asset-resolution.test.mjs` and mutant
`p10ca.vm-form20-dispatch`.

No asset filename-resolution, case-folding, composite-layer,
directory-prefix, or decoder bug was found in any game (evidence
below); the remaining anomalies are retail-absent references that
native blanks through the album loader `0x636220` (lookup call
`0x635b60` at `0x63633f`, success test at `0x636347`, empty-album store
`mov [esi], 0` at `0x6363a0`; the shared loader `0x637c00` pushes the
`g00` wide string at `0x637c56` and calls `0x636220` at `0x637c99`).

## Missing-asset classification

### Missing graphics (bounded-sweep runtime references)

| Game           | Distinct refs | Classification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| angel-beats    |           160 | Bare-entry runtime-built short costume names (`bs2_kn0101`, `bs_0101`, `yr0101` + `_f`/`_m` layers at pattern −1…8). Bare entry-0 runs lack the day/stage setup that stores each actor's costume segment; the costume-inserted files ship (`bs2_kn010101.g00`), but native loads the same short names, gets an empty album, and blanks the layer. Port mirrors native.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| hoshiori-rikka |             4 | `ny_effects` dev graphics (`_ny_ef01_mask`, `_ny_ef01`, `_ny_ef02`, `CG_MR18_BASE` composite) — not shipped in the 264-G00 fandisk.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ginharu        |             4 | Same `ny_effects` quartet — not shipped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| tsukikana      |             4 | Same `ny_effects` quartet — not shipped in either this title or the parent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ssr            |             4 | Same `ny_effects` quartet — not shipped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| hoshiori-pe    |             0 | Bounded story/EXCALL runs reference only shipped graphics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| fortune-world  |             0 | Bounded runs reference only shipped graphics. (Bare-entry deep runs from slice 09 additionally surface 21 unshipped extra/map/roll gallery graphics in `_extra`, `_map`, `_stuffroll`; those scenes are not reached by bounded story runs.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| anemoi         |             9 | Direct/bare-entry composites: `bs2_1_*` / `bs0_1_*` portrait specs built from uninitialized caller variables (including `102_小詠play05ミニゲーム`), sample-scene `bs1_rk1_*` layers in `999_サンプルスクリプト`, and `_extra_cg_thumb_` in `__sys_extra_mode_select`. Absent layers fail the composite as a whole, exactly as native.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| sprb           |            24 | Bare-entry/direct-entry caller-incomplete composites: `80_神社0006` (8 `bs*_in*` portrait composites; bases absent though face layers ship), `90_卓球シナリオ` (5 `bs2_tn0301`/`bs2_tn0401` composites), `rb30_識_0808_u7`/`_u9` (8 `ky`/`sk`/`bs2`/`bs3` portrait composites; `ky_f01_`/`sk_f01_` absent), `__sys_day_change` (`b_` day/date base placeholder built empty on bare entry), `smp_capture` (`BG001`, `cgm_ak10` unshipped developer harness images). Additional direct-entry minigame runs (`_rb_mng_table_tennis` entries 3/4, result, staffroll; `_mng_table_tennis`) surface `bs2_tn0101`/`bs2_tn0401` face-layer specs, `bs2_0101`/`bs3_0101`/`bs_0101` empty face specs, and absent `rb_table_tennis_player_thumb100`/`name00`/`200`/`300`/`400` slots (shipped thumbnails/name labels start at 101/01); all fail the native empty-album load `0x636220` and no alternate rule resolves them. |
| sunnyside      |            23 | Direct EXCALL entry into `__sys_record` (17 absent trophy/record graphics; `WAKU.000.BTN.012` has type `none` and no file) and `__sys_extra_mode_select` (6 placeholder slots `01`..`05` + `_extra_cg_thumb_` without caller setup). All normal story and menu references resolve cleanly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

No missing reference resolves under any alternate rule (see the static
audit below), so none of these is a filename-resolution bug.

### Missing audio

Runtime missing-audio references in bounded runs: **0 in every game**.

Gameexe BGM tables name tracks that do not ship (shared template rows;
the native branch-open path reports a missing file by returning false
with no branch installed, and the port mirrors that silence):

| Game                         | Unshipped BGM rows                                                                             | Referenced by story scenes?                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| hoshiori-rikka               | 44 (bgm03, 11–13, 17, 21–24, 31, 36–38, 43–47, 51–53, 55, 70–75, 91–92, 100–106, 111–116, 132) | No — referenced only by dev/gallery scenes (`_000_test_uta`, `ny_effects`); every story-referenced row ships.                                                     |
| tsukikana                    | 2 (bgm101, bgm106)                                                                             | No shipped-scene references.                                                                                                                                      |
| ssr                          | 12 (bgm101, 103–106, 108, 111, 113–115, 118, 134)                                              | bgm134 only in dev scene `_000_test_kdm`; live scenes play shipped BGM134_SR.                                                                                     |
| hoshiori-pe                  | 1 (bgm23)                                                                                      | No story references.                                                                                                                                              |
| fortune-world                | 10 (bgm20, 22, 24, 26–32)                                                                      | Gallery-only (`_extra`, `_extra_music`, `_stuffroll`).                                                                                                            |
| sprb                         | 1 (bgm97)                                                                                      | No — Gameexe `BGM.045` names `BGM97` with no shipped file and no Scene.pck string references it; the shipped `bgm97b.owp` (`BGM.052`) covers the live menu track. |
| sunnyside                    | 17 (bgm01b, 18, 21, 28b, 29, and unused template aliases)                                      | No live-story references; all tracks requested by the 16 stories and epilogue ship.                                                                               |
| angel-beats, ginharu, anemoi | 0                                                                                              | —                                                                                                                                                                 |

### Skipped / unusual scenes

- Visited counts below pack totals (2,613/2,903 overall) reflect the
  bounded harness design: story scenes run directly and from the
  Gameexe start scene, system scenes run through the EXCALL phase, and
  the remaining underscore scenes are entered only when referenced.
  Unvisited scenes are unentered, not failed.
- Runs ending on `maxCommands` / `maxPages` / `maxPollTicks` / timeout
  budgets are pointer-poll and menu loops answered by synthetic input;
  they stop on budgets, never on errors, NaNs, or unhandled ops.
- hoshiori-rikka `_01menu_start` is a dead legacy trial-menu scene
  (unreferenced; its `_tr_*` graphics and six trial scenes are not
  shipped; the live menu is `_01menu`). Bare entry faults on the
  missing trial scene exactly as a native call into an unshipped scene
  would; unreachable in normal play. Diagnosis only.
- SPRB `smp_capture` is a dead developer capture harness (see `‡`);
  its three live branches exercise save/load/flag widget paths and pick 3
  jumps to unshipped `smp_top`. Like hoshiori-rikka `_01menu_start`, bare
  entry faults exactly as a native call into an unshipped scene; unreachable
  in normal play. Diagnosis only.
- Backslash literals in all Scene.pck string tables are only the
  fragments `g00\` and `\` (path-building pieces), never full asset
  names.

### Static literal audit

Every string literal of every scene in all 10 games was resolved
against the shipped file sets under both the engine rules
(lowercase `g00/<name>.g00`, `___NNN` split/embedded cuts, loose
`.bmp`/`.png`, composite parts with clamped layer cuts) and the
alternate native-plausible rules (backslash→slash, strip leading
`g00/`, strip trailing `.g00`). Result: **0 divergent names in every
game** for graphics and for audio stems (`bgm/`/`wav/` prefixes and
extensions). There is no case-folding, directory-prefix,
composite-layer, or decoder divergence hiding in the corpus data.

## Verification

- `tests/siglus-corpus-asset-resolution.test.mjs` — 14 always-on tests
  (PE pins for `0x636220`/`0x635b60`/`0x637c00`/`0x680060`/`0x55e150`/
  `0x6f1150` leaves, the form-20 VM regression, asset-resolution
  synthetics for case-folding, split/embedded cuts, composite
  clamping, loose-file shadowing, G00BUF paths, BGM table folding, and
  G00 type bounds, plus a corpus-volume check that skips cleanly when
  unmounted). Runs in under a second.
- 15 targeted mutants (`p10ca.*` in `tools/siglus-mutate.mjs`): 15/15
  killed (100%) via
  `node tools/siglus-mutate.mjs --force --ids <p10ca list>`;
  `docs/siglus/mutation-report.json` restored afterwards per slice
  policy (full-catalog merge is reserved for the consolidation slice).
- `tests/siglus-sprb-assets-minigames.test.mjs` — five always-on
  synthetic tests (DBS duplicate/fold/type dwords, CGM CGTABLE2 v2,
  TCR tone curves, G00BUF count/slot/reuse, EXCALL minigame button
  turns) plus mounted SPRB checks for all shipped asset counts and
  decoders, missing-asset classification, 7 `sfight_*.dbs` tables,
  Table Tennis/Shimamon multi-turn flows and exported feature commands,
  island map entries, day change, shopping, records, extras/CG table and
  the capture harness. Mounted checks skip cleanly when unmounted.
- `node tools/siglus-inventory/ledger.mjs build && check --strict-stale`:
  valid, 2,314 entries, Stale=0. The `vm.ts` fix re-pinned 1,678
  evidence hashes (source/dependency/region) in
  `docs/siglus/verified-evidence.json`, preserving every `verifiedAt`
  and binary pin.
