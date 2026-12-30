"use client";

/** Bringing guarantees in from Excel: matched to the real banks, projects and beneficiaries before anything is saved. */

import { useMemo, useState } from "react";
import { FileDown, Loader2, Upload } from "lucide-react";
import {
  BG_LIST,
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  downloadSheets,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import {
  beneficiaryName,
  useBGMasters,
} from "@/components/bank-guarantee/bg-masters";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { DataList } from "@/components/shared/data-list";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  bgLabel,
  bgToday,
  formatBgCurrency,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { dateWindowProblem } from "@/lib/bank-guarantee-config";
import {
  addBankGuaranteeDirectly,
  type BGDirectEntryInput,
} from "@/lib/bank-guarantee-service";

/** Each column of the workbook, and the other headings it is known by. */
const COLUMNS = {
  number: ["BG Number", "Bank BG Number", "BG No"],
  bank: ["Bank", "Bank Short Name"],
  beneficiary: ["Beneficiary", "Client"],
  project: ["Project", "Site Code"],
  purpose: ["Purpose"],
  amount: ["Amount", "Current Amount", "BG Amount", "Issued Amount"],
  currency: ["Currency"],
  rate: ["Exchange Rate"],
  issue: ["Issue Date"],
  expiry: ["Expiry Date", "Current Expiry Date"],
  claim: ["Claim Expiry Date", "Claim Expiry"],
  marginPercentage: ["Margin %"],
  fd: ["FD Margin"],
  cash: ["Cash Margin"],
  commission: ["Commission", "Bank Commission"],
  contract: ["Contract Number"],
  status: ["Status"],
  remarks: ["Remarks"],
} as const;
type Column = keyof typeof COLUMNS;
interface ImportRow {
  id: string;
  line: number;
  entry: BGDirectEntryInput;
  errors: string[];
  saved?: boolean;
}
const NAMES = [BG_COLLECTIONS.guarantees];
const plain = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** A cell as text, whether typed, worked out by a formula, linked or styled. */
function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const cell = value as {
      text?: unknown;
      result?: unknown;
      richText?: Array<{ text: string }>;
    };
    if (cell.richText) return cell.richText.map((part) => part.text).join("");
    return textOf(cell.result ?? cell.text ?? "");
  }
  return String(value).trim();
}
/** "2027-03-05" from a date cell, 05-03-2027, 05/03/2027 or 2027-03-05. Day first, as written here. */
function dateOf(value: unknown): string {
  const text = textOf(value);
  const dayFirst = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const date = dayFirst
    ? `${dayFirst[3]}-${dayFirst[2].padStart(2, "0")}-${dayFirst[1].padStart(2, "0")}`
    : text.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    toBgDateInput(`${date}T12:00:00`) === date
    ? date
    : "";
}
const numberOf = (value: unknown) =>
  Number(textOf(value).replace(/[,₹\s]/g, "")) || 0;

export default function BGImportWorkspace() {
  const { toast } = useToast();
  const { actor, may, settings, waiting } = useBG();
  const mayView = may("View", "Import & Reconciliation");
  const mayImport = may("Import", "Import & Reconciliation");
  const masters = useBGMasters(!waiting && mayView);
  const records = useBGRecords(NAMES, !waiting && mayView);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [chosenCounted, setCounted] = useState<boolean | null>(null);
  const counted = chosenCounted ?? settings.data.importLimitsCounted;
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const existing = useMemo(
    () =>
      new Set(
        records
          .rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
          .map((bg) => `${bg.bankId}|${bg.bankBgNumber.trim().toLowerCase()}`),
      ),
    [records],
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="import bank guarantees" />;

  const ready = rows.filter((row) => !row.errors.length && !row.saved);
  const wrong = rows.filter((row) => row.errors.length);

  const read = async (file: File) => {
    setReading(true);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await file.arrayBuffer()) as never);
      const sheet = workbook.worksheets[0];
      const heads = new Map<string, number>();
      sheet?.getRow(1).eachCell((cell, column) => {
        heads.set(plain(textOf(cell.value)), column);
      });
      const at = Object.fromEntries(
        Object.entries(COLUMNS).map(([key, names]) => [
          key,
          names.map((name) => heads.get(plain(name))).find(Boolean) ?? 0,
        ]),
      ) as Record<Column, number>;
      if (!sheet || !at.number)
        throw new Error(
          "The first sheet has no “BG Number” heading in its first row. Start from the template.",
        );
      const seen = new Set<string>();
      const next: ImportRow[] = [];
      for (let line = 2; line <= sheet.rowCount; line += 1) {
        const cell = (key: Column) =>
          at[key] ? sheet.getRow(line).getCell(at[key]).value : "";
        const text = (key: Column) => textOf(cell(key));
        if (!text("number") && !text("bank") && !text("amount")) continue;
        const errors: string[] = [];
        /** Finds a master by any of its names. Two of the same name are not guessed between. */
        const match = <T extends { id: string }>(
          what: string,
          key: Column,
          list: T[],
          names: (row: T) => unknown[],
        ): T | undefined => {
          const wanted = plain(text(key));
          if (!wanted) {
            errors.push(`${what} is empty`);
            return undefined;
          }
          const found = list.filter((row) =>
            names(row).some((name) => plain(name) === wanted),
          );
          if (found.length !== 1)
            errors.push(
              found.length
                ? `${what} “${text(key)}” matches ${found.length}`
                : `${what} “${text(key)}” is not in the list`,
            );
          return found.length === 1 ? found[0] : undefined;
        };
        const bank = match("Bank", "bank", masters.banks, (row) => [
          row.shortName,
          `${row.shortName} ${row.accountType}`,
          row.accountNumber,
          // The bank's own name, when only one account carries it.
          row.bankName,
        ]);
        const project = match("Project", "project", masters.projects, (row) => [
          row.projectName,
          row.siteCode,
        ]);
        const beneficiary = match(
          "Beneficiary",
          "beneficiary",
          masters.beneficiaries,
          (row) => [beneficiaryName(row), row.tradeName, row.clientCode],
        );
        const wantedPurpose = plain(text("purpose"));
        const purpose = settings.purposes.find(
          (value) => plain(bgLabel(value)) === wantedPurpose,
        );
        if (wantedPurpose && !purpose)
          errors.push(`Purpose “${text("purpose")}” is not in the list`);
        const currency =
          text("currency").toUpperCase() || settings.baseCurrency;
        const issueDate = dateOf(cell("issue"));
        const expiryDate = dateOf(cell("expiry"));
        const claimExpiryDate = dateOf(cell("claim"));
        const amount = numberOf(cell("amount"));
        const bankBgNumber = text("number");
        const exchangeRate =
          currency === settings.baseCurrency ? 1 : numberOf(cell("rate"));
        if (!bankBgNumber) errors.push("BG number is empty");
        if (amount <= 0) errors.push("Amount must be more than zero");
        if (!issueDate) errors.push("Issue date is missing or not a date");
        if (!expiryDate) errors.push("Expiry date is missing or not a date");
        if (!claimExpiryDate)
          errors.push("Claim expiry date is missing or not a date");
        if (issueDate && expiryDate && expiryDate <= issueDate)
          errors.push("Expiry must be after issue");
        if (expiryDate && claimExpiryDate && claimExpiryDate < expiryDate)
          errors.push("Claim expiry is before expiry");
        if (!exchangeRate)
          errors.push(`Exchange rate for ${currency} is empty`);
        const outside =
          settings.data.dateWindow.applyToImport &&
          dateWindowProblem(settings.data, "Issue date", issueDate, bgToday());
        if (outside) errors.push(outside);
        const key = `${bank?.id}|${bankBgNumber.toLowerCase()}`;
        if (bank && seen.has(key)) errors.push("Twice in this file");
        if (bank && existing.has(key)) errors.push("Already in the register");
        seen.add(key);
        next.push({
          id: String(line),
          line,
          errors,
          entry: {
            projectId: project?.id || "",
            projectName: project?.projectName || text("project"),
            beneficiaryId: beneficiary?.id || "",
            beneficiaryName:
              beneficiaryName(beneficiary) || text("beneficiary"),
            contractNumber: text("contract"),
            contractValue: 0,
            bgPercentage: 0,
            purpose: purpose || "OTHER",
            currency,
            exchangeRate,
            amount,
            bankBgNumber,
            bankId: bank?.id || "",
            bankName: bank?.bankName || text("bank"),
            branchName: bank?.branch || "",
            bankLimitId: "",
            limitAlreadyCounted: true,
            closed: ["closed", "cancelled", "released"].includes(
              plain(text("status")),
            ),
            importedFrom: file.name,
            issueDate,
            startDate: "",
            expiryDate,
            claimExpiryDate,
            autoExtensionClause: false,
            marginPercentage: numberOf(cell("marginPercentage")),
            fdMarginAmount: numberOf(cell("fd")),
            cashMarginAmount: numberOf(cell("cash")),
            otherCollateralAmount: 0,
            bankCommission: numberOf(cell("commission")),
            gstAmount: 0,
            otherCharges: 0,
            originalWith: settings.holders[0],
            remarks: text("remarks"),
          },
        });
      }
      setRows(next);
      setFileName(file.name);
      setDone(null);
    } catch (error) {
      toast({
        title: "The file could not be read",
        description: error instanceof Error ? error.message : "",
        variant: "destructive",
      });
    } finally {
      setReading(false);
    }
  };
  const save = async () => {
    setDone(0);
    let saved = 0;
    // One at a time: each takes the next reference and moves its bank's limit.
    for (const row of ready) {
      const limit = masters.limits.find(
        (entry) => entry.bankId === row.entry.bankId,
      );
      let problem = "";
      try {
        await addBankGuaranteeDirectly(
          {
            ...row.entry,
            bankLimitId: limit?.id || "",
            limitAlreadyCounted: counted,
          },
          actor,
        );
        saved += 1;
      } catch (error) {
        problem = error instanceof Error ? error.message : "It was not saved";
      }
      setRows((now) =>
        now.map((entry) =>
          entry.id === row.id
            ? {
                ...entry,
                saved: !problem,
                errors: problem ? [problem] : entry.errors,
              }
            : entry,
        ),
      );
      setDone((now) => (now ?? 0) + 1);
    }
    toast({
      title: `${saved} of ${ready.length} BGs imported`,
      variant: saved === ready.length ? "default" : "destructive",
    });
    setDone(null);
    records.reload();
  };
  const template = () =>
    downloadSheets("bg-import-template", [
      {
        name: "BGs",
        columns: Object.entries(COLUMNS).map(
          ([key, names]) => [key, names[0]] as const,
        ),
        rows: [],
      },
      {
        name: "Banks",
        columns: [
          ["bank", "Bank Short Name"],
          ["type", "Account Type"],
        ],
        rows: masters.banks.map((row) => ({
          bank: row.shortName || row.bankName,
          type: row.accountType,
        })),
      },
      {
        name: "Projects",
        columns: [
          ["project", "Project"],
          ["code", "Site Code"],
        ],
        rows: masters.projects.map((row) => ({
          project: row.projectName,
          code: row.siteCode,
        })),
      },
      {
        name: "Beneficiaries",
        columns: [["name", "Beneficiary"]],
        rows: masters.beneficiaries.map((row) => ({
          name: beneficiaryName(row),
        })),
      },
      {
        name: "Purposes",
        columns: [["purpose", "Purpose"]],
        rows: settings.purposes.map((value) => ({ purpose: bgLabel(value) })),
      },
    ]);
  const saving = done !== null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Import"
        actions={
          <Button
            variant="outline"
            disabled={masters.loading}
            onClick={() => void template()}
          >
            <FileDown className="mr-2 h-4 w-4" />
            Template
          </Button>
        }
      />
      {masters.failed || records.failed ? (
        <BGFailed
          onRetry={() => {
            masters.reload();
            records.reload();
          }}
        />
      ) : masters.loading || records.loading ? (
        <BGLoading />
      ) : (
        <>
          {!mayImport && <BGNotice>You can look, but not import.</BGNotice>}
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:p-5">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Label
                    htmlFor="bg-import-file"
                    className="text-xs font-medium"
                  >
                    Excel file (.xlsx)
                  </Label>
                  <InfoTip label="About the file">
                    Use the template: its other sheets list the banks, projects,
                    beneficiaries and purposes exactly as they must be written.
                    Dates are day first. A row marked Closed is kept for the
                    record and holds nothing on a limit.
                  </InfoTip>
                </div>
                <Input
                  id="bg-import-file"
                  type="file"
                  accept=".xlsx"
                  disabled={!mayImport || reading || saving}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void read(file);
                    event.target.value = "";
                  }}
                />
              </div>
              <div className="flex min-h-[2.5rem] items-center justify-between gap-3 rounded-md border px-3 py-2">
                <Label
                  htmlFor="bg-import-counted"
                  className="text-sm font-normal"
                >
                  The bank limits already count these BGs
                </Label>
                <Switch
                  id="bg-import-counted"
                  checked={counted}
                  disabled={saving}
                  onCheckedChange={setCounted}
                />
              </div>
              <Button
                disabled={!mayImport || !ready.length || saving || reading}
                onClick={() => void save()}
              >
                {saving || reading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="mr-2 h-4 w-4" />
                )}
                {saving
                  ? `Saving ${done} of ${done + ready.length}`
                  : `Import ${ready.length}`}
              </Button>
            </CardContent>
          </Card>
          {rows.length > 0 && (
            <>
              <DailyStatStrip
                items={[
                  { label: "Rows", value: rows.length },
                  { label: "Ready", value: ready.length },
                  {
                    label: "To correct",
                    value: wrong.length,
                    tone: wrong.length ? "text-rose-700" : undefined,
                  },
                  {
                    label: "Imported",
                    value: rows.filter((row) => row.saved).length,
                  },
                ]}
              />
              <TableCard
                className={BG_LIST}
                title={fileName}
                count={rows.length}
                noun="row"
              >
                <DataList
                  frameless
                  dense
                  rows={rows}
                  columns={[
                    { header: "Row", mobile: "omit", cell: (row) => row.line },
                    {
                      header: "BG number",
                      mobile: "title",
                      cell: (row) => row.entry.bankBgNumber || "-",
                    },
                    {
                      header: "Bank",
                      cell: (row) => row.entry.bankName || "-",
                    },
                    {
                      header: "Beneficiary",
                      cell: (row) => row.entry.beneficiaryName || "-",
                    },
                    {
                      header: "Project",
                      cell: (row) => row.entry.projectName || "-",
                    },
                    {
                      header: "Amount",
                      align: "right",
                      cell: (row) => (
                        <span className="whitespace-nowrap tabular-nums">
                          {formatBgCurrency(
                            row.entry.amount,
                            row.entry.currency,
                          )}
                        </span>
                      ),
                    },
                    {
                      header: "Issue",
                      cell: (row) => row.entry.issueDate || "-",
                    },
                    {
                      header: "Expiry",
                      cell: (row) => row.entry.expiryDate || "-",
                    },
                    {
                      header: "Claim",
                      cell: (row) => row.entry.claimExpiryDate || "-",
                    },
                    {
                      header: "Check",
                      mobile: "footer",
                      cell: (row) =>
                        row.errors.length ? (
                          <span className="text-sm text-rose-700">
                            {row.errors.join("; ")}
                          </span>
                        ) : (
                          <StatusBadge tone={row.saved ? "success" : "info"}>
                            {row.saved ? "Imported" : "Ready"}
                          </StatusBadge>
                        ),
                    },
                  ]}
                />
              </TableCard>
            </>
          )}
        </>
      )}
    </div>
  );
}
