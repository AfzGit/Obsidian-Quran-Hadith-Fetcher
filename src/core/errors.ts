export const PROVIDER_RECOVERY_HINT = 'Next steps: wait a moment and try again, choose an offline database in Settings → General → Offline databases, or switch provider in Settings → Providers.';
/** Add actionable next steps to a provider failure message without repeating them. */
export function providerRecoveryMessage(message: string): string {
  const trimmed=message.trimEnd();
  return trimmed.includes(PROVIDER_RECOVERY_HINT) ? trimmed : `${trimmed} ${PROVIDER_RECOVERY_HINT}`;
}
/** Return an equivalent error with next-step guidance, preserving kind, status, and response body. */
export function withProviderRecoveryHint(error: AppError): AppError {
  if(error.kind==='cancelled' || error.kind==='validation' || error.userMessage.includes(PROVIDER_RECOVERY_HINT)) return error;
  const next=new AppError(providerRecoveryMessage(error.userMessage),error.kind,error.status,{cause:error});
  if(error.responseBody!==undefined) next.responseBody=error.responseBody;
  return next;
}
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
