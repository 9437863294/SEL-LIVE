"use client";

/**
 * The dashboard of MDCC, Dispatch Instructions and GRN: how many documents there are and what has
 * become of them, which order lines can go on one now, what wants somebody's attention, how far the
 * quantity handed down by the stage above has got, and the last six months.
 *
 * Figures and charts only: the sidebar opens the form and the register. Nothing is worked out here.
 * The balances are the ledger's (`buildSupplyLedgers`) and the counts on them
 * `project-management-supply-dashboard.ts`'s, so this page and the register cannot disagree.
 *
 * One component, three stages: the stage definition supplies the vocabulary, as it does for the
 * register and the form.
 */

import { useMemo, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { todayIso } from "@/lib/iso-date";
import { plural, qtyWithUnit } from "@/lib/project-management-mc-register";
import {
  LONG_WAIT_DAYS,
  buildSupplyDashboard,
  lapsedClearances,
  overdueDispatches,
  type SupplyDashboard,
  type SupplyGateUnit,
} from "@/lib/project-management-supply-dashboard";
import {
  supplyStage,
  type SupplyLedgerStage,
  type SupplyStageDefinition,
} from "@/lib/project-management-supply-ledger";
import {
  SUPPLY_UPSTREAM_HEADING,
  daysSince,
  openDispatches,
  supplyTotalText,
} from "@/lib/project-management-supply-register";
import type { SupplyChain } from "@/lib/project-management-supply-service";
import { formatQuantity } from "@/lib/quantity-format";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import {
  SUPPLY_STAGE_CHROME,
  SupplyAsOf,
  hrefWith,
  supplyGate,
  useSupplyChain,
  useSupplyProject,
} from "@/components/project-management/supply-document-shared";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The chart library is large, and the figures should not wait for it. */
const TrendCharts = dynamic(
  () => import("@/components/project-management/module-dashboard-charts").then((module) => module.ModuleTrendCharts),
  { ssr: false, loading: () => <ChartsSkeleton /> },
);

/** What the lines that can go on a document now, and those that cannot yet, are called. */
const LINE_LABELS: Record<SupplyLedgerStage, { ready: string; waiting: string; free: string }> = {
  mdcc: { ready: "Ready to submit", waiting: "Not inspected yet", free: "Still to submit" },
  di: { ready: "Ready to dispatch", waiting: "Not cleared yet", free: "Still to dispatch" },
  grn: { ready: "Ready to receive", waiting: "Not dispatched yet", free: "Still to receive" },
  mvac: { ready: "Ready to submit", waiting: "Not received yet", free: "Still to submit" },
};

const count = (value: number) => value.toLocaleString("en-IN");
/** "DI-20261120-XX93B", or that and how many more there are. */
const named = ([first, ...more]: readonly string[]) =>
  more.length ? `${first} and ${count(more.length)} more` : first;

export function SupplyDocumentHub({ stage }: { stage: SupplyLedgerStage }) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const { label } = definition;
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", definition.permissionResource);
  const canRaise = can(definition.raiseAction, definition.permissionResource);

  const project = useSupplyProject(mappingId);
  const supply = useSupplyChain(project, !isAuthLoading && canView);
  const { chain } = supply;
  const today = todayIso();
  const board = useMemo(
    () => (chain ? buildSupplyDashboard(stage, chain.stages[stage], today) : null),
    [chain, stage, today],
  );

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: `see ${label}`,
    purpose: `see its ${label} figures`,
    skeleton: <DashboardSkeleton />,
  });
  const newHref = hrefWith(`${chrome.basePath}/new`, mappingId);
  const back = useBackNavigation(hrefWith("/project-management/supply", mappingId), {
    fallbackLabel: "Back to Supply",
  });

  return (
    <PmShell>
      <PageHeader
        sticky
        title={label}
        icon={chrome.icon}
        breadcrumbs={[
          {
            label: project.projectName || "Project",
            href: `/project-management?project=${encodeURIComponent(mappingId)}`,
          },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          !gate && canRaise ? (
            <Button asChild>
              <Link href={newHref}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                New {stage === "di" ? "DI" : label}
              </Link>
            </Button>
          ) : undefined
        }
      />

      <PmContent className="space-y-4">
        {gate ??
          (supply.failed ? (
            <PmLoadError
              message={
                chain
                  ? "The figures could not be updated, so what you see may be out of date. Check the internet, then try again."
                  : "The figures could not be loaded. Check the internet, then try again."
              }
              onRetry={supply.reload}
              retrying={supply.isRefreshing}
            />
          ) : supply.isLoading ? (
            <DashboardSkeleton />
          ) : null)}

        {!gate && chain && board ? (
          <Dashboard
            stage={stage}
            definition={definition}
            chain={chain}
            board={board}
            today={today}
            registerHref={hrefWith(`${chrome.basePath}/documents`, mappingId)}
            newHref={canRaise ? newHref : ""}
            asOf={<SupplyAsOf at={supply.loadedAt} className="ml-auto" />}
          />
        ) : null}
      </PmContent>
    </PmShell>
  );
}

function Dashboard({
  stage,
  definition,
  chain,
  board,
  today,
  registerHref,
  newHref,
  asOf,
}: {
  stage: SupplyLedgerStage;
  definition: SupplyStageDefinition;
  chain: SupplyChain;
  board: SupplyDashboard;
  today: string;
  registerHref: string;
  /** Empty for somebody who may not raise a document. */
  newHref: string;
  asOf: ReactNode;
}) {
  const { label } = definition;
  const accepted = definition.acceptedLabel.toLowerCase();
  const words = LINE_LABELS[stage];
  const allLines = Object.values(board.lines).reduce((sum, lines) => sum + lines, 0);
  // Two units fit across a tile; past that, one and how many more there are.
  const unitsShown = board.totals.length > 2 ? 1 : 2;
  const lost = (["shortQty", "damagedQty"] as const)
    .filter((field) => board.totals.some((total) => total[field] > 0))
    .map((field) => `${supplyTotalText(board.totals, field, 1)} ${field === "shortQty" ? "short" : "damaged"}`);
  const findings = findingsOf({ stage, definition, chain, board, today, registerHref, newHref });

  return (
    <>
      <div className="space-y-2">
        <Caption
          title="Documents"
          tip={`Every ${definition.docNoun} raised on this project. Drafts and cancelled documents hold no quantity and are counted apart.`}
          aside={asOf}
        />
        <DprStatStrip label="Documents" columns={6}>
          <DprStat
            label="Raised"
            value={count(board.raised)}
            detail={
              board.raised ? (
                <Wrapping>
                  {supplyTotalText(board.totals, "presentedQty", unitsShown)}{" "}
                  {definition.presentedLabel.toLowerCase()}
                </Wrapping>
              ) : (
                "Nothing raised yet"
              )
            }
            accent="#7c3aed"
          />
          <DprStat
            label="Awaiting decision"
            value={count(board.awaiting)}
            detail={
              board.oldestWait === null
                ? board.awaiting
                  ? undefined
                  : "Nothing is waiting"
                : `Oldest ${plural(board.oldestWait, "day")}`
            }
            accent="#d97706"
          />
          <DprStat label="Completed" value={count(board.completed)} accent="#059669" />
          {definition.splitsOnDecision ? (
            <DprStat
              label="Not accepted"
              value={
                <Wrapping title={supplyTotalText(board.totals, "notAcceptedQty")}>
                  {supplyTotalText(board.totals, "notAcceptedQty", unitsShown)}
                </Wrapping>
              }
              valueClassName="text-clip text-base sm:text-lg"
              detail={
                <Wrapping>
                  {lost.join(", ") ||
                    (board.totals.some((total) => total.notAcceptedQty > 0) ? "Back in the balance" : "None")}
                </Wrapping>
              }
              accent="#e11d48"
            />
          ) : (
            <DprStat
              label="Dispatched"
              value={
                <Wrapping title={supplyTotalText(board.totals, "acceptedQty")}>
                  {supplyTotalText(board.totals, "acceptedQty", unitsShown)}
                </Wrapping>
              }
              valueClassName="text-clip text-base sm:text-lg"
              accent="#0d9488"
            />
          )}
          <DprStat label="Drafts" value={count(board.drafts)} detail="Hold no quantity" accent="#64748b" />
          <DprStat label="Cancelled" value={count(board.cancelled)} accent="#94a3b8" />
        </DprStatStrip>
      </div>

      <div className="space-y-2">
        <Caption
          title="Order lines"
          tip={`The lines of the project's issued purchase orders, each counted once: what can go on a ${definition.docNoun} now, what waits for a decision, what is through, and what the stage above has not handed down yet.${
            stage === "mdcc"
              ? " An item that needs no inspection goes straight on a dispatch instruction and is not counted here."
              : ""
          }`}
        />
        <DprStatStrip label="Order lines" columns={4}>
          <DprStat
            label={words.ready}
            value={count(board.lines.ready)}
            detail={
              board.lines.ready ? (
                <Wrapping>
                  {board.units
                    .filter((unit) => unit.availableQty > 0)
                    .map((unit) => qtyWithUnit(unit.availableQty, unit.unit))
                    .join(" + ")}
                </Wrapping>
              ) : (
                "Nothing to raise now"
              )
            }
            accent="#2563eb"
          />
          <DprStat
            label="Awaiting decision"
            value={count(board.lines.held)}
            detail={<Wrapping>All that is left is on open documents</Wrapping>}
            accent="#d97706"
          />
          <DprStat
            label={`All ${accepted}`}
            value={count(board.lines.done)}
            detail={`of ${plural(allLines, "order line")}`}
            accent="#059669"
          />
          <DprStat
            label={words.waiting}
            value={count(board.lines.waiting)}
            detail="Nothing handed down yet"
            accent="#94a3b8"
          />
        </DprStatStrip>
      </div>

      {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}

      <UnitBars stage={stage} definition={definition} units={board.units} />

      <TrendCharts
        months={board.months.map((month) => ({
          key: month.key,
          label: month.label,
          count: month.raised,
          value: month.linesAccepted,
        }))}
        countTitle={`${stage === "di" ? "DI" : label} raised each month`}
        countLabel="Raised"
        countEmpty="Nothing was raised in the last six months."
        valueTitle={`Order lines ${accepted} each month`}
        valueLabel={definition.acceptedLabel}
        valueEmpty={`Nothing was ${accepted} in the last six months.`}
        // The axis takes half steps when the numbers are small, and there is no half an order line.
        formatValue={(value) => (Number.isInteger(value) ? formatQuantity(value) : "")}
      />
    </>
  );
}

/** What wants somebody's attention, worst first; empty when nothing does. */
function findingsOf({
  stage,
  definition,
  chain,
  board,
  today,
  registerHref,
  newHref,
}: {
  stage: SupplyLedgerStage;
  definition: SupplyStageDefinition;
  chain: SupplyChain;
  board: SupplyDashboard;
  today: string;
  registerHref: string;
  newHref: string;
}): DprFinding[] {
  const findings: DprFinding[] = [];
  const open = (href: string, text: string) => (
    <Button asChild variant="outline" size="sm" className="h-7 px-2.5 text-xs max-sm:h-9">
      <Link href={href}>{text}</Link>
    </Button>
  );

  if (stage === "mdcc") {
    const lapsed = lapsedClearances(chain.stages.mdcc, chain.stages.di, today);
    if (lapsed.length) {
      findings.push({
        key: "lapsed",
        tone: "danger",
        title: `${plural(lapsed.length, "MDCC")} past ${lapsed.length === 1 ? "its" : "their"} valid-until date`,
        detail: `${named(lapsed.map((doc) => doc.docNumber))} still ${lapsed.length === 1 ? "has" : "have"} quantity to dispatch. Ask the client to extend, then change the date on the MDCC.`,
        action: open(
          `${registerHref}&focus=${encodeURIComponent(lapsed[0].id)}`,
          lapsed.length === 1 ? "Open it" : "Open the first",
        ),
      });
    }
  }
  if (stage === "di") {
    const overdue = overdueDispatches(chain.stages.di.docs, today);
    if (overdue.length) {
      findings.push({
        key: "overdue",
        tone: "danger",
        title: `${plural(overdue.length, "instruction")} past the dispatch-by date`,
        detail: `${named(overdue)} ${overdue.length === 1 ? "has" : "have"} not been recorded as dispatched.`,
        action: open(`${registerHref}&view=Open`, "Open these"),
      });
    }
  }
  if (board.longWaits) {
    findings.push({
      key: "waiting",
      tone: "warning",
      title: `${plural(board.longWaits, "document")} waiting more than ${LONG_WAIT_DAYS} days`,
      detail: `For the outcome to be recorded. The quantity on ${board.longWaits === 1 ? "it" : "them"} is held until then.`,
      action: open(`${registerHref}&view=Open`, "Open these"),
    });
  }
  if (stage === "di" || stage === "grn") {
    const late = openDispatches(chain.stages.di, chain.stages.grn).filter(
      (dispatch) => (daysSince(dispatch.date, today) ?? 0) > LONG_WAIT_DAYS,
    );
    if (late.length) {
      findings.push({
        key: "in-transit",
        tone: "warning",
        title: `${plural(late.length, "dispatch", "dispatches")} not received after ${LONG_WAIT_DAYS} days`,
        detail: `${named(late.map((dispatch) => dispatch.docNumber).sort())} ${late.length === 1 ? "has" : "have"} quantity on no GRN yet.`,
        action:
          stage === "grn" && newHref
            ? open(`${newHref}&dispatch=${encodeURIComponent(late[late.length - 1].docId)}`, "Receive the oldest")
            : undefined,
      });
    }
  }
  if (board.openObservations) {
    findings.push({
      key: "observations",
      tone: "warning",
      title: plural(board.openObservations, "open observation"),
      detail: `Raised when the outcome was recorded. Close each on its ${definition.docNoun} once it is put right.`,
      action: open(`${registerHref}&view=observations`, "Open these"),
    });
  }
  return findings;
}

const PARTS = [
  { key: "acceptedQty", bar: "bg-emerald-600" },
  { key: "heldQty", bar: "bg-amber-400" },
  { key: "availableQty", bar: "bg-sky-500" },
] as const;

/** How far what the stage above handed down has got, one bar for each unit: they do not add up. */
function UnitBars({
  stage,
  definition,
  units,
}: {
  stage: SupplyLedgerStage;
  definition: SupplyStageDefinition;
  units: readonly SupplyGateUnit[];
}) {
  const { acceptedLabel } = definition;
  const handedDown = SUPPLY_UPSTREAM_HEADING[stage].toLowerCase();
  const labels = {
    acceptedQty: acceptedLabel,
    heldQty: "Awaiting decision",
    availableQty: LINE_LABELS[stage].free,
  };

  return (
    <section
      aria-label={`${acceptedLabel}, by unit`}
      className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h2 className="text-sm font-extrabold">{acceptedLabel}, by unit</h2>
        {units.length ? (
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {PARTS.map((part) => (
              <li key={part.key} className="flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", part.bar)} aria-hidden="true" />
                {labels[part.key]}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {units.length ? (
        <ul className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2">
          {units.map((unit) => {
            // More can have been accepted than is handed down now, once a document above is cancelled.
            const whole = Math.max(unit.handedDownQty, unit.acceptedQty + unit.heldQty + unit.availableQty);
            const name = unit.unit || "No unit";
            return (
              <li key={name} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium" title={name}>
                    {name}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    <b className="font-semibold text-foreground">{formatQuantity(unit.acceptedQty)}</b> of{" "}
                    {formatQuantity(unit.handedDownQty)} {handedDown}
                  </span>
                </div>
                <div
                  role="img"
                  aria-label={PARTS.map((part) => `${labels[part.key]}: ${formatQuantity(unit[part.key])} ${unit.unit}`).join(", ")}
                  className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-muted"
                >
                  {PARTS.map((part) => (
                    <span
                      key={part.key}
                      className={part.bar}
                      style={{ width: `${(unit[part.key] / whole) * 100}%` }}
                    />
                  ))}
                </div>
                <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                  {[
                    unit.heldQty > 0 ? `${formatQuantity(unit.heldQty)} awaiting decision` : "",
                    unit.availableQty > 0
                      ? `${formatQuantity(unit.availableQty)} ${labels.availableQty.toLowerCase()}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(", ") || "Nothing left over"}
                </p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-4 text-center text-sm text-muted-foreground">
          The stage above has not handed anything down yet.
        </p>
      )}
    </section>
  );
}

/** A strip cuts its text short; on a phone, where a tile is narrow, quantities go on to a second line instead. */
function Wrapping({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <span title={title} className="max-sm:whitespace-normal">
      {children}
    </span>
  );
}

/** The small caption over a strip. The strip's own label is for screen readers only. */
function Caption({ title, tip, aside }: { title: string; tip: string; aside?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h2 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip>
      {aside}
    </div>
  );
}

function ChartsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Skeleton className="h-[260px] rounded-xl" />
      <Skeleton className="h-[260px] rounded-xl" />
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-[74px] rounded-2xl" />
      <Skeleton className="h-[74px] rounded-2xl" />
      <Skeleton className="h-32 rounded-2xl" />
      <ChartsSkeleton />
    </div>
  );
}
