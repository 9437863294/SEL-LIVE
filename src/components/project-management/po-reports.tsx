"use client";

/**
 * The register's Reports view: what has been ordered by status and by month, how the orders stand
 * against the BOQ's budget prices, and what is late. The figures come from
 * `project-management-po-reports.ts`, which also builds the Excel file.
 */

import { useMemo, useState, type ReactNode } from "react";
import { CheckCircle2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { PoOrderLink } from "@/components/po/po-order-link";
import { PO_LIST_CARD, PO_LIST_IN_CARD } from "@/components/po/po-section";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmDataList, PmSectionHead, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { chartChrome } from "@/components/ui/chart";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  formatMoney,
  poDue,
  shortMoney,
  type PoBoqItemLite,
} from "@/lib/project-management-po-register";
import {
  activePurchaseOrders,
  overduePurchaseOrders,
  poBudgetByScope,
  poBudgetByVendor,
  poBudgetLines,
  poBudgetTotals,
  poLineCount,
  poReportSheets,
  poValueByMonth,
  poValueByStatus,
  type PoBudgetLine,
} from "@/lib/project-management-po-reports";
import { toNumber, type POStatus, type PurchaseOrder } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const STATUS_COLOURS: Record<POStatus, string> = {
  Draft: "#94a3b8",
  Issued: "#0284c7",
  Received: "#059669",
  Cancelled: "#e11d48",
};
const BUDGET_COLOUR = "#94a3b8";
const ORDERED_COLOUR = "#7c3aed";

/** How many vendors the chart shows, and how many lines each short list does. */
const TOP_VENDORS = 8;
const TOP_LINES = 5;

const count = (value: number) => value.toLocaleString("en-IN");
const shorten = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
const tooltipMoney = (value: unknown) => formatMoney(value);

function ReportCard({ title, info, children }: { title: string; info?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-center gap-1.5">
        <h3 className="text-[15px] font-semibold leading-snug tracking-tight">{title}</h3>
        {info ? <InfoTip label={`About ${title}`}>{info}</InfoTip> : null}
      </div>
      {children}
    </section>
  );
}

function NothingYet({ children }: { children: string }) {
  return <p className="flex min-h-32 items-center justify-center px-4 text-center text-sm text-muted-foreground">{children}</p>;
}

type OrderHref = (poId: string) => string;

const varianceColumns = (kind: "saving" | "overrun", orderHref: OrderHref): PmListColumn<PoBudgetLine>[] => [
  {
    header: "Item",
    className: "max-w-[13rem] truncate min-[1440px]:max-w-[16rem]",
    mobile: "title",
    cell: (line) => <span title={line.description}>{line.description}</span>,
  },
  {
    header: "PO Number",
    className: "whitespace-nowrap",
    cell: (line) => <PoOrderLink href={orderHref(line.po.id)}>{line.po.poNumber || "No number"}</PoOrderLink>,
  },
  {
    header: kind === "saving" ? "Saving" : "Overrun",
    align: "right",
    className: "whitespace-nowrap tabular-nums",
    mobile: "aside",
    // Carries its own colour: a phone card's aside does not get the column's classes.
    cell: (line) => (
      <span className={cn("font-medium max-sm:text-sm", kind === "saving" ? "text-emerald-700" : "text-rose-700")}>
        {formatMoney(Math.abs(line.variance))}
      </span>
    ),
  },
];

export default function PoReports({
  purchaseOrders,
  boqItemsById,
  projectName,
  orderHref,
  onSelectPo,
}: {
  purchaseOrders: readonly PurchaseOrder[];
  boqItemsById: ReadonlyMap<string, PoBoqItemLite>;
  projectName: string;
  orderHref: OrderHref;
  onSelectPo: (poId: string) => void;
}) {
  const [today] = useState(todayIso);

  const active = useMemo(() => activePurchaseOrders(purchaseOrders), [purchaseOrders]);
  const lines = useMemo(() => poBudgetLines(purchaseOrders, boqItemsById), [purchaseOrders, boqItemsById]);
  const totals = useMemo(() => poBudgetTotals(lines), [lines]);
  const byStatus = useMemo(() => poValueByStatus(purchaseOrders), [purchaseOrders]);
  const byMonth = useMemo(() => poValueByMonth(purchaseOrders), [purchaseOrders]);
  const byVendor = useMemo(() => poBudgetByVendor(lines), [lines]);
  const byScope = useMemo(() => poBudgetByScope(lines), [lines]);
  const overdue = useMemo(() => overduePurchaseOrders(purchaseOrders, today), [purchaseOrders, today]);

  const savings = useMemo(
    () => lines.filter((line) => line.variance > 0).sort((a, b) => b.variance - a.variance).slice(0, TOP_LINES),
    [lines],
  );
  const overruns = useMemo(
    () => lines.filter((line) => line.variance < 0).sort((a, b) => a.variance - b.variance).slice(0, TOP_LINES),
    [lines],
  );

  const orderedValue = active.reduce((sum, po) => sum + toNumber(po.totalAmount), 0);
  const cancelledCount = purchaseOrders.length - active.length;
  const lineCount = poLineCount(purchaseOrders);
  const topVendors = byVendor.slice(0, TOP_VENDORS);
  const isOver = totals.variance < 0;

  const overdueColumns: PmListColumn<PurchaseOrder>[] = [
    {
      header: "PO Number",
      className: "whitespace-nowrap",
      mobile: "title",
      cell: (po) => <PoOrderLink href={orderHref(po.id)}>{po.poNumber || "No number"}</PoOrderLink>,
    },
    {
      header: "Vendor",
      className: "max-w-[16rem] truncate",
      mobile: "title",
      cell: (po) => <span title={po.vendorName}>{po.vendorName}</span>,
    },
    { header: "End Date", className: "whitespace-nowrap", cell: (po) => formatIsoDate(po.endDate) },
    {
      header: "Late by",
      align: "right",
      className: "whitespace-nowrap",
      cell: (po) => {
        const { days } = poDue(po, today);
        return <span className="font-medium tabular-nums text-rose-700">{days === 1 ? "1 day" : `${count(days)} days`}</span>;
      },
    },
    {
      header: "Order Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (po) => formatMoney(po.totalAmount),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (po) => <StatusBadge status={po.status} tone={pmStatusTone(po.status)} />,
    },
  ];

  if (!purchaseOrders.length) {
    return (
      <ReportCard title="Reports">
        <NothingYet>The reports fill in once the first purchase order is raised.</NothingYet>
      </ReportCard>
    );
  }

  return (
    <div className="space-y-4">
      <PmSectionHead
        title="Purchase order reports"
        info="Cancelled orders are left out of every figure here except the split by status. A line is compared with the budget when its BOQ item has a budget price."
        actions={
          <WorkbookExportButton
            filename={`Purchase order reports ${projectName} ${today}`}
            build={() => poReportSheets(purchaseOrders, lines, today)}
          />
        }
      />

      <DprStatStrip label="Purchase orders at a glance" columns={6}>
        <DprStat
          label="Orders"
          value={count(active.length)}
          detail={cancelledCount ? `${count(cancelledCount)} more cancelled` : "None cancelled"}
          accent="#475569"
        />
        <DprStat
          label="Order value"
          value={<span title={formatMoney(orderedValue)}>{shortMoney(orderedValue)}</span>}
          detail="Draft, issued and received"
          accent="#0891b2"
        />
        <DprStat
          label="Lines with a budget"
          value={count(lines.length)}
          detail={`Of ${count(lineCount)} ordered`}
          accent="#7c3aed"
        />
        <DprStat
          label="Budget for them"
          value={<span title={formatMoney(totals.budget)}>{shortMoney(totals.budget)}</span>}
          detail={`${shortMoney(totals.purchase)} ordered`}
          accent="#94a3b8"
        />
        <DprStat
          label={isOver ? "Over budget" : "Under budget"}
          value={<span title={formatMoney(Math.abs(totals.variance))}>{shortMoney(Math.abs(totals.variance))}</span>}
          detail={lines.length ? `${Math.abs(totals.variancePercent)}% of the budget` : "Nothing to compare yet"}
          accent={isOver ? "#e11d48" : "#059669"}
          valueClassName={!lines.length || !totals.variance ? undefined : isOver ? "text-rose-700" : "text-emerald-700"}
        />
        <DprStat
          label="Overdue"
          value={count(overdue.length)}
          detail="Past the end date, not received"
          accent="#e11d48"
          valueClassName={overdue.length ? "text-rose-700" : undefined}
        />
      </DprStatStrip>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ReportCard title="Value by status">
          {byStatus.length ? (
            <div
              className="h-64"
              role="img"
              aria-label={`Order value by status: ${byStatus.map((entry) => `${entry.name} ${formatMoney(entry.value)}`).join(", ")}`}
            >
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={byStatus}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={48}
                    outerRadius={82}
                    stroke={chartChrome.surface}
                    strokeWidth={2}
                    isAnimationActive={false}
                  >
                    {byStatus.map((entry) => (
                      <Cell key={entry.name} fill={STATUS_COLOURS[entry.name]} />
                    ))}
                  </Pie>
                  <Tooltip {...chartChrome.tooltip} formatter={tooltipMoney} />
                  <Legend
                    formatter={(name: string) => {
                      const entry = byStatus.find((status) => status.name === name);
                      return (
                        <span className="text-xs text-foreground">
                          {name} {entry ? shortMoney(entry.value) : ""}
                        </span>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <NothingYet>No order has a value yet.</NothingYet>
          )}
        </ReportCard>

        <ReportCard title="Value ordered each month" info="By PO date. The last three years at most.">
          {byMonth.length ? (
            <div
              className="h-64"
              role="img"
              aria-label={`Value ordered each month: ${byMonth.map((month) => `${month.label} ${formatMoney(month.amount)}`).join(", ")}`}
            >
              <ResponsiveContainer>
                <BarChart data={byMonth} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
                  <XAxis stroke={chartChrome.axis} dataKey="label" tick={{ fontSize: 11 }} minTickGap={12} />
                  <YAxis stroke={chartChrome.axis} width={64} tickFormatter={shortMoney} tick={{ fontSize: 11 }} />
                  <Tooltip {...chartChrome.tooltip} cursor={chartChrome.cursor} formatter={tooltipMoney} />
                  <Bar
                    dataKey="amount"
                    name="Ordered"
                    fill={ORDERED_COLOUR}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={48}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <NothingYet>No order has a PO date yet.</NothingYet>
          )}
        </ReportCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ReportCard
          title="Budget and ordered, by vendor"
          info={`Only lines whose BOQ item has a budget price.${byVendor.length > TOP_VENDORS ? ` The ${TOP_VENDORS} vendors with the most ordered are shown; the Excel file has all ${byVendor.length}.` : ""}`}
        >
          {topVendors.length ? (
            <div
              style={{ height: 72 + topVendors.length * 46 }}
              role="img"
              aria-label={`Budget and ordered value by vendor: ${topVendors.map((vendor) => `${vendor.label}, budget ${formatMoney(vendor.budget)}, ordered ${formatMoney(vendor.purchase)}`).join("; ")}`}
            >
              <ResponsiveContainer>
                <BarChart data={topVendors} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" stroke={chartChrome.axis} tickFormatter={shortMoney} tick={{ fontSize: 11 }} minTickGap={16} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    stroke={chartChrome.axis}
                    width={116}
                    interval={0}
                    tickFormatter={(name: string) => shorten(name, 17)}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip {...chartChrome.tooltip} cursor={chartChrome.cursor} formatter={tooltipMoney} />
                  <Legend formatter={(name: string) => <span className="text-xs text-foreground">{name}</span>} />
                  <Bar dataKey="budget" name="Budget" fill={BUDGET_COLOUR} radius={[0, 5, 5, 0]} maxBarSize={16} isAnimationActive={false} />
                  <Bar dataKey="purchase" name="Ordered" fill={ORDERED_COLOUR} radius={[0, 5, 5, 0]} maxBarSize={16} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <NothingYet>No ordered item has a budget price in the BOQ yet.</NothingYet>
          )}
        </ReportCard>

        <ReportCard title="Budget used, by scope" info="Ordered value against the budget of the same lines. Above 100% means the orders cost more than their budget.">
          {byScope.length ? (
            <ul className="space-y-3">
              {byScope.map((scope) => (
                <li key={scope.key}>
                  {/* Wraps on a phone: the figures drop under the name rather than crushing it. */}
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                    <span className="min-w-0 break-words font-medium">{scope.label}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatMoney(scope.purchase)} of {formatMoney(scope.budget)}
                      <b className={cn("ml-2 font-semibold", scope.percentUsed > 100 ? "text-rose-700" : "text-foreground")}>
                        {scope.percentUsed}%{scope.percentUsed > 100 ? " (over)" : ""}
                      </b>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className={cn("h-full rounded-full", scope.percentUsed > 100 ? "bg-rose-500" : "bg-emerald-500")}
                      style={{ width: `${Math.min(Math.max(scope.percentUsed, 0), 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <NothingYet>No ordered item has a budget price in the BOQ yet.</NothingYet>
          )}
        </ReportCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TableCard
          title="Largest savings"
          description="Lines ordered for less than their budget price."
          descriptionAs="info"
          scroll="natural"
          className={savings.length ? PO_LIST_CARD : undefined}
        >
          {savings.length ? (
            <PmDataList
              rows={savings}
              columns={varianceColumns("saving", orderHref)}
              dense
              onRowClick={(line) => onSelectPo(line.po.id)}
              cardHref={(line) => orderHref(line.po.id)}
              className={PO_LIST_IN_CARD}
            />
          ) : (
            <NothingYet>No line has been ordered below its budget price.</NothingYet>
          )}
        </TableCard>

        <TableCard
          title="Largest overruns"
          description="Lines ordered for more than their budget price."
          descriptionAs="info"
          scroll="natural"
          className={overruns.length ? PO_LIST_CARD : undefined}
        >
          {overruns.length ? (
            <PmDataList
              rows={overruns}
              columns={varianceColumns("overrun", orderHref)}
              dense
              onRowClick={(line) => onSelectPo(line.po.id)}
              cardHref={(line) => orderHref(line.po.id)}
              className={PO_LIST_IN_CARD}
            />
          ) : (
            <NothingYet>No line has been ordered above its budget price.</NothingYet>
          )}
        </TableCard>
      </div>

      <TableCard
        title="Overdue orders"
        description="The planned end date has passed and the order is not marked received."
        descriptionAs="info"
        count={overdue.length || undefined}
        noun="order"
        scroll="natural"
        className={overdue.length ? PO_LIST_CARD : undefined}
      >
        {overdue.length ? (
          <PmDataList
            rows={overdue}
            columns={overdueColumns}
            dense
            onRowClick={(po) => onSelectPo(po.id)}
            cardHref={(po) => orderHref(po.id)}
            className={PO_LIST_IN_CARD}
          />
        ) : (
          <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground sm:px-5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            Nothing is overdue.
          </p>
        )}
      </TableCard>
    </div>
  );
}
