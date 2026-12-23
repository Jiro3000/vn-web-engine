import {checkExtras} from './siglus-story-extras.mjs';
import {setTimeout as delay} from 'node:timers/promises';

export async function runStory(ctx) {
  const {
    profileCfg,
    previous,
    evaluate,
    send,
    waitUntilTitle,
    startNewGameFromTitle,
    clickAt,
    pressKey,
    inspectState,
    checkUnhandled,
    errors,
    matchControl,
  } = ctx;
  const spec = profileCfg.story;
  const title = await waitUntilTitle();
  const controls = (s) => s.buttons.filter((b) => b.hitOk).map((b) => b.dataset.siglusObject);
  console.log('Title controls', controls(title));
  if (previous) {
    return checkExtras(ctx, title);
  }
  if (
    [profileCfg.title.extraButton.objectName, spec.extras.chapterButton].some((name) =>
      controls(title).includes(name),
    )
  )
    throw new Error('Extras already open');
  if (!(await startNewGameFromTitle(title))) throw new Error('Story start failed');
  await evaluate(`(() => {
    const p = window.__runtime.currentPlayer;
    p.root.addEventListener('siglus-movie-ended', ({detail})=>window.__audit.movies.push(detail));
    const audit = window.__audit;
    audit.chapters = [];
    const command = p.command.bind(p);
    p.command = function(call) {
      if (call.scene !== audit.lastScene) {
        audit.lastScene = call.scene;
        if (/^[0-9][0-9]\\./.test(call.scene) && !call.scene.startsWith('00.')) {
          const chapter = Number(call.scene.slice(0,2));
          if (audit.chapters.at(-1)?.chapter !== chapter) audit.chapters.push({chapter, page: p.pages});
        }
      }
      return command(call);
    };
  })()`);
  let held = false;
  async function ctrl(down) {
    if (held === down) return;
    await send('Input.dispatchKeyEvent', {
      type: down ? 'keyDown' : 'keyUp',
      key: 'Control',
      code: 'ControlLeft',
      windowsVirtualKeyCode: 17,
    });
    held = down;
  }
  const start = Date.now();
  let lastLog = 0,
    lastPage = -1,
    lastChange = start,
    lastClick = 0,
    lastCount = 0;
  let seen = 0;
  const watchdog = new Set();
  while (Date.now() - start < 3 * 3600000) {
    await delay(300);
    const info = await evaluate(`(() => {
      const p = window.__runtime.currentPlayer, a = window.__audit;
      const f = a.frame();
      return {page:p.pages, waits:a.pageWaits, scene:f?.scene.name, line:f?.line, chapters:a.chapters,
        skip:p.skipping, wait:p.waitingForPage, movie:p.root.dataset.movie ?? null, cg:p.cgFlags.size,
        bgm:p.bgmListened.size, gallery:p.galleryFlags.size, sys:p.system.size,
        fatal:document.getElementById('fatal-error')?.hidden === false};
    })()`);
    const now = Date.now();
    const chapter = info.chapters.at(-1)?.chapter;
    const count = info.chapters.length;
    if (info.page !== lastPage || count !== lastCount) {
      lastPage = info.page;
      lastChange = now;
    }
    const map = info.scene === spec.mapScene;
    const returning = info.scene === profileCfg.title.scene && info.page > 0;
    if (now - lastLog > 30000 || count !== lastCount || info.fatal || errors.length > seen) {
      const s = await inspectState();
      console.log(
        'Story',
        JSON.stringify({
          ...info,
          chapters: chapter,
          elapsed: Math.round((now - start) / 1000),
          buttons: controls(s).filter(Boolean).slice(0, 22),
          errors: errors.length,
        }),
      );
      if (errors.length > seen) console.log(errors.slice(seen, seen + 3));
      seen = errors.length;
      if (info.fatal) throw new Error(s.errBanner);
      if (s.nanCount) watchdog.add('nonfinite layout at ' + info.page);
      for (const issue of s.visualIntegrityErrors) watchdog.add(issue);
      lastLog = now;
    }
    lastCount = count;
    if (returning) {
      await ctrl(false);
      console.log('Chapter sequence', JSON.stringify(info.chapters));
      if (
        info.page !== spec.pages ||
        info.waits !== spec.pages ||
        String(info.chapters.map((c) => c.chapter)) !== String(spec.chapters)
      )
        errors.push('Unexpected page count or chapter order');
      const final = await waitUntilTitle();
      checkUnhandled(final, 'story');
      console.log(
        'Completed title',
        controls(final),
        'OMVs',
        final.playingOmvs,
        'movies',
        final.moviesSeen,
        'issues',
        [...watchdog].slice(0, 10),
      );
      if (watchdog.size) errors.push('Story integrity checks failed: ' + watchdog.size);
      await delay(2000);
      return checkExtras(ctx, final);
    }
    if (now - lastChange > 300000) throw new Error('No page progression for five minutes');
    if (map || info.movie || info.scene === spec.staffRoll) {
      await ctrl(false);
      if (info.movie || info.scene === spec.staffRoll) {
        await pressKey('Enter', 'Enter', 13);
      } else if (count && now - lastClick > 2000) {
        const s = await inspectState();
        const id = spec.mapButtons[count - 1];
        const name = spec.buttonPrefix + String(id).padStart(2, '0');
        const button = matchControl(s, {objectName: name}, true);
        if (button && s.inputSampled) {
          console.log('Map', info.page, name, button.dataset.siglusButton);
          await clickAt(button.rect.cx, button.rect.cy);
          lastClick = Date.now();
        }
      }
    } else {
      if (info.wait && !info.skip && held && now - lastChange > 1000) {
        await ctrl(false);
        await pressKey('Enter', 'Enter', 13);
      }
      await ctrl(true);
    }
  }
  throw new Error('Story time limit exceeded');
}
