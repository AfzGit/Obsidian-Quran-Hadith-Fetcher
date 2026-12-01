/**
 * Keyboard navigation shared by the plugin's suggestion-list modals.
 *
 * Ctrl/Alt+J and Ctrl/Alt+K mirror the arrow keys. Physical key codes are used
 * first because Alt+J reports a composed character such as `∆` in `event.key`
 * on some keyboard layouts.
 */

export type ListNavigationDirection = 'up' | 'down';

export interface ListNavigationInput {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

export function listNavigationDirection(event: ListNavigationInput): ListNavigationDirection | undefined {
  if (event.isComposing || event.metaKey || event.shiftKey) return undefined;
  if (!event.ctrlKey && !event.altKey) return undefined;
  const codeKey = event.code === 'KeyJ' ? 'j' : event.code === 'KeyK' ? 'k' : '';
  const key = (codeKey || event.key).toLocaleLowerCase('en-US');
  if (key === 'j') return 'down';
  if (key === 'k') return 'up';
  return undefined;
}
