"use client";

/** Adding a fixed deposit, and correcting one. */

import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { FilePlus2, Loader2, Save, Send } from "lucide-react";
import {
  BGDenied,
  BGLoading,
  BGNotice,
  FormField,
  FormSection,
} from "@/components/bank-guarantee/bg-kit";
import {
  FDFailed,
  accountOptions,
  codeChoices,
  fdFields,
  plainChoices,
  projectOptions,
  useFD,
  useFDRecords,
} from "@/components/fixed-deposit/fd-kit";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/hooks/use-toast";
import { db } from "@/lib/firebase";
import {
  FD_COLLECTIONS,
  INTEREST_FREQUENCIES,
  INTEREST_METHODS,
  addTenure,
  calculateEligibleValue,
  daysBetween,
  fdOrgCode,
  fdStatusLabel,
  fdToday,
  financialYearForDate,
  formatFdCurrency,
  toDateInput,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  FD_DETAIL_FIELDS,
  fdChangeRule,
  needsApproval,
  type FDChangeRule,
  type FDSettings,
} from "@/lib/fixed-deposit-config";
import { uploadFDDocument } from "@/lib/fixed-deposit-documents";
import { missingFDFields } from "@/lib/fixed-deposit-fields";
import {
  createFixedDeposit,
  fdHasHistory,
  fdProjection,
  submitFixedDeposit,
  updateFixedDeposit,
  type FDInput,
} from "@/lib/fixed-deposit-service";
import type { BankAccount, Project } from "@/lib/types";

const MASTERS = [FD_COLLECTIONS.deposits, "=bankAccounts", "=projects"];
const FROM_BANK = ["BANK_PROVIDED", "MANUAL"];

const blank = (settings: FDSettings, holderName: string): FDInput => ({
  fdType: settings.fdTypes[0],
  bankId: "",
  bankName: "",
  fdNumber: "",
  holderName,
  holderType: settings.holderTypes[0],
  jointHolderName: "",
  nomineeName: "",
  pan: "",
  beneficialOwner: "",
  projectId: "",
  purpose: settings.purposes[0],
  sourceOfFunds: settings.sourcesOfFunds[0],
  principalAmount: 0,
  currency: settings.defaultCurrency,
  valueDate: fdToday(),
  tenureMonths: 12,
  tenureDays: 0,
  maturityDate: addTenure(fdToday(), 12),
  interestRate: 0,
  interestCalculationMethod: "COMPOUND",
  interestPaymentFrequency: "Quarterly",
  maturityAmount: 0,
  eligibleMarginPercentage: settings.defaultEligibleMarginPercentage,
  prematureClosurePenalty: 0,
  autoRenewal: false,
  lienMarked: false,
  lienHolder: "",
  lienDate: "",
  lienAmount: 0,
  lienPurpose: "",
  bankConfirmationReference: "",
  remarks: "",
});
const inputOf = (fd: FixedDeposit): FDInput => ({
  fdType: fd.fdType || "",
  bankId: fd.bankId || "",
  bankName: fd.bankName || "",
  branchName: fd.branchName || "",
  ifsc: fd.ifsc || "",
  accountNumber: fd.sourceAccountNumber || "",
  fdNumber: fd.fdNumber || "",
  holderName: fd.holderName || "",
  holderType: fd.holderType || "",
  jointHolderName: fd.jointHolderName || "",
  nomineeName: fd.nomineeName || "",
  pan: fd.pan || "",
  beneficialOwner: fd.beneficialOwner || "",
  projectId: fd.projectId || "",
  projectName: fd.projectName || "",
  purpose: fd.purpose || "",
  sourceOfFunds: fd.sourceOfFunds || "",
  principalAmount: Number(fd.principalAmount || 0),
  currency: fd.currency || "INR",
  valueDate: toDateInput(fd.valueDate),
  tenureMonths: Number(fd.tenureMonths || 0),
  tenureDays: Number(fd.tenureDays || 0),
  maturityDate: toDateInput(fd.maturityDate),
  interestRate: Number(fd.interestRate || 0),
  interestCalculationMethod: fd.interestCalculationMethod || "COMPOUND",
  interestPaymentFrequency: fd.interestPaymentFrequency || "On maturity",
  maturityAmount: Number(fd.maturityAmount || 0),
  eligibleMarginPercentage: Number(fd.eligibleMarginPercentage ?? 100),
  prematureClosurePenalty: Number(fd.prematureClosurePenalty || 0),
  autoRenewal: Boolean(fd.autoRenewal),
  lienMarked: Boolean(fd.lienMarked),
  lienHolder: fd.lienHolder || "",
  lienDate: toDateInput(fd.lienDate),
  lienAmount: Number(fd.lienAmount || 0),
  lienPurpose: fd.lienPurpose || "",
  bankConfirmationReference: fd.bankConfirmationReference || "",
  remarks: fd.remarks || "",
});

export function NewFixedDeposit() {
  const { may, settings, waiting } = useFD();
  const { user } = useAuth();
  if (waiting) return <BGLoading />;
  if (!may("Add", "FD Register")) return <BGDenied what="add fixed deposits" />;
  return <FDForm start={blank(settings, user?.organizationName || "")} />;
}

export function EditFixedDeposit({ fdId }: { fdId: string }) {
  const { actor, may, mayCorrect, settings, waiting } = useFD();
  const [state, setState] = useState<{
    fd: FixedDeposit | null;
    history: boolean;
  } | null>(null);
  const mayEdit = may("Edit", "FD Register") || may("Add", "FD Register");
  useEffect(() => {
    if (waiting || !mayEdit) return;
    let active = true;
    void Promise.all([
      getDoc(doc(db, FD_COLLECTIONS.deposits, fdId)),
      fdHasHistory(fdId),
    ])
      .then(([snapshot, history]) => {
        const fd = snapshot.exists()
          ? ({ ...snapshot.data(), id: snapshot.id } as FixedDeposit)
          : null;
        const mine =
          fd &&
          !fd.isDeleted &&
          (fd.organizationId === actor.organizationId ||
            actor.role === "Super Admin");
        if (active) setState({ fd: mine ? fd : null, history });
      })
      .catch(() => active && setState({ fd: null, history: false }));
    return () => {
      active = false;
    };
  }, [actor.organizationId, actor.role, fdId, mayEdit, waiting]);
  if (waiting) return <BGLoading />;
  if (!mayEdit) return <BGDenied what="correct fixed deposits" />;
  if (!state) return <BGLoading />;
  const { fd } = state;
  if (fd && !mayCorrect(fd)) return <BGDenied what="correct this FD" />;
  const rule =
    fd &&
    fdChangeRule(
      settings.data,
      fd,
      state.history || Boolean(fd.interestReceipts?.length),
      fdToday(),
    );
  if (!fd || !rule?.edit)
    return (
      <div className="space-y-4">
        <PageHeader
          backHref={fd ? `/fixed-deposit/${fdId}` : "/fixed-deposit/register"}
          backLabel="Back"
          title={fd ? `Edit FD ${fd.fdNumber}` : "Edit FD"}
        />
        <BGNotice>{rule?.why || "This FD was not found."}</BGNotice>
      </div>
    );
  return <FDForm start={inputOf(fd)} fd={fd} rule={rule} />;
}

function FDForm({
  start,
  fd,
  rule,
}: {
  start: FDInput;
  fd?: FixedDeposit;
  rule?: FDChangeRule;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, settings } = useFD();
  const { rows, loading, failed, reload } = useFDRecords(MASTERS);
  const [form, setForm] = useState(start);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [saving, setSaving] = useState<"draft" | "submit" | null>(null);
  const change = (changes: Partial<FDInput>) =>
    setForm((now) => ({ ...now, ...changes }));
  const f = fdFields(
    "deposit",
    settings,
    form,
    change,
    rule?.edit === "details" ? FD_DETAIL_FIELDS : undefined,
  );
  if (failed) return <FDFailed onRetry={reload} />;
  if (loading) return <BGLoading />;

  const accounts = rows<BankAccount>("bankAccounts");
  const projects = rows<Project>("projects");
  const account = accounts.find((row) => row.id === form.bankId);
  const holders = [
    ...new Set(
      rows<FixedDeposit>(FD_COLLECTIONS.deposits)
        .map((row) => row.holderName)
        .filter(Boolean),
    ),
  ].sort();
  const approval = needsApproval(settings, "FD");
  /** Still to be approved or made active: it can be saved and sent in one go. */
  const unsent = Boolean(fd) && fd?.approvalStatus !== "APPROVED";
  const askedFor = settings.documents.activate;
  const projected = fdProjection(form, settings.tdsPercentage);
  const usable = calculateEligibleValue(
    form.principalAmount,
    form.eligibleMarginPercentage,
  );
  const days =
    form.valueDate && form.maturityDate
      ? daysBetween(form.valueDate, form.maturityDate)
      : 0;
  /** The date and tenure move the maturity date; it can still be typed over. */
  const dated = (changes: Partial<FDInput>) =>
    setForm((now) => {
      const next = { ...now, ...changes };
      const { valueDate, tenureMonths, tenureDays } = next;
      return valueDate && (tenureMonths || tenureDays)
        ? { ...next, maturityDate: addTenure(valueDate, tenureMonths, tenureDays) }
        : next;
    });

  const save = async (mode: "draft" | "submit") => {
    const missing = [
      ...missingFDFields(
        settings.fields,
        "deposit",
        { ...form },
        rule?.edit === "details" ? FD_DETAIL_FIELDS : undefined,
      ),
      ...(mode === "submit" && !fd
        ? askedFor.filter((type) => !files[type]).map(fdStatusLabel)
        : []),
    ];
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    setSaving(mode);
    const input: FDInput = {
      ...form,
      bankName: account?.bankName || form.bankName,
      branchName: account?.branch || form.branchName || "",
      ifsc: account?.ifsc || form.ifsc || "",
      accountNumber: account?.accountNumber || form.accountNumber || "",
      projectName:
        projects.find((row) => row.id === form.projectId)?.projectName ||
        form.projectName ||
        "",
      maturityAmount: FROM_BANK.includes(form.interestCalculationMethod)
        ? form.maturityAmount
        : 0,
    };
    let id = fd?.id || "";
    let corrected = false;
    try {
      if (fd) {
        await updateFixedDeposit(
          fd.id,
          input,
          actor,
          rule?.edit ?? undefined,
        );
        corrected = true;
        const outcome =
          mode === "submit" ? await submitFixedDeposit(fd.id, actor) : null;
        toast({
          title:
            outcome === "ACTIVE"
              ? "FD corrected, and active"
              : outcome === "PENDING"
                ? "FD corrected, and sent for approval"
                : unsent
                  ? "FD corrected, and kept as a draft"
                  : "FD corrected",
          description: input.fdNumber,
        });
      } else {
        id = (await createFixedDeposit(input, actor)).id;
        for (const type of Object.keys(files))
          if (files[type]) await uploadFDDocument(id, type, files[type], actor);
        const outcome =
          mode === "submit" ? await submitFixedDeposit(id, actor) : "DRAFT";
        toast({
          title:
            outcome === "ACTIVE"
              ? "FD added, and active"
              : outcome === "PENDING"
                ? "FD sent for approval"
                : "FD saved as a draft",
          description: input.fdNumber,
        });
      }
      router.push(`/fixed-deposit/${id}`);
    } catch (error) {
      const why = error instanceof Error ? error.message : "Try again.";
      // Once it is in the register, pressing again would add it twice: its own page takes over.
      toast({
        title: corrected
          ? "The changes are saved, but it was not sent"
          : fd
            ? "The FD was not changed"
            : id
              ? "The FD is saved as a draft"
              : "The FD was not added",
        description: why,
        variant: "destructive",
      });
      if (corrected || (id && !fd)) router.push(`/fixed-deposit/${id}`);
      else setSaving(null);
    }
  };
  const spinner = <Loader2 className="mr-2 h-4 w-4 animate-spin" />;

  return (
    <div className="space-y-4">
      <PageHeader
        backHref={fd ? `/fixed-deposit/${fd.id}` : "/fixed-deposit/register"}
        backLabel={fd ? "Back to the FD" : "Back to FD register"}
        title={fd ? `Edit FD ${fd.fdNumber}` : "New Fixed Deposit"}
        actions={
          fd && !unsent ? (
            <Button disabled={Boolean(saving)} onClick={() => void save("draft")}>
              {saving ? spinner : <Save className="mr-2 h-4 w-4" />}
              Save Changes
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={Boolean(saving)}
                onClick={() => void save("draft")}
              >
                {saving === "draft" ? spinner : <Save className="mr-2 h-4 w-4" />}
                Save Draft
              </Button>
              <Button
                disabled={Boolean(saving)}
                onClick={() => void save("submit")}
              >
                {saving === "submit" ? (
                  spinner
                ) : approval ? (
                  <Send className="mr-2 h-4 w-4" />
                ) : (
                  <FilePlus2 className="mr-2 h-4 w-4" />
                )}
                {fd
                  ? approval
                    ? "Save and Send for Approval"
                    : "Save and Make Active"
                  : approval
                    ? "Send for Approval"
                    : "Add FD"}
              </Button>
            </>
          )
        }
      />
      {rule?.why && <BGNotice>{rule.why}</BGNotice>}
      <FormSection
        title="Deposit"
        tip={
          fd
            ? undefined
            : `Its reference is given when it is saved: ${settings.referencePrefix}/${fdOrgCode(actor.organizationName || "Default Organization")}/${financialYearForDate(form.valueDate)}/…`
        }
      >
        {f.select("fdType", codeChoices(settings.fdTypes, form.fdType))}
        {f.search("bankId", accountOptions(accounts, form.bankId), {
          find: "Bank, account or branch",
        })}
        {f.text("fdNumber")}
        {f.select("purpose", codeChoices(settings.purposes, form.purpose))}
        {f.search("projectId", projectOptions(projects), {
          empty: "No project",
          find: "Project name",
        })}
        {f.select(
          "sourceOfFunds",
          plainChoices(settings.sourcesOfFunds, form.sourceOfFunds),
        )}
      </FormSection>
      <FormSection title="Amount and dates">
        {f.number("principalAmount")}
        {f.select("currency", plainChoices(settings.currencies, form.currency))}
        {f.date("valueDate", { onSet: (valueDate) => dated({ valueDate }) })}
        {f.number("tenureMonths", {
          onSet: (tenureMonths) => dated({ tenureMonths }),
          step: "1",
        })}
        {f.number("tenureDays", {
          tip: "Added to the months. For a deposit counted in days, leave the months empty.",
          onSet: (tenureDays) => dated({ tenureDays }),
          step: "1",
        })}
        {f.date("maturityDate", {
          tip: "Follows the deposit date and the tenure. Type over it if the bank's differs.",
          note: days > 0 && (
            <p className="text-[11px] text-muted-foreground">{days} days</p>
          ),
        })}
        {f.toggle("autoRenewal")}
        {f.number("prematureClosurePenalty")}
      </FormSection>
      <FormSection title="Interest and margin">
        {f.number("interestRate")}
        {f.select("interestCalculationMethod", codeChoices(INTEREST_METHODS))}
        {f.select(
          "interestPaymentFrequency",
          plainChoices(INTEREST_FREQUENCIES, form.interestPaymentFrequency),
        )}
        {FROM_BANK.includes(form.interestCalculationMethod) && (
          <FormField id="fd-deposit-maturityAmount" label="Maturity amount given by the bank">
            <Input
              id="fd-deposit-maturityAmount"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              disabled={rule?.edit === "details"}
              value={form.maturityAmount || ""}
              onChange={(event) =>
                change({ maturityAmount: Number(event.target.value) })
              }
            />
          </FormField>
        )}
        {f.number("eligibleMarginPercentage", {
          tip: "How much of the principal the bank accepts as margin for a BG or LC.",
        })}
        {f.worked("Usable as margin", formatFdCurrency(usable, form.currency))}
        {f.worked(
          "Expected interest",
          formatFdCurrency(projected.expectedInterest, form.currency),
        )}
        {f.worked(
          "Expected TDS",
          formatFdCurrency(projected.expectedTds, form.currency),
        )}
        {f.worked(
          "At maturity",
          formatFdCurrency(projected.maturityAmount, form.currency),
        )}
      </FormSection>
      <FormSection title="Holder">
        {f.text("holderName", {
          note: holders.length > 1 && !fd && !holders.includes(form.holderName) && (
            <p className="text-[11px] text-muted-foreground">
              Used before: {holders.slice(0, 3).join(", ")}
            </p>
          ),
        })}
        {f.select(
          "holderType",
          plainChoices(settings.holderTypes, form.holderType),
        )}
        {f.text("jointHolderName")}
        {f.text("nomineeName")}
        {f.text("pan")}
        {f.text("beneficialOwner")}
      </FormSection>
      <FormSection title="Lien and remarks">
        {f.toggle("lienMarked")}
        {form.lienMarked && (
          <>
            {f.text("lienHolder")}
            {f.date("lienDate")}
            {f.number("lienAmount")}
            {f.text("lienPurpose")}
          </>
        )}
        {f.text("bankConfirmationReference")}
        {f.area("remarks")}
      </FormSection>
      {!fd && (
        <FormSection
          title="Documents"
          tip="More can be added on the FD's own page. What is asked for is set in FD Settings › Documents."
        >
          {[...new Set([...askedFor, "FD_RECEIPT", "BANK_DEBIT_ADVICE"])].map(
            (type) => (
              <FormField
                key={type}
                id={`fd-file-${type}`}
                label={fdStatusLabel(type)}
                required={askedFor.includes(type)}
              >
                <Input
                  id={`fd-file-${type}`}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    setFiles((now) => ({ ...now, [type]: file }));
                  }}
                />
              </FormField>
            ),
          )}
        </FormSection>
      )}
    </div>
  );
}
