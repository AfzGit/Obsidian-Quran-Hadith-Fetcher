import type { App } from 'obsidian';
import type { CachedOfflineCatalog } from '../core/offline-catalog-cache';
import { parseCachedOfflineCatalog, serializeCachedOfflineCatalog } from '../core/offline-catalog-cache';
interface Adapter { exists(path:string):Promise<boolean>; read(path:string):Promise<string>; write(path:string,data:string):Promise<void>; }
function normalizePath(value:string):string {
  const normalized=value.replace(/\\/gu,'/').replace(/\/+/gu,'/').replace(/\/$/u,''); return normalized || '/'; }
/** Persist the published offline catalog next to the plugin's other data files. */
export class ObsidianOfflineCatalogStore {
  private readonly adapter:Adapter;
  private readonly path:string;
  /** Last parsed catalog; `undefined` means it has not been read this session. */
  private cached:CachedOfflineCatalog|null|undefined;
  /** Incremented by every successful write so a slower read cannot restore older data. */
  private version=0;
  /** Serializes writes so older catalog snapshots cannot finish after newer ones. */
  private writeChain:Promise<void>=Promise.resolve();
  constructor(app:App, pluginDir:string) {
    this.adapter=app.vault.adapter; this.path=normalizePath(`${pluginDir}/offline-catalog.json`); }
  async read():Promise<CachedOfflineCatalog|null> {
    if(this.cached!==undefined) return this.cached; const version=this.version;
    try {
      if(!(await this.adapter.exists(this.path))){ if(version===this.version) this.cached=null; return this.cached ?? null; }
      const parsed=parseCachedOfflineCatalog(JSON.parse(await this.adapter.read(this.path)));
      // A write that finished while the file was being read is newer than this result.
      if(version===this.version) this.cached=parsed; return this.cached ?? parsed;
    } catch {
      if(version===this.version) this.cached=null; return this.cached ?? null; }
  }
  async write(catalog:CachedOfflineCatalog):Promise<void> {
    const serialized=serializeCachedOfflineCatalog(catalog);
    const task=this.writeChain.then(async()=>{
      await this.adapter.write(this.path, serialized);
      // Publish in memory only after the write succeeds; overlapping reads check `version`.
      this.version++; this.cached=catalog;
    });
    this.writeChain=task.catch(()=>{}); return task; }
}
