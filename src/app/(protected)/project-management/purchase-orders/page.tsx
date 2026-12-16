"use client";

/**
 * Purchase Orders dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures only (the user's rule for a module with a sidebar): the PO register at a glance, how many
 * issue requests wait at each configured approval stage, and this month's orders. The pages
 * themselves — New, Register, each stage, Settings — are in the sidebar (`PmSubmoduleShell`), so
 * this screen carries no link cards, no record lists and no buttons.
 *
 * The PO register that used to live at this path is at `purchase-orders/register`.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ShoppingCart } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import {
  PO_COLLECTION,
  formatCurrency,
  isPoOverdue,
  toNumber,
  type PurchaseOrder,
} from "@/lib/purchase-orders";
import { useProjectManagementPoContext } from "@/components/po/use-po-host-context";
import {
  PoAccessDenied,
  PoCardGridLoadingState,
  PoPageShell,
  PoProjectNotFound,
} from "@/components/po/po-page-shell";
import {
  DEFAULT_PO_ISSUE_STEPS,
  PO_ISSUE_APPROVAL_COLLECTION,
  PO_ISSUE_WORKFLOW_DOC_ID,
  isTerminalPoIssueStatus,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import { PageHeader } from "@/components/shared/page-header";
import { InfoTip } from "@/components/shared/info-tip";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { todayIso } from "@/lib/iso-date";

interface PoSummary {
  total: number;
  vendors: number;
  drafts: number;
  /** Drafts with an issue request still open. */
  draftsInApproval: number;
  draftValue: number;
  issued: number;
  /** Issued POs past their planned end date (`isPoOverdue`). */
  issuedOverdue: number;
  received: number;
  cancelled: number;
  /** Issued and Received — what downstream counts as committed. */
  committedValue: number;
  openByStep: Record<number, number>;
  pastDeadline: number;
  raisedThisMonth: number;
  valueRaisedThisMonth: number;
  /** Open (not Received or Cancelled) POs whose planned end date falls this month. */
  dueThisMonth: number;
}

const EMPTY_SUMMARY: PoSummary = {
  total: 0,
  vendors: 0,
  drafts: 0,
  draftsInApproval: 0,
  draftValue: 0,
  issued: 0,
  issuedOverdue: 0,
  received: 0,
  cancelled: 0,
  committedValue: 0,
  openByStep: {},
  pastDeadline: 0,
  raisedThisMonth: 0,
  valueRaisedThisMonth: 0,
  dueThisMonth: 0,
};

/** A Firestore Timestamp, a Date, epoch millis or an ISO string → millis; 0 when absent. */
const millisOf = (value: unknown): number => {
  if (!value) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object" && "toMillis" in value) {
    const toMillis = (value as { toMillis?: () => number }).toMillis;
    return typeof toMillis === "function" ? toMillis.call(value) : 0;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
};

const formatCompactCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);

/** A rupee figure, short in the strip and whole on hover. */
function Money({ value }: { value: number }) {
  return <span title={formatCurrency(value)}>{formatCompactCurrency(value)}</span>;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Columns for a strip of `count` figures, leaving as few holes as the strip's layouts allow. */
const stripColumns = (count: number): 2 | 3 | 4 | 6 | 8 =>
  count <= 2 ? 2 : count === 3 ? 3 : count === 4 ? 4 : count <= 6 ? 6 : 8;

const STAGE_ACCENTS = ["#2563eb", "#7c3aed", "#0891b2", "#d97706", "#db2777", "#4f46e5", "#0d9488", "#ea580c"];

function StripHeading({ children, info }: { children: string; info?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <h2 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{children}</h2>
      {info ? <InfoTip label={`About ${children.toLowerCase()}`}>{info}</InfoTip> : null}
    </div>
  );
}

export default function PurchaseOrdersHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound } = useProjectManagementPoContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [summary, setSummary] = useState<PoSummary>(EMPTY_SUMMARY);
  const [isWorkflowLoading, setIsWorkflowLoading] = useState(true);
  const [workflowError, setWorkflowError] = useState<string | null>(null);

  const safeCan = (action: string) => {
    if (authIsLoading) return false;
    try {
      return can(action, context.permissionResource);
    } catch {
      return false;
    }
  };

  const canViewModule = safeCan("View");

  const globalProjectId = context.globalProjectId;

  useEffect(() => {
    if (authIsLoading || isResolving) return;
    let cancelled = false;

    void (async () => {
      setIsWorkflowLoading(true);
      setWorkflowError(null);
      try {
        const workflowSnapshot = await getDoc(doc(db, "workflows", PO_ISSUE_WORKFLOW_DOC_ID));
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_PO_ISSUE_STEPS;
        const nextSteps = (Array.isArray(rawSteps) ? rawSteps : [])
          .filter((step) => step && step.name)
          .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
        if (cancelled) return;
        setSteps(nextSteps);

        if (globalProjectId) {
          const [approvalSnapshot, poSnapshot] = await Promise.all([
            getDocs(collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION)),
            getDocs(collection(db, "projects", globalProjectId, PO_COLLECTION)),
          ]);
          if (cancelled) return;

          const now = new Date();
          const nowMillis = now.getTime();
          const thisMonth = todayIso().slice(0, 7);
          const next: PoSummary = { ...EMPTY_SUMMARY, openByStep: {} };

          // POs with an issue request still open — the same rule as `openIssueRequestForPo`.
          const poIdsInApproval = new Set<string>();
          approvalSnapshot.docs.forEach((approvalDoc) => {
            const approval = approvalDoc.data() as PoIssueApproval;
            if (isTerminalPoIssueStatus(approval.status)) return;
            if (approval.poId) poIdsInApproval.add(approval.poId);
            // The same rule the stage screens use (`poIssuesForStep`).
            next.openByStep[approval.currentStepIndex] = (next.openByStep[approval.currentStepIndex] ?? 0) + 1;
            const deadline = millisOf(approval.deadline);
            if (deadline > 0 && deadline < nowMillis) next.pastDeadline += 1;
          });

          const vendorIds = new Set<string>();
          poSnapshot.docs.forEach((poDoc) => {
            const po = { id: poDoc.id, ...poDoc.data() } as PurchaseOrder;
            const status = String(po.status ?? "");
            const amount = toNumber(po.totalAmount);
            next.total += 1;
            if (po.vendorId) vendorIds.add(po.vendorId);

            if (status === "Draft") {
              next.drafts += 1;
              next.draftValue += amount;
              if (poIdsInApproval.has(po.id)) next.draftsInApproval += 1;
            } else if (status === "Issued") {
              next.issued += 1;
              next.committedValue += amount;
              if (isPoOverdue(po, now)) next.issuedOverdue += 1;
            } else if (status === "Received") {
              next.received += 1;
              next.committedValue += amount;
            } else if (status === "Cancelled") {
              next.cancelled += 1;
            }

            if (String(po.poDate ?? "").slice(0, 7) === thisMonth) {
              next.raisedThisMonth += 1;
              if (status !== "Cancelled") next.valueRaisedThisMonth += amount;
            }
            if (
              status !== "Received" &&
              status !== "Cancelled" &&
              String(po.endDate ?? "").slice(0, 7) === thisMonth
            ) {
              next.dueThisMonth += 1;
            }
          });
          next.vendors = vendorIds.size;
          setSummary(next);
        }
      } catch (error) {
        console.error("Failed to load the purchase order dashboard:", error);
        if (cancelled) return;
        setWorkflowError("Failed to load the purchase order figures.");
        toast({
          title: "Could not load purchase orders",
          description: "Please try again later.",
          variant: "destructive",
        });
      } finally {
        if (!cancelled) setIsWorkflowLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authIsLoading, isResolving, globalProjectId, toast]);

  if (authIsLoading || isResolving || isWorkflowLoading) {
    return <PoCardGridLoadingState tiles={5} />;
  }

  if (!canViewModule) {
    return <PoAccessDenied description="You do not have permission to access purchase orders." />;
  }

  if (notFound) {
    return (
      <PoProjectNotFound
        description="Return to Project Management and choose a project before opening purchase orders."
        href="/project-management"
      />
    );
  }

  const stageCount = steps.length;
  const openInStages = steps.reduce((sum, _step, index) => sum + (summary.openByStep[index] ?? 0), 0);

  return (
    <PoPageShell>
      <PageHeader title="Purchase Orders" icon={ShoppingCart} backHref={context.parentHref} />

      {workflowError ? (
        <Card className="border-border/60">
          <CardHeader>
            <CardTitle>Purchase orders unavailable</CardTitle>
            <CardDescription>{workflowError}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-4">
          {summary.total === 0 ? (
            <p className="text-sm text-muted-foreground">No purchase orders have been raised on this project yet.</p>
          ) : null}

          <section className="space-y-1.5">
            <StripHeading info="Counts every purchase order on this project by its status. Committed value is the total of issued and received orders; a draft commits nothing.">
              Register
            </StripHeading>
            <DprStatStrip label="Purchase order register" columns={6}>
              <DprStat
                label="Purchase orders"
                value={String(summary.total)}
                detail={plural(summary.vendors, "vendor")}
                accent="#475569"
              />
              <DprStat
                label="Drafts"
                value={String(summary.drafts)}
                detail={`${summary.draftsInApproval} in issue approval`}
                accent="#94a3b8"
              />
              <DprStat
                label="Issued"
                value={String(summary.issued)}
                detail={summary.issuedOverdue > 0 ? `${summary.issuedOverdue} past end date` : "None past end date"}
                accent="#2563eb"
                valueClassName={summary.issuedOverdue > 0 ? "text-amber-700" : undefined}
              />
              <DprStat label="Received" value={String(summary.received)} accent="#059669" />
              <DprStat label="Cancelled" value={String(summary.cancelled)} accent="#e11d48" />
              <DprStat
                label="Committed value"
                value={<Money value={summary.committedValue} />}
                detail={`${formatCompactCurrency(summary.draftValue)} more in drafts`}
                accent="#7c3aed"
              />
            </DprStatStrip>
          </section>

          <section className="space-y-1.5">
            <StripHeading info="Issue requests waiting at each approval stage now; one sent back for correction waits at the first stage. Past deadline counts those whose stage deadline has gone by.">
              In approval by stage
            </StripHeading>
            {stageCount ? (
              <DprStatStrip label="Issue requests in approval by stage" columns={stripColumns(stageCount + 1)}>
                {steps.map((step, index) => (
                  <DprStat
                    key={`${step.id}-${index}`}
                    label={step.name}
                    value={String(summary.openByStep[index] ?? 0)}
                    detail={`Stage ${index + 1} of ${stageCount}`}
                    accent={STAGE_ACCENTS[index % STAGE_ACCENTS.length]}
                  />
                ))}
                <DprStat
                  label="Past deadline"
                  value={String(summary.pastDeadline)}
                  detail={openInStages ? `Of ${openInStages} waiting` : "Nothing waiting"}
                  accent="#e11d48"
                  valueClassName={summary.pastDeadline > 0 ? "text-destructive" : undefined}
                />
              </DprStatStrip>
            ) : (
              <p className="text-sm text-muted-foreground">
                No approval stages are configured, so a purchase order is issued without approval.
              </p>
            )}
          </section>

          <section className="space-y-1.5">
            <StripHeading info="Raised goes by the PO date. Due to finish counts open orders whose planned end date falls this month.">
              This month
            </StripHeading>
            <DprStatStrip label="Purchase orders this month" columns={3}>
              <DprStat label="Raised" value={String(summary.raisedThisMonth)} accent="#2563eb" />
              <DprStat
                label="Value raised"
                value={<Money value={summary.valueRaisedThisMonth} />}
                detail="Excluding cancelled"
                accent="#0891b2"
              />
              <DprStat
                label="Due to finish"
                value={String(summary.dueThisMonth)}
                detail="Not yet received"
                accent="#d97706"
              />
            </DprStatStrip>
          </section>
        </div>
      )}
    </PoPageShell>
  );
}
