"use client";

/**
 * The tower register — the working screen for the site team.
 *
 * One row per tower, one column per activity. Clicking an activity cell opens the progress update
 * for exactly that tower and that activity, which is the interaction the whole feature turns on: a
 * site engineer looking for "T-37, foundation" should reach the right form in one click rather than
 * navigating to a tower, then a tab, then a form.
 *
 * Everything that varies by project follows its settings: the activity columns (Settings ›
 * Activities), the built-in columns' names and whether they show (Settings › Field control), and
 * the project's own tower fields marked "show in register" (Settings › Tower fields). Towers are
 * added and edited on full pages (`towers/new`, `towers/{id}/edit`), several at a time if wanted.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Download,
  ListTree,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { exportRowsToExcel } from "@/lib/report-excel";
import {
  TOWER_ACTIVITY_LIST,
  activityStatusStyles,
  buildTowerSpans,
  activityStatusToken,
  defaultTowerActivity,
  formatCustomFieldValue,
  formatTowerDate,
  hasCompleteEvidence,
  statusesInUse,
  isActivityComplete,
  isBay,
  spanActivityState,
  towerFieldSetting,
  towerProgressHref,
  type ProjectTower,
  type TowerActivity,
  type TowerActivityStatus,
  type TowerSpan,
} from "@/lib/project-management-tower-progress";
import { distinctValues, filterTowers } from "@/lib/project-management-tower-reports";
import { PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { ProgressUpdateDialog } from "@/components/project-management/tower-progress/progress-update-dialog";
import {
  TowerDeleteDialog,
  TowerImportDialog,
} from "@/components/project-management/tower-progress/tower-dialogs";
import {
  EmptyState,
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  TP_COLOURS,
  TpPill,
  TpSectionHeading,
} from "@/components/project-management/tower-progress/pages-parts";
import { FilterBar } from "@/components/shared/filter-bar";

export default function TowerRegisterPage() {
  return (
    <TowerProgressGuard>
      <TowerRegister />
    </TowerProgressGuard>
  );
}

/**
 * The register's frame from `sm` up: the screen's height less the app header, the title bar, the
 * heading, the filters and the legend (about 20rem), never under 16rem.
 */
const REGISTER_FRAME = "sm:max-h-[max(16rem,calc(100dvh-20rem))]";

/** How far along a status is, for showing a tower's least advanced span. */
const STATUS_RANK: Partial<Record<TowerActivityStatus, number>> = {
  Blocked: 0,
  Hold: 1,
  Rejected: 2,
  "Not Started": 3,
  "In Progress": 4,
  "Under Verification": 5,
  Completed: 6,
  Approved: 7,
};
const statusRank = (status: TowerActivityStatus) => STATUS_RANK[status] ?? 3;

/** Columns for the phone's activity tiles: an even grid for any number of activities. */
function tileColumns(count: number): string {
  if (count <= 2) return "grid-cols-2";
  if (count === 4 || count === 8) return "grid-cols-4";
  return "grid-cols-3";
}

function TowerRegister() {
  const { mappingId, project, towers, settings, permissions, reload, error } = useTowerProgress();
  const { toast } = useToast();

  const [search, setSearch] = useState("");
  const [section, setSection] = useState("All");
  const [towerType, setTowerType] = useState("All");
  const [contractor, setContractor] = useState("All");
  const [status, setStatus] = useState<TowerActivityStatus | "All">("All");

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectTower | null>(null);
  const [update, setUpdate] = useState<{ tower: ProjectTower; activity: TowerActivity } | null>(null);

  // The built-in fields as the project names and shows them (Settings › Field control).
  const field = (key: string) => towerFieldSetting(settings.fieldControl, "tower", key);
  const locationNoField = field("locationNo");
  const towerNoField = field("towerNo");
  const typeField = field("towerType");
  const sectionField = field("section");
  const locationField = field("location");
  const contractorField = field("contractor");
  const spanField = field("spanToNextM");

  const enabledTowerFields = useMemo(
    () => settings.towerFields.filter((entry) => entry.enabled),
    [settings.towerFields],
  );
  const registerFields = enabledTowerFields.filter((entry) => entry.showInRegister);

  const sections = useMemo(() => distinctValues(towers, "section"), [towers]);
  const towerTypes = useMemo(() => distinctValues(towers, "towerType"), [towers]);
  const contractors = useMemo(() => distinctValues(towers, "contractor"), [towers]);
  // Only the statuses the activities’ recording styles use (or a tower still holds).
  const usedStatuses = useMemo(
    () => statusesInUse(towers, settings.activities.filter((entry) => entry.enabled)),
    [towers, settings.activities],
  );

  const filtered = useMemo(
    () => filterTowers(towers, { search, section, towerType, contractor, status }),
    [towers, search, section, towerType, contractor, status],
  );

  // Each tower's spans (2026-12-15: a tower may string to several; a bay ends the line).
  const spansByTower = useMemo(() => {
    const map = new Map<string, TowerSpan[]>();
    buildTowerSpans(towers).forEach((span) => map.set(span.from.id, [...(map.get(span.from.id) ?? []), span]));
    return map;
  }, [towers]);
  const branching = useMemo(
    () => towers.some((tower) => isBay(tower)) || [...spansByTower.values()].some((spans) => spans.length > 1),
    [towers, spansByTower],
  );

  const handleExport = async () => {
    try {
      await exportRowsToExcel(
        `${project?.projectName ?? "project"} tower register`,
        filtered.map((tower) => ({
          ...(locationNoField.visible ? { [locationNoField.label]: tower.locationNo ?? "" } : {}),
          [towerNoField.label]: tower.towerNo,
          ...(typeField.visible ? { [typeField.label]: tower.towerType ?? "" } : {}),
          ...(sectionField.visible ? { [sectionField.label]: tower.section ?? "" } : {}),
          ...(locationField.visible ? { [locationField.label]: tower.location ?? "" } : {}),
          ...(field("latitude").visible ? { [field("latitude").label]: tower.latitude ?? "" } : {}),
          ...(field("longitude").visible ? { [field("longitude").label]: tower.longitude ?? "" } : {}),
          ...(contractorField.visible ? { [contractorField.label]: tower.contractor ?? "" } : {}),
          ...(field("spanToNextM").visible
            ? { [field("spanToNextM").label]: tower.spanToNextM ?? "" }
            : {}),
          ...Object.fromEntries(
            enabledTowerFields.map((entry) => [
              entry.label,
              formatCustomFieldValue(entry, tower.customFields[entry.id]),
            ]),
          ),
          ...Object.fromEntries(
            TOWER_ACTIVITY_LIST.flatMap((definition) => {
              const state = tower.activities[definition.key];
              return [
                [definition.label, state?.status ?? ""],
                [`${definition.label} Completed`, state?.completedDate ?? ""],
              ];
            }),
          ),
        })),
        { filename: `tower-register-${Date.now()}.xlsx`, sheetName: "Towers" },
      );
    } catch (exportError) {
      console.error("Failed to export the tower register:", exportError);
      toast({ title: "Could not build the workbook", variant: "destructive" });
    }
  };

  const openUpdate = (tower: ProjectTower, activity: TowerActivity) => {
    if (!permissions.updateProgress) return;
    setUpdate({ tower, activity });
  };

  /** One activity's status token. The phone tile carries the activity name too — it has no column
   *  header above it. */
  const activityButton = (
    tower: ProjectTower,
    definition: (typeof TOWER_ACTIVITY_LIST)[number],
    labelled = false,
  ) => {
    // A bay takes no work; a span activity has nothing to record on a tower stringing nowhere.
    const spans = spansByTower.get(tower.id) ?? [];
    if (isBay(tower) || (definition.measure === "span" && !spans.length)) {
      return (
        <span
          key={definition.key}
          className="block text-center text-[11px] text-muted-foreground"
          title={isBay(tower) ? "A bay: strings finish here, no tower work" : "No span from this tower"}
        >
          {labelled ? `${definition.shortLabel} —` : "—"}
        </span>
      );
    }
    // A tower stringing to several shows its least advanced span; each is listed on hover.
    const spanStates =
      definition.measure === "span" ? spans.map((span) => ({ span, state: spanActivityState(span, definition.key) })) : [];
    const state =
      spanStates.length > 1
        ? spanStates.reduce((least, entry) => (statusRank(entry.state.status) < statusRank(least.status) ? entry.state : least), spanStates[0].state)
        : tower.activities[definition.key];
    if (!state) return null;
    const evidenceGap =
      isActivityComplete(state.status) && !hasCompleteEvidence(definition.key, state);
    return (
      <button
        key={definition.key}
        type="button"
        onClick={() => openUpdate(tower, definition.key)}
        disabled={!permissions.updateProgress}
        title={
          spanStates.length > 1
            ? `${definition.label}: ${spanStates.map((entry) => `${tower.towerNo} → ${entry.span.to.towerNo} ${entry.state.status}`).join(" · ")}`
            : `${definition.label}: ${state.status}${
                state.completedDate ? ` · ${formatTowerDate(state.completedDate)}` : ""
              }${evidenceGap ? " · photographs missing" : ""}`
        }
        className={cn(
          "w-full rounded-lg px-1.5 py-1 text-[11px] font-semibold transition",
          labelled && "flex flex-col items-center justify-center gap-0.5 px-1 leading-tight",
          activityStatusStyles[state.status],
          permissions.updateProgress
            ? "cursor-pointer hover:ring-2 hover:ring-primary/40"
            : "cursor-default",
          evidenceGap && "ring-2 ring-amber-400",
        )}
      >
        {labelled ? (
          <>
            {/* Wraps rather than truncates: "Conductor-Stringing" breaks at its hyphen. */}
            <span className="max-w-full break-words text-center text-[10px] font-medium">
              {definition.shortLabel}
            </span>
            <span>{activityStatusToken[state.status]}</span>
          </>
        ) : (
          activityStatusToken[state.status]
        )}
      </button>
    );
  };

  const editHref = (tower: ProjectTower) => towerProgressHref(mappingId, `towers/${tower.id}/edit`);

  /** A built-in tower detail as a column of its own, when Field control shows it. */
  const detailColumn = (
    setting: { visible: boolean; label: string },
    value: (tower: ProjectTower) => string | undefined,
  ): PmListColumn<ProjectTower>[] =>
    setting.visible
      ? [
          {
            header: setting.label,
            mobile: "detail",
            className: "max-w-40",
            cell: (tower) => {
              const text = value(tower)?.trim();
              return (
                <span className="block truncate" title={text || undefined}>
                  {text || "—"}
                </span>
              );
            },
          },
        ]
      : [];

  // Location No — the tower's place on the line — is pinned first, Tower No beside it.
  const showLocationNo = locationNoField.visible;
  const columns: PmListColumn<ProjectTower>[] = [
    ...(showLocationNo
      ? [
          {
            header: "Loc No",
            mobile: "omit" as const,
            className: "sticky left-0 z-10 w-20 min-w-20 max-w-20 bg-card",
            cell: (tower: ProjectTower) => (
              <span className="block truncate font-semibold tabular-nums" title={locationNoField.label}>
                {tower.locationNo || "—"}
              </span>
            ),
          },
        ]
      : []),
    {
      header: towerNoField.label,
      mobile: "title",
      className: cn("sticky z-10 whitespace-nowrap bg-card", showLocationNo ? "left-20" : "left-0"),
      cell: (tower) => (
        <Link
          href={towerProgressHref(mappingId, `towers/${tower.id}`)}
          className="font-medium hover:underline"
        >
          {/* The phone card has no Loc No column, so its headline carries the location. */}
          {showLocationNo && tower.locationNo ? (
            <span className="sm:hidden">Loc {tower.locationNo} · </span>
          ) : null}
          {tower.towerNo}
        </Link>
      ),
    },
    // One value per column — nothing stacked under the tower number (the user, 2026-12-05: "keep
    // it complete column format", then "overall remove this").
    ...detailColumn(typeField, (tower) => tower.towerType),
    ...detailColumn(sectionField, (tower) => tower.section),
    ...detailColumn(locationField, (tower) => tower.location),
    ...detailColumn(contractorField, (tower) => tower.contractor),
    // Where each tower's strings go, once the line branches or ends at bays (2026-12-15).
    ...(branching
      ? [
          {
            header: "Strings to",
            mobile: "detail" as const,
            className: "max-w-48",
            cell: (tower: ProjectTower) => {
              const text = isBay(tower)
                ? "Bay"
                : (spansByTower.get(tower.id) ?? []).map((span) => span.to.towerNo).join(" · ");
              return (
                <span className="block truncate" title={text || undefined}>
                  {text || "—"}
                </span>
              );
            },
          },
        ]
      : []),
    // The span to the next tower, as imported or typed — what the line and stringing measure by.
    ...(spanField.visible
      ? [
          {
            header: spanField.label,
            align: "right" as const,
            mobile: "detail" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: (tower: ProjectTower) =>
              tower.spanToNextM !== undefined ? tower.spanToNextM.toLocaleString("en-IN") : "—",
          },
        ]
      : []),
    // The project's own fields it chose to see here (Settings › Tower fields).
    ...registerFields.map((entry) => ({
      header: entry.label,
      mobile: "detail" as const,
      className: "max-w-40",
      cell: (tower: ProjectTower) => (
        <span className="block truncate" title={formatCustomFieldValue(entry, tower.customFields[entry.id])}>
          {formatCustomFieldValue(entry, tower.customFields[entry.id]) || "—"}
        </span>
      ),
    })),
    ...TOWER_ACTIVITY_LIST.map((definition) => ({
      header: definition.shortLabel,
      className: "text-center",
      mobile: "omit" as const,
      cell: (tower: ProjectTower) => activityButton(tower, definition),
    })),
    // No Overall % column (the user, 2026-12-05: "Overall remove this").
    // Phone only: a thumb-sized way into the tower, top right of its card.
    {
      header: "Open",
      mobile: "aside",
      className: "hidden",
      cell: (tower) => (
        <Button variant="ghost" size="icon" asChild className="h-9 w-9">
          <Link
            href={towerProgressHref(mappingId, `towers/${tower.id}`)}
            aria-label={`Open ${tower.towerNo}`}
          >
            <ChevronRight className="h-4 w-4" />
          </Link>
        </Button>
      ),
    },
    ...(permissions.editTower || permissions.deleteTower
      ? [
          {
            header: "Actions",
            align: "right" as const,
            mobile: "omit" as const,
            cell: (tower: ProjectTower) => (
              <div className="flex justify-end gap-1">
                {permissions.editTower ? (
                  <Button variant="ghost" size="icon" asChild>
                    <Link href={editHref(tower)} aria-label={`Edit ${tower.towerNo}`}>
                      <Pencil className="h-4 w-4" />
                    </Link>
                  </Button>
                ) : null}
                {permissions.deleteTower ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDeleteTarget(tower)}
                    aria-label={`Remove ${tower.towerNo}`}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]
      : []),
    // Phone only: the activities as labelled, thumb-sized tiles — a tap opens the update for that
    // tower and activity, exactly as a cell of the desktop matrix does — then Edit / Remove.
    {
      header: "Activities",
      mobile: "footer",
      className: "hidden",
      cell: (tower) => (
        <div className="w-full space-y-2">
          <div className={cn("grid gap-1.5", tileColumns(TOWER_ACTIVITY_LIST.length))}>
            {TOWER_ACTIVITY_LIST.map((definition) => activityButton(tower, definition, true))}
          </div>
          {permissions.editTower || permissions.deleteTower ? (
            <div className="flex gap-2">
              {permissions.editTower ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={editHref(tower)} aria-label={`Edit ${tower.towerNo}`}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit
                  </Link>
                </Button>
              ) : null}
              {permissions.deleteTower ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDeleteTarget(tower)}
                  aria-label={`Remove ${tower.towerNo}`}
                >
                  <Trash2 className="mr-2 h-4 w-4 text-destructive" />
                  Remove
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ),
    },
  ];

  const activeFilters = [section, towerType, contractor, status].filter((value) => value !== "All").length;

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Tower register"
        icon={ListTree}
        inlineActions
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void reload()}
              aria-label="Refresh"
              title="Refresh"
              className={cn(HERO_SECONDARY_BUTTON, "px-3")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            {permissions.export && towers.length > 0 ? (
              <Button
                variant="outline"
                onClick={() => void handleExport()}
                aria-label="Export"
                title="Export to Excel"
                className={cn(HERO_SECONDARY_BUTTON, "max-sm:px-3")}
              >
                <Download className="h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Export</span>
              </Button>
            ) : null}
            {permissions.importTowers ? (
              <Button
                variant="outline"
                onClick={() => setIsImportOpen(true)}
                aria-label="Import"
                title="Import a tower schedule"
                className={cn(HERO_SECONDARY_BUTTON, "max-sm:px-3")}
              >
                <Upload className="h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Import</span>
              </Button>
            ) : null}
            {permissions.addTower ? (
              <Button asChild className={cn(HERO_PRIMARY_BUTTON, "max-sm:px-3")}>
                <Link href={towerProgressHref(mappingId, "towers/new")} aria-label="Add towers">
                  <Plus className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Add towers</span>
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Register unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <section className="space-y-3">
        <TpSectionHeading
          icon={ListTree}
          colours={TP_COLOURS.ember}
          title="Towers"
          pill={
            <TpPill tone={filtered.length === towers.length ? "neutral" : "warning"}>
              {filtered.length === towers.length
                ? towers.length
                : `${filtered.length} of ${towers.length}`}
            </TpPill>
          }
          tip={
            settings.evidenceEnforcement === "block"
              ? "Completing an activity requires its minimum photographs. Click any activity cell to record progress for that tower."
              : "Completing an activity without its photographs is allowed but flagged with an amber ring. Click any activity cell to record progress for that tower."
          }
        />
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: "Tower, location, contractor..." }}
          activeCount={activeFilters}
          onClear={() => {
            setSearch("");
            setSection("All");
            setTowerType("All");
            setContractor("All");
            setStatus("All");
          }}
        >
          {sectionField.visible ? (
            <FilterSelect value={section} onChange={setSection} options={sections} label={sectionField.label} />
          ) : null}
          {typeField.visible ? (
            <FilterSelect value={towerType} onChange={setTowerType} options={towerTypes} label={typeField.label} />
          ) : null}
          {contractorField.visible ? (
            <FilterSelect
              value={contractor}
              onChange={setContractor}
              options={contractors}
              label={contractorField.label}
            />
          ) : null}
          <Select
            value={status}
            onValueChange={(value) => setStatus(value as TowerActivityStatus | "All")}
          >
            <SelectTrigger aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">Any status</SelectItem>
              {usedStatuses.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  Has {entry}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>

        <PmDataList
          rows={filtered}
          columns={columns}
          // The table is a frame as tall as the screen leaves it: the rows scroll inside it, under a
          // header row that stays, and the page itself does not move (the user, 2026-12-14: "only
          // data will scroll not the table"). Phones keep their cards on the page.
          maxHeightClassName={REGISTER_FRAME}
          // The pinned header cells sit above both the pinned rows and the header scrolling under
          // them, opaque in the header's own colour.
          tableClassName={cn(
            "[&_th:first-child]:z-20 [&_th:first-child]:bg-slate-100",
            showLocationNo && "[&_th:nth-child(2)]:z-20 [&_th:nth-child(2)]:bg-slate-100",
          )}
          empty={
            !towers.length ? (
              <EmptyState
                title="No towers yet"
                description="Add towers one at a time or several at once, or import the client's schedule as a spreadsheet."
                action={
                  permissions.addTower || permissions.importTowers ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      {permissions.addTower ? (
                        <Button asChild>
                          <Link href={towerProgressHref(mappingId, "towers/new")}>
                            <Plus className="mr-2 h-4 w-4" />
                            Add towers
                          </Link>
                        </Button>
                      ) : null}
                      {permissions.importTowers ? (
                        <Button variant="outline" onClick={() => setIsImportOpen(true)}>
                          <Upload className="mr-2 h-4 w-4" />
                          Import tower schedule
                        </Button>
                      ) : null}
                    </div>
                  ) : undefined
                }
              />
            ) : (
              <EmptyState
                title="No towers match these filters"
                description="Clear a filter or widen the search to see the rest of the line."
              />
            )
          }
        />

        {/* Legend, because the matrix is deliberately terse. */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-bold">Legend:</span>
          {usedStatuses.map((entry) => (
            <Badge key={entry} className={cn(activityStatusStyles[entry], "text-[10px]")}>
              {activityStatusToken[entry]} {entry}
            </Badge>
          ))}
          <span className="ml-2 rounded px-1.5 py-0.5 ring-2 ring-amber-400">amber ring</span>
          <span>= completed without its photographs</span>
        </div>
      </section>

      <TowerImportDialog open={isImportOpen} onOpenChange={setIsImportOpen} />
      <TowerDeleteDialog tower={deleteTarget} onOpenChange={() => setDeleteTarget(null)} />
      <ProgressUpdateDialog
        tower={update?.tower ?? null}
        activity={update?.activity ?? defaultTowerActivity()}
        open={Boolean(update)}
        onOpenChange={(open) => !open && setUpdate(null)}
      />
    </TowerProgressShell>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  label: string;
}) {
  if (!options.length) return null;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={`Filter by ${label}`} className="text-left">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="All">All: {label}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            <span className="block truncate">{option}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
