/**
 * Decode the HTML entities providers emit. Numeric entities outside Unicode are
 * left literal instead of throwing, and `&amp;` is decoded last so escaped
 * markup such as `&amp;lt;b&amp;gt;` stays escaped text rather than becoming a
 * live tag.
 */
function decodeCodePoint(match: string, value: number): string {
  const valid = Number.isInteger(value) && value >= 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff);
  return valid ? String.fromCodePoint(value) : match;
}

export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => decodeCodePoint(match, Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (match, decimal: string) => decodeCodePoint(match, Number(decimal)))
    .replace(/&nbsp;/giu, ' ')
    .replace(/&quot;|&#x22;/giu, '"')
    .replace(/&#39;|&#x27;|&apos;/giu, "'")
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&amp;/giu, '&');
}
