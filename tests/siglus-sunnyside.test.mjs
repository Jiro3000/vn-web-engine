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
import {makeG00MetaCache} from '../tools/siglus-corpus-sweep.mjs';

const profile = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-profiles/sunnyside.json', import.meta.url)),
);
const gameDir = process.env.SIGLUS_SUNNYSIDE_DIR ?? profile.gameDir;
const skip = !process.env.SIGLUS_SUNNYSIDE_DIR && !fs.existsSync(path.join(gameDir, 'Scene.pck'));
const full = process.env.SIGLUS_SUNNYSIDE_FULL === '1';

test('sunnyside release, title, nameplates and story flow', {skip}, async (t) => {
  assert.equal(
    sha256File(path.join(gameDir, 'Gameexe.dat')),
    'e50f5f92f882a12371e09d40978691279e77887a3dc27d1d95599fd557bc2d5f',
  );
  const {game, files} = await loadHeadlessGame(gameDir);
  const markers = ['scene.pck', 'gameexe.dat', 'siglusengine.exe'].map((path) => ({
    path,
    source: files.get(path),
  }));
  assert.ok(await isSiglusInstallation(markers));
  const getG00Meta = makeG00MetaCache(files);
  const bgm = readSiglusBgmTable(game.config);
  const music = new Set();
  assert.equal(
    game.saveKey,
    'siglus:fbd61056f16c4eeedc617bd1e3af407d314af40121a4616f4bcc3acbb52296de',
  );
  const audit = auditGameexeCoverage(game.config, gameDir, {
    expectedScreenSize: '1920, 1080',
    expectedMwndCount: 4,
    expectedSpaceHide: [],
  });
  assert.equal(audit.schemaCount, 333);
  const pack = game.pack;
  const {commandPaths} = auditScenePackBytecode(pack, {
    expectedSceneCount: 116,
    exactInstructions: 1_006_669,
  });
  assert.equal(commandPaths.size, 759);
  assert.equal(auditScenePackStack(pack), 1_005_000);
  const chapters = pack.sceneNames.filter((name) => /^(0[1-9]|1[0-7])\./.test(name)).sort();
  assert.equal(chapters.length, 17);
  const visited = new Set();
  const nameplates = new Set();
  const commands = new Set();
  let start = false;
  let titleMusic;
  const entries = full ? ['_start'] : ['_start', ...chapters.slice(1)];
  for (const entryScene of entries) {
    await t.test(
      entryScene === '_start' ? 'start from title' : 'chapter ' + entryScene.slice(0, 2),
      async () => {
        const epilogue = entryScene === chapters.at(-1);
        let returnedToTitle = false;
        const result = await bootHeadlessGame(game, files, getG00Meta, {
          entryScene,
          maxPages: full ? 10000 : 15,
          maxCommands: full ? 20000000 : 900000,
          maxPollTicks: 150000,
          timeoutMs: full ? 1800000 : 120000,
          realPageFlow: true,
          preferButton: ({name}) => name.startsWith('__sys_map_cbtn'),
          verifySaveAtPages: full ? new Set() : new Set([10]),
          onCommand(player, {scene, path, args}) {
            visited.add(scene);
            if (
              scene === '_menu' &&
              player.objects[0].get(11)?.name === profile.title.startButton.objectName
            )
              start = true;
            if (
              path[0] === 42 &&
              [0, 1, 2, 16, 17].includes(path[1]) &&
              typeof args[0] === 'string'
            ) {
              titleMusic ??= args[0];
              music.add(args[0].toLowerCase());
            }
            if (full && scene === '__sys_menu' && visited.has(chapters.at(-1))) {
              returnedToTitle = true;
              player.controller.abort(new Error('SWEEP_LIMIT'));
            }
            if (path.length === 1) commands.add(path[0]);
            if (path[1] === 3 && path[2] === -1) commands.add(path.join('.'));
          },
          onPageWait(player) {
            if (player.display.saveMessage().name)
              nameplates.add(player.display.messageWindowLayout.nameWakuNo);
          },
        });
        assert.equal(result.runtimeError, null);
        assert.deepEqual(result.nanViolations, []);
        assert.deepEqual(result.saveDiffFailures, []);
        assert.deepEqual(result.unknownDisplayMethods, []);
        assert.equal(result.player.unhandledCommands.size, 0);
        assert.equal(result.player.unhandledProperties.size, 0);
        assert.equal(result.player.display._missingGraphics.size, 0);
        assert.deepEqual([...result.player.audio._missingAudioAssets], []);
        if (full) {
          assert.ok(returnedToTitle, result.stoppedReason);
          assert.equal(result.pages, 7124);
        } else {
          assert.equal(result.stoppedReason, epilogue ? 'completed' : 'maxPages=15');
          assert.equal(result.pages, epilogue ? 0 : 15);
        }
      },
    );
  }
  assert.equal(start, true);
  assert.equal(titleMusic, profile.title.playedBgm);
  for (const name of music) {
    const stem = bgm.get(name)?.[1]?.split('"')[1]?.toLowerCase() ?? name;
    assert.ok(files.has(`bgm/${stem}.owp`), name);
  }
  for (const scene of ['__sys_menu', '_menu', 'app_name_window', ...chapters])
    assert.ok(visited.has(scene), scene);
  assert.ok(nameplates.has(1));
  if (full) {
    for (const frame of [11, 13, 16, 17]) assert.ok(nameplates.has(frame), String(frame));
    assert.ok(visited.has('_scenario_selection'));
    assert.ok(visited.has('_staffroll'));
  }
  for (const op of [156, '37.3.-1.0.83', '38.3.-1.0.0', '38.3.-1.0.32.-1.0.41'])
    assert.ok(commands.has(op), String(op));
});
