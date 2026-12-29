import {
  combineRegexPatterns,
  compileAliasRegex,
  getSharedDefaultReferenceMatcherConfig,
  getSurahCanonicalIndex,
  isRegexToken,
  type ReferenceMatcherConfig,
} from './reference-matcher';
import { normalizeAliasKey } from './reference-normalization';

export interface SurahMatcher {
  resolve(token: string): number | null;
  resolveExact(token: string): number | null;
  resolveRegex(token: string): number | null;
  resolveRegexMatches(token: string): readonly number[];
}

const matcherCache = new WeakMap<ReferenceMatcherConfig, SurahMatcher>();
const EXACT_CACHE_LIMIT = 2000;
const REGEX_CACHE_LIMIT = 2000;

/** Resolve configured Arabic or English Surah aliases to a Surah number. */
export function createSurahMatcher(config: ReferenceMatcherConfig = getSharedDefaultReferenceMatcherConfig()): SurahMatcher {
  const cached = matcherCache.get(config);
  if (cached) return cached;
  const aliases = new Map<string, number[]>();
  const regexRules: Array<{ regex: RegExp; surah: number }> = [];
  const regexPatterns: string[] = [];
  const add = (value: string | undefined, surah: number): void => {
    if (!value) return;
    const key = normalizeAliasKey(value);
    if (!key) return;
    const existing = aliases.get(key);
    if (!existing) aliases.set(key, [surah]);
    else if (!existing.includes(surah)) existing.push(surah);
  };
  for (const entry of config.surahs) {
    add(entry.name, entry.number);
    add(entry.arabic, entry.number);
    for (const alias of entry.aliases) add(alias, entry.number);
    for (const pattern of entry.regexAliases ?? []) {
      const regex = compileAliasRegex(pattern);
      if (regex) { regexRules.push({ regex, surah: entry.number }); regexPatterns.push(pattern); }
    }
  }
  const canonical = getSurahCanonicalIndex(config);
  const combinedRegex = combineRegexPatterns(regexPatterns);
  const exactCache = new Map<string, number | null>();
  const resolveExact = (rawToken: string): number | null => {
    const token = rawToken.trim();
    if (!token) return null;
    const cachedExact = exactCache.get(token);
    if (cachedExact !== undefined) return cachedExact;
    const key = normalizeAliasKey(token);
    let result: number | null = null;
    const matches = key ? aliases.get(key) : undefined;
    if (matches?.length === 1) result = matches[0]!;
    if (exactCache.size >= EXACT_CACHE_LIMIT) {
      const oldest = exactCache.keys().next().value;
      if (oldest !== undefined) exactCache.delete(oldest);
    }
    exactCache.set(token, result);
    return result;
  };
  const regexCache = new Map<string, readonly number[]>();
  const resolveRegexMatches = (rawToken: string): readonly number[] => {
    const token = rawToken.trim();
    if (!token) return [];
    const cachedMatches = regexCache.get(token);
    if (cachedMatches !== undefined) return cachedMatches;
    const clean = isRegexToken(token);
    const rawTestable = clean || canonical.raw.has(token);
    const key = normalizeAliasKey(token);
    const keyTestable = Boolean(key) && canonical.keys.has(key);
    let result: readonly number[] = [];
    if (rawTestable || keyTestable) {
      const testKey = keyTestable && !(rawTestable && key === token);
      if (combinedRegex && !(rawTestable && combinedRegex.test(token)) && !(testKey && combinedRegex.test(key))) {
        // No Surah regex can match this token; skip testing every rule.
      } else {
        const matches = new Set<number>();
        for (const rule of regexRules) {
          const { regex, surah } = rule;
          let matched = false;
          if (rawTestable) matched = regex.test(token);
          if (!matched && testKey) matched = regex.test(key);
          if (matched) matches.add(surah);
        }
        result = [...matches];
      }
    }
    if (regexCache.size >= REGEX_CACHE_LIMIT) {
      const oldest = regexCache.keys().next().value;
      if (oldest !== undefined) regexCache.delete(oldest);
    }
    regexCache.set(token, result);
    return result;
  };
  const resolveRegex = (rawToken: string): number | null => {
    const matches = resolveRegexMatches(rawToken);
    return matches.length === 1 ? matches[0]! : null;
  };
  const matcher: SurahMatcher = {
    resolveExact, resolveRegex, resolveRegexMatches,
    resolve: rawToken => resolveExact(rawToken) ?? resolveRegex(rawToken),
  };
  matcherCache.set(config, matcher);
  return matcher;
}
