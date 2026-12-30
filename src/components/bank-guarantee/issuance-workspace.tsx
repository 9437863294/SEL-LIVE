"use client";

/** Turning an approved request into the guarantee the bank issued. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import {
  bgFields,
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  ExchangeRate,
  FormField,
  FormSection,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import {
  useBGMasters,
  type BGMasters,
} from "@/components/bank-guarantee/bg-masters";
import BGDocumentPanel from "@/components/bank-guarantee/document-panel";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  bgToday,
  calculateBgMargin,
  formatBgCurrency,
  toBgDateInput,
  type BGRequest,
} from "@/lib/bank-guarantee";
import { missingBGFields } from "@/lib/bank-guarantee-fields";
import {
  issueBankGuarantee,
  type BGIssuanceInput,
} from "@/lib/bank-guarantee-service";
import {
  FD_COLLECTIONS,
  RESERVED_ASSIGNMENT_STATUSES,
  assignmentOutstanding,
  type FDAssignment,
} from "@/lib/fixed-deposit";

const NAMES = [BG_COLLECTIONS.requests, FD_COLLECTIONS.assignments];

export default function BGIssuanceWorkspace({
  initialRequestId,
}: {
  initialRequestId?: string;
}) {
  const { may, waiting } = useBG();
  const mayView = may("View", "BG Issuance");
  const [chosen, setChosen] = useState(initialRequestId || "");
  const masters = useBGMasters(!waiting && mayView);
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="issue bank guarantees" />;
  const ready = rows<BGRequest>(BG_COLLECTIONS.requests).filter(
    (row) => row.status === "APPROVED",
  );
  const request = ready.find((row) => row.id === chosen);
  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Issuance"
        backHref={initialRequestId ? `/bank-guarantee/${initialRequestId}` : undefined}
        backLabel="Back to the request"
        actions={<RefreshButton busy={busy} onClick={reload} />}
      />
      {failed || masters.failed ? (
        <BGFailed
          onRetry={() => {
            reload();
            masters.reload();
          }}
        />
      ) : loading || masters.loading ? (
        <BGLoading />
      ) : (
        <>
          <FormSection
            title="Request"
            tip="Requests that are approved, or that needed no approval, and are not issued yet."
          >
            <FormField id="bg-issue-request" label="Request" required wide>
              <SearchSelect
                id="bg-issue-request"
                value={chosen}
                onChange={setChosen}
                placeholder={ready.length ? "Choose" : "No request is ready to issue"}
                disabled={!ready.length}
                searchPlaceholder="Reference, beneficiary or project"
                options={ready.map((row) => ({
                  value: row.id,
                  label: `${row.referenceNumber} · ${row.beneficiaryName} · ${formatBgCurrency(row.requestedAmount, row.currency)}`,
                  detail: row.projectName,
                }))}
              />
            </FormField>
          </FormSection>
          {request && (
            <IssueForm
              key={request.id}
              request={request}
              masters={masters}
              reserved={rows<FDAssignment>(FD_COLLECTIONS.assignments)
                .filter(
                  (row) =>
                    row.instrumentId === request.id &&
                    [
                      ...RESERVED_ASSIGNMENT_STATUSES,
                      "ACTIVE",
                      "PARTIALLY_RELEASED",
                    ].includes(row.status),
                )
                .reduce((sum, row) => sum + assignmentOutstanding(row), 0)}
            />
          )}
        </>
      )}
    </div>
  );
}

function IssueForm({
  request,
  masters,
  reserved,
}: {
  request: BGRequest;
  masters: BGMasters;
  /** Held on fixed deposits for this request. */
  reserved: number;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, may, settings } = useBG();
  const usesFd = ["FD", "COMBINED"].includes(request.marginType);
  const [draft, setDraft] = useState<BGIssuanceInput>(() => ({
    requestId: request.id,
    bankBgNumber: "",
    bankId: request.preferredBankId,
    bankName: request.preferredBankName,
    branchName: "",
    bankLimitId: request.bankLimitId || "",
    issueDate: bgToday(),
    effectiveDate: "",
    startDate: toBgDateInput(request.proposedStartDate),
    expiryDate: toBgDateInput(request.proposedExpiryDate),
    claimExpiryDate: toBgDateInput(request.proposedClaimExpiryDate),
    issuedAmount: request.requestedAmount,
    currency: request.currency,
    exchangeRate: request.exchangeRate,
    marginPercentage: request.marginPercentage,
    // What is really held, not what was meant to be: a figure nobody set aside is refused.
    fdMarginAmount: usesFd ? reserved : 0,
    cashMarginAmount: request.cashMarginAmount || 0,
    otherCollateralAmount: request.otherCollateralAmount || 0,
    bankCommission: request.estimatedCommission,
    gstAmount: request.estimatedGst,
    stampDuty: 0,
    swiftCharges: 0,
    courierCharges: 0,
    otherCharges: request.estimatedOtherCharges,
    debitAccountId: "",
    originalReceived: false,
    originalReceivedDate: "",
    numberOfOriginals: 1,
    numberOfCopies: 0,
    dispatchRequired: true,
    documentComplete: false,
    remarks: "",
  }));
  const [working, setWorking] = useState(false);
  const change = (changes: Partial<BGIssuanceInput>) =>
    setDraft((now) => ({ ...now, ...changes }));
  const f = bgFields("issuance", settings.fields, draft, change);
  const required = calculateBgMargin(draft.issuedAmount, draft.marginPercentage);
  const margin =
    draft.fdMarginAmount + draft.cashMarginAmount + draft.otherCollateralAmount;
  const short = Math.max(0, required - margin);
  const charges =
    draft.bankCommission +
    draft.gstAmount +
    draft.stampDuty +
    draft.swiftCharges +
    draft.courierCharges +
    draft.otherCharges;
  const money = (value: number) => formatBgCurrency(value, draft.currency);
  const mayIssue = may("Issue", "BG Issuance") || may("Add", "BG Issuance");
  const issue = async () => {
    const missing = missingBGFields(settings.fields, "issuance", { ...draft });
    if (missing.length) {
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
      return;
    }
    setWorking(true);
    try {
      const bank = masters.banks.find((row) => row.id === draft.bankId);
      const id = await issueBankGuarantee(
        {
          ...draft,
          bankName: bank?.bankName || draft.bankName,
          branchName: bank?.branch || "",
        },
        actor,
      );
      toast({
        title: "Bank Guarantee issued",
        description: draft.bankBgNumber.trim(),
      });
      router.push(`/bank-guarantee/${id}`);
    } catch (error) {
      toast({
        title: "The BG was not issued",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      setWorking(false);
    }
  };
  return (
    <>
      <FormSection title="As issued by the bank">
        {f.worked("Beneficiary", request.beneficiaryName)}
        {f.worked("Project", request.projectName)}
        {f.text("bankBgNumber")}
        {f.select("bankId", masters.bankOptions, {
          onPick: (bankId) =>
            change({
              bankId,
              bankLimitId:
                masters.limits.find((row) => row.bankId === bankId)?.id || "",
            }),
        })}
        {f.select("bankLimitId", masters.limitOptions(draft.bankId), {
          empty: "No linked limit",
        })}
        {f.number("issuedAmount", {
          tip: `Not more than the ${money(request.requestedAmount)} approved.`,
        })}
        {f.worked("Currency", draft.currency, "As it was approved.")}
        <ExchangeRate
          form="issuance"
          currency={draft.currency}
          base={settings.baseCurrency}
          value={draft.exchangeRate}
          onChange={(exchangeRate) => change({ exchangeRate })}
        />
        {f.date("issueDate")}
        {f.date("effectiveDate")}
        {f.date("startDate")}
        {f.date("expiryDate")}
        {f.date("claimExpiryDate")}
      </FormSection>
      <FormSection title="Margin and charges">
        {f.number("marginPercentage")}
        {f.worked("Required margin", money(required))}
        {f.number("fdMarginAmount", {
          note: usesFd && (
            <p className="text-[11px] text-muted-foreground">
              {formatBgCurrency(reserved)} is held on fixed deposits for this
              request.
            </p>
          ),
        })}
        {f.number("cashMarginAmount")}
        {f.number("otherCollateralAmount")}
        {f.worked("Still short", money(short))}
        {f.number("bankCommission")}
        {f.number("gstAmount")}
        {f.number("stampDuty")}
        {f.number("swiftCharges")}
        {f.number("courierCharges")}
        {f.number("otherCharges")}
        {f.worked("Total charges", money(charges))}
        {f.select("debitAccountId", masters.bankOptions, {
          empty: "Not specified",
        })}
      </FormSection>
      <FormSection title="Original BG">
        {f.toggle("originalReceived")}
        {draft.originalReceived && f.shown("originalReceived") && (
          <FormField id="bg-issue-received" label="Received on">
            <Input
              id="bg-issue-received"
              type="date"
              value={draft.originalReceivedDate || ""}
              onChange={(event) =>
                change({ originalReceivedDate: event.target.value })
              }
            />
          </FormField>
        )}
        {f.number("numberOfOriginals", { step: "1" })}
        {f.number("numberOfCopies", { step: "1" })}
        {f.area("remarks")}
      </FormSection>
      <BGDocumentPanel
        requestId={request.id}
        needed={[
          {
            step: "To issue a BG",
            types:
              request.approvalStatus === "NOT_REQUIRED"
                ? settings.mandatoryIssuanceDocuments.filter(
                    (type) => type !== "Approved BG request",
                  )
                : settings.mandatoryIssuanceDocuments,
          },
        ]}
      />
      {short > 0 &&
        settings.requireMarginBeforeIssuance &&
        request.marginType !== "NONE" && (
          <BGNotice>
            The margin is {money(short)} short, so this BG cannot be issued yet.
            {usesFd &&
              " Reserve fixed deposits for this request in Margin & FD Linkage, or enter other margin."}
          </BGNotice>
        )}
      {mayIssue && (
        <div className="flex justify-end">
          <Button disabled={working} onClick={() => void issue()}>
            {working ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Send className="mr-2 h-4 w-4" />
            )}
            Issue Bank Guarantee
          </Button>
        </div>
      )}
    </>
  );
}
