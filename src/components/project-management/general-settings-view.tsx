"use client";

/**
 * Settings › General Settings: the four numbers every project works with. Each has − and + held to
 * its limits, the value it had once it is changed, and one line saying what the number does — kept
 * up to date as it is typed.
 *
 * Props only: the page loads the saved values and writes them (`onSave`), so this renders the same
 * with made-up data in a browser probe.
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Clock, Minus, Percent, Plus, Ruler, Truck, type LucideIcon } from "lucide-react";
import { SettingsFieldError, focusSettingsField } from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { SectionHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  GENERAL_LIMITS,
  STANDARD_GENERAL_SETTINGS,
  checkGeneralDraft,
  generalDraft,
  parseGeneralSetting,
  stepGeneralSetting,
  type GeneralSettingKey,
  type GeneralSettingsDraft,
  type GeneralSettingsValues,
} from "@/lib/project-management-settings-general";
import { cn } from "@/lib/utils";

/** Saved, or why not. */
export type GeneralSaveResult = { saved: true } | { saved: false; message: string };

const show = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const days = (value: number) => `${show(value)} ${value === 1 ? "day" : "days"}`;

const TIP_LINK = "font-semibold text-violet-700 underline underline-offset-2";

interface SettingText {
  key: GeneralSettingKey;
  title: string;
  icon: LucideIcon;
  /** "5%", "45 days". */
  withUnit: (value: number) => string;
  unit: string;
  info: ReactNode;
  /** What the number does, with the number in it. */
  effect: (value: number) => string;
  /** Said when what is typed cannot be saved. */
  problem: string;
}

const GROUPS: ReadonlyArray<{ title: string; settings: readonly SettingText[] }> = [
  {
    title: "Quantities",
    settings: [
      {
        key: "variationTolerancePct",
        title: "Variation order tolerance",
        icon: Percent,
        unit: "%",
        withUnit: (value) => `${show(value)}%`,
        info: (
          <>
            How far a quantity may go above the BOQ before it needs an approved{" "}
            <Link href="/project-management/boq/variation-orders" className={TIP_LINK}>
              variation order
            </Link>
            . Without one, the rest cannot be indented, ordered or billed.
          </>
        ),
        effect: (value) => `For a BOQ quantity of 100, up to ${show(100 + value)} needs no variation order.`,
        problem: "Enter a number from 0 to 100.",
      },
      {
        key: "plausibilityLimitPct",
        title: "Survey plausibility limit",
        icon: Ruler,
        unit: "%",
        withUnit: (value) => `${show(value)}%`,
        info: "A surveyed quantity further from the BOQ than this is taken for a measuring mistake, not a real variation: it has to be surveyed again before it can be approved.",
        effect: (value) =>
          value < 100
            ? `For a BOQ quantity of 100, a survey above ${show(100 + value)} or below ${show(100 - value)} has to be done again.`
            : `For a BOQ quantity of 100, a survey above ${show(100 + value)} has to be done again.`,
        problem: "Enter 1 or more.",
      },
    ],
  },
  {
    title: "Time",
    settings: [
      {
        key: "leadTimeDays",
        title: "Procurement lead time",
        icon: Truck,
        unit: "days",
        withUnit: days,
        info: (
          <>
            From the RFQ to delivery at site: quotes, order, manufacturing, inspection, dispatch and transit. The{" "}
            <Link href="/project-management/requirement-planner" className={TIP_LINK}>
              Requirement Planner
            </Link>{" "}
            counts back this far from the day an item is needed at site.
          </>
        ),
        effect: (value) =>
          value === 0
            ? "An item is to be indented on the day it is needed at site."
            : `An item is to be indented ${days(value)} before it is needed at site.`,
        problem: "Enter 0 or more.",
      },
      {
        key: "stallDays",
        title: "Stalled after",
        icon: Clock,
        unit: "days",
        withUnit: days,
        info: "How long something may wait before the project's reports call it stalled: an RFQ that was sent, an inspection or MDCC that was requested, a DI that was issued, an MVAC with the client.",
        effect: (value) => `Reports show a record as stalled once it has waited ${days(value)}.`,
        problem: "Enter 1 or more.",
      },
    ],
  },
];

const ALL_SETTINGS = GROUPS.flatMap((group) => group.settings);
const fieldId = (key: GeneralSettingKey) => `general-${key}`;

export interface GeneralSettingsViewProps {
  saved: GeneralSettingsValues;
  canEdit: boolean;
  /** Writes the changed settings, given every value as it should be. */
  onSave: (values: GeneralSettingsValues, changed: readonly GeneralSettingKey[]) => Promise<GeneralSaveResult>;
}

export function GeneralSettingsView({ saved, canEdit, onSave }: GeneralSettingsViewProps) {
  /** Only what was typed: everything else follows the saved values, also when those are read again. */
  const [typed, setTyped] = useState<Partial<GeneralSettingsDraft>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [failure, setFailure] = useState("");

  const draft: GeneralSettingsDraft = { ...generalDraft(saved), ...typed };
  const { changed, wrong } = checkGeneralDraft(draft, saved);
  const change = (key: GeneralSettingKey, text: string) => {
    setFailure("");
    setTyped((current) => ({ ...current, [key]: text }));
  };
  const valueOf = (key: GeneralSettingKey) => parseGeneralSetting(key, draft[key]) ?? saved[key];

  const save = async () => {
    setFailure("");
    setIsSaving(true);
    const values = Object.fromEntries(
      ALL_SETTINGS.map(({ key }) => [key, changed.includes(key) ? valueOf(key) : saved[key]]),
    ) as unknown as GeneralSettingsValues;
    const result = await onSave(values, changed).catch(
      (): GeneralSaveResult => ({ saved: false, message: "The settings could not be saved. Please try again." }),
    );
    setIsSaving(false);
    if (result.saved) setTyped({});
    else setFailure(result.message);
  };

  return (
    <>
      {canEdit ? null : (
        <p className="text-sm text-muted-foreground">You can see these settings but not change them.</p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" inert={isSaving}>
        {GROUPS.map((group) => (
          <section
            key={group.title}
            aria-label={group.title}
            className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
          >
            <SectionHeader title={group.title} />
            <div className="mt-1 divide-y divide-border/60">
              {group.settings.map((setting) => (
                <SettingRow
                  key={setting.key}
                  setting={setting}
                  text={draft[setting.key]}
                  value={valueOf(setting.key)}
                  before={changed.includes(setting.key) ? saved[setting.key] : null}
                  isWrong={wrong.includes(setting.key)}
                  canEdit={canEdit}
                  onChange={(text) => change(setting.key, text)}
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
            ) : wrong.length ? (
              `Correct the marked ${wrong.length === 1 ? "setting" : "settings"} first`
            ) : (
              `${changed.length} ${changed.length === 1 ? "setting" : "settings"} changed`
            )
          }
          isSaving={isSaving}
          saveLabel="Save settings"
          onDiscard={() => {
            setFailure("");
            setTyped({});
          }}
          onSave={() => {
            if (wrong.length) focusSettingsField(fieldId(wrong[0]));
            else setIsAsking(true);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Change this for every project?"
        description="Every project in Project Management works with these settings from now on."
        confirmLabel="Save settings"
        cancelLabel="Go back"
        onConfirm={() => {
          void save();
        }}
      >
        <ul className="space-y-1.5 rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
          {ALL_SETTINGS.filter(({ key }) => changed.includes(key)).map(({ key, title, withUnit }) => (
            <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span>{title}</span>
              <span className="tabular-nums">
                {withUnit(saved[key])} <span aria-hidden="true">→</span>
                <span className="sr-only"> becomes </span> <b>{withUnit(valueOf(key))}</b>
              </span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
      <SettingsLeaveGuard when={canEdit && changed.length > 0} />
    </>
  );
}

function SettingRow({
  setting,
  text,
  value,
  before,
  isWrong,
  canEdit,
  onChange,
}: {
  setting: SettingText;
  text: string;
  value: number;
  /** The saved value, once this one differs from it. */
  before: number | null;
  isWrong: boolean;
  canEdit: boolean;
  onChange: (text: string) => void;
}) {
  const { key, title, icon: Icon, unit, withUnit, info, effect, problem } = setting;
  const { min, max = Number.POSITIVE_INFINITY } = GENERAL_LIMITS[key];
  const id = fieldId(key);
  const name = title.toLowerCase();
  const standard = STANDARD_GENERAL_SETTINGS[key];

  return (
    <div className="flex flex-col gap-3 py-4 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
      <div className="flex min-w-0 items-start gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700"
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5">
            <Label htmlFor={id} className="py-1 text-sm font-semibold">
              {title}
            </Label>
            <InfoTip label={`About ${name}`} className="-m-2 h-9 w-9">
              {info}
              <span className="mt-2 block">The standard value is {withUnit(standard)}.</span>
            </InfoTip>
            {before !== null ? (
              <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                was {withUnit(before)}
              </span>
            ) : null}
          </div>
          <div id={`${id}-message`} className="text-xs text-muted-foreground">
            {isWrong ? <SettingsFieldError>{problem}</SettingsFieldError> : effect(value)}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 max-sm:pl-12">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Less ${name}`}
          disabled={!canEdit || value <= min}
          onClick={() => onChange(String(stepGeneralSetting(key, value, -1)))}
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          disabled={!canEdit}
          aria-invalid={isWrong || undefined}
          aria-describedby={`${id}-message`}
          className={cn(
            "w-20 text-center text-base font-semibold tabular-nums",
            isWrong && "border-rose-500 focus-visible:ring-rose-500",
          )}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`More ${name}`}
          disabled={!canEdit || value >= max}
          onClick={() => onChange(String(stepGeneralSetting(key, value, 1)))}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </Button>
        <span className="w-9 pl-1 text-sm text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}
