"use client";

/**
 * Earned value for one project: the date it is read for, the figures, what to notice in them, the
 * curve, and beneath those where it all comes from — scope by scope, line by line, the costs
 * recorded and the months saved.
 *
 * What may be shown and what may not is decided in `project-control-earned-value.ts`; this puts it on
 * the page.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CalendarCheck,
  Download,
  Layers,
  LineChart as LineChartIcon,
  ListTree,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import {
  PlanMenu,
  PlanNotes,
  PlanPage,
  replaceQuery,
  type PlanMenuItem,
  type PlanNote,
} from "@/components/project-management/controls/baseline-frame";
import { Segmented, controlsHref } from "@/components/project-management/controls/controls-ui";
import { EarnedValueByLine, EarnedValueByScope } from "@/components/project-management/controls/earned-value-breakdown";
import { EarnedValueChart } from "@/components/project-management/controls/earned-value-chart";
import { CostMonthDialog, CostRegister } from "@/components/project-management/controls/earned-value-costs";
import type { EarnedValueData } from "@/components/project-management/controls/earned-value-data";
import { AS_OF_BAR_ID, AsOfBar, EarnedValueFigures } from "@/components/project-management/controls/earned-value-figures";
import { SaveMonthDialog, SavedMonths } from "@/components/project-management/controls/earned-value-months";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { formatPeriodKey, resolveActiveBaseline, type ProjectBaseline } from "@/lib/project-control-baseline";
import {
  NO_EARNED_LINE_FILTERS,
  buildEvmCurve,
  buildEvmFigures,
  buildEvmSnapshot,
  computeEarnedValue,
  evmCautions,
  evmVerdicts,
  expectedRiskCost,
  positionFromSnapshot,
  positionPlanned,
  positionToday,
  positionUnread,
  readAsOf,
  riskNote,
  savedMonthRows,
  unverifiedValue,
  type EarnedLineFilters,
} from "@/lib/project-control-earned-value";
import {
  actualCostSheet,
  earnedValueSheets,
  exportFileName,
  savedMonthsSheet,
} from "@/lib/project-control-export";
import { measureProgress } from "@/lib/project-control-measurement";
import { exportWorkbook } from "@/lib/report-excel";

const TITLE = "Earned value";

type Section = "lines" | "costs" | "months";

/** The cost form: whether it is open, and the month it opens at. */
function useCostForm() {
  const [isOpen, setIsOpen] = useState(false);
  const [periodKey, setPeriodKey] = useState<string>();
  const record = (month?: string) => {
    setPeriodKey(month);
    setIsOpen(true);
  };
  return { record, form: { open: isOpen, periodKey, onOpenChange: setIsOpen } };
}

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

export function EarnedValueView({ data, today }: { data: EarnedValueData; today: string }) {
  const active = resolveActiveBaseline(data.baselines);
  return active ? (
    <Measured active={active} data={data} today={today} />
  ) : (
    <WithoutPlan data={data} today={today} />
  );
}

/** Nothing to measure against yet. Costs can still be recorded, so none are missing once there is. */
function WithoutPlan({ data, today }: { data: EarnedValueData; today: string }) {
  const { project, rights } = data;
  const mappingId = project?.mappingId ?? "";
  const { record, form } = useCostForm();

  const draft = data.baselines.filter((baseline) => baseline.status === "Draft").at(-1);
  return (
    <PlanPage
      title={TITLE}
      icon={LineChartIcon}
      project={project}
      actions={
        rights.recordCost ? (
          <Button type="button" onClick={() => record()}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Record cost
          </Button>
        ) : null
      }
    >
      <PmStateCard
        icon={Layers}
        title="No plan is in force"
        text={
          draft
            ? `Earned value holds the work done against an approved baseline. “${draft.label || draft.type}” is still a draft.`
            : "Earned value holds the work done against an approved baseline, and this project has none yet."
        }
        action={
          rights.viewBaselines ? (
            <Button asChild variant="outline">
              <Link href={controlsHref("baseline", mappingId, { baseline: draft?.id ?? null })}>
                {draft ? "Open the draft" : "Go to Baseline"}
              </Link>
            </Button>
          ) : undefined
        }
      />
      <section aria-label="Actual cost" className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-tight sm:text-base">Actual cost</h2>
        <CostRegister data={data} onRecord={record} />
      </section>
      <CostMonthDialog {...form} data={data} today={today} snapshotFor={() => null} />
    </PlanPage>
  );
}

function Measured({ active, data, today }: { active: ProjectBaseline; data: EarnedValueData; today: string }) {
  const { toast } = useToast();
  const { project, rights, readOn, settings, costs, snapshots, registers, risks, baselines } = data;
  const mappingId = project?.mappingId ?? "";
  const verifiedOnly = settings.closeOnVerifiedProgress;

  const [section, setSection] = useState<Section>("lines");
  const [filters, setFilters] = useState<EarnedLineFilters>(NO_EARNED_LINE_FILTERS);
  const { record, form } = useCostForm();
  const [isSavingMonth, setIsSavingMonth] = useState(false);

  /* Today's earned value; `null` when the registers could not be read. */
  const earned = useMemo(
    () =>
      registers
        ? computeEarnedValue(active, measureProgress(registers, settings, active.valueBasis ?? "budget"), readOn)
        : null,
    [active, readOn, registers, settings],
  );

  const askedFor = useSearchParams().get("asof") ?? "";
  const asOf = useMemo(() => readAsOf(askedFor, snapshots, readOn), [askedFor, readOn, snapshots]);
  const position = useMemo(() => {
    if (asOf.source === "saved") {
      const measuredAgainst = baselines.find((baseline) => baseline.id === asOf.snapshot.baselineId) ?? null;
      return positionFromSnapshot(asOf.snapshot, measuredAgainst, costs, verifiedOnly);
    }
    if (asOf.source === "plan") return positionPlanned(active, asOf.date, readOn, costs);
    return earned ? positionToday(active, earned, costs) : positionUnread(active, readOn, costs);
  }, [active, asOf, baselines, costs, earned, readOn, verifiedOnly]);
  const figures = useMemo(() => buildEvmFigures(position), [position]);
  const curve = useMemo(
    () =>
      buildEvmCurve({
        lines: active.lines,
        snapshots,
        costs,
        today: readOn,
        earnedToday: earned?.ev,
        verifiedOnly,
      }),
    [active, costs, earned, readOn, snapshots, verifiedOnly],
  );

  const isToday = asOf.source === "today";
  const against =
    asOf.source === "saved"
      ? { id: asOf.snapshot.baselineId, name: asOf.snapshot.baselineLabel || "a baseline since deleted" }
      : { id: active.id, name: active.label || active.type };
  const showAsOf = (value: string) => replaceQuery({ asof: value || null });

  const showLines = (show: EarnedLineFilters["show"]) => {
    setSection("lines");
    setFilters({ ...NO_EARNED_LINE_FILTERS, show });
    scrollTo("earned-value-detail");
  };

  /* What to notice, and what can be done about each. */
  const actionFor = (key: string): PlanNote["action"] => {
    if ((key === "cost-gaps" || key === "cost-lanes") && rights.recordCost) {
      return <NoteButton onClick={() => record()}>Record cost</NoteButton>;
    }
    if (key === "unmeasured") return <NoteButton onClick={() => showLines("unmeasured")}>Show them</NoteButton>;
    if (key === "uncertified") return <NoteButton onClick={() => showLines("waiting")}>Show them</NoteButton>;
    if (key === "risk") {
      return (
        <Button asChild variant="outline" size="sm" className="min-h-9">
          <Link href={controlsHref("risks", mappingId)}>Open risks</Link>
        </Button>
      );
    }
    return undefined;
  };
  const allowance = isToday && risks ? riskNote(expectedRiskCost(risks, settings)) : null;
  const notes: PlanNote[] = [
    ...evmVerdicts(figures, settings),
    ...(allowance ? [allowance] : []),
    ...evmCautions({
      position,
      earned: isToday ? earned : null,
      costs,
      valueBasis: asOf.source === "saved" ? asOf.snapshot.valueBasis : (active.valueBasis ?? "budget"),
    }),
  ].map((note) => ({ ...note, action: actionFor(note.key) }));
  if (asOf.source === "plan") {
    const { savedPeriod } = asOf;
    notes.unshift(
      savedPeriod
        ? {
            key: "saved",
            tone: "info",
            title: `${formatPeriodKey(savedPeriod)} was saved`,
            detail: "Its earned value is known for the day it was saved on.",
            action: <NoteButton onClick={() => showAsOf(savedPeriod)}>Show it</NoteButton>,
          }
        : {
            key: "plan-only",
            tone: "info",
            title: "Only the plan is known for this date",
            detail:
              asOf.date > readOn
                ? "Work done and cost are known up to today."
                : "The registers say what is done today, so earned value is known for today and for each month that was saved.",
          },
    );
  }

  const exportAll = async () => {
    try {
      await exportWorkbook(exportFileName(project?.name ?? "", TITLE, position.asOfDate), [
        ...earnedValueSheets({ position, figures, lines: isToday ? (earned?.lines ?? []) : [], curve }),
        ...(snapshots.length ? [savedMonthsSheet(savedMonthRows(snapshots, costs, verifiedOnly))] : []),
        ...(costs.length ? [actualCostSheet(costs)] : []),
      ]);
    } catch (error) {
      console.error("Earned value export failed:", error);
      toast({ title: "The file could not be made", description: "Please try again.", variant: "destructive" });
    }
  };

  const menu: PlanMenuItem[] = [
    ...(rights.recordCost
      ? [{ key: "month", label: "Save a month’s figures", icon: CalendarCheck, onSelect: () => setIsSavingMonth(true) }]
      : []),
    { key: "export", label: "Export to Excel", icon: Download, onSelect: () => void exportAll() },
    { key: "reload", label: "Read the registers again", icon: RefreshCw, onSelect: data.reload },
    ...(rights.viewRules
      ? [
          {
            key: "rules",
            label: "Earned value rules",
            icon: SlidersHorizontal,
            href: controlsHref("settings/earned-value", mappingId),
          },
        ]
      : []),
  ];

  const snapshotFor = (periodKey: string) => (earned ? buildEvmSnapshot(periodKey, active, earned) : null);

  return (
    <PlanPage
      title={TITLE}
      icon={LineChartIcon}
      project={project}
      actions={
        <>
          {rights.recordCost ? (
            <Button type="button" onClick={() => record()}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Record cost
            </Button>
          ) : null}
          <PlanMenu items={menu} />
        </>
      }
    >
      {data.hasFailed ? (
        <PmLoadError
          message="The latest figures could not be loaded. What is below may be out of date."
          onRetry={data.reload}
          retrying={data.isReloading}
        />
      ) : !registers ? (
        <PmLoadError
          message="The registers that record progress could not be read, so there is no earned value. The plan and the costs are still shown."
          onRetry={data.reload}
          retrying={data.isReloading}
        />
      ) : data.isReloading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Reading the registers again. The figures below are from the last time.
        </p>
      ) : null}

      <AsOfBar
        asOf={asOf}
        snapshots={snapshots}
        readOn={readOn}
        baselineName={against.name}
        baselineHref={
          rights.viewBaselines && baselines.some((baseline) => baseline.id === against.id)
            ? controlsHref("baseline", mappingId, { baseline: against.id })
            : undefined
        }
        onChange={showAsOf}
      />
      <EarnedValueFigures
        position={position}
        figures={figures}
        settings={settings}
        unverified={isToday && earned ? unverifiedValue(earned) : 0}
      />
      <PlanNotes title="What to notice" notes={notes} />
      <EarnedValueChart curve={curve} today={readOn} verifiedOnly={verifiedOnly} />
      <EarnedValueByScope position={position} figures={figures} />

      <section id="earned-value-detail" aria-label="Where the figures come from" className="scroll-mt-32 space-y-3">
        <Segmented<Section>
          label="Show"
          value={section}
          onChange={setSection}
          className="sm:w-fit"
          options={[
            { value: "lines", label: "By line", count: isToday && earned ? earned.lines.length : undefined },
            { value: "costs", label: "Actual cost", count: costs.length },
            { value: "months", label: "Saved months", count: snapshots.length },
          ]}
        />
        {section === "lines" ? (
          <EarnedValueByLine
            lines={isToday ? (earned?.lines ?? null) : null}
            filters={filters}
            onFilters={setFilters}
            empty={
              isToday ? (
                <PmEmptyState
                  icon={ListTree}
                  title="The lines are not known"
                  description="The registers that record progress could not be read."
                />
              ) : (
                <PmEmptyState
                  icon={ListTree}
                  title="The lines are known for today only"
                  description="A saved month keeps its totals by scope, and no other date has earned value."
                  action={
                    <Button type="button" variant="outline" onClick={() => showAsOf("")}>
                      Show today
                    </Button>
                  }
                />
              )
            }
          />
        ) : section === "costs" ? (
          <CostRegister data={data} onRecord={record} />
        ) : (
          <SavedMonths
            data={data}
            onSave={() => setIsSavingMonth(true)}
            onShow={(periodKey) => {
              showAsOf(periodKey);
              scrollTo(AS_OF_BAR_ID);
            }}
          />
        )}
      </section>

      <CostMonthDialog {...form} data={data} today={today} snapshotFor={snapshotFor} />
      <SaveMonthDialog
        open={isSavingMonth}
        data={data}
        today={today}
        snapshotFor={snapshotFor}
        onOpenChange={setIsSavingMonth}
      />
    </PlanPage>
  );
}

function NoteButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={onClick}>
      {children}
    </Button>
  );
}
