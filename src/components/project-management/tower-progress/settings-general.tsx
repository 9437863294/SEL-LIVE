"use client";

/**
 * Settings › General (`/settings/general`): the evidence rules (block or warn, GPS, verification,
 * client photographs), the delay threshold, and the organisation stamped on report photographs —
 * with a preview of the watermark as it will read.
 */

import { Camera, ShieldCheck, Stamp } from "lucide-react";
import type { EvidenceEnforcementMode, TowerProgressSettings } from "@/lib/project-management-tower-progress";
import { DprReportCallout, DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import {
  SettingsPageFrame,
  towerSettingsArea,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import { SettingsSwitchRow } from "./settings-parts";

export type GeneralKey =
  | "evidenceEnforcement"
  | "requireGps"
  | "requireVerification"
  | "clientReportsRequireApprovedPhotos"
  | "delayThresholdDays"
  | "watermarkOrganisation";

export const GENERAL_SETTINGS_KEYS: readonly GeneralKey[] = [
  "evidenceEnforcement",
  "requireGps",
  "requireVerification",
  "clientReportsRequireApprovedPhotos",
  "delayThresholdDays",
  "watermarkOrganisation",
];

const MODES: ReadonlyArray<{ mode: EvidenceEnforcementMode; title: string; line: string; tip: string }> = [
  {
    mode: "block",
    title: "Block the completion",
    line: "Completed waits for every required photograph",
    tip: "The activity cannot be set to Completed until every required photograph is uploaded. The strongest control, and the one to aim for.",
  },
  {
    mode: "warn",
    title: "Warn but allow",
    line: "Recorded, and the tower is flagged",
    tip: "Completion is recorded with a warning, the tower is flagged and kept out of client reports, and it stays in the No Photo Evidence report until the photographs arrive. For sites where the crew moves on before an upload can finish.",
  },
];

export type GeneralSettingsValues = Pick<TowerProgressSettings, GeneralKey>;

const GENERAL_PART: TowerSettingsPart<GeneralSettingsValues> = {
  read: (settings) =>
    Object.fromEntries(GENERAL_SETTINGS_KEYS.map((key) => [key, settings[key]])) as GeneralSettingsValues,
  normalise: (values) => ({ ...values, watermarkOrganisation: values.watermarkOrganisation.trim() }),
  merge: (settings, values) => ({ ...settings, ...values }),
  keys: GENERAL_SETTINGS_KEYS,
  owns: (issue) => (GENERAL_SETTINGS_KEYS as readonly string[]).includes(issue.field),
};

/** The General page. */
export function GeneralSettingsPage() {
  const { project } = useTowerProgress();
  const editor = useTowerSettingsPart(GENERAL_PART);
  const area = towerSettingsArea("general");
  const { draft } = editor;
  if (!draft) return null;
  return (
    <SettingsPageFrame title={area.title} icon={area.icon} band={area.band} editor={editor}>
      <GeneralSettings
        draft={draft}
        set={(key, value) => editor.setDraft((current) => ({ ...current, [key]: value }))}
        disabled={editor.disabled}
        projectName={project?.projectName}
        errorFields={editor.errorKeys}
      />
    </SettingsPageFrame>
  );
}

export function GeneralSettings({
  draft,
  set,
  disabled,
  projectName,
  errorFields,
}: {
  draft: GeneralSettingsValues;
  set: <K extends GeneralKey>(key: K, value: TowerProgressSettings[K]) => void;
  disabled: boolean;
  projectName?: string;
  /** Settings keys a refused save names. */
  errorFields: ReadonlySet<string>;
}) {
  return (
    <div className="min-w-0 space-y-4">
      <DprReportCard
        icon={Camera}
        colours={["#fda4af", "#e11d48"]}
        title="Photographic evidence"
        subtitle="When an activity is marked complete without its photographs"
        aside={
          <InfoTip label="About the evidence rule">
            The project-wide rule. An activity can make its photographs required, optional or hidden
            on its own page under Activities, in Progress form.
          </InfoTip>
        }
      >
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Evidence rule">
            {MODES.map(({ mode, title, line, tip }) => {
              const selected = draft.evidenceEnforcement === mode;
              return (
                <div
                  key={mode}
                  className={cn(
                    "flex min-w-0 items-start gap-3 rounded-xl border p-3 transition-colors",
                    selected ? "border-rose-300 bg-rose-50" : "border-border/60",
                  )}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => set("evidenceEnforcement", mode)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left disabled:cursor-not-allowed"
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2",
                        selected ? "border-rose-600" : "border-muted-foreground/40",
                      )}
                      aria-hidden="true"
                    >
                      {selected ? <span className="h-2 w-2 rounded-full bg-rose-600" /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">{title}</span>
                      <span className="block text-xs text-muted-foreground">{line}</span>
                    </span>
                  </button>
                  <InfoTip label={`About “${title}”`}>{tip}</InfoTip>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SettingsSwitchRow
              id="tp-require-gps"
              label="Require a GPS fix"
              tip="Every progress update must carry coordinates from the device that recorded it. An activity can choose otherwise on its own page under Activities, in Progress form."
              checked={draft.requireGps}
              onChange={(value) => set("requireGps", value)}
              disabled={disabled}
            />
            <SettingsSwitchRow
              id="tp-require-verification"
              label="Require verification"
              tip="Updates wait in the Verify queue and count as approved only once someone with Verify Progress approves them. Off: every update is approved as it is saved."
              checked={draft.requireVerification}
              onChange={(value) => set("requireVerification", value)}
              disabled={disabled}
            />
            <SettingsSwitchRow
              id="tp-client-approved"
              label="Client reports use verified photographs only"
              tip="Photographs not yet verified are held back from client-facing reports."
              checked={draft.clientReportsRequireApprovedPhotos}
              onChange={(value) => set("clientReportsRequireApprovedPhotos", value)}
              disabled={disabled}
            />
            <div
              className={cn(
                "flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2",
                errorFields.has("delayThresholdDays") && "border-destructive",
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Label htmlFor="tp-delay-threshold" className="text-sm font-semibold">
                  Delay threshold
                </Label>
                <InfoTip label="About the delay threshold">
                  How many days an activity may sit in one status before the Delayed Towers report
                  picks it up.
                </InfoTip>
              </div>
              <div className="relative">
                <Input
                  id="tp-delay-threshold"
                  type="number"
                  min={1}
                  max={365}
                  value={draft.delayThresholdDays}
                  disabled={disabled}
                  onChange={(event) => set("delayThresholdDays", Number(event.target.value) || 0)}
                  className="h-9 w-28 pr-12 text-right tabular-nums"
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                  days
                </span>
              </div>
            </div>
          </div>

          {draft.clientReportsRequireApprovedPhotos && !draft.requireVerification ? (
            <DprReportCallout tone="info" title="These two settings work together">
              With verification switched off, updates are approved as they are saved — so requiring
              verified photographs in client reports changes nothing.
            </DprReportCallout>
          ) : null}
        </div>
      </DprReportCard>

      <DprReportCard
        icon={Stamp}
        colours={["#c4b5fd", "#7c3aed"]}
        title="Report watermark"
        subtitle="Stamped on every report photograph"
        aside={
          <InfoTip label="About the report watermark">
            Shown over report photographs, and burnt into a photograph when it is downloaded, beside
            the project, tower, activity, date and GPS. The stored photograph is never altered.
          </InfoTip>
        }
      >
        <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:px-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="tp-watermark-org" className="text-sm font-semibold">
              Organisation
            </Label>
            <Input
              id="tp-watermark-org"
              value={draft.watermarkOrganisation}
              disabled={disabled}
              maxLength={120}
              onChange={(event) => set("watermarkOrganisation", event.target.value)}
              className={cn("h-10", errorFields.has("watermarkOrganisation") && "border-destructive")}
            />
          </div>
          <div
            className="keep-light min-w-0 rounded-xl bg-black/80 p-3 text-[11px] leading-tight text-white"
            aria-label="Watermark preview"
          >
            <span className="block truncate font-bold tracking-wide">
              {draft.watermarkOrganisation.toUpperCase() || "ORGANISATION"}
            </span>
            <span className="block truncate">Project: {projectName ?? "—"}</span>
            <span className="block">Location No: 37</span>
            <span className="block">Tower: T-037</span>
            <span className="block">Activity: Erection</span>
            <span className="block">Date: 24-Aug-2026 11:32</span>
            <span className="block">GPS: 20.3456, 85.4567</span>
          </div>
        </div>
      </DprReportCard>

      <p className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Photographs each activity asks for are set per activity, in Activities.
      </p>
    </div>
  );
}
