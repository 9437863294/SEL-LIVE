"use client";

/**
 * Assigning deposits to a BG or LC. Only deposits that can be used are offered, and only those shown
 * are ever sent; the rest are listed with the reason, so an empty list explains itself.
 */

import Link from "next/link";
import { useState } from "react";
import { BGNotice, type Row } from "@/components/bank-guarantee/bg-kit";
import {
  Money,
  accountOptions,
  fdFields,
  projectOptions,
  useFD,
  useFDAction,
} from "@/components/fixed-deposit/fd-kit";
import { Findings } from "@/components/fixed-deposit/findings";
import { FormDialog } from "@/components/shared/form-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { bgBaseAmount, type BankGuarantee } from "@/lib/bank-guarantee";
import {
  CLOSED_FD_STATUSES,
  fdFigures,
  fdHeldBack,
  fdToday,
  formatFdCurrency,
  formatFdDate,
  sameBank,
  toDateInput,
  type FDAssignment,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  assignmentFindings,
  needsApproval,
} from "@/lib/fixed-deposit-config";
import { missingFDFields } from "@/lib/fixed-deposit-fields";
import {
  assignFixedDeposits,
  heldForInstrument,
} from "@/lib/fixed-deposit-service";
import type { BankAccount, Project } from "@/lib/types";

const blank = (type: "BG" | "LC", marginPercentage: number) => ({
  instrumentType: type,
  instrumentId: "",
  instrumentNumber: "",
  bankId: "",
  projectId: "",
  projectName: "",
  partyName: "",
  instrumentAmount: 0,
  marginPercentage,
  assignmentDate: fdToday(),
  obligationEndDate: "",
  expectedReleaseDate: "",
  purpose: "",
  remarks: "",
});
const money2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The ticked deposits with their amounts. One nothing was typed for takes, in the order they are
 * listed, what is still open; with no margin to meet, all it has.
 */
function chosenFrom(
  usable: FixedDeposit[],
  ticked: Record<string, number | null>,
  needed: number,
  stillOpen: number,
) {
  const chosen: Array<{ fd: FixedDeposit; amount: number; available: number }> =
    [];
  let open = money2(
    stillOpen - Object.values(ticked).reduce<number>((sum, typed) => sum + (typed ?? 0), 0),
  );
  for (const fd of usable) {
    if (!(fd.id in ticked)) continue;
    const { available } = fdFigures(fd);
    const typed = ticked[fd.id];
    const amount =
      typed ?? (needed > 0 ? Math.min(Math.max(0, open), available) : available);
    if (typed === null) open = money2(open - amount);
    chosen.push({ fd, amount, available });
  }
  return chosen;
}

/** What a BG or LC of its register gives the form. */
function fromInstrument(type: "BG" | "LC", row: Row) {
  if (type === "BG") {
    const until = toDateInput(row.currentClaimExpiryDate);
    return {
      instrumentNumber: String(row.bankBgNumber || row.internalReferenceNumber || ""),
      partyName: String(row.beneficiaryName || ""),
      instrumentAmount: bgBaseAmount(row as unknown as BankGuarantee),
      obligationEndDate: until,
      expectedReleaseDate: until,
    };
  }
  const until = toDateInput(row.actualDueDate || row.expectedDueDate || row.expiryDate);
  return {
    instrumentNumber: String(row.bankLcNumber || row.internalReferenceNumber || ""),
    partyName: String(row.vendorName || ""),
    instrumentAmount: money2(Number(row.openedAmount || 0) * Number(row.exchangeRate || 1)),
    obligationEndDate: until,
    expectedReleaseDate: until,
  };
}

export default function FDAssignmentDialog({
  onClose,
  onDone,
  initialFdId,
  deposits,
  assignments,
  accounts,
  projects,
  guarantees,
  letters,
}: {
  onClose: () => void;
  onDone: () => void;
  /** Arriving from a deposit's own page: it is ticked, when it can be used. */
  initialFdId?: string;
  deposits: FixedDeposit[];
  assignments: FDAssignment[];
  accounts: BankAccount[];
  projects: Project[];
  guarantees: Row[];
  letters: Row[];
}) {
  const { actor, settings } = useFD();
  const { run, filled, working } = useFDAction(onDone);
  const [form, setForm] = useState(() =>
    blank("BG", settings.defaultMarginPercentage),
  );
  /** Ticked deposits, with the amount typed. Empty: what is still needed, or all it has. */
  const [ticked, setTicked] = useState<Record<string, number | null>>(
    initialFdId ? { [initialFdId]: null } : {},
  );
  const [holdOnly, setHoldOnly] = useState(false);
  /** The reason for going past a check that stops. Null: it is not gone past. */
  const [exception, setException] = useState<string | null>(null);

  const type = form.instrumentType;
  const change = (changes: Partial<typeof form>) =>
    setForm((now) => ({ ...now, ...changes }));
  const f = fdFields("assignment", settings, form, change);
  const account = accounts.find((row) => row.id === form.bankId);
  const bank = { bankId: form.bankId, bankName: account?.bankName };

  const usable = deposits
    .filter((fd) => !fdHeldBack(fd))
    .sort(
      (a, b) =>
        Number(sameBank(b, bank)) - Number(sameBank(a, bank)) ||
        // One that runs out before the BG or LC does is offered last.
        Number(toDateInput(a.maturityDate) < form.obligationEndDate) -
          Number(toDateInput(b.maturityDate) < form.obligationEndDate) ||
        toDateInput(a.maturityDate).localeCompare(toDateInput(b.maturityDate)),
    );
  const heldBack = deposits
    // One closed or renewed is history: nobody expects it here.
    .filter(
      (fd) => fd.id === initialFdId || !CLOSED_FD_STATUSES.includes(fd.status),
    )
    .flatMap((fd) => {
      const why = fdHeldBack(fd);
      return why ? [{ fd, why }] : [];
    });
  const first = heldBack.find(({ fd }) => fd.id === initialFdId);

  const needed = money2((form.instrumentAmount * form.marginPercentage) / 100);
  const already = form.instrumentId
    ? heldForInstrument(
        assignments.filter((row) => row.instrumentId === form.instrumentId),
      )
    : 0;
  const chosen = chosenFrom(usable, ticked, needed, needed - already);
  const total = money2(chosen.reduce((sum, item) => sum + item.amount, 0));
  const findings = chosen.length
    ? assignmentFindings(
        settings,
        {
          instrumentType: type,
          ...bank,
          until: form.obligationEndDate,
          required: needed,
          alreadyHeld: already,
        },
        chosen,
      )
    : [];
  const stopped = findings.some((finding) => finding.level === "stop");
  const passes = !stopped || Boolean(exception?.trim());
  const amountsRight = chosen.every(
    ({ amount, available }) => amount > 0 && amount <= available,
  );
  const approval = needsApproval(settings, "ASSIGNMENT");

  const register = type === "BG" ? guarantees : letters;
  const choose = (instrumentId: string) => {
    const row = register.find((entry) => entry.id === instrumentId);
    if (!row) return change({ instrumentId: "" });
    const bankId =
      accounts.find((entry) => entry.id === row.bankId)?.id ||
      accounts.find((entry) => sameBank({ bankName: entry.bankName }, { bankName: row.bankName }))?.id ||
      "";
    const margin = Number(row.marginPercentage || 0);
    change({
      instrumentId,
      ...fromInstrument(type, row),
      bankId,
      projectId: String(row.projectId || ""),
      projectName: String(row.projectName || ""),
      marginPercentage: margin > 0 ? margin : settings.defaultMarginPercentage,
    });
  };
  const projectChoices = projectOptions(projects);
  // A project taken out since keeps its name, so the box is never blank for one that is there.
  if (
    form.projectId &&
    form.projectName &&
    !projectChoices.some((option) => option.value === form.projectId)
  )
    projectChoices.push({ value: form.projectId, label: form.projectName });

  const save = async () => {
    if (!filled(missingFDFields(settings.fields, "assignment", form))) return;
    const saved = await run(
      () =>
        assignFixedDeposits(
          {
            ...form,
            bankName: account?.bankName || "",
            projectName:
              projectChoices.find((option) => option.value === form.projectId)
                ?.label || "",
            requiredMarginAmount: needed,
            exceptionApproved: stopped && Boolean(exception),
            exceptionReason: (stopped && exception?.trim()) || "",
            reserveOnly: !approval && holdOnly,
            items: chosen.map(({ fd, amount }) => ({ fdId: fd.id, amount })),
          },
          actor,
        ),
      ({ waiting, bgShowsIt }) =>
        !bgShowsIt
          ? `${formatFdCurrency(total)} assigned. The BG's own margin figure could not be updated.`
          : waiting
          ? `${formatFdCurrency(total)} reserved and sent for approval`
          : holdOnly
            ? `${formatFdCurrency(total)} reserved for ${type} ${form.instrumentNumber}`
            : `${formatFdCurrency(total)} assigned to ${type} ${form.instrumentNumber}`,
    );
    if (saved) onClose();
  };

  return (
    <FormDialog
      open
      onOpenChange={(next) => !next && !working && onClose()}
      size="2xl"
      title="Assign FDs to a BG or LC"
      submitting={working}
      submitDisabled={!chosen.length || !amountsRight || !passes}
      submitLabel={
        approval ? "Send for Approval" : holdOnly ? "Reserve" : "Assign"
      }
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {first && (
        <BGNotice>
          FD {first.fd.fdNumber} cannot be assigned now: {first.why.toLowerCase()}.{" "}
          <Link
            className="font-medium underline"
            href={`/fixed-deposit/${first.fd.id}`}
          >
            Open the FD
          </Link>
        </BGNotice>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {f.select(
          "instrumentType",
          [
            { value: "BG", label: "Bank Guarantee" },
            { value: "LC", label: "Letter of Credit" },
          ],
          {
            onPick: (value) =>
              setForm(blank(value as "BG" | "LC", settings.defaultMarginPercentage)),
          },
        )}
        {f.search(
          "instrumentId",
          register.map((row) => ({
            value: row.id,
            label:
              fromInstrument(type, row).instrumentNumber || "No number yet",
            detail: [fromInstrument(type, row).partyName, row.projectName]
              .filter(Boolean)
              .join(" · "),
            keywords: [String(row.bankName || "")],
          })),
          {
            empty: `Not in the ${type} register`,
            find: "Number, party or project",
            onPick: choose,
          },
        )}
        {f.text("instrumentNumber")}
        {f.search("bankId", accountOptions(accounts, form.bankId), {
          find: "Bank, account or branch",
        })}
        {f.search("projectId", projectChoices, {
          empty: "No project",
          find: "Project name",
        })}
        {f.text("partyName")}
        {f.number("instrumentAmount", {
          tip: "In rupees. A BG or LC in another currency comes in at its own rate.",
        })}
        {f.number("marginPercentage")}
        {f.worked(
          "Margin needed",
          formatFdCurrency(needed),
          already
            ? "Other FDs already hold part of it: see below."
            : undefined,
        )}
        {f.date("assignmentDate")}
        {f.date("obligationEndDate", {
          tip:
            type === "BG"
              ? "The end of the BG's claim period."
              : "The day the LC is paid or ends.",
          onSet: (value) =>
            change({
              obligationEndDate: value,
              ...(form.expectedReleaseDate === form.obligationEndDate
                ? { expectedReleaseDate: value }
                : {}),
            }),
        })}
        {f.date("expectedReleaseDate")}
        {f.text("purpose")}
      </div>

      <TableCard
        title="FDs to assign from"
        scroll="natural"
        count={usable.length}
        noun="FD"
        description={
          needed > 0
            ? `Needed ${formatFdCurrency(needed)}${already ? ` · already held ${formatFdCurrency(already)}` : ""} · chosen ${formatFdCurrency(total)} · ${total + already > needed ? "over by" : "left"} ${formatFdCurrency(Math.abs(money2(needed - already - total)))}`
            : `Chosen ${formatFdCurrency(total)}`
        }
      >
        {usable.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <span className="sr-only">Use</span>
                </TableHead>
                <TableHead>FD number</TableHead>
                <TableHead>Bank</TableHead>
                <TableHead>Holder</TableHead>
                <TableHead>Maturity</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usable.map((fd) => {
                const item = chosen.find((entry) => entry.fd.id === fd.id);
                const { available } = fdFigures(fd);
                const early =
                  form.obligationEndDate &&
                  toDateInput(fd.maturityDate) < form.obligationEndDate;
                return (
                  <TableRow key={fd.id}>
                    <TableCell>
                      <Checkbox
                        aria-label={`Use FD ${fd.fdNumber}`}
                        checked={Boolean(item)}
                        onCheckedChange={(on) =>
                          setTicked(({ [fd.id]: _was, ...rest }) =>
                            on ? { ...rest, [fd.id]: null } : rest,
                          )
                        }
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-medium">
                      {fd.fdNumber}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {fd.bankName}
                        {form.bankId && !sameBank(fd, bank) && (
                          <StatusBadge tone="warning">Other bank</StatusBadge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell>{fd.holderName || "-"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        {formatFdDate(fd.maturityDate)}
                        {early && (
                          <StatusBadge tone="warning">Too early</StatusBadge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={available} currency={fd.currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        aria-label={`Amount from FD ${fd.fdNumber}`}
                        aria-invalid={Boolean(
                          item && (item.amount <= 0 || item.amount > available),
                        )}
                        className="ml-auto h-9 w-40 text-right"
                        disabled={!item}
                        value={item ? item.amount || "" : ""}
                        onChange={(event) =>
                          setTicked((now) => ({
                            ...now,
                            [fd.id]: Number(event.target.value),
                          }))
                        }
                      />
                      {item && item.amount > available && (
                        <p className="mt-1 text-xs font-medium text-rose-700">
                          More than it has available
                        </p>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="p-5 text-sm text-muted-foreground">
            {deposits.length
              ? "No FD can be assigned now. The reason for each is below."
              : "There is no FD in the register yet."}
          </p>
        )}
        {heldBack.length > 0 && (
          <details
            className="border-t px-4 py-3 text-sm sm:px-5"
            open={!usable.length}
          >
            <summary className="cursor-pointer font-medium">
              {heldBack.length} FD{heldBack.length === 1 ? " is" : "s are"} not
              offered
            </summary>
            <ul className="mt-2 divide-y">
              {heldBack.map(({ fd, why }) => (
                <li
                  key={fd.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
                >
                  <Link
                    href={`/fixed-deposit/${fd.id}`}
                    className="font-medium text-indigo-700 hover:underline"
                  >
                    {fd.fdNumber || fd.referenceNumber}
                  </Link>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {fd.bankName}
                  </span>
                  <span>{why}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </TableCard>

      {f.area("remarks")}
      <Findings
        findings={findings}
        exception={exception}
        onChange={setException}
      />
      {!approval && (
        <div className="flex min-h-[2.5rem] items-center justify-between gap-3 rounded-md border px-3 py-2">
          <Label htmlFor="fd-hold" className="text-sm font-normal">
            Only reserve the amount for now
          </Label>
          <Switch id="fd-hold" checked={holdOnly} onCheckedChange={setHoldOnly} />
        </div>
      )}
    </FormDialog>
  );
}
