import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  auditGameexeCoverage,
  auditScenePackBytecode,
  auditScenePackStack,
  sha256File,
} from './helpers/siglus-game-suite.mjs';
import {bootHeadlessGame, loadHeadlessGame} from './helpers/siglus-headless-boot.mjs';
import {isSiglusInstallation} from '../dist/engines/siglus/installation-markers.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {executeSiglusMessageVoice} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusSystemCommand} from '../dist/engines/siglus/system-commands.js';
import {siglusApplyObjectOpacity} from '../dist/engines/siglus/display-object-render.js';
import {siglusCaptureSave} from '../dist/engines/siglus/save-restore.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {makeG00MetaCache} from '../tools/siglus-corpus-sweep.mjs';

const profile = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-profiles/sprb.json', import.meta.url)),
);
const gameDir = process.env.SIGLUS_SPRB_DIR ?? profile.gameDir;
const skip = !process.env.SIGLUS_SPRB_DIR && !fs.existsSync(path.join(gameDir, 'Scene.pck'));

// --- Unit tests for SPRB-surfaced engine paths (always run) ------------------

test('vm: opcodes 51 and 52 (CD_SEL_BLOCK_START/END) execute as no-op delimiters', async () => {
  // Minimal scene code: OP_SEL_BLOCK_START(51), OP_PUSH(2, form=10, val=7), OP_POP(3, form=10),
  // OP_SEL_BLOCK_END(52), OP_EOF(0)
  const buf = new Uint8Array(1 + 9 + 5 + 1 + 1);
  const dv = new DataView(buf.buffer);
  let p = 0;
  buf[p++] = 51;
  buf[p++] = 2;
  dv.setInt32(p, 10, true);
  p += 4;
  dv.setInt32(p, 7, true);
  p += 4;
  buf[p++] = 3;
  dv.setInt32(p, 10, true);
  p += 4;
  buf[p++] = 52;
  buf[p++] = 22; // CD_EOF_PROC

  const scene = {
    name: 'sel_block_test',
    code: buf,
    labels: [0],
    zLabels: [],
    entries: [0],
    commands: [],
    commandNames: [],
    properties: [],
    propertyNames: [],
    strings: [],
    readFlags: [],
    callProps: [],
    namae: [],
  };
  const pack = {
    sceneNames: ['sel_block_test'],
    commandNames: [],
    commandScenes: [],
    propertyNames: [],
    propertyForms: [],
    scene: () => scene,
  };
  const vm = new SiglusVm(
    pack,
    {
      command: () => 0,
      property: () => undefined,
      message: () => {},
    },
    new AbortController().signal,
  );
  await vm.run('sel_block_test', 0);
  assert.equal(vm.peekNextLineAssets(4, 32).length, 0);
});

test('audio/router: global 159/160/161 track active voice and survive koe_stop', async () => {
  const stopped = [];
  const state = {
    usesLegacyIncludes: false,
    stagePath: (p) => p,
    activeKoeNo: -1,
    activeKoeCharaNo: -1,
    activeKoeJitanFlag: 0,
    lastKoeNo: -1,
    lastKoeChar: -1,
    pageVoices: [],
    skipping: false,
    pendingText: false,
    audio: {
      voice: async () => true,
      voiceStart: () => Promise.resolve(true),
      stop: (ch, fade) => stopped.push([ch, fade]),
      voicePlaying: () => false,
    },
    display: {
      voicePlaying: () => {},
    },
    playVoiceSafe: async () => true,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    saveTitle: undefined,
  };

  assert.equal(await siglusDispatchCommand(state, {path: [159], args: [], named: []}), -1);
  assert.equal(await siglusDispatchCommand(state, {path: [160], args: [], named: []}), -1);
  assert.equal(await siglusDispatchCommand(state, {path: [161], args: [], named: []}), 0);

  await executeSiglusMessageVoice(
    state,
    {path: [18], args: [513200014, 12], named: [], scene: 'test', line: 1},
    9,
    0,
  );
  assert.equal(await siglusDispatchCommand(state, {path: [159], args: [], named: []}), 513200014);
  assert.equal(await siglusDispatchCommand(state, {path: [160], args: [], named: []}), 12);
  assert.equal(await siglusDispatchCommand(state, {path: [161], args: [], named: []}), 0);

  // Native 0x551622 (koe_stop) does not clear +0x184/+0x188/+0x190.
  await siglusDispatchCommand(state, {path: [68], args: [100], named: []});
  assert.deepEqual(stopped, [['voice', 100]]);
  assert.equal(await siglusDispatchCommand(state, {path: [159], args: [], named: []}), 513200014);
  assert.equal(await siglusDispatchCommand(state, {path: [160], args: [], named: []}), 12);
  assert.equal(await siglusDispatchCommand(state, {path: [161], args: [], named: []}), 0);
});

test('router/system: global.get_title (75) defaults to empty string, global.sel (19) forwards to mwnd, system.shell_open_web (92.5) uses WindowsShellExecuteHost', async () => {
  const selCalls = [];
  const shellCalls = [];
  const state = {
    usesLegacyIncludes: false,
    stagePath: (p) => p,
    saveTitle: undefined,
    display: {messageWindow: 2},
    runSelbtn: async (args, named, opts) => {
      selCalls.push([args, named, opts]);
      return 1;
    },
    shellExecuteHost: {
      shellExecuteW: (...req) => {
        shellCalls.push(req);
        return 33;
      },
    },
    systemCommand: (member, args) => siglusSystemCommand(state, member, args),
  };

  assert.equal(await siglusDispatchCommand(state, {path: [75], args: [], named: []}), '');
  state.saveTitle = 'Chapter 1';
  assert.equal(await siglusDispatchCommand(state, {path: [75], args: [], named: []}), 'Chapter 1');

  assert.equal(await siglusDispatchCommand(state, {path: [19], args: ['Yes', 'No'], named: []}), 1);
  assert.equal(selCalls.length, 1);
  assert.deepEqual(selCalls[0][0].args, ['Yes', 'No']);

  assert.equal(
    await siglusDispatchCommand(state, {
      path: [92, 5],
      args: ['http://key.visualarts.gr.jp/diary/'],
      named: [],
    }),
    0,
  );
  assert.deepEqual(shellCalls, [
    [null, 'open', 'http://key.visualarts.gr.jp/diary/', null, null, 1],
  ]);
});

test('save-restore: serialized object maps sort by numeric slot ID regardless of Map insertion order', () => {
  const makeObj = (name) => ({
    name,
    frames: [],
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    visible: true,
    order: 0,
    layer: 0,
  });
  const makeState = (order) => {
    const front = new Map();
    const msg = new Map();
    for (const id of order) {
      front.set(id, makeObj(`o${id}`));
      msg.set(id, makeObj(`m${id}`));
    }
    return {
      game: {
        config: new Map(),
        saveKey: 'sprb-sort-test',
        files: new Map(),
        pack: {propertyNames: []},
      },
      controller: new AbortController(),
      vm: {checkpoint: () => ({frames: [], stack: [], globals: [], flags: []})},
      objects: [front, new Map()],
      noSaveObjectIds: new Set(),
      messageObjects: new Map([[0, msg]]),
      backMessageObjects: new Map(),
      messageFaces: new Map(),
      worldsByPage: new Map(),
      btnSelItemsByPage: new Map(),
      frameActions: new Map(),
      frameActionCounters: new Map(),
      counters: new Map(),
      masks: [new Map(), new Map()],
      maskEvents: new Map(),
      stageEffects: new Map(),
      excallFlags: new Map(),
      activeGroups: new Set(),
      cancelGroups: new Set(),
      groupCancelSe: new Map(),
      groupProps: new Map(),
      groupHitNos: new Map(),
      groupPushedNos: new Map(),
      lastGroupResults: new Map(),
      lastGroupActions: new Map(),
      decisions: new Map(),
      backButtonGroups: new Map(),
      stageProperties: new Map(),
      castAnchors: new Map(),
      currentCast: [],
      currentCastCostumes: [],
      namaeValues: new Map(),
      namaeIds: new Map(),
      messageFilterFiles: new Map(),
      messageFrameFiles: new Map(),
      messageButtonOffsets: new Map(),
      mwndWindowOverrides: new Map(),
      disabledMessageButtons: new Set(),
      messageOpenAnimations: new Map(),
      messageCloseAnimations: new Map(),
      messageFrameOverrides: new Map(),
      messageNameFrameOverrides: new Map(),
      pcmEvents: new Map(),
      bgmFades: new Map(),
      pcmLooping: new Set(),
      seLooping: new Set(),
      localExtraSwitches: new Map(),
      localExtraSwitchEnable: new Map(),
      localExtraSwitchExist: new Map(),
      localExtraModeValues: new Map(),
      localExtraModeEnable: new Map(),
      localExtraModeExist: new Map(),
      activeKoeNo: -1,
      activeKoeCharaNo: -1,
      activeKoeJitanFlag: 0,
      lastKoeNo: -1,
      lastKoeChar: -1,
      pageVoices: [],
      display: {
        messageWindow: 0,
        saveMessage: () => ({name: '', text: []}),
        saveGans: () => [],
        saveMovieEffects: () => [],
        saveRectangleEffects: () => [],
        saveObjectMasks: () => [],
        saveQuakes: () => [],
        saveColorFilters: () => [],
        saveWipe: () => undefined,
        sceneCovered: false,
      },
      audio: {
        bgmCheckpoint: () => undefined,
        pcmCheckpoint: () => [],
        channelLevel: () => 255,
      },
      root: {dataset: {}},
      playback: {},
      speed: -1,
      skipAllowed: true,
      messageButtonsEnabled: true,
      readMessageWindow: 0,
      pendingText: false,
      dayStage: false,
    };
  };

  const a = siglusCaptureSave(makeState([0, 5, 2]));
  const b = siglusCaptureSave(makeState([5, 2, 0]));
  assert.deepEqual(
    a.stageObjects[0].map(([id]) => id),
    [0, 2, 5],
  );
  assert.deepEqual(
    b.stageObjects[0].map(([id]) => id),
    [0, 2, 5],
  );
  assert.deepEqual(
    a.messageObjects[0][1].map(([id]) => id),
    [0, 2, 5],
  );
  assert.deepEqual(
    b.messageObjects[0][1].map(([id]) => id),
    [0, 2, 5],
  );
});

test('display-object-render: composed tr == 0 disables DOM button pointer-events (native 0x5fc8d5)', async () => {
  let resolveFinish;
  const finished = new Promise((r) => {
    resolveFinish = r;
  });
  class FakeButtonElement {
    constructor() {
      this.dataset = {siglusButton: '99998'};
      this.style = {
        pointerEvents: 'auto',
        setProperty(k, v) {
          this[k] = v;
        },
      };
      this.isConnected = true;
    }
    animate() {
      return {currentTime: 0, finished};
    }
    querySelectorAll() {
      return [];
    }
  }
  const origBtn = globalThis.HTMLButtonElement;
  globalThis.HTMLButtonElement = FakeButtonElement;
  try {
    // Static tr === 0 disables pointer-events immediately.
    const staticBtn = new FakeButtonElement();
    siglusApplyObjectOpacity({}, staticBtn, {transparency: 0}, true, 'opacity', false);
    assert.equal(staticBtn.style.pointerEvents, 'none');
    assert.equal(staticBtn.dataset.siglusZeroOpacity, '1');

    // Active fade 255 -> 0 stays clickable while fading, then disables on animation.finished.
    const fadingBtn = new FakeButtonElement();
    siglusApplyObjectOpacity(
      {clockNow: () => 100},
      fadingBtn,
      {transparency: 0, opacity: [0, 2000, 0, 0, 255], opacityStarted: 100},
      true,
      'opacity',
      false,
    );
    assert.equal(fadingBtn.style.pointerEvents, 'auto');
    resolveFinish();
    await finished;
    assert.equal(fadingBtn.style.pointerEvents, 'none');
  } finally {
    globalThis.HTMLButtonElement = origBtn;
  }
});

// --- Mounted SPRB release verification (skips when unmounted) ----------------

test(
  'Summer Pockets REFLECTION BLUE release identity, bytecode/stack audits, routes and minigames',
  {skip},
  async (t) => {
    assert.equal(
      sha256File(path.join(gameDir, 'Gameexe.dat')),
      '4e37403fe828f215ccef40173fd168eb9fe2f3fded1d23625df5a282b6414ec7',
    );
    assert.equal(
      sha256File(path.join(gameDir, 'SiglusEngine.exe')),
      'a4ba33502ca36ad489e8881364006cf4613730bdba787593c9cb7ac8446bf636',
    );
    const {game, files} = await loadHeadlessGame(gameDir);
    const markers = ['scene.pck', 'gameexe.dat', 'siglusengine.exe'].map((p) => ({
      path: p,
      source: files.get(p),
    }));
    assert.ok(await isSiglusInstallation(markers));
    assert.equal(
      game.saveKey,
      'siglus:01203f74f3b368876328d365810abae9b5f7d980197c15287fbca2c6d5ceec56',
    );

    const audit = auditGameexeCoverage(game.config, gameDir, {
      expectedScreenSize: '1920, 1080',
      expectedMwndCount: 6,
    });
    assert.equal(audit.schemaCount, 310);

    const pack = game.pack;
    const {commandPaths} = auditScenePackBytecode(pack, {
      expectedSceneCount: 517,
      exactInstructions: 5_258_997,
    });
    assert.equal(commandPaths.size, 917);
    assert.equal(auditScenePackStack(pack), 5_241_598);

    const getG00Meta = makeG00MetaCache(files);
    const bgm = readSiglusBgmTable(game.config);
    assert.ok(bgm.has('bgm32'));
    assert.ok(files.has('bgm/bgm32.owp'));

    const storyCases = [
      {scene: '10_プロローグ0725', maxPages: 25, saveAt: 10},
      {scene: '10_プロローグ0726', maxPages: 25, saveAt: 10},
      {scene: 'rb10_美希_0801', maxPages: 25, saveAt: 10},
      {scene: '20_しろは0805', maxPages: 25, saveAt: 10},
      {scene: '80_神社0001', maxPages: 15, saveAt: 5},
      {scene: '90_卓球シナリオ', maxPages: 15, saveAt: 5, allowMissingGfx: true},
    ];
    for (const {scene, maxPages, saveAt, allowMissingGfx} of storyCases) {
      await t.test(`story ${scene}`, async () => {
        const r = await bootHeadlessGame(game, files, getG00Meta, {
          entryScene: scene,
          maxPages,
          maxCommands: 1_500_000,
          maxPollTicks: 5000,
          timeoutMs: 30_000,
          realPageFlow: true,
          verifySaveAtPages: new Set([saveAt]),
        });
        assert.equal(r.runtimeError, null);
        assert.deepEqual(r.nanViolations, []);
        assert.deepEqual(r.saveDiffFailures, []);
        assert.deepEqual(r.unknownDisplayMethods, []);
        assert.equal(r.player.unhandledCommands.size, 0);
        assert.equal(r.player.unhandledProperties.size, 0);
        if (!allowMissingGfx) assert.equal(r.player.display._missingGraphics.size, 0);
        assert.deepEqual([...r.player.audio._missingAudioAssets], []);
        assert.equal(r.player.usesLegacyIncludes, false);
        assert.ok(r.pages >= saveAt, `${scene} reached ${r.pages} pages`);
      });
    }

    for (const systemScene of [
      '_rb_titlemenu',
      '__sys_map',
      '_rb_mng_table_tennis_free_match',
      '_mng_shimaking',
    ]) {
      await t.test(`subsystem ${systemScene}`, async () => {
        const r = await bootHeadlessGame(game, files, getG00Meta, {
          entryScene: systemScene,
          maxPages: 5,
          maxCommands: 500_000,
          maxPollTicks: 500,
          timeoutMs: 15_000,
          realPageFlow: true,
        });
        assert.equal(r.runtimeError, null);
        assert.deepEqual(r.nanViolations, []);
        assert.deepEqual(r.unknownDisplayMethods, []);
        assert.equal(r.player.unhandledCommands.size, 0);
        assert.equal(r.player.unhandledProperties.size, 0);
      });
    }
  },
);
