const QURAN_WEBSITES = {
  'quran-unlocked': 'https://quran.islamunlocked.com/quran/en-hilali-khan/quran:$surah:$ayah',
  'quran-com': 'https://quran.com/$surah/$ayah',
  'quran-wbw': 'https://quranwbw.com/$surah/$ayah',
} as const; export type QuranWebsite = keyof typeof QURAN_WEBSITES | 'custom';
export function validateTemplate(template:string): string[] {
  const tokens = template.match(/\$[A-Za-z]+/g) ?? [];
  return [...new Set(tokens)].filter(t => !['$surah','$ayah','$ayahlast'].includes(t));
}
export function makeQuranUrl(website: QuranWebsite, template:string, surah:number, ayah:number, ayahLast:number, translationId:string='hilali-khan'):string {
  if (website === 'quran-unlocked') {
    const routeId = translationId === 'hilali-khan' ? 'en-hilali-khan' : translationId;
    const range = `${surah}:${ayah}${ayahLast > ayah ? `-${ayahLast}` : ''}`;
    return `https://quran.islamunlocked.com/quran/${encodeURIComponent(routeId)}/quran:${range}`;
  } const raw = website === 'custom' ? template : QURAN_WEBSITES[website];
  const invalid = validateTemplate(raw);
  if (invalid.length) throw new Error(`Unknown URL placeholders: ${invalid.join(', ')}`);
  const tokens: string[] = raw.match(/\$[A-Za-z]+/g) ?? [];
  if (!tokens.includes('$surah')) throw new Error('URL template must contain $surah.');
  return raw.replaceAll('$surah', encodeURIComponent(String(surah)))
    .replaceAll('$ayahlast', encodeURIComponent(String(ayahLast)))
    .replaceAll('$ayah', encodeURIComponent(String(ayah)));
} export { QURAN_WEBSITES };

const PROVIDER_URL_PATH_HOSTS = new Set(['github.com', 'huggingface.co']);

/** Provider picker label: `{name} ({domain or repository address})`. */
export function providerDisplayLabel(name:string, url:string):string {
  let display=url.replace(/^https?:\/\//iu, '').replace(/\/+$/u, '');
  try {
    const parsed=new URL(url);
    if(!PROVIDER_URL_PATH_HOSTS.has(parsed.hostname.toLowerCase())) display=parsed.hostname;
  } catch { /* keep the scheme-free URL when it cannot be parsed */ }
  return `${name} (${display})`;
}
export type HadithLinkDestination = 'provider'|'sunnah'|'hadithhub';
const HADITH_SLUGS: Readonly<Record<string, string>> = { abudawud:'abudawud', ibnmajah:'ibnmajah', nasai:'nasai', tirmidhi:'tirmidhi', bukhari:'bukhari', muslim:'muslim', malik:'malik' };
export function hadithLinkDestinationForReference(configured:HadithLinkDestination, providerId:string, collectionId:string, isInBookReference:boolean):Exclude<HadithLinkDestination,'provider'>|undefined {
  if (configured !== 'provider') return configured;
  if (providerId !== 'hadith-api') return undefined;
  return collectionId.toLowerCase() === 'muslim' && !isInBookReference ? 'sunnah' : undefined;
}
export function buildHadithSourceUrl(destination: HadithLinkDestination, collectionId: string, canonicalReference: string|number): string | undefined {
  if (destination === 'provider') return undefined;
  const slug = HADITH_SLUGS[collectionId.toLowerCase()];
  if (!slug) return undefined;
  return `${destination === 'sunnah' ? 'https://sunnah.com' : 'https://hadithhub.com'}/${slug}:${encodeURIComponent(String(canonicalReference))}`;
}
