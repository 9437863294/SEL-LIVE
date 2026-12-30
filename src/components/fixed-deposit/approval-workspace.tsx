"use client";

/** Everything of the module that waits for approval, with what is asked for and whose turn it is. */

import { useMemo, useState } from "react";
import {
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGLoading,
  BGNotice,
  RefreshButton,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import {
  FDDecisionButtons,
  useFDDecisions,
} from "@/components/fixed-deposit/fd-decisions";
import {
  FDFailed,
  LINK,
  Money,
  fdColumns,
  useFD,
  useFDRecords,
} from "@/components/fixed-deposit/fd-kit";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import {
  FD_COLLECTIONS,
  FD_PERMISSION_MODULE,
  daysBetween,
  fdToday,
  formatFdCurrency,
  formatFdDate,
  toDate,
  toDateInput,
  type FDApprovalRecord,
} from "@/lib/fixed-deposit";
import { FD_STEPS, FD_STEP_NAMES } from "@/lib/fixed-deposit-config";

/** Where each kind of request is kept, and the statuses in which it still waits. */
const RECORDS = {
  FD: [FD_COLLECTIONS.deposits, "approvalStatus", ["PENDING"]],
  ASSIGNMENT: [FD_COLLECTIONS.assignments, "status", ["RESERVED", "PENDING_APPROVAL"]],
  RELEASE: [FD_COLLECTIONS.releases, "status", ["PENDING_APPROVAL", "REQUESTED"]],
  RENEWAL: [FD_COLLECTIONS.renewals, "status", ["PENDING_APPROVAL", "REQUESTED"]],
  CLOSURE: [FD_COLLECTIONS.closures, "status", ["PENDING_APPROVAL", "REQUESTED"]],
  REPLACEMENT: [FD_COLLECTIONS.replacements, "status", ["PENDING_APPROVAL", "REQUESTED"]],
} as const;
const NAMES = [
  FD_COLLECTIONS.approvals,
  ...Object.values(RECORDS).map(([name]) => name),
];
type Waiting = FDApprovalRecord & { record: Row; summary: string; days: number };

export default function FDApprovalWorkspace() {
  const { may, settings, waiting } = useFD();
  const decisionsOf = useFDDecisions();
  const mayView = may("View", "Approvals");
  const { rows, loading, failed, busy, reload } = useFDRecords(
    NAMES,
    !waiting && mayView,
  );
  const [search, setSearch] = useState("");
  const [step, setStep] = useState("");

  const list = useMemo<Waiting[]>(
    () =>
      rows<FDApprovalRecord>(FD_COLLECTIONS.approvals)
        .filter(
          (item) =>
            item.module === FD_PERMISSION_MODULE && item.status === "PENDING",
        )
        .flatMap((item) => {
          const [name, field, open] = RECORDS[item.recordType];
          const record = rows(name).find((row) => row.id === item.recordId);
          // One whose BG was issued, or that was withdrawn since, waits for nobody.
          if (
            !record ||
            !(open as readonly string[]).includes(String(record[field])) ||
            (record.approvalId && record.approvalId !== item.id)
          )
            return [];
          return [
            {
              ...item,
              record,
              summary:
                item.summary ||
                [
                  record.instrumentNumber &&
                    `${record.instrumentType} ${record.instrumentNumber}`,
                  record.partyName || record.bankName,
                ]
                  .filter(Boolean)
                  .join(", ") ||
                "-",
              days: daysBetween(toDateInput(item.requestedAt), fdToday()),
            },
          ];
        })
        .sort(
          (a, b) =>
            (toDate(a.requestedAt)?.getTime() || 0) -
            (toDate(b.requestedAt)?.getTime() || 0),
        ),
    [rows],
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="see pending approvals" />;

  const refOf = (item: Waiting) => ({
    step: item.recordType,
    recordId: item.recordId,
    createdBy: String(item.record.createdBy || ""),
    approval: item,
    summary: item.summary,
  });
  const numberOf = (item: Waiting) =>
    String(item.record.fdNumber || item.record.oldFdNumber || "");
  const term = search.trim().toLowerCase();
  const shown = list.filter(
    (item) =>
      (!step || item.recordType === step) &&
      (!term ||
        `${numberOf(item)} ${item.summary} ${item.requestedByName}`
          .toLowerCase()
          .includes(term)),
  );
  const mine = list.filter((item) =>
    decisionsOf(refOf(item)).some(({ action }) => action !== "WITHDRAW"),
  );

  const columns = fdColumns<Waiting>(settings.columns, "approvals", [
    {
      key: "what",
      header: "Request",
      cell: (item) => FD_STEP_NAMES[item.recordType],
    },
    {
      key: "fd",
      header: "FD number",
      mobile: "title",
      cell: (item) => (
        <CellLink
          href={`/fixed-deposit/${item.fdId || item.recordId}`}
          className={LINK}
        >
          {numberOf(item) || "Open"}
        </CellLink>
      ),
    },
    { key: "detail", header: "Details", cell: (item) => item.summary },
    {
      key: "amount",
      header: "Amount",
      align: "right",
      cell: (item) => <Money value={item.amount} />,
    },
    { key: "by", header: "Asked by", cell: (item) => item.requestedByName || "-" },
    {
      key: "asked",
      header: "Asked on",
      cell: (item) => formatFdDate(item.requestedAt),
    },
    {
      key: "days",
      header: "Days waiting",
      align: "right",
      cell: (item) => (
        <span
          className={
            settings.reminders.waitingDays &&
            item.days >= settings.reminders.waitingDays
              ? "font-medium text-rose-700"
              : undefined
          }
        >
          {item.days}
        </span>
      ),
    },
    {
      key: "stage",
      header: "Waiting for",
      cell: (item) => item.stage || item.requiredRole || "Approval",
    },
    {
      key: "decide",
      header: "Decide",
      align: "right",
      className: BG_PINNED,
      mobile: "footer",
      cell: (item) => (
        <span className="inline-flex justify-end gap-1">
          <FDDecisionButtons compact request={refOf(item)} onDone={reload} />
        </span>
      ),
    },
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pending FD Approvals"
        actions={<RefreshButton busy={busy} onClick={reload} />}
      />
      {!settings.approvalRequired && (
        <BGNotice>
          Approval is turned off in FD Settings, so nothing new will come here.
          Requests already waiting can still be decided.
        </BGNotice>
      )}
      {failed ? (
        <FDFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              { label: "Waiting for approval", value: list.length },
              { label: "Waiting for you", value: mine.length },
              {
                label: "Amount",
                value: formatFdCurrency(
                  list.reduce((sum, item) => sum + Number(item.amount || 0), 0),
                ),
              },
            ]}
          />
          <TableCard
            className={BG_LIST}
            title="Requests waiting for approval"
            count={shown.length}
            total={list.length}
            noun="request"
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search FD, BG or LC, person…",
                }}
                activeCount={step ? 1 : 0}
                onClear={() => {
                  setSearch("");
                  setStep("");
                }}
              >
                <SearchSelect
                  aria-label="Request"
                  value={step}
                  onChange={setStep}
                  emptyLabel="All requests"
                  options={FD_STEPS.map(([value]) => ({
                    value,
                    label: FD_STEP_NAMES[value],
                  }))}
                />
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
                  {list.length
                    ? "No request matches."
                    : "Nothing is waiting for approval."}
                </p>
              }
            />
          </TableCard>
        </>
      )}
    </div>
  );
}
