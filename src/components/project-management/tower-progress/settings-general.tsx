"use client";

/**
 * Settings › General (`/settings/general`): the evidence rules (block or warn, GPS, verification,
 * client photographs), the delay threshold, and the organisation stamped on report photographs —
 * with a preview of the watermark as it will read.
 *
 * Laid out in the compact tabular design every settings page shares (settings-compact.tsx; the
 * user, 2026-12-04: "make the complete setting page like same design"): a thin grey-titled card per
 * area, its settings as label / value rows.
 */

import { Camera, ShieldCheck, Stamp } from "lucide-react";
import type { EvidenceEnforcementMode, TowerProgressSettings } from "@/lib/project-management-tower-progress";
import { InfoTip } from "@/components/shared/info-tip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import {
  SettingsPageFrame,
  towerSettingsArea,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import { ConfigCard, ConfigRow, ConfigTable, Segmented } from "./settings-compact";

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

/** A small switch with its On / Off word, for a value cell. */
function OnOffSwitch({
  id,
  label,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label htmlFor={id} className="inline-flex items-center gap-2 text-[11px] font-medium">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
      <span className={cn("w-7 font-bold", checked ? "text-emerald-700" : "text-muted-foreground")}>
        {checked ? "On" : "Off"}
      </span>
    </label>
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
  const mode = MODES.find((entry) => entry.mode === draft.evidenceEnforcement) ?? MODES[0];

  return (
    <div className="min-w-0 space-y-2.5">
      <div className="grid grid-cols-1 items-start gap-2.5 xl:grid-cols-2">
        {/* ── Photographic evidence ── */}
        <ConfigCard
          title="Photographic evidence"
          badge={<Camera className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />}
          note="When an activity is marked complete without its photographs"
          tip={
            <InfoTip label="About the evidence rule">
              The project-wide rule. An activity can make its photographs required, optional or hidden
              on its own page under Activities, in Progress form.
            </InfoTip>
          }
        >
          <ConfigTable minWidth="min-w-[440px]">
            <ConfigRow
              label="Evidence rule"
              invalid={errorFields.has("evidenceEnforcement")}
              tip={<InfoTip label={`About “${mode.title}”`}>{mode.tip}</InfoTip>}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Segmented
                  label="Evidence rule"
                  value={draft.evidenceEnforcement}
                  disabled={disabled}
                  onChange={(value) => set("evidenceEnforcement", value)}
                  options={MODES.map((entry) => ({ value: entry.mode, label: entry.title }))}
                />
                <span className="text-[11px] text-muted-foreground">{mode.line}</span>
              </div>
            </ConfigRow>

            <ConfigRow
              label="Require a GPS fix"
              invalid={errorFields.has("requireGps")}
              tip={
                <InfoTip label="About requiring a GPS fix">
                  Every progress update must carry coordinates from the device that recorded it. An
                  activity can choose otherwise on its own page under Activities, in Progress form.
                </InfoTip>
              }
            >
              <OnOffSwitch
                id="tp-require-gps"
                label="Require a GPS fix"
                checked={draft.requireGps}
                onChange={(value) => set("requireGps", value)}
                disabled={disabled}
              />
            </ConfigRow>

            <ConfigRow
              label="Require verification"
              invalid={errorFields.has("requireVerification")}
              tip={
                <InfoTip label="About requiring verification">
                  Updates wait in the Verify queue and count as approved only once someone with Verify
                  Progress approves them. Off: every update is approved as it is saved.
                </InfoTip>
              }
            >
              <OnOffSwitch
                id="tp-require-verification"
                label="Require verification"
                checked={draft.requireVerification}
                onChange={(value) => set("requireVerification", value)}
                disabled={disabled}
              />
            </ConfigRow>

            <ConfigRow
              label="Client reports: verified only"
              invalid={errorFields.has("clientReportsRequireApprovedPhotos")}
              tip={
                <InfoTip label="About client reports using verified photographs only">
                  Photographs not yet verified are held back from client-facing reports.
                </InfoTip>
              }
            >
              <OnOffSwitch
                id="tp-client-approved"
                label="Client reports use verified photographs only"
                checked={draft.clientReportsRequireApprovedPhotos}
                onChange={(value) => set("clientReportsRequireApprovedPhotos", value)}
                disabled={disabled}
              />
            </ConfigRow>

            <ConfigRow
              label="Delay threshold"
              invalid={errorFields.has("delayThresholdDays")}
              tip={
                <InfoTip label="About the delay threshold">
                  How many days an activity may sit in one status before the Delayed Towers report
                  picks it up.
                </InfoTip>
              }
            >
              <div className="relative inline-block">
                <Input
                  id="tp-delay-threshold"
                  type="number"
                  min={1}
                  max={365}
                  value={draft.delayThresholdDays}
                  disabled={disabled}
                  aria-label="Delay threshold in days"
                  onChange={(event) => set("delayThresholdDays", Number(event.target.value) || 0)}
                  className={cn(
                    "h-7 w-24 pr-10 text-right text-[12.5px] tabular-nums",
                    errorFields.has("delayThresholdDays") && "border-destructive",
                  )}
                />
                <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[11px] text-muted-foreground">
                  days
                </span>
              </div>
            </ConfigRow>
          </ConfigTable>

          {draft.clientReportsRequireApprovedPhotos && !draft.requireVerification ? (
            <p className="border-t border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] text-sky-900">
              <strong>These two settings work together</strong> — with verification switched off,
              updates are approved as they are saved, so requiring verified photographs in client
              reports changes nothing.
            </p>
          ) : null}
        </ConfigCard>

        {/* ── Report watermark ── */}
        <ConfigCard
          title="Report watermark"
          badge={<Stamp className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden="true" />}
          note="Stamped on every report photograph"
          tip={
            <InfoTip label="About the report watermark">
              Shown over report photographs, and burnt into a photograph when it is downloaded, beside
              the project, tower, activity, date and GPS. The stored photograph is never altered.
            </InfoTip>
          }
        >
          <ConfigTable minWidth="min-w-[400px]">
            <ConfigRow label="Organisation" invalid={errorFields.has("watermarkOrganisation")}>
              <Input
                id="tp-watermark-org"
                value={draft.watermarkOrganisation}
                disabled={disabled}
                maxLength={120}
                aria-label="Watermark organisation"
                onChange={(event) => set("watermarkOrganisation", event.target.value)}
                className={cn(
                  "h-7 min-w-0 text-[12.5px] font-medium",
                  errorFields.has("watermarkOrganisation") && "border-destructive",
                )}
              />
            </ConfigRow>
            <ConfigRow label="Preview">
              <div
                className="keep-light min-w-0 max-w-xs rounded-md bg-black/80 px-2.5 py-2 text-[10.5px] leading-tight text-white"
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
            </ConfigRow>
          </ConfigTable>
        </ConfigCard>
      </div>

      <p className="flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Photographs each activity asks for are set per activity, in Activities.
      </p>
    </div>
  );
}
