"use client";

/** One fixed deposit: how it stands, what it backs, its interest, papers, decisions and history. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import {
  CirclePause,
  CirclePlay,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import {
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  FormField,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import {
  DailyStatStrip,
  type DailyStat,
} from "@/components/daily-requisition/module-shell";
import FDDocumentPanel from "@/components/fixed-deposit/document-panel";
import { FDDecisionButtons } from "@/components/fixed-deposit/fd-decisions";
import {
  FDStatus,
  LINK,
  Money,
  fdFields,
  fdStatusOf,
  useFD,
  useFDAction,
} from "@/components/fixed-deposit/fd-kit";
import {
  CellLink,
  DataList,
  type ListColumn,
} from "@/components/shared/data-list";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormDialog } from "@/components/shared/form-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { db } from "@/lib/firebase";
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  CLOSED_FD_STATUSES,
  FD_COLLECTIONS,
  assignmentOutstanding,
  daysUntil,
  fdFigures,
  fdOpening,
  fdStatusLabel,
  fdToday,
  formatFdCurrency,
  formatFdDate,
  toDate,
  type FDApprovalRecord,
  type FDAssignment,
  type FDInterestReceipt,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  FD_DOCUMENT_STEPS,
  FD_STEP_NAMES,
  fdChangeRule,
  needsApproval,
} from "@/lib/fixed-deposit-config";
import { missingFDFields } from "@/lib/fixed-deposit-fields";
import {
  closureTypeLabel,
  deleteFixedDeposit,
  fdCannotEnd,
  recordFdInterest,
  removeFdInterest,
  setFdOpening,
  setFixedDepositHold,
  submitFixedDeposit,
} from "@/lib/fixed-deposit-service";

interface Loaded {
  fd: FixedDeposit;
  assignments: FDAssignment[];
  renewals: Row[];
  closures: Row[];
  documents: Row[];
  approvals: FDApprovalRecord[];
  history: Row[];
}
async function read(id: string, organizationId: string, everyone: boolean): Promise<Loaded> {
  const snapshot = await getDoc(doc(db, FD_COLLECTIONS.deposits, id));
  if (!snapshot.exists()) throw new Error("This FD was not found.");
  const fd = { ...snapshot.data(), id: snapshot.id } as FixedDeposit;
  if (fd.isDeleted)
    throw new Error(
      `This FD was deleted from the register${fd.deletedByName ? ` by ${fd.deletedByName}` : ""}.`,
    );
  if (!everyone && fd.organizationId !== organizationId)
    throw new Error("This FD belongs to another organization.");
  const many = async (name: string, field = "fdId", date = "createdAt") =>
    (await getDocs(query(collection(db, name), where(field, "==", id)))).docs
      .map((entry) => ({ ...entry.data(), id: entry.id }) as Row)
      .sort(
        (a, b) =>
          (toDate(b[date])?.getTime() || 0) - (toDate(a[date])?.getTime() || 0),
      );
  const [assignments, renewals, closures, documents, approvals, history] =
    await Promise.all([
      many(FD_COLLECTIONS.assignments),
      many(FD_COLLECTIONS.renewals, "oldFdId"),
      many(FD_COLLECTIONS.closures),
      many(FD_COLLECTIONS.documents, "fdId", "uploadedAt"),
      many(FD_COLLECTIONS.approvals, "fdId", "requestedAt"),
      many(FD_COLLECTIONS.audit),
    ]);
  return {
    fd,
    assignments: assignments as unknown as FDAssignment[],
    renewals,
    closures,
    documents: documents.filter((row) => row.status !== "ARCHIVED"),
    approvals: approvals as unknown as FDApprovalRecord[],
    history,
  };
}

const Facts = ({
  title,
  rows,
}: {
  title: string;
  rows: ReadonlyArray<readonly [label: string, value: ReactNode]>;
}) => (
  <Card>
    <CardHeader className="pb-3">
      <CardTitle className="text-base">{title}</CardTitle>
    </CardHeader>
    <CardContent>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words text-sm font-medium">{value || "-"}</dd>
          </div>
        ))}
      </dl>
    </CardContent>
  </Card>
);
const List = <T extends { id: string }>({
  title,
  noun,
  rows,
  columns,
  actions,
}: {
  title: string;
  noun: string;
  rows: T[];
  columns: ListColumn<T>[];
  actions?: ReactNode;
}) => (
  <TableCard
    title={title}
    count={rows.length}
    noun={noun}
    scroll="natural"
    actions={actions}
  >
    <DataList
      frameless
      dense
      rows={rows}
      columns={columns}
      empty={
        <p className="p-5 text-sm text-muted-foreground">Nothing recorded.</p>
      }
    />
  </TableCard>
);

export default function FDDetailPage({ fdId }: { fdId: string }) {
  const router = useRouter();
  const { actor, may, mayCorrect, organizationId, settings, waiting } =
    useFD();
  const [state, setState] = useState<{
    id: string;
    loaded?: Loaded;
    error?: string;
  }>({ id: "" });
  const [asking, setAsking] = useState<
    "hold" | "delete" | "interest" | "opening" | null
  >(
    null,
  );
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<FDInterestReceipt | null>(null);
  const everyone = actor.role === "Super Admin";
  const mayView = may("View", "FD Register") || may("View", "Approvals");
  const load = useCallback(
    () =>
      read(fdId, organizationId, everyone).then(
        (loaded) => setState({ id: fdId, loaded }),
        (error) =>
          setState({
            id: fdId,
            error:
              error instanceof Error ? error.message : "It could not be loaded.",
          }),
      ),
    [everyone, fdId, organizationId],
  );
  useEffect(() => {
    if (!waiting && mayView) void load();
  }, [load, mayView, waiting]);
  const { run, working } = useFDAction(() => void load());

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="open fixed deposits" />;
  if (state.id !== fdId) return <BGLoading />;
  if (!state.loaded)
    return (
      <div className="space-y-4">
        <PageHeader
          backHref="/fixed-deposit/register"
          backLabel="Back to FD register"
          title="Fixed Deposit"
        />
        <BGNotice>{state.error}</BGNotice>
        <BGFailed onRetry={() => void load()} />
      </div>
    );

  const { fd, assignments, renewals, closures, documents, approvals, history } =
    state.loaded;
  const figures = fdFigures(fd);
  const status = fdStatusOf(fd);
  const money = (value: unknown) => (
    <Money value={value} currency={fd.currency} />
  );
  const receipts = [...(fd.interestReceipts ?? [])].sort(
    (a, b) => (toDate(b.date)?.getTime() || 0) - (toDate(a.date)?.getTime() || 0),
  );
  const ended = ["REJECTED", "CANCELLED", "EXPIRED"];
  const rule = fdChangeRule(
    settings.data,
    fd,
    [...assignments, ...renewals, ...closures].some(
      (row) => !ended.includes(String(row.status)),
    ) || receipts.length > 0,
    fdToday(),
  );
  const over = CLOSED_FD_STATUSES.includes(figures.status);
  const draft = ["DRAFT", "RETURNED", "REJECTED"].includes(fd.approvalStatus);
  const pending = approvals.find(
    (row) => row.id === fd.approvalId && row.status === "PENDING",
  );
  const maySubmit = draft && mayCorrect(fd);
  const canEnd = !fdCannotEnd(fd);
  const mayHold =
    may("Edit", "FD Register") &&
    fd.approvalStatus === "APPROVED" &&
    (figures.inForce || fd.status === "ON_HOLD");
  const opening = fdOpening(fd, assignments);
  const mayOpening =
    opening.bg + opening.lc > 0 && !over && may("Edit", "FD Register");
  const mayDelete = rule.remove && may("Delete", "FD Register");
  const mayInterest =
    may("Edit", "FD Register") && fd.approvalStatus === "APPROVED";
  const daysLeft = daysUntil(fd.maturityDate);

  const strip: DailyStat[] = [
    { label: "Principal", value: money(fd.principalAmount) },
    {
      label: "Maturity",
      value: formatFdDate(fd.maturityDate),
      hint:
        over || daysLeft === null
          ? undefined
          : daysLeft < 0
            ? `${-daysLeft} days ago`
            : daysLeft === 0
              ? "Today"
              : `in ${daysLeft} days`,
    },
    { label: "On BGs", value: money(figures.bg) },
    { label: "On LCs", value: money(figures.lc) },
    {
      label: "Available",
      value: money(figures.available),
      hint: figures.reserved
        ? `${formatFdCurrency(figures.reserved, fd.currency)} reserved`
        : undefined,
    },
  ];
  const ask = (what: typeof asking) => {
    setReason("");
    setAsking(what);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        backHref="/fixed-deposit/register"
        backLabel="Back to FD register"
        title={fd.fdNumber || fd.referenceNumber}
        badge={<FDStatus status={status} />}
        actions={
          <>
            {/* Always there for whoever may correct it: when it cannot be changed, its page says why. */}
            {mayCorrect(fd) && (
              <Button asChild variant="outline">
                <Link href={`/fixed-deposit/${fd.id}/edit`}>
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit
                </Link>
              </Button>
            )}
            {maySubmit && (
              <Button
                disabled={working}
                onClick={() =>
                  void run(
                    () => submitFixedDeposit(fd.id, actor),
                    (outcome) =>
                      outcome === "ACTIVE"
                        ? "The FD is active"
                        : "FD sent for approval",
                  )
                }
              >
                {working ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {needsApproval(settings, "FD")
                  ? "Send for Approval"
                  : "Make Active"}
              </Button>
            )}
            {fd.approvalStatus === "PENDING" && (
              <FDDecisionButtons
                onDone={() => void load()}
                request={{
                  step: "FD",
                  recordId: fd.id,
                  createdBy: fd.createdBy,
                  approval: pending,
                  summary: `FD ${fd.fdNumber}, ${formatFdCurrency(fd.principalAmount, fd.currency)}`,
                }}
              />
            )}
            {figures.available > 0 &&
              may("Assign", "Available FDs") &&
              may("View", "Assignments") && (
                <Button asChild>
                  <Link href={`/fixed-deposit/${fd.id}/assign`}>Assign</Link>
                </Button>
              )}
            {canEnd && may("Request", "Renewals") && (
              <Button asChild variant="outline">
                <Link href={`/fixed-deposit/${fd.id}/renew`}>Renew</Link>
              </Button>
            )}
            {canEnd && may("Request", "Closures") && (
              <Button asChild variant="outline">
                <Link href={`/fixed-deposit/${fd.id}/close`}>Close FD</Link>
              </Button>
            )}
            {(mayHold || mayOpening || mayDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {mayHold &&
                    (fd.status === "ON_HOLD" ? (
                      <DropdownMenuItem
                        onSelect={() =>
                          void run(
                            () => setFixedDepositHold(fd.id, false, "", actor),
                            "The FD is off hold",
                          )
                        }
                      >
                        <CirclePlay className="mr-2 h-4 w-4" />
                        Take off Hold
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => ask("hold")}>
                        <CirclePause className="mr-2 h-4 w-4" />
                        Put on Hold
                      </DropdownMenuItem>
                    ))}
                  {mayOpening && (
                    <DropdownMenuItem onSelect={() => ask("opening")}>
                      <Pencil className="mr-2 h-4 w-4" />
                      Correct Opening Amounts
                    </DropdownMenuItem>
                  )}
                  {mayDelete && (
                    <DropdownMenuItem
                      className="text-rose-700"
                      onSelect={() => ask("delete")}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      {draft && (
        <BGNotice>
          {fd.approvalComments
            ? `${fdStatusLabel(fd.approvalStatus)}: ${fd.approvalComments}`
            : needsApproval(settings, "FD")
              ? "This FD is a draft. Nothing can be assigned from it until it is sent for approval and approved."
              : "This FD is a draft. Nothing can be assigned from it until it is made active."}
        </BGNotice>
      )}
      {pending && (
        <BGNotice>
          Waiting for {pending.stage || pending.requiredRole || "approval"}
          {pending.plan && pending.plan.length > 1
            ? ` (stage ${Number(pending.stageIndex || 0) + 1} of ${pending.plan.length})`
            : ""}
          .
        </BGNotice>
      )}
      {fd.status === "ON_HOLD" && fd.holdReason && (
        <BGNotice>On hold: {fd.holdReason}</BGNotice>
      )}
      <DailyStatStrip items={strip} />
      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="flex h-auto justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="assignments">Assignments</TabsTrigger>
          <TabsTrigger value="interest">Interest</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="changes">Renewal & Closure</TabsTrigger>
          <TabsTrigger value="approval">Approval</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          <Facts
            title="Deposit"
            rows={[
              ["Reference", fd.referenceNumber],
              ["Bank", fd.bankName],
              ["Branch", fd.branchName],
              ["Type", fdStatusLabel(fd.fdType)],
              ["Purpose", fdStatusLabel(fd.purpose)],
              ["Project", fd.projectName],
              ["Deposit date", formatFdDate(fd.valueDate)],
              ["Source of funds", fd.sourceOfFunds],
              ["Auto renewal", fd.autoRenewal ? "Yes" : "No"],
              [
                "Renewed from",
                fd.previousFdId && (
                  <Link className={LINK} href={`/fixed-deposit/${fd.previousFdId}`}>
                    {fd.previousFdNumber}
                  </Link>
                ),
              ],
              [
                "Renewed as",
                fd.renewedAsFdId && (
                  <Link className={LINK} href={`/fixed-deposit/${fd.renewedAsFdId}`}>
                    {fd.renewedAsFdNumber}
                  </Link>
                ),
              ],
              ["Added by", fd.createdByName],
              ["Remarks", fd.remarks],
            ]}
          />
          <Facts
            title="Interest and margin"
            rows={[
              ["Interest rate", `${fd.interestRate ?? 0}% a year`],
              ["Method", fdStatusLabel(fd.interestCalculationMethod)],
              ["Paid", fd.interestPaymentFrequency],
              ["Expected interest", money(fd.expectedInterest)],
              ["Expected TDS", money(fd.expectedTds)],
              ["At maturity", money(fd.maturityAmount)],
              [
                "Usable as margin",
                <>
                  {money(figures.eligible)} ({fd.eligibleMarginPercentage ?? 100}%)
                </>,
              ],
              ["Reserved", money(figures.reserved)],
              ...(opening.bg + opening.lc > 0
                ? ([
                    ["On BGs before it was entered here", money(opening.bg)],
                    ["On LCs before it was entered here", money(opening.lc)],
                  ] as const)
                : []),
              ["Early closure penalty", `${fd.prematureClosurePenalty || 0}%`],
            ]}
          />
          <Facts
            title="Holder and lien"
            rows={[
              ["Holder", fd.holderName],
              ["Holder type", fd.holderType],
              ["Joint holder", fd.jointHolderName],
              ["Nominee", fd.nomineeName],
              ["PAN", fd.pan],
              ["Beneficial owner", fd.beneficialOwner],
              ["Lien marked", fd.lienMarked ? "Yes" : "No"],
              ...(fd.lienMarked
                ? ([
                    ["Lien holder", fd.lienHolder],
                    ["Lien date", formatFdDate(fd.lienDate)],
                    ["Lien amount", money(fd.lienAmount)],
                    ["Lien purpose", fd.lienPurpose],
                  ] as const)
                : []),
              ["Bank confirmation", fd.bankConfirmationReference],
            ]}
          />
        </TabsContent>
        <TabsContent value="assignments">
          <List
            title="BGs and LCs it backs"
            noun="assignment"
            rows={assignments}
            columns={[
              {
                header: "BG or LC",
                mobile: "title",
                cell: (row) => `${row.instrumentType} ${row.instrumentNumber}`,
              },
              { header: "Party", cell: (row) => row.partyName || "-" },
              { header: "Project", cell: (row) => row.projectName || "-" },
              { header: "Assigned", align: "right", cell: (row) => money(row.assignmentAmount) },
              {
                header: "Held now",
                align: "right",
                cell: (row) =>
                  money(
                    [...ACTIVE_ASSIGNMENT_STATUSES, "RESERVED", "PENDING_APPROVAL"].includes(row.status)
                      ? assignmentOutstanding(row)
                      : 0,
                  ),
              },
              { header: "Needed until", cell: (row) => formatFdDate(row.obligationEndDate) },
              { header: "Status", mobile: "aside", cell: (row) => <FDStatus status={row.status} /> },
              {
                header: "Action",
                align: "right",
                mobile: "footer",
                cell: (row) =>
                  ACTIVE_ASSIGNMENT_STATUSES.includes(row.status) ? (
                    <span className="inline-flex justify-end gap-1.5">
                      {may("Request", "Releases") && (
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/fixed-deposit/releases?assignmentId=${row.id}`}>Release</Link>
                        </Button>
                      )}
                      {may("Request", "Replacements") && (
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/fixed-deposit/${fd.id}/replace?assignmentId=${row.id}`}>Replace</Link>
                        </Button>
                      )}
                    </span>
                  ) : null,
              },
            ]}
          />
        </TabsContent>
        <TabsContent value="interest" className="space-y-4">
          <DailyStatStrip
            items={[
              { label: "Expected", value: money(fd.expectedInterest) },
              { label: "Received", value: money(fd.interestReceived) },
              {
                label: "Still to come",
                value: money(
                  over
                    ? 0
                    : Math.max(
                        0,
                        Number(fd.expectedInterest || 0) -
                          Number(fd.interestReceived || 0),
                      ),
                ),
              },
              { label: "TDS deducted", value: money(fd.tdsDeducted) },
            ]}
          />
          <List<FDInterestReceipt>
            title="Interest received"
            noun="receipt"
            rows={receipts}
            actions={
              mayInterest ? (
                <Button size="sm" onClick={() => ask("interest")}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Add Interest
                </Button>
              ) : undefined
            }
            columns={[
              { header: "Received on", mobile: "title", cell: (row) => formatFdDate(row.date) },
              { header: "Interest", align: "right", cell: (row) => money(row.amount) },
              { header: "TDS", align: "right", cell: (row) => money(row.tdsAmount) },
              { header: "Bank reference", cell: (row) => row.bankReference || "-" },
              { header: "Remarks", cell: (row) => row.remarks || "-" },
              { header: "Added by", cell: (row) => row.addedByName },
              ...(mayInterest
                ? [
                    {
                      header: "Action",
                      align: "right" as const,
                      mobile: "footer" as const,
                      cell: (row: FDInterestReceipt) => (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Remove the interest of ${formatFdDate(row.date)}`}
                          onClick={() => setRemoving(row)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </TabsContent>
        <TabsContent value="documents">
          <FDDocumentPanel
            fd={fd}
            documents={documents}
            onChange={() => void load()}
            needed={FD_DOCUMENT_STEPS.filter(([step]) =>
              over ? false : step === "activate" ? draft || fd.approvalStatus === "PENDING" : !draft,
            ).map(([step, label]) => ({
              step: label,
              types: settings.documents[step],
            }))}
          />
        </TabsContent>
        <TabsContent value="changes" className="space-y-4">
          <List
            title="Renewals"
            noun="renewal"
            rows={renewals}
            columns={[
              {
                header: "New FD number",
                mobile: "title",
                cell: (row) =>
                  row.newFdId ? (
                    <CellLink className={LINK} href={`/fixed-deposit/${row.newFdId}`}>
                      {row.newFdNumber}
                    </CellLink>
                  ) : (
                    row.newFdNumber || "Not given yet"
                  ),
              },
              { header: "Principal", align: "right", cell: (row) => money(row.renewalPrincipalAmount) },
              { header: "Rate %", align: "right", cell: (row) => row.newInterestRate },
              { header: "Maturity", cell: (row) => formatFdDate(row.newMaturityDate) },
              { header: "Asked by", cell: (row) => row.createdByName || "-" },
              { header: "Status", mobile: "aside", cell: (row) => <FDStatus status={row.status} /> },
            ]}
          />
          <List
            title="Closures"
            noun="closure"
            rows={closures}
            columns={[
              { header: "Kind", mobile: "title", cell: (row) => closureTypeLabel(String(row.closureType)) },
              { header: "Date", cell: (row) => formatFdDate(row.actualClosureDate || row.proposedClosureDate) },
              { header: "Principal", align: "right", cell: (row) => money(row.principalAmount) },
              { header: "Net proceeds", align: "right", cell: (row) => money(row.netProceeds) },
              { header: "Bank reference", cell: (row) => row.bankReference || "-" },
              { header: "Asked by", cell: (row) => row.createdByName || "-" },
              { header: "Status", mobile: "aside", cell: (row) => <FDStatus status={row.status} /> },
            ]}
          />
        </TabsContent>
        <TabsContent value="approval">
          <List
            title="Approvals"
            noun="approval"
            rows={approvals}
            columns={[
              { header: "Request", mobile: "title", cell: (row) => FD_STEP_NAMES[row.recordType] },
              { header: "Details", cell: (row) => row.summary || "-" },
              { header: "Stage", cell: (row) => row.stage || row.requiredRole || "-" },
              { header: "Asked by", cell: (row) => row.requestedByName },
              { header: "Asked on", cell: (row) => formatFdDate(row.requestedAt) },
              { header: "Decided by", cell: (row) => row.decidedByName || "-" },
              { header: "Decided on", cell: (row) => formatFdDate(row.decidedAt) },
              { header: "Remarks", cell: (row) => row.comments || "-" },
              { header: "Status", mobile: "aside", cell: (row) => <FDStatus status={row.status} /> },
            ]}
          />
        </TabsContent>
        <TabsContent value="history">
          <List
            title="History"
            noun="entry"
            rows={history}
            columns={[
              { header: "What", mobile: "title", cell: (row) => row.summary },
              { header: "By", cell: (row) => row.userName || "-" },
              {
                header: "When",
                cell: (row) =>
                  toDate(row.createdAt)?.toLocaleString("en-IN", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }) ?? "-",
              },
              { header: "Reason", cell: (row) => row.reason || "-" },
            ]}
          />
        </TabsContent>
      </Tabs>

      <FormDialog
        open={asking === "hold" || asking === "delete"}
        onOpenChange={(open) => !open && !working && setAsking(null)}
        size="sm"
        title={asking === "delete" ? "Delete this FD?" : "Put this FD on hold?"}
        description={
          asking === "delete"
            ? "It leaves the register. The history keeps it, with who deleted it and why."
            : "Nothing more can be assigned from it until it is taken off hold. What it backs stays."
        }
        submitLabel={asking === "delete" ? "Delete" : "Put on Hold"}
        submitting={working}
        submitDisabled={!reason.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          const removing = asking === "delete";
          void run(
            () =>
              removing
                ? deleteFixedDeposit(fd.id, reason, actor)
                : setFixedDepositHold(fd.id, true, reason, actor),
            removing ? "FD deleted" : "The FD is on hold",
          ).then((done) => {
            if (!done) return;
            setAsking(null);
            if (removing) router.push("/fixed-deposit/register");
          });
        }}
      >
        <FormField id="fd-why" label="Reason" required>
          <Textarea
            id="fd-why"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove this interest?"
        description={
          removing
            ? `${formatFdCurrency(removing.amount, fd.currency)} received on ${formatFdDate(removing.date)} comes off this FD's interest.`
            : ""
        }
        confirmLabel="Remove"
        destructive
        loading={working}
        onConfirm={async () => {
          if (
            removing &&
            (await run(
              () => removeFdInterest(fd.id, removing.id, actor),
              "Interest removed",
            ))
          )
            setRemoving(null);
        }}
      />
      {asking === "opening" && (
        <OpeningDialog
          fd={fd}
          opening={opening}
          onClose={() => setAsking(null)}
          onDone={() => void load()}
        />
      )}
      {asking === "interest" && (
        <InterestDialog
          fd={fd}
          onClose={() => setAsking(null)}
          onDone={() => void load()}
        />
      )}
    </div>
  );
}

/** What was in use before the deposit was entered here, put right by hand: nothing else can move it. */
function OpeningDialog({
  fd,
  opening,
  onClose,
  onDone,
}: {
  fd: FixedDeposit;
  opening: { bg: number; lc: number };
  onClose: () => void;
  onDone: () => void;
}) {
  const { actor } = useFD();
  const { run, working } = useFDAction(onDone);
  const [form, setForm] = useState({ ...opening, reason: "" });
  const amount = (key: "bg" | "lc", label: string) => (
    <FormField id={`fd-opening-${key}`} label={label}>
      <Input
        id={`fd-opening-${key}`}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        value={form[key] || ""}
        onChange={(event) =>
          setForm((now) => ({ ...now, [key]: Number(event.target.value) }))
        }
      />
    </FormField>
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="md"
      title={`Opening amounts of FD ${fd.fdNumber}`}
      description="In use before this FD was entered here. Lower them when the bank lets an amount go, or before the BG or LC is entered as an assignment."
      submitLabel="Save"
      submitting={working}
      submitDisabled={!form.reason.trim()}
      onSubmit={(event) => {
        event.preventDefault();
        void run(
          () => setFdOpening(fd.id, form, form.reason, actor),
          "Opening amounts corrected",
        ).then((done) => done && onClose());
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {amount("bg", "On BGs")}
        {amount("lc", "On LCs")}
        <FormField id="fd-opening-reason" label="Reason" required wide>
          <Textarea
            id="fd-opening-reason"
            value={form.reason}
            onChange={(event) =>
              setForm((now) => ({ ...now, reason: event.target.value }))
            }
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

function InterestDialog({
  fd,
  onClose,
  onDone,
}: {
  fd: FixedDeposit;
  onClose: () => void;
  onDone: () => void;
}) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const [form, setForm] = useState({
    date: fdToday(),
    amount: 0,
    tdsAmount: 0,
    bankReference: "",
    remarks: "",
  });
  const change = (changes: Partial<typeof form>) =>
    setForm((now) => ({ ...now, ...changes }));
  const f = fdFields("interest", settings, form, change);
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="md"
      title={`Interest on FD ${fd.fdNumber}`}
      submitLabel="Add Interest"
      submitting={working}
      onSubmit={(event) => {
        event.preventDefault();
        if (!filled(missingFDFields(settings.fields, "interest", form))) return;
        void run(
          () => recordFdInterest(fd.id, form, actor),
          "Interest added",
        ).then((done) => done && onClose());
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {f.date("date")}
        {f.number("amount", {
          onSet: (amount) =>
            change({
              amount,
              tdsAmount:
                Math.round(amount * settings.tdsPercentage) / 100,
            }),
        })}
        {f.number("tdsAmount", {
          tip: `Filled in at ${settings.tdsPercentage}%. Correct it to what the bank deducted.`,
        })}
        {f.text("bankReference")}
        {f.area("remarks")}
      </div>
    </FormDialog>
  );
}
