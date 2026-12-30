"use client";

/** One guarantee, or one request that has not become one yet: the facts, the papers, and what can be done next. */

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import { useRouter } from "next/navigation";
import { Ban, Loader2, Pencil, Send, Trash2 } from "lucide-react";
import { BGDecisionButtons, useBGApproval } from "@/components/bank-guarantee/bg-decisions";
import {
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  BGStatus,
  DateText,
  useBG,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import BGDocumentPanel from "@/components/bank-guarantee/document-panel";
import {
  DailyStatStrip,
  type DailyStat,
} from "@/components/daily-requisition/module-shell";
import { DataList, type ListColumn } from "@/components/shared/data-list";
import { FormDialog } from "@/components/shared/form-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  BG_MARGIN_TYPES,
  bgLabel,
  bgToday,
  calculateRequiredBgAmount,
  daysToBgDate,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  liveBgStatus,
  toBgDate,
  toBgDateInput,
  type BankGuarantee,
  type BGRequest,
} from "@/lib/bank-guarantee";
import { BG_DOCUMENT_STEPS, bgChangeRule } from "@/lib/bank-guarantee-config";
import {
  EDITABLE_BG_REQUEST,
  cancelBGRequest,
  deleteBankGuarantee,
  submitBGRequest,
} from "@/lib/bank-guarantee-service";
import {
  FD_COLLECTIONS,
  assignmentOutstanding,
  type FDAssignment,
} from "@/lib/fixed-deposit";
import { db } from "@/lib/firebase";

const RELATED = [
  BG_COLLECTIONS.extensions,
  BG_COLLECTIONS.amendments,
  BG_COLLECTIONS.invocations,
  BG_COLLECTIONS.cancellations,
  BG_COLLECTIONS.movements,
  BG_COLLECTIONS.acknowledgements,
  BG_COLLECTIONS.commissions,
] as const;

interface Loaded {
  bg: BankGuarantee | null;
  request: BGRequest | null;
  related: Record<string, Row[]>;
  deposits: FDAssignment[];
  approvals: Row[];
  history: Row[];
}
const newest = (rows: Row[]) =>
  [...rows].sort(
    (a, b) =>
      (toBgDate(b.createdAt || b.requestedAt)?.getTime() || 0) -
      (toBgDate(a.createdAt || a.requestedAt)?.getTime() || 0),
  );

async function read(id: string, organizationId: string, everyone: boolean): Promise<Loaded> {
  const one = async (name: string, key: string) => {
    const snapshot = await getDoc(doc(db, name, key));
    return snapshot.exists()
      ? ({ ...snapshot.data(), id: snapshot.id } as Row)
      : null;
  };
  const many = async (name: string, field: string, value: string) =>
    (
      await getDocs(query(collection(db, name), where(field, "==", value)))
    ).docs.map((entry) => ({ ...entry.data(), id: entry.id }) as Row);
  let [bg, request] = await Promise.all([
    one(BG_COLLECTIONS.guarantees, id),
    one(BG_COLLECTIONS.requests, id),
  ]);
  if (bg && !request && bg.requestId)
    request = await one(BG_COLLECTIONS.requests, String(bg.requestId));
  if (!bg && request?.bgId)
    bg = await one(BG_COLLECTIONS.guarantees, String(request.bgId));
  const record = bg ?? request;
  if (!record) throw new Error("This record was not found.");
  if (record.isDeleted)
    throw new Error(
      `This BG was deleted from the register${record.deletedByName ? ` by ${record.deletedByName}` : ""}.`,
    );
  if (!everyone && record.organizationId !== organizationId)
    throw new Error("This record belongs to another organization.");
  // By the record's own ids: reading a whole company's log to show one guarantee's is slow.
  const both = async (name: string) => {
    const rows = await Promise.all([
      bg ? many(name, "bgId", bg.id) : [],
      request ? many(name, "requestId", request.id) : [],
    ]);
    return newest([
      ...new Map(rows.flat().map((row) => [row.id, row])).values(),
    ]);
  };
  const [related, deposits, approvals, history] = await Promise.all([
    Promise.all(
      RELATED.map(async (name) => [name, bg ? newest(await many(name, "bgId", bg.id)) : []] as const),
    ),
    many(FD_COLLECTIONS.assignments, "instrumentId", record.id),
    both(BG_COLLECTIONS.approvals),
    both(BG_COLLECTIONS.audit),
  ]);
  return {
    bg: bg as BankGuarantee | null,
    request: request as BGRequest | null,
    related: Object.fromEntries(related),
    deposits: deposits as unknown as FDAssignment[],
    approvals,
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
}: {
  title: string;
  noun: string;
  rows: T[];
  columns: ListColumn<T>[];
}) => (
  <TableCard title={title} count={rows.length} noun={noun} scroll="natural">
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
const status = (row: { id?: string; status?: unknown }) => (
  <BGStatus status={row.status} />
);

export default function BGDetailPage({ id }: { id: string }) {
  const { toast } = useToast();
  const { actor, may, organizationId, settings, waiting } = useBG();
  const approvalOf = useBGApproval();
  const [state, setState] = useState<{
    id: string;
    loaded?: Loaded;
    error?: string;
  }>({ id: "" });
  const [busy, setBusy] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const router = useRouter();
  const everyone = actor.role === "Super Admin";
  const mayView =
    may("View", "BG Register") ||
    may("View", "BG Requests") ||
    may("Add", "BG Requests") ||
    may("View", "Pending Approvals");
  const load = useCallback(
    () =>
      read(id, organizationId, everyone).then(
        (loaded) => setState({ id, loaded }),
        (error) =>
          setState({
            id,
            error:
              error instanceof Error ? error.message : "It could not be loaded.",
          }),
      ),
    [everyone, id, organizationId],
  );
  useEffect(() => {
    if (!waiting && mayView) void load();
  }, [load, mayView, waiting]);

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="open bank guarantees" />;
  if (state.id !== id) return <BGLoading />;
  if (!state.loaded)
    return (
      <div className="space-y-4">
        <PageHeader
          backHref="/bank-guarantee/register"
          backLabel="Back to BG register"
          title="Bank Guarantee"
        />
        <BGNotice>{state.error}</BGNotice>
        <BGFailed onRetry={() => void load()} />
      </div>
    );
  const { bg, request, related, deposits, approvals, history } = state.loaded;
  const record = (bg ?? request)!;
  const contract = request ?? bg;
  const currency = record.currency;
  const money = (value: unknown, code = currency) =>
    formatBgCurrency(Number(value || 0), code);
  const live = bg ? liveBgStatus(bg, settings.extensionDueDays) : request!.status;
  const { position, actions: decisions } = request
    ? approvalOf(request)
    : { position: null, actions: [] };

  const editable =
    !bg &&
    request &&
    EDITABLE_BG_REQUEST.includes(request.status) &&
    (may("Edit", "BG Requests") ||
      (request.createdBy === actor.userId && may("Add", "BG Requests")));
  const withdrawable =
    !bg &&
    request &&
    !["ISSUED", "CANCELLED"].includes(request.status) &&
    (may("Cancel", "BG Requests") || request.createdBy === actor.userId);
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast({ title: done, description: request?.referenceNumber });
      await load();
      return true;
    } catch (error) {
      toast({
        title: "That was not done",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const open = bg && !isClosedBg(bg);
  const stepped = [
    BG_COLLECTIONS.extensions,
    BG_COLLECTIONS.invocations,
    BG_COLLECTIONS.cancellations,
  ].some((name) =>
    related[name].some(
      (row) => !["REJECTED", "CANCELLED"].includes(String(row.status)),
    ),
  );
  const amended = related[BG_COLLECTIONS.amendments].some(
    (row) => row.appliedAt || row.applyPending,
  );
  const changes = bg
    ? bgChangeRule(
        settings.data,
        {
          entryType: bg.entryType,
          status: bg.status,
          addedOn: toBgDateInput(bg.createdAt) || null,
        },
        stepped || amended,
        bgToday(),
      )
    : null;

  const strip: DailyStat[] = bg
    ? [
        {
          label: "Amount now",
          value: money(bg.currentAmount),
          hint:
            bg.originalAmount !== bg.currentAmount
              ? `Issued for ${money(bg.originalAmount)}`
              : undefined,
        },
        {
          label: "Expiry",
          value: formatBgDate(bg.currentExpiryDate),
          hint: open ? dayWords(bg.currentExpiryDate) : undefined,
        },
        {
          label: "Claim expiry",
          value: formatBgDate(bg.currentClaimExpiryDate),
          hint: open ? dayWords(bg.currentClaimExpiryDate) : undefined,
        },
        {
          label: "Margin",
          value: money(
            bg.fdMarginAmount + bg.cashMarginAmount + bg.otherCollateralAmount,
          ),
          hint: `Needed ${money(bg.requiredMarginAmount)}`,
        },
        { label: "Original is with", value: bg.currentCustodian || "-" },
      ]
    : [
        { label: "Requested amount", value: money(request!.requestedAmount) },
        { label: "Expiry", value: formatBgDate(request!.proposedExpiryDate) },
        {
          label: "Claim expiry",
          value: formatBgDate(request!.proposedClaimExpiryDate),
        },
        { label: "Required margin", value: money(request!.requiredMarginAmount) },
        {
          label: position ? "Waiting for" : "Requested by",
          value: position ? position.stage.name : request!.requestedByName || "-",
          hint: position
            ? `Stage ${position.index + 1} of ${position.plan.length}`
            : undefined,
        },
      ];

  const needed = BG_DOCUMENT_STEPS.filter(([, , on]) =>
    bg ? on === "bg" && open : on === "request",
  )
    .filter(
      ([key]) =>
        key !== "mandatoryRequestDocuments" ||
        (settings.approvalRequired && editable),
    )
    .map(([key, step]) => ({ step, types: settings[key] }));

  return (
    <div className="space-y-4">
      <PageHeader
        backHref="/bank-guarantee/register"
        backLabel="Back to BG register"
        title={bg?.bankBgNumber || request?.referenceNumber || id}
        badge={<BGStatus status={live} />}
        actions={
          <>
            {editable && (
              <>
                <Button asChild variant="outline">
                  <Link href={`/bank-guarantee/${request.id}/edit`}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit
                  </Link>
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => submitBGRequest(request.id, actor),
                      "BG request submitted",
                    )
                  }
                >
                  {busy ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-4 w-4" />
                  )}
                  Submit
                </Button>
              </>
            )}
            {request && decisions.length > 0 && (
              <BGDecisionButtons request={request} onDone={() => void load()} />
            )}
            {!bg &&
              request?.status === "APPROVED" &&
              (may("Issue", "BG Issuance") || may("Add", "BG Issuance")) && (
                <Button asChild>
                  <Link href={`/bank-guarantee/${request.id}/issue`}>
                    Issue BG
                  </Link>
                </Button>
              )}
            {withdrawable && (
              <Button variant="outline" onClick={() => setWithdrawing(true)}>
                <Ban className="mr-2 h-4 w-4" />
                Cancel Request
              </Button>
            )}
            {bg && changes?.edit && may("Edit", "BG Register") && (
              <Button asChild variant="outline">
                <Link href={`/bank-guarantee/${bg.id}/edit`}>
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit
                </Link>
              </Button>
            )}
            {bg && changes?.remove && may("Delete", "BG Register") && (
              <Button variant="outline" onClick={() => setDeleting(true)}>
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
            )}
            {open && may("Add", "Extension & Amendment") && (
              <Button asChild variant="outline">
                <Link href={`/bank-guarantee/${bg.id}/extend`}>Extend</Link>
              </Button>
            )}
            {open && may("Add", "Invocation & Claims") && (
              <Button asChild variant="outline">
                <Link href={`/bank-guarantee/${bg.id}/invoke`}>
                  Record Claim
                </Link>
              </Button>
            )}
            {open && may("Request", "Cancellation & Release") && (
              <Button asChild variant="outline">
                <Link href={`/bank-guarantee/${bg.id}/cancel`}>
                  Cancel BG
                </Link>
              </Button>
            )}
          </>
        }
      />
      {request?.approvalComments && !bg && (
        <BGNotice>
          {bgLabel(request.status)}: {request.approvalComments}
        </BGNotice>
      )}
      <DailyStatStrip items={strip} />
      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="flex h-auto justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          {bg && <TabsTrigger value="changes">Changes</TabsTrigger>}
          {bg && <TabsTrigger value="original">Original BG</TabsTrigger>}
          <TabsTrigger value="money">Margin & Charges</TabsTrigger>
          <TabsTrigger value="approval">Approval</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          <Facts
            title="Guarantee"
            rows={[
              ["Reference", bg?.internalReferenceNumber || request?.referenceNumber],
              ["Bank BG number", bg?.bankBgNumber],
              ["Purpose", bgLabel(record.purpose)],
              ["Beneficiary", record.beneficiaryName],
              ["Project", record.projectName],
              ["Bank", bg?.bankName || request?.preferredBankName],
              ["Issue date", bg && formatBgDate(bg.issueDate)],
              [
                "Start date",
                formatBgDate(bg?.startDate ?? request?.proposedStartDate),
              ],
              [
                "First expiry",
                bg &&
                  toBgDate(bg.originalExpiryDate)?.getTime() !==
                    toBgDate(bg.currentExpiryDate)?.getTime() &&
                  formatBgDate(bg.originalExpiryDate),
              ],
              ["Claim period", `${record.claimPeriodDays || 0} days`],
              ["Auto-extension clause", record.autoExtensionClause ? "Yes" : "No"],
              [
                bg?.entryType === "DIRECT" ? "Added directly by" : "Requested by",
                bg?.entryType === "DIRECT"
                  ? bg.createdByName
                  : request?.requestedByName || bg?.createdByName,
              ],
              ["Description", request?.description],
              ["Remarks", record.remarks],
            ].filter(([, value]) => value) as Array<[string, ReactNode]>}
          />
          {(contract?.contractReference ||
            contract?.contractNumber ||
            contract?.tenderNumber ||
            contract?.workOrderNumber ||
            Number(contract?.contractValue) > 0) && (
            <Facts
              title="Contract"
              rows={[
                ["Tender", contract?.tenderNumber],
                [
                  "Contract",
                  contract?.contractNumber || contract?.contractReference,
                ],
                ["Work order", contract?.workOrderNumber],
                ["Contract value", money(contract?.contractValue)],
                ["Required BG %", `${contract?.bgPercentage || 0}%`],
                [
                  "Required BG",
                  money(
                    calculateRequiredBgAmount(
                      contract?.contractValue || 0,
                      contract?.bgPercentage || 0,
                    ),
                  ),
                ],
              ]}
            />
          )}
        </TabsContent>
        <TabsContent value="documents">
          <BGDocumentPanel
            requestId={request?.id}
            bgId={bg?.id}
            needed={needed}
          />
        </TabsContent>
        {bg && (
          <TabsContent value="changes" className="space-y-4">
            <List
              title="Extensions"
              noun="extension"
              rows={related[BG_COLLECTIONS.extensions]}
              columns={[
                { header: "Requested", mobile: "title", cell: (row) => <DateText date={row.requestDate} /> },
                { header: "From", cell: (row) => <DateText date={row.previousExpiryDate} /> },
                { header: "To", cell: (row) => <DateText date={row.proposedExpiryDate} /> },
                { header: "Commission", align: "right", cell: (row) => money(row.additionalCommission) },
                { header: "Reason", cell: (row) => row.reason || "-" },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
            <List
              title="Amendments"
              noun="amendment"
              rows={related[BG_COLLECTIONS.amendments]}
              columns={[
                { header: "Number", mobile: "title", cell: (row) => row.amendmentNumber || "-" },
                { header: "Type", cell: (row) => bgLabel(row.amendmentType) },
                { header: "New value", cell: (row) => row.proposedValue || "-" },
                { header: "Reason", cell: (row) => row.reason || "-" },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
            <List
              title="Claims"
              noun="claim"
              rows={related[BG_COLLECTIONS.invocations]}
              columns={[
                { header: "Notice", mobile: "title", cell: (row) => row.noticeNumber || "-" },
                { header: "Received", cell: (row) => <DateText date={row.receivedDate} /> },
                { header: "Claimed", align: "right", cell: (row) => money(row.claimedAmount) },
                { header: "Paid", align: "right", cell: (row) => money(row.settlementAmount) },
                { header: "Reason", cell: (row) => row.claimReason || "-" },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
            <List
              title="Cancellation"
              noun="request"
              rows={related[BG_COLLECTIONS.cancellations]}
              columns={[
                { header: "Requested", mobile: "title", cell: (row) => <DateText date={row.requestDate} /> },
                { header: "Reason", cell: (row) => row.reason || "-" },
                { header: "Bank reference", cell: (row) => row.bankReference || "-" },
                { header: "Confirmed", cell: (row) => <DateText date={row.bankConfirmationDate} /> },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
          </TabsContent>
        )}
        {bg && (
          <TabsContent value="original" className="space-y-4">
            <List
              title="Movements"
              noun="movement"
              rows={related[BG_COLLECTIONS.movements]}
              columns={[
                { header: "Movement", mobile: "title", cell: (row) => bgLabel(row.movementType) },
                { header: "Date", cell: (row) => <DateText date={row.dispatchDate} /> },
                { header: "From", cell: (row) => row.fromLocation || "-" },
                { header: "To", cell: (row) => row.toLocation || "-" },
                { header: "Tracking", cell: (row) => row.trackingNumber || "-" },
                { header: "Now with", cell: (row) => row.currentCustodian || "-" },
              ]}
            />
            <List
              title="Acknowledgements"
              noun="acknowledgement"
              rows={related[BG_COLLECTIONS.acknowledgements]}
              columns={[
                { header: "Number", mobile: "title", cell: (row) => row.acknowledgementNumber || "-" },
                { header: "Delivered", cell: (row) => <DateText date={row.deliveryDate} /> },
                { header: "Received by", cell: (row) => row.receivedBy || "-" },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
          </TabsContent>
        )}
        <TabsContent value="money" className="space-y-4">
          <Facts
            title="Margin"
            rows={[
              ["Margin type", BG_MARGIN_TYPES.find(([value]) => value === request?.marginType)?.[1]],
              ["Margin %", `${record.marginPercentage || 0}%`],
              ["Required", money(record.requiredMarginAmount)],
              ["FD margin", money(record.fdMarginAmount)],
              ["Cash margin", money(record.cashMarginAmount)],
              ["Other collateral", money(record.otherCollateralAmount)],
            ]}
          />
          <List
            title="Fixed deposits held"
            noun="deposit"
            rows={deposits}
            columns={[
              { header: "FD", mobile: "title", cell: (row) => row.fdNumber },
              { header: "Assigned", align: "right", cell: (row) => money(row.assignmentAmount, "INR") },
              { header: "Held now", align: "right", cell: (row) => money(assignmentOutstanding(row), "INR") },
              { header: "Until", cell: (row) => <DateText date={row.obligationEndDate} /> },
              { header: "Status", mobile: "aside", cell: status },
            ]}
          />
          {bg && (
            <List
              title="Charges"
              noun="entry"
              rows={related[BG_COLLECTIONS.commissions]}
              columns={[
                { header: "Type", mobile: "title", cell: (row) => bgLabel(row.commissionType) },
                { header: "From", cell: (row) => <DateText date={row.calculationFromDate} /> },
                { header: "To", cell: (row) => <DateText date={row.calculationToDate} /> },
                { header: "Charged", align: "right", cell: (row) => money(row.bankChargedCommission) },
                { header: "GST", align: "right", cell: (row) => money(row.gstAmount) },
                { header: "Difference", align: "right", cell: (row) => money(row.differenceAmount) },
                {
                  header: "Status",
                  mobile: "aside",
                  cell: (row) => status({ status: row.reconciliationStatus }),
                },
              ]}
            />
          )}
        </TabsContent>
        <TabsContent value="approval">
          {request?.approvalStatus === "NOT_REQUIRED" ||
          bg?.entryType === "DIRECT" ? (
            <BGNotice>
              {bg?.entryType === "DIRECT"
                ? "This BG was added directly to the register, so it has no approval."
                : "No approval was needed when this request was submitted."}
            </BGNotice>
          ) : (
            <List
              title="Approval"
              noun="step"
              rows={approvals}
              columns={[
                { header: "Stage", mobile: "title", cell: (row) => /^[A-Z_]+$/.test(String(row.stage)) ? bgLabel(row.stage) : row.stage || "-" },
                { header: "Asked on", cell: (row) => <DateText date={row.requestedAt} /> },
                { header: "Decided by", cell: (row) => row.decidedByName || "-" },
                { header: "Decided on", cell: (row) => <DateText date={row.decidedAt} /> },
                { header: "Remarks", cell: (row) => row.comments || "-" },
                { header: "Status", mobile: "aside", cell: status },
              ]}
            />
          )}
        </TabsContent>
        <TabsContent value="history">
          <List
            title="History"
            noun="entry"
            rows={history}
            columns={[
              { header: "Date", cell: (row) => <DateText date={row.createdAt} /> },
              { header: "What", mobile: "title", cell: (row) => row.summary || bgLabel(row.action) },
              { header: "By", cell: (row) => row.userName || "-" },
              { header: "Reason", cell: (row) => row.reason || "-" },
            ]}
          />
        </TabsContent>
      </Tabs>
      <FormDialog
        open={deleting}
        onOpenChange={(next) => !busy && setDeleting(next)}
        size="sm"
        title={`Delete ${bg?.bankBgNumber ?? ""}?`}
        description="It leaves the register, and the bank limit, deposits and cash margin it holds are given back. The history keeps who deleted it and why."
        submitLabel="Delete BG"
        cancelLabel="Keep It"
        submitting={busy}
        submitDisabled={!reason.trim()}
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            await deleteBankGuarantee(bg!.id, reason, actor);
            toast({ title: "BG deleted", description: bg!.bankBgNumber });
            router.push("/bank-guarantee/register");
          } catch (error) {
            toast({
              title: "The BG was not deleted",
              description: error instanceof Error ? error.message : "Try again.",
              variant: "destructive",
            });
            setBusy(false);
          }
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="bg-delete" className="text-xs font-medium">
            Reason
            <span className="ml-0.5 text-rose-500" aria-hidden="true">
              *
            </span>
          </Label>
          <Textarea
            id="bg-delete"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </FormDialog>
      <FormDialog
        open={withdrawing}
        onOpenChange={(next) => !busy && setWithdrawing(next)}
        size="sm"
        title="Cancel this request?"
        description="The bank limit and the fixed deposits it holds are given back."
        submitLabel="Cancel Request"
        cancelLabel="Keep It"
        submitting={busy}
        submitDisabled={!reason.trim()}
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            await act(
              () => cancelBGRequest(request!.id, reason, actor),
              "BG request cancelled",
            )
          )
            setWithdrawing(false);
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="bg-withdraw" className="text-xs font-medium">
            Reason
            <span className="ml-0.5 text-rose-500" aria-hidden="true">
              *
            </span>
          </Label>
          <Textarea
            id="bg-withdraw"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </FormDialog>
    </div>
  );
}
function dayWords(date: unknown) {
  const days = daysToBgDate(date);
  if (days === null) return undefined;
  return days < 0
    ? `${-days} days ago`
    : days === 0
      ? "Today"
      : `In ${days} days`;
}
