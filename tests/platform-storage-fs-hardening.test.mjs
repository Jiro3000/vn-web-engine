import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobSource} from '../dist/core/source.js';
import {IndexedDbStore, MemoryStore} from '../dist/platform/store.js';
import {
  MountedFileSystem,
  OverlayFileSystem,
  SourceFileSystem,
  StoredFileSystem,
  filePath,
  readFile,
} from '../dist/platform/filesystem.js';
import {
  REG,
  StoredRegistry,
  asciiRegistryFold,
  registryDword,
  registryQword,
  registryString,
} from '../dist/platform/registry.js';
import {BrowserInstallationCache} from '../dist/platform/installation-cache.js';

const bytes = (...values) => Uint8Array.of(...values);
const blobSource = (...values) => new BlobSource(new Blob([bytes(...values)]));

// ---------------------------------------------------------------------------
// Minimal asynchronous fake IndexedDB used to exercise the persistent store
// without a browser. It preserves transaction rollback and cursor events.

function cloneValue(value) {
  return value instanceof Uint8Array ? value.slice() : value;
}

class FakeTransaction {
  constructor(store, mode) {
    this.mode = mode;
    this.backing = store;
    this.working = new Map(Array.from(store, ([key, value]) => [key, cloneValue(value)]));
    this.aborted = false;
    this.finished = false;
    this.error = null;
    this.onabort = null;
    this.oncomplete = null;
    this.onerror = null;
    const transaction = this;
    this.storeApi = {
      openCursor() {
        const request = {result: undefined, onsuccess: null, onerror: null};
        const entries = Array.from(transaction.working.entries());
        let index = 0;
        const step = () => {
          if (transaction.aborted || transaction.finished) return;
          if (index < entries.length) {
            const [key, value] = entries[index++];
            let continued = false;
            request.result = {
              key,
              value,
              continue() {
                if (continued) return;
                continued = true;
                queueMicrotask(step);
              },
            };
            request.onsuccess?.();
          } else {
            request.result = null;
            request.onsuccess?.();
            if (!transaction.aborted && !transaction.finished)
              queueMicrotask(() => transaction.complete());
          }
        };
        queueMicrotask(step);
        return request;
      },
      put(value, key) {
        if (transaction.aborted || transaction.finished)
          throw new DOMException('Inactive transaction', 'TransactionInactiveError');
        transaction.working.set(key, cloneValue(value));
      },
      delete(key) {
        if (transaction.aborted || transaction.finished)
          throw new DOMException('Inactive transaction', 'TransactionInactiveError');
        transaction.working.delete(key);
      },
    };
  }
  objectStore() {
    return this.storeApi;
  }
  abort() {
    if (this.finished) throw new DOMException('Finished transaction', 'InvalidStateError');
    if (this.aborted) return;
    this.aborted = true;
    queueMicrotask(() => {
      if (this.finished) return;
      this.finished = true;
      this.error = new DOMException('Transaction aborted', 'AbortError');
      this.onabort?.();
    });
  }
  complete() {
    if (this.aborted || this.finished) return;
    this.finished = true;
    if (this.mode === 'readwrite') {
      this.backing.clear();
      for (const [key, value] of this.working) this.backing.set(key, cloneValue(value));
    }
    this.oncomplete?.();
  }
}

class FakeDatabase {
  constructor(name, record) {
    this.name = name;
    this.version = record.version;
    this.record = record;
    this.closed = false;
    this.objectStoreNames = {contains: (store) => record.stores.has(store)};
  }
  createObjectStore(store) {
    if (this.record.stores.has(store)) throw new DOMException('Store exists', 'ConstraintError');
    this.record.stores.set(store, new Map());
    return {};
  }
  close() {
    this.closed = true;
  }
  transaction(storeName, mode = 'readonly') {
    if (this.closed) throw new DOMException('Closed database', 'InvalidStateError');
    const store = this.record.stores.get(storeName);
    if (!store) throw new DOMException('Missing store', 'NotFoundError');
    return new FakeTransaction(store, mode);
  }
}

function fakeIndexedDb() {
  const databases = new Map();
  const databaseName = (namespace) => `vn-runtime:${JSON.stringify(namespace)}`;
  const factory = {
    open(name, version = 1) {
      const request = {
        result: undefined,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onblocked: null,
        onerror: null,
        onsuccess: null,
      };
      queueMicrotask(() => {
        let record = databases.get(name);
        if (!record) {
          record = {version, stores: new Map()};
          databases.set(name, record);
          const db = new FakeDatabase(name, record);
          request.result = db;
          let aborted = false;
          request.transaction = {
            abort() {
              aborted = true;
            },
          };
          request.onupgradeneeded?.();
          if (aborted) {
            request.error = new DOMException('Upgrade aborted', 'AbortError');
            request.onerror?.();
          } else request.onsuccess?.();
        } else {
          request.result = new FakeDatabase(name, record);
          request.onsuccess?.();
        }
      });
      return request;
    },
  };
  return {
    factory,
    databases,
    seed(namespace, entries) {
      const name = databaseName(namespace);
      const record = databases.get(name) ?? {version: 1, stores: new Map()};
      record.stores.set('records', new Map(entries));
      databases.set(name, record);
      return record;
    },
    records(namespace) {
      return databases.get(databaseName(namespace))?.stores.get('records');
    },
  };
}

// ---------------------------------------------------------------------------
// filesystem.ts

test('virtual file paths reject non-strings, empty segments, traversal and device syntax', () => {
  assert.equal(filePath('/'), '/');
  assert.equal(filePath('/a/b.txt'), '/a/b.txt');
  for (const bad of [
    '',
    'relative',
    '/a//b',
    '/a/',
    '/a/./b',
    '/a/../b',
    '/..',
    '/a\\b',
    '/a:b',
    '/a\0b',
    null,
    7,
    undefined,
  ])
    assert.throws(() => filePath(bad), /INVALID_PATH/, String(bad));
});

test('StoredFileSystem canonicalizes record keys, resolves collisions and deletes every alias', async () => {
  const store = new MemoryStore();
  await store.update((records) => {
    records.set('file:/Saves/One.DAT', bytes(1));
    records.set('file:/saves/one.dat', bytes(2, 3));
    records.set('file:/empty.bin', new Uint8Array());
  });
  const files = new StoredFileSystem(store, (path) => path.toLowerCase());
  assert.deepEqual(await files.stat('/saves/one.dat'), {
    path: '/saves/one.dat',
    kind: 'file',
    size: 2,
  });
  assert.deepEqual(
    (await files.list('/')).map(({path, kind, size}) => [path, kind, size]),
    [
      ['/empty.bin', 'file', 0],
      ['/saves', 'directory', 0],
    ],
  );
  assert.deepEqual([...(await (await files.open('/SAVES/ONE.DAT')).read(0, 2))], [2, 3]);
  await files.commit([{kind: 'delete', path: '/Saves/One.dat'}]);
  const records = await store.snapshot();
  assert.equal(
    [...records.keys()].some((key) => key.startsWith('file:/saves/one')),
    false,
  );
  await assert.rejects(() => files.list('/saves'), /NOT_FOUND/);
  assert.deepEqual(
    (await files.list('/')).map((entry) => entry.path),
    ['/empty.bin'],
  );
  assert.equal((await files.open('/EMPTY.BIN')).size, 0);
});

test('StoredFileSystem rejects unsafe persisted record paths and malformed record values', async () => {
  for (const key of [
    'file:',
    'file:/../escape',
    'file:/a//b',
    'file:/a/',
    'file:/a\\b',
    'file:/a:b',
  ]) {
    const store = new MemoryStore();
    await store.update((records) => {
      records.set(key, bytes(1));
    });
    const files = new StoredFileSystem(store);
    await assert.rejects(() => files.list('/'), /INVALID_PATH/, key);
  }
  const corrupt = {
    async snapshot() {
      return new Map([['file:/broken', 'not bytes']]);
    },
    async update() {},
    close() {},
  };
  await assert.rejects(() => new StoredFileSystem(corrupt).list('/'), /Invalid storage record/);
});

test('StoredFileSystem commit rejects file/directory conflicts atomically', async () => {
  const store = new MemoryStore();
  const files = new StoredFileSystem(store);
  await files.commit([{kind: 'write', path: '/dir/child', data: bytes(1)}]);
  await assert.rejects(
    () =>
      files.commit([
        {kind: 'write', path: '/other', data: bytes(2)},
        {kind: 'write', path: '/dir', data: bytes(3)},
      ]),
    /IS_DIRECTORY/,
  );
  await assert.rejects(() => files.commit([{kind: 'delete', path: '/dir'}]), /IS_DIRECTORY/);
  await assert.rejects(
    () =>
      files.commit([
        {kind: 'write', path: '/dir/other', data: bytes(4)},
        {kind: 'write', path: '/dir/child/grand', data: bytes(5)},
      ]),
    /NOT_DIRECTORY/,
  );
  assert.equal((await store.snapshot()).size, 1);
  assert.deepEqual([...(await (await files.open('/dir/child')).read(0, 1))], [1]);
});

test('OverlayFileSystem canonicalizes installed sources and tombstones across differing policies', async () => {
  const installed = new SourceFileSystem();
  installed.attach('/Legacy.TXT', blobSource(9));
  installed.attachDirectory('/LegacyDir');
  const store = new MemoryStore();
  const files = new OverlayFileSystem(installed, store, (path) => path.toLowerCase());
  assert.deepEqual([...(await (await files.open('/legacy.txt')).read(0, 1))], [9]);
  assert.equal((await files.stat('/legacydir')).kind, 'directory');
  await files.commit([{kind: 'delete', path: '/LEGACY.TXT'}]);
  await assert.rejects(() => files.open('/legacy.txt'), /NOT_FOUND/);
  assert.ok([...(await store.snapshot()).keys()].includes('tombstone:/legacy.txt'));
  await files.commit([{kind: 'write', path: '/LEGACY.TXT', data: bytes(4)}]);
  assert.deepEqual([...((await readFile(files, '/legacy.txt')) ?? [])], [4]);
  assert.equal([...(await store.snapshot()).keys()].includes('tombstone:/legacy.txt'), false);
  await files.commit([{kind: 'delete', path: '/legacy.txt'}]);
  assert.ok([...(await store.snapshot()).keys()].includes('tombstone:/legacy.txt'));
  await assert.rejects(() => files.open('/legacy.txt'), /NOT_FOUND/);
});

test('OverlayFileSystem canonicalizes persisted records and rejects traversal records', async () => {
  const installed = new SourceFileSystem((path) => path.toLowerCase());
  installed.attach('/Hidden.txt', blobSource(1));
  const store = new MemoryStore();
  await store.update((records) => {
    records.set('directory:/Raw/Empty', new Uint8Array());
    records.set('file:/SAVED.DAT', bytes(5));
    records.set('tombstone:/hidden.txt', new Uint8Array());
  });
  const files = new OverlayFileSystem(installed, store, (path) => path.toLowerCase());
  assert.deepEqual([...(await readFile(files, '/saved.dat'))], [5]);
  assert.equal((await files.stat('/raw/empty')).kind, 'directory');
  await assert.rejects(() => files.open('/hidden.txt'), /NOT_FOUND/);
  await files.commit([{kind: 'write', path: '/saved.dat', data: bytes(6)}]);
  const keys = [...(await store.snapshot()).keys()];
  assert.equal(
    keys.some((key) => key.startsWith('file:/saved') && key !== 'file:/saved.dat'),
    false,
  );
  assert.deepEqual([...(await readFile(files, '/saved.dat'))], [6]);
  for (const key of ['file:/../escape', 'directory:relative', 'tombstone:/a//b']) {
    const bad = new MemoryStore();
    await bad.update((records) => {
      records.set(key, new Uint8Array());
    });
    const badFiles = new OverlayFileSystem(
      new SourceFileSystem((path) => path.toLowerCase()),
      bad,
      (path) => path.toLowerCase(),
    );
    await assert.rejects(() => badFiles.list('/'), /INVALID_PATH/, key);
  }
});

test('OverlayFileSystem installDirectories validates conflicts atomically', async () => {
  const store = new MemoryStore();
  const files = new OverlayFileSystem(
    new SourceFileSystem((path) => path.toLowerCase()),
    store,
    (path) => path.toLowerCase(),
  );
  await files.installDirectories(['/Empty', '/']);
  await files.commit([{kind: 'write', path: '/Data/File.bin', data: bytes(1)}]);
  await assert.rejects(
    () => files.installDirectories(['/Planned', '/Data/File.bin']),
    /NOT_DIRECTORY/,
  );
  await assert.rejects(() => files.installDirectories(['/../bad']), /INVALID_PATH/);
  const keys = [...(await store.snapshot()).keys()].sort();
  assert.deepEqual(keys, ['directory:/empty', 'file:/data/file.bin']);
  assert.deepEqual(
    (await files.list('/')).map(({path, kind}) => [path, kind]),
    [
      ['/data', 'directory'],
      ['/empty', 'directory'],
    ],
  );
});

test('MountedFileSystem validates mounts and reports the offending cross-mount path', async () => {
  const mounted = new MountedFileSystem();
  const game = new SourceFileSystem();
  const user = new StoredFileSystem(new MemoryStore());
  mounted.mount('/game', game);
  mounted.mount('/user', user);
  for (const path of [
    '/',
    '/game',
    '/game/a',
    '/game/',
    '/../x',
    '/game/../x',
    '/game:1',
    '/bad\\path',
  ])
    assert.throws(() => mounted.mount(path, user), /INVALID_PATH/, path);
  const error = await mounted
    .commit([
      {kind: 'write', path: '/user/a', data: bytes(1)},
      {kind: 'write', path: '/game/b', data: bytes(2)},
    ])
    .then(
      () => null,
      (failure) => failure,
    );
  assert.equal(error?.code, 'CROSS_MOUNT');
  assert.equal(error?.path, '/game/b');
  await assert.rejects(() => mounted.stat('/user/a'), /NOT_FOUND/);
  assert.deepEqual(
    (await mounted.list('/')).map(({path}) => path),
    ['/game', '/user'],
  );
  assert.deepEqual(await mounted.stat('/'), {path: '/', kind: 'directory', size: 0});
  await assert.rejects(() => mounted.open('/'), /IS_DIRECTORY/);
  await assert.rejects(
    () => mounted.commit([{kind: 'write', path: '/user', data: bytes(1)}]),
    /IS_DIRECTORY/,
  );
});

// ---------------------------------------------------------------------------
// store.ts

test('MemoryStore isolates callback mutations and rejects invalid or async transactions', async () => {
  const store = new MemoryStore();
  let held;
  await store.update((records) => {
    held = records;
    records.set('a', bytes(1, 2));
  });
  held.set('b', bytes(3));
  held.get('a')[0] = 99;
  assert.deepEqual([...(await store.snapshot()).keys()], ['a']);
  assert.deepEqual([...(await store.snapshot()).get('a')], [1, 2]);
  const snapshot = await store.snapshot();
  snapshot.get('a')[1] = 77;
  assert.deepEqual([...(await store.snapshot()).get('a')], [1, 2]);
  await assert.rejects(() => store.update(() => Promise.resolve()), /synchronous/);
  await assert.rejects(
    () =>
      store.update((records) => {
        records.set('bad', 'bytes');
      }),
    /Invalid storage record/,
  );
  assert.deepEqual([...(await store.snapshot()).keys()], ['a']);
  await assert.rejects(
    () =>
      store.update((records) => {
        records.delete('a');
        throw new Error('rollback');
      }),
    /rollback/,
  );
  assert.deepEqual([...(await store.snapshot()).get('a')], [1, 2]);
  store.close();
  store.close();
  await assert.rejects(() => store.snapshot(), /closed/);
  await assert.rejects(() => store.update(() => {}), /closed/);
});

test('IndexedDbStore snapshots isolate cached bytes from caller mutations', async () => {
  const fake = fakeIndexedDb();
  const store = await IndexedDbStore.open(['hardening-snapshot'], fake.factory);
  try {
    await store.update((records) => {
      records.set('bytes', bytes(1, 2, 3));
      records.set('empty', new Uint8Array());
    });
    const first = await store.snapshot();
    first.get('bytes')[0] = 99;
    first.set('extra', bytes(7));
    const second = await store.snapshot();
    assert.deepEqual([...second.get('bytes')], [1, 2, 3]);
    assert.equal(second.has('extra'), false);
    assert.equal(second.get('empty').length, 0);
    second.get('bytes')[2] = 77;
    assert.deepEqual([...(await store.snapshot()).get('bytes')], [1, 2, 3]);
  } finally {
    store.close();
  }
});

test('IndexedDbStore invalidates same-realm peers synchronously after commits', async () => {
  const fake = fakeIndexedDb();
  const namespace = ['hardening-peers'];
  const first = await IndexedDbStore.open(namespace, fake.factory);
  const second = await IndexedDbStore.open(namespace, fake.factory);
  try {
    await first.update((records) => {
      records.set('v', bytes(1));
    });
    assert.deepEqual([...(await second.snapshot()).get('v')], [1]);
    await first.update((records) => {
      records.set('v', bytes(2));
    });
    assert.deepEqual([...(await second.snapshot()).get('v')], [2]);
    await second.update((records) => {
      records.set('v', bytes(3));
    });
    assert.deepEqual([...(await first.snapshot()).get('v')], [3]);
  } finally {
    first.close();
    second.close();
  }
});

test('IndexedDbStore aborts on corrupt record values and keys without changing the database', async () => {
  const fake = fakeIndexedDb();
  const namespace = ['hardening-corrupt'];
  const record = fake.seed(
    namespace,
    new Map([
      ['good', bytes(1)],
      ['bad-value', 'not bytes'],
    ]),
  );
  const store = await IndexedDbStore.open(namespace, fake.factory);
  try {
    await assert.rejects(() => store.snapshot(), /Corrupt storage record/);
    await assert.rejects(
      () =>
        store.update((records) => {
          records.set('new', bytes(2));
        }),
      /Corrupt storage record/,
    );
    assert.equal(record.stores.get('records').has('new'), false);
    assert.equal(record.stores.get('records').has('bad-value'), true);
    const keyNamespace = ['hardening-corrupt-key'];
    const keyRecord = fake.seed(keyNamespace, new Map([[42, bytes(1)]]));
    const keyStore = await IndexedDbStore.open(keyNamespace, fake.factory);
    try {
      await assert.rejects(() => keyStore.snapshot(), /Corrupt storage record/);
      assert.equal(keyRecord.stores.get('records').has(42), true);
    } finally {
      keyStore.close();
    }
    record.stores.get('records').delete('bad-value');
    const snapshot = await store.snapshot();
    assert.deepEqual([...snapshot.keys()], ['good']);
    assert.deepEqual([...snapshot.get('good')], [1]);
  } finally {
    store.close();
  }
});

test('IndexedDbStore rejects throwing, async and invalid update callbacks atomically', async () => {
  const fake = fakeIndexedDb();
  const store = await IndexedDbStore.open(['hardening-update'], fake.factory);
  try {
    await store.update((records) => {
      records.set('v', bytes(1));
    });
    await assert.rejects(
      () =>
        store.update((records) => {
          records.set('v', bytes(2));
          throw new Error('abort update');
        }),
      /abort update/,
    );
    await assert.rejects(() => store.update(() => Promise.resolve()), /synchronous/);
    await assert.rejects(
      () =>
        store.update((records) => {
          records.set('v', 'bad');
        }),
      /Invalid storage record/,
    );
    const snapshot = await store.snapshot();
    assert.deepEqual([...snapshot.get('v')], [1]);
    assert.equal(snapshot.has('other'), false);
  } finally {
    store.close();
  }
});

test('IndexedDbStore close during an in-flight update settles and invalidates peers', async () => {
  const fake = fakeIndexedDb();
  const namespace = ['hardening-close'];
  const first = await IndexedDbStore.open(namespace, fake.factory);
  const second = await IndexedDbStore.open(namespace, fake.factory);
  try {
    await first.update((records) => {
      records.set('v', bytes(1));
    });
    assert.deepEqual([...(await second.snapshot()).get('v')], [1]);
    const pending = first.update((records) => {
      records.set('v', bytes(2));
    });
    first.close();
    await pending;
    assert.deepEqual([...fake.records(namespace).get('v')], [2]);
    assert.deepEqual([...(await second.snapshot()).get('v')], [2]);
    await assert.rejects(() => first.snapshot(), /closed/);
  } finally {
    first.close();
    second.close();
  }
});

test('IndexedDbStore validates namespaces and rejects broken or blocked databases', async () => {
  const fake = fakeIndexedDb();
  for (const namespace of [
    null,
    undefined,
    'abc',
    [],
    {},
    ['a', ''],
    ['a', 1],
    ['a', 'b\0c'],
    ['a', null],
  ]) {
    await assert.rejects(
      () => IndexedDbStore.open(namespace, fake.factory),
      /Invalid storage namespace/,
      String(namespace),
    );
  }
  await assert.rejects(() => IndexedDbStore.open(['x'], null), /unavailable/);
  const missing = ['hardening-missing'];
  fake.databases.set(`vn-runtime:${JSON.stringify(missing)}`, {version: 1, stores: new Map()});
  await assert.rejects(
    () => IndexedDbStore.open(missing, fake.factory),
    /missing its records store/,
  );
  let closed = false;
  const blocked = {
    open() {
      const request = {
        result: undefined,
        onupgradeneeded: null,
        onblocked: null,
        onerror: null,
        onsuccess: null,
      };
      queueMicrotask(() => {
        request.onblocked?.();
        queueMicrotask(() => {
          request.result = {
            close() {
              closed = true;
            },
          };
          request.onsuccess?.();
        });
      });
      return request;
    },
  };
  await assert.rejects(
    () => IndexedDbStore.open(['hardening-blocked'], blocked),
    /blocked by another open page/,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(closed, true);
});

// ---------------------------------------------------------------------------
// registry.ts

test('registry value helpers and setters validate types without coercion', async () => {
  assert.throws(() => registryDword('4'), /INVALID_VALUE/);
  assert.throws(() => registryDword(4n), /INVALID_VALUE/);
  for (const bad of [-1, 2 ** 32, 1.5, NaN, Infinity])
    assert.throws(() => registryDword(bad), /INVALID_VALUE/);
  assert.deepEqual([...registryDword(0xffffffff).data], [255, 255, 255, 255]);
  assert.throws(() => registryQword(4), /INVALID_VALUE/);
  assert.throws(() => registryQword('4'), /INVALID_VALUE/);
  assert.throws(() => registryQword(-1n), /INVALID_VALUE/);
  assert.throws(() => registryQword(0x10000000000000000n), /INVALID_VALUE/);
  assert.deepEqual([...registryQword(0x0102030405060708n).data], [8, 7, 6, 5, 4, 3, 2, 1]);
  assert.throws(() => registryString(null), /INVALID_VALUE/);
  assert.throws(() => registryString(4), /INVALID_VALUE/);
  assert.throws(() => registryString('a\0b'), /INVALID_VALUE/);
  assert.deepEqual([...registryString('A').data], [65, 0, 0, 0]);
  assert.throws(() => asciiRegistryFold(12), /INVALID_NAME/);
  assert.throws(() => asciiRegistryFold('é'), /UNSUPPORTED_NAME/);
  assert.equal(asciiRegistryFold('Abc-1'), 'ABC-1');
  const registry = new StoredRegistry(new MemoryStore());
  const key = {hive: 'HKCU', view: '64', path: 'Software\\Types'};
  await registry.createKey(key);
  for (const badKey of [
    null,
    {},
    {hive: 'HKXX', view: '64', path: 'A'},
    {hive: 'HKCU', view: '128', path: 'A'},
    {hive: 'HKCU', view: '64', path: 'A\\\\B'},
    {hive: 'HKCU', view: '64', path: 'A\\'},
    {hive: 'HKCU', view: '64', path: 'A\0B'},
    {hive: 'HKCU', view: '64', path: 4},
  ])
    await assert.rejects(() => registry.createKey(badKey), /INVALID_NAME/);
  await assert.rejects(
    () => registry.hasKey({hive: 'HKCU', view: '64', path: 'A\\\\B'}),
    /INVALID_NAME/,
  );
  for (const badName of [null, 7, 'a\0b'])
    await assert.rejects(() => registry.getValue(key, badName), /INVALID_NAME/);
  for (const badValue of [
    null,
    undefined,
    {type: '1', data: new Uint8Array()},
    {type: 1, data: [1]},
    {type: -1, data: new Uint8Array()},
    {type: 2 ** 32, data: new Uint8Array()},
    {type: 1.5, data: new Uint8Array()},
  ])
    await assert.rejects(() => registry.setValue(key, 'x', badValue), /INVALID_VALUE/);
  await registry.setValue(key, 'Bytes', {type: 123, data: bytes(1, 2)});
  const read = await registry.getValue(key, 'bytes');
  assert.deepEqual([...read.data], [1, 2]);
  read.data[0] = 9;
  assert.deepEqual([...(await registry.getValue(key, 'BYTES')).data], [1, 2]);
});

test('StoredRegistry folds keys, isolates hives/views and deletes only matching subtrees', async () => {
  const registry = new StoredRegistry(new MemoryStore());
  const key = {hive: 'HKCU', view: '32', path: 'Software\\Test'};
  await registry.createKey(key);
  assert.equal(await registry.hasKey({...key, path: 'software\\TEST'}), true);
  await registry.setValue(key, 'Value', registryDword(1));
  await registry.setValue({...key, path: 'SOFTWARE\\test'}, 'value', registryDword(2));
  const values = (await registry.enumerate(key)).values;
  assert.deepEqual(
    values.map((value) => value.name),
    ['Value'],
  );
  assert.deepEqual([...values[0].data], [2, 0, 0, 0]);
  await registry.setValue(key, 'slash/name', {type: REG.BINARY, data: bytes(7)});
  await registry.setValue(key, '%', {type: REG.NONE, data: new Uint8Array()});
  assert.deepEqual(
    (await registry.enumerate(key)).values.map((value) => value.name),
    ['Value', 'slash/name', '%'],
  );
  await registry.createKey({...key, path: 'Software\\Testing'});
  await registry.createKey({...key, path: 'Software\\Test\\Child'});
  await registry.createKey({...key, hive: 'HKLM', path: 'Software\\Test'});
  await registry.createKey({...key, view: '64', path: 'Software\\Test'});
  await assert.rejects(() => registry.deleteKey(key), /NOT_EMPTY/);
  assert.deepEqual((await registry.enumerate(key)).subkeys, ['Child']);
  await assert.rejects(() => registry.deleteKey({...key, path: ''}), /INVALID_NAME/);
  assert.equal(await registry.hasKey({...key, path: ''}), true);
  await registry.deleteValue(key, 'SLASH/NAME');
  await assert.rejects(() => registry.deleteValue(key, 'slash/name'), /NOT_FOUND/);
  await registry.deleteKey(key, true);
  assert.equal(await registry.hasKey(key), false);
  assert.equal(await registry.hasKey({...key, path: 'Software\\Testing'}), true);
  assert.equal(await registry.hasKey({...key, path: 'Software'}), true);
  assert.equal(await registry.hasKey({...key, hive: 'HKLM'}), true);
  assert.equal(await registry.hasKey({...key, view: '64'}), true);
  await assert.rejects(() => registry.deleteKey(key), /NOT_FOUND/);
  assert.equal(await registry.hasKey({...key, path: ''}), true);
  await registry.setValue({...key, path: ''}, 'RootValue', registryString('ok'));
  assert.equal((await registry.getValue({...key, path: ''}, 'rootvalue')).type, REG.SZ);
});

test('StoredRegistry rejects corrupt documents and preserves their raw bytes', async () => {
  const store = new MemoryStore();
  const registry = new StoredRegistry(store);
  const key = {hive: 'HKCU', view: '64', path: 'Software\\Corrupt'};
  const parent = {...key, path: 'Software'};
  const id = 'registry:HKCU:64/SOFTWARE/CORRUPT';
  await registry.createKey(parent);
  await store.update((records) => {
    records.set(id, Uint8Array.of(0xff, 0xfe));
  });
  const before = [...(await store.snapshot()).get(id)];
  for (const action of [
    () => registry.getValue(key, 'x'),
    () => registry.setValue(key, 'x', registryDword(1)),
    () => registry.deleteValue(key, 'x'),
    () => registry.deleteKey(key, true),
    () => registry.createKey(key),
    () => registry.enumerate(parent),
  ])
    await assert.rejects(action, /Corrupt registry document/);
  assert.deepEqual([...(await store.snapshot()).get(id)], before);
  const encoder = new TextEncoder();
  for (const document of [
    {path: 'Software\\Other', values: []},
    {path: 'Software\\Corrupt\\Extra', values: []},
    {
      path: 'Software\\Corrupt',
      values: [
        {name: 'A', type: 1, data: [0]},
        {name: 'a', type: 1, data: [1]},
      ],
    },
    {path: 'Software\\Corrupt', values: [{name: 'A', type: -1, data: []}]},
    {path: 'Software\\Corrupt', values: [{name: 'A', type: 1, data: [256]}]},
    {path: 'Software\\Corrupt', values: 'bad'},
    {path: 'Software\\\\Corrupt', values: []},
  ]) {
    await store.update((records) => {
      records.set(id, encoder.encode(JSON.stringify(document)));
    });
    await assert.rejects(() => registry.getValue(key, 'A'), /Corrupt registry document/);
    await assert.rejects(
      () => registry.setValue(key, 'B', registryDword(2)),
      /Corrupt registry document/,
    );
    await assert.rejects(() => registry.createKey(key), /Corrupt registry document/);
  }
  await store.update((records) => {
    records.set(id, encoder.encode(JSON.stringify({path: '', values: []})));
  });
  await assert.rejects(() => registry.enumerate(parent), /Corrupt registry document/);
});

// ---------------------------------------------------------------------------
// installation-cache.ts

const missingEntry = () => new DOMException('Missing entry', 'NotFoundError');

class CacheFile {
  kind = 'file';
  contents = new Blob();
  constructor(name, storage) {
    this.name = name;
    this.storage = storage;
  }
  async getFile() {
    return this.contents;
  }
  async createWritable() {
    const parts = [];
    return {
      write: async (chunk) => {
        parts.push(typeof chunk === 'string' ? chunk : chunk.slice());
      },
      close: async () => {
        await this.storage.beforeClose?.(this.name);
        this.contents = new Blob(parts);
      },
      abort: async () => {},
    };
  }
}

class CacheDirectory {
  kind = 'directory';
  children = new Map();
  constructor(name, storage) {
    this.name = name;
    this.storage = storage;
  }
  async getDirectoryHandle(name, {create = false} = {}) {
    if (!this.children.has(name)) {
      if (!create) throw missingEntry();
      this.children.set(name, new CacheDirectory(name, this.storage));
    }
    const child = this.children.get(name);
    assert.equal(child.kind, 'directory');
    return child;
  }
  async getFileHandle(name, {create = false} = {}) {
    if (!this.children.has(name)) {
      if (!create) throw missingEntry();
      this.children.set(name, new CacheFile(name, this.storage));
    }
    const child = this.children.get(name);
    assert.equal(child.kind, 'file');
    return child;
  }
  async removeEntry(name) {
    if (!this.children.delete(name)) throw missingEntry();
  }
  async *entries() {
    yield* this.children.entries();
  }
}

function cacheStorage() {
  const result = {
    getDirectory: async () => root,
    estimate: async () => ({quota: 1e9, usage: 0}),
    persist: async () => true,
  };
  const root = new CacheDirectory('', result);
  return {...result, root};
}

function cacheInstallation(text) {
  return {
    files: [
      {
        path: '/data/file.bin',
        source: new BlobSource(new Blob([text])),
        lastModifiedMs: 1234,
      },
    ],
    metadata: {edition: 'synthetic'},
    attachments: {},
  };
}

async function cacheText(cache, key) {
  const cached = await cache.open(key);
  const file = cached.files[0];
  return new TextDecoder().decode(await file.source.read(0, file.source.size));
}

test('BrowserInstallationCache rejects unsafe file paths and prefix conflicts before cache creation', async () => {
  for (const path of [
    '',
    '/',
    '.',
    'a/',
    'a//b',
    '/a/../b',
    '../escape',
    '/a\\b',
    '/a:b',
    '/a\0b',
    './a',
  ]) {
    const backing = cacheStorage();
    const cache = new BrowserInstallationCache(backing);
    const input = cacheInstallation('x');
    input.files = [{path, source: new BlobSource(new Blob(['x'])), lastModifiedMs: 1}];
    await assert.rejects(
      () => cache.save('game', input),
      /Invalid browser installation cache file/,
      JSON.stringify(path),
    );
    assert.equal(await cache.open('game'), null);
  }
  for (const paths of [
    ['/a', '/a/b'],
    ['/a/b', '/a'],
    ['a', '/a'],
    ['data/file', '/data/file/child'],
  ]) {
    const backing = cacheStorage();
    const cache = new BrowserInstallationCache(backing);
    const input = cacheInstallation('x');
    input.files = paths.map((path, index) => ({
      path,
      source: new BlobSource(new Blob(['x' + index])),
      lastModifiedMs: 1,
    }));
    await assert.rejects(
      () => cache.save('game', input),
      /Conflicting browser installation cache paths|Invalid browser installation cache file/,
    );
    assert.equal(await cache.open('game'), null);
  }
  const backing = cacheStorage();
  const cache = new BrowserInstallationCache(backing);
  const legacy = cacheInstallation('legacy');
  legacy.files[0].path = 'data/legacy.bin';
  await cache.save('game', legacy);
  assert.equal((await cache.open('game')).files[0].path, 'data/legacy.bin');
});

test('BrowserInstallationCache validates tampered manifests when opening', async () => {
  const backing = cacheStorage();
  const cache = new BrowserInstallationCache(backing);
  const input = cacheInstallation('original');
  input.files.push({
    path: '/data/second.bin',
    source: new BlobSource(new Blob(['two'])),
    lastModifiedMs: 1,
  });
  await cache.save('game', input);
  const root = await backing.root.getDirectoryHandle('vn-web-engine-installations');
  const directory = await root.getDirectoryHandle('installation-game');
  const pointer = JSON.parse(await (await directory.getFileHandle('current.json')).contents.text());
  const generation = await directory.getDirectoryHandle(pointer.generation);
  const manifestFile = await generation.getFileHandle('manifest.json');
  const original = JSON.parse(await manifestFile.contents.text());
  for (const manifest of [
    {...original, files: [{...original.files[0], path: '/../escape'}, original.files[1]]},
    {...original, files: [{...original.files[0], path: '/data'}, original.files[1]]},
    {...original, files: [original.files[0], {...original.files[1], path: original.files[0].path}]},
    {...original, directories: ['/data/file.bin/child']},
  ]) {
    manifestFile.contents = new Blob([JSON.stringify(manifest)]);
    await assert.rejects(
      () => cache.open('game'),
      /Invalid browser installation cache file|Conflicting browser installation cache paths/,
    );
  }
  manifestFile.contents = new Blob([JSON.stringify(original)]);
  assert.equal((await cache.open('game')).files.length, 2);
});

test('BrowserInstallationCache evicts stale generations and keeps the current copy on admission failure', async () => {
  const backing = cacheStorage();
  const cache = new BrowserInstallationCache(backing);
  await cache.save('game', cacheInstallation('one'));
  const root = await backing.root.getDirectoryHandle('vn-web-engine-installations');
  const directory = await root.getDirectoryHandle('installation-game');
  await directory.getDirectoryHandle('generation-stale', {create: true});
  await directory.getDirectoryHandle('generation-orphan', {create: true});
  backing.estimate = async () => ({quota: 1, usage: 0});
  await assert.rejects(
    () => cache.save('game', cacheInstallation('blocked')),
    /Not enough browser storage/,
  );
  let directories = [...directory.children.values()]
    .filter((entry) => entry.kind === 'directory')
    .map((entry) => entry.name);
  assert.equal(
    directories.some((name) => name === 'generation-stale' || name === 'generation-orphan'),
    false,
  );
  assert.equal(directories.length, 1);
  assert.equal(await cacheText(cache, 'game'), 'one');
  backing.estimate = async () => ({quota: 1e9, usage: 0});
  await cache.save('game', cacheInstallation('two'));
  directories = [...directory.children.values()]
    .filter((entry) => entry.kind === 'directory')
    .map((entry) => entry.name);
  assert.equal(directories.length, 1);
  assert.equal(await cacheText(cache, 'game'), 'two');
});

test('BrowserInstallationCache encodes unusual cache keys without traversal or coercion', async () => {
  const backing = cacheStorage();
  const cache = new BrowserInstallationCache(backing);
  for (const key of ['', 5, null, undefined])
    await assert.rejects(() => cache.save(key, cacheInstallation('x')), /key is required/);
  const lone = 'game-\ud800';
  await cache.save(lone, cacheInstallation('lone'));
  assert.equal(await cacheText(cache, lone), 'lone');
  await cache.save('..', cacheInstallation('dots'));
  assert.equal(await cacheText(cache, '..'), 'dots');
  await cache.save('a/b', cacheInstallation('slash'));
  await cache.save('a%2Fb', cacheInstallation('percent'));
  assert.equal(await cacheText(cache, 'a/b'), 'slash');
  assert.equal(await cacheText(cache, 'a%2Fb'), 'percent');
  const root = await backing.root.getDirectoryHandle('vn-web-engine-installations');
  const names = [...root.children.keys()];
  assert.equal(names.includes('installation-game-%ud800'), true);
  assert.equal(names.includes('installation-..'), true);
  assert.equal(names.includes('installation-a%2Fb'), true);
  assert.equal(names.includes('installation-a%252Fb'), true);
});
