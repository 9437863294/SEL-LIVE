"use client";

/**
 * Settings › Checks: one row per check, set to Off, Warn or Stop, with a line that says what happens
 * at the level chosen.
 *
 * Props only: the page loads the saved levels and writes them (`onSave`).
 */

import { useState } from "react";
import { SettingsFieldError } from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { SectionHeader } from "@/components/shared/page-header";
import {
  PM_CHECK_GROUPS,
  PM_CHECK_LEVELS,
  PM_CHECK_LEVEL_LABELS,
  STANDARD_PM_CHECKS,
  changedPmChecks,
  type PmCheckKey,
  type PmCheckLevel,
  type PmCheckLevels,
  type PmCheckText,
} from "@/lib/project-management-checks";
import { cn } from "@/lib/utils";

/** Saved, or why not. */
export type ChecksSaveResult = { saved: true } | { saved: false; message: string };

const CHOSEN: Record<PmCheckLevel, string> = {
  off: "bg-card text-foreground shadow-sm",
  warn: "bg-amber-100 text-amber-800 shadow-sm",
  stop: "bg-rose-100 text-rose-800 shadow-sm",
};

export function ChecksSettingsView({
  saved,
  canEdit,
  onSave,
}: {
  saved: PmCheckLevels;
  canEdit: boolean;
  /** Writes the changed checks, given every level as it should be. */
  onSave: (levels: PmCheckLevels, changed: readonly PmCheckKey[]) => Promise<ChecksSaveResult>;
}) {
  /** Only what was moved: everything else follows the saved levels, also when those are read again. */
  const [chosen, setChosen] = useState<Partial<PmCheckLevels>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [failure, setFailure] = useState("");

  const levels: PmCheckLevels = { ...saved, ...chosen };
  const changed = changedPmChecks(saved, chosen);

  const save = async () => {
    setFailure("");
    setIsSaving(true);
    const result = await onSave(levels, changed).catch(
      (): ChecksSaveResult => ({ saved: false, message: "The checks could not be saved. Please try again." }),
    );
    setIsSaving(false);
    if (result.saved) setChosen({});
    else setFailure(result.message);
  };

  return (
    <>
      {canEdit ? null : <p className="text-sm text-muted-foreground">You can see these checks but not change them.</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" inert={isSaving}>
        {PM_CHECK_GROUPS.map((group) => (
          <section
            key={group.title}
            aria-label={group.title}
            className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
          >
            <SectionHeader title={group.title} />
            <div className="mt-1 divide-y divide-border/60">
              {group.checks.map((check) => (
                <CheckRow
                  key={check.key}
                  check={check}
                  level={levels[check.key]}
                  before={changed.includes(check.key) ? saved[check.key] : null}
                  canEdit={canEdit}
                  onChange={(level) => {
                    setFailure("");
                    setChosen((current) => ({ ...current, [check.key]: level }));
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      {canEdit && changed.length > 0 ? (
        <SettingsSaveBar
          summary={
            failure ? (
              <SettingsFieldError>{failure}</SettingsFieldError>
            ) : (
              `${changed.length} ${changed.length === 1 ? "check" : "checks"} changed`
            )
          }
          isSaving={isSaving}
          saveLabel="Save checks"
          onDiscard={() => {
            setFailure("");
            setChosen({});
          }}
          onSave={() => setIsAsking(true)}
        />
      ) : null}

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Change this for every project?"
        description="Every project in Project Management is checked like this from now on. What is already approved stays as it is."
        confirmLabel="Save checks"
        cancelLabel="Go back"
        onConfirm={() => {
          void save();
        }}
      >
        <ul className="space-y-1.5 rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
          {PM_CHECK_GROUPS.flatMap((group) => group.checks)
            .filter(({ key }) => changed.includes(key))
            .map(({ key, title }) => (
              <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>{title}</span>
                <span>
                  {PM_CHECK_LEVEL_LABELS[saved[key]]} <span aria-hidden="true">→</span>
                  <span className="sr-only"> becomes </span> <b>{PM_CHECK_LEVEL_LABELS[levels[key]]}</b>
                </span>
              </li>
            ))}
        </ul>
      </ConfirmDialog>
      <SettingsLeaveGuard when={canEdit && changed.length > 0} />
    </>
  );
}

function CheckRow({
  check,
  level,
  before,
  canEdit,
  onChange,
}: {
  check: PmCheckText;
  level: PmCheckLevel;
  /** The saved level, once this one differs from it. */
  before: PmCheckLevel | null;
  canEdit: boolean;
  onChange: (level: PmCheckLevel) => void;
}) {
  const { key, title, info, effect } = check;
  return (
    <fieldset
      disabled={!canEdit}
      aria-describedby={`check-${key}-effect`}
      className="flex min-w-0 flex-col gap-2.5 py-4 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-5"
    >
      <legend className="sr-only">{title}</legend>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <span className="py-1 text-sm font-semibold" aria-hidden="true">
            {title}
          </span>
          <InfoTip label={`About ${title.toLowerCase()}`} className="-m-2 h-9 w-9">
            {info}
            <span className="mt-2 block">The standard is {PM_CHECK_LEVEL_LABELS[STANDARD_PM_CHECKS[key]]}.</span>
          </InfoTip>
          {before !== null ? (
            <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              was {PM_CHECK_LEVEL_LABELS[before]}
            </span>
          ) : null}
        </div>
        <p id={`check-${key}-effect`} className="text-xs text-muted-foreground" aria-live="polite">
          {effect[level]}
        </p>
      </div>
      <div className="grid w-full shrink-0 grid-cols-3 gap-1 rounded-xl border border-border/60 bg-muted/60 p-1 sm:w-56">
        {PM_CHECK_LEVELS.map((each) => (
          <label
            key={each}
            className={cn(
              "flex min-h-9 items-center justify-center rounded-lg px-2 text-sm font-medium focus-within:ring-2 focus-within:ring-ring",
              canEdit ? "cursor-pointer" : "cursor-default",
              level === each ? CHOSEN[each] : "text-muted-foreground",
            )}
          >
            <input
              type="radio"
              name={`check-${key}`}
              value={each}
              checked={level === each}
              onChange={() => onChange(each)}
              className="sr-only"
            />
            {PM_CHECK_LEVEL_LABELS[each]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
