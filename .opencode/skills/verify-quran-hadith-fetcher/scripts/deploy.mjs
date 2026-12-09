#!/usr/bin/env node
/**
 * Copies the built plugin into a vault's community-plugin folder:
 *   <vault>/.obsidian/plugins/quran-hadith-fetcher/
 *
 * Usage:
 *   QHF_VAULT=/path/to/vault node scripts/deploy.mjs
 *   node scripts/deploy.mjs --vault /path/to/vault
 *
 * It refuses to create `.obsidian/` for you: deploy into a vault Obsidian has
 * already opened once, so the copy targets a real profile.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const vaultFlag = process.argv.indexOf('--vault');
const vault = path.resolve(vaultFlag >= 0 ? process.argv[vaultFlag + 1] ?? '' : process.env.QHF_VAULT ?? '');
if (!vault) {
  console.error('FAIL: pass --vault <path> or set QHF_VAULT.');
  process.exit(1);
}
if (!fs.existsSync(path.join(vault, '.obsidian'))) {
  console.error(`FAIL: ${vault} has no .obsidian/ folder. Open the vault in Obsidian once, then retry.`);
  process.exit(1);
}

const repoRoot = process.env.QHF_ROOT
  ? path.resolve(process.env.QHF_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const artifacts = ['main.js', 'manifest.json', 'styles.css'];
for (const file of artifacts) {
  if (!fs.existsSync(path.join(repoRoot, file))) {
    console.error(`FAIL: ${file} is missing. Run \`npm run build\` first.`);
    process.exit(1);
  }
}

const target = path.join(vault, '.obsidian', 'plugins', 'quran-hadith-fetcher');
fs.mkdirSync(target, { recursive: true });
for (const file of artifacts) {
  fs.copyFileSync(path.join(repoRoot, file), path.join(target, file));
  console.log(`copied ${file} -> ${path.join(target, file)}`);
}

const manifest = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
console.log(`deployed ${manifest.name ?? manifest.id} ${manifest.version} to ${target}`);
console.log('Next: in Obsidian run "Reload app without saving" (Ctrl/Cmd+R), then enable the plugin under Settings -> Community plugins.');
