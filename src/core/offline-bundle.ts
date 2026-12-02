import { AppError } from './errors';

/** Envelope written to every GitHub database-backup asset. */
export interface OfflineDatabaseBundle {
  version: 1;
  id: string;
  parts: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate a bundled database asset and return its parts. Bundles let one GitHub
 * release file carry every part of a multi-file database while the offline store
 * keeps its existing one-file-per-part layout after installation.
 */
export function parseOfflineBundle(raw: unknown, expectedId?: string): Record<string, unknown> {
  if (!isRecord(raw)) throw new AppError('The offline database backup is not a JSON object.', 'parse');
  if (raw.version !== 1) throw new AppError('The offline database backup has an unsupported format.', 'parse');
  if (expectedId !== undefined && raw.id !== expectedId) {
    throw new AppError('The offline database backup does not match the requested database.', 'parse');
  }
  if (!isRecord(raw.parts)) throw new AppError('The offline database backup has no parts.', 'parse');
  const parts = raw.parts;
  const ids = Object.keys(parts);
  if (!ids.length) throw new AppError('The offline database backup has no parts.', 'parse');
  for (const id of ids) {
    if (!id.trim()) throw new AppError('The offline database backup has an invalid part name.', 'parse');
    if (parts[id] === undefined) throw new AppError(`The offline database backup part “${id}” is missing.`, 'parse');
  }
  return parts;
}
