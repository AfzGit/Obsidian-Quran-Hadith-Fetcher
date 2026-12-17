import referenceMatcherJson from '../data/reference-matcher.json';
import { normalizeAliasKey } from './reference-normalization';

export interface ReferenceSurahEntry {
  number: number;
  name: string;
  arabic?: string;
  aliases: string[];
  regexAliases: string[];
}

export interface ReferenceHadithEntry {
  id: string;
  name: string;
  aliases: string[];
  regexAliases: string[];
}

export interface ReferenceMatcherConfig {
  version: number;
  surahs: ReferenceSurahEntry[];
  hadith: ReferenceHadithEntry[];
}

export interface ReferenceAliasOwner {
  kind: 'surah' | 'hadith';
  id: number | string;
  label: string;
}

export interface ReferenceAliasEntryRef {
  kind: 'surah' | 'hadith';
  index: number;
  id: number | string;
  label: string;
  entry: ReferenceSurahEntry | ReferenceHadithEntry;
}

export interface ReferenceRegexOwner {
  pattern: string;
  regex: RegExp | null;
  owner: ReferenceAliasOwner;
}

export interface ReferenceAliasIndex {
  owners: Map<string, ReferenceAliasOwner[]>;
  regexOwners: readonly ReferenceRegexOwner[];
}

/** Split comma/newline-separated input into clean, de-duplicated aliases. */
export function parseAliasesInput(value: unknown): string[] {
  const groups = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const aliases: string[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    if (typeof group !== 'string') continue;
    for (const part of group.split(/[,\r\n]+/u)) {
      const alias = part.trim().replace(/\s+/gu, ' ');
      if (!alias) continue;
      const key = normalizeAliasKey(alias);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      aliases.push(alias);
    }
  }
  return aliases;
}

export function formatAliasList(aliases: readonly string[]): string {
  return parseAliasesInput(aliases).join(', ');
}

/** Split newline-separated patterns only; commas remain part of regex syntax. */
export function parseRegexAliases(value: unknown): string[] {
  const groups = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const patterns: string[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    if (typeof group !== 'string') continue;
    for (const part of group.split(/[\r\n]+/u)) {
      const pattern = part.trim();
      if (!pattern || seen.has(pattern)) continue;
      seen.add(pattern);
      patterns.push(pattern);
    }
  }
  return patterns;
}

export function compileAliasRegex(pattern: string): RegExp | null {
  try { return new RegExp(`^(?:${pattern})$`, 'iu'); }
  catch { return null; }
}

export function regexPatternError(pattern: string): string | null {
  if (!pattern.trim()) return 'Regular expression cannot be empty.';
  try { return compileAliasRegex(pattern) ? null : 'Invalid regular expression.'; }
  catch (error) { return error instanceof Error ? error.message : 'Invalid regular expression.'; }
}

const REGEX_TOKEN = /^[\p{L}\p{N}\p{M}]+$/u;

export function regexMatchesToken(regex: RegExp, token: string): boolean {
  const raw = token.trim();
  if (!raw || !REGEX_TOKEN.test(raw)) return false;
  regex.lastIndex = 0;
  return regex.test(raw);
}

/** Regex aliases may also match a Surah's canonical name or Arabic name even when it has spaces/symbols. */
export function regexMatchesSurahToken(regex: RegExp, token: string, config: ReferenceMatcherConfig): boolean {
  if (regexMatchesToken(regex, token)) return true;
  const raw = token.trim();
  if (!raw) return false;
  const key = normalizeAliasKey(token);
  for (const entry of config.surahs) {
    if (raw === entry.name || (entry.arabic && raw === entry.arabic)) {
      regex.lastIndex = 0;
      if (regex.test(raw)) return true;
    }
    if (!key) continue;
    const matchesName = normalizeAliasKey(entry.name) === key;
    const matchesArabic = Boolean(entry.arabic && normalizeAliasKey(entry.arabic) === key);
    if (matchesName || matchesArabic) {
      regex.lastIndex = 0;
      if (regex.test(key)) return true;
    }
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate and normalize a matcher config. Returns null when the shape is invalid. */
export function normalizeReferenceMatcherConfig(raw: unknown): ReferenceMatcherConfig | null {
  if (!isRecord(raw) || !Array.isArray(raw.surahs) || !Array.isArray(raw.hadith)) return null;
  const surahs: ReferenceSurahEntry[] = [];
  const surahNumbers = new Set<number>();
  for (const item of raw.surahs) {
    if (!isRecord(item)) return null;
    const number = item.number;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 114 || surahNumbers.has(number)) return null;
    if (typeof item.name !== 'string' || !item.name.trim()) return null;
    surahNumbers.add(number);
    surahs.push({
      number,
      name: item.name.trim(),
      ...(typeof item.arabic === 'string' && item.arabic.trim() ? { arabic: item.arabic.trim() } : {}),
      aliases: parseAliasesInput(item.aliases),
      regexAliases: parseRegexAliases(item.regexAliases),
    });
  }
  const hadith: ReferenceHadithEntry[] = [];
  const hadithIds = new Set<string>();
  for (const item of raw.hadith) {
    if (!isRecord(item)) return null;
    if (typeof item.id !== 'string' || !item.id.trim()) return null;
    if (typeof item.name !== 'string' || !item.name.trim()) return null;
    const id = item.id.trim();
    if (hadithIds.has(id)) return null;
    hadithIds.add(id);
    hadith.push({ id, name: item.name.trim(), aliases: parseAliasesInput(item.aliases), regexAliases: parseRegexAliases(item.regexAliases) });
  }
  return { version: typeof raw.version === 'number' ? raw.version : 1, surahs, hadith };
}

const bundledConfig = normalizeReferenceMatcherConfig(referenceMatcherJson) ?? { version: 1, surahs: [], hadith: [] };

export function getDefaultReferenceMatcherConfig(): ReferenceMatcherConfig {
  return structuredClone(bundledConfig);
}

export const DEFAULT_REFERENCE_MATCHER_CONFIG: ReferenceMatcherConfig = structuredClone(bundledConfig);

export function serializeReferenceMatcherJson(config: ReferenceMatcherConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function parseReferenceMatcherJson(text: string): ReferenceMatcherConfig {
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw new Error('Invalid JSON: the file could not be parsed.'); }
  const config = normalizeReferenceMatcherConfig(raw);
  if (!config) throw new Error('Invalid matcher JSON: expected surahs and hadith arrays with unique entries and aliases.');
  return config;
}


/** Test whether a literal or regex alias matches a user-entered test word. */
export function aliasMatchesTestWord(
  kind: 'surah' | 'hadith',
  value: string,
  isRegex: boolean,
  testWord: string,
  config: ReferenceMatcherConfig,
): boolean {
  const word = testWord.trim();
  if (!word || !value.trim()) return false;
  if (isRegex) {
    const regex = compileAliasRegex(value.trim());
    if (!regex) return false;
    return kind === 'surah' ? regexMatchesSurahToken(regex, word, config) : regexMatchesToken(regex, word);
  }
  const candidates = parseAliasesInput(value);
  const key = normalizeAliasKey(word);
  return Boolean(key) && candidates.some(alias => normalizeAliasKey(alias) === key);
}

export function referenceMatcherEntries(config: ReferenceMatcherConfig): ReferenceAliasEntryRef[] {
  const entries: ReferenceAliasEntryRef[] = [];
  for (let index = 0; index < config.surahs.length; index++) {
    const entry = config.surahs[index]!;
    entries.push({
      kind: 'surah', index, id: entry.number,
      label: `Surah ${entry.number} — ${entry.name}${entry.arabic ? ` / ${entry.arabic}` : ''}`,
      entry,
    });
  }
  for (let index = 0; index < config.hadith.length; index++) {
    const entry = config.hadith[index]!;
    entries.push({ kind: 'hadith', index, id: entry.id, label: `${entry.name} — ${entry.id}`, entry });
  }
  return entries;
}

export function withReferenceEntryAliases(
  config: ReferenceMatcherConfig,
  kind: 'surah' | 'hadith',
  index: number,
  aliases: readonly string[] | string,
  regexAliases?: readonly string[] | string,
): ReferenceMatcherConfig {
  const cleaned = parseAliasesInput(aliases);
  if (kind === 'surah') {
    const surahs = config.surahs.map((entry, entryIndex) => entryIndex === index
      ? { ...entry, aliases: cleaned, regexAliases: regexAliases === undefined ? entry.regexAliases ?? [] : parseRegexAliases(regexAliases) }
      : entry);
    return { ...config, surahs };
  }
  const hadith = config.hadith.map((entry, entryIndex) => entryIndex === index
    ? { ...entry, aliases: cleaned, regexAliases: regexAliases === undefined ? entry.regexAliases ?? [] : parseRegexAliases(regexAliases) }
    : entry);
  return { ...config, hadith };
}

function ownerKey(kind: 'surah' | 'hadith', id: number | string): string {
  return `${kind}:${String(id)}`;
}

const aliasIndexCache = new WeakMap<ReferenceMatcherConfig, ReferenceAliasIndex>();

/** Map every normalized match key and regex pattern to all entries that claim it. */
export function buildReferenceAliasIndex(config: ReferenceMatcherConfig): ReferenceAliasIndex {
  const cached = aliasIndexCache.get(config);
  if (cached) return cached;
  const owners = new Map<string, ReferenceAliasOwner[]>();
  const regexOwners: ReferenceRegexOwner[] = [];
  const add = (value: string | undefined, owner: ReferenceAliasOwner): void => {
    if (!value) return;
    const key = normalizeAliasKey(value);
    if (!key) return;
    let list = owners.get(key);
    if (!list) { list = []; owners.set(key, list); }
    if (!list.some(item => ownerKey(item.kind, item.id) === ownerKey(owner.kind, owner.id))) list.push(owner);
  };
  const addRegex = (pattern: string | undefined, owner: ReferenceAliasOwner): void => {
    if (!pattern) return;
    const trimmed = pattern.trim();
    if (!trimmed) return;
    regexOwners.push({ pattern: trimmed, regex: compileAliasRegex(trimmed), owner });
  };
  for (const entry of config.surahs) {
    const owner: ReferenceAliasOwner = { kind: 'surah', id: entry.number, label: `Surah ${entry.number} — ${entry.name}` };
    add(entry.name, owner); add(entry.arabic, owner);
    for (const alias of entry.aliases) add(alias, owner);
    for (const pattern of entry.regexAliases ?? []) addRegex(pattern, owner);
  }
  for (const entry of config.hadith) {
    const owner: ReferenceAliasOwner = { kind: 'hadith', id: entry.id, label: `${entry.name} (${entry.id})` };
    add(entry.id, owner); add(entry.name, owner);
    for (const alias of entry.aliases) add(alias, owner);
    for (const pattern of entry.regexAliases ?? []) addRegex(pattern, owner);
  }
  const index: ReferenceAliasIndex = { owners, regexOwners };
  aliasIndexCache.set(config, index);
  return index;
}

function uniqueLabels(labels: readonly string[]): string[] {
  return [...new Set(labels)];
}

export function aliasConflictLabels(index: ReferenceAliasIndex, kind: 'surah' | 'hadith', id: number | string, alias: string): string[] {
  const own = ownerKey(kind, id);
  const key = normalizeAliasKey(alias);
  const labels: string[] = [];
  if (key) for (const owner of index.owners.get(key) ?? []) if (ownerKey(owner.kind, owner.id) !== own) labels.push(owner.label);
  for (const rule of index.regexOwners) {
    if (!rule.regex || ownerKey(rule.owner.kind, rule.owner.id) === own) continue;
    if (regexMatchesToken(rule.regex, alias)) labels.push(rule.owner.label);
  }
  return uniqueLabels(labels);
}

export function regexConflictLabels(index: ReferenceAliasIndex, kind: 'surah' | 'hadith', id: number | string, pattern: string): string[] {
  const own = ownerKey(kind, id);
  const labels: string[] = [];
  const trimmed = pattern.trim();
  const regex = compileAliasRegex(trimmed);
  for (const rule of index.regexOwners) {
    if (ownerKey(rule.owner.kind, rule.owner.id) === own) continue;
    if (rule.pattern === trimmed) labels.push(rule.owner.label);
  }
  if (regex) {
    for (const [key, owners] of index.owners) {
      regex.lastIndex = 0;
      if (!regex.test(key)) continue;
      for (const owner of owners) if (ownerKey(owner.kind, owner.id) !== own) labels.push(owner.label);
    }
  }
  return uniqueLabels(labels);
}
