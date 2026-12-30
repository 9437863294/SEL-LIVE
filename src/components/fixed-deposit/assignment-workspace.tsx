"use client";

/** Which deposits back which BG or LC, and the moves from one deposit to another. */

import Link from "next/link";
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGLoading,
  BGNotice,
  RefreshButton,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import FDAssignmentDialog from "@/components/fixed-deposit/assignment-dialog";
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
import FDLifecycleWorkspace from "@/components/fixed-deposit/lifecycle-workspace";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isClosedBg } from "@/lib/bank-guarantee";
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  FD_COLLECTIONS,
  RESERVED_ASSIGNMENT_STATUSES,
  assignmentOutstanding,
  fdStatusLabel,
  formatFdCurrency,
  formatFdDate,
  toDate,
  type FDApprovalRecord,
  type FDAssignment,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import { needsApproval } from "@/lib/fixed-deposit-config";
import { decideFDRequest } from "@/lib/fixed-deposit-service";
import type { BankAccount, Project } from "@/lib/types";

const RECORDS = [
  FD_COLLECTIONS.deposits,
  FD_COLLECTIONS.assignments,
  FD_COLLECTIONS.approvals,
];
const MASTERS = ["=bankAccounts", "=projects"];
const GUARANTEES = [FD_COLLECTIONS.bg];
const LETTERS = [FD_COLLECTIONS.lc];
const ENDED_LC = ["CLOSED", "CANCELLED", "EXPIRED", "REJECTED", "SETTLED"];

/** What an assignment holds on its deposit now: nothing once it is over. */
const heldNow = (item: FDAssignment) =>
  [...ACTIVE_ASSIGNMENT_STATUSES, ...RESERVED_ASSIGNMENT_STATUSES].includes(
    item.status,
  )
    ? assignmentOutstanding(item)
    : 0;

export default function FDAssignmentWorkspace({
  initialFdId,
}: {
  initialFdId?: string;
}) {
  const { may, waiting } = useFD();
  if (waiting) return <BGLoading />;
  if (!may("View", "Assignments"))
    return <BGDenied what="see FD assignments" />;
  return (
    <Tabs defaultValue="assignments" className="space-y-4">
      <Assignments initialFdId={initialFdId} />
    </Tabs>
  );
}

function Assignments({ initialFdId }: { initialFdId?: string }) {
  const { actor, may, settings } = useFD();
  const { rows, loading, failed, busy, reload } = useFDRecords(RECORDS);
  const [adding, setAdding] = useState(Boolean(initialFdId));
  const mayAdd = may("Add", "Assignments") || may("Assign", "Available FDs");
  // Only for the form, so that the list never waits for them. One that cannot be read leaves its box empty.
  const masters = useFDRecords(MASTERS, adding && mayAdd);
  const bg = useFDRecords(GUARANTEES, adding && mayAdd);
  const lc = useFDRecords(LETTERS, adding && mayAdd);
  const { run, working } = useFDAction(reload);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [bank, setBank] = useState("");

  const assignments = useMemo(
    () =>
      rows<FDAssignment>(FD_COLLECTIONS.assignments).sort(
        (a, b) =>
          (toDate(b.createdAt)?.getTime() || 0) -
          (toDate(a.createdAt)?.getTime() || 0),
      ),
    [rows],
  );
  const approvals = rows<FDApprovalRecord>(FD_COLLECTIONS.approvals);
  const term = search.trim().toLowerCase();
  const shown = assignments.filter(
    (item) =>
      (!status || item.status === status) &&
      (!bank || item.bankName === bank) &&
      (!term ||
        `${item.fdNumber} ${item.instrumentNumber} ${item.bankName} ${item.projectName || ""} ${item.partyName || ""}`
          .toLowerCase()
          .includes(term)),
  );
  const inUse = assignments.filter((item) =>
    ACTIVE_ASSIGNMENT_STATUSES.includes(item.status),
  );
  const reserved = assignments.filter((item) =>
    RESERVED_ASSIGNMENT_STATUSES.includes(item.status),
  );
  const sum = (list: FDAssignment[]) =>
    formatFdCurrency(list.reduce((total, item) => total + heldNow(item), 0));
  const options = (values: string[]) =>
    [...new Set(values.filter(Boolean))].sort();

  const columns = fdColumns<FDAssignment>(settings.columns, "assignments", [
    {
      key: "fd",
      header: "FD number",
      mobile: "title",
      cell: (item) => (
        <CellLink href={`/fixed-deposit/${item.fdId}`} className={LINK}>
          {item.fdNumber}
        </CellLink>
      ),
    },
    {
      key: "bank",
      header: "Bank",
      className: "hidden 2xl:table-cell",
      cell: (item) => item.bankName || "-",
    },
    { key: "kind", header: "BG or LC", cell: (item) => item.instrumentType },
    {
      key: "instrument",
      header: "Number",
      cell: (item) => item.instrumentNumber || "-",
    },
    { key: "party", header: "Party", cell: (item) => item.partyName || "-" },
    {
      key: "project",
      header: "Project",
      className: "hidden 2xl:table-cell",
      cell: (item) => item.projectName || "-",
    },
    {
      key: "assigned",
      header: "Assigned",
      align: "right",
      cell: (item) => <Money value={item.assignmentAmount} />,
    },
    {
      key: "held",
      header: "Held now",
      align: "right",
      cell: (item) => <Money value={heldNow(item)} />,
    },
    {
      key: "date",
      header: "Assigned on",
      cell: (item) => formatFdDate(item.assignmentDate),
    },
    {
      key: "until",
      header: "Needed until",
      cell: (item) => formatFdDate(item.obligationEndDate),
    },
    {
      key: "release",
      header: "Expected release",
      cell: (item) => formatFdDate(item.expectedReleaseDate),
    },
    {
      key: "exception",
      header: "Exception",
      cell: (item) =>
        item.exceptionApproved ? item.exceptionReason || "Yes" : "-",
    },
    { key: "by", header: "Added by", cell: (item) => item.createdByName || "-" },
    {
      key: "status",
      header: "Status",
      mobile: "aside",
      cell: (item) => <FDStatus status={item.status} />,
    },
    {
      key: "action",
      header: "Action",
      align: "right",
      className: BG_PINNED,
      mobile: "footer",
      cell: (item) => {
        const approval = approvals.find(
          (row) => row.id === item.approvalId && row.status === "PENDING",
        );
        const active = ACTIVE_ASSIGNMENT_STATUSES.includes(item.status);
        const held = RESERVED_ASSIGNMENT_STATUSES.includes(item.status);
        return (
          <span className="inline-flex justify-end gap-1.5 max-sm:flex-wrap">
            {held && (approval || needsApproval(settings, "ASSIGNMENT")) && (
              <FDDecisionButtons
                compact
                onDone={reload}
                request={{
                  step: "ASSIGNMENT",
                  recordId: item.id,
                  createdBy: item.createdBy,
                  approval,
                  summary: `${formatFdCurrency(item.assignmentAmount)} of FD ${item.fdNumber} to ${item.instrumentType} ${item.instrumentNumber}`,
                }}
              />
            )}
            {held &&
              !approval &&
              !needsApproval(settings, "ASSIGNMENT") &&
              mayAdd && (
                <>
                  <Button
                    size="sm"
                    disabled={working}
                    onClick={() =>
                      void run(
                        () =>
                          decideFDRequest("ASSIGNMENT", item.id, "APPROVE", "", actor),
                        "Put to use",
                      )
                    }
                  >
                    Put to Use
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={working}
                    onClick={() =>
                      void run(
                        () =>
                          decideFDRequest("ASSIGNMENT", item.id, "WITHDRAW", "", actor, { forOthers: true }),
                        "Given back to the FD",
                      )
                    }
                  >
                    Give Back
                  </Button>
                </>
              )}
            {active && may("Request", "Releases") && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/fixed-deposit/releases?assignmentId=${item.id}`}>
                  Release
                </Link>
              </Button>
            )}
            {active && may("Request", "Replacements") && (
              <Button asChild size="sm" variant="outline">
                <Link
                  href={`/fixed-deposit/${item.fdId}/replace?assignmentId=${item.id}`}
                >
                  Replace
                </Link>
              </Button>
            )}
          </span>
        );
      },
    },
  ]);

  const formReady = !masters.loading && !bg.loading && !lc.loading;
  return (
    <>
      <PageHeader
        title="FD Assignments"
        actions={
          <>
            {mayAdd && (
              <Button onClick={() => setAdding(true)}>
                <Plus className="mr-2 h-4 w-4" />
                New Assignment
              </Button>
            )}
            <RefreshButton busy={busy} onClick={reload} />
          </>
        }
      />
      {failed ? (
        <FDFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              { label: "In use", value: inUse.length },
              { label: "Amount in use", value: sum(inUse) },
              { label: "Reserved", value: reserved.length },
              { label: "Amount reserved", value: sum(reserved) },
            ]}
          />
          <TabsList>
            <TabsTrigger value="assignments">
              Assignments ({assignments.length})
            </TabsTrigger>
            <TabsTrigger value="replacements">Replacements</TabsTrigger>
          </TabsList>
          <TabsContent value="assignments">
            <TableCard
              className={BG_LIST}
              title="Assignments"
              count={shown.length}
              total={assignments.length}
              noun="assignment"
              toolbar={
                <FilterBar
                  search={{
                    value: search,
                    onChange: setSearch,
                    placeholder: "Search FD, BG or LC, party, project…",
                  }}
                  activeCount={[status, bank].filter(Boolean).length}
                  onClear={() => {
                    setSearch("");
                    setStatus("");
                    setBank("");
                  }}
                >
                  <SearchSelect
                    aria-label="Status"
                    value={status}
                    onChange={setStatus}
                    emptyLabel="All statuses"
                    options={options(assignments.map((item) => item.status)).map(
                      (value) => ({
                        value,
                        label: fdStatusLabel(value),
                      }),
                    )}
                  />
                  <SearchSelect
                    aria-label="Bank"
                    value={bank}
                    onChange={setBank}
                    emptyLabel="All banks"
                    options={options(
                      assignments.map((item) => item.bankName),
                    ).map((value) => ({ value, label: value }))}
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
                    {assignments.length
                      ? "No assignment matches."
                      : "No FD is assigned to a BG or LC yet."}
                  </p>
                }
              />
            </TableCard>
          </TabsContent>
          <TabsContent value="replacements">
            {/* Finishing one moves an assignment, so the list and the figures above follow. */}
            <FDLifecycleWorkspace
              kind="replacements"
              embedded
              onChanged={reload}
            />
          </TabsContent>
        </>
      )}
      {adding && mayAdd && !loading && !failed && formReady && (
        <FDAssignmentDialog
          initialFdId={initialFdId}
          onClose={() => setAdding(false)}
          onDone={reload}
          deposits={rows<FixedDeposit>(FD_COLLECTIONS.deposits)}
          assignments={assignments}
          accounts={masters.rows<BankAccount>("bankAccounts")}
          projects={masters.rows<Project>("projects")}
          guarantees={bg
            .rows(FD_COLLECTIONS.bg)
            .filter((row) => !isClosedBg(row as never))}
          letters={lc
            .rows(FD_COLLECTIONS.lc)
            .filter((row) => !ENDED_LC.includes(String(row.status)))}
        />
      )}
      {(masters.failed || bg.failed || lc.failed) && adding && (
        <BGNotice>
          Some lists of the form could not be loaded. What they hold can be typed
          in.
        </BGNotice>
      )}
    </>
  );
}
