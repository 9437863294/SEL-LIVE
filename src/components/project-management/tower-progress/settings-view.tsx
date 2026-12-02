"use client";

/**
 * Tower Progress Settings hub (`/settings`), after the Project Management settings hub the user drew
 * (`sel-pm-projects-settings`, settings-hub-view.tsx): the rose band with a quick-link chip per area,
 * then one tile per area — a gradient band with its number, the area's icon overlapping it, what it
 * holds, how it is set now, and "Open →" — and the project's activities, each a link to its own page.
 *
 * Replaced the single page of tabs (the user, 2026-12-02: "the complete setting page and the tabs and
 * sub pages layout are not good"). Each area is its own page with its own Save (settings-editor.tsx);
 * the old `?tab=` links are sent on to them by the page.
 *
 * Everything is one document, `projects/{globalProjectId}/towerProgressSettings/config`, read
 * through `resolveTowerProgressSettings` and written by `saveTowerProgressSettings`.
 */

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, Layers, Settings as SettingsIcon } from "lucide-react";
import {
  TOWER_FORM_FIELDS,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  towerFieldSetting,
  type TowerFormKey,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { HeroChips } from "@/components/project-management/hero-band";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressHero, TowerProgressShell } from "./tower-progress-ui";
import {
  SettingsReadOnlyNote,
  SettingsUnsavedProjectNote,
  TOWER_SETTINGS_AREAS,
  towerSettingsHref,
  type TowerSettingsArea,
} from "./settings-editor";
import { ActivityNumberChip } from "./settings-activities";
import { SettingsPill } from "./settings-parts";

export {
  TOWER_SETTINGS_AREAS,
  isTowerSettingsArea,
  towerSettingsArea,
  type TowerSettingsArea,
} from "./settings-editor";

/** "#7c3aed" → "124, 58, 237". */
const rgbOf = (hex: string): string => {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

const TILE_BAND_DOTS = {
  backgroundImage: "radial-gradient(rgba(255, 255, 255, 0.15) 1.2px, transparent 1.2px)",
  backgroundSize: "16px 16px",
  WebkitMaskImage: "linear-gradient(120deg, transparent 30%, #000)",
  maskImage: "linear-gradient(120deg, transparent 30%, #000)",
} as const;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How an area is set now, in a few words, for its tile. */
function areaSummary(area: TowerSettingsArea, settings: TowerProgressSettings): string[] {
  if (area === "general") {
    return [
      settings.evidenceEnforcement === "block" ? "Photos block completion" : "Photos flagged, not required",
      `GPS ${settings.requireGps ? "required" : "optional"}`,
      `Verification ${settings.requireVerification ? "on" : "off"}`,
      `Delayed after ${plural(settings.delayThresholdDays, "day")}`,
    ];
  }
  if (area === "activities") {
    const on = settings.activities.filter((activity) => activity.enabled);
    const off = settings.activities.length - on.length;
    return [
      `${on.length} on${off ? ` · ${off} off` : ""}`,
      ...TOWER_RECORDING_MODES.map((mode) => ({
        mode,
        count: on.filter((activity) => activity.recording === mode).length,
      }))
        .filter(({ count }) => count > 0)
        .map(({ mode, count }) => `${count} ${TOWER_RECORDING_MODE_LABELS[mode].label.toLowerCase()}`),
    ];
  }
  if (area === "fields") {
    if (!settings.towerFields.length) return ["No tower fields yet"];
    const on = settings.towerFields.filter((field) => field.enabled);
    const inRegister = on.filter((field) => field.showInRegister).length;
    return [`${plural(on.length, "field")} on`, ...(inRegister ? [`${inRegister} in register`] : [])];
  }
  let total = 0;
  let required = 0;
  let hidden = 0;
  let renamed = 0;
  (Object.keys(TOWER_FORM_FIELDS) as TowerFormKey[]).forEach((form) => {
    TOWER_FORM_FIELDS[form].fields.forEach((field) => {
      const setting = towerFieldSetting(settings.fieldControl, form, field.key);
      total += 1;
      if (!setting.visible) hidden += 1;
      if (setting.visible && setting.required) required += 1;
      if (setting.label !== field.defaultLabel) renamed += 1;
    });
  });
  return [
    plural(total, "standard field"),
    `${required} required`,
    ...(hidden ? [`${hidden} hidden`] : []),
    ...(renamed ? [`${renamed} renamed`] : []),
  ];
}

export function TowerSettingsHubView() {
  const { mappingId, settings, permissions } = useTowerProgress();
  const areas = useMemo(
    () =>
      TOWER_SETTINGS_AREAS.map((area, index) => ({
        area,
        number: index + 1,
        href: towerSettingsHref(mappingId, area.segment),
        summary: areaSummary(area.id, settings),
      })),
    [mappingId, settings],
  );

  return (
    <TowerProgressShell>
      <TowerProgressHero title="Settings" icon={SettingsIcon} band="rose">
        <HeroChips
          items={areas.map(({ area, href }) => ({
            key: area.id,
            label: area.title,
            icon: area.icon,
            colours: area.colours,
            href,
          }))}
        />
      </TowerProgressHero>

      {!permissions.editSettings ? <SettingsReadOnlyNote /> : null}
      <SettingsUnsavedProjectNote />

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Settings">
        {areas.map(({ area, number, href, summary }) => {
          const [from, to] = area.colours;
          const rgb = rgbOf(to);
          const Icon = area.icon;
          return (
            <Link
              key={area.id}
              href={href}
              className="group relative flex min-w-0 flex-col overflow-hidden rounded-[22px] border border-border/60 bg-card text-left no-underline shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-[3px] hover:shadow-lg focus-visible:-translate-y-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div
                className="keep-light relative h-[84px] shrink-0"
                style={{
                  backgroundImage: `radial-gradient(220px 120px at 100% 0%, rgba(255, 255, 255, 0.33), transparent 70%), linear-gradient(135deg, ${from}, ${to})`,
                }}
              >
                <span className="pointer-events-none absolute inset-0" style={TILE_BAND_DOTS} aria-hidden="true" />
                <span className="absolute right-[18px] top-3.5 z-[1] rounded-full border border-white/35 bg-white/20 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-white">
                  {String(number).padStart(2, "0")}
                </span>
                <span
                  className="absolute -bottom-[26px] left-5 z-[1] flex h-[58px] w-[58px] items-center justify-center rounded-[18px] border bg-card shadow-lg"
                  style={{ color: to, borderColor: `rgba(${rgb}, 0.18)` }}
                  aria-hidden="true"
                >
                  <Icon className="h-[26px] w-[26px]" />
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-1.5 px-5 pb-[18px] pt-[38px]">
                <b className="text-[16.5px] font-extrabold tracking-tight text-foreground">{area.title}</b>
                <span className="text-[13px] leading-relaxed text-muted-foreground">{area.description}</span>
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {summary.map((line) => (
                    <SettingsPill key={line}>{line}</SettingsPill>
                  ))}
                </span>
                <span className="mt-auto flex items-center gap-2 pt-3 text-[12.5px] font-extrabold" style={{ color: to }}>
                  Open
                  <span
                    className="flex h-[30px] w-[30px] items-center justify-center rounded-[10px] transition-transform duration-200 group-hover:translate-x-[3px]"
                    style={{ backgroundColor: `rgba(${rgb}, 0.1)` }}
                    aria-hidden="true"
                  >
                    <ArrowRight className="h-[15px] w-[15px]" />
                  </span>
                </span>
              </div>
            </Link>
          );
        })}
      </section>

      <DprReportCard
        icon={Layers}
        colours={["#fdba74", "#ea580c"]}
        title="Activities"
        subtitle="Open one to change its recording style, progress form, photographs and fields"
        aside={
          <Link
            href={towerSettingsHref(mappingId, "activities")}
            className="flex items-center gap-1 text-xs font-bold text-primary no-underline hover:underline"
          >
            All activities <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      >
        <ul className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
          {settings.activities.map((activity, index) => (
            <li key={activity.key} className="min-w-0">
              <Link
                href={towerSettingsHref(mappingId, `activities/${activity.key}`)}
                className={cn(
                  "flex min-w-0 items-center gap-3 rounded-xl border border-border/60 px-3 py-2.5 no-underline transition-colors hover:border-primary/40 hover:bg-muted/40",
                  !activity.enabled && "bg-muted/30",
                )}
              >
                <ActivityNumberChip activity={activity} number={index + 1} className="h-8 w-8 rounded-lg text-xs" />
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-bold text-foreground", !activity.enabled && "text-muted-foreground")}>
                    {activity.label}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {TOWER_RECORDING_MODE_LABELS[activity.recording].label}
                    {activity.measure === "span" ? " · per span" : ""}
                  </span>
                </span>
                {!activity.enabled ? <SettingsPill tone="warning">Off</SettingsPill> : null}
              </Link>
            </li>
          ))}
        </ul>
      </DprReportCard>
    </TowerProgressShell>
  );
}
