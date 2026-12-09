#!/usr/bin/env node
/**
 * Bundles scripts/probe.ts with esbuild, aliasing `obsidian` to the local shim
 * and `@src/*` to the checkout's real source tree, then runs it on Node.
 *
 * The bundle lives in .verify-artifacts/build/ (scratch, safe to delete).
 * Evidence written by the probe lives in .verify-artifacts/evidence/ and must
 * survive cleanup.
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
  throw new Error(`Could not find the quran-hadith-fetcher checkout above ${start}. Set QHF_ROOT to the repo root.`);
}

const repoRoot = process.env.QHF_ROOT ? path.resolve(process.env.QHF_ROOT) : findRepoRoot(here);
const buildDir = path.join(repoRoot, '.verify-artifacts', 'build');
fs.mkdirSync(buildDir, { recursive: true });
const outfile = path.join(buildDir, 'probe.mjs');

await build({
  entryPoints: [path.join(here, 'probe.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  sourcemap: false,
  logLevel: 'warning',
  alias: {
    obsidian: path.join(here, 'obsidian-shim.ts'),
    '@src': path.join(repoRoot, 'src'),
  },
});

const child = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    QHF_REPO_ROOT: repoRoot,
    QHF_EVIDENCE_DIR: process.env.QHF_EVIDENCE_DIR ?? path.join(repoRoot, '.verify-artifacts', 'evidence'),
  },
});
process.exit(child.status ?? 1);
