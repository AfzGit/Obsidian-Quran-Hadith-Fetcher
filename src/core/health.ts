import type { ProviderHealth } from '../domain/provider';
export function healthErrorCode(result:ProviderHealth):string {
  if (result.status !== undefined) return `HTTP ${result.status}`;
  if (result.errorKind) return result.errorKind; return 'unknown';
} export function healthFailureLine(result:ProviderHealth):string {
  const name = result.providerName ?? result.providerId;
  const identity = name === result.providerId ? name : `${name} (${result.providerId})`;
  const detail = result.message ? ` — ${result.message}` : '';
  return `• ${identity}: ${healthErrorCode(result)}${detail}`;
} export function formatHealthReport(results:readonly ProviderHealth[]):string {
  const failures = results.filter(result => !result.ok);
  if (!failures.length) return `All ${results.length} provider${results.length === 1 ? '' : 's'} are reachable.`;
  return [`${failures.length} of ${results.length} provider${results.length === 1 ? '' : 's'} failed:`, ...failures.map(healthFailureLine)].join('\n');
}
