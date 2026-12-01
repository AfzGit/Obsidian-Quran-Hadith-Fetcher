/**
 * Access-key helpers shared by plugin modals.
 *
 * Access keys use Alt (Option on macOS) plus the underlined letter of a label.
 * The pure helpers keep platform-independent chord parsing and letter selection
 * testable without a DOM.
 */

export interface AccessKeyEvent {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

/** Reserved for the preview/list navigation added separately (Alt+J/K). */
export const ACCESS_KEY_RESERVED: ReadonlySet<string> = new Set(['j', 'k']);

/** True for a bare Alt/Option key press, which reveals the access-key underlines. */
export function isAccessKeyModifier(event: AccessKeyEvent): boolean {
  return event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing;
}

/**
 * Return the access-key letter for Alt+letter. Ctrl and Shift are rejected so
 * Windows AltGr (Ctrl+Alt) keeps typing composed characters instead of
 * triggering modal actions.
 */
export function accessKeyLetter(event: AccessKeyEvent): string | undefined {
  if (event.isComposing || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  const codeLetter = /^Key([A-Z])$/u.exec(event.code ?? '')?.[1];
  const letter = (codeLetter ?? event.key).toLocaleLowerCase('en-US');
  if (!/^[a-z]$/u.test(letter)) return undefined;
  if (ACCESS_KEY_RESERVED.has(letter)) return undefined;
  return letter;
}

/** Pick the first unused letter from a label, matching standard access-key behavior. */
export function selectAccessKey(
  label: string,
  used: ReadonlySet<string>,
  reserved: ReadonlySet<string> = ACCESS_KEY_RESERVED,
): string | undefined {
  for (const letter of label.toLocaleLowerCase('en-US').match(/[a-z]/gu) ?? []) {
    if (!used.has(letter) && !reserved.has(letter)) return letter;
  }
  return undefined;
}
