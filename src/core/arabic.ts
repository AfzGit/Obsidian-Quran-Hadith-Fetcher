const ARABIC_DIGIT_MAP: Readonly<Record<string, string>> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

const ASCII_FAST_MAX = 0x7f;

/** True when every code unit is ASCII; avoids Unicode regex overhead on common text. */
export function isAsciiText(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) > ASCII_FAST_MAX) return false;
  }
  return true;
}

/** Convert Arabic-Indic and Extended Arabic-Indic numerals to ASCII digits. */
export function normalizeArabicDigits(value: string): string {
  let result: string | null = null;
  let last = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (!((code >= 0x0660 && code <= 0x0669) || (code >= 0x06f0 && code <= 0x06f9))) continue;
    if (result === null) result = '';
    result += value.slice(last, index) + (ARABIC_DIGIT_MAP[value[index]!] ?? value[index]!);
    last = index + 1;
  }
  return result === null ? value : result + value.slice(last);
}

/** Fold Arabic letter variants, diacritics, and tatweel for matching and search. */
export function normalizeArabicText(value: string): string {
  if (isAsciiText(value)) return value;
  return normalizeArabicDigits(value.normalize('NFKC'))
    .replace(/\p{M}/gu, '')
    .replace(/ـ/gu, '')
    .replace(/[آأإٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ة/gu, 'ه')
    .replace(/ؤ/gu, 'و')
    .replace(/ئ/gu, 'ي');
}
