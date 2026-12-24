import type { MouseEvent } from 'react';

/**
 * `onClick` for a link that switches what the page shows instead of leaving it: a plain click runs
 * `action`, while a middle-click or a click with Ctrl held still opens the link in a new tab.
 * Without an action the link is an ordinary one.
 */
export function onPlainClick(action: (() => void) | undefined) {
  if (!action) return undefined;
  return (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    action();
  };
}
