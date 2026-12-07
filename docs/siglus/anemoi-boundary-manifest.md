# Siglus `anemoi` (`1.1.141.3`) — Pillar 4 Platform Boundary Manifest
Authoritative classification of every non-engine / desktop-OS platform boundary across:
1. **Native `SiglusEngine.exe` (`1.1.141.3`) core reachable functions** (all **203** unique `PLATFORM_BOUNDARY` functions out of 1,551 audited in Pillar 2).
2. **Script commands & runtime anchors** (**13** `platform_boundary` entries in `docs/siglus/verification-ledger.json`, plus `cmd:92.17..20` shimmed during Pillar 4 triage).
3. **`Gameexe.dat` desktop-only configuration keys** (**93** corpus keys in `verification-ledger.json`, of which **88** appear in `anemoi/Gameexe.dat`).

## Executive Summary

| Surface | Total Boundary Items | Browser-Shimmed | True Browser Boundary |
| --- | ---: | ---: | ---: |
| Native `SiglusEngine.exe` functions (`0x54b000..0x720000`) | 203 | 58 | 145 |
| Ledger script commands & runtime anchors | 13 | 9 | 4 |
| Ledger `Gameexe.dat` desktop-only keys (`anemoi` / corpus) | 88 / 93 | 0 | 88 / 93 |

## 1. Script Commands & Runtime Anchors (`verification-ledger.json`)

Every script-facing `platform_boundary` entry has been triaged. **9 of 13** ledger entries (plus `cmd:92.17..20` fixed during Pillar 4 triage) already have working browser shims; only **4** remain true browser sandbox boundaries:

| ID | Surface | Disposition | Implementation / Rationale |
| --- | --- | --- | --- |
| `anchor:runtime.save_file` | runtime.save_file | `browser_shimmed` | IndexedDbStore (`src/platform/store.ts`) + save export/import UI replace Win32 `.sav` filesystem paths (`0x65dd70`). |
| `cmd:92.11` | system | `true_browser_boundary` | Win32 `system` OS/filesystem probe (`0x5692e0`); intentional no-op returning `0` in browser sandbox (`player.ts:9914`). |
| `cmd:92.7` | system | `true_browser_boundary` | Win32 `system` OS/debugger/disc-check probe (`0x5692e0`); intentional no-op returning `0` in browser sandbox (`player.ts:9914`). |
| `cmd:63.3` | syscom | `browser_shimmed` | Win32 config modal dialog (`C_cfg_wnd_modal`) replaced by HTML `SiglusConfiguration` overlay (`src/engines/siglus/configuration.ts`). |
| `cmd:63.167` | syscom | `browser_shimmed` | Movie-player selection dialog (`syscom 167`) shimmed via `this.configuration.moviePlayer(...)` (`player.ts:8459`). |
| `cmd:63.138` | syscom | `browser_shimmed` | Screen-mode modal dialog (`syscom 138`) shimmed via `this.configuration.screen(...)` (`player.ts:8418`). |
| `cmd:63.142` | syscom | `browser_shimmed` | Font selection modal dialog (`syscom 142`) shimmed via `this.configuration.font(...)` (`player.ts:8445`). |
| `cmd:63.327` | syscom | `browser_shimmed` | Capture share dialog (`syscom 327`) shimmed via `this.configuration.shareCapture(...)` (`player.ts:9253`). |
| `cmd:0` | root_0 | `browser_shimmed` | Shimmed in Pillar 2 (`#246`) via `BrowserWindowsMessageBoxHost` (`player.ts` / `ui/runtimes/siglus.ts`); headless fallback returns native OK `0`. |
| `cmd:92.2` | system | `true_browser_boundary` | Win32 `system` OS shell/disc/debug probe (`0x5692e0`); intentional no-op returning `0` in browser sandbox (`player.ts:9914`). |
| `cmd:63.140` | syscom | `browser_shimmed` | Auto-mode modal dialog (`syscom 140`) shimmed via `this.configuration.autoMode(...)` (`player.ts:8435`). |
| `cmd:46.10` | mouse | `true_browser_boundary` | Win32 `SetCursorPos` (`mouse.set_pos`); browsers prohibit programmatic pointer warping outside Pointer Lock. |
| `cmd:63.334` | syscom | `browser_shimmed` | Joypad config dialog (`syscom 334`) shimmed via `this.configuration.joypad(...)` (`player.ts:8288`). |
| `cmd:92.17..20` | system (msgbox_ok / okcancel / yesno / yesnocancel) | `browser_shimmed` | Shimmed during Pillar 4 triage via `BrowserWindowsMessageBoxHost` with native `0x56984b..0x569950` MB flags (`0/1/4/3`) and exact return normalization (`IDOK/IDYES->0`, `IDCANCEL(okcancel)/IDNO->1`, `IDCANCEL(yesnocancel)->2`). |

## 2. Native `SiglusEngine.exe` Boundary Functions by Domain (203 Unique VAs)

| Domain | Total | Browser-Shimmed | True Browser Boundary |
| --- | ---: | ---: | ---: |
| Win32 Window / Dialog / Menu / GDI / Input Chrome (`win32_window_dialog_gdi`) | 85 | 13 | 72 |
| Direct3D9 / GPU Driver & Device (`direct3d9_gpu_driver`) | 27 | 14 | 13 |
| Win32 Threading / COM / CPUID / ActiveX (`win32_threading_com_cpuid`) | 26 | 4 | 22 |
| Win32 Filesystem / Registry / Process / Disc (`win32_filesystem_registry_process`) | 22 | 5 | 17 |
| DirectSound / MCI / WMP / Multimedia API (`directsound_mci_wmp`) | 20 | 19 | 1 |
| Other OS / Runtime Plumbing (`other_os_plumbing`) | 20 | 2 | 18 |
| Debugger (`SiglusDebugger3.dll`) / Diagnostics (`debugger_diagnostics`) | 3 | 1 | 2 |

### True Browser Boundaries (Cannot / Should Not Be Shimmed in Browser)
- **Pointer warping & OS window management:** `SetCursorPos` (`cmd:46.10`, `0x62f760`, `0x62f800`, `0x62f890`), `ChangeDisplaySettingsExW` (`0x623500`), `WM_MOVESIZE` edge snap (`0x6d19e0`, `0x6d1e70`), Win32 `HMENU`/`InsertMenuItemW`/`TrackPopupMenu` chrome, `DestroyIcon`/`.ico` taskbar icons.
- **OS registry, filesystem paths, & processes:** `HKLM\Software\Microsoft\DirectX` (`0x63c780`), Twitter OAuth registry read/write (`0x671eb0`, `0x672290`), CD-ROM drive scan A–Z (`0x66e150`), `GetOpenFileNameW`/`GetSaveFileNameW` (`0x6c5d40`, `0x6c6600`), `CreateProcessW` external editor launch, `\movie.dat` crash marker (`0x5db8b0`).
- **Windows-only native infrastructure:** `SiglusDebugger3.dll` (`0x61a440`), `AtlAxWin140` ActiveX host (`0x5dc980`), `CPUID`/`EFLAGS.ID` (`0x7034a0`), Direct3D9 adapter/device-lost/LockRect plumbing, DirectSound/Win32 semaphore worker threads, Win32 `SetClipboardData(CF_TEXT)` (`0x6c4fb0`).

## 3. Desktop-Only `Gameexe.dat` Keys

| Category | Total in Corpus | Present in `anemoi` |
| --- | ---: | ---: |
| `legacy_or_desktop_only_config` | 46 | 44 |
| `win32_config_dialog_chrome` | 17 | 17 |
| `win32_hmenu_context_menu` | 15 | 15 |
| `win32_messagebox_warning_strings` | 11 | 11 |
| `legacy_twitter_oauth_desktop` | 3 | 0 |
| `win32_disc_install_registry` | 1 | 1 |

### Desktop-Only `Gameexe.dat` Keys Present in `anemoi` (88)

- `DIALOG.GLOBAL_EXTRA_MODE.NNN.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.GLOBAL_EXTRA_MODE.NNN.ITEM.NNN.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.GLOBAL_EXTRA_MODE.NNN.ITEM_CNT` (`legacy_or_desktop_only_config`)
- `DIALOG.GLOBAL_EXTRA_MODE.NNN.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.GLOBAL_EXTRA_SWITCH.NNN.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.GLOBAL_EXTRA_SWITCH.NNN.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.KOE_DONT_STOP.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.KOE_DONT_STOP.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.MESSAGE_CHRCOLOR.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.MESSAGE_CHRCOLOR.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.NO_MWND_ANIME.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.NO_MWND_ANIME.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.NO_WIPE_ANIME.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.NO_WIPE_ANIME.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.OBJECT_DISP.NNN.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.OBJECT_DISP.NNN.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.PLAY_SILENT_SOUND.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.PLAY_SILENT_SOUND.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.SKIP_UNREAD_MESSAGE.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.SKIP_UNREAD_MESSAGE.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.SKIP_WIPE_ANIME.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.SKIP_WIPE_ANIME.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.SLEEP.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.SLEEP.STR` (`legacy_or_desktop_only_config`)
- `DIALOG.WHEEL_NEXT_MESSAGE.EXIST` (`legacy_or_desktop_only_config`)
- `DIALOG.WHEEL_NEXT_MESSAGE.STR` (`legacy_or_desktop_only_config`)
- `DIALOG_EXIST.BGM` (`win32_config_dialog_chrome`)
- `DIALOG_EXIST.KOE` (`win32_config_dialog_chrome`)
- `DIALOG_EXIST.MOVIE` (`win32_config_dialog_chrome`)
- `DIALOG_EXIST.PCM` (`win32_config_dialog_chrome`)
- `DIALOG_EXIST.SE` (`win32_config_dialog_chrome`)
- `DIALOG_STYLE.KOE` (`win32_config_dialog_chrome`)
- `DIALOG_STYLE.VOLUME` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.AUTOMODE` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.ELSE` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.JITAN` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.KOE` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.MESSAGE` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.MWNDBK` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.SCREEN` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.SYSTEM` (`win32_config_dialog_chrome`)
- `DIALOG_TAB_EXIST.VOLUME` (`win32_config_dialog_chrome`)
- `DISCMARK` (`win32_disc_install_registry`)
- `DUMMY_CHECK_OK_STR` (`legacy_or_desktop_only_config`)
- `DUMMY_CHECK_STR` (`legacy_or_desktop_only_config`)
- `GAMEVERSION` (`legacy_or_desktop_only_config`)
- `LOADINFO.DLGWND_CAPTION_TITLE_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.DLGWND_DATALIST_NAMEHEADER_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.DLGWND_DBLCLICK_CHKBOX_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.DLGWND_DESIDE_BUTTON_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.DLGWND_WARNING_CHKBOX_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.QUICK_WARNING_STR` (`legacy_or_desktop_only_config`)
- `LOADINFO.WARNING_STR` (`legacy_or_desktop_only_config`)
- `MANUAL_PATH` (`legacy_or_desktop_only_config`)
- `MOUSE_CURSOR.CNT` (`legacy_or_desktop_only_config`)
- `MOUSE_CURSOR.DEFAULT` (`legacy_or_desktop_only_config`)
- `MOUSE_CURSOR.NNN.FILE` (`legacy_or_desktop_only_config`)
- `MSGBK.DEBUG_MOJI_COLOR` (`legacy_or_desktop_only_config`)
- `MSGBK.DEBUG_MOJI_FUCHI_COLOR` (`legacy_or_desktop_only_config`)
- `MSGBK.DEBUG_MOJI_SHADOW_COLOR` (`legacy_or_desktop_only_config`)
- `SAVE.NO_DATA_STR` (`legacy_or_desktop_only_config`)
- `SAVEINFO.DLGWND_CAPTION_TITLE_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.DLGWND_DATALIST_NAMEHEADER_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.DLGWND_DBLCLICK_CHKBOX_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.DLGWND_DESIDE_BUTTON_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.DLGWND_WARNING_CHKBOX_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.QUICK_WARNING_STR` (`win32_messagebox_warning_strings`)
- `SAVEINFO.WARNING_STR` (`win32_messagebox_warning_strings`)
- `SAVELOAD_DIALOG.DATA_CNT_PAR_PAGE` (`win32_config_dialog_chrome`)
- `SYSCOMMENU.AUTO_MODE` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.AUTO_SKIP` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.CANCEL` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.CONFIG` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.GAME_END` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.HIDE_MWND` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.LOAD` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.LOCAL_EXTRA_MODE.NNN.ITEM.NNN.STR` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.LOCAL_EXTRA_MODE.NNN.ITEM_CNT` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.MANUAL` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.READ_SKIP` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.RETURN_SEL` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.SAVE` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.UNREAD_SKIP` (`win32_hmenu_context_menu`)
- `SYSCOMMENU.VERSION` (`win32_hmenu_context_menu`)
- `WARNINGINFO.GAMEEND_WARNING_STR` (`win32_messagebox_warning_strings`)
- `WARNINGINFO.RESTART_WARNING_STR` (`win32_messagebox_warning_strings`)
- `WARNINGINFO.RETURNMENU_WARNING_STR` (`win32_messagebox_warning_strings`)
- `WARNINGINFO.RETURNSEL_WARNING_STR` (`win32_messagebox_warning_strings`)

## 4. Complete Catalog of 203 Native `PLATFORM_BOUNDARY` Functions

Full machine-readable evidence is stored in `docs/siglus/anemoi-boundary-manifest.json`.

| # | Chunk | VA | Domain | Disposition | Role |
| ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | `0x68f530` | `debugger_diagnostics` | `browser_shimmed` | Central script-error reporter: fastcall(ECX=sink obj, EDX=code, stack arg1=severity-kind 1..13, arg2). Formats "scene(line) msg", modal MessageBox, records into sink vectors (elem 0x1c/0x18), appends `\log.txt` |
| 2 | 1 | `0x6ca010` | `win32_threading_com_cpuid` | `true_browser_boundary` | COM HRESULT context-chain formatter: walks TLS frame list, builds error wstring in ECX |
| 34 | 1 | `0x6f32c0` | `directsound_mci_wmp` | `browser_shimmed` | PCM/BGM branch start variant: same guards/`Play(0,0,1)`, stores arg→`+0x40`, two ticks, then `0x6f3820(this)` |
| 61 | 1 | `0x5db530` | `directsound_mci_wmp` | `browser_shimmed` | MCI/WMP movie open + status poll |
| 63 | 1 | `0x60f220` | `directsound_mci_wmp` | `browser_shimmed` | Stream-pool idle scan (348-byte slots), returns 1/2/0 |
| 67 | 1 | `0x6a32e0` | `other_os_plumbing` | `true_browser_boundary` | Gameexe.dat line-error formatter; always returns false |
| 69 | 1 | `0x60ee80` | `directsound_mci_wmp` | `browser_shimmed` | Rotating stream-pool acquire + wav create (348B slots) |
| 138 | 1 | `0x6b4430` | `direct3d9_gpu_driver` | `true_browser_boundary` | Build native Win32 system/debug menu (labels + command IDs 1001–3204) |
| 141 | 1 | `0x690150` | `win32_filesystem_registry_process` | `browser_shimmed` | Load `\Flag.ini` into global/title flag arrays: resizes flag vector to ≥20 entries (`cmpl $0x14,%ecx` at `6901ab`), `GetFileAttributesW` gate, line parse for `title_flag` and `bit/bit2/bit4/bit8/bit16` with mask `0x20` default (`6907d5 movl $0x20,-0x178(%ebp)`), `bit2→2` (`690ac3`), `bit→1` (`690b03`), `[idx]` via `0x5b/0x5d`+`6be110` atoi (`690b52–690b99`), `:` value separator (`690b81 cmpb $0x3a`) |
| 145 | 1 | `0x63d080` | `direct3d9_gpu_driver` | `true_browser_boundary` | Direct3D9 adapter enumeration/init: resolves `Direct3DCreate9` (`63d0e4`), fail log `Direct3D インターフェイスの構築に失敗しました。` (`63d112`), vtable calls `[EAX+8]` (`63d1e9`), `[ECX+0x10]` (`63d238`), `[ECX+0x14]` (`63d2ba`), `EnumDisplaySettingsExW`/`MultiByteToWideChar` imports, adapter log `- アダプタ%d=%s version=%s (%s)` (`63d80c`) |
| 147 | 1 | `0x63e090` | `direct3d9_gpu_driver` | `browser_shimmed` | Direct3D device/state/view/effect creation + caps logging: `Direct3D のデバイスを作成しました。` (`63e19a`), `- ビデオメモリ=`/`MByte` (`63e240/63e257`), state/view init success (`63eb66/63ecfc`), effect (`63ed5f`), `MS ゴシック`+`D3DXCreateFont` (`63edc5/63ee03`), caps probes `[EAX+4]` (`63ece9/63ecf9`), `[EAX+8]` (`63eec5`); wipe buffers via `0x63f650` |
| 148 | 1 | `0x63b3a0` | `win32_filesystem_registry_process` | `true_browser_boundary` | Installation/setup resolution: `GetFileAttributesW` directory checks (`63b4d6 call *0xa17360`, `63b4dc cmpl $-1,%eax`, `63b4e1 testb $0x10,%al`), registry `SoftWare\` + `RegOpenKeyExW` (`63b52f`, `63b5db call *0xa17000`), values `exe_dir`/`dat_dir`/`dat_setup`/`savedata`, drive-letter disc scan (`:\\ にディスクが見つかりました。` `63b9ef`), `\__DEBUG_LOG` marker (`63be67`) |
| 153 | 1 | `0x65f410` | `direct3d9_gpu_driver` | `browser_shimmed` | Load `\system.ini` system settings: `GetFileAttributesW` gate (`65f486 call *0xa17360`, `65f48c cmpl $-1,%eax`/`je`, `65f495 testb $0x10,%al`/`jne`), zero three fields (`65f49d–65f4b1`), line read `0x6c8580`, keys `#D3D.ADAPTER_NO` (`65f817`), `#D3D.HARDWARE_VERTEX` (`65f865`), `#D3D.PRESENT_INTERVAL` (`65f8b8`), `#D3D.USE_MIPMAP` (`65f925`), `#D3D.WIPE_BUFFER_COUNT` (`65f978`), `#DS.PLAY_SILENT_SOUND` (`65f9e9`), `#MOVIE_TYPE` (`65fa39`), success log (`65fb24`) |
| 156 | 1 | `0x68e2e0` | `debugger_diagnostics` | `true_browser_boundary` | Debug-window info text builder: vtable call on `[0xae1aa0]` debug object (`68e345 call *0x8(%eax)`), per-root sections `A/B/C/D/E/F/X/S/G/Z/M/L/K` (`68e366`…), `db_wnd_info_flag_%s`+`フラグ%s` (`68e635/68e6a8`), `db_wnd_info_flag_ini_%02d` (`68e738`), `back/front/next_object` + `excall_*` (`68e838–68e942`), `db_wnd_info_object_%s`+`オブジェクト情報（` (`68eaa8/68eb2c`); loops bounded by `cmpl $0x2d0,%eax` (`68e81e`, 720) and `cmpl $0x90,%esi` (`68ed01`, 144) |
| 159 | 1 | `0x6619b0` | `win32_filesystem_registry_process` | `browser_shimmed` | Load save slot by index (`__fastcall` ECX=slot, plain `ret` at `662312`): signed bounds — `6619fd testl %edx,%edx`/`js 0x6622f3`, total from globals (`661a05–661a16`: `[0xae1abc+0x14834]+[+0x14830]+[+0x1482c]`), `661a1c cmpl %edx,%ecx`/`jle 0x6622f3`; clears save struct strings/vectors at `[0xae1aac]+0x20…0x80` (`661a39–661aa7`); path+read+parse callees `0x65dd70/0x6c7b90/0x5e6010/0x65e4e0/0x5c2270`; success log `セーブデータを読み込みました。` (`66228d` via `6622b5 call 0x68f530`), `6622c8 movb $1,-0x1291(%ebp)`, return byte `6622eb movb ...,%al`; bounds-fail return `6622f3 xorb %al,%al`. Shared-ptr pairs `662228/662239/662255/662266` |
| 161 | 1 | `0x68c4c0` | `win32_threading_com_cpuid` | `browser_shimmed` | Build all mouse-cursor HICONs from the cursor table (stride 28 at global+0xd5c8, count at +0xf1c8), 32×32 GDI bitmaps + `CreateIconIndirect` per patno |
| 176 | 1 | `0x63c780` | `win32_filesystem_registry_process` | `true_browser_boundary` | Read DirectX version from registry `HKLM\Software\Microsoft\DirectX` `Version`, map to label via length/equality table + probes, log formatted result |
| 178 | 1 | `0x627170` | `direct3d9_gpu_driver` | `browser_shimmed` | Create capture texture + depth-stencil (D3D) sized arg1×arg2, log `%d x %d` failures, return success byte |
| 179 | 1 | `0x61a440` | `debugger_diagnostics` | `true_browser_boundary` | Load SiglusDebugger3.dll, resolve 15 exports via GetProcAddress, version-gate via get_major/minor_version |
| 185 | 1 | `0x62e020` | `win32_window_dialog_gdi` | `true_browser_boundary` | Hidden dummy-window wrapper around callee `0x62db10` with a MessageBox retry loop |
| 194 | 1 | `0x632710` | `other_os_plumbing` | `browser_shimmed` | Main timer tick on the giant player object: `timeGetTime` delta scaled into three fixed-point (÷16) clocks, with keyboard speed modifiers and auto-skip ×32 |
| 210 | 2 | `0x61ab30` | `win32_window_dialog_gdi` | `browser_shimmed` | MessageBoxW Yes/No question dialog (style 0x34) |
| 214 | 2 | `0x65df00` | `win32_filesystem_registry_process` | `browser_shimmed` | Verified file write (clear readonly, write, reread+memcmp, delete-on-mismatch, retry) |
| 215 | 2 | `0x6ada00` | `direct3d9_gpu_driver` | `browser_shimmed` | D3D texture factory + global pool registration (indirect=5) |
| 224 | 2 | `0x5d04d0` | `win32_window_dialog_gdi` | `browser_shimmed` | Record draw object at (x,y) into global draw list, then render |
| 229 | 2 | `0x659640` | `direct3d9_gpu_driver` | `browser_shimmed` | Create mask texture from pattern descriptor |
| 234 | 2 | `0x6f2760` | `directsound_mci_wmp` | `browser_shimmed` | Stop/reset audio device with semaphore wait (indirect=2) |
| 243 | 2 | `0x6d54b0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Icon-holder destructor (fan-in 73) |
| 250 | 2 | `0x66e150` | `win32_filesystem_registry_process` | `true_browser_boundary` | Find CD-ROM drive letter A–Z |
| 275 | 2 | `0x669860` | `win32_threading_com_cpuid` | `true_browser_boundary` | Menu-context setup (idx≤999 resolve, always return 1) |
| 276 | 2 | `0x6f31f0` | `directsound_mci_wmp` | `browser_shimmed` | Audio play-start: DSound Play via vtable +0x30/+0x48 (indirect=2) |
| 279 | 2 | `0x66b680` | `win32_threading_com_cpuid` | `browser_shimmed` | Popup-menu dispatch (custom vs CreatePopupMenu) |
| 294 | 2 | `0x60d780` | `win32_threading_com_cpuid` | `browser_shimmed` | Voice "actively playing" predicate (semaphore-guarded bytes) |
| 312 | 2 | `0x6f36d0` | `win32_threading_com_cpuid` | `true_browser_boundary` | Semaphore wake (wait infinite, release 1, store flag) |
| 315 | 2 | `0x663200` | `win32_filesystem_registry_process` | `browser_shimmed` | Serialize giant system struct tail to byte buffer for `\config.sav` |
| 316 | 2 | `0x6b9000` | `win32_filesystem_registry_process` | `true_browser_boundary` | Split-file verifier: probe `<base>.000…015`, interleave+XOR, MD5/8-byte compare (indirect=3) |
| 317 | 2 | `0x6c6600` | `win32_filesystem_registry_process` | `true_browser_boundary` | GetSaveFileNameW wrapper (capture save) |
| 318 | 2 | `0x6c5d40` | `win32_filesystem_registry_process` | `true_browser_boundary` | GetOpenFileNameW wrapper (capture open) |
| 320 | 2 | `0x6d8060` | `win32_window_dialog_gdi` | `true_browser_boundary` | Persist ListView column widths/orders as `header_<name>_width/_order` |
| 321 | 2 | `0x592a30` | `win32_window_dialog_gdi` | `true_browser_boundary` | WM_INITDIALOG handler for error-check config dialog |
| 323 | 2 | `0x61bc80` | `win32_filesystem_registry_process` | `true_browser_boundary` | Resolve GAN path: candidate search + `\gan\<arg>.gan`, first non-dir hit |
| 325 | 2 | `0x706f50` | `direct3d9_gpu_driver` | `true_browser_boundary` | Global surface-registry sync, index clamped [0,count-1] (indirect=8) |
| 326 | 2 | `0x6fed90` | `win32_window_dialog_gdi` | `browser_shimmed` | Allocate/convert image buffers, format dispatch (indirect=8) |
| 327 | 2 | `0x70c9c0` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D capability gate (PS≥2.0, maxTex≥2048) + surface creation (indirect=4) |
| 329 | 2 | `0x6c8be0` | `other_os_plumbing` | `true_browser_boundary` | errno → localized strerror table (81 entries) |
| 330 | 2 | `0x6eb4f0` | `directsound_mci_wmp` | `browser_shimmed` | Audio sample-format/polarity conversion by mode (indirect=1) |
| 338 | 2 | `0x5ebca0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Preset-table object placement (grid divide, kind 0–3) |
| 340 | 2 | `0x6c8fe0` | `other_os_plumbing` | `true_browser_boundary` | FormatMessageW wrapper (strip trailing CRLF only) |
| 344 | 2 | `0x6ff230` | `direct3d9_gpu_driver` | `browser_shimmed` | Texture alloc/resize + chained copies (indirect=4) |
| 350 | 2 | `0x66f4a0` | `direct3d9_gpu_driver` | `true_browser_boundary` | Direct3D device-lost restore poll (Sleep 100) |
| 357 | 2 | `0x610780` | `win32_threading_com_cpuid` | `true_browser_boundary` | Singleton init semaphore + zeroed config block |
| 360 | 2 | `0x6c8800` | `win32_filesystem_registry_process` | `true_browser_boundary` | Write string vector to text file (lines joined by `\n`) |
| 361 | 2 | `0x6248a0` | `win32_window_dialog_gdi` | `browser_shimmed` | Resolution-change warning dialog + apply |
| 366 | 2 | `0x67cc60` | `win32_window_dialog_gdi` | `true_browser_boundary` | App teardown: hide/destroy windows, delete GDI |
| 368 | 2 | `0x693700` | `win32_filesystem_registry_process` | `true_browser_boundary` | Load first `*.ico` as window icon (32px + 16px) |
| 378 | 2 | `0x62f890` | `win32_window_dialog_gdi` | `true_browser_boundary` | Cursor-warp animation (SetCursorPos) + input hold-repeat |
| 379 | 2 | `0x6d41b0` | `win32_window_dialog_gdi` | `true_browser_boundary` | WM_GETTEXT fetch wrapper into wstring |
| 382 | 2 | `0x68d5b0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Open-file dialog wrapper ("open" title) |
| 383 | 2 | `0x6d5860` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-proc cursor/drag dispatcher (fan-in 17) |
| 386 | 2 | `0x632ab0` | `other_os_plumbing` | `browser_shimmed` | Main-loop input poll (fullscreen toggles, key polls) |
| 393 | 2 | `0x623770` | `win32_window_dialog_gdi` | `true_browser_boundary` | Main-window client-size setter on global HWND |
| 396 | 2 | `0x6cc670` | `win32_window_dialog_gdi` | `true_browser_boundary` | Dialog filename resolver (caller 0x6cc890) |
| 397 | 2 | `0x6099a0` | `other_os_plumbing` | `true_browser_boundary` | 14-slot accumulator (stride 0x2c, unrolled) |
| 406 | 3 | `0x656060` | `direct3d9_gpu_driver` | `browser_shimmed` | Texture-pool load wrapper (w/h clamp 4..128, evenize, level clamp) |
| 409 | 3 | `0x654850` | `other_os_plumbing` | `true_browser_boundary` | Mode-branched texture fill (row/column) into locked rect |
| 416 | 3 | `0x7035b0` | `direct3d9_gpu_driver` | `true_browser_boundary` | CPU-vendor + D3D-caps feature probe |
| 418 | 3 | `0x656440` | `other_os_plumbing` | `true_browser_boundary` | Texture-pool load wrapper, variant loader |
| 443 | 3 | `0x624b70` | `win32_window_dialog_gdi` | `true_browser_boundary` | Screen-fit window-scale selector (50/75/100/150/200) |
| 452 | 3 | `0x66e790` | `win32_threading_com_cpuid` | `true_browser_boundary` | COM IDispatch variant→wstring (OLEAUT32) |
| 454 | 3 | `0x68d410` | `win32_window_dialog_gdi` | `true_browser_boundary` | Focused-Button finder + raise |
| 456 | 3 | `0x6f2f90` | `directsound_mci_wmp` | `browser_shimmed` | Audio stream buffer fill |
| 468 | 3 | `0x6d38b0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Persist `window_rect` from GetWindowPlacement |
| 477 | 3 | `0x6c86a0` | `win32_filesystem_registry_process` | `true_browser_boundary` | Write converted string to file (FILE* open/write/close) |
| 478 | 3 | `0x611200` | `directsound_mci_wmp` | `browser_shimmed` | BGM play by table index ("bgm" kind dispatch) |
| 481 | 3 | `0x68ed90` | `win32_window_dialog_gdi` | `true_browser_boundary` | Cursor-in-enabled-window hit test over two global window lists |
| 484 | 3 | `0x6f8050` | `other_os_plumbing` | `true_browser_boundary` | Lazy 256³ color-conversion LUT build at 0xba2700 |
| 485 | 3 | `0x6d1830` | `win32_window_dialog_gdi` | `true_browser_boundary` | HWND attach + wndproc subclass install (0x6d1430) |
| 490 | 3 | `0x6cc890` | `win32_window_dialog_gdi` | `true_browser_boundary` | Common file-dialog execute inner (open/save wrappers) |
| 499 | 3 | `0x65ce20` | `win32_filesystem_registry_process` | `browser_shimmed` | Save-slot record write ("rb+", 0x122c record); open failure marks entry |
| 501 | 3 | `0x6c8aa0` | `other_os_plumbing` | `true_browser_boundary` | File-write leaf: open "wb", write byte-vector, close |
| 506 | 3 | `0x624360` | `win32_window_dialog_gdi` | `true_browser_boundary` | Display-mode cache validation + mode apply dispatch |
| 516 | 3 | `0x6d9e80` | `win32_window_dialog_gdi` | `true_browser_boundary` | InsertMenuItemW wrapper on menu [this] |
| 517 | 3 | `0x6da0e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Surface alloc: CreateDIBSection (GDI) or byte-vector fallback |
| 526 | 3 | `0x5db720` | `directsound_mci_wmp` | `browser_shimmed` | MCI movie mode string → code (1 not-ready/paused, 2 playing, 3 stopped) |
| 529 | 3 | `0x6d9d70` | `win32_window_dialog_gdi` | `true_browser_boundary` | HMENU insert item (GetMenuItemCount + InsertMenuItemW) |
| 533 | 3 | `0x5cad50` | `win32_window_dialog_gdi` | `browser_shimmed` | Edit-control place + GDI font refresh (scaled rect, MS Gothic HFONT, WM_SETFONT) |
| 537 | 3 | `0x6d4650` | `win32_window_dialog_gdi` | `true_browser_boundary` | Checkbox state forward: BM_GETCHECK → "check" setter 6d30a0 |
| 549 | 3 | `0x6c40f0` | `win32_filesystem_registry_process` | `true_browser_boundary` | CopyFileW wrapper + GetLastError log |
| 560 | 3 | `0x6557d0` | `win32_window_dialog_gdi` | `browser_shimmed` | Wipe mask build + texture create (tile clamp [2,128]) |
| 561 | 3 | `0x655ae0` | `other_os_plumbing` | `true_browser_boundary` | Mask-pattern load (arg3 clamped [2,128]) + mask-texture create |
| 572 | 3 | `0x624f00` | `win32_window_dialog_gdi` | `true_browser_boundary` | Percent-scaled AdjustWindowRect + size-table check |
| 582 | 3 | `0x60c8e0` | `directsound_mci_wmp` | `browser_shimmed` | Voice-object reset: subobject dtors, stop/seek via stream vtables |
| 583 | 3 | `0x653c00` | `direct3d9_gpu_driver` | `browser_shimmed` | Mask-texture create wrapper: loader 0x6539d0 → 0x659640 |
| 584 | 3 | `0x655490` | `other_os_plumbing` | `true_browser_boundary` | Mask-texture create wrapper: loader 0x6550d0 → 0x659640 |
| 594 | 3 | `0x6d2580` | `win32_window_dialog_gdi` | `true_browser_boundary` | Win32 client-size setter: GetMenu/GetWindowLongW→AdjustWindowRectEx→SetWindowPos |
| 601 | 4 | `0x6f3460` | `directsound_mci_wmp` | `browser_shimmed` | Semaphore-guarded stream position/seek scale wrapper |
| 609 | 4 | `0x6c3250` | `other_os_plumbing` | `true_browser_boundary` | `GetFullPathNameW` wrapper into wstring (1024-wchar buf) |
| 641 | 4 | `0x7085b0` | `direct3d9_gpu_driver` | `browser_shimmed` | D3D texture LockRect fill with arg dword, UnlockRect |
| 652 | 4 | `0x61abc0` | `win32_window_dialog_gdi` | `browser_shimmed` | Info MessageBoxW wrapper, type 0x40 (text+fullwidth-spaces suffix) |
| 657 | 4 | `0x6241e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-mode apply-if-changed (mode 0→`6233c0`, mode 2→`623500`, finish `622fc0`) |
| 659 | 4 | `0x5db8b0` | `directsound_mci_wmp` | `true_browser_boundary` | `\movie.dat` existence check (GetFileAttributesW, regular-file only) |
| 666 | 4 | `0x6c7e90` | `other_os_plumbing` | `true_browser_boundary` | File-write leaf: convert wstring arg, write to handle at [this+0] |
| 687 | 4 | `0x6242e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window/display-mode validation cache + apply chain |
| 716 | 4 | `0x612a90` | `directsound_mci_wmp` | `browser_shimmed` | Semaphore-bracketed stream-position quotient |
| 724 | 4 | `0x610ac0` | `directsound_mci_wmp` | `browser_shimmed` | Audio stop leaf (per sound object) |
| 727 | 4 | `0x624270` | `win32_window_dialog_gdi` | `true_browser_boundary` | Display-mode validate/apply, explicit w/h args (mode-0 path) |
| 730 | 4 | `0x61ac50` | `win32_window_dialog_gdi` | `true_browser_boundary` | Batch EnableWindow/IsWindowEnabled over global window list |
| 741 | 4 | `0x6d3f90` | `win32_window_dialog_gdi` | `true_browser_boundary` | Icon-holder destructor leaf (fan-in 49) |
| 757 | 4 | `0x5dc980` | `win32_threading_com_cpuid` | `true_browser_boundary` | ATL ActiveX host window creation (`AtlAxWin140` + `CreateWindowExW`) |
| 760 | 4 | `0x60e180` | `win32_threading_com_cpuid` | `true_browser_boundary` | Channel wait-post leaf: `WaitForSingleObject`(INFINITE)+`ReleaseSemaphore`, returns channel flag byte |
| 839 | 5 | `0x6ac620` | `win32_window_dialog_gdi` | `true_browser_boundary` | Win32 context-menu builder |
| 841 | 5 | `0x6d8680` | `win32_window_dialog_gdi` | `true_browser_boundary` | Win32 list-header column width/order persistence (save+restore) |
| 844 | 5 | `0x7096c0` | `direct3d9_gpu_driver` | `browser_shimmed` | D3D texture composite render (LockRect, quadrant blits, UnlockRect) |
| 849 | 5 | `0x61c100` | `win32_filesystem_registry_process` | `true_browser_boundary` | Table-entry file-existence path resolver (`base\entry\x\arg.x`) |
| 852 | 5 | `0x671eb0` | `win32_filesystem_registry_process` | `true_browser_boundary` | Registry read of Twitter/OAuth tokens into 5 globals |
| 857 | 5 | `0x6da900` | `other_os_plumbing` | `true_browser_boundary` | D3D composite-object builder from 32B element list |
| 858 | 5 | `0x672290` | `win32_filesystem_registry_process` | `true_browser_boundary` | Registry write of Twitter/OAuth tokens (MessageBox on failure) |
| 868 | 5 | `0x6ad750` | `other_os_plumbing` | `true_browser_boundary` | Global display-request queue apply dispatch (types 1-4/6/7) |
| 872 | 5 | `0x6d93e0` | `win32_threading_com_cpuid` | `true_browser_boundary` | Window-client layout measure (extents over two item vectors, MulDiv scale) |
| 878 | 5 | `0x623500` | `win32_window_dialog_gdi` | `true_browser_boundary` | Display-mode/window apply chain (ChangeDisplaySettingsExW + window style/pos/menu) |
| 880 | 5 | `0x6d15a0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-proc dispatcher (WM_DESTROY/CLOSE/SYSCOMMAND/size + jump-table rect adjust) |
| 884 | 5 | `0x709c60` | `direct3d9_gpu_driver` | `browser_shimmed` | D3D locked-texture rect blit (LockRect, per-rect copy, 7091b0, UnlockRect, GDI flush/delete) |
| 889 | 5 | `0x6c4fb0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Win32 clipboard CF_TEXT setter (convert, GlobalAlloc/Lock, SetClipboardData(1)) |
| 902 | 5 | `0x60d810` | `directsound_mci_wmp` | `browser_shimmed` | Semaphore-bracketed channel reset + volume apply (vec at +0xc8, 348B stride) |
| 906 | 5 | `0x60e5b0` | `directsound_mci_wmp` | `browser_shimmed` | Semaphore-bracketed channel reset + volume apply (vec at +0xa0, 348B stride) |
| 907 | 5 | `0x60ec90` | `directsound_mci_wmp` | `browser_shimmed` | Semaphore-bracketed channel reset + volume apply (vec at +0xa8, mode-3 skip) |
| 910 | 5 | `0x6c7830` | `win32_filesystem_registry_process` | `true_browser_boundary` | `file_seek` wrapper over CRT FILE* (fseek via `76ee38`) |
| 921 | 5 | `0x622fc0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window/display-mode finish-apply (poll, device reset, log) |
| 929 | 5 | `0x622e10` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window hide/teardown + recreate-prep (per-window style check) |
| 942 | 5 | `0x6c8080` | `win32_threading_com_cpuid` | `true_browser_boundary` | Read-whole-text-file (`"rt"`) into out wstring |
| 944 | 5 | `0x66e600` | `win32_threading_com_cpuid` | `true_browser_boundary` | Shared BSTR-holder assign from `VARIANT` (convert to `VT_BSTR`) |
| 948 | 5 | `0x6d3a30` | `win32_window_dialog_gdi` | `true_browser_boundary` | `window_rect` config → `SetWindowPos` apply |
| 985 | 5 | `0x6d2dc0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-text sync: read title via `GetWindowTextW`, set via `SetWindowTextW` only if changed |
| 990 | 5 | `0x6c7a10` | `win32_threading_com_cpuid` | `true_browser_boundary` | `file_tell` leaf: null-handle logged error → 0, else CRT ftell result |
| 991 | 5 | `0x6d5a90` | `win32_window_dialog_gdi` | `true_browser_boundary` | Child-window reposition: 3×3-aligned `SetWindowPos` + `InvalidateRect`, optional `SendMessageW(WM_MOVE)`, sibling notify loop |
| 993 | 5 | `0x66b910` | `win32_window_dialog_gdi` | `browser_shimmed` | Modal load-dialog wrapper: fast-path shortcut, else construct dialog object, hide main window, run via fnptr slot, confirm gate, apply |
| 994 | 5 | `0x6233c0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Display-mode apply: `ChangeDisplaySettingsExW` for cached mode entry, then finalize leaf |
| 1000 | 5 | `0x6d9670` | `win32_window_dialog_gdi` | `true_browser_boundary` | Child-window reposition over two ptr vectors via `SetWindowPos` (axis-select flag) |
| 1002 | 6 | `0x6d5670` | `win32_window_dialog_gdi` | `true_browser_boundary` | Dialog-control create+attach+register |
| 1003 | 6 | `0x6d32e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control "%ld" int setter forward |
| 1005 | 6 | `0x6d30a0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control byte-value setter forward |
| 1006 | 6 | `0x6d31c0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control dword-value setter forward |
| 1014 | 6 | `0x6d4750` | `win32_window_dialog_gdi` | `true_browser_boundary` | "check" query → BM_SETCHECK sync |
| 1017 | 6 | `0x687a70` | `win32_window_dialog_gdi` | `true_browser_boundary` | Modal dialog open (resource 0x92) |
| 1032 | 6 | `0x713600` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D9 `OnResetDevice` |
| 1037 | 6 | `0x6f2680` | `win32_threading_com_cpuid` | `true_browser_boundary` | Worker-thread teardown (wait/stop/release/close) |
| 1042 | 6 | `0x6cade0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Win32 message pump (Peek/Translate/Dispatch) |
| 1045 | 6 | `0x6f3390` | `directsound_mci_wmp` | `browser_shimmed` | DSound stream seek + percent/mode notify |
| 1046 | 6 | `0x713530` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D9 device test, log "OnLostDevice" |
| 1047 | 6 | `0x7137e0` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D9 device test, log "OnLostDevice" |
| 1048 | 6 | `0x7138b0` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D9 device reset, log "OnResetDevice" |
| 1055 | 6 | `0x6d9a30` | `win32_window_dialog_gdi` | `true_browser_boundary` | Cursor hit-test over rect vector |
| 1058 | 6 | `0x6d3bb0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Monitor rect query (fallback to screen metrics) |
| 1065 | 6 | `0x624dc0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-scale-index → client-size mapper |
| 1080 | 6 | `0x62f760` | `win32_window_dialog_gdi` | `true_browser_boundary` | Cursor snap-to-table-point (`ClientToScreen`+`SetCursorPos`) |
| 1085 | 6 | `0x61aa40` | `win32_window_dialog_gdi` | `browser_shimmed` | Iterate 3 global HWND vectors, call focused-button finder per element |
| 1090 | 6 | `0x62f800` | `win32_window_dialog_gdi` | `true_browser_boundary` | Warp cursor to scaled logical point (ClientToScreen+SetCursorPos) |
| 1097 | 6 | `0x6cbca0` | `win32_threading_com_cpuid` | `true_browser_boundary` | Recursive validate/insert path into dialog tree map |
| 1106 | 6 | `0x6c22c0` | `win32_threading_com_cpuid` | `true_browser_boundary` | CPUID leaf-1 fingerprint (`^0x5101355D`), username fetched |
| 1110 | 6 | `0x70ce00` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D device Reset wrapper (DEVICELOST flag) |
| 1122 | 6 | `0x624d40` | `win32_window_dialog_gdi` | `browser_shimmed` | Equal scale-pair → preset index (50/75/100/150/200) |
| 1127 | 6 | `0x6acdc0` | `win32_window_dialog_gdi` | `true_browser_boundary` | TrackPopupMenu wrapper |
| 1136 | 6 | `0x6fde40` | `direct3d9_gpu_driver` | `browser_shimmed` | Surface-descriptor flip-copy (3 quads, 0x30B) |
| 1164 | 6 | `0x7034d0` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D9 caps-bits → internal feature mask |
| 1184 | 6 | `0x6d1980` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window detach |
| 1186 | 6 | `0x703550` | `other_os_plumbing` | `true_browser_boundary` | D3D caps flag builder |
| 1245 | 7 | `0x7034a0` | `win32_threading_com_cpuid` | `true_browser_boundary` | EFLAGS.ID CPUID-availability probe leaf |
| 1249 | 7 | `0x703470` | `win32_threading_com_cpuid` | `true_browser_boundary` | CPUID leaf-0 register dump leaf |
| 1256 | 7 | `0x6a9d90` | `direct3d9_gpu_driver` | `browser_shimmed` | Missing-font prompt + font-change dialog + D3D texture create |
| 1257 | 7 | `0x6c55e0` | `win32_filesystem_registry_process` | `true_browser_boundary` | Recursive directory enumeration (FindFirstFileW walk) |
| 1258 | 7 | `0x6d1e70` | `win32_window_dialog_gdi` | `true_browser_boundary` | WM_MOVESIZE-period cursor/window snap helper |
| 1259 | 7 | `0x6c4a50` | `win32_filesystem_registry_process` | `true_browser_boundary` | Open file in external editor (name-matched command line) via CreateProcessW |
| 1260 | 7 | `0x7091b0` | `direct3d9_gpu_driver` | `true_browser_boundary` | D3D locked-texture pixel composite/blend |
| 1262 | 7 | `0x6d19e0` | `win32_threading_com_cpuid` | `true_browser_boundary` | Mouse-cursor window-edge snap resolver (caller 0x6d15a0 window-message dispatch) |
| 1265 | 7 | `0x6cc280` | `win32_window_dialog_gdi` | `true_browser_boundary` | Dialog-control quad-"%ld" string builder + bulk-insert setter (caller 0x6d32e0) |
| 1301 | 7 | `0x623210` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window finish-apply: strip menu, set style, scale-select→client-size, measure border diffs |
| 1308 | 7 | `0x708b90` | `direct3d9_gpu_driver` | `browser_shimmed` | D3D texture load-from-file apply (display-queue type 3): create, lock, per-rect copy, unlock |
| 1321 | 7 | `0x62f600` | `win32_window_dialog_gdi` | `true_browser_boundary` | Cursor hit-test over scaled rect table (ClientToScreen×2) |
| 1328 | 7 | `0x6d3770` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control rect getter (`window_rect`) |
| 1330 | 7 | `0x6d3520` | `other_os_plumbing` | `true_browser_boundary` | Named-control `"check"` bool getter |
| 1332 | 7 | `0x6d3650` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control int getter forward |
| 1337 | 7 | `0x687bc0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Modal save dialog open (template 0x92) |
| 1343 | 7 | `0x6f2eb0` | `directsound_mci_wmp` | `browser_shimmed` | DSound/OMV stream advance+decode (throttle gate, frame processing) |
| 1345 | 7 | `0x6d2aa0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window centering/reposition (Win32 rect math) |
| 1350 | 7 | `0x6d9310` | `win32_threading_com_cpuid` | `true_browser_boundary` | Combined bounds rect over two item vectors (mode byte +0x50 selects pairing) |
| 1359 | 7 | `0x6d26e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window item client-rect query (Win32 geometry) |
| 1372 | 7 | `0x6d97a0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Scaled child-window layout apply (MulDiv scale restore/clamp) |
| 1380 | 7 | `0x6d9fa0` | `win32_threading_com_cpuid` | `true_browser_boundary` | HMENU separator append (GetMenuItemCount + InsertMenuItemW) |
| 1398 | 7 | `0x6d2510` | `win32_window_dialog_gdi` | `true_browser_boundary` | Dialog-control name fetch (`GetWindowLongW` userdata → `GetPropW("this")` → +8 wstring) |
| 1404 | 8 | `0x66e5a0` | `win32_threading_com_cpuid` | `true_browser_boundary` | Shared BSTR-holder release (SysFreeString) |
| 1428 | 8 | `0x708d10` | `other_os_plumbing` | `true_browser_boundary` | D3D alpha-blend LUT builder (256×256 tables) |
| 1430 | 8 | `0x708640` | `win32_window_dialog_gdi` | `browser_shimmed` | GDI font glyph rasterization |
| 1436 | 8 | `0x6cc9e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Named-control rect resolver (`window_rect` helper) |
| 1453 | 8 | `0x6db3d0` | `win32_window_dialog_gdi` | `browser_shimmed` | GDI font-cache (re)create (`CreateFontIndirectW`) |
| 1455 | 8 | `0x6d23e0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Window-rect snap adjuster (`GetWindowRect`, modes 0–3) |
| 1465 | 8 | `0x6d29d0` | `win32_window_dialog_gdi` | `true_browser_boundary` | Monitor work-area getter (USER32) |
| 1482 | 8 | `0x6d9280` | `win32_window_dialog_gdi` | `true_browser_boundary` | Bounding union of HWND item rects |
| 1503 | 8 | `0x6bf690` | `win32_threading_com_cpuid` | `browser_shimmed` | Font/glyph stamp-grid dispatcher (1/4/9/16 stamps) |
| 1509 | 8 | `0x6bef10` | `win32_window_dialog_gdi` | `browser_shimmed` | GDI glyph-mask colour-ramp blit (66-entry table) |
| 1512 | 8 | `0x6fae80` | `other_os_plumbing` | `true_browser_boundary` | OMV output surface-descriptor assembly |
| 1514 | 8 | `0x6cbd30` | `win32_threading_com_cpuid` | `true_browser_boundary` | Comma-separated rect parser (`window_rect` chain) |
| 1545 | 8 | `0x6bf470` | `win32_window_dialog_gdi` | `true_browser_boundary` | ARGB rect alpha-blend blit (glyph stamp leaf) |
| 1551 | 8 | `0x6bf130` | `win32_threading_com_cpuid` | `true_browser_boundary` | Alpha-blend multiply-table builder (256×256) |
