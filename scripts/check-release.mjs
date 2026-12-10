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
// Accept both `1.2.3` and the common `v1.2.3` tag style; the normalized value
// must still match the manifest exactly.
const tagName = process.env.GITHUB_REF_NAME?.replace(/^v/u, '');
if (isTag && tagName && tagName !== manifest.version) {
  throw new Error(`Release tag ${process.env.GITHUB_REF_NAME} must match manifest version ${manifest.version}`);
}

const bundleUrl = new URL('../main.js', import.meta.url);
await stat(bundleUrl).catch(() => {
  throw new Error('main.js is missing; build the bundle before checking the release.');
});
const bundle = await readFile(bundleUrl, 'utf8');
const filesystemAccess = /(?:require\(\s*["'](?:node:)?fs(?:\/promises)?["']\s*\)|from\s*["'](?:node:)?fs(?:\/promises)?["']|import\(\s*["'](?:node:)?fs(?:\/promises)?["']\s*\))/u;
if (filesystemAccess.test(bundle)) {
  throw new Error('main.js must not access the Node filesystem; Obsidian community review flags direct filesystem access.');
}

console.log(`Release metadata is consistent for ${manifest.id} ${manifest.version}.`);
