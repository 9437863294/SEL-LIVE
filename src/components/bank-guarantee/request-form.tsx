"use client";

/** A BG request: a new one, or a draft or returned one being corrected. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save, Send } from "lucide-react";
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
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  BG_MARGIN_TYPES,
  addBgDays,
  bgToday,
  calculateBgMargin,
  calculateRequiredBgAmount,
  formatBgCurrency,
  toBgDateInput,
  type BGRequest,
} from "@/lib/bank-guarantee";
import type { BGSettings } from "@/lib/bank-guarantee-config";
import { missingBGFields } from "@/lib/bank-guarantee-fields";
import {
  createBGRequest,
  findSameBGRequest,
  submitBGRequest,
  updateBGRequest,
  type BGRequestInput,
} from "@/lib/bank-guarantee-service";

const blank = (settings: BGSettings): BGRequestInput => {
  const start = bgToday();
  const expiry = addBgDays(start, 365);
  return {
    departmentId: "",
    departmentName: "",
    projectId: "",
    projectName: "",
    beneficiaryId: "",
    beneficiaryName: "",
    contractId: "",
    contractReference: "",
    tenderNumber: "",
    contractNumber: "",
    workOrderNumber: "",
    contractDate: "",
    contractValue: 0,
    bgPercentage: settings.defaultBgPercentage,
    existingBgAmount: 0,
    purpose: settings.purposes.includes("PERFORMANCE_BANK_GUARANTEE")
      ? "PERFORMANCE_BANK_GUARANTEE"
      : settings.purposes[0],
    description: "",
    currency: settings.baseCurrency,
    exchangeRate: 1,
    requestedAmount: 0,
    requiredIssueDate: start,
    proposedStartDate: start,
    proposedExpiryDate: expiry,
    proposedClaimExpiryDate: addBgDays(expiry, settings.defaultClaimPeriodDays),
    claimPeriodDays: settings.defaultClaimPeriodDays,
    autoExtensionClause: false,
    preferredBankId: "",
    preferredBankName: "",
    bankLimitId: "",
    marginType: "FD",
    marginPercentage: settings.defaultMarginPercentage,
    estimatedCommission: 0,
    estimatedGst: 0,
    estimatedOtherCharges: 0,
    remarks: "",
  };
};
/** The stored request as the form holds it: its dates as the date inputs write them. */
const fromRequest = (request: BGRequest): BGRequestInput => ({
  departmentId: request.departmentId || "",
  departmentName: request.departmentName || "",
  projectId: request.projectId,
  projectName: request.projectName,
  beneficiaryId: request.beneficiaryId,
  beneficiaryName: request.beneficiaryName,
  beneficiaryAddress: request.beneficiaryAddress || "",
  beneficiaryEmail: request.beneficiaryEmail || "",
  contractId: request.contractId || "",
  contractReference: request.contractReference || "",
  tenderNumber: request.tenderNumber || "",
  contractNumber: request.contractNumber || "",
  workOrderNumber: request.workOrderNumber || "",
  contractDate: toBgDateInput(request.contractDate),
  contractValue: request.contractValue,
  bgPercentage: request.bgPercentage,
  existingBgAmount: request.existingBgAmount,
  purpose: request.purpose,
  description: request.description || "",
  currency: request.currency,
  exchangeRate: request.exchangeRate,
  requestedAmount: request.requestedAmount,
  requiredIssueDate: toBgDateInput(request.requiredIssueDate),
  proposedStartDate: toBgDateInput(request.proposedStartDate),
  proposedExpiryDate: toBgDateInput(request.proposedExpiryDate),
  proposedClaimExpiryDate: toBgDateInput(request.proposedClaimExpiryDate),
  claimPeriodDays: request.claimPeriodDays,
  autoExtensionClause: request.autoExtensionClause,
  preferredBankId: request.preferredBankId,
  preferredBankName: request.preferredBankName,
  bankLimitId: request.bankLimitId || "",
  marginType: request.marginType,
  marginPercentage: request.marginPercentage,
  fdMarginAmount: request.fdMarginAmount,
  cashMarginAmount: request.cashMarginAmount,
  otherCollateralAmount: request.otherCollateralAmount,
  estimatedCommission: request.estimatedCommission,
  estimatedGst: request.estimatedGst,
  estimatedOtherCharges: request.estimatedOtherCharges,
  debitAccountId: request.debitAccountId || "",
  remarks: request.remarks || "",
});

export function BGRequestForm({
  masters,
  request,
  tabs,
  active = true,
}: {
  masters: BGMasters;
  /** The request being corrected. */
  request?: BGRequest;
  tabs?: React.ReactNode;
  /** The tab shown now. The other keeps what was typed, without a page title of its own. */
  active?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, settings } = useBG();
  const [draft, setDraft] = useState(() =>
    request ? fromRequest(request) : blank(settings),
  );
  const [saving, setSaving] = useState<"draft" | "submit" | null>(null);
  const change = (changes: Partial<BGRequestInput>) =>
    setDraft((now) => ({ ...now, ...changes }));
  const f = bgFields("request", settings.fields, draft, change);

  const requirement = calculateRequiredBgAmount(
    draft.contractValue,
    draft.bgPercentage,
  );
  const limit = masters.limits.find((row) => row.id === draft.bankLimitId);
  const left = Number(limit?.availableAmount || 0);
  const withClaim = (expiry: string, days: number) => ({
    proposedExpiryDate: expiry,
    claimPeriodDays: days,
    proposedClaimExpiryDate: addBgDays(expiry, days),
  });
  const chooseContract = (contractId: string) => {
    const row = masters.contracts.find((entry) => entry.id === contractId);
    if (!row) return change({ contractId: "", contractReference: "" });
    const contractValue = Number(row.contractValue || row.tenderValue || 0);
    const bgPercentage = Number(
      row.requiredBgPercentage || settings.defaultBgPercentage,
    );
    change({
      contractId,
      contractReference: String(row.contractNumber || row.tenderNumber || ""),
      tenderNumber: String(row.tenderNumber || ""),
      contractNumber: String(row.contractNumber || ""),
      workOrderNumber: String(row.workOrderNumber || ""),
      contractDate: toBgDateInput(row.contractDate),
      contractValue,
      bgPercentage,
      requestedAmount: calculateRequiredBgAmount(contractValue, bgPercentage),
      projectId: String(row.projectId || draft.projectId),
      beneficiaryId: String(row.beneficiaryId || draft.beneficiaryId),
      ...(Number(row.claimPeriodDays) > 0
        ? withClaim(draft.proposedExpiryDate, Number(row.claimPeriodDays))
        : {}),
    });
  };

  /** The earlier request like this one, once somebody has been told of it. */
  const [twin, setTwin] = useState<string | null>(null);
  const save = async (mode: "draft" | "submit", toldOfTwin = false) => {
    if (saving) return;
    const missing =
      mode === "submit"
        ? missingBGFields(settings.fields, "request", { ...draft })
        : [];
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    setSaving(mode);
    const beneficiary = masters.beneficiaries.find(
      (row) => row.id === draft.beneficiaryId,
    );
    const input: BGRequestInput = {
      ...draft,
      projectName:
        masters.projects.find((row) => row.id === draft.projectId)
          ?.projectName || draft.projectName,
      departmentName:
        masters.departments.find((row) => row.id === draft.departmentId)
          ?.name || "",
      preferredBankName:
        masters.banks.find((row) => row.id === draft.preferredBankId)
          ?.bankName || draft.preferredBankName,
      beneficiaryName: beneficiaryName(beneficiary) || draft.beneficiaryName,
      beneficiaryAddress: String(
        beneficiary?.address || draft.beneficiaryAddress || "",
      ),
      beneficiaryEmail: String(
        beneficiary?.email || draft.beneficiaryEmail || "",
      ),
    };
    let saved: { id: string; referenceNumber: string } | null = null;
    try {
      if (
        mode === "submit" &&
        settings.data.sameRequest === "warn" &&
        !toldOfTwin
      ) {
        const found = await findSameBGRequest(draft, settings, request?.id);
        if (found) {
          setTwin(found);
          setSaving(null);
          return;
        }
      }
      saved = request
        ? await updateBGRequest(request.id, input, actor)
        : await createBGRequest(input, actor);
      const status =
        mode === "submit" ? await submitBGRequest(saved.id, actor) : "DRAFT";
      toast({
        title:
          status === "APPROVED"
            ? "BG request ready to issue"
            : mode === "submit"
              ? "BG request submitted"
              : "BG request saved",
        description: saved.referenceNumber,
      });
    } catch (error) {
      toast({
        // Saved but not sent (a document is missing, the limit is short): the draft is kept, and
        // its page is where the document goes, so the next try is not a second request.
        title: saved
          ? "Saved as a draft, not submitted yet"
          : "Unable to save BG request",
        description:
          error instanceof Error ? error.message : "Review the request.",
        variant: "destructive",
      });
      if (!saved) {
        setSaving(null);
        return;
      }
    }
    router.push(`/bank-guarantee/${saved.id}`);
  };
  const button = (mode: "draft" | "submit", label: string) => (
    <Button
      variant={mode === "draft" ? "outline" : "default"}
      disabled={Boolean(saving)}
      onClick={() => void save(mode)}
    >
      {saving === mode ? (
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      ) : mode === "draft" ? (
        <Save className="mr-2 h-4 w-4" />
      ) : (
        <Send className="mr-2 h-4 w-4" />
      )}
      {label}
    </Button>
  );

  return (
    <div className="space-y-4">
      {active && (
        <>
          <PageHeader
            backHref={
              request ? `/bank-guarantee/${request.id}` : "/bank-guarantee"
            }
            backLabel={request ? "Back to the request" : "Back to BG dashboard"}
            title={
              request ? `Edit ${request.referenceNumber}` : "New BG Request"
            }
            actions={
              <>
                {button("draft", request ? "Save Changes" : "Save Draft")}
                {button("submit", "Submit")}
              </>
            }
          />
          {tabs}
        </>
      )}
      {request?.approvalComments && (
        <BGNotice>
          {request.status === "REJECTED" ? "Refused" : "Sent back"}:{" "}
          {request.approvalComments}
        </BGNotice>
      )}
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
          choices(withCurrent(settings.purposes, draft.purpose)),
        )}
        {f.select("departmentId", masters.departmentOptions, {
          empty: "Not specified",
        })}
        {f.area("description")}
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
        {f.number("existingBgAmount")}
        {f.shown("contractValue") &&
          f.shown("bgPercentage") &&
          f.worked(
            "BG still needed",
            formatBgCurrency(
              Math.max(0, requirement - Number(draft.existingBgAmount || 0)),
              draft.currency,
            ),
            "Contract value × Required BG %, less the BG already given.",
          )}
      </FormSection>
      <FormSection title="Amount and validity">
        {f.number("requestedAmount")}
        {f.select(
          "currency",
          withCurrent(settings.currencies, draft.currency).map((value) => ({
            value,
            label: value,
          })),
          {
            onPick: (currency) =>
              change({
                currency,
                exchangeRate:
                  currency === settings.baseCurrency ? 1 : draft.exchangeRate,
              }),
          },
        )}
        <ExchangeRate
          form="request"
          currency={draft.currency}
          base={settings.baseCurrency}
          value={draft.exchangeRate}
          onChange={(exchangeRate) => change({ exchangeRate })}
        />
        {f.date("requiredIssueDate")}
        {f.date("proposedStartDate")}
        {f.date("proposedExpiryDate", {
          tip: "Changing it moves the claim expiry with it.",
          onSet: (expiry) => change(withClaim(expiry, draft.claimPeriodDays)),
        })}
        {f.number("claimPeriodDays", {
          step: "1",
          onSet: (days) => change(withClaim(draft.proposedExpiryDate, days)),
        })}
        {f.date("proposedClaimExpiryDate", {
          disabled: !settings.allowManualDateOverride,
        })}
        {f.toggle("autoExtensionClause")}
      </FormSection>
      <FormSection title="Bank, margin and expected cost">
        {f.select("preferredBankId", masters.bankOptions, {
          onPick: (preferredBankId) =>
            change({
              preferredBankId,
              // The limit of the bank chosen before is never carried over to this one.
              bankLimitId:
                masters.limits.find((row) => row.bankId === preferredBankId)
                  ?.id || "",
            }),
        })}
        {f.select("bankLimitId", masters.limitOptions(draft.preferredBankId), {
          empty: "No linked limit",
          note: limit &&
            draft.requestedAmount * Number(draft.exchangeRate || 1) > left && (
              <p
                role="status"
                className="text-[11px] font-medium text-amber-700"
              >
                This is more than the {formatBgCurrency(left)} left in the limit
                {settings.enforceBankLimit
                  ? ", so it cannot be approved."
                  : "."}
              </p>
            ),
        })}
        {f.select(
          "marginType",
          BG_MARGIN_TYPES.map(([value, label]) => ({ value, label })),
        )}
        {draft.marginType !== "NONE" && f.number("marginPercentage")}
        {draft.marginType !== "NONE" &&
          f.shown("marginPercentage") &&
          f.worked(
            "Required margin",
            formatBgCurrency(
              calculateBgMargin(draft.requestedAmount, draft.marginPercentage),
              draft.currency,
            ),
          )}
        {f.number("estimatedCommission")}
        {f.number("estimatedGst")}
        {f.number("estimatedOtherCharges")}
        {f.area("remarks")}
      </FormSection>
      <ConfirmDialog
        open={twin !== null}
        onOpenChange={(open) => !open && setTwin(null)}
        title="Has this been asked for already?"
        description={`${twin} asks for the same amount for this project and beneficiary.`}
        confirmLabel="Submit Anyway"
        onConfirm={() => {
          setTwin(null);
          void save("submit", true);
        }}
      />
    </div>
  );
}
