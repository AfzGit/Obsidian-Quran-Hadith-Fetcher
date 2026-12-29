import { AppError } from './errors';
function canUseDecompressionStream(): boolean { return typeof DecompressionStream === 'function'; }
function corrupted(error: unknown): AppError { return new AppError('The compressed data is corrupted.', 'parse', undefined, { cause: error }); }
async function nativeDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function decompressWithFflate(bytes: Uint8Array): Promise<Uint8Array> {
  // The fallback decoder builds lookup tables at module load, so keep it out of
  // the plugin startup path and load it only if native decompression is unavailable.
  const { gunzipSync } = await import('./fflate-gunzip.js');
  return gunzipSync(bytes);
}
export async function gunzip(bytes: Uint8Array, options: { native?: boolean } = {}): Promise<Uint8Array> {
  if (options.native ?? canUseDecompressionStream()) {
    try { return await nativeDecompress(bytes); }
    catch {
      // Some WebViews expose DecompressionStream but reject gzip streams.
      // Fall back to the synchronous decoder before reporting corruption.
      try { return await decompressWithFflate(bytes); } catch (error) { throw corrupted(error); }
    }
  }
  try { return await decompressWithFflate(bytes); } catch (error) { throw corrupted(error); }
}
