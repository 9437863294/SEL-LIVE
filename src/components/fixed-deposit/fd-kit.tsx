"use client";

/**
 * What every Fixed Deposit screen is built from: the module's settings, live; its records; and forms
 * and registers that follow Field Control. The pieces themselves are Bank Guarantee's.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  BGFailed,
  columnsByRule,
  controlledFields,
  useBGRecords,
  type KeyedColumn,
} from "@/components/bank-guarantee/bg-kit";
import type { PickOption } from "@/components/bill-tracking/bt-pickers";
import { StatusBadge } from "@/components/shared/status-badge";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { db } from "@/lib/firebase";
import {
  FD_COLLECTIONS,
  FD_PERMISSION_MODULE,
  FD_SETTINGS_PATH,
  fdFigures,
  fdStatusLabel,
  formatFdCurrency,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  FD_STEP_RESOURCE,
  normaliseFDSettings,
  type FDSettings,
  type FDStep,
} from "@/lib/fixed-deposit-config";
import {
  fdColumnRules,
  fdFieldRule,
  type FDColumnSettings,
  type FDFormKey,
  type FDListKey,
} from "@/lib/fixed-deposit-fields";
import type { FDActor } from "@/lib/fixed-deposit-service";
import type { BankAccount, Project } from "@/lib/types";
import { cn } from "@/lib/utils";

/* ── settings and the person ────────────────────────────────────────────────────────────────── */

const SettingsContext = createContext<{ settings: FDSettings; ready: boolean }>(
  { settings: normaliseFDSettings(undefined), ready: false },
);
/** Round the module's pages: a change saved in Settings reaches an open page at once. */
export function FDSettingsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const organizationId = user?.organizationId || "default";
  const [stored, setStored] = useState(() => ({
    settings: normaliseFDSettings(undefined),
    ready: false,
  }));
  useEffect(() => {
    if (!user?.id) return;
    const show = (data: unknown) =>
      setStored({
        settings: normaliseFDSettings(data, organizationId),
        ready: true,
      });
    return onSnapshot(
      doc(db, ...FD_SETTINGS_PATH),
      (snapshot) => show(snapshot.data()),
      () => show(undefined),
    );
  }, [organizationId, user?.id]);
  return (
    <SettingsContext.Provider value={stored}>
      {children}
    </SettingsContext.Provider>
  );
}

/** The signed-in person as the module's actions need them, and what they may do. */
export function useFD() {
  const { user } = useAuth();
  const { can, isLoading } = useAuthorization();
  const { settings, ready } = useContext(SettingsContext);
  const organizationId = user?.organizationId || "default";
  const may = useCallback(
    (action: string, resource: string) =>
      can(action, `${FD_PERMISSION_MODULE}.${resource}`),
    [can],
  );
  /** Deciding a request: the right on Pending Approvals, or on the page the request is made on. */
  const mayDecide = useCallback(
    (action: "Approve" | "Reject" | "Return", step: FDStep) =>
      may(action, "Approvals") || may(action, FD_STEP_RESOURCE[step]),
    [may],
  );
  /** Correcting an FD: the Edit right, or having added it, until it is approved. */
  const mayCorrect = useCallback(
    (fd: Pick<FixedDeposit, "createdBy" | "approvalStatus">) =>
      may("Edit", "FD Register") ||
      (may("Add", "FD Register") &&
        fd.createdBy === user?.id &&
        fd.approvalStatus !== "APPROVED"),
    [may, user?.id],
  );
  const actor: FDActor = useMemo(
    () => ({
      userId: user?.id || "",
      userName: user?.name || "",
      role: user?.role || "",
      organizationId,
      organizationName: user?.organizationName || "",
    }),
    [organizationId, user?.id, user?.name, user?.organizationName, user?.role],
  );
  return {
    may,
    mayDecide,
    mayCorrect,
    actor,
    settings,
    organizationId,
    waiting: isLoading || !ready,
  };
}

/** Runs a change: says how it went, and gives whether it was done. */
export function useFDAction(onDone?: () => void) {
  const { toast } = useToast();
  const [working, setWorking] = useState(false);
  const run = async <T,>(
    work: () => Promise<T>,
    done: string | ((result: T) => string),
  ): Promise<boolean> => {
    setWorking(true);
    try {
      const result = await work();
      toast({ title: typeof done === "string" ? done : done(result) });
      onDone?.();
      return true;
    } catch (error) {
      toast({
        title: "That was not done",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      return false;
    } finally {
      setWorking(false);
    }
  };
  /** Says which fields are empty. True when none is. */
  const filled = (missing: string[]) => {
    if (missing.length)
      toast({
        title: "Some fields are empty",
        description: `Fill in: ${missing.join(", ")}.`,
        variant: "destructive",
      });
    return !missing.length;
  };
  return { run, filled, working };
}

/* ── records ────────────────────────────────────────────────────────────────────────────────── */

export const useFDRecords = useBGRecords;
export const FDFailed = BGFailed;

/** An account as people know it: two at one bank read apart. */
export const accountLabel = (account: BankAccount) =>
  [
    account.shortName || account.bankName,
    account.accountType,
    account.branch,
  ]
    .filter(Boolean)
    .join(" · ");
export const accountOptions = (
  accounts: readonly BankAccount[],
  /** Chosen earlier: it stays in the list though the account was closed since. */
  keep?: string,
): PickOption[] =>
  accounts
    .filter((account) => account.status === "Active" || account.id === keep)
    .map((account) => ({
      value: account.id,
      label: accountLabel(account),
      detail: account.bankName,
      keywords: [account.accountNumber],
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
export const projectOptions = (
  projects: readonly Project[],
): PickOption[] =>
  projects
    .map((project) => ({
      value: project.id,
      label: project.projectName,
      ...(project.status === "Inactive" ? { detail: "Inactive" } : {}),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
export const fdOptions = (deposits: readonly FixedDeposit[]): PickOption[] =>
  deposits.map((fd) => ({
    value: fd.id,
    label: `${fd.fdNumber} · ${fd.bankName}`,
    detail: `${formatFdCurrency(fd.principalAmount, fd.currency)} · ${fd.holderName}`,
    keywords: [fd.referenceNumber],
  }));

/* ── forms and registers ────────────────────────────────────────────────────────────────────── */

/** The fields of one form as Field Control has them. */
export const fdFields = <T extends object>(
  form: FDFormKey,
  settings: FDSettings,
  values: T,
  change: (changes: Partial<T>) => void,
  free?: readonly string[],
) =>
  controlledFields(
    `fd-${form}`,
    (key) => fdFieldRule(settings.fields, form, key),
    values,
    change,
    free,
  );
/** A register's columns as Field Control has them. */
export const fdColumns = <T,>(
  settings: FDColumnSettings,
  list: FDListKey,
  columns: KeyedColumn<T>[],
) => columnsByRule(fdColumnRules(settings, list), Boolean(settings[list]), columns);

export const codeChoices = (values: readonly string[], current?: string) =>
  (current && !values.includes(current) ? [current, ...values] : values).map(
    (value) => ({ value, label: fdStatusLabel(value) }),
  );
/** A list written as people read it: nothing to turn into words. */
export const plainChoices = (values: readonly string[], current?: string) =>
  (current && !values.includes(current) ? [current, ...values] : values).map(
    (value) => ({ value, label: value }),
  );

export const LINK = "font-medium text-indigo-700 hover:underline";
export const Money = ({
  value,
  currency = "INR",
  className,
}: {
  value: unknown;
  currency?: string;
  className?: string;
}) => (
  <span className={cn("whitespace-nowrap tabular-nums", className)}>
    {formatFdCurrency(Number(value || 0), currency || "INR")}
  </span>
);

const TONES: Record<string, "info" | "warning" | "danger" | "neutral"> = {
  PARTIALLY_UTILIZED: "info",
  FULLY_UTILIZED: "info",
  MATURITY_APPROACHING: "warning",
  MATURED: "danger",
  SUBMITTED_TO_BANK: "info",
  EXPIRED: "neutral",
};
/** A status of the module in its colour and its words. */
export const FDStatus = ({ status }: { status: unknown }) => {
  const value = String(status || "");
  return value ? (
    <StatusBadge status={value} tone={TONES[value]}>
      {value === "SUBMITTED_TO_BANK" ? "At the bank" : fdStatusLabel(value)}
    </StatusBadge>
  ) : (
    <>-</>
  );
};
export const fdStatusOf = (fd: FixedDeposit) =>
  fd.approvalStatus === "RETURNED" && fd.status === "DRAFT"
    ? "RETURNED"
    : fd.approvalStatus === "REJECTED" && fd.status === "DRAFT"
      ? "REJECTED"
      : fdFigures(fd).status;

export const { deposits: DEPOSITS, assignments: ASSIGNMENTS } = FD_COLLECTIONS;
