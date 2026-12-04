"use client";

/**
 * What every Tower Progress settings page shares since the settings became a hub with one page per
 * area (the user, 2026-12-02: "the complete setting page and the tabs and sub pages layout are not
 * good make it in better manner"): the list of areas, the draft-and-save hook, and the page frame —
 * the headline band with Reset and Save, the read-only note, the problems a refused save found, and
 * a save bar that follows the page down while there are unsaved changes.
 *
 * Each page edits one part of the settings and saves only that part's changes: it is merged into
 * the settings as last loaded (`TowerSettingsPart.merge`) and written by `saveTowerProgressSettings`,
 * then the workspace reloads so every screen picks the new settings up.
 */

import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Info,
  Layers,
  ListPlus,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import {
  TOWER_PROGRESS_PERMISSION_RESOURCE,
  towerProgressHref,
  validateTowerProgressSettings,
  type SettingsValidationError,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { saveTowerProgressSettings, type TowerSettingsKey } from "@/lib/project-management-tower-service";
import type { HeroBandColour, HeroCrumb } from "@/components/project-management/hero-band";
import { DprMessages } from "@/components/project-management/dpr/dpr-shell";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressShell } from "./tower-progress-ui";

/* ── Areas ──────────────────────────────────────────────────────────────────────────────────── */

export type TowerSettingsArea = "general" | "activities" | "fields" | "control";

export interface TowerSettingsAreaDef {
  id: TowerSettingsArea;
  /** The page under /settings. */
  segment: string;
  title: string;
  /** What the hub tile says it holds. */
  description: string;
  icon: LucideIcon;
  /** The tile's band, light to dark. */
  colours: readonly [string, string];
  /** The page's headline band. */
  band: HeroBandColour;
}

/** The settings areas, in hub order. Their ids are also the old `?tab=` values. */
export const TOWER_SETTINGS_AREAS: readonly TowerSettingsAreaDef[] = [
  {
    id: "general",
    segment: "general",
    title: "General",
    description: "Photographic evidence, GPS, verification, the delay threshold and the report watermark.",
    icon: Settings2,
    colours: ["#94a3b8", "#334155"],
    band: "slate",
  },
  {
    id: "activities",
    segment: "activities",
    title: "Activities",
    description: "The project's activities: their order, recording style, progress form, photographs and fields.",
    icon: Layers,
    colours: ["#fdba74", "#ea580c"],
    band: "ember",
  },
  {
    id: "fields",
    segment: "tower-fields",
    title: "Tower fields",
    description: "The project's own fields on every tower — a village, a chainage, a foundation type.",
    icon: ListPlus,
    colours: ["#6ee7b7", "#059669"],
    band: "emerald",
  },
  {
    id: "control",
    segment: "field-control",
    title: "Field control",
    description: "Rename, hide or require the standard fields of the tower form and the progress form.",
    icon: SlidersHorizontal,
    colours: ["#7dd3fc", "#0284c7"],
    band: "sky",
  },
];

export const isTowerSettingsArea = (value: string | null | undefined): value is TowerSettingsArea =>
  TOWER_SETTINGS_AREAS.some((area) => area.id === value);

export function towerSettingsArea(id: TowerSettingsArea): TowerSettingsAreaDef {
  return TOWER_SETTINGS_AREAS.find((area) => area.id === id) ?? TOWER_SETTINGS_AREAS[0];
}

/** `/settings` itself, or one of its pages: `towerSettingsHref(id, "activities/survey")`. */
export function towerSettingsHref(mappingId: string, segment = ""): string {
  return towerProgressHref(mappingId, segment ? `settings/${segment}` : "settings");
}

/** A deep copy safe to edit — settings are plain JSON (serialiseTowerConfig relies on it too). */
export function cloneSettingsValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/* ── Draft and save ─────────────────────────────────────────────────────────────────────────── */

/** One page's part of the settings, and how it goes in and out of the whole. */
export interface TowerSettingsPart<T> {
  /** The part as the loaded settings hold it, as an editable copy; undefined when it is not there
   *  (an activity that was deleted) — the page then keeps what it has. */
  read: (settings: TowerProgressSettings) => T | undefined;
  /** The part as it is saved: names trimmed, defaults left out. Also what "unsaved" compares. */
  normalise: (part: T) => T;
  /** The whole settings object with this part in place — what is validated and written. */
  merge: (settings: TowerProgressSettings, part: T) => TowerProgressSettings;
  /** The settings keys this part writes; the rest of the document is left as it is stored. */
  keys: readonly TowerSettingsKey[];
  /** Whether a problem `validateTowerProgressSettings` reports is this page's to fix. */
  owns: (issue: SettingsValidationError, part: T) => boolean;
  /** Last touches made only when saving (a new activity's key). */
  prepare?: (part: T, settings: TowerProgressSettings) => T;
}

export interface TowerSettingsEditor<T> {
  draft: T | undefined;
  setDraft: (update: (current: T) => T) => void;
  isDirty: boolean;
  canEdit: boolean;
  /** Inputs are read-only: no Edit Settings right, or a save is running. */
  disabled: boolean;
  isSaving: boolean;
  /** This page's problems, shown once a save has been tried. */
  issues: SettingsValidationError[];
  showErrors: boolean;
  /** Keys and field ids named by the problems, for red outlines. */
  errorKeys: ReadonlySet<string>;
  /** Saves the part; resolves to what was saved, or null when refused or failed. */
  save: (options?: { afterWrite?: (saved: T) => void }) => Promise<T | null>;
  reset: () => void;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The draft of one settings part. When a load or a save brings new settings the form is refilled
 * during render — React's pattern for state derived from a prop — rather than from an effect that
 * would paint the stale form first. `part` should be stable (module level, or memoised).
 */
export function useTowerSettingsPart<T>(part: TowerSettingsPart<T>): TowerSettingsEditor<T> {
  const { project, settings, permissions, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const canEdit = permissions.editSettings;

  const [draft, setDraftState] = useState<T | undefined>(() => part.read(settings));
  const [filled, setFilled] = useState({ settings, part });
  if (filled.settings !== settings || filled.part !== part) {
    setFilled({ settings, part });
    const fresh = part.read(settings);
    if (fresh !== undefined) setDraftState(fresh);
  }
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const saved = useMemo(() => {
    const current = part.read(settings);
    return current === undefined ? undefined : part.normalise(current);
  }, [part, settings]);
  const toSave = useMemo(() => (draft === undefined ? undefined : part.normalise(draft)), [part, draft]);
  const isDirty = toSave !== undefined && !sameJson(toSave, saved);

  const issues = useMemo(
    () =>
      toSave === undefined
        ? []
        : validateTowerProgressSettings(part.merge(settings, toSave)).filter((issue) => part.owns(issue, toSave)),
    [part, settings, toSave],
  );
  const errorKeys = useMemo(
    () => (showErrors ? new Set(issues.map((issue) => issue.field)) : new Set<string>()),
    [showErrors, issues],
  );

  const setDraft = (update: (current: T) => T) =>
    setDraftState((current) => (current === undefined ? current : update(current)));

  const reset = () => {
    const fresh = part.read(settings);
    if (fresh !== undefined) setDraftState(fresh);
    setShowErrors(false);
  };

  const save: TowerSettingsEditor<T>["save"] = async (options) => {
    if (!canEdit || toSave === undefined) return null;
    if (issues.length > 0) {
      setShowErrors(true);
      return null;
    }
    if (!project || !actor) return null;
    setIsSaving(true);
    try {
      const final = part.prepare ? part.prepare(toSave, settings) : toSave;
      await saveTowerProgressSettings(project, part.merge(settings, final), actor, { only: part.keys });
      setShowErrors(false);
      options?.afterWrite?.(final);
      toast({ title: "Settings saved" });
      await reload();
      return final;
    } catch (error) {
      console.error("Failed to save Tower Progress settings:", error);
      toast({
        title: "Save failed",
        description: "The Tower Progress settings could not be saved.",
        variant: "destructive",
      });
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  return {
    draft,
    setDraft,
    isDirty,
    canEdit,
    disabled: !canEdit || isSaving,
    isSaving,
    issues,
    showErrors,
    errorKeys,
    save,
    reset,
  };
}

/* ── Page frame ─────────────────────────────────────────────────────────────────────────────── */

/** "You can read these settings but not change them." */
export function SettingsReadOnlyNote() {
  return (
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
        {TOWER_PROGRESS_PERMISSION_RESOURCE}.
      </span>
    </div>
  );
}

/** "Nothing has been saved for this project yet…" — shown until the first save. */
export function SettingsUnsavedProjectNote() {
  const { settings } = useTowerProgress();
  if (settings.updatedAt) return null;
  return (
    <p className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Nothing has been saved for this project yet, so the standard settings are in use.
    </p>
  );
}

/**
 * A settings page: the band (back to the hub, "Tower Progress / Settings / …", Reset and Save), the
 * notes, the page body, and the save bar while there are unsaved changes.
 */
export function SettingsPageFrame<T>({
  title,
  icon,
  crumbs,
  backTo,
  editor,
  actions,
  onSave,
  compact,
  children,
}: {
  title: string;
  icon: LucideIcon;
  /** Kept for the callers that still pass it; the slim bar has one warm colour for every page. */
  band?: HeroBandColour;
  /** Crumbs after "Settings". */
  crumbs?: HeroCrumb[];
  /** Where the back arrow leads without history; defaults to the settings hub. */
  backTo?: string;
  editor: TowerSettingsEditor<T>;
  /** Page actions placed before Reset and Save (Add activity…). */
  actions?: ReactNode;
  /** Replaces the plain save (the activity page goes on to its new address). */
  onSave?: () => void;
  /**
   * Every settings page has the slim bar of the user's tabular mock-up (2026-12-04: "make the
   * complete setting page like same design"); a page may put its own switcher in it (the activity
   * pills) in place of the settings pages' one.
   */
  compact?: { switcher?: ReactNode };
  children: ReactNode;
}) {
  const { mappingId } = useTowerProgress();
  const hub = towerSettingsHref(mappingId);
  const { canEdit, isDirty, isSaving } = editor;
  const canSave = canEdit && isDirty && !isSaving;
  const save = onSave ?? (() => void editor.save());

  return (
    <TowerProgressShell>
      <SettingsCompactBar
        title={title}
        icon={icon}
        backTo={backTo ?? hub}
        crumbs={[{ label: "Settings", href: hub }, ...(crumbs ?? [])]}
        switcher={compact?.switcher}
        actions={actions}
        isDirty={canEdit && isDirty}
        canEdit={canEdit}
        canSave={canSave}
        isSaving={isSaving}
        onReset={editor.reset}
        onSave={save}
      />

      {!canEdit ? <SettingsReadOnlyNote /> : null}
      <SettingsUnsavedProjectNote />
      {editor.showErrors && editor.issues.length ? (
        <DprMessages errors={editor.issues.map((issue) => issue.message)} warnings={[]} />
      ) : null}

      {children}

      {/* The band scrolls away on a long page: changes keep a save within reach at the bottom. */}
      {canEdit && isDirty ? (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-rose-200 bg-background/95 px-4 py-2.5 shadow-lg backdrop-blur">
          <span className="mr-auto text-xs font-semibold text-amber-700 dark:text-amber-300">Unsaved changes</span>
          <Button variant="outline" disabled={isSaving} onClick={editor.reset}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset
          </Button>
          <Button disabled={!canSave} onClick={save}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
        </div>
      ) : null}
    </TowerProgressShell>
  );
}

/**
 * The settings pages as pills — General · Activities · Tower fields · Field control — for the slim
 * bar, the open one highlighted; leaving a page with unsaved changes asks first.
 */
function SettingsAreaSwitcher({ isDirty }: { isDirty: boolean }) {
  const { mappingId } = useTowerProgress();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  return (
    <>
      {TOWER_SETTINGS_AREAS.map((area) => {
        const href = towerSettingsHref(mappingId, area.segment);
        const active = pathname.includes(`/settings/${area.segment}`);
        const Icon = area.icon;
        return (
          <Link
            key={area.id}
            href={href}
            onClick={guardLeave(isDirty, href, setLeavingTo)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold transition",
              active ? "bg-white text-slate-900 shadow-sm" : "bg-white/10 text-white/85 hover:bg-white/20",
            )}
          >
            <Icon className="h-3 w-3" aria-hidden="true" />
            {area.title}
          </Link>
        );
      })}
      <AlertDialog open={Boolean(leavingTo)} onOpenChange={(open) => !open && setLeavingTo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>Your changes on this page are not saved yet.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = leavingTo;
                setLeavingTo(null);
                if (target) router.push(target);
              }}
            >
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * The slim warm bar: back and the title only (the user, 2026-12-04: "keep it minimum design, just
 * keep title and back"), the settings pages as pills, and — for a page that edits — Unsaved / Reset /
 * Save. Every settings page has it; the hub too. Same colour as every Tower Progress page's bar.
 */
export function SettingsCompactBar({
  title,
  backTo,
  switcher,
  actions,
  isDirty = false,
  canEdit = false,
  canSave = false,
  isSaving = false,
  onReset,
  onSave,
}: {
  title: string;
  /** Accepted and not shown: the bar is back and title only (the user, 2026-12-04). */
  icon?: LucideIcon;
  backTo: string;
  /** Accepted and not shown, as `icon`. */
  crumbs?: HeroCrumb[];
  /** Beside the title; the settings pages' switcher when left out. */
  switcher?: ReactNode;
  actions?: ReactNode;
  isDirty?: boolean;
  canEdit?: boolean;
  canSave?: boolean;
  isSaving?: boolean;
  onReset?: () => void;
  onSave?: () => void;
}) {
  const back = useBackNavigation(backTo);
  return (
    <header
      className="keep-light flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-white shadow-sm"
      style={{ backgroundImage: "linear-gradient(95deg, #3b1c14 0%, #783219 35%, #c2491d 72%, #9a241b 100%)" }}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <Link
          href={back.href}
          onClick={back.onClick}
          aria-label={back.label}
          title={back.label}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/20 bg-white/15 transition hover:bg-white/25"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 truncate text-[14px] font-bold tracking-tight text-white">{title}</h1>
        <span className="hidden text-white/25 md:inline" aria-hidden="true">
          |
        </span>
        <div className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto">
          {switcher ?? <SettingsAreaSwitcher isDirty={isDirty} />}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {isDirty ? (
          <span className="rounded border border-amber-300/30 bg-amber-400/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
            Unsaved
          </span>
        ) : null}
        {actions}
        {canEdit ? (
          <>
            <button
              type="button"
              disabled={!canSave}
              onClick={onReset}
              className="flex h-7 items-center gap-1 rounded-md border border-white/20 bg-white/15 px-2.5 text-[11px] font-semibold transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reset
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={onSave}
              className="flex h-7 items-center gap-1 rounded-md bg-white px-3 text-[11px] font-bold text-slate-900 shadow-sm transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3 w-3 text-emerald-600" aria-hidden="true" />
              )}
              Save
            </button>
          </>
        ) : null}
      </div>
    </header>
  );
}

/**
 * A link's click handler that asks before leaving a page with unsaved changes: with none it lets
 * the link work; with some it stops it and hands the address to `ask` (which opens a confirm).
 */
export function guardLeave(isDirty: boolean, href: string, ask: (href: string) => void) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isDirty) return;
    event.preventDefault();
    ask(href);
  };
}
