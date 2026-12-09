/**
 * Drives one real Quran fetch through the plugin's production pipeline:
 * provider HTTP client -> provider adapter -> parser -> domain result ->
 * formatter. No mocks beyond Obsidian's `requestUrl`, which becomes `fetch`.
 *
 * Usage:
 *   node scripts/run-probe.mjs [--provider quran-api|alquran-cloud]
 *                              [--reference 2:255] [--translation <id>]
 *
 * Evidence is written under .verify-artifacts/evidence/ and the formatted
 * Markdown is printed between markers so a caller can diff it.
 */
import { ObsidianHttpClient } from '@src/core/http';
import { ProviderRegistry } from '@src/providers/registry';
import { QuranApiProvider } from '@src/providers/quran-api/provider';
import { AlQuranCloudProvider } from '@src/providers/alquran-cloud/provider';
import { parseQuranReference } from '@src/parsing/references';
import { validateQuranReference } from '@src/parsing/validation';
import { DEFAULT_FORMATTING, formatQuran } from '@src/core/formatting';
import type { TranslationDefinition } from '@src/domain/models';

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find(value => value.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
}

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const providerId = arg('provider', 'quran-api')!;
const referenceText = arg('reference', '2:255')!;
const requestedTranslation = arg('translation');

const reference = parseQuranReference(referenceText);
if (!reference) fail(`"${referenceText}" is not a valid reference grammar, e.g. 2:255 or 2:255-257.`);
const semanticError = validateQuranReference(reference);
if (semanticError) fail(semanticError);

const registry = new ProviderRegistry();
const http = new ObsidianHttpClient();
if (providerId === 'quran-api') registry.registerQuran(new QuranApiProvider(http));
else if (providerId === 'alquran-cloud') registry.registerQuran(new AlQuranCloudProvider(http));
else fail(`Unknown provider "${providerId}". Use quran-api or alquran-cloud.`);

const provider = registry.getQuran(providerId);
const signal = AbortSignal.timeout(60_000);
const ctx = { signal };

function chooseTranslation(translations: TranslationDefinition[]): TranslationDefinition {
  if (requestedTranslation) {
    const exact = translations.find(item => item.id === requestedTranslation);
    if (!exact) fail(`Translation "${requestedTranslation}" not offered by ${providerId}. Offered: ${translations.slice(0, 12).map(item => item.id).join(', ')}`);
    return exact;
  }
  const english = translations.filter(item => item.language === 'en');
  return english.find(item => /muhammadtaqiudd|sahih/i.test(item.id)) ?? english[0] ?? translations[0]
    ?? fail(`${providerId} returned no translations.`);
}

const translations = await provider.listTranslations(ctx);
const translation = chooseTranslation(translations);
const result = await provider.fetchQuran(reference, translation, ctx);

const expectedCount = reference.endAyah - reference.startAyah + 1;
if (result.ayahs.length !== expectedCount) fail(`Expected ${expectedCount} ayahs, got ${result.ayahs.length}.`);
for (const ayah of result.ayahs) {
  const label = `${ayah.reference.surah}:${ayah.reference.startAyah}`;
  if (!ayah.arabic?.trim()) fail(`${label} has no Arabic text.`);
  if (!ayah.translation?.text?.trim()) fail(`${label} has no translation text.`);
}
if (!result.surahName?.trim()) fail('Result has no surah name.');

const markdown = formatQuran(result, DEFAULT_FORMATTING, { arabic: true, english: true, grading: false });
if (!markdown.includes(String(reference.startAyah))) fail('Formatted output lost the ayah number.');
if (result.source.sourceUrl && !markdown.includes(result.source.sourceUrl)) fail('Formatted output lost the source link.');

const fs = await import('node:fs');
const path = await import('node:path');
const evidenceDir = process.env.QHF_EVIDENCE_DIR
  ?? path.resolve(process.env.QHF_REPO_ROOT ?? process.cwd(), '.verify-artifacts', 'evidence');
fs.mkdirSync(evidenceDir, { recursive: true });
const safeRef = referenceText.replace(/[^0-9a-z:-]+/gi, '_');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidencePath = path.join(evidenceDir, `${stamp}-${providerId}-${safeRef}.md`);
const header = [
  `# Verification evidence — Fetch Quran (${referenceText})`,
  '',
  `- When: ${new Date().toISOString()}`,
  `- Provider: ${provider.metadata.name} (${provider.metadata.id})`,
  `- Translation: ${translation.name} (${translation.id}, ${translation.language})`,
  `- Ayahs: ${result.ayahs.length}`,
  `- Surah: ${result.surahName}`,
  `- Source URL: ${result.source.sourceUrl ?? '(none)'}`,
  '',
  '```markdown',
  markdown,
  '```',
  '',
].join('\n');
fs.writeFileSync(evidencePath, header, 'utf8');

console.log(`PASS: ${provider.metadata.id} ${referenceText} — ${result.ayahs.length} ayah(s), ${result.surahName}`);
console.log(`translation: ${translation.id} (${translation.language})`);
console.log(`evidence: ${evidencePath}`);
console.log('--- formatted markdown ---');
console.log(markdown);
