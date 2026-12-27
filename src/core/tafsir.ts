import type { TafsirDefinition } from '../domain/models';
export interface TafsirGroup { id: string; name: string; definitions: TafsirDefinition[]; }
const LANGUAGE_QUALIFIERS = new Set([
  'arabic','english','urdu','bengali','russian','turkish','persian','indonesian','albanian','french','spanish',
  'german','italian','portuguese','dutch','sinhala','japanese','chinese','tagalog','malayalam','tamil','telugu',
  'hindi','kurdish','pashto','uzbek','azerbaijani','serbian','kyrgyz','uyghur','fulah','bosnian','vietnamese',
  'thai','khmer','assamese','swahili','somali','hausa','malay','mokhtasar','mukhtasar','abridged','translation',
  'tafsir','tafseer','tafisr','commentary',
]);
const PARTICLES = new Set(['al','as','ash','at','ar','an','ad','adh','az','the','of','in','fi']);
const IBN_KATHIR = /\b(?:ibn(?:[\s-]*e)?|ibne)[\s-]*(?:kathir|kaseer|katheer)\b/iu;
const ALIASES: Array<[RegExp, string, string]> = [
  [/(?:al[- ]?)?m[uo]khtasar/iu, 'mukhtasar', 'Al-Mukhtasar'],
  [IBN_KATHIR, 'ibn kathir', 'Tafsir Ibn Kathir'],
  [/\b(?:al[\s-]*)?(?:saa?di|saddi|sa[\s-]*['’]?[\s-]*di)\b/iu, 'saadi', 'Tafsir As-Saadi'],
  [/\b(?:al[- ]?)?jalal(?:ayn|ain)\b/iu, 'jalalayn', 'Tafsir Al-Jalalayn'],
  [/\btabari\b/iu, 'tabari', 'Tafsir al-Tabari'],
  [/\bqurtubi\b/iu, 'qurtubi', 'Tafsir Al-Qurtubi'],
  [/\bbaghawi\b/iu, 'baghawi', 'Tafsir Al-Baghawi'],
  [/\bbaydawi\b/iu, 'baydawi', 'Tafsir Al-Baydawi'],
  [/\brazi\b/iu, 'razi', 'Tafsir Al-Razi'],
  [/\bmuyassar\b/iu, 'muyassar', 'Tafsir Muyassar'],
  [/\bwahidi\b/iu, 'wahidi', 'Tafsir Al-Wahidi'],
]; function normalizeName(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\([^)]*\)/gu, ' ')
    .replace(/\s+-\s+.*$/u, ' ').replace(/[’']/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
export function tafsirGroupKey(definition: Pick<TafsirDefinition,'name'|'author'>): string {
  const normalized = normalizeName(`${definition.name} ${definition.author ?? ''}`);
  for (const [pattern, key] of ALIASES) if (pattern.test(normalized)) return key;
  const words = normalized.split(/\s+/u).filter(word => word && !LANGUAGE_QUALIFIERS.has(word) && !PARTICLES.has(word));
  return words.join(' ') || normalized || 'tafsir';
}
function canonicalGroupName(definitions: readonly TafsirDefinition[], key: string): string {
  for (const [, aliasKey, label] of ALIASES) if (aliasKey === key) return label;
  return definitions.map(definition => definition.name.replace(/\s+-\s+[^-]+$/u, '').replace(/\s*\([^)]*\)\s*$/u, '').trim()).find(Boolean)
    ?? definitions[0]?.name ?? key;
}
export function preferredTafsirDefinition(definitions: readonly TafsirDefinition[]): TafsirDefinition|undefined {
  const isIbnKathir = (item: TafsirDefinition) => IBN_KATHIR.test(`${item.name} ${item.author ?? ''}`);
  return definitions.find(item => item.id === 'en-tafisr-ibn-kathir')
    ?? definitions.find(item => isIbnKathir(item) && item.language.toLowerCase() === 'en')
    ?? definitions.find(item => isIbnKathir(item))
    ?? definitions.find(item => item.language.toLowerCase() === 'en')
    ?? definitions[0];
}
export function groupTafsirDefinitions(definitions: readonly TafsirDefinition[]): TafsirGroup[] {
  const groups = new Map<string, TafsirDefinition[]>();
  for (const definition of definitions) {
    const key = definition.groupId || tafsirGroupKey(definition);
    const list = groups.get(key) ?? []; list.push(definition);
    groups.set(key, list);
  } return [...groups.entries()].map(([id, items]) => {
    const byLanguage = new Map<string, TafsirDefinition>();
    for (const item of items) { const existing = byLanguage.get(item.language);
      if (!existing || item.name.length < existing.name.length || (item.name.length === existing.name.length && item.id.length < existing.id.length)) {
        byLanguage.set(item.language, item);
      }
    }
    const explicitName = items.find(item => item.groupName.trim())?.groupName.trim();
    return { id, name: explicitName || canonicalGroupName(items, id), definitions: [...byLanguage.values()].sort((a, b) => a.language.localeCompare(b.language)) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
