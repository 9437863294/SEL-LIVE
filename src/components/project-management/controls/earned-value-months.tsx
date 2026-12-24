"use client";

/**
 * The months whose figures were saved, and saving one. A saved month is the only way earned value is
 * known for a date gone by: the registers say what is done now and not when it was done. So a month
 * can be saved while it runs, or in the first days after it ends, and never later.
 */

import { useMemo, useState } from "react";
import { CalendarCheck, Loader2, Save } from "lucide-react";
import {
  FIGURES,
  SaveFailure,
  failureMessage,
  wholeRupees,
} from "@/components/project-management/controls/baseline-frame";
import { Segmented, formatDay } from "@/components/project-management/controls/controls-ui";
import type { EarnedValueData } from "@/components/project-management/controls/earned-value-data";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import {
  PM_DIALOG,
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { formatPeriodKey } from "@/lib/project-control-baseline";
import {
  SNAPSHOT_GRACE_DAYS,
  savedMonthRows,
  snapshotPeriods,
  type EvmSnapshotDraft,
  type SavedMonthRow,
} from "@/lib/project-control-earned-value";
import { formatEvmIndex } from "@/lib/project-control-evm";
import { cn } from "@/lib/utils";

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

export function SavedMonths({
  data: { snapshots, costs, settings, rights },
  onShow,
  onSave,
}: {
  data: EarnedValueData;
  /** Shows a month's figures at the top of the page. */
  onShow: (periodKey: string) => void;
  onSave: () => void;
}) {
  const verifiedOnly = settings.closeOnVerifiedProgress;
  const rows = useMemo(() => savedMonthRows(snapshots, costs, verifiedOnly), [costs, snapshots, verifiedOnly]);
  const paging = usePaging(rows);

  const columns: Array<PmListColumn<SavedMonthRow>> = [
    {
      header: "Month",
      cell: (month) => <span className="font-medium">{formatPeriodKey(month.periodKey)}</span>,
      mobile: "title",
      className: "whitespace-nowrap",
    },
    { header: "Read on", cell: (month) => formatDay(month.asOfDate), className: "whitespace-nowrap" },
    {
      header: "Measured against",
      cell: (month) => <span className="block whitespace-normal break-words">{month.baselineLabel || "—"}</span>,
      className: "min-w-[8rem]",
    },
    { header: "Planned value (₹)", cell: (month) => wholeRupees(month.pv), align: "right", className: FIGURES },
    { header: "Earned value (₹)", cell: (month) => wholeRupees(month.ev), align: "right", className: FIGURES },
    { header: "Verified of it (₹)", cell: (month) => wholeRupees(month.verifiedEv), align: "right", className: FIGURES },
    {
      header: "Actual cost (₹)",
      cell: (month) => (month.cost === undefined ? "—" : wholeRupees(month.cost)),
      align: "right",
      className: FIGURES,
    },
    { header: "SPI", cell: (month) => formatEvmIndex(month.spi), align: "right", className: "tabular-nums" },
    { header: "CPI", cell: (month) => formatEvmIndex(month.cpi), align: "right", className: "tabular-nums" },
    { header: "Saved by", cell: (month) => month.savedByName || "—" },
    {
      header: "Actions",
      cell: (month) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-9"
          aria-label={`Show the figures of ${formatPeriodKey(month.periodKey)}`}
          onClick={() => onShow(month.periodKey)}
        >
          Show
        </Button>
      ),
      align: "right",
      mobile: "footer",
    },
  ];

  return (
    <div className="space-y-3">
      {rows.length && rights.recordCost ? (
        <div className="flex justify-end">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onSave}>
            <Save className="mr-2 h-4 w-4" aria-hidden="true" />
            Save a month’s figures
          </Button>
        </div>
      ) : null}
      <PmDataList<SavedMonthRow>
        rows={paging.rows}
        columns={columns}
        dense
        empty={
          <PmEmptyState
            icon={CalendarCheck}
            title="No month has been saved"
            description="The registers only say what is done today. Save a month’s figures when it ends, and earned value has a history to show."
            action={
              rights.recordCost ? (
                <Button type="button" onClick={onSave}>
                  Save this month’s figures
                </Button>
              ) : undefined
            }
          />
        }
        foot={
          <PmTableFoot
            left={rows.length === 1 ? "1 month" : `${rows.length.toLocaleString("en-IN")} months`}
            right={verifiedOnly ? "SPI and CPI count verified work only" : "SPI and CPI count all earned value"}
          />
        }
      />
      <Pager {...paging.pager} />
    </div>
  );
}

/* ── Saving one ─────────────────────────────────────────────────────────────────────────────── */

const inRupees = (value: number | undefined): string => (value === undefined ? "—" : `₹${wholeRupees(value)}`);

export function SaveMonthDialog({
  open,
  data: { snapshots, recordMonth },
  today,
  snapshotFor,
  onOpenChange,
}: {
  open: boolean;
  data: EarnedValueData;
  today: string;
  /** Today's figures as a month's; `null` when nothing is measured. */
  snapshotFor: (periodKey: string) => EvmSnapshotDraft | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const periods = snapshotPeriods(snapshots, today);
  const [chosen, setChosen] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChosen(periods[0]);
      setFailure("");
    }
  }

  const periodKey = periods.includes(chosen) ? chosen : periods[0];
  const month = formatPeriodKey(periodKey);
  const draft = snapshotFor(periodKey);
  const saved = snapshots.find((entry) => entry.periodKey === periodKey);

  const save = async () => {
    if (!draft || isSaving) return;
    setIsSaving(true);
    setFailure("");
    try {
      await recordMonth({ snapshot: draft });
      toast({ title: "Month saved", description: `The figures of ${month} are saved as they stand today.` });
      onOpenChange(false);
    } catch (error) {
      setFailure(failureMessage(error, "Not saved. Check your connection and try again."));
    } finally {
      setIsSaving(false);
    }
  };

  const figures: Array<[name: string, now: number | undefined, before: number | undefined]> = [
    ["Total budget", draft?.bac, saved?.bac],
    ["Planned value", draft?.pv, saved?.pv],
    ["Earned value", draft?.ev, saved?.ev],
    ["Verified of it", draft?.verifiedEv, saved?.verifiedEv],
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => (isSaving && !next ? undefined : onOpenChange(next))}>
      <DialogContent className={PM_DIALOG.content} minimisable={false}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>{saved ? `Replace the figures of ${month}?` : "Save a month’s figures"}</DialogTitle>
          <DialogDescription>
            Planned and earned value are kept as they stand today. Cost is not: it is read from what is recorded for the
            month.
          </DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.body, "space-y-4")}>
          {periods.length > 1 ? (
            <FieldFrame
              id="save-month"
              label="Month"
              isGroup
              help={`A month can be saved while it runs, and until the ${SNAPSHOT_GRACE_DAYS}th of the next one. After that, what is done today would pass for what was done then.`}
            >
              {({ labelledBy }) => (
                <Segmented
                  id="save-month"
                  labelledBy={labelledBy}
                  value={periodKey}
                  options={[...periods].sort().map((period) => ({ value: period, label: formatPeriodKey(period) }))}
                  onChange={setChosen}
                  disabled={isSaving}
                />
              )}
            </FieldFrame>
          ) : null}
          {draft ? (
            <div className="overflow-x-auto rounded-xl border border-border/60">
              <table className="w-full text-sm">
                <caption className="sr-only">What is saved for {month}</caption>
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-semibold">
                      {month}
                    </th>
                    {saved ? (
                      <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                        Saved {formatDay(saved.asOfDate)}
                      </th>
                    ) : null}
                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                      Today
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {figures.map(([name, now, before]) => (
                    <tr key={name}>
                      <th scope="row" className="px-3 py-2 text-left font-normal">
                        {name}
                      </th>
                      {saved ? (
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                          {inRupees(before)}
                        </td>
                      ) : null}
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{inRupees(now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
              There is no earned value today, so there is nothing to save.
            </p>
          )}
          {saved && draft ? (
            <p className="text-sm text-amber-700">
              What was saved for {month} is replaced for good. {saved.savedByName ? `It was saved by ${saved.savedByName}.` : ""}
            </p>
          ) : null}
          <SaveFailure message={failure} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={saved ? "destructive" : "default"}
            disabled={isSaving || !draft}
            onClick={() => void save()}
          >
            {isSaving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {isSaving ? "Saving" : saved ? "Replace" : `Save ${month}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
