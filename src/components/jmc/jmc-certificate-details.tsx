"use client";

/**
 * One JMC in full: what it is worth and what the client has certified of it, the stages it has been
 * through, each item, its papers, and everything done to it. A stage page shows it beside the
 * decision; the dialog shows it on its own, from the log.
 */

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { collection, getDocs } from "firebase/firestore";
import { Check, ExternalLink, Printer, X } from "lucide-react";
import { CLOSE_TABLE, TWO_LINE_HEAD } from "@/components/jmc/record-table";
import { RecordTrail } from "@/components/jmc/record-trail";
import {
  PM_DIALOG,
  PmDataList,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { ClampedText } from "@/components/shared/clamped-text";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { db } from "@/lib/firebase";
import type { JmcWorkflowStepLike } from "@/lib/project-management-jmc-dashboard";
import {
  formatDay,
  formatMoment,
  fromServer,
  readDue,
  waitingNames,
} from "@/lib/project-management-jmc-desk";
import {
  isJmcLeftUncertified,
  jmcBoqLines,
  jmcFiles,
  jmcLineTotals,
  jmcMoney,
  jmcScopeKey,
  jmcScopeText,
  jmcTrack,
  type JmcLine,
  type JmcRecord,
  type JmcTrackState,
  type JmcTrackStep,
} from "@/lib/project-management-jmc-register";
import { plural, unitTotalText } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

type People = ReadonlyArray<{ id: string; name?: string; email?: string }>;

/* ── Its run ────────────────────────────────────────────────────────────────────────────────── */

const TRACK_DOT: Record<JmcTrackState, string> = {
  done: "border-emerald-600 bg-emerald-600 text-white",
  now: "border-amber-600 bg-amber-50 text-amber-800",
  stopped: "border-rose-600 bg-rose-600 text-white",
  skipped: "border-border bg-muted text-muted-foreground",
  ahead: "border-border bg-card text-muted-foreground",
};

const TRACK_BAR: Record<JmcTrackState, string> = {
  done: "bg-emerald-600",
  now: "bg-amber-500",
  stopped: "bg-rose-600",
  skipped: "bg-slate-300",
  ahead: "bg-muted",
};

function trackText({ state, at }: JmcTrackStep): string {
  switch (state) {
    case "done":
      return at ? formatDay(at) : "Approved";
    case "now":
      return "Waiting now";
    case "stopped":
      return at ? `Rejected ${formatDay(at)}` : "Rejected";
    case "skipped":
      return "No approval on record";
    default:
      return "Not reached";
  }
}

/** The stages with the day each was approved: across on a desktop, down on a phone. */
export function JmcStageTrack({
  record,
  steps,
}: {
  record: JmcRecord;
  steps: readonly JmcWorkflowStepLike[];
}) {
  const track: JmcTrackStep[] = [
    { id: "raised", name: "Raised", state: "done", at: record.raisedAt ?? record.date },
    ...jmcTrack(record, steps),
  ];
  return (
    <ol
      aria-label={`Stages of JMC ${record.jmcNo}`}
      className="isolate flex flex-col gap-2 sm:grid sm:gap-0"
      style={{ gridTemplateColumns: `repeat(${track.length}, minmax(0, 1fr))` }}
    >
      {track.map((step, index) => (
        // Two stages may share an id only in a workflow edited by hand, so the position is in the key.
        <li
          key={`${index}-${step.id}`}
          className="relative flex min-w-0 items-center gap-2.5 sm:flex-col sm:gap-1 sm:text-center"
        >
          {index > 0 ? (
            <span
              aria-hidden="true"
              className={cn(
                "absolute right-1/2 top-[13px] hidden h-0.5 w-full sm:block",
                step.state === "ahead" ? "bg-border" : "bg-emerald-600",
              )}
            />
          ) : null}
          <span
            aria-hidden="true"
            className={cn(
              "relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-semibold tabular-nums",
              TRACK_DOT[step.state],
            )}
          >
            {step.state === "done" ? (
              <Check className="h-3.5 w-3.5" />
            ) : step.state === "stopped" ? (
              <X className="h-3.5 w-3.5" />
            ) : (
              index + 1
            )}
          </span>
          <span className="min-w-0 sm:w-full sm:px-1">
            <span className="block break-words text-xs font-medium">{step.name}</span>
            <span
              className={cn(
                "block text-xs",
                step.state === "now"
                  ? "text-amber-700"
                  : step.state === "stopped"
                    ? "text-rose-700"
                    : "text-muted-foreground",
              )}
            >
              {trackText(step)}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** How far through its stages a certificate is, small enough for a cell that names the stage. */
export function JmcStageBar({
  record,
  steps,
}: {
  record: JmcRecord;
  steps: readonly JmcWorkflowStepLike[];
}) {
  if (!steps.length) return null;
  return (
    <span className="mt-1 flex h-1 w-full min-w-[5rem] gap-0.5" aria-hidden="true">
      {jmcTrack(record, steps).map((step, index) => (
        <span key={`${index}-${step.id}`} className={cn("min-w-1 flex-1 rounded-full", TRACK_BAR[step.state])} />
      ))}
    </span>
  );
}

/* ── The certificate ────────────────────────────────────────────────────────────────────────── */

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

/** The people it waits for, or who it waits for when that is nobody. */
export function jmcHolders(record: JmcRecord, people: People): string {
  const { names, unknown } = waitingNames(record.entry.assignees, people);
  return [...names, ...(unknown ? [unknown === 1 ? "1 person no longer listed" : `${unknown} people no longer listed`] : [])].join(
    ", ",
  );
}

/** Where it is now, in a sentence, for the end of its trail. */
function whereNow(record: JmcRecord, people: People): string {
  switch (record.place.kind) {
    case "stage": {
      const holders = jmcHolders(record, people);
      return `Now waiting at ${record.stage}, ${holders ? `with ${holders}` : "with nobody to act on it"}.`;
    }
    case "removed":
      return "Now waiting at a stage that is no longer in the workflow, so it has to be assigned to another.";
    default:
      return "";
  }
}

/** The BOQ's own quantities, read only for a JMC raised before its lines kept them. */
function useBoqQuantities(projectId: string, isNeeded: boolean): ReadonlyMap<string, number> | null {
  const [loaded, setLoaded] = useState<{ projectId: string; byLine: Map<string, number> } | null>(null);
  useEffect(() => {
    if (!isNeeded || !projectId) return;
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await getDocs(collection(db, "projects", projectId, "boqItems")).then(fromServer);
        if (cancelled) return;
        const lines = jmcBoqLines(
          snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id })),
          [],
        );
        setLoaded({ projectId, byLine: new Map(lines.map((line) => [line.key, line.boqQty])) });
      } catch (error) {
        // The certificate stands without them: the column reads "—".
        console.error("The BOQ quantities could not be read:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, isNeeded]);
  return loaded?.projectId === projectId ? loaded.byLine : null;
}

interface LineRow extends JmcLine {
  id: string;
}

const quantity = (value: number, className?: string) => (
  <span className={cn("tabular-nums", className)}>{formatQuantity(value)}</span>
);
const money = (value: number) => <span className="tabular-nums">{jmcMoney(value)}</span>;

export function JmcCertificateDetails({
  record,
  steps,
  people,
  projectId,
  certifyNote = "They can still be entered from the JMC log, with a reason.",
}: {
  record: JmcRecord;
  steps: readonly JmcWorkflowStepLike[];
  people: People;
  /** The global project, for the BOQ quantities an old certificate does not carry. */
  projectId: string;
  /** Who can still enter the certified quantities a finished JMC lacks. */
  certifyNote?: string;
}) {
  const { lines, place } = record;
  const boqQuantities = useBoqQuantities(
    projectId,
    lines.some((line) => !line.boqQty),
  );
  const totals = jmcLineTotals(lines);
  const due = readDue(record.deadline, new Date());
  const files = jmcFiles(record.entry);
  const scopes = new Map(lines.map((line) => [jmcScopeKey(line), jmcScopeText(line)]));
  const notCertified = (line: JmcLine): number =>
    line.certifiedQty === null ? 0 : Math.max(0, line.executedQty - line.certifiedQty);

  // The quantities come first: beside a decision, all of them have to be in view.
  const columns: PmListColumn<LineRow>[] = [
    {
      header: "BOQ SL No",
      className: "min-w-[3.75rem] whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      mobile: "title",
      cell: (line) => line.boqSlNo || "—",
    },
    {
      header: "Description",
      className: "min-w-[10rem]",
      mobile: "title",
      cell: (line) => <ClampedText text={line.description} />,
    },
    { header: "Unit", cell: (line) => line.unit || "—" },
    {
      header: "BOQ qty",
      align: "right",
      cell: (line) => {
        const boqQty = line.boqQty || boqQuantities?.get(line.key) || 0;
        return boqQty ? quantity(boqQty) : "—";
      },
    },
    {
      header: "Certified before",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => quantity(line.certifiedBefore),
    },
    { header: "Executed", align: "right", cell: (line) => quantity(line.executedQty, "font-semibold") },
    {
      header: "Certified",
      align: "right",
      className: "whitespace-nowrap",
      cell: (line) =>
        line.certifiedQty === null ? "Not yet" : quantity(line.certifiedQty, "font-semibold text-emerald-700"),
    },
    ...(lines.some((line) => notCertified(line) > 0)
      ? [
          {
            header: "Not accepted",
            align: "right",
            headClassName: TWO_LINE_HEAD,
            cell: (line) => (notCertified(line) > 0 ? quantity(notCertified(line), "text-rose-700") : "—"),
          } satisfies PmListColumn<LineRow>,
        ]
      : []),
    {
      header: "Certified up to date",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => quantity(line.certifiedBefore + (line.certifiedQty ?? 0)),
    },
    { header: "Rate", align: "right", className: "whitespace-nowrap", cell: (line) => money(line.rate) },
    {
      header: "Executed amount",
      align: "right",
      className: "whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => money(line.amount),
    },
    {
      header: "Certified amount",
      align: "right",
      className: "whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => money(line.certifiedAmount),
    },
    ...(scopes.size > 1
      ? [{ header: "Scope", className: "min-w-[8rem]", cell: jmcScopeText } satisfies PmListColumn<LineRow>]
      : []),
    ...(lines.some((line) => line.erpSlNo)
      ? [
          {
            header: "ERP SL No",
            className: "whitespace-nowrap",
            headClassName: TWO_LINE_HEAD,
            cell: (line) => line.erpSlNo || "—",
          } satisfies PmListColumn<LineRow>,
        ]
      : []),
  ];

  return (
    // Shown in dialogs, which stand outside the page: the mark brings the module's rules for phone cards.
    <div data-pm-theme="" className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Fact label="JMC date">{formatDay(record.date)}</Fact>
        <Fact label="Status">
          <StatusBadge status={record.status} />
        </Fact>
        <Fact label="Work order">{record.woNo || "—"}</Fact>
        <Fact label="Raised by">{record.raisedBy || "Not recorded"}</Fact>
        <Fact label="JMC value">
          <b className="font-semibold tabular-nums">{jmcMoney(record.value)}</b>
        </Fact>
        <Fact label="Certified value">
          <b className="font-semibold tabular-nums">{jmcMoney(record.certified)}</b>
          {record.certifiedPct !== null ? (
            <span className="tabular-nums text-muted-foreground"> ({record.certifiedPct}%)</span>
          ) : null}
        </Fact>
        {place.kind === "stage" ? (
          <>
            <Fact label="With">
              {jmcHolders(record, people) || <span className="font-medium text-rose-700">Nobody</span>}
            </Fact>
            <Fact label="Due">
              <span className={due.state === "overdue" ? "font-medium text-rose-700" : undefined}>
                {due.date ? `${formatMoment(due.date)} (${due.text.toLowerCase()})` : due.text}
              </span>
            </Fact>
          </>
        ) : null}
      </dl>

      {isJmcLeftUncertified(record) ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This JMC is through every stage, but{" "}
          {totals.uncertified === lines.length
            ? "no certified quantity was entered on it"
            : `${totals.uncertified} of its ${lines.length} items ${totals.uncertified === 1 ? "has" : "have"} no certified quantity`}
          . What has none counts as not certified. {certifyNote}
        </p>
      ) : null}

      {steps.length ? (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Stages</h3>
          <JmcStageTrack record={record} steps={steps} />
        </section>
      ) : null}

      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          {plural(lines.length, "item")}
          <InfoTip label="About the quantities" className="hr-inline-action">
            Executed is what the site measured; certified is what the client agreed to. The BOQ quantity and what was
            certified before are as they were on the day this JMC was raised.
          </InfoTip>
        </h3>
        <PmDataList
          dense
          rows={lines.map((line, index): LineRow => ({ ...line, id: String(index) }))}
          columns={columns}
          tableClassName={CLOSE_TABLE}
          empty={<p className="p-4 text-sm text-muted-foreground">There is no item on this JMC.</p>}
          foot={
            <PmTableFoot
              left={`Executed: ${unitTotalText(totals.executed)}`}
              right={`Certified: ${totals.certified.length ? unitTotalText(totals.certified) : "nothing yet"}`}
            />
          }
        />
      </section>

      {files.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Files</h3>
          <ul className="space-y-1.5 text-sm">
            {files.map((file) => (
              <li key={file.url}>
                <a
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-1.5 py-1 font-medium text-violet-700 underline-offset-2 hover:underline"
                >
                  <span className="truncate">{file.name}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sr-only">Opens in another tab</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h3 className="mb-3 text-sm font-semibold">What has happened</h3>
        <RecordTrail logs={record.entry.history} now={whereNow(record, people) || undefined} />
      </section>
    </div>
  );
}

/** One certificate on its own. Mount it while it is open. */
export function JmcCertificateDialog({
  record,
  steps,
  people,
  projectId,
  printHref,
  certifyNote,
  action,
  onClose,
}: {
  record: JmcRecord;
  steps: readonly JmcWorkflowStepLike[];
  people: People;
  projectId: string;
  /** Empty when there is nothing to print it with. */
  printHref: string;
  certifyNote?: string;
  /** What this person can do about it from here. */
  action?: { label: string; onSelect: () => void };
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={cn(PM_DIALOG.contentTall, "xl:max-w-6xl")}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">{record.jmcNo || "JMC without a number"}</DialogTitle>
          <DialogDescription className="sr-only">
            The JMC, its items and what has happened to it.
          </DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.bodyScroll, "relative")}>
          <JmcCertificateDetails
            record={record}
            steps={steps}
            people={people}
            projectId={projectId}
            certifyNote={certifyNote}
          />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" className="only:col-span-2" onClick={onClose}>
            Close
          </Button>
          {printHref ? (
            <Button asChild variant={action ? "outline" : "default"}>
              <Link href={printHref} target="_blank">
                <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                Print
              </Link>
            </Button>
          ) : null}
          {action ? (
            <Button type="button" className={printHref ? "max-sm:col-span-2" : undefined} onClick={action.onSelect}>
              {action.label}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
