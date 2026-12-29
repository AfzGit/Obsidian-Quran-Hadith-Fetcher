const ARABIC_DIGIT_MAP: Readonly<Record<string, string>> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

const ASCII_PATTERN = /^[^\u0080-\uFFFF]*$/;

/** True when every code unit is ASCII; a simple range regex is faster than a JS scan on long text. */
export function isAsciiText(value: string): boolean {
  return ASCII_PATTERN.test(value);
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

const ARABIC_FOLD_MAP: Readonly<Record<string, string>> = {
  'ـ': '', 'آ': 'ا', 'أ': 'ا', 'إ': 'ا', 'ٱ': 'ا', 'ى': 'ي', '\u06CC': '\u064A',
  '\u06C1': '\u0647', '\u06A9': '\u0643', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي',
};
let arabicFoldPattern: RegExp | null = null;

/** Fold Arabic letter variants, diacritics, and tatweel for matching and search. */
export function normalizeArabicText(value: string): string {
  if (isAsciiText(value)) return value;
  // A single pass is equivalent here because no replacement produces a
  // character that a later folding rule would rewrite again.
  return normalizeArabicDigits(value.normalize('NFKC')).replace(
    arabicFoldPattern ??= /[\p{M}ـآأإٱى\u06CC\u06C1\u06A9ةؤئ]/gu,
    character => ARABIC_FOLD_MAP[character] ?? '',
  );
}
