"use client";

/** The module at a glance: the limits, what is live, what runs out when, and what waits. Figures and charts only. */

import { useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BGDenied,
  BGFailed,
  BGLoading,
  downloadSheets,
  RefreshButton,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import { SearchSelect } from "@/components/bill-tracking/bt-pickers";
import { DailyStatStrip } from "@/components/daily-requisition/module-shell";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { chartChrome } from "@/components/ui/chart";
import {
  BG_COLLECTIONS,
  bgBaseAmount,
  bgLabel,
  calculateBgAvailableLimit,
  daysToBgDate,
  formatBgCurrency,
  isClosedBg,
  liveBgStatus,
  toBgDate,
  toBgDateInput,
  type BGRequest,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { BG_STEP_ENDED } from "@/lib/bank-guarantee-service";

const NAMES = [
  BG_COLLECTIONS.guarantees,
  BG_COLLECTIONS.requests,
  BG_COLLECTIONS.bankLimits,
  BG_COLLECTIONS.extensions,
  BG_COLLECTIONS.cancellations,
  BG_COLLECTIONS.invocations,
  BG_COLLECTIONS.commissions,
];
const INDIGO = "#4f46e5";
const AMBER = "#d97706";
const ROSE = "#e11d48";
const SLATE = "#94a3b8";
const list = (values: string[]) =>
  [...new Set(values.filter(Boolean))]
    .sort()
    .map((value) => ({ value, label: value }));

export default function BankGuaranteeDashboard() {
  const { may, settings, waiting } = useBG();
  const mayView = may("View", "Dashboard");
  const { rows, loading, failed, busy, reload } = useBGRecords(
    NAMES,
    !waiting && mayView,
  );
  const [bank, setBank] = useState("");
  const [project, setProject] = useState("");
  const base = settings.baseCurrency;
  const all = rows<BankGuarantee>(BG_COLLECTIONS.guarantees);

  const view = useMemo(() => {
    const mine = rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
      .filter(
        (bg) =>
          (!bank || bg.bankName === bank) &&
          (!project || bg.projectName === project),
      )
      .map((bg) => ({
        ...bg,
        status: liveBgStatus(bg, settings.extensionDueDays),
        base: bgBaseAmount(bg),
        days: daysToBgDate(bg.currentExpiryDate) ?? 0,
      }));
    const live = mine.filter((bg) => !isClosedBg(bg));
    const ids = new Set(mine.map((bg) => bg.id));
    const limits = rows(BG_COLLECTIONS.bankLimits).filter(
      (row) =>
        ["BG", "COMBINED_BG_LC"].includes(String(row.limitType)) &&
        row.status !== "EXPIRED" &&
        (!bank || row.bankName === bank),
    );
    const add = (
      list: Array<Record<string, unknown>>,
      key: string,
    ): number => list.reduce((sum, row) => sum + Number(row[key] || 0), 0);
    const sanctioned =
      add(limits, "sanctionedAmount") + add(limits, "temporaryLimit");
    // A combined limit is shared: what LCs use is not there for BGs either.
    const used = add(limits, "utilizedAmount");
    const reserved = add(limits, "reservedAmount");
    const open = (name: string) =>
      rows(name).filter(
        (row) =>
          !BG_STEP_ENDED.includes(String(row.status)) &&
          ids.has(String(row.bgId)),
      );
    const claims = open(BG_COLLECTIONS.invocations);
    const rate = new Map(mine.map((bg) => [bg.id, Number(bg.exchangeRate || 1)]));
    const charges = rows(BG_COLLECTIONS.commissions).filter((row) =>
      ids.has(String(row.bgId)),
    );
    const by = (key: "bankName" | "projectName" | "beneficiaryName") => {
      const groups = new Map<string, number>();
      for (const bg of live)
        groups.set(
          bg[key] || "Not named",
          (groups.get(bg[key] || "Not named") ?? 0) + bg.base,
        );
      return [...groups]
        .map(([name, amount]) => ({ name, amount }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 8);
    };
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, index) => {
      const month = new Date(now.getFullYear(), now.getMonth() + index, 1);
      return {
        key: `${month.getFullYear()}-${month.getMonth()}`,
        name: month.toLocaleDateString("en-IN", {
          month: "short",
          year: "2-digit",
        }),
        amount: 0,
        count: 0,
      };
    });
    for (const bg of live) {
      const date = toBgDate(bg.currentExpiryDate);
      const month =
        bg.days >= 0 &&
        date &&
        months.find(
          (row) => row.key === `${date.getFullYear()}-${date.getMonth()}`,
        );
      if (month) {
        month.amount += bg.base;
        month.count += 1;
      }
    }
    const statuses = new Map<string, number>();
    for (const bg of mine)
      statuses.set(bg.status, (statuses.get(bg.status) ?? 0) + 1);
    const within = (days: number) =>
      live.filter((bg) => bg.days >= 0 && bg.days <= days);
    return {
      live,
      limits,
      sanctioned,
      used,
      reserved,
      available: calculateBgAvailableLimit(sanctioned, 0, used, reserved),
      liveAmount: live.reduce((sum, bg) => sum + bg.base, 0),
      past: live.filter((bg) => bg.days < 0).length,
      next30: within(30).length,
      next90: within(90).length,
      originals: live.filter(
        (bg) => bg.originalDispatched && !bg.originalReturned,
      ).length,
      requests: rows<BGRequest>(BG_COLLECTIONS.requests).filter(
        (row) =>
          row.status.startsWith("PENDING_") &&
          (!bank || row.preferredBankName === bank) &&
          (!project || row.projectName === project),
      ).length,
      extensions: open(BG_COLLECTIONS.extensions).length,
      cancellations: open(BG_COLLECTIONS.cancellations).length,
      claims: claims.length,
      claimed: claims.reduce(
        (sum, row) =>
          sum +
          Number(row.claimedAmount || 0) * (rate.get(String(row.bgId)) ?? 1),
        0,
      ),
      fd: live.reduce(
        (sum, bg) =>
          sum + Number(bg.fdMarginAmount || 0) * Number(bg.exchangeRate || 1),
        0,
      ),
      cash: live.reduce(
        (sum, bg) =>
          sum +
          Number(bg.cashMarginAmount || 0) * Number(bg.exchangeRate || 1),
        0,
      ),
      charged: add(charges, "bankChargedCommission"),
      difference: add(charges, "differenceAmount"),
      banks: by("bankName"),
      projects: by("projectName"),
      months,
      statuses: [...statuses]
        .map(([status, count]) => ({ name: bgLabel(status), status, count }))
        .sort((a, b) => b.count - a.count),
    };
  }, [bank, project, rows, settings.extensionDueDays]);

  if (waiting) return <BGLoading />;
  if (!mayView) return <BGDenied what="see the BG dashboard" />;
  const money = (value: number) => formatBgCurrency(value, base);
  const exportAll = () =>
    downloadSheets(`bg-dashboard-${toBgDateInput(new Date())}`, [
      {
        name: "Summary",
        columns: [
          ["what", "Figure"],
          ["value", `Value (${base})`],
        ],
        rows: [
          ["Sanctioned limit", view.sanctioned],
          ["Used", view.used],
          ["Reserved for requests", view.reserved],
          ["Available", view.available],
          ["Live BGs", view.live.length],
          ["Live amount", view.liveAmount],
          ["Past expiry", view.past],
          ["Expiring in 30 days", view.next30],
          ["Claims open", view.claimed],
          ["FD margin held", view.fd],
          ["Cash margin blocked", view.cash],
          ["Commission charged", view.charged],
          ["Commission difference", view.difference],
        ].map(([what, value]) => ({ what, value })),
      },
      {
        name: "Bank limits",
        columns: [
          ["bankName", "Bank"],
          ["type", "Type"],
          ["sanctionedAmount", "Sanctioned"],
          ["bgUtilizedAmount", "BG Used"],
          ["lcUtilizedAmount", "LC Used"],
          ["reservedAmount", "Reserved"],
          ["availableAmount", "Available"],
        ],
        rows: view.limits.map((row) => ({
          ...row,
          type: bgLabel(row.limitType),
        })),
      },
      {
        name: "Expiry by month",
        columns: [
          ["name", "Month"],
          ["count", "BGs"],
          ["amount", `Amount (${base})`],
        ],
        rows: view.months,
      },
    ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="BG Dashboard"
        actions={
          <>
            {may("Export", "Dashboard") && (
              <Button
                variant="outline"
                disabled={loading}
                onClick={() => void exportAll()}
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
          <FilterBar
            activeCount={[bank, project].filter(Boolean).length}
            onClear={() => {
              setBank("");
              setProject("");
            }}
          >
            <SearchSelect
              aria-label="Bank"
              value={bank}
              onChange={setBank}
              emptyLabel="All banks"
              options={list(all.map((bg) => bg.bankName))}
            />
            <SearchSelect
              aria-label="Project"
              value={project}
              onChange={setProject}
              emptyLabel="All projects"
              options={list(all.map((bg) => bg.projectName))}
            />
          </FilterBar>
          <DailyStatStrip
            items={[
              {
                label: "Sanctioned limit",
                value: money(view.sanctioned),
              },
              {
                label: "Used",
                value: money(view.used),
                hint: view.sanctioned
                  ? `${Math.round((view.used / view.sanctioned) * 100)}% of the limit`
                  : undefined,
              },
              { label: "Reserved for requests", value: money(view.reserved) },
              {
                label: "Available",
                value: money(view.available),
                tone: "text-emerald-700",
              },
            ]}
          />
          <DailyStatStrip
            items={[
              {
                label: "Live BGs",
                value: view.live.length,
                hint: money(view.liveAmount),
              },
              {
                label: "Past expiry",
                value: view.past,
                hint: "Not closed yet",
                tone: view.past ? "text-rose-700" : undefined,
              },
              {
                label: "Expiring in 30 days",
                value: view.next30,
                hint: `${view.next90} in 90 days`,
                tone: view.next30 ? "text-amber-700" : undefined,
              },
              {
                label: "Claims open",
                value: view.claims,
                hint: money(view.claimed),
                tone: view.claims ? "text-rose-700" : undefined,
              },
              {
                label: "Originals out",
                value: view.originals,
                hint: "With the beneficiary",
              },
            ]}
          />
          <DailyStatStrip
            items={[
              { label: "Requests waiting", value: view.requests },
              { label: "Extensions under way", value: view.extensions },
              { label: "Cancellations under way", value: view.cancellations },
              {
                label: "Margin held",
                value: money(view.fd + view.cash),
                hint: `FD ${money(view.fd)} · Cash ${money(view.cash)}`,
              },
              {
                label: "Commission charged",
                value: money(view.charged),
                hint: `Difference ${money(view.difference)}`,
              },
            ]}
          />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartCard
              title="Expiring in the next 12 months"
              tip="The amount of live BGs by the month they expire. The figure on a bar is how many."
              empty={!view.months.some((row) => row.count)}
            >
              <BarChart data={view.months} margin={{ top: 18 }}>
                <CartesianGrid
                  stroke={chartChrome.grid}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  stroke={chartChrome.axis}
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                />
                <YAxis
                  stroke={chartChrome.axis}
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tickFormatter={short}
                />
                <Tooltip
                  cursor={chartChrome.cursor}
                  {...chartChrome.tooltip}
                  formatter={(value) => [money(Number(value)), "Amount"]}
                />
                <Bar dataKey="amount" radius={[4, 4, 0, 0]} maxBarSize={44}>
                  {view.months.map((row, index) => (
                    <Cell
                      key={row.key}
                      fill={index === 0 ? ROSE : index < 3 ? AMBER : INDIGO}
                    />
                  ))}
                  <LabelList
                    dataKey="count"
                    position="top"
                    fontSize={11}
                    fill="hsl(var(--muted-foreground))"
                    formatter={(value: ReactNode) => (Number(value) ? value : "")}
                  />
                </Bar>
              </BarChart>
            </ChartCard>
            <ChartCard title="BGs by status" empty={!view.statuses.length}>
              <SideBars
                data={view.statuses.map((row) => ({
                  name: row.name,
                  value: row.count,
                  color: /EXPIRED|INVOK|CLAIM/.test(row.status)
                    ? ROSE
                    : /DUE|PENDING|REQUESTED/.test(row.status)
                      ? AMBER
                      : /CLOSED|CANCELLED|REPLACED/.test(row.status)
                        ? SLATE
                        : INDIGO,
                }))}
                format={(value) => String(value)}
                name="BGs"
              />
            </ChartCard>
            <ChartCard
              title="Live amount by bank"
              empty={!view.banks.length}
            >
              <SideBars
                data={view.banks.map((row) => ({
                  name: row.name,
                  value: row.amount,
                }))}
                format={money}
                name="Amount"
              />
            </ChartCard>
            <ChartCard
              title="Live amount by project"
              tip="The eight largest."
              empty={!view.projects.length}
            >
              <SideBars
                data={view.projects.map((row) => ({
                  name: row.name,
                  value: row.amount,
                }))}
                format={money}
                name="Amount"
              />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

/** 45,00,000 as 45 L, 2,50,00,000 as 2.5 Cr. */
const short = (value: number) =>
  value >= 1e7
    ? `${+(value / 1e7).toFixed(1)} Cr`
    : value >= 1e5
      ? `${+(value / 1e5).toFixed(1)} L`
      : value >= 1e3
        ? `${+(value / 1e3).toFixed(1)} K`
        : String(value);

function ChartCard({
  title,
  tip,
  empty,
  children,
}: {
  title: string;
  tip?: string;
  empty: boolean;
  children: React.ReactElement;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-1.5">
          <CardTitle className="text-base">{title}</CardTitle>
          {tip && <InfoTip label={`About “${title}”`}>{tip}</InfoTip>}
        </div>
      </CardHeader>
      <CardContent className="h-72">
        {empty ? (
          <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Nothing to show yet.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}
/** Bars lying down, so long names can be read. ResponsiveContainer hands its size to the chart itself. */
function SideBars({
  data,
  format,
  name,
  ...size
}: {
  data: Array<{ name: string; value: number; color?: string }>;
  format: (value: number) => string;
  name: string;
  width?: number;
  height?: number;
}) {
  return (
    <BarChart
      {...size}
      data={data}
      layout="vertical"
      margin={{ left: 0, right: 56 }}
    >
      <XAxis type="number" hide />
      <YAxis
        type="category"
        dataKey="name"
        width={130}
        stroke={chartChrome.axis}
        tick={{ fontSize: 11 }}
        tickLine={false}
        axisLine={false}
        tickFormatter={(value: string) =>
          value.length > 20 ? `${value.slice(0, 19)}…` : value
        }
      />
      <Tooltip
        cursor={chartChrome.cursor}
        {...chartChrome.tooltip}
        formatter={(value) => [format(Number(value)), name]}
      />
      <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22}>
        {data.map((row) => (
          <Cell key={row.name} fill={row.color ?? INDIGO} />
        ))}
        <LabelList
          dataKey="value"
          position="right"
          fontSize={11}
          fill="hsl(var(--muted-foreground))"
          formatter={(value: ReactNode) =>
            name === "BGs" ? value : short(Number(value))
          }
        />
      </Bar>
    </BarChart>
  );
}
