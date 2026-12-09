#!/usr/bin/env node
/**
 * Bundles scripts/check.ts with esbuild (aliasing `@src/*` to the checkout's
 * source tree) and runs it. No Obsidian APIs are touched, so no shim is needed.
 */
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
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
if (!repoRoot) {
  console.error(`FAIL: could not find the quran-hadith-fetcher checkout above ${here}. Set QHF_ROOT.`);
  process.exit(1);
}

const buildDir = path.join(repoRoot, '.verify-artifacts', 'build');
fs.mkdirSync(buildDir, { recursive: true });
const outfile = path.join(buildDir, 'reference-integrity.mjs');

await build({
  entryPoints: [path.join(here, 'check.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  sourcemap: false,
  logLevel: 'warning',
  alias: { '@src': path.join(repoRoot, 'src') },
});

const child = spawnSync(process.execPath, [outfile], { stdio: 'inherit', env: process.env });
process.exit(child.status ?? 1);
