import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CONTRACT_TEST = 'src/tests/unit/agent-contracts.test.ts';
const asJson = process.argv.includes('--json');
const read = relPath => readFileSync(join(ROOT, relPath), 'utf8');
const exists = relPath => existsSync(join(ROOT, relPath));
const toPosix = value => value.split(sep).join('/');

function walkFiles(relDir, predicate = () => true) {
  const start = relDir.replace(/\/+$/u, '');
  if (!exists(start)) return [];
  const files = [];
  const visit = dir => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile() && predicate(child)) files.push(child);
    }
  };
  visit(start);
  return files.sort();
}

function stripFences(markdown) {
  return markdown.replace(/^[ \t]*```[^\n]*\r?\n[\s\S]*?^[ \t]*```[^\n]*$/gmu, '');
}

const ignoredDirs = new Set(['.git', 'node_modules', 'dist-test', 'release', '.verify-artifacts', 'data', 'Databases', 'release-sunnahcom', 'release-data', 'tmp']);
const fileIndex = [];
function buildFileIndex() {
  const visit = dir => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const child = dir === '.' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (dir === '.' && ignoredDirs.has(entry.name)) continue;
        visit(child);
      } else if (entry.isFile()) {
        fileIndex.push(child);
      }
    }
  };
  visit('.');
}
buildFileIndex();

const localSrcSubdirs = new Set(['core', 'domain', 'parsing', 'providers', 'obsidian', 'settings']);
const knownPrefixes = new Set(['src', 'docs', 'scripts', '.opencode', '.github', '.agents', 'features', ...localSrcSubdirs]);
const ignoredPathRoots = new Set(['dist-test', 'release', '.verify-artifacts', 'node_modules', 'data', 'Databases', 'release-sunnahcom', 'SunnahCom', 'release-data', 'tmp', '.obsidian']);
const ignoredRootFiles = new Set(['main.js', 'main.js.map', 'offline-catalog.json', 'release-notes.md']);

function isPathCandidate(raw) {
  const value = raw.trim();
  if (!value || /\s/u.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) || value.startsWith('/') || value.startsWith('~')) return false;
  if (/[*<>]|\.\.\./u.test(value)) return false;
  if (value.includes('\\') || value.includes('"') || value.includes("'")) return false;
  const trailingSlash = value.endsWith('/');
  const clean = value.replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (!clean) return false;
  const first = clean.split('/')[0] ?? '';
  if (ignoredPathRoots.has(first)) return false;
  if (!clean.includes('/') && ignoredRootFiles.has(clean)) return false;
  const hasSlash = clean.includes('/');
  const hasKnownExtension = /\.(?:ts|tsx|mjs|cjs|js|json|md|yml|yaml|css|toml)$/u.test(clean);
  if (hasSlash && !knownPrefixes.has(first)) return false;
  if (!hasSlash && !hasKnownExtension && !(trailingSlash && knownPrefixes.has(clean))) return false;
  return true;
}

function skillRootFor(relPath) {
  const match = relPath.match(/^(\.(?:opencode|agents)\/skills\/[^/]+)\//u);
  return match?.[1];
}

function resolveLocalReference(raw, fromFile) {
  const clean = raw.trim().replace(/^\.\//u, '').replace(/\/+$/u, '');
  const bases = new Set(['']);
  const fromDir = dirname(fromFile);
  if (fromDir && fromDir !== '.') bases.add(fromDir);
  const skillRoot = skillRootFor(fromFile);
  if (skillRoot) {
    bases.add(skillRoot);
    bases.add(`${skillRoot}/scripts`);
  }
  const first = clean.split('/')[0] ?? '';
  if (localSrcSubdirs.has(first) && !clean.startsWith('src/')) bases.add('src');
  const candidates = new Set();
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

function extractPathReferences(markdown, filePath) {
  const references = new Map();
  const add = (raw, resolved) => {
    if (!references.has(raw)) references.set(raw, { reference: raw, resolved, exists: resolved !== null });
  };
  const withoutFences = stripFences(markdown);
  for (const match of withoutFences.matchAll(/`([^`\n]+)`/gu)) {
    const value = match[1].trim();
    if (isPathCandidate(value)) add(value, resolveLocalReference(value, filePath));
  }
  for (const line of markdown.split(/\r?\n/u)) {
    const match = line.match(/\bnode\s+([^\s"'`]+\.(?:mjs|js|ts))\b/u);
    const value = match?.[1];
    if (value && isPathCandidate(value)) add(value, resolveLocalReference(value, filePath));
  }
  for (const match of withoutFences.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith('#') || /^[a-z][a-z0-9+.-]*:/iu.test(raw) || raw.includes('<') || raw.includes('*')) continue;
    const targetPart = raw.split('#')[0].split('?')[0];
    if (!targetPart) continue;
    const resolvedPath = toPosix(relative(ROOT, resolve(ROOT, dirname(filePath), targetPart)));
    add(targetPart, exists(resolvedPath) ? resolvedPath : null);
  }
  return [...references.values()];
}

function extractCommandReferences(markdown, scripts) {
  const commands = new Map();
  const add = (command, scriptName) => {
    if (!commands.has(command)) commands.set(command, { command, exists: Object.hasOwn(scripts, scriptName) });
  };
  for (const match of markdown.matchAll(/\bnpm\s+run\s+([A-Za-z0-9:_-]+)/gu)) {
    const name = match[1];
    add(`npm run ${name}`, name);
  }
  if (/\bnpm\s+test\b/u.test(markdown)) add('npm test', 'test');
  for (const token of new Set([...stripFences(markdown).matchAll(/`([^`\n]+)`/gu)].map(match => match[1].trim()))) {
    if (Object.hasOwn(scripts, token)) add(`npm run ${token}`, token);
  }
  return [...commands.values()];
}

function contractTestChunks() {
  if (!exists(CONTRACT_TEST)) return [];
  const source = read(CONTRACT_TEST);
  const matches = [...source.matchAll(/test\('((?:[^'\\]|\\.)*)'/gu)];
  return matches.map((match, index) => ({
    name: match[1].replace(/\\(.)/gu, '$1'),
    text: source.slice(match.index ?? 0, matches[index + 1]?.index ?? source.length),
  }));
}

function contractTestsFor(relPath, chunks) {
  const names = [];
  for (const chunk of chunks) {
    const covered = chunk.text.includes(relPath)
      || (relPath.startsWith('.opencode/skills/') && chunk.text.includes('.opencode/skills'));
    if (covered) names.push(chunk.name);
  }
  return [...new Set(names)];
}

function collectFiles() {
  const files = new Set();
  for (const rootFile of ['AGENTS.md', 'README.md']) if (exists(rootFile)) files.add(rootFile);
  for (const dir of ['docs', '.opencode/skills', '.agents/skills/afz']) {
    for (const file of walkFiles(dir, relPath => relPath.endsWith('.md'))) files.add(file);
  }
  return [...files].sort();
}

function groupFor(relPath) {
  if (relPath === 'AGENTS.md') return 'agent';
  if (relPath === 'README.md') return 'readme';
  if (relPath.startsWith('docs/')) return 'docs';
  if (relPath.startsWith('.opencode/skills/')) return 'project-skills';
  if (relPath.startsWith('.agents/skills/afz/')) return 'local-skills';
  return 'other';
}

function audit() {
  const pkg = JSON.parse(read('package.json'));
  const scripts = pkg.scripts ?? {};
  const chunks = contractTestChunks();
  const files = collectFiles().map(relPath => {
    const content = read(relPath);
    const words = content.trim() ? content.trim().split(/\s+/u).length : 0;
    const characters = content.length;
    const estimatedTokens = Math.ceil(characters / 4);
    const paths = extractPathReferences(content, relPath);
    const commands = extractCommandReferences(content, scripts);
    const missingReferences = [
      ...paths.filter(item => !item.exists).map(item => item.reference),
      ...commands.filter(item => !item.exists).map(item => item.command),
    ];
    const contractTests = contractTestsFor(relPath, chunks);
    let coverage = 'prose';
    if (missingReferences.length > 0) coverage = 'broken';
    else if (contractTests.length > 0) coverage = 'executable';
    else if (paths.length > 0 || commands.length > 0) coverage = 'referenced';
    return {
      path: relPath,
      group: groupFor(relPath),
      words,
      characters,
      estimatedTokens,
      pathReferences: paths,
      commandReferences: commands,
      missingReferences,
      contractCovered: contractTests.length > 0,
      contractTests,
      coverage,
    };
  }).sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.path.localeCompare(b.path));

  const totals = files.reduce((acc, file) => ({
    files: acc.files + 1,
    words: acc.words + file.words,
    characters: acc.characters + file.characters,
    estimatedTokens: acc.estimatedTokens + file.estimatedTokens,
  }), { files: 0, words: 0, characters: 0, estimatedTokens: 0 });
  const coverageCounts = { executable: 0, referenced: 0, prose: 0, broken: 0 };
  for (const file of files) coverageCounts[file.coverage]++;
  const groups = {};
  for (const file of files) {
    const group = groups[file.group] ?? { files: 0, estimatedTokens: 0, characters: 0 };
    group.files++;
    group.estimatedTokens += file.estimatedTokens;
    group.characters += file.characters;
    groups[file.group] = group;
  }
  return {
    approximateTokenFormula: 'ceil(characters / 4)',
    contractTest: CONTRACT_TEST,
    totalEstimatedTokens: totals.estimatedTokens,
    totals,
    coverage: coverageCounts,
    groups,
    files,
  };
}

function printTable(report) {
  const headers = ['FILE', 'GROUP', 'CHARS', 'WORDS', '~TOKENS', 'PATHS', 'CMDS', 'COVERAGE'];
  const rows = report.files.map(file => [
    file.path,
    file.group,
    String(file.characters),
    String(file.words),
    String(file.estimatedTokens),
    `${file.pathReferences.filter(item => item.exists).length}/${file.pathReferences.length}`,
    `${file.commandReferences.filter(item => item.exists).length}/${file.commandReferences.length}`,
    file.coverage,
  ]);
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => row[index].length)));
  const render = columns => columns.map((column, index) => column.padEnd(widths[index])).join('  ').trimEnd();
  console.log(render(headers));
  console.log(widths.map(width => '-'.repeat(width)).join('  '));
  for (const row of rows) console.log(render(row));
  console.log('');
  const missing = report.files.filter(file => file.missingReferences.length > 0);
  if (missing.length) {
    for (const file of missing) console.log(`Missing references in ${file.path}: ${file.missingReferences.join(', ')}`);
    console.log('');
  }
  const coverageLine = Object.entries(report.coverage).map(([name, count]) => `${name}=${count}`).join(', ');
  console.log(`Files: ${report.totals.files}  Words: ${report.totals.words}  Characters: ${report.totals.characters}`);
  console.log(`Coverage: ${coverageLine}`);
  console.log(`Total estimated tokens: ${report.totalEstimatedTokens} (approximate, characters / 4)`);
}

const report = audit();
if (asJson) console.log(JSON.stringify(report, null, 2));
else printTable(report);
