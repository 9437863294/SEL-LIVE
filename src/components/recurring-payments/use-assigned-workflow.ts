"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth/AuthProvider";
import { RP_COLLECTIONS, type PaymentObligation } from "@/lib/recurring-payments";

/**
 * Workflow steps where the signed-in user is a current assignee.
 *
 * Being named on a step is itself the authority to act on it — the assignment is made per
 * user (master owner, approval level, step configuration), so an assignee must not also
 * need the step's role permission to open that step or run its actions. Without this,
 * assigning someone an action silently did nothing unless their role happened to carry the
 * matching permission, and the payment stalled in a queue nobody could clear.
 *
 * A step stays in the set for the rest of the visit once it has been in it. The module's layout
 * opens a step page only to somebody assigned there, so clearing the last payment of a queue used
 * to replace the page, at that moment, with "No tasks assigned to you at this step" — and for a
 * person whose only access was the assignment, with a refusal of the whole module. What anyone may
 * read or do is decided by the security rules and the action's own check, never by this set.
 */
export function useAssignedWorkflowSteps() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || "default";
  const userId = user?.id || "";
  // Tagged with the query it came from, so a result for the previous user or organization is
  // never read as the current one while the new subscription is still opening.
  const queryKey = `${organizationId}::${userId}`;
  // `stepIds` holds every step seen under that query since it opened, not only the current ones.
  const [result, setResult] = useState<{ queryKey: string; stepIds: string[] } | null>(null);

  useEffect(() => {
    if (!userId) return;
    // On the assignee, not the organization: this runs for everyone who opens the module,
    // including people whose only access is being assigned, and the security rules let those
    // read an obligation only when it names them — a query on organizationId would be refused
    // for them outright. A single-field array-contains needs no composite index; the
    // organization is filtered locally instead.
    return onSnapshot(
      query(
        collection(db, RP_COLLECTIONS.payments),
        where("assignees", "array-contains", userId),
      ),
      (snapshot) => {
        const current = snapshot.docs
          .map((item) => item.data() as PaymentObligation)
          .filter(
            (payment) =>
              // Deleting a payment mid-workflow leaves `currentStepId`/`assignees` in place, on
              // purpose — the audit trail keeps showing where it stopped. Without this filter
              // that hidden record still counted as assigned work, so its step stayed in the
              // sidebar (and, through `hasAssignedWork`, could be the only thing granting a user
              // the module at all) while the step page itself showed an empty queue.
              payment.deleted !== true &&
              payment.organizationId === organizationId &&
              !!payment.currentStepId &&
              (payment.assignees || []).includes(userId) &&
              !["Completed", "Rejected"].includes(payment.workflowStatus || ""),
          )
          .map((payment) => payment.currentStepId as string);
        setResult((previous) => ({
          queryKey,
          stepIds: [...new Set([...(previous?.queryKey === queryKey ? previous.stepIds : []), ...current])],
        }));
      },
      (error) => {
        console.warn("Recurring payments: your assigned steps could not be read", error);
        setResult({ queryKey, stepIds: [] });
      },
    );
  }, [organizationId, queryKey, userId]);

  const stepIds = result?.queryKey === queryKey ? result.stepIds : null;
  const assignedStepIds = useMemo(() => new Set(stepIds || []), [stepIds]);

  return {
    assignedStepIds,
    hasAssignedWork: assignedStepIds.size > 0,
    loading: !!userId && stepIds === null,
  };
}
