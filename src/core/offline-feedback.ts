import type { InstalledOfflineDatabase } from '../domain/offline';

/** Hostname shown in download notices; falls back to a generic label. */
export function downloadDomain(url: string | undefined): string {
  if (!url) return 'provider';
  try {
    return new URL(url).hostname || 'provider';
  } catch {
    return 'provider';
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Number(value.toFixed(1));
  return `${rounded} ${units[unit]}`;
}

export function downloadProgressTitle(label: string, domain: string): string {
  return `Download ${label} from ${domain}`;
}

export function installSuccessMessage(installed: InstalledOfflineDatabase, domain: string): string {
  const parts = installed.parts.length;
  return `Downloaded and installed ${installed.label} from ${domain}. ${formatByteSize(installed.sizeBytes)} across ${parts} part${parts === 1 ? '' : 's'}.`;
}

export function removeSuccessMessage(label: string, sizeBytes: number): string {
  return sizeBytes > 0
    ? `Removed ${label}. Freed ${formatByteSize(sizeBytes)}.`
    : `Removed ${label}.`;
}
