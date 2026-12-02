import { gunzipSync, inflateSync } from 'fflate';
import { AppError } from './errors';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

function readUint16(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32(bytes: Uint8Array, offset: number): number {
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
export async function unzip(bytes: Uint8Array, options: { native?: boolean } = {}): Promise<ZipEntry[]> {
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
  let offset = readUint32(bytes, eocd + 16);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();

  for (let index = 0; index < entryCount; index++) {
    if (readUint32(bytes, offset) !== CENTRAL_SIGNATURE) throw new AppError('The ZIP central directory is corrupted.', 'parse');
    const method = readUint16(bytes, offset + 10);
    const compressedSize = readUint32(bytes, offset + 20);
    const uncompressedSize = readUint32(bytes, offset + 24);
    const nameLength = readUint16(bytes, offset + 28);
    const extraLength = readUint16(bytes, offset + 30);
    const commentLength = readUint16(bytes, offset + 32);
    const localOffset = readUint32(bytes, offset + 42);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new AppError('ZIP64 archives are not supported.', 'parse');
    }
    if (name.endsWith('/')) continue;
    if (readUint32(bytes, localOffset) !== LOCAL_SIGNATURE) throw new AppError(`The ZIP entry “${name}” is corrupted.`, 'parse');
    const localNameLength = readUint16(bytes, localOffset + 26);
    const localExtraLength = readUint16(bytes, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
    let data: Uint8Array;
    if (method === 0) data = compressed;
    else if (method === 8) data = await decompress(compressed, 'deflate-raw', options.native ?? canUseDecompressionStream());
    else throw new AppError(`The ZIP entry “${name}” uses unsupported compression method ${method}.`, 'parse');
    entries.push({ name, bytes: data });
  }
  return entries;
}
