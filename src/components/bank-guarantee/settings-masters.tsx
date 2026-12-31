"use client";

/** Bank limits, beneficiaries and contracts: the records the module's forms choose from. */

import { useMemo, useState } from "react";
import {
  AMOUNT,
  crudFields,
  DATE,
  day,
  FILE,
  LONG,
  money,
  pickOf,
  state,
  words,
} from "@/components/bank-guarantee/bg-crud";
import {
  BGFailed,
  BGLoading,
  useBG,
} from "@/components/bank-guarantee/bg-kit";
import {
  beneficiaryName,
  useBGMasters,
} from "@/components/bank-guarantee/bg-masters";
import BGLimitGaps from "@/components/bank-guarantee/limit-gaps";
import { PageHeader } from "@/components/shared/page-header";
import GenericCrudPage from "@/components/vehicle-management/generic-crud-page";
import {
  BG_COLLECTIONS,
  calculateBgAvailableLimit,
} from "@/lib/bank-guarantee";

export type Master = "limits" | "beneficiaries" | "contracts";
const ABOUT = {
  limits: {
    title: "Bank Limits",
    item: "Bank Limit",
    collection: BG_COLLECTIONS.bankLimits,
    right: "Manage Limits",
    file: "bank-bg-lc-limits",
    columns: [
      // The account's short name and type: two limits of one bank are told apart.
      { key: "accountName", label: "Bank" },
      words("limitType", "Type"),
      words("limitScope", "Scope"),
      money("sanctionedAmount", "Sanctioned"),
      money("bgUtilizedAmount", "BG used"),
      money("lcUtilizedAmount", "LC used"),
      money("reservedAmount", "Reserved"),
      money("availableAmount", "Available"),
      day("validityDate", "Valid until"),
      state("status", "Status"),
    ],
  },
  beneficiaries: {
    title: "Beneficiaries",
    item: "Beneficiary",
    collection: BG_COLLECTIONS.beneficiaries,
    right: "Manage Beneficiaries",
    file: "beneficiaries",
    columns: [
      { key: "legalName", label: "Legal name" },
      { key: "clientCode", label: "Client code" },
      { key: "contactPerson", label: "Contact" },
      { key: "mobile", label: "Mobile" },
      { key: "email", label: "Email" },
      state("status", "Status"),
    ],
  },
  contracts: {
    title: "Contracts & Tenders",
    item: "Contract",
    collection: BG_COLLECTIONS.contracts,
    right: "Manage Contracts",
    file: "bg-contracts",
    columns: [
      { key: "contractNumber", label: "Contract" },
      { key: "tenderNumber", label: "Tender" },
      { key: "projectName", label: "Project" },
      { key: "beneficiaryName", label: "Beneficiary" },
      money("contractValue", "Value"),
      { key: "requiredBgPercentage", label: "BG %" },
      state("status", "Status"),
    ],
  },
};

export default function BGMasterSettings({ master }: { master: Master }) {
  const { actor, may, organizationId, settings } = useBG();
  const masters = useBGMasters();
  const about = ABOUT[master];
  // The list reads its rows once: a new number starts it again after a limit was moved from outside.
  const [round, setRound] = useState(0);
  // And this one reads the BGs again after a limit was added or changed in the list.
  const [saved, setSaved] = useState(0);
  const mayEdit = may(about.right, "Settings") || may("Edit", "Settings");
  const fields = useMemo(() => {
    const search = (options: ReadonlyArray<{ value: string; label: string }>) => ({
      type: "select" as const,
      searchable: true,
      options: options.map(({ value, label }) => ({ value, label })),
    });
    const kinds = {
      limits: {
        bankId: search(masters.bankOptions),
        limitType: {
          type: "select" as const,
          options: [
            { value: "BG", label: "Separate BG Limit" },
            { value: "LC", label: "Separate LC Limit" },
            { value: "COMBINED_BG_LC", label: "Combined BG & LC Limit" },
            { value: "TEMPORARY", label: "Temporary / Ad hoc" },
          ],
        },
        limitScope: {
          type: "select" as const,
          options: [
            { value: "GENERAL", label: "General Bank Limit" },
            { value: "PROJECT", label: "Project Specific" },
            { value: "BENEFICIARY", label: "Beneficiary Specific" },
          ],
        },
        projectId: search(masters.projectOptions),
        beneficiaryId: search(masters.beneficiaryOptions),
        sanctionedAmount: AMOUNT,
        temporaryLimit: AMOUNT,
        bgUtilizedAmount: {
          ...AMOUNT,
          helperText:
            "Include the BGs you will not enter one by one. It moves by itself as BGs are issued and closed.",
        },
        lcUtilizedAmount: AMOUNT,
        effectiveDate: DATE,
        validityDate: DATE,
        marginPercentage: { ...AMOUNT, step: "0.01" },
        commissionRate: { ...AMOUNT, step: "0.01" },
        minimumCommission: AMOUNT,
        calculationBasis: pickOf([
          "DAILY",
          "MONTHLY",
          "QUARTERLY_OR_PART",
          "MANUAL",
        ]),
        status: pickOf(["ACTIVE", "EXPIRED", "ON_HOLD"]),
        sanctionDocumentUrl: FILE,
      },
      beneficiaries: {
        address: LONG,
        bgFormatPreference: LONG,
        status: pickOf(["ACTIVE", "INACTIVE"]),
      },
      contracts: {
        beneficiaryId: search(masters.beneficiaryOptions),
        projectId: search(masters.projectOptions),
        tenderValue: AMOUNT,
        contractValue: AMOUNT,
        requiredBgType: pickOf(settings.purposes),
        requiredBgPercentage: { ...AMOUNT, step: "0.01", max: 100 },
        requiredValidityDays: AMOUNT,
        claimPeriodDays: AMOUNT,
        contractDate: DATE,
        completionDate: DATE,
        status: pickOf(["ACTIVE", "COMPLETED", "ON_HOLD"]),
      },
    };
    return crudFields(master, settings.fields, kinds[master]);
  }, [master, masters, settings]);

  if (masters.failed) return <BGFailed onRetry={masters.reload} />;
  if (masters.loading) return <BGLoading />;
  return (
    <div className="space-y-4">
      <PageHeader
        title={about.title}
        backHref="/bank-guarantee/settings"
        backLabel="Back to BG settings"
      />
      {master === "limits" && (
        <BGLimitGaps
          key={`gaps-${saved}`}
          mayCount={mayEdit}
          onCounted={() => {
            masters.reload();
            setRound((now) => now + 1);
          }}
        />
      )}
      <GenericCrudPage
        key={`list-${round}`}
        embedded
        title={about.title}
        description=""
        itemName={about.item}
        collectionName={about.collection}
        fields={fields}
        columns={about.columns}
        canView
        canAdd={mayEdit}
        canEdit={mayEdit}
        canDelete={false}
        canExport
        exportFileName={about.file}
        uploadPathPrefix={`organizations/${organizationId}/bank-guarantees/masters`}
        onAfterFetch={(rows) =>
          rows
            .filter(
              (row) =>
                actor.role === "Super Admin" ||
                !row.organizationId ||
                row.organizationId === organizationId,
            )
            .map((row) =>
              master === "limits"
                ? {
                    ...row,
                    accountName:
                      masters.bankOptions.find(
                        (option) => option.value === row.bankId,
                      )?.label || row.bankName,
                  }
                : row,
            )
        }
        onBeforeSave={(payload, current) => {
          // An Excel row naming something that is not in the list arrives here with the typed text:
          // refused, so the import skips it and says which row it was.
          const known = <T extends { id: string }>(
            what: string,
            id: unknown,
            list: T[],
            required: boolean,
          ) => {
            const found = list.find((row) => row.id === id);
            if (!found && (id || required))
              throw new Error(
                id ? `${what} “${String(id)}” is not in the list` : `${what} is empty`,
              );
            return found;
          };
          const stamp = {
            ...payload,
            organizationId,
            updatedBy: actor.userId,
            updatedByName: actor.userName,
          };
          if (master === "beneficiaries") return stamp;
          const contract = master === "contracts";
          // A field hidden in Field Control is not among what was typed: what is stored stands.
          const now = (key: string) => payload[key] ?? current?.[key];
          const project = known(
            "Project",
            now("projectId"),
            masters.projects,
            contract,
          );
          const beneficiary = known(
            "Beneficiary",
            now("beneficiaryId"),
            masters.beneficiaries,
            contract,
          );
          const names = {
            projectName: project?.projectName || "",
            beneficiaryName: beneficiaryName(beneficiary),
          };
          if (contract) return { ...stamp, ...names };
          const bank =
            masters.banks.find((row) => row.id === payload.bankId) ??
            // An account closed since the limit was added keeps its name.
            (current?.bankId === payload.bankId
              ? { bankName: current?.bankName, branch: current?.branchName }
              : known("Bank account", payload.bankId, masters.banks, true));
          const used =
            Number(now("bgUtilizedAmount") || 0) +
            Number(now("lcUtilizedAmount") || 0);
          // Reserved belongs to the requests that hold it: never typed.
          const reserved = Number(current?.reservedAmount || 0);
          return {
            ...stamp,
            ...names,
            bankName: bank?.bankName || "",
            branchName: bank?.branch || "",
            limitScope: payload.limitScope || "GENERAL",
            reservedAmount: reserved,
            utilizedAmount: used,
            availableAmount: calculateBgAvailableLimit(
              Number(now("sanctionedAmount") || 0),
              Number(now("temporaryLimit") || 0),
              used,
              reserved,
            ),
          };
        }}
        onAfterSave={() => {
          masters.reload();
          setSaved((now) => now + 1);
        }}
      />
    </div>
  );
}
