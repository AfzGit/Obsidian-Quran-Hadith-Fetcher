import type { HttpClient } from '../../core/http';

export interface SunnahSnapshot {
  tag: string;
  date: string;
}

export const SUNNAHCOM_RELEASE_PREFIX='sunnahcom-';
export const SUNNAHCOM_FALLBACK_DATE='2026-12-01';
export const SUNNAHCOM_FALLBACK_TAG=`${SUNNAHCOM_RELEASE_PREFIX}${SUNNAHCOM_FALLBACK_DATE}`;

const RELEASES_API='https://api.github.com/repos/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases?per_page=30';

function snapshotDate(tag:string):string|undefined {
  if(!tag.startsWith(SUNNAHCOM_RELEASE_PREFIX)) return undefined;
  const date=tag.slice(SUNNAHCOM_RELEASE_PREFIX.length);
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : undefined;
}

/**
 * Resolve the newest published Sunnah.com snapshot release. Download prompts use
 * this instead of a hardcoded tag, so publishing a later `sunnahcom-*` release is
 * enough for existing plugin installs to pick up the updated database. The pinned
 * fallback keeps downloads usable when the GitHub API is unavailable.
 */
export async function resolveLatestSunnahSnapshot(http?:HttpClient,signal?:AbortSignal):Promise<SunnahSnapshot> {
  if(http){
    try{
      const raw=await http.getJson<unknown>(RELEASES_API,signal ?? new AbortController().signal);
      const releases=Array.isArray(raw.json)?raw.json:[];
      const candidates:Array<{tag:string;date:string;published:string}>= [];
      for(const value of releases){
        if(!value||typeof value!=='object') continue;
        const record=value as Record<string,unknown>;
        const tag=typeof record.tag_name==='string' ? record.tag_name : '';
        const date=snapshotDate(tag);
        if(!date) continue;
        candidates.push({tag,date,published:typeof record.published_at==='string'?record.published_at:''});
      }
      candidates.sort((a,b)=>b.date.localeCompare(a.date)||b.published.localeCompare(a.published));
      const latest=candidates[0];
      if(latest) return {tag:latest.tag,date:latest.date};
    }catch{
      // Fall back to the pinned snapshot below.
    }
  }
  return {tag:SUNNAHCOM_FALLBACK_TAG,date:SUNNAHCOM_FALLBACK_DATE};
}
