// Hardening tests for PCM16 interleaving/quantisation, looping browser sound
// device lifecycle/error isolation, and the browser AudioContext host. All
// browser primitives are deterministic mocks; no browser or wall clock is used.

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {interleavePcm16, openVorbisPcm16, vorbisPcm16} from '../dist/audio/vorbis-pcm16.js';
import {BrowserLoopingSoundDevice} from '../dist/audio/browser-looping-sound.js';
import {BrowserSpeakerBuffer} from '../dist/audio/browser-speaker-buffer.js';
import {
  BrowserAudioContextHost,
  subscribeBrowserAudioContexts,
} from '../dist/audio/browser-audio-context-host.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(turns = 4) {
  for (let i = 0; i < turns; i++) await tick();
}

function installGlobals(patch) {
  const saved = new Map(Object.keys(patch).map((name) => [name, globalThis[name]]));
  for (const [name, value] of Object.entries(patch)) globalThis[name] = value;
  return () => {
    for (const [name, value] of saved) globalThis[name] = value;
  };
}

async function captureUnhandled(run) {
  const seen = [];
  const listener = (reason) => seen.push(reason);
  process.on('unhandledRejection', listener);
  try {
    await run();
    await settle(6);
  } finally {
    process.off('unhandledRejection', listener);
  }
  return seen;
}

let postedWorkers = [];
class ManualWorker {
  constructor() {
    this.terminated = false;
    this.messages = [];
  }
  postMessage(message) {
    this.messages.push(message);
    postedWorkers.push(this);
  }
  terminate() {
    this.terminated = true;
  }
}
function deliver(worker, data) {
  worker.onmessage?.({data});
}

// ------------------------------------------------------------- PCM16 bounds

test('interleavePcm16 rejects non-array and malformed planes without writing', () => {
  const backing = new Uint8Array(16).fill(0xaa);
  const cases = [
    [backing, 0, null, 1],
    [backing, 0, {length: 1}, 1],
    [backing, 0, [null], 1],
    [backing, 0, [new Uint8Array(2)], 1],
    [backing, 0, [Float32Array.of(0.5)], 2],
    [backing, 17, [Float32Array.of(0.5)], 0],
    [backing, 0, [Float32Array.of(0.5)], NaN],
    [backing, 0, [Float32Array.of(0.5)], Infinity],
  ];
  for (const args of cases) assert.throws(() => interleavePcm16(...args), /Invalid PCM16/);
  assert.ok(backing.every((value) => value === 0xaa));
});

test('vorbisPcm16 rejects malformed plane collections with its own error', () => {
  for (const planes of [
    null,
    undefined,
    {length: 1},
    [null],
    [{length: 0}],
    [new Uint8Array(1)],
    [new Float64Array(1)],
  ]) {
    assert.throws(() => vorbisPcm16(planes, 0, 48000), /Invalid Vorbis PCM planes/);
  }
  const pcm = vorbisPcm16([new Float32Array(4).subarray(1)], 3, 44100);
  assert.equal(pcm.frames, 3);
  assert.equal(pcm.bytes.length, 6);
});

test('PCM16 quantisation rounds half to even and clamps at exact boundaries', () => {
  const values = [-32768.5, -32767.5, -32766.5, 32765.5, 32766.5, 32767.5].map(
    (value) => Math.fround(value / 32768),
  );
  const bytes = new Uint8Array(2 + values.length * 2 + 2).fill(0x7f);
  interleavePcm16(bytes, 2, [Float32Array.from(values)], values.length);
  assert.deepEqual(
    [...new Int16Array(bytes.buffer, 2, values.length)],
    [-32768, -32768, -32766, 32766, 32766, 32767],
  );
  assert.equal(bytes[0], 0x7f);
  assert.equal(bytes[1], 0x7f);
  assert.equal(bytes.at(-1), 0x7f);
  assert.equal(bytes.at(-2), 0x7f);
});

test('interleavePcm16 writes stereo L/R at an odd subarray offset without touching guards', () => {
  const backing = new Uint8Array(1 + 4 + 3 * 2 * 2 + 1).fill(0x33);
  const span = backing.subarray(1);
  interleavePcm16(
    span,
    4,
    [Float32Array.of(0.5, -0.5, 0.25), Float32Array.of(-1, 1, 0)],
    3,
  );
  const view = new DataView(backing.buffer);
  assert.deepEqual(
    [0, 1, 2].map((frame) => [
      view.getInt16(5 + frame * 4, true),
      view.getInt16(7 + frame * 4, true),
    ]),
    [
      [16384, -32768],
      [-16384, 32767],
      [8192, 0],
    ],
  );
  assert.deepEqual([...backing.subarray(0, 5)], [0x33, 0x33, 0x33, 0x33, 0x33]);
  assert.equal(backing.at(-1), 0x33);
});

// ---------------------------------------------------------- streamed PCM16

test('openVorbisPcm16 malformed chunk shapes release waiters and stop the stream', async () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const cases = [
      {planes: {length: 1}, frames: 1},
      {planes: [null], frames: 1},
      {planes: [new Uint8Array(2)], frames: 1},
      {planes: [Float32Array.of(0.5)], frames: 2},
      {planes: [Float32Array.of(0.5)], frames: -1},
      {planes: [Float32Array.of(0.5)], frames: 1.5},
    ];
    for (const bad of cases) {
      const opening = openVorbisPcm16(new Uint8Array(8));
      const worker = postedWorkers.at(-1);
      deliver(worker, {
        kind: 'open',
        open: {sampleRate: 48000, channels: 1, finalGranule: 4},
      });
      const pcm = await opening;
      assert.ok(pcm);
      const waiting = pcm.waitForFrames(4);
      assert.ok(waiting instanceof Promise);
      deliver(worker, {kind: 'chunk', ...bad});
      assert.equal(await waiting, false);
      assert.equal(worker.terminated, true);
      assert.equal(await pcm.waitForFrames(4), false);
    }
  } finally {
    restore();
  }
});

test('openVorbisPcm16 rejects malformed open messages without hanging', async () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const badOpens = [
      {sampleRate: 48000, channels: 1, finalGranule: null},
      {sampleRate: 48000, channels: 1, finalGranule: -1},
      {sampleRate: 48000, channels: 1, finalGranule: 1.5},
      {sampleRate: 48000, channels: 1, finalGranule: 2 ** 53},
      {sampleRate: 48000, channels: 1, finalGranule: 100_000_000},
      {sampleRate: 0x100000000, channels: 1, finalGranule: 4},
      {sampleRate: 0, channels: 1, finalGranule: 4},
      {sampleRate: 48000, channels: 0, finalGranule: 4},
      {sampleRate: 48000, channels: 1, finalGranule: Symbol('bad')},
      {sampleRate: 48000, channels: Symbol('bad'), finalGranule: 4},
    ];
    for (const open of badOpens) {
      const opening = openVorbisPcm16(new Uint8Array(8));
      const worker = postedWorkers.at(-1);
      deliver(worker, {kind: 'open', open});
      assert.equal(await opening, null);
      assert.equal(worker.terminated, true);
    }
  } finally {
    restore();
  }
});

test('openVorbisPcm16 trims overlapped chunks at the granule and ignores extra chunks', async () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const opening = openVorbisPcm16(new Uint8Array(8));
    const worker = postedWorkers.at(-1);
    deliver(worker, {
      kind: 'open',
      open: {sampleRate: 48000, channels: 2, finalGranule: 3},
    });
    const pcm = await opening;
    assert.ok(pcm);
    assert.equal(pcm.bytes.length, 12);
    const waiting = pcm.waitForFrames(3);
    deliver(worker, {
      kind: 'chunk',
      planes: [Float32Array.of(0.5, -0.5, 1, -1), Float32Array.of(-0.5, 0.5, 0, 0)],
      frames: 4,
    });
    assert.equal(await waiting, true);
    assert.equal(pcm.waitForFrames(3), undefined);
    const expected = [16384, -16384, -16384, 16384, 32767, 0];
    assert.deepEqual(
      [...new Int16Array(pcm.bytes.buffer, pcm.bytes.byteOffset, 6)],
      expected,
    );
    // Extra frames past the announced granule never overwrite the buffer.
    deliver(worker, {
      kind: 'chunk',
      planes: [Float32Array.of(1, 1), Float32Array.of(1, 1)],
      frames: 2,
    });
    assert.deepEqual(
      [...new Int16Array(pcm.bytes.buffer, pcm.bytes.byteOffset, 6)],
      expected,
    );
    deliver(worker, {kind: 'done', summary: {}});
    await settle();
    assert.equal(await pcm.waitForFrames(4), false);
    pcm.close();
  } finally {
    restore();
  }
});

// ------------------------------------------------------- looping sound host

test('looping sound buffer surfaces falsy failures and keeps the first reason', async (t) => {
  const reasons = [undefined, 0, ''];
  let created = 0;
  t.mock.method(BrowserSpeakerBuffer, 'create', async () => {
    const reason = reasons[created++];
    return {
      command: async (command) => {
        if (command.kind === 'write') throw reason;
        if (command.kind === 'play') throw new Error('later failure');
        return {playing: false, byteCursor: 9, renderFrame: 0};
      },
      async dispose() {},
    };
  });
  const device = new BrowserLoopingSoundDevice({});
  const format = {channels: 1, sampleRate: 22050, bitsPerSample: 16, byteLength: 16};
  const buffers = reasons.map(() => device.createSoundBuffer(format));
  await settle();
  for (const buffer of buffers) buffer.play();
  await settle();
  for (let i = 0; i < buffers.length; i++) {
    let thrown = false;
    let reason;
    try {
      buffers[i].playCursor();
    } catch (error) {
      thrown = true;
      reason = error;
    }
    assert.equal(thrown, true, `expected failure ${String(reasons[i])}`);
    assert.equal(reason, reasons[i]);
  }
  const [flushed] = await Promise.allSettled([device.flush()]);
  assert.equal(flushed.status, 'rejected');
  assert.equal(flushed.reason, undefined);
  const [disposed] = await Promise.allSettled([device.dispose()]);
  assert.equal(disposed.status, 'rejected');
  assert.equal(disposed.reason, undefined);
});

test('looping sound buffer ignores commands after release and reports dispose failure', async (t) => {
  const posted = [];
  const disposed = [];
  t.mock.method(BrowserSpeakerBuffer, 'create', async () => ({
    command: async (command) => {
      posted.push(command.kind);
      return {playing: false, byteCursor: 3, renderFrame: 0};
    },
    async dispose() {
      disposed.push('dispose');
      throw new Error('dispose failed');
    },
  }));
  const device = new BrowserLoopingSoundDevice({});
  const sound = device.createSoundBuffer({
    channels: 1,
    sampleRate: 22050,
    bitsPerSample: 16,
    byteLength: 16,
  });
  await settle(2);
  assert.deepEqual(posted, ['write']);
  sound.release();
  sound.release();
  sound.write(0, new Uint8Array(2));
  sound.play();
  sound.stop();
  sound.setVolume(-100);
  sound.setPan(0);
  sound.setFrequency(44100);
  await assert.rejects(device.flush(), /dispose failed/);
  assert.deepEqual(posted, ['write']);
  assert.deepEqual(disposed, ['dispose']);
  await device.dispose();
  assert.deepEqual(disposed, ['dispose']);
});

test('looping sound device disposes remaining buffers when one release throws synchronously', async (t) => {
  const disposed = [];
  t.mock.method(BrowserSpeakerBuffer, 'create', async () => ({
    command: async () => ({playing: false, byteCursor: 0, renderFrame: 0}),
    async dispose() {
      disposed.push('dispose');
    },
  }));
  const device = new BrowserLoopingSoundDevice({});
  const format = {channels: 1, sampleRate: 22050, bitsPerSample: 16, byteLength: 16};
  const first = device.createSoundBuffer(format);
  const second = device.createSoundBuffer(format);
  const third = device.createSoundBuffer(format);
  first.release = () => {
    throw new Error('sync release failure');
  };
  await assert.rejects(device.dispose(), /sync release failure/);
  assert.equal(disposed.length, 2);
  assert.equal(device.buffers.has(second), false);
  assert.equal(device.buffers.has(third), false);
});

test('looping sound buffer allocates silence before starting speaker work', async (t) => {
  let created = 0;
  t.mock.method(BrowserSpeakerBuffer, 'create', async () => {
    created++;
    return {
      command: async () => ({playing: false, byteCursor: 0, renderFrame: 0}),
      async dispose() {},
    };
  });
  const device = new BrowserLoopingSoundDevice({});
  const NativeUint8Array = globalThis.Uint8Array;
  globalThis.Uint8Array = class extends NativeUint8Array {
    constructor(...args) {
      if (args.length === 1 && args[0] === 16) throw new RangeError('silence allocation failed');
      super(...args);
    }
  };
  try {
    assert.throws(
      () =>
        device.createSoundBuffer({
          channels: 1,
          sampleRate: 22050,
          bitsPerSample: 16,
          byteLength: 16,
        }),
      /silence allocation failed/,
    );
    assert.equal(created, 0);
    assert.equal(device.buffers.size, 0);
  } finally {
    globalThis.Uint8Array = NativeUint8Array;
  }
  assert.throws(() => device.createSoundBuffer(null), /Unsupported PCM format/);
  assert.throws(() => device.createSoundBuffer(undefined), /Unsupported PCM format/);
  await device.dispose();
});

// --------------------------------------------------------- audio context host

class HostDocument extends EventTarget {
  constructor() {
    super();
    this.defaultView = new EventTarget();
    this.visibilityState = 'visible';
  }
}

class HostContext extends EventTarget {
  state = 'suspended';
  currentTime = 1.5;
  sampleRate = 48000;
  resumeCalls = 0;
  resumeImpl = () => Promise.resolve();
  resume() {
    this.resumeCalls++;
    return this.resumeImpl();
  }
  change(state) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

test('audio context host skips changed callback when an observer disposes it during publication', () => {
  const document = new HostDocument();
  const context = new HostContext();
  const changes = [];
  const seen = [];
  let disposed = false;
  const unsubscribe = subscribeBrowserAudioContexts((hosts) => {
    seen.push(hosts.length);
    if (!disposed && hosts.length > 0) {
      disposed = true;
      hosts[0].dispose();
    }
  });
  seen.length = 0;
  const host = new BrowserAudioContextHost(context, document, (snapshot) =>
    changes.push(snapshot),
  );
  try {
    assert.equal(disposed, true);
    assert.deepEqual(seen, [1, 0]);
    assert.deepEqual(changes, []);
    context.change('running');
    assert.deepEqual(changes, []);
    assert.deepEqual(seen, [1, 0]);
  } finally {
    unsubscribe();
    host.dispose();
  }
});

test('audio context host isolates throwing observers and passes each a stable snapshot', () => {
  const document = new HostDocument();
  const context = new HostContext();
  const host = new BrowserAudioContextHost(
    context,
    document,
    () => {
      throw Error('changed observer failed');
    },
    () => {
      throw Error('error observer failed');
    },
  );
  const lengths = [];
  const unsubscribeThrow = subscribeBrowserAudioContexts((hosts) => {
    hosts.push({});
    throw Error('subscriber failed');
  });
  const unsubscribeRecord = subscribeBrowserAudioContexts((hosts) => {
    lengths.push(hosts.length);
  });
  try {
    lengths.length = 0;
    context.change('running');
    assert.deepEqual(lengths, [1]);
    unsubscribeThrow();
    host.dispose();
    assert.deepEqual(lengths, [1, 0]);
  } finally {
    unsubscribeThrow();
    unsubscribeRecord();
    host.dispose();
  }
});

test('audio context host recovers from synchronous resume failures without unhandled rejections', async () => {
  const document = new HostDocument();
  const context = new HostContext();
  const failures = [];
  context.resumeImpl = () => {
    throw Error('sync resume blocked');
  };
  const host = new BrowserAudioContextHost(
    context,
    document,
    () => {},
    (error) => {
      failures.push(error);
      throw Error('error observer failed');
    },
  );
  try {
    const unhandled = await captureUnhandled(async () => {
      document.dispatchEvent(new Event('click'));
      await settle(3);
      assert.equal(context.resumeCalls, 1);
      assert.equal(failures.length, 1);
      assert.match(failures[0].message, /sync resume blocked/);
      document.dispatchEvent(new Event('keydown'));
      await settle(3);
      assert.equal(context.resumeCalls, 2);
      assert.equal(failures.length, 2);
      await assert.rejects(host.resume(), /sync resume blocked/);
      assert.equal(context.resumeCalls, 3);
      await settle(2);
      assert.equal(failures.length, 2);
    });
    assert.deepEqual(unhandled, []);
  } finally {
    host.dispose();
  }
});

test('audio context host only recovers visible suspended contexts and never closed ones', async () => {
  const document = new HostDocument();
  const context = new HostContext();
  const host = new BrowserAudioContextHost(context, document);
  try {
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    document.defaultView.dispatchEvent(new Event('pageshow'));
    assert.equal(context.resumeCalls, 0);

    document.visibilityState = 'visible';
    context.change('running');
    document.dispatchEvent(new Event('visibilitychange'));
    document.defaultView.dispatchEvent(new Event('pageshow'));
    assert.equal(context.resumeCalls, 0);

    context.change('closed');
    document.dispatchEvent(new Event('visibilitychange'));
    document.defaultView.dispatchEvent(new Event('pageshow'));
    document.dispatchEvent(new Event('click'));
    assert.equal(context.resumeCalls, 0);
    await assert.rejects(host.resume(), {name: 'InvalidStateError'});

    context.change('suspended');
    context.resumeImpl = () => {
      context.state = 'running';
      return Promise.resolve();
    };
    document.defaultView.dispatchEvent(new Event('pageshow'));
    await settle(2);
    assert.equal(context.resumeCalls, 1);
    document.dispatchEvent(new Event('click'));
    assert.equal(context.resumeCalls, 1);
  } finally {
    host.dispose();
  }
});

test('audio context host ignores resume settlement and state changes after dispose', async () => {
  const document = new HostDocument();
  const context = new HostContext();
  let rejectResume;
  context.resumeImpl = () =>
    new Promise((_resolve, reject) => {
      rejectResume = reject;
    });
  const changes = [];
  const failures = [];
  const seen = [];
  const unsubscribe = subscribeBrowserAudioContexts((hosts) => seen.push(hosts.length));
  const host = new BrowserAudioContextHost(
    context,
    document,
    (snapshot) => changes.push(snapshot),
    (error) => failures.push(error),
  );
  try {
    document.dispatchEvent(new Event('click'));
    assert.equal(context.resumeCalls, 1);
    const changesBefore = changes.length;
    host.dispose();
    assert.equal(seen.at(-1), 0);
    const unhandled = await captureUnhandled(async () => {
      rejectResume(new DOMException('blocked', 'NotAllowedError'));
      await settle(3);
      assert.equal(changes.length, changesBefore);
      assert.deepEqual(failures, []);
      context.change('interrupted');
      document.dispatchEvent(new Event('click'));
      document.defaultView.dispatchEvent(new Event('pageshow'));
      assert.equal(context.resumeCalls, 1);
      assert.equal(changes.length, changesBefore);
      await assert.rejects(host.resume(), /disposed/);
    });
    assert.deepEqual(unhandled, []);
  } finally {
    unsubscribe();
    host.dispose();
  }
});
