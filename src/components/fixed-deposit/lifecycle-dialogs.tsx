"use client";

/** The forms of a release, renewal, closure and replacement: asking for one, and finishing it with the bank's word. */

import Link from "next/link";
import { useState } from "react";
import {
  BGNotice,
  FormField,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import {
  accountLabel,
  accountOptions,
  fdFields,
  fdOptions,
  useFD,
  useFDAction,
} from "@/components/fixed-deposit/fd-kit";
import { Findings } from "@/components/fixed-deposit/findings";
import type { LifecycleKind } from "@/components/fixed-deposit/lifecycle-workspace";
import { FormDialog } from "@/components/shared/form-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  addTenure,
  assignmentOutstanding,
  daysBetween,
  fdFigures,
  fdHeldBack,
  fdToday,
  formatFdCurrency,
  formatFdDate,
  sameBank,
  toDateInput,
  type FDAssignment,
  type FDClosure,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  assignmentFindings,
  needsApproval,
} from "@/lib/fixed-deposit-config";
import { missingFDFields } from "@/lib/fixed-deposit-fields";
import {
  CLOSURE_TYPES,
  closureNet,
  completeFdClosure,
  completeFdRenewal,
  completeFdReplacement,
  fdCannotEnd,
  fdProjection,
  requestAssignmentRelease,
  requestFdClosure,
  requestFdRenewal,
  requestFdReplacement,
} from "@/lib/fixed-deposit-service";
import type { BankAccount } from "@/lib/types";

type AskProps = {
  deposits: FixedDeposit[];
  assignments: FDAssignment[];
  accounts: BankAccount[];
  initialFdId?: string;
  initialAssignmentId?: string;
  onClose: () => void;
  onDone: () => void;
};
export function AskDialog({
  kind,
  ...props
}: AskProps & { kind: LifecycleKind }) {
  if (kind === "releases") return <ReleaseDialog {...props} />;
  if (kind === "renewals") return <RenewalDialog {...props} />;
  if (kind === "closures") return <ClosureDialog {...props} />;
  return <ReplacementDialog {...props} />;
}

const money2 = (value: number) => Math.round(value * 100) / 100;
const GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2";
const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[11px] text-muted-foreground">{children}</p>
);
/** What the form's button says: asking for it, or doing it at once. */
const useSubmitLabel = (
  step: Parameters<typeof needsApproval>[1],
  otherwise: string,
) =>
  needsApproval(useFD().settings, step) ? "Send for Approval" : otherwise;

const assignmentOptions = (assignments: FDAssignment[]) =>
  assignments
    .filter((item) => ACTIVE_ASSIGNMENT_STATUSES.includes(item.status))
    .map((item) => ({
      value: item.id,
      label: `${item.instrumentType} ${item.instrumentNumber} · FD ${item.fdNumber}`,
      detail: `${formatFdCurrency(assignmentOutstanding(item))} assigned${item.partyName ? ` · ${item.partyName}` : ""}`,
      keywords: [item.projectName || "", item.bankName],
    }));

/* ── release ────────────────────────────────────────────────────────────────────────────────── */

function ReleaseDialog({ assignments, initialAssignmentId = "", onClose, onDone }: AskProps) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const label = useSubmitLabel("RELEASE", "Release");
  const heldBy = (id: string) => {
    const item = assignments.find((entry) => entry.id === id);
    return item && ACTIVE_ASSIGNMENT_STATUSES.includes(item.status)
      ? assignmentOutstanding(item)
      : 0;
  };
  const start = heldBy(initialAssignmentId) ? initialAssignmentId : "";
  const [assignmentId, setAssignmentId] = useState(start);
  const [form, setForm] = useState({
    amount: heldBy(start),
    effectiveDate: fdToday(),
    bankConfirmationReference: "",
    reason: "",
  });
  const [override, setOverride] = useState(false);
  const f = fdFields("release", settings, form, (changes) =>
    setForm((now) => ({ ...now, ...changes })),
  );
  const held = heldBy(assignmentId);
  const without =
    settings.requireReleaseReference &&
    settings.allowReleaseOverride &&
    !form.bankConfirmationReference.trim();
  const save = async () => {
    const missing = [
      ...(assignmentId ? [] : ["Assignment"]),
      ...missingFDFields(settings.fields, "release", form),
      ...(settings.requireReleaseReference &&
      !form.bankConfirmationReference.trim() &&
      !(without && override)
        ? ["Bank reference"]
        : []),
    ];
    if (!filled([...new Set(missing)])) return;
    if (
      await run(
        () =>
          requestAssignmentRelease(
            { assignmentId, ...form, authorizedOverride: without && override },
            actor,
          ),
        (outcome) =>
          outcome === "PENDING"
            ? "Release sent for approval"
            : `${formatFdCurrency(form.amount)} released`,
      )
    )
      onClose();
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="lg"
      title="New Release"
      submitLabel={label}
      submitting={working}
      submitDisabled={form.amount > held && Boolean(assignmentId)}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className={GRID}>
        <FormField id="fd-release-of" label="Assignment" required wide>
          <SearchSelect
            id="fd-release-of"
            value={assignmentId}
            onChange={(id) => {
              setAssignmentId(id);
              setForm((now) => ({ ...now, amount: heldBy(id) }));
            }}
            options={assignmentOptions(assignments)}
            placeholder="Choose"
            searchPlaceholder="BG, LC or FD number"
          />
        </FormField>
        {f.number("amount", {
          note:
            assignmentId && form.amount > held ? (
              <p className="text-[11px] font-medium text-rose-700">
                Only {formatFdCurrency(held)} is assigned
              </p>
            ) : assignmentId ? (
              <Note>{formatFdCurrency(held)} is assigned</Note>
            ) : undefined,
        })}
        {f.date("effectiveDate")}
        {f.text("bankConfirmationReference")}
        {without && (
          <div className="flex min-h-[2.5rem] items-center justify-between gap-3 self-end rounded-md border px-3 py-2">
            <Label htmlFor="fd-release-anyway" className="text-sm font-normal">
              Release without it, as an exception
            </Label>
            <Switch
              id="fd-release-anyway"
              checked={override}
              onCheckedChange={setOverride}
            />
          </div>
        )}
        {f.area("reason")}
      </div>
    </FormDialog>
  );
}

/* ── renewal ────────────────────────────────────────────────────────────────────────────────── */

const canEnd = (deposits: FixedDeposit[]) =>
  deposits.filter((fd) => !fdCannotEnd(fd));
/** Said when the deposit arrived with cannot be renewed or closed. */
function CannotEnd({ fd }: { fd?: FixedDeposit }) {
  const why = fd && fdCannotEnd(fd);
  return why ? (
    <BGNotice>
      FD {fd.fdNumber}: {why.charAt(0).toLowerCase()}
      {why.slice(1)}
    </BGNotice>
  ) : null;
}

function renewalOf(fd?: FixedDeposit) {
  const from = toDateInput(fd?.maturityDate) || fdToday();
  const interestReceived = money2(
    Math.max(0, Number(fd?.expectedInterest || 0) - Number(fd?.interestReceived || 0)),
  );
  const tdsAmount = money2(
    Math.max(0, Number(fd?.expectedTds || 0) - Number(fd?.tdsDeducted || 0)),
  );
  return {
    newFdNumber: "",
    newValueDate: from,
    newMaturityDate: fd
      ? fd.tenureDays
        ? addTenure(from, 0, fd.tenureDays)
        : addTenure(from, fd.tenureMonths || 12)
      : "",
    interestReceived,
    tdsAmount,
    additionalDepositAmount: 0,
    withdrawalAmount: 0,
    renewalPrincipalAmount: fd
      ? money2(fd.principalAmount + interestReceived - tdsAmount)
      : 0,
    newInterestRate: Number(fd?.interestRate || 0),
    newMaturityAmount: 0,
    renewalReason: "",
  };
}
function RenewalDialog({ deposits, initialFdId = "", onClose, onDone }: AskProps) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const label = useSubmitLabel("RENEWAL", "Send to the Bank");
  const offered = canEnd(deposits);
  const asked = deposits.find((entry) => entry.id === initialFdId);
  const [fdId, setFdId] = useState(
    offered.some((entry) => entry.id === initialFdId) ? initialFdId : "",
  );
  const fd = offered.find((entry) => entry.id === fdId);
  const [form, setForm] = useState(() => renewalOf(fd));
  const change = (changes: Partial<typeof form>) =>
    setForm((now) => ({ ...now, ...changes }));
  /** One of the parts of the new principal: the total follows. */
  const part = (changes: Partial<typeof form>) =>
    setForm((now) => {
      const next = { ...now, ...changes };
      return {
        ...next,
        renewalPrincipalAmount: money2(
          Number(fd?.principalAmount || 0) +
            next.interestReceived -
            next.tdsAmount +
            next.additionalDepositAmount -
            next.withdrawalAmount,
        ),
      };
    });
  const f = fdFields("renewal", settings, form, change);
  const expected = fd
    ? fdProjection(
        {
          principalAmount: form.renewalPrincipalAmount,
          interestRate: form.newInterestRate,
          valueDate: form.newValueDate,
          maturityDate: form.newMaturityDate,
          tenureMonths: 0,
          tenureDays: 0,
          maturityAmount: form.newMaturityAmount,
          interestPaymentFrequency: fd.interestPaymentFrequency,
          interestCalculationMethod:
            form.newMaturityAmount > 0
              ? "BANK_PROVIDED"
              : fd.interestCalculationMethod,
        },
        settings.tdsPercentage,
      )
    : null;
  const used = fd ? fdFigures(fd).used : 0;
  const save = async () => {
    if (
      !filled([
        ...(fdId ? [] : ["Fixed deposit"]),
        ...missingFDFields(settings.fields, "renewal", form),
      ])
    )
      return;
    if (
      await run(
        () => requestFdRenewal({ fdId, ...form }, actor),
        (outcome) =>
          outcome === "PENDING"
            ? "Renewal sent for approval"
            : "Renewal is with the bank. Complete it once the bank confirms.",
      )
    )
      onClose();
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="lg"
      title="New Renewal"
      submitLabel={label}
      submitting={working}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <CannotEnd fd={asked} />
      <div className={GRID}>
        <FormField id="fd-renew-of" label="Fixed deposit" required wide>
          <SearchSelect
            id="fd-renew-of"
            value={fdId}
            onChange={(id) => {
              setFdId(id);
              setForm(renewalOf(offered.find((entry) => entry.id === id)));
            }}
            options={fdOptions(offered)}
            placeholder="Choose"
            searchPlaceholder="FD number, bank or holder"
          />
          {fd && (
            <Note>
              Principal {formatFdCurrency(fd.principalAmount, fd.currency)} ·
              matures {formatFdDate(fd.maturityDate)}
              {used > 0 &&
                ` · ${formatFdCurrency(used, fd.currency)} assigned, which goes over to the new FD`}
            </Note>
          )}
        </FormField>
        {f.date("newValueDate")}
        {f.date("newMaturityDate")}
        {f.number("interestReceived", {
          onSet: (interestReceived) => part({ interestReceived }),
        })}
        {f.number("tdsAmount", { onSet: (tdsAmount) => part({ tdsAmount }) })}
        {f.number("additionalDepositAmount", {
          onSet: (additionalDepositAmount) => part({ additionalDepositAmount }),
        })}
        {f.number("withdrawalAmount", {
          onSet: (withdrawalAmount) => part({ withdrawalAmount }),
        })}
        {f.number("renewalPrincipalAmount", {
          tip: "The old principal with interest, less TDS, plus what is added, less what is taken out. It can be changed.",
        })}
        {f.number("newInterestRate")}
        {f.number("newMaturityAmount", {
          tip: "As the bank gives it. Left empty, it is worked out from the rate.",
        })}
        {expected &&
          f.worked(
            "At maturity",
            formatFdCurrency(expected.maturityAmount, fd?.currency),
          )}
        {f.text("newFdNumber", {
          tip: "If the bank has given it already. It is asked for again when the renewal is completed.",
        })}
        {f.area("renewalReason")}
      </div>
    </FormDialog>
  );
}

/* ── closure ────────────────────────────────────────────────────────────────────────────────── */

const closureOf = (fd?: FixedDeposit) => {
  const matures = toDateInput(fd?.maturityDate);
  const today = fdToday();
  const early = Boolean(matures) && daysBetween(today, matures) > 0;
  return {
    closureType: (early ? "PREMATURE" : "NORMAL_MATURITY") as FDClosure["closureType"],
    proposedDate: today,
    principalAmount: 0,
    // Nothing is known of what a bank pays before maturity, so nothing is filled in.
    actualInterest: early
      ? 0
      : money2(Math.max(0, Number(fd?.expectedInterest || 0) - Number(fd?.interestReceived || 0))),
    tdsAmount: early
      ? 0
      : money2(Math.max(0, Number(fd?.expectedTds || 0) - Number(fd?.tdsDeducted || 0))),
    penaltyAmount: 0,
    otherCharges: 0,
    creditAccountId: fd?.sourceAccountId || "",
    reason: "",
  };
};
function ClosureDialog({ deposits, accounts, initialFdId = "", onClose, onDone }: AskProps) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const label = useSubmitLabel("CLOSURE", "Send to the Bank");
  const offered = canEnd(deposits);
  const asked = deposits.find((entry) => entry.id === initialFdId);
  const [fdId, setFdId] = useState(
    offered.some((entry) => entry.id === initialFdId) ? initialFdId : "",
  );
  const fd = offered.find((entry) => entry.id === fdId);
  const [form, setForm] = useState(() => closureOf(fd));
  const f = fdFields("closure", settings, form, (changes) =>
    setForm((now) => ({ ...now, ...changes })),
  );
  const partial = form.closureType === "PARTIAL";
  const used = fd ? fdFigures(fd).used : 0;
  const net = closureNet({
    ...form,
    principalAmount: partial
      ? form.principalAmount
      : Number(fd?.principalAmount || 0),
  });
  const save = async () => {
    if (
      !filled([
        ...(fdId ? [] : ["Fixed deposit"]),
        ...missingFDFields(settings.fields, "closure", form),
        ...(partial && !form.principalAmount ? ["Principal to close"] : []),
      ])
    )
      return;
    const account = accounts.find((row) => row.id === form.creditAccountId);
    if (
      await run(
        () =>
          requestFdClosure(
            {
              fdId,
              ...form,
              creditAccountName: account ? accountLabel(account) : "",
            },
            actor,
          ),
        (outcome) =>
          outcome === "PENDING"
            ? "Closure sent for approval"
            : "Closure is with the bank. Complete it once the money is in.",
      )
    )
      onClose();
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="lg"
      title="New Closure"
      submitLabel={label}
      submitting={working}
      submitDisabled={used > 0}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <CannotEnd fd={asked} />
      <div className={GRID}>
        <FormField id="fd-close-of" label="Fixed deposit" required wide>
          <SearchSelect
            id="fd-close-of"
            value={fdId}
            onChange={(id) => {
              setFdId(id);
              setForm(closureOf(offered.find((entry) => entry.id === id)));
            }}
            options={fdOptions(offered)}
            placeholder="Choose"
            searchPlaceholder="FD number, bank or holder"
          />
          {fd &&
            (used > 0 ? (
              <p className="text-xs font-medium text-rose-700">
                {formatFdCurrency(used, fd.currency)} is still assigned, so it
                cannot be closed.{" "}
                <Link className="underline" href="/fixed-deposit/assignments">
                  See the assignments
                </Link>
              </p>
            ) : (
              <Note>
                Principal {formatFdCurrency(fd.principalAmount, fd.currency)} ·
                matures {formatFdDate(fd.maturityDate)}
              </Note>
            ))}
        </FormField>
        {f.select(
          "closureType",
          CLOSURE_TYPES.map(([value, text]) => ({ value, label: text })),
        )}
        {f.date("proposedDate")}
        {partial && (
          <FormField id="fd-close-part" label="Principal to close" required>
            <Input
              id="fd-close-part"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={form.principalAmount || ""}
              onChange={(event) =>
                setForm((now) => ({
                  ...now,
                  principalAmount: Number(event.target.value),
                }))
              }
            />
          </FormField>
        )}
        {f.number("actualInterest")}
        {f.number("tdsAmount")}
        {f.number("penaltyAmount")}
        {f.number("otherCharges")}
        {f.search(
          "creditAccountId",
          accountOptions(accounts, form.creditAccountId),
          { empty: "Not known yet", find: "Bank, account or branch" },
        )}
        {f.worked("Net proceeds", formatFdCurrency(net, fd?.currency))}
        {f.area("reason")}
      </div>
    </FormDialog>
  );
}

/* ── replacement ────────────────────────────────────────────────────────────────────────────── */

function ReplacementDialog({ assignments, deposits, initialAssignmentId = "", onClose, onDone }: AskProps) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const label = useSubmitLabel("REPLACEMENT", "Send to the Bank");
  const active = assignments.filter((item) =>
    ACTIVE_ASSIGNMENT_STATUSES.includes(item.status),
  );
  const [assignmentId, setAssignmentId] = useState(
    active.some((item) => item.id === initialAssignmentId)
      ? initialAssignmentId
      : "",
  );
  const [form, setForm] = useState({
    replacementFdId: "",
    amount: 0,
    reason: "",
  });
  const assignment = active.find((item) => item.id === assignmentId);
  const held = assignment ? assignmentOutstanding(assignment) : 0;
  const offered = assignment
    ? deposits.filter((fd) => fd.id !== assignment.fdId && !fdHeldBack(fd))
    : [];
  const most = (fdId: string) => {
    const fd = offered.find((entry) => entry.id === fdId);
    return fd ? Math.min(held, fdFigures(fd).available) : 0;
  };
  const [exception, setException] = useState<string | null>(null);
  const next = offered.find((fd) => fd.id === form.replacementFdId);
  const findings =
    assignment && next
      ? assignmentFindings(
          settings,
          {
            instrumentType: assignment.instrumentType,
            bankId: assignment.bankId,
            bankName: assignment.bankName,
            until: toDateInput(assignment.obligationEndDate),
            required: 0,
          },
          [{ fd: next, amount: form.amount }],
        )
      : [];
  const stopped = findings.some((finding) => finding.level === "stop");
  const f = fdFields("replacement", settings, form, (changes) =>
    setForm((now) => ({ ...now, ...changes })),
  );
  const save = async () => {
    if (
      !filled([
        ...(assignmentId ? [] : ["Assignment"]),
        ...missingFDFields(settings.fields, "replacement", form),
      ])
    )
      return;
    if (
      await run(
        () =>
          requestFdReplacement(
            {
              assignmentId,
              ...form,
              exceptionReason: (stopped && exception?.trim()) || "",
            },
            actor,
          ),
        (outcome) =>
          outcome === "PENDING"
            ? "Replacement sent for approval"
            : "Replacement is with the bank. Complete it once the bank confirms.",
      )
    )
      onClose();
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size="lg"
      title="New Replacement"
      submitLabel={label}
      submitting={working}
      submitDisabled={stopped && !exception?.trim()}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className={GRID}>
        <FormField id="fd-replace-of" label="Assignment" required wide>
          <SearchSelect
            id="fd-replace-of"
            value={assignmentId}
            onChange={(id) => {
              setAssignmentId(id);
              setForm((now) => ({ ...now, replacementFdId: "", amount: 0 }));
            }}
            options={assignmentOptions(assignments)}
            placeholder="Choose"
            searchPlaceholder="BG, LC or FD number"
          />
        </FormField>
        {f.search(
          "replacementFdId",
          offered.map((fd) => ({
            value: fd.id,
            label: `${fd.fdNumber} · ${fd.bankName}`,
            detail: `${formatFdCurrency(fdFigures(fd).available, fd.currency)} available · matures ${formatFdDate(fd.maturityDate)}${assignment && !sameBank(fd, assignment) ? " · other bank" : ""}`,
          })),
          {
            find: "FD number or bank",
            onPick: (replacementFdId) =>
              setForm((now) => ({
                ...now,
                replacementFdId,
                amount: most(replacementFdId),
              })),
            note: assignment && !offered.length && (
              <p className="text-[11px] text-amber-700">
                No other FD has an amount available.
              </p>
            ),
          },
        )}
        {f.number("amount", {
          note: form.replacementFdId && (
            <Note>Up to {formatFdCurrency(most(form.replacementFdId))}</Note>
          ),
        })}
        {f.area("reason")}
      </div>
      <Findings
        findings={findings}
        exception={exception}
        onChange={setException}
      />
    </FormDialog>
  );
}

/* ── finishing, with the bank's word ────────────────────────────────────────────────────────── */

export function FinishDialog({
  kind,
  row,
  onClose,
  onDone,
}: {
  kind: LifecycleKind;
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const { actor } = useFD();
  const { run, working } = useFDAction(onDone);
  const [answer, setAnswer] = useState({
    newFdNumber: String(row.newFdNumber || ""),
    bankReference: "",
    actualDate: fdToday(),
    actualInterest: Number(row.actualInterest || 0),
    tdsAmount: Number(row.tdsAmount || 0),
    penaltyAmount: Number(row.penaltyAmount || 0),
    otherCharges: Number(row.otherCharges || 0),
  });
  const input = (
    key: keyof typeof answer,
    label: string,
    type: "text" | "date" | "number" = "text",
    required = false,
  ) => (
    <FormField key={key} id={`fd-finish-${key}`} label={label} required={required}>
      <Input
        id={`fd-finish-${key}`}
        type={type}
        min={type === "number" ? "0" : undefined}
        step={type === "number" ? "any" : undefined}
        value={type === "number" ? answer[key] || "" : answer[key]}
        onChange={(event) =>
          setAnswer((now) => ({
            ...now,
            [key]:
              type === "number"
                ? Number(event.target.value)
                : event.target.value,
          }))
        }
      />
    </FormField>
  );
  const closing = kind === "closures";
  const ready =
    answer.bankReference.trim() !== "" &&
    (kind !== "renewals" || answer.newFdNumber.trim() !== "") &&
    (!closing || answer.actualDate !== "");
  const finish = async () => {
    const done = await run<unknown>(
      () =>
        kind === "renewals"
          ? completeFdRenewal(row.id, answer, actor)
          : closing
            ? completeFdClosure(row.id, answer, actor)
            : completeFdReplacement(row.id, answer.bankReference, actor),
      kind === "renewals"
        ? `Renewed as FD ${answer.newFdNumber.trim()}`
        : closing
          ? "Closure completed"
          : "The new FD is in place",
    );
    if (done) onClose();
  };
  const number = String(row.oldFdNumber || row.fdNumber || "");
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !working && onClose()}
      size={closing ? "lg" : "md"}
      title={
        kind === "renewals"
          ? `Complete the renewal of FD ${number}`
          : closing
            ? `Complete the closure of FD ${number}`
            : `Complete the replacement of FD ${number}`
      }
      description={
        kind === "renewals"
          ? `The new FD of ${formatFdCurrency(Number(row.renewalPrincipalAmount || 0))} goes into the register, with everything FD ${number} backs.`
          : closing
            ? "Correct the amounts to what the bank paid."
            : `${formatFdCurrency(Number(row.replacementAmount || 0))} goes over to FD ${row.replacementFdNumber}, and FD ${number} is free of it.`
      }
      submitLabel="Complete"
      submitting={working}
      submitDisabled={!ready}
      onSubmit={(event) => {
        event.preventDefault();
        void finish();
      }}
    >
      <div className={GRID}>
        {kind === "renewals" && input("newFdNumber", "New FD number", "text", true)}
        {closing && input("actualDate", "Closed on", "date", true)}
        {input("bankReference", "Bank reference", "text", true)}
        {closing && (
          <>
            {input("actualInterest", "Interest", "number")}
            {input("tdsAmount", "TDS", "number")}
            {input("penaltyAmount", "Penalty", "number")}
            {input("otherCharges", "Other charges", "number")}
            <div className="space-y-1.5">
              <p className="text-xs font-medium">Net proceeds</p>
              <p className="flex h-10 items-center rounded-md border bg-muted px-3 text-sm font-medium tabular-nums">
                {formatFdCurrency(
                  closureNet({
                    ...answer,
                    principalAmount: Number(row.principalAmount || 0),
                  }),
                )}
              </p>
            </div>
          </>
        )}
      </div>
    </FormDialog>
  );
}
