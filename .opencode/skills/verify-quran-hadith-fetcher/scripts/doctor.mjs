#!/usr/bin/env node
/**
 * Read-only health check for the verification harness. Run this first whenever
 * a probe or deploy looks wrong. Exits non-zero only when the Node-side
 * pipeline cannot run; the Obsidian UI gap is reported as a warning.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot(start) {
  let dir = start;
  for (let depth = 0; depth < 8; depth++) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg.name === 'quran-hadith-fetcher') return dir;
      } catch { /* keep walking */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const repoRoot = process.env.QHF_ROOT ? path.resolve(process.env.QHF_ROOT) : findRepoRoot(here);
const problems = [];
const warnings = [];

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 20) problems.push(`Node ${process.versions.node} found; Node >= 20 is required for fetch and AbortSignal.timeout.`);

if (!repoRoot) {
  problems.push('quran-hadith-fetcher checkout not found. Set QHF_ROOT.');
} else {
  for (const required of ['package.json', 'src/main.ts', 'src/providers/registry.ts', 'node_modules/esbuild/package.json']) {
    if (!fs.existsSync(path.join(repoRoot, required))) problems.push(`Missing ${required}. Run npm install if node_modules is absent.`);
  }

  const mainJs = path.join(repoRoot, 'main.js');
  if (!fs.existsSync(mainJs)) {
    warnings.push('main.js is absent; run `npm run build` before deploying.');
  } else {
    const builtAt = fs.statSync(mainJs).mtime;
    const newestSource = fs.readdirSync(path.join(repoRoot, 'src'), { recursive: true })
      .filter(name => typeof name === 'string' && name.endsWith('.ts'))
      .map(name => fs.statSync(path.join(repoRoot, 'src', name)).mtimeMs)
      .reduce((max, value) => Math.max(max, value), 0);
    if (newestSource > builtAt.getTime()) warnings.push('main.js is older than src/; rebuild before trusting a deploy.');
    else console.log(`main.js: present, built ${builtAt.toISOString()}`);
  }

  try {
    fs.mkdirSync(path.join(repoRoot, '.verify-artifacts', 'evidence'), { recursive: true });
    fs.accessSync(path.join(repoRoot, '.verify-artifacts', 'evidence'), fs.constants.W_OK);
    console.log('evidence dir: writable (.verify-artifacts/evidence)');
  } catch (error) {
    problems.push(`Evidence dir is not writable: ${error.message}`);
  }
}

const host = process.env.QHF_PROBE_HOST ?? 'https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions.min.json';
try {
  const response = await fetch(host, { signal: AbortSignal.timeout(10_000) });
  if (response.ok) console.log(`network: ${new URL(host).host} reachable (${response.status})`);
  else problems.push(`network: ${new URL(host).host} answered ${response.status}.`);
} catch (error) {
  problems.push(`network: cannot reach ${new URL(host).host}: ${error.message}`);
}

if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) warnings.push('No display server. The Obsidian UI cannot be driven here; only the Node fetch pipeline is verifiable.');
if (!process.env.QHF_VAULT) warnings.push('QHF_VAULT is unset. Deploy/UI steps are skipped; set it to a vault path to deploy the built plugin.');

for (const warning of warnings) console.warn(`WARN: ${warning}`);
if (problems.length) {
  for (const problem of problems) console.error(`FAIL: ${problem}`);
  process.exit(1);
}
console.log('OK: harness can run.');
