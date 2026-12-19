import type { HadithResult, OutputOptions, QuranResult, TafsirResult } from '../domain/models';
function addSection(blocks: string[], label: string, values: readonly (string | undefined)[]): void {
  const content = values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  if (content.length) blocks.push(`${label}:\n${content.join('\n')}`);
}
/** Plain unconverted provider text for a Quran callout. */
export function rawQuranCallout(result: QuranResult, tafsir: TafsirResult | undefined, options: OutputOptions): string {
  const { reference } = result;
  const ayah = reference.startAyah === reference.endAyah ? String(reference.startAyah) : `${reference.startAyah}-${reference.endAyah}`;
  const blocks = [`${result.surahName.trim()} ${reference.surah}:${ayah}`.trim()];
  if (options.arabic) addSection(blocks, 'Arabic', result.ayahs.map(item => item.arabic));
  if (options.english) addSection(blocks, 'Translation', result.ayahs.map(item => item.translation?.text));
  if (options.quranFootnotes) addSection(blocks, 'Footnotes', result.ayahs.flatMap(item => (item.footnotes ?? []).map(footnote => footnote.text)));
  if (options.tafsir && tafsir) addSection(blocks, 'Tafsir', tafsir.ayahs.map(item => item.text));
  return blocks.join('\n\n');
}
/** Plain unconverted provider text for one Hadith callout. */
export function rawHadithCallout(result: HadithResult, options: OutputOptions): string {
  const blocks = [`${result.collectionName} ${result.reference.hadithNumber}`.trim()];
  if (options.arabic) {
    addSection(blocks, 'Arabic Isnaad', [result.arabicIsnad]);
    addSection(blocks, 'Arabic', [result.arabic]);
  }
  if (options.english) {
    addSection(blocks, 'English Isnaad', [result.englishIsnad]);
    addSection(blocks, 'English', [result.english]);
  }
  if (options.grading && result.grades.length) {
    addSection(blocks, 'Grading', result.grades.map(grade => `${grade.text}${grade.author ? ` — ${grade.author}` : ''}`));
  }
  return blocks.join('\n\n');
}
