"use client";

/**
 * The Project Controls dashboard's cards, one question each: where the risks sit, whether more is
 * raised than closed, how long issues and NCRs have waited, where the milestones are, how safe the
 * site has been, and where the money at risk is.
 *
 * Each is given the records of the registers in use. The sums are in
 * `project-management-controls-dashboard.ts`, the drawing in `dashboard-charts.tsx`.
 */

import { useState } from "react";
import { CalendarRange, Flag, Grid3x3, HardHat, Hourglass, IndianRupee } from "lucide-react";
import { controlsHref, countRecords, formatDay } from "@/components/project-management/controls/controls-ui";
import {
  BarList,
  ChartCard,
  ChartEmpty,
  ChartFact,
  ChartFacts,
  ColumnChart,
  Legend,
  PartsBar,
  type ChartColours,
} from "@/components/project-management/controls/dashboard-charts";
import { RiskBandList, RiskMatrix } from "@/components/project-management/controls/risk-matrix";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  CONTROL_REGISTERS,
  isControlClosed,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlsSettings,
} from "@/lib/project-management-controls";
import {
  AGE_BUCKETS,
  exposureByCategory,
  milestoneStates,
  monthLabel,
  oldestOpenDays,
  openByAge,
  raisedAndClosedByMonth,
  safetyPicture,
  type SafetySince,
} from "@/lib/project-management-controls-dashboard";
import { milestoneFigures, riskBandTotals, riskMatrix } from "@/lib/project-management-controls-register";

interface CardProps {
  records: readonly ControlRecord[];
  className?: string;
}

const count = (value: number) => value.toLocaleString("en-IN");
const days = (value: number) => `${count(value)} day${value === 1 ? "" : "s"}`;

/* ── Risks ──────────────────────────────────────────────────────────────────────────────────── */

/** Open risks on the matrix; a cell or a band opens the register on exactly those. */
export function RiskMatrixCard({
  records,
  settings,
  mappingId,
  className,
}: CardProps & { settings: ControlsSettings; mappingId: string }) {
  const open = records.filter((record) => record.register === "risks" && !isControlClosed(record));
  return (
    <ChartCard
      icon={Grid3x3}
      title="Risk matrix"
      info="Open risks by how likely each one is and how much harm it would do. Choose a cell or a level to list its risks."
      className={className}
    >
      {open.length === 0 ? (
        <ChartEmpty>No open risks.</ChartEmpty>
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 lg:grid-cols-[minmax(0,1fr)_14rem] xl:grid-cols-1">
          <RiskMatrix
            matrix={riskMatrix(open)}
            caption="Open risks by probability and impact"
            hrefFor={({ probability, impact }) => controlsHref("risks", mappingId, { cell: `${probability}-${impact}` })}
          />
          <RiskBandList
            totals={riskBandTotals(open)}
            showExposure={settings.registers.risks.fieldModes.costExposure !== "hidden"}
            hrefFor={(band) => controlsHref("risks", mappingId, { level: band })}
            className="lg:grid-cols-1 xl:grid-cols-2"
          />
        </div>
      )}
    </ChartCard>
  );
}

/** What the open risks would cost, by category. */
export function ExposureCard({ records, colours, className }: CardProps & { colours: ChartColours }) {
  const rows = exposureByCategory(records);
  const risks = (amount: number) => countRecords("risks", amount);
  return (
    <ChartCard
      icon={IndianRupee}
      title="Cost exposure by category"
      info="What the open risks would cost if every one of them happened, before any mitigation."
      table={
        rows.length
          ? {
              head: ["Category", "Open risks", "Cost exposure"],
              rows: rows.map((row) => ({ key: row.label, cells: [row.label, count(row.risks), formatINR(row.amount)] })),
            }
          : undefined
      }
      className={className}
    >
      {rows.length ? (
        <BarList
          label="Cost exposure by category"
          rows={rows.map((row) => ({
            key: row.label,
            label: row.label,
            value: row.amount,
            text: formatINRCompact(row.amount),
            full: `${row.label}: ${formatINR(row.amount)} across ${risks(row.risks)}`,
            colour: colours.amount,
          }))}
        />
      ) : (
        <ChartEmpty>No open risk has a cost written against it.</ChartEmpty>
      )}
    </ChartCard>
  );
}

/* ── Raised and closed ──────────────────────────────────────────────────────────────────────── */

const MONTHS = 12;

/** Whether the registers are being worked down: what was raised and what was closed, month by month. */
export function FlowCard({
  records,
  registers,
  today,
  colours,
  className,
}: CardProps & {
  /** The registers in use, milestones aside. */
  registers: readonly ControlRegisterKey[];
  today: string;
  colours: ChartColours;
}) {
  const [choice, setChoice] = useState<string>("all");
  const picked = registers.find((key) => key === choice);
  const months = raisedAndClosedByMonth(
    records.filter((record) => (picked ? record.register === picked : registers.includes(record.register))),
    today,
    MONTHS,
  );
  const raised = months.reduce((sum, month) => sum + month.raised, 0);
  const closed = months.reduce((sum, month) => sum + month.closed, 0);
  const change = raised - closed;
  const hasAny = raised + closed > 0;
  return (
    <ChartCard
      icon={CalendarRange}
      title="Raised and closed by month"
      info={
        <>
          The last {MONTHS} months. A record counts as raised on the date given on it, or the day it was entered. Milestones are planned rather
          than raised, so they are left out.
        </>
      }
      table={
        hasAny
          ? {
              head: ["Month", "Raised", "Closed"],
              rows: months.map((month) => ({
                key: month.key,
                cells: [monthLabel(month.key, true), count(month.raised), count(month.closed)],
              })),
            }
          : undefined
      }
      controls={
        registers.length > 1 ? (
          <Select value={picked ?? "all"} onValueChange={setChoice}>
            <SelectTrigger aria-label="Register" className="text-left sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All registers</SelectItem>
              {registers.map((key) => (
                <SelectItem key={key} value={key}>
                  {CONTROL_REGISTERS[key].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : undefined
      }
      className={className}
    >
      {hasAny ? (
        <>
          <ColumnChart
            label="Raised and closed by month"
            series={[
              { key: "raised", label: "Raised", say: (value) => `${count(value)} raised`, colour: colours.raised },
              { key: "closed", label: "Closed", say: (value) => `${count(value)} closed`, colour: colours.closed },
            ]}
            groups={months.map((month) => ({
              key: month.key,
              label: monthLabel(month.key),
              full: monthLabel(month.key, true),
              values: [month.raised, month.closed],
            }))}
          />
          <ChartFacts>
            <ChartFact label="Raised" value={count(raised)} detail={`in ${MONTHS} months`} />
            <ChartFact label="Closed" value={count(closed)} detail={`in ${MONTHS} months`} />
            <ChartFact
              label="Open now"
              value={change === 0 ? "No change" : `${count(Math.abs(change))} ${change > 0 ? "more" : "fewer"}`}
              detail="than a year ago"
              tone={change < 0 ? "good" : undefined}
            />
          </ChartFacts>
        </>
      ) : (
        <ChartEmpty>Nothing was raised or closed in the last {MONTHS} months.</ChartEmpty>
      )}
    </ChartCard>
  );
}

/* ── Issues and NCRs waiting ────────────────────────────────────────────────────────────────── */

const AGED = ["issues", "ncr"] as const;
const AGED_LABELS = { issues: "Issues", ncr: "NCRs" } as const;

/** How long what is open has been open. */
export function AgeingCard({
  records,
  registers,
  today,
  colours,
  className,
}: CardProps & { registers: readonly ControlRegisterKey[]; today: string; colours: ChartColours }) {
  const shown = AGED.filter((key) => registers.includes(key));
  const ages = shown.map((key) => openByAge(records, key, today));
  const hasAny = ages.some((counts) => counts.some((value) => value > 0));
  const title = `Age of open ${shown.map((key) => (key === "ncr" ? "NCRs" : "issues")).join(" and ")}`;
  return (
    <ChartCard
      icon={Hourglass}
      title={title}
      info="How many days each open one has waited, counted from the day it was raised or found."
      table={
        hasAny
          ? {
              head: ["Open for", ...shown.map((key) => AGED_LABELS[key])],
              rows: AGE_BUCKETS.map((bucket, index) => ({
                key: bucket.key,
                cells: [bucket.label, ...ages.map((counts) => count(counts[index]!))],
              })),
            }
          : undefined
      }
      className={className}
    >
      {hasAny ? (
        <>
          <ColumnChart
            label={title}
            showValues
            series={shown.map((key) => ({ key, label: AGED_LABELS[key], say: (value) => countRecords(key, value), colour: colours[key] }))}
            groups={AGE_BUCKETS.map((bucket, index) => ({
              key: bucket.key,
              label: bucket.label,
              full: bucket.label,
              values: ages.map((counts) => counts[index]!),
            }))}
          />
          <ChartFacts>
            {shown.map((key) => {
              const oldest = oldestOpenDays(records, [key], today);
              return <ChartFact key={key} label={key === "ncr" ? "Oldest NCR" : "Oldest issue"} value={oldest === null ? "None open" : days(oldest)} />;
            })}
          </ChartFacts>
        </>
      ) : (
        <ChartEmpty>No open {shown.map((key) => (key === "ncr" ? "NCRs" : "issues")).join(" or ")}.</ChartEmpty>
      )}
    </ChartCard>
  );
}

/* ── Milestones ─────────────────────────────────────────────────────────────────────────────── */

/** Where the milestones stand, and how far their dates have moved. */
export function MilestonesCard({
  records,
  today,
  dueSoonDays,
  colours,
  className,
}: CardProps & { today: string; dueSoonDays: number; colours: ChartColours }) {
  const states = milestoneStates(records, today, dueSoonDays);
  const { averageSlip, measured, worst, achieved, onTime } = milestoneFigures(records);
  const slip = averageSlip === null ? "—" : averageSlip === 0 ? "None" : `${days(Math.abs(averageSlip))} ${averageSlip > 0 ? "late" : "early"}`;
  return (
    <ChartCard
      icon={Flag}
      title="Milestones"
      info="A milestone past its expected date and not achieved counts as overdue, whatever its status says. Slip is counted from the baseline date."
      className={className}
    >
      {states.some((state) => state.count > 0) ? (
        <>
          <PartsBar parts={states.map((state) => ({ key: state.state, label: state.state, count: state.count, colour: colours[state.state] }))} />
          <ChartFacts>
            <ChartFact
              label="Average slip"
              value={slip}
              detail={measured ? `over ${count(measured)} with a new date` : "no new dates given yet"}
              tone={averageSlip !== null && averageSlip > 0 ? "danger" : undefined}
            />
            <ChartFact
              label="Running latest"
              value={worst ? `${days(worst.days)} late` : "None"}
              detail={worst ? worst.number : "none is late"}
              tone={worst ? "danger" : undefined}
            />
            <ChartFact
              label="Achieved on time"
              value={achieved ? `${count(onTime)} of ${count(achieved)}` : "—"}
              detail={achieved ? undefined : "none achieved yet"}
            />
          </ChartFacts>
        </>
      ) : (
        <ChartEmpty>No milestones recorded yet.</ChartEmpty>
      )}
    </ChartCard>
  );
}

/* ── Safety ─────────────────────────────────────────────────────────────────────────────────── */

/** Days since the last event of a kind, or that there has been none for as long as records go back. */
function SinceFact({ label, since, daysRecorded }: { label: string; since: SafetySince; daysRecorded: number | null }) {
  if (since.daysSince !== null) {
    return <ChartFact label={label} value={days(since.daysSince)} detail={`last on ${formatDay(since.last)}`} />;
  }
  return since.count > 0 ? (
    <ChartFact label={label} value="—" detail="the date recorded is still to come" />
  ) : (
    <ChartFact label={label} value="None" detail={daysRecorded === null ? undefined : `in ${days(daysRecorded)} of records`} tone="good" />
  );
}

/** Days without injury, and what kinds of event the site has reported. */
export function SafetyCard({
  records,
  settings,
  today,
  colours,
  className,
}: CardProps & { settings: ControlsSettings; today: string; colours: ChartColours }) {
  const { total, byType, lostTime, injury, lostDays, daysRecorded } = safetyPicture(records, today);
  return (
    <ChartCard
      icon={HardHat}
      title="Safety"
      info="Every event recorded, open or closed. Lost time means a lost time injury or a fatality."
      className={className}
    >
      {total === 0 ? (
        <ChartEmpty>No safety events recorded yet.</ChartEmpty>
      ) : (
        <>
          <Legend
            entries={[
              { key: "hurt", label: "Somebody hurt", colour: colours.hurt },
              { key: "seen", label: "Nobody hurt", colour: colours.seen },
            ]}
            className="mb-3"
          />
          <BarList
            label="Safety events by type, most serious first"
            rows={[...byType].reverse().map((row) => ({
              key: row.type,
              label: row.type,
              value: row.count,
              text: count(row.count),
              colour: row.isInjury ? colours.hurt : colours.seen,
            }))}
          />
          <ChartFacts>
            <SinceFact label="Since lost time" since={lostTime} daysRecorded={daysRecorded} />
            <SinceFact label="Since anybody was hurt" since={injury} daysRecorded={daysRecorded} />
            {settings.registers.safety.fieldModes.lostDays === "hidden" ? null : <ChartFact label="Work lost" value={days(lostDays)} />}
          </ChartFacts>
        </>
      )}
    </ChartCard>
  );
}
