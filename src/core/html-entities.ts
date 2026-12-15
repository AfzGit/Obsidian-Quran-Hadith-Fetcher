function decodeCodePoint(match: string, value: number): string {
  const valid = Number.isInteger(value) && value >= 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff);
  return valid ? String.fromCodePoint(value) : match;
}
const ENTITY = /&#x([0-9a-f]+);|&#(\d+);|&nbsp;|&quot;|&apos;|&lt;|&gt;|&amp;/giu;
/** Decode provider HTML entities in one pass; escaped markup stays literal. */
export function decodeHtmlEntities(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(ENTITY, (match, hex: string | undefined, decimal: string | undefined) => {
    if (hex !== undefined) return decodeCodePoint(match, Number.parseInt(hex, 16));
    if (decimal !== undefined) return decodeCodePoint(match, Number(decimal));
    switch (match.toLowerCase()) {
      case '&nbsp;': return ' ';
      case '&quot;': return '"';
      case '&apos;': return "'";
      case '&lt;': return '<';
      case '&gt;': return '>';
      case '&amp;': return '&';
      default: return match;
    }
  });
}
