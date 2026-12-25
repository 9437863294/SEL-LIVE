'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Pager } from '@/components/shared/pager';

/**
 * Fifty rows of a long list at a time, and all of them on paper: a printed report that stopped at
 * the page on screen would look complete and not be.
 *
 * `resetKey` is what the list is filtered by; when it changes, the list goes back to its first page.
 */
export function usePaged<T>(rows: T[], resetKey: string, pageSize = 50) {
  const [at, setAt] = useState({ key: resetKey, page: 1 });
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // The browser takes the page as it stands when `beforeprint` returns, so the rows have to be
    // on it by then.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(at.key === resetKey ? at.page : 1, pages);
  return {
    visible: printing ? rows : rows.slice((page - 1) * pageSize, page * pageSize),
    /** For `TableCard`'s footer; nothing while everything fits on one page. */
    pager:
      rows.length > pageSize ? (
        <div className="print:hidden">
          <Pager page={page} pages={pages} total={rows.length} pageSize={pageSize} onPage={(next) => setAt({ key: resetKey, page: next })} />
        </div>
      ) : undefined,
  };
}
