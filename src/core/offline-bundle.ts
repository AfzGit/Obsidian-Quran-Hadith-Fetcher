import { AppError } from './errors';
const SAFE_PART_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const UNSAFE_PART_IDS = new Set<string>([...Object.getOwnPropertyNames(Object.prototype), 'prototype']);
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isUnsafePartValue(value: unknown): boolean {
  if (value === undefined) return true;
  const kind = typeof value;
  if (kind === 'function' || kind === 'symbol' || kind === 'bigint') return true;
  return kind === 'number' && !Number.isFinite(value);
}
export function parseOfflineBundle(raw: unknown, expectedId?: string): Record<string, unknown> {
  if (!isRecord(raw)) throw new AppError('The offline database backup is not a JSON object.', 'parse');
  if (raw.version !== 1) throw new AppError('The offline database backup has an unsupported format.', 'parse');
  if (expectedId !== undefined && raw.id !== expectedId) throw new AppError('The offline database backup does not match the requested database.', 'parse');
  if (!isRecord(raw.parts)) throw new AppError('The offline database backup has no parts.', 'parse');
  const parts = raw.parts; const ids = Object.keys(parts);
  if (!ids.length) throw new AppError('The offline database backup has no parts.', 'parse');
  const result: Record<string, unknown> = {};
  for (const id of ids) {
    if (!SAFE_PART_ID.test(id) || UNSAFE_PART_IDS.has(id)) {
      throw new AppError('The offline database backup has an invalid part name.', 'parse');
    }
    const value = parts[id];
    if (value === undefined) throw new AppError(`The offline database backup part “${id}” is missing.`, 'parse');
    if (isUnsafePartValue(value)) throw new AppError(`The offline database backup part “${id}” is invalid.`, 'parse');
    result[id] = value;
  }
  return result;
}
