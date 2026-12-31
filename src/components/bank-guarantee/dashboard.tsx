"use client";

/**
 * The module at a glance: the limits, what needs somebody, and a card for every part of the module.
 * Figures and charts only. Which parts show, in what order and under what name is set in Field
 * Control; a part with nothing recorded is one line at the foot instead of an empty card.
 */

import { useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { accountLabel } from "@/components/bank-balance/page-kit";
import {
  BGDenied,
  BGFailed,
  BGLoading,
  downloadSheets,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import {
  AttentionList,
  BarRows,
  bgs,
  Facts,
  Headline,
  LimitRows,
  Split,
} from "@/components/bank-guarantee/dashboard-parts";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { ChartPanel } from "@/components/bill-tracking/chart-panel";
import { useBtPalette } from "@/components/bill-tracking/dashboard-charts";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { QuietLines } from "@/components/project-dashboard/parts";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { chartChrome } from "@/components/ui/chart";
import {
  BG_COLLECTIONS,
  bgLabel,
  formatBgCurrency,
  formatBgDate,
  toBgDateInput,
  type BGRequest,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import {
  bgDashboard,
  bgShort,
  foldBGLines,
  NO_BG_FILTERS,
  type BGDashboardFilters,
  type BGLine,
  type BGStepNeed,
} from "@/lib/bank-guarantee-dashboard";
import { bgDashboardParts } from "@/lib/bank-guarantee-fields";
import { cardsBeside } from "@/lib/project-dashboard/layout";
import type { BankAccount } from "@/lib/types";
import { cn } from "@/lib/utils";

const NAMES = [
  BG_COLLECTIONS.guarantees,
  BG_COLLECTIONS.requests,
  BG_COLLECTIONS.bankLimits,
  BG_COLLECTIONS.extensions,
  BG_COLLECTIONS.cancellations,
  BG_COLLECTIONS.invocations,
  BG_COLLECTIONS.commissions,
];
// Each read on its own: one that a person may not read leaves the rest of the page standing.
const AMENDMENTS = [BG_COLLECTIONS.amendments];
const DOCUMENTS = [BG_COLLECTIONS.documents];
const ACCOUNTS = ["=bankAccounts"];

const TWO: Record<number, string> = {
  1: "lg:col-span-12",
  2: "lg:col-span-6",
};
const THREE: Record<number, string> = {
  1: "2xl:col-span-12",
  2: "2xl:col-span-6",
  3: "2xl:col-span-4",
};
const TIME_COLOURS: Record<string, string> = {
  past: "bg-rose-600",
  30: "bg-amber-500",
  none: "bg-slate-400",
};
const statusColour = ({ key }: BGLine) =>
  /EXPIRED|INVOK|INVOCATION/.test(key)
    ? "bg-rose-600"
    : /DUE|PENDING|REQUESTED|CLAIM/.test(key)
      ? "bg-amber-500"
      : /CLOSED|CANCELLED|REPLACED/.test(key)
        ? "bg-slate-400"
        : undefined;
/** The BGs with something of this kind under way, or the register as it opens when there are none. */
const registerOf = (open: number, need: BGStepNeed) =>
  `/bank-guarantee/register${open ? `?show=${need}` : ""}`;
const days = (value: number | null) =>
  value === null ? "-" : `${value} ${value === 1 ? "day" : "days"}`;
/** "Dec", "Jan 27", "Feb": the year at the first month and each January, so that twelve fit. */
const monthTick = (name: string, index: number) =>
  name.startsWith("Jan") || (index === 0 && !name.startsWith("Dec"))
    ? name
    : name.split(" ")[0];
const percent = (share: number) => `${Math.round(share * 100)}%`;

type Part =
  | { wide: ReactNode }
  | {
      tip?: string;
      /** The page behind it, and the right that opens that page. */
      page?: readonly [href: string, resource: string];
      /** Said in one line when there is nothing to draw. */
      nothing: string | false;
      body: ReactNode;
    };

export default function BankGuaranteeDashboard() {
  const { may, settings, waiting } = useBG();
  const mayView = may("View", "Dashboard");
  const on = !waiting && mayView;
  const parts = useMemo(
    () => bgDashboardParts(settings.columns).filter((part) => part.visible),
    [settings.columns],
  );
  const has = (key: string) => parts.some((part) => part.key === key);
  const core = useBGRecords(NAMES, on);
  const amendments = useBGRecords(AMENDMENTS, on && has("extensions"));
  const documents = useBGRecords(DOCUMENTS, on && has("documents"));
  const accounts = useBGRecords(ACCOUNTS, on && has("limits"));
  const reads = [core, amendments, documents, accounts];
  const loading = reads.some((read) => read.loading);
  const reload = () => {
    core.reload();
    if (has("extensions")) amendments.reload();
    if (has("documents")) documents.reload();
    if (has("limits")) accounts.reload();
  };

  const [filters, setFilters] = useState<BGDashboardFilters>(NO_BG_FILTERS);
  const choose = (key: keyof BGDashboardFilters) => (value: string) =>
    setFilters((now) => ({ ...now, [key]: value }));
  const base = settings.baseCurrency;
  const palette = useBtPalette();

  const [readCore, readAmendments, readDocuments] = [
    core.rows,
    amendments.rows,
    documents.rows,
  ];
  const options = useMemo(() => {
    const guarantees = readCore<BankGuarantee>(BG_COLLECTIONS.guarantees);
    const requests = readCore<BGRequest>(BG_COLLECTIONS.requests);
    const list = (values: unknown[], label = (value: string) => value) =>
      [...new Set(values.map((value) => String(value || "")).filter(Boolean))]
        .sort()
        .map((value) => ({ value, label: label(value) }));
    return {
      bank: list([
        ...guarantees.map((bg) => bg.bankName),
        ...requests.map((row) => row.preferredBankName),
        ...readCore(BG_COLLECTIONS.bankLimits).map((row) => row.bankName),
      ]),
      project: list([...guarantees, ...requests].map((row) => row.projectName)),
      beneficiary: list(
        [...guarantees, ...requests].map((row) => row.beneficiaryName),
      ),
      purpose: list(
        [...guarantees, ...requests].map((row) => row.purpose),
        bgLabel,
      ),
    };
  }, [readCore]);
  const view = useMemo(
    () =>
      bgDashboard(
        {
          guarantees: readCore<BankGuarantee>(BG_COLLECTIONS.guarantees),
          requests: readCore<BGRequest>(BG_COLLECTIONS.requests),
          limits: readCore(BG_COLLECTIONS.bankLimits),
          extensions: readCore(BG_COLLECTIONS.extensions),
          cancellations: readCore(BG_COLLECTIONS.cancellations),
          invocations: readCore(BG_COLLECTIONS.invocations),
          commissions: readCore(BG_COLLECTIONS.commissions),
          amendments: readAmendments(BG_COLLECTIONS.amendments),
          documents: readDocuments(BG_COLLECTIONS.documents),
        },
        filters,
        settings,
      ),
    [filters, readAmendments, readCore, readDocuments, settings],
  );

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="see the BG dashboard" />;

  const money = (value: number) => formatBgCurrency(value, base);
  const short = (value: number) => bgShort(value, base);
  const brief = (value: number) => (
    <span title={money(value)}>{short(value)}</span>
  );
  const amountRow = (line: BGLine) => brief(line.amount);
  const countNote = (line: BGLine) => bgs(line.count);
  const axis = (value: number) =>
    value ? short(value).replace("₹", "").replace(" ", "\u00a0") : "0";
  const {
    limits,
    register,
    requests,
    extensions,
    claims,
    cancellations,
    margin,
    charges,
  } = view;

  const accountRows = accounts.rows<BankAccount>("bankAccounts");
  const limitRows = limits.accounts.map((row) => {
    const account = accountRows.find((entry) => entry.id === row.bankId);
    return {
      ...row,
      name: [
        account ? accountLabel(account) : row.bank,
        account?.accountType,
        row.type === "COMBINED_BG_LC" && "BG and LC",
      ]
        .filter(Boolean)
        .join(" · "),
      lapsed: row.validDays !== null && row.validDays < 0,
      validText: row.validUntil
        ? `Valid until ${formatBgDate(row.validUntil)}`
        : undefined,
    };
  });

  /** Live BGs by one of their names. A line narrows the page to itself. */
  const groupPart = (
    lines: BGLine[],
    filter: keyof BGDashboardFilters,
  ): Part => ({
    tip: "Press a line to see the whole dashboard for it alone.",
    nothing: !lines.length && "No live BG.",
    body: (
      <BarRows
        lines={foldBGLines(lines, 6)}
        measure="amount"
        value={amountRow}
        note={countNote}
        onPick={choose(filter)}
        picked={filters[filter]}
      />
    ),
  });

  const build: Record<string, () => Part> = {
    limitFigures: () => ({
      wide: (
        <DailyStatStrip
          items={[
            {
              label: "Sanctioned limit",
              value: money(limits.sanctioned),
              // A limit is the bank's: only the bank filter changes it.
              hint:
                filters.project || filters.beneficiary || filters.purpose
                  ? "Whole limit, every project"
                  : `${limits.accounts.length} bank ${limits.accounts.length === 1 ? "limit" : "limits"}`,
            },
            {
              label: "Used by BGs",
              value: money(limits.bg),
              hint: limits.sanctioned
                ? `${percent(limits.bg / limits.sanctioned)} of the limit`
                : undefined,
            },
            ...(limits.lc > 0
              ? [
                  {
                    label: "Used by LCs",
                    value: money(limits.lc),
                    hint: limits.sanctioned
                      ? `${percent(limits.lc / limits.sanctioned)} of the limit`
                      : undefined,
                  },
                ]
              : []),
            { label: "Reserved for requests", value: money(limits.reserved) },
            {
              label: "Available",
              value: money(limits.available),
              tone: "text-emerald-700",
            },
          ]}
        />
      ),
    }),
    liveFigures: () => ({
      wide: (
        <DailyStatStrip
          items={[
            {
              label: "Live BGs",
              value: register.live,
              hint: money(register.amount),
            },
            {
              label: `Expiring in ${register.soonDays} days`,
              value: register.soon,
              hint: `${register.next90} in 90 days`,
              tone: register.soon ? "text-amber-700" : undefined,
            },
            {
              label: "Past expiry",
              value: register.past.count,
              hint: register.past.count
                ? `${money(register.past.amount)}, not closed`
                : undefined,
              tone: register.past.count ? "text-rose-700" : undefined,
            },
            {
              label: "Claims open",
              value: claims.open,
              hint: claims.open ? money(claims.openAmount) : undefined,
              tone: claims.open ? "text-rose-700" : undefined,
            },
            {
              label: "Closed so far",
              value: register.closed,
              hint: `${register.closedThisYear.count} in ${register.year}`,
            },
          ]}
        />
      ),
    }),
    attention: () => ({
      wide: (
        <AttentionList
          title={parts.find((part) => part.key === "attention")?.label ?? ""}
          items={view.attention}
          mayOpen={(resource) => may("View", resource)}
        />
      ),
    }),
    expiring: () => ({
      tip: "The amount of live BGs by the month they expire. The figure on a bar is how many.",
      page: ["/bank-guarantee/calendar", "Expiry Calendar"],
      nothing:
        !view.expiring.some((month) => month.count) &&
        "No live BG expires in the next 12 months.",
      body: (
        <>
          <Chart label="Amount of live BGs expiring in each of the next 12 months">
            <BarChart data={view.expiring} margin={{ top: 18, right: 4 }}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis
                dataKey="name"
                stroke={chartChrome.axis}
                fontSize={11}
                tickLine={false}
                interval={0}
                tickFormatter={monthTick}
              />
              <YAxis
                stroke={chartChrome.axis}
                fontSize={11}
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={axis}
              />
              <Tooltip
                cursor={chartChrome.cursor}
                {...chartChrome.tooltip}
                formatter={(value) => [money(Number(value)), "Amount"]}
              />
              <Bar
                dataKey="amount"
                fill={palette.single}
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              >
                <LabelList
                  dataKey="count"
                  position="top"
                  fontSize={11}
                  fill="hsl(var(--muted-foreground))"
                  formatter={(value: ReactNode) => (Number(value) ? value : "")}
                />
              </Bar>
            </BarChart>
          </Chart>
          <Facts
            facts={[
              {
                label: "Next to expire",
                value: register.next
                  ? formatBgDate(register.next.currentExpiryDate)
                  : "-",
                title: register.next?.bankBgNumber,
              },
              {
                label: "Its amount",
                value: register.next ? brief(register.next.base) : "-",
              },
              {
                label: `In ${register.soonDays} days`,
                value: register.soon
                  ? `${short(register.soonAmount)} · ${bgs(register.soon)}`
                  : "-",
                tone: register.soon ? "warning" : undefined,
              },
            ]}
          />
        </>
      ),
    }),
    timeLeft: () => ({
      page: ["/bank-guarantee/calendar", "Expiry Calendar"],
      nothing: !register.live && "No live BG.",
      body: (
        <BarRows
          lines={view.timeLeft}
          measure="amount"
          value={(line) => (line.count ? brief(line.amount) : "-")}
          note={(line) => (line.count ? bgs(line.count) : null)}
          colour={({ key }) => TIME_COLOURS[key]}
        />
      ),
    }),
    limits: () => ({
      tip: "A limit belongs to the bank, so only the bank filter changes it. What is left of a bar is free.",
      page: ["/bank-guarantee/settings/limits", "Settings"],
      nothing: !limitRows.length && "No bank limit has been added.",
      body: <LimitRows rows={limitRows} short={short} full={money} />,
    }),
    requests: () => ({
      page: ["/bank-guarantee/register?tab=requests", "BG Register"],
      nothing: !requests.total && "No BG has been requested.",
      body: (
        <>
          <BarRows
            lines={requests.steps.filter(
              (step) => step.count || step.key !== "refused",
            )}
            measure="count"
            value={(line) => line.count}
            note={(line) => (line.count ? brief(line.amount) : null)}
          />
          {requests.stages.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Waiting at{" "}
              {requests.stages
                .map((stage) => `${stage.label} (${stage.count})`)
                .join(", ")}
            </p>
          )}
          <Facts
            facts={[
              {
                label: "Longest wait",
                value: requests.waiting ? days(requests.longestWait) : "-",
              },
              {
                label: "Average to approve",
                value: days(requests.daysToApprove),
              },
              { label: "Average to issue", value: days(requests.daysToIssue) },
            ]}
          />
        </>
      ),
    }),
    flow: () => ({
      tip: "The amount of BGs by the month they were issued or closed, over the last 12 months.",
      page: ["/bank-guarantee/register", "BG Register"],
      nothing:
        !view.flow.some((month) => month.issuedCount || month.closedCount) &&
        "No BG was issued or closed in the last 12 months.",
      body: (
        <>
          <Chart label="Amount of BGs issued and closed in each of the last 12 months">
            <BarChart data={view.flow} margin={{ top: 8, right: 4 }} barGap={2}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis
                dataKey="name"
                stroke={chartChrome.axis}
                fontSize={11}
                tickLine={false}
                interval={0}
                tickFormatter={monthTick}
              />
              <YAxis
                stroke={chartChrome.axis}
                fontSize={11}
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={axis}
              />
              <Tooltip
                cursor={chartChrome.cursor}
                {...chartChrome.tooltip}
                formatter={(value, name, entry) => [
                  `${money(Number(value))} · ${bgs(
                    Number(
                      entry.payload?.[
                        name === "Issued" ? "issuedCount" : "closedCount"
                      ] ?? 0,
                    ),
                  )}`,
                  name,
                ]}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar
                dataKey="issued"
                name="Issued"
                fill={palette.billing}
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
              <Bar
                dataKey="closed"
                name="Closed"
                fill={palette.collection}
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
            </BarChart>
          </Chart>
          <Facts
            facts={[register.issuedThisYear, register.closedThisYear].map(
              (line) => ({
                label: `${line.label} in ${register.year}`,
                value: `${line.count ? short(line.amount) : "-"}${line.count ? ` · ${bgs(line.count)}` : ""}`,
                title: money(line.amount),
              }),
            )}
          />
        </>
      ),
    }),
    statuses: () => ({
      page: ["/bank-guarantee/register", "BG Register"],
      nothing: !view.statuses.length && "No BG in the register yet.",
      body: (
        <BarRows
          lines={view.statuses}
          measure="count"
          value={(line) => bgs(line.count)}
          note={amountRow}
          colour={statusColour}
        />
      ),
    }),
    purposes: () => groupPart(view.purposes, "purpose"),
    banks: () => groupPart(view.banks, "bank"),
    projects: () => groupPart(view.projects, "project"),
    beneficiaries: () => groupPart(view.beneficiaries, "beneficiary"),
    margin: () => ({
      tip: "FD, cash and other margin held for live BGs, against what each one needs.",
      page: ["/bank-guarantee/margins", "Margin & FD Linkage"],
      nothing: !margin.held && !margin.needed && "No live BG has a margin.",
      body: (
        <>
          <Headline
            figure={short(margin.held)}
            title={money(margin.held)}
            unit={`held, ${percent(margin.share)} of the live amount`}
          />
          <Split
            lines={[
              {
                key: "fd",
                label: "Fixed deposits",
                count: 0,
                amount: margin.fd,
              },
              { key: "cash", label: "Cash", count: 0, amount: margin.cash },
              { key: "other", label: "Other", count: 0, amount: margin.other },
            ]}
            value={amountRow}
          />
          <Facts
            facts={[
              { label: "Needed", value: brief(margin.needed) },
              {
                label: "Short",
                value: margin.shortCount ? brief(margin.short) : "-",
                tone: margin.shortCount ? "warning" : undefined,
              },
              {
                label: "BGs short of margin",
                value: margin.shortCount,
                tone: margin.shortCount ? "warning" : undefined,
              },
            ]}
          />
        </>
      ),
    }),
    charges: () => ({
      tip: "What the banks charged for these BGs, closed ones included.",
      page: ["/bank-guarantee/commissions", "Commission Reconciliation"],
      nothing: !charges.count && "No bank charge has been recorded.",
      body: (
        <>
          <Headline
            figure={short(charges.total)}
            title={money(charges.total)}
            unit="charged in all"
          />
          <Split
            lines={[
              {
                key: "commission",
                label: "Commission",
                count: 0,
                amount: charges.commission,
              },
              { key: "gst", label: "GST", count: 0, amount: charges.gst },
              { key: "other", label: "Other", count: 0, amount: charges.other },
            ]}
            value={amountRow}
          />
          <Facts
            facts={[
              {
                label: `In ${register.year}`,
                value: brief(charges.thisYear),
              },
              {
                label: "Our commission",
                value: brief(charges.ours),
                title: "The commission we worked out",
              },
              {
                label: "To settle",
                value: charges.unsettled,
                title: `Difference ${money(charges.difference)}`,
                tone: charges.unsettled ? "warning" : undefined,
              },
            ]}
          />
        </>
      ),
    }),
    extensions: () => ({
      page: [registerOf(extensions.open, "extending"), "BG Register"],
      nothing:
        !extensions.total &&
        (amendments.failed
          ? "No extension has been asked for. The amendments could not be loaded."
          : "No extension or amendment has been asked for."),
      body: (
        <>
          <Headline
            figure={extensions.open}
            unit={
              extensions.open === 1
                ? "extension under way"
                : "extensions under way"
            }
          />
          <Split
            lines={extensions.byStatus}
            size={(line) => line.count}
            value={(line) => line.count}
          />
          {amendments.failed && (
            <p className="text-xs text-amber-700">
              The amendments could not be loaded.
            </p>
          )}
          <Facts
            facts={[
              { label: "Completed", value: extensions.done },
              {
                label: "Average extension",
                value: days(extensions.averageDays),
              },
              {
                label: "Commission",
                value: brief(extensions.commission),
                title: "For completed extensions",
              },
              {
                label: "Amendments",
                value: amendments.failed
                  ? "-"
                  : `${extensions.amendmentsOpen} open, ${extensions.amendmentsDone} done`,
              },
            ]}
          />
        </>
      ),
    }),
    claims: () => ({
      page: [registerOf(claims.open, "claimed"), "BG Register"],
      nothing: !claims.total && "No claim has been received.",
      body: (
        <>
          <Headline
            figure={claims.open}
            unit={
              claims.open
                ? `open, ${short(claims.openAmount)} claimed`
                : "open claims"
            }
            title={claims.open ? money(claims.openAmount) : undefined}
          />
          <Split
            lines={claims.byStatus}
            size={(line) => line.count}
            value={(line) => line.count}
          />
          <Facts
            facts={[
              { label: "Closed", value: claims.ended },
              {
                label: "Claimed in all",
                value: brief(claims.claimed),
              },
              {
                label: "Paid by the bank",
                value: brief(claims.paid),
                tone: claims.paid ? "danger" : undefined,
              },
            ]}
          />
        </>
      ),
    }),
    cancellations: () => ({
      page: [registerOf(cancellations.open, "cancelling"), "BG Register"],
      nothing: !cancellations.total && "No cancellation has been asked for.",
      body: (
        <>
          <Headline
            figure={cancellations.open}
            unit={
              cancellations.open
                ? `under way, ${short(cancellations.openAmount)}`
                : "cancellations under way"
            }
            title={
              cancellations.open ? money(cancellations.openAmount) : undefined
            }
          />
          <Split
            lines={cancellations.byStatus}
            size={(line) => line.count}
            value={(line) => line.count}
          />
          <Facts
            facts={[
              {
                label: "Completed",
                value: cancellations.done,
                title: `${cancellations.doneThisYear} in ${register.year}`,
              },
              {
                label: "Average time",
                value: days(cancellations.averageDays),
              },
              {
                label: "Margin released",
                value: brief(cancellations.released),
              },
            ]}
          />
        </>
      ),
    }),
    originals: () => ({
      tip: "Where the original paper of each live BG is.",
      page: ["/bank-guarantee/register", "BG Register"],
      nothing: !register.live && "No live BG.",
      body: (
        <BarRows
          lines={view.originals.filter(
            (line) => line.count || line.key !== "returned",
          )}
          measure="count"
          value={(line) => bgs(line.count)}
          note={(line) => (line.count ? brief(line.amount) : null)}
        />
      ),
    }),
    documents: () => ({
      tip: "Documents of a BG and of the request it came from.",
      page: ["/bank-guarantee/register", "BG Register"],
      nothing: documents.failed
        ? "The documents could not be loaded."
        : !view.documents.total &&
          (register.live
            ? `No document on file for ${bgs(register.live)}.`
            : "No document on file."),
      body: (
        <>
          <Headline
            figure={`${view.documents.covered} of ${register.live}`}
            unit="live BGs have a document"
          />
          <BarRows
            lines={foldBGLines(view.documents.byType, 5, "Other types")}
            measure="count"
            value={(line) => line.count}
          />
          <Facts
            facts={[
              { label: "On file", value: view.documents.total },
              {
                label: "Live BGs without any",
                value: view.documents.without,
                tone: view.documents.without ? "warning" : undefined,
              },
            ]}
          />
        </>
      ),
    }),
  };

  const shown = parts.map((part) => ({ ...part, ...build[part.key]() }));
  const hrefOf = (page?: readonly [string, string]) =>
    page && may("View", page[1]) ? page[0] : undefined;
  // The cards between two full-width parts share a grid, so the order set is the order shown.
  const runs: Array<Array<(typeof shown)[number]>> = [];
  let joined = false;
  for (const part of shown) {
    if ("wide" in part) {
      runs.push([part]);
      joined = false;
    } else if (part.nothing === false) {
      if (joined) runs[runs.length - 1].push(part);
      else runs.push([part]);
      joined = true;
    }
  }

  const lineSheet = (name: string, first: string, rows: BGLine[]) => ({
    name,
    columns: [
      ["label", first],
      ["count", "Count"],
      ["amount", `Amount (${base})`],
    ] as const,
    rows: rows as unknown as Array<Record<string, unknown>>,
  });
  const exportAll = () =>
    downloadSheets(`bg-dashboard-${toBgDateInput(new Date())}`, [
      {
        name: "Summary",
        columns: [
          ["what", "Figure"],
          ["value", `Value (${base})`],
        ],
        rows: [
          ...Object.entries(filters)
            .filter(([, value]) => value)
            .map(([key, value]) => [
              `Only this ${key}`,
              key === "purpose" ? bgLabel(value) : value,
            ]),
          ["Sanctioned limit", limits.sanctioned],
          ["Used by BGs", limits.bg],
          ["Used by LCs", limits.lc],
          ["Reserved for requests", limits.reserved],
          ["Available", limits.available],
          ["Live BGs", register.live],
          ["Live amount", register.amount],
          ["Past expiry", register.past.count],
          [`Expiring in ${register.soonDays} days`, register.soon],
          ["Closed BGs", register.closed],
          ["Requests waiting for approval", requests.waiting],
          ["Approved requests not issued", requests.toIssue],
          ["Extensions under way", extensions.open],
          ["Claims open", claims.open],
          ["Amount of open claims", claims.openAmount],
          ["Cancellations under way", cancellations.open],
          ["Margin needed", margin.needed],
          ["FD margin held", margin.fd],
          ["Cash margin held", margin.cash],
          ["Other margin held", margin.other],
          ["Margin short", margin.short],
          ["Commission charged", charges.commission],
          ["GST on charges", charges.gst],
          ["Other charges", charges.other],
        ].map(([what, value]) => ({ what, value })),
      },
      {
        name: "Needs attention",
        columns: [
          ["title", "What"],
          ["detail", "Details"],
        ],
        rows: view.attention.map(({ title, detail }) => ({ title, detail })),
      },
      {
        name: "Bank limits",
        columns: [
          ["name", "Bank"],
          ["sanctioned", "Sanctioned"],
          ["bg", "BG used"],
          ["lc", "LC used"],
          ["reserved", "Reserved"],
          ["available", "Available"],
        ],
        rows: limitRows,
      },
      lineSheet(
        "Expiry by month",
        "Month",
        view.expiring.map((month) => ({ ...month, label: month.name })),
      ),
      lineSheet("Time left", "Time left", view.timeLeft),
      {
        name: "Issued and closed",
        columns: [
          ["name", "Month"],
          ["issuedCount", "Issued"],
          ["issued", `Issued (${base})`],
          ["closedCount", "Closed"],
          ["closed", `Closed (${base})`],
        ],
        rows: view.flow,
      },
      lineSheet("Status", "Status", view.statuses),
      lineSheet("Purpose", "Purpose", view.purposes),
      lineSheet("Bank", "Bank", view.banks),
      lineSheet("Project", "Project", view.projects),
      lineSheet("Beneficiary", "Beneficiary", view.beneficiaries),
      lineSheet("Requests", "Step", requests.steps),
      lineSheet("Originals", "Where", view.originals),
    ]);

  const pick = (key: keyof BGDashboardFilters, name: string, all: string) => (
    <SearchSelect
      aria-label={name}
      value={filters[key]}
      onChange={choose(key)}
      emptyLabel={all}
      options={options[key]}
    />
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Dashboard"
        actions={
          <>
            {may("Export", "Dashboard") && (
              <Button
                variant="outline"
                disabled={loading || core.failed}
                onClick={() => void exportAll()}
              >
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
            )}
            <RefreshButton
              busy={reads.some((read) => read.busy)}
              onClick={reload}
            />
          </>
        }
      />
      {core.failed ? (
        <BGFailed onRetry={reload} />
      ) : loading ? (
        <BGLoading />
      ) : (
        <>
          <FilterBar
            activeCount={Object.values(filters).filter(Boolean).length}
            onClear={() => setFilters(NO_BG_FILTERS)}
          >
            {pick("bank", "Bank", "All banks")}
            {pick("project", "Project", "All projects")}
            {pick("beneficiary", "Beneficiary", "All beneficiaries")}
            {pick("purpose", "Purpose", "All purposes")}
          </FilterBar>
          {runs.map((run) => {
            const [head] = run;
            if ("wide" in head) return <div key={head.key}>{head.wide}</div>;
            const two = cardsBeside(run.length, 2);
            const three = cardsBeside(run.length, 3);
            return (
              <div
                key={head.key}
                className="grid grid-cols-1 gap-4 lg:grid-cols-12"
              >
                {run.map((part, index) =>
                  "wide" in part ? null : (
                    <div
                      key={part.key}
                      className={cn(
                        "flex min-w-0 [&>section]:w-full",
                        TWO[two[index]],
                        THREE[three[index]],
                      )}
                    >
                      <ChartPanel
                        title={part.label}
                        description={part.tip}
                        href={hrefOf(part.page)}
                        linkLabel="Open"
                        bodyClassName="flex flex-col gap-3"
                      >
                        {part.body}
                      </ChartPanel>
                    </div>
                  ),
                )}
              </div>
            );
          })}
          <QuietLines
            lines={shown.flatMap((part) =>
              "wide" in part || part.nothing === false
                ? []
                : [
                    {
                      key: part.key,
                      title: part.label,
                      text: part.nothing,
                      closed: false,
                      href: hrefOf(part.page),
                    },
                  ],
            )}
          />
        </>
      )}
    </div>
  );
}

const Chart = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactElement;
}) => (
  <div className="h-56" role="img" aria-label={label}>
    <ResponsiveContainer width="100%" height="100%">
      {children}
    </ResponsiveContainer>
  </div>
);
