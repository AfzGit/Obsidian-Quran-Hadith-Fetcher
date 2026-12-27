import type { App } from 'obsidian';
import { AppError } from '../core/errors';
import type { HttpClient } from '../core/http';
import { OfflineDatabaseMemoryCache, type OfflineCacheBudget } from '../core/offline-cache';
import { parseOfflineBundle } from '../core/offline-bundle';
import { gunzip } from '../core/zip';
import type {
  InstalledOfflineDatabase, OfflineDatabaseCategory, OfflineDatabaseDefinition, OfflineDatabasePart, OfflineDatabaseStore, OfflineInstallProgress,
} from '../domain/offline';
/** Minimal normalization for the vault-relative paths used by the offline store. */
function normalizePath(value:string):string {
  const normalized=value.replace(/\\/gu,'/').replace(/\/+/gu,'/').replace(/\/$/u,''); return normalized || '/'; }
interface OfflineManifest {
  version:1; id:string; providerId:string; kind:'quran'|'hadith'|'tafsir'; category?:OfflineDatabaseCategory; categories?:readonly OfflineDatabaseCategory[];
  label:string; description:string; installedAt:number; sizeBytes:number; parts:Record<string,{fileName:string;bytes:number;sha256?:string}>;
  datasetVersion?:number; datasetSha256?:string; datasetUpdatedAt?:string; }
interface OfflineAdapter {
  exists(path:string):Promise<boolean>; mkdir(path:string):Promise<void>; read(path:string):Promise<string>;
  write(path:string,data:string):Promise<void>; remove(path:string,recursive?:boolean):Promise<void>; rename(oldPath:string,newPath:string):Promise<void>; }
const MANIFEST_FILE='manifest.json'; const DB_ROOT_NAME='offline';
const SHA256_PATTERN=/^[0-9a-f]{64}$/iu; const CATEGORIES:ReadonlySet<string>=new Set(['quran','quran-translation','hadith','tafsir']);
const encoder=new TextEncoder(); const decoder=new TextDecoder();
function isRecord(value:unknown):value is Record<string,unknown> {
  return typeof value==='object' && value!==null && !Array.isArray(value); }
function isSafePartFileName(value:unknown):value is string {
  return typeof value==='string' && value.length>0 && value!=='.' && value!== '..'
    && !value.includes('/') && !value.includes('\\') && !value.includes('\0') && !value.includes('..'); }
function safePartFileName(part:OfflineDatabasePart):string {
  const sanitize=(value:string):string=>value.replace(/[^a-zA-Z0-9._-]+/g,'_').replace(/\.{2,}/g,'.').replace(/^\.+/u,'').replace(/\.+$/u,'');
  const name=sanitize(part.fileName);
  if(isSafePartFileName(name)) return name;
  const fallback=sanitize(part.id);
  return fallback ? `${fallback}.json` : 'part.json'; }
interface SharedInstallWaiter { signal:AbortSignal; onAbort:()=>void; }
interface SharedInstall {
  readonly controller:AbortController; readonly waiters:Set<SharedInstallWaiter>;
  promise:Promise<InstalledOfflineDatabase>; abandoned:boolean; settled:boolean; }
/** Old binary/CSV parts are ignored instead of being parsed as JSON. */
function isLegacyNonJsonFile(name:string):boolean { return /\.(?:sqlite|csv|bin)$/iu.test(name); }
function safeDatabaseName(id:string):string { return encodeURIComponent(id); }
function uniqueFileName(base:string, used:Set<string>):string {
  if(!used.has(base)){ used.add(base); return base; }
  const stem=base.endsWith('.json') ? base.slice(0,-'.json'.length) : base; let index=2;
  while(used.has(`${stem}-${index}.json`)) index++; const name=`${stem}-${index}.json`; used.add(name); return name; }
function isCategory(value:unknown):value is OfflineDatabaseCategory {
  return typeof value==='string' && CATEGORIES.has(value); }
async function hashHex(data:Uint8Array|string):Promise<string|undefined> {
  const subtle=window.crypto?.subtle;
  if(!subtle) return undefined; const bytes=typeof data==='string' ? encoder.encode(data) : data;
  const digest=await subtle.digest('SHA-256',bytes as unknown as BufferSource); return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join(''); }
function byteLength(text:string):number { return encoder.encode(text).byteLength; }
function sleep(delay:number):Promise<void> { return new Promise(resolve=>window.setTimeout(resolve,delay)); }
function toInstalled(manifest:OfflineManifest, categories:readonly OfflineDatabaseCategory[]):InstalledOfflineDatabase {
  return {
    id:manifest.id, providerId:manifest.providerId, kind:manifest.kind, category:manifest.category ?? categories[0], categories,
    label:manifest.label, description:manifest.description, installedAt:manifest.installedAt, sizeBytes:manifest.sizeBytes, parts:Object.keys(manifest.parts),
    ...(manifest.datasetVersion!==undefined ? {version:manifest.datasetVersion} : {}), ...(manifest.datasetSha256 ? {sha256:manifest.datasetSha256} : {}),
    ...(manifest.datasetUpdatedAt ? {updatedAt:manifest.datasetUpdatedAt} : {}), };
}
export interface OfflineStoreOptions {
  /** Estimated-heap budget for the parsed-part cache. */
  cache?:OfflineCacheBudget;
  /** Live read of the user's cache toggle. */
  cacheEnabled?:()=>boolean;
  /** Live idle TTL in milliseconds; <= 0 disables idle expiry. */
  idleTtlMs?:()=>number;
  /** Estimated bytes below which idle parts are not auto-unloaded. */
  idleMinEstimatedBytes?:number; }
// Offline storage uses a staged-install model. A complete, validated temporary
// copy is published only after all parts succeed, so cancellation or a broken
// download cannot destroy the user's previous known-good dataset.
export class ObsidianOfflineDatabaseStore implements OfflineDatabaseStore {
  private readonly corruptIds=new Set<string>();
  private readonly installLocks=new Map<string,SharedInstall>();
  private readonly operationQueues=new Map<string,Promise<void>>();
  private readonly adapter:OfflineAdapter; private readonly root:string; private readonly memory:OfflineDatabaseMemoryCache;
  private readonly cacheEnabled:()=>boolean; private readonly idleTtlMs:(()=>number)|undefined; private readonly idleMinEstimatedBytes:number;
  private installedCache:InstalledOfflineDatabase[]|null=null; private installedIdsCache:Set<string>|null=null; private mutationEpoch=0;
  private recovered=false; private recoveryPromise:Promise<void>|null=null; private cleanupScheduled=false;
  constructor(
    app:App, pluginDir:string, private readonly retryDelays:readonly number[]=[0,100,250,500,1000,2000,4000],
    options:OfflineStoreOptions={}, ) {
    this.adapter=app.vault.adapter; this.root=normalizePath(`${pluginDir}/${DB_ROOT_NAME}`);
    this.memory=new OfflineDatabaseMemoryCache({...(options.cache ?? {})}); this.cacheEnabled=options.cacheEnabled ?? (()=>true);
    this.idleTtlMs=options.idleTtlMs; this.idleMinEstimatedBytes=Math.max(0, options.idleMinEstimatedBytes ?? 0); }
  /** Drop every parsed part and manifest retained in memory. Disk data is untouched. */
  clearMemory():void { this.memory.clear(); }
  /** Free idle parsed parts. Returns the number of parts dropped. */
  sweepIdleParts(now=Date.now()):number { return this.memory.sweepIdle(now,this.idleTtlMs?.() ?? 0,this.idleMinEstimatedBytes); }
  /** Drop one parsed part, keeping its manifest and the other parts. */
  releaseCachedPart(databaseId:string,partId:string):void { this.memory.invalidatePart(databaseId,partId); }
  private static revisionOf(manifest:OfflineManifest):string { return `${manifest.installedAt}:${manifest.sizeBytes}`; }
  /** Vault-relative folder for an installed database, used by debug output. */
  databasePath(databaseId:string):string { return normalizePath(`${this.root}/${safeDatabaseName(databaseId)}`); }
  private invalidate(databaseId?:string):void {
    this.mutationEpoch++;
    this.memory.invalidate(databaseId); this.installedCache=null; this.installedIdsCache=null;
    if(databaseId===undefined) this.corruptIds.clear(); else this.corruptIds.delete(databaseId); }
  private copyInstalled(database:InstalledOfflineDatabase):InstalledOfflineDatabase {
    return {...database, parts:[...database.parts]}; }
  private async ensureDirectory(path:string):Promise<void> {
    const normalized=normalizePath(path); let current=normalized.startsWith('/') ? '/' : '';
    for(const part of normalized.split('/').filter(Boolean)){
      current=current ? `${current}/${part}` : part;
      if(!(await this.adapter.exists(current))) await this.adapter.mkdir(current); }
  }
  private manifestPath(databaseId:string):string {
    return normalizePath(`${this.root}/${safeDatabaseName(databaseId)}/${MANIFEST_FILE}`); }
  private async listRoot():Promise<{files:string[];folders:string[]}> {
    return (this.adapter as unknown as {list(path:string):Promise<{files:string[];folders:string[]}>}).list(this.root); }
  private async readManifest(databaseId:string):Promise<OfflineManifest|null> {
    const cached=this.memory.getManifest<OfflineManifest>(databaseId);
    if(cached) return cached.manifest; const path=this.manifestPath(databaseId); const epoch=this.mutationEpoch;
    if(!(await this.adapter.exists(path))){ if(epoch===this.mutationEpoch) this.memory.setManifest(databaseId,null,''); return null; }
    try {
      const parsedValue:unknown=JSON.parse(await this.adapter.read(path));
      if(!isRecord(parsedValue)) throw new Error('Invalid offline manifest');
      const parsed=parsedValue as Partial<OfflineManifest>;
      const invalid=parsed.version!==1 || parsed.id!==databaseId || typeof parsed.providerId!=='string' || (parsed.kind!=='quran' && parsed.kind!=='hadith' && parsed.kind!=='tafsir') ||
        (parsed.category!==undefined && !isCategory(parsed.category)) || (parsed.categories!==undefined && (!Array.isArray(parsed.categories) || parsed.categories.some(value=>!isCategory(value)))) ||
        typeof parsed.label!=='string' || typeof parsed.description!=='string' || typeof parsed.installedAt!=='number' || !Number.isFinite(parsed.installedAt) ||
        typeof parsed.sizeBytes!=='number' || !Number.isFinite(parsed.sizeBytes) || parsed.sizeBytes<0 || !isRecord(parsed.parts);
      if(invalid) throw new Error('Invalid offline manifest');
      if(parsed.datasetVersion!==undefined && (!Number.isInteger(parsed.datasetVersion) || parsed.datasetVersion<1)) throw new Error('Invalid offline manifest version');
      if(parsed.datasetSha256!==undefined && (typeof parsed.datasetSha256!=='string' || !SHA256_PATTERN.test(parsed.datasetSha256))) throw new Error('Invalid offline manifest dataset checksum');
      if(parsed.datasetUpdatedAt!==undefined && (typeof parsed.datasetUpdatedAt!=='string' || !Number.isFinite(Date.parse(parsed.datasetUpdatedAt)))) throw new Error('Invalid offline manifest update time');
      const fileNames=new Set<string>();
      for(const [partId,value] of Object.entries(parsed.parts!)){
        if(!partId || !isRecord(value)) throw new Error('Invalid offline manifest part'); const item=value;
        if(!isSafePartFileName(item.fileName) || typeof item.bytes!=='number' || !Number.isFinite(item.bytes) || item.bytes<0) throw new Error('Invalid offline manifest part');
        if(fileNames.has(item.fileName)) throw new Error('Duplicate offline manifest file'); fileNames.add(item.fileName);
        if(item.sha256!==undefined && (typeof item.sha256!=='string' || !SHA256_PATTERN.test(item.sha256))) throw new Error('Invalid offline manifest checksum'); }
      const manifest=parsed as OfflineManifest;
      if(epoch===this.mutationEpoch) this.memory.setManifest(databaseId,manifest,ObsidianOfflineDatabaseStore.revisionOf(manifest));
      return manifest;
    } catch(error){
      throw new AppError('The offline database manifest is corrupted. Reinstall it.','parse',undefined,{cause:error}); }
  }
  private async tryRemovePath(path:string,retry=true):Promise<boolean> {
    for(const delay of retry ? this.retryDelays : [0]){
      if(delay) await sleep(delay);
      try {
        if(!(await this.adapter.exists(path))) return true; await this.adapter.remove(path,true); return true;
      } catch { /* Windows/OneDrive can transiently hold a directory. */ }
    }
    return false; }
  private childFolderName(folder:string):string {
    const prefix=`${this.root}/`; return folder.startsWith(prefix) ? folder.slice(prefix.length) : folder.split('/').pop() ?? folder; }
  private async cleanupRemovingDirectories():Promise<void> {
    if(!(await this.adapter.exists(this.root))) return; const listing=await this.listRoot();
    await Promise.all(listing.folders.map(folder=>this.childFolderName(folder)).filter(folder=>folder.includes('.removing-'))
      .map(folder=>this.tryRemovePath(normalizePath(`${this.root}/${folder}`)))); }
  /** Delete stale `.removing-*` folders in the background after the manager opens. */
  private scheduleRemovingCleanup():void {
    if(this.cleanupScheduled) return; this.cleanupScheduled=true; const run=():void=>{ void this.cleanupRemovingDirectories().catch(()=>{ /* best effort */ }); };
    if(typeof window!=='undefined' && typeof window.setTimeout==='function') window.setTimeout(run,0);
    else void Promise.resolve().then(run); }
  /** Await the background stale-folder cleanup (used by tests and shutdown). */
  async cleanupStaleRemovingDirectories():Promise<void> { await this.cleanupRemovingDirectories(); }
  private categoriesForManifest(manifest:OfflineManifest):readonly OfflineDatabaseCategory[] {
    if(manifest.categories?.length) return manifest.categories;
    if(manifest.category) return [manifest.category];
    if(manifest.kind==='hadith') return ['hadith'];
    if(manifest.kind==='tafsir') return ['tafsir'];
    if(manifest.providerId==='quran-project') return ['quran','quran-translation'];
    if(manifest.providerId==='quran-api') return manifest.id==='quran-api:arabic' ? ['quran'] : ['quran-translation'];
    if(manifest.providerId==='tanzil') return manifest.id.startsWith('tanzil:quran-') ? ['quran'] : ['quran-translation']; return ['quran']; }
  private async isUsableFolder(path:string,databaseId:string):Promise<boolean> {
    const manifestPath=normalizePath(`${path}/${MANIFEST_FILE}`);
    try {
      if(!(await this.adapter.exists(manifestPath))) return false;
      const parsed:unknown=JSON.parse(await this.adapter.read(manifestPath));
      if(!isRecord(parsed) || parsed.version!==1 || parsed.id!==databaseId || !isRecord(parsed.parts)) return false;
      for(const value of Object.values(parsed.parts)){
        if(!isRecord(value)) return false; const fileName=value.fileName;
        if(!isSafePartFileName(fileName) || !(await this.adapter.exists(normalizePath(`${path}/${fileName}`)))) return false; }
      return true;
    } catch { return false; }
  }
  /** Restore the last known-good copy after an interrupted replacement. */
  async recoverInterruptedInstalls():Promise<void> {
    if(this.recoveryPromise) return this.recoveryPromise; const pending=this.recoverInterruptedInstallsUnlocked(); this.recoveryPromise=pending;
    try{ await pending; this.recovered=true; }
    finally{ if(this.recoveryPromise===pending) this.recoveryPromise=null; }
  }
  private async recoverInterruptedInstallsUnlocked():Promise<void> {
    if(!(await this.adapter.exists(this.root))) return; const listing=await this.listRoot(); const groups=new Map<string,{backups:string[];installing:string[]}>();
    for(const fullFolder of listing.folders){
      const folder=this.childFolderName(fullFolder);
      if(folder.includes('.removing-')) continue; const match=/^(.*?)\.(backup|installing)-\d+-[a-z0-9]+$/u.exec(folder);
      if(!match) continue; const group=groups.get(match[1]!) ?? {backups:[],installing:[]};
      (match[2]==='backup' ? group.backups : group.installing).push(folder); groups.set(match[1]!,group); }
    for(const [encodedId,group] of groups){
      let databaseId=encodedId;
      try{ databaseId=decodeURIComponent(encodedId); }catch{ /* keep encoded */ }
      // Never touch a database whose install or removal is in flight.
      if(this.installLocks.has(databaseId) || this.installLocks.has(encodedId) || this.operationQueues.has(databaseId) || this.operationQueues.has(encodedId)) continue; const pathOf=(folder:string):string=>normalizePath(`${this.root}/${folder}`);
      const primary=pathOf(encodedId); const primaryValid=await this.isUsableFolder(primary,databaseId);
      const usable=async(folders:string[]):Promise<string[]>=>{
        const result:string[]=[];
        for(const folder of folders) if(await this.isUsableFolder(pathOf(folder),databaseId)) result.push(folder); return result;
      }; const backup=await usable(group.backups); const temp=await usable(group.installing);
      if(!primaryValid){
        const replacement=backup[0] ?? temp[0];
        if(replacement){
          try {
            if(await this.adapter.exists(primary)) await this.tryRemovePath(primary); await this.adapter.rename(pathOf(replacement),primary);
          } catch { continue; /* leave the backup for the next attempt */ }
        } else if(await this.adapter.exists(primary)) await this.tryRemovePath(primary,false); }
      for(const folder of [...group.backups,...group.installing]){
        const path=pathOf(folder);
        if(path===primary) continue;
        // Never sleep on the manager-open path; rename locked leftovers for background retry.
        if(!(await this.tryRemovePath(path,false))){
          const stale=`${path}.removing-${Date.now()}`;
          try{ await this.adapter.rename(path,stale); void this.tryRemovePath(stale); }catch{ /* best effort */ }
        }
      }
    }
    this.invalidate(); }
  /** Run recovery at most once per successful pass; transient failures retry later. */
  private async ensureRecovery():Promise<void> {
    if(this.recovered) return;
    try{ await this.recoverInterruptedInstalls(); this.recovered=true; }
    catch { /* leave recovered false so the next call retries */ }
  }
  async listInstalled():Promise<InstalledOfflineDatabase[]> {
    if(this.installedCache && this.recovered) return this.installedCache.map(database=>this.copyInstalled(database)); await this.ensureRecovery(); this.scheduleRemovingCleanup();
    const epoch=this.mutationEpoch;
    if(!(await this.adapter.exists(this.root))){
      if(epoch===this.mutationEpoch){ this.installedCache=[]; this.installedIdsCache=new Set(); this.corruptIds.clear(); }
      return []; }
    const listing=await this.listRoot();
    const ids=listing.folders
      .filter(folder=>!folder.endsWith('.installing') && !folder.endsWith('.backup') && !folder.includes('.installing-') && !folder.includes('.backup-') && !folder.includes('.removing-'))
      .map(folder=>{
        const encoded=this.childFolderName(folder);
        try{ return decodeURIComponent(encoded); }catch{ return encoded; }
      });
    const results=await Promise.allSettled(ids.map(id=>this.readManifest(id))); const installed:InstalledOfflineDatabase[]=[];
    const corruptIds=new Set<string>();
    results.forEach((result,index)=>{
      const databaseId=ids[index]!;
      if(result.status==='rejected'){
        // A single corrupt manifest must not reject the whole listing.
        corruptIds.add(databaseId); return; }
      const manifest=result.value;
      if(!manifest) return; installed.push(toInstalled(manifest,this.categoriesForManifest(manifest)));
    }); installed.sort((a,b)=>a.label.localeCompare(b.label));
    // Only publish this snapshot if no mutation invalidated the store while it was reading.
    if(epoch===this.mutationEpoch){
      this.corruptIds.clear(); for(const id of corruptIds) this.corruptIds.add(id);
      this.installedCache=installed; this.installedIdsCache=new Set(installed.map(database=>database.id)); }
    return installed.map(database=>this.copyInstalled(database)); }
  /** Installed folder IDs whose manifest could not be read during the last listing pass. */
  corruptManifestIds():ReadonlySet<string> { return new Set(this.corruptIds); }
  /** Synchronous view of the installed index; null until the first `listInstalled()` completes. */
  cachedInstalled():InstalledOfflineDatabase[]|null {
    if(!this.installedCache || !this.recovered) return null; return this.installedCache.map(database=>this.copyInstalled(database)); }
  /** Cheap installed-id lookup for fetch-limit decisions; returns a defensive copy. */
  async installedIds():Promise<ReadonlySet<string>> {
    if(!this.installedIdsCache || !this.recovered) await this.listInstalled(); return new Set(this.installedIdsCache ?? []); }
  async has(databaseId:string):Promise<boolean> {
    if(!this.installedIdsCache || !this.recovered) await this.listInstalled(); return this.installedIdsCache?.has(databaseId) ?? false; }
  /** Remove every installed database and forget cached parsed data. */
  async clear():Promise<void> {
    await Promise.allSettled([...this.installLocks.values()].map(shared=>shared.promise));
    try{ if(await this.adapter.exists(this.root)) await this.adapter.remove(this.root,true); }
    finally{ this.invalidate(); }
  }
  /** Read and parse one installed part, verifying its checksum on every disk read. */
  async getJson<T>(databaseId:string,partId:string):Promise<T|null> {
    const manifest=await this.readManifest(databaseId);
    if(!manifest) return null; const part=manifest.parts[partId];
    if(!part) return null;
    if((part as {binary?:unknown}).binary===true || isLegacyNonJsonFile(part.fileName)) return null; const revision=ObsidianOfflineDatabaseStore.revisionOf(manifest);
    const idle={now:Date.now(), ttlMs:this.idleTtlMs?.() ?? 0, minEstimatedBytes:this.idleMinEstimatedBytes};
    const cached=this.cacheEnabled() ? this.memory.getPart<T>(databaseId,partId,revision,idle) : undefined;
    if(cached!==undefined) return cached;
    if(!isSafePartFileName(part.fileName)) throw new AppError('The offline database manifest is corrupted. Reinstall it.','parse');
    const path=normalizePath(`${this.root}/${safeDatabaseName(databaseId)}/${part.fileName}`);
    try {
      const text=await this.adapter.read(path); const parsed=JSON.parse(text) as T;
      let verified=true;
      if(part.sha256){
        const actual=await hashHex(text);
        if(actual===undefined) verified=false;
        else if(actual!==part.sha256) throw new AppError('The offline database is corrupted. Please reinstall it.','parse');
      }
      // Never cache a part whose checksum could not be computed; re-reads must verify again.
      if(this.cacheEnabled() && verified) this.memory.setPart(databaseId,partId,revision,parsed,part.bytes); return parsed;
    } catch(error){
      if(error instanceof AppError) throw error; throw new AppError('The offline database could not be read. Please reinstall it.','parse',undefined,{cause:error}); }
  }
  /** Identity of the installed copy without reading its data; null when missing or corrupt. */
  async revision(databaseId:string):Promise<string|null> {
    try{ const manifest=await this.readManifest(databaseId); return manifest ? ObsidianOfflineDatabaseStore.revisionOf(manifest) : null; }
    catch{ return null; }
  }
  /** Serialize an operation with other installs/removals for the same database ID. */
  private enqueueOperation<T>(databaseId:string,operation:()=>Promise<T>):Promise<T> {
    const previous=this.operationQueues.get(databaseId) ?? Promise.resolve();
    let release!:()=>void; const gate=new Promise<void>(resolve=>{ release=resolve; });
    const tail=previous.then(()=>gate); this.operationQueues.set(databaseId,tail);
    const run=previous.then(operation);
    const settle=():void=>{ if(this.operationQueues.get(databaseId)===tail) this.operationQueues.delete(databaseId); release(); };
    void run.then(settle,settle);
    return run; }
  private createSharedInstall(
    definition:OfflineDatabaseDefinition, http:HttpClient, onProgress?:(progress:OfflineInstallProgress)=>void, ):SharedInstall {
    const controller=new AbortController();
    const shared:SharedInstall={ controller, waiters:new Set(),
      promise:Promise.resolve(undefined as unknown as InstalledOfflineDatabase), abandoned:false, settled:false };
    const operation=this.enqueueOperation(definition.id,()=>this.installUnlocked(definition,http,controller.signal,onProgress));
    const promise=operation.finally(()=>{
      shared.settled=true;
      if(this.installLocks.get(definition.id)===shared) this.installLocks.delete(definition.id);
      this.invalidate(definition.id); });
    void promise.catch(()=>{ /* abandonment is handled by waiters */ });
    shared.promise=promise; this.installLocks.set(definition.id,shared); return shared; }
  /** Install an offline database transactionally, deduplicating concurrent installs per ID. */
  async install(
    definition:OfflineDatabaseDefinition, http:HttpClient, signal:AbortSignal, onProgress?:(progress:OfflineInstallProgress)=>void, ):Promise<InstalledOfflineDatabase> {
    for(;;){
      const existing=this.installLocks.get(definition.id);
      if(existing && !existing.abandoned) return this.waitForSharedInstall(existing,signal);
      if(existing){
        try{ await existing.promise; }catch{ /* abandoned attempt settled */ }
        continue; }
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      // Settle an interrupted install before claiming the lock; recovery skips locked IDs.
      await this.ensureRecovery();
      const joined=this.installLocks.get(definition.id);
      if(joined && !joined.abandoned) return this.waitForSharedInstall(joined,signal);
      if(joined){
        try{ await joined.promise; }catch{ /* abandoned attempt settled */ }
        continue; }
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      const shared=this.createSharedInstall(definition,http,onProgress);
      return this.waitForSharedInstall(shared,signal);
    }
  }
  private waitForSharedInstall(shared:SharedInstall,signal:AbortSignal):Promise<InstalledOfflineDatabase> {
    if(signal.aborted) return Promise.reject(new AppError('Operation cancelled.','cancelled'));
    return new Promise<InstalledOfflineDatabase>((resolve,reject)=>{
      let settled=false;
      const waiter:SharedInstallWaiter={ signal, onAbort:()=>{} };
      const cleanup=():void=>{
        if(settled) return; settled=true;
        signal.removeEventListener('abort',waiter.onAbort);
        shared.waiters.delete(waiter); };
      const finish=(complete:()=>void):void=>{ if(settled) return; cleanup(); complete(); };
      waiter.onAbort=():void=>{
        if(settled) return;
        cleanup(); reject(new AppError('Operation cancelled.','cancelled'));
        // Cancel the shared download only when no waiter still wants its result.
        if(shared.waiters.size===0 && !shared.settled && !shared.abandoned){
          shared.abandoned=true; shared.controller.abort(); } };
      shared.waiters.add(waiter);
      signal.addEventListener('abort',waiter.onAbort,{ once:true });
      shared.promise.then(
        value=>finish(()=>resolve(value)),
        error=>finish(()=>reject(error instanceof Error ? error : new Error(String(error)))),
      );
    }); }
  private async renameWithRetry(oldPath:string,newPath:string):Promise<void> {
    let lastError:unknown;
    for(const delay of this.retryDelays){
      if(delay) await sleep(delay);
      try{ await this.adapter.rename(oldPath,newPath); return; }catch(error){ lastError=error; }
    }
    const detail=lastError instanceof Error ? lastError.message : 'unknown error';
    throw new AppError(`The offline database is currently in use and cannot be replaced. Close any process using its files and try again. (${detail})`,'unknown',undefined,{cause:lastError}); }
  private async installUnlocked(
    definition:OfflineDatabaseDefinition, http:HttpClient, signal:AbortSignal, onProgress?:(progress:OfflineInstallProgress)=>void, ):Promise<InstalledOfflineDatabase> {
    if(!definition.parts.length) throw new AppError('This offline database has no downloadable data.','validation');
    if(new Set(definition.parts.map(part=>part.id)).size!==definition.parts.length) throw new AppError('This offline database has duplicate data parts.','validation');
    const uniqueFiles=new Set<string>();
    for(const part of definition.parts){
      if(!/^https?:\/\//iu.test(part.url)) throw new AppError(`Offline source for “${part.label}” must use HTTP(S).`,'validation'); const fileName=safePartFileName(part);
      if(uniqueFiles.has(fileName)) throw new AppError('This offline database has duplicate file names.','validation'); uniqueFiles.add(fileName); }
    await this.ensureDirectory(this.root); const finalDir=normalizePath(`${this.root}/${safeDatabaseName(definition.id)}`);
    const suffix=`${Date.now()}-${Math.random().toString(36).slice(2,8)}`; const tempDir=`${finalDir}.installing-${suffix}`;
    await this.ensureDirectory(tempDir); const manifestParts:OfflineManifest['parts']={}; const writtenFileNames=new Set<string>(); const usedPartIds=new Set<string>();
    let sizeBytes=0;
    const uniquePartId=(partId:string):string=>{
      const base=partId.trim() || 'part'; let candidate=base; let suffixIndex=2;
      while(usedPartIds.has(candidate)) candidate=`${base}-${suffixIndex++}`; usedPartIds.add(candidate); return candidate;
    };
    const writeTextPart=async(partId:string,label:string,jsonText:string,baseName=`${partId}.json`):Promise<void>=>{
      const fileName=uniqueFileName(safePartFileName({id:partId,label,url:'',fileName:baseName}),writtenFileNames);
      await this.adapter.write(normalizePath(`${tempDir}/${fileName}`),jsonText); const bytes=byteLength(jsonText);
      sizeBytes+=bytes; manifestParts[partId]={fileName,bytes,sha256:await hashHex(jsonText)};
    };
    const verifyChecksum=async(label:string,expected:string|undefined,actual:()=>Promise<string|undefined>,status:number):Promise<void>=>{
      if(!expected) return; const hash=await actual();
      if(!hash) throw new AppError(`This device cannot verify the checksum for “${label}”.`,'unknown',status);
      if(hash!==expected) throw new AppError(`Downloaded data for “${label}” failed its checksum.`,'parse',status);
    };
    const parseJson=(text:string,label:string,status:number):unknown=>{
      try{ return JSON.parse(text); }catch(error){ throw new AppError(`Downloaded data for “${label}” is not valid JSON.`,'parse',status,{cause:error}); }
    };
    const writeBundle=async(part:OfflineDatabasePart,parsed:unknown):Promise<void>=>{
      const bundleParts=parseOfflineBundle(parsed,definition.id);
      for(const partId of Object.keys(bundleParts)){
        if(signal.aborted) throw new AppError('Operation cancelled.','cancelled'); await writeTextPart(uniquePartId(partId),part.label,JSON.stringify(bundleParts[partId]));
        delete bundleParts[partId]; }
    };
    const writeGzipPart=async(part:OfflineDatabasePart):Promise<void>=>{
      if(!http.getBytes) throw new AppError('This build cannot download gzipped database files.','unknown'); const download=await http.getBytes(part.url,signal);
      if(!download.bytes.length) throw new AppError(`Downloaded data for “${part.label}” is empty.`,'parse',download.status);
      await verifyChecksum(part.label,part.sha256,()=>hashHex(download.bytes),download.status); const text=decoder.decode(await gunzip(download.bytes));
      const parsed=parseJson(text,part.label,download.status);
      if(part.bundle) await writeBundle(part,parsed);
      else await writeTextPart(uniquePartId(part.id),part.label,text);
    };
    const writeTextPartFromDownload=async(part:OfflineDatabasePart):Promise<void>=>{
      const download=await http.getText(part.url,signal); const text=download.text;
      if(!text.trim()) throw new AppError(`Downloaded data for “${part.label}” is empty.`,'parse',download.status);
      await verifyChecksum(part.label,part.sha256,()=>hashHex(text),download.status);
      if(part.bundle) await writeBundle(part,parseJson(text,part.label,download.status));
      else {
        parseJson(text,part.label,download.status); await writeTextPart(uniquePartId(part.id),part.label,text); }
    };
    const report=(completed:number,part:OfflineDatabasePart):void=>{
      onProgress?.({databaseId:definition.id,completed,total:definition.parts.length,partLabel:part.label,url:part.url});
    };
    try {
      for(let index=0; index<definition.parts.length; index++){
        if(signal.aborted) throw new AppError('Operation cancelled.','cancelled'); const part=definition.parts[index]!; report(index,part);
        if(part.encoding==='gzip') await writeGzipPart(part);
        else await writeTextPartFromDownload(part); report(index+1,part); }
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      const manifest:OfflineManifest={
        version:1, id:definition.id, providerId:definition.providerId, kind:definition.kind, category:definition.category, categories:definition.categories,
        label:definition.label, description:definition.description, installedAt:Date.now(), sizeBytes, parts:manifestParts,
        ...(definition.dataset ? {datasetVersion:definition.dataset.version,datasetSha256:definition.dataset.sha256,datasetUpdatedAt:definition.dataset.updatedAt} : {}),
      }; await this.adapter.write(normalizePath(`${tempDir}/${MANIFEST_FILE}`),JSON.stringify(manifest));
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      // Keep the previous complete database until the new directory is renamed into place.
      const backupDir=`${finalDir}.backup-${suffix}`;
      if(await this.adapter.exists(finalDir)) await this.renameWithRetry(finalDir,backupDir);
      try{ await this.renameWithRetry(tempDir,finalDir); }
      catch(error){
        if(await this.adapter.exists(backupDir) && !(await this.adapter.exists(finalDir))){
          try{ await this.adapter.rename(backupDir,finalDir); }catch{ /* preserve original error */ }
        }
        throw error; }
      if(await this.adapter.exists(backupDir)){
        if(!(await this.tryRemovePath(backupDir))){
          const cleanupPath=`${backupDir}.removing-${Date.now()}`;
          try{ await this.adapter.rename(backupDir,cleanupPath); void this.tryRemovePath(cleanupPath); }catch{ /* non-fatal */ }
        }
      }
      return toInstalled(manifest,this.categoriesForManifest(manifest));
    } catch(error){
      try{ if(await this.adapter.exists(tempDir)) await this.adapter.remove(tempDir,true); }catch{ /* best effort */ }
      // Never remove the backup here: it is the last known-good copy.
      throw error; }
  }
  async remove(databaseId:string):Promise<void> {
    await this.enqueueOperation(databaseId,async()=>{
      const finalDir=normalizePath(`${this.root}/${safeDatabaseName(databaseId)}`);
      try {
        if(!(await this.adapter.exists(finalDir))) return; const removingPath=normalizePath(`${finalDir}.removing-${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
        try{ await this.adapter.rename(finalDir,removingPath); }
        catch(error){
          if(!(await this.adapter.exists(finalDir))) return; const detail=error instanceof Error ? error.message : String(error);
          throw new AppError(`The offline database could not be removed. Close any process using its files and try again. (${detail})`,'unknown',undefined,{cause:error}); }
        void this.tryRemovePath(removingPath); this.cleanupScheduled=false; this.scheduleRemovingCleanup();
      } finally {
        this.invalidate(databaseId); }
    }); }
}
