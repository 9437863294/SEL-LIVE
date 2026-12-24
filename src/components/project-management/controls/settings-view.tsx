"use client";

/**
 * Project Controls › Settings: when a record counts as due soon, and each register's categories and
 * fields. One set of settings serves every project, so it opens without one.
 *
 * What is changed is held here until it is saved; leaving asks first, whichever way somebody leaves.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Eye, LineChart, RotateCcw, Settings } from "lucide-react";
import {
  CONTROLS_GRADIENT,
  ControlsPage,
  controlsHref,
  type ControlsData,
} from "@/components/project-management/controls/controls-ui";
import { RegisterSettingsCard, categoryBoxId } from "@/components/project-management/controls/settings-register-card";
import { ControlsError, useControlsData } from "@/components/project-management/controls/use-controls-data";
import { useBackLayer } from "@/components/project-management/controls/use-controls-url";
import { useFocusReturn } from "@/components/project-management/controls/use-focus-return";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { INVALID_CONTROL, SettingsField, focusSettingsField } from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  CONTROL_REGISTERS,
  CONTROL_REGISTER_KEYS,
  type ControlRegisterKey,
} from "@/lib/project-management-controls";
import {
  categoryCounts,
  changedParts,
  defaultRegisterDraft,
  defaultSettingsDraft,
  draftFromSettings,
  isAtDefaults,
  settingsFromDraft,
  settingsProblems,
  type ControlsSettingsDraft,
  type SettingsProblem,
} from "@/lib/project-management-controls-settings-form";
import { cn } from "@/lib/utils";

const DUE_SOON_ID = "controls-due-soon";
const DUE_SOON_CHOICES = [7, 14, 30] as const;

/* ── Due soon ───────────────────────────────────────────────────────────────────────────────── */

function DueSoonCard({
  value,
  savedDays,
  problem,
  canEdit,
  onChange,
}: {
  value: string;
  savedDays: number;
  problem?: string;
  canEdit: boolean;
  onChange: (value: string) => void;
}) {
  const isChanged = value.trim() !== String(savedDays);
  return (
    <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:px-5">
      <SettingsField
        id={DUE_SOON_ID}
        label="Due soon"
        info="How many days before its date a record starts to count as due soon, in every register and on the dashboard."
        error={problem}
        note={isChanged ? <span className="font-medium text-amber-700">Not saved: it was {savedDays} days</span> : undefined}
      >
        {(control) => (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Input
                {...control}
                value={value}
                inputMode="numeric"
                autoComplete="off"
                maxLength={3}
                disabled={!canEdit}
                onChange={(event) => onChange(event.target.value)}
                className={cn("w-20 text-right text-base font-semibold tabular-nums text-foreground", problem && INVALID_CONTROL)}
              />
              days before the date
            </span>
            {canEdit ? (
              <span className="flex gap-1.5" role="group" aria-label="Usual choices">
                {DUE_SOON_CHOICES.map((days) => {
                  const isChosen = value.trim() === String(days);
                  return (
                    <button
                      key={days}
                      type="button"
                      aria-pressed={isChosen}
                      onClick={() => onChange(String(days))}
                      className={cn(
                        "min-h-9 whitespace-nowrap rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isChosen
                          ? "border-violet-200 bg-violet-100 text-violet-700"
                          : "border-border/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {days} days
                    </button>
                  );
                })}
              </span>
            ) : null}
          </div>
        )}
      </SettingsField>
    </section>
  );
}

/* ── States ─────────────────────────────────────────────────────────────────────────────────── */

function SettingsSkeleton() {
  return (
    <div className="space-y-4" role="status">
      <Skeleton className="h-24 rounded-2xl" />
      {CONTROL_REGISTER_KEYS.map((key) => (
        <Skeleton key={key} className="h-[62px] rounded-2xl" />
      ))}
      <span className="sr-only">Loading the settings…</span>
    </div>
  );
}

/** Where a problem is put right. */
function problemBoxId({ register, id }: SettingsProblem, draft: ControlsSettingsDraft): string {
  if (!register) return DUE_SOON_ID;
  const place = draft.registers[register].categories.findIndex((row) => row.id === id);
  return categoryBoxId(register, place < 0 ? "new" : place);
}

/* ── The form ───────────────────────────────────────────────────────────────────────────────── */

type ResetRequest = ControlRegisterKey | "all";

function SettingsForm({
  data,
  edited,
  setEdited,
}: {
  data: ControlsData;
  /** `null` until something is changed. */
  edited: ControlsSettingsDraft | null;
  setEdited: (draft: ControlsSettingsDraft | null) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { settings: saved, records, rights } = data;
  const canEdit = rights.editSettings;
  const draft = useMemo(() => edited ?? draftFromSettings(saved), [edited, saved]);
  const counts = useMemo(
    () => new Map(CONTROL_REGISTER_KEYS.map((key) => [key, categoryCounts(records, key)])),
    [records],
  );
  const [open, setOpen] = useState<readonly ControlRegisterKey[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [reset, setReset] = useState<ResetRequest | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  /** Why the last save failed, until something is changed again. */
  const [failure, setFailure] = useState<{ text: string; draft: ControlsSettingsDraft | null } | null>(null);

  const parts = changedParts(saved, draft);
  const problems = settingsProblems(draft);
  const isChanged = edited !== null && parts.length > 0;

  /** They have agreed to lose what they changed, so nothing asks again. */
  const [hasAgreed, setHasAgreed] = useState(false);
  const isHeld = isChanged && !hasAgreed;
  const rememberFocus = useFocusReturn(isAsking || reset !== null);
  const askToReset = (what: ResetRequest) => {
    rememberFocus();
    setReset(what);
  };
  /* Back, on a phone, is the usual way off a page, and nothing else can hold it. */
  const dropBackEntry = useBackLayer("settings", isHeld, () => {
    if (!isSaving) {
      rememberFocus();
      setIsAsking(true);
    }
    return false;
  });
  const wasChanged = useRef(false);
  useEffect(() => {
    if (wasChanged.current && !isChanged) dropBackEntry();
    wasChanged.current = isChanged;
  }, [dropBackEntry, isChanged]);

  const setRegister = (key: ControlRegisterKey, next: ControlsSettingsDraft["registers"][ControlRegisterKey]) =>
    setEdited({ ...draft, registers: { ...draft.registers, [key]: next } });

  const save = async () => {
    const [problem] = problems;
    if (problem) {
      const { register } = problem;
      if (register && !open.includes(register)) setOpen([...open, register]);
      focusSettingsField(problemBoxId(problem, draft));
      return;
    }
    setIsSaving(true);
    setFailure(null);
    try {
      await data.saveSettings(settingsFromDraft(draft));
      setEdited(null);
      toast({ title: "Settings saved", description: "They apply to every project." });
    } catch (error) {
      if (!(error instanceof ControlsError)) console.error("Failed to save the Project Controls settings:", error);
      // Said beside the button: a toast would lie over it.
      setFailure({
        draft: edited,
        text: error instanceof ControlsError ? error.message : "The settings were not saved. Check the connection, then try again.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const label = reset && reset !== "all" ? CONTROL_REGISTERS[reset].label : "";

  return (
    <>
      {canEdit ? null : (
        <p className="flex items-start gap-2.5 rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm sm:px-5">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          You can look at these settings, not change them. They serve every project, so changing them needs “Edit Settings” on Project
          Controls for all projects.
        </p>
      )}
      <DueSoonCard
        value={draft.dueSoonDays}
        savedDays={saved.dueSoonDays}
        problem={problems.find((problem) => problem.register === null)?.text}
        canEdit={canEdit && !isSaving}
        onChange={(dueSoonDays) => setEdited({ ...draft, dueSoonDays })}
      />
      {CONTROL_REGISTER_KEYS.map((key) => (
        <RegisterSettingsCard
          key={key}
          register={key}
          saved={saved.registers[key]}
          draft={draft.registers[key]}
          problems={problems.filter((problem) => problem.register === key)}
          counts={counts.get(key)!}
          canEdit={canEdit && !isSaving}
          isOpen={open.includes(key)}
          onToggle={() => setOpen(open.includes(key) ? open.filter((entry) => entry !== key) : [...open, key])}
          onChange={(next) => setRegister(key, next)}
          onReset={() => askToReset(key)}
        />
      ))}
      <Link
        href={controlsHref("settings/earned-value", data.project?.mappingId ?? "")}
        className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
      >
        <DprGradientChip icon={LineChart} colours={CONTROLS_GRADIENT} className="h-9 w-9 rounded-xl" iconClassName="h-[18px] w-[18px]" />
        <span className="min-w-0 flex-1 text-[15px] font-semibold tracking-tight">Earned value rules</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
      {canEdit && !isAtDefaults(draft) ? (
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" className="h-9" disabled={isSaving} onClick={() => askToReset("all")}>
            <RotateCcw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
            Put everything back to defaults
          </Button>
        </div>
      ) : null}

      {isChanged ? (
        <SettingsSaveBar
          summary={
            problems.length ? (
              <span className="text-rose-700">
                {problems.length === 1 ? "1 thing" : `${problems.length} things`} to put right before saving
              </span>
            ) : failure && failure.draft === edited ? (
              <span className="text-rose-700">{failure.text}</span>
            ) : (
              <span className="[overflow-wrap:anywhere]">Not saved yet: {parts.join(", ")}</span>
            )
          }
          isSaving={isSaving}
          onDiscard={() => setEdited(null)}
          onSave={() => void save()}
        />
      ) : null}
      <SettingsLeaveGuard when={isHeld} />

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Leave without saving?"
        description="What you changed here has not been saved and will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => {
          setHasAgreed(true);
          // Past this page's own entry as well as the one that held it open. In a tab of its own there
          // is nothing before it, so the module's dashboard it is.
          if (window.history.length > 2) window.history.go(-2);
          else router.push(controlsHref("", data.project?.mappingId ?? ""));
        }}
      />
      <ConfirmDialog
        open={reset !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setReset(null);
        }}
        title={reset === "all" ? "Put everything back to defaults?" : `Put ${label} back to defaults?`}
        description={
          reset === "all"
            ? "The due-soon days, the registers in use, their categories and their fields go back to how they first were. Nothing is saved until you choose Save changes."
            : "It is in use again, with the categories and fields it first had. Nothing is saved until you choose Save changes."
        }
        confirmLabel="Back to defaults"
        onConfirm={() => {
          if (reset === "all") setEdited(defaultSettingsDraft(saved));
          else if (reset) setRegister(reset, defaultRegisterDraft(reset, saved));
        }}
      />
    </>
  );
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

export function SettingsView() {
  const data = useControlsData();
  // Kept here, so opening another project does not lose what was typed while its records load.
  const [edited, setEdited] = useState<ControlsSettingsDraft | null>(null);
  return (
    <ControlsPage title="Settings" icon={Settings} project={data.project}>
      {data.isLoading ? (
        <SettingsSkeleton />
      ) : !data.rights.viewSettings ? (
        <PmAccessDenied what="see the Project Controls settings" />
      ) : data.hasFailed ? (
        // Never the form: with nothing read it would show the defaults, and saving would overwrite.
        <PmLoadError
          message="The settings could not be loaded. Check the connection and try again."
          onRetry={data.reload}
          retrying={data.isReloading}
        />
      ) : (
        <SettingsForm data={data} edited={edited} setEdited={setEdited} />
      )}
    </ControlsPage>
  );
}
