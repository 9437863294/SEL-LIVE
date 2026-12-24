"use client";

/**
 * Everything on record about one drawing, to read: where it stands, which copy to work from, every
 * submission with what the client said, the copies the vendor sent, the transmittals it went out on,
 * and who changed what. Open to anybody who may see the register; changing a drawing is the editor's
 * (`mdl-drawing-dialog.tsx`).
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, Eye, FileX2, Pencil, RotateCcw } from "lucide-react";
import { CourtBadge } from "@/components/master-drawing-list/mdl-ui";
import { CopyStateBadge, FileFamilyIcon, type ShownFile } from "@/components/project-management/mdl-file-preview";
import { useReturnFocus } from "@/components/project-management/mdl-form-kit";
import { MdlTransmittalHistory } from "@/components/project-management/mdl-transmittal-history";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { RecordActivity } from "@/components/shared/record-history";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthorization } from "@/hooks/useAuthorization";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { formatMdlDate, MDL_PERMISSION_RESOURCE, type MdlRevision } from "@/lib/mdl";
import { toDrawingRecord } from "@/lib/mdl-drawing-items";
import {
  drawingCopies,
  stageBeside,
  unitLabel,
  type CopyState,
  type RegisterItem,
  type RegisterUnit,
  type RoundCopy,
  type StoredFile,
} from "@/lib/project-management-mdl-register";
import type { DrawingRow } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

export type DrawingUnitRow = RegisterUnit<DrawingRow>;
export type DrawingItemRow = RegisterItem<DrawingRow>;

const daysWord = (days: number) => `${days.toLocaleString("en-IN")} day${days === 1 ? "" : "s"}`;

/** Whole days from one date to another; `null` when either is missing or not a date. */
function daysBetween(from: string | undefined, to: string | undefined): number | null {
  if (!from || !to) return null;
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** How long the client has had a round, or took over it. */
function clientTime(revision: MdlRevision, isLatest: boolean, today: string): string {
  const took = daysBetween(revision.submissionDate, revision.commentsDate);
  if (took !== null) return took === 0 ? "Same day" : daysWord(took);
  const open = isLatest && (!revision.status || revision.status === "Pending" || revision.status === "Under Review");
  const waiting = open ? daysBetween(revision.submissionDate, today) : null;
  return waiting !== null ? `${daysWord(waiting)} so far` : "—";
}

/** The open file of a drawing's copy, with what may be done with it. */
export function copyToShow(
  unit: Pick<DrawingUnitRow, "sub" | "title" | "item" | "status">,
  copy: { label: string; state: CopyState; file: StoredFile },
): ShownFile {
  return {
    ...copy.file,
    caption: `${copy.label} · ${unitLabel(unit)}`,
    state: copy.state,
    hasComments: unit.status === "Approved with Comments",
  };
}

/** What the client said of a round, and what its file may be used for: once, where that is the same word. */
export function RoundBadges({ status, copy }: { status: string | undefined; copy: Pick<RoundCopy, "state" | "file"> | undefined }) {
  const state = copy?.file ? copy.state : null;
  return (
    <>
      {status && !(status === "Rejected" && state === "rejected") ? (
        <StatusBadge status={status} tone={pmStatusTone(status)} />
      ) : null}
      {state ? <CopyStateBadge state={state} /> : null}
    </>
  );
}

/** A part of a record under its small heading. */
export function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        {title}
        {count !== undefined ? <span className="ml-1.5 font-semibold tabular-nums">({count})</span> : null}
      </h3>
      {children}
    </section>
  );
}

/** One thing on record, inside a `dl` of two columns and, from `sm`, three. */
export function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2 sm:col-span-3")}>
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm [overflow-wrap:anywhere]">{children || "—"}</dd>
    </div>
  );
}

function DetailsWindow({
  entry,
  unit,
  today,
  mappingId,
  projectId,
  onLeave,
  onOpenUnit,
  onOpenFile,
  onEdit,
  mayEdit,
}: {
  entry: DrawingItemRow;
  unit: DrawingUnitRow;
  today: string;
  mappingId: string;
  projectId: string;
  onLeave: () => void;
  onOpenUnit: (unit: DrawingUnitRow) => void;
  onOpenFile: (file: ShownFile) => void;
  onEdit?: (unit: DrawingUnitRow) => void;
  mayEdit: boolean;
}) {
  const returnFocus = useReturnFocus();
  const { can } = useAuthorization();
  const { sub, record } = unit;
  const isHolder = !sub && entry.subs.length > 0 && !entry.units.includes(entry.own);
  const status = isHolder ? entry.rollup.status : unit.status;
  const isOverdue = isHolder ? entry.rollup.overdue : unit.overdue;
  const copies = drawingCopies(record);
  const redo = sub?.recollectionRequested;
  const stage = isHolder ? null : stageBeside(unit);
  const purchaseOrders = unit.poNumbers.join(", ");

  return (
    <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")} onCloseAutoFocus={returnFocus}>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle className="leading-snug [overflow-wrap:anywhere] sm:pr-4">{unitLabel(unit)}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {[unit.slNo ? `BOQ SL No ${unit.slNo}` : "", sub ? unit.item : ""].filter(Boolean).join(" · ") || "Drawing"}
        </DialogDescription>
      </DialogHeader>

      <div className={cn(PM_DIALOG.bodyScroll, "space-y-5")}>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={status} tone={pmStatusTone(status)} />
          {stage ? <StatusBadge status={stage} tone={pmStatusTone(stage)} /> : null}
          {!isHolder && unit.court.court !== "closed" ? <CourtBadge record={toDrawingRecord(record)} today={today} /> : null}
          {isOverdue ? <StatusBadge status="Overdue" /> : null}
        </div>

        {redo ? (
          <p className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
            <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="[overflow-wrap:anywhere]">
              A fresh drawing was asked for from the vendor on {formatMdlDate(redo.requestedOn)}
              {redo.afterRound ? `, after ${redo.afterRound}` : ""}
              {redo.requestedByName ? `, by ${redo.requestedByName}` : ""}
              {redo.reason ? `: ${redo.reason}` : "."}
            </span>
          </p>
        ) : null}

        {!isHolder ? (
          copies.current ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5">
              <FileFamilyIcon name={copies.current.file.name} />
              <div className="min-w-0 flex-1 basis-[12rem]">
                <p className="truncate text-sm font-semibold" title={copies.current.file.name}>
                  {copies.current.file.name}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold">{copies.current.label}</span>
                  <CopyStateBadge state={copies.current.state} />
                </div>
              </div>
              <Button size="sm" onClick={() => onOpenFile(copyToShow(unit, copies.current!))}>
                <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open drawing
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 rounded-xl border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
              <FileX2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              No drawing file has been attached yet.
            </p>
          )
        ) : null}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          <Fact label="Doc No.">{unit.docNo}</Fact>
          <Fact label="Drawing No.">{unit.drawingNo}</Fact>
          <Fact label="Assigned to">{sub ? unit.assigneeName || "Unassigned" : ""}</Fact>
          <Fact label="Planned start">{formatMdlDate(isHolder ? entry.rollup.plannedStartDate : unit.plannedStartDate)}</Fact>
          <Fact label="Planned end">
            <span className={cn(isOverdue && "font-semibold text-rose-600")}>
              {formatMdlDate(isHolder ? entry.rollup.plannedEndDate : unit.plannedEndDate)}
            </span>
          </Fact>
          <Fact label="Approved on">{formatMdlDate(isHolder ? entry.rollup.approveDate : unit.approveDate)}</Fact>
          <Fact label="First submitted">
            {formatMdlDate(isHolder ? entry.firstSubmittedOn : unit.firstSubmittedOn)}
          </Fact>
          <Fact label="Purchase order">{purchaseOrders}</Fact>
          <Fact label="Vendor">{unit.vendorNames.join(", ")}</Fact>
          {unit.remark ? (
            <Fact label="Remark" wide>
              <span className="whitespace-pre-line">{unit.remark}</span>
            </Fact>
          ) : null}
        </dl>

        {!sub && entry.subs.length ? (
          <Section title="Drawings of this item" count={entry.subs.length}>
            <ul className="divide-y rounded-xl border border-border/60">
              {entry.subs.map((child) => (
                <li key={child.id}>
                  <button
                    type="button"
                    onClick={() => onOpenUnit(child)}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{unitLabel(child)}</span>
                    {child.overdue ? <StatusBadge status="Overdue" className="shrink-0" /> : null}
                    <StatusBadge status={child.status} tone={pmStatusTone(child.status)} className="shrink-0" />
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {!isHolder ? (
          <Section title="Submissions to the client" count={copies.rounds.length}>
            {copies.rounds.length ? (
              <ol className="space-y-2">
                {copies.rounds.map((copy, index) => (
                  <li key={copy.round} className="rounded-xl border border-border/60 p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-sm font-bold">{copy.round}</span>
                      <RoundBadges status={copy.revision.status} copy={copy} />
                      {copy.file ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="ml-auto"
                          aria-label={`Open the ${copy.round} drawing`}
                          onClick={() => onOpenFile(copyToShow(unit, { label: copy.round, state: copy.state, file: copy.file! }))}
                        >
                          <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
                        </Button>
                      ) : (
                        <span className="ml-auto text-xs text-muted-foreground">No file attached</span>
                      )}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                      <Fact label="Submitted on">{formatMdlDate(copy.revision.submissionDate)}</Fact>
                      <Fact label="Comments received on">{formatMdlDate(copy.revision.commentsDate)}</Fact>
                      <Fact label="Time with the client">{clientTime(copy.revision, index === 0, today)}</Fact>
                    </dl>
                    {copy.revision.comments ? (
                      <p className="mt-2 whitespace-pre-line rounded-lg bg-muted/50 px-2.5 py-2 text-sm [overflow-wrap:anywhere]">
                        {copy.revision.comments}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing has been submitted to the client yet.</p>
            )}
          </Section>
        ) : null}

        {sub ? (
          <Section title="Received from the vendor" count={copies.vendor.length}>
            {copies.vendor.length ? (
              <ol className="space-y-2">
                {copies.vendor.map((copy) => (
                  <li key={copy.number} className="rounded-xl border border-border/60 p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-sm font-bold">Copy {copy.number}</span>
                      {copy.file ? <CopyStateBadge state={copy.state} /> : null}
                      {copy.file ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="ml-auto"
                          aria-label={`Open vendor copy ${copy.number}`}
                          onClick={() =>
                            onOpenFile(copyToShow(unit, { label: `Vendor copy ${copy.number}`, state: copy.state, file: copy.file! }))
                          }
                        >
                          <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
                        </Button>
                      ) : (
                        <span className="ml-auto text-xs text-muted-foreground">No file attached</span>
                      )}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                      <Fact label="Received on">{formatMdlDate(copy.collection.receivedOn)}</Fact>
                      <Fact label="From">{copy.collection.vendorName}</Fact>
                      <Fact label="Recorded by">{copy.collection.receivedByName}</Fact>
                      {copy.collection.afterRound ? <Fact label="Fresh copy after">{copy.collection.afterRound}</Fact> : null}
                      {copy.collection.remark ? (
                        <Fact label="Remark" wide>
                          {copy.collection.remark}
                        </Fact>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">
                Nothing yet.
                {onEdit ? (
                  <>
                    {" "}
                    The vendor’s copy is recorded on the{" "}
                    <Link
                      href={`/project-management/drawing?project=${encodeURIComponent(mappingId)}`}
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      Drawing page
                    </Link>
                    .
                  </>
                ) : null}
              </p>
            )}
          </Section>
        ) : null}

        {/* The Drawing page opens this record too, for people who may not see the register. */}
        {!isHolder && can("View", MDL_PERMISSION_RESOURCE) ? (
          <Section title="Transmittals">
            <MdlTransmittalHistory projectId={projectId} mappingId={mappingId} drawingId={unit.id} onLeave={onLeave} />
          </Section>
        ) : null}

        <RecordActivity
          key={unit.id}
          recordId={unit.id}
          module={ACTIVITY_MODULES.PROJECT_MANAGEMENT}
          sectionClassName="border-t pt-3"
        />
      </div>

      <DialogFooter className={PM_DIALOG.footer}>
        <DialogClose asChild>
          <Button variant="outline" className="only:col-span-2">Close</Button>
        </DialogClose>
        {mayEdit && onEdit ? (
          <Button onClick={() => onEdit(unit)}>
            <Pencil className="mr-2 h-4 w-4" aria-hidden="true" /> Edit
          </Button>
        ) : null}
      </DialogFooter>
    </DialogContent>
  );
}

/** One per page. `unit` says which drawing is open; the page finds its item. */
export function MdlDrawingDetails({
  entry,
  unit,
  onClose,
  ...rest
}: {
  entry: DrawingItemRow | null;
  unit: DrawingUnitRow | null;
  today: string;
  mappingId: string;
  /** The ERP project, which its transmittals are under. */
  projectId: string;
  onClose: () => void;
  onOpenUnit: (unit: DrawingUnitRow) => void;
  onOpenFile: (file: ShownFile) => void;
  /** Left out on a page that does not edit the register. */
  onEdit?: (unit: DrawingUnitRow) => void;
  mayEdit: boolean;
}) {
  const isOpen = entry !== null && unit !== null;
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      {isOpen ? <DetailsWindow key={unit.id} entry={entry} unit={unit} onLeave={onClose} {...rest} /> : null}
    </Dialog>
  );
}
