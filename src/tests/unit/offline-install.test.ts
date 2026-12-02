import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { gzipSync } from 'fflate';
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

  async readBinary(path: string): Promise<ArrayBuffer> {
    this.check('readBinary', path);
    const value = this.files.get(path);
    if (!value) throw new Error(`missing file: ${path}`);
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }

  async write(path: string, data: string): Promise<void> {
    this.check('write', path);
    this.files.set(path, data);
    this.ensureParent(path);
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    this.check('writeBinary', path);
    this.files.set(path, new Uint8Array(data));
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
  return new ObsidianOfflineDatabaseStore(app as never, PLUGIN_ID, [0]);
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
      format: 'binary',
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
  await service.recoverInterruptedInstalls();
  const after = await adapter.list(ROOT);
  assert.equal(after.folders.some(folder => folder.includes('.removing-')), false);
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

