import assert from 'node:assert/strict';
import test from 'node:test';
import type { CachedOfflineCatalog } from '../../core/offline-catalog-cache.js';
import { serializeCachedOfflineCatalog } from '../../core/offline-catalog-cache.js';
import { parseDataManifest } from '../../core/data-manifest.js';
import { ObsidianOfflineCatalogStore } from '../../obsidian/offline-catalog-store.js';

const PATH = '.obsidian/plugins/test-plugin/offline-catalog.json';

class FakeAdapter {
  readonly files = new Map<string, string>();
  writeFailure: ((path: string, data: string) => boolean) | null = null;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (typeof value !== 'string') throw new Error(`missing file: ${path}`);
    return value;
  }

  async write(path: string, data: string): Promise<void> {
    if (this.writeFailure?.(path, data)) throw new Error(`injected write failure for ${path}`);
    this.files.set(path, data);
  }
}

function catalog(fetchedAt: number, pluginVersion = '2.2.6'): CachedOfflineCatalog {
  return {
    fetchedAt,
    pluginVersion,
    manifest: parseDataManifest({ schemaVersion: 1, updatedAt: '2026-12-02T10:00:00Z', datasets: {} }),
  };
}

function store(adapter: FakeAdapter): ObsidianOfflineCatalogStore {
  return new ObsidianOfflineCatalogStore({ vault: { adapter } } as never, '.obsidian/plugins/test-plugin');
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !predicate(); attempt++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(predicate(), true, 'condition was not reached');
}

test('a failed catalog write leaves the cached catalog unchanged and the write queue usable', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const first = catalog(1_000, 'v1');
  await service.write(first);
  assert.deepEqual(await service.read(), first);

  adapter.writeFailure = () => true;
  await assert.rejects(() => service.write(catalog(2_000, 'v2')));
  assert.deepEqual(await service.read(), first);
  assert.equal(JSON.parse(adapter.files.get(PATH)!).fetchedAt, 1_000);

  adapter.writeFailure = null;
  const third = catalog(3_000, 'v3');
  await service.write(third);
  assert.deepEqual(await service.read(), third);
  assert.equal(JSON.parse(adapter.files.get(PATH)!).fetchedAt, 3_000);
});

test('catalog writes are serialized in call order', async () => {
  const adapter = new FakeAdapter();
  const service = store(adapter);
  const originalWrite = adapter.write.bind(adapter);
  const order: number[] = [];
  let activeWrites = 0;
  let maxActiveWrites = 0;
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
  adapter.write = async (path: string, data: string) => {
    activeWrites++;
    maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
    order.push(JSON.parse(data).fetchedAt);
    try {
      if (order.length === 1) await firstGate;
      await originalWrite(path, data);
    } finally {
      activeWrites--;
    }
  };
  const first = catalog(1, 'a');
  const second = catalog(2, 'b');
  const writingFirst = service.write(first);
  const writingSecond = service.write(second);
  await waitFor(() => order.length === 1);
  assert.equal(order.length, 1);
  releaseFirst();
  await Promise.all([writingFirst, writingSecond]);
  assert.equal(maxActiveWrites, 1);
  assert.deepEqual(order, [1, 2]);
  assert.deepEqual(await service.read(), second);
  assert.equal(JSON.parse(adapter.files.get(PATH)!).fetchedAt, 2);
});

test('a read overlapping a successful write returns the newer catalog', async () => {
  const adapter = new FakeAdapter();
  const oldCatalog = catalog(1, 'old');
  adapter.files.set(PATH, serializeCachedOfflineCatalog(oldCatalog));
  const originalRead = adapter.read.bind(adapter);
  let reached = false;
  let releaseRead!: () => void;
  const gate = new Promise<void>(resolve => { releaseRead = resolve; });
  adapter.read = async (path: string) => {
    reached = true;
    const value = await originalRead(path);
    await gate;
    return value;
  };
  const service = store(adapter);
  const pendingRead = service.read();
  await waitFor(() => reached);
  const newer = catalog(2, 'new');
  await service.write(newer);
  releaseRead();
  assert.deepEqual(await pendingRead, newer);
  assert.deepEqual(await service.read(), newer);
});
