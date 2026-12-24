"use client";

/**
 * The hub's row of cards: today on site, what needs attention, and the subcontractors holding the
 * work — the same three for Civil and Erection, worded for the scope. A row and not a column at the
 * side: the hubs keep no side bars (the user, 2026-12-24).
 *
 * Every figure is handed in already built (useExecutionHubData); this file only lays them out.
 */

import Link from "next/link";
import { AlertTriangle, CloudSun, Truck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  EXECUTION_HUB_THEMES,
  formatHubCurrency,
  formatHubDate,
  formatHubQty,
  type HubRailProps,
} from "./hub-shared";

export function HubRail({
  scope,
  isLoading,
  todaySnapshot,
  attention,
  subcontractors,
  subcontractorsHref,
}: HubRailProps) {
  const scopeWord = EXECUTION_HUB_THEMES[scope].title.toLowerCase();

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3.5">
      {/* ── Today on site ─────────────────────────────────────────────────────────────────── */}
      <Card className="border-border/60">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-bold">
            <CloudSun className="h-4 w-4 text-sky-500" />
            Today on site
          </CardTitle>
          <CardDescription className="text-xs">
            {todaySnapshot
              ? todaySnapshot.isToday
                ? `Logged today, ${formatHubDate(todaySnapshot.date)}`
                : `From the last log, ${formatHubDate(todaySnapshot.date)} — today is not in yet`
              : `No ${scopeWord} day has been logged on this project yet`}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {isLoading ? (
            <Skeleton className="h-20 rounded-lg" />
          ) : !todaySnapshot ? (
            <p className="py-2 text-xs text-muted-foreground">
              Record the day&apos;s {scopeWord} progress in Daily Progress and it appears here.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: "Manpower", value: formatHubQty(todaySnapshot.manpower) },
                { label: "Machinery", value: formatHubQty(todaySnapshot.equipmentCount) },
                {
                  label: todaySnapshot.headlineDescription || "Biggest line",
                  value: todaySnapshot.headlineQty
                    ? `${formatHubQty(todaySnapshot.headlineQty)} ${todaySnapshot.headlineUnit}`
                    : "—",
                },
                { label: "Weather", value: todaySnapshot.weather || "—" },
              ].map((cell, index) => (
                <div key={`${index}-${cell.label}`} className="min-w-0 rounded-xl bg-muted/60 px-2.5 py-2">
                  <p className="truncate text-[11px] font-bold text-muted-foreground" title={cell.label}>
                    {cell.label}
                  </p>
                  <p className="truncate text-sm font-extrabold" title={cell.value}>
                    {cell.value}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Needs attention ───────────────────────────────────────────────────────────────── */}
      <Card className="border-border/60">
        <CardHeader className="flex-row items-center justify-between space-y-0 p-4 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-bold">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            Needs attention
          </CardTitle>
          {!isLoading && attention.length > 0 ? (
            <StatusBadge status="count" tone="danger" className="px-2">
              {attention.length}
            </StatusBadge>
          ) : null}
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {isLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-10 rounded-lg" />
              ))}
            </div>
          ) : attention.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">
              Nothing is flagged on {scopeWord} right now.
            </p>
          ) : (
            <ul className="divide-y divide-dashed divide-border">
              {attention.map((item) => (
                <li key={item.id} className="flex items-start gap-2.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold leading-snug">{item.title}</p>
                    <p className="truncate text-[11.5px] text-muted-foreground" title={item.detail}>
                      {item.detail}
                    </p>
                  </div>
                  {/* A sibling of the text, never inside a <p>: the badge renders a div. */}
                  <StatusBadge
                    status={item.tone}
                    tone={item.tone === "bad" ? "danger" : "warning"}
                    className="shrink-0"
                  >
                    {item.badge}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Subcontractors ────────────────────────────────────────────────────────────────── */}
      {subcontractorsHref ? (
        <Card className="border-border/60">
          <CardHeader className="flex-row items-center justify-between space-y-0 p-4 pb-2">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Truck className="h-4 w-4 text-blue-500" />
                Subcontractors
              </CardTitle>
              <CardDescription className="text-xs">Ordered · billed</CardDescription>
            </div>
            <Link href={subcontractorsHref} className="shrink-0 text-xs font-bold text-primary no-underline">
              All →
            </Link>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            {isLoading ? (
              <div className="space-y-2">
                {[1, 2].map((index) => (
                  <Skeleton key={index} className="h-10 rounded-lg" />
                ))}
              </div>
            ) : subcontractors.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">No live work orders on this project.</p>
            ) : (
              <ul className="space-y-2.5">
                {subcontractors.slice(0, 5).map((row) => (
                  <li key={row.name}>
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-[12.5px] font-bold" title={row.name}>
                        {row.name}
                      </p>
                      <span className="shrink-0 text-[12.5px] font-extrabold tabular-nums">
                        {formatHubCurrency(row.orderedValue)}
                      </span>
                    </div>
                    <p className="truncate text-[11.5px] text-muted-foreground">
                      {row.workOrderCount} work order{row.workOrderCount === 1 ? "" : "s"} ·{" "}
                      {formatHubCurrency(row.billedValue)} billed
                    </p>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-300 to-blue-600"
                        style={{ width: `${Math.min(Math.max(row.billedPct ?? 0, 0), 100)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
