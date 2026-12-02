import { gunzipSync, inflateSync } from 'fflate';
import { AppError } from './errors';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_MAX_ENTRY_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;

export interface ZipLimits {
  /** Maximum number of entries in the central directory. */
  maxEntries?: number;
  /** Maximum uncompressed size of a single entry. */
  maxEntryBytes?: number;
  /** Maximum combined uncompressed size of every entry. */
  maxTotalBytes?: number;
}

function ensureRange(bytes: Uint8Array, offset: number, length: number): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new AppError('The ZIP archive is truncated or corrupted.', 'parse');
  }
}

function readUint16(bytes: Uint8Array, offset: number): number {
  ensureRange(bytes, offset, 2);
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32(bytes: Uint8Array, offset: number): number {
  ensureRange(bytes, offset, 4);
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;
}

function canUseDecompressionStream(): boolean {
  return typeof DecompressionStream === 'function';
}

function corrupted(error: unknown): AppError {
  return new AppError('The compressed data is corrupted.', 'parse', undefined, { cause: error });
}

async function nativeDecompress(bytes: Uint8Array, format: 'deflate-raw' | 'gzip'): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function fallbackDecompress(bytes: Uint8Array, format: 'deflate-raw' | 'gzip'): Uint8Array {
  return format === 'gzip' ? gunzipSync(bytes) : inflateSync(bytes);
}

/**
 * Decompress with the platform stream when available and the bundled fallback
 * otherwise. The fallback is required on older mobile WebViews where
 * `DecompressionStream` is missing, and it also covers raw DEFLATE used by ZIP.
 */
async function decompress(
  bytes: Uint8Array,
  format: 'deflate-raw' | 'gzip',
  nativeAvailable = canUseDecompressionStream(),
): Promise<Uint8Array> {
  if (nativeAvailable) {
    try {
      return await nativeDecompress(bytes, format);
    } catch (error) {
      throw corrupted(error);
    }
  }
  try {
    return fallbackDecompress(bytes, format);
  } catch (error) {
    throw corrupted(error);
  }
}

export async function gunzip(bytes: Uint8Array, options: { native?: boolean } = {}): Promise<Uint8Array> {
  return decompress(bytes, 'gzip', options.native ?? canUseDecompressionStream());
}

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

/**
 * Minimal ZIP reader for the provider database archives. Supports stored and
 * deflate entries; ZIP64 is rejected instead of being silently truncated.
 */
export async function unzip(bytes: Uint8Array, options: ZipLimits & { native?: boolean } = {}): Promise<ZipEntry[]> {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const maxEntryBytes = Math.max(1, options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES);
  const maxTotalBytes = Math.max(1, options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);

  let eocd = -1;
  const start = Math.max(0, bytes.length - 65_557);
  for (let index = bytes.length - 22; index >= start; index--) {
    if (readUint32(bytes, index) === EOCD_SIGNATURE) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new AppError('The ZIP archive has no central directory.', 'parse');
  const entryCount = readUint16(bytes, eocd + 10);
  if (entryCount > maxEntries) throw new AppError(`The ZIP archive contains more than ${maxEntries} entries.`, 'parse');
  let offset = readUint32(bytes, eocd + 16);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let totalBytes = 0;

  for (let index = 0; index < entryCount; index++) {
    if (readUint32(bytes, offset) !== CENTRAL_SIGNATURE) throw new AppError('The ZIP central directory is corrupted.', 'parse');
    const method = readUint16(bytes, offset + 10);
    const compressedSize = readUint32(bytes, offset + 20);
    const uncompressedSize = readUint32(bytes, offset + 24);
    const nameLength = readUint16(bytes, offset + 28);
    const extraLength = readUint16(bytes, offset + 30);
    const commentLength = readUint16(bytes, offset + 32);
    const localOffset = readUint32(bytes, offset + 42);
    ensureRange(bytes, offset + 46, nameLength);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new AppError('ZIP64 archives are not supported.', 'parse');
    }
    if (name.endsWith('/')) continue;
    if (uncompressedSize > maxEntryBytes) throw new AppError(`The ZIP entry “${name}” exceeds the ${maxEntryBytes}-byte entry limit.`, 'parse');
    if (totalBytes + uncompressedSize > maxTotalBytes) throw new AppError(`The ZIP archive exceeds the ${maxTotalBytes}-byte total limit.`, 'parse');
    if (readUint32(bytes, localOffset) !== LOCAL_SIGNATURE) throw new AppError(`The ZIP entry “${name}” is corrupted.`, 'parse');
    const localNameLength = readUint16(bytes, localOffset + 26);
    const localExtraLength = readUint16(bytes, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    ensureRange(bytes, dataOffset, compressedSize);
    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
    let data: Uint8Array;
    if (method === 0) data = compressed;
    else if (method === 8) data = await decompress(compressed, 'deflate-raw', options.native ?? canUseDecompressionStream());
    else throw new AppError(`The ZIP entry “${name}” uses unsupported compression method ${method}.`, 'parse');
    // Headers can lie; enforce the limits against the actual decompressed size too.
    if (data.byteLength > maxEntryBytes) throw new AppError(`The ZIP entry “${name}” exceeds the ${maxEntryBytes}-byte entry limit.`, 'parse');
    totalBytes += data.byteLength;
    if (totalBytes > maxTotalBytes) throw new AppError(`The ZIP archive exceeds the ${maxTotalBytes}-byte total limit.`, 'parse');
    entries.push({ name, bytes: data });
  }
  return entries;
}
