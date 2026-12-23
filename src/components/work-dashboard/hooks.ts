'use client';

/**
 * Identity resolution and the fan-out, for the central dashboard.
 *
 * The viewer's own facts are not enough to query with. Two of the sources route by department
 * (E-Approval's department inbox) and one routes by role name, and `User` carries `role` but no
 * department membership — so the context is assembled from `useAuth` plus
 * `loadEApprovalActorContext`, which is the one place in the codebase that already resolves a user
 * to their departments, projects and delegations. Reusing it means the dashboard's idea of "your
 * departments" cannot drift from the E-Approval inbox's.
 *
 * That resolution is allowed to fail. If it does, the dashboard runs with no departments rather than
 * refusing to load: everything assigned to the viewer by name — which is the great majority of what
 * this screen is for — is unaffected, and the department queue is skipped. The same fallback, for
 * the same reason, as `useEApprovalActorStandalone`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { loadEApprovalActorContext } from '@/lib/e-approval-service';
import {
  dropLowerLaneDuplicates,
  groupWorkItems,
  summarizeWork,
  type WorkItem,
  type WorkLanes,
  type WorkSummary,
} from '@/lib/work-dashboard';
import {
  loadMeetingsInRange,
  loadWorkItems,
  type WorkContext,
  type WorkLoadResult,
} from '@/lib/work-dashboard-sources';
import { resetProjectWorkLookups } from '@/lib/work-dashboard-project-sources';

/** Today, as an ISO calendar date in the viewer's own timezone. */
function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export interface WorkDashboardState {
  lanes: WorkLanes;
  summary: WorkSummary;
  /** Sources that could not be read. Surfaced, never swallowed. */
  failures: WorkLoadResult['failures'];
  today: string;
  isLoading: boolean;
  /** True on a background refresh, so the screen can stay readable instead of flashing a skeleton. */
  isRefreshing: boolean;
  refresh: () => void;
  /**
   * Meetings over an arbitrary date range, including ones already held.
   *
   * The calendar's own fetch. Null until the viewer's identity is resolved, which is also the signal
   * the calendar uses to hold off asking. See `loadMeetingsInRange` for why history is fetched here
   * rather than widened into the meeting lane — a meeting held last March belongs on the calendar
   * but must not count towards "Meetings today".
   */
  fetchMeetings: ((from: string, to: string) => Promise<WorkItem[]>) | null;
}

const EMPTY_LANES: WorkLanes = { action: [], shared: [], meeting: [], watching: [] };
const NO_FAILURES: WorkLoadResult['failures'] = [];

interface LoadedBoard {
  /** Compared by identity only: a different one on screen means this board is being refreshed. */
  request: object;
  userId: string;
  lanes: WorkLanes;
  failures: WorkLoadResult['failures'];
}

export function useWorkDashboard(): WorkDashboardState {
  const { user, loading: authLoading } = useAuth();
  const { can, isLoading: permissionsLoading } = useAuthorization();

  /** The last board to arrive: whose it is, and which request it answers. */
  const [board, setBoard] = useState<LoadedBoard | null>(null);
  // Held so the calendar can run its own range query without re-resolving the viewer's departments.
  const [context, setContext] = useState<WorkContext | null>(null);
  const [nonce, setNonce] = useState(0);
  const [today, setToday] = useState(localToday);

  const identityReady = !authLoading && !permissionsLoading;
  const userId = user?.id;

  // One object per load. `can` is memoised on the permission set, so a new one is made when
  // permissions arrive — which is what makes the board fill in rather than staying empty for a user
  // whose role loaded late.
  const request = useMemo(
    () => (identityReady && user?.id ? { user, can, today, nonce } : null),
    [identityReady, user, can, today, nonce],
  );

  // Only ever this viewer's own board: after a change of user the previous one is not theirs to see.
  const ownBoard = board && board.userId === userId ? board : null;
  const lanes = ownBoard?.lanes ?? EMPTY_LANES;
  const failures = ownBoard?.failures ?? NO_FAILURES;
  // A refresh keeps the board it is replacing on screen, so it is not "loading" again.
  const isLoading = !ownBoard && !(identityReady && !userId);
  const isRefreshing = !!ownBoard && !!request && ownBoard.request !== request;

  const refresh = useCallback(() => {
    // The cached project and workflow lookups would otherwise survive a manual refresh for up to a
    // minute, which makes the button look broken to somebody who just added a project.
    resetProjectWorkLookups();
    setToday(localToday());
    setNonce((value) => value + 1);
  }, []);

  /**
   * Refetch when the user comes back to the screen, or the device comes back online.
   *
   * Every lane here is a one-shot read, so this dashboard was a photograph taken when the tab was
   * opened: work cleared elsewhere stayed on it, and work that arrived never appeared, until
   * somebody pressed Refresh. It is the screen people leave open all day, which is the worst
   * possible combination. Ten seconds between runs, so flicking between tabs does not re-run the
   * whole fan-out each time.
   */
  useEffect(() => {
    let lastRun = Date.now();
    const run = () => {
      const now = Date.now();
      if (now - lastRun < 10_000) return;
      lastRun = now;
      refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', run);
    window.addEventListener('online', run);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', run);
      window.removeEventListener('online', run);
    };
  }, [refresh]);

  useEffect(() => {
    if (!request) return;
    const { user, can, today } = request;

    let cancelled = false;

    void (async () => {
      // Departments come from the E-Approval actor context; a failure here costs the department
      // queue and nothing else, so it is caught rather than propagated.
      let departmentIds: string[] = [];
      try {
        const actorContext = await loadEApprovalActorContext({
          userId: user.id,
          userName: user.name || user.email || 'User',
          userEmail: user.email ?? null,
          // The job title, not the permission bundle — the last actor builder still conflating them.
          designation: user.designation || undefined,
          role: user.role,
          organizationId: user.organizationId,
        });
        departmentIds = actorContext?.departmentIds ?? [];
      } catch {
        departmentIds = [];
      }
      if (cancelled) return;

      const context: WorkContext = {
        userId: user.id,
        userName: user.name || user.email || 'User',
        role: user.role || '',
        designation: user.designation || undefined,
        organizationId: user.organizationId,
        departmentIds,
        today,
        can,
      };

      setContext(context);

      const result = await loadWorkItems(context);
      if (cancelled) return;

      // Collapse before grouping: a file that names the viewer *and* their department should appear
      // once, under the heading that says they are accountable for it.
      setBoard({
        request,
        userId: user.id,
        lanes: groupWorkItems(dropLowerLaneDuplicates(result.items), today),
        failures: result.failures,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [request]);

  const summary = useMemo(() => summarizeWork(lanes, today), [lanes, today]);

  // Memoised on the context, so the calendar's effect does not re-fire on every parent render.
  const fetchMeetings = useMemo(
    () =>
      context && context.userId === userId
        ? (from: string, to: string) => loadMeetingsInRange(context, from, to)
        : null,
    [context, userId],
  );

  return { lanes, summary, failures, today, isLoading, isRefreshing, refresh, fetchMeetings };
}
