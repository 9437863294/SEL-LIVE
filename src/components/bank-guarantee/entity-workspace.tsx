"use client";

/** The registers kept beside a guarantee: movements, acknowledgements, amendments, documents, charges. */

import { useMemo } from "react";
import { doc, updateDoc } from "firebase/firestore";
import {
  AMOUNT,
  crudFields,
  DATE,
  day,
  FILE,
  listOf,
  LONG,
  money,
  pickOf,
  state,
  words,
} from "@/components/bank-guarantee/bg-crud";
import {
  bgOptions,
  BGDenied,
  BGFailed,
  BGLoading,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import GenericCrudPage, {
  type CrudColumnConfig,
} from "@/components/vehicle-management/generic-crud-page";
import {
  BG_COLLECTIONS,
  BG_MOVEMENTS,
  bgAmendmentChange,
  bgLabel,
  bgToday,
  custodyAfter,
  isClosedBg,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { amendmentStep, dateWindowProblem } from "@/lib/bank-guarantee-config";
import { applyBGAmendment } from "@/lib/bank-guarantee-service";
import { useToast } from "@/hooks/use-toast";
import { db } from "@/lib/firebase";

type Kind =
  "movement" | "acknowledgements" | "documents" | "amendments" | "commissions";
const NAMES = [BG_COLLECTIONS.guarantees];
const YES_NO = pickOf(["NO", "YES"]);
const text = (key: string, label: string): CrudColumnConfig => ({ key, label });

const ABOUT: Record<
  Kind,
  {
    title: string;
    item: string;
    collection: string;
    resource: string;
    add: string;
    edit: string;
    columns: CrudColumnConfig[];
  }
> = {
  movement: {
    title: "Original BG Movement",
    item: "Movement",
    collection: BG_COLLECTIONS.movements,
    resource: "Original BG Movement",
    add: "Add",
    edit: "Edit",
    columns: [
      text("bgNumber", "BG number"),
      words("movementType", "Movement"),
      day("dispatchDate", "Date"),
      text("fromLocation", "From"),
      text("toLocation", "To"),
      text("trackingNumber", "Tracking"),
      text("currentCustodian", "Now with"),
    ],
  },
  acknowledgements: {
    title: "Beneficiary Acknowledgement",
    item: "Acknowledgement",
    collection: BG_COLLECTIONS.acknowledgements,
    resource: "Beneficiary Acknowledgement",
    add: "Add",
    edit: "Edit",
    columns: [
      text("bgNumber", "BG number"),
      text("beneficiaryName", "Beneficiary"),
      day("dispatchDate", "Dispatched"),
      day("deliveryDate", "Delivered"),
      text("acknowledgementNumber", "Acknowledgement"),
      state("status", "Status"),
    ],
  },
  amendments: {
    title: "BG Amendments",
    item: "Amendment",
    collection: BG_COLLECTIONS.amendments,
    resource: "Extension & Amendment",
    add: "Add",
    edit: "Edit",
    columns: [
      text("bgNumber", "BG number"),
      text("amendmentNumber", "Amendment"),
      words("amendmentType", "Type"),
      text("existingValue", "Existing"),
      text("proposedValue", "New value"),
      money("commission", "Commission"),
      state("status", "Status"),
    ],
  },
  documents: {
    title: "BG Documents",
    item: "Document",
    collection: BG_COLLECTIONS.documents,
    resource: "Document Management",
    add: "Upload",
    edit: "Archive",
    columns: [
      text("bgNumber", "BG number"),
      {
        key: "documentType",
        label: "Type",
        // Older records keep a code ("BG_COPY"); newer ones the words from the settings.
        formatter: (value) =>
          /^[A-Z_]+$/.test(String(value))
            ? bgLabel(value)
            : String(value || "-"),
      },
      text("referenceNumber", "Reference"),
      day("documentDate", "Document date"),
      text("version", "Version"),
      {
        key: "documentUrl",
        label: "File",
        formatter: (value, row) =>
          value || row.fileUrl ? (
            <a
              href={String(value || row.fileUrl)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-indigo-700 hover:underline"
            >
              Open
            </a>
          ) : (
            "-"
          ),
      },
      state("status", "Status"),
    ],
  },
  commissions: {
    title: "Commission Reconciliation",
    item: "Commission",
    collection: BG_COLLECTIONS.commissions,
    resource: "Commission Reconciliation",
    add: "Add",
    edit: "Edit",
    columns: [
      text("bgNumber", "BG number"),
      text("bankName", "Bank"),
      words("commissionType", "Type"),
      money("calculatedCommission", "Our figure"),
      money("bankChargedCommission", "Charged"),
      money("differenceAmount", "Difference"),
      state("reconciliationStatus", "Status"),
    ],
  },
};

export default function BGEntityWorkspace({
  kind,
  embedded = false,
}: {
  kind: Kind;
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { actor, may, organizationId, settings, waiting } = useBG();
  const about = ABOUT[kind];
  const mayView = may("View", about.resource);
  const { rows, loading, failed, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  const guarantees = rows<BankGuarantee>(BG_COLLECTIONS.guarantees);
  const fields = useMemo(() => {
    const bgId = {
      type: "select" as const,
      searchable: true,
      options: bgOptions(guarantees).map(({ value, label }) => ({
        value,
        label,
      })),
    };
    const kinds = {
      movement: {
        bgId,
        movementType: pickOf(BG_MOVEMENTS),
        fromLocation: listOf(settings.holders),
        toLocation: listOf(settings.holders),
        currentCustodian: listOf(settings.holders),
        dispatchDate: DATE,
        expectedDeliveryDate: DATE,
        actualDeliveryDate: DATE,
        acknowledgementReceived: YES_NO,
        documentUrl: FILE,
        remarks: LONG,
      },
      acknowledgements: {
        bgId,
        dispatchDate: DATE,
        deliveryDate: DATE,
        acknowledgementDate: DATE,
        acceptedWithoutObjection: pickOf(["YES", "NO"]),
        objectionDescription: LONG,
        revisedBgRequired: YES_NO,
        status: pickOf([
          "NOT_DISPATCHED",
          "DISPATCHED",
          "DELIVERED",
          "ACKNOWLEDGEMENT_AWAITED",
          "ACCEPTED",
          "OBJECTION_RAISED",
          "REVISED_BG_SUBMITTED",
          "COMPLETED",
        ]),
        supportingDocument: FILE,
      },
      amendments: {
        bgId,
        amendmentType: pickOf([
          "AMOUNT_INCREASE",
          "AMOUNT_REDUCTION",
          "VALIDITY_EXTENSION",
          "CLAIM_PERIOD_CHANGE",
          "BENEFICIARY_NAME_CHANGE",
          "BENEFICIARY_ADDRESS_CHANGE",
          "PROJECT_REFERENCE_CHANGE",
          "CONTRACT_REFERENCE_CHANGE",
          "WORDING_CHANGE",
          "PURPOSE_CHANGE",
          "BANK_CHANGE",
          "CURRENCY_CHANGE",
          "OTHER",
        ]),
        proposedValue: {
          helperText:
            "The new amount as a number, or the new date as DD-MM-YYYY. When the status is Completed, the BG and its bank limit are changed to match.",
        },
        reason: LONG,
        marginImpact: AMOUNT,
        commission: AMOUNT,
        bankSubmissionDate: DATE,
        bankConfirmationDate: DATE,
        effectiveDate: DATE,
        beneficiaryAcknowledged: YES_NO,
        status: pickOf([
          "DRAFT",
          ...(settings.approvalRequired ? ["PENDING_APPROVAL"] : []),
          "APPROVED",
          "SUBMITTED_TO_BANK",
          "BANK_CONFIRMED",
          "COMPLETED",
          "REJECTED",
          "CANCELLED",
        ]),
        documentUrl: FILE,
      },
      documents: {
        bgId,
        documentType: listOf([
          ...new Set([
            ...settings.mandatoryExtensionDocuments,
            ...settings.mandatoryInvocationDocuments,
            ...settings.mandatoryCancellationDocuments,
            ...settings.mandatoryClosureDocuments,
            ...settings.documentTypes,
          ]),
        ]),
        documentUrl: FILE,
        version: { type: "number" as const, defaultValue: "1", min: 1 },
        documentDate: DATE,
        remarks: LONG,
        status: pickOf(["ACTIVE", "ARCHIVED"]),
      },
      commissions: {
        bgId,
        commissionType: pickOf([
          "OPENING",
          "EXTENSION",
          "AMENDMENT",
          "PROCESSING",
          "OTHER",
        ]),
        calculationFromDate: DATE,
        calculationToDate: DATE,
        calculationBasis: pickOf([
          "DAILY",
          "MONTHLY",
          "QUARTERLY_OR_PART",
          "MANUAL",
        ]),
        bgAmount: AMOUNT,
        commissionRate: { ...AMOUNT, step: "0.01" },
        calculatedCommission: {
          ...AMOUNT,
          helperText: "Left empty, it is worked out from the rate and dates.",
        },
        bankChargedCommission: AMOUNT,
        gstAmount: AMOUNT,
        otherCharges: AMOUNT,
        reconciliationStatus: {
          ...pickOf([
            "AUTOMATIC",
            "MATCHED",
            "OVERCHARGED",
            "UNDERCHARGED",
            "UNDER_REVIEW",
            "REFUND_REQUESTED",
            "REFUND_RECEIVED",
            "ACCEPTED",
          ]),
          helperText: "Automatic compares the two figures.",
        },
        bankAdviceUrl: FILE,
        transactionDate: DATE,
        remarks: LONG,
      },
    };
    return crudFields(kind, settings.fields, kinds[kind]);
  }, [guarantees, kind, settings]);

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what={`see ${about.title}`} />;
  if (failed) return <BGFailed onRetry={reload} />;
  if (loading) return <BGLoading />;

  return (
    // On a phone three buttons share the row: “Add Acknowledgement” needs a smaller hand.
    <div className="max-sm:[&_.page-header-actions_button]:px-2 max-sm:[&_.page-header-actions_button]:text-xs max-sm:[&_.page-header-actions_button]:whitespace-normal max-sm:[&_.page-header-actions_button]:leading-tight">
      <GenericCrudPage
        embedded={embedded}
        title={about.title}
        description=""
        itemName={about.item}
        collectionName={about.collection}
        fields={fields}
        columns={about.columns}
        canView
        canAdd={may(about.add, about.resource)}
        canEdit={may(about.edit, about.resource)}
        canDelete={false}
        canImport={false}
        canExport
        exportFileName={`bg-${kind}`}
        uploadPathPrefix={`organizations/${organizationId}/bank-guarantees`}
        onAfterFetch={(list) =>
          list.filter(
            (row) =>
              actor.role === "Super Admin" ||
              row.organizationId === organizationId,
          )
        }
        onBeforeSave={async (payload, current) => {
          const bg = guarantees.find((row) => row.id === payload.bgId);
          if (!bg) throw new Error("Choose the Bank Guarantee.");
          const next: Record<string, unknown> = {
            ...payload,
            organizationId,
            bgNumber: bg.bankBgNumber,
            beneficiaryName: bg.beneficiaryName,
            projectName: bg.projectName,
            bankId: bg.bankId,
            bankName: bg.bankName,
            currency: bg.currency,
            updatedBy: actor.userId,
            updatedByName: actor.userName,
          };
          if (kind === "documents") next.fileUrl = payload.documentUrl || "";
        if (kind === "movement") {
          const outside = dateWindowProblem(
            settings.data,
            "The movement's date",
            String(payload.dispatchDate || ""),
            bgToday(),
          );
          if (outside) throw new Error(outside);
        }
          if (kind === "amendments") {
            if (current?.appliedAt)
              throw new Error(
                "This amendment has already changed the BG. Record a new one instead.",
              );
            const status = String(payload.status || "DRAFT");
            const step = amendmentStep(
              settings,
              actor,
              may("Approve", about.resource),
              current,
              status,
              ["bgId", "amendmentType", "proposedValue"].some(
                (key) =>
                  current &&
                  String(payload[key] ?? "") !== String(current[key] ?? ""),
              ),
            );
            if ("problem" in step) throw new Error(step.problem);
            Object.assign(next, step);
            if (!current) next.createdBy = actor.userId;
            // Carried into the BG only when it is completed now, not whenever an old one is corrected.
            next.applyPending =
              status === "COMPLETED" &&
              (current?.status !== "COMPLETED" ||
                Boolean(current?.applyPending));
            if (next.applyPending && isClosedBg(bg))
              throw new Error("This BG is closed.");
            const change = bgAmendmentChange(
              String(payload.amendmentType),
              String(payload.proposedValue ?? ""),
            );
            if ("problem" in change) throw new Error(change.problem);
          }
          if (kind === "commissions") {
            // A field hidden in Field Control is not among what was typed: what is stored stands.
            const now = (key: string) => payload[key] ?? current?.[key];
            const charged = Number(now("bankChargedCommission") || 0);
            let ours = Number(now("calculatedCommission") || 0);
            if (!ours && Number(now("commissionRate")) > 0) {
              const { calculateBGCommission } =
                await import("@/lib/bank-guarantee-service");
              ours = calculateBGCommission(
                Number(payload.bgAmount || 0),
                Number(now("commissionRate")),
                String(payload.calculationFromDate),
                String(payload.calculationToDate),
                String(now("calculationBasis") || "DAILY"),
              );
            }
            const difference = Number((charged - ours).toFixed(2));
            next.calculatedCommission = ours;
            next.differenceAmount = difference;
            if (
              !now("reconciliationStatus") ||
              now("reconciliationStatus") === "AUTOMATIC"
            )
              next.reconciliationStatus =
                difference === 0
                  ? "MATCHED"
                  : difference > 0
                    ? "OVERCHARGED"
                    : "UNDERCHARGED";
          }
          return next;
        }}
        onAfterSave={async ({ id, payload }) => {
          const ref = doc(db, BG_COLLECTIONS.guarantees, String(payload.bgId));
          const stamp = {
            updatedAt: new Date(),
            updatedBy: actor.userId,
            updatedByName: actor.userName,
          };
          if (kind === "movement")
            await updateDoc(ref, {
              currentCustodian: payload.currentCustodian,
              ...custodyAfter(String(payload.movementType)),
              ...stamp,
            });
          if (
            kind === "acknowledgements" &&
            ["ACCEPTED", "COMPLETED"].includes(String(payload.status))
          )
            await updateDoc(ref, { beneficiaryAcknowledged: true, ...stamp });
          if (kind === "amendments" && payload.applyPending) {
            if (await applyBGAmendment(id, actor))
              toast({
                title: "The BG has been amended",
                description: String(payload.bgNumber || ""),
              });
            reload();
          }
        }}
      />
    </div>
  );
}
