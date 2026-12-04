import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeFrameTrace} from '../tools/browser-frame-budget.mjs';

test('frame budget clips overlapping tasks to each frame on the measured renderer thread', () => {
  const mark = (ts) => ({name: 'siglus-benchmark-frame', pid: 1, tid: 1, ts});
  const task = (ts, dur, tid = 1, name = 'RunTask') => ({name, pid: 1, tid, ts, dur});
  const events = [
    mark(0),
    mark(16_000),
    mark(32_000),
    task(-5_000, 8_000),
    task(2_000, 4_000, 1, 'ThreadControllerImpl::RunTask'),
    task(11_000, 14_000),
    task(0, 32_000, 2),
  ];

  assert.deepEqual(summarizeFrameTrace(events, 15), {
    frames: 2,
    budgetMs: 15,
    budgetPercentile: 95,
    rendererWorkP50Ms: 9,
    rendererWorkP95Ms: 11,
    rendererWorkP99Ms: 11,
    rendererWorkP999Ms: 11,
    rendererWorkMaxMs: 11,
    rendererWorkAtOrOverBudget: 0,
    frameIntervalP95Ms: 16,
    frameIntervalP99Ms: 16,
    passed: true,
  });
  assert.equal(summarizeFrameTrace(events, 11).passed, false);
  assert.throws(() => summarizeFrameTrace(events.slice(0, 3), 15), /renderer tasks/);

  const marks = Array.from({length: 21}, (_, index) => mark(index * 20_000));
  const tasks = marks.slice(0, -1).map(({ts}, index) => task(ts, index === 19 ? 19_000 : 5_000));
  const percentile = summarizeFrameTrace([...marks, ...tasks], 15);
  assert.equal(percentile.rendererWorkP95Ms, 5);
  assert.equal(percentile.rendererWorkP99Ms, 19);
  assert.equal(percentile.rendererWorkAtOrOverBudget, 1);
  assert.equal(percentile.passed, true);
  assert.equal(summarizeFrameTrace([...marks, ...tasks], 15, 99).passed, false);
});
