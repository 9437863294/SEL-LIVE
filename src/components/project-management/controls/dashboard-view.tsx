"use client";

/**
 * The Project Controls dashboard: where the project's registers stand, in figures and charts. No
 * records are listed here — a tile, a matrix cell or an "overdue" count opens the register on exactly
 * what it counted.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Layers, LineChart, Lock, Plus, Power, Settings, ShieldCheck } from "lucide-react";
import {
  CONTROLS_GRADIENT,
  ControlsGate,
  ControlsPage,
  REGISTER_ICONS,
  StripSkeleton,
  controlsHref,
  recordNoun,
  useToday,
} from "@/components/project-management/controls/controls-ui";
import {
  AgeingCard,
  ExposureCard,
  FlowCard,
  MilestonesCard,
  RiskMatrixCard,
  SafetyCard,
} from "@/components/project-management/controls/dashboard-cards";
import { useChartColours } from "@/components/project-management/controls/dashboard-charts";
import { FigureStrip } from "@/components/project-management/controls/figure-strip";
import { useControlsData } from "@/components/project-management/controls/use-controls-data";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { PmAccessDenied, PmStateCard } from "@/components/project-management/pm-page-states";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  CONTROL_REGISTERS,
  summariseControls,
  type ControlRegisterCount,
  type ControlRegisterKey,
} from "@/lib/project-management-controls";
import { dashboardFigures, hasDueDates, recordsInUse } from "@/lib/project-management-controls-dashboard";
import { cn } from "@/lib/utils";

/* ── Adding ─────────────────────────────────────────────────────────────────────────────────── */

/** Opens a register's form; which register is the only question. */
function AddRecord({ registers, mappingId }: { registers: readonly ControlRegisterKey[]; mappingId: string }) {
  const [only] = registers;
  if (registers.length === 1 && only) {
    return (
      <Button asChild>
        <Link href={controlsHref(only, mappingId, { new: "1" })}>
          <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
          Add {recordNoun(only)}
        </Link>
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button">
          <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
          Add record
          <ChevronDown className="ml-1.5 h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {registers.map((key) => {
          const Icon = REGISTER_ICONS[key];
          return (
            <DropdownMenuItem key={key} asChild className="min-h-10 gap-2.5">
              <Link href={controlsHref(key, mappingId, { new: "1" })}>
                <Icon className="h-4 w-4 text-violet-600" aria-hidden="true" />
                {CONTROL_REGISTERS[key].singular}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ── Register tiles ─────────────────────────────────────────────────────────────────────────── */

/** Small to look at, a finger's width to tap. */
const COUNT_LINK =
  "relative z-10 inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold tabular-nums transition-colors before:absolute before:-inset-x-0.5 before:-inset-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function RegisterTile({
  entry,
  isDated,
  mappingId,
  className,
}: {
  entry: ControlRegisterCount;
  /** The register asks for a due date, so "overdue" means something. */
  isDated: boolean;
  mappingId: string;
  className?: string;
}) {
  const { key, label, total, open, overdue, soon } = entry;
  const ended = total - open;
  const number = (value: number) => value.toLocaleString("en-IN");
  return (
    <article
      className={cn(
        "relative flex min-w-0 flex-col gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm transition-shadow hover:shadow-md",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-3">
        <DprGradientChip icon={REGISTER_ICONS[key]} colours={CONTROLS_GRADIENT} className="h-9 w-9 rounded-xl" iconClassName="h-[18px] w-[18px]" />
        <h2 className="min-w-0 flex-1 text-sm font-semibold leading-tight">
          <Link
            href={controlsHref(key, mappingId)}
            className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {label}
          </Link>
        </h2>
        {/* Beside the name on a phone, under it where five tiles share a row. */}
        <p className="flex items-baseline gap-1.5 whitespace-nowrap xl:w-full">
          <span className="text-2xl font-extrabold leading-none tabular-nums xl:text-3xl">{number(open)}</span>
          <span className="text-xs text-muted-foreground">open</span>
        </p>
      </div>
      <div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <span className="block h-full rounded-full bg-primary" style={{ width: total ? `${(ended / total) * 100}%` : 0 }} />
        </div>
        <p className="mt-1.5 flex items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
          {total ? `${number(ended)} of ${number(total)} ${CONTROL_REGISTERS[key].closed[0]!.toLowerCase()}` : "Nothing recorded yet"}
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </p>
      </div>
      {isDated && total > 0 ? (
        <div className="mt-auto flex min-h-7 flex-wrap items-center gap-1.5">
          {overdue ? (
            <Link href={controlsHref(key, mappingId, { due: "overdue" })} className={cn(COUNT_LINK, "bg-rose-50 text-rose-700 hover:bg-rose-100")}>
              {number(overdue)} overdue
              <span className="sr-only"> in {label}</span>
            </Link>
          ) : null}
          {soon ? (
            <Link href={controlsHref(key, mappingId, { due: "soon" })} className={cn(COUNT_LINK, "bg-amber-50 text-amber-800 hover:bg-amber-100")}>
              {number(soon)} due soon
              <span className="sr-only"> in {label}</span>
            </Link>
          ) : null}
          {overdue || soon ? null : <span className="text-xs text-muted-foreground">Nothing overdue</span>}
        </div>
      ) : null}
    </article>
  );
}

/** Written whole: Tailwind only finds class names it can read. */
const TILE_COLUMNS: Readonly<Record<number, string>> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 xl:grid-cols-3",
  4: "sm:grid-cols-2 xl:grid-cols-4",
  5: "sm:grid-cols-2 xl:grid-cols-5",
};

/* ── States ─────────────────────────────────────────────────────────────────────────────────── */

function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status">
      <StripSkeleton />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-36 rounded-2xl last:sm:col-span-2 last:xl:col-span-1" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-80 rounded-2xl" />
        ))}
      </div>
      <span className="sr-only">Loading Project Controls…</span>
    </div>
  );
}

/**
 * For somebody who may not see the registers. The sidebar brings people here who hold only the
 * baseline, the earned value or the settings, so it says what they can open instead of refusing them.
 */
function RegistersClosed({ mappingId, canOpenSettings }: { mappingId: string; canOpenSettings: boolean }) {
  const { can } = useAuthorization();
  const places = [
    can("View", "Project Management.Baselines") && { path: "baseline", label: "Baseline", icon: Layers },
    can("View", "Project Management.EVM") && { path: "earned-value", label: "Earned value", icon: LineChart },
    canOpenSettings && { path: "settings", label: "Settings", icon: Settings },
  ].filter((place) => place !== false);
  if (!places.length) return <PmAccessDenied what="see Project Controls" />;
  return (
    <PmStateCard
      icon={Lock}
      title="This dashboard sums up the registers"
      text="You can open the pages below. Risks, issues, NCRs, safety events and milestones need a permission of their own; ask an administrator if your work needs them."
      action={places.map(({ path, label, icon: Icon }) => (
        <Button key={path} asChild variant="outline">
          <Link href={controlsHref(path, mappingId)}>
            <Icon className="mr-2 h-4 w-4 text-violet-600" aria-hidden="true" />
            {label}
          </Link>
        </Button>
      ))}
    />
  );
}

/* ── The dashboard ──────────────────────────────────────────────────────────────────────────── */

export function DashboardView() {
  const data = useControlsData();
  const today = useToday();
  const colours = useChartColours();
  const { project, rights, settings } = data;
  const mappingId = project?.mappingId ?? "";

  const records = useMemo(() => recordsInUse(data.records, settings), [data.records, settings]);
  const summary = useMemo(() => summariseControls(records, settings, today), [records, settings, today]);
  const registers = summary.registers.map((entry) => entry.key);
  const isOn = (key: ControlRegisterKey) => registers.includes(key);
  const riskFields = settings.registers.risks.fieldModes;
  const flowing = registers.filter((key) => key !== "milestones");

  const cards: Array<[key: string, card: ReactNode]> = [];
  if (isOn("risks")) {
    cards.push(["matrix", <RiskMatrixCard key="matrix" records={records} settings={settings} mappingId={mappingId} className="h-full" />]);
  }
  if (flowing.length) {
    cards.push(["flow", <FlowCard key="flow" records={records} registers={flowing} today={today} colours={colours} className="h-full" />]);
  }
  if (isOn("issues") || isOn("ncr")) {
    cards.push(["ageing", <AgeingCard key="ageing" records={records} registers={registers} today={today} colours={colours} className="h-full" />]);
  }
  if (isOn("safety")) {
    cards.push(["safety", <SafetyCard key="safety" records={records} settings={settings} today={today} colours={colours} className="h-full" />]);
  }
  if (isOn("milestones")) {
    cards.push([
      "milestones",
      <MilestonesCard key="milestones" records={records} today={today} dueSoonDays={settings.dueSoonDays} colours={colours} className="h-full" />,
    ]);
  }
  if (isOn("risks") && riskFields.costExposure !== "hidden" && riskFields.category !== "hidden") {
    cards.push(["exposure", <ExposureCard key="exposure" records={records} colours={colours} className="h-full" />]);
  }

  const canAdd = !data.isLoading && rights.view && rights.add && project !== null && registers.length > 0;
  const addRecord = canAdd ? <AddRecord registers={registers} mappingId={mappingId} /> : undefined;

  return (
    <ControlsPage title="Project Controls" icon={ShieldCheck} project={project} isHome actions={addRecord}>
      <ControlsGate
        data={data}
        what="see its risks, issues, NCRs, safety events and milestones"
        loading={<DashboardSkeleton />}
        denied={<RegistersClosed mappingId={mappingId} canOpenSettings={rights.viewSettings} />}
      >
        {registers.length === 0 ? (
          <PmStateCard
            icon={Power}
            title="Every register is switched off"
            text="Anything recorded is kept, and is back as soon as its register is switched on again."
            action={
              rights.viewSettings ? (
                <Button asChild>
                  <Link href={controlsHref("settings", mappingId)}>
                    <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
                    Project Controls settings
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : records.length === 0 ? (
          <PmStateCard
            icon={ShieldCheck}
            title="Nothing recorded yet"
            text="Once risks, issues, NCRs, safety events or milestones are added, this page shows where they stand."
            action={addRecord}
          />
        ) : (
          <>
            <FigureStrip label="Project Controls at a glance" figures={dashboardFigures(summary, settings)} />
            <div className={cn("grid grid-cols-1 gap-3", TILE_COLUMNS[registers.length])}>
              {summary.registers.map((entry, index) => (
                <RegisterTile
                  key={entry.key}
                  entry={entry}
                  isDated={hasDueDates(entry.key, settings)}
                  mappingId={mappingId}
                  // Two to a row leaves an odd one over, which takes the row.
                  className={index > 0 && index === registers.length - 1 && registers.length % 2 ? "sm:col-span-2 xl:col-span-1" : undefined}
                />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {cards.map(([key, card], index) => (
                <div key={key} className={cn("min-w-0", index === cards.length - 1 && cards.length % 2 && "xl:col-span-2")}>
                  {card}
                </div>
              ))}
            </div>
          </>
        )}
      </ControlsGate>
    </ControlsPage>
  );
}
