import type { QuranReference, QuranResult, TranslationDefinition, Ayah, QuranFootnote } from '../../domain/models';
import { decodeHtmlEntities } from '../../core/html-entities';
import { isObject as isRecord, mcpEnvelope, nonEmpty } from '../shared';
interface QuranUnlockedItem { ref?: string; num?: number | string; num_ar?: string; body?: string; body_en?: string;
  translation?: unknown; translations?: unknown; translation_id?: unknown; translation_name?: unknown;
  footnote_en?: unknown; footnotes_en?: unknown; body_en_translation_id?: unknown;
  chapter?: { title?: string; title_en?: string }; }
interface ParsedTranslation { text: string; footnotes: QuranFootnote[]; }
const unescapeBackslashes = (value: string): string => value.replace(/\\n/g, '\n').replace(/\\/g, '');
const stripPresentationTags = (value: string): string => value
  .replace(/<br\s*\/?>(?:\s*)/gi, '\n').replace(/<\/?(?:section|p|div|span)[^>]*>/gi, '').replace(/<[^>]+>/g, '');
function cleanEnglishTranslation(value: string): string { return stripPresentationTags(unescapeBackslashes(value))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\[\^(\d+)\]/g, '[$1]').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').replace(/^\d+:\d+\s+/, '').trim(); }
const capitalizeSurahName = (value: string): string => value ? value[0]!.toUpperCase() + value.slice(1) : value;
function extractItems(raw: unknown): QuranUnlockedItem[] { if (Array.isArray(raw)) return raw.filter(isRecord);
  return isRecord(raw) && Array.isArray(raw.result) ? raw.result.filter(isRecord) : []; }
function itemAyahNumber(item: QuranUnlockedItem): number | undefined {
  if (typeof item.num === 'number' && Number.isInteger(item.num)) return item.num;
  if (typeof item.num !== 'string') return undefined;
  const n = Number(/:(\d+)$/.exec(item.num)?.[1] ?? item.num);
  return Number.isInteger(n) ? n : undefined; }
const cleanFootnoteText = (value: string): string => value
  .replace(/^\(V\.\s*\d+\s*:\s*\d+\s*\)\.?\s*/i, '').replace(/^\[?\d+\]?\s*[:.)-]\s*/u, '')
  .replace(/^[-–—]\s*/u, '').replace(/^[:：]\s*/u, '').replace(/\s*↩︎?$/u, '').trim();
const cleanFootnoteMarkup = (value: string): string => decodeHtmlEntities(stripPresentationTags(value));
function parseMarkdownFootnotes(value: unknown): QuranFootnote[] { if (typeof value !== 'string') return [];
  const notes: QuranFootnote[] = [];
  for (const match of unescapeBackslashes(value).matchAll(/\[\^(\d+)\]:\s*([\s\S]*?)(?=\n\s*\[\^\d+\]:|$)/gu)) {
    const number = Number(match[1]);
    const text = cleanFootnoteMarkup(match[2] ?? '').replace(/\s*\n\s*/gu, ' ').trim();
    if (Number.isInteger(number) && text) notes.push({ number, text: cleanFootnoteText(text) }); }
  return notes; }
function splitMarkdownFootnoteBlock(value: string): { main: string; notes: QuranFootnote[] } {
  const normalized = unescapeBackslashes(value);
  const block = /\n\s*\n\s*-\s+[\s\S]*?↩︎?/u.exec(normalized);
  if (!block) return { main: value, notes: [] };
  const notes = normalized.slice(block.index).split(/↩︎?/u)
    .map(chunk => cleanFootnoteMarkup(chunk).replace(/^\s*-\s*/u, '').replace(/\s+/gu, ' ').trim())
    .filter(Boolean).map((text, index) => ({ number: index + 1, text: cleanFootnoteText(text) }))
    .filter(note => note.text.length > 0);
  return { main: normalized.slice(0, block.index), notes }; }
function parseFootnoteField(value: unknown): QuranFootnote[] {
  const clean = (text: string): string => cleanFootnoteText(cleanEnglishTranslation(text));
  if (typeof value === 'string') { return cleanEnglishTranslation(value).split(/↩︎|↩/u).map(chunk => chunk.trim()).filter(Boolean)
      .map((text, index) => ({ number: index + 1, text: cleanFootnoteText(text) })).filter(note => note.text.length > 0); }
  if (Array.isArray(value)) { return value.flatMap((entry, index) => {
      if (typeof entry === 'string') return [{ number: index + 1, text: clean(entry) }];
      if (!isRecord(entry)) return [];
      const text = nonEmpty(entry.text) ?? nonEmpty(entry.body) ?? nonEmpty(entry.content);
      if (!text) return [];
      const number = Number(entry.number ?? entry.num ?? index + 1);
      return [{ number: Number.isInteger(number) ? number : index + 1, text: clean(text) }];
    }).filter(note => note.text.length > 0); }
  if (isRecord(value)) { const text = nonEmpty(value.text) ?? nonEmpty(value.body) ?? nonEmpty(value.content);
    if (text) { const number = Number(value.number ?? value.num ?? 1);
      return [{ number: Number.isInteger(number) ? number : 1, text: clean(text) }]; } }
  return []; }
function extractFootnotes(value: string, surah?: number, ayah?: number, auxiliary?: unknown): { text: string; footnotes: QuranFootnote[] } {
  const versePattern = surah !== undefined && ayah !== undefined
    ? new RegExp(`\\(V\\.\\s*${surah}\\s*:\\s*${ayah}\\s*\\)\\.?\\s*`, 'i') : /\(V\.\s*\d+\s*:\s*\d+\s*\)\.?\s*/i;
  const noteStart = versePattern.exec(value);
  if (noteStart) return { text: value.slice(0, noteStart.index).trim(), footnotes: parseFootnoteField(value.slice(noteStart.index + noteStart[0].length).trim()) };
  const auxiliaryNotes = parseFootnoteField(auxiliary);
  const firstNote = auxiliaryNotes[0]?.text;
  if (firstNote) { const noteIndex = value.indexOf(firstNote); if (noteIndex >= 0) return { text: value.slice(0, noteIndex).trim(), footnotes: auxiliaryNotes }; }
  return { text: value.replace(/\s*↩︎\s*|\s*↩\s*/gu, ' ').trim(), footnotes: [] }; }
function splitRangeItem(item: QuranUnlockedItem, reference: QuranReference): QuranUnlockedItem[] {
  if (reference.startAyah === reference.endAyah) return [item];
  const start = reference.startAyah, end = reference.endAyah;
  const english = nonEmpty(item.body_en), arabic = nonEmpty(item.body);
  if (!english && !arabic) return [item];
  const englishByAyah = splitEnglishRangeByAyah(english, start, end);
  const arabicParts = arabic ? arabic.split(/۝/u).map(part => part.trim()).filter(Boolean) : [];
  if (Math.max(arabicParts.length, englishByAyah.size) <= 1) return [item];
  const result: QuranUnlockedItem[] = [];
  const auxiliaryFootnotes = nonEmpty(item.footnote_en) ?? nonEmpty(item.footnotes_en);
  for (let n = start; n <= end; n++) {
    const child: QuranUnlockedItem = { ...item, ref: `${reference.kind}:${reference.surah}:${n}`, num: `${reference.surah}:${n}`, body: undefined, body_en: undefined, footnote_en: undefined, footnotes_en: undefined };
    if (arabicParts[n - start]) child.body = arabicParts[n - start];
    const en = englishByAyah.get(n);
    if (en) child.body_en = en;
    if (auxiliaryFootnotes) {
      const markers = [...auxiliaryFootnotes.matchAll(new RegExp(`\\(V\\.\\s*${reference.surah}\\s*:\\s*${n}\\s*\\)`, 'ig'))];
      if (markers.length) {
        const next = n < end ? new RegExp(`\\(V\\.\\s*${reference.surah}\\s*:\\s*${n + 1}\\s*\\)`, 'i').exec(auxiliaryFootnotes) : undefined;
        child.footnote_en = auxiliaryFootnotes.slice(markers[0]!.index ?? 0, next?.index ?? auxiliaryFootnotes.length); } }
    result.push(child); }
  return result; }
function parseTranslation(value: string, surah?: number, ayah?: number, auxiliary?: unknown): ParsedTranslation {
  const markdown = splitMarkdownFootnoteBlock(value);
  const parsed = extractFootnotes(cleanEnglishTranslation(markdown.main), surah, ayah, auxiliary);
  return markdown.notes.length ? { text: parsed.text, footnotes: [...markdown.notes, ...parsed.footnotes] } : parsed; }
function splitEnglishRangeByAyah(value: string | undefined, start: number, end: number): Map<number, string> {
  const result = new Map<number, string>();
  if (!value) return result;
  if (start === end) { result.set(start, value.trim()); return result; }
  let cursor = 0;
  for (let ayah = start; ayah < end; ayah++) { const boundary = new RegExp(`(?:^|\\s)(?:↩︎\\s*)?${ayah + 1}\\s+`, 'u');
    const match = boundary.exec(value.slice(cursor));
    if (!match) { if (ayah === start) result.set(start, value.trim()); return result; }
    const absolute = cursor + match.index;
    result.set(ayah, value.slice(cursor, absolute).trim());
    cursor = absolute + match[0].length; }
  result.set(end, value.slice(cursor).trim());
  return result; }
function translationTextForItem(item: QuranUnlockedItem, translation: TranslationDefinition, reference: QuranReference): ParsedTranslation | undefined {
  const target = translation.id.toLowerCase(), targetName = translation.name.toLowerCase();
  const parseItem = (value: string): ParsedTranslation => parseTranslation(value, reference.surah, itemAyahNumber(item), item.footnote_en ?? item.footnotes_en);
  const consider = (candidate: unknown): ParsedTranslation | undefined => { if (typeof candidate === 'string') return parseItem(candidate);
    if (!isRecord(candidate)) return undefined;
    const id = nonEmpty(candidate.id)?.toLowerCase(), name = nonEmpty(candidate.name)?.toLowerCase(), alias = nonEmpty(candidate.alias)?.toLowerCase();
    const text = nonEmpty(candidate.text) ?? nonEmpty(candidate.body) ?? nonEmpty(candidate.content);
    return text && (id === target || name === targetName || alias === target || alias === 'en-hilali-khan') ? parseItem(text) : undefined; };
  if (isRecord(item.translations)) { for (const [key, value] of Object.entries(item.translations)) { const lower = key.toLowerCase();
      if (lower === target || lower === targetName || lower === 'en-hilali-khan') { const parsed = consider(value);
        if (parsed) return parsed;
        if (typeof value === 'string' && value.trim()) return parseItem(value); }
      const parsed = consider(value);
      if (parsed) return parsed; } }
  if (Array.isArray(item.translations)) {
    for (const value of item.translations) { const parsed = consider(value); if (parsed) return parsed; } }
  if (item.translation) { const parsed = consider(item.translation); if (parsed) return parsed; }
  return nonEmpty(item.body_en) ? parseItem(item.body_en!) : undefined; }
export function parseQuranUnlockedResponse(raw: unknown, reference: QuranReference, translation: TranslationDefinition): Omit<QuranResult, 'source'> {
  const items = extractItems(raw);
  const byAyah = new Map<number, QuranUnlockedItem>();
  for (const item of items.flatMap(item => splitRangeItem(item, reference))) { const n = itemAyahNumber(item);
    if (n !== undefined && n >= reference.startAyah && n <= reference.endAyah && !byAyah.has(n)) byAyah.set(n, item); }
  const first = items[0];
  const surahName = nonEmpty(first?.chapter?.title_en) ? capitalizeSurahName(String(first?.chapter?.title_en))
    : nonEmpty(first?.chapter?.title) ? capitalizeSurahName(String(first?.chapter?.title)) : `Surah ${reference.surah}`;
  const ayahs: Ayah[] = [];
  for (let n = reference.startAyah; n <= reference.endAyah; n++) { const item = byAyah.get(n);
    if (!item) continue;
    const ayah: Ayah = { reference: { kind: 'quran', surah: reference.surah, startAyah: n, endAyah: n } };
    const arabic = nonEmpty(item.body), english = translationTextForItem(item, translation, reference);
    if (arabic) ayah.arabic = arabic;
    if (english) {
      ayah.translation = { id: translation.id, language: translation.language, name: translation.name, text: english.text, providerId: translation.providerId };
      if (english.footnotes.length) ayah.footnotes = english.footnotes; }
    ayahs.push(ayah); }
  return { kind: 'quran', reference, surahName, ayahs }; }
export interface QuranUnlockedMcpAyah { arabic?: string; english?: string; footnotes: QuranFootnote[]; surahName?: string; }
export const quranUnlockedMcpErrorMessage = (raw: unknown): string | undefined => mcpEnvelope(raw, 'Quran Unlocked', nonEmpty).error;
export function parseQuranUnlockedMcpAyah(raw: unknown, surah: number): QuranUnlockedMcpAyah | undefined {
  const structured = mcpEnvelope(raw, 'Quran Unlocked', nonEmpty).structured;
  const record = structured && isRecord(structured.ayah) ? structured.ayah : undefined;
  if (!record) return undefined;
  const arabic = nonEmpty(isRecord(record.arabic) ? record.arabic.body : undefined);
  const english = nonEmpty(isRecord(record.english) ? record.english.body : undefined);
  const footnotes = parseMarkdownFootnotes(isRecord(record.english) ? record.english.footnote : undefined);
  const headings: unknown[] = Array.isArray(record.headings) ? record.headings : [];
  const heading = headings.find((value): value is Record<string, unknown> => isRecord(value) && Number(value.number) === surah);
  const surahName = heading ? nonEmpty(heading.english) : undefined;
  return { ...(arabic ? { arabic } : {}), ...(english ? { english: cleanEnglishTranslation(english) } : {}), footnotes, ...(surahName ? { surahName } : {}) }; }
export function parseQuranUnlockedMcpTranslation(raw: unknown, surah: number, ayah: number): ParsedTranslation | undefined {
  const text = mcpEnvelope(raw, 'Quran Unlocked', nonEmpty).structured?.text_english;
  return nonEmpty(text) ? parseTranslation(text as string, surah, ayah) : undefined; }
