import type { InstalledOfflineDatabase } from '../domain/offline';
import type { AppError } from './errors';
export type OfflineFetchErrorKind = AppError['kind'];
export function shouldOfferOfflineBookDownload(kind: OfflineFetchErrorKind, status: number | undefined, promptEnabled: boolean): boolean {
  if (!promptEnabled) return false;
  if (kind === 'network' || kind === 'timeout') return true;
  if (kind !== 'http') return false; if (status === undefined) return true;
  return status === 403 || status === 408 || status === 425 || status === 429 || status >= 500;
} export function downloadDomain(url: string | undefined): string {
  if (!url) return 'provider';
  try { return new URL(url).hostname || 'provider'; }
  catch { return 'provider'; }
} export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB']; let value = bytes; let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Number(value.toFixed(1));
  return `${rounded} ${units[unit]}`;
}
export function downloadProgressTitle(label: string, domain: string): string { return `Download ${label} from ${domain}`; }
export function installSuccessMessage(installed: InstalledOfflineDatabase, domain: string, downloadBytes?: number): string {
  const parts = installed.parts.length;
  const partLabel = `${parts} part${parts === 1 ? '' : 's'}`;
  const downloaded = downloadBytes !== undefined && Number.isFinite(downloadBytes) && downloadBytes > 0 ? downloadBytes : undefined;
  if (downloaded !== undefined && downloaded !== installed.sizeBytes) {
    return `Downloaded and installed ${installed.label} from ${domain}. ${formatByteSize(downloaded)} download, ${formatByteSize(installed.sizeBytes)} installed across ${partLabel}.`;
  }
  return `Downloaded and installed ${installed.label} from ${domain}. ${formatByteSize(installed.sizeBytes)} across ${partLabel}.`;
}
export function removeSuccessMessage(label: string, sizeBytes: number): string {
  return sizeBytes > 0 ? `Removed ${label}. Freed ${formatByteSize(sizeBytes)}.` : `Removed ${label}.`;
}
