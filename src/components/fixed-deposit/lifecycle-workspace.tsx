"use client";

/** Releases, renewals, closures and replacements: what is under way, deciding it, and finishing it. */

import Link from "next/link";
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGLoading,
  RefreshButton,
  type KeyedColumn,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { FDDecisionButtons } from "@/components/fixed-deposit/fd-decisions";
import {
  FDFailed,
  FDStatus,
  LINK,
  Money,
  fdColumns,
  useFD,
  useFDAction,
  useFDRecords,
} from "@/components/fixed-deposit/fd-kit";
import {
  AskDialog,
  FinishDialog,
} from "@/components/fixed-deposit/lifecycle-dialogs";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FD_COLLECTIONS,
  fdStatusLabel,
  formatFdCurrency,
  formatFdDate,
  toDate,
  type FDApprovalRecord,
  type FDAssignment,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import type { FDStep } from "@/lib/fixed-deposit-config";
import { closureTypeLabel, decideFDRequest } from "@/lib/fixed-deposit-service";
import type { BankAccount } from "@/lib/types";

export type LifecycleKind =
  | "releases"
  | "renewals"
  | "closures"
  | "replacements";
const KIND = {
  releases: { title: "Assignment Releases", one: "Release", noun: "release", resource: "Releases", step: "RELEASE", end: "" },
  renewals: { title: "FD Renewals", one: "Renewal", noun: "renewal", resource: "Renewals", step: "RENEWAL", end: "Complete" },
  closures: { title: "FD Closures", one: "Closure", noun: "closure", resource: "Closures", step: "CLOSURE", end: "Complete" },
  replacements: { title: "FD Replacements", one: "Replacement", noun: "replacement", resource: "Replacements", step: "REPLACEMENT", end: "Complete" },
} as const satisfies Record<LifecycleKind, { step: FDStep; [key: string]: string }>;
const WAITING = ["PENDING_APPROVAL", "REQUESTED"];
/** Approved, and with the bank: it can be finished or withdrawn. */
const AT_BANK = ["SUBMITTED_TO_BANK", "BANK_CONFIRMED", "AMOUNT_RECEIVED", "APPROVED"];

export default function FDLifecycleWorkspace({
  kind,
  initialFdId,
  initialAssignmentId,
  embedded = false,
  onChanged,
}: {
  kind: LifecycleKind;
  /** Arriving from a deposit or an assignment: the form opens with it chosen. */
  initialFdId?: string;
  initialAssignmentId?: string;
  /** Under a tab of a page that has its own title. */
  embedded?: boolean;
  onChanged?: () => void;
}) {
  const { actor, may, settings, waiting } = useFD();
  const about = KIND[kind];
  const mayView =
    may("View", about.resource) || (embedded && may("View", "Assignments"));
  const mayAsk = may("Request", about.resource);
  const mayFinish = may("Complete", about.resource);
  const names = useMemo(
    () => [
      FD_COLLECTIONS.deposits,
      FD_COLLECTIONS.assignments,
      FD_COLLECTIONS.approvals,
      FD_COLLECTIONS[kind],
      ...(kind === "closures" ? ["=bankAccounts"] : []),
    ],
    [kind],
  );
  const records = useFDRecords(names, !waiting && mayView);
  const { rows, loading, failed, busy } = records;
  const reload = () => {
    records.reload();
    onChanged?.();
  };
  const { run, working } = useFDAction(reload);
  const [asking, setAsking] = useState(
    Boolean(initialFdId || initialAssignmentId),
  );
  const [finishing, setFinishing] = useState<Row | null>(null);
  const [withdrawing, setWithdrawing] = useState<Row | null>(null);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"open" | "all">("all");

  const requests = useMemo(
    () =>
      rows(FD_COLLECTIONS[kind]).sort(
        (a, b) =>
          (toDate(b.createdAt)?.getTime() || 0) -
          (toDate(a.createdAt)?.getTime() || 0),
      ),
    [kind, rows],
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what={`see FD ${about.noun}s`} />;

  const deposits = rows<FixedDeposit>(FD_COLLECTIONS.deposits);
  const assignments = rows<FDAssignment>(FD_COLLECTIONS.assignments);
  const approvals = rows<FDApprovalRecord>(FD_COLLECTIONS.approvals);
  const accounts = rows<BankAccount>("bankAccounts");
  const isWaiting = (row: Row) => WAITING.includes(String(row.status));
  const atBank = (row: Row) =>
    kind !== "releases" && AT_BANK.includes(String(row.status));
  const underWay = (row: Row) => isWaiting(row) || atBank(row);
  const number = (row: Row) => String(row.oldFdNumber || row.fdNumber || "");
  const term = search.trim().toLowerCase();
  const shown = requests.filter(
    (row) =>
      (show === "all" || underWay(row)) &&
      (!term ||
        `${number(row)} ${row.newFdNumber ?? ""} ${row.replacementFdNumber ?? ""} ${row.instrumentNumber ?? ""} ${row.createdByName ?? ""}`
          .toLowerCase()
          .includes(term)),
  );
  const amountOf = (row: Row) =>
    Number(
      row.releaseAmount ??
        row.renewalPrincipalAmount ??
        row.replacementAmount ??
        row.principalAmount ??
        0,
    );
  const instrumentOf = (row: Row) => {
    const assignment = assignments.find(
      (item) => item.id === row.oldAssignmentId,
    );
    return assignment
      ? `${assignment.instrumentType} ${assignment.instrumentNumber}`
      : "-";
  };
  const money = (value: unknown) => <Money value={value} />;

  const own: Record<LifecycleKind, KeyedColumn<Row>[]> = {
    releases: [
      { key: "kind", header: "BG or LC", cell: (row) => row.instrumentType },
      { key: "instrument", header: "Number", cell: (row) => row.instrumentNumber || "-" },
      { key: "amount", header: "Amount", align: "right", cell: (row) => money(row.releaseAmount) },
      { key: "type", header: "Full or partial", cell: (row) => fdStatusLabel(row.releaseType) },
      { key: "date", header: "Release date", cell: (row) => formatFdDate(row.effectiveReleaseDate) },
      {
        key: "reference",
        header: "Bank reference",
        cell: (row) =>
          row.bankConfirmationReference ||
          (row.authorizedOverride ? "None: an exception" : "-"),
      },
      { key: "reason", header: "Reason", cell: (row) => row.reason || "-" },
    ],
    renewals: [
      {
        key: "new",
        header: "New FD number",
        cell: (row) =>
          row.newFdId ? (
            <CellLink href={`/fixed-deposit/${row.newFdId}`} className={LINK}>
              {row.newFdNumber}
            </CellLink>
          ) : (
            row.newFdNumber || "-"
          ),
      },
      { key: "principal", header: "New principal", align: "right", cell: (row) => money(row.renewalPrincipalAmount) },
      { key: "rate", header: "New rate %", align: "right", cell: (row) => row.newInterestRate ?? "-" },
      { key: "maturity", header: "New maturity", cell: (row) => formatFdDate(row.newMaturityDate) },
      { key: "maturityAmount", header: "New maturity amount", align: "right", cell: (row) => money(row.newMaturityAmount) },
      { key: "carry", header: "Assignments", cell: (row) => (row.assignmentsTransferred ? "Carried over" : "None") },
      { key: "reason", header: "Reason", cell: (row) => row.renewalReason || "-" },
      { key: "reference", header: "Bank reference", cell: (row) => row.bankConfirmationReference || "-" },
    ],
    closures: [
      { key: "type", header: "Kind", cell: (row) => closureTypeLabel(String(row.closureType)) },
      { key: "date", header: "Closing date", cell: (row) => formatFdDate(row.actualClosureDate || row.proposedClosureDate) },
      { key: "principal", header: "Principal", align: "right", cell: (row) => money(row.principalAmount) },
      { key: "interest", header: "Interest", align: "right", cell: (row) => money(row.actualInterest) },
      { key: "net", header: "Net proceeds", align: "right", cell: (row) => money(row.netProceeds) },
      { key: "loss", header: "Less than expected", align: "right", cell: (row) => money(row.financialLoss) },
      {
        key: "account",
        header: "Paid into",
        cell: (row) =>
          row.creditAccountName ||
          accounts.find((entry) => entry.id === row.creditAccountId)?.bankName ||
          row.creditAccountId ||
          "-",
      },
      { key: "reason", header: "Reason", cell: (row) => row.remarks || "-" },
      { key: "reference", header: "Bank reference", cell: (row) => row.bankReference || "-" },
    ],
    replacements: [
      {
        key: "new",
        header: "New FD",
        cell: (row) => (
          <CellLink href={`/fixed-deposit/${row.replacementFdId}`} className={LINK}>
            {row.replacementFdNumber}
          </CellLink>
        ),
      },
      { key: "instrument", header: "BG or LC", cell: instrumentOf },
      { key: "amount", header: "Amount", align: "right", cell: (row) => money(row.replacementAmount) },
      { key: "reason", header: "Reason", cell: (row) => row.reason || "-" },
      { key: "reference", header: "Bank reference", cell: (row) => row.bankConfirmationReference || "-" },
    ],
  };
  const columns = fdColumns<Row>(settings.columns, kind, [
    {
      key: "fd",
      header: "FD number",
      mobile: "title",
      cell: (row) => (
        <CellLink href={`/fixed-deposit/${row.oldFdId || row.fdId}`} className={LINK}>
          {number(row)}
        </CellLink>
      ),
    },
    ...own[kind],
    { key: "by", header: "Asked by", cell: (row) => row.createdByName || "-" },
    {
      key: "status",
      header: "Status",
      mobile: "aside",
      cell: (row) => (
        <FDStatus
          status={
            kind === "replacements" && row.status === "APPROVED"
              ? "SUBMITTED_TO_BANK"
              : row.status
          }
        />
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "right",
      className: BG_PINNED,
      mobile: "footer",
      cell: (row) => (
        <span className="inline-flex flex-wrap justify-end gap-1.5">
          {isWaiting(row) && (
            <FDDecisionButtons
              compact
              onDone={reload}
              request={{
                step: about.step,
                recordId: row.id,
                createdBy: row.createdBy,
                approval: approvals.find(
                  (entry) =>
                    entry.id === row.approvalId && entry.status === "PENDING",
                ),
                summary: `${formatFdCurrency(amountOf(row))}, FD ${number(row)}`,
              }}
            />
          )}
          {atBank(row) && mayFinish && (
            <Button size="sm" onClick={() => setFinishing(row)}>
              {about.end}
            </Button>
          )}
          {atBank(row) && (mayFinish || row.createdBy === actor.userId) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setWithdrawing(row)}
            >
              Withdraw
            </Button>
          )}
        </span>
      ),
    },
  ]);

  const actions = (
    <>
      {mayAsk && (
        <Button onClick={() => setAsking(true)}>
          <Plus className="mr-2 h-4 w-4" />
          New {about.one}
        </Button>
      )}
      <RefreshButton busy={busy} onClick={reload} />
    </>
  );
  return (
    <div className="space-y-4">
      {embedded ? (
        <div className="flex flex-wrap justify-end gap-2">{actions}</div>
      ) : (
        <PageHeader
          title={about.title}
          backHref={
            initialFdId
              ? `/fixed-deposit/${initialFdId}`
              : kind === "replacements"
                ? "/fixed-deposit/assignments"
                : undefined
          }
          backLabel={initialFdId ? "Back to the FD" : "Back to assignments"}
          actions={actions}
        />
      )}
      {failed ? (
        <FDFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              {
                label: "Waiting for approval",
                value: requests.filter(isWaiting).length,
              },
              ...(kind === "releases"
                ? []
                : [{ label: "At the bank", value: requests.filter(atBank).length }]),
              {
                label: kind === "releases" ? "Amount waiting" : "Amount under way",
                value: formatFdCurrency(
                  requests
                    .filter(underWay)
                    .reduce((sum, row) => sum + amountOf(row), 0),
                ),
              },
              {
                label: "Done",
                value: requests.filter((row) =>
                  ["COMPLETED", "RENEWED"].includes(String(row.status)),
                ).length,
              },
            ]}
          />
          <TableCard
            className={BG_LIST}
            title={`${about.one}s`}
            count={shown.length}
            total={requests.length}
            noun={about.noun}
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search FD number, person…",
                }}
              >
                <Select
                  value={show}
                  onValueChange={(value) => setShow(value as typeof show)}
                >
                  <SelectTrigger aria-label="Show">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="open">Under way</SelectItem>
                  </SelectContent>
                </Select>
              </FilterBar>
            }
          >
            <DataList
              frameless
              dense
              rows={shown}
              columns={columns}
              empty={
                <p className="p-8 text-center text-sm text-muted-foreground">
                  {requests.length
                    ? `No ${about.noun} matches.`
                    : `No ${about.noun} yet.`}
                </p>
              }
            />
          </TableCard>
        </>
      )}
      {asking && mayAsk && !loading && !failed && (
        <AskDialog
          kind={kind}
          deposits={deposits}
          assignments={assignments}
          accounts={accounts}
          initialFdId={initialFdId}
          initialAssignmentId={initialAssignmentId}
          onClose={() => setAsking(false)}
          onDone={reload}
        />
      )}
      {asking && !mayAsk && (initialFdId || initialAssignmentId) && (
        <p className="text-sm text-muted-foreground">
          You may see {about.noun}s, but not ask for one.{" "}
          <Link className="underline" href="/fixed-deposit/register">
            Back to the FD register
          </Link>
        </p>
      )}
      {finishing && (
        <FinishDialog
          kind={kind}
          row={finishing}
          onClose={() => setFinishing(null)}
          onDone={reload}
        />
      )}
      <ConfirmDialog
        open={Boolean(withdrawing)}
        onOpenChange={(open) => !open && setWithdrawing(null)}
        title={`Withdraw this ${about.noun}?`}
        description={
          kind === "replacements"
            ? `FD ${withdrawing ? number(withdrawing) : ""} stays where it is assigned.`
            : `FD ${withdrawing ? number(withdrawing) : ""} goes back to being active.`
        }
        confirmLabel="Withdraw"
        loading={working}
        onConfirm={async () => {
          if (
            withdrawing &&
            (await run(
              () =>
                decideFDRequest(about.step, withdrawing.id, "WITHDRAW", "", actor, { forOthers: mayFinish }),
              `${about.one} withdrawn`,
            ))
          )
            setWithdrawing(null);
        }}
      />
    </div>
  );
}
