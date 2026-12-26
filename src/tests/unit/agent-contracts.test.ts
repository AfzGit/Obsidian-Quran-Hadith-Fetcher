import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { offlineCacheBudget } from '../../core/offline-cache.js';
import { ALL_HADITH_BOOKS_COLLECTIONS } from '../../providers/all-hadith-books/collections.js';
import { HADITH_UNLOCKED_COLLECTIONS } from '../../providers/hadith-unlocked/collections.js';
import { SUNAN_IO_COLLECTIONS } from '../../providers/sunan-io/collections.js';
import { TANZIL_QURAN_TEXTS } from '../../providers/tanzil/catalog.js';

const ROOT = process.cwd();
const read = (relPath: string): string => readFileSync(join(ROOT, relPath), 'utf8');
const exists = (relPath: string): boolean => existsSync(join(ROOT, relPath));
const toPosix = (value: string): string => value.split(sep).join('/');

function stripFences(markdown: string): string {
  return markdown.replace(/^[ \t]*```[^\n]*\r?\n[\s\S]*?^[ \t]*```[^\n]*$/gmu, '');
}

function walkFiles(relDir: string, predicate: (relPath: string) => boolean = () => true): string[] {
  const start = relDir.replace(/\/+$/u, '');
  if (!exists(start)) return [];
  const files: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile() && predicate(child)) files.push(child);
    }
  };
  visit(start);
  return files.sort();
}

let cachedFileIndex: string[] | undefined;
function repoFileIndex(): string[] {
  if (cachedFileIndex) return cachedFileIndex;
  const ignoredDirs = new Set(['.git', 'node_modules', 'dist-test', 'release', '.verify-artifacts', 'data', 'Databases', 'release-sunnahcom', 'release-data', 'tmp']);
  const files: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const child = dir === '.' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (dir === '.' && ignoredDirs.has(entry.name)) continue;
        visit(child);
      } else if (entry.isFile()) {
        files.push(child);
      }
    }
  };
  visit('.');
  cachedFileIndex = files;
  return files;
}

const LOCAL_SRC_SUBDIRS = new Set(['core', 'domain', 'parsing', 'providers', 'obsidian', 'settings']);
const KNOWN_PREFIXES = new Set(['src', 'docs', 'scripts', '.opencode', '.github', '.agents', 'features', ...LOCAL_SRC_SUBDIRS]);
const IGNORED_PATH_ROOTS = new Set(['dist-test', 'release', '.verify-artifacts', 'node_modules', 'data', 'Databases', 'release-sunnahcom', 'SunnahCom', 'release-data', 'tmp', '.obsidian']);
const IGNORED_ROOT_FILES = new Set(['main.js', 'main.js.map', 'offline-catalog.json']);

function isPathCandidate(raw: string, ignoreLocalAgentDirs: boolean): boolean {
  const value = raw.trim();
  if (!value || /\s/u.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) || value.startsWith('/') || value.startsWith('~')) return false;
  if (/[*<>]|\.\.\./u.test(value)) return false;
  if (value.includes('\\') || value.includes('"') || value.includes("'")) return false;
  const trailingSlash = value.endsWith('/');
  const clean = value.replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (!clean) return false;
  const first = clean.split('/')[0] ?? '';
  if (IGNORED_PATH_ROOTS.has(first)) return false;
  if (ignoreLocalAgentDirs && (first === '.opencode' || first === '.agents')) return false;
  if (!clean.includes('/') && IGNORED_ROOT_FILES.has(clean)) return false;
  const hasSlash = clean.includes('/');
  const hasKnownExtension = /\.(?:ts|tsx|mjs|cjs|js|json|md|yml|yaml|css|toml)$/u.test(clean);
  if (hasSlash && !KNOWN_PREFIXES.has(first)) return false;
  if (!hasSlash && !hasKnownExtension && !(trailingSlash && KNOWN_PREFIXES.has(clean))) return false;
  return true;
}

function extractInlinePathCandidates(markdown: string, ignoreLocalAgentDirs: boolean): string[] {
  const withoutFences = stripFences(markdown);
  const found = new Set<string>();
  for (const match of withoutFences.matchAll(/`([^`\n]+)`/gu)) {
    const value = match[1]!.trim();
    if (isPathCandidate(value, ignoreLocalAgentDirs)) found.add(value);
  }
  return [...found];
}

function extractCommandScriptPaths(markdown: string): string[] {
  const found = new Set<string>();
  for (const line of markdown.split(/\r?\n/u)) {
    const match = line.match(/\bnode\s+([^\s"'`]+\.(?:mjs|js|ts))\b/u);
    const value = match?.[1];
    if (value && isPathCandidate(value, false)) found.add(value);
  }
  return [...found];
}

function resolveLocalReference(raw: string, fromFile: string, fileIndex: readonly string[], skillRoot?: string): string | null {
  const clean = raw.trim().replace(/^\.\//u, '').replace(/\/+$/u, '');
  const bases = new Set<string>(['']);
  const fromDir = dirname(fromFile);
  if (fromDir && fromDir !== '.') bases.add(fromDir);
  if (skillRoot) {
    bases.add(skillRoot);
    bases.add(`${skillRoot}/scripts`);
  }
  const first = clean.split('/')[0] ?? '';
  if (LOCAL_SRC_SUBDIRS.has(first) && !clean.startsWith('src/')) bases.add('src');
  const candidates = new Set<string>();
  for (const base of bases) candidates.add(base ? `${base}/${clean}` : clean);
  if (!clean.includes('/')) {
    for (const candidate of fileIndex) {
      if (candidate === clean || candidate.endsWith(`/${clean}`)) candidates.add(candidate);
    }
  }
  for (const candidate of candidates) {
    const normalized = toPosix(relative('.', candidate));
    if (exists(normalized)) return normalized;
  }
  return null;
}

function skillRootFor(relPath: string): string | undefined {
  const match = relPath.match(/^(\.opencode\/skills\/[^/]+)\//u);
  return match?.[1];
}

test('AGENTS.md commands and referenced local paths exist', () => {
  const agents = read('AGENTS.md');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const scripts = pkg.scripts;
  const commands = [...agents.matchAll(/\bnpm\s+run\s+([A-Za-z0-9:_-]+)/gu)].map(match => match[1]!);
  assert.ok(commands.length >= 5, 'expected AGENTS.md to document npm run commands');
  for (const command of [...new Set(commands)]) {
    assert.ok(Object.hasOwn(scripts, command), `AGENTS.md references missing npm script: ${command}`);
  }
  assert.ok(Object.hasOwn(scripts, 'test'), 'package.json must define the test script');
  for (const match of agents.matchAll(/`([a-z][a-z0-9-]*(?::[a-z0-9-]+)+)`/gu)) {
    const scriptName = match[1]!;
    assert.ok(Object.hasOwn(scripts, scriptName), `AGENTS.md references missing npm script: ${scriptName}`);
  }
  const index = repoFileIndex();
  const references = extractInlinePathCandidates(agents, true);
  assert.ok(references.length >= 5, 'expected AGENTS.md local path references to be checked');
  const failures: string[] = [];
  for (const reference of references) {
    if (!resolveLocalReference(reference, 'AGENTS.md', index)) failures.push(reference);
  }
  assert.deepEqual(failures, [], `AGENTS.md references missing local paths: ${failures.join(', ')}`);
});

test('project-local skills have valid frontmatter, commands, and relative paths', (t) => {
  const skillsDir = '.opencode/skills';
  if (!exists(skillsDir)) {
    t.skip('project-local .opencode/skills directory is not present');
    return;
  }
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const skillDirs = readdirSync(join(ROOT, skillsDir), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => `${skillsDir}/${entry.name}`)
    .filter(dir => exists(`${dir}/SKILL.md`));
  assert.ok(skillDirs.length > 0, 'expected at least one project-local SKILL.md');
  for (const skillDir of skillDirs) {
    const skillFile = `${skillDir}/SKILL.md`;
    const content = read(skillFile);
    const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u);
    assert.ok(frontmatter, `${skillFile} is missing YAML frontmatter`);
    const block = frontmatter[1]!;
    const field = (name: string): string => {
      const match = block.match(new RegExp(`^${name}:\\s*(.+)$`, 'mu'));
      return match?.[1]?.trim().replace(/^['"]|['"]$/gu, '') ?? '';
    };
    const name = field('name');
    const description = field('description');
    assert.ok(name, `${skillFile} frontmatter is missing name`);
    assert.ok(description, `${skillFile} frontmatter is missing description`);
    assert.equal(name, skillDir.split('/').pop(), `${skillFile} name must match its directory`);
  }
  const index = repoFileIndex();
  const markdownFiles = walkFiles(skillsDir, relPath => relPath.endsWith('.md'));
  const failures: string[] = [];
  let checkedReferences = 0;
  for (const file of markdownFiles) {
    const content = read(file);
    for (const match of content.matchAll(/\bnpm\s+run\s+([A-Za-z0-9:_-]+)/gu)) {
      const scriptName = match[1]!;
      assert.ok(Object.hasOwn(pkg.scripts, scriptName), `${file} references missing npm script: ${scriptName}`);
    }
    const skillRoot = skillRootFor(file);
    const references = new Set([...extractInlinePathCandidates(content, false), ...extractCommandScriptPaths(content)]);
    for (const reference of references) {
      checkedReferences++;
      if (!resolveLocalReference(reference, file, index, skillRoot)) failures.push(`${file}: ${reference}`);
    }
  }
  assert.ok(checkedReferences > 0, 'expected skill markdown to reference at least one script or path');
  assert.deepEqual(failures, [], `project-local skill references missing paths:\n${failures.join('\n')}`);
});

test('runtime boundary keeps obsidian imports inside obsidian, main, and core/http', () => {
  const runtimeFiles = walkFiles('src', relPath => relPath.endsWith('.ts') && !relPath.startsWith('src/tests/'));
  assert.ok(runtimeFiles.length > 0);
  const obsidianImport = /(?:from\s+|import\s*\()\s*['"]obsidian['"]|require\(\s*['"]obsidian['"]\s*\)/u;
  const allowed = (file: string): boolean => file === 'src/main.ts' || file.startsWith('src/obsidian/') || file === 'src/core/http.ts';
  const offenders = runtimeFiles.filter(file => !allowed(file) && obsidianImport.test(read(file)));
  assert.deepEqual(offenders, [], `obsidian imports found outside allowed adapters: ${offenders.join(', ')}`);
  assert.equal(obsidianImport.test(read('src/core/http.ts')), true, 'src/core/http.ts should remain the HTTP adapter');
});

test('providers never use requestUrl directly', () => {
  const providerFiles = walkFiles('src/providers', relPath => relPath.endsWith('.ts'));
  assert.ok(providerFiles.length > 0);
  const offenders = providerFiles.filter(file => /\brequestUrl\b/u.test(read(file)));
  assert.deepEqual(offenders, [], `provider files reference requestUrl directly: ${offenders.join(', ')}`);
});

interface ProviderInfo {
  file: string;
  className: string;
  id: string;
  kind: string;
}

function providerInfos(): ProviderInfo[] {
  const files = walkFiles('src/providers', relPath => /^src\/providers\/[^/]+\/provider\.ts$/u.test(relPath));
  assert.ok(files.length > 0, 'expected provider source files');
  const infos: ProviderInfo[] = [];
  for (const file of files) {
    const source = read(file);
    const classes = [...source.matchAll(/export\s+class\s+([A-Za-z0-9_]+)/gu)]
      .map(match => match[1]!)
      .filter(name => name.endsWith('Provider'));
    assert.ok(classes.length > 0, `${file} must export a *Provider class`);
    const metadata = source.match(/readonly\s+metadata\s*:\s*ProviderMetadata\s*=\s*\{([\s\S]*?)\};/u);
    assert.ok(metadata, `${file} is missing its ProviderMetadata literal`);
    const block = metadata[1]!;
    const id = block.match(/\bid\s*:\s*['"]([^'"]+)['"]/u)?.[1];
    const kind = block.match(/\bkind\s*:\s*['"]([^'"]+)['"]/u)?.[1];
    assert.ok(id, `${file} metadata is missing an id`);
    assert.ok(kind, `${file} metadata is missing a kind`);
    assert.ok(['quran', 'hadith', 'tafsir'].includes(kind), `${file} has unexpected provider kind ${kind}`);
    for (const className of classes) infos.push({ file, className, id, kind });
  }
  return infos;
}

test('every provider class is instantiated in main and mapped in provider settings', () => {
  const infos = providerInfos();
  const mainSource = read('src/main.ts');
  for (const info of infos) {
    assert.match(mainSource, new RegExp(`new\\s+${info.className}\\s*\\(`, 'u'), `${info.className} from ${info.file} is not instantiated in src/main.ts`);
  }
  const settingsSource = read('src/obsidian/settings-tab.ts');
  const parseMapKeys = (name: string): string[] => {
    const match = settingsSource.match(new RegExp(`const\\s+${name}\\s*=\\s*\\{([\\s\\S]*?)\\};`, 'u'));
    assert.ok(match, `settings-tab.ts is missing ${name}`);
    return [...match[1]!.matchAll(/(?:['"]([^'"]+)['"]|([A-Za-z0-9_-]+))\s*:/gu)].map(item => item[1] ?? item[2]!).sort();
  };
  const quranMapIds = parseMapKeys('QURAN_PROVIDERS');
  const hadithMapIds = parseMapKeys('HADITH_PROVIDERS');
  const quranIds = infos.filter(info => info.kind === 'quran').map(info => info.id).sort();
  const hadithIds = infos.filter(info => info.kind === 'hadith').map(info => info.id).sort();
  assert.deepEqual(quranMapIds, quranIds, 'QURAN_PROVIDERS must match registered Quran provider ids');
  assert.deepEqual(hadithMapIds, hadithIds, 'HADITH_PROVIDERS must match registered Hadith provider ids');
  assert.ok(infos.some(info => info.kind === 'tafsir'), 'expected Tafsir providers to be included in registration parity');
});

interface SurahMatcherRow {
  number: number;
  name: string;
  aliases: string[];
  regexAliases: string[];
}

interface HadithMatcherRow {
  id: string;
  name: string;
  aliases: string[];
  regexAliases: string[];
}

interface ReferenceMatcherJson {
  version: number;
  surahs: SurahMatcherRow[];
  hadith: HadithMatcherRow[];
}

function matcherConfig(): ReferenceMatcherJson {
  return JSON.parse(read('src/data/reference-matcher.json')) as ReferenceMatcherJson;
}

function markdownTableRows(section: string): string[][] {
  const rows: string[][] = [];
  for (const line of section.split(/\r?\n/u)) {
    if (!line.trim().startsWith('|')) continue;
    const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '');
    const cells: string[] = [];
    let current = '';
    let escaped = false;
    let inCode = false;
    for (const char of trimmed) {
      if (char === '`') {
        inCode = !inCode;
        current += char;
      } else if (char === '|' && !escaped && !inCode) {
        cells.push(current.trim());
        current = '';
      } else {
        current += char;
      }
      escaped = char === '\\' && !escaped;
    }
    cells.push(current.trim());
    if (/^\d+$/u.test(cells[0] ?? '')) rows.push(cells);
  }
  return rows;
}

function markdownSection(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  assert.ok(start >= 0, `could not find heading: ${heading}`);
  const next = markdown.indexOf('\n## ', start + heading.length);
  return next >= 0 ? markdown.slice(start, next) : markdown.slice(start);
}

function parseAliasCell(cell: string): string[] {
  return cell.split(',').map(value => value.trim()).filter(Boolean);
}

function parseRegexCell(cell: string): string[] {
  return [...cell.matchAll(/`([^`]*)`/gu)].map(match => match[1]!.replace(/\\\|/gu, '|'));
}

function parseHadithOrder(): Map<string, number> {
  const catalog = read('src/core/catalog.ts');
  const block = catalog.match(/const\s+HADITH_COLLECTION_ORDER\b[^=]*=\s*\{([\s\S]*?)\};/u);
  assert.ok(block, 'could not parse HADITH_COLLECTION_ORDER from src/core/catalog.ts');
  const order = new Map<string, number>();
  for (const match of block[1]!.matchAll(/(?:'([^']+)'|([A-Za-z0-9_]+))\s*:\s*(\d+)/gu)) {
    order.set(match[1] ?? match[2]!, Number(match[3]));
  }
  assert.ok(order.size > 0, 'HADITH_COLLECTION_ORDER parsed empty');
  return order;
}

test('bundled reference matcher counts match docs/architecture.md and stay clean', () => {
  const matcher = matcherConfig();
  assert.equal(matcher.surahs.length, 114);
  assert.deepEqual(matcher.surahs.map(row => row.number), Array.from({ length: 114 }, (_, index) => index + 1));
  assert.equal(matcher.hadith.length, 49);
  assert.equal(new Set(matcher.hadith.map(row => row.id)).size, matcher.hadith.length);
  for (const row of [...matcher.surahs, ...matcher.hadith]) {
    for (const alias of row.aliases) {
      assert.match(alias, /^[\p{L}\p{N}]+$/u, `alias must be a clean single word: ${JSON.stringify(alias)}`);
    }
    for (const pattern of row.regexAliases) {
      assert.doesNotThrow(() => new RegExp(pattern, 'iu'), `invalid regex alias: ${pattern}`);
    }
  }
  const architecture = read('docs/architecture.md');
  const claim = architecture.match(/bundled default alias table for all (\d+) Surahs and (\d+) Hadith collections/u);
  assert.ok(claim, 'docs/architecture.md matcher count claim was not found');
  assert.equal(Number(claim[1]), matcher.surahs.length);
  assert.equal(Number(claim[2]), matcher.hadith.length);
});

test('docs/reference-detection.md Surah and Hadith tables match bundled matcher JSON', () => {
  const matcher = matcherConfig();
  const doc = read('docs/reference-detection.md');
  const surahRows = markdownTableRows(markdownSection(doc, '## Default Surah aliases and examples'));
  assert.equal(surahRows.length, matcher.surahs.length);
  for (let index = 0; index < surahRows.length; index++) {
    const cells = surahRows[index]!;
    const entry = matcher.surahs[index]!;
    assert.equal(cells.length, 5, `unexpected Surah table columns for row ${index + 1}`);
    assert.equal(Number(cells[0]), entry.number, `Surah index mismatch for row ${index + 1}`);
    assert.equal(cells[1], entry.name, `Surah name mismatch for ${entry.number}`);
    assert.deepEqual(parseAliasCell(cells[2] ?? ''), entry.aliases, `Surah aliases mismatch for ${entry.number}`);
    assert.deepEqual(parseRegexCell(cells[3] ?? ''), entry.regexAliases, `Surah regex aliases mismatch for ${entry.number}`);
  }
  const hadithRows = markdownTableRows(markdownSection(doc, '## Default Hadith aliases and examples'));
  assert.equal(hadithRows.length, matcher.hadith.length);
  const byId = new Map(matcher.hadith.map(entry => [entry.id, entry]));
  const order = parseHadithOrder();
  const seen = new Set<string>();
  for (const cells of hadithRows) {
    assert.equal(cells.length, 6, `unexpected Hadith table columns: ${cells.join(' | ')}`);
    const index = Number(cells[0]);
    const id = cells[1]?.match(/^`([^`]+)`$/u)?.[1];
    assert.ok(id, `Hadith row ${index} ID cell must be in backticks`);
    const entry = byId.get(id);
    assert.ok(entry, `Hadith row ${index} references unknown JSON id ${id}`);
    assert.equal(index, order.get(id), `Hadith index mismatch for ${id}`);
    assert.equal(cells[2], entry.name, `Hadith name mismatch for ${id}`);
    assert.deepEqual(parseAliasCell(cells[3] ?? ''), entry.aliases, `Hadith aliases mismatch for ${id}`);
    assert.deepEqual(parseRegexCell(cells[4] ?? ''), entry.regexAliases, `Hadith regex aliases mismatch for ${id}`);
    seen.add(id);
  }
  assert.equal(seen.size, matcher.hadith.length);
  for (const entry of matcher.hadith) assert.ok(seen.has(entry.id), `Hadith table is missing ${entry.id}`);
});

function countClaim(text: string, pattern: RegExp, label: string): number {
  const match = text.match(pattern);
  assert.ok(match, `missing count claim: ${label}`);
  return Number(match[1]);
}

test('README and docs provider collection counts match provider catalog code', () => {
  const readme = read('README.md');
  const details = read('docs/details.md');
  const architecture = read('docs/architecture.md');
  const sunnahSource = read('src/providers/sunnahcom/provider.ts');
  const booksBlock = sunnahSource.match(/const\s+BOOKS\s*:[^=]*=\s*\[([\s\S]*?)\];/u);
  assert.ok(booksBlock, 'could not parse Sunnah.com BOOKS catalog');
  const sunnahCount = (booksBlock[1]!.match(/\bbook\(/gu) ?? []).length;
  const hadithUnlockedCount = HADITH_UNLOCKED_COLLECTIONS.length;
  const sunanIoCount = SUNAN_IO_COLLECTIONS.length;
  const allHadithBooksCount = ALL_HADITH_BOOKS_COLLECTIONS.length;

  assert.equal(hadithUnlockedCount, 36);
  assert.equal(sunanIoCount, 33);
  assert.equal(allHadithBooksCount, 17);
  assert.equal(sunnahCount, 17);

  assert.equal(countClaim(readme, /Hadith Unlocked[^\n]*?(\d+) books/u, 'README Hadith Unlocked books'), hadithUnlockedCount);
  assert.equal(countClaim(readme, /Sunnah\.com[^\n]*?(\d+) books/u, 'README Sunnah.com books'), sunnahCount);
  assert.equal(countClaim(readme, /Sunan\.io[^\n]*?(\d+) books/u, 'README Sunan.io books'), sunanIoCount);
  assert.equal(countClaim(readme, /All Hadith Books[^\n]*?(\d+) books/u, 'README All Hadith Books books'), allHadithBooksCount);

  assert.equal(countClaim(details, /Sunan\.io(?: \(AI Translated\))? offers (\d+) books/u, 'details Sunan.io books'), sunanIoCount);
  assert.equal(countClaim(details, /All Hadith Books reads (\d+) books/u, 'details All Hadith Books books'), allHadithBooksCount);
  assert.equal(countClaim(details, /Sunnah\.com \(1st Dec 2026 snapshot\):\*\* (\d+) books/u, 'details Sunnah.com books'), sunnahCount);
  assert.equal(countClaim(details, /All Hadith Books:\*\* all (\d+) collections/u, 'details All Hadith Books collections'), allHadithBooksCount);
  assert.equal(countClaim(architecture, /Sunan\.io[^\n]*?exposes (\d+) collections/u, 'architecture Sunan.io collections'), sunanIoCount);
  assert.equal(countClaim(architecture, /All Hadith Books reads (\d+) collections/u, 'architecture All Hadith Books collections'), allHadithBooksCount);
  assert.equal(TANZIL_QURAN_TEXTS.length, 6);
  assert.match(architecture, /six Arabic Quran text types/u);
});

test('CI workflow, release workflow, and release:prepare follow the documented order', () => {
  const ci = read('.github/workflows/ci.yml');
  const ciSteps = [...ci.matchAll(/^\s*-\s*run:\s*(.+?)\s*$/gmu)].map(match => match[1]!);
  assert.deepEqual(ciSteps, ['npm ci', 'npm run lint', 'npm run check', 'npm test', 'npm run build', 'npm run release:check']);

  const release = read('.github/workflows/release.yml');
  assert.match(release, /npm run release:prepare/u);
  assert.match(release, /node-version:\s*22\b/u);
  for (const asset of ['release/main.js', 'release/manifest.json', 'release/styles.css']) {
    assert.ok(release.includes(asset), `release workflow is missing ${asset}`);
  }

  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const prepare = pkg.scripts['release:prepare'];
  assert.ok(prepare, 'package.json must define release:prepare');
  const sequence = prepare.split(/\s*&&\s*/u).map(step => {
    if (step === 'npm test') return 'test';
    const match = step.match(/^npm run ([\w:-]+)$/u);
    return match?.[1] ?? step;
  });
  assert.deepEqual(sequence, ['lint', 'check', 'test', 'build', 'release:check', 'release:package']);

  const publishing = read('docs/PUBLISHING.md');
  const ciSection = publishing.match(/### CI[^\n]*\n([\s\S]*?)(?=\n### |\n## |$)/u);
  assert.ok(ciSection, 'docs/PUBLISHING.md CI section was not found');
  const documentedCommands = [...ciSection[1]!.matchAll(/`npm (?:run )?([a-z:]+)`/gu)]
    .map(match => match[1]!)
    .filter(name => ['lint', 'check', 'test', 'build', 'release:check', 'release:package', 'release:prepare'].includes(name));
  assert.deepEqual(documentedCommands.slice(0, 5), ['lint', 'check', 'test', 'build', 'release:check']);

  const agents = read('AGENTS.md');
  const orderLine = agents.match(/CI order:([^\n]+)/u);
  assert.ok(orderLine, 'AGENTS.md CI order line was not found');
  const order = [...orderLine[1]!.matchAll(/`([a-z:]+)`/gu)].map(match => match[1]!);
  assert.deepEqual(order, ['lint', 'check', 'test', 'build', 'release:check']);
});

test('offline architecture doc budgets and schema version match code', () => {
  const doc = read('docs/offline-database-architecture.md');
  const architecture = read('docs/architecture.md');
  const schemaClaim = doc.match(/`DEFAULT_SETTINGS\.schemaVersion` is `(\d+)`/u);
  assert.ok(schemaClaim, 'offline architecture schemaVersion claim was not found');
  const model = read('src/settings/model.ts');
  const defaultSchema = model.match(/export const DEFAULT_SETTINGS[\s\S]*?schemaVersion\s*:\s*(\d+)/u);
  assert.ok(defaultSchema, 'could not parse DEFAULT_SETTINGS.schemaVersion');
  assert.equal(Number(schemaClaim[1]), Number(defaultSchema[1]));

  const docBudget = doc.match(/desktop keeps (\d+) MB \/ (\d+) parts and mobile (\d+) MB \/ (\d+) parts/u);
  assert.ok(docBudget, 'offline architecture cache budget claim was not found');
  const architectureBudget = architecture.match(/(\d+) MB \/ (\d+) parts on desktop and (\d+) MB \/ (\d+) parts on mobile/u);
  assert.ok(architectureBudget, 'architecture cache budget claim was not found');
  const desktop = offlineCacheBudget(false);
  const mobile = offlineCacheBudget(true);
  const mb = (bytes: number): number => bytes / (1024 * 1024);
  assert.deepEqual([Number(docBudget[1]), Number(docBudget[2]), Number(docBudget[3]), Number(docBudget[4])], [mb(desktop.maxBytes), desktop.maxParts, mb(mobile.maxBytes), mobile.maxParts]);
  assert.deepEqual([Number(architectureBudget[1]), Number(architectureBudget[2]), Number(architectureBudget[3]), Number(architectureBudget[4])], [mb(desktop.maxBytes), desktop.maxParts, mb(mobile.maxBytes), mobile.maxParts]);
});

test('relative Markdown links in agent-facing docs resolve', () => {
  const files = ['AGENTS.md', 'README.md', ...walkFiles('docs', relPath => relPath.endsWith('.md'))];
  if (exists('.opencode/skills')) files.push(...walkFiles('.opencode/skills', relPath => relPath.endsWith('.md')));
  if (exists('.agents/skills/afz')) files.push(...walkFiles('.agents/skills/afz', relPath => relPath.endsWith('.md')));
  const failures: string[] = [];
  let checked = 0;
  for (const file of [...new Set(files)]) {
    const content = stripFences(read(file));
    for (const match of content.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
      const raw = match[1]!.trim();
      if (!raw || raw.startsWith('#') || /^[a-z][a-z0-9+.-]*:/iu.test(raw) || raw.includes('<') || raw.includes('*')) continue;
      const targetPart = raw.split('#')[0]!.split('?')[0]!;
      if (!targetPart) continue;
      checked++;
      const target = toPosix(relative(ROOT, resolve(ROOT, dirname(file), targetPart)));
      if (!exists(target)) failures.push(`${file}: ${raw} -> ${target}`);
    }
  }
  assert.ok(checked > 0, 'expected relative Markdown links to be checked');
  assert.deepEqual(failures, [], `broken relative Markdown links:\n${failures.join('\n')}`);
});
