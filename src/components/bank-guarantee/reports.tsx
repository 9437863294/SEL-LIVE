"use client";

/** The module's reports: one list at a time, filtered, totalled and exported. */

import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import {
  BG_LIST,
  BGDenied,
  BGFailed,
  BGLoading,
  BGStatus,
  downloadSheets,
  RefreshButton,
  useBG,
  useBGRecords,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DataList, type ListColumn } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import {
  BG_COLLECTIONS,
  bgBaseAmount,
  bgLabel,
  daysToBgDate,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  liveBgStatus,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import type { BGSettings } from "@/lib/bank-guarantee-config";
import {
  FD_COLLECTIONS,
  assignmentOutstanding,
  type FDAssignment,
} from "@/lib/fixed-deposit";

const NAMES = [
  BG_COLLECTIONS.guarantees,
  BG_COLLECTIONS.bankLimits,
  BG_COLLECTIONS.extensions,
  BG_COLLECTIONS.cancellations,
  BG_COLLECTIONS.cashMargins,
  BG_COLLECTIONS.commissions,
  BG_COLLECTIONS.invocations,
  BG_COLLECTIONS.movements,
  FD_COLLECTIONS.assignments,
];
/** money: in the base currency, so it is added up at the foot. */
type Kind = "text" | "money" | "date" | "status" | "words" | "count";
type Column = readonly [key: string, label: string, kind?: Kind];
interface Report {
  label: string;
  columns: Column[];
  rows: Row[];
}

function build(
  rows: <T = Row>(name: string) => T[],
  settings: BGSettings,
): Record<string, Report> {
  const bgs = rows<BankGuarantee>(BG_COLLECTIONS.guarantees).map((bg) => ({
    ...bg,
    status: liveBgStatus(bg, settings.extensionDueDays),
    base: bgBaseAmount(bg),
    rate: Number(bg.exchangeRate || 1),
    days: isClosedBg(bg) ? null : daysToBgDate(bg.currentExpiryDate),
  }));
  const byId = new Map(bgs.map((bg) => [bg.id, bg]));
  /** A record of a guarantee, with whose it is and its amounts in the base currency. */
  const withBg = (list: Row[], amounts: string[]) =>
    list.map((row) => {
      const bg = byId.get(String(row.bgId));
      return {
        ...row,
        bankName: bg?.bankName ?? row.bankName,
        beneficiaryName: bg?.beneficiaryName ?? row.beneficiaryName,
        projectName: bg?.projectName ?? row.projectName,
        ...Object.fromEntries(
          amounts.map((key) => [key, Number(row[key] || 0) * (bg?.rate ?? 1)]),
        ),
      } as Row;
    });
  const group = (key: "projectName" | "beneficiaryName" | "purpose") => {
    const groups = new Map<string, Row>();
    for (const bg of bgs) {
      const name = String(bg[key] || "Not named");
      const row = groups.get(name) ?? {
        id: name,
        name: key === "purpose" ? bgLabel(name) : name,
        count: 0,
        live: 0,
        past: 0,
        margin: 0,
      };
      if (!isClosedBg(bg)) {
        row.count += 1;
        row.live += bg.base;
        if ((bg.days ?? 0) < 0) row.past += bg.base;
        row.margin += bg.requiredMarginAmount * bg.rate;
      }
      groups.set(name, row);
    }
    return [...groups.values()]
      .filter((row) => row.count)
      .sort((a, b) => b.live - a.live);
  };
  const groupColumns = (first: string): Column[] => [
    ["name", first],
    ["count", "Live BGs", "count"],
    ["live", "Live amount", "money"],
    ["past", "Of it past expiry", "money"],
    ["margin", "Margin needed", "money"],
  ];
  const BG: Column = ["bgNumber", "BG number"];
  const PARTY: Column[] = [
    ["beneficiaryName", "Beneficiary"],
    ["projectName", "Project"],
  ];
  const exceptions = bgs.flatMap((bg) => {
    if (isClosedBg(bg)) return [];
    const held =
      bg.fdMarginAmount + bg.cashMarginAmount + bg.otherCollateralAmount;
    const found: Array<[string, number, string]> = [];
    if ((bg.days ?? 0) < 0)
      found.push(["Past expiry and not closed", bg.base, "High"]);
    if (bg.requiredMarginAmount - held > 0.01)
      found.push([
        "Margin is short",
        (bg.requiredMarginAmount - held) * bg.rate,
        "Critical",
      ]);
    if (bg.originalDispatched && !bg.beneficiaryAcknowledged)
      found.push([
        "Beneficiary has not acknowledged the original",
        bg.base,
        "Medium",
      ]);
    return found.map(([exception, amount, severity]) => ({
      ...bg,
      id: `${bg.id}-${exception}`,
      bgNumber: bg.bankBgNumber,
      exception,
      amount,
      severity,
    }));
  });
  return {
    register: {
      label: "BG Register",
      columns: [
        ["bankBgNumber", "BG number"],
        ["bankName", "Bank"],
        ...PARTY,
        ["purpose", "Purpose", "words"],
        ["base", "Amount", "money"],
        ["issueDate", "Issue", "date"],
        ["currentExpiryDate", "Expiry", "date"],
        ["currentClaimExpiryDate", "Claim expiry", "date"],
        ["status", "Status", "status"],
      ],
      rows: bgs,
    },
    bank: {
      label: "Bank limits",
      columns: [
        ["bankName", "Bank"],
        ["limitType", "Limit", "words"],
        ["sanctionedAmount", "Sanctioned", "money"],
        ["temporaryLimit", "Temporary", "money"],
        ["bgUtilizedAmount", "BG used", "money"],
        ["lcUtilizedAmount", "LC used", "money"],
        ["reservedAmount", "Reserved", "money"],
        ["availableAmount", "Available", "money"],
      ],
      rows: rows(BG_COLLECTIONS.bankLimits),
    },
    project: {
      label: "By project",
      columns: groupColumns("Project"),
      rows: group("projectName"),
    },
    beneficiary: {
      label: "By beneficiary",
      columns: groupColumns("Beneficiary"),
      rows: group("beneficiaryName"),
    },
    purpose: {
      label: "By purpose",
      columns: groupColumns("Purpose"),
      rows: group("purpose"),
    },
    expiry: {
      label: "Expiry",
      columns: [
        ["bankBgNumber", "BG number"],
        ["bankName", "Bank"],
        ...PARTY,
        ["base", "Amount", "money"],
        ["currentExpiryDate", "Expiry", "date"],
        ["days", "Days left", "count"],
        ["currentClaimExpiryDate", "Claim expiry", "date"],
        ["extensionDecision", "Decision", "words"],
        ["status", "Status", "status"],
      ],
      rows: bgs
        .filter((bg) => !isClosedBg(bg))
        .sort((a, b) => (a.days ?? 0) - (b.days ?? 0)),
    },
    extension: {
      label: "Extensions",
      columns: [
        BG,
        ...PARTY,
        ["previousExpiryDate", "From", "date"],
        ["proposedExpiryDate", "To", "date"],
        ["additionalCommission", "Commission", "money"],
        ["additionalMarginAmount", "Extra margin", "money"],
        ["status", "Status", "status"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.extensions), [
        "additionalCommission",
        "additionalMarginAmount",
      ]),
    },
    cancellation: {
      label: "Cancellations",
      columns: [
        BG,
        ...PARTY,
        ["requestDate", "Requested", "date"],
        ["bankConfirmationDate", "Confirmed", "date"],
        ["bankReference", "Bank reference"],
        ["fdReleaseAmount", "FD released", "money"],
        ["cashMarginReleaseAmount", "Cash released", "money"],
        ["status", "Status", "status"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.cancellations), [
        "fdReleaseAmount",
        "cashMarginReleaseAmount",
      ]),
    },
    fd: {
      label: "FD margin",
      columns: [
        ["instrumentNumber", "BG or request"],
        ["fdNumber", "FD"],
        ["bankName", "Bank"],
        ["projectName", "Project"],
        ["assignmentAmount", "Assigned", "money"],
        ["held", "Held now", "money"],
        ["obligationEndDate", "Until", "date"],
        ["status", "Status", "status"],
      ],
      rows: rows<FDAssignment>(FD_COLLECTIONS.assignments)
        .filter((row) => row.instrumentType === "BG")
        .map((row) => ({
          ...row,
          held: ["RELEASED", "REJECTED", "CANCELLED"].includes(row.status)
            ? 0
            : assignmentOutstanding(row),
        })) as unknown as Row[],
    },
    cash: {
      label: "Cash margin",
      columns: [
        BG,
        ["bankName", "Bank"],
        ...PARTY,
        ["amount", "Margin", "money"],
        ["blockDate", "Blocked", "date"],
        ["releaseDate", "Released", "date"],
        ["status", "Status", "status"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.cashMargins), ["amount"]),
    },
    commission: {
      label: "Commission",
      columns: [
        BG,
        ["bankName", "Bank"],
        ["projectName", "Project"],
        ["commissionType", "Type", "words"],
        ["calculatedCommission", "Our figure", "money"],
        ["bankChargedCommission", "Charged", "money"],
        ["gstAmount", "GST", "money"],
        ["differenceAmount", "Difference", "money"],
        ["reconciliationStatus", "Status", "status"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.commissions), [
        "calculatedCommission",
        "bankChargedCommission",
        "gstAmount",
        "differenceAmount",
      ]),
    },
    invocation: {
      label: "Claims",
      columns: [
        BG,
        ...PARTY,
        ["noticeNumber", "Notice"],
        ["receivedDate", "Received", "date"],
        ["claimedAmount", "Claimed", "money"],
        ["settlementAmount", "Paid", "money"],
        ["status", "Status", "status"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.invocations), [
        "claimedAmount",
        "settlementAmount",
      ]),
    },
    movement: {
      label: "Original BG movement",
      columns: [
        BG,
        ...PARTY,
        ["movementType", "Movement", "words"],
        ["dispatchDate", "Date", "date"],
        ["trackingNumber", "Tracking"],
        ["currentCustodian", "Now with"],
      ],
      rows: withBg(rows(BG_COLLECTIONS.movements), []),
    },
    exception: {
      label: "Exceptions",
      columns: [
        BG,
        ["bankName", "Bank"],
        ...PARTY,
        ["exception", "What is wrong"],
        ["amount", "Amount", "money"],
        ["severity", "How serious", "status"],
      ],
      rows: exceptions as unknown as Row[],
    },
  };
}

const choicesOf = (list: Row[], key: string) =>
  [...new Set(list.map((row) => String(row[key] || "")).filter(Boolean))]
    .sort()
    .map((value) => ({ value, label: value }));

export default function BGReports() {
  const { may, settings, waiting } = useBG();
  const mayView = may("View", "Reports");
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  const [type, setType] = useState("register");
  const [bank, setBank] = useState("");
  const [project, setProject] = useState("");
  const [state, setState] = useState("");
  const reports = useMemo(() => build(rows, settings), [rows, settings]);
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="see BG reports" />;

  const report = reports[type];
  const has = (key: string) => report.columns.some(([name]) => name === key);
  const statusKey = report.columns.find(([, , kind]) => kind === "status")?.[0];
  const only = (list: Row[]) =>
    list.filter(
      (row) =>
        (!bank || !has("bankName") || row.bankName === bank) &&
        (!project || !has("projectName") || row.projectName === project) &&
        (!state || !statusKey || row[statusKey] === state),
    );
  const shown = only(report.rows);
  const base = settings.baseCurrency;
  const value = (row: Row, [key, , kind]: Column) =>
    kind === "date"
      ? toBgDateInput(row[key])
      : kind === "status" || kind === "words"
        ? row[key]
          ? bgLabel(row[key])
          : ""
        : kind === "money"
          ? Number(row[key] || 0)
          : (row[key] ?? "");
  const columns: ListColumn<Row>[] = report.columns.map((column, index) => {
    const [key, header, kind] = column;
    return {
      header,
      align: kind === "money" || kind === "count" ? "right" : "left",
      mobile: index === 0 ? "title" : kind === "status" ? "aside" : "detail",
      cell: (row) =>
        kind === "money" ? (
          <span className="whitespace-nowrap tabular-nums">
            {formatBgCurrency(Number(row[key] || 0), base)}
          </span>
        ) : kind === "date" ? (
          <span className="whitespace-nowrap">{formatBgDate(row[key])}</span>
        ) : kind === "status" ? (
          <BGStatus status={row[key]} />
        ) : (
          String(value(row, column) || (kind === "count" ? (row[key] ?? "-") : "-"))
        ),
    };
  });
  const totals = report.columns
    .filter(([, , kind]) => kind === "money")
    .map(([key, label]) => ({
      label,
      total: shown.reduce((sum, row) => sum + Number(row[key] || 0), 0),
    }));
  const sheet = (entry: Report, list: Row[]) => ({
    name: entry.label,
    columns: entry.columns.map(
      ([key, label, kind]) =>
        [key, kind === "money" ? `${label} (${base})` : label] as const,
    ),
    rows: list.map((row) =>
      Object.fromEntries(
        entry.columns.map((column) => [column[0], value(row, column)]),
      ),
    ),
  });
  const clear = () => {
    setBank("");
    setProject("");
    setState("");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Reports"
        actions={
          <>
            {may("Export", "Reports") && (
              <>
                <Button
                  variant="outline"
                  disabled={loading}
                  onClick={() =>
                    void downloadSheets(`bg-${type}-report`, [
                      sheet(report, shown),
                    ])
                  }
                >
                  <Download className="mr-2 h-4 w-4" />
                  This Report
                </Button>
                <Button
                  variant="outline"
                  disabled={loading}
                  onClick={() =>
                    void downloadSheets(
                      "bg-all-reports",
                      Object.values(reports).map((entry) =>
                        sheet(entry, entry.rows),
                      ),
                    )
                  }
                >
                  <Download className="mr-2 h-4 w-4" />
                  All Reports
                </Button>
              </>
            )}
            <RefreshButton busy={busy} onClick={reload} />
          </>
        }
      />
      {failed ? (
        <BGFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <TableCard className={BG_LIST}
          title={report.label}
          count={shown.length}
          total={report.rows.length}
          noun="row"
          toolbar={
            <FilterBar
              activeCount={[bank, project, state].filter(Boolean).length}
              onClear={clear}
            >
              <SearchSelect
                aria-label="Report"
                prefix="Report"
                value={type}
                onChange={(next) => {
                  setType(next);
                  setState("");
                }}
                options={Object.entries(reports).map(([key, entry]) => ({
                  value: key,
                  label: entry.label,
                }))}
              />
              {has("bankName") && (
                <SearchSelect
                  aria-label="Bank"
                  value={bank}
                  onChange={setBank}
                  emptyLabel="All banks"
                  options={choicesOf(report.rows, "bankName")}
                />
              )}
              {has("projectName") && (
                <SearchSelect
                  aria-label="Project"
                  value={project}
                  onChange={setProject}
                  emptyLabel="All projects"
                  options={choicesOf(report.rows, "projectName")}
                />
              )}
              {statusKey && (
                <SearchSelect
                  aria-label="Status"
                  value={state}
                  onChange={setState}
                  emptyLabel="All statuses"
                  options={choicesOf(report.rows, statusKey).map((entry) => ({
                    ...entry,
                    label: bgLabel(entry.value),
                  }))}
                />
              )}
            </FilterBar>
          }
          footer={
            shown.length > 0 && totals.length > 0 ? (
              <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                {totals.map((entry) => (
                  <div key={entry.label} className="flex gap-1.5">
                    <dt className="text-muted-foreground">
                      Total {entry.label.toLowerCase()}
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {formatBgCurrency(entry.total, base)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : undefined
          }
        >
          <DataList
            frameless
            dense
            rows={shown}
            columns={columns}
            empty={
              <p className="p-8 text-center text-sm text-muted-foreground">
                {report.rows.length
                  ? "Nothing matches these filters."
                  : "Nothing for this report yet."}
              </p>
            }
          />
        </TableCard>
      )}
    </div>
  );
}
