import { decodeHtmlEntities } from '../../core/html-entities';
import { normalizeArabicDigits } from '../../core/arabic';
import { asRecord, scalarText, str } from '../shared';

export interface SunanSearchItem {
  readonly id: number;
  readonly number?: string;
  readonly harfNumber?: string;
  readonly printedNumber?: string;
}

export interface SunanParsedNumber {
  readonly base: string;
  readonly letterIndex: number;
  readonly letter?: string;
}

export interface SunanHadithDetail {
  readonly arabic?: string;
  readonly arabicIsnad?: string;
  readonly title?: string;
}

/** Parse a requested hadith number, including lettered narrations such as 204a. */
export function parseSunanRequestedNumber(value: string | number): SunanParsedNumber | undefined {
  const raw = normalizeArabicDigits(String(value)).trim().toLowerCase();
  const match = /^(\d+)([a-z])?$/u.exec(raw);
  if (!match) return undefined;
  const parsedBase = Number(match[1]);
  if (!Number.isSafeInteger(parsedBase) || parsedBase <= 0) return undefined;
  const letter = match[2];
  return {
    base: String(parsedBase),
    letterIndex: letter ? letter.charCodeAt(0) - 97 : 0,
    ...(letter ? { letter } : {}),
  };
}

function parseSearchItems(raw: unknown): SunanSearchItem[] {
  const record = asRecord(raw);
  if (!Array.isArray(record?.items)) return [];
  const items: SunanSearchItem[] = [];
  for (const value of record.items) {
    const item = asRecord(value);
    if (!item) continue;
    const id = typeof item.id === 'number' ? item.id : Number(scalarText(item.id));
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const printedNumbers = Array.isArray(item.printedNumbers) ? item.printedNumbers : [];
    const printedNumber = printedNumbers.map(entry => str(asRecord(entry)?.number)).find(Boolean);
    items.push({
      id,
      ...(scalarText(item.number) ? { number: scalarText(item.number)! } : {}),
      ...(scalarText(item.harfNumber) ? { harfNumber: scalarText(item.harfNumber)! } : {}),
      ...(printedNumber ? { printedNumber } : {}),
    });
  }
  return items;
}

export const parseSunanNumberSearch = (raw: unknown): SunanSearchItem[] => parseSearchItems(raw);

function stripXmlTags(value: string): string { return value.replace(/<[^>]*>/gu, ' '); }

function cleanXmlText(value: string): string {
  return decodeHtmlEntities(stripXmlTags(value)).replace(/\s+/gu, ' ').trim();
}

function extractXmlParts(sourceXml: string): SunanHadithDetail {
  const inner = /<حديث[^>]*>([\s\S]*?)<\/حديث>/u.exec(sourceXml)?.[1];
  if (!inner) return {};
  const withoutNumbers = inner.replace(/<رقم_حديث[^>]*>[\s\S]*?<\/رقم_حديث>/gu, ' ');
  const matn = /<متن(?:\s|>)/u.exec(withoutNumbers);
  if (matn && matn.index > 0) {
    const arabicIsnad = cleanXmlText(withoutNumbers.slice(0, matn.index)).replace(/^[-–—\s]+/u, '');
    const arabic = cleanXmlText(withoutNumbers.slice(matn.index));
    return {
      ...(arabicIsnad ? { arabicIsnad } : {}),
      ...(arabic ? { arabic } : {}),
    };
  }
  const arabic = cleanXmlText(withoutNumbers).replace(/^[-–—\s]+/u, '');
  return arabic ? { arabic } : {};
}

/** Parse the Arabic entry text and split its sanad from the matn when the source XML allows it. */
export function parseSunanHadithDetail(raw: unknown): SunanHadithDetail {
  const record = asRecord(raw);
  if (!record) return {};
  const sourceXml = typeof record.sourceXml === 'string' ? record.sourceXml : undefined;
  const extracted = sourceXml ? extractXmlParts(sourceXml) : {};
  const fallback = str(record.text) ? decodeHtmlEntities(str(record.text)!).replace(/\s+/gu, ' ').trim() : undefined;
  const arabic = extracted.arabic ?? fallback;
  const title = str(asRecord(record.entry)?.chapter);
  return {
    ...(title ? { title } : {}),
    ...(extracted.arabicIsnad ? { arabicIsnad: extracted.arabicIsnad } : {}),
    ...(arabic ? { arabic } : {}),
  };
}

export function parseSunanTranslation(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined;
  for (const value of raw) {
    const text = str(asRecord(value)?.text);
    if (text) return text.replace(/\r\n?/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim();
  }
  return undefined;
}
