export type PresentAction = 'next' | 'previous' | 'first' | 'last' | 'exit';

const KEYS: Record<string, PresentAction> = {
  ArrowRight: 'next', PageDown: 'next',
  ArrowLeft: 'previous', PageUp: 'previous',
  Home: 'first', End: 'last',
  Escape: 'exit',
};

/** The action of a key press. A key with a modifier belongs to the browser or the system, such as Alt and left for going back. */
export function keyAction(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): PresentAction | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  return KEYS[event.key];
}

/** The step after an action, within the scene. It stops at both ends, where Present looks for another scene. */
export function moveIndex(action: Exclude<PresentAction, 'exit'>, index: number, count: number) {
  const last = Math.max(0, count - 1);
  if (action === 'first') return 0;
  if (action === 'last') return last;
  return Math.min(last, Math.max(0, index + (action === 'next' ? 1 : -1)));
}

/**
 * The steps to have ready, most urgent first: the one on screen, then outwards, forward before back. With a scene
 * before or after this one, the position just past that end (-1, or `count`) is its adjacent step.
 */
export function preparationOrder(index: number, count: number, beyond: { previous?: boolean; next?: boolean } = {}, reach = 2) {
  const order = [index];
  for (let distance = 1; distance <= reach; distance++) order.push(index + distance, index - distance);
  return order.filter((position) => position >= (beyond.previous ? -1 : 0) && position < count + (beyond.next ? 1 : 0));
}

/** Keys that change how the step is seen, not which step: the zoom. They work with Shift, since `+` needs it on some keyboards. */
export type ViewAction = 'zoomIn' | 'zoomOut' | 'zoomReset';
const VIEW_KEYS: Record<string, ViewAction> = { '+': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut', _: 'zoomOut', '0': 'zoomReset' };
export function viewKeyAction(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>): ViewAction | undefined {
  // Ctrl or Cmd with + and − is the browser's own zoom: left alone.
  if (event.altKey || event.ctrlKey || event.metaKey) return undefined;
  return VIEW_KEYS[event.key];
}
