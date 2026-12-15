export interface PreviewLink { label: string; url: string; }
interface Candidate extends PreviewLink { start: number; end: number; }
export function collectPreviewLinks(markdown: string): PreviewLink[] {
  const seen = new Set<string>(); const links: PreviewLink[] = [];
  for (const candidate of collectPreviewLinkCandidates(markdown)) {
    if (seen.has(candidate.url)) continue; seen.add(candidate.url);
    links.push({ label: candidate.label, url: candidate.url });
  } return links;
}
export function findPreviewLinkAt(markdown: string, offset: number): PreviewLink | undefined {
  const candidate = collectPreviewLinkCandidates(markdown).find(item => offset >= item.start && offset <= item.end);
  return candidate ? { label: candidate.label, url: candidate.url } : undefined;
}
export function previewLinksCopyText(links: readonly PreviewLink[]): string { return links.map(link => link.url).join('\n'); }
export function previewLinkMenuLabel(link: PreviewLink): string {
  const label = !link.label || link.label === link.url ? link.url : `${link.label} (${link.url})`;
  return `Copy link: ${truncate(label, 80)}`;
} function collectPreviewLinkCandidates(markdown: string): Candidate[] {
  const candidates: Candidate[] = [];
  const add = (label: string, rawUrl: string, start: number, end: number): void => {
    const url = rawUrl.trim().replace(/^<|>$/gu, ''); if (!url) return;
    candidates.push({ label: label.trim() || url, url, start, end });
  };
  const markdownLink = /(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^\s)\n]+))(?:\s+["'][^"'\n]*["'])?\s*\)/gu;
  for (const match of markdown.matchAll(markdownLink)) {
    if (match[1] === '!') continue; const start = match.index ?? 0;
    add(match[2] ?? '', match[3] ?? match[4] ?? '', start, start + (match[0]?.length ?? 0));
  } const autolink = /<((?:https?|obsidian):\/\/[^>\s]+)>/giu;
  for (const match of markdown.matchAll(autolink)) {
    const start = (match.index ?? 0) + 1;
    add('', match[1] ?? '', start, start + (match[1]?.length ?? 0));
  } const bareUrl = /(?:^|[\s(])(https?:\/\/[^\s<>"')\]]+)/giu;
  for (const match of markdown.matchAll(bareUrl)) {
    const url = trimTrailingPunctuation(match[1] ?? '');
    const start = (match.index ?? 0) + ((match[0]?.length ?? 0) - (match[1]?.length ?? 0));
    add('', url, start, start + url.length);
  } return candidates.sort((a, b) => a.start - b.start);
}
function truncate(value: string, max: number): string { return value.length <= max ? value : `${value.slice(0, max - 1)}…`; }
function trimTrailingPunctuation(url: string): string { return url.replace(/[.,;:!?]+$/u, ''); }
