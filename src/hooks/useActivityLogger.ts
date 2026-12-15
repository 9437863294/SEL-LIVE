'use client';

import { useCallback } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { activityLogDoc, logUserActivity, type ActivityLogData } from '@/lib/activity-logger';

/**
 * Identifies the record an action touched, so the log can be filtered by it — and, optionally,
 * the rest of what Application Update Status shows about it (see `ActivityLogData`).
 */
export interface ActivityTarget
  extends Pick<
    ActivityLogData,
    'actionType' | 'projectId' | 'departmentId' | 'collectionName' | 'documentPath' | 'correlationId' | 'status' | 'errorMessage' | 'eventId'
  > {
  /** Firestore document ID of the affected record. */
  recordId?: string;
  /** Human-readable reference — a vehicle number, PO number, requisition ID. */
  recordRef?: string;
}

/**
 * useActivityLogger — one-line audit logging from any client component.
 *
 * Usage:
 *   const { log } = useActivityLogger(ACTIVITY_MODULES.VEHICLE_MANAGEMENT);
 *   await log('Add Vehicle', { vehicleType: 'Truck' }, { recordId: id, recordRef: 'MH-01-AB-1234' });
 *
 * The hook automatically fills in userId, userName, userEmail, sessionId,
 * userAgent, and ipAddress (from the active session in localStorage/Firestore).
 *
 * Prefer a constant from @/lib/activity-modules for `module` over a bare string —
 * a typo silently files the action under a module of its own.
 */
export function useActivityLogger(module: string) {
  const { user } = useAuth();

  const log = useCallback(
    async (
      action: string,
      details: Record<string, any> = {},
      target: ActivityTarget = {},
    ): Promise<void> => {
      if (!user?.id) return; // Don't log if no authenticated user

      const sessionId =
        typeof window !== 'undefined'
          ? (localStorage.getItem('sessionId') ?? undefined)
          : undefined;

      const userAgent =
        typeof navigator !== 'undefined' ? navigator.userAgent : undefined;

      await logUserActivity({
        ...target,
        userId:    user.id,
        userName:  user.name  ?? undefined,
        userEmail: user.email ?? undefined,
        employeeId: user.employeeId ?? null,
        module,
        action,
        details,
        recordId: target.recordId,
        recordRef: target.recordRef,
        sessionId,
        userAgent,
        // ipAddress is not available client-side without a fetch;
        // it will be filled in from the session document on the audit viewer side.
      });
    },
    [user, module]
  );

  /**
   * The same log as a `userLogs` document, for writing inside the caller's own batch
   * (`batch.set(doc(collection(db, 'userLogs')), entry(...))`). Null when no one is signed in.
   */
  const entry = useCallback(
    (action: string, details: Record<string, any> = {}, target: ActivityTarget = {}) => {
      if (!user?.id) return null;
      return activityLogDoc({
        ...target,
        userId: user.id,
        userName: user.name ?? undefined,
        userEmail: user.email ?? undefined,
        employeeId: user.employeeId ?? null,
        module,
        action,
        details,
        recordId: target.recordId,
        recordRef: target.recordRef,
        sessionId: typeof window !== 'undefined' ? (localStorage.getItem('sessionId') ?? undefined) : undefined,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      });
    },
    [user, module]
  );

  return { log, entry };
}
