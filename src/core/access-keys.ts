export interface AccessKeyEvent { key: string; code?: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing?: boolean; }
export const ACCESS_KEY_RESERVED: ReadonlySet<string> = new Set(['j', 'k']);
export function isAccessKeyModifier(event: AccessKeyEvent): boolean {
  return event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing;
} export function accessKeyLetter(event: AccessKeyEvent): string | undefined {
  if (event.isComposing || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  const codeLetter = /^Key([A-Z])$/u.exec(event.code ?? '')?.[1];
  const letter = (codeLetter ?? event.key).toLocaleLowerCase('en-US');
  if (!/^[a-z]$/u.test(letter) || ACCESS_KEY_RESERVED.has(letter)) return undefined;
  return letter;
}
export function selectAccessKey(label: string, used: ReadonlySet<string>, reserved: ReadonlySet<string> = ACCESS_KEY_RESERVED): string | undefined {
  for (const letter of label.toLocaleLowerCase('en-US').match(/[a-z]/gu) ?? []) {
    if (!used.has(letter) && !reserved.has(letter)) return letter;
  } return undefined;
}
