"use client";

/** Commission Reconciliation: what the bank charged on every BG, against what we worked out. */

import { useMemo } from "react";
import {
  crudFields,
  money,
  recordKinds,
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
import { CellLink } from "@/components/shared/data-list";
import GenericCrudPage from "@/components/vehicle-management/generic-crud-page";
import { BG_COLLECTIONS, type BankGuarantee } from "@/lib/bank-guarantee";
import {
  bgParticulars,
  commissionFigures,
} from "@/lib/bank-guarantee-records";

const NAMES = [BG_COLLECTIONS.guarantees];
const RESOURCE = "Commission Reconciliation";

export default function BGCommissions() {
  const { actor, may, organizationId, settings, waiting } = useBG();
  const mayView = may("View", RESOURCE);
  const { rows, loading, failed, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  const guarantees = rows<BankGuarantee>(BG_COLLECTIONS.guarantees);
  const fields = useMemo(
    () =>
      crudFields("commissions", settings.fields, {
        ...recordKinds("commissions", settings),
        bgId: {
          type: "select",
          searchable: true,
          options: bgOptions(guarantees).map(({ value, label }) => ({
            value,
            label,
          })),
        },
      }),
    [guarantees, settings],
  );

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what={`see ${RESOURCE}`} />;
  if (failed) return <BGFailed onRetry={reload} />;
  if (loading) return <BGLoading />;

  return (
    // On a phone three buttons share the row, so they need a smaller hand.
    <div className="max-sm:[&_.page-header-actions_button]:px-2 max-sm:[&_.page-header-actions_button]:text-xs max-sm:[&_.page-header-actions_button]:whitespace-normal max-sm:[&_.page-header-actions_button]:leading-tight">
      <GenericCrudPage
        title={RESOURCE}
        description=""
        itemName="Commission"
        collectionName={BG_COLLECTIONS.commissions}
        fields={fields}
        columns={[
          {
            key: "bgNumber",
            label: "BG number",
            formatter: (value, row) =>
              row.bgId ? (
                <CellLink
                  href={`/bank-guarantee/${row.bgId}?show=money`}
                  className="font-medium text-indigo-700 hover:underline"
                >
                  {value || "-"}
                </CellLink>
              ) : (
                value || "-"
              ),
          },
          { key: "bankName", label: "Bank" },
          words("commissionType", "Type"),
          money("calculatedCommission", "Our figure"),
          money("bankChargedCommission", "Charged"),
          money("differenceAmount", "Difference"),
          state("reconciliationStatus", "Status"),
        ]}
        canView
        canAdd={may("Add", RESOURCE)}
        canEdit={may("Edit", RESOURCE)}
        canDelete={false}
        canImport={false}
        canExport
        exportFileName="bg-commissions"
        uploadPathPrefix={`organizations/${organizationId}/bank-guarantees`}
        onAfterFetch={(list) =>
          list.filter(
            (row) =>
              actor.role === "Super Admin" ||
              row.organizationId === organizationId,
          )
        }
        onBeforeSave={(payload, current) => {
          const bg = guarantees.find((row) => row.id === payload.bgId);
          if (!bg) throw new Error("Choose the Bank Guarantee.");
          return {
            ...payload,
            ...bgParticulars(bg, actor),
            ...commissionFigures(payload, current),
          };
        }}
      />
    </div>
  );
}
