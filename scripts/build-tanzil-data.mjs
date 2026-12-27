#!/usr/bin/env node
/**
 * Build Tanzil offline datasets (Quran text and translations) for the data release.
 *
 * Usage:
 *   node scripts/build-tanzil-data.mjs --quran-dir <dir> --translations-dir <dir> [--out <dir>]
 *   node scripts/build-tanzil-data.mjs --quran <type>=<path> [--quran <type>=<path> ...] \
 *     --translations <path> [--translations <path> ...] [--out <dir>]
 *   node scripts/build-tanzil-data.mjs --quran-dir <dir> --download-translations [--out <dir>]
 *
 * Options:
 *   --quran-dir <dir>            Directory containing quran-<type>.txt raw files. Types:
 *                                uthmani, uthmani-min, simple, simple-min, simple-clean,
 *                                simple-plain. All six are expected unless supplied separately.
 *   --quran <type>=<path>        Explicit raw file for one Quran type (repeatable).
 *   --quran-files <json>         JSON object mapping type (or quran-<type>) to a raw file path.
 *   --translations-dir <dir>     Directory of <tanzilId>.txt translation raw files. All 115
 *                                known translation IDs are expected.
 *   --translations <path>        A single translation raw file (repeatable). Its Tanzil ID is
 *                                read from the header or the file name.
 *   --download-translations      Download missing (or all, if no directory is given) translations
 *                                from https://tanzil.net/trans/<id>. Downloaded files are cached
 *                                in --translations-dir when provided.
 *   --quran-only                 Build only the six Arabic Quran datasets. Required when no
 *                                translation inputs are supplied.
 *   --out <dir>                  Output directory (default: tmp/tanzil-data).
 *   --help, -h                   Show this help.
 *
 * Outputs:
 *   tanzil__<type>.json.gz, tanzil__<tanzilId>.json.gz (gzip level 9), and metadata.json
 *   keyed by the publish manifest dataset key for `scripts/publish-data.mjs --metadata`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { makeStagingDirectory, replaceDirectory } from './tools/atomic-output.mjs';

export const CANONICAL_SURAH_AYAH_COUNTS = Object.freeze([
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111,
  43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227,
  93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53,
  89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22,
  24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56,
  40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20,
  15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6,
  3, 5, 4, 5, 6,
]);

export const TOTAL_QURAN_AYAHS = 6236;
export const QURAN_TYPES = Object.freeze([
  'uthmani',
  'uthmani-min',
  'simple',
  'simple-min',
  'simple-clean',
  'simple-plain',
]);

const QURAN_DEFINITIONS = Object.freeze([
  { type: 'uthmani', id: 'quran-uthmani', label: 'Tanzil Quran Text — Uthmani (Recommended)' },
  { type: 'uthmani-min', id: 'quran-uthmani-min', label: 'Tanzil Quran Text — Uthmani Minimal' },
  { type: 'simple', id: 'quran-simple', label: 'Tanzil Quran Text — Simple' },
  { type: 'simple-min', id: 'quran-simple-min', label: 'Tanzil Quran Text — Simple Minimal' },
  { type: 'simple-clean', id: 'quran-simple-clean', label: 'Tanzil Quran Text — Simple Clean' },
  { type: 'simple-plain', id: 'quran-simple-plain', label: 'Tanzil Quran Text — Simple Plain' },
]);

/** Tanzil translation IDs listed at https://tanzil.net/trans/. */
export const TANZIL_TRANSLATION_IDS = Object.freeze([
  'sq.nahi', 'sq.mehdiu', 'sq.ahmeti', 'ber.mensur', 'ar.jalalayn', 'ar.muyassar',
  'am.sadiq', 'az.mammadaliyev', 'az.musayev', 'bn.hoque', 'bn.bengali', 'bs.korkut',
  'bs.mlivo', 'bg.theophanov', 'zh.jian', 'zh.majian', 'cs.hrbek', 'cs.nykl', 'dv.divehi',
  'nl.keyzer', 'nl.leemhuis', 'nl.siregar', 'en.ahmedali', 'en.ahmedraza', 'en.arberry',
  'en.daryabadi', 'en.hilali', 'en.itani', 'en.maududi', 'en.mubarakpuri', 'en.pickthall',
  'en.qarai', 'en.qaribullah', 'en.sahih', 'en.sarwar', 'en.shakir', 'en.transliteration',
  'en.wahiduddin', 'en.yusufali', 'fr.hamidullah', 'de.aburida', 'de.bubenheim', 'de.khoury',
  'de.zaidan', 'ha.gumi', 'hi.farooq', 'hi.hindi', 'id.indonesian', 'id.muntakhab',
  'id.jalalayn', 'it.piccardo', 'ja.japanese', 'ko.korean', 'ku.asan', 'ms.basmeih',
  'ml.abdulhameed', 'ml.karakunnu', 'no.berg', 'ps.abdulwali', 'fa.ansarian', 'fa.ayati',
  'fa.bahrampour', 'fa.gharaati', 'fa.ghomshei', 'fa.khorramdel', 'fa.khorramshahi',
  'fa.sadeqi', 'fa.safavi', 'fa.fooladvand', 'fa.mojtabavi', 'fa.moezzi', 'fa.makarem',
  'pl.bielawskiego', 'pt.elhayek', 'ro.grigore', 'ru.abuadel', 'ru.muntahab', 'ru.kalam',
  'ru.krachkovsky', 'ru.kuliev', 'ru.kuliev-alsaadi', 'ru.osmanov', 'ru.porokhova',
  'ru.sablukov', 'sd.amroti', 'so.abduh', 'es.bornez', 'es.cortes', 'es.garcia', 'sw.barwani',
  'sv.bernstrom', 'tg.ayati', 'ta.tamil', 'tt.nugman', 'th.thai', 'tr.golpinarli', 'tr.bulac',
  'tr.transliteration', 'tr.diyanet', 'tr.vakfi', 'tr.yuksel', 'tr.yazir', 'tr.ozturk',
  'tr.yildirim', 'tr.ates', 'ur.maududi', 'ur.kanzuliman', 'ur.ahmedali', 'ur.jalandhry',
  'ur.qadri', 'ur.jawadi', 'ur.junagarhi', 'ur.najafi', 'ug.saleh', 'uz.sodik',
]);

const QURAN_BY_ID = new Map(QURAN_DEFINITIONS.map(definition => [definition.id, definition]));
const QURAN_BY_TYPE = new Map(QURAN_DEFINITIONS.map(definition => [definition.type, definition]));

const QURAN_FORMAT = 'tanzil-quran-v1';
const TRANSLATION_FORMAT = 'tanzil-translation-v1';
const QURAN_SOURCE = 'https://tanzil.net/download/';
const QURAN_LICENSE = 'Tanzil Project — Creative Commons Attribution 3.0; https://tanzil.net/docs/Text_License';
const TRANSLATION_LICENSE = 'Tanzil.net translation terms; https://tanzil.net/docs/Translations';

function readMetadataField(metadata, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(metadata)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

function quranTitleInfo(title) {
  if (!title) return {};
  const match = /^Tanzil Quran Text\s*\(([^,)]+)(?:,\s*Version\s+([^)]+))?\)/u.exec(title.trim());
  if (!match) return {};
  return {
    name: `Tanzil Quran Text (${match[1].trim()})`,
    ...(match[2] ? { version: match[2].trim() } : {}),
  };
}

/**
 * Parse a raw Tanzil file (`surah|ayah|text` lines with `#` comment metadata).
 * Splits only on the first two `|` characters and leaves text content untouched
 * apart from removing a trailing carriage return.
 */
export function parseTanzilRaw(raw) {
  if (typeof raw !== 'string') throw new TypeError('Tanzil raw input must be a string.');
  const entries = [];
  const metadata = {};
  let title;

  const lines = raw.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].replace(/\r$/u, '');
    if (line.trim() === '') continue;

    if (line.trimStart().startsWith('#')) {
      const comment = line.trimStart().slice(1).trim();
      if (!title && /^Tanzil Quran Text\b/u.test(comment)) title = comment;
      const field = /^([A-Za-z][A-Za-z ]*?):\s*(.*)$/u.exec(comment);
      if (field) metadata[field[1].trim()] = field[2].trim();
      continue;
    }

    const firstPipe = line.indexOf('|');
    const secondPipe = firstPipe < 0 ? -1 : line.indexOf('|', firstPipe + 1);
    if (firstPipe < 0 || secondPipe < 0) {
      throw new Error(`Malformed Tanzil line ${index + 1}: expected "surah|ayah|text".`);
    }
    const surahPart = line.slice(0, firstPipe);
    const ayahPart = line.slice(firstPipe + 1, secondPipe);
    if (!/^\d+$/u.test(surahPart) || !/^\d+$/u.test(ayahPart)) {
      throw new Error(`Malformed Tanzil line ${index + 1}: surah and ayah must be numbers.`);
    }
    const surah = Number(surahPart);
    const ayah = Number(ayahPart);
    if (surah < 1 || surah > 114) {
      throw new Error(`Invalid surah ${surah} on line ${index + 1}: expected 1..114.`);
    }
    if (ayah < 1) {
      throw new Error(`Invalid ayah ${ayah} on line ${index + 1}: expected a positive number.`);
    }
    entries.push({ surah, ayah, text: line.slice(secondPipe + 1) });
  }

  return { metadata, ...(title ? { title } : {}), entries };
}

function validateEntries(entries, expectedCounts, label) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error(`${label}: no ayah entries found.`);
  }
  const bySurah = new Map();
  for (const entry of entries) {
    const { surah, ayah, text } = entry;
    if (!Number.isInteger(surah) || surah < 1 || surah > 114) {
      throw new Error(`${label}: invalid surah ${surah}.`);
    }
    if (!Number.isInteger(ayah) || ayah < 1) {
      throw new Error(`${label}: invalid ayah ${surah}:${ayah}.`);
    }
    if (typeof text !== 'string') throw new Error(`${label}: ayah ${surah}:${ayah} text is not a string.`);
    let ayahs = bySurah.get(surah);
    if (!ayahs) {
      ayahs = new Map();
      bySurah.set(surah, ayahs);
    }
    if (ayahs.has(ayah)) throw new Error(`${label}: duplicate ayah ${surah}:${ayah}.`);
    ayahs.set(ayah, text);
  }

  const surahs = [];
  let total = 0;
  for (let surah = 1; surah <= 114; surah++) {
    const ayahs = bySurah.get(surah);
    if (!ayahs || ayahs.size === 0) throw new Error(`${label}: missing surah ${surah}.`);
    const count = ayahs.size;
    if (expectedCounts && count !== expectedCounts[surah - 1]) {
      throw new Error(`${label}: surah ${surah} has ${count} ayah(s), expected ${expectedCounts[surah - 1]}.`);
    }
    const texts = [];
    for (let ayah = 1; ayah <= count; ayah++) {
      if (!ayahs.has(ayah)) {
        throw new Error(`${label}: surah ${surah} ayah numbers are not sequential starting at 1 (missing ayah ${ayah}).`);
      }
      texts.push(ayahs.get(ayah));
    }
    surahs.push(texts);
    total += count;
  }
  if (total !== TOTAL_QURAN_AYAHS) {
    throw new Error(`${label}: expected ${TOTAL_QURAN_AYAHS} ayahs, found ${total}.`);
  }
  return { surahs, total };
}

function resolveQuranDefinition(edition) {
  if (typeof edition !== 'string' || edition.length === 0) {
    throw new Error('Quran edition must be a non-empty string.');
  }
  const byId = QURAN_BY_ID.get(edition);
  if (byId) return byId;
  const byType = QURAN_BY_TYPE.get(edition);
  if (byType) return byType;
  throw new Error(`Unknown Quran edition "${edition}". Expected one of: ${QURAN_DEFINITIONS.map(item => item.id).join(', ')}.`);
}

export function quranDatasetFromRaw(raw, edition) {
  const definition = resolveQuranDefinition(edition);
  const parsed = parseTanzilRaw(raw);
  const fromTitle = quranTitleInfo(parsed.title);
  const name = readMetadataField(parsed.metadata, 'Name') || fromTitle.name || `Tanzil Quran Text (${definition.type})`;
  const version = readMetadataField(parsed.metadata, 'Version') || fromTitle.version || '1.1';
  const { surahs } = validateEntries(parsed.entries, CANONICAL_SURAH_AYAH_COUNTS, `Quran text ${definition.id}`);
  return {
    format: QURAN_FORMAT,
    id: definition.id,
    name,
    edition: definition.id,
    version,
    source: QURAN_SOURCE,
    license: QURAN_LICENSE,
    surahs,
  };
}

export function translationDatasetFromRaw(raw, id) {
  if (typeof id !== 'string') throw new TypeError('Translation ID must be a string.');
  const dot = id.indexOf('.');
  if (dot <= 0 || dot === id.length - 1) {
    throw new Error(`Invalid Tanzil translation ID "${id}": expected "<language>.<translator>".`);
  }
  const language = id.slice(0, dot);
  if (!/^[a-z]{2,3}$/u.test(language)) {
    throw new Error(`Invalid language code "${language}" in translation ID "${id}": expected 2-3 lowercase letters.`);
  }
  const parsed = parseTanzilRaw(raw);
  const headerId = readMetadataField(parsed.metadata, 'ID');
  if (headerId && headerId !== id) {
    throw new Error(`Translation raw file declares ID "${headerId}" but was supplied as "${id}".`);
  }
  const required = field => {
    const value = readMetadataField(parsed.metadata, field);
    if (!value) throw new Error(`Translation ${id}: missing "${field}" metadata field.`);
    return value;
  };
  const name = required('Name');
  const translator = required('Translator');
  const languageName = required('Language');
  const updated = readMetadataField(parsed.metadata, 'Last Update') ?? '';
  const { surahs } = validateEntries(parsed.entries, CANONICAL_SURAH_AYAH_COUNTS, `Translation ${id}`);
  return {
    format: TRANSLATION_FORMAT,
    id,
    name,
    translator,
    language,
    languageName,
    updated,
    source: `https://tanzil.net/trans/${id}`,
    license: TRANSLATION_LICENSE,
    surahs,
  };
}

export function buildBundle(databaseId, part) {
  if (typeof databaseId !== 'string' || databaseId.length === 0) {
    throw new Error('Bundle database ID must be a non-empty string.');
  }
  return { version: 1, id: databaseId, parts: { text: part } };
}

export function gzipDataset(databaseId, part) {
  return gzipSync(Buffer.from(JSON.stringify(buildBundle(databaseId, part)), 'utf8'), { level: 9 });
}

export function datasetKeyForId(databaseId) {
  return databaseId.replace(/:/gu, '__');
}

function normalizeSpaces(value) {
  return value.replace(/\s+/gu, ' ').trim();
}

export function translationBaseLabel(dataset) {
  return `${normalizeSpaces(dataset.name)} — ${normalizeSpaces(dataset.languageName)}`;
}

/** Build metadata.json entries keyed by manifest dataset key (`tanzil__...`). */
export function buildMetadataEntries(quranDatasets = [], translationDatasets = []) {
  const entries = {};
  for (const dataset of quranDatasets) {
    const definition = QURAN_BY_ID.get(dataset.id);
    const key = datasetKeyForId(`tanzil:${dataset.id}`);
    entries[key] = {
      providerId: 'tanzil',
      kind: 'quran',
      category: 'quran',
      categories: ['quran'],
      languages: ['ar'],
      label: definition?.label ?? `Tanzil Quran Text — ${dataset.id}`,
      description: `${dataset.name} for offline use. Source: tanzil.net. License: CC BY 3.0.`,
    };
  }

  const baseLabels = translationDatasets.map(dataset => translationBaseLabel(dataset));
  const labelCounts = new Map();
  for (const label of baseLabels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);

  translationDatasets.forEach((dataset, index) => {
    const baseLabel = baseLabels[index];
    const label = (labelCounts.get(baseLabel) ?? 0) > 1 ? `${baseLabel} (${dataset.id})` : baseLabel;
    const key = datasetKeyForId(`tanzil:${dataset.id}`);
    entries[key] = {
      providerId: 'tanzil',
      kind: 'quran',
      category: 'quran-translation',
      categories: ['quran-translation'],
      languages: [dataset.language],
      label,
      description: `Tanzil translation “${dataset.name}” by ${dataset.translator} (${normalizeSpaces(dataset.languageName)}) for offline use. Source: tanzil.net.`,
    };
  });

  return Object.fromEntries(Object.keys(entries).sort().map(key => [key, entries[key]]));
}

const USAGE = `Build Tanzil offline datasets.

Usage:
  node scripts/build-tanzil-data.mjs --quran-dir <dir> --translations-dir <dir> [--out <dir>]
  node scripts/build-tanzil-data.mjs --quran <type>=<path> [--quran <type>=<path> ...] \\
    --translations <path> [--translations <path> ...] [--out <dir>]
  node scripts/build-tanzil-data.mjs --quran-dir <dir> --download-translations [--out <dir>]

Options:
  --quran-dir <dir>            Directory containing quran-<type>.txt raw files. Types:
                               uthmani, uthmani-min, simple, simple-min, simple-clean,
                               simple-plain. All six are expected.
  --quran <type>=<path>        Explicit raw file for one Quran type (repeatable).
  --quran-files <json>         JSON object mapping type (or quran-<type>) to a raw file path.
  --translations-dir <dir>     Directory of <tanzilId>.txt translation raw files (all 115).
  --translations <path>        A single translation raw file (repeatable).
  --download-translations      Fetch missing/all 115 translations from https://tanzil.net/trans/<id>.
  --quran-only                 Build only the six Arabic Quran datasets.
  --out <dir>                  Output directory (default: tmp/tanzil-data).
  --help, -h                   Show this help.
`;

export function parseArgs(argv) {
  const options = {
    quranDir: undefined,
    quran: [],
    quranFiles: undefined,
    translationsDir: undefined,
    translations: [],
    downloadTranslations: false,
    quranOnly: false,
    out: 'tmp/tanzil-data',
    help: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const takeValue = () => {
      const value = argv[++index];
      if (value === undefined || value.startsWith('--')) throw new Error(`Option ${arg} requires a value.`);
      return value;
    };
    switch (arg) {
      case '--quran-dir':
        options.quranDir = takeValue();
        break;
      case '--quran': {
        const value = takeValue();
        const equals = value.indexOf('=');
        if (equals <= 0) throw new Error(`--quran expects <type>=<path>, got: ${value}`);
        options.quran.push({ type: value.slice(0, equals), path: value.slice(equals + 1) });
        break;
      }
      case '--quran-files':
        options.quranFiles = takeValue();
        break;
      case '--translations-dir':
        options.translationsDir = takeValue();
        break;
      case '--translations':
        options.translations.push(takeValue());
        break;
      case '--download-translations':
        options.downloadTranslations = true;
        break;
      case '--quran-only':
        options.quranOnly = true;
        break;
      case '--out':
        options.out = takeValue();
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}\n\n${USAGE}`);
    }
  }
  return options;
}

function resolveQuranSources(options) {
  const sources = new Map();
  if (options.quranDir) {
    const dir = path.resolve(options.quranDir);
    if (!existsSync(dir)) throw new Error(`Quran raw directory does not exist: ${dir}`);
    for (const definition of QURAN_DEFINITIONS) {
      const candidate = path.join(dir, `quran-${definition.type}.txt`);
      if (existsSync(candidate)) sources.set(definition.id, candidate);
    }
  }
  if (options.quranFiles) {
    const jsonPath = path.resolve(options.quranFiles);
    if (!existsSync(jsonPath)) throw new Error(`--quran-files JSON does not exist: ${jsonPath}`);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(jsonPath, 'utf8'));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`--quran-files is not valid JSON: ${jsonPath} (${detail})`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`--quran-files must contain a JSON object mapping types to paths: ${jsonPath}`);
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`--quran-files entry "${key}" must be a non-empty path string.`);
      }
      const definition = resolveQuranDefinition(key);
      sources.set(definition.id, path.resolve(value));
    }
  }
  for (const entry of options.quran) {
    const definition = resolveQuranDefinition(entry.type);
    sources.set(definition.id, path.resolve(entry.path));
  }

  const missing = QURAN_DEFINITIONS.filter(definition => !sources.has(definition.id)).map(item => item.type);
  if (missing.length > 0) {
    throw new Error(`Missing Quran raw file(s) for type(s): ${missing.join(', ')}. Provide --quran-dir, --quran-files, or --quran <type>=<path> for all six types.`);
  }
  const resolved = [];
  for (const definition of QURAN_DEFINITIONS) {
    const filePath = sources.get(definition.id);
    if (!existsSync(filePath)) throw new Error(`Quran raw file does not exist for ${definition.type}: ${filePath}`);
    resolved.push({ definition, filePath });
  }
  return resolved;
}

function translationIdFromRaw(text, filePath) {
  const headerId = /^#\s*ID:\s*(\S+)\s*$/mu.exec(text);
  if (headerId) return headerId[1];
  const base = path.basename(filePath).replace(/\.txt$/iu, '');
  if (!base) throw new Error(`Could not determine translation ID from ${filePath}.`);
  return base;
}

export async function downloadTranslation(id, cacheDir) {
  const url = `https://tanzil.net/trans/${id}`;
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to download translation ${id} from ${url}: ${detail}`);
  }
  if (!response.ok) throw new Error(`Failed to download translation ${id} from ${url}: HTTP ${response.status}`);
  const text = await response.text();
  // Validate the full raw file before caching it so a truncated or malformed
  // response is never reused by later runs.
  try {
    translationDatasetFromRaw(text, id);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Downloaded translation ${id} from ${url} is not a valid Tanzil translation: ${detail}`);
  }
  if (cacheDir) {
    mkdirSync(cacheDir, { recursive: true });
    const target = path.join(cacheDir, `${id}.txt`);
    const temp = path.join(cacheDir, `.${id}.txt.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    writeFileSync(temp, text, 'utf8');
    try {
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }
  return text;
}

async function collectTranslations(options) {
  const raws = new Map();
  for (const inputPath of options.translations) {
    const filePath = path.resolve(inputPath);
    if (!existsSync(filePath)) throw new Error(`Translation raw file does not exist: ${filePath}`);
    const text = readFileSync(filePath, 'utf8');
    const id = translationIdFromRaw(text, filePath);
    if (!/^[a-z]{2,3}\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(id)) {
      throw new Error(`Invalid Tanzil translation ID "${id}" from ${filePath}.`);
    }
    raws.set(id, text);
  }

  if (options.translationsDir) {
    const dir = path.resolve(options.translationsDir);
    if (!existsSync(dir)) {
      if (!options.downloadTranslations) throw new Error(`Translations directory does not exist: ${dir}`);
      mkdirSync(dir, { recursive: true });
    }
    const missing = [];
    for (const id of TANZIL_TRANSLATION_IDS) {
      const filePath = path.join(dir, `${id}.txt`);
      if (existsSync(filePath)) {
        if (!raws.has(id)) raws.set(id, readFileSync(filePath, 'utf8'));
      } else if (options.downloadTranslations) {
        raws.set(id, await downloadTranslation(id, dir));
      } else {
        missing.push(id);
      }
    }
    if (missing.length > 0) {
      throw new Error(`Missing ${missing.length} translation raw file(s) in ${dir}: ${missing.join(', ')}. Use --download-translations to fetch them, or --quran-only to build only Arabic datasets.`);
    }
  } else if (options.downloadTranslations) {
    for (const id of TANZIL_TRANSLATION_IDS) {
      if (!raws.has(id)) raws.set(id, await downloadTranslation(id, undefined));
    }
  }

  if (raws.size === 0) {
    throw new Error('No translation raw files available. Pass --translations-dir <dir> (or --translations <path>), add --download-translations, or use --quran-only to build only Arabic datasets.');
  }
  return raws;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  await buildTanzilData(options);
}

export async function buildTanzilData(options, { log = console.log } = {}) {
  const outDir = path.resolve(options.out);
  if (outDir === path.parse(outDir).root) throw new Error('Refusing to use the filesystem root as the output directory.');
  if (outDir === process.cwd()) throw new Error('Refusing to use the working directory as the output directory.');
  if (options.quranDir && outDir === path.resolve(options.quranDir)) {
    throw new Error('Refusing to use the Quran raw directory as the output directory.');
  }
  if (options.translationsDir && outDir === path.resolve(options.translationsDir)) {
    throw new Error('Refusing to use the translations directory as the output directory.');
  }
  const quranSources = resolveQuranSources(options);
  const translationRawById = options.quranOnly ? new Map() : await collectTranslations(options);

  const stagingDir = makeStagingDirectory(outDir);
  let totalBytes = 0;
  const quranDatasets = [];
  const translationDatasets = [];
  try {
    for (const { definition, filePath } of quranSources) {
      const dataset = quranDatasetFromRaw(readFileSync(filePath, 'utf8'), definition.id);
      quranDatasets.push(dataset);
      const databaseId = `tanzil:${dataset.id}`;
      const bytes = gzipDataset(databaseId, dataset);
      writeFileSync(path.join(stagingDir, `${datasetKeyForId(databaseId)}.json.gz`), bytes);
      totalBytes += bytes.length;
    }

    const translationIds = [
      ...TANZIL_TRANSLATION_IDS.filter(id => translationRawById.has(id)),
      ...[...translationRawById.keys()].filter(id => !TANZIL_TRANSLATION_IDS.includes(id)).sort(),
    ];
    for (const id of translationIds) {
      const dataset = translationDatasetFromRaw(translationRawById.get(id), id);
      translationDatasets.push(dataset);
      const databaseId = `tanzil:${dataset.id}`;
      const bytes = gzipDataset(databaseId, dataset);
      writeFileSync(path.join(stagingDir, `${datasetKeyForId(databaseId)}.json.gz`), bytes);
      totalBytes += bytes.length;
    }

    const metadataEntries = buildMetadataEntries(quranDatasets, translationDatasets);
    writeFileSync(path.join(stagingDir, 'metadata.json'), `${JSON.stringify(metadataEntries, null, 2)}\n`, 'utf8');
    replaceDirectory(stagingDir, outDir);
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }

  const metadataEntries = buildMetadataEntries(quranDatasets, translationDatasets);
  const baseLabels = translationDatasets.map(dataset => translationBaseLabel(dataset));
  const counts = new Map();
  for (const label of baseLabels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const duplicateBaseLabels = [...counts.values()].filter(count => count > 1).length;

  const datasetCount = quranDatasets.length + translationDatasets.length;
  const mib = (totalBytes / (1024 * 1024)).toFixed(2);
  log(`Built ${datasetCount} dataset(s) in ${outDir} (${quranDatasets.length} Quran text, ${translationDatasets.length} translation).`);
  log(`Compressed size: ${totalBytes} bytes (${mib} MiB).`);
  log(`metadata.json: ${Object.keys(metadataEntries).length} entries.`);
  if (duplicateBaseLabels > 0) log(`Resolved ${duplicateBaseLabels} duplicate translation label group(s) by appending the Tanzil ID.`);
  return { outDir, datasetCount, totalBytes };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
