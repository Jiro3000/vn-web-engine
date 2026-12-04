import {once} from 'node:events';

const frameMark = 'siglus-benchmark-frame';
const frameProbe = '__siglusFrameBudgetProbe';
const schedulerTasks = new Set(['RunTask', 'ThreadControllerImpl::RunTask']);
const breakdownNames = new Set([
  'FireAnimationFrame', 'FunctionCall', 'EventDispatch', 'TimerFire', 'HandlePostMessage',
  'UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'Commit', 'MajorGC', 'MinorGC',
]);

function percentile(sorted, rank) {
  return sorted[Math.ceil((sorted.length * rank) / 100) - 1];
}

export function summarizeFrameTrace(events, budgetMs, budgetPercentile = 95) {
  const frames = events.filter((event) => event.name === frameMark);
  if (frames.length < 2) throw new Error('Frame trace did not capture a frame interval');
  const {pid, tid} = frames[0];
  if (frames.some((event) => event.pid !== pid || event.tid !== tid))
    throw new Error('Frame trace spans more than one renderer thread');
  frames.sort((a, b) => a.ts - b.ts);
  const tasks = events
    .filter((event) => schedulerTasks.has(event.name) && event.pid === pid && event.tid === tid && event.dur > 0)
    .sort((a, b) => a.ts - b.ts);
  if (!tasks.length) throw new Error('Frame trace did not capture renderer tasks');
  const work = [];
  const intervals = [];
  const slowFrames = [];
  let next = 0;
  for (let i = 1; i < frames.length; i++) {
    const start = frames[i - 1].ts;
    const end = frames[i].ts;
    if (end <= start) continue;
    while (next < tasks.length && tasks[next].ts + tasks[next].dur <= start) next++;
    let coveredTo = start;
    let busy = 0;
    for (let j = next; j < tasks.length && tasks[j].ts < end; j++) {
      const task = tasks[j];
      const stop = Math.min(end, task.ts + task.dur);
      if (stop > coveredTo) {
        busy += stop - Math.max(coveredTo, task.ts);
        coveredTo = stop;
      }
    }
    work.push(busy / 1000);
    intervals.push((end - start) / 1000);
    if (busy / 1000 >= budgetMs) slowFrames.push({start, end, busy});
  }
  if (!work.length) throw new Error('Frame trace has no usable frame intervals');
  work.sort((a, b) => a - b);
  intervals.sort((a, b) => a - b);
  const breakdown = events.filter((event) =>
    breakdownNames.has(event.name) && event.pid === pid && event.tid === tid && event.dur > 0);
  return {
    frames: work.length,
    budgetMs,
    budgetPercentile,
    rendererWorkP50Ms: percentile(work, 50),
    rendererWorkP95Ms: percentile(work, 95),
    rendererWorkP99Ms: percentile(work, 99),
    rendererWorkP999Ms: percentile(work, 99.9),
    rendererWorkMaxMs: work.at(-1),
    rendererWorkAtOrOverBudget: slowFrames.length,
    frameIntervalP95Ms: percentile(intervals, 95),
    frameIntervalP99Ms: percentile(intervals, 99),
    passed: percentile(work, budgetPercentile) < budgetMs,
    ...(breakdown.length && {slowFrames: slowFrames.sort((a, b) => b.busy - a.busy).slice(0, 8).map(({start, end, busy}) => {
      const largestEvents = breakdown
        .filter(({ts, dur}) => ts < end && ts + dur > start)
        .map(({name, ts, dur}) => ({name, ms: (Math.min(end, ts + dur) - Math.max(start, ts)) / 1000}))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 6);
      return {elapsedMs: (start - frames[0].ts) / 1000, workMs: busy / 1000, largestEvents};
    })}),
  };
}

/** Measure the renderer main thread's busy time between consecutive rAF callbacks. */
export async function startBrowserFrameBudget(cdp, evaluate, budgetMs, budgetPercentile = 95, breakdown = false) {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new Error('Invalid frame budget');
  if (![95, 99].includes(budgetPercentile)) throw new Error('Frame budget percentile must be 95 or 99');
  const events = [];
  const receive = ({method, params}) => {
    if (method === 'Tracing.dataCollected')
      for (const event of params.value)
        if (event.name === frameMark || schedulerTasks.has(event.name) ||
            (breakdown && breakdownNames.has(event.name))) events.push(event);
  };
  cdp.on('event', receive);
  try {
    await cdp.command('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: {includedCategories: ['toplevel', 'blink.user_timing', 'devtools.timeline']},
    });
    await evaluate(`(() => {
      const probe = window[${JSON.stringify(frameProbe)}] = {handle: 0};
      const mark = () => {
        performance.mark(${JSON.stringify(frameMark)});
        performance.clearMarks(${JSON.stringify(frameMark)});
        probe.handle = requestAnimationFrame(mark);
      };
      probe.handle = requestAnimationFrame(mark);
    })()`);
  } catch (error) {
    cdp.off('event', receive);
    throw error;
  }
  return async () => {
    try {
      await evaluate(`(() => {
        cancelAnimationFrame(window[${JSON.stringify(frameProbe)}].handle);
        delete window[${JSON.stringify(frameProbe)}];
      })()`);
      const complete = once(cdp, 'tracingComplete', {signal: AbortSignal.timeout(30000)});
      const finish = ({method, params}) => {
        if (method === 'Tracing.tracingComplete') cdp.emit('tracingComplete', params);
      };
      cdp.on('event', finish);
      try {
        const [[{dataLossOccurred}]] = await Promise.all([complete, cdp.command('Tracing.end')]);
        if (dataLossOccurred) throw new Error('Frame trace lost events');
      } finally {
        cdp.off('event', finish);
      }
      return summarizeFrameTrace(events, budgetMs, budgetPercentile);
    } finally {
      cdp.off('event', receive);
    }
  };
}
