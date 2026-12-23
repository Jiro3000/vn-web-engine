import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';

const buttons = (state, prefix) =>
  state.buttons.filter((b) => b.hitOk && b.dataset.siglusObject?.startsWith(prefix));
const names = (state, prefix) =>
  buttons(state, prefix)
    .map((b) => b.dataset.siglusObject)
    .sort();

async function snapshot(evaluate) {
  return evaluate(`(() => {
    const p = window.__runtime.currentPlayer;
    const live = {system:[...p.system], gallery:[...p.galleryFlags], bgmtable:[...p.bgmListened], cgtable:[...p.cgFlags]};
    const stored = {};
    for (const name of Object.keys(live)) {
      const value = localStorage.getItem(p.game.saveKey + ':' + name);
      if (value !== null) stored[name] = value;
    }
    return {live,stored};
  })()`);
}

export async function checkExtras(ctx, title) {
  const {
    evaluate,
    previous,
    profileCfg,
    inspectState,
    errors,
    clickAt,
    rightClickStage,
    checkUnhandled,
    waitFor,
  } = ctx;
  const spec = profileCfg.story.extras;
  const before = await snapshot(evaluate);
  const available = names(title, '');
  console.log('Unlocked title', JSON.stringify(available), 'flags', JSON.stringify(before.live));
  for (const control of [profileCfg.title.extraButton.objectName, spec.chapterButton]) {
    if (!available.includes(control)) errors.push('Missing title button ' + control);
  }
  const flags = new Map(before.live.system);
  for (const id of spec.completedFlags)
    if (flags.get(id) !== 1) errors.push('Missing completion flag ' + id);
  for (const [key, values] of Object.entries(before.live)) {
    if (!isDeepStrictEqual(values, JSON.parse(before.stored[key] ?? '[]')))
      errors.push(key + ' differs between local storage and the player');
    if (previous && !isDeepStrictEqual(values, previous.live[key]))
      errors.push('Player did not restore ' + key);
  }
  const result = {gallery: [], music: []};
  async function ready(scene, condition = () => true) {
    const until = Date.now() + 18000;
    let s;
    do {
      await delay(180);
      s = await inspectState();
      if (s.errBanner) throw new Error(s.errBanner);
      if (s.scene === scene && s.inputSampled && condition(s)) {
        if (s.nanCount || s.visualIntegrityErrors.length) errors.push('Invalid layout in ' + scene);
        return s;
      }
    } while (Date.now() < until);
    throw new Error(
      'Expected ' + scene + ' at ' + s.scene + ':' + s.line + ' controls=' + names(s, '').join(','),
    );
  }
  async function click(s, name) {
    const b = s.buttons.find((b) => b.hitOk && b.dataset.siglusObject === name);
    if (!b) throw new Error('Button unavailable: ' + name);
    await clickAt(b.rect.cx, b.rect.cy);
  }
  try {
    await click(title, profileCfg.title.extraButton.objectName);
    let cg = await ready(spec.galleryScene, (s) => buttons(s, spec.thumbnail).length);
    for (let page = 1; page <= spec.pages; page++) {
      if (page > 1) {
        await click(cg, spec.pageButton + String(page).padStart(2, '0'));
        const last = result.gallery.at(-1);
        cg = await ready(spec.galleryScene, (s) => {
          const row = names(s, spec.thumbnail);
          return row.length && row.every((x) => !last.includes(x));
        });
      }
      result.gallery.push(names(cg, spec.thumbnail));
    }
    const slots = new Set(result.gallery.flat());
    console.log(
      'Gallery pages',
      result.gallery.map((row) => row.length),
      'unique thumbnails',
      slots.size,
    );
    if (slots.size !== spec.thumbnails) errors.push('Unexpected gallery size ' + slots.size);
    await click(cg, result.gallery.at(-1)[0]);
    await ready(spec.viewerScene);
    await rightClickStage();
    cg = await ready(spec.galleryScene, (s) => buttons(s, spec.thumbnail).length);
    await click(cg, spec.listButton);
    const music = await ready(
      spec.musicScene,
      (s) => buttons(s, spec.trackButton).length >= spec.tracks,
    );
    result.music = names(music, spec.trackButton);
    if (result.music.length !== spec.tracks)
      errors.push('Unexpected track count ' + result.music.length);
    await evaluate('window.__audit.bgmPlayback = null');
    await click(music, spec.playButton);
    if (
      !(await waitFor(
        `window.__audit.bgmPlayback?.resource === ${JSON.stringify(spec.resource)}
        && window.__audit.bgmPlayback.frames > 0 && window.__audit.bgmPlayback.rms > 0`,
        8000,
      ))
    )
      errors.push('Music replay did not start: ' + spec.resource);
    console.log(
      'Music buttons',
      result.music.length,
      'track',
      await evaluate('window.__audit.bgmPlayback?.resource'),
    );
    await click(await inspectState(), spec.listButton);
    cg = await ready(spec.galleryScene, (s) => buttons(s, spec.thumbnail).length);
    await click(cg, spec.exitButton);
    const end = await ready(profileCfg.title.scene, (s) =>
      names(s, '').includes(profileCfg.title.extraButton.objectName),
    );
    checkUnhandled(end, 'extras');
  } catch (e) {
    // A broken menu must not prevent the independent storage/restart check.
    errors.push(e.message);
  }
  if (previous && !isDeepStrictEqual(result, previous.result))
    errors.push('Extras controls changed after restart');
  return {...(await snapshot(evaluate)), result};
}
