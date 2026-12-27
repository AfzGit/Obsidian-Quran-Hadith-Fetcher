import { execFileSync } from 'node:child_process';

/** Check whether a GitHub release exists. Throws for failures other than "not found". */
export function releaseExistsWithGh(repo, tag) {
  try {
    execFileSync('gh', ['release', 'view', tag, '--repo', repo], {
      stdio: ['ignore', 'ignore', 'pipe'],
      encoding: 'utf8',
    });
    return true;
  } catch (error) {
    const stderr = typeof error?.stderr === 'string'
      ? error.stderr
      : Buffer.isBuffer(error?.stderr) ? error.stderr.toString('utf8') : '';
    const detail = stderr.trim() || (error instanceof Error ? error.message : String(error));
    if (/not found|404/iu.test(detail)) return false;
    throw new Error(`Could not check whether GitHub release ${tag} exists: ${detail}`);
  }
}

/**
 * Download the current manifest for a release. A missing manifest is only a
 * new manifest history when the release itself is absent (or the caller
 * explicitly allows reinitializing a release whose manifest disappeared).
 */
export async function loadPreviousDataManifest({
  repo,
  tag,
  allowNewManifest = false,
  parseManifest,
  fetchImpl = fetch,
  releaseExists = releaseExistsWithGh,
}) {
  const url = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/manifest.json`;
  const response = await fetchImpl(url);
  if (response.status === 404) {
    const exists = await releaseExists(repo, tag);
    if (!exists) return undefined;
    if (!allowNewManifest) {
      throw new Error(
        `Release ${tag} already exists but its manifest.json is missing. Refusing to replace the manifest from scratch. ` +
        'Re-run with --allow-new-manifest to initialize a new manifest in that release.',
      );
    }
    return undefined;
  }
  if (!response.ok) throw new Error(`Could not download the current manifest (HTTP ${response.status}).`);
  return parseManifest(await response.json());
}
