"use client";

/** The shared masters the Bank Guarantee forms choose from, as options. */

import { useMemo } from "react";
import { accountLabel } from "@/components/bank-balance/page-kit";
import {
  useBG,
  useBGRecords,
  type ChoiceList,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { bgProjectOptions } from "@/components/bank-guarantee/project-options";
import {
  BG_COLLECTIONS,
  bgLabel,
  formatBgCurrency,
} from "@/lib/bank-guarantee";
import { limitForBG, limitsOfBank } from "@/lib/bank-guarantee-limits";
import type { BankAccount, Department, Project } from "@/lib/types";

const NAMES = [
  "=projects",
  "=bankAccounts",
  "=departments",
  `=${BG_COLLECTIONS.beneficiaries}`,
  `=${BG_COLLECTIONS.contracts}`,
  BG_COLLECTIONS.bankLimits,
];
export const beneficiaryName = (row?: Row) =>
  String(row?.legalName || row?.name || "");

export function useBGMasters(enabled = true) {
  const { organizationId } = useBG();
  const { rows, loading, failed, reload } = useBGRecords(NAMES, enabled);
  return useMemo(() => {
    const usable = (row: Row) =>
      (!row.organizationId || row.organizationId === organizationId) &&
      (!row.status || row.status === "ACTIVE");
    const projects = rows<Project>("projects");
    const banks = rows<BankAccount>("bankAccounts").filter(
      (row) => row.status === "Active",
    );
    const departments = rows<Department>("departments").filter(
      (row) => row.status === "Active",
    );
    const beneficiaries = rows(BG_COLLECTIONS.beneficiaries).filter(usable);
    const contracts = rows(BG_COLLECTIONS.contracts).filter(usable);
    const limits = rows(BG_COLLECTIONS.bankLimits).filter(
      (row) =>
        ["BG", "COMBINED_BG_LC"].includes(String(row.limitType)) &&
        row.status === "ACTIVE",
    );
    const bankOf = (bankId: string) => ({
      bankId,
      bankName: banks.find((row) => row.id === bankId)?.bankName,
    });
    const byLabel = <T extends { label: string }>(list: T[]) =>
      list.sort((a, b) => a.label.localeCompare(b.label));
    return {
      loading,
      failed,
      reload,
      projects,
      banks,
      departments,
      beneficiaries,
      contracts,
      limits,
      projectOptions: bgProjectOptions(projects),
      departmentOptions: byLabel(
        departments.map((row) => ({ value: row.id, label: row.name })),
      ) as ChoiceList,
      beneficiaryOptions: byLabel(
        beneficiaries.map((row) => ({
          value: row.id,
          label: beneficiaryName(row),
          detail: String(row.clientCode || ""),
        })),
      ),
      contractOptions: byLabel(
        contracts.map((row) => ({
          value: row.id,
          label: String(row.contractNumber || row.tenderNumber || row.id),
          detail: String(row.projectName || ""),
          keywords: [
            String(row.tenderNumber || ""),
            String(row.beneficiaryName || ""),
          ],
        })),
      ),
      bankOptions: byLabel(
        banks.map((row) => ({
          value: row.id,
          label: [accountLabel(row), row.accountType]
            .filter(Boolean)
            .join(" · "),
        })),
      ) as ChoiceList,
      /** The limits of an account's bank, whichever of its accounts they were entered under. */
      limitOptions: (bankId?: string): ChoiceList =>
        (bankId ? limitsOfBank(limits, bankOf(bankId)) : limits).map((row) => ({
          value: row.id,
          label: `${row.bankName} · ${bgLabel(row.limitType)} · ${formatBgCurrency(Number(row.availableAmount || 0))} left`,
        })),
      /** The limit a BG of this account starts on, or "". */
      limitFor: (
        bankId: string,
        about: { projectId?: string; beneficiaryId?: string },
      ) => limitForBG(limits, { ...about, ...bankOf(bankId) }),
    };
  }, [failed, loading, organizationId, reload, rows]);
}
export type BGMasters = ReturnType<typeof useBGMasters>;
