"use client";

/**
 * One MVAC in full: its facts, each item with what was put forward and what was accepted, the
 * observations, the files, and everything done to it. A stage page shows it before a decision; the
 * dialog shows it on its own, for a certificate that is with somebody else or already dealt with.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { History, Printer } from "lucide-react";
import { CLOSE_TABLE, TWO_LINE_HEAD } from "@/components/jmc/record-table";
import { RecordTrail } from "@/components/jmc/record-trail";
import { PM_DIALOG, PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { SupplyFileList } from "@/components/project-management/supply-document-files";
import { ClampedText } from "@/components/shared/clamped-text";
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
import { formatIsoDate } from "@/lib/iso-date";
import { formatMoment, readDue, waitingNames } from "@/lib/project-management-jmc-desk";
import {
  isMvacUnrecorded,
  mvacPlace,
  mvacPlaceText,
  type MvacDocLike,
} from "@/lib/project-management-mvac-dashboard";
import { acceptedEarlier } from "@/lib/project-management-mvac-lines";
import { mvacDocumentHref, mvacPrintHref } from "@/lib/project-management-mvac-module";
import { supplyPoLineKey, supplyRejectedQtyOf, type SupplyDocItem } from "@/lib/project-management-supply-ledger";
import { supplyAttachments, type SupplyRegisterRecord } from "@/lib/project-management-supply-register";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { WorkflowStepLike } from "@/lib/workflow-run-position";
import { cn } from "@/lib/utils";

/** A certificate's own fields as the module's readings take them: the run's are stored beside the rest. */
export const mvacRunOf = (record: SupplyRegisterRecord): MvacDocLike => record.doc as unknown as MvacDocLike;

type People = ReadonlyArray<{ id: string; name?: string; email?: string }>;

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2 sm:col-span-3")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

/** Where it is now, in a sentence, for the end of its trail. */
function whereNow(run: MvacDocLike, steps: readonly WorkflowStepLike[], people: People): string {
  const place = mvacPlace(run, steps);
  switch (place.kind) {
    case "stage": {
      const { names, unknown } = waitingNames(run.assignees, people);
      const who = [...names, ...(unknown ? ["somebody no longer listed"] : [])].join(", ");
      return `Now waiting at ${mvacPlaceText(place, steps)}, ${who ? `with ${who}` : "with nobody to act on it"}.`;
    }
    case "stranded":
      return "Now waiting at a stage that is no longer in the workflow, so it has to be assigned to another.";
    case "rejected":
      return "It holds its quantity until it is cancelled on the register.";
    case "draft":
      return "It is a draft: it holds no quantity and has not been raised.";
    case "cancelled":
      return "It was cancelled, and its quantity is free again.";
    default:
      return isMvacUnrecorded(run) ? "What was accepted is still to be recorded on the register." : "";
  }
}

export function MvacCertificateDetails({
  record,
  records,
  steps,
  people,
}: {
  record: SupplyRegisterRecord;
  /** The whole register, for what was accepted of the same items before. */
  records: readonly SupplyRegisterRecord[];
  steps: readonly WorkflowStepLike[];
  people: People;
}) {
  const { doc, items } = record;
  const run = mvacRunOf(record);
  const place = mvacPlace(run, steps);
  const earlier = useMemo(
    () => acceptedEarlier(record.doc, records.map((entry) => entry.doc), records.flatMap((entry) => entry.items)),
    [record, records],
  );
  const due = readDue(place.kind === "stage" ? run.deadline : null, new Date());
  const showsOrder = record.poNumbers.length > 1;
  const vendors = String(doc.meta?.vendors ?? "").trim();
  const files = supplyAttachments(doc);
  const observations = items.flatMap((item) =>
    (item.observations ?? []).map((observation) => ({ item, observation })),
  );
  const isDecided = (item: SupplyDocItem) => item.status === "Accepted" || item.status === "Rejected";
  const quantity = (value: number, className?: string) => (
    <span className={cn("tabular-nums", className)}>{formatQuantity(value)}</span>
  );

  const columns: PmListColumn<SupplyDocItem>[] = [
    {
      header: "Item",
      className: "min-w-[12rem]",
      mobile: "title",
      cell: (item) => <ClampedText text={item.itemDescription} className="font-medium" />,
    },
    ...(showsOrder
      ? [
          {
            header: "Purchase order",
            className: "whitespace-nowrap",
            cell: (item) => item.poNumber || "—",
          } satisfies PmListColumn<SupplyDocItem>,
        ]
      : []),
    { header: "Unit", cell: (item) => item.unit || "—" },
    {
      header: "Accepted earlier",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: (item) => quantity(earlier.get(supplyPoLineKey(item.poId, item.poLineId)) ?? 0),
    },
    {
      header: "Submitted",
      align: "right",
      cell: (item) => quantity(toNumber(item.presentedQty), "font-semibold"),
    },
    {
      header: "Accepted",
      align: "right",
      cell: (item) =>
        isDecided(item) ? quantity(toNumber(item.acceptedQty), "font-semibold text-emerald-700") : "Not recorded",
    },
    ...(items.some((item) => supplyRejectedQtyOf(item) > 0)
      ? [
          {
            header: "Not accepted",
            align: "right",
            headClassName: TWO_LINE_HEAD,
            cell: (item) => {
              const refused = supplyRejectedQtyOf(item);
              return refused > 0 ? quantity(refused, "text-rose-700") : "—";
            },
          } satisfies PmListColumn<SupplyDocItem>,
        ]
      : []),
    ...(items.some((item) => item.remarks?.trim())
      ? [
          {
            header: "Reason",
            className: "min-w-[10rem]",
            cell: (item) => <span className="break-words">{item.remarks?.trim() || "—"}</span>,
          } satisfies PmListColumn<SupplyDocItem>,
        ]
      : []),
  ];

  return (
    // Shown in dialogs, which stand outside the page: the mark brings the module's rules for phone cards.
    <div data-pm-theme="" className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Fact label="MVAC date">{formatIsoDate(doc.docDate)}</Fact>
        <Fact label="Status">
          <StatusBadge status={record.status} tone={isMvacUnrecorded(run) ? "warning" : undefined} />
        </Fact>
        <Fact label="Client representative">{String(doc.counterparty ?? "").trim() || "Not named"}</Fact>
        <Fact label="Vendor">{vendors || record.vendorName || "—"}</Fact>
        <Fact label={showsOrder ? "Purchase orders" : "Purchase order"}>{record.poNumbers.join(", ") || "—"}</Fact>
        <Fact label="Raised by">{doc.createdByName || "Not recorded"}</Fact>
        {due.date ? (
          <Fact label="Due">
            <span className={due.state === "overdue" ? "font-medium text-rose-700" : undefined}>
              {formatMoment(due.date)} ({due.text.toLowerCase()})
            </span>
          </Fact>
        ) : null}
        {record.decidedDate ? <Fact label="Accepted on">{formatIsoDate(record.decidedDate)}</Fact> : null}
        {doc.remarks?.trim() ? (
          <Fact label="Remarks" wide>
            <span className="whitespace-pre-wrap">{doc.remarks.trim()}</span>
          </Fact>
        ) : null}
      </dl>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          {items.length === 1 ? "1 item" : `${items.length.toLocaleString("en-IN")} items`}
        </h3>
        <PmDataList
          dense
          rows={items}
          columns={columns}
          tableClassName={CLOSE_TABLE}
          empty={<p className="p-4 text-sm text-muted-foreground">There is no item on this certificate.</p>}
        />
      </section>

      {observations.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Observations</h3>
          <ul className="space-y-1.5 text-sm">
            {observations.map(({ item, observation }) => (
              <li key={`${item.id}-${observation.punchId}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusBadge tone={observation.closed ? "success" : observation.severity === "Critical" ? "danger" : "warning"}>
                  {observation.severity}, {observation.closed ? "closed" : "open"}
                </StatusBadge>
                <span className="min-w-0 break-words">
                  {observation.description}
                  {items.length > 1 ? <span className="text-muted-foreground"> on {item.itemDescription}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {files.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Files</h3>
          <SupplyFileList files={files} />
        </section>
      ) : null}

      <section>
        <h3 className="mb-3 text-sm font-semibold">What has happened</h3>
        <RecordTrail logs={run.history} now={whereNow(run, steps, people) || undefined} />
      </section>
    </div>
  );
}

/** One certificate on its own. Mount it while it is open. */
export function MvacCertificateDialog({
  record,
  records,
  steps,
  people,
  mappingId,
  onClose,
}: {
  record: SupplyRegisterRecord;
  records: readonly SupplyRegisterRecord[];
  steps: readonly WorkflowStepLike[];
  people: People;
  mappingId: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={PM_DIALOG.contentTall}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">{record.docNumber}</DialogTitle>
          <DialogDescription className="line-clamp-2" title={record.itemLabel}>
            {record.itemLabel || "The certificate and what has happened to it."}
          </DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.bodyScroll, "relative")}>
          <MvacCertificateDetails record={record} records={records} steps={steps} people={people} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button asChild variant="outline">
            <Link href={mvacDocumentHref(mappingId, record.id)}>
              <History className="mr-2 h-4 w-4" aria-hidden="true" />
              Open in the register
            </Link>
          </Button>
          <Button asChild>
            <Link href={mvacPrintHref(mappingId, record.id)} target="_blank">
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              Print
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
