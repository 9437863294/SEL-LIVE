"use client";

/** A guarantee the bank has already issued, put straight into the register; or one there, corrected. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FilePlus2, Loader2 } from "lucide-react";
import {
  bgFields,
  BGNotice,
  choices,
  ExchangeRate,
  FormSection,
  useBG,
  withCurrent,
} from "@/components/bank-guarantee/bg-kit";
import {
  beneficiaryName,
  type BGMasters,
} from "@/components/bank-guarantee/bg-masters";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  calculateBgMargin,
  formatBgCurrency,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import type { BGChangeRule, BGSettings } from "@/lib/bank-guarantee-config";
import { missingBGFields } from "@/lib/bank-guarantee-fields";
import {
  addBankGuaranteeDirectly,
  updateBankGuarantee,
  type BGDirectEntryInput,
} from "@/lib/bank-guarantee-service";

/** What may be corrected on a guarantee whose money, dates and parties are settled. */
const FREE = [
  "bankBgNumber",
  "purpose",
  "contractId",
  "tenderNumber",
  "contractNumber",
  "workOrderNumber",
  "contractValue",
  "bgPercentage",
  "autoExtensionClause",
  "remarks",
];
/** Dates and margin start empty: they are copied from the paper, never assumed. */
const blank = (settings: BGSettings): BGDirectEntryInput => ({
  projectId: "",
  projectName: "",
  beneficiaryId: "",
  beneficiaryName: "",
  contractId: "",
  tenderNumber: "",
  contractNumber: "",
  workOrderNumber: "",
  contractValue: 0,
  bgPercentage: 0,
  purpose: settings.purposes.includes("PERFORMANCE_BANK_GUARANTEE")
    ? "PERFORMANCE_BANK_GUARANTEE"
    : settings.purposes[0],
  currency: settings.baseCurrency,
  exchangeRate: 1,
  amount: 0,
  bankBgNumber: "",
  bankId: "",
  bankName: "",
  bankLimitId: "",
  limitAlreadyCounted: false,
  issueDate: "",
  startDate: "",
  expiryDate: "",
  claimExpiryDate: "",
  autoExtensionClause: false,
  marginPercentage: 0,
  fdMarginAmount: 0,
  cashMarginAmount: 0,
  otherCollateralAmount: 0,
  bankCommission: 0,
  gstAmount: 0,
  otherCharges: 0,
  originalWith: settings.holders[0],
  remarks: "",
});

const fromBg = (bg: BankGuarantee): BGDirectEntryInput => ({
  projectId: bg.projectId,
  projectName: bg.projectName,
  beneficiaryId: bg.beneficiaryId,
  beneficiaryName: bg.beneficiaryName,
  contractId: bg.contractId || "",
  tenderNumber: bg.tenderNumber || "",
  contractNumber: bg.contractNumber || bg.contractReference || "",
  workOrderNumber: bg.workOrderNumber || "",
  contractValue: Number(bg.contractValue || 0),
  bgPercentage: Number(bg.bgPercentage || 0),
  purpose: bg.purpose,
  currency: bg.currency,
  exchangeRate: Number(bg.exchangeRate || 1),
  amount: bg.currentAmount,
  bankBgNumber: bg.bankBgNumber,
  bankId: bg.bankId,
  bankName: bg.bankName,
  branchName: bg.branchName || "",
  bankLimitId: bg.bankLimitId || "",
  limitAlreadyCounted: false,
  issueDate: toBgDateInput(bg.issueDate),
  startDate: toBgDateInput(bg.startDate),
  expiryDate: toBgDateInput(bg.currentExpiryDate),
  claimExpiryDate: toBgDateInput(bg.currentClaimExpiryDate),
  autoExtensionClause: Boolean(bg.autoExtensionClause),
  marginPercentage: Number(bg.marginPercentage || 0),
  fdMarginAmount: Number(bg.fdMarginAmount || 0),
  cashMarginAmount: Number(bg.cashMarginAmount || 0),
  otherCollateralAmount: Number(bg.otherCollateralAmount || 0),
  bankCommission: Number(bg.bankCommission || 0),
  gstAmount: Number(bg.gstAmount || 0),
  otherCharges: Number(bg.otherCharges || 0),
  originalWith: bg.currentCustodian || "",
  remarks: bg.remarks || "",
});

export function BGDirectForm({
  masters,
  bg,
  rule,
  tabs,
  active = true,
}: {
  masters: BGMasters;
  /** The guarantee being corrected, and how much of it may be. */
  bg?: BankGuarantee;
  rule?: BGChangeRule;
  tabs?: React.ReactNode;
  /** The tab shown now. The other keeps what was typed, without a page title of its own. */
  active?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, settings } = useBG();
  const [entry, setEntry] = useState(() => (bg ? fromBg(bg) : blank(settings)));
  // Only its particulars: the money, the dates and the parties stay as they are.
  const fixed = rule?.edit === "details";
  const [saving, setSaving] = useState(false);
  const change = (changes: Partial<BGDirectEntryInput>) =>
    setEntry((now) => ({ ...now, ...changes }));
  const f = bgFields(
    "direct",
    settings.fields,
    entry,
    change,
    fixed ? FREE : undefined,
  );

  const limit = masters.limits.find((row) => row.id === entry.bankLimitId);
  const left = Number(limit?.availableAmount || 0);
  const claimDays =
    entry.expiryDate && entry.claimExpiryDate
      ? Math.round(
          (Date.parse(entry.claimExpiryDate) - Date.parse(entry.expiryDate)) /
            86400000,
        )
      : null;
  const chooseContract = (contractId: string) => {
    const row = masters.contracts.find((item) => item.id === contractId);
    if (!row) return change({ contractId: "" });
    change({
      contractId,
      tenderNumber: String(row.tenderNumber || ""),
      contractNumber: String(row.contractNumber || ""),
      workOrderNumber: String(row.workOrderNumber || ""),
      contractValue: Number(row.contractValue || row.tenderValue || 0),
      bgPercentage: Number(row.requiredBgPercentage || 0),
      ...(fixed
        ? {}
        : {
            projectId: String(row.projectId || entry.projectId),
            beneficiaryId: String(row.beneficiaryId || entry.beneficiaryId),
          }),
    });
  };
  const add = async () => {
    if (saving) return;
    const missing = missingBGFields(
      settings.fields,
      "direct",
      { ...entry, originalWith: entry.originalWith || (bg ? "-" : "") },
      fixed ? FREE : undefined,
    );
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      const bank = masters.banks.find((row) => row.id === entry.bankId);
      // A master taken out of use since keeps the name the BG has it under.
      const input = {
        ...entry,
        projectName:
          masters.projects.find((row) => row.id === entry.projectId)
            ?.projectName || entry.projectName,
        beneficiaryName:
          beneficiaryName(
            masters.beneficiaries.find((row) => row.id === entry.beneficiaryId),
          ) || entry.beneficiaryName,
        bankName: bank?.bankName || entry.bankName,
        branchName: bank?.branch || entry.branchName || "",
      };
      if (bg) await updateBankGuarantee(bg.id, input, actor);
      const id = bg ? bg.id : await addBankGuaranteeDirectly(input, actor);
      toast({
        title: bg ? "BG corrected" : "BG added to the register",
        description: entry.bankBgNumber.trim(),
      });
      router.push(`/bank-guarantee/${id}`);
    } catch (error) {
      toast({
        title: bg ? "The BG was not changed" : "Unable to add the BG",
        description:
          error instanceof Error ? error.message : "Review the details.",
        variant: "destructive",
      });
      // Only here: once it is added the button stays off until the record opens.
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {active && (
        <>
          <PageHeader
            backHref={
              bg ? `/bank-guarantee/${bg.id}` : "/bank-guarantee/register"
            }
            backLabel={bg ? "Back to the BG" : "Back to BG register"}
            title={bg ? `Edit ${bg.bankBgNumber}` : "Add BG to Register"}
            actions={
              <Button disabled={saving} onClick={() => void add()}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FilePlus2 className="mr-2 h-4 w-4" />
                )}
                {bg ? "Save Changes" : "Add to Register"}
              </Button>
            }
          />
          {tabs}
        </>
      )}
      {fixed && rule?.why && <BGNotice>{rule.why}</BGNotice>}
      <FormSection title="Project and beneficiary">
        {f.search("projectId", masters.projectOptions, {
          find: "Project name, site code or client",
        })}
        {f.search("beneficiaryId", masters.beneficiaryOptions, {
          find: "Name or client code",
          note: !masters.beneficiaryOptions.length && (
            <p className="text-[11px] text-amber-700">
              No beneficiary yet. Add one in BG Settings › Beneficiaries.
            </p>
          ),
        })}
        {f.select(
          "purpose",
          choices(withCurrent(settings.purposes, entry.purpose)),
        )}
      </FormSection>
      <FormSection
        title="BG number, amount and validity"
        tip="As printed on the guarantee the bank issued. If it has been extended, enter the dates it runs to now."
      >
        {f.text("bankBgNumber")}
        {f.number("amount")}
        {f.select(
          "currency",
          withCurrent(settings.currencies, entry.currency).map((value) => ({
            value,
            label: value,
          })),
          {
            onPick: (currency) =>
              change({
                currency,
                exchangeRate:
                  currency === settings.baseCurrency ? 1 : entry.exchangeRate,
              }),
          },
        )}
        <ExchangeRate
          form="direct"
          currency={entry.currency}
          base={settings.baseCurrency}
          value={entry.exchangeRate}
          onChange={(exchangeRate) => change({ exchangeRate })}
        />
        {f.date("issueDate")}
        {f.date("startDate", {
          tip: "Leave it empty if the BG starts on its issue date.",
        })}
        {f.date("expiryDate")}
        {f.date("claimExpiryDate", {
          note: claimDays !== null && (
            <p className="text-[11px] text-muted-foreground">
              Claim period {claimDays} days
            </p>
          ),
        })}
        {f.toggle("autoExtensionClause")}
      </FormSection>
      <FormSection title="Bank, limit, margin and charges">
        {f.select("bankId", masters.bankOptions, {
          onPick: (bankId) =>
            change({
              bankId,
              // The limit of the bank chosen before is never carried over to this one.
              bankLimitId:
                masters.limits.find((row) => row.bankId === bankId)?.id || "",
              limitAlreadyCounted: false,
            }),
        })}
        {f.select("bankLimitId", masters.limitOptions(entry.bankId), {
          empty: "No linked limit",
          onPick: (bankLimitId) =>
            change({ bankLimitId, limitAlreadyCounted: false }),
          note: limit &&
            !bg &&
            !entry.limitAlreadyCounted &&
            entry.amount * Number(entry.exchangeRate || 1) > left && (
              <p
                role="status"
                className="text-[11px] font-medium text-amber-700"
              >
                This BG is more than the {formatBgCurrency(left)} left in the
                limit. It can still be added.
              </p>
            ),
        })}
        {limit && !fixed && entry.bankLimitId !== (bg?.bankLimitId || "") && (
          <div className="flex min-h-[2.5rem] items-center justify-between gap-3 self-end rounded-md border px-3 py-2">
            <div className="min-w-0">
              <Label
                htmlFor="bg-direct-counted"
                className="text-sm font-normal"
              >
                Already in the limit&apos;s used amount
              </Label>
              <p className="text-[11px] text-muted-foreground">
                {entry.limitAlreadyCounted
                  ? "The used amount will not change"
                  : "This BG will be added to the used amount"}
              </p>
            </div>
            <Switch
              id="bg-direct-counted"
              checked={entry.limitAlreadyCounted}
              onCheckedChange={(limitAlreadyCounted) =>
                change({ limitAlreadyCounted })
              }
            />
          </div>
        )}
        {f.number("marginPercentage")}
        {f.shown("marginPercentage") &&
          f.worked(
            "Required margin",
            formatBgCurrency(
              calculateBgMargin(entry.amount, entry.marginPercentage),
              entry.currency,
            ),
          )}
        {f.number("fdMarginAmount", {
          tip: "The amount only. To hold a fixed deposit against this BG, link it in Margin & FD Linkage once it is added.",
        })}
        {f.number("cashMarginAmount")}
        {f.number("otherCollateralAmount")}
        {f.number("bankCommission")}
        {f.number("gstAmount")}
        {f.number("otherCharges")}
        {!bg &&
          f.select(
            "originalWith",
            withCurrent(settings.holders, entry.originalWith).map((value) => ({
              value,
              label: value,
            })),
          )}
      </FormSection>
      <FormSection
        title="Contract"
        tip="Choosing a contract fills in its project, beneficiary, value and BG %."
      >
        {f.search("contractId", masters.contractOptions, {
          empty: "None",
          find: "Contract, tender or project",
          onPick: chooseContract,
        })}
        {f.text("tenderNumber")}
        {f.text("contractNumber")}
        {f.text("workOrderNumber")}
        {f.number("contractValue")}
        {f.number("bgPercentage")}
        {f.area("remarks")}
      </FormSection>
    </div>
  );
}
