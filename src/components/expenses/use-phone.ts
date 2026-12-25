'use client';

import { useSyncExternalStore } from 'react';

/** Below Tailwind's `sm`, where the shared `DataList` shows cards instead of its table. */
const PHONE = '(max-width: 639.98px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * Whether a register shows cards. Asked in script, not CSS, so a long register builds its rows once:
 * hiding one of two copies would still draw both. False on the server, where the width is not known.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);
}
