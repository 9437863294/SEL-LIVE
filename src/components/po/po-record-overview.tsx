"use client";

/**
 * The top of a purchase order's page: what is happening to it now, its figures, its dates and where
 * it came from, its vendor, and its approval.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { Ban, CheckCircle2, Clock, Pencil, RotateCcw, XCircle, type LucideIcon } from "lucide-react";
import { assigneeLines } from "@/components/indent/approval-support";
import type { PoRecord } from "@/components/po/load-po-record";
import { PoIssueRequestDetails } from "@/components/po/po-approval-parts";
import { PoFact, PoSection } from "@/components/po/po-section";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatIsoDate } from "@/lib/iso-date";
import { payableLabel, poValue } from "@/lib/project-management-po-commercial";
import { hasSupplyStarted, poStageTotals } from "@/lib/project-management-po-progress";
import { lastIssueAction, poBudget, poSources, type PoIssueStanding } from "@/lib/project-management-po-record";
import { formatMoment, formatMoney, poDue } from "@/lib/project-management-po-register";
import { mustBeSentAgain, poIssueStatusText } from "@/lib/project-management-po-workflow";
import { deadlineState } from "@/lib/project-management-supply-deadline";
import { formatRupees } from "@/lib/project-management-supply-money";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

/* ── what is happening to it ────────────────────────────────────────────────────────────────── */

const NOTICE_TONES = {
  waiting: "border-amber-200 bg-amber-50 text-amber-900",
  refused: "border-rose-200 bg-rose-50 text-rose-900",
  closed: "border-slate-200 bg-slate-50 text-slate-800",
  done: "border-emerald-200 bg-emerald-50 text-emerald-900",
} as const;

function Notice({
  tone,
  icon: Icon,
  title,
  actions,
  children,
}: {
  tone: keyof typeof NOTICE_TONES;
  icon: LucideIcon;
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label="Where this order stands"
      className={cn(
        "flex flex-col gap-3 rounded-2xl border px-4 py-3 text-sm sm:flex-row sm:items-start sm:px-5",
        NOTICE_TONES[tone],
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h2 className="break-words font-semibold">{title}</h2>
          {children}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">{actions}</div> : null}
    </section>
  );
}

/** What a reviewer said when they sent the order back or refused it. */
function ReviewerSaid({ request }: { request: NonNullable<PoIssueStanding["request"]> }) {
  const last = lastIssueAction(request);
  if (!last) return null;
  const at = formatMoment(last.timestamp);
  return (
    <p className="break-words">
      {last.comment ? <span className="whitespace-pre-line font-medium">“{last.comment}” </span> : "No comment was given. "}
      {last.userName || "Somebody"}
      {last.stepName ? ` at ${last.stepName}` : ""}
      {at ? `, ${at}` : ""}
    </p>
  );
}

/** Above the form that corrects an order: what a reviewer said about it, and what comes after. */
export function PoReviewNotice({ standing }: { standing: PoIssueStanding }) {
  if (standing.kind !== "correction" && standing.kind !== "rejected") return null;
  const isSentBack = standing.kind === "correction";
  return (
    <Notice
      tone={isSentBack ? "waiting" : "refused"}
      icon={isSentBack ? RotateCcw : XCircle}
      title={isSentBack ? "Sent back for correction" : "Issue approval was refused"}
    >
      <ReviewerSaid request={standing.request} />
      <p>Save the order here, then send it for approval again from its own page.</p>
    </Notice>
  );
}

/** Nothing for a plain draft or an issued order: the status beside the title says that. */
export function PoRecordNotice({
  record: { po, steps, progress },
  standing,
  loadedAt,
  users,
  actions,
}: {
  record: PoRecord;
  standing: PoIssueStanding;
  /** When the page was read, to measure deadlines from. */
  loadedAt: number;
  users: readonly User[];
  /** What the reader may do about it. */
  actions?: ReactNode;
}) {
  if (standing.kind === "waiting" || standing.kind === "correction") {
    const { request } = standing;
    const stage = request.currentStepName || steps[request.currentStepIndex]?.name || "review";
    const sentAt = formatMoment(request.createdAt);
    const due = deadlineState(request.deadline, loadedAt);
    const names = users.length ? assigneeLines(request.assignees, users) : [];
    const isSentBack = standing.kind === "correction";
    const isStageGone = steps.length > 0 && !steps[request.currentStepIndex];
    return (
      <Notice
        tone="waiting"
        icon={isSentBack ? RotateCcw : Clock}
        title={isSentBack ? "Sent back for correction" : `Waiting for approval at ${stage}`}
        actions={actions}
      >
        {isSentBack ? <ReviewerSaid request={request} /> : null}
        <p>
          {isSentBack
            ? mustBeSentAgain(request)
              ? `It was changed since, so it has to be sent again: it then starts at ${steps[0]?.name ?? "the first stage"}.`
              : `It can be changed and sent again, which starts it at ${steps[0]?.name ?? "the first stage"}. ${stage} can also approve it as it is.`
            : `${isStageGone ? "" : `Stage ${request.currentStepIndex + 1} of ${steps.length}. `}Sent by ${request.requestedByName || "somebody"}${sentAt ? `, ${sentAt}` : ""}.`}
        </p>
        {isStageGone ? (
          <p className="font-medium">
            This stage was removed from the approval workflow, so nobody can act on it. Ask an administrator to put it
            back.
          </p>
        ) : request.assignees?.length ? (
          names.length ? <p className="break-words">With {names.join("; ")}</p> : null
        ) : (
          <p className="font-medium">
            Nobody is set to act on it. Ask an administrator to add an approver under Approval workflow.
          </p>
        )}
        {due ? <p className={due.isOverdue ? "font-medium text-rose-700" : undefined}>{due.text}</p> : null}
      </Notice>
    );
  }

  if (standing.kind === "rejected") {
    return (
      <Notice tone="refused" icon={XCircle} title="Issue approval was refused" actions={actions}>
        <ReviewerSaid request={standing.request} />
        <p>The order is still a draft. It can be sent for approval again.</p>
      </Notice>
    );
  }

  if (po.status === "Cancelled") {
    return (
      <Notice tone="closed" icon={Ban} title="This order was cancelled" actions={actions}>
        {po.cancelledReason ? <p className="whitespace-pre-line break-words">Reason: {po.cancelledReason}</p> : null}
      </Notice>
    );
  }

  if (po.status === "Received") {
    const grn = poStageTotals(progress ?? []).find((stage) => stage.key === "grn");
    const missing = grn ? grn.lineCount - grn.fullCount : 0;
    return (
      <Notice tone="done" icon={CheckCircle2} title="This order is closed as received" actions={actions}>
        {missing > 0 ? (
          <p>
            The site has not accepted {missing === 1 ? "1 item" : `${missing.toLocaleString("en-IN")} items`} in full on a
            GRN.
          </p>
        ) : null}
      </Notice>
    );
  }
  return null;
}

/* ── the figures ────────────────────────────────────────────────────────────────────────────── */

const DOT = { value: "#7c3aed", done: "#059669", moving: "#0284c7", idle: "#94a3b8", late: "#e11d48", over: "#d97706" };

const STANDING_WORDS: Record<PoIssueStanding["kind"], string> = {
  none: "Not sent",
  waiting: "Waiting",
  correction: "Sent back",
  rejected: "Refused",
};

export function PoRecordFigures({
  record: { po, boq, steps, progress },
  standing,
  today,
}: {
  record: PoRecord;
  standing: PoIssueStanding;
  /** `YYYY-MM-DD`. */
  today: string;
}) {
  const lines = progress ?? [];
  // A cancelled order still shows what had moved before it was cancelled.
  const showsSupply =
    lines.length > 0 && (po.status === "Issued" || po.status === "Received" || hasSupplyStarted(lines));
  const itemCount = po.items?.length ?? 0;
  const due = poDue(po, today);
  const value = poValue(po);

  const always = (
    <>
      <DprStat
        label="Order value"
        value={<span title={formatMoney(po.totalAmount)}>{formatRupees(po.totalAmount)}</span>}
        detail={
          value.hasTerms ? (
            <span title={`${payableLabel(value.gstPct)}: ${formatMoney(value.payable)}`}>
              {formatRupees(value.payable)} {value.gstPct === null ? "with charges" : "to pay with GST"}
            </span>
          ) : (
            `${itemCount.toLocaleString("en-IN")} item${itemCount === 1 ? "" : "s"}`
          )
        }
        accent={DOT.value}
      />
      <DprStat
        label="Delivery by"
        value={formatIsoDate(po.endDate)}
        detail={due.text || (po.endDate ? "planned" : "No end date")}
        accent={due.kind === "overdue" ? DOT.late : DOT.idle}
        valueClassName={due.kind === "overdue" ? "text-rose-700" : undefined}
      />
    </>
  );

  if (showsSupply) {
    return (
      <DprStatStrip label="How far this order has come" columns={8}>
        {always}
        {poStageTotals(lines).map((stage) => (
          <DprStat
            key={stage.key}
            label={stage.label}
            value={stage.lineCount ? `${stage.percent}%` : "—"}
            detail={
              !stage.lineCount
                ? "Not needed"
                : stage.waitingCount
                  ? `${stage.waitingCount.toLocaleString("en-IN")} waiting for a decision`
                  : `${stage.fullCount.toLocaleString("en-IN")} of ${stage.lineCount.toLocaleString("en-IN")} items in full`
            }
            accent={stage.percent === 100 ? DOT.done : stage.percent || stage.waitingCount ? DOT.moving : DOT.idle}
          />
        ))}
      </DprStatStrip>
    );
  }

  const budget = poBudget(po, boq);
  const hasBudget = budget.missing < itemCount;
  const against =
    budget.difference === 0
      ? "Ordered at budget"
      : `Ordered ${formatRupees(Math.abs(budget.difference))} ${budget.difference > 0 ? "above" : "below"}`;
  return (
    <DprStatStrip label="This order in figures">
      {always}
      <DprStat
        label="At budget prices"
        value={hasBudget ? <span title={formatMoney(budget.value)}>{formatRupees(budget.value)}</span> : "—"}
        detail={
          !hasBudget
            ? "No budget prices"
            : `${against}${budget.missing ? `, ${budget.missing.toLocaleString("en-IN")} without a budget price` : ""}`
        }
        accent={hasBudget && budget.difference > 0 ? DOT.over : DOT.idle}
      />
      {po.status === "Draft" ? (
        <DprStat
          label="Issue approval"
          value={steps.length || standing.request ? STANDING_WORDS[standing.kind] : "Not needed"}
          detail={
            standing.kind === "waiting" || standing.kind === "correction"
              ? `at ${standing.request.currentStepName || "review"}`
              : steps.length
                ? `${steps.length} stage${steps.length === 1 ? "" : "s"} to go through`
                : "No stages are set up"
          }
          accent={standing.kind === "none" ? DOT.idle : standing.kind === "rejected" ? DOT.late : DOT.over}
        />
      ) : (
        <DprStat
          label="Signed copy"
          value={po.approvedDocumentUrl ? "On file" : "Not on file"}
          detail={po.approvedDocumentUrl ? po.approvedDocumentName || "uploaded" : "none was uploaded"}
          accent={po.approvedDocumentUrl ? DOT.done : DOT.idle}
        />
      )}
    </DprStatStrip>
  );
}

/* ── its facts ──────────────────────────────────────────────────────────────────────────────── */

const LINK = "font-medium text-violet-700 underline-offset-4 hover:underline";

export function PoOrderFacts({
  record: { po, site },
  rfqHref,
  onChangeDates,
  className,
}: {
  record: PoRecord;
  /** Left out for somebody who cannot open RFQs. */
  rfqHref?: (rfqId: string) => string;
  /** Left out for somebody who cannot change the order. */
  onChangeDates?: () => void;
  className?: string;
}) {
  const { rfqs, indents } = poSources(po);
  return (
    <PoSection
      id="po-order-title"
      title="Order"
      className={className}
      actions={
        onChangeDates ? (
          <Button type="button" variant="outline" size="sm" onClick={onChangeDates}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Change delivery dates
          </Button>
        ) : null
      }
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <PoFact label="PO date">{formatIsoDate(po.poDate)}</PoFact>
        <PoFact label="Delivery from">{formatIsoDate(po.startDate)}</PoFact>
        <PoFact label="Delivery by">{formatIsoDate(po.endDate)}</PoFact>
        <PoFact label="Raised by">{po.createdByName}</PoFact>
        <PoFact label="Raised on">{formatMoment(po.createdAt)}</PoFact>
        <PoFact label="Last changed">{formatMoment(po.updatedAt)}</PoFact>
        {rfqs.length ? (
          <PoFact label={rfqs.length === 1 ? "From RFQ" : "From RFQs"} className="col-span-2 sm:col-span-1">
            <span className="flex flex-wrap gap-x-3 gap-y-1">
              {rfqs.map((rfq) =>
                rfqHref ? (
                  <Link key={rfq.id} href={rfqHref(rfq.id)} className={LINK}>
                    {rfq.number}
                  </Link>
                ) : (
                  <span key={rfq.id}>{rfq.number}</span>
                ),
              )}
            </span>
          </PoFact>
        ) : null}
        {indents.length ? (
          <PoFact label={indents.length === 1 ? "From indent" : "From indents"} className="col-span-2">
            {indents.join(", ")}
          </PoFact>
        ) : null}
        <PoFact label="Billed to GSTIN" className="col-span-2 sm:col-span-1">
          {po.billToGstin || <span className="font-normal text-muted-foreground">The one this project&apos;s bills go under</span>}
        </PoFact>
        <PoFact label="Deliver to" className="col-span-2">
          {po.deliverTo?.trim() ? (
            <span className="whitespace-pre-line">{po.deliverTo.trim()}</span>
          ) : site ? (
            `${site} (the project's site)`
          ) : null}
        </PoFact>
      </dl>
    </PoSection>
  );
}

export function PoVendorFacts({
  record: { po, vendor, vendorFailed },
  className,
}: {
  record: PoRecord;
  className?: string;
}) {
  const phone = vendor?.phone?.trim();
  const email = vendor?.email?.trim();
  return (
    <PoSection id="po-vendor-title" title="Vendor" className={className}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <PoFact label="Name" className="col-span-2">
          {vendor?.vendorName || po.vendorName}
        </PoFact>
        <PoFact label="Code">{vendor?.vendorCode || po.vendorCode}</PoFact>
        {vendor ? (
          <>
            <PoFact label="GSTIN">
              {vendor.gstin || <span className="font-medium text-amber-800">Not on record</span>}
            </PoFact>
            <PoFact label="Contact">{vendor.contactPerson}</PoFact>
            <PoFact label="Phone">
              {phone ? (
                <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={LINK}>
                  {phone}
                </a>
              ) : null}
            </PoFact>
            <PoFact label="Email" className="col-span-2">
              {email ? (
                <a href={`mailto:${email}`} className={cn(LINK, "break-all")}>
                  {email}
                </a>
              ) : null}
            </PoFact>
            <PoFact label="Address" className="col-span-2">
              {vendor.address ? <span className="whitespace-pre-line">{vendor.address}</span> : null}
            </PoFact>
          </>
        ) : null}
      </dl>
      {vendor ? null : (
        <p className="mt-3 text-sm text-amber-800">
          {vendorFailed
            ? "The vendor's GSTIN, contact and address could not be read. Reload the page to try again."
            : "This vendor is no longer in the vendor list, so its GSTIN, contact and address are not known."}
        </p>
      )}
    </PoSection>
  );
}

/** Every request to issue the order, newest first; or what issuing it takes when there is none. */
export function PoApprovalHistory({
  record: { po, steps, requests },
  className,
}: {
  record: PoRecord;
  className?: string;
}) {
  const acceptedReason = po.flowDownOverrideReason || po.commitmentOverrideReason;
  return (
    <PoSection id="po-approval-title" title="Issue approval" className={className}>
      {requests.length ? (
        <ol className="space-y-4">
          {requests.map((request, index) => (
            <li key={request.id} className={cn("space-y-2", index > 0 && "border-t border-border/60 pt-4")}>
              <StatusBadge
                status={poIssueStatusText(request)}
                tone={request.closedWithOrder ? "neutral" : pmStatusTone(request.status)}
              />
              <PoIssueRequestDetails request={request} />
            </li>
          ))}
        </ol>
      ) : po.status !== "Draft" ? (
        <p className="text-sm text-muted-foreground">
          {po.status === "Cancelled" ? "It was never sent for approval." : "No approval request is on record for this order."}
        </p>
      ) : steps.length ? (
        <>
          <p className="text-sm text-muted-foreground">Not sent yet. Before it is issued it goes through:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {steps.map((step) => (
              <li key={step.id} className="break-words">
                {step.name}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          No approval stages are set up, so the order is issued as soon as it is marked as issued.
        </p>
      )}
      {acceptedReason ? (
        <p className="mt-3 whitespace-pre-line break-words border-t border-border/60 pt-3 text-sm">
          Its exceptions were accepted by <span className="font-medium">{po.issueOverrideByName || "somebody"}</span>:{" "}
          {acceptedReason}
        </p>
      ) : null}
    </PoSection>
  );
}
