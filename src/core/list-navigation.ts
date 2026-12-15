export type ListNavigationDirection = 'up' | 'down';
export interface ListNavigationInput { key: string; code?: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing?: boolean; }
export function listNavigationDirection(event: ListNavigationInput): ListNavigationDirection | undefined {
  if (event.isComposing || event.metaKey || event.shiftKey) return undefined;
  if (!event.ctrlKey && !event.altKey) return undefined;
  const codeKey = event.code === 'KeyJ' ? 'j' : event.code === 'KeyK' ? 'k' : '';
  const key = (codeKey || event.key).toLocaleLowerCase('en-US');
  return key === 'j' ? 'down' : key === 'k' ? 'up' : undefined;
}
