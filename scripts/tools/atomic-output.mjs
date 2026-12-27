import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

export function makeStagingDirectory(outDir) {
  const parent = path.dirname(outDir);
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(path.join(parent, `.${path.basename(outDir)}.tmp-`));
}

/** Replace a directory only after its staged replacement is complete. */
export function replaceDirectory(stagingDir, outDir) {
  if (!existsSync(outDir)) {
    renameSync(stagingDir, outDir);
    return;
  }
  if (!statSync(outDir).isDirectory()) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw new Error(`Output path exists and is not a directory: ${outDir}`);
  }
  const backup = `${outDir}.bak-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  renameSync(outDir, backup);
  try {
    renameSync(stagingDir, outDir);
  } catch (error) {
    try { renameSync(backup, outDir); } catch { /* Keep the original error. */ }
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
}

export function isSameOrAncestor(ancestor, child) {
  const relative = path.relative(ancestor, child);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
