export class AppError extends Error { public responseBody?: string;
  constructor(public readonly userMessage: string, public readonly kind: 'network'|'http'|'timeout'|'parse'|'validation'|'cancelled'|'unknown', public readonly status?: number, options?: ErrorOptions) {
    super(userMessage, options); this.name = 'AppError';
  }
} export function errorToNotice(error: unknown): string {
  return error instanceof AppError ? `ERROR: ${error.userMessage}` : `ERROR: ${error instanceof Error ? error.message : 'Unknown error.'}`;
} export function isInternetUnavailable(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return error instanceof AppError && error.kind === 'network';
}
