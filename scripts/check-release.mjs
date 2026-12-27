import { readFile, stat } from 'node:fs/promises';

const readJson = async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
const [manifest, packageJson, lockfile, versions] = await Promise.all([
  readJson('manifest.json'),
  readJson('package.json'),
  readJson('package-lock.json'),
  readJson('versions.json'),
]);

if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
  throw new Error(`manifest.version must be a stable x.y.z version: ${manifest.version}`);
}
if (packageJson.version !== manifest.version || lockfile.version !== manifest.version || lockfile.packages?.['']?.version !== manifest.version) {
  throw new Error('manifest.json, package.json, and package-lock.json versions must match');
}
if (versions[manifest.version] !== manifest.minAppVersion) {
  throw new Error(`versions.json must map ${manifest.version} to minAppVersion ${manifest.minAppVersion}`);
}
const isTag = process.env.GITHUB_REF_TYPE === 'tag' || process.env.GITHUB_REF?.startsWith('refs/tags/');
// Release tags must be the exact bare x.y.z version; a leading "v" is rejected.
const tagName = process.env.GITHUB_REF_NAME;
if (isTag && tagName && tagName !== manifest.version) {
  throw new Error(`Release tag ${tagName} must match manifest version ${manifest.version} exactly (use x.y.z without a leading "v").`);
}

const bundleUrl = new URL('../main.js', import.meta.url);
await stat(bundleUrl).catch(() => {
  throw new Error('main.js is missing; build the bundle before checking the release.');
});
const bundle = await readFile(bundleUrl, 'utf8');
const fsSpecifier = String.raw`["'\x60](?:node:)?fs(?:\/promises)?["'\x60]`;
const filesystemAccess = new RegExp(
  '(?:' +
  [
    String.raw`require\s*\(\s*${fsSpecifier}\s*\)`,
    String.raw`import\s*\(\s*${fsSpecifier}\s*\)`,
    String.raw`from\s*${fsSpecifier}`,
    String.raw`import\s*${fsSpecifier}`,
    String.raw`\b(?:process\.)?getBuiltinModule\s*\(\s*${fsSpecifier}\s*\)`,
  ].join('|') +
  ')',
  'u',
);
if (filesystemAccess.test(bundle)) {
  throw new Error('main.js must not access the Node filesystem; Obsidian community review flags direct filesystem access.');
}

console.log(`Release metadata is consistent for ${manifest.id} ${manifest.version}.`);
