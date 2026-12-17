import { DEFAULT_REFERENCE_MATCHER_CONFIG, compileAliasRegex, regexMatchesSurahToken, type ReferenceMatcherConfig } from './reference-matcher';
import { normalizeAliasKey } from './reference-normalization';

export interface SurahMatcher {
  resolve(token: string): number | null;
  resolveExact(token: string): number | null;
  resolveRegex(token: string): number | null;
  resolveRegexMatches(token: string): readonly number[];
}

const matcherCache = new WeakMap<ReferenceMatcherConfig, SurahMatcher>();

/** Resolve configured Arabic or English Surah aliases to a Surah number. */
export function createSurahMatcher(config: ReferenceMatcherConfig = DEFAULT_REFERENCE_MATCHER_CONFIG): SurahMatcher {
  const cached = matcherCache.get(config);
  if (cached) return cached;
  const aliases = new Map<string, number[]>();
  const regexRules: Array<{ regex: RegExp; surah: number }> = [];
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
      if (regex) regexRules.push({ regex, surah: entry.number });
    }
  }
  const resolveExact = (rawToken: string): number | null => {
    const token = rawToken.trim();
    if (!token) return null;
    const key = normalizeAliasKey(token);
    if (!key) return null;
    const matches = aliases.get(key);
    return matches?.length === 1 ? matches[0]! : null;
  };
  const regexCache = new Map<string, readonly number[]>();
  const resolveRegexMatches = (rawToken: string): readonly number[] => {
    const token = rawToken.trim();
    if (!token) return [];
    const cached = regexCache.get(token);
    if (cached) return cached;
    const matches = new Set<number>();
    for (const rule of regexRules) if (regexMatchesSurahToken(rule.regex, token, config)) matches.add(rule.surah);
    const result = [...matches];
    if (regexCache.size >= 500) { const oldest = regexCache.keys().next().value; if (oldest !== undefined) regexCache.delete(oldest); }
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
