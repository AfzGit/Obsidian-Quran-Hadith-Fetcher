import { gunzipSync } from 'fflate';
import { AppError } from './errors';

function canUseDecompressionStream(): boolean {
  return typeof DecompressionStream === 'function';
}

function corrupted(error: unknown): AppError {
  return new AppError('The compressed data is corrupted.', 'parse', undefined, { cause: error });
}

async function nativeDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Decompress gzip with the platform stream when available and the bundled
 * fallback otherwise. The fallback is required on older mobile WebViews where
 * `DecompressionStream` is missing.
 */
export async function gunzip(bytes: Uint8Array, options: { native?: boolean } = {}): Promise<Uint8Array> {
  if (options.native ?? canUseDecompressionStream()) {
    try {
      return await nativeDecompress(bytes);
    } catch (error) {
      throw corrupted(error);
    }
  }
  try {
    return gunzipSync(bytes);
  } catch (error) {
    throw corrupted(error);
  }
}
