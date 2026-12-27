import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { gzipSync } from 'fflate';
import { AppError } from '../../core/errors.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition } from '../../domain/offline.js';
import { ObsidianOfflineDatabaseStore } from '../../obsidian/offline-store.js';

(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

const PLUGIN_ID = 'test-plugin';
const ROOT = `.obsidian/plugins/${PLUGIN_ID}/offline`;
const ID = 'test:book';
const ENCODED = encodeURIComponent(ID);

type Failure = (path: string, target?: string) => boolean;

class FakeAdapter {
  readonly files = new Map<string, string | Uint8Array>();
  readonly dirs = new Set<string>();
  private readonly failures = new Map<string, Failure>();

  fail(operation: string, predicate: Failure): void {
    this.failures.set(operation, predicate);
  }

  clearFailures(): void {
    this.failures.clear();
  }

  private check(operation: string, path: string, target?: string): void {
    const failure = this.failures.get(operation);
    if (failure?.(path, target)) throw new Error(`injected ${operation} failure for ${path}`);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }

  async mkdir(path: string): Promise<void> {
    this.check('mkdir', path);
    this.dirs.add(path);
  }

  async read(path: string): Promise<string> {
    this.check('read', path);
    const value = this.files.get(path);
    if (typeof value !== 'string') throw new Error(`not a text file: ${path}`);
    return value;
  }

  async write(path: string, data: string): Promise<void> {
    this.check('write', path);
    this.files.set(path, data);
    this.ensureParent(path);
  }

  async remove(path: string, recursive = false): Promise<void> {
    this.check('remove', path);
    if (this.files.delete(path)) return;
    if (!recursive && !this.dirs.has(path)) return;
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.files.delete(key);
    }
    for (const key of [...this.dirs]) {
      if (key === path || key.startsWith(`${path}/`)) this.dirs.delete(key);
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    this.check('rename', oldPath, newPath);
    if (this.files.has(oldPath)) {
      const value = this.files.get(oldPath)!;
      this.files.delete(oldPath);
      this.files.set(newPath, value);
      this.ensureParent(newPath);
      return;
    }
    if (!this.dirs.has(oldPath)) throw new Error(`missing rename source: ${oldPath}`);
    for (const [key, value] of [...this.files]) {
      if (!key.startsWith(`${oldPath}/`)) continue;
      this.files.delete(key);
      this.files.set(`${newPath}${key.slice(oldPath.length)}`, value);
    }
    for (const dir of [...this.dirs]) {
      if (dir !== oldPath && !dir.startsWith(`${oldPath}/`)) continue;
      this.dirs.delete(dir);
      this.dirs.add(`${newPath}${dir.slice(oldPath.length)}`);
    }
    this.ensureParent(newPath);
  }

  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    this.check('list', path);
    const prefix = `${path}/`;
    const files = [...this.files.keys()].filter(key => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'));
    const folders = new Set<string>();
    for (const key of [...this.files.keys(), ...this.dirs]) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) folders.add(`${prefix}${rest.slice(0, slash)}`);
    }
    return { files: files.sort(), folders: [...folders].sort() };
  }

  has(path: string): boolean {
    return this.files.has(path) || this.dirs.has(path);
  }

  private ensureParent(path: string): void {
    const slash = path.lastIndexOf('/');
    if (slash > 0) this.dirs.add(path.slice(0, slash));
  }
}

function store(adapter: FakeAdapter): ObsidianOfflineDatabaseStore {
  const app = { vault: { configDir: '.obsidian', adapter } };
  return new ObsidianOfflineDatabaseStore(app as never, `.obsidian/plugins/${PLUGIN_ID}`, [0]);
}

function storeWithRetries(adapter: FakeAdapter, retryDelays: number[]): ObsidianOfflineDatabaseStore {
  const app = { vault: { configDir: '.obsidian', adapter } };
  return new ObsidianOfflineDatabaseStore(app as never, `.obsidian/plugins/${PLUGIN_ID}`, retryDelays);
}

function textHttp(text: string): HttpClient {
  return {
    getText: async () => ({ status: 200, text, headers: {} }),
    getJson: async () => { throw new Error('not used'); },
  };
}

function bytesHttp(bytes: Uint8Array): HttpClient {
  return {
    getText: async () => { throw new Error('not used'); },
    getJson: async () => { throw new Error('not used'); },
    getBytes: async () => ({ status: 200, bytes, headers: {} }),
  };
}

function definition(_content: string, sha256?: string): OfflineDatabaseDefinition {
  return {
    id: ID,
    providerId: 'test',
    kind: 'hadith',
    label: 'Test Book',
    description: '',
    parts: [{
      id: 'book',
      label: 'Book',
      url: 'https://example.com/book.json',
      fileName: 'book.json',
      ...(sha256 ? { sha256 } : {}),
    }],
  };
}

function datasetDefinition(bytes: Uint8Array, sha256?: string): OfflineDatabaseDefinition {
  return {
    id: ID,
    providerId: 'test',
    kind: 'hadith',
    label: 'Test Book',
    description: '',
    dataset: { key: 'test__book', version: 2, sha256: sha256 ?? '0'.repeat(64), size: bytes.length, updatedAt: '2026-12-02T00:00:00Z', removed: false },
    parts: [{
      id: 'dataset',
      label: 'Dataset',
      url: 'https://example.com/dataset.json.gz',
      fileName: 'dataset.json.gz',
      encoding: 'gzip',
      bundle: true,
      ...(sha256 ? { sha256 } : {}),
    }],
  };
}

function seedFolder(adapter: FakeAdapter, folder: string, content: string): void {
  void adapter.mkdir(ROOT);
  void adapter.mkdir(`${ROOT}/${folder}`);
  const part = JSON.stringify({ content });
  adapter.files.set(`${ROOT}/${folder}/book.json`, part);
  adapter.files.set(`${ROOT}/${folder}/manifest.json`, JSON.stringify({
    version: 1,
    id: ID,
    providerId: 'test',
    kind: 'hadith',
    label: 'Test Book',
    description: '',
    installedAt: 1,
    sizeBytes: part.length,
    parts: { book: { fileName: 'book.json', bytes: part.length } },
  }));
}

test('a failed temporary write leaves the previous install intact', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  adapter.fail('write', path => path.includes('.installing-'));
  await assert.rejects(() => service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal));
  adapter.clearFailures();
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
  assert.equal((await service.listInstalled()).length, 1);
});

test('a failed move to backup leaves the previous install intact', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  adapter.fail('rename', (_path, target) => Boolean(target?.includes('.backup-')));
  await assert.rejects(() => service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal));
  adapter.clearFailures();
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
});

test('a failed move into place restores the backup', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  adapter.fail('rename', (path, target) => path.includes('.installing-') && target === `${ROOT}/${ENCODED}`);
  await assert.rejects(() => service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal));
  adapter.clearFailures();
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
});

test('a failed backup deletion still completes the new install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  adapter.fail('remove', path => path.includes('.backup-'));
  await service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 2 });
  adapter.clearFailures();
  await service.recoverInterruptedInstalls();
  assert.equal((await service.listInstalled()).length, 1);
});

test('removal renames the database first and deletes it in the background', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  adapter.fail('remove', path => path.includes('.removing-'));
  await service.remove(ID);
  assert.equal(await service.getJson(ID, 'book'), null);
  assert.deepEqual(await service.listInstalled(), []);
  const listing = await adapter.list(ROOT);
  assert.equal(listing.folders.some(folder => folder.includes('.removing-')), true);
  adapter.clearFailures();
  await service.cleanupStaleRemovingDirectories();
  const after = await adapter.list(ROOT);
  assert.equal(after.folders.some(folder => folder.includes('.removing-')), false);
});

test('cachedInstalled is null until the index is warm and then returns copies', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  // Installing invalidates the index, so a synchronous read must report a miss.
  assert.equal(service.cachedInstalled(), null);
  const installed = await service.listInstalled();
  const cached = service.cachedInstalled();
  assert.equal(cached?.length, 1);
  assert.notEqual(cached, installed);
  assert.notEqual(cached?.[0], installed[0]);
  assert.notEqual(cached?.[0]?.parts, installed[0]?.parts);
  assert.deepEqual(service.cachedInstalled()?.[0]?.parts, ['book']);
});

test('a checksum mismatch installs nothing', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await assert.rejects(() => service.install(definition('{"v":1}', '0'.repeat(64)), textHttp('{"v":1}'), new AbortController().signal));
  assert.deepEqual(await service.listInstalled(), []);
});

test('installed data remains readable without any catalog or manifest', async () => {
  const adapter = new FakeAdapter();
  await store(adapter).install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  // A new store instance represents an Obsidian restart with no manifest request.
  const restarted = store(adapter);
  assert.deepEqual(await restarted.getJson(ID, 'book'), { v: 1 });
  assert.equal((await restarted.listInstalled())[0]?.id, ID);
});

test('legacy binary parts are ignored without deleting the installed data', async () => {
  const adapter = new FakeAdapter();
  const manifest = {
    version: 1,
    id: ID,
    providerId: 'test',
    kind: 'hadith',
    label: 'Test Book',
    description: '',
    installedAt: 1,
    sizeBytes: 3,
    parts: { book: { fileName: 'book.sqlite', bytes: 3, binary: true } },
  };
  adapter.files.set(`${ROOT}/${ENCODED}/manifest.json`, JSON.stringify(manifest));
  adapter.files.set(`${ROOT}/${ENCODED}/book.sqlite`, new Uint8Array([1, 2, 3]));
  const service = store(adapter);
  assert.equal(await service.getJson(ID, 'book'), null);
  assert.equal(adapter.has(`${ROOT}/${ENCODED}/book.sqlite`), true);
});

test('a corrupted gzip bundle fails cleanly and keeps the prior install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  await assert.rejects(
    () => service.install(datasetDefinition(new Uint8Array([1, 2, 3])), bytesHttp(new Uint8Array([1, 2, 3])), new AbortController().signal),
    (error: unknown) => error instanceof Error && /compressed data is corrupted/i.test(error.message),
  );
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
});

test('a gzipped bundle installs every part and records dataset metadata', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const bundle = gzipSync(new TextEncoder().encode(JSON.stringify({ version: 1, id: ID, parts: { book: { content: 'bundle' } } })));
  const sha256 = createHash('sha256').update(bundle).digest('hex');
  const installed = await service.install(datasetDefinition(bundle, sha256), bytesHttp(bundle), new AbortController().signal);
  assert.equal(installed.version, 2);
  assert.equal(installed.sha256, sha256);
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'bundle' });
});

test('a gzipped multi-part bundle installs every part', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const bundle = gzipSync(new TextEncoder().encode(JSON.stringify({
    version: 1,
    id: ID,
    parts: {
      arabic: { content: 'AR', rows: [{ id: 1 }, { id: 2 }] },
      translation: { content: 'EN', rows: [{ id: 1 }] },
    },
  })));
  const sha256 = createHash('sha256').update(bundle).digest('hex');
  const installed = await service.install(datasetDefinition(bundle, sha256), bytesHttp(bundle), new AbortController().signal);
  assert.deepEqual([...installed.parts].sort(), ['arabic', 'translation']);
  assert.deepEqual(await service.getJson(ID, 'arabic'), { content: 'AR', rows: [{ id: 1 }, { id: 2 }] });
  assert.deepEqual(await service.getJson(ID, 'translation'), { content: 'EN', rows: [{ id: 1 }] });
});

test('startup recovery promotes a complete temporary install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.installing-1-abc`, 'temp');
  await service.recoverInterruptedInstalls();
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'temp' });
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.installing-1-abc`), false);
});

test('startup recovery restores a backup when the primary is missing', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.backup-1-abc`, 'backup');
  await service.recoverInterruptedInstalls();
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'backup' });
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.backup-1-abc`), false);
});

test('startup recovery keeps a valid primary and removes the backup', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, ENCODED, 'primary');
  seedFolder(adapter, `${ENCODED}.backup-1-abc`, 'backup');
  await service.recoverInterruptedInstalls();
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'primary' });
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.backup-1-abc`), false);
});

test('startup recovery prefers a backup over a temporary install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.backup-1-abc`, 'backup');
  seedFolder(adapter, `${ENCODED}.installing-1-abc`, 'temp');
  await service.recoverInterruptedInstalls();
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'backup' });
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.installing-1-abc`), false);
});

test('startup recovery replaces an invalid primary with a valid backup', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, ENCODED, 'broken');
  adapter.files.delete(`${ROOT}/${ENCODED}/book.json`);
  seedFolder(adapter, `${ENCODED}.backup-1-abc`, 'backup');
  await service.recoverInterruptedInstalls();
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'backup' });
});

test('listInstalled retries recovery after a transient adapter failure', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.installing-1-abc`, 'temp');
  let failedOnce = false;
  adapter.fail('list', path => path === ROOT && !failedOnce && (failedOnce = true));

  // The first attempt cannot enumerate the root; listing must still succeed.
  assert.deepEqual(await service.listInstalled(), []);
  // The second attempt retries recovery and promotes the complete temporary copy.
  const installed = await service.listInstalled();
  assert.equal(installed.length, 1);
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'temp' });
});

function controlledTextHttp(text: string): { http: HttpClient; release: () => void; started: () => boolean } {
  let release!: () => void;
  let started = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  return {
    http: {
      getText: async (_url: string, signal: AbortSignal) => {
        started = true;
        await gate;
        if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        return { status: 200, text, headers: {} };
      },
      getJson: async () => { throw new Error('not used'); },
    },
    release,
    started: () => started,
  };
}

async function waitForStart(started: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !started(); attempt++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(started(), true, 'install did not reach the download step');
}

test('a second concurrent install can cancel without cancelling the first', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const controlled = controlledTextHttp('{"v":1}');
  const first = service.install(definition('{"v":1}'), controlled.http, new AbortController().signal);
  await waitForStart(controlled.started);

  const secondController = new AbortController();
  const second = service.install(definition('{"v":1}'), textHttp('{"v":2}'), secondController.signal);
  secondController.abort();
  await assert.rejects(() => second, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');

  controlled.release();
  await first;
  assert.equal((await service.listInstalled()).length, 1);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
});

test('aborting the initiating install rejects only its waiter and lets concurrent waiters finish', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const controlled = controlledTextHttp('{"v":1}');
  const firstController = new AbortController();
  const first = service.install(definition('{"v":1}'), controlled.http, firstController.signal);
  await waitForStart(controlled.started);

  const second = service.install(definition('{"v":1}'), textHttp('{"v":2}'), new AbortController().signal);
  firstController.abort();
  // The fake HTTP client is not the Obsidian one, so release it to observe the
  // abort. The real client rejects as soon as the signal fires.
  controlled.release();
  await assert.rejects(() => first, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  const installed = await second;
  assert.deepEqual(installed.parts, ['book']);
  assert.equal((await service.listInstalled()).length, 1);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
});

test('aborting every concurrent waiter cancels the shared install before a replacement starts', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const controlled = controlledTextHttp('{"v":1}');
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = service.install(definition('{"v":1}'), controlled.http, firstController.signal);
  await waitForStart(controlled.started);
  const second = service.install(definition('{"v":1}'), textHttp('{"v":2}'), secondController.signal);

  firstController.abort();
  secondController.abort();
  const replacement = service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal);
  controlled.release();
  await assert.rejects(() => first, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  await assert.rejects(() => second, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  const installed = await replacement;
  assert.deepEqual(installed.parts, ['book']);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 2 });
  assert.equal((await service.listInstalled()).length, 1);
});

test('a warm listInstalled reuses the cached index without rereading manifests', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  await service.listInstalled();
  // Let the one-time background cleanup finish before measuring the warm path.
  await new Promise(resolve => setTimeout(resolve, 5));

  let manifestReads = 0;
  const originalRead = adapter.read.bind(adapter);
  adapter.read = async (path: string) => {
    if (path.endsWith('/manifest.json')) manifestReads++;
    return originalRead(path);
  };
  const second = await service.listInstalled();
  assert.equal(second.length, 1);
  assert.equal(manifestReads, 0);
});

test('installing and removing invalidate the cached installed index', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  assert.equal(service.cachedInstalled(), null);
  await service.listInstalled();
  assert.equal(service.cachedInstalled()?.length, 1);
  await service.remove(ID);
  assert.equal(service.cachedInstalled(), null);
});

test('stale removing folders are cleaned in the background after listing', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const stale = `${ROOT}/${ENCODED}.removing-1-abc`;
  void adapter.mkdir(ROOT);
  void adapter.mkdir(stale);
  adapter.files.set(`${stale}/book.json`, '{}');

  const installed = await service.listInstalled();
  assert.deepEqual(installed, []);
  for (let attempt = 0; attempt < 200 && adapter.has(stale); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.equal(adapter.has(stale), false);
});

test('the manager-open path never sleeps on retry delays', async () => {
  const adapter = new FakeAdapter();
  const service = storeWithRetries(adapter, [600]);
  const broken = `${ROOT}/${ENCODED}.installing-1-abc`;
  void adapter.mkdir(ROOT);
  void adapter.mkdir(broken);
  // A manifest whose part file is missing is unusable, so recovery attempts a
  // synchronous removal. The adapter keeps failing that removal.
  adapter.files.set(`${broken}/manifest.json`, JSON.stringify({
    version: 1,
    id: ID,
    providerId: 'test',
    kind: 'hadith',
    label: 'Test Book',
    description: '',
    installedAt: 1,
    sizeBytes: 1,
    parts: { book: { fileName: 'book.json', bytes: 1 } },
  }));
  adapter.fail('remove', path => path.includes('.installing-') || path.includes('.removing-'));

  const started = Date.now();
  const installed = await service.listInstalled();
  const elapsed = Date.now() - started;
  assert.deepEqual(installed, []);
  assert.ok(elapsed < 300, `foreground listInstalled took ${elapsed}ms`);
  adapter.clearFailures();
});

test('a corrupt manifest does not hide the healthy installed databases', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  const corruptId = 'test:corrupt';
  await service.install({ ...definition('{"v":2}'), id: corruptId }, textHttp('{"v":2}'), new AbortController().signal);

  // Truncate one manifest on disk, as a partial write or sync conflict would.
  adapter.files.set(`${ROOT}/${encodeURIComponent(corruptId)}/manifest.json`, '{"version":1,"id"');

  // A new store instance represents an Obsidian restart.
  const restarted = store(adapter);
  const installed = await restarted.listInstalled();
  assert.deepEqual(installed.map(database => database.id), [ID]);
  assert.deepEqual([...restarted.corruptManifestIds()], [corruptId]);
  // The corrupt copy is still removable, and the healthy database stays listed.
  await restarted.remove(corruptId);
  assert.deepEqual((await restarted.listInstalled()).map(database => database.id), [ID]);
  assert.deepEqual(await restarted.getJson(ID, 'book'), { v: 1 });
});

test('install settles an interrupted earlier install before staging its copy', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.installing-1-abc`, 'stale');

  const installed = await service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal);
  // Recovery ran before the new copy was staged, so the leftover temporary
  // folder is already gone instead of lingering until the next restart.
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.installing-1-abc`), false);
  assert.deepEqual(installed.parts, ['book']);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 2 });
});

test('install still publishes every part when the pre-install recovery fails', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  seedFolder(adapter, `${ENCODED}.installing-1-abc`, 'stale');
  let failedOnce = false;
  adapter.fail('list', path => path === ROOT && !failedOnce && (failedOnce = true));

  // Recovery fails transiently; the install must still stage and publish every part.
  const installed = await service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal);
  adapter.clearFailures();
  assert.deepEqual(installed.parts, ['book']);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 2 });
  // The next listing retries recovery and retires the leftover folder.
  assert.equal((await service.listInstalled()).length, 1);
  assert.equal(adapter.has(`${ROOT}/${ENCODED}.installing-1-abc`), false);
});

test('recovery never deletes the temporary folder of an in-flight install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  // Pause the install while it is writing the manifest, after the part file is
  // already in the temporary folder (so the folder is visible to a listing).
  const originalWrite = adapter.write.bind(adapter);
  let releaseWrite!: () => void;
  let reachedManifest = false;
  const gate = new Promise<void>(resolve => { releaseWrite = resolve; });
  adapter.write = async (path: string, data: string) => {
    if (path.includes('.installing-') && path.endsWith('/manifest.json')) {
      reachedManifest = true;
      await gate;
    }
    return originalWrite(path, data);
  };

  const installing = service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  await waitForStart(() => reachedManifest);

  const tempFolder = [...adapter.dirs].find(dir => dir.includes('.installing-'));
  assert.ok(tempFolder, 'install did not create a temporary folder');
  assert.equal(adapter.has(`${tempFolder}/book.json`), true);

  await service.recoverInterruptedInstalls();
  assert.equal(adapter.has(`${tempFolder}/book.json`), true, 'recovery deleted a live temporary install');

  releaseWrite();
  await installing;
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
  assert.equal((await service.listInstalled()).length, 1);
});

test('remove during an in-flight install is not undone by the install', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const controlled = controlledTextHttp('{"v":1}');
  const installing = service.install(definition('{"v":1}'), controlled.http, new AbortController().signal);
  await waitForStart(controlled.started);

  const removing = service.remove(ID);
  // Let the removal reach the install lock, then finish the download.
  await new Promise(resolve => setTimeout(resolve, 5));
  controlled.release();
  await installing;
  await removing;

  assert.equal(await service.getJson(ID, 'book'), null);
  assert.deepEqual(await service.listInstalled(), []);
});

test('a bundle update clears remembered checksum verifications', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const firstBundle = gzipSync(new TextEncoder().encode(JSON.stringify({ version: 1, id: ID, parts: { book: { content: 'first' } } })));
  await service.install(datasetDefinition(firstBundle), bytesHttp(firstBundle), new AbortController().signal);
  // Reading verifies and remembers `${ID}:book`, a part that is not declared in
  // `definition.parts` (which only names the bundle part 'dataset').
  assert.deepEqual(await service.getJson(ID, 'book'), { content: 'first' });

  const secondBundle = gzipSync(new TextEncoder().encode(JSON.stringify({ version: 1, id: ID, parts: { book: { content: 'second' } } })));
  await service.install(datasetDefinition(secondBundle), bytesHttp(secondBundle), new AbortController().signal);

  // Tamper with the newly installed part: a stale verification flag would let
  // this corrupted payload through without a checksum check.
  adapter.files.set(`${ROOT}/${ENCODED}/book.json`, JSON.stringify({ content: 'tampered' }));
  await assert.rejects(
    () => service.getJson(ID, 'book'),
    (error: unknown) => error instanceof AppError && /corrupted/iu.test(error.message),
  );
});

test('checksum verification runs again after cached parts are dropped', async () => {
  for (const drop of [
    (service: ObsidianOfflineDatabaseStore) => service.releaseCachedPart(ID, 'book'),
    (service: ObsidianOfflineDatabaseStore) => service.clearMemory(),
  ]) {
    const adapter = new FakeAdapter();
    const service = store(adapter);
    await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
    assert.deepEqual(await service.getJson(ID, 'book'), { v: 1 });
    adapter.files.set(`${ROOT}/${ENCODED}/book.json`, JSON.stringify({ v: 'tampered' }));
    drop(service);
    await assert.rejects(
      () => service.getJson(ID, 'book'),
      (error: unknown) => error instanceof AppError && /corrupted/iu.test(error.message),
    );
  }
});

test('manifests with unsafe part file names are rejected', async () => {
  for (const fileName of ['../escape.json', 'sub/book.json', '..\\escape.json', '..', 'book.json\0']) {
    const adapter = new FakeAdapter();
    void adapter.mkdir(ROOT);
    void adapter.mkdir(`${ROOT}/${ENCODED}`);
    const manifest = {
      version: 1, id: ID, providerId: 'test', kind: 'hadith', label: 'Test Book', description: '',
      installedAt: 1, sizeBytes: 2, parts: { book: { fileName, bytes: 2 } },
    };
    adapter.files.set(`${ROOT}/${ENCODED}/manifest.json`, JSON.stringify(manifest));
    adapter.files.set(`${ROOT}/${ENCODED}/book.json`, '{}');
    const service = store(adapter);
    await assert.rejects(
      () => service.getJson(ID, 'book'),
      (error: unknown) => error instanceof AppError && /corrupted/iu.test(error.message),
      fileName,
    );
    assert.deepEqual(await service.listInstalled(), [], fileName);
    assert.deepEqual([...service.corruptManifestIds()], [ID], fileName);
  }
});

test('a listing that started before a removal does not overwrite the invalidated cache', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  let releaseRead!: () => void;
  let reached = false;
  const gate = new Promise<void>(resolve => { releaseRead = resolve; });
  const originalRead = adapter.read.bind(adapter);
  adapter.read = async (path: string) => {
    if (!reached && path.endsWith('/manifest.json')) {
      reached = true;
      const value = await originalRead(path);
      await gate;
      return value;
    }
    return originalRead(path);
  };
  const listing = service.listInstalled();
  await waitForStart(() => reached);
  await service.remove(ID);
  releaseRead();
  const listed = await listing;
  assert.equal(listed.length, 1);
  assert.equal(service.cachedInstalled(), null);
  assert.deepEqual(await service.listInstalled(), []);
});

test('a removal holds the per-database lock while a new install waits', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  await service.install(definition('{"v":1}'), textHttp('{"v":1}'), new AbortController().signal);
  const originalRename = adapter.rename.bind(adapter);
  let releaseRename!: () => void;
  let reached = false;
  const gate = new Promise<void>(resolve => { releaseRename = resolve; });
  adapter.rename = async (oldPath: string, newPath: string) => {
    if (!reached && oldPath === `${ROOT}/${ENCODED}` && newPath.includes('.removing-')) {
      reached = true;
      await gate;
    }
    return originalRename(oldPath, newPath);
  };
  const removing = service.remove(ID);
  await waitForStart(() => reached);
  const installing = service.install(definition('{"v":2}'), textHttp('{"v":2}'), new AbortController().signal);
  releaseRename();
  await removing;
  const installed = await installing;
  assert.deepEqual(installed.parts, ['book']);
  assert.deepEqual(await service.getJson(ID, 'book'), { v: 2 });
  assert.equal((await service.listInstalled()).length, 1);
});


