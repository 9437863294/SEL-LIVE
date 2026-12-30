"use client";

/** Extensions, claims and cancellations: what is under way, moving it along, and ending it. */

import { useMemo, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import {
  arrangeColumns,
  BG_LIST,
  BG_PINNED,
  bgFields,
  bgOptions,
  BGDenied,
  BGFailed,
  BGLoading,
  BGStatus,
  DateText,
  FormField,
  RefreshButton,
  useBG,
  useBGRecords,
  type KeyedColumn,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { FormDialog } from "@/components/shared/form-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  addBgDays,
  bgLabel,
  bgToday,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  toBgDate,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { isNamed } from "@/lib/bank-guarantee-config";
import { missingBGFields, type BGFormKey } from "@/lib/bank-guarantee-fields";
import {
  BG_STEP_ENDED,
  BG_STEP_STATUSES,
  closeBGInvocation,
  completeBGCancellation,
  completeBGExtension,
  createBGExtension,
  createBGInvocation,
  decideBGStep,
  requestBGCancellation,
  setBGStepStatus,
  type BGStepKind,
} from "@/lib/bank-guarantee-service";

const KIND = {
  extensions: {
    title: "BG Extensions",
    one: "Extension",
    noun: "extension",
    resource: "Extension & Amendment",
    form: "extension",
    add: "Add",
    finish: ["Complete"],
    end: "Complete",
  },
  invocations: {
    title: "Claims on BGs",
    one: "Claim",
    noun: "claim",
    resource: "Invocation & Claims",
    form: "invocation",
    add: "Add",
    finish: ["Close", "Approve Settlement"],
    end: "Close Claim",
  },
  cancellations: {
    title: "BG Cancellation & Release",
    one: "Cancellation",
    noun: "cancellation",
    resource: "Cancellation & Release",
    form: "cancellation",
    add: "Request",
    finish: ["Complete"],
    end: "Close BG",
  },
} as const satisfies Record<
  BGStepKind,
  { form: BGFormKey; [detail: string]: unknown }
>;

const blank = {
  extensions: () => ({
    proposedExpiryDate: "",
    proposedClaimExpiryDate: "",
    clientRequestReference: "",
    additionalMarginAmount: 0,
    additionalCommission: 0,
    gstAmount: 0,
    otherCharges: 0,
    reason: "",
  }),
  invocations: () => ({
    noticeNumber: "",
    noticeDate: bgToday(),
    receivedDate: bgToday(),
    claimType: "FULL",
    claimedAmount: 0,
    bankReference: "",
    legalReviewRequired: true,
    projectResponse: "",
    commercialResponse: "",
    legalOpinion: "",
    financeResponse: "",
    claimReason: "",
  }),
  cancellations: () => ({
    bankSubmissionDate: "",
    bankReference: "",
    projectCompletionConfirmed: false,
    clientReleaseReceived: false,
    originalBgReturned: false,
    noClaimConfirmationReceived: false,
    reason: "",
    remarks: "",
  }),
};
type Form = Record<string, any>;
type Asking = { row: Row; what: "refuse" | "finish" | "withdraw" } | null;

export default function BGLifecycleWorkspace({
  kind,
  initialBgId,
  embedded = false,
}: {
  kind: BGStepKind;
  /** Arriving from a guarantee's own page: the form opens with it chosen. */
  initialBgId?: string;
  /** Under a tab of a page that has its own title. */
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { actor, may, settings, waiting } = useBG();
  const about = KIND[kind];
  const mayView = may("View", about.resource);
  const mayAdd = may(about.add, about.resource);
  const mayMove =
    may("Edit", about.resource) || may("Submit to Bank", about.resource);
  const mayFinish = about.finish.some((right) => may(right, about.resource));
  const names = useMemo(
    () => [BG_COLLECTIONS.guarantees, BG_COLLECTIONS[kind]],
    [kind],
  );
  const { rows, loading, failed, busy, reload } = useBGRecords(
    names,
    !waiting && mayView,
  );
  const [adding, setAdding] = useState(Boolean(initialBgId));
  const [bgId, setBgId] = useState(initialBgId || "");
  const [form, setForm] = useState<Form>(() => blank[kind]());
  const [asking, setAsking] = useState<Asking>(null);
  const [answer, setAnswer] = useState<Form>({});
  const [working, setWorking] = useState(false);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"open" | "all">("open");

  const guarantees = rows<BankGuarantee>(BG_COLLECTIONS.guarantees);
  const steps = useMemo(
    () =>
      rows(BG_COLLECTIONS[kind]).sort(
        (a, b) =>
          (toBgDate(b.createdAt || b.requestDate)?.getTime() || 0) -
          (toBgDate(a.createdAt || a.requestDate)?.getTime() || 0),
      ),
    [kind, rows],
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what={`see BG ${about.noun}s`} />;

  const bg = guarantees.find((row) => row.id === bgId);
  const party = (row: Row) =>
    guarantees.find((entry) => entry.id === row.bgId) ?? row;
  const change = (changes: Form) => setForm((now) => ({ ...now, ...changes }));
  const f = bgFields(about.form, settings.fields, form, change);
  const ended = (row: Row) => BG_STEP_ENDED.includes(String(row.status));
  const approvers =
    kind === "extensions"
      ? settings.extensionApprovers
      : settings.cancellationApprovers;
  const mayDecide = (row: Row) =>
    kind !== "invocations" &&
    row.status === "PENDING_APPROVAL" &&
    may("Approve", about.resource) &&
    (actor.role === "Super Admin" ||
      (isNamed(approvers, actor) &&
        (settings.allowSelfApproval || row.createdBy !== actor.userId)));

  const run = async (work: () => Promise<unknown>, done: string) => {
    setWorking(true);
    try {
      await work();
      toast({ title: done });
      reload();
      return true;
    } catch (error) {
      toast({
        title: "That was not done",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      return false;
    } finally {
      setWorking(false);
    }
  };
  const openForm = () => {
    setForm(blank[kind]());
    setBgId("");
    setAdding(true);
  };
  const save = async () => {
    const missing = [
      ...(bgId ? [] : ["Bank Guarantee"]),
      ...missingBGFields(settings.fields, about.form, form),
    ];
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    const input = { bgId, ...form } as never;
    const saved = await run(
      () =>
        kind === "extensions"
          ? createBGExtension(input, actor)
          : kind === "invocations"
            ? createBGInvocation(input, actor)
            : requestBGCancellation(input, actor),
      `${about.one} recorded`,
    );
    if (saved) setAdding(false);
  };
  const ask = (row: Row, what: "refuse" | "finish" | "withdraw") => {
    setAnswer(
      what === "finish"
        ? {
            settlementAmount: 0,
            settlementDate: bgToday(),
            bankConfirmationDate: bgToday(),
            cancellationEffectiveDate: bgToday(),
            bankReference: row.bankReference || "",
            clientReleaseReceived: Boolean(row.clientReleaseReceived),
            originalBgReturned: Boolean(row.originalBgReturned),
            authorizedOverride: false,
            comments: "",
          }
        : { comments: "" },
    );
    setAsking({ row, what });
  };
  const finish = async () => {
    if (!asking) return;
    const { row, what } = asking;
    const done = await run(
      () =>
        what === "refuse"
          ? decideBGStep(
              kind as "extensions" | "cancellations",
              row.id,
              "REJECT",
              answer.comments,
              actor,
            )
          : kind === "extensions"
            ? completeBGExtension(row.id, actor)
            : kind === "invocations"
              ? closeBGInvocation(
                  row.id,
                  {
                    settlementAmount: Number(answer.settlementAmount || 0),
                    settlementDate: answer.settlementDate,
                    comments: answer.comments,
                  },
                  actor,
                )
              : completeBGCancellation(
                  row.id,
                  {
                    bankConfirmationDate: answer.bankConfirmationDate,
                    cancellationEffectiveDate: answer.cancellationEffectiveDate,
                    bankReference: answer.bankReference,
                    clientReleaseReceived: answer.clientReleaseReceived,
                    originalBgReturned: answer.originalBgReturned,
                    authorizedOverride: answer.authorizedOverride,
                    comments: answer.comments,
                  },
                  actor,
                ),
      what === "refuse"
        ? `${about.one} refused`
        : kind === "cancellations"
          ? "BG closed, limit and margin released"
          : `${about.one} ${kind === "extensions" ? "completed" : "closed"}`,
    );
    if (done) setAsking(null);
  };

  const term = search.trim().toLowerCase();
  const shown = steps.filter(
    (row) =>
      (show === "all" || !ended(row)) &&
      (!term ||
        `${row.bgNumber} ${party(row).beneficiaryName} ${party(row).projectName} ${row.noticeNumber ?? ""}`
          .toLowerCase()
          .includes(term)),
  );
  const amount = (value: unknown, row: Row) => (
    <span className="whitespace-nowrap tabular-nums">
      {formatBgCurrency(
        Number(value || 0),
        String(party(row).currency || "INR"),
      )}
    </span>
  );
  const by = (row: Row) => row.createdByName || "-";
  const own: Record<BGStepKind, KeyedColumn<Row>[]> = {
    extensions: [
      { key: "reason", header: "Reason", cell: (row) => row.reason || "-" },
      {
        key: "from",
        header: "From",
        cell: (row) => <DateText date={row.previousExpiryDate} />,
      },
      {
        key: "to",
        header: "To",
        cell: (row) => <DateText date={row.proposedExpiryDate} />,
      },
      {
        key: "claim",
        header: "New claim expiry",
        className: "hidden 2xl:table-cell",
        cell: (row) => <DateText date={row.proposedClaimExpiryDate} />,
      },
      {
        key: "commission",
        header: "Commission",
        align: "right",
        cell: (row) => amount(row.additionalCommission, row),
      },
      {
        key: "margin",
        header: "Extra margin",
        align: "right",
        className: "hidden 2xl:table-cell",
        cell: (row) => amount(row.additionalMarginAmount, row),
      },
    ],
    invocations: [
      {
        key: "notice",
        header: "Notice",
        cell: (row) => row.noticeNumber || "-",
      },
      {
        key: "received",
        header: "Received",
        cell: (row) => <DateText date={row.receivedDate} />,
      },
      {
        key: "claimed",
        header: "Claimed",
        align: "right",
        cell: (row) => amount(row.claimedAmount, row),
      },
      {
        key: "paid",
        header: "Paid",
        align: "right",
        cell: (row) => amount(row.settlementAmount, row),
      },
      {
        key: "reason",
        header: "Reason",
        cell: (row) => row.claimReason || "-",
      },
    ],
    cancellations: [
      {
        key: "bankReference",
        header: "Bank reference",
        cell: (row) => row.bankReference || "-",
      },
      {
        key: "requested",
        header: "Requested",
        cell: (row) => <DateText date={row.requestDate} />,
      },
      {
        key: "release",
        header: "Release",
        cell: (row) => (row.clientReleaseReceived ? "Received" : "Awaited"),
      },
      {
        key: "original",
        header: "Original",
        cell: (row) => (row.originalBgReturned ? "Returned" : "Awaited"),
      },
      { key: "reason", header: "Reason", cell: (row) => row.reason || "-" },
    ],
  };
  const columns = arrangeColumns<Row>(settings.columns, kind, [
    { key: "by", header: "Asked by", cell: by },
    {
      key: "number",
      header: "BG number",
      mobile: "title",
      cell: (row) => (
        <CellLink
          href={`/bank-guarantee/${row.bgId}`}
          className="font-medium text-indigo-700 hover:underline"
        >
          {row.bgNumber}
        </CellLink>
      ),
    },
    {
      key: "beneficiary",
      header: "Beneficiary",
      cell: (row) => party(row).beneficiaryName || "-",
    },
    {
      key: "project",
      header: "Project",
      cell: (row) => party(row).projectName || "-",
    },
    ...own[kind],
    {
      key: "status",
      header: "Status",
      mobile: "aside",
      cell: (row) =>
        mayMove && !ended(row) && row.status !== "PENDING_APPROVAL" ? (
          <Select
            value={String(row.status)}
            onValueChange={(status) =>
              status === "CANCELLED"
                ? ask(row, "withdraw")
                : void run(
                    () => setBGStepStatus(kind, row.id, status, actor),
                    "Status changed",
                  )
            }
          >
            <SelectTrigger
              aria-label={`Status of ${row.bgNumber}`}
              className="h-8 min-w-[11rem]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[
                ...new Set([String(row.status), ...BG_STEP_STATUSES[kind]]),
              ].map((status) => (
                <SelectItem key={status} value={status}>
                  {bgLabel(status)}
                </SelectItem>
              ))}
              {kind !== "invocations" && (
                <SelectItem value="CANCELLED">Withdraw</SelectItem>
              )}
            </SelectContent>
          </Select>
        ) : (
          <BGStatus status={row.status} />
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
          {mayDecide(row) && (
            <>
              <Button
                size="sm"
                disabled={working}
                onClick={() =>
                  void run(
                    () =>
                      decideBGStep(
                        kind as "extensions" | "cancellations",
                        row.id,
                        "APPROVE",
                        "",
                        actor,
                      ),
                    `${about.one} approved`,
                  )
                }
              >
                <Check className="mr-1.5 h-3.5 w-3.5" />
                Approve
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => ask(row, "refuse")}
              >
                <X className="mr-1.5 h-3.5 w-3.5" />
                Refuse
              </Button>
            </>
          )}
          {row.status === "PENDING_APPROVAL" &&
            row.createdBy === actor.userId && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => ask(row, "withdraw")}
              >
                Withdraw
              </Button>
            )}
          {mayFinish && !ended(row) && row.status !== "PENDING_APPROVAL" && (
            <Button size="sm" onClick={() => ask(row, "finish")}>
              {about.end}
            </Button>
          )}
        </span>
      ),
    },
  ]);
  const row = asking?.row;
  const box = (key: string, label: string) => (
    <label
      key={key}
      className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
    >
      <Checkbox
        checked={Boolean(answer[key])}
        onCheckedChange={(value) =>
          setAnswer((now) => ({ ...now, [key]: Boolean(value) }))
        }
      />
      {label}
    </label>
  );
  const answerInput = (
    key: string,
    label: string,
    type: "date" | "number" | "text",
    required = false,
  ) => (
    <FormField id={`bg-answer-${key}`} label={label} required={required}>
      <Input
        id={`bg-answer-${key}`}
        type={type}
        min={type === "number" ? "0" : undefined}
        value={answer[key] || ""}
        onChange={(event) =>
          setAnswer((now) => ({ ...now, [key]: event.target.value }))
        }
      />
    </FormField>
  );
  const awaited =
    (settings.requireBeneficiaryRelease && !answer.clientReleaseReceived) ||
    (settings.requireOriginalReturn && !answer.originalBgReturned);

  const actions = (
    <>
      {mayAdd && (
        <Button onClick={openForm}>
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
        <PageHeader title={about.title} actions={actions} />
      )}
      {failed ? (
        <BGFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <DailyStatStrip
            items={[
              {
                label: "Under way",
                value: steps.filter((entry) => !ended(entry)).length,
              },
              kind === "invocations"
                ? {
                    label: "Claimed, still open",
                    value: formatBgCurrency(
                      steps
                        .filter((entry) => !ended(entry))
                        .reduce(
                          (sum, entry) =>
                            sum +
                            Number(entry.claimedAmount || 0) *
                              Number(party(entry).exchangeRate || 1),
                          0,
                        ),
                      settings.baseCurrency,
                    ),
                  }
                : {
                    label: "Waiting for approval",
                    value: steps.filter(
                      (entry) => entry.status === "PENDING_APPROVAL",
                    ).length,
                  },
              { label: "Ended", value: steps.filter(ended).length },
            ]}
          />
          <TableCard
            className={BG_LIST}
            title={`${about.one}s`}
            count={shown.length}
            total={steps.length}
            noun={about.noun}
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search BG, party, project…",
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
                    <SelectItem value="open">Under way</SelectItem>
                    <SelectItem value="all">All</SelectItem>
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
                  {steps.length
                    ? show === "open" && !term
                      ? "Nothing is under way. Choose All to see what has ended."
                      : `No ${about.noun} matches.`
                    : `No ${about.noun} recorded yet.`}
                </p>
              }
            />
          </TableCard>
        </>
      )}

      <FormDialog
        open={adding && mayAdd && !loading}
        onOpenChange={(open) => !working && setAdding(open)}
        size="lg"
        title={`New ${about.one}`}
        submitting={working}
        submitLabel={
          kind !== "invocations" && settings.approvalRequired
            ? "Send for Approval"
            : "Save"
        }
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField id="bg-step-bg" label="Bank Guarantee" required wide>
            <SearchSelect
              id="bg-step-bg"
              value={bgId}
              onChange={setBgId}
              options={bgOptions(
                guarantees.filter((entry) => !isClosedBg(entry)),
              )}
              placeholder="Choose"
              searchPlaceholder="BG number, beneficiary or project"
            />
            {bg && (
              <p className="text-[11px] text-muted-foreground">
                {formatBgCurrency(bg.currentAmount, bg.currency)} · expires{" "}
                {formatBgDate(bg.currentExpiryDate)} · claim until{" "}
                {formatBgDate(bg.currentClaimExpiryDate)}
              </p>
            )}
          </FormField>
          {kind === "extensions" && (
            <>
              {f.date("proposedExpiryDate", {
                tip: "The claim expiry moves with it, by this BG's claim period.",
                onSet: (value) =>
                  change({
                    proposedExpiryDate: value,
                    proposedClaimExpiryDate: addBgDays(
                      value,
                      bg?.claimPeriodDays ?? settings.defaultClaimPeriodDays,
                    ),
                  }),
              })}
              {f.date("proposedClaimExpiryDate")}
              {f.text("clientRequestReference")}
              {f.number("additionalMarginAmount")}
              {f.number("additionalCommission")}
              {f.number("gstAmount")}
              {f.number("otherCharges")}
              {f.area("reason")}
            </>
          )}
          {kind === "invocations" && (
            <>
              {f.text("noticeNumber")}
              {f.date("noticeDate")}
              {f.date("receivedDate")}
              {f.select(
                "claimType",
                [
                  { value: "FULL", label: "Full" },
                  { value: "PARTIAL", label: "Partial" },
                ],
                {
                  onPick: (claimType) =>
                    change({
                      claimType,
                      ...(claimType === "FULL" && bg
                        ? { claimedAmount: bg.currentAmount }
                        : {}),
                    }),
                },
              )}
              {f.number("claimedAmount")}
              {f.text("bankReference")}
              {f.toggle("legalReviewRequired")}
              {f.area("claimReason")}
              {f.area("projectResponse")}
              {f.area("commercialResponse")}
              {f.area("legalOpinion")}
              {f.area("financeResponse")}
            </>
          )}
          {kind === "cancellations" && (
            <>
              {f.date("bankSubmissionDate")}
              {f.text("bankReference")}
              {f.toggle("projectCompletionConfirmed")}
              {f.toggle("clientReleaseReceived")}
              {f.toggle("originalBgReturned")}
              {f.toggle("noClaimConfirmationReceived")}
              {f.area("reason")}
              {f.area("remarks")}
            </>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={Boolean(asking) && asking?.what !== "withdraw"}
        onOpenChange={(open) => !open && !working && setAsking(null)}
        size="md"
        title={
          asking?.what === "refuse"
            ? `Refuse the ${about.noun} of ${row?.bgNumber}`
            : `${about.end}: ${row?.bgNumber}`
        }
        description={
          asking?.what === "refuse"
            ? "The BG goes back to what it was."
            : kind === "extensions"
              ? `Expiry becomes ${formatBgDate(row?.proposedExpiryDate)} and claim expiry ${formatBgDate(row?.proposedClaimExpiryDate)}.`
              : kind === "invocations"
                ? "What the bank paid comes off the BG amount and its bank limit."
                : "The bank limit, fixed deposits and cash margin it holds are given back."
        }
        submitting={working}
        submitLabel={asking?.what === "refuse" ? "Refuse" : about.end}
        submitDisabled={asking?.what === "refuse" && !answer.comments?.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {asking?.what === "finish" && kind === "invocations" && (
            <>
              {answerInput("settlementAmount", "Paid by the bank", "number")}
              {answerInput("settlementDate", "Settled on", "date", true)}
            </>
          )}
          {asking?.what === "finish" && kind === "cancellations" && (
            <>
              {answerInput(
                "bankConfirmationDate",
                "Confirmed by the bank on",
                "date",
                settings.requireBankCancellationConfirmation,
              )}
              {answerInput(
                "bankReference",
                "Bank reference",
                "text",
                settings.requireBankCancellationConfirmation,
              )}
              {answerInput("cancellationEffectiveDate", "Closed from", "date")}
              <div className="col-span-full grid grid-cols-1 gap-2 sm:grid-cols-2">
                {box("clientReleaseReceived", "Beneficiary's release received")}
                {box("originalBgReturned", "Original BG returned")}
                {awaited &&
                  settings.allowReleaseException &&
                  box("authorizedOverride", "Close anyway, as an exception")}
              </div>
            </>
          )}
          {!(asking?.what === "finish" && kind === "extensions") && (
            <FormField
              id="bg-answer-comments"
              label={asking?.what === "refuse" ? "Reason" : "Remarks"}
              required={asking?.what === "refuse"}
              wide
            >
              <Textarea
                id="bg-answer-comments"
                value={answer.comments || ""}
                onChange={(event) =>
                  setAnswer((now) => ({ ...now, comments: event.target.value }))
                }
              />
            </FormField>
          )}
          {row && asking?.what === "finish" && kind === "extensions" && (
            <p className="col-span-full text-sm text-muted-foreground">
              Commission{" "}
              {formatBgCurrency(Number(row.additionalCommission || 0))}, GST{" "}
              {formatBgCurrency(Number(row.gstAmount || 0))} and other charges{" "}
              {formatBgCurrency(Number(row.otherCharges || 0))} are added to the
              BG and to Commission Reconciliation.
            </p>
          )}
        </div>
      </FormDialog>
      <ConfirmDialog
        open={asking?.what === "withdraw"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Withdraw this ${about.noun}?`}
        description={`BG ${row?.bgNumber ?? ""} goes back to what its dates say.`}
        confirmLabel="Withdraw"
        loading={working}
        onConfirm={async () => {
          if (
            row &&
            (await run(
              () => setBGStepStatus(kind, row.id, "CANCELLED", actor),
              `${about.one} withdrawn`,
            ))
          )
            setAsking(null);
        }}
      />
    </div>
  );
}
