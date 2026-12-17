import { aliasSkeleton, normalizeAliasKey } from './catalog';
import { SURAH_ARABIC_NAMES, SURAH_NAMES } from './quran';

const SURAH_EXTRA_ALIASES: Readonly<Record<number, readonly string[]>> = {
  3: ['Aal Imran', 'Al Imran'],
};

function englishSurahVariants(name: string): string[] {
  const variants = new Set<string>();
  const add = (value: string): void => { if (value.trim()) variants.add(value); };
  const addWithOptionalFinalH = (value: string): void => {
    add(value);
    if (/h$/iu.test(value)) add(value.slice(0, -1));
  };
  addWithOptionalFinalH(name);
  const prefix = /^(?:Aal-E|Adh|Ash|Al|An|Ar|As|At|Ad)-/iu.exec(name);
  if (prefix) addWithOptionalFinalH(name.slice(prefix[0].length));
  const withoutE = name.replace(/-E-/giu, ' ');
  if (withoutE !== name) addWithOptionalFinalH(withoutE);
  return [...variants];
}

function surahCandidateNames(surahNumber: number): string[] {
  const arabic = SURAH_ARABIC_NAMES[surahNumber - 1] ?? '';
  const english = SURAH_NAMES[surahNumber - 1] ?? '';
  const names = new Set<string>();
  if (english) {
    for (const variant of englishSurahVariants(english)) names.add(variant);
  }
  if (arabic) names.add(arabic);
  for (const alias of SURAH_EXTRA_ALIASES[surahNumber] ?? []) names.add(alias);
  return [...names];
}

type SurahMatcher = { resolve(token: string): number | null; resolveExact(token: string): number | null };
let cachedSurahMatcher: SurahMatcher | null = null;

/** Resolve Arabic or English Surah names for selected-reference Quran tokens. */
export function createSurahMatcher(): SurahMatcher {
  if (cachedSurahMatcher) return cachedSurahMatcher;
  const exact = new Map<string, number[]>(), skeletons = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, key: string, surah: number): void => {
    if (!key) return; const existing = map.get(key);
    if (!existing) map.set(key, [surah]); else if (!existing.includes(surah)) existing.push(surah);
  };
  for (let surah = 1; surah <= SURAH_NAMES.length; surah++) {
    for (const name of surahCandidateNames(surah)) {
      add(exact, normalizeAliasKey(name), surah);
      const skeleton = aliasSkeleton(name);
      if (skeleton.length >= 2) add(skeletons, skeleton, surah);
    }
  }
  const unique = (numbers: readonly number[]): number[] => [...new Set(numbers)];
  const resolveExact = (rawToken: string): number | null => {
    const token = rawToken.trim();
    if (!token) return null;
    const key = normalizeAliasKey(token);
    if (!key) return null;
    const exactMatches = exact.get(key);
    return exactMatches?.length ? exactMatches[0]! : null;
  };
  cachedSurahMatcher = {
    resolveExact,
    resolve(rawToken: string): number | null {
      const exactResult = resolveExact(rawToken);
      if (exactResult !== null) return exactResult;
      const token = rawToken.trim();
      if (!token) return null;
      const key = normalizeAliasKey(token);
      if (!key || /[0-9]/u.test(key)) return null;
      const skeleton = aliasSkeleton(token);
      if (skeleton.length < 2) return null;
      const matches = unique(skeletons.get(skeleton) ?? []);
      return matches.length === 1 ? matches[0]! : null;
    },
  };
  return cachedSurahMatcher;
}
