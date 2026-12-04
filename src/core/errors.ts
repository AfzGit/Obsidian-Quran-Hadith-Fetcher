export class AppError extends Error {
  /** Bounded response body for HTTP failures that need provider-specific handling. */
  public responseBody?: string;

  constructor(public readonly userMessage: string, public readonly kind: 'network'|'http'|'timeout'|'parse'|'validation'|'cancelled'|'unknown', public readonly status?: number, options?: ErrorOptions) {
    super(userMessage, options);
    this.name = 'AppError';
  }
}
export function errorToNotice(error: unknown): string { return error instanceof AppError ? `ERROR: ${error.userMessage}` : `ERROR: ${error instanceof Error ? error.message : 'Unknown error.'}`; }

/** True when the failure means the device cannot reach the internet at all. */
export function isInternetUnavailable(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return error instanceof AppError && error.kind === 'network';
}
