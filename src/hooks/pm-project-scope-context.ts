'use client';

import { createContext } from 'react';

/**
 * The project open on a Project Management screen, for `useAuthorization` to scope its checks by.
 * Provided by `PmProjectScopeProvider` (the Project Management layouts); `null` everywhere else,
 * where checks behave exactly as they always have.
 */
export interface PmProjectScope {
  /** The `?project=` mapping id; `''` when none is open; `null` until the URL has been read. */
  mappingId: string | null;
  /** That mapping's `globalProjectId` — the id project grants are keyed by. `null` when unknown. */
  globalProjectId: string | null;
  /** True until the open project is known. */
  isResolving: boolean;
  /** The mapping's name, for the module sidebar; `""` while unknown or when none is open. */
  projectName: string;
}

export const PmProjectScopeContext = createContext<PmProjectScope | null>(null);
