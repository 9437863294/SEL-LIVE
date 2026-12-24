"use client";

/**
 * The BOQ dashboard's two charts: what each scope is worth against its budget, and where the value
 * sits. Both come from the figures the page has already read, and both can be shown as a table.
 */

import { useMemo, useState } from "react";
import { Layers, Scale } from "lucide-react";
import {
  BarList,
  ChartCard,
  ChartEmpty,
  ChartFact,
  ChartFacts,
  Legend,
  useChartColours,
} from "@/components/project-management/controls/dashboard-charts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  SCOPE_LANES,
  boqGroupColumns,
  boqMargin,
  classifyBoqLines,
  groupBoqValue,
  type BoqClass,
  type BoqGroupColumn,
  type BoqLine,
  type BoqSummary,
  type ScopeLane,
} from "@/lib/project-management-boq-dashboard";

const SCOPE_NAMES: Record<ScopeLane, string> = {
  supply: "Supply",
  civil: "Civil",
  erection: "Erection",
  other: "Other scope",
};

const count = (value: number) => value.toLocaleString("en-IN");
const linesText = (value: number) => `${count(value)} ${value === 1 ? "line" : "lines"}`;
const pct = (value: number) => `${value.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
const share = (part: number, whole: number) => (whole > 0 ? pct((part / whole) * 100) : "0%");

function Bar({ value, top, colour, text }: { value: number; top: number; colour: string; text: string }) {
  return (
    <span className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3">
      <span className="h-3 rounded bg-muted/70" aria-hidden="true">
        {value > 0 ? (
          <span
            className="block h-full rounded"
            style={{ width: `max(3px, ${(value / top) * 100}%)`, backgroundColor: colour }}
          />
        ) : null}
      </span>
      <span className="text-right text-[13px] font-semibold leading-4 tabular-nums">{text}</span>
    </span>
  );
}

export function BoqScopeChart({ summary }: { summary: BoqSummary }) {
  const colours = useChartColours();
  const lanes = SCOPE_LANES.filter((lane) => summary.byScope[lane].lines > 0);
  const hasBudget = summary.budgeted > 0;
  const top = Math.max(1, ...lanes.flatMap((lane) => [summary.byScope[lane].value, summary.byScope[lane].budget]));
  const margin = boqMargin({ budgetedValue: summary.budgetedValue, budget: summary.budgetValue });
  const unbudgeted = summary.lines - summary.budgeted;

  return (
    <ChartCard
      icon={Scale}
      title={hasBudget ? "Value against budget, by scope" : "Value by scope"}
      info={
        <>
          A line belongs to the scope in its Scope 2 column. Other scope counts lines whose Scope 2 is blank or names
          something else. The margin compares the budget only with the lines that have one.
        </>
      }
      table={{
        head: hasBudget ? ["Scope", "Lines", "Value", "Budget", "Margin"] : ["Scope", "Lines", "Value"],
        rows: lanes.map((lane) => {
          const figures = summary.byScope[lane];
          const left = boqMargin(figures);
          return {
            key: lane,
            cells: [
              SCOPE_NAMES[lane],
              count(figures.lines),
              formatINRCompact(figures.value),
              ...(hasBudget
                ? [figures.budget > 0 ? formatINRCompact(figures.budget) : "—", left?.pct == null ? "—" : pct(left.pct)]
                : []),
            ],
          };
        }),
      }}
    >
      {hasBudget ? (
        <Legend
          className="mb-3"
          entries={[
            { key: "value", label: "BOQ value", colour: colours.raised },
            { key: "budget", label: "Budget", colour: colours.closed },
          ]}
        />
      ) : null}
      <ul aria-label="BOQ value by scope" className="space-y-4">
        {lanes.map((lane) => {
          const { lines, value, budget } = summary.byScope[lane];
          return (
            <li
              key={lane}
              title={`${SCOPE_NAMES[lane]}: ${formatINR(value)}${budget > 0 ? `, budget ${formatINR(budget)}` : ""}`}
              className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:items-center"
            >
              <span className="flex items-baseline gap-x-2 text-[13px] sm:block">
                <span className="font-medium sm:block">{SCOPE_NAMES[lane]}</span>
                <span className="text-xs text-muted-foreground sm:block">{linesText(lines)}</span>
              </span>
              <span className="space-y-0.5">
                <span className="sr-only">BOQ value</span>
                <Bar value={value} top={top} colour={colours.raised} text={formatINRCompact(value)} />
                {hasBudget ? (
                  <>
                    <span className="sr-only">Budget</span>
                    <Bar
                      value={budget}
                      top={top}
                      colour={colours.closed}
                      text={budget > 0 ? formatINRCompact(budget) : "None"}
                    />
                  </>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <ChartFacts>
        {margin ? (
          <ChartFact
            label="Margin"
            value={formatINRCompact(margin.amount)}
            detail={margin.pct === null ? undefined : `${pct(margin.pct)} of the value of the budgeted lines`}
            tone={margin.amount < 0 ? "danger" : undefined}
          />
        ) : null}
        {unbudgeted > 0 ? (
          <ChartFact label="Without a budget" value={count(unbudgeted)} detail={`of ${linesText(summary.lines)}`} />
        ) : null}
      </ChartFacts>
    </ChartCard>
  );
}

const CLASS_NAMES: Record<BoqClass, string> = { A: "A: the first 80%", B: "B: the next 15%", C: "C: the last 5%" };

export function BoqValueChart({
  lines,
  columnNames,
}: {
  lines: readonly BoqLine[];
  /** What Settings › BOQ calls the columns, where that differs from their own name. */
  columnNames: Readonly<Record<string, string>>;
}) {
  const colours = useChartColours();
  const columns = useMemo(() => boqGroupColumns(lines), [lines]);
  const classes = useMemo(() => classifyBoqLines(lines), [lines]);
  const [chosen, setChosen] = useState<BoqGroupColumn | "size" | null>(null);
  const by = chosen ?? columns[0] ?? "size";
  const total = lines.reduce((sum, { value }) => sum + value, 0);
  const groups = useMemo(() => (by === "size" ? [] : groupBoqValue(lines, by)), [by, lines]);
  const nameOf = (column: BoqGroupColumn) => columnNames[column] || column;

  const controls = columns.length ? (
    <Select value={by} onValueChange={(value) => setChosen(value as BoqGroupColumn | "size")}>
      <SelectTrigger className="h-10 w-full text-left sm:w-60" aria-label="Split the value by">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {columns.map((column) => (
          <SelectItem key={column} value={column}>
            By {nameOf(column)}
          </SelectItem>
        ))}
        <SelectItem value="size">By size of line</SelectItem>
      </SelectContent>
    </Select>
  ) : undefined;

  if (!classes) {
    return (
      <ChartCard icon={Layers} title="Where the value sits">
        <ChartEmpty>No line has a value yet. Add a rate or a total amount to see where the value sits.</ChartEmpty>
      </ChartCard>
    );
  }

  const isSize = by === "size";
  return (
    <ChartCard
      icon={Layers}
      title="Where the value sits"
      info={
        isSize
          ? "The lines, largest first: A holds the first 80% of the BOQ value, B the next 15% and C the last 5%. The bars count lines. Watching the few in A closely covers most of the money."
          : `BOQ value by ${nameOf(by)}. Lines with nothing in that column are under Not set.`
      }
      controls={controls}
      table={
        isSize
          ? {
              head: ["Lines by value", "Lines", "Value", "Share"],
              rows: classes.map((each) => ({
                key: each.key,
                cells: [CLASS_NAMES[each.key], count(each.lines), formatINRCompact(each.value), share(each.value, total)],
              })),
            }
          : {
              head: [nameOf(by), "Lines", "Value", "Share"],
              rows: groups.map((group) => ({
                key: group.key,
                cells: [group.label, count(group.lines), formatINRCompact(group.value), share(group.value, total)],
              })),
            }
      }
    >
      {isSize ? (
        <>
          <BarList
            label="Lines by how much of the value they hold"
            rows={classes.map((each) => ({
              key: each.key,
              label: CLASS_NAMES[each.key],
              value: each.lines,
              text: linesText(each.lines),
              full: `${CLASS_NAMES[each.key]}: ${linesText(each.lines)}, ${formatINR(each.value)}`,
              colour: colours.amount,
            }))}
          />
          <ChartFacts>
            <ChartFact
              label="In A"
              value={linesText(classes[0].lines)}
              detail={`${share(classes[0].value, total)} of the value, out of ${linesText(lines.length)}`}
            />
          </ChartFacts>
        </>
      ) : (
        <BarList
          label={`BOQ value by ${nameOf(by)}`}
          rows={groups.map((group) => ({
            key: group.key,
            label: group.label,
            value: group.value,
            text: formatINRCompact(group.value),
            full: `${group.label}: ${formatINR(group.value)}, ${linesText(group.lines)}, ${share(group.value, total)} of the value`,
            colour: colours.amount,
          }))}
        />
      )}
    </ChartCard>
  );
}
