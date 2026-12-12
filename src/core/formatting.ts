import type { HadithResult, QuranMergeNumbering, QuranRangeBase, QuranResult, QuranTableNumbering } from '../domain/models';
import { formatScholarName } from './names';
import { decodeHtmlEntities } from './html-entities';

export type CalloutStyle = 'none'|'quote'|'note'|'abstract'|'info'|'todo'|'tip'|'success'|'question'|'warning'|'failure'|'danger'|'bug'|'example'|'cite'|'custom';
export interface FormattingConfig {
  entirePrefix: string;
  entireSuffix: string;
  linePrefix: string;
  lineSuffix: string;
  arabicOpen: string;
  arabicClose: string;
  englishOpen: string;
  englishClose: string;
  hadithOpen: string;
  hadithClose: string;
  callout: CalloutStyle;
  customCalloutType: string;
  footnoteCallout: CalloutStyle;
  footnoteCustomCalloutType: string;
  tafsirCallout: CalloutStyle;
  tafsirCustomCalloutType: string;
  showLink: boolean;
  ayahNumberOpen: string;
  ayahNumberClose: string;
  arabicAyahNumbers: boolean;
  ayahNumberStyle?: 'angle'|'square'|'round'|'curly'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom';
  quranAyahOpen: string;
  quranAyahClose: string;
  quranAyahStyle?: 'curly'|'square'|'round'|'angle'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom';
  codeSyntaxMode: 'replace'|'remove'|'none';
  traditionalHadithTerms: boolean;
}

export interface FormatOptions {
  arabic: boolean;
  english: boolean;
  grading: boolean;
  /** Base Quran range layout; defaults to 'line-by-line' when omitted. */
  quranRangeBase?: QuranRangeBase;
  quranLineByLineAlternate?: boolean;
  quranLineByLineNumbering?: boolean;
  quranMergeMushafLike?: boolean;
  quranMergeNumbering?: QuranMergeNumbering;
  quranTableNumbering?: QuranTableNumbering;
}

export const DEFAULT_FORMATTING: FormattingConfig = {
  entirePrefix: '',
  entireSuffix: '',
  linePrefix: '> ',
  lineSuffix: '',
  arabicOpen: '{',
  arabicClose: '}',
  englishOpen: '{',
  englishClose: '}',
  hadithOpen: '',
  hadithClose: '',
  callout: 'quote',
  customCalloutType: '',
  footnoteCallout: 'note',
  footnoteCustomCalloutType: '',
  tafsirCallout: 'abstract',
  tafsirCustomCalloutType: '',
  showLink: true,
  ayahNumberOpen: '⟪',
  ayahNumberClose: '⟫',
  arabicAyahNumbers: true,
  quranAyahOpen: '{',
  quranAyahClose: '}',
  quranAyahStyle: 'curly',
  codeSyntaxMode: 'replace',
  traditionalHadithTerms: true,
};

function wrapLine(text: string, prefix: string, suffix: string): string { return `${prefix}${text}${suffix}`; }
function calloutType(style:CalloutStyle,customType:string):string {
  if(style==='none') return '';
  const type=style==='custom' ? customType.trim() : style;
  return type ? type.charAt(0).toUpperCase()+type.slice(1) : '';
}
function prefixCallout(cfg: FormattingConfig): string {
  const type=calloutType(cfg.callout,cfg.customCalloutType);
  return type ? `> [!${type}] ` : '';
}
function nestedCalloutLine(style:CalloutStyle,customType:string,title:string,prefix:string):string {
  const type=calloutType(style,customType);
  return type ? `${prefix}[!${type}] ${title}` : `${prefix}${title}`;
}
function contentLinePrefix(cfg: FormattingConfig): string { return prefixCallout(cfg) ? cfg.linePrefix : ''; }
function separatorLine(cfg: FormattingConfig): string { return prefixCallout(cfg) ? '>' : ''; }
function gradeDisplay(grade: HadithResult['grades'][number], traditionalTerms:boolean): string {
  const text=traditionalTerms ? grade.text.replace(/^Sound\b/iu,'Sahih').replace(/^Good\b/iu,'Hasan') : grade.text;
  return `${text}${grade.author ? ` (${formatScholarName(grade.author)})` : ''}`;
}
const ARABIC_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'] as const;

function formatAyahDigits(number: number, arabic: boolean): string {
  const value = String(number);
  return arabic ? value.replace(/\d/g, digit => ARABIC_DIGITS[Number(digit)]!) : value;
}

function formatAyahNumber(number: number, cfg: FormattingConfig, arabic: boolean): string {
  return `${cfg.ayahNumberOpen}${formatAyahDigits(number, arabic)}${cfg.ayahNumberClose}`;
}

type TableAlignment = 'left' | 'right';

/**
 * Sanitize one Markdown table cell. Pipes are escaped so they never split a
 * cell, and internal line breaks become `<br>` so one Ayah always stays on one
 * table row.
 */
function tableCellText(value: string | undefined): string {
  if (!value) return '';
  return value
    .replace(/\r\n?/gu, '\n')
    .replace(/\n+/gu, '<br>')
    .replace(/\\*\|/gu, match => (match.length - 1) % 2 === 1 ? match : `\\${match}`)
    .trim();
}

function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function tableSeparator(alignments: readonly TableAlignment[]): string {
  return tableRow(alignments.map(alignment => alignment === 'left' ? ':---' : '---:'));
}

function quranTranslationText(
  ayah: QuranResult['ayahs'][number],
  showFootnotes: boolean,
  renumbered?: ReadonlyMap<number, number>,
): string {
  const text = ayah.translation?.text ?? '';
  if (!showFootnotes) {
    if (!ayah.footnotes?.length) return text;
    const numbers = new Set(ayah.footnotes.map(footnote => footnote.number));
    return text.replace(/\[(\d+)\]/g, (match, n: string) => numbers.has(Number(n)) ? '' : match).replace(/\s{2,}/g, ' ').trim();
  }
  if (!renumbered || renumbered.size === 0) return text;
  return text.replace(/\[(\d+)\]/g, (match, n: string) => {
    const replacement = renumbered.get(Number(n));
    return replacement === undefined ? match : `[${replacement}]`;
  });
}

interface QuranFootnoteOutput {
  byAyah: Map<number, Map<number, number>>;
  footnotes: NonNullable<QuranResult['ayahs'][number]['footnotes']>;
}

function prepareQuranFootnotes(result: QuranResult): QuranFootnoteOutput {
  const byAyah = new Map<number, Map<number, number>>();
  const footnotes: NonNullable<QuranResult['ayahs'][number]['footnotes']> = [];
  const renumber = result.reference.startAyah !== result.reference.endAyah;
  let next = 1;

  for (const ayah of result.ayahs) {
    if (!ayah.footnotes?.length) continue;
    const map = new Map<number, number>();
    for (const footnote of ayah.footnotes) {
      const number = renumber ? next++ : footnote.number;
      map.set(footnote.number, number);
      footnotes.push({ ...footnote, number });
    }
    byAyah.set(ayah.reference.startAyah, map);
  }

  return { byAyah, footnotes };
}

function quranBlockText(result: QuranResult, cfg: FormattingConfig, options: FormatOptions & { quranFootnotes?: boolean; tafsir?: boolean; }): string[] {
  // The three base layouts below derive the former flat range modes exactly:
  // line-by-line (+alternate/numbering), merged/merged-mushaf (merge), and the
  // three table-aligned variants (table numbering off/arabic/english).
  const base: QuranRangeBase = options.quranRangeBase ?? 'line-by-line';
  const isRange = result.reference.startAyah !== result.reference.endAyah;
  const lineByLineAlternate = options.quranLineByLineAlternate === true;
  const lineByLineNumbering = options.quranLineByLineNumbering === true;
  const mergeMushafLike = options.quranMergeMushafLike === true;
  // The per-fetch merge numbering choice governs merge mode and takes
  // precedence over the global cfg.arabicAyahNumbers there: 'both' is the
  // former cfg=true rendering (Arabic-Indic Arabic block, Western translation
  // block) and 'english' is the former cfg=false rendering (Western in both).
  // Line-by-line numbering still follows cfg.arabicAyahNumbers, as before.
  const mergeNumbering: QuranMergeNumbering = options.quranMergeNumbering ?? 'both';
  const tableNumbering: QuranTableNumbering = options.quranTableNumbering ?? 'off';
  const ayahs = result.ayahs;
  const arabic = ayahs.filter(a => options.arabic && a.arabic);
  const english = ayahs.filter(a => options.english && a.translation);
  const footnoteOutput = options.quranFootnotes
    ? prepareQuranFootnotes(result)
    : { byAyah: new Map<number, Map<number, number>>(), footnotes: [] as NonNullable<QuranResult['ayahs'][number]['footnotes']> };
  const lines: string[] = [];
  const linePrefix = contentLinePrefix(cfg);
  const separator = separatorLine(cfg);
  const tableMode = base === 'side-by-side-table';

  if (tableMode) {
    const columns: Array<'translation' | 'arabic' | 'number'> = [];
    if (tableNumbering === 'off') {
      if (options.english) columns.push('translation');
      if (options.arabic) columns.push('arabic');
    } else if (tableNumbering === 'arabic') {
      if (options.english) columns.push('translation');
      if (options.arabic) columns.push('arabic');
      columns.push('number');
    } else {
      columns.push('number');
      if (options.english) columns.push('translation');
      if (options.arabic) columns.push('arabic');
    }
    const rows: string[][] = [];
    for (const ayah of ayahs) {
      const translation = options.english && ayah.translation
        ? quranTranslationText(ayah, Boolean(options.quranFootnotes), footnoteOutput.byAyah.get(ayah.reference.startAyah))
        : '';
      const arabicText = options.arabic && ayah.arabic ? ayah.arabic : '';
      // A row with neither selected side has nothing to show; an empty side by
      // itself is still a valid translation-only or Arabic-only row.
      if (!translation && !arabicText) continue;
      const number = ayah.reference.startAyah;
      const cells = {
        translation: tableCellText(translation),
        arabic: tableCellText(arabicText),
        number: tableNumbering === 'arabic' ? formatAyahDigits(number, true) : String(number),
      };
      rows.push(columns.map(column => cells[column]));
    }
    if (rows.length) {
      const headers = columns.map(column => column === 'translation' ? 'Translation' : column === 'arabic' ? 'Arabic' : '#');
      const alignments: TableAlignment[] = columns.map(column => {
        if (column === 'translation') return 'left';
        if (column === 'arabic') return 'right';
        return tableNumbering === 'english' ? 'left' : 'right';
      });
      // Tables read best after a blank quoted line, matching the documented layout.
      lines.push(prefixCallout(cfg) ? separator : '');
      lines.push(wrapLine(tableRow(headers), linePrefix, cfg.lineSuffix));
      lines.push(wrapLine(tableSeparator(alignments), linePrefix, cfg.lineSuffix));
      for (const row of rows) lines.push(wrapLine(tableRow(row), linePrefix, cfg.lineSuffix));
    }
  } else if (isRange && base === 'merge-ayahs') {
    // Digit style per block (see QuranMergeNumbering): the Arabic block is
    // Arabic-Indic for 'arabic'/'both', the translation block only for
    // 'arabic'; 'english' is Western in both and 'off' omits numbers entirely.
    const arabicBlockArabicDigits = mergeNumbering === 'arabic' || mergeNumbering === 'both';
    const translationBlockArabicDigits = mergeNumbering === 'arabic';
    const mergeAyah = (text: string, number: string): string => mergeNumbering === 'off' ? text : mergeMushafLike ? `${text} ${number}` : `${number} ${text}`;
    if (arabic.length) {
      const text = arabic.map(a => mergeAyah(a.arabic!, formatAyahNumber(a.reference.startAyah, cfg, arabicBlockArabicDigits))).join(' ');
      lines.push(wrapLine(`${cfg.quranAyahOpen}${text}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
    }
    if (english.length) {
      if (arabic.length) lines.push(separator);
      const text = english.map(a => mergeAyah(quranTranslationText(a, Boolean(options.quranFootnotes), footnoteOutput.byAyah.get(a.reference.startAyah)), formatAyahNumber(a.reference.startAyah, cfg, translationBlockArabicDigits))).join(' ');
      lines.push(wrapLine(`${cfg.quranAyahOpen}${text}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
    }
  } else if (isRange && base === 'line-by-line' && lineByLineAlternate) {
    const numbered = lineByLineNumbering;
    const byNumber = new Map(ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    const last = result.reference.endAyah;
    for (let number = result.reference.startAyah; number <= last; number++) {
      const ayah = byNumber.get(number);
      if (!ayah) continue;
      if (options.arabic && ayah.arabic) {
        const prefix = numbered ? `${formatAyahDigits(number, cfg.arabicAyahNumbers)}: ` : '';
        lines.push(wrapLine(`${prefix}${cfg.quranAyahOpen}${ayah.arabic}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
        if (options.english && ayah.translation) lines.push(separator);
      }
      if (options.english && ayah.translation) {
        const prefix = numbered ? `${number}: ` : '';
        lines.push(wrapLine(`${prefix}${cfg.quranAyahOpen}${quranTranslationText(ayah, Boolean(options.quranFootnotes), footnoteOutput.byAyah.get(ayah.reference.startAyah))}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
      }
      if (number < last && (options.arabic || options.english)) { lines.push(separator); lines.push(separator); }
    }
  } else if (isRange && base === 'line-by-line' && lineByLineNumbering) {
    const byNumber = new Map(ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    const last = result.reference.endAyah;
    const arabicLines: string[] = [];
    const englishLines: string[] = [];
    for (let number = result.reference.startAyah; number <= last; number++) {
      const ayah = byNumber.get(number);
      if (!ayah) continue;
      if (options.arabic && ayah.arabic) {
        arabicLines.push(wrapLine(`${formatAyahDigits(number, cfg.arabicAyahNumbers)}: ${cfg.quranAyahOpen}${ayah.arabic}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
      }
      if (options.english && ayah.translation) {
        englishLines.push(wrapLine(`${number}: ${cfg.quranAyahOpen}${quranTranslationText(ayah, Boolean(options.quranFootnotes), footnoteOutput.byAyah.get(ayah.reference.startAyah))}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
      }
    }
    lines.push(...arabicLines);
    if (arabicLines.length && englishLines.length) lines.push(separator);
    lines.push(...englishLines);
  } else {
    for (const ayah of ayahs) if (options.arabic && ayah.arabic) lines.push(wrapLine(`${cfg.quranAyahOpen}${ayah.arabic}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
    if (options.arabic && options.english && arabic.length && english.length) lines.push(separator);
    for (const ayah of ayahs) if (options.english && ayah.translation) lines.push(wrapLine(`${cfg.quranAyahOpen}${quranTranslationText(ayah, Boolean(options.quranFootnotes), footnoteOutput.byAyah.get(ayah.reference.startAyah))}${cfg.quranAyahClose}`, linePrefix, cfg.lineSuffix));
  }

  if (options.quranFootnotes && footnoteOutput.footnotes.length && options.english) {
    if (cfg.callout === 'none') {
      lines.push('');
      lines.push('Footnotes:');
      for (const footnote of footnoteOutput.footnotes) lines.push(`- [${footnote.number}]: ${footnote.text}`);
    } else {
      const prefix=calloutType(cfg.footnoteCallout,cfg.footnoteCustomCalloutType) ? '>> ' : '> ';
      lines.push(separator);
      lines.push(nestedCalloutLine(cfg.footnoteCallout,cfg.footnoteCustomCalloutType,'Footnotes',prefix));
      for (const footnote of footnoteOutput.footnotes) lines.push(`${prefix}- [${footnote.number}]: ${footnote.text}`);
    }
  }

  const tafsir=result.tafsir;
  if(options.tafsir && tafsir && tafsir.ayahs.some(ayah=>ayah.text)){
    const withText=tafsir.ayahs.filter((ayah): ayah is typeof ayah & {text:string} => Boolean(ayah.text));
    const label=result.reference.startAyah===result.reference.endAyah
      ? `${result.reference.surah}:${result.reference.startAyah}`
      : `${result.reference.surah}:${result.reference.startAyah}-${result.reference.endAyah}`;
    const title=`${tafsir.name}, ${label}`;
    const addText=(text:string,prefix:string)=>{
      const textLines=text.split('\n');
      textLines.forEach((line,index)=>{
        lines.push(`${prefix}${line}`.trimEnd());
        if(index<textLines.length-1) lines.push(prefix.trimEnd());
      });
    };
    if(cfg.callout==='none'){
      if(withText.length===1 || withText.every(ayah=>ayah.text===withText[0]!.text)){
        lines.push('');
        lines.push(title);
        addText(withText[0]!.text,'');
      } else {
        for(const ayah of withText){
          lines.push('');
          lines.push(`${tafsir.name}, ${result.reference.surah}:${ayah.reference.startAyah}`);
          addText(ayah.text,'');
        }
      }
    } else if(withText.length===1 || withText.every(ayah=>ayah.text===withText[0]!.text)){
      lines.push(separator);
      lines.push(nestedCalloutLine(cfg.tafsirCallout,cfg.tafsirCustomCalloutType,title,'>> '));
      addText(withText[0]!.text,'>> ');
    } else {
      for(const ayah of withText){
        lines.push(separator);
        lines.push(nestedCalloutLine(cfg.tafsirCallout,cfg.tafsirCustomCalloutType,`${tafsir.name}, ${result.reference.surah}:${ayah.reference.startAyah}`,'>> '));
        addText(ayah.text,'>> ');
      }
    }
  }
  return lines;
}

/**
 * Convert the provider-neutral Quran result into the plugin's final Markdown.
 *
 * Formatting deliberately happens after provider parsing and normalization. This
 * keeps provider response quirks out of the output contract and means every Quran
 * source produces the same Obsidian structure for equivalent domain data.
 */
export function formatQuran(result: QuranResult, cfg: FormattingConfig, options: FormatOptions & { quranFootnotes?: boolean; tafsir?: boolean; }): string {
  const target = `${result.reference.surah}:${result.reference.startAyah}`;
  const label = result.reference.startAyah === result.reference.endAyah ? target : `${result.reference.surah}:${result.reference.startAyah}-${result.reference.endAyah}`;
  const rawSurahName = result.surahName.trim();
  const surahName = (`${/^(?:surah|sūrah)\b/iu.test(rawSurahName) ? '' : 'Surah '}${rawSurahName}`)
    .replace(/^(Surah\s+)(al(?:-.*)?)$/iu, (_, prefix: string, rest: string) =>
      `${prefix}${rest.charAt(0).toUpperCase()}${rest.slice(1)}`
    );
  const link = cfg.showLink ? `[${surahName}, ${label}](${result.source.sourceUrl})` : `${surahName}, ${label}`;
  const lines = quranBlockText(result, cfg, options);
  return `${cfg.entirePrefix}${prefixCallout(cfg)}${link}${lines.length ? `\n${lines.join('\n')}\n` : '\n'}${cfg.entireSuffix}`.trimEnd();
}

export function formatHadith(result: HadithResult, cfg: FormattingConfig, options: FormatOptions & { hadithSeparateIsnad?: boolean }): string {
  const collectionName = decodeHtmlEntities(result.collectionName);
  const link = cfg.showLink ? `[${collectionName} ${result.reference.hadithNumber}](${result.source.sourceUrl})` : `${collectionName} ${result.reference.hadithNumber}`;
  const lines: string[] = [];
  const linePrefix = contentLinePrefix(cfg);
  const separator = separatorLine(cfg);
  const separateIsnad = options.hadithSeparateIsnad !== false;
  const arabicText = result.arabic ?? '(Arabic: Not found)';
  const englishText = result.english ?? '(English: Not found)';
  const pushWrapped = (text:string) => lines.push(wrapLine(text, linePrefix, cfg.lineSuffix));
  // Provider text can contain blank lines between paragraphs. Prefix every line
  // so a `\n\n` never terminates the callout; paragraph breaks become quoted
  // separator lines instead of bare empty lines.
  const pushText = (text:string) => {
    const textLines=text.replace(/\r\n?/gu,'\n').split('\n');
    let start=0;
    let end=textLines.length;
    while(start<end && !textLines[start]!.trim()) start++;
    while(end>start && !textLines[end-1]!.trim()) end--;
    for(let index=start;index<end;index++){
      const line=textLines[index]!;
      lines.push(line.trim() ? wrapLine(line,linePrefix,cfg.lineSuffix) : separator);
    }
  };

  if (options.arabic) {
    if (separateIsnad) {
      if (result.arabicIsnad) pushText(result.arabicIsnad);
      pushText(arabicText);
    } else pushText(result.arabicIsnad ? `${result.arabicIsnad} ${arabicText}` : arabicText);
  }
  if (options.english) {
    if (options.arabic) lines.push(separator);
    if (separateIsnad) {
      if (result.englishIsnad) pushText(result.englishIsnad);
      pushText(englishText);
    } else pushText(result.englishIsnad ? `${result.englishIsnad} ${englishText}` : englishText);
  }
  if (options.grading && result.grades.length) {
    if (lines.length) lines.push(separator);
    if (result.grades.length === 1) pushWrapped(`Grading: ${gradeDisplay(result.grades[0]!,cfg.traditionalHadithTerms)}`);
    else {
      pushWrapped('- Grading:');
      for (const grade of result.grades) lines.push(`${linePrefix}  - ${gradeDisplay(grade,cfg.traditionalHadithTerms)}${cfg.lineSuffix}`);
    }
  }
  return `${cfg.entirePrefix}${prefixCallout(cfg)}${link}${lines.length ? `\n${lines.join('\n')}\n` : '\n'}${cfg.entireSuffix}`.trimEnd();
}
/**
 * Format multiple Hadith results while preserving reference order.
 *
 * Providers may return a range in a different internal representation, but the
 * formatter must treat the supplied array as already ordered by hadith number.
 * Keeping ordering out of this layer avoids silently changing provider semantics.
 */
export function formatHadithRange(results: readonly HadithResult[], cfg: FormattingConfig, options: FormatOptions & { hadithSeparateIsnad?: boolean }): string {
  return results.map(result => formatHadith(result, cfg, options)).join('\n\n');
}
