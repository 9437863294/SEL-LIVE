"use client";

/**
 * Indent dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures only (the user's rule for a module with a sidebar): the register at a glance, how many
 * indents wait at each configured approval stage, and this month's movement. The pages themselves —
 * New, Register, each stage, Settings — are in the sidebar (`PmSubmoduleShell`), so this screen
 * carries no link cards, no record lists and no buttons.
 *
 * The indent register that used to live at this path is at `indent/register`.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ListChecks } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import {
  IndentAccessDenied,
  IndentCardGridLoadingState,
  IndentPageShell,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import {
  DEFAULT_INDENT_STEPS,
  INDENT_COLLECTION,
  INDENT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-indent-workflow";
import { PageHeader } from "@/components/shared/page-header";
import { InfoTip } from "@/components/shared/info-tip";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { todayIso } from "@/lib/iso-date";

/** The fields of `projects/{id}/indents/{id}` this dashboard reads. */
type IndentDoc = {
  status?: string;
  workflowEnrolled?: boolean;
  currentStepIndex?: number;
  totalAmount?: unknown;
  items?: Array<{ lineTotal?: unknown } | null>;
  indentDate?: string;
  approvedAt?: unknown;
  deadline?: unknown;
};

interface IndentSummary {
  total: number;
  lineItems: number;
  drafts: number;
  /** Drafts raised before the approval workflow existed — grandfathered, never submitted. */
  legacyDrafts: number;
  submitted: number;
  approved: number;
  rejected: number;
  cancelled: number;
  approvedValue: number;
  inApprovalValue: number;
  /** Older single-line indents that store no value of their own. */
  unpriced: number;
  openByStep: Record<number, number>;
  pastDeadline: number;
  raisedThisMonth: number;
  valueRaisedThisMonth: number;
  approvedThisMonth: number;
  valueApprovedThisMonth: number;
}

const EMPTY_SUMMARY: IndentSummary = {
  total: 0,
  lineItems: 0,
  drafts: 0,
  legacyDrafts: 0,
  submitted: 0,
  approved: 0,
  rejected: 0,
  cancelled: 0,
  approvedValue: 0,
  inApprovalValue: 0,
  unpriced: 0,
  openByStep: {},
  pastDeadline: 0,
  raisedThisMonth: 0,
  valueRaisedThisMonth: 0,
  approvedThisMonth: 0,
  valueApprovedThisMonth: 0,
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

/** The value the indent stores: its total, else the sum of its lines; null for a flat legacy doc. */
const storedValue = (data: IndentDoc): number | null => {
  if (typeof data.totalAmount === "number" && Number.isFinite(data.totalAmount)) return data.totalAmount;
  if (Array.isArray(data.items)) return data.items.reduce((sum, item) => sum + toNumber(item?.lineTotal), 0);
  return null;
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

export default function IndentHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound } = useProjectManagementIndentContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [summary, setSummary] = useState<IndentSummary>(EMPTY_SUMMARY);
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

  const canViewModule = safeCan("View") || safeCan("View Module");

  const globalProjectId = context.globalProjectId;

  useEffect(() => {
    if (authIsLoading || isResolving) return;
    let cancelled = false;

    void (async () => {
      setIsWorkflowLoading(true);
      setWorkflowError(null);
      try {
        const workflowSnapshot = await getDoc(doc(db, "workflows", INDENT_WORKFLOW_DOC_ID));
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_INDENT_STEPS;
        const nextSteps = (Array.isArray(rawSteps) ? rawSteps : [])
          .filter((step) => step && step.name)
          .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
        if (cancelled) return;
        setSteps(nextSteps);

        if (globalProjectId) {
          const indentSnapshot = await getDocs(
            collection(db, "projects", globalProjectId, INDENT_COLLECTION),
          );
          if (cancelled) return;

          const now = new Date();
          const nowMillis = now.getTime();
          const thisMonth = todayIso().slice(0, 7);
          const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
          const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();

          const next: IndentSummary = { ...EMPTY_SUMMARY, openByStep: {} };
          indentSnapshot.docs.forEach((indentDoc) => {
            const data = indentDoc.data() as IndentDoc;
            const status = String(data.status ?? "");
            const value = storedValue(data);
            const amount = value ?? 0;

            next.total += 1;
            next.lineItems += Array.isArray(data.items) ? data.items.length : 1;
            if (value === null) next.unpriced += 1;

            if (status === "Draft") {
              next.drafts += 1;
              if (!data.workflowEnrolled) next.legacyDrafts += 1;
            } else if (status === "Submitted") {
              next.submitted += 1;
              next.inApprovalValue += amount;
            } else if (status === "Approved") {
              next.approved += 1;
              next.approvedValue += amount;
            } else if (status === "Rejected") {
              next.rejected += 1;
            } else if (status === "Cancelled") {
              next.cancelled += 1;
            }

            // The same rule the stage screens use (`indentsForStep`).
            const stepIndex = data.currentStepIndex ?? -1;
            if (status === "Submitted" && data.workflowEnrolled && stepIndex >= 0) {
              next.openByStep[stepIndex] = (next.openByStep[stepIndex] ?? 0) + 1;
              const deadline = millisOf(data.deadline);
              if (deadline > 0 && deadline < nowMillis) next.pastDeadline += 1;
            }

            if (String(data.indentDate ?? "").slice(0, 7) === thisMonth) {
              next.raisedThisMonth += 1;
              if (status !== "Rejected" && status !== "Cancelled") next.valueRaisedThisMonth += amount;
            }
            const approvedAt = millisOf(data.approvedAt);
            if (status === "Approved" && approvedAt >= monthStart && approvedAt < nextMonthStart) {
              next.approvedThisMonth += 1;
              next.valueApprovedThisMonth += amount;
            }
          });
          setSummary(next);
        }
      } catch (error) {
        console.error("Failed to load the indent dashboard:", error);
        if (cancelled) return;
        setWorkflowError("Failed to load the indent figures.");
        toast({
          title: "Could not load indents",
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
    return <IndentCardGridLoadingState tiles={5} />;
  }

  if (!canViewModule) {
    return <IndentAccessDenied description="You do not have permission to access the Indent module." />;
  }

  if (notFound) {
    return (
      <IndentProjectNotFound
        description="Return to Project Management and choose a project before opening Indent."
        href="/project-management"
      />
    );
  }

  const stageCount = steps.length;
  const openInStages = steps.reduce((sum, _step, index) => sum + (summary.openByStep[index] ?? 0), 0);

  return (
    <IndentPageShell>
      <PageHeader title="Indent" icon={ListChecks} backHref={context.parentHref} />

      {workflowError ? (
        <Card className="border-border/60">
          <CardHeader>
            <CardTitle>Indents unavailable</CardTitle>
            <CardDescription>{workflowError}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-4">
          {summary.total === 0 ? (
            <p className="text-sm text-muted-foreground">No indents have been raised on this project yet.</p>
          ) : null}

          <section className="space-y-1.5">
            <StripHeading
              info={
                <>
                  Counts every indent on this project by its status. Values are the indents&apos; stored
                  totals, at BOQ budget price.
                  {summary.unpriced > 0
                    ? ` ${plural(summary.unpriced, "older single-line indent")} store${summary.unpriced === 1 ? "s" : ""} no value and ${summary.unpriced === 1 ? "is" : "are"} left out of the values.`
                    : null}
                </>
              }
            >
              Register
            </StripHeading>
            <DprStatStrip label="Indent register" columns={6}>
              <DprStat
                label="Indents"
                value={String(summary.total)}
                detail={plural(summary.lineItems, "line item")}
                accent="#475569"
              />
              <DprStat
                label="Drafts"
                value={String(summary.drafts)}
                detail={
                  summary.legacyDrafts > 0
                    ? `${summary.legacyDrafts} predate approval`
                    : "Not yet submitted"
                }
                accent="#94a3b8"
              />
              <DprStat
                label="In approval"
                value={String(summary.submitted)}
                detail={stageCount ? `Across ${plural(stageCount, "stage")}` : "No stages configured"}
                accent="#d97706"
              />
              <DprStat
                label="Approved"
                value={String(summary.approved)}
                detail="Reserving BOQ quantity"
                accent="#059669"
              />
              <DprStat
                label="Rejected / cancelled"
                value={String(summary.rejected + summary.cancelled)}
                detail={`${summary.rejected} rejected · ${summary.cancelled} cancelled`}
                accent="#e11d48"
              />
              <DprStat
                label="Approved value"
                value={<Money value={summary.approvedValue} />}
                detail={`${formatCompactCurrency(summary.inApprovalValue)} in approval`}
                accent="#7c3aed"
              />
            </DprStatStrip>
          </section>

          <section className="space-y-1.5">
            <StripHeading info="Indents waiting at each approval stage now. Past deadline counts those whose stage deadline has gone by.">
              In approval by stage
            </StripHeading>
            {stageCount ? (
              <DprStatStrip label="Indents in approval by stage" columns={stripColumns(stageCount + 1)}>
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
                No approval stages are configured, so a submitted indent is approved at once.
              </p>
            )}
          </section>

          <section className="space-y-1.5">
            <StripHeading info="Raised goes by the indent date; approved by the day the last stage approved it.">
              This month
            </StripHeading>
            <DprStatStrip label="Indents this month" columns={4}>
              <DprStat label="Raised" value={String(summary.raisedThisMonth)} accent="#2563eb" />
              <DprStat
                label="Value raised"
                value={<Money value={summary.valueRaisedThisMonth} />}
                detail="Excluding rejected and cancelled"
                accent="#0891b2"
              />
              <DprStat label="Approved" value={String(summary.approvedThisMonth)} accent="#059669" />
              <DprStat
                label="Value approved"
                value={<Money value={summary.valueApprovedThisMonth} />}
                accent="#7c3aed"
              />
            </DprStatStrip>
          </section>
        </div>
      )}
    </IndentPageShell>
  );
}
