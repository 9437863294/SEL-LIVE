"use client";

/**
 * A working screen for one activity across the whole line — `.../activity/foundation`,
 * `.../activity/erection` and so on, one screen per activity the project runs (Settings ›
 * Activities); the sidebar lists them under "Activities".
 *
 * The difference between this and the activity *report* is who it is for. The report is a document:
 * filtered, printable, exportable, read-only. This is where the crew running one trade works — every
 * row has an update button, the evidence gap is called out per tower, and the summary at the top is
 * that trade's own position rather than the project's. The activity's own progress fields marked
 * "show in register" get a column each, holding their latest recorded value; so do the tower fields
 * Settings › Tower fields › "Column on page of" puts on this page (Type of Foundation on Foundation —
 * the user, 2026-12-04), holding what the tower carries now.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Clock,
  Layers,
  ListTree,
  PauseCircle,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  ACTIVITY_ROUTE_SEGMENTS,
  TOWER_ACTIVITY_LIST,
  activityDefinition,
  buildTowerSpans,
  isBay,
  spanActivityState,
  activityFromRouteSegment,
  calculateTowerProgressSummary,
  daysInCurrentStatus,
  formatCustomFieldValue,
  formatKm,
  formatTowerDate,
  isActivityComplete,
  missingRequiredPhotoKinds,
  statusesInUse,
  photoKindLabel,
  towerFieldSetting,
  towerFieldsOnActivityPage,
  towerProgressHref,
  type ProjectTower,
  type TowerActivityState,
  type TowerActivityStatus,
  type TowerPhotoKind,
} from "@/lib/project-management-tower-progress";
import {
  distinctValues,
  filterTowers,
  towerDocuments,
  type TowerDocumentEntry,
} from "@/lib/project-management-tower-reports";
import { TowerDocumentsCell } from "@/components/project-management/tower-progress/tower-documents";
import { PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { ProgressUpdateDialog } from "@/components/project-management/tower-progress/progress-update-dialog";
import {
  ACTIVITY_STATUS_TONE,
  EmptyState,
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
  TowerReportPhoto,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  HeroChip,
  TP_COLOURS,
  TpCard,
  TpFigureRow,
  TpFigureTile,
  TpPill,
  TpSectionHeading,
} from "@/components/project-management/tower-progress/pages-parts";
import { FilterBar } from "@/components/shared/filter-bar";
import { StatusBadge } from "@/components/shared/status-badge";

/** One register row: a tower with this activity's state and evidence position. */
interface ActivityRow {
  id: string;
  tower: ProjectTower;
  /** Span activities: the structure the row's span runs to (one row per span, 2026-12-15). */
  spanTo?: ProjectTower;
  state: TowerActivityState;
  missing: TowerPhotoKind[];
  evidenceGap: boolean;
  days: number | undefined;
}

export default function ActivityWorkspacePage() {
  return (
    <TowerProgressGuard>
      <ActivityWorkspace />
    </TowerProgressGuard>
  );
}

function ActivityWorkspace() {
  const params = useParams();
  const segment = String(params?.activity ?? "");
  const activity = activityFromRouteSegment(segment);
  const { mappingId, towers, updates, settings, permissions, reload } = useTowerProgress();

  const [search, setSearch] = useState("");
  const [section, setSection] = useState("All");
  const [contractor, setContractor] = useState("All");
  const [status, setStatus] = useState<TowerActivityStatus | "All">("All");
  const [updateTower, setUpdateTower] = useState<ProjectTower | null>(null);
  /** For a span activity: which of the tower's spans the update is for. */
  const [updateSpanTo, setUpdateSpanTo] = useState<string | undefined>(undefined);

  const sections = useMemo(() => distinctValues(towers, "section"), [towers]);
  const contractors = useMemo(() => distinctValues(towers, "contractor"), [towers]);

  // This activity's files per tower (Settings › Activities › Documents), newest first.
  const documentsByTower = useMemo(() => {
    const byTower = new Map<string, TowerDocumentEntry[]>();
    if (!activity) return byTower;
    const towerIds = new Set(
      updates
        .filter((update) => update.activity === activity && (update.documents ?? []).length > 0)
        .map((update) => update.towerId),
    );
    towerIds.forEach((towerId) => byTower.set(towerId, towerDocuments(updates, towerId, activity)));
    return byTower;
  }, [updates, activity]);

  const isSpanActivity = activity ? activityDefinition(activity).measure === "span" : false;
  // A span activity's status is each span's own, so its status filter is applied to the spans below.
  const filtered = useMemo(
    () =>
      activity
        ? filterTowers(towers, { search, section, contractor, status: isSpanActivity ? "All" : status }, activity)
        : [],
    [towers, search, section, contractor, status, activity, isSpanActivity],
  );
  const allSpans = useMemo(() => buildTowerSpans(towers), [towers]);

  const summary = useMemo(
    // Towers are reloaded with the settings, so they already reflect the activity list.
    () => calculateTowerProgressSummary(towers),
    [towers],
  );

  const activityHref = (key: string) =>
    towerProgressHref(mappingId, `activity/${ACTIVITY_ROUTE_SEGMENTS[key] ?? key}`);

  if (!activity) {
    // An address of an activity the project does not run — never set up, or since switched off.
    return (
      <TowerProgressShell>
        <TowerProgressHero title="Activity not found" icon={Layers} />
        <TpCard icon={Layers} colours={TP_COLOURS.violet} title="Not one of this project's activities">
          <EmptyState
            title={`“${segment}” is not an activity this project runs`}
            description={
              TOWER_ACTIVITY_LIST.length
                ? "It may have been switched off in Settings › Activities. Choose one of the project's activities instead."
                : "This project has no activities switched on. Settings › Activities sets them up."
            }
            action={
              TOWER_ACTIVITY_LIST.length ? (
                <div className="flex flex-wrap justify-center gap-2">
                  {TOWER_ACTIVITY_LIST.map((definition) => (
                    <Button key={definition.key} variant="outline" size="sm" asChild>
                      <Link href={activityHref(definition.key)}>{definition.label}</Link>
                    </Button>
                  ))}
                </div>
              ) : undefined
            }
          />
        </TpCard>
      </TowerProgressShell>
    );
  }

  const definition = activityDefinition(activity);
  const activitySummary = summary.activities.find((entry) => entry.activity === activity);
  const field = (key: string) => towerFieldSetting(settings.fieldControl, "tower", key);
  const showLocationNo = field("locationNo").visible;
  const locationField = field("location");
  const contractorField = field("contractor");
  const typeField = field("towerType");
  const sectionField = field("section");
  // The activity's own progress fields chosen to show here (Settings › Activities).
  const progressFields = definition.fields.filter((entry) => entry.showInRegister);
  // The tower's own fields put on this page (Settings › Tower fields › "Column on page of").
  const towerColumnFields = towerFieldsOnActivityPage(settings.towerFields, activity);

  // This activity's state per tower, worked out once rather than in every cell.
  const toRow = (id: string, tower: ProjectTower, state: TowerActivityState, spanTo?: ProjectTower): ActivityRow => {
    const missing = missingRequiredPhotoKinds(activity, state.presentPhotoKinds);
    return {
      id,
      tower,
      ...(spanTo ? { spanTo } : {}),
      state,
      missing,
      evidenceGap: isActivityComplete(state.status) && missing.length > 0,
      days: daysInCurrentStatus(state),
    };
  };
  // A tower activity: one row per tower, bays left out (they take no tower work). A span activity:
  // one row per span — 15 → 16 and 15 → 17 each their own (2026-12-15).
  const filteredIds = new Set(filtered.map((tower) => tower.id));
  const rows: ActivityRow[] =
    definition.measure === "span"
      ? allSpans
          .filter((span) => filteredIds.has(span.from.id))
          .map((span) => toRow(span.id, span.from, spanActivityState(span, activity), span.to))
          .filter((row) => status === "All" || row.state.status === status)
      : filtered
          .filter((tower) => !isBay(tower) && tower.activities[activity])
          .map((tower) => toRow(tower.id, tower, tower.activities[activity]));

  const columns: PmListColumn<ActivityRow>[] = [
    // Location No — the tower's place on the line — first; on a phone it heads the card instead.
    ...(showLocationNo
      ? [
          {
            header: "Loc No",
            mobile: "omit" as const,
            className: "w-20 whitespace-nowrap",
            cell: ({ tower }: ActivityRow) => (
              <span className="font-semibold tabular-nums">{tower.locationNo || "—"}</span>
            ),
          },
        ]
      : []),
    {
      header: field("towerNo").label,
      mobile: "title",
      className: "whitespace-nowrap",
      cell: ({ tower }) => (
        <Link
          href={towerProgressHref(mappingId, `towers/${tower.id}`)}
          className="font-medium hover:underline"
        >
          {showLocationNo && tower.locationNo ? (
            <span className="sm:hidden">Loc {tower.locationNo} · </span>
          ) : null}
          {tower.towerNo}
        </Link>
      ),
    },
    // A span activity's row is a span: where it runs to, beside the tower it leaves (2026-12-15).
    ...(definition.measure === "span"
      ? [
          {
            header: "Span to",
            className: "whitespace-nowrap",
            cell: ({ spanTo }: ActivityRow) =>
              spanTo ? `${spanTo.towerNo}${isBay(spanTo) ? " (bay)" : ""}` : "—",
          },
        ]
      : []),
    // One value per column — the type beside the tower number, not under it (the user,
    // 2026-12-05: "keep it complete column format", "overall remove this").
    ...(typeField.visible
      ? [
          {
            header: typeField.label,
            className: "whitespace-nowrap",
            cell: ({ tower }: ActivityRow) => tower.towerType || "—",
          },
        ]
      : []),
    // Phone only: the reason or remark in full under the tower number, where a crew will read it.
    // The desktop shows it truncated in its own column further along.
    {
      header: "Note",
      mobile: "title",
      className: "hidden",
      cell: ({ state }) =>
        state.reason || state.remarks ? (
          <p className={cn("break-words", state.reason && "font-medium text-red-700")}>
            {state.reason || state.remarks}
          </p>
        ) : null,
    },
    ...(locationField.visible
      ? [
          {
            header: locationField.label,
            className: "max-w-40 truncate",
            cell: ({ tower }: ActivityRow) => tower.location || "—",
          },
        ]
      : []),
    ...(contractorField.visible
      ? [
          {
            header: contractorField.label,
            cell: ({ tower }: ActivityRow) => tower.contractor || "—",
          },
        ]
      : []),
    {
      header: "Status",
      mobile: "aside",
      cell: ({ state }) => <StatusBadge status={state.status} tone={ACTIVITY_STATUS_TONE[state.status]} />,
    },
    {
      header: "Days in status",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: ({ state, days }) => (!isActivityComplete(state.status) && days !== undefined ? days : "—"),
    },
    {
      header: "Started",
      className: "whitespace-nowrap",
      cell: ({ state }) => formatTowerDate(state.startedDate),
    },
    {
      header: "Completed",
      className: "whitespace-nowrap",
      cell: ({ state }) => formatTowerDate(state.completedDate),
    },
    ...(definition.measure === "span"
      ? [
          {
            header: "Length",
            align: "right" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: ({ state }: ActivityRow) => (state.quantityM ? formatKm(state.quantityM) : "—"),
          },
        ]
      : []),
    ...towerColumnFields.map((entry) => ({
      header: entry.label,
      mobile: "detail" as const,
      className: "max-w-40",
      cell: ({ tower }: ActivityRow) => {
        const text = formatCustomFieldValue(entry, tower.customFields?.[entry.id]);
        return (
          <span className="block truncate text-xs" title={text}>
            {text || "—"}
          </span>
        );
      },
    })),
    ...progressFields.map((entry) => ({
      header: entry.label,
      mobile: "detail" as const,
      className: "max-w-40",
      cell: ({ state }: ActivityRow) => {
        const text = formatCustomFieldValue(entry, state.customFields?.[entry.id]);
        return (
          <span className="block truncate text-xs" title={text}>
            {text || "—"}
          </span>
        );
      },
    })),
    {
      header: "Evidence",
      className: "text-center",
      cell: ({ missing }) => (
        <StatusBadge
          tone={missing.length ? "danger" : "success"}
          title={
            missing.length
              ? `Missing: ${missing.map((kind) => photoKindLabel(kind)).join(", ")}`
              : "Minimum set complete"
          }
        >
          {definition.requiredPhotoKinds.length - missing.length}/{definition.requiredPhotoKinds.length}
        </StatusBadge>
      ),
    },
    {
      header: "Photo",
      className: "text-center",
      cell: ({ tower, state }) =>
        state.reportPhotoUrl ? (
          <TowerReportPhoto
            compact
            url={state.reportPhotoUrl}
            towerNo={tower.towerNo}
            activity={activity}
            progressDate={state.reportPhotoDate ?? ""}
          />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    // Its files (Settings › Activities › Documents): the count, which opens the list.
    ...((definition.documentSlots ?? []).length || definition.otherDocuments || documentsByTower.size
      ? [
          {
            header: "Documents",
            className: "text-center",
            cell: ({ tower }: ActivityRow) => (
              <TowerDocumentsCell
                entries={documentsByTower.get(tower.id) ?? []}
                title={`${definition.label} · ${tower.towerNo}`}
              />
            ),
          },
        ]
      : []),
    {
      header: "Reason / remarks",
      mobile: "omit",
      className: "max-w-56",
      cell: ({ state }) => (
        <p
          className={cn("truncate text-xs", state.reason && "font-medium text-red-700")}
          title={state.reason || state.remarks}
        >
          {state.reason || state.remarks || "—"}
        </p>
      ),
    },
    ...(permissions.updateProgress
      ? [
          {
            header: "",
            align: "right" as const,
            mobile: "footer" as const,
            cell: ({ tower, spanTo }: ActivityRow) => (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setUpdateSpanTo(spanTo?.id);
                  setUpdateTower(tower);
                }}
              >
                <Camera className="mr-1.5 h-3.5 w-3.5" />
                Update
              </Button>
            ),
          },
        ]
      : []),
  ];

  const requiredNames = definition.requiredPhotoKinds.map((kind) => photoKindLabel(kind)).join(", ");

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title={definition.label}
        icon={Layers}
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
            {permissions.viewReports ? (
              <Button asChild className={cn(HERO_PRIMARY_BUTTON, "max-sm:px-3")}>
                <Link
                  href={towerProgressHref(mappingId, `reports/${ACTIVITY_ROUTE_SEGMENTS[activity] ?? activity}`)}
                  aria-label={`${definition.label} report`}
                >
                  <BarChart3 className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Report</span>
                </Link>
              </Button>
            ) : null}
          </>
        }
      >
        {/* Sibling activities, so the crew can move along the sequence without going back. One
            swipeable row on a phone. */}
        <nav
          aria-label="Activities"
          className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
        >
          {TOWER_ACTIVITY_LIST.map((entry) => (
            <Link
              key={entry.key}
              href={activityHref(entry.key)}
              aria-current={entry.key === activity ? "page" : undefined}
              className="shrink-0"
            >
              <HeroChip active={entry.key === activity}>{entry.shortLabel}</HeroChip>
            </Link>
          ))}
        </nav>
      </TowerProgressHero>

      {activitySummary ? (
        <TpFigureRow count={6}>
          <TpFigureTile
            icon={ListTree}
            colours={TP_COLOURS.ember}
            label={definition.measure === "span" ? "Total spans" : "Total towers"}
            value={activitySummary.total}
            detail={
              definition.measure === "span" && activitySummary.quantityM > 0
                ? formatKm(activitySummary.quantityM)
                : `${definition.measure === "span" ? "Span" : "Tower"} activity`
            }
          />
          <TpFigureTile
            icon={CheckCircle2}
            colours={TP_COLOURS.emerald}
            label="Completed"
            value={activitySummary.completed}
            detail={`${activitySummary.completionPct}% of scope`}
          />
          <TpFigureTile
            icon={Clock}
            colours={TP_COLOURS.sky}
            label="In progress"
            value={activitySummary.inProgress}
            detail="Under way"
          />
          <TpFigureTile
            icon={PauseCircle}
            colours={TP_COLOURS.slate}
            label="Pending"
            value={activitySummary.pending}
            detail="Not yet complete"
          />
          <TpFigureTile
            icon={AlertTriangle}
            colours={TP_COLOURS.rose}
            label="Blocked / on hold"
            value={activitySummary.blocked + activitySummary.hold}
            detail="Need intervention"
            alert={activitySummary.blocked + activitySummary.hold > 0 ? "danger" : undefined}
          />
          <TpFigureTile
            icon={Camera}
            colours={TP_COLOURS.amber}
            label="No evidence"
            value={activitySummary.missingEvidence}
            detail="Completed without photos"
            alert={activitySummary.missingEvidence > 0 ? "warning" : undefined}
          />
        </TpFigureRow>
      ) : null}

      <section className="space-y-3">
        <TpSectionHeading
          icon={ListTree}
          colours={TP_COLOURS.violet}
          title="Towers"
          pill={
            <TpPill tone={filtered.length === towers.length ? "neutral" : "warning"}>
              {filtered.length === towers.length
                ? towers.length
                : `${filtered.length} of ${towers.length}`}
            </TpPill>
          }
          tip={
            definition.requiredPhotoKinds.length
              ? `Completing ${definition.label} needs ${definition.requiredPhotoKinds.length} photograph${
                  definition.requiredPhotoKinds.length === 1 ? "" : "s"
                }: ${requiredNames}.`
              : `${definition.label} needs no photographs to complete.`
          }
        />
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: "Tower, location..." }}
          activeCount={[section, contractor, status].filter((value) => value !== "All").length}
          onClear={() => {
            setSearch("");
            setSection("All");
            setContractor("All");
            setStatus("All");
          }}
        >
          {sectionField.visible && sections.length ? (
            <Select value={section} onValueChange={setSection}>
              <SelectTrigger aria-label={`Filter by ${sectionField.label}`} className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All: {sectionField.label}</SelectItem>
                {sections.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    <span className="block truncate">{entry}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {contractorField.visible && contractors.length ? (
            <Select value={contractor} onValueChange={setContractor}>
              <SelectTrigger aria-label={`Filter by ${contractorField.label}`} className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All: {contractorField.label}</SelectItem>
                {contractors.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    <span className="block truncate">{entry}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
              {statusesInUse(towers, [definition]).map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {entry}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>

        <PmDataList
          rows={rows}
          columns={columns}
          rowClassName={(row) => cn(row.evidenceGap && "bg-amber-50/60")}
          empty={
            <EmptyState
              title={towers.length ? "No towers match these filters" : "No towers yet"}
              description={
                towers.length
                  ? "Clear a filter or widen the search."
                  : "Set up the tower register before recording activity progress."
              }
            />
          }
        />
      </section>

      <ProgressUpdateDialog
        tower={updateTower}
        activity={activity}
        initialSpanTo={updateSpanTo}
        open={Boolean(updateTower)}
        onOpenChange={(open) => !open && setUpdateTower(null)}
      />
    </TowerProgressShell>
  );
}
