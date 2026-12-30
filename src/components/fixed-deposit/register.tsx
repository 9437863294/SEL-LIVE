"use client";

/** Every fixed deposit, or only those something can be assigned from. */

import Link from "next/link";
import { useMemo, useState } from "react";
import { Download, FilePlus2, Send } from "lucide-react";
import {
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGLoading,
  DaysLeft,
  RefreshButton,
  downloadSheets,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import {
  FDFailed,
  FDStatus,
  LINK,
  Money,
  fdColumns,
  fdStatusOf,
  useFD,
  useFDAction,
  useFDRecords,
} from "@/components/fixed-deposit/fd-kit";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import {
  CLOSED_FD_STATUSES,
  FD_COLLECTIONS,
  daysUntil,
  fdFigures,
  fdStatusLabel,
  fdToday,
  formatFdCurrency,
  formatFdDate,
  toDate,
  toDateInput,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import { needsApproval } from "@/lib/fixed-deposit-config";
import { submitFixedDeposit } from "@/lib/fixed-deposit-service";

const DRAFTS = ["DRAFT", "RETURNED", "REJECTED"];
const NAMES = [FD_COLLECTIONS.deposits];
type Line = FixedDeposit & {
  figures: ReturnType<typeof fdFigures>;
  shown: string;
};
const time = (value: FixedDeposit["createdAt"]) => toDate(value)?.getTime() || 0;
const isOver = (row: Line) => CLOSED_FD_STATUSES.includes(row.figures.status);

export default function FixedDepositRegister({
  mode = "all",
}: {
  mode?: "all" | "available";
}) {
  const { actor, may, settings, waiting } = useFD();
  const free = mode === "available";
  const mayView = may("View", free ? "Available FDs" : "FD Register");
  const { rows, loading, failed, busy, reload } = useFDRecords(
    NAMES,
    !waiting && mayView,
  );
  const { run, working } = useFDAction(reload);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [bank, setBank] = useState("");
  const [project, setProject] = useState("");
  // Null until somebody chooses: the register then opens as Data Control says.
  const [chosen, setChosen] = useState<string | null>(null);

  const order = settings.data.registerOrder;
  const deposits = useMemo<Line[]>(
    () =>
      rows<FixedDeposit>(FD_COLLECTIONS.deposits)
        .map((fd) => ({ ...fd, figures: fdFigures(fd), shown: fdStatusOf(fd) }))
        .sort((a, b) =>
          order === "amount"
            ? b.principalAmount - a.principalAmount
            : order === "newest"
              ? time(b.createdAt) - time(a.createdAt)
              : // What runs out first; what is over comes after.
                Number(isOver(a)) - Number(isOver(b)) ||
                toDateInput(a.maturityDate).localeCompare(
                  toDateInput(b.maturityDate),
                ),
        ),
    [order, rows],
  );
  if (waiting) return <BGLoading />;
  if (!mayView)
    return <BGDenied what={free ? "see available FDs" : "see the FD register"} />;

  const status =
    chosen ?? (!free && settings.data.registerShows === "live" ? "LIVE" : "");
  const term = search.trim().toLowerCase();
  const scope = free
    ? deposits.filter((row) => row.figures.available > 0)
    : deposits;
  const shown = scope.filter(
    (row) =>
      (!bank || row.bankName === bank) &&
      (!project || row.projectName === project) &&
      (!status ||
        (status === "LIVE" ? row.figures.inForce : row.shown === status)) &&
      (!term ||
        `${row.referenceNumber} ${row.fdNumber} ${row.bankName} ${row.branchName || ""} ${row.holderName} ${row.projectName || ""}`
          .toLowerCase()
          .includes(term)),
  );
  const live = shown.filter((row) => row.figures.inForce);
  const drafts = deposits.filter((row) => DRAFTS.includes(row.shown)).length;
  const toSubmit = shown.filter((row) => DRAFTS.includes(row.shown));
  const approval = needsApproval(settings, "FD");
  /** One after another; one that is refused is named, and the rest go on. */
  const submitAll = async () => {
    const refused: string[] = [];
    for (const row of toSubmit)
      await submitFixedDeposit(row.id, actor).catch((error: unknown) =>
        refused.push(
          `${row.fdNumber}: ${error instanceof Error ? error.message : "not done"}`,
        ),
      );
    if (refused.length === toSubmit.length) throw new Error(refused[0]);
    return refused;
  };
  const sum = (list: Line[], of: (row: Line) => number) =>
    formatFdCurrency(list.reduce((total, row) => total + Number(of(row) || 0), 0));
  const options = (values: Array<string | undefined>) =>
    ([...new Set(values.filter(Boolean))] as string[])
      .sort()
      .map((value) => ({ value, label: value }));
  const high = settings.data.highValueAmount;
  const money = (row: Line, value: number) => (
    <Money value={value} currency={row.currency} />
  );

  const columns = fdColumns<Line>(settings.columns, "deposits", [
    {
      key: "number",
      header: "FD number",
      mobile: "title",
      cell: (row) => (
        <CellLink href={`/fixed-deposit/${row.id}`} className={LINK}>
          {row.fdNumber || row.referenceNumber}
        </CellLink>
      ),
    },
    { key: "reference", header: "Reference", cell: (row) => row.referenceNumber || "-" },
    { key: "bank", header: "Bank", cell: (row) => row.bankName || "-" },
    { key: "branch", header: "Branch", cell: (row) => row.branchName || "-" },
    { key: "holder", header: "Holder", cell: (row) => row.holderName || "-" },
    { key: "type", header: "Type", cell: (row) => fdStatusLabel(row.fdType) },
    { key: "purpose", header: "Purpose", cell: (row) => fdStatusLabel(row.purpose) },
    { key: "project", header: "Project", cell: (row) => row.projectName || "-" },
    { key: "principal", header: "Principal", align: "right", cell: (row) => money(row, row.principalAmount) },
    { key: "rate", header: "Rate %", align: "right", cell: (row) => row.interestRate ?? "-" },
    { key: "eligible", header: "Usable as margin", align: "right", cell: (row) => money(row, row.figures.eligible) },
    { key: "bg", header: "On BGs", align: "right", cell: (row) => money(row, row.figures.bg) },
    { key: "lc", header: "On LCs", align: "right", cell: (row) => money(row, row.figures.lc) },
    { key: "reserved", header: "Reserved", align: "right", className: "hidden 2xl:table-cell", cell: (row) => money(row, row.figures.reserved) },
    { key: "available", header: "Available", align: "right", cell: (row) => money(row, row.figures.available) },
    { key: "value", header: "Deposit date", cell: (row) => formatFdDate(row.valueDate) },
    { key: "maturity", header: "Maturity", cell: (row) => formatFdDate(row.maturityDate) },
    {
      key: "days",
      header: "Days left",
      align: "right",
      cell: (row) =>
        isOver(row) ? "-" : <DaysLeft date={toDateInput(row.maturityDate)} />,
    },
    { key: "maturityAmount", header: "Maturity amount", align: "right", cell: (row) => money(row, row.maturityAmount) },
    { key: "interest", header: "Interest received", align: "right", cell: (row) => money(row, Number(row.interestReceived || 0)) },
    { key: "addedBy", header: "Added by", cell: (row) => row.createdByName || "-" },
    {
      key: "status",
      header: "Status",
      mobile: "aside",
      cell: (row) => <FDStatus status={row.shown} />,
    },
    ...(free && may("Assign", "Available FDs") && may("View", "Assignments")
      ? [
          {
            key: "assign",
            header: "Action",
            align: "right" as const,
            className: BG_PINNED,
            mobile: "footer" as const,
            cell: (row: Line) => (
              <Button asChild size="sm" variant="outline">
                <Link href={`/fixed-deposit/${row.id}/assign`}>Assign</Link>
              </Button>
            ),
          },
        ]
      : []),
  ]);

  const exportAll = () =>
    downloadSheets(`fd-${free ? "available" : "register"}-${fdToday()}`, [
      {
        name: free ? "Available FDs" : "FD Register",
        columns: [
          ["reference", "Reference"], ["number", "FD Number"], ["bank", "Bank"], ["branch", "Branch"], ["holder", "Holder"],
          ["type", "Type"], ["purpose", "Purpose"], ["project", "Project"], ["currency", "Currency"], ["principal", "Principal"],
          ["rate", "Rate %"], ["eligible", "Usable as Margin"], ["bg", "On BGs"], ["lc", "On LCs"], ["reserved", "Reserved"],
          ["available", "Available"], ["value", "Deposit Date"], ["maturity", "Maturity Date"], ["amount", "Maturity Amount"],
          ["interest", "Interest Received"], ["status", "Status"],
        ],
        rows: shown.map((row) => ({
          reference: row.referenceNumber, number: row.fdNumber, bank: row.bankName, branch: row.branchName, holder: row.holderName,
          type: fdStatusLabel(row.fdType), purpose: fdStatusLabel(row.purpose), project: row.projectName, currency: row.currency, principal: row.principalAmount,
          rate: row.interestRate, eligible: row.figures.eligible, bg: row.figures.bg, lc: row.figures.lc, reserved: row.figures.reserved,
          available: row.figures.available, value: toDateInput(row.valueDate), maturity: toDateInput(row.maturityDate), amount: row.maturityAmount,
          interest: Number(row.interestReceived || 0), status: fdStatusLabel(row.shown),
        })),
      },
    ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={free ? "Available FDs" : "FD Register"}
        actions={
          <>
            {!free && may("Add", "FD Register") && (
              <Button asChild>
                <Link href="/fixed-deposit/new">
                  <FilePlus2 className="mr-2 h-4 w-4" />
                  New FD
                </Link>
              </Button>
            )}
            {may("Export", "FD Register") && (
              <Button variant="outline" onClick={() => void exportAll()}>
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
            )}
            {!free &&
              DRAFTS.includes(status) &&
              toSubmit.length > 0 &&
              may("Edit", "FD Register") && (
                <Button variant="outline" onClick={() => setSubmitting(true)}>
                  <Send className="mr-2 h-4 w-4" />
                  {approval ? "Send" : "Make Active"} ({toSubmit.length})
                </Button>
              )}
            <RefreshButton busy={busy} onClick={reload} />
          </>
        }
      />
      <ConfirmDialog
        open={submitting}
        onOpenChange={setSubmitting}
        title={
          approval
            ? `Send ${toSubmit.length} drafts for approval?`
            : `Make ${toSubmit.length} drafts active?`
        }
        description="Every draft in the list below, as it is filtered now."
        confirmLabel={approval ? "Send" : "Make Active"}
        loading={working}
        onConfirm={async () => {
          await run(submitAll, (refused) =>
            refused.length
              ? `Done, except ${refused.length}. ${refused[0]}`
              : "All done",
          );
          setSubmitting(false);
        }}
      />
      {failed ? (
        <FDFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              { label: "Active FDs", value: live.length },
              { label: "Principal", value: sum(live, (row) => row.principalAmount) },
              {
                label: "On BGs and LCs",
                value: sum(live, (row) => row.figures.bg + row.figures.lc),
              },
              {
                label: "Available",
                value: sum(live, (row) => row.figures.available),
              },
              free
                ? {
                    label: "Maturing in 30 days",
                    value: live.filter(
                      (row) => (daysUntil(row.maturityDate) ?? 99) <= 30,
                    ).length,
                  }
                : { label: "Drafts not submitted", value: drafts },
            ]}
          />
          <TableCard
            className={BG_LIST}
            title={free ? "Available FDs" : "Fixed deposits"}
            count={shown.length}
            total={scope.length}
            noun="FD"
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search number, bank, holder, project…",
                }}
                activeCount={[bank, project, chosen].filter(Boolean).length}
                onClear={() => {
                  setSearch("");
                  setBank("");
                  setProject("");
                  setChosen(null);
                }}
              >
                <SearchSelect
                  aria-label="Bank"
                  value={bank}
                  onChange={setBank}
                  emptyLabel="All banks"
                  options={options(scope.map((row) => row.bankName))}
                />
                <SearchSelect
                  aria-label="Project"
                  value={project}
                  onChange={setProject}
                  emptyLabel="All projects"
                  options={options(scope.map((row) => row.projectName))}
                />
                {!free && (
                  <SearchSelect
                    aria-label="Status"
                    value={status}
                    onChange={setChosen}
                    emptyLabel="All statuses"
                    options={[
                      { value: "LIVE", label: "All active FDs" },
                      ...options(scope.map((row) => row.shown)).map(
                        ({ value }) => ({ value, label: fdStatusLabel(value) }),
                      ),
                    ]}
                  />
                )}
              </FilterBar>
            }
            footer={
              high > 0 ? (
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 rounded-sm border border-amber-300 bg-amber-50"
                  />
                  {formatFdCurrency(high)} and more
                </span>
              ) : undefined
            }
          >
            <DataList
              frameless
              dense
              rows={shown}
              columns={columns}
              rowClassName={(row) =>
                high > 0 && row.principalAmount >= high ? "bg-amber-50" : undefined
              }
              cardHref={free ? undefined : (row) => `/fixed-deposit/${row.id}`}
              empty={
                <p className="p-8 text-center text-sm text-muted-foreground">
                  {scope.length
                    ? "No FD matches."
                    : free
                      ? "No FD has an amount available now."
                      : "No FD in the register yet."}
                </p>
              }
            />
          </TableCard>
        </>
      )}
    </div>
  );
}
