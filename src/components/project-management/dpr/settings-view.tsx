"use client";

/**
 * Daily Progress settings — the per-project rules the planning engine and the checks read, after
 * the user's mock-up (`sel-dpr-register-log-settings`): a rose headline band carrying Reset and
 * Save, then one tab per part (the user, 2026-11-27: "keep all this part with separated tab wise")
 * — Recording schedule, Working calendar, Limits, Lists, and BOQ data (read from the register).
 * The tabs share one form and one save: switching tabs keeps what was typed, a tab with unsaved
 * changes carries an amber dot, one a save was refused for a red dot, and a refused save opens the
 * first tab that needs fixing. The page keeps the open tab in the address (`?tab=`).
 *
 * Everything here is stored in one document, `projects/{globalProjectId}/dprSettings/config`, and
 * read through `sanitizeDprSettings`, so a missing or partial document still yields settings every
 * screen can rely on. The defaults (every day working, no tolerance) reproduce how figures were
 * worked out before this page existed, so nothing moves until someone changes a value here.
 *
 * The view takes everything as props — the page only resolves the project and the permissions — so
 * it can be rendered with fabricated data. With no project id the save does nothing.
 */

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Clock,
  Columns3,
  HardHat,
  CloudSun,
  Database,
  Hash,
  History,
  Info,
  ListChecks,
  Loader2,
  Lock,
  Percent,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  SlidersHorizontal,
  TrendingUp,
  Truck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  DPR_PERMISSION_RESOURCE,
  DPR_SCOPES,
  parseIsoDate,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  DPR_SETTINGS_COLLECTION,
  DPR_SETTINGS_DOC_ID,
  DPR_WEEKDAYS,
  dprProjectDates,
  readDprBoqRate,
  sanitizeDprSettings,
  type DprHoliday,
  type DprPastPeriods,
  type DprRateBasis,
  type DprSiteProjections,
  type DprSettings,
} from "@/lib/project-management-dpr-plan";
import {
  DPR_DEFAULT_WEEKLY_DAY,
  DPR_RECORDING_FREQUENCIES,
  DPR_RECORDING_FREQUENCY_LABELS,
  describeDprSchedule,
  dprScopeScheduleOf,
  type DprRecordingFrequency,
  type DprRecordingSchedule,
} from "@/lib/project-management-dpr-schedule";
import type { DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import {
  DPR_TABS,
  DprFieldLabel,
  DprMessages,
  DprPageShell,
  dprHref,
  formatDisplayDate,
} from "@/components/project-management/dpr/dpr-shell";
import {
  DPR_HERO_PRIMARY,
  DPR_HERO_SECONDARY,
  DprReportsHero,
} from "@/components/project-management/dpr/reports-hero";
import { DprReportCard, DprReportPill } from "@/components/project-management/dpr/reports-parts";
import {
  DprLimitTile,
  DprListEditor,
  DprScheduleDayToggles,
  DprSettingsBlock,
  DprTag,
  DprWeekdayToggles,
  type DprLimitTone,
  type DprListTone,
} from "@/components/project-management/dpr/settings-parts";
import { DprColumnSettings } from "@/components/project-management/dpr/settings-columns";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export interface DprSettingsUser {
  id: string;
  name?: string;
  email?: string;
}

const SETTINGS_TAB = DPR_TABS.find((tab) => tab.key === "settings")!;

/** The page's tabs, one per part of the settings. */
export type DprSettingsArea = "schedule" | "calendar" | "limits" | "lists" | "boq" | "site" | "columns";

export const DPR_SETTINGS_AREAS: ReadonlyArray<{
  id: DprSettingsArea;
  label: string;
  /** The word shown on a phone, so the strip stays short. */
  short: string;
  icon: LucideIcon;
}> = [
  { id: "schedule", label: "Recording schedule", short: "Schedule", icon: CalendarClock },
  { id: "calendar", label: "Working calendar", short: "Calendar", icon: CalendarDays },
  { id: "limits", label: "Limits", short: "Limits", icon: SlidersHorizontal },
  { id: "lists", label: "Lists", short: "Lists", icon: ListChecks },
  { id: "boq", label: "BOQ data", short: "BOQ", icon: Database },
  { id: "site", label: "Site progress", short: "Site", icon: HardHat },
  { id: "columns", label: "Columns", short: "Columns", icon: Columns3 },
];

export const isDprSettingsArea = (value: string | null | undefined): value is DprSettingsArea =>
  DPR_SETTINGS_AREAS.some((area) => area.id === value);

const AREA_LABEL = Object.fromEntries(DPR_SETTINGS_AREAS.map((area) => [area.id, area.label])) as Record<
  DprSettingsArea,
  string
>;

/** The stored settings each tab edits — what its "unsaved" dot compares. BOQ data only reads the register. */
const AREA_FIELDS: Record<DprSettingsArea, ReadonlyArray<keyof DprSettings>> = {
  schedule: ["recordingSchedule"],
  calendar: ["weeklyOff", "holidays", "startDate", "endDate"],
  limits: ["tolerancePct", "backdateDays", "shiftHours", "spikeMultiple", "pastPeriods"],
  lists: ["weatherOptions", "units", "wholeNumberUnits", "trades", "equipmentTypes"],
  boq: ["rateBasis"],
  site: ["siteProjections"],
  columns: ["hiddenColumns"],
};

/** The form as typed. Numbers stay text so a half-typed "0." is not clamped under the cursor. */
interface SettingsForm {
  weeklyOff: number[];
  holidays: DprHoliday[];
  startDate: string;
  endDate: string;
  tolerancePct: string;
  backdateDays: string;
  shiftHours: string;
  spikeMultiple: string;
  pastPeriods: DprPastPeriods;
  rateBasis: DprRateBasis;
  siteProjections: DprSiteProjections;
  hiddenColumns: Record<string, string[]>;
  units: string[];
  wholeNumberUnits: string[];
  weatherOptions: string[];
  trades: string[];
  equipmentTypes: string[];
  locations: string[];
  agencies: string[];
  recordingSchedule: DprRecordingSchedule;
}

const toForm = (settings: DprSettings): SettingsForm => ({
  weeklyOff: [...settings.weeklyOff],
  holidays: settings.holidays.map((holiday) => ({ ...holiday })),
  startDate: settings.startDate,
  endDate: settings.endDate,
  tolerancePct: String(settings.tolerancePct),
  backdateDays: String(settings.backdateDays),
  shiftHours: String(settings.shiftHours),
  spikeMultiple: String(settings.spikeMultiple),
  pastPeriods: settings.pastPeriods,
  rateBasis: settings.rateBasis,
  siteProjections: settings.siteProjections,
  hiddenColumns: Object.fromEntries(Object.entries(settings.hiddenColumns).map(([id, columns]) => [id, [...columns]])),
  units: [...settings.units],
  wholeNumberUnits: [...settings.wholeNumberUnits],
  weatherOptions: [...settings.weatherOptions],
  trades: [...settings.trades],
  equipmentTypes: [...settings.equipmentTypes],
  locations: [...settings.locations],
  agencies: [...settings.agencies],
  recordingSchedule: Object.fromEntries(
    DPR_SCOPES.map((scope) => {
      const schedule = dprScopeScheduleOf(settings.recordingSchedule, scope);
      return [scope, { frequency: schedule.frequency, weekdays: [...schedule.weekdays] }];
    }),
  ) as DprRecordingSchedule,
});

/** The stored shape. `sanitizeDprSettings` then clamps it, exactly as every reader does. */
const fromForm = (form: SettingsForm): DprSettings => sanitizeDprSettings(form);

const readTyped = (text: string): number | null => {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
};

/** A reason a save is refused, and the tab where it is fixed. */
interface SettingsIssue {
  area: DprSettingsArea;
  message: string;
}

/** What stops a save. Clamping would quietly change a figure, so out-of-range values are refused. */
function validateForm(
  form: SettingsForm,
  projectRecordDates: { startDate: string; endDate: string },
): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  const refuse = (area: DprSettingsArea, message: string) => issues.push({ area, message });
  if (form.weeklyOff.length >= 7) refuse("calendar", "Leave at least one working day in the week.");
  const dates = dprProjectDates(form, projectRecordDates);
  if (dates.startDate && dates.endDate && dates.endDate < dates.startDate) {
    refuse("calendar", "The project completion date cannot be before its start date.");
  }
  const number = (
    text: string,
    label: string,
    { min, max, whole = false }: { min: number; max: number; whole?: boolean },
  ) => {
    const value = readTyped(text);
    if (value === null || Number.isNaN(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
      refuse("limits", `${label} must be ${whole ? "a whole number " : ""}between ${min} and ${max}.`);
    }
  };
  number(form.tolerancePct, "Tolerance over BOQ quantity", { min: 0, max: 100 });
  number(form.backdateDays, "Backdating allowed", { min: 0, max: 365, whole: true });
  number(form.shiftHours, "Shift length", { min: 1, max: 24 });
  number(form.spikeMultiple, "The multiple of plan that is queried", { min: 1, max: 100 });
  if (form.weatherOptions.length === 0) refuse("lists", "Keep at least one weather option.");
  for (const scope of DPR_SCOPES) {
    const schedule = form.recordingSchedule[scope];
    if (!schedule || schedule.frequency === "daily") continue;
    if (schedule.weekdays.length === 0) {
      refuse("schedule", `${scope}: pick the day${schedule.frequency === "days" ? "s" : ""} its sheet is recorded on.`);
    } else if (schedule.weekdays.every((day) => form.weeklyOff.includes(day))) {
      refuse(
        "schedule",
        `${scope}: its recording day${schedule.weekdays.length === 1 ? " is a weekly off" : "s are all weekly offs"} — pick a working day.`,
      );
    }
  }
  return issues;
}

type LimitKey = "tolerancePct" | "backdateDays" | "shiftHours" | "spikeMultiple";

const LIMITS: ReadonlyArray<{
  key: LimitKey;
  label: string;
  unit: string;
  hint: string;
  tip: string;
  step: string;
  tone: DprLimitTone;
  icon: LucideIcon;
}> = [
  {
    key: "tolerancePct",
    label: "Tolerance over BOQ quantity",
    unit: "%",
    hint: "0 = no recording past the BOQ quantity.",
    tip: "How far cumulative work, or work still planned, may run past the BOQ quantity before it is refused. 0 means not past the BOQ quantity at all.",
    step: "any",
    tone: "rose",
    icon: Percent,
  },
  {
    key: "backdateDays",
    label: "Backdating allowed",
    unit: "days",
    hint: "How far back a sheet can be filed.",
    tip: "How many days back a sheet may be submitted. Older dates need someone with the DPR Reopen action.",
    step: "1",
    tone: "amber",
    icon: History,
  },
  {
    key: "shiftHours",
    label: "Shift length",
    unit: "hours",
    hint: "The most time a day can lose.",
    tip: "The longest a day's lost time can be.",
    step: "any",
    tone: "blue",
    icon: Clock,
  },
  {
    key: "spikeMultiple",
    label: "Query multiple",
    unit: "× plan",
    hint: "Actuals above this get a query.",
    tip: "An actual more than this many times the day's plan asks the recorder to check the figure before submitting.",
    step: "any",
    tone: "violet",
    icon: TrendingUp,
  },
];

/** Settings › Limits › Past periods: what a projection in a period that has ended may do. */
/** Site progress with projections, or recording against scope only (`DprSiteProjections`). */
const SITE_PROJECTION_OPTIONS: ReadonlyArray<{ value: DprSiteProjections; label: string; icon: LucideIcon; title: string }> = [
  {
    value: "on",
    label: "On",
    icon: CalendarCheck,
    title: "Site progress plans its items: Projections, month targets, planned and variance figures",
  },
  {
    value: "off",
    label: "Off",
    icon: CalendarOff,
    title: "Site progress records against its items' scope only: no Projections, targets or planned figures",
  },
];

const PAST_PERIOD_OPTIONS: ReadonlyArray<{ value: DprPastPeriods; label: string; icon: LucideIcon; title: string }> = [
  {
    value: "open",
    label: "Open",
    icon: History,
    title: "A period that has ended can still be planned, revised and edited — after the fact, with a warning",
  },
  {
    value: "locked",
    label: "Locked",
    icon: Lock,
    title: "A period that has ended cannot be planned, revised or edited",
  },
];

/** Settings › BOQ data › Price lines at: the BOQ column every value is worked out from. */
const RATE_BASIS_OPTIONS: ReadonlyArray<{ value: DprRateBasis; label: string; title: string }> = [
  { value: "unitRate", label: "Unit Rate", title: "The BOQ Unit Rate — what BOQ › Costing prices each line at" },
  { value: "budgetPrice", label: "Budget Price", title: "The BOQ Budget Price — the line's budgeted cost" },
];

// Locations and agencies left the daily sheet on 2026-11-21 (user: "not required"), so their lists
// are no longer edited here; whatever a project saved is kept as it was.
type ListKey = "weatherOptions" | "units" | "wholeNumberUnits" | "trades" | "equipmentTypes";

const LISTS: ReadonlyArray<{
  key: ListKey;
  id: string;
  label: string;
  placeholder: string;
  tone: DprListTone;
  icon: LucideIcon;
}> = [
  { key: "weatherOptions", id: "dpr-weather", label: "Weather options", placeholder: "Add a weather option", tone: "sky", icon: CloudSun },
  // Offered wherever a unit is typed (Site progress's items and sub-items); a unit typed in another case takes this spelling.
  { key: "units", id: "dpr-units", label: "Units", placeholder: "Add a unit (Rmt, Cum…)", tone: "emerald", icon: Ruler },
  { key: "wholeNumberUnits", id: "dpr-whole-units", label: "Units counted in whole numbers", placeholder: "Add a unit (Nos, Set…)", tone: "violet", icon: Hash },
  { key: "trades", id: "dpr-trades", label: "Trades (manpower)", placeholder: "Add a trade (Mason, Fitter…)", tone: "blue", icon: Users },
  { key: "equipmentTypes", id: "dpr-equipment-types", label: "Plant and equipment", placeholder: "Add equipment (Excavator, Crane…)", tone: "amber", icon: Truck },
];

/** Two lists to a row from lg: the first index on the last row, which has no rule under it. */
const LISTS_LAST_ROW_FROM = LISTS.length - (LISTS.length % 2 === 0 ? 2 : 1);

export function DprSettingsView({
  data,
  mappingId,
  user,
  canEditSettings,
  tab,
  onTabChange,
}: {
  data: DprDataState;
  mappingId: string;
  user: DprSettingsUser | null;
  /** The DPR "Edit Settings" action. Without it every control is read-only. */
  canEditSettings: boolean;
  /** The tab open; the page keeps it in the address. */
  tab: DprSettingsArea;
  onTabChange: (next: DprSettingsArea) => void;
}) {
  const { toast } = useToast();
  const {
    globalProjectId,
    projectName,
    settings,
    settingsSaved,
    projectRecordDates,
    boqLines,
    breakdown,
    isLoading,
    loadError,
    reload,
  } = data;
  const canEdit = canEditSettings;


  const [form, setForm] = useState<SettingsForm>(() => toForm(settings));
  /**
   * The saved settings the form was last filled from. When a load or a save brings new ones, the
   * form is refilled during render — React's pattern for state derived from a prop — rather than
   * from an effect that would paint the stale form first.
   */
  const [filledFrom, setFilledFrom] = useState<DprSettings>(settings);
  if (filledFrom !== settings) {
    setFilledFrom(settings);
    setForm(toForm(settings));
  }

  const [holidayDate, setHolidayDate] = useState("");
  const [holidayReason, setHolidayReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const issues = useMemo(() => validateForm(form, projectRecordDates), [form, projectRecordDates]);
  // Listed above the tabs, each naming the tab it is fixed on.
  const errors = useMemo(() => issues.map((issue) => `${AREA_LABEL[issue.area]} › ${issue.message}`), [issues]);
  const cleanForm = useMemo(() => fromForm(form), [form]);
  const isDirty = useMemo(() => JSON.stringify(cleanForm) !== JSON.stringify(settings), [cleanForm, settings]);
  /** Tabs holding a change not saved yet, in tab order. */
  const unsavedAreas = useMemo(
    () =>
      DPR_SETTINGS_AREAS.filter(({ id }) =>
        AREA_FIELDS[id].some((key) => JSON.stringify(cleanForm[key]) !== JSON.stringify(settings[key])),
      ).map(({ id }) => id),
    [cleanForm, settings],
  );

  // Counted on the BOQ register's own lines; sub-items are counted separately, so a line split
  // into five sub-items still reads as one BOQ line here.
  const boqSummary = useMemo(
    () =>
      DPR_SCOPES.map((scope) => {
        const lines = boqLines.filter((item) => item.scope === scope);
        return {
          scope,
          lines: lines.length,
          withQty: lines.filter((item) => item.boqQty > 0).length,
          // Read on the price chosen on this tab, so switching it shows at once how many lines it prices.
          withRate: lines.filter((item) => readDprBoqRate(item.raw, form.rateBasis) > 0).length,
          brokenDown: lines.filter((item) => breakdown.groupLineIds.has(item.id)).length,
          subItems: [...breakdown.nodes.values()].filter(
            (node) => node.kind === "sub" && node.scope === scope,
          ).length,
        };
      }),
    [boqLines, breakdown, form.rateBasis],
  );
  const missingQty = boqSummary.reduce((sum, row) => sum + (row.lines - row.withQty), 0);
  const missingRate = boqSummary.reduce((sum, row) => sum + (row.lines - row.withRate), 0);

  const patch = (next: Partial<SettingsForm>) => setForm((previous) => ({ ...previous, ...next }));

  /** A scope's schedule changed: a new frequency keeps what still fits of the days already picked. */
  const setSchedule = (scope: DprScope, frequency: DprRecordingFrequency, weekdays?: number[]) =>
    setForm((previous) => {
      const current = previous.recordingSchedule[scope];
      const kept = weekdays ?? current?.weekdays ?? [];
      // A weekly scope with no day yet reports at the end of the site week — the last working day
      // on or before Saturday.
      const endOfWeek =
        [DPR_DEFAULT_WEEKLY_DAY, 5, 4, 3, 2, 1, 0].find((day) => !previous.weeklyOff.includes(day)) ??
        DPR_DEFAULT_WEEKLY_DAY;
      const next =
        frequency === "daily"
          ? []
          : frequency === "weekly"
            ? [kept[0] ?? endOfWeek]
            : weekdays ?? (kept.length > 0 ? kept : [endOfWeek]);
      return {
        ...previous,
        recordingSchedule: { ...previous.recordingSchedule, [scope]: { frequency, weekdays: next } },
      };
    });

  const toggleWeeklyOff = (day: number, off: boolean) =>
    setForm((previous) => ({
      ...previous,
      weeklyOff: off
        ? [...new Set([...previous.weeklyOff, day])].sort((a, b) => a - b)
        : previous.weeklyOff.filter((candidate) => candidate !== day),
    }));

  const holidayDuplicate = form.holidays.some((holiday) => holiday.date === holidayDate);
  const canAddHoliday = Boolean(parseIsoDate(holidayDate)) && !holidayDuplicate;
  const addHoliday = () => {
    if (!canAddHoliday) return;
    setForm((previous) => ({
      ...previous,
      holidays: [...previous.holidays, { date: holidayDate, reason: holidayReason.trim().slice(0, 80) }].sort(
        (a, b) => a.date.localeCompare(b.date),
      ),
    }));
    setHolidayDate("");
    setHolidayReason("");
  };

  const resetForm = () => {
    setForm(toForm(settings));
    setShowErrors(false);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    if (issues.length > 0) {
      setShowErrors(true);
      // Refused over another tab's fields: open the first tab that needs fixing.
      if (!issues.some((issue) => issue.area === tab)) {
        const first = DPR_SETTINGS_AREAS.find(({ id }) => issues.some((issue) => issue.area === id));
        if (first) onTabChange(first.id);
      }
      return;
    }
    // No project, or no one signed in: nothing to write to (the checks above still show).
    if (!globalProjectId || !user) return;
    const clean = cleanForm;
    setIsSaving(true);
    try {
      await setDoc(doc(db, "projects", globalProjectId, DPR_SETTINGS_COLLECTION, DPR_SETTINGS_DOC_ID), {
        ...clean,
        updatedAt: serverTimestamp(),
        updatedBy: user.id,
        updatedByName: user.name ?? "",
      });
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: "Update DPR Settings",
        details: {
          project: projectName,
          weeklyOff: clean.weeklyOff.join(","),
          holidays: clean.holidays.length,
          startDate: clean.startDate,
          endDate: clean.endDate,
          tolerancePct: clean.tolerancePct,
          backdateDays: clean.backdateDays,
          shiftHours: clean.shiftHours,
          spikeMultiple: clean.spikeMultiple,
          pastPeriods: clean.pastPeriods,
          rateBasis: clean.rateBasis,
          siteProjections: clean.siteProjections,
          hiddenColumns: Object.values(clean.hiddenColumns).reduce((sum, ids) => sum + ids.length, 0),
          recordingSchedule: DPR_SCOPES.map(
            (scope) => `${scope}: ${describeDprSchedule(clean.recordingSchedule[scope])}`,
          ).join("; "),
        },
      });
      setShowErrors(false);
      toast({ title: "Daily Progress settings saved" });
      await reload();
    } catch (error) {
      console.error("Failed to save the DPR settings:", error);
      toast({
        title: "Save failed",
        description: "The Daily Progress settings could not be saved.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const disabled = !canEdit || isSaving;
  const canSave = canEdit && isDirty && !isSaving;
  const effectiveDates = dprProjectDates(form, projectRecordDates);
  const offDays = DPR_WEEKDAYS.filter(({ day }) => form.weeklyOff.includes(day)).map(({ label }) => label);

  const dateField = (key: "startDate" | "endDate", label: string) => {
    const recordDate = projectRecordDates[key];
    const consequence =
      key === "startDate" ? "Entries before this date will be refused." : "Entries after this date will be flagged.";
    return (
      <div className="min-w-0 space-y-1.5">
        <DprFieldLabel htmlFor={`dpr-${key}`}>{label}</DprFieldLabel>
        <Input
          id={`dpr-${key}`}
          type="date"
          value={form[key]}
          disabled={disabled}
          onChange={(event) => patch({ [key]: event.target.value } as Partial<SettingsForm>)}
          className="h-[38px] rounded-[11px]"
        />
        <p className="text-[11.5px] text-muted-foreground">
          {form[key] ? (
            <>
              {consequence} Overrides the project record ({recordDate ? formatDisplayDate(recordDate) : "not set"}).{" "}
              {canEdit ? (
                <button
                  type="button"
                  disabled={disabled}
                  className="font-medium text-primary underline-offset-2 hover:underline disabled:pointer-events-none disabled:opacity-50"
                  onClick={() => patch({ [key]: "" } as Partial<SettingsForm>)}
                >
                  Use the project’s
                </button>
              ) : null}
            </>
          ) : recordDate ? (
            <>
              Using the project record: {formatDisplayDate(recordDate)}. {consequence}
            </>
          ) : (
            <>Not set here or on the project record, so no date check applies.</>
          )}
        </p>
      </div>
    );
  };

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={mappingId}
        projectName={projectName}
        title={SETTINGS_TAB.label}
        description={SETTINGS_TAB.description}
        icon={SETTINGS_TAB.icon}
        band="rose"
        actions={
          <>
            <Button className={DPR_HERO_SECONDARY} disabled={!canSave} onClick={resetForm}>
              <RotateCcw className="mr-2 h-4 w-4" /> Reset to saved
            </Button>
            <Button className={DPR_HERO_PRIMARY} disabled={!canSave} onClick={() => void handleSave()}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save settings
            </Button>
          </>
        }
      />

      {!canEdit ? (
        <div
          className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-transparent px-4 py-3 text-sm font-semibold text-amber-900"
          role="note"
        >
          <span
            className="keep-light flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] text-white"
            style={{ backgroundImage: "linear-gradient(135deg, #fbbf24, #d97706)" }}
            aria-hidden="true"
          >
            <Lock className="h-4 w-4" />
          </span>
          <span>
            You can read these settings but not change them. Ask for the <b>Edit Settings</b> action on{" "}
            {DPR_PERMISSION_RESOURCE}.
          </span>
        </div>
      ) : null}

      {!isLoading && !settingsSaved ? (
        <p className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Nothing has been saved for this project yet, so the starting values below are in use.
        </p>
      ) : null}

      {loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{loadError}</CardContent>
        </Card>
      ) : null}

      {showErrors ? <DprMessages errors={errors} warnings={[]} /> : null}

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full max-w-xl rounded-xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(next) => onTabChange(next as DprSettingsArea)} className="min-w-0 space-y-4">
          <TabsList aria-label="Daily Progress settings">
            {DPR_SETTINGS_AREAS.map(({ id, label, short, icon: Icon }) => {
              const unsaved = unsavedAreas.includes(id);
              const broken = showErrors && issues.some((issue) => issue.area === id);
              return (
                <TabsTrigger key={id} value={id} className="gap-1.5">
                  <Icon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
                  {/* The short word on a phone, so the strip stays short. */}
                  <span className="sm:hidden">{short}</span>
                  <span className="hidden sm:inline">{label}</span>
                  {broken || unsaved ? (
                    <span
                      className={cn("h-1.5 w-1.5 shrink-0 rounded-full", broken ? "bg-rose-500" : "bg-amber-500")}
                      aria-hidden="true"
                    />
                  ) : null}
                  {broken ? (
                    <span className="sr-only">(needs a fix)</span>
                  ) : unsaved ? (
                    <span className="sr-only">(unsaved changes)</span>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* One row per scope, every control on that row. */}
          <TabsContent value="schedule" className="mt-0 min-w-0">
            <DprReportCard
              icon={CalendarClock}
              colours={["#c4b5fd", "#7c3aed"]}
              title="Recording schedule"
              subtitle="The days each scope is expected to file its sheet"
              aside={
                <InfoTip label="About the recording schedule">
                  Sheets stay one per scope per day. The schedule only says on which days a sheet is
                  expected: daily is every working day; weekly is one day a week; specific days are the
                  weekdays picked. A picked day that is a weekly off or a holiday is skipped. On a weekly or
                  specific-days scope a sheet covers the days since the previous recording day, so its
                  Planned is the plan for those days. The log, the dashboard, the reports and the Record
                  badge look for sheets on these days only. A sheet can still be recorded on any other day.
                </InfoTip>
              }
            >
              <Table className="min-w-[760px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[72px]">SL No</TableHead>
                    <TableHead className="w-[110px]">Scope</TableHead>
                    <TableHead className="w-[170px]">Frequency</TableHead>
                    <TableHead className="w-[310px]">Days</TableHead>
                    <TableHead>Expected</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {DPR_SCOPES.map((scope, index) => {
                    const schedule = form.recordingSchedule[scope] ?? { frequency: "daily" as const, weekdays: [] };
                    const lines = boqSummary.find((row) => row.scope === scope)?.lines ?? 0;
                    return (
                      <TableRow key={scope}>
                        <TableCell className="py-2 tabular-nums text-muted-foreground">{index + 1}</TableCell>
                        <TableCell className="py-2">
                          <span className="block truncate font-extrabold" title={`${lines} BOQ line${lines === 1 ? "" : "s"}`}>
                            {scope}
                          </span>
                        </TableCell>
                        <TableCell className="py-2">
                          <Select
                            value={schedule.frequency}
                            disabled={disabled}
                            onValueChange={(next) => setSchedule(scope, next as DprRecordingFrequency)}
                          >
                            <SelectTrigger aria-label={`${scope} recording frequency`} className="h-9 w-[150px] text-left">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {DPR_RECORDING_FREQUENCIES.map((frequency) => (
                                <SelectItem key={frequency} value={frequency}>
                                  {DPR_RECORDING_FREQUENCY_LABELS[frequency]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="py-2">
                          {schedule.frequency === "daily" ? (
                            <span className="text-xs text-muted-foreground">Every working day — no days to pick</span>
                          ) : (
                            <DprScheduleDayToggles
                              value={schedule.weekdays}
                              multiple={schedule.frequency === "days"}
                              offDays={form.weeklyOff}
                              disabled={disabled}
                              label={`${scope} recording days`}
                              onChange={(weekdays) => setSchedule(scope, schedule.frequency, weekdays)}
                            />
                          )}
                        </TableCell>
                        <TableCell className="py-2">
                          <span className="block truncate text-sm font-semibold" title={describeDprSchedule(schedule)}>
                            {schedule.frequency === "days" && schedule.weekdays.length === 0
                              ? "Pick at least one day"
                              : describeDprSchedule(schedule)}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </DprReportCard>
          </TabsContent>

          <TabsContent value="calendar" className="mt-0 min-w-0">
            <DprReportCard
              icon={CalendarDays}
              colours={["#fda4af", "#e11d48"]}
              title="Working calendar"
              subtitle="Days off, holidays and project dates"
              aside={
                <InfoTip label="About the working calendar">
                  Projections are spread over working days only, and “needed per day” counts the working
                  days left. With no weekly off and no holidays, every day is a working day, which is how
                  figures were worked out before this setting existed.
                </InfoTip>
              }
            >
              {/* From lg: the week and the project dates on the left; the holidays, which grow, on the right. */}
              <div className="grid grid-cols-1 lg:grid-cols-2">
                <div className="min-w-0 border-b border-border/60 lg:border-b-0 lg:border-r">
                  <DprSettingsBlock
                    title="Weekly off"
                    pill={
                      <DprReportPill tone={offDays.length > 0 ? "danger" : "neutral"}>
                        {offDays.length > 0 ? offDays.join(", ") : "None"}
                      </DprReportPill>
                    }
                  >
                    <DprWeekdayToggles value={form.weeklyOff} onToggle={toggleWeeklyOff} disabled={disabled} />
                    {form.weeklyOff.length >= 7 ? (
                      <p className="mt-2 text-xs text-destructive">Leave at least one working day in the week.</p>
                    ) : null}
                  </DprSettingsBlock>

                  <DprSettingsBlock title="Project dates">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {dateField("startDate", "Project start")}
                      {dateField("endDate", "Project completion")}
                    </div>
                    {effectiveDates.startDate && effectiveDates.endDate && effectiveDates.endDate < effectiveDates.startDate ? (
                      <p className="mt-2 text-xs text-destructive">The completion date cannot be before the start date.</p>
                    ) : null}
                  </DprSettingsBlock>
                </div>
                <div className="min-w-0">
                  <DprSettingsBlock
                    title="Holidays and shutdown days"
                    pill={<DprReportPill tone="warning">{form.holidays.length}</DprReportPill>}
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                      <div>
                        <Label htmlFor="dpr-holiday-date" className="sr-only">
                          Holiday date
                        </Label>
                        <Input
                          id="dpr-holiday-date"
                          type="date"
                          value={holidayDate}
                          disabled={disabled}
                          onChange={(event) => setHolidayDate(event.target.value)}
                          className="h-[38px] rounded-[11px]"
                        />
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor="dpr-holiday-reason" className="sr-only">
                          Reason
                        </Label>
                        <Input
                          id="dpr-holiday-reason"
                          value={holidayReason}
                          disabled={disabled}
                          maxLength={80}
                          placeholder="Reason (Diwali, client shutdown…)"
                          onChange={(event) => setHolidayReason(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              addHoliday();
                            }
                          }}
                          className="h-[38px] rounded-[11px]"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={disabled || !canAddHoliday}
                        onClick={addHoliday}
                        className="h-[38px] rounded-[11px] font-extrabold text-violet-700"
                      >
                        <Plus className="mr-1.5 h-4 w-4" /> Add day
                      </Button>
                    </div>
                    {holidayDate && holidayDuplicate ? (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {formatDisplayDate(holidayDate)} is already a holiday.
                      </p>
                    ) : null}
                    {form.holidays.length === 0 ? (
                      <p className="mt-2 text-[11.5px] text-muted-foreground">No holidays set.</p>
                    ) : (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {form.holidays.map((holiday) => (
                          <DprTag
                            key={holiday.date}
                            tone="amber"
                            className="tabular-nums"
                            removeLabel={`Remove ${formatDisplayDate(holiday.date)}`}
                            onRemove={
                              canEdit && !isSaving
                                ? () => patch({ holidays: form.holidays.filter((candidate) => candidate.date !== holiday.date) })
                                : undefined
                            }
                          >
                            {formatDisplayDate(holiday.date)}
                            {holiday.reason ? ` · ${holiday.reason}` : ""}
                          </DprTag>
                        ))}
                      </div>
                    )}
                  </DprSettingsBlock>
                </div>
              </div>
            </DprReportCard>
          </TabsContent>

          <TabsContent value="limits" className="mt-0 min-w-0">
            <DprReportCard
              icon={SlidersHorizontal}
              colours={["#a5b4fc", "#4f46e5"]}
              title="Limits used by the checks"
              subtitle="When a sheet entry gets flagged"
              aside={
                <InfoTip label="About the limits">
                  These decide when a projection or a daily sheet is refused, and when the recorder is asked
                  to confirm a figure. Set them to your own policy.
                </InfoTip>
              }
            >
              {/* Four across once there is room for each label; two across below that. */}
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 2xl:grid-cols-4">
                {LIMITS.map((limit) => (
                  <DprLimitTile
                    key={limit.key}
                    id={`dpr-${limit.key}`}
                    label={limit.label}
                    tip={limit.tip}
                    hint={limit.hint}
                    unit={limit.unit}
                    icon={limit.icon}
                    tone={limit.tone}
                    step={limit.step}
                    value={form[limit.key]}
                    disabled={disabled}
                    onChange={(value) => patch({ [limit.key]: value } as Partial<SettingsForm>)}
                  />
                ))}
              </div>
              {/* Projections in a period that has ended: planned after the fact, or locked. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/60 px-4 py-3 sm:px-5">
                <span className="flex items-center gap-1.5">
                  <span id="dpr-past-periods-label" className="text-sm font-bold">
                    Past periods
                  </span>
                  <InfoTip label="About past periods">
                    Whether a projection can be set for a period that has already ended. Open: past periods can
                    be planned, revised and edited after the fact — say to plan last month against the work
                    already recorded — and each such line gets a warning; a revision keeps its history. Locked:
                    once a period has ended, its projections cannot be added to or changed.
                  </InfoTip>
                </span>
                <span
                  role="group"
                  aria-labelledby="dpr-past-periods-label"
                  className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5"
                >
                  {PAST_PERIOD_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    const pressed = form.pastPeriods === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={pressed}
                        title={option.title}
                        disabled={disabled}
                        onClick={() => patch({ pastPeriods: option.value })}
                        className={cn(
                          "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                          pressed ? "bg-card text-indigo-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {option.label}
                      </button>
                    );
                  })}
                </span>
                <span className="text-xs text-muted-foreground">
                  {form.pastPeriods === "open" ? "Planned after the fact, with a warning." : "Ended periods cannot change."}
                </span>
              </div>
            </DprReportCard>
          </TabsContent>

          <TabsContent value="lists" className="mt-0 min-w-0">
            <DprReportCard
              icon={ListChecks}
              colours={["#6ee7b7", "#059669"]}
              title="Lists"
              subtitle="Choices offered on the daily sheet"
              aside={
                <InfoTip label="About the lists">
                  A daily sheet&apos;s weather (optional) is chosen from the first list. Units in the second list
                  are counted in whole numbers — projections spread as 1s and 2s and actuals cannot take a
                  fraction. Every other unit takes up to three decimals. Units match ignoring case, dots and
                  spaces, so “Nos.” matches “NOS”. Trades and plant are the dropdowns on every daily
                  sheet&apos;s manpower and equipment rows; an empty list is typed instead.
                </InfoTip>
              }
            >
              {/* From lg the lists sit two by two, ruled between them. */}
              <div className="grid grid-cols-1 lg:grid-cols-2">
                {LISTS.map((list, index) => (
                  <DprListEditor
                    key={list.key}
                    id={list.id}
                    label={list.label}
                    values={form[list.key]}
                    onChange={(next) => patch({ [list.key]: next } as Partial<SettingsForm>)}
                    placeholder={list.placeholder}
                    icon={list.icon}
                    tone={list.tone}
                    readOnly={!canEdit}
                    disabled={isSaving}
                    className={cn(index % 2 === 0 && "lg:border-r", index >= LISTS_LAST_ROW_FROM && "lg:border-b-0")}
                  />
                ))}
              </div>
            </DprReportCard>
          </TabsContent>

          <TabsContent value="boq" className="mt-0 min-w-0">
            <DprReportCard
              icon={Database}
              colours={["#93c5fd", "#2563eb"]}
              title="BOQ data the checks rely on"
              subtitle="Quantities and rates from the BOQ register"
              aside={
                <>
                  <InfoTip label="About the BOQ data">
                    BOQ quantity and rate come from the BOQ register, not from here. The quantity turns on
                    the balance checks; the rate prices every value in Daily Progress — projections, work
                    done, balances — and weights achievement across lines of different units.
                  </InfoTip>
                  <Button asChild size="sm" variant="outline" className="rounded-[10px]">
                    <Link href={dprHref("/project-management/boq", mappingId)}>Open the BOQ register</Link>
                  </Button>
                </>
              }
            >
              {/* The price every value is worked out at. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-3 sm:px-5">
                <span className="flex items-center gap-1.5">
                  <span id="dpr-rate-basis-label" className="text-sm font-bold">
                    Price lines at
                  </span>
                  <InfoTip label="About the price">
                    Which BOQ price Daily Progress values each line at: quantity × this price, for projections,
                    work done and balances. Unit Rate is what BOQ › Costing shows for the line; Budget Price is
                    its budgeted cost. A line without the chosen price shows no value — the other price is
                    never used in its place.
                  </InfoTip>
                </span>
                <span
                  role="group"
                  aria-labelledby="dpr-rate-basis-label"
                  className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5"
                >
                  {RATE_BASIS_OPTIONS.map((option) => {
                    const pressed = form.rateBasis === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={pressed}
                        title={option.title}
                        disabled={disabled}
                        onClick={() => patch({ rateBasis: option.value })}
                        className={cn(
                          "inline-flex h-7 items-center whitespace-nowrap rounded-md px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                          pressed ? "bg-card text-blue-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Scope</TableHead>
                    <TableHead className="text-right">BOQ lines</TableHead>
                    <TableHead className="text-right">With a quantity</TableHead>
                    <TableHead className="text-right">With a {form.rateBasis === "budgetPrice" ? "Budget Price" : "Unit Rate"}</TableHead>
                    <TableHead className="text-right" title="BOQ lines split into sub-items in Work breakdown">
                      Broken down
                    </TableHead>
                    <TableHead className="text-right" title="Sub-items at every level, under those lines">
                      Sub-items
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {boqSummary.map((row) => (
                    <TableRow key={row.scope}>
                      <TableCell className="font-medium">{row.scope}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.lines}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.withQty}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.withRate}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.brokenDown}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.subItems}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {missingQty > 0 || missingRate > 0 ? (
                <ul className="space-y-1 border-t border-border/60 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 sm:px-5">
                  {missingQty > 0 ? (
                    <li>
                      {missingQty} line{missingQty === 1 ? " has" : "s have"} no BOQ quantity, so the balance
                      checks skip {missingQty === 1 ? "it" : "them"}.
                    </li>
                  ) : null}
                  {missingRate > 0 ? (
                    <li>
                      {missingRate} line{missingRate === 1 ? " has" : "s have"} no{" "}
                      {form.rateBasis === "budgetPrice" ? "Budget Price" : "Unit Rate"}, so {missingRate === 1 ? "it shows" : "they show"} no
                      value. Wherever one of them is planned, achievement is the average of each line’s own
                      percentage rather than weighted by BOQ value.
                    </li>
                  ) : null}
                </ul>
              ) : boqSummary.some((row) => row.lines > 0) ? (
                <p className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground sm:px-5">
                  Every Civil, Erection and Supply line has a quantity and a rate.
                </p>
              ) : (
                <p className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground sm:px-5">
                  No Civil, Erection or Supply BOQ lines on this project yet.
                </p>
              )}
            </DprReportCard>
          </TabsContent>
          <TabsContent value="site" className="mt-0 min-w-0">
            <DprReportCard
              icon={HardHat}
              colours={["#fcd34d", "#d97706"]}
              title="Site progress"
              subtitle="How the site's own items are planned"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
                <span className="flex items-center gap-1.5">
                  <span id="dpr-site-projections-label" className="text-sm font-bold">
                    Projections
                  </span>
                  <InfoTip label="About site projections">
                    On: Site progress plans its items — Site targets has its Projections (records, Plan several
                    items, the look-ahead), the site entry shows each item&apos;s month target and balance to it, and
                    Site reports show planned, variance and achievement, and Plan vs actual. Off: the site records
                    against its items&apos; scope only — every item can be entered on any day, and the screens show
                    scope, done to date and balance to scope instead. Nothing stored is deleted: turning it back on
                    brings the projections back as they were.
                  </InfoTip>
                </span>
                <span
                  role="group"
                  aria-labelledby="dpr-site-projections-label"
                  className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5"
                >
                  {SITE_PROJECTION_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    const pressed = form.siteProjections === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={pressed}
                        title={option.title}
                        disabled={disabled}
                        onClick={() => patch({ siteProjections: option.value })}
                        className={cn(
                          "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                          pressed ? "bg-card text-indigo-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {option.label}
                      </button>
                    );
                  })}
                </span>
                <span className="text-xs text-muted-foreground">
                  {form.siteProjections === "on"
                    ? "The site plans its items and is measured against the plan."
                    : "The site records against scope only."}
                </span>
              </div>
            </DprReportCard>
          </TabsContent>

          <TabsContent value="columns" className="mt-0 min-w-0">
            <DprReportCard
              icon={Columns3}
              colours={["#c4b5fd", "#7c3aed"]}
              title="Columns"
              subtitle="Which columns each table and report shows"
              aside={
                <InfoTip label="About columns">
                  Tick off a column to hide it on that table for everyone on this project; tick it again to bring it
                  back. Export CSV still takes every column. A column with a lock — the row&apos;s name, or a box
                  the site types into — always shows. A column added to a table later shows until it is hidden here.
                </InfoTip>
              }
            >
              <DprColumnSettings value={form.hiddenColumns} onChange={(next) => patch({ hiddenColumns: next })} disabled={disabled} />
            </DprReportCard>
          </TabsContent>
        </Tabs>
      )}

      {/* The band scrolls away on a long page: changes keep a save within reach at the bottom. */}
      {!isLoading && canEdit && isDirty ? (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-violet-200 bg-background/95 px-4 py-2.5 shadow-lg backdrop-blur">
          {/* Names the tabs holding the changes; each name opens its tab. */}
          <span className="mr-auto text-xs font-semibold text-amber-700 dark:text-amber-300">
            Unsaved changes
            {unsavedAreas.length > 0 ? " in " : ""}
            {unsavedAreas.map((id, index) => (
              <Fragment key={id}>
                {index === 0 ? "" : index === unsavedAreas.length - 1 ? " and " : ", "}
                <button
                  type="button"
                  className="rounded font-bold underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onTabChange(id)}
                >
                  {AREA_LABEL[id]}
                </button>
              </Fragment>
            ))}
          </span>
          <Button variant="outline" disabled={isSaving} onClick={resetForm}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset to saved
          </Button>
          <Button disabled={!canSave} onClick={() => void handleSave()}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save settings
          </Button>
        </div>
      ) : null}
    </DprPageShell>
  );
}
