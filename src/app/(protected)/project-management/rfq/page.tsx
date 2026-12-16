"use client";

/**
 * RFQ dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures only (the user's rule for a module with a sidebar): the RFQ register at a glance, how
 * many award requests wait at each configured approval stage, and where award requests have got
 * to. The pages themselves — New, Register, each stage, Settings — are in the sidebar
 * (`PmSubmoduleShell`), so this screen carries no link cards, no record lists and no buttons.
 *
 * The RFQ register that used to live at this path is at `rfq/register`.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import {
  RfqAccessDenied,
  RfqCardGridLoadingState,
  RfqProjectNotFound,
} from "@/components/rfq/rfq-page-shell";
import {
  PmContent,
  PmShell,
} from "@/components/project-management/pm-shell";
import {
  DEFAULT_RFQ_AWARD_STEPS,
  RFQ_AWARD_APPROVAL_COLLECTION,
  RFQ_AWARD_WORKFLOW_DOC_ID,
  isTerminalRfqAwardStatus,
  type RfqAwardApproval,
} from "@/lib/project-management-rfq-workflow";
import { RFQ_COLLECTION, type Rfq } from "@/lib/rfq";
import { PageHeader } from "@/components/shared/page-header";
import { InfoTip } from "@/components/shared/info-tip";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { todayIso } from "@/lib/iso-date";

interface RfqSummary {
  total: number;
  vendorInvitations: number;
  drafts: number;
  sent: number;
  /** Sent RFQs whose quote due date has gone by. */
  sentPastDue: number;
  awarded: number;
  partiallyAwarded: number;
  closed: number;
  cancelled: number;
  awardedLines: number;
  awardedValue: number;
  /** Award requests not yet approved or rejected, by the stage they sit on. */
  openByStep: Record<number, number>;
  openRequests: number;
  openValue: number;
  pastDeadline: number;
  needsCorrection: number;
  approvedRequests: number;
  approvedValue: number;
  rejectedRequests: number;
}

const EMPTY_SUMMARY: RfqSummary = {
  total: 0,
  vendorInvitations: 0,
  drafts: 0,
  sent: 0,
  sentPastDue: 0,
  awarded: 0,
  partiallyAwarded: 0,
  closed: 0,
  cancelled: 0,
  awardedLines: 0,
  awardedValue: 0,
  openByStep: {},
  openRequests: 0,
  openValue: 0,
  pastDeadline: 0,
  needsCorrection: 0,
  approvedRequests: 0,
  approvedValue: 0,
  rejectedRequests: 0,
};

const toNumber = (value: unknown) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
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

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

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

export default function RfqHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound, projectName } = useProjectManagementRfqContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [summary, setSummary] = useState<RfqSummary>(EMPTY_SUMMARY);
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
        const workflowSnapshot = await getDoc(doc(db, "workflows", RFQ_AWARD_WORKFLOW_DOC_ID));
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_RFQ_AWARD_STEPS;
        const nextSteps = (Array.isArray(rawSteps) ? rawSteps : [])
          .filter((step) => step && step.name)
          .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
        if (cancelled) return;
        setSteps(nextSteps);

        if (globalProjectId) {
          const [approvalSnapshot, rfqSnapshot] = await Promise.all([
            getDocs(collection(db, "projects", globalProjectId, RFQ_AWARD_APPROVAL_COLLECTION)),
            getDocs(collection(db, "projects", globalProjectId, RFQ_COLLECTION)),
          ]);
          if (cancelled) return;

          const nowMillis = Date.now();
          const today = todayIso();
          const next: RfqSummary = { ...EMPTY_SUMMARY, openByStep: {} };

          rfqSnapshot.docs.forEach((rfqDoc) => {
            const rfq = rfqDoc.data() as Partial<Rfq>;
            const status = String(rfq.status ?? "");
            next.total += 1;
            next.vendorInvitations += Array.isArray(rfq.vendorIds) ? rfq.vendorIds.length : 0;
            if (status === "Draft") next.drafts += 1;
            else if (status === "Sent") {
              next.sent += 1;
              if (rfq.dueDate && rfq.dueDate < today) next.sentPastDue += 1;
            } else if (status === "Awarded") next.awarded += 1;
            else if (status === "Partially Awarded") next.partiallyAwarded += 1;
            else if (status === "Closed") next.closed += 1;
            else if (status === "Cancelled") next.cancelled += 1;

            (Array.isArray(rfq.items) ? rfq.items : []).forEach((item) => {
              if (!item?.awardedVendorId) return;
              next.awardedLines += 1;
              next.awardedValue += toNumber(item.awardedAmount);
            });
          });

          approvalSnapshot.docs.forEach((approvalDoc) => {
            const approval = approvalDoc.data() as RfqAwardApproval;
            const amount = toNumber(approval.totalAmount);
            if (approval.status === "Approved") {
              next.approvedRequests += 1;
              next.approvedValue += amount;
              return;
            }
            if (approval.status === "Rejected") {
              next.rejectedRequests += 1;
              return;
            }
            if (isTerminalRfqAwardStatus(approval.status)) return;
            // The same rule the stage screens use (`rfqAwardsForStep`).
            next.openRequests += 1;
            next.openValue += amount;
            if (approval.status === "Needs Correction") next.needsCorrection += 1;
            next.openByStep[approval.currentStepIndex] = (next.openByStep[approval.currentStepIndex] ?? 0) + 1;
            const deadline = millisOf(approval.deadline);
            if (deadline > 0 && deadline < nowMillis) next.pastDeadline += 1;
          });
          setSummary(next);
        }
      } catch (error) {
        console.error("Failed to load the RFQ dashboard:", error);
        if (cancelled) return;
        setWorkflowError("Failed to load the RFQ figures.");
        toast({
          title: "Could not load RFQs",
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
    return <RfqCardGridLoadingState tiles={5} />;
  }

  if (!canViewModule) {
    return <RfqAccessDenied description="You do not have permission to access the RFQ module." />;
  }

  if (notFound) {
    return (
      <RfqProjectNotFound
        description="Return to Project Management and choose a project before opening RFQs."
        href="/project-management"
      />
    );
  }

  const stageCount = steps.length;
  const openInStages = steps.reduce((sum, _step, index) => sum + (summary.openByStep[index] ?? 0), 0);

  return (
    // No rail of its own: the sub-module's sidebar lists this dashboard's pages.
    <PmShell>
      <PageHeader sticky
        title="RFQ"
        breadcrumbs={
          projectName
            ? [{ label: projectName, href: `/project-management?project=${encodeURIComponent(mappingId)}` }]
            : []
        }
        backHref={context.parentHref}
        backLabel="Back to Supply"
      />

      <PmContent className="space-y-4">
        {workflowError ? (
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle>RFQs unavailable</CardTitle>
              <CardDescription>{workflowError}</CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <>
            {summary.total === 0 ? (
              <p className="text-sm text-muted-foreground">No RFQs have been raised on this project yet.</p>
            ) : null}

            <section className="space-y-1.5">
              <StripHeading info="Counts every RFQ on this project by its status. Awarded value adds up the awarded amount on each awarded line.">
                Register
              </StripHeading>
              <DprStatStrip label="RFQ register" columns={6}>
                <DprStat
                  label="RFQs"
                  value={String(summary.total)}
                  detail={plural(summary.vendorInvitations, "vendor invitation")}
                  accent="#475569"
                />
                <DprStat label="Drafts" value={String(summary.drafts)} detail="Not yet sent" accent="#94a3b8" />
                <DprStat
                  label="With vendors"
                  value={String(summary.sent)}
                  detail={summary.sentPastDue > 0 ? `${summary.sentPastDue} past due date` : "None past due date"}
                  accent="#2563eb"
                  valueClassName={summary.sentPastDue > 0 ? "text-amber-700" : undefined}
                />
                <DprStat
                  label="Awarded"
                  value={String(summary.awarded + summary.partiallyAwarded)}
                  detail={`${summary.partiallyAwarded} partly awarded`}
                  accent="#059669"
                />
                <DprStat
                  label="Closed / cancelled"
                  value={String(summary.closed + summary.cancelled)}
                  detail={`${summary.closed} closed · ${summary.cancelled} cancelled`}
                  accent="#e11d48"
                />
                <DprStat
                  label="Awarded value"
                  value={<Money value={summary.awardedValue} />}
                  detail={`On ${plural(summary.awardedLines, "line")}`}
                  accent="#7c3aed"
                />
              </DprStatStrip>
            </section>

            <section className="space-y-1.5">
              <StripHeading info="Award requests waiting at each approval stage now; one sent back for correction waits at the first stage. Past deadline counts those whose stage deadline has gone by.">
                In approval by stage
              </StripHeading>
              {stageCount ? (
                <DprStatStrip label="Award requests in approval by stage" columns={stripColumns(stageCount + 1)}>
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
                  No approval stages are configured, so a confirmed award raises its purchase order at once.
                </p>
              )}
            </section>

            <section className="space-y-1.5">
              <StripHeading info="Every award confirmed on this project becomes a request for approval; its purchase order is raised once the last stage approves.">
                Award requests
              </StripHeading>
              <DprStatStrip label="Award requests" columns={4}>
                <DprStat
                  label="Value in approval"
                  value={<Money value={summary.openValue} />}
                  detail={plural(summary.openRequests, "open request")}
                  accent="#d97706"
                />
                <DprStat
                  label="Needs correction"
                  value={String(summary.needsCorrection)}
                  detail="Back with the buyer"
                  accent="#ea580c"
                />
                <DprStat
                  label="Approved"
                  value={String(summary.approvedRequests)}
                  detail={`${formatCompactCurrency(summary.approvedValue)} approved`}
                  accent="#059669"
                />
                <DprStat label="Rejected" value={String(summary.rejectedRequests)} accent="#e11d48" />
              </DprStatStrip>
            </section>
          </>
        )}
      </PmContent>
    </PmShell>
  );
}
