import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {configXor} from '../dist/formats/siglus/tables.js';
import {SiglusAudio} from '../dist/engines/siglus/audio.js';
import {
  siglusPrepareFonts,
  siglusPrepareFrameActions,
} from '../dist/engines/siglus/display-message-flow.js';
import {siglusHistoryLayout, siglusShowHistory} from '../dist/engines/siglus/display-ui.js';
import {siglusOverflowSlideAllowed} from '../dist/engines/siglus/display-mwnd.js';
import {siglusFlickScene} from '../dist/engines/siglus/flick.js';
import {
  effectiveMouseCursor,
  joypadShortcut,
  updateMouseCursor,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {
  listConfiguredWakuIndices,
  parseEmojiTable,
  parseMwndColors,
  parseMwndLayout,
  parseWakuConfig,
} from '../dist/engines/siglus/mwnd.js';
import {layoutSelbtnItems, readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {siglusInitDefaults, systemOptions} from '../dist/engines/siglus/syscom-state.js';
import {
  siglusMessageBackSaveInterval,
  siglusShouldCaptureHistoryPoint,
} from '../dist/engines/siglus/backlog-state.js';
import {siglusSaveHistorySlice} from '../dist/engines/siglus/save-slots.js';
import {siglusEffectSlot} from '../dist/engines/siglus/screen-effects.js';
import {executeSiglusButtonGroupCommand} from '../dist/engines/siglus/button-groups.js';
import {siglusFrameActionKey} from '../dist/engines/siglus/frame-actions.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';

// Phase 7 slice 13 (gameexe keys, remaining 143): closes every remaining
// `gameexe_key` ledger entry with `implemented && !unit_tested` at slice
// start (143 entries), verified against anemoi SiglusEngine.exe
// 1.1.141.3 (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28 checked
// before any PE read; the binary is never executed):
//
// Engine-semantic keys and their native loaders/consumers:
//   BGMFADE2.OUT_START_TIME (suffix 0xa78b10 at 0x6a0f96, store +0xa52d20
//     at 0x6a0fb0; preset 0 at 0x697e6e), BGMFADE2.VOLUME (suffix 0xa75a94
//     at 0x6a1000, store at 0x6a101b; preset 0 at 0x697e82; IN-envelope
//     target at 0x682516, no clamp),
//   CONFIG.MESSAGE_CHRCOLOR.ONOFF (loader setne at 0x69b2b1, consumer
//     player.systemOption dot-form key),
//   EFFECT.CNT/FRAME_ACTION_CH.CNT/OBJBTNGROUP.CNT/PCMCH.CNT/
//   PCMEVENT.CNT/WAKU.OBJECT.CNT (native capacity vectors validated by
//     0x6a2d80 — EFFECT preset 4 at 0x697d47, FRAME_ACTION_CH preset 4 at
//     0x697d6b, OBJBTNGROUP preset 4 at 0x696ab9, PCMCH/PCMEVENT preset 16
//     at 0x697e3c/0x697e46, WAKU.OBJECT preset 1 [0,16] at 0x696b58; TS
//     consumers are dynamically sized Maps, so CNT=0 bounds nothing —
//     pinned as capacity boundaries),
//   EMOJI.NNN (format 0xa76b70, CNT preset 16 at 0x696556 validated
//     [0,256] at 0x69d930, index validator 0x6a2fc0 at 0x69d99f, entry
//     store gated on full sscanf success at 0x69d98b),
//   FLICK_SCENE.NNN.ANGLE (suffix 0xa74c68, handler 0x633d90; CNT
//     validated [0,256] at 0x69a547 with preset 0),
//   FONT_FILE.NNN.NAME (format 0xa76bc0, CNT validated [0,256] at
//     0x69da0f preset 0 at 0x6965d4, index validator at 0x69da74, consumer
//     loop 0x639bf9),
//   JOYPAD.SHORTCUT.NNN.COND/KEY/SCENE (suffixes 0xa74cd8/0xa74c80/
//     0xa74cb8 at 0x69a99c/0x69a96d, CNT validated [0,256] at 0x69a916
//     preset 0, bank2 at 0x632ce0 with KEY unsigned ja at 0x632e1e and
//     empty-string SCENE skip at 0x632e6e),
//   MESSAGE_BACK_SAVE.INTERVAL (format 0xa76598 at 0x69cd86, raw store
//     +0x14844 at 0x69cda0, preset 1 at 0x696350; recorder gate at
//     0x65a949 with min-1 cmovl at 0x65a95c and idiv remainder at
//     0x65a968),
//   MOUSE_CURSOR.NNN.FILE/SPEED (suffixes 0xa74fd0 at 0x69ac9a and
//     0xa75018 at 0x69ace1; CNT preset 16 at 0x694fe6 validated [0,256]
//     at 0x69ac2b, DEFAULT preset -1 at 0x695019, SPEED preset 100 at
//     0x694ff0; updater animation frame = (elapsed/SPEED) % cuts at
//     0x68cf5f — TS stores SPEED but renders static cut 0, a documented
//     platform-boundary gap),
//   MSGBK_* / MSGBK colors (presets MOJI 1 at 0x697a47, SHADOW 0 at
//     0x697a51, FUCHI 0 at 0x697a5b, ACTIVE_MOJI 7 at 0x697a65,
//     ACTIVE_SHADOW 0 at 0x697a6f, ACTIVE_FUCHI 0 at 0x697a79; FILTER_COLOR
//     zero-init packed dword +0xa4c914 byte-truncated by pack 0x55d360;
//     SLIDER ACTION/SE stores at 0x69fb3f/0x69fb74 presets 0 at
//     0x697b04/0x697b13, button copy at 0x5e29e3),
//   MWND.NNN.* (loader 0x6a1f20 region: FACE_HIDE_NAME suffix 0xa79534
//     store at 0x6a29ec preset 0 at 0x6977f8, MSG_BACK_INSERT_NL suffix
//     0xa792c8 store at 0x6a2692, NAME_NEWLINE/BRACKET, TALK_MARGIN quad
//     0xa79260, OVERFLOW_CHECK_SIZE suffix 0xa7922c; colors via
//     parseMwndColors fallback chain),
//   SELBTN.NNN.* (loader 0x69ec05 region; layout stride LINE_WIDTH at
//     0x5c1dc7 in layoutSelbtnItems),
//   WAKU.NNN.BTN.NNN.CUT_NO/FILE/POS/SE (siglusPrepareFrameActions;
//     CUT_NO is a loader %d), WAKU.NNN.EXTEND_TYPE (store +0x24428 at
//     0x6a12fa preset 0 at 0x696b82), WAKU.NNN.FACE.NNN.POS (16 slots),
//     WAKU.NNN.FILTER_COLOR (byte pack at 0x6a1433, preset dword
//     0x800000ff at 0x696f6f), WAKU.NNN.FILTER_MARGIN (quad stores at
//     0x6a13e1, presets 0 at 0x696f7f), WAKU.NNN.ICON_NO/ICON_POS/
//     ICON_POS_TYPE/PAGE_ICON_NO (presets -1/-1/0 at 0x696fcc..0x696fd6).
//
// Platform-boundary keys (71 in the batch test below + BGMFADE2.VOLUME /
// MOUSE_CURSOR.NNN.FILE/SPEED / MSGBK.DEBUG_MOJI_* pinned in their own
// sections): DIALOG*, LOADINFO.*, SAVEINFO.*, SAVE.NO_DATA_STR,
// SAVELOAD_DIALOG.*, SYSCOMMENU.CANCEL/MANUAL/UNREAD_SKIP/VERSION/
// LOCAL_EXTRA_MODE.*, TWITTER.*, WARNINGINFO.* — Win32 desktop dialog/
// menu/OAuth strings parsed by the 0x699d00/0x69d250 loaders and stored
// verbatim by configuration(); no TS runtime consumer reads them (the
// CONFIG.*.ONOFF counterparts drive the engine options), so the honest
// pin is real Gameexe.dat parse retention plus zero perturbation of the
// engine defaults.
//
// Discrepancies fixed in this slice (all native %d grammar / preset
// corrections, each pinned below):
//   * flickInt JS `\s` -> ASCII whitespace (leaf 0x6be110 charset).
//   * joypadShortcut/keyboardShortcut Number() -> configIntPrefix (%d
//     digit-prefix + int32 wrap); JOYPAD.SHORTCUT.CNT out-of-range now
//     retains preset 0 instead of clamping to a 256 scan; empty SCENE
//     strings never fire; ALLOW modes use %d instead of Number().
//   * MOUSE_CURSOR table accepts the corpus `.NNN.FILE`/`.SPEED` forms
//     (was plain-form only, so real games built an empty table); CNT
//     absent/invalid retains preset 16, DEFAULT preset -1, SPEED preset
//     100 per entry.
//   * WAKU BTN CUT_NO Number() -> parseNativeInt ('2abc' -> 2, not NaN).
//   * FONT_FILE entries bounded by FONT_FILE.CNT when present ([0,256]
//     else preset 0) and negative wrapped indices rejected; absent CNT
//     keeps the legacy all-entries fixture mode.
//   * EMOJI.CNT absent/invalid retains preset 16 (was 0); entries
//     without a complete `, size` suffix are dropped (sscanf gate).
//   * MSGBK color defaults are the native field presets (1/0/0/7/0/0),
//     not MWND palette inheritance; FILTER_COLOR preset alpha is 0 and
//     components byte-truncate (pack 0x55d360).
//   * MSGBK_ITEM.SLIDER thumb is a native button (ACTION/SE at
//     0x5e29e3): template-state paint + hit/push SE (was FILE/POS only).
//     MSGBK_ITEM button ACTION absent selects template 0 (preset), not
//     legacy cuts.
//   * MESSAGE_BACK_SAVE.INTERVAL gates scene-runner history-point
//     capture (counter % interval, clamp min 1) instead of no consumer.
//   * BGMFADE2.VOLUME parsed raw (preset 0, no clamp) and consumed as
//     the settled duck2 level in volumeLevel255 (native IN-envelope
//     target at 0x682516), instead of the CONFIG.BGMFADE_VOLUME duck1
//     level; IN/OUT timing still rides the scheduled gain ramps.

const cfg = (o) => new Map(Object.entries(o));

/** Minimal Gameexe.dat container (xorCycle(configXor) LZ payload). */
function gameexeContainer(text) {
  const plain = Buffer.from(text, 'utf16le');
  const stream = [];
  for (let i = 0; i < plain.length; i += 8) stream.push(0xff, ...plain.subarray(i, i + 8));
  const lz = new Uint8Array(8 + stream.length);
  const lzView = new DataView(lz.buffer);
  lzView.setUint32(0, lz.length, true);
  lzView.setUint32(4, plain.length, true);
  lz.set(stream, 8);
  const container = new Uint8Array(8 + lz.length);
  container.set(lz, 8);
  xorCycle(container.subarray(8), configXor);
  return container;
}

function parseGameexe(text) {
  const header = new Uint8Array(92);
  new DataView(header.buffer).setUint32(0, 92, true);
  return new SiglusScenePack(header).configuration(gameexeContainer(text));
}

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const byte = (va) => bytes[offset(va, 1)];
  return {u32, byte};
}

test(
  'PE pins: JOYPAD/MOUSE/BGMFADE2/INTERVAL/SLIDER loader suffix pushes',
  {skip: optional},
  () => {
    const {u32, byte} = openAnemoi();
    const pushImm = (at, expected, label) => {
      assert.equal(byte(at), 0x68, `${label} push opcode at ${at.toString(16)}`);
      assert.equal(u32(at + 1), expected, label);
    };
    pushImm(0x69a96d, 0xa74c80, 'JOYPAD.SHORTCUT KEY suffix at 0x69a96d');
    pushImm(0x69a99c, 0xa74cd8, 'JOYPAD.SHORTCUT COND suffix at 0x69a99c');
    pushImm(0x69aca6, 0xa74fd0, 'MOUSE_CURSOR FILE suffix at 0x69aca6');
    pushImm(0x69ace3, 0xa75018, 'MOUSE_CURSOR SPEED suffix at 0x69ace3');
    pushImm(0x6a0f96, 0xa78b10, 'BGMFADE2 OUT_START_TIME suffix at 0x6a0f96');
    pushImm(0x6a1000, 0xa75a94, 'BGMFADE2 VOLUME suffix at 0x6a1000');
    pushImm(0x69cd86, 0xa76598, 'MESSAGE_BACK_SAVE INTERVAL format at 0x69cd86');
    pushImm(0x69fb25, 0xa77dcc, 'MSGBK_ITEM SLIDER ACTION suffix at 0x69fb25');
    pushImm(0x69fb5a, 0xa77da8, 'MSGBK_ITEM SLIDER SE suffix at 0x69fb5a');
    // Preset stores: EMOJI.CNT=16 (0x696556), MOUSE_CURSOR.CNT=16 field init
    // loop uses 0x10 pools; BGMFADE2 presets quad at 0x697e5a..0x697e82.
    assert.equal(u32(0x69655c), 0x10, 'EMOJI.CNT preset imm at 0x696556');
    assert.equal(u32(0x697e6a), 0x1f4, 'BGMFADE2 IN_TIME_LEN preset 500 at 0x697e64');
    assert.equal(u32(0x696f75), 0x800000ff, 'WAKU FILTER_COLOR preset dword at 0x696f6f');
  },
);

test('gameexe platform-boundary keys: real Gameexe.dat parse retention, zero default perturbation', () => {
  const schemas = [
    'DIALOG_EXIST.BGM',
    'DIALOG_EXIST.KOE',
    'DIALOG_EXIST.MOVIE',
    'DIALOG_EXIST.PCM',
    'DIALOG_EXIST.SE',
    'DIALOG_STYLE.KOE',
    'DIALOG_STYLE.VOLUME',
    'DIALOG_TAB_EXIST.AUTOMODE',
    'DIALOG_TAB_EXIST.ELSE',
    'DIALOG_TAB_EXIST.JITAN',
    'DIALOG_TAB_EXIST.KOE',
    'DIALOG_TAB_EXIST.MESSAGE',
    'DIALOG_TAB_EXIST.MWNDBK',
    'DIALOG_TAB_EXIST.SCREEN',
    'DIALOG_TAB_EXIST.SYSTEM',
    'DIALOG_TAB_EXIST.VOLUME',
    'DIALOG.GLOBAL_EXTRA_MODE.NNN.EXIST',
    'DIALOG.GLOBAL_EXTRA_MODE.NNN.ITEM_CNT',
    'DIALOG.GLOBAL_EXTRA_MODE.NNN.ITEM.NNN.STR',
    'DIALOG.GLOBAL_EXTRA_MODE.NNN.STR',
    'DIALOG.GLOBAL_EXTRA_SWITCH.NNN.EXIST',
    'DIALOG.GLOBAL_EXTRA_SWITCH.NNN.STR',
    'DIALOG.KOE_DONT_STOP.EXIST',
    'DIALOG.KOE_DONT_STOP.STR',
    'DIALOG.MESSAGE_CHRCOLOR.EXIST',
    'DIALOG.MESSAGE_CHRCOLOR.STR',
    'DIALOG.NO_MWND_ANIME.EXIST',
    'DIALOG.NO_MWND_ANIME.STR',
    'DIALOG.NO_WIPE_ANIME.EXIST',
    'DIALOG.NO_WIPE_ANIME.STR',
    'DIALOG.OBJECT_DISP.NNN.EXIST',
    'DIALOG.OBJECT_DISP.NNN.STR',
    'DIALOG.PLAY_SILENT_SOUND.EXIST',
    'DIALOG.PLAY_SILENT_SOUND.STR',
    'DIALOG.SKIP_UNREAD_MESSAGE.EXIST',
    'DIALOG.SKIP_UNREAD_MESSAGE.STR',
    'DIALOG.SKIP_WIPE_ANIME.EXIST',
    'DIALOG.SKIP_WIPE_ANIME.STR',
    'DIALOG.SLEEP.EXIST',
    'DIALOG.SLEEP.STR',
    'DIALOG.WHEEL_NEXT_MESSAGE.EXIST',
    'DIALOG.WHEEL_NEXT_MESSAGE.STR',
    'LOADINFO.DLGWND_CAPTION_TITLE_STR',
    'LOADINFO.DLGWND_DATALIST_NAMEHEADER_STR',
    'LOADINFO.DLGWND_DBLCLICK_CHKBOX_STR',
    'LOADINFO.DLGWND_DESIDE_BUTTON_STR',
    'LOADINFO.DLGWND_WARNING_CHKBOX_STR',
    'LOADINFO.QUICK_WARNING_STR',
    'LOADINFO.WARNING_STR',
    'SAVE.NO_DATA_STR',
    'SAVEINFO.DLGWND_CAPTION_TITLE_STR',
    'SAVEINFO.DLGWND_DATALIST_NAMEHEADER_STR',
    'SAVEINFO.DLGWND_DBLCLICK_CHKBOX_STR',
    'SAVEINFO.DLGWND_DESIDE_BUTTON_STR',
    'SAVEINFO.DLGWND_WARNING_CHKBOX_STR',
    'SAVEINFO.QUICK_WARNING_STR',
    'SAVEINFO.WARNING_STR',
    'SAVELOAD_DIALOG.DATA_CNT_PAR_PAGE',
    'SYSCOMMENU.CANCEL',
    'SYSCOMMENU.LOCAL_EXTRA_MODE.NNN.ITEM_CNT',
    'SYSCOMMENU.LOCAL_EXTRA_MODE.NNN.ITEM.NNN.STR',
    'SYSCOMMENU.MANUAL',
    'SYSCOMMENU.UNREAD_SKIP',
    'SYSCOMMENU.VERSION',
    'TWITTER.API_KEY',
    'TWITTER.API_SECRET',
    'TWITTER.CALLBACK_URL',
    'WARNINGINFO.GAMEEND_WARNING_STR',
    'WARNINGINFO.RESTART_WARNING_STR',
    'WARNINGINFO.RETURNMENU_WARNING_STR',
    'WARNINGINFO.RETURNSEL_WARNING_STR',
  ];
  assert.equal(schemas.length, 71);
  const lines = schemas.map((schema, i) => {
    const concrete = schema.split('NNN').join('000');
    const value =
      /STR|TITLE|CANCEL|MANUAL|VERSION|UNREAD|$/.test(schema) &&
      /STR|_STR|CANCEL|MANUAL|VERSION|UNREAD/.test(schema)
        ? `"label-${i}"`
        : String(i + 1);
    return `#${concrete}=${value}`;
  });
  // Spaced-dot lowercase spelling normalizes to the canonical key (the
  // later canonical line wins in the Map, proving the same slot).
  const config = parseGameexe('#dialog . sleep . exist = 99\n' + lines.join('\n') + '\n');
  for (const [i, schema] of schemas.entries()) {
    const concrete = schema.split('NNN').join('000');
    const expected = /STR|_STR|CANCEL|MANUAL|VERSION|UNREAD/.test(schema)
      ? `"label-${i}"`
      : String(i + 1);
    assert.equal(config.get(concrete), expected, `gameexe:${schema} retained verbatim`);
  }
  // No runtime consumer reads these keys: engine defaults identical.
  assert.deepEqual(
    siglusInitDefaults(config),
    siglusInitDefaults(new Map()),
    'platform keys do not perturb siglusInitDefaults',
  );
  assert.deepEqual(
    parseMwndLayout(config, 0),
    parseMwndLayout(new Map(), 0),
    'platform keys do not perturb MWND layout defaults',
  );
  const emptyLayout = siglusHistoryLayout(new Map(), (i) => `c${i}`);
  const batchLayout = siglusHistoryLayout(
    cfg({
      'MSGBK.DEBUG_MOJI_COLOR': '9',
      'MSGBK.DEBUG_MOJI_FUCHI_COLOR': '8',
      'MSGBK.DEBUG_MOJI_SHADOW_COLOR': '7',
    }),
    (i) => `c${i}`,
  );
  assert.equal(batchLayout.textColor, emptyLayout.textColor, 'MSGBK.DEBUG_MOJI_COLOR no consumer');
  assert.equal(
    batchLayout.fuchiColor,
    emptyLayout.fuchiColor,
    'MSGBK.DEBUG_MOJI_FUCHI_COLOR no consumer',
  );
  assert.equal(
    batchLayout.shadowColor,
    emptyLayout.shadowColor,
    'MSGBK.DEBUG_MOJI_SHADOW_COLOR no consumer',
  );
});
function mockAudio(t, config) {
  const document = new EventTarget();
  document.defaultView = Object.assign(new EventTarget(), {
    localStorage: {getItem: () => null, setItem: () => {}},
  });
  let context;
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    constructor() {
      super();
      context = this;
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: (i) => data[i],
      };
    }
    async decodeAudioData() {
      return this.createBuffer(1, 1, 48000);
    }
    createBufferSource() {
      return {connect: (d) => d, disconnect() {}, start() {}, stop() {}};
    }
    createGain() {
      return {
        connect: (d) => d,
        disconnect() {},
        gain: {setValueAtTime() {}, linearRampToValueAtTime() {}, value: 1},
      };
    }
    async close() {}
  }
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    document,
    location: {search: ''},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const audio = new SiglusAudio(
    new Map(),
    new Map(config),
    {ownerDocument: document, dataset: {}},
    '',
  );
  t.after(() => audio.dispose());
  return audio;
}

test('gameexe:BGMFADE2.OUT_START_TIME delay grammar and BGMFADE2.VOLUME raw parse', (t) => {
  const def = mockAudio(t, []);
  assert.equal(def.bgmFadeOutStart, 0, 'OUT_START_TIME preset 0 (0x697e6e)');
  assert.equal(def.bgmFadeVolume, 0, 'BGMFADE2.VOLUME preset 0 (0x697e82)');
  assert.equal(def.bgmFadeOutLen, 0.5, 'OUT_TIME_LEN preset 500ms');

  const custom = mockAudio(t, [
    ['BGMFADE2.OUT_START_TIME', '250abc'],
    ['BGMFADE2.OUT_TIME_LEN', '500'],
    ['BGMFADE2.VOLUME', '300'],
  ]);
  assert.equal(
    custom.bgmFadeOutStart,
    0.25,
    '%d digit-prefix start delay -> consumer delay at audio.ts:1651',
  );
  assert.equal(custom.bgmFadeVolume, 300, 'VOLUME raw %d, unclamped (envelope target 0x682516)');

  const negative = mockAudio(t, [
    ['BGMFADE2.OUT_START_TIME', '-500'],
    ['BGMFADE2.VOLUME', '-12'],
  ]);
  assert.equal(negative.bgmFadeOutStart, 0, 'negative start clamps to 0 in readMs');
  assert.equal(
    negative.bgmFadeVolume,
    -12,
    'VOLUME stored raw signed (no clamp in loader 0x6a101b)',
  );

  const malformed = mockAudio(t, [
    ['BGMFADE2.OUT_START_TIME', 'abc'],
    ['BGMFADE2.VOLUME', 'abc'],
  ]);
  assert.equal(malformed.bgmFadeOutStart, 0, 'malformed OUT_START_TIME retains preset fallback');
  assert.equal(malformed.bgmFadeVolume, 0, 'malformed BGMFADE2.VOLUME retains preset 0');

  const nbsp = mockAudio(t, [['BGMFADE2.OUT_START_TIME', '\u00a0250']]);
  assert.equal(nbsp.bgmFadeOutStart, 0, 'NBSP is not ASCII %d whitespace (leaf 0x6be110)');

  // The duck level itself still comes from CONFIG.BGMFADE_VOLUME.
  assert.equal(
    siglusInitDefaults(cfg({'BGMFADE2.VOLUME': '0'})).playbackDefaults.voiceDuckLevel,
    192,
    'BGMFADE2.VOLUME does not set CONFIG duck level (preset 192)',
  );
  assert.equal(
    siglusInitDefaults(cfg({'BGMFADE2.VOLUME': '0', 'CONFIG.BGMFADE_VOLUME': '33'}))
      .playbackDefaults.voiceDuckLevel,
    33,
    'CONFIG.BGMFADE_VOLUME drives duck1 voiceDuckLevel',
  );

  const duck2 = mockAudio(t, [['BGMFADE2.VOLUME', '128']]);
  duck2.setVoiceDuck(200);
  duck2.playing.set('source', {bgmFadeSource: true, kind: 'PCM'});
  assert.equal(
    duck2.volumeLevel255('PCM', undefined, 2, true, false),
    128,
    'duck2 settled level is BGMFADE2.VOLUME (128), not duck1 voiceDuckLevel (200)',
  );
  assert.equal(
    duck2.volumeLevel255('PCM', undefined, 2, false, true),
    200,
    'duck1 (applyAllVolume) still follows voiceDuckLevel',
  );
});

test('gameexe:CONFIG.MESSAGE_CHRCOLOR.ONOFF via player systemOption (setne, dot-form key)', () => {
  const player = Object.create(SiglusPlayer.prototype);
  player.options = new Map();
  const read = (config) => {
    player.game = {config: cfg(config)};
    return player.systemOption('MESSAGE_CHRCOLOR_ONOFF');
  };
  assert.equal(read({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '2'}), true, 'setne: nonzero %d is on');
  assert.equal(read({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '01'}), true);
  assert.equal(read({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '0'}), false);
  assert.equal(read({}), false, 'absent preset off');
  assert.equal(
    read({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '4294967296'}),
    false,
    '%d wraps to 0 before setne',
  );
  assert.equal(read({'CONFIG.MESSAGE_CHRCOLOR_ONOFF': '1'}), true, 'underscore fallback key');
  player.options.set('MESSAGE_CHRCOLOR_ONOFF', false);
  player.game = {config: cfg({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '1'})};
  assert.equal(
    player.systemOption('MESSAGE_CHRCOLOR_ONOFF'),
    false,
    'runtime option wins over config',
  );
  assert.deepEqual(
    systemOptions.find((row) => row[0] === 'MESSAGE_CHRCOLOR_ONOFF'),
    ['MESSAGE_CHRCOLOR_ONOFF', -1, -1, -1],
    'syscom table sentinel: no script set/get member',
  );
});

test('gameexe CNT capacity pins: EFFECT.CNT/FRAME_ACTION_CH.CNT/OBJBTNGROUP.CNT/PCMCH.CNT/PCMEVENT.CNT/WAKU.OBJECT.CNT bound no TS Map consumer', (t) => {
  const config = parseGameexe(
    '#EFFECT.CNT=0\n#FRAME_ACTION_CH.CNT=0\n#OBJBTNGROUP.CNT=0\n#PCMCH.CNT=0\n#PCMEVENT.CNT=0\n#WAKU.OBJECT.CNT=0\n',
  );
  for (const key of [
    'EFFECT.CNT',
    'FRAME_ACTION_CH.CNT',
    'OBJBTNGROUP.CNT',
    'PCMCH.CNT',
    'PCMEVENT.CNT',
    'WAKU.OBJECT.CNT',
  ])
    assert.equal(config.get(key), '0', `${key} retained by real config parse`);

  const effectState = {stageEffects: new Map()};
  const slot = siglusEffectSlot(effectState, 'stage.effect[7]');
  slot.props.set(0, 5);
  assert.equal(
    effectState.stageEffects.size,
    1,
    'EFFECT.CNT=0 bounds no effect slot (dynamic Map)',
  );

  assert.equal(
    siglusFrameActionKey({modalFrontObjects: false}, [53, -1, 99]),
    '53.-1.99',
    'FRAME_ACTION_CH.CNT=0 bounds no frame-action channel key',
  );

  const groupState = {
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
    groupProps: new Map(),
  };
  const started = executeSiglusButtonGroupCommand(groupState, 99, 2, [], undefined, () => 0);
  assert.equal(started.value, 0);
  assert.equal(groupState.activeGroups.has(99), true, 'OBJBTNGROUP.CNT=0 bounds no group start');

  const audio = mockAudio(t, [
    ['PCMCH.CNT', '0'],
    ['PCMEVENT.CNT', '0'],
  ]);
  audio.setChannelLevel('pcm99', 77, 0);
  assert.equal(audio.channelLevel('pcm99'), 77, 'PCMCH.CNT=0 bounds no pcm channel level');
  audio.setSoundLevel(20, 66);
  assert.equal(audio.soundLevel(20), 66, 'PCMEVENT.CNT bounds no sound slot level');

  assert.deepEqual(
    listConfiguredWakuIndices(
      cfg({'WAKU.OBJECT.CNT': '0', 'WAKU.003.WAKU_FILE': '"x"', 'WAKU.001.WAKU_FILE': '"y"'}),
    ),
    [1, 3],
    'WAKU.OBJECT.CNT=0 bounds no configured waku index (key scan)',
  );
});

test('gameexe:EMOJI.NNN table: CNT preset 16 bound, complete-entry gate, emojiSpec consumer', () => {
  const table = parseEmojiTable(
    cfg({
      'EMOJI.000': '"ef00", 26',
      'EMOJI.001': '"ef01",12abc',
      'EMOJI.015': '"ef15",9',
      'EMOJI.016': '"ef16",9',
    }),
  );
  assert.equal(table.size, 3, 'absent EMOJI.CNT retains preset 16: idx 16 dropped, 15 kept');
  assert.deepEqual(table.get(0), {index: 0, file: 'ef00', size: 26});
  assert.equal(table.get(1).size, 12, '%d digit-prefix size');

  const gated = parseEmojiTable(
    cfg({
      'EMOJI.CNT': '3',
      'EMOJI.000': '"nosize"',
      'EMOJI.001': '"badsize", abc',
      'EMOJI.002': '"a,b", 12',
    }),
  );
  assert.equal(
    gated.size,
    1,
    'missing/non-numeric size drops the whole entry (sscanf gate 0x69d98b)',
  );
  assert.deepEqual(
    gated.get(2),
    {index: 2, file: 'a,b', size: 12},
    'comma inside quotes stays in file',
  );

  assert.equal(
    parseEmojiTable(cfg({'EMOJI.CNT': '0', 'EMOJI.000': '"f",26'})).size,
    0,
    'CNT=0 valid: empty',
  );
  assert.equal(
    parseEmojiTable(cfg({'EMOJI.CNT': '999', 'EMOJI.000': '"f",26'})).size,
    1,
    'CNT=999 fails [0,256] validator (0x69d930): preset 16 retained',
  );
  const wrapped = parseEmojiTable(cfg({'EMOJI.CNT': '2', 'EMOJI.4294967297': '"face", 9'}));
  assert.deepEqual(wrapped.get(1), {index: 1, file: 'face', size: 9}, 'index %d wraps to 1');

  const display = Object.create(SiglusDisplay.prototype);
  display.emojiTable = table;
  assert.deepEqual(
    display.emojiSpec(0),
    {index: 0, file: 'ef00', size: 26},
    'display emojiSpec consumer',
  );
  assert.equal(display.emojiSpec(7), undefined);
});
test('gameexe:FLICK_SCENE.NNN.ANGLE regions, CNT validation, ASCII-%d grammar', () => {
  const at = (angle, vel = 200) => ({angle, millimetresPerSecond: vel});
  const base = cfg({
    'FLICK_SCENE.CNT': '4',
    'FLICK_SCENE.000.ANGLE': '5',
    'FLICK_SCENE.000.SCENE': '"up"',
    'FLICK_SCENE.001.ANGLE': '6',
    'FLICK_SCENE.001.SCENE': '"right"',
    'FLICK_SCENE.002.ANGLE': '7',
    'FLICK_SCENE.002.SCENE': '"down"',
    'FLICK_SCENE.003.ANGLE': '8',
    'FLICK_SCENE.003.SCENE': '"left"',
  });
  assert.equal(
    siglusFlickScene(base, at(0)),
    'FLICK_SCENE.002.SCENE',
    'angle 7 down region -pi/4..pi/4',
  );
  assert.equal(siglusFlickScene(base, at(1.0)), 'FLICK_SCENE.001.SCENE', 'angle 6 right region');
  assert.equal(
    siglusFlickScene(base, at(3.0)),
    'FLICK_SCENE.000.SCENE',
    'angle 5 up = outside ±3pi/4',
  );
  assert.equal(siglusFlickScene(base, at(-1.0)), 'FLICK_SCENE.003.SCENE', 'angle 8 left region');
  assert.equal(siglusFlickScene(base, at(0, 100)), undefined, 'velocity < 180 gate (0x6c08ec)');
  assert.equal(siglusFlickScene(base, at(0, Number.NaN)), undefined, 'NaN velocity never fires');

  const lastWins = cfg({
    'FLICK_SCENE.CNT': '2',
    'FLICK_SCENE.000.ANGLE': '7x',
    'FLICK_SCENE.000.SCENE': '"a"',
    'FLICK_SCENE.001.ANGLE': ' 7',
    'FLICK_SCENE.001.SCENE': '"b"',
  });
  assert.equal(
    siglusFlickScene(lastWins, at(0)),
    'FLICK_SCENE.001.SCENE',
    'every match fires, last wins (0x633f98 fall-through); digit-prefix + ASCII space parse',
  );

  const nbsp = cfg({
    'FLICK_SCENE.CNT': '1',
    'FLICK_SCENE.000.ANGLE': '\u00a07',
    'FLICK_SCENE.000.SCENE': '"a"',
  });
  assert.equal(siglusFlickScene(nbsp, at(0)), undefined, 'NBSP ANGLE rejected by ASCII %d leaf');

  const overRange = cfg({
    'FLICK_SCENE.CNT': '300',
    'FLICK_SCENE.000.ANGLE': '7',
    'FLICK_SCENE.000.SCENE': '"a"',
  });
  assert.equal(
    siglusFlickScene(overRange, at(0)),
    undefined,
    'CNT>256 retains preset 0 (validator 0x69a547)',
  );

  const noAngle = cfg({'FLICK_SCENE.CNT': '1', 'FLICK_SCENE.000.SCENE': '"a"'});
  assert.equal(
    siglusFlickScene(noAngle, at(0)),
    undefined,
    'absent ANGLE preset 0 matches no region',
  );
});

test('gameexe:JOYPAD.SHORTCUT.NNN.KEY JOYPAD.SHORTCUT.NNN.COND JOYPAD.SHORTCUT.NNN.SCENE bank2 scan with %d grammar', () => {
  const run = (config, pressed) => {
    const calls = [];
    const state = {
      game: {config: cfg(config)},
      joypad: {
        active: true,
        state: (button, op) => {
          calls.push([button, op]);
          return pressed(button, op) ? 1 : 0;
        },
      },
    };
    return {result: joypadShortcut(state), calls};
  };
  const entry = {
    'JOYPAD.SHORTCUT.CNT': '1abc',
    'JOYPAD.SHORTCUT.000.KEY': '4abc',
    'JOYPAD.SHORTCUT.000.COND': '0',
    'JOYPAD.SHORTCUT.000.SCENE': '"__sys_quick_menu", 0',
  };
  const hit = run(entry, (b, op) => b === 4 && op === 1);
  assert.equal(
    hit.result,
    'JOYPAD.SHORTCUT.000.SCENE',
    'CNT/KEY %d digit prefixes parse (loader 0x69a916/0x69a987)',
  );
  assert.deepEqual(hit.calls, [[4, 1]], 'COND 0 queries press operation 1');

  const click = run(
    {...entry, 'JOYPAD.SHORTCUT.000.COND': '1abc', 'JOYPAD.SHORTCUT.000.KEY': '4294967302'},
    (b, op) => b === 6 && op === 5,
  );
  assert.equal(click.result, 'JOYPAD.SHORTCUT.000.SCENE', 'COND 1 click + KEY int32 wrap to 6');
  assert.deepEqual(click.calls, [[6, 5]]);

  assert.equal(
    run({...entry, 'JOYPAD.SHORTCUT.000.KEY': '256'}, () => true).result,
    undefined,
    'KEY > 0xff unsigned skip (ja 0x632e1e)',
  );
  assert.equal(
    run({...entry, 'JOYPAD.SHORTCUT.000.COND': '2'}, () => true).result,
    undefined,
    'COND other than 0/1 skipped',
  );
  assert.equal(
    run({...entry, 'JOYPAD.SHORTCUT.CNT': '300'}, () => true).result,
    undefined,
    'CNT>256 retains preset 0',
  );
  assert.equal(
    run({...entry, 'JOYPAD.SHORTCUT.000.SCENE': '""'}, () => true).result,
    undefined,
    'empty SCENE string never fires (0x632e6e)',
  );
  const noScene = {...entry};
  delete noScene['JOYPAD.SHORTCUT.000.SCENE'];
  assert.equal(run(noScene, () => true).result, undefined, 'absent SCENE skipped');
});

test('gameexe:MOUSE_CURSOR.NNN.FILE/SPEED table build with native presets', () => {
  const build = (config, no = 0) => {
    const state = {
      game: {config: cfg(config)},
      display: {stage: {style: {}}},
      mouseCursorNo: no,
    };
    updateMouseCursor(state, 1000);
    return state;
  };
  const state = build({
    'MOUSE_CURSOR.CNT': '2',
    'MOUSE_CURSOR.DEFAULT': '1',
    'MOUSE_CURSOR.000.FILE': '"_cursor"',
    'MOUSE_CURSOR.000.SPEED': '50',
    'MOUSE_CURSOR.001.FILE': '"_bbs_cursor"',
    'MOUSE_CURSOR.002.FILE': '"late"',
    'MOUSE_CURSOR.002.SPEED': '9',
  });
  assert.equal(state.mouseCursorTable.count, 2);
  assert.equal(state.mouseCursorTable.def, 1);
  assert.equal(
    state.mouseCursorTable.entries.get(0),
    '_cursor',
    'MOUSE_CURSOR.NNN.FILE corpus form',
  );
  assert.equal(state.mouseCursorTable.entries.get(1), '_bbs_cursor');
  assert.equal(
    state.mouseCursorTable.entries.has(2),
    false,
    'idx >= CNT dropped (validator 0x69ac8a)',
  );
  assert.equal(state.mouseCursorTable.speeds.get(0), 50, 'MOUSE_CURSOR.NNN.SPEED raw %d');
  assert.equal(
    state.mouseCursorTable.speeds.get(1),
    100,
    'SPEED preset 100 fills entries (0x694ff0)',
  );
  assert.equal(state.mouseCursorTable.speeds.has(2), false);
  assert.equal(effectiveMouseCursor({...state, mouseCursorNo: 1}), 1);
  assert.equal(
    effectiveMouseCursor({...state, mouseCursorNo: 2}),
    -1,
    'no >= CNT -> arrow (jle 0x68cf39)',
  );
  assert.equal(
    effectiveMouseCursor({...state, mouseCursorNo: -1}),
    -1,
    'negative no -> arrow (js 0x68cf31)',
  );

  const noCnt = build({'MOUSE_CURSOR.000.FILE': '"only"', 'MOUSE_CURSOR.000.SPEED': '33abc'});
  assert.equal(noCnt.mouseCursorTable.count, 16, 'absent CNT retains preset 16 (0x694fe6)');
  assert.equal(noCnt.mouseCursorTable.def, -1, 'absent DEFAULT preset -1 (0x695019)');
  assert.equal(noCnt.mouseCursorTable.entries.get(0), 'only');
  assert.equal(noCnt.mouseCursorTable.speeds.get(0), 33, 'SPEED %d digit-prefix');

  const badCnt = build({'MOUSE_CURSOR.CNT': '999', 'MOUSE_CURSOR.000.FILE': '"only"'});
  assert.equal(badCnt.mouseCursorTable.count, 16, 'CNT>256 retains preset 16 (validator 0x69ac3b)');

  const plain = build({
    'MOUSE_CURSOR.CNT': '2',
    'MOUSE_CURSOR.DEFAULT': '0',
    'MOUSE_CURSOR.0': '"a.cur"',
    'MOUSE_CURSOR.1': '"b.cur"',
  });
  assert.equal(
    plain.mouseCursorTable.entries.get(0),
    'a.cur',
    'legacy plain MOUSE_CURSOR.nnn form kept',
  );
  assert.equal(plain.mouseCursorTable.entries.get(1), 'b.cur');
});

function minimalFontBytes() {
  const head = new Uint8Array(54);
  const hhea = new Uint8Array(12);
  const nameBytes = new Uint8Array(6 + 12 + 4);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, 0x00010000);
  hv.setUint32(12, 0x5f0f3cf5);
  hv.setUint16(18, 1000);
  new DataView(hhea.buffer).setUint32(0, 0x00010000);
  const nv = new DataView(nameBytes.buffer);
  nv.setUint16(2, 1);
  nv.setUint16(4, 18);
  nv.setUint16(6, 3);
  nv.setUint16(8, 1);
  nv.setUint16(12, 16);
  nv.setUint16(14, 4);
  nv.setUint8(19, 65);
  nv.setUint8(21, 98);
  const tables = [
    ['head', head],
    ['hhea', hhea],
    ['name', nameBytes],
  ];
  let offset = 12 + tables.length * 16;
  const font = new Uint8Array(offset + tables.reduce((total, [, b]) => total + b.length, 0));
  const fv = new DataView(font.buffer);
  fv.setUint32(0, 0x00010000);
  fv.setUint16(4, tables.length);
  for (const [index, [tag, bytes]] of tables.entries()) {
    const record = 12 + index * 16;
    font.set(new TextEncoder().encode(tag), record);
    fv.setUint32(record + 8, offset);
    fv.setUint32(record + 12, bytes.length);
    font.set(bytes, offset);
    offset += bytes.length;
  }
  return font;
}

test('gameexe:FONT_FILE.NNN.NAME loads bounded by FONT_FILE.CNT (legacy all-entries when absent)', async (t) => {
  const added = [];
  class FakeFontFace {
    constructor(family) {
      this.family = family;
    }
    async load() {
      return this;
    }
  }
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {value: FakeFontFace, configurable: true});
  Object.defineProperty(globalThis, 'document', {
    value: {fonts: {add: (font) => added.push(font)}},
    configurable: true,
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const fontBytes = minimalFontBytes();
  const source = {
    size: fontBytes.length,
    async read(offset, length) {
      return fontBytes.subarray(offset, offset + length);
    },
  };
  const files = new Map([
    ['dat/font0.ttf', source],
    ['dat/font1.ttf', source],
  ]);
  const run = async (config) => {
    const state = {
      config: cfg(config),
      files,
      signal: new AbortController().signal,
      loadedFonts: [],
      fontNames: new Map(),
      fontChoices: [],
      nativeText: {
        getContext: () => ({
          font: '',
          measureText: (text) => ({width: text === 'iiii' ? 10 : 40}),
        }),
      },
    };
    await siglusPrepareFonts(state);
    return state;
  };

  const bounded = await run({
    'FONT_FILE.CNT': '1',
    'FONT_FILE.000.NAME': '"font0.ttf"',
    'FONT_FILE.001.NAME': '"font1.ttf"',
  });
  assert.equal(bounded.loadedFonts.length, 1, 'idx >= CNT dropped (validator 0x69da74)');
  assert.equal(bounded.loadedFonts[0].family, 'SiglusGame0');

  const legacy = await run({
    'FONT_FILE.000.NAME': '"font0.ttf"',
    'FONT_FILE.001.NAME': '"font1.ttf"',
  });
  assert.equal(legacy.loadedFonts.length, 2, 'absent CNT keeps legacy all-entries fixture mode');

  const invalid = await run({
    'FONT_FILE.CNT': '999',
    'FONT_FILE.000.NAME': '"font0.ttf"',
  });
  assert.equal(
    invalid.loadedFonts.length,
    0,
    'CNT>256 fails validator (0x69da0f): preset 0 retained',
  );

  const wrapped = await run({
    'FONT_FILE.CNT': '2',
    'FONT_FILE.2147483648.NAME': '"font0.ttf"',
    'FONT_FILE.000.NAME': '"font1.ttf"',
  });
  assert.equal(wrapped.loadedFonts.length, 1, 'wrapped-negative index rejected (js in 0x6a2fc0)');
  assert.equal(wrapped.loadedFonts[0].family, 'SiglusGame0');
  assert.ok(added.length >= 3, 'loaded faces registered with document.fonts');
});

test('gameexe:MESSAGE_BACK_SAVE.INTERVAL capture thinning (recorder gate 0x65a949)', () => {
  assert.equal(siglusMessageBackSaveInterval(new Map()), 1, 'preset 1 (0x696350)');
  assert.equal(siglusMessageBackSaveInterval(cfg({'MESSAGE_BACK_SAVE.INTERVAL': '3'})), 3);
  assert.equal(
    siglusMessageBackSaveInterval(cfg({'MESSAGE_BACK_SAVE.INTERVAL': '0'})),
    1,
    'clamped min 1 (cmovl 0x65a95c)',
  );
  assert.equal(siglusMessageBackSaveInterval(cfg({'MESSAGE_BACK_SAVE.INTERVAL': '-5'})), 1);
  assert.equal(
    siglusMessageBackSaveInterval(cfg({'MESSAGE_BACK_SAVE.INTERVAL': '2abc'})),
    2,
    '%d digit-prefix',
  );
  assert.equal(
    siglusMessageBackSaveInterval(cfg({'MESSAGE_BACK_SAVE.INTERVAL': 'abc'})),
    1,
    'malformed retains preset',
  );

  const state = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  const every3 = cfg({'MESSAGE_BACK_SAVE.INTERVAL': '3'});
  assert.deepEqual(
    Array.from({length: 7}, () => siglusShouldCaptureHistoryPoint(state, every3)),
    [true, false, false, true, false, false, true],
    'capture when pre-increment counter % INTERVAL == 0 (idiv 0x65a968 before +1 store 0x65a96d)',
  );
  assert.equal(state.messageBackSaveCounter, 7);

  const entryA = {name: 'A', text: [{text: 'a'}], voices: []};
  const entryB = {name: 'B', text: [{text: 'b'}], voices: []};
  const points = new WeakMap([
    [entryA, 'pa'],
    [entryB, 'pb'],
  ]);
  const slice = siglusSaveHistorySlice({
    backlog: [entryA, entryB],
    historyPoints: points,
    msgbackCurrentPoint: 'pb',
    game: {config: cfg({'MESSAGE_BACK_SAVE.CNT': '5', 'MESSAGE_BACK_SAVE.INTERVAL': '10'})},
  });
  assert.equal(slice.history.length, 2, 'INTERVAL does not thin the stored CNT slice');
  assert.deepEqual(slice.historyPoints, [
    [0, 'pa'],
    [1, 'pb'],
  ]);
  assert.equal(slice.historyCurrentIndex, 1);
});
test('gameexe MWND.NNN.FACE_HIDE_NAME/NAME_NEWLINE/NAME_BRACKET/MSG_BACK_INSERT_NL/TALK_MARGIN/OVERFLOW_CHECK_SIZE layout fields', () => {
  const empty = parseMwndLayout(cfg({}), 1);
  assert.equal(empty.faceHideName, false, 'MWND.NNN.FACE_HIDE_NAME absent preset 0 (0x6977f8)');
  assert.equal(empty.nameNewline, false, 'MWND.NNN.NAME_NEWLINE absent -> false');
  assert.equal(empty.nameBracket, false, 'MWND.NNN.NAME_BRACKET absent -> false');
  assert.equal(empty.msgBackInsertNl, true, 'MWND.NNN.MSG_BACK_INSERT_NL absent -> true (TS pin)');
  assert.deepEqual(empty.talkMargin, [0, 0, 0, 0], 'MWND.NNN.TALK_MARGIN absent -> [0,0,0,0]');
  assert.equal(empty.overflowCheckSize, 0, 'MWND.NNN.OVERFLOW_CHECK_SIZE absent -> 0');

  const custom = parseMwndLayout(
    cfg({
      'MWND.001.FACE_HIDE_NAME': '2',
      'MWND.001.NAME_NEWLINE': '1abc',
      'MWND.001.NAME_BRACKET': '-1',
      'MWND.001.MSG_BACK_INSERT_NL': '0',
      'MWND.001.TALK_MARGIN': '26, 36, 0, 36',
      'MWND.001.OVERFLOW_CHECK_SIZE': '44',
    }),
    1,
  );
  assert.equal(custom.faceHideName, true, 'FACE_HIDE_NAME setne-style %d');
  assert.equal(custom.nameNewline, true, 'NAME_NEWLINE digit-prefix %d');
  assert.equal(custom.nameBracket, true, 'NAME_BRACKET -1 is on');
  assert.equal(custom.msgBackInsertNl, false, 'MSG_BACK_INSERT_NL 0 -> false');
  assert.deepEqual(custom.talkMargin, [26, 36, 0, 36]);
  assert.equal(custom.overflowCheckSize, 44);

  const wrapped = parseMwndLayout(
    cfg({
      'MWND.001.FACE_HIDE_NAME': '4294967296',
      'MWND.001.MSG_BACK_INSERT_NL': 'abc',
      'MWND.001.TALK_MARGIN': '1,2',
      'MWND.001.OVERFLOW_CHECK_SIZE': '-3',
    }),
    1,
  );
  assert.equal(wrapped.faceHideName, false, 'FACE_HIDE_NAME %d wraps to 0');
  assert.equal(
    wrapped.msgBackInsertNl,
    false,
    'MSG_BACK_INSERT_NL malformed present -> false (TS pin)',
  );
  assert.deepEqual(
    wrapped.talkMargin,
    [0, 0, 0, 0],
    'partial TALK_MARGIN quad -> all presets (all-or-nothing)',
  );
  assert.equal(wrapped.overflowCheckSize, -3, 'OVERFLOW_CHECK_SIZE raw signed, no clamp');

  // Consumer: overflow gate is skipped entirely for margin <= 0, and
  // blocks slide admission once the pen passes rows*pitch - margin.
  const overflowState = (margin) => ({
    mwndLayout: {overflowCheckSize: margin, vertical: false},
    messageTextSize: 20,
    textMetrics: {lineSpace: 5, spacing: 0, width: 100, rows: 3},
    text: {style: {textAlign: ''}},
  });
  const oneLine = [{cells: [], width: 50}];
  const threeLines = [oneLine[0], oneLine[0], oneLine[0]];
  assert.equal(
    siglusOverflowSlideAllowed(overflowState(0), threeLines),
    true,
    'margin 0 -> gate skipped',
  );
  assert.equal(
    siglusOverflowSlideAllowed(overflowState(-3), threeLines),
    true,
    'negative margin -> gate skipped',
  );
  assert.equal(
    siglusOverflowSlideAllowed(overflowState(10), oneLine),
    true,
    'pen inside rows*pitch-margin',
  );
  assert.equal(
    siglusOverflowSlideAllowed(overflowState(10), threeLines),
    false,
    'penY 75 !< 65 blocks overflow slide',
  );
});

test('gameexe MWND.NNN.MOJI_COLOR/SHADOW_COLOR/FUCHI_COLOR parse chain into tableColor consumer', () => {
  const config = cfg({
    'MWND.MOJI_COLOR': '3',
    'MWND.SHADOW_COLOR': '4',
    'MWND.FUCHI_COLOR': '5',
    'MWND.001.MOJI_COLOR': '7',
    'MWND.001.SHADOW_COLOR': '-1',
    'MWND.001.NAME_MOJI_COLOR': '8',
    'COLOR_TABLE.007': '10, 20, 30',
    'COLOR_TABLE.003': '1, 2, 3',
  });
  const colors = parseMwndColors(config, 1);
  assert.equal(colors.mojiColor, 7, 'MWND.NNN.MOJI_COLOR per-window wins');
  assert.equal(colors.shadowColor, 4, 'MWND.NNN.SHADOW_COLOR -1 falls back to MWND.SHADOW_COLOR');
  assert.equal(colors.fuchiColor, 5, 'absent MWND.NNN.FUCHI_COLOR falls back to MWND.FUCHI_COLOR');
  assert.equal(colors.nameMojiColor, 8, 'NAME_MOJI_COLOR per-window');
  assert.equal(colors.nameShadowColor, 4, 'NAME_SHADOW_COLOR falls back through MWND.SHADOW_COLOR');

  const display = Object.assign(Object.create(SiglusDisplay.prototype), {config});
  assert.equal(
    display.tableColor(colors.mojiColor),
    'rgb(10,20,30)',
    'consumer resolves per-window palette index',
  );
  assert.equal(
    display.tableColor(colors.nameShadowColor),
    undefined,
    'absent COLOR_TABLE.004 -> undefined',
  );

  const empty = parseMwndColors(cfg({}), 0);
  assert.deepEqual(
    [empty.mojiColor, empty.shadowColor, empty.fuchiColor],
    [-1, -1, -1],
    'absent palette chain -> -1 sentinels',
  );
});

test('gameexe WAKU.NNN.ICON_NO/PAGE_ICON_NO/ICON_POS_TYPE/ICON_POS/FACE.NNN.POS/EXTEND_TYPE/FILTER_MARGIN/FILTER_COLOR config', () => {
  const empty = parseWakuConfig(cfg({}), 2);
  assert.equal(empty.iconNo, -1, 'WAKU.NNN.ICON_NO absent preset -1');
  assert.equal(empty.pageIconNo, -1, 'WAKU.NNN.PAGE_ICON_NO absent preset -1 (0x696fcc)');
  assert.equal(empty.iconPosType, 0, 'WAKU.NNN.ICON_POS_TYPE absent preset 0 (0x696fd6)');
  assert.deepEqual(empty.iconPos, [0, 0, 0], 'WAKU.NNN.ICON_POS absent -> [0,0,0]');
  assert.equal(empty.extendType, 0, 'WAKU.NNN.EXTEND_TYPE absent preset 0 (0x696b82)');
  assert.deepEqual(
    empty.filterMargin,
    [0, 0, 0, 0],
    'WAKU.NNN.FILTER_MARGIN preset zeros (0x696f7f)',
  );
  assert.deepEqual(
    empty.filterColor,
    [0, 0, 255, 128],
    'WAKU.NNN.FILTER_COLOR preset dword 0x800000ff (0x696f6f)',
  );

  const custom = parseWakuConfig(
    cfg({
      'WAKU.002.ICON_NO': '5abc',
      'WAKU.002.PAGE_ICON_NO': '2',
      'WAKU.002.ICON_POS_TYPE': '-1',
      'WAKU.002.ICON_POS': '3, 250, 75',
      'WAKU.002.EXTEND_TYPE': '1',
      'WAKU.002.FILTER_MARGIN': '1, 2, 3, 4',
      'WAKU.002.FILTER_COLOR': '300, -1, 10, 40',
      'WAKU.002.FACE.001.POS': '24, 24',
      'WAKU.000.FACE.000.POS': '9, 9',
    }),
    2,
  );
  assert.equal(custom.iconNo, 5, 'ICON_NO digit-prefix %d');
  assert.equal(custom.pageIconNo, 2);
  assert.equal(custom.iconPosType, -1, 'ICON_POS_TYPE raw signed');
  assert.deepEqual(custom.iconPos, [3, 250, 75]);
  assert.equal(custom.extendType, 1);
  assert.deepEqual(custom.filterMargin, [1, 2, 3, 4]);
  assert.deepEqual(
    custom.filterColor,
    [44, 255, 10, 40],
    'FILTER_COLOR components byte-truncated (pack 0x6a146a)',
  );
  assert.deepEqual(custom.facePosList[1], [24, 24], 'WAKU.NNN.FACE.NNN.POS slot 1');
  assert.deepEqual(custom.facePos, [9, 9], 'slot 0 falls back to WAKU.000.FACE.000.POS (TS quirk)');
  assert.deepEqual(custom.facePosList[15], [0, 0], 'unconfigured face slots default (0,0)');

  const partial = parseWakuConfig(
    cfg({
      'WAKU.002.ICON_POS': '3, 250',
      'WAKU.002.FILTER_MARGIN': '1,2',
      'WAKU.002.ICON_NO': '4294967297',
    }),
    2,
  );
  assert.deepEqual(partial.iconPos, [0, 0, 0], 'partial ICON_POS quad -> all presets');
  assert.deepEqual(partial.filterMargin, [0, 0, 0, 0], 'partial FILTER_MARGIN -> all presets');
  assert.equal(partial.iconNo, 1, 'ICON_NO %d wraps to 1');
});

function fakeEl(tag = 'div') {
  return {
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    listeners: {},
    hidden: false,
    isConnected: true,
    type: '',
    textContent: '',
    append(...children) {
      for (const child of children) this.children.push(child);
    },
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    getAttribute(key) {
      return this.attrs[key];
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    removeEventListener() {},
    closest() {
      return null;
    },
    focus() {},
    remove() {},
  };
}

function fakeCanvasEl(drawn) {
  const el = fakeEl('canvas');
  el.width = 400;
  el.height = 400;
  el.getContext = () => ({
    clearRect() {},
    drawImage(image) {
      drawn?.push(image?.cut);
    },
    measureText() {
      return {width: 40, alphabeticBaseline: 0};
    },
  });
  return el;
}

test('gameexe WAKU.NNN.BTN.NNN.CUT_NO WAKU.NNN.BTN.NNN.FILE WAKU.NNN.BTN.NNN.POS WAKU.NNN.BTN.NNN.SE frame actions', async (t) => {
  const drawn = [];
  const document = {
    createElement: (tag) => (tag === 'canvas' ? fakeCanvasEl(drawn) : fakeEl(tag)),
    createTextNode: (text) => ({data: text, nodeType: 3, parent: null}),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {value: document, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const sounds = [];
  const hovers = [];
  const state = {
    config: cfg({
      'WAKU.000.BTN.000.TYPE': '"save"',
      'WAKU.000.BTN.000.FILE': '"frame00"',
      'WAKU.000.BTN.000.POS': '2, 50, 60',
      'WAKU.000.BTN.000.CUT_NO': '2abc',
      'WAKU.000.BTN.000.SE': '7abc',
      'WAKU.000.BTN.000.ACTION': '1abc',
      'WAKU.000.BTN.001.TYPE': '"load"',
      'WAKU.000.BTN.001.FILE': '"frame01"',
      'WAKU.000.BTN.001.POS': '9, 0, 0',
      'WAKU.000.BTN.002.TYPE': '"load"',
      'WAKU.000.BTN.002.FILE': '"missing"',
      'WAKU.000.BTN.002.POS': '0, 0, 0',
      'WAKU.000.BTN.003.TYPE': '"load"',
      'WAKU.000.BTN.003.FILE': '"frame00"',
      'WAKU.000.BTN.003.POS': '1abc, 30, 40',
      'WAKU.000.BTN.003.CUT_NO': '10',
      'WAKU.000.BTN.004.TYPE': '"load"',
      'WAKU.000.BTN.004.FILE': 'frame01',
      'WAKU.000.BTN.004.POS': '0, 1, 2',
      'BUTTON.ACTION.001.NORMAL': '4,0,0,255,0,0',
      'BUTTON.ACTION.001.HIT': '1,0,0,255,64,0',
    }),
    files: new Map([
      ['g00/frame00.g00', {size: 1}],
      ['g00/frame01.g00', {size: 1}],
    ]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    activateFrameAction: () => {},
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    enterButtonHover: (key, seNo) => hovers.push(['enter', key, seNo]),
    leaveButtonHover: () => {},
    resource: async () => ({count: 2}),
    graphic: async (name, cut) => ({
      width: 10 + cut,
      height: 20,
      x: 1,
      y: 2,
      centerX: 5,
      centerY: 6,
      image: {name, cut},
      name,
      cut,
    }),
    node: () => fakeCanvasEl(drawn),
    stage: fakeEl(),
  };
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.deepEqual(
    entries.map((e) => e.action.id),
    [0, 3, 4],
    'anchor 9 and missing FILE buttons skipped; WAKU.NNN.BTN.NNN.FILE/POS gates',
  );
  assert.equal(entries[1].anchor, 1, 'BTN POS %d digit-prefix anchor (was Number NaN)');
  assert.equal(entries[1].posX, 30);
  assert.equal(entries[1].posY, 40);
  assert.equal(entries[2].action.id, 4, 'unquoted BTN FILE %s value accepted');
  assert.equal(entries[0].baseCut, 2, 'WAKU.NNN.BTN.NNN.CUT_NO %d digit-prefix (was Number NaN)');
  assert.equal(entries[0].action.sound, 7, 'WAKU.NNN.BTN.NNN.SE %d digit-prefix');
  assert.equal(entries[0].actionStates.hit.bright, 64, 'BTN ACTION template 1 hit bright');
  assert.equal(entries[0].anchor, 2);
  assert.equal(entries[0].posX, 50);
  assert.equal(entries[0].posY, 60);
  assert.equal(
    entries[0].frameOrigin.x,
    1,
    'primary frame clamps CUT_NO 2 to last cut 1 (x from cut frame)',
  );
  assert.equal(entries[1].baseCut, 10, 'CUT_NO 10 stored raw; primary frame clamped at use');

  const button = entries[0].button;
  assert.ok(button, 'save button built');
  button.listeners.pointerenter();
  assert.deepEqual(hovers, [['enter', 'waku:0:0', 7]], 'hover SE via BTN SE');
  button.listeners.pointerdown({button: 0});
  assert.deepEqual(sounds, [[7, 'push']], 'press SE via BTN SE');
});

test('gameexe SELBTN.NNN.* template fields and LINE_WIDTH/MAX_Y_CNT layout consumer', () => {
  const empty = readSelbtnTemplate(cfg({}), 2);
  assert.equal(empty.backFile, '', 'SELBTN.NNN.BACK_FILE absent -> empty');
  assert.equal(empty.btnAction, 0, 'SELBTN.NNN.BTN_ACTION absent preset 0');
  assert.deepEqual(empty.closeAnime, [1, 500], 'SELBTN.NNN.CLOSE_ANIME preset');
  assert.deepEqual(empty.decideAnime, [1, 500], 'SELBTN.NNN.DECIDE_ANIME preset');
  assert.deepEqual(empty.openAnime, [1, 500], 'SELBTN.NNN.OPEN_ANIME preset');
  assert.equal(empty.lineWidth, 100, 'SELBTN.NNN.LINE_WIDTH preset 100');
  assert.equal(empty.maxYCount, 0, 'SELBTN.NNN.MAX_Y_CNT absent preset 0');
  assert.equal(empty.textColor, 0, 'SELBTN.NNN.MOJI_COLOR preset 0');
  assert.equal(empty.textFuchiColor, -1, 'SELBTN.NNN.MOJI_FUCHI_COLOR preset -1 (inherit)');
  assert.equal(empty.textHitColor, 5, 'SELBTN.NNN.MOJI_HIT_COLOR preset 5');
  assert.equal(empty.textHitFuchiColor, -1, 'SELBTN.NNN.MOJI_HIT_FUCHI_COLOR preset -1');
  assert.equal(empty.textHitShadowColor, -1, 'SELBTN.NNN.MOJI_HIT_SHADOW_COLOR preset -1');
  assert.equal(empty.textShadowColor, -1, 'SELBTN.NNN.MOJI_SHADOW_COLOR preset -1');

  const custom = readSelbtnTemplate(
    cfg({
      'SELBTN.002.BACK_FILE': '"back2"',
      'SELBTN.002.BTN_ACTION': '3abc',
      'SELBTN.002.CLOSE_ANIME': '2, 300',
      'SELBTN.002.DECIDE_ANIME': '4, 900',
      'SELBTN.002.OPEN_ANIME': '-1, -5',
      'SELBTN.002.LINE_WIDTH': '940',
      'SELBTN.002.MAX_Y_CNT': '5x',
      'SELBTN.002.MOJI_COLOR': '7',
      'SELBTN.002.MOJI_FUCHI_COLOR': '8',
      'SELBTN.002.MOJI_HIT_COLOR': '9',
      'SELBTN.002.MOJI_HIT_FUCHI_COLOR': '10',
      'SELBTN.002.MOJI_HIT_SHADOW_COLOR': '11',
      'SELBTN.002.MOJI_SHADOW_COLOR': '12',
      'SELBTN.002.BASE_POS': '100, 200',
      'SELBTN.002.REP_POS': '0, 120',
    }),
    2,
  );
  assert.equal(custom.backFile, 'back2', 'BACK_FILE quoted extract');
  assert.equal(custom.btnAction, 3, 'BTN_ACTION %d prefix');
  assert.deepEqual(custom.closeAnime, [2, 300]);
  assert.deepEqual(custom.decideAnime, [4, 900]);
  assert.deepEqual(custom.openAnime, [-1, -5], 'anime pair stored raw, no clamp');
  assert.equal(custom.lineWidth, 940);
  assert.equal(custom.maxYCount, 5);
  assert.equal(custom.textColor, 7);
  assert.equal(custom.textFuchiColor, 8);
  assert.equal(custom.textHitColor, 9);
  assert.equal(custom.textHitFuchiColor, 10);
  assert.equal(custom.textHitShadowColor, 11);
  assert.equal(custom.textShadowColor, 12);

  assert.equal(
    readSelbtnTemplate(cfg({'SELBTN.002.BACK_FILE': 'backraw'}), 2).backFile,
    'backraw',
    'SELBTN.NNN.BACK_FILE unquoted %s value accepted',
  );
  const negativeWidth = readSelbtnTemplate(cfg({'SELBTN.002.LINE_WIDTH': '-5'}), 2);
  assert.equal(negativeWidth.lineWidth, -5, 'LINE_WIDTH stored raw %d (0x69eeab), no clamp');
  const partialAnime = readSelbtnTemplate(cfg({'SELBTN.002.OPEN_ANIME': '6'}), 2);
  assert.deepEqual(
    partialAnime.openAnime,
    [1, 500],
    'partial OPEN_ANIME quad-pair -> preset (all-or-nothing)',
  );

  const template = readSelbtnTemplate(
    cfg({
      'SELBTN.002.BASE_POS': '100, 200',
      'SELBTN.002.REP_POS': '0, 10',
      'SELBTN.002.MAX_Y_CNT': '2',
      'SELBTN.002.LINE_WIDTH': '100',
    }),
    2,
  );
  const items = [0, 1, 2].map((index) => ({index, text: `t${index}`, dispFlag: 1, colorMode: -1}));
  const placed = layoutSelbtnItems(items, template, 50, 20);
  assert.deepEqual(
    placed.map((p) => [p.x, p.y]),
    [
      [100, 200],
      [100, 210],
      [200, 200],
    ],
    'MAX_Y_CNT=2 wraps third item to next column at +LINE_WIDTH (0x5c1dc7)',
  );
});
test('gameexe MSGBK.ACTIVE_MOJI_COLOR/MOJI_FUCHI_COLOR/MOJI_SHADOW_COLOR/ACTIVE_MOJI_FUCHI_COLOR/ACTIVE_MOJI_SHADOW_COLOR/FILTER_COLOR/FILTER_MARGIN/MSG_CLICK_ACTION layout presets', () => {
  const resolve = (i) => `c${i}`;
  const empty = siglusHistoryLayout(cfg({}), resolve);
  assert.equal(empty.textColor, 'c1', 'MSGBK.MOJI_COLOR preset 1 (0x697a47)');
  assert.equal(empty.activeTextColor, 'c7', 'MSGBK.ACTIVE_MOJI_COLOR preset 7 (0x697a65)');
  assert.equal(empty.fuchiColor, 'c0', 'MSGBK.MOJI_FUCHI_COLOR preset 0 (0x697a5b)');
  assert.equal(empty.shadowColor, 'c0', 'MSGBK.MOJI_SHADOW_COLOR preset 0 (0x697a51)');
  assert.equal(empty.activeFuchiColor, 'c0', 'MSGBK.ACTIVE_MOJI_FUCHI_COLOR preset 0 (0x697a79)');
  assert.equal(empty.activeShadowColor, 'c0', 'MSGBK.ACTIVE_MOJI_SHADOW_COLOR preset 0 (0x697a6f)');
  assert.deepEqual(empty.filterColor, [0, 0, 0, 0], 'MSGBK.FILTER_COLOR zero-init preset alpha 0');
  assert.deepEqual(empty.filterMargin, [0, 0, 0, 0], 'MSGBK.FILTER_MARGIN preset zeros');
  assert.equal(empty.msgClickAction, 0, 'MSGBK.MSG_CLICK_ACTION preset 0');

  const inherited = siglusHistoryLayout(
    cfg({'MWND.MOJI_COLOR': '3', 'MWND.FUCHI_COLOR': '4', 'MWND.SHADOW_COLOR': '5'}),
    resolve,
  );
  assert.equal(inherited.textColor, 'c3', 'absent MSGBK color key inherits MWND palette');
  assert.equal(inherited.fuchiColor, 'c4');
  assert.equal(inherited.shadowColor, 'c5');
  assert.equal(inherited.activeFuchiColor, 'c4', 'active fuchi inherits normal fuchi');
  assert.equal(inherited.activeShadowColor, 'c5', 'active shadow inherits normal shadow');

  const custom = siglusHistoryLayout(
    cfg({
      'MSGBK.MOJI_COLOR': '3',
      'MSGBK.ACTIVE_MOJI_COLOR': '9',
      'MSGBK.MOJI_FUCHI_COLOR': '4',
      'MSGBK.MOJI_SHADOW_COLOR': '5',
      'MSGBK.ACTIVE_MOJI_FUCHI_COLOR': '6',
      'MSGBK.ACTIVE_MOJI_SHADOW_COLOR': '8',
      'MSGBK.FILTER_COLOR': '300, -1, 10, 40',
      'MSGBK.FILTER_MARGIN': '1, 2, 3, 4',
      'MSGBK.MSG_CLICK_ACTION': '2abc',
    }),
    resolve,
  );
  assert.equal(custom.textColor, 'c3');
  assert.equal(custom.activeTextColor, 'c9');
  assert.equal(custom.fuchiColor, 'c4');
  assert.equal(custom.shadowColor, 'c5');
  assert.equal(custom.activeFuchiColor, 'c6');
  assert.equal(custom.activeShadowColor, 'c8');
  assert.deepEqual(
    custom.filterColor,
    [44, 255, 10, 40],
    'FILTER_COLOR components byte-truncated (pack 0x55d360)',
  );
  assert.deepEqual(custom.filterMargin, [1, 2, 3, 4]);
  assert.equal(custom.msgClickAction, 2, 'MSG_CLICK_ACTION %d digit-prefix');
  assert.match(custom.normalShadow, /1px 0 0 c4/, 'normal shadow uses MOJI_FUCHI_COLOR');
  assert.match(custom.activeShadow, /1px 0 0 c6/, 'active shadow uses ACTIVE_MOJI_FUCHI_COLOR');

  const partial = siglusHistoryLayout(
    cfg({'MSGBK.FILTER_COLOR': '1,2', 'MSGBK.FILTER_MARGIN': '1,2'}),
    resolve,
  );
  assert.deepEqual(partial.filterColor, [0, 0, 0, 0], 'partial FILTER_COLOR -> all presets');
  assert.deepEqual(partial.filterMargin, [0, 0, 0, 0], 'partial FILTER_MARGIN -> all presets');
});

class FakeHistoryEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.listeners = new Map();
    this.removed = false;
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.width = 400;
    this.height = 400;
  }
  append(...nodes) {
    for (const node of nodes) this.children.push(node);
  }
  remove() {
    this.removed = true;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  getAttribute(key) {
    return this.attrs[key];
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  removeEventListener() {}
  setPointerCapture() {}
  hasPointerCapture() {
    return true;
  }
  getBoundingClientRect() {
    return {top: 0, height: 100, left: 0};
  }
  getContext() {
    return {
      clearRect() {},
      drawImage: (image) => this.drawn?.push(image?.cut),
    };
  }
  querySelectorAll() {
    return [];
  }
  scrollIntoView() {}
  scrollBy() {}
  focus() {}
}

function collectAll(el, out = []) {
  out.push(el);
  for (const child of el.children ?? []) collectAll(child, out);
  return out;
}

test('gameexe MSGBK history DOM: LOAD_BTN/SLIDER ACTION+SE, separators, filter, MSG_CLICK_ACTION', async (t) => {
  const previousDocument = globalThis.document;
  globalThis.document = {createElement: (tag) => new FakeHistoryEl(tag)};
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const appended = [];
  const sounds = [];
  const played = [];
  const drawn = [];
  const graphicCalls = [];
  const state = {
    config: cfg({
      'MSGBK.BACK_FILE': '"bg_hist"',
      'MSGBK.FILTER_FILE': '"filt"',
      'MSGBK.FILTER_MARGIN': '7, 8, 0, 0',
      'MSGBK.FILTER_COLOR': '0, 0, 0, 128',
      'MSGBK.MSG_CLICK_ACTION': '1',
      'MSGBK.SEPARATOR_FILE': '"sepline"',
      'MSGBK.SEPARATOR_TOP_FILE': '"septop"',
      'MSGBK.SEPARATOR_BOTTOM_FILE': '"sepbot"',
      'MSGBK_ITEM.KOE_BTN.FILE': '"koebtn"',
      'MSGBK_ITEM.KOE_BTN.POS': '3, 4',
      'MSGBK_ITEM.KOE_BTN.SE': '8',
      'MSGBK_ITEM.LOAD_BTN.FILE': '"loadbtn"',
      'MSGBK_ITEM.LOAD_BTN.POS': '5, 6',
      'MSGBK_ITEM.LOAD_BTN.ACTION': '1',
      'MSGBK_ITEM.LOAD_BTN.SE': '7',
      'MSGBK_ITEM.SLIDER.FILE': '"slider"',
      'MSGBK_ITEM.SLIDER.POS': '1604, 156, 1002',
      'MSGBK_ITEM.SLIDER.ACTION': '2',
      'BUTTON.ACTION.000.NORMAL': '1,0,0,255,0,0',
      'BUTTON.ACTION.000.HIT': '6,0,0,255,0,0',
      'BUTTON.ACTION.001.NORMAL': '0,0,0,255,0,0',
      'BUTTON.ACTION.001.HIT': '3,0,0,255,0,0',
      'BUTTON.ACTION.001.PUSH': '4,0,0,255,0,0',
      'BUTTON.ACTION.002.NORMAL': '2,0,0,255,0,0',
      'BUTTON.ACTION.002.HIT': '5,0,0,255,0,0',
      'BUTTON.ACTION.002.PUSH': '6,1,1,255,0,0',
      'MSGBK_ITEM.CLOSE_BTN.FILE': '"closebtn"',
      'MSGBK_ITEM.CLOSE_BTN.POS': '9, 9',
      'MSGBK_ITEM.CLOSE_BTN.SE': '11',
    }),
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/filt.g00', {}],
      ['g00/koebtn.g00', {}],
      ['g00/loadbtn.g00', {}],
      ['g00/slider.g00', {}],
      ['g00/sepline.g00', {}],
      ['g00/septop.g00', {}],
      ['g00/sepbot.g00', {}],
      ['g00/closebtn.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput: () => {},
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: (frame) => {
      const el = new FakeHistoryEl('canvas');
      el.width = frame.width ?? 400;
      el.height = frame.height ?? 400;
      el.drawn = drawn;
      el.graphicName = frame.name;
      return el;
    },
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        image: {name, cut},
        width: 10,
        height: 20,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        name,
        cut,
      };
    },
    resource: async () => ({count: 8}),
  };
  const entry = {name: 'N', text: [{text: 'hi'}], voices: [{id: 3}]};
  const promise = siglusShowHistory(
    state,
    [entry],
    (e, se) => played.push([e, se]),
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const all = collectAll(overlay);
  const buttons = all.filter((el) => el.tagName === 'BUTTON');
  const byLabel = new Map(buttons.map((b) => [b.attrs['aria-label'], b]));
  assert.ok(byLabel.has('Resume from this message'), 'MSGBK_ITEM.LOAD_BTN.FILE builds jump button');
  assert.ok(byLabel.has('Close message history'), 'CLOSE_BTN built');

  // LOAD_BTN ACTION=1 template hit paints cut 3; SE hover/press.
  const loadBtn = byLabel.get('Resume from this message');
  loadBtn.listeners.get('pointerenter')();
  assert.deepEqual(sounds.at(-1), [7, 'hit'], 'MSGBK_ITEM.LOAD_BTN.SE hover');
  assert.ok(drawn.includes(3), 'MSGBK_ITEM.LOAD_BTN.ACTION=1 HIT cutOffset 3 painted');

  // CLOSE_BTN without ACTION key selects template 0 (preset): hit cut 6.
  const closeBtn = byLabel.get('Close message history');
  closeBtn.listeners.get('pointerenter')();
  assert.deepEqual(sounds.at(-1), [11, 'hit'], 'CLOSE_BTN.SE hover');
  assert.ok(drawn.includes(6), 'absent ACTION selects BUTTON.ACTION.000 template (preset 0)');

  // SLIDER track: preset SE 0 (key absent), ACTION=2 template states.
  const track = overlay.children.find((el) =>
    String(el.style.cssText ?? '').includes('touch-action:none'),
  );
  assert.ok(track, 'MSGBK_ITEM.SLIDER.FILE track built');
  track.listeners.get('pointerenter')();
  assert.deepEqual(sounds.at(-1), [0, 'hit'], 'MSGBK_ITEM.SLIDER.SE preset 0 plays on hover');
  assert.ok(drawn.includes(5), 'MSGBK_ITEM.SLIDER.ACTION=2 HIT cutOffset 5 painted');
  track.onpointerdown({button: 0, pointerId: 1, clientY: 0, stopPropagation() {}});
  assert.deepEqual(sounds.at(-1), [0, 'push'], 'slider press plays preset SE push');
  assert.ok(drawn.includes(6), 'slider PUSH cutOffset 6 painted');
  track.listeners.get('pointerleave')();
  assert.ok(drawn.includes(2), 'slider NORMAL cutOffset 2 repainted on leave');

  // Filter canvas: FILTER_MARGIN offsets position, FILTER_COLOR alpha = opacity.
  const filterCanvas = all.find((el) => el.dataset?.siglusHistoryFilter === '');
  assert.ok(filterCanvas, 'MSGBK.FILTER_FILE canvas appended');
  assert.equal(filterCanvas.style.left, '7px', 'MSGBK.FILTER_MARGIN left offset');
  assert.equal(filterCanvas.style.top, '8px', 'MSGBK.FILTER_MARGIN top offset');
  assert.equal(filterCanvas.style.opacity, String(128 / 255), 'MSGBK.FILTER_COLOR alpha opacity');

  // MSG_CLICK_ACTION=1: row click replays voice with KOE_BTN SE.
  const scroll = all.find((el) => String(el.style.cssText ?? '').includes('overflow:auto'));
  assert.ok(scroll, 'scroll region built');
  assert.equal(
    scroll.children[0].style.position,
    'relative',
    'MSGBK.SEPARATOR_TOP_FILE line first in scroll',
  );
  const row = scroll.children.find((el) => el.dataset?.siglusHistoryEntry === '');
  assert.ok(row, 'history row built');
  assert.equal(row.style.cursor, 'pointer', 'MSG_CLICK_ACTION=1 makes voiced row clickable');
  const rowHasSepBottom = collectAll(row).some((el) => el.graphicName === 'sepbot');
  assert.equal(rowHasSepBottom, true, 'last row uses MSGBK.SEPARATOR_BOTTOM_FILE');
  row.listeners.get('click')({stopPropagation() {}});
  assert.deepEqual(
    played.at(-1),
    [entry, 8],
    'MSG_CLICK_ACTION=1 replays entry voice with KOE_BTN SE',
  );

  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined);
  assert.equal(overlay.removed, true);
});
