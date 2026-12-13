import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {mouseCursorHidden} from '../dist/engines/siglus/cursor-shortcuts.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {createSiglusMouseKeyState} from '../dist/engines/siglus/input-state.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusHistoryLayout} from '../dist/engines/siglus/display-ui.js';
import {
  listConfiguredWakuIndices,
  parseButtonActionStates,
  parseButtonSe,
  parseChrkoeNotLookName,
  parseDefaultMwndNo,
  parseDefaultSelMwndNo,
  parseEmojiTable,
  parseIconConfig,
  parseLayerOrders,
  parseLoadWipeConfig,
  parseMwndAnimation,
  parseMwndColors,
  parseMwndLayout,
  parseNoSaveObjectIds,
  parseNumbers,
  parseSpaceHideObjectIds,
  parseWakuConfig,
} from '../dist/engines/siglus/mwnd.js';
import {siglusObjectPersisted, siglusSaveCount} from '../dist/engines/siglus/save-slots.js';
import {readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {
  configIntPrefix,
  isSyscomMsgBackAvailable,
  readSyscomMenuFlags,
  resolveSiglusKoeModeDefault,
  siglusInitDefaults,
} from '../dist/engines/siglus/syscom-state.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {siglusWipeSystemOption} from '../dist/engines/siglus/wipe-pipeline.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {auditGameexeCoverage} from './helpers/siglus-game-suite.mjs';

// Slice 23 (anemoi Gameexe audit): every key family in the pinned anemoi
// Gameexe.dat (SiglusEngine 1.1.141.3, sha256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28) parsed
// through SiglusScenePack.configuration (the Gameexe parser in this branch;
// there is no dist/formats/siglus/gameexe.js) and cross-checked against the
// TypeScript consumers plus raw objdump of the native loader
// (/usr/bin/objdump -d --x86-asm-syntax=intel). Findings cite native VAs.

const GAME_DIR = '/Volumes/Transcend/Torrents/1GAMES/anemoi';
const installed = fs.existsSync(path.join(GAME_DIR, 'Scene.pck'));

function anemoiConfig() {
  const pack = new SiglusScenePack(fs.readFileSync(path.join(GAME_DIR, 'Scene.pck')));
  return pack.configuration(fs.readFileSync(path.join(GAME_DIR, 'Gameexe.dat')));
}

test('configIntPrefix: native %d leaf 0x6be110 skips only ASCII whitespace (0x6bd7c0)', () => {
  // The old /^\s*/ regex also matched NBSP/BOM/etc., which the native
  // leaf rejects (no digits -> preset retained).
  assert.equal(configIntPrefix('\u00a012', 99), 99, 'NBSP is not native %d whitespace');
  assert.equal(configIntPrefix('\uFEFF12', 99), 99, 'BOM is not native %d whitespace');
  assert.equal(configIntPrefix(' \t\n\v\f\r12x', 99), 12, 'ASCII whitespace + digit prefix');
  assert.equal(configIntPrefix('-3x', 99), -3);
  assert.equal(configIntPrefix('+7', 99), 7);
  assert.equal(configIntPrefix('-', 99), 99, 'sign without digits fails');
  assert.equal(configIntPrefix('', 99), 99);
  assert.equal(configIntPrefix(undefined, 99), 99);
  assert.equal(configIntPrefix('4294967296', 99), 0, 'int32 wrap at 0x6be262');
  assert.equal(configIntPrefix('-4294967296', 99), 0);
});

test('siglusInitDefaults: BGMFADE_VOLUME validated unsigned 0..255 (0x69afc0, 0x6a2b40)', () => {
  const level = (raw) =>
    siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', raw]])).playbackDefaults.voiceDuckLevel;
  assert.equal(level('204'), 204, 'anemoi value');
  assert.equal(level('255'), 255);
  assert.equal(level('0'), 0);
  assert.equal(
    level('256'),
    192,
    'validator cmp 0xff/ja at 0x6a2b82 retains preset 192 (0x6957c8)',
  );
  assert.equal(level('-1'), 192, 'negative fails the unsigned validator');
  assert.equal(level('4294967296'), 0, '%d wraps to 0 first, which passes the validator');
  assert.equal(level('abc'), 192, 'no digits retains preset');
  assert.equal(resolveSiglusKoeModeDefault(new Map()), 0, 'anemoi has no CONFIG.KOE_MODE key');
});

test('readSyscomMenuFlags: preset 0x101 (0x695023) and setne(%d) stores (0x69b61d..)', () => {
  const flags = (raw) =>
    readSyscomMenuFlags({}, new Map(raw === undefined ? [] : [['SYSCOMMENU.SAVE', raw]]), 'SAVE');
  assert.deepEqual(flags(undefined), [true, true], 'missing key retains preset word 0x101');
  assert.deepEqual(flags('1, 1, "セーブ"'), [true, true], 'anemoi form');
  assert.deepEqual(flags('0, 1, "x"'), [false, true]);
  assert.deepEqual(flags('-1, 0, "x"'), [true, false], 'setne: any nonzero %d enables');
  assert.deepEqual(
    flags('2, 01, "x"'),
    [true, true],
    "'2'/'01' are on (Number() agreed, === '1' did not)",
  );
  assert.deepEqual(flags('4294967296, 1, "x"'), [false, true], '%d wraps to 0 before setne');
  assert.deepEqual(flags(' 1 , 1 , "x"'), [true, true]);
  // First read caches into the menus object (native cfg bytes are loaded once).
  const menus = {};
  const cfg = new Map([['SYSCOMMENU.LOAD', '0, 1, "x"']]);
  assert.deepEqual(readSyscomMenuFlags(menus, cfg, 'LOAD'), [false, true]);
  cfg.set('SYSCOMMENU.LOAD', '1, 1, "x"');
  assert.deepEqual(
    readSyscomMenuFlags(menus, cfg, 'LOAD'),
    [false, true],
    'cached after first read',
  );
});

test("systemOption consumers: CONFIG.*.ONOFF is setne(%d), not the exact string '1'", async () => {
  const wipeOpt = (entries, option = 'NO_WIPE_ANIME_ONOFF') =>
    siglusWipeSystemOption({game: {config: new Map(entries)}}, option);
  for (const [raw, expected] of [
    ['1', true],
    ['2', true],
    ['01', true],
    ['-1', true],
    ['0', false],
    ['00', false],
    ['4294967296', false],
  ]) {
    assert.equal(
      wipeOpt([['CONFIG.NO_WIPE_ANIME.ONOFF', raw]]),
      expected,
      `NO_WIPE_ANIME.ONOFF=${raw} (loader setne at 0x69b48a)`,
    );
  }
  assert.equal(wipeOpt([]), false, 'absent key stays off in the TS helpers');
  // Stored runtime override still wins over the Gameexe value.
  assert.equal(
    siglusWipeSystemOption(
      {
        options: new Map([['NO_WIPE_ANIME_ONOFF', true]]),
        game: {config: new Map([['CONFIG.NO_WIPE_ANIME.ONOFF', '0']])},
      },
      'NO_WIPE_ANIME_ONOFF',
    ),
    true,
  );
  // Syscom get path (member 121 = WHEEL_NEXT_MESSAGE get) shares the semantics.
  const syscomState = (entries) => ({
    game: {
      config: new Map(entries),
      pack: {sceneNames: [], commandNames: []},
      saveKey: 'gameexe-audit',
    },
    options: new Map(),
  });
  const get = (st, member) =>
    siglusSyscomCommand(st, member, {path: [63, member], args: [], named: []});
  assert.equal(await get(syscomState([['CONFIG.WHEEL_NEXT_MESSAGE.ONOFF', '2']]), 121), 1);
  assert.equal(await get(syscomState([['CONFIG.WHEEL_NEXT_MESSAGE.ONOFF', '0']]), 121), 0);
  assert.equal(await get(syscomState([['CONFIG.SKIP_WIPE_ANIME.ONOFF', '-1']]), 118), 1);
});

test('mouse cursor hide: ONOFF setne (0x69b2e7) and TIME preset 5000 (0x695850)', async () => {
  const hidden = (entries, now) =>
    mouseCursorHidden(
      {
        game: {config: new Map(entries)},
        scriptMouseCursorHideTime: -1,
        mouseCursorLastMoveAt: 0,
      },
      now,
    );
  const onoff2 = [
    ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '2'],
    ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
  ];
  assert.equal(hidden(onoff2, 999), false);
  assert.equal(hidden(onoff2, 1000), true, "'2' enables the timed hide");
  const presetTime = [['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1']];
  assert.equal(hidden(presetTime, 4999), false, 'absent TIME keeps loader preset 5000');
  assert.equal(hidden(presetTime, 5000), true);
  // Syscom 319 (get mouse_cursor_hide_time) reads the same cfg dword +0xf84c.
  const state = {
    game: {config: new Map(), pack: {sceneNames: [], commandNames: []}, saveKey: 'gameexe-audit'},
    options: new Map(),
  };
  assert.equal(
    await siglusSyscomCommand(state, 319, {path: [63, 319], args: [], named: []}),
    5000,
    'absent CONFIG.MOUSE_CURSOR_HIDE_TIME defaults to preset 5000 (0x695850)',
  );
});

test(
  'anemoi Gameexe.dat: every key family present with its exact count',
  {skip: !installed},
  () => {
    const config = anemoiConfig();
    assert.equal(config.size, 818);
    const families = {};
    for (const key of config.keys()) {
      const family = key.split('.')[0];
      families[family] = (families[family] ?? 0) + 1;
    }
    assert.deepEqual(families, {
      GAMEID: 1,
      GAMENAME: 1,
      GAMEVERSION: 1,
      SCREEN_SIZE: 1,
      MANUAL_PATH: 1,
      DISCMARK: 1,
      DUMMY_CHECK_STR: 1,
      DUMMY_CHECK_OK_STR: 1,
      FONT_FILE: 5,
      START_SCENE: 1,
      MENU_SCENE: 1,
      CANCEL_SCENE: 1,
      X_MENU_SCENE: 1,
      CONFIG_SCENE: 1,
      SAVE_SCENE: 1,
      LOAD_SCENE: 1,
      LOAD_AFTER_CALL: 1,
      FLICK_SCENE: 9,
      JOYPAD: 10,
      MOUSE_CURSOR: 4,
      SYSCOMMENU: 38,
      CONFIG: 39,
      DIALOG_STYLE: 2,
      DIALOG_TAB_EXIST: 9,
      DIALOG_EXIST: 5,
      DIALOG: 50,
      WARNINGINFO: 4,
      SAVELOAD_DIALOG: 1,
      SAVE: 2,
      SAVEINFO: 7,
      LOADINFO: 7,
      QUICK_SAVE: 1,
      END_SAVE: 1,
      INNER_SAVE: 1,
      MESSAGE_BACK_SAVE: 2,
      SAVE_HISTORY: 1,
      SEL_SAVE: 1,
      SAVE_THUMB: 3,
      LOAD: 1,
      TATEYOKO_MODE: 1,
      CHRKOE: 22,
      FLAG: 1,
      GLOBAL_FLAG: 1,
      CALL_FLAG: 1,
      DATABASE: 9,
      COUNTER: 1,
      COLOR_TABLE: 21,
      MASK: 1,
      TONECURVE_FILE: 1,
      CGTABLE_FILE: 1,
      CGTABLE_FLAG_CNT: 1,
      EMOJI: 1,
      G00BUF: 1,
      MSGBK: 27,
      EXCALL: 1,
      WORLD: 1,
      OBJECT: 3,
      OBJBTNGROUP: 1,
      BUTTON: 51,
      MSGBTN: 1,
      ICON: 4,
      MWND: 126,
      WAKU: 160,
      SELBTN: 41,
      MSGBK_ITEM: 24,
      FRAME_ACTION_CH: 1,
      EFFECT: 1,
      SHAKE: 3,
      QUAKE: 1,
      EDITBOX: 1,
      BGM: 72,
      PCMCH: 1,
      PCMEVENT: 1,
      SE: 15,
    });
    // Every schema is either allowlisted dialog/save text or token-matched by
    // a runtime consumer in src/engines/siglus (same gate as siglus-anemoi).
    const coverage = auditGameexeCoverage(config, GAME_DIR, {
      expectedScreenSize: '1920, 1080',
      expectedMwndCount: 4,
      extraAllowlist: [/^MSGBTN\.CNT$/],
    });
    assert.deepEqual(coverage.unclassified, []);
  },
);

test(
  'anemoi CONFIG/syscom defaults through siglusInitDefaults and menu flags',
  {skip: !installed},
  () => {
    const config = anemoiConfig();
    assert.deepEqual(siglusInitDefaults(config), {
      fontBold: false,
      fontShadow: 0,
      fullscreen: false,
      playbackDefaults: {
        messageSpeed: 20,
        messageNowait: false,
        autoCharacterWait: 70,
        autoMinimumWait: 300,
        voiceDuckLevel: 204,
        voiceDuckEnabled: true,
      },
    });
    assert.equal(config.get('CONFIG.FONT.NAME'), '"Noto Sans CJK JP DemiLight"');
    assert.equal(config.get('CONFIG.KOE_MODE'), undefined, 'anemoi carries no KOE_MODE key');
    assert.equal(resolveSiglusKoeModeDefault(config), 0);
    // SYSCOMMENU.MSG_BACK is absent in anemoi: preset word 0x101 (0x69504x
    // store for the MSG_BACK slot) keeps the backlog button available.
    const menus = {};
    for (const menu of [
      'MSG_BACK',
      'READ_SKIP',
      'AUTO_SKIP',
      'AUTO_MODE',
      'HIDE_MWND',
      'RETURN_SEL',
      'RETURN_MENU',
      'GAME_END',
      'SAVE',
      'LOAD',
      'CONFIG',
    ]) {
      assert.deepEqual(readSyscomMenuFlags(menus, config, menu), [true, true], menu);
    }
    assert.equal(
      isSyscomMsgBackAvailable(readSyscomMenuFlags(menus, config, 'MSG_BACK'), false, 1),
      true,
    );
    assert.equal(
      isSyscomMsgBackAvailable(readSyscomMenuFlags(menus, config, 'MSG_BACK'), true, 1),
      false,
    );
    // Local-extra menus are present but disabled in anemoi (exist=0, enable=0).
    assert.equal(
      config.get('SYSCOMMENU.LOCAL_EXTRA_SWITCH.000'),
      '0, 0, 1, "ローカル汎用スイッチ０番"',
    );
    assert.equal(config.get('SYSCOMMENU.LOCAL_EXTRA_MODE.000.ITEM_CNT'), '3');
  },
);

test(
  'anemoi MWND/WAKU/SELBTN/MSGBK/BUTTON consumers parse the shipped values',
  {skip: !installed},
  () => {
    const config = anemoiConfig();
    const mwnd0 = parseMwndLayout(config, 0);
    assert.deepEqual(mwnd0.windowPos, [45, 720]);
    assert.deepEqual(mwnd0.windowSize, [1875, 360]);
    assert.deepEqual([mwnd0.textX, mwnd0.textY], [365, 128]);
    assert.equal(mwnd0.mojiSize, 38);
    assert.deepEqual([mwnd0.columns, mwnd0.rows], [32, 3]);
    assert.equal(mwnd0.novelMode, false);
    assert.equal(mwnd0.vertical, false, 'TATEYOKO_MODE=0');
    assert.equal(mwnd0.wakuNo, 0);
    assert.equal(mwnd0.nameWakuNo, 1);
    assert.deepEqual(mwnd0.nameWindowSize, [571, 52]);
    assert.equal(mwnd0.msgBackInsertNl, true);
    assert.deepEqual(parseMwndAnimation(config, 0, 'open'), {type: 1, time: 250});
    assert.deepEqual(parseMwndAnimation(config, 0, 'close'), {type: 1, time: 250});
    const mwnd3 = parseMwndLayout(config, 3);
    assert.deepEqual(mwnd3.nameWindowSize, [0, 8], 'MWND.003.NAME_WINDOW_SIZE = 000, 8');
    assert.equal(mwnd3.nameWakuNo, 10);
    assert.equal(mwnd3.nameDispMode, 2);
    assert.equal(parseDefaultMwndNo(config), 0);
    assert.equal(parseDefaultSelMwndNo(config), 1);
    assert.deepEqual(parseLayerOrders(config), {
      mwndOrder: 2,
      msgbkOrder: 90,
      excallOrder: 100,
      filterLayerRep: 0,
      wakuLayerRep: 10,
      faceLayerRep: 20,
      shadowLayerRep: 30,
      fuchiLayerRep: 40,
      mojiLayerRep: 50,
    });
    assert.deepEqual(parseMwndColors(config, 0), {
      mojiColor: 0,
      shadowColor: 20,
      fuchiColor: 20,
      nameMojiColor: 21,
      nameShadowColor: 0,
      nameFuchiColor: 0,
    });
    assert.deepEqual(parseMwndColors(config, 3), {
      mojiColor: 0,
      shadowColor: 8,
      fuchiColor: 8,
      nameMojiColor: 0,
      nameShadowColor: 1,
      nameFuchiColor: 1,
    });

    const waku0 = parseWakuConfig(config, 0);
    assert.equal(waku0.filterFile, '_mw_filter01');
    assert.equal(waku0.wakuFile, undefined, 'WAKU_FILE is the empty quoted string');
    assert.deepEqual(waku0.facePos, [-28, 24]);
    assert.equal(waku0.iconNo, 0);
    assert.equal(waku0.pageIconNo, 0);
    assert.equal(waku0.iconPosType, 1);
    assert.deepEqual(waku0.iconPos, [3, 250, 75]);
    assert.equal(parseWakuConfig(config, 1).filterFile, '_mw_name_filter');
    assert.deepEqual(listConfiguredWakuIndices(config), [0, 1, 2, 3]);
    assert.equal(config.get('WAKU.BTN.CNT'), '18');
    assert.equal(config.get('WAKU.000.BTN.015.TYPE'), '"koe_play"');
    assert.equal(config.get('WAKU.000.BTN.009.TYPE'), '"none"');

    const actions0 = parseButtonActionStates(config, 0);
    assert.deepEqual(actions0.normal, {cutOffset: 0, dx: 0, dy: 0, alpha: 255, bright: 0, dark: 0});
    assert.equal(actions0.hit.bright, 64);
    assert.deepEqual([actions0.push.dx, actions0.push.dy], [1, 1]);
    assert.equal(actions0.disable.dark, 128);
    assert.equal(actions0.select.bright, 128);
    const actions1 = parseButtonActionStates(config, 1);
    assert.deepEqual(
      [
        actions1.normal.cutOffset,
        actions1.hit.cutOffset,
        actions1.push.cutOffset,
        actions1.select.cutOffset,
        actions1.disable.cutOffset,
      ],
      [0, 1, 2, 3, 4],
    );
    assert.deepEqual(parseButtonSe(config, 5), {hit: 10, push: -1, decide: 11});
    assert.deepEqual(parseButtonSe(config, 0), {hit: 0, push: -1, decide: -1});
    assert.deepEqual(parseIconConfig(config, 0), {
      index: 0,
      file: '_key_wait',
      speed: 40,
      count: 68,
    });
    assert.deepEqual(parseLoadWipeConfig(config), {type: 0, time: 100});

    const sel0 = readSelbtnTemplate(config, 0);
    assert.equal(sel0.baseFile, '_sel_btn_n');
    assert.equal(sel0.backFile, '');
    assert.deepEqual([sel0.baseX, sel0.baseY], [960, 130]);
    assert.equal(sel0.maxYCount, 5);
    assert.equal(sel0.lineWidth, 940);
    assert.equal(sel0.fontSize, 32);
    assert.deepEqual(sel0.openAnime, [6, 500]);
    assert.deepEqual(sel0.decideAnime, [2, 500]);
    assert.equal(readSelbtnTemplate(config, 1).maxYCount, 7);

    const history = siglusHistoryLayout(config, () => undefined);
    assert.equal(history.backdrop, '_backlog_bg');
    assert.deepEqual(history.windowSize, [1920, 1080]);
    assert.deepEqual(history.dispMargin, [10, 49, 10, 33]);
    assert.deepEqual([history.columns, history.rows], [33, 26]);
    assert.equal(history.fontSize, 34);
    assert.equal(history.textLeft, 432);
    assert.deepEqual(history.filterColor, [0, 0, 0, 0]);
    assert.equal(history.msgClickAction, 0);
    assert.equal(history.msgBackInsertNl, true);
    assert.equal(config.get('MSGBK.LOAD_CALL'), '"__sys_dialog", "$$call_backlog_jump_dialog"');
    assert.equal(config.get('MSGBK_ITEM.SLIDER.FILE'), '"_backlog_slider_pinch"');
    assert.equal(parseChrkoeNotLookName(config), '？？？');
    assert.equal(parseEmojiTable(config).size, 0, 'EMOJI.CNT=0 in anemoi');
  },
);

test('anemoi audio/save/object counts through their consumers', {skip: !installed}, () => {
  const config = anemoiConfig();
  assert.deepEqual(parseSiglusFlagCounts(config), {flag: 1024, globalFlag: 1024, callFlag: 8});
  assert.equal(parseNumbers(config, 'SCREEN_SIZE', [0, 0]).join(','), '1920,1080');
  const bgm = readSiglusBgmTable(config);
  assert.equal(bgm.size, 71, 'BGM.CNT=71 shipped entries');
  assert.equal(bgm.get('bgm01a')[0], '"BGM01A"');
  assert.equal(config.get('SE.CNT'), '16');
  assert.equal(config.get('SE.000'), '"_system_hit"');
  assert.equal(config.get('SE.013'), '"_hhp_btn_complete"');
  assert.equal(config.get('SE.014'), undefined, 'SE.CNT=16 with only 14 shipped entries');
  assert.equal(config.get('CHRKOE.CNT'), '21');
  assert.ok(config.get('CHRKOE.001').startsWith('"スピカ"'));
  assert.equal(config.get('DATABASE.CNT'), '8');
  assert.equal(config.get('DATABASE.000'), '"urace_uma"');

  const state = {game: {config}};
  assert.equal(siglusSaveCount(state, 'SAVE.CNT', 10, 10000), 1010);
  assert.equal(siglusSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000), 10);
  assert.equal(siglusSaveCount(state, 'END_SAVE.CNT', 0, 1), 1);
  assert.equal(siglusSaveCount(state, 'INNER_SAVE.CNT', 0, 100), 0);
  assert.equal(siglusSaveCount(state, 'SAVE_HISTORY.CNT', 100, 10000), 32);
  assert.equal(siglusSaveCount(state, 'MESSAGE_BACK_SAVE.CNT', 0, 10000), 256);
  assert.equal(siglusSaveCount(state, 'SEL_SAVE.CNT', 1, 100, 1), 1);
  // OBJECT range directives (000-511.USE/SAVE = 1) exclude nothing.
  assert.equal(config.get('OBJECT.000-511.USE'), '1');
  assert.equal(config.get('OBJECT.000-511.SAVE'), '1');
  assert.equal(parseNoSaveObjectIds(config).size, 0);
  assert.equal(parseSpaceHideObjectIds(config).size, 0);
  assert.equal(siglusObjectPersisted(state, 0), true);
  assert.equal(siglusObjectPersisted(state, 511), true);

  for (const [key, expected] of [
    ['START_SCENE', '"_start", 00'],
    ['MENU_SCENE', '"__sys_menu", 00'],
    ['LOAD_AFTER_CALL', '"__sys_load_after"'],
    ['FONT_FILE.CNT', '4'],
    ['FONT_FILE.000.NAME', '"NotoSansCJKjp-DemiLight.otf"'],
    ['FLICK_SCENE.CNT', '4'],
    ['FLICK_SCENE.000.ANGLE', '5'],
    ['JOYPAD.ALLOW_JOYPAD_MODE', '0'],
    ['JOYPAD.SHORTCUT.CNT', '1'],
    ['MOUSE_CURSOR.CNT', '2'],
    ['MOUSE_CURSOR.DEFAULT', '0'],
    ['CGTABLE_FLAG_CNT', '1024'],
    ['COUNTER.CNT', '4'],
    ['G00BUF.CNT', '8'],
    ['MASK.CNT', '8'],
    ['EDITBOX.CNT', '1'],
    ['QUAKE.CNT', '3'],
    ['SHAKE.CNT', '2'],
    ['WORLD.CNT', '0'],
    ['MSGBTN.CNT', '0'],
    ['CONFIG.FILTER_COLOR', '056, 099, 190, 204'],
    ['CONFIG.VOLUME.ALL', '210'],
    ['SAVE_THUMB.SIZE', '302, 169'],
  ]) {
    assert.equal(config.get(key), expected, key);
  }
});

test(
  'anemoi page gestures dispatch once and cannot cross a mouse reset',
  {skip: !installed},
  (t) => {
    const stage = Object.assign(new EventTarget(), {
      ownerDocument: {getSelection: () => null},
      closest: () => null,
    });
    const display = Object.assign(Object.create(SiglusDisplay.prototype), {
      stage,
      buttonPointers: new Map(),
      keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
    });
    const calls = [];
    const player = Object.assign(Object.create(SiglusPlayer.prototype), {
      display,
      controller: new AbortController(),
      game: {config: anemoiConfig()},
      waitingForPage: true,
      systemMenuEnabled: true,
      wait: (value) => calls.push([value, player.pendingSystemShortcut]),
    });
    t.after(() => player.controller.abort());
    let clock = 1000;
    t.mock.method(performance, 'now', () => clock);
    t.mock.timers.enable({apis: ['setInterval']});
    player.installFlickInput();
    const send = (type, pointerId, clientX, clientY) =>
      stage.dispatchEvent(
        Object.assign(new Event(type), {
          pointerId,
          clientX,
          clientY,
          isPrimary: true,
          button: 0,
        }),
      );
    for (const [id, [x, y]] of [
      [0, -300],
      [300, 0],
      [0, 300],
      [-300, 0],
    ].entries()) {
      send('pointerdown', id, 0, 0);
      send('pointermove', id, x, y);
      clock += 10;
      t.mock.timers.tick(10);
      send('pointerup', id, x, y);
      assert.equal(display.pointerConsumed(id), true);
    }
    display.consumePointer(5);
    send('pointerdown', 5, 0, 0);
    send('pointermove', 5, 300, 0);
    clock += 10;
    t.mock.timers.tick(10);
    send('pointerup', 5, 300, 0);
    send('pointerdown', 6, 0, 0);
    send('pointermove', 6, 300, 0);
    clock += 10;
    t.mock.timers.tick(10);
    display.clearMouseInput(true);
    send('pointerup', 6, 300, 0);
    assert.deepEqual(
      calls,
      [0, 1, 2, 3].map((i) => [7, `FLICK_SCENE.00${i}.SCENE`]),
    );
  },
);
