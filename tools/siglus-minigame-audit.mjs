#!/usr/bin/env node
/**
 * Focused programmatic headless Brave audit for anemoi minigames:
 *   1. ___mng_hhp (Hebi Hebi Panic) — full entry -> support select -> ready -> active mouse/keyboard round -> pause/resume
 *   2. ___mng_urace_debug + ___mng_urace (UMA Race) — debug menu (wheel + keys), paddock -> edit deck (editbox 97.*) -> live race (keys + wheel + skill/item buttons + nested 112/113/115)
 *
 * ZERO screenshots / ZERO visual inspection — 100% programmatic DOM, hit-test,
 * frame-time, state-transition, and unhandled-opcode telemetry checks.
 *
 * Usage:
 *   node tools/siglus-minigame-audit.mjs [hhp|urace|both]
 *   SIGLUS_BENCH_DISPLAY=1 also measures rendering during each gameplay sample.
 *   SIGLUS_FRAME_BUDGET_PERCENTILE  95 (default) or 99
 *   SIGLUS_FRAME_BUDGET_BREAKDOWN=1  Include timeline events for the slowest frames
 *   SIGLUS_FRAME_BUDGET_MS requires a renderer main-thread p95 below this budget.
 */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import {mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {sha256File} from '../tests/helpers/siglus-game-suite.mjs';
import {DevToolsConnection} from './capture-browser-trace.mjs';
import {startBrowserFrameBudget} from './browser-frame-budget.mjs';
import {createStaticServer} from './serve-static.mjs';

const TARGET = process.argv[2] ?? 'both';
const PROFILE_PATH = resolve('tools/siglus-profiles/anemoi.json');
const SITE_DIR = resolve(process.env.SITE_DIR ?? 'site');
const profileCfg = JSON.parse(fs.readFileSync(PROFILE_PATH, 'utf8'));
const GAME_DIR = resolve(process.env.GAME_DIR ?? profileCfg.gameDir);

function resolveBrowserBin() {
  if (process.env.BROWSER_BIN) return process.env.BROWSER_BIN;
  for (const candidate of [
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find Brave or Chrome; set BROWSER_BIN');
}

function findCI(dir, lower) {
  if (!fs.existsSync(dir)) return undefined;
  const hit = fs.readdirSync(dir).find((n) => !n.startsWith('._') && n.toLowerCase() === lower);
  return hit ? join(dir, hit) : undefined;
}

const SAVE_KEY = 'siglus:' + sha256File(findCI(GAME_DIR, 'scene.pck'));
const BROWSER_BIN = resolveBrowserBin();

async function runMinigameSession(mode) {
  const tmpProfile = await mkdtemp(join(tmpdir(), `siglus-mng-${mode}-`));
  const server = await createStaticServer({root: SITE_DIR});
  let child;
  let cdp;
  const errors = [];
  const warnings = [];
  const report = {mode, scenesVisited: [], steps: [], frameStats: {}, errors, warnings};

  try {
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', done);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;

    child = spawn(
      resolve(BROWSER_BIN),
      [
        '--headless=new',
        '--window-size=1280,800',
        '--incognito',
        '--mute-audio',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--autoplay-policy=no-user-gesture-required',
        '--remote-debugging-port=0',
        '--user-data-dir=' + tmpProfile,
        '--no-first-run',
        '--no-default-browser-check',
        'about:blank',
      ],
      {stdio: ['ignore', 'ignore', 'pipe']},
    );

    const endpoint = await new Promise((done, reject) => {
      let stderr = '';
      const timer = setTimeout(() => reject(new Error('Browser startup timed out')), 25000);
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-8192);
        const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          done(m[1]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited ${code}\n${stderr}`));
      });
    });

    cdp = await DevToolsConnection.connect(endpoint);
    const {targetId} = await cdp.command('Target.createTarget', {url: `${origin}/siglus.html?siglus-trace`});
    const {sessionId} = await cdp.command('Target.attachToTarget', {targetId, flatten: true});
    const send = (method, params) => cdp.command(method, params, sessionId);
    await send('Page.bringToFront');

    cdp.on('event', ({method, params}) => {
      if (method === 'Runtime.exceptionThrown') {
        errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      } else if (method === 'Runtime.consoleAPICalled') {
        const msg = params.args.map((a) => a.description ?? a.value ?? '').join(' ');
        if (params.type === 'error') errors.push(`[console.error] ${msg}`);
        else if (params.type === 'warning') warnings.push(`[warn] ${msg}`);
      } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
        errors.push(`[log.error] ${params.entry.text}`);
      }
    });

    for (const domain of ['Page', 'DOM', 'Runtime', 'Log']) await send(domain + '.enable');
    await send('Emulation.setFocusEmulationEnabled', {enabled: true});

    const evaluate = async (expression) => {
      const {result, exceptionDetails} = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value;
    };

    const startFrameSample = async () => {
      const budget = process.env.SIGLUS_FRAME_BUDGET_MS;
      const finishBudget = budget === undefined
        ? undefined
        : await startBrowserFrameBudget(
          cdp, evaluate, Number(budget), Number(process.env.SIGLUS_FRAME_BUDGET_PERCENTILE ?? 95),
          process.env.SIGLUS_FRAME_BUDGET_BREAKDOWN === '1',
        );
      await evaluate('window.__mng.startRaf()');
      return async () => {
        const stats = await evaluate('window.__mng.stopRaf()');
        if (finishBudget) {
          const result = await finishBudget();
          stats.rendererBudget = result;
          if (!result.passed)
            errors.push(`[${mode}] Renderer frame work p${result.budgetPercentile} ${result[`rendererWorkP${result.budgetPercentile}Ms`]} ms must be below ${result.budgetMs} ms`);
        }
        return stats;
      };
    };

    const waitFor = async (expr, timeoutMs = 40000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(`Boolean(${expr})`)) return true;
        const fatal = await evaluate(`(() => {
          const b = document.getElementById('fatal-error');
          return b && !b.hidden ? b.textContent : '';
        })()`);
        if (fatal) throw new Error(fatal);
        await delay(100);
      }
      return false;
    };

    const moveMouse = async (x, y, buttons = 0) => {
      await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: Math.round(x), y: Math.round(y), buttons});
    };
    const clickAt = async (x, y, hold = 55) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: rx, y: ry});
      await delay(40);
      await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: rx, y: ry, button: 'left', clickCount: 1});
      await delay(hold);
      await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: rx, y: ry, button: 'left', clickCount: 1});
    };
    const rightClickStage = async () => {
      const pt = await evaluate(`(() => {
        const s = document.getElementById('siglus-surface')?.firstElementChild;
        const r = s.getBoundingClientRect();
        return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
      })()`);
      await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: pt.x, y: pt.y});
      await delay(30);
      await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: pt.x, y: pt.y, button: 'right', clickCount: 1});
      await delay(50);
      await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: pt.x, y: pt.y, button: 'right', clickCount: 1});
    };
    const wheelStage = async (deltaY) => {
      const pt = await evaluate(`(() => {
        const r = document.getElementById('siglus-surface').firstElementChild.getBoundingClientRect();
        return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};
      })()`);
      await send('Input.dispatchMouseEvent', {type: 'mouseWheel', x: pt.x, y: pt.y, deltaX: 0, deltaY});
    };
    const pressKey = async (key, code, vk, holdMs = 55) => {
      await send('Input.dispatchKeyEvent', {type: 'keyDown', key, code, windowsVirtualKeyCode: vk});
      await delay(holdMs);
      await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, windowsVirtualKeyCode: vk});
    };

    // Load anemoi directory
    if (!(await waitFor("typeof document.querySelector('#files')?.onchange === 'function'"))) {
      throw new Error('Installation input handler did not initialize');
    }
    const {root: doc} = await send('DOM.getDocument', {depth: -1, pierce: true});
    const {nodeId} = await send('DOM.querySelector', {nodeId: doc.nodeId, selector: '#files'});
    await send('DOM.setFileInputFiles', {nodeId, files: [GAME_DIR]});
    if (!(await waitFor("document.querySelector('#play')?.disabled === false", 180000))) {
      throw new Error('Play button never enabled');
    }

    let runtimePath;
    for (const name of await readdir(join(SITE_DIR, 'assets'))) {
      if (
        name.startsWith('siglus-') &&
        name.endsWith('.js') &&
        /export\s*\{[^}]*\bcurrentPlayer\b/.test(await readFile(join(SITE_DIR, 'assets', name), 'utf8'))
      ) {
        runtimePath = '/assets/' + name;
        break;
      }
    }
    if (!runtimePath) throw new Error('Could not find siglus runtime chunk');
    await evaluate(`import(${JSON.stringify(origin + runtimePath)}).then(m => { window.__runtime = m; })`);

    await evaluate(`(() => {
      const k = ${JSON.stringify(SAVE_KEY)};
      localStorage.setItem(k + ':gallery', JSON.stringify([[0, 1]]));
      localStorage.setItem(k + ':options', JSON.stringify({SKIP_UNREAD_MESSAGE_ONOFF: true}));
      window.__siglusObserve = {commands: new Set(), properties: new Set(), gameexe: new Set()};
    })()`);

    const playPt = await evaluate(`(() => {
      const r = document.getElementById('play').getBoundingClientRect();
      return {x: r.left + r.width / 2, y: r.top + r.height / 2};
    })()`);
    await clickAt(playPt.x, playPt.y);
    if (!(await waitFor('Boolean(window.__runtime?.currentPlayer?.vm)', 90000))) {
      throw new Error('currentPlayer.vm did not initialize');
    }

    // Install telemetry + scene-jump helper + rAF frame timer
    await evaluate(`(() => {
      const p = window.__runtime.currentPlayer;
      window.__mng = {
        scenes: [],
        sceneSet: new Set(),
        pendingJump: null,
        unhandledCommands: [],
        unhandledProperties: [],
        frameDeltas: [],
        rafActive: false,
        rafLast: 0,
      };
      const origCmd = p.command.bind(p);
      p.command = async function(call) {
        if (window.__mng.pendingJump && !p.tickingFrameActions) {
          const {scene, entry} = window.__mng.pendingJump;
          window.__mng.pendingJump = null;
          p.vm.returnToMenu(scene, entry);
        }
        const res = await origCmd(call);
        if (res === undefined && !call.name && call.path.length > 0 && call.path[0] < 0x10000) {
          window.__mng.unhandledCommands.push(call.path.join('.'));
        }
        return res;
      };
      p.root.addEventListener('siglus-tag', ({detail}) => {
        if (detail?.scene && !window.__mng.sceneSet.has(detail.scene)) {
          window.__mng.sceneSet.add(detail.scene);
          window.__mng.scenes.push(detail.scene);
        }
      });
      const renderCosts = {};
      if (${process.env.SIGLUS_BENCH_DISPLAY === '1'}) {
        for (const [owner, name] of [
          [p, 'renderObjects'],
          [p.display, 'drawObjects'],
          [p.display, 'updateStageObjectPositions'],
          [p.display, 'updateSystemObjectPositions'],
        ]) {
          const original = owner[name];
          owner[name] = function (...args) {
            if (!window.__mng.rafActive) return original.apply(this, args);
            const metric = renderCosts[name] ??= {calls: 0, ms: 0, handled: 0};
            metric.calls++;
            const start = performance.now();
            const result = original.apply(this, args);
            const record = () => { metric.ms += performance.now() - start; };
            if (result instanceof Promise) return result.finally(record);
            if (result === true) metric.handled++;
            record();
            return result;
          };
        }
      }
      window.__mng.startRaf = () => {
        for (const name of Object.keys(renderCosts)) delete renderCosts[name];
        window.__mng.frameDeltas = [];
        window.__mng.rafActive = true;
        window.__mng.rafLast = performance.now();
        const tick = (now) => {
          if (!window.__mng.rafActive) return;
          window.__mng.frameDeltas.push(now - window.__mng.rafLast);
          window.__mng.rafLast = now;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      };
      window.__mng.stopRaf = () => {
        window.__mng.rafActive = false;
        const d = window.__mng.frameDeltas.slice(1); // skip first startup delta
        if (!d.length) return {count: 0, avgMs: 0, p95Ms: 0, maxMs: 0, over50ms: 0};
        const sorted = [...d].sort((a, b) => a - b);
        const sum = d.reduce((s, x) => s + x, 0);
        return {
          count: d.length,
          avgMs: Number((sum / d.length).toFixed(2)),
          p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)),
          maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
          over50ms: d.filter(x => x > 50).length,
          ...(Object.keys(renderCosts).length ? {renderCosts} : {}),
        };
      };
      window.__mng.snapshot = () => {
        const vm = p.vm;
        const rawFrame = vm?.frames?.at(-1);
        const frame = rawFrame && (vm.sceneJumps?.get(rawFrame) ?? rawFrame);
        const stack = (vm?.frames ?? []).map(f => (vm.sceneJumps?.get(f) ?? f)?.scene?.name);
        const stage = document.getElementById('siglus-surface')?.firstElementChild;
        const stageRect = stage?.getBoundingClientRect();
        const buttons = [...document.querySelectorAll('button[data-siglus-button]')].map(btn => {
          const r = btn.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const hitEl = r.width > 1 && r.height > 1 ? document.elementFromPoint(cx, cy) : null;
          const hitMatches = Boolean(hitEl && (hitEl === btn || btn.contains(hitEl) || hitEl.closest('button[data-siglus-button]') === btn));
          return {
            id: Number(btn.dataset.siglusButton),
            group: Number(btn.dataset.siglusGroup),
            obj: btn.dataset.siglusObject ?? btn.querySelector('[data-siglus-object]')?.dataset.siglusObject ?? '',
            text: btn.textContent?.trim()?.slice(0, 32) ?? '',
            inert: Boolean(btn.inert || btn.closest('[inert]')),
            disabled: Boolean(btn.disabled),
            w: Math.round(r.width),
            h: Math.round(r.height),
            cx: Math.round(cx),
            cy: Math.round(cy),
            hitOk: hitMatches,
          };
        }).filter(b => b.w > 1 && b.h > 1);
        const objects = [...document.querySelectorAll('[data-siglus-object]')].map(el => {
          const r = el.getBoundingClientRect();
          return {
            name: el.dataset.siglusObject,
            x: Math.round(r.left),
            y: Math.round(r.top),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        });
        const inputs = [...document.querySelectorAll('input[type="text"]')].map(inp => {
          const r = inp.getBoundingClientRect();
          return {value: inp.value, w: Math.round(r.width), h: Math.round(r.height), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2)};
        });
        const stageObjs = [];
        const walkObjs = (map, prefix = '') => {
          if (!map) return;
          for (const [id, obj] of map.entries()) {
            const pth = prefix ? prefix + '.' + id : String(id);
            stageObjs.push({
              id: pth,
              name: obj.name ?? '',
              x: obj.x ?? 0,
              y: obj.y ?? 0,
              vis: Boolean(obj.visible),
              pat: obj.pattern ?? 0,
              num: obj.number?.value ?? null,
              btn: obj.button ? {id: obj.button.id, group: obj.button.group} : null,
              hasRepEve: Boolean(obj.offsetEvents?.x?.size || obj.offsetEvents?.y?.size),
              hasText: Boolean(obj.text?.value),
            });
            if (obj.children?.size) walkObjs(obj.children, pth);
          }
        };
        walkObjs(p.objects?.[0]);
        walkObjs(p.objects?.[1], 'back');
        walkObjs(p.modalFrontObjects, 'modal');
        walkObjs(p.systemObjects, 'sys');
        walkObjs(p.systemFrontObjects, 'sysf');
        return {
          scene: frame?.scene?.name ?? null,
          line: frame?.line ?? 0,
          stack,
          activeGroups: [...(p.activeGroups ?? [])],
          frameActions: [...(p.frameActions?.entries() ?? [])].map(([k, a]) => ({key: k, cmd: a.command, scene: a.scene})),
          excall: Boolean(p.excallAllocated),
          systemCall: Boolean(p.systemCallActive),
          buttonCount: buttons.length,
          activeButtons: buttons.filter(b => !b.inert && !b.disabled),
          allButtons: buttons.slice(0, 30),
          objectCount: objects.length,
          stageObjCount: stageObjs.length,
          stageBtnObjs: stageObjs.filter(o => o.btn).slice(0, 40),
          stageRepEveCount: stageObjs.filter(o => o.hasRepEve).length,
          stageObjStateMap: Object.fromEntries(stageObjs.map(o => [o.id, [o.x, o.y, o.vis ? 1 : 0, o.pat, o.num].join(',')])),
          stageObjSample: stageObjs.filter(o => o.vis).slice(0, 30),
          objectNames: [...new Set(objects.map(o => o.name))].slice(0, 40),
          objectsSample: objects.slice(0, 20),
          inputs,
          stageRect: stageRect ? {left: Math.round(stageRect.left), top: Math.round(stageRect.top), width: Math.round(stageRect.width), height: Math.round(stageRect.height)} : null,
        };
      };
      window.__mng.jumpTo = (scene, entry = 0) => {
        window.__mng.pendingJump = {scene, entry};
        p.decisionReady?.();
        p.wait?.(6);
      };
    })()`);

    // Wait until title menu is ready (or first interactive scene)
    const booted = await waitFor(
      "['__sys_menu', '010_プロローグ0701'].includes(window.__mng.snapshot().scene)",
      60000,
    );
    if (!booted) {
      // Advance past splash if still on intro
      for (let i = 0; i < 6; i++) {
        const s = await evaluate('window.__mng.snapshot()');
        if (s.scene === '__sys_menu') break;
        if (s.stageRect) await clickAt(s.stageRect.left + s.stageRect.width / 2, s.stageRect.top + s.stageRect.height / 2);
        await delay(500);
      }
    }
    const initSnap = await evaluate('window.__mng.snapshot()');
    console.log(`[${mode}] Booted at scene=${initSnap.scene} (buttons=${initSnap.buttonCount})`);

    const jumpAndWait = async (scene, entry, expectPrefix, timeoutMs = 20000) => {
      await evaluate(`window.__mng.jumpTo(${JSON.stringify(scene)}, ${entry})`);
      // Nudge if waiting on page/input
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const fatal = await evaluate(`document.getElementById('fatal-error')?.hidden === false ? document.getElementById('fatal-error').textContent : ''`);
        if (fatal) throw new Error(`Fatal error during jump to ${scene}:z${entry}: ${fatal}; errors=${JSON.stringify(errors)}`);
        const hasPlayer = await evaluate('Boolean(window.__runtime?.currentPlayer)');
        if (!hasPlayer) throw new Error(`currentPlayer became null during jump to ${scene}:z${entry}; errors=${JSON.stringify(errors)}`);
        const snap = await evaluate('window.__mng.snapshot()');
        if (
          (snap.scene && snap.scene.startsWith(expectPrefix)) ||
          snap.stack.some((s) => s && s.startsWith(expectPrefix))
        ) {
          return snap;
        }
        await evaluate('window.__runtime?.currentPlayer?.decisionReady?.(); window.__runtime?.currentPlayer?.wait?.(6);');
        if (Date.now() - start > 400 && snap.stageRect) {
          await pressKey('Enter', 'Enter', 13, 25);
        }
        await delay(120);
      }
      const last = await evaluate('window.__mng.snapshot()');
      throw new Error(`Jump to ${scene}:z${entry} timed out; stuck at ${last.scene}:${last.line} stack=${JSON.stringify(last.stack)}`);
    };

    const findBtn = (snap, pred) => snap.activeButtons.find(pred) ?? snap.allButtons.find(pred);
    const triggerStageBtn = async (btnObj) => {
      const fatal = await evaluate(`document.getElementById('fatal-error')?.hidden === false ? document.getElementById('fatal-error').textContent : ''`);
      if (fatal) throw new Error(`Fatal error before triggerStageBtn: ${fatal}; errors=${JSON.stringify(errors)}`);
      await evaluate(`(() => {
        const p = window.__runtime.currentPlayer;
        if (!p) throw new Error('currentPlayer is null');
        p.choose({id: ${btnObj.btn.id}, group: ${btnObj.btn.group}});
      })()`);
    };

    if (mode === 'hhp') {
      // === HEBI HEBI PANIC AUDIT ===
      // z01 is the minigame launcher (z00 plays story intro 101_ヘビヘビパニック0001 first)
      let snap = await jumpAndWait('___mng_hhp', 1, '___mng_hhp');
      await delay(900);
      snap = await evaluate('window.__mng.snapshot()');
      report.steps.push({step: 'hhp_entry', scene: snap.scene, activeButtons: snap.activeButtons.length, stageObjs: snap.stageObjCount, stageBtnObjs: snap.stageBtnObjs.length});
      console.log('[hhp] Entry:', snap.scene, 'domBtns:', snap.activeButtons.length, 'stageObjs:', snap.stageObjCount, 'stageBtns:', snap.stageBtnObjs.map(b => `${b.btn.group}:${b.btn.id}:${b.name}`));

      // Advance through support select / ready / popup screens until active gameplay (___mng_hhp).
      for (let guard = 0; guard < 12; guard++) {
        snap = await evaluate('window.__mng.snapshot()');
        if (snap.scene === '___mng_hhp' && snap.stageObjCount > 5 && snap.stageBtnObjs.some(b => /pause_btn|skill_btn/i.test(b.name))) {
          break;
        }
        const startBtn = findBtn(snap, b => /start_btn|ready_ok_btn|ok_btn|yes/i.test(b.obj) && !b.inert && !b.disabled);
        const charaBtn = findBtn(snap, b => /chara_btn/i.test(b.obj) && !b.inert && !b.disabled);
        const anyDomBtn = snap.activeButtons.find(b => b.hitOk) ?? snap.activeButtons[0];
        if (snap.scene === '___mng_hhp_flow_support_select' && charaBtn && guard === 0) {
          await clickAt(charaBtn.cx, charaBtn.cy);
          await delay(400);
          continue;
        }
        if (startBtn) {
          console.log(`[hhp] Clicking DOM ${startBtn.obj} (${startBtn.cx},${startBtn.cy}) hitOk=${startBtn.hitOk} in ${snap.scene}`);
          await clickAt(startBtn.cx, startBtn.cy);
        } else if (anyDomBtn) {
          console.log(`[hhp] Clicking DOM btn id=${anyDomBtn.id} obj=${anyDomBtn.obj} in ${snap.scene}`);
          await clickAt(anyDomBtn.cx, anyDomBtn.cy);
        } else {
          // If v1.1 retail lacks __mng_hp_*.g00 sprites, DOM button size is 0x0; drive registered objbtngroup button directly!
          const stStart = snap.stageBtnObjs.find(b => /start_btn|ready_ok_btn|ok_btn/i.test(b.name) && snap.activeGroups.includes(b.btn.group));
          const stChara = snap.stageBtnObjs.find(b => /chara_btn/i.test(b.name) && snap.activeGroups.includes(b.btn.group));
          const stAny = snap.stageBtnObjs.find(b => snap.activeGroups.includes(b.btn.group));
          if (snap.scene === '___mng_hhp_flow_support_select' && stChara && guard === 0) {
            console.log(`[hhp] Selecting stage button ${stChara.name} (${stChara.btn.group}:${stChara.btn.id}) in ${snap.scene}`);
            await triggerStageBtn(stChara);
            await delay(400);
            continue;
          }
          if (stStart) {
            console.log(`[hhp] Triggering stage button ${stStart.name} (${stStart.btn.group}:${stStart.btn.id}) in ${snap.scene}`);
            await triggerStageBtn(stStart);
          } else if (stAny) {
            console.log(`[hhp] Triggering fallback stage button ${stAny.name} (${stAny.btn.group}:${stAny.btn.id}) in ${snap.scene}`);
            await triggerStageBtn(stAny);
          } else if (snap.stageRect) {
            await clickAt(snap.stageRect.left + snap.stageRect.width / 2, snap.stageRect.top + snap.stageRect.height / 2);
          }
        }
        await delay(650);
      }

      const prePlay = await evaluate('window.__mng.snapshot()');
      const inputEnabled = prePlay.stageBtnObjs.some(
        (b) => /pause_btn|skill_btn/i.test(b.name) && prePlay.activeGroups.includes(b.btn.group),
      );
      console.log('[hhp] Active gameplay state:', prePlay.scene, 'domObjs:', prePlay.objectCount, 'stageObjs:', prePlay.stageObjCount, 'groups:', prePlay.activeGroups, 'FAs:', prePlay.frameActions.map(f => f.cmd));
      report.steps.push({step: 'hhp_gameplay_start', scene: prePlay.scene, inputEnabled, domObjs: prePlay.objectCount, stageObjs: prePlay.stageObjCount, stageBtnCount: prePlay.stageBtnObjs.length, activeGroups: prePlay.activeGroups, frameActions: prePlay.frameActions});

      // Drive active gameplay for ~3.5 seconds with mouse aim + firing sweeps + keyboard inputs while measuring rAF frame timing!
      const finishFrameSample = await startFrameSample();
      const r = prePlay.stageRect;
      const beforeMap = await evaluate('window.__mng.snapshot().stageObjStateMap');
      for (let wave = 0; wave < 10; wave++) {
        const tx = r.left + r.width * (0.2 + ((wave * 17) % 60) / 100);
        const ty = r.top + r.height * (0.25 + ((wave * 23) % 55) / 100);
        await moveMouse(tx, ty);
        await delay(50);
        await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: Math.round(tx), y: Math.round(ty), button: 'left', clickCount: 1});
        for (let s = 1; s <= 3; s++) {
          await moveMouse(tx + s * 28, ty + (s % 2 === 0 ? -18 : 18), 1);
          await delay(45);
        }
        await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: Math.round(tx + 84), y: Math.round(ty), button: 'left', clickCount: 1});
        await delay(75);
      }
      await pressKey(' ', 'Space', 32, 60);
      await pressKey('2', 'Digit2', 50, 50);
      const rafStats = await finishFrameSample();
      const midPlay = await evaluate('window.__mng.snapshot()');
      report.frameStats.hhpGameplay = rafStats;

      // Test pause button (DOM or stage button) if still running
      const hasPlayerMid = await evaluate('Boolean(window.__runtime?.currentPlayer)');
      const pauseDomBtn = hasPlayerMid ? findBtn(midPlay, b => /pause_btn/i.test(b.obj)) : null;
      const pauseStageBtn = hasPlayerMid ? midPlay.stageBtnObjs.find(b => /pause_btn/i.test(b.name)) : null;
      let pauseTested = false;
      if (pauseDomBtn || pauseStageBtn) {
        if (pauseDomBtn) await clickAt(pauseDomBtn.cx, pauseDomBtn.cy);
        else await triggerStageBtn(pauseStageBtn);
        await delay(500);
        const pausedSnap = await evaluate('window.__mng.snapshot()');
        console.log('[hhp] After pause:', pausedSnap.scene, 'stageBtns:', pausedSnap.stageBtnObjs.length);
        pauseTested = pausedSnap.scene === '___mng_hhp_flow_pause' || pausedSnap.stack.includes('___mng_hhp_flow_pause');
        report.steps.push({step: 'hhp_pause', scene: pausedSnap.scene, pauseTested});
        await rightClickStage();
        await delay(450);
      }

      const afterMap = midPlay.stageObjStateMap;
      let mutatedObjs = 0;
      for (const k of new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])) {
        if (beforeMap[k] !== afterMap[k]) mutatedObjs++;
      }
      report.steps.push({
        step: 'hhp_gameplay_after',
        scene: midPlay.scene,
        stageObjs: midPlay.stageObjCount,
        mutatedObjs,
        pauseTested,
        rafStats,
      });
      console.log('[hhp] Frame stats:', rafStats, 'inputEnabledAtStart:', inputEnabled, 'mutatedObjs:', mutatedObjs, 'pauseTested:', pauseTested);
    }

    if (mode === 'urace') {
      // === UMA RACE LIVE FLOWS + DEBUG MENU AUDIT ===
      // 1. Test ___mng_urace_flow_barn (and rename editbox 97.*)
      let barnSnap = await jumpAndWait('___mng_urace_flow_barn', 0, '___mng_urace_flow_barn');
      await delay(700);
      barnSnap = await evaluate('window.__mng.snapshot()');
      console.log('[urace] Barn:', barnSnap.scene, 'stageObjs:', barnSnap.stageObjCount, 'stageBtns:', barnSnap.stageBtnObjs.slice(0, 8).map(b => `${b.btn.group}:${b.btn.id}:${b.name}`), 'inputs:', barnSnap.inputs.length);
      report.steps.push({step: 'urace_barn', scene: barnSnap.scene, stageObjs: barnSnap.stageObjCount, stageBtnCount: barnSnap.stageBtnObjs.length, inputs: barnSnap.inputs.length});
      // Try opening rename dialog (triggers editbox 97.-1.0.*) if a rename button is present
      const stRenameBtn = barnSnap.stageBtnObjs.find(b => /rename|name_btn/i.test(b.name) && barnSnap.activeGroups.includes(b.btn.group));
      if (stRenameBtn) {
        await triggerStageBtn(stRenameBtn);
        await delay(500);
        const renameSnap = await evaluate('window.__mng.snapshot()');
        console.log('[urace] Barn rename:', renameSnap.scene, 'inputs:', renameSnap.inputs.length);
        report.steps.push({step: 'urace_barn_rename', scene: renameSnap.scene, inputs: renameSnap.inputs.length});
        await rightClickStage();
        await delay(300);
      }

      // 3. Test ___mng_urace_flow_paddock (sub-scene: verify objects/buttons, then jump directly to race before paddock returns)
      let urSnap = await jumpAndWait('___mng_urace_flow_paddock', 0, '___mng_urace_flow_paddock');
      await delay(800);
      urSnap = await evaluate('window.__mng.snapshot()');
      console.log('[urace] Paddock:', urSnap.scene, 'stageObjs:', urSnap.stageObjCount, 'stageBtns:', urSnap.stageBtnObjs.slice(0, 8).map(b => `${b.btn.group}:${b.btn.id}:${b.name}`));
      report.steps.push({step: 'urace_paddock_entry', scene: urSnap.scene, stageObjs: urSnap.stageObjCount, stageBtnCount: urSnap.stageBtnObjs.length});

      // 4. Jump directly into ___mng_urace_flow_race:z0 and drive an active race!
      console.log('[urace] Jumping directly to ___mng_urace_flow_race:z0');
      urSnap = await jumpAndWait('___mng_urace_flow_race', 0, '___mng_urace_flow_race');
      await delay(900);
      urSnap = await evaluate('window.__mng.snapshot()');

      console.log('[urace] Active race state:', urSnap.scene, 'stageObjs:', urSnap.stageObjCount, 'repEve:', urSnap.stageRepEveCount, 'FAs:', urSnap.frameActions.map(f => f.cmd));
      report.steps.push({
        step: 'urace_race_start',
        scene: urSnap.scene,
        stageObjs: urSnap.stageObjCount,
        stageRepEveCount: urSnap.stageRepEveCount,
        activeGroups: urSnap.activeGroups,
        frameActions: urSnap.frameActions,
      });

      // Drive active UMA race for ~4 seconds with keyboard keys (Up/Down/W/S/H/J/R/Y), mouse wheel (46.5), and skill/item buttons!
      const finishFrameSample = await startFrameSample();
      const beforeRaceMap = await evaluate('window.__mng.snapshot().stageObjStateMap');
      if (urSnap.stageRect) {
        await clickAt(urSnap.stageRect.left + urSnap.stageRect.width / 2, urSnap.stageRect.top + urSnap.stageRect.height / 2);
      }
      await delay(350);

      const raceKeys = [
        ['ArrowUp', 'ArrowUp', 38],
        ['ArrowDown', 'ArrowDown', 40],
        ['w', 'KeyW', 87],
        ['s', 'KeyS', 83],
        ['h', 'KeyH', 72],
        ['j', 'KeyJ', 74],
        ['y', 'KeyY', 89],
        ['r', 'KeyR', 82],
      ];
      for (let round = 0; round < 3; round++) {
        for (const [key, code, vk] of raceKeys) {
          await pressKey(key, code, vk, 45);
          await delay(75);
        }
        await wheelStage(round % 2 === 0 ? 120 : -120);
        await delay(120);
        const liveSnap = await evaluate('window.__mng.snapshot()');
        const skillOrItem = findBtn(liveSnap, b => /skill_btn|item_btn/i.test(b.obj) && b.hitOk);
        const stSkill = liveSnap.stageBtnObjs.find(b => /skill_btn|item_btn/i.test(b.name) && liveSnap.activeGroups.includes(b.btn.group));
        if (skillOrItem) {
          await clickAt(skillOrItem.cx, skillOrItem.cy);
          await delay(120);
        } else if (stSkill) {
          await triggerStageBtn(stSkill);
          await delay(120);
        }
      }
      const rafStats = await finishFrameSample();
      const afterRace = await evaluate('window.__mng.snapshot()');
      report.frameStats.uraceRace = rafStats;
      let raceMutatedObjs = 0;
      for (const k of new Set([...Object.keys(beforeRaceMap), ...Object.keys(afterRace.stageObjStateMap)])) {
        if (beforeRaceMap[k] !== afterRace.stageObjStateMap[k]) raceMutatedObjs++;
      }
      report.steps.push({
        step: 'urace_race_after',
        scene: afterRace.scene,
        stageObjs: afterRace.stageObjCount,
        stageRepEveCount: afterRace.stageRepEveCount,
        frameActions: afterRace.frameActions,
        raceMutatedObjs,
        rafStats,
      });
      console.log('[urace] Race frame stats:', rafStats, 'raceMutatedObjs:', raceMutatedObjs, 'stageObjs:', afterRace.stageObjCount, 'repEve:', afterRace.stageRepEveCount, 'FAs:', afterRace.frameActions.map(f => f.cmd));

      // 4. Test ___mng_urace_debug (mouse.wheel 46.5, key[vk] 24.-1.*, EXCALL buttons with real DOM hitboxes)
      let dbgSnap = await jumpAndWait('___mng_urace_debug', 0, '___mng_urace_debug');
      await delay(700);
      dbgSnap = await evaluate('window.__mng.snapshot()');
      console.log('[urace] Debug menu:', dbgSnap.scene, 'excall:', dbgSnap.excall, 'buttons:', dbgSnap.activeButtons.length, 'hitOk:', dbgSnap.activeButtons.filter(b => b.hitOk).length, 'groups:', dbgSnap.activeGroups);
      report.steps.push({step: 'urace_debug_entry', scene: dbgSnap.scene, excall: dbgSnap.excall, buttons: dbgSnap.activeButtons.length, hitOkCount: dbgSnap.activeButtons.filter(b => b.hitOk).length});
      await wheelStage(120);
      await delay(150);
      await wheelStage(-120);
      await delay(150);
      await pressKey('1', 'Digit1', 49, 50);
      await delay(150);
      const dbgBtn = dbgSnap.activeButtons.find(b => b.hitOk);
      if (dbgBtn) {
        await clickAt(dbgBtn.cx, dbgBtn.cy);
        await delay(400);
      }
      const afterDbgClick = await evaluate('window.__mng.snapshot()');
      console.log('[urace] Debug after click:', afterDbgClick.scene, 'buttons:', afterDbgClick.activeButtons.length, 'hitOk:', afterDbgClick.activeButtons.filter(b => b.hitOk).length);
      report.steps.push({step: 'urace_debug_interact', scene: afterDbgClick.scene, buttons: afterDbgClick.activeButtons.length, hitOkCount: afterDbgClick.activeButtons.filter(b => b.hitOk).length});
    }

    if (mode === 'kyplay') {
      // === SHIPPED ON-DISK MINIGAMES (102_小詠play05ミニゲーム & 102_小詠play07ミニゲーム) ===
      for (const sceneName of ['102_小詠play05ミニゲーム', '102_小詠play07ミニゲーム']) {
        let kSnap = await jumpAndWait(sceneName, 0, sceneName);
        await delay(700);
        // Click through description/intro overlay to reach active buttons
        for (let i = 0; i < 4; i++) {
          kSnap = await evaluate('window.__mng.snapshot()');
          if (kSnap.activeButtons.length > 0) break;
          if (kSnap.stageRect) await clickAt(kSnap.stageRect.left + kSnap.stageRect.width / 2, kSnap.stageRect.top + kSnap.stageRect.height / 2);
          await delay(450);
        }
        const finishFrameSample = await startFrameSample();
        const beforeK = await evaluate('window.__mng.snapshot()');
        const hitOkBtns = beforeK.activeButtons.filter(b => b.hitOk);
        if (hitOkBtns.length > 0) {
          for (let i = 0; i < Math.min(4, hitOkBtns.length); i++) {
            await clickAt(hitOkBtns[i].cx, hitOkBtns[i].cy);
            await delay(250);
          }
        } else {
          // Drive keyboard / stage clicks for ~1s when minigame uses direct click/key input
          for (let i = 0; i < 4; i++) {
            await pressKey('ArrowRight', 'ArrowRight', 39, 40);
            if (beforeK.stageRect) await clickAt(beforeK.stageRect.left + beforeK.stageRect.width / 2, beforeK.stageRect.top + beforeK.stageRect.height / 2);
            await delay(200);
          }
        }
        const kRaf = await finishFrameSample();
        const afterK = await evaluate('window.__mng.snapshot()');
        report.frameStats[sceneName] = kRaf;
        report.steps.push({
          step: sceneName,
          domObjects: beforeK.objectCount,
          activeButtons: beforeK.activeButtons.length,
          hitOkButtons: hitOkBtns.length,
          rafStats: kRaf,
          afterScene: afterK.scene,
        });
        console.log(`[kyplay] ${sceneName}: domObjs=${beforeK.objectCount} btns=${beforeK.activeButtons.length} hitOk=${hitOkBtns.length} raf=${JSON.stringify(kRaf)}`);
      }
    }

    // Collect telemetry & merge into SIGLUS_OBSERVE_OUT if requested
    const telemetry = await evaluate(`(() => ({
      scenes: window.__mng.scenes,
      unhandledCommands: window.__mng.unhandledCommands,
      unhandledProperties: window.__mng.unhandledProperties,
      observed: window.__siglusObserve ? {
        commands: [...window.__siglusObserve.commands],
        properties: [...window.__siglusObserve.properties],
        gameexe: [...window.__siglusObserve.gameexe],
      } : null,
    }))()`);

    report.scenesVisited = telemetry.scenes;
    report.unhandledCommands = telemetry.unhandledCommands;
    report.unhandledProperties = telemetry.unhandledProperties;
    report.observedCounts = telemetry.observed
      ? {
          commands: telemetry.observed.commands.length,
          properties: telemetry.observed.properties.length,
          gameexe: telemetry.observed.gameexe.length,
        }
      : null;

    if (process.env.SIGLUS_OBSERVE_OUT && telemetry.observed && errors.length === 0) {
      const outPath = resolve(process.env.SIGLUS_OBSERVE_OUT);
      const doc = fs.existsSync(outPath)
        ? JSON.parse(fs.readFileSync(outPath, 'utf8'))
        : {schema: 'siglus-browser-observed/v1', generatedAt: null, runs: {}, commands: {}, properties: {}, gameexe: {}};
      doc.generatedAt = new Date().toISOString();
      const runKey = `anemoi:minigame:${mode}`;
      doc.runs[runKey] = {
        game: 'anemoi',
        mode: `minigame:${mode}`,
        recordedAt: doc.generatedAt,
        commandsCount: telemetry.observed.commands.length,
        propertiesCount: telemetry.observed.properties.length,
        gameexeCount: telemetry.observed.gameexe.length,
      };
      const merge = (bucket, items) => {
        for (const k of items) {
          const set = new Set(bucket[k] ?? []);
          set.add('anemoi');
          bucket[k] = [...set].sort();
        }
      };
      merge(doc.commands, telemetry.observed.commands);
      merge(doc.properties, telemetry.observed.properties);
      merge(doc.gameexe, telemetry.observed.gameexe);
      fs.writeFileSync(outPath, JSON.stringify(doc, null, 2) + '\n');
    }

    console.log(`[${mode}] SUMMARY:`, JSON.stringify({
      scenes: telemetry.scenes.length,
      mngScenes: telemetry.scenes.filter(s => s.startsWith('___mng_')),
      unhandledCommands: telemetry.unhandledCommands.length,
      unhandledProperties: telemetry.unhandledProperties.length,
      observedCounts: report.observedCounts,
      errors: errors.length,
      warnings: warnings.length,
    }));
    if (errors.length) console.error(`[${mode}] ERRORS:`, errors);
    if (warnings.length) console.warn(`[${mode}] WARNINGS:`, warnings);
    return report;
  } catch (err) {
    console.error(`[${mode}] EXCEPTION:`, err?.message ?? err);
    if (errors.length) console.error(`[${mode}] COLLECTED ERRORS:`, errors);
    throw err;
  } finally {
    try {
      await cdp?.close();
    } catch {}
    try {
      child?.kill('SIGKILL');
    } catch {}
    await new Promise((r) => server.close(r));
    await rm(tmpProfile, {recursive: true, force: true}).catch(() => {});
  }
}

const results = [];
if (TARGET === 'hhp' || TARGET === 'both' || TARGET === 'all') results.push(await runMinigameSession('hhp'));
if (TARGET === 'urace' || TARGET === 'both' || TARGET === 'all') results.push(await runMinigameSession('urace'));
if (TARGET === 'kyplay' || TARGET === 'all') results.push(await runMinigameSession('kyplay'));

const failed = results.some(
  (r) => r.errors.length > 0 || r.unhandledCommands.length > 0 || r.unhandledProperties.length > 0,
);
if (failed) {
  console.error('MINIGAME AUDIT FAILED');
  process.exit(1);
}
console.log('MINIGAME AUDIT PASSED');
