"use client";

/** The extensions, claims or cancellations of one guarantee: asking for one, moving it along, and ending it. */

import { useState } from "react";
import { Plus } from "lucide-react";
import { BGStepDecision } from "@/components/bank-guarantee/bg-decisions";
import {
  arrangeColumns,
  BG_LIST,
  BG_PINNED,
  bgFields,
  BGStatus,
  DateText,
  FormField,
  useBG,
  type KeyedColumn,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import {
  BGStepDocuments,
  useBGDocuments,
} from "@/components/bank-guarantee/document-panel";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataList } from "@/components/shared/data-list";
import { FormDialog } from "@/components/shared/form-dialog";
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
  addBgDays,
  bgLabel,
  bgToday,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { bgStepDocuments } from "@/lib/bank-guarantee-config";
import { missingBGDocumentTypes } from "@/lib/bank-guarantee-documents";
import { missingBGFields, type BGFormKey } from "@/lib/bank-guarantee-fields";
import {
  BG_STEP_ENDED,
  BG_STEP_STATUSES,
  closeBGInvocation,
  completeBGCancellation,
  completeBGExtension,
  createBGExtension,
  createBGInvocation,
  requestBGCancellation,
  setBGStepStatus,
  type BGStepKind,
} from "@/lib/bank-guarantee-service";

const KIND = {
  extensions: {
    title: "Extensions",
    one: "Extension",
    noun: "extension",
    resource: "Extension & Amendment",
    form: "extension",
    add: "Add",
    finish: ["Complete"],
    end: "Complete",
  },
  invocations: {
    title: "Claims",
    one: "Claim",
    noun: "claim",
    resource: "Invocation & Claims",
    form: "invocation",
    add: "Add",
    finish: ["Close", "Approve Settlement"],
    end: "Close Claim",
  },
  cancellations: {
    title: "Cancellation and release",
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
type Asking = { row: Row; what: "finish" | "withdraw" } | null;
/** Why nothing new of this kind can be started now, or "". */
const blockedBy = (
  kind: BGStepKind,
  bg: BankGuarantee,
  open: Record<BGStepKind, boolean>,
) =>
  isClosedBg(bg)
    ? "This BG is closed."
    : kind === "invocations"
      ? ""
      : open.extensions
        ? "This BG has an extension that is not completed yet."
        : open.cancellations
          ? "This BG is being cancelled."
          : kind === "cancellations" && open.invocations
            ? "A claim on this BG is still open."
            : "";

export default function BGSteps({
  kind,
  bg,
  rows,
  open,
  adding,
  onAdding,
  onChanged,
}: {
  kind: BGStepKind;
  bg: BankGuarantee;
  /** Those of this guarantee, the newest first. */
  rows: Row[];
  /** What is under way on it. */
  open: Record<BGStepKind, boolean>;
  adding: boolean;
  onAdding: (open: boolean) => void;
  onChanged: () => unknown;
}) {
  const { toast } = useToast();
  const { actor, may, settings } = useBG();
  const about = KIND[kind];
  const mayAdd = may(about.add, about.resource);
  const mayMove =
    may("Edit", about.resource) || may("Submit to Bank", about.resource);
  const mayFinish = about.finish.some((right) => may(right, about.resource));
  const blocked = blockedBy(kind, bg, open);
  const [form, setForm] = useState<Form>(() => blank[kind]());
  const [asking, setAsking] = useState<Asking>(null);
  const [answer, setAnswer] = useState<Form>({});
  const [working, setWorking] = useState(false);
  // What the step being ended asks for, and what its BG already has.
  const asked =
    asking?.what === "finish"
      ? bgStepDocuments(settings, kind, Boolean(asking.row.approvalId))
      : [];
  const papers = useBGDocuments({ bgId: asked.length ? bg.id : undefined });

  const change = (changes: Form) => setForm((now) => ({ ...now, ...changes }));
  const f = bgFields(about.form, settings.fields, form, change);
  const ended = (row: Row) => BG_STEP_ENDED.includes(String(row.status));
  const run = async (work: () => Promise<unknown>, done: string) => {
    setWorking(true);
    try {
      await work();
      toast({ title: done, description: bg.bankBgNumber });
      await onChanged();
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
  const closeForm = () => {
    setForm(blank[kind]());
    onAdding(false);
  };
  const save = async () => {
    const missing = missingBGFields(settings.fields, about.form, form);
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    const input = { bgId: bg.id, ...form } as never;
    const saved = await run(
      () =>
        kind === "extensions"
          ? createBGExtension(input, actor)
          : kind === "invocations"
            ? createBGInvocation(input, actor)
            : requestBGCancellation(input, actor),
      `${about.one} recorded`,
    );
    if (saved) closeForm();
  };
  const ask = (row: Row, what: "finish" | "withdraw") => {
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
    const { row } = asking;
    const done = await run(
      () =>
        kind === "extensions"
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
      kind === "cancellations"
          ? "BG closed, limit and margin released"
          : `${about.one} ${kind === "extensions" ? "completed" : "closed"}`,
    );
    if (done) setAsking(null);
  };

  const amount = (value: unknown) => (
    <span className="whitespace-nowrap tabular-nums">
      {formatBgCurrency(Number(value || 0), bg.currency)}
    </span>
  );
  const by = (row: Row) => row.createdByName || "-";
  const own: Record<BGStepKind, KeyedColumn<Row>[]> = {
    extensions: [
      {
        key: "requested",
        header: "Requested",
        mobile: "title",
        cell: (row) => <DateText date={row.requestDate} />,
      },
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
        cell: (row) => <DateText date={row.proposedClaimExpiryDate} />,
      },
      {
        key: "commission",
        header: "Commission",
        align: "right",
        cell: (row) => amount(row.additionalCommission),
      },
      {
        key: "margin",
        header: "Extra margin",
        align: "right",
        cell: (row) => amount(row.additionalMarginAmount),
      },
    ],
    invocations: [
      {
        key: "notice",
        header: "Notice",
        mobile: "title",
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
        cell: (row) => amount(row.claimedAmount),
      },
      {
        key: "paid",
        header: "Paid",
        align: "right",
        cell: (row) => amount(row.settlementAmount),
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
        mobile: "title",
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
              aria-label={`Status of the ${about.noun}`}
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
          {kind !== "invocations" && (
            <BGStepDecision
              kind={kind}
              row={row}
              onDone={() => void onChanged()}
            />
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
  const missing = missingBGDocumentTypes(asked, papers.rows ?? []);
  const mustAdd =
    settings.documentCheck === "stop" &&
    papers.rows !== null &&
    missing.length > 0;
  const charges = row
    ? [row.additionalCommission, row.gstAmount, row.otherCharges].map(Number)
    : [];
  const awaited =
    (settings.requireBeneficiaryRelease && !answer.clientReleaseReceived) ||
    (settings.requireOriginalReturn && !answer.originalBgReturned);

  return (
    <>
      <TableCard
        className={BG_LIST}
        title={about.title}
        count={rows.length}
        noun={about.noun}
        scroll="natural"
        actions={
          mayAdd ? (
            <Button
              type="button"
              size="sm"
              disabled={Boolean(blocked)}
              onClick={() => onAdding(true)}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              New {about.one}
            </Button>
          ) : undefined
        }
        footer={mayAdd && blocked ? blocked : undefined}
      >
        <DataList
          frameless
          dense
          rows={rows}
          columns={columns}
          empty={
            <p className="p-5 text-sm text-muted-foreground">
              No {about.noun} recorded yet.
            </p>
          }
        />
      </TableCard>

      <FormDialog
        open={adding && mayAdd && !blocked}
        onOpenChange={(next) => !next && !working && closeForm()}
        size="lg"
        title={`New ${about.one}`}
        description={`${bg.bankBgNumber} · ${formatBgCurrency(bg.currentAmount, bg.currency)} · expires ${formatBgDate(bg.currentExpiryDate)} · claim until ${formatBgDate(bg.currentClaimExpiryDate)}`}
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
          {kind === "extensions" && (
            <>
              {f.date("proposedExpiryDate", {
                tip: "The claim expiry moves with it, by this BG's claim period.",
                onSet: (value) =>
                  change({
                    proposedExpiryDate: value,
                    proposedClaimExpiryDate: addBgDays(
                      value,
                      bg.claimPeriodDays ?? settings.defaultClaimPeriodDays,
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
                      ...(claimType === "FULL"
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
        title={`${about.end}: ${bg.bankBgNumber}`}
        description={
          kind === "extensions"
              ? `Expiry becomes ${formatBgDate(row?.proposedExpiryDate)} and claim expiry ${formatBgDate(row?.proposedClaimExpiryDate)}.`
              : kind === "invocations"
                ? "What the bank paid comes off the BG amount and its bank limit."
                : "The bank limit, fixed deposits and cash margin it holds are given back."
        }
        submitting={working}
        submitLabel={about.end}
        submitDisabled={mustAdd || Boolean(papers.adding)}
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
          {asked.length > 0 && (
            <BGStepDocuments
              papers={papers}
              types={asked}
              missing={missing}
              note={
                settings.documentCheck === "stop"
                  ? `Add what is missing to ${kind === "extensions" ? "complete this extension" : kind === "invocations" ? "close this claim" : "close this BG"}.`
                  : "You can go on without them. What is missing is recorded."
              }
            />
          )}
          {kind !== "extensions" && (
            <FormField
              id="bg-answer-comments"
              label="Remarks"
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
              {charges.some((charge) => charge > 0) ? (
                <>
                  Commission {amount(charges[0])}, GST {amount(charges[1])} and
                  other charges {amount(charges[2])} are added to the BG and to
                  Commission Reconciliation.
                </>
              ) : (
                "No commission or charges were entered for this extension."
              )}
            </p>
          )}
        </div>
      </FormDialog>
      <ConfirmDialog
        open={asking?.what === "withdraw"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Withdraw this ${about.noun}?`}
        description={`BG ${bg.bankBgNumber} goes back to what its dates say.`}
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
    </>
  );
}
