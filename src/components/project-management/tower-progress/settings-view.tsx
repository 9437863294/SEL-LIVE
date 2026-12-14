"use client";

/**
 * Tower Progress Settings hub (`/settings`), in the compact tabular design the user asked for on
 * every settings page (2026-12-04: "make the complete setting page like same design", after the
 * activity page's mock-up): the slim warm bar with the settings pages as pills, then two tables —
 * the settings pages, with what each holds and how it is set now, and the project's activities,
 * each a link to its own page.
 *
 * Each area is its own page with its own Save (settings-editor.tsx); the old `?tab=` links are sent on
 * to them by the page. Everything is one document,
 * `projects/{globalProjectId}/towerProgressSettings/config`, read through
 * `resolveTowerProgressSettings` and written by `saveTowerProgressSettings`.
 */

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, Settings as SettingsIcon } from "lucide-react";
import {
  TOWER_FORM_FIELDS,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  towerFieldSetting,
  towerProgressHref,
  type TowerFormKey,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressShell } from "./tower-progress-ui";
import {
  SettingsCompactBar,
  SettingsReadOnlyNote,
  SettingsUnsavedProjectNote,
  TOWER_SETTINGS_AREAS,
  towerSettingsHref,
  type TowerSettingsArea,
} from "./settings-editor";
import { SettingsPill } from "./settings-parts";
import { COMPACT_CELL, COMPACT_HEAD_CELL, COMPACT_HEAD_ROW, COMPACT_ROW, ConfigCard } from "./settings-compact";
import { ACCENT_HEX } from "./pictorial-shared";
import { CopySettingsFromProject } from "./settings-copy";

export {
  TOWER_SETTINGS_AREAS,
  isTowerSettingsArea,
  towerSettingsArea,
  type TowerSettingsArea,
} from "./settings-editor";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How an area is set now, in a few words, for its row. */
function areaSummary(area: TowerSettingsArea, settings: TowerProgressSettings): string[] {
  if (area === "general") {
    return [
      settings.evidenceEnforcement === "block" ? "Photos block completion" : "Photos flagged, not required",
      `GPS ${settings.requireGps ? "required" : "optional"}`,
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
    const onUpdates = on.filter((field) => (field.activities ?? []).length).length;
    return [
      `${plural(on.length, "field")} on`,
      ...(inRegister ? [`${inRegister} in register`] : []),
      ...(onUpdates ? [`${onUpdates} on progress updates`] : []),
    ];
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
      <SettingsCompactBar
        title="Settings"
        icon={SettingsIcon}
        backTo={towerProgressHref(mappingId)}
        crumbs={[]}
        // Another project's whole setup, in one go (the user, 2026-12-14).
        actions={<CopySettingsFromProject />}
      />

      {!permissions.editSettings ? <SettingsReadOnlyNote /> : null}
      <SettingsUnsavedProjectNote />

      <ConfigCard title="Settings pages" note="Each page has its own Save">
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead className="bg-muted/50">
              <tr className={COMPACT_HEAD_ROW}>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-10 text-center")}>
                  #
                </th>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-44")}>
                  Page
                </th>
                <th scope="col" className={COMPACT_HEAD_CELL}>
                  What it sets
                </th>
                <th scope="col" className={COMPACT_HEAD_CELL}>
                  Set now
                </th>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-20 text-right")}>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {areas.map(({ area, number, href, summary }) => {
                const Icon = area.icon;
                return (
                  <tr key={area.id} className={COMPACT_ROW}>
                    <td className={cn(COMPACT_CELL, "text-center text-[11px] font-bold text-muted-foreground")}>{number}</td>
                    <td className={COMPACT_CELL}>
                      <Link href={href} className="flex items-center gap-2 font-semibold no-underline hover:underline">
                        <span
                          className="keep-light flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
                          style={{ backgroundImage: `linear-gradient(135deg, ${area.colours[0]}, ${area.colours[1]})` }}
                          aria-hidden="true"
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        {area.title}
                      </Link>
                    </td>
                    <td className={cn(COMPACT_CELL, "text-[11.5px] text-muted-foreground")}>{area.description}</td>
                    <td className={COMPACT_CELL}>
                      <span className="flex flex-wrap gap-1">
                        {summary.map((line) => (
                          <SettingsPill key={line}>{line}</SettingsPill>
                        ))}
                      </span>
                    </td>
                    <td className={cn(COMPACT_CELL, "text-right")}>
                      <Link
                        href={href}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-primary no-underline hover:underline"
                        aria-label={`Open ${area.title}`}
                      >
                        Open <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ConfigCard>

      <ConfigCard
        title="Activities"
        note={`${settings.activities.filter((activity) => activity.enabled).length} of ${settings.activities.length} on`}
        actions={
          <Link
            href={towerSettingsHref(mappingId, "activities")}
            className="inline-flex items-center gap-1 font-bold text-primary no-underline hover:underline"
          >
            All activities <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        }
      >
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[560px] text-[12.5px]">
            <thead className="bg-muted/50">
              <tr className={COMPACT_HEAD_ROW}>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-10 text-center")}>
                  #
                </th>
                <th scope="col" className={COMPACT_HEAD_CELL}>
                  Activity
                </th>
                <th scope="col" className={COMPACT_HEAD_CELL}>
                  Counted
                </th>
                <th scope="col" className={COMPACT_HEAD_CELL}>
                  Recording style
                </th>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-16 text-center")}>
                  On
                </th>
                <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-20 text-right")}>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {settings.activities.map((activity, index) => {
                const href = towerSettingsHref(mappingId, `activities/${activity.key}`);
                return (
                  <tr key={activity.key} className={cn(COMPACT_ROW, !activity.enabled && "bg-muted/30")}>
                    <td className={cn(COMPACT_CELL, "text-center")}>
                      <span
                        className="keep-light mx-auto flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white"
                        style={{ backgroundColor: ACCENT_HEX[activity.accent] ?? "#475569" }}
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                    </td>
                    <td className={COMPACT_CELL}>
                      <Link
                        href={href}
                        className={cn("font-semibold no-underline hover:underline", !activity.enabled && "text-muted-foreground")}
                      >
                        {activity.label}
                      </Link>
                    </td>
                    <td className={cn(COMPACT_CELL, "text-muted-foreground")}>
                      {activity.measure === "span" ? "Per span" : "Per tower"}
                    </td>
                    <td className={COMPACT_CELL}>{TOWER_RECORDING_MODE_LABELS[activity.recording].label}</td>
                    <td className={cn(COMPACT_CELL, "text-center")}>
                      {activity.enabled ? (
                        <span className="text-[11px] font-bold text-emerald-700">On</span>
                      ) : (
                        <SettingsPill tone="warning">Off</SettingsPill>
                      )}
                    </td>
                    <td className={cn(COMPACT_CELL, "text-right")}>
                      <Link
                        href={href}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-primary no-underline hover:underline"
                        aria-label={`Open ${activity.label}`}
                      >
                        Open <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ConfigCard>
    </TowerProgressShell>
  );
}
