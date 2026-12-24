"use client";

/**
 * Who acts at a stage, in the workflow editor: the same people every time, people of its own for
 * each project, or people by what the document is worth.
 */

import { useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import {
  INVALID_CONTROL,
  SettingsFieldError,
  SettingsPicker,
  focusSettingsField,
  type SettingsPickerOption,
} from "@/components/project-management/settings-form-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatINR } from "@/lib/bill-tracking/money";
import type { WorkflowStep } from "@/lib/types";
import {
  addValueBand,
  fillProjects,
  freshId,
  isLimitWrong,
  projectsWithNobody,
  removeValueBand,
  stagePeople,
  stageProjects,
  valueBands,
  withPerson,
  withProjectPerson,
  withValueBands,
  type StageProject,
  type ValueBand,
} from "@/lib/workflow-editor";
import { cn } from "@/lib/utils";

/** Changes the stage as it is at that moment, so two quick changes both count. */
export type ChangeStage = (change: (step: WorkflowStep) => WorkflowStep) => void;

/** The people an approver is chosen from, and how to name the ones already set. */
export interface StagePeople {
  /** Everybody who can sign in. */
  options: readonly SettingsPickerOption[];
  /** "E1597 · Asha Rao · Site Engineer", and that they have left when they have. */
  lineOf: (id: string) => string;
}

const BOX = "rounded-xl border border-border/60";
/** The columns of a list of approvers, from a tablet up; one under the other on a phone. */
const PROJECT_COLUMNS = "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] sm:items-center sm:gap-3";
const VALUE_COLUMNS = "sm:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_2.25rem] sm:items-center sm:gap-3";
const HEADINGS = "hidden border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid";

function ApproverPicker({
  id,
  label,
  labelClassName,
  value,
  other,
  isFirst,
  people,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  labelClassName?: string;
  value: string;
  /** Who is in the other slot: the same person twice is one approver. */
  other: string;
  isFirst: boolean;
  people: StagePeople;
  disabled: boolean;
  onChange: (userId: string) => void;
}) {
  const options = other
    ? people.options.map((option) => (option.value === other ? { ...option, blocked: "Already set here" } : option))
    : people.options;
  const hasLeft = Boolean(value) && !people.options.some((option) => option.value === value);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className={labelClassName}>
        {label}
      </Label>
      <SettingsPicker
        control={{ id }}
        value={value}
        onChange={onChange}
        options={options}
        placeholder={isFirst ? "Nobody yet" : "Nobody"}
        searchLabel="Search people"
        clearLabel="Nobody"
        valueLabel={value ? people.lineOf(value) : undefined}
        disabled={disabled}
        invalid={hasLeft}
      />
    </div>
  );
}

/* ── The same people every time ─────────────────────────────────────────────────────────────── */

export function SamePeople({
  id,
  step,
  people,
  canEdit,
  onChange,
}: {
  id: string;
  step: WorkflowStep;
  people: StagePeople;
  canEdit: boolean;
  onChange: ChangeStage;
}) {
  const [first = "", second = ""] = stagePeople(step);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <ApproverPicker
        id={`${id}-first`}
        label="First approver"
        value={first}
        other={second}
        isFirst
        people={people}
        disabled={!canEdit}
        onChange={(userId) => onChange((current) => withPerson(current, 0, userId))}
      />
      <ApproverPicker
        id={`${id}-second`}
        label="Second approver"
        value={second}
        other={first}
        isFirst={false}
        people={people}
        disabled={!canEdit}
        onChange={(userId) => onChange((current) => withPerson(current, 1, userId))}
      />
    </div>
  );
}

/* ── By project ─────────────────────────────────────────────────────────────────────────────── */

export interface StageProjectRow extends StageProject {
  /** Finished, or not started: nothing is raised for it, so nobody needs to be set. */
  isActive: boolean;
}

/** As many as fit without the list taking over the stage. */
const SHOWN = 8;

export function PeopleByProject({
  id,
  step,
  projects,
  people,
  canEdit,
  onChange,
}: {
  id: string;
  step: WorkflowStep;
  projects: readonly StageProjectRow[];
  people: StagePeople;
  canEdit: boolean;
  onChange: ChangeStage;
}) {
  const [query, setQuery] = useState("");
  const [showsAll, setShowsAll] = useState(false);

  const chosen = stageProjects(step);
  const active = projects.filter((project) => project.isActive);
  // One that is not running is listed only while somebody is set for it, to be seen and taken off.
  const listed = projects.filter((project) => project.isActive || chosen[project.id]);
  const elsewhere = Object.keys(chosen).filter((projectId) => !projects.some((project) => project.id === projectId)).length;
  const empty = projectsWithNobody(step, active);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = listed.filter((project) => words.every((word) => project.name.toLowerCase().includes(word)));
  const shown = showsAll || words.length ? found : found.slice(0, SHOWN);

  if (!listed.length) {
    return <p className="text-sm text-muted-foreground">There are no active projects to set approvers for.</p>;
  }

  return (
    <div className="space-y-3">
      {listed.length > SHOWN || (canEdit && empty.length > 1) ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {listed.length > SHOWN ? (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-search`}>Find a project</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={`${id}-search`}
                  value={query}
                  autoComplete="off"
                  className="pl-9 pr-9"
                  placeholder="Search projects…"
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear the search"
                    className="absolute right-0 top-0 flex h-full w-9 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => {
                      setQuery("");
                      focusSettingsField(`${id}-search`);
                    }}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {canEdit && empty.length > 1 ? (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-fill`}>Same person for the {empty.length} with nobody</Label>
              <SettingsPicker
                control={{ id: `${id}-fill` }}
                value=""
                onChange={(userId) => onChange((current) => fillProjects(current, active, userId))}
                options={people.options}
                placeholder="Choose one person"
                searchLabel="Search people"
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={BOX}>
        <div className={cn(HEADINGS, PROJECT_COLUMNS)} aria-hidden="true">
          <span>Project</span>
          <span>First approver</span>
          <span>Second approver</span>
        </div>
        <ul className="divide-y divide-border/60">
          {shown.map((project) => {
            const entry = chosen[project.id];
            return (
              <li key={project.id} className={cn("grid grid-cols-1 gap-2 p-3", PROJECT_COLUMNS)}>
                <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                  {project.name}
                  {project.isActive ? null : <span className="font-normal text-muted-foreground"> (not active)</span>}
                </span>
                <ApproverPicker
                  id={`${id}-${project.id}-first`}
                  label={`First approver for ${project.name}`}
                  labelClassName="sr-only"
                  value={entry?.primary ?? ""}
                  other={entry?.alternative ?? ""}
                  isFirst
                  people={people}
                  disabled={!canEdit}
                  onChange={(userId) => onChange((current) => withProjectPerson(current, project.id, "primary", userId))}
                />
                <ApproverPicker
                  id={`${id}-${project.id}-second`}
                  label={`Second approver for ${project.name}`}
                  labelClassName="sr-only"
                  value={entry?.alternative ?? ""}
                  other={entry?.primary ?? ""}
                  isFirst={false}
                  people={people}
                  disabled={!canEdit}
                  onChange={(userId) =>
                    onChange((current) => withProjectPerson(current, project.id, "alternative", userId))
                  }
                />
              </li>
            );
          })}
          {shown.length ? null : (
            <li className="p-4 text-center text-sm text-muted-foreground">No project has that in its name.</li>
          )}
        </ul>
        {found.length > shown.length ? (
          <div className="border-t border-border/60 p-2 text-center">
            <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setShowsAll(true)}>
              Show all {found.length} projects
            </Button>
          </div>
        ) : null}
      </div>
      {elsewhere ? (
        <p className="text-xs text-muted-foreground">
          {elsewhere === 1 ? "1 project" : `${elsewhere} projects`} outside Project Management {elsewhere === 1 ? "keeps" : "keep"} the
          approvers set before.
        </p>
      ) : null}
    </div>
  );
}

/* ── By value ───────────────────────────────────────────────────────────────────────────────── */

const readRupees = (text: string): number => {
  const plain = text.replace(/[₹,\s]/g, "");
  return plain ? Number(plain) : Number.NaN;
};
const writeRupees = (value: number): string =>
  Number.isFinite(value) && value > 0 ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "";

/** The text as it is typed is kept here; the stage gets the number it stands for. */
function LimitInput({
  id,
  value,
  invalid,
  describedBy,
  disabled,
  onChange,
}: {
  id: string;
  value: number;
  invalid: boolean;
  describedBy: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() => writeRupees(value));
  return (
    <div className="relative">
      <span
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
        aria-hidden="true"
      >
        ₹
      </span>
      <Input
        id={id}
        value={text}
        inputMode="decimal"
        autoComplete="off"
        maxLength={20}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? describedBy : undefined}
        className={cn("pl-7 text-right tabular-nums", invalid && INVALID_CONTROL)}
        onChange={(event) => {
          setText(event.target.value);
          onChange(readRupees(event.target.value));
        }}
        onBlur={() => setText((current) => writeRupees(readRupees(current)) || current)}
      />
    </div>
  );
}

export const limitFieldId = (id: string, bandId: string): string => `${id}-limit-${bandId}`;

export function PeopleByValue({
  id,
  step,
  people,
  problem,
  canEdit,
  onChange,
}: {
  id: string;
  step: WorkflowStep;
  people: StagePeople;
  /** What is wrong with the limits, once saving has been tried. */
  problem?: string;
  canEdit: boolean;
  onChange: ChangeStage;
}) {
  const bands = valueBands(step);
  const problemId = `${id}-limits-problem`;
  const setBand = (bandId: string, change: Partial<ValueBand>) =>
    onChange((current) =>
      withValueBands(
        current,
        valueBands(current).map((band) => (band.id === bandId ? { ...band, ...change } : band)),
      ),
    );

  return (
    <div className="space-y-3">
      <div className={BOX}>
        <div className={cn(HEADINGS, VALUE_COLUMNS)} aria-hidden="true">
          <span>Value</span>
          <span>First approver</span>
          <span>Second approver</span>
          <span />
        </div>
        <ul className="divide-y divide-border/60">
          {bands.map((band, index) => {
            const from = index === 0 ? 0 : (bands[index - 1]?.upTo ?? 0);
            const isWrong = Boolean(problem) && isLimitWrong(bands, index);
            const words =
              band.upTo === null
                ? index === 0
                  ? "Any value"
                  : Number.isFinite(from) && from > 0
                    ? `Above ${formatINR(from)}`
                    : "Above the last limit"
                : "Up to";
            return (
              <li key={band.id} className={cn("grid grid-cols-1 gap-3 p-3", VALUE_COLUMNS)}>
                {band.upTo === null ? (
                  <span className="min-w-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{words}</span>
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    <Label htmlFor={limitFieldId(id, band.id)} className="shrink-0">
                      {words}
                    </Label>
                    <div className="min-w-0 flex-1">
                      <LimitInput
                        id={limitFieldId(id, band.id)}
                        value={band.upTo}
                        invalid={isWrong}
                        describedBy={problemId}
                        disabled={!canEdit}
                        onChange={(upTo) => setBand(band.id, { upTo })}
                      />
                    </div>
                  </div>
                )}
                <ApproverPicker
                  id={`${id}-${band.id}-first`}
                  label="First approver"
                  labelClassName="sm:sr-only"
                  value={band.first}
                  other={band.second}
                  isFirst
                  people={people}
                  disabled={!canEdit}
                  onChange={(first) => setBand(band.id, { first })}
                />
                <ApproverPicker
                  id={`${id}-${band.id}-second`}
                  label="Second approver"
                  labelClassName="sm:sr-only"
                  value={band.second}
                  other={band.first}
                  isFirst={false}
                  people={people}
                  disabled={!canEdit}
                  onChange={(second) => setBand(band.id, { second })}
                />
                {canEdit && bands.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9 justify-self-start px-2 text-muted-foreground hover:text-destructive sm:w-9 sm:px-0"
                    aria-label={`Remove the approvers for ${band.upTo === null ? "the highest values" : `values up to ${writeRupees(band.upTo) || "this limit"}`}`}
                    onClick={() => {
                      onChange((current) => withValueBands(current, removeValueBand(valueBands(current), band.id)));
                      focusSettingsField(`${id}-add-limit`);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span className="ml-1.5 sm:hidden">Remove</span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      {problem ? <SettingsFieldError id={problemId}>{problem}</SettingsFieldError> : null}
      {canEdit ? (
        <Button
          id={`${id}-add-limit`}
          type="button"
          variant="outline"
          size="sm"
          className="h-9"
          onClick={() => {
            const bandId = freshId(
              bands.map((band) => band.id),
              Date.now(),
            );
            onChange((current) => withValueBands(current, addValueBand(valueBands(current), bandId)));
            focusSettingsField(limitFieldId(id, bandId));
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add a limit
        </Button>
      ) : null}
    </div>
  );
}
