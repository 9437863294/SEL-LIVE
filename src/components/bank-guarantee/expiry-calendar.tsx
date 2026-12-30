"use client";

/** Live guarantees by when they run out, with what has been decided about each. */

import { useMemo, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { Download } from "lucide-react";
import {
  arrangeColumns,
  BG_LIST,
  BG_PINNED,
  BGDenied,
  BGFailed,
  BGLoading,
  BGStatus,
  DateText,
  DaysLeft,
  downloadSheets,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { CellLink, DataList } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  bgLabel,
  daysToBgDate,
  formatBgCurrency,
  isClosedBg,
  liveBgStatus,
  toBgDateInput,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { db } from "@/lib/firebase";

const NAMES = [BG_COLLECTIONS.guarantees];
const DECISIONS = [
  "NO_ACTION_YET",
  "EXTENSION_REQUIRED",
  "CANCELLATION_REQUIRED",
  "REPLACEMENT_REQUIRED",
  "UNDER_CLIENT_CONFIRMATION",
];

export default function BGExpiryCalendar() {
  const { toast } = useToast();
  const { actor, may, settings, waiting } = useBG();
  const mayView = may("View", "Expiry Calendar");
  const mayDecide = may("Record Decision", "Expiry Calendar");
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  // Null until somebody chooses: the calendar then opens as Data Control says.
  const [chosenWithin, setWithin] = useState<string | null>(null);
  const [bank, setBank] = useState("");
  const [project, setProject] = useState("");
  const [search, setSearch] = useState("");
  // Closed guarantees have nothing left to run out.
  const live = useMemo(
    () =>
      rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
        .filter((bg) => !isClosedBg(bg))
        .map((bg) => ({
          ...bg,
          status: liveBgStatus(bg, settings.extensionDueDays),
          days: daysToBgDate(bg.currentExpiryDate) ?? 0,
        }))
        .sort((a, b) => a.days - b.days),
    [rows, settings.extensionDueDays],
  );
  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="see the expiry calendar" />;

  const opensOn = settings.data.calendarWithinDays;
  const within = chosenWithin ?? (opensOn > 0 ? String(opensOn) : "");
  const windows = [...new Set([...settings.expiryAlertDays, opensOn])]
    .filter((days) => days > 0)
    .sort((a, b) => a - b);
  const term = search.trim().toLowerCase();
  const shown = live.filter(
    (bg) =>
      (!within ||
        (within === "over" ? bg.days < 0 : bg.days <= Number(within))) &&
      (!bank || bg.bankName === bank) &&
      (!project || bg.projectName === project) &&
      (!term ||
        `${bg.bankBgNumber} ${bg.beneficiaryName} ${bg.projectName}`
          .toLowerCase()
          .includes(term)),
  );
  const decide = async (bg: BankGuarantee, extensionDecision: string) => {
    try {
      await updateDoc(doc(db, BG_COLLECTIONS.guarantees, bg.id), {
        extensionDecision,
        extensionDecisionDate: new Date(),
        extensionDecisionBy: actor.userId,
        extensionDecisionByName: actor.userName,
        updatedAt: new Date(),
      });
      toast({ title: "Decision saved", description: bg.bankBgNumber });
      reload();
    } catch {
      toast({ title: "The decision was not saved", variant: "destructive" });
    }
  };
  const options = (values: string[]) =>
    [...new Set(values.filter(Boolean))]
      .sort()
      .map((value) => ({ value, label: value }));
  const columns = arrangeColumns<(typeof live)[number]>(
    settings.columns,
    "calendar",
    [
      {
        key: "number",
        header: "BG number",
        mobile: "title",
        cell: (bg) => (
          <CellLink
            href={`/bank-guarantee/${bg.id}`}
            className="font-medium text-indigo-700 hover:underline"
          >
            {bg.bankBgNumber}
          </CellLink>
        ),
      },
      {
        key: "beneficiary",
        header: "Beneficiary",
        cell: (bg) => bg.beneficiaryName,
      },
      { key: "project", header: "Project", cell: (bg) => bg.projectName },
      {
        key: "bank",
        header: "Bank",
        className: "hidden 2xl:table-cell",
        cell: (bg) => bg.bankName,
      },
      {
        key: "amount",
        header: "Amount",
        align: "right",
        cell: (bg) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatBgCurrency(bg.currentAmount, bg.currency)}
          </span>
        ),
      },
      {
        key: "expiry",
        header: "Expiry",
        cell: (bg) => <DateText date={bg.currentExpiryDate} />,
      },
      {
        key: "days",
        header: "Days left",
        align: "right",
        cell: (bg) => <DaysLeft date={bg.currentExpiryDate} />,
      },
      {
        key: "claim",
        header: "Claim expiry",
        cell: (bg) => <DateText date={bg.currentClaimExpiryDate} />,
      },
      {
        key: "status",
        header: "Status",
        mobile: "aside",
        cell: (bg) => <BGStatus status={bg.status} />,
      },
      {
        key: "decision",
        header: "Decision",
        mobile: "footer",
        className: `min-w-[13rem] ${BG_PINNED}`,
        cell: (bg) =>
          mayDecide ? (
            <Select
              value={
                DECISIONS.includes(String(bg.extensionDecision))
                  ? bg.extensionDecision
                  : "NO_ACTION_YET"
              }
              onValueChange={(value) => void decide(bg, value)}
            >
              <SelectTrigger
                aria-label={`Decision on ${bg.bankBgNumber}`}
                className="h-8"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DECISIONS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {bgLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            bgLabel(bg.extensionDecision || "NO_ACTION_YET")
          ),
      },
    ],
  );
  const upTo = (days: number) =>
    live.filter((bg) => bg.days >= 0 && bg.days <= days).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Expiry Calendar"
        actions={
          <>
            {may("Export", "Expiry Calendar") && (
              <Button
                variant="outline"
                onClick={() =>
                  void downloadSheets("bg-expiry-calendar", [
                    {
                      name: "BG Expiry Calendar",
                      columns: [
                        ["number", "BG Number"],
                        ["bank", "Bank"],
                        ["beneficiary", "Beneficiary"],
                        ["project", "Project"],
                        ["currency", "Currency"],
                        ["amount", "Amount"],
                        ["expiry", "Expiry"],
                        ["days", "Days Left"],
                        ["claim", "Claim Expiry"],
                        ["decision", "Decision"],
                        ["status", "Status"],
                      ],
                      rows: shown.map((bg) => ({
                        number: bg.bankBgNumber,
                        bank: bg.bankName,
                        beneficiary: bg.beneficiaryName,
                        project: bg.projectName,
                        currency: bg.currency,
                        amount: bg.currentAmount,
                        expiry: toBgDateInput(bg.currentExpiryDate),
                        days: bg.days,
                        claim: toBgDateInput(bg.currentClaimExpiryDate),
                        decision: bgLabel(
                          bg.extensionDecision || "NO_ACTION_YET",
                        ),
                        status: bgLabel(bg.status),
                      })),
                    },
                  ])
                }
              >
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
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
        <>
          <DailyStatStrip
            items={[
              {
                label: "Past expiry",
                value: live.filter((bg) => bg.days < 0).length,
                tone: "text-rose-700",
              },
              { label: "Next 7 days", value: upTo(7) },
              { label: "Next 30 days", value: upTo(30) },
              { label: "Next 90 days", value: upTo(90) },
            ]}
          />
          <TableCard
            className={BG_LIST}
            title="By expiry date"
            count={shown.length}
            total={live.length}
            noun="BG"
            toolbar={
              <FilterBar
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: "Search number, party, project…",
                }}
                activeCount={
                  [chosenWithin, bank, project].filter(Boolean).length
                }
                onClear={() => {
                  setWithin(null);
                  setBank("");
                  setProject("");
                  setSearch("");
                }}
              >
                <Select
                  value={within || "all"}
                  onValueChange={(value) =>
                    setWithin(value === "all" ? "" : value)
                  }
                >
                  <SelectTrigger aria-label="Runs out">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All live BGs</SelectItem>
                    <SelectItem value="over">Past expiry</SelectItem>
                    {windows.map((days) => (
                      <SelectItem key={days} value={String(days)}>
                        Within {days} {days === 1 ? "day" : "days"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <SearchSelect
                  aria-label="Bank"
                  value={bank}
                  onChange={setBank}
                  emptyLabel="All banks"
                  options={options(live.map((bg) => bg.bankName))}
                />
                <SearchSelect
                  aria-label="Project"
                  value={project}
                  onChange={setProject}
                  emptyLabel="All projects"
                  options={options(live.map((bg) => bg.projectName))}
                />
              </FilterBar>
            }
          >
            <DataList
              frameless
              dense
              rows={shown}
              columns={columns}
              empty={
                <p className="p-8 text-center text-sm text-muted-foreground">
                  No live BG matches.
                </p>
              }
            />
          </TableCard>
        </>
      )}
    </div>
  );
}
