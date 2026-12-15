"use client";

/**
 * One tower, end to end: its activities (the project's own list), its details and the project's own
 * tower fields, every photograph recorded against it, and the chronological history that produced
 * its current state.
 *
 * The timeline tab is the important one. It is the audit trail a completion claim rests on — who
 * recorded what, on which date, from which coordinates, with which photographs and progress-field
 * values, and who verified it. Everything else here is a summary of it.
 *
 * Rendered by three routes — `towers/[towerId]`, `.../photos` and `.../timeline` — which differ only
 * in which tab opens. The specification names all three as routes, and they are worth having as
 * links: "send me the photographs for T-37" should be a URL, not an instruction to click a tab.
 * Editing the tower is a page of its own (`.../edit`).
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Camera,
  CalendarClock,
  ClipboardList,
  Crosshair,
  FileText,
  Gauge,
  History,
  Images,
  MapPin,
  Paperclip,
  Pencil,
  Printer,
  RadioTower,
  Save,
  Trash2,
} from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  TOWER_ACTIVITY_LIST,
  activityDefinition,
  daysInCurrentStatus,
  buildTowerSpans,
  defaultTowerActivity,
  formatCustomFieldValue,
  formatFileSize,
  formatGps,
  formatKm,
  formatTowerDate,
  hasCompleteEvidence,
  isActivityComplete,
  isBay,
  missingRequiredPhotoKinds,
  photoKindLabel,
  spanActivityState,
  towerFieldSetting,
  towerLabel,
  towerProgressHref,
  type ProjectTower,
  type TowerActivity,
  type TowerProgressUpdate,
} from "@/lib/project-management-tower-progress";
import {
  buildTowerTimeline,
  towerDocuments,
  towerPhotos,
  type TowerDocumentEntry,
} from "@/lib/project-management-tower-reports";
import {
  deleteTowerProgressUpdate,
  saveTowerPlannedDates,
  setReportPhoto,
} from "@/lib/project-management-tower-service";
import { useTowerProgress } from "./tower-progress-provider";
import { ProgressUpdateDialog } from "./progress-update-dialog";
import { CustomFieldsDisplay } from "./tower-custom-fields";
import {
  ACTIVITY_STATUS_TONE,
  EmptyState,
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
  TowerReportPhoto,
} from "./tower-progress-ui";
import {
  ProgressFieldChips,
  TP_COLOURS,
  TpCallout,
  TpCard,
  TpFigureRow,
  TpFigureTile,
  TpPill,
  TpSectionHeading,
} from "./pages-parts";
import { TowerDocumentLinks, TowerDocumentsCell } from "./tower-documents";
import { StatusBadge } from "@/components/shared/status-badge";

export type TowerDetailTab = "progress" | "photos" | "timeline";

/** Entry point for all three tower routes. */
export function TowerDetailView({ defaultTab = "progress" }: { defaultTab?: TowerDetailTab }) {
  return (
    <TowerProgressGuard>
      <TowerDetail defaultTab={defaultTab} />
    </TowerProgressGuard>
  );
}

function TowerDetail({ defaultTab }: { defaultTab: TowerDetailTab }) {
  const params = useParams();
  const towerId = String(params?.towerId ?? "");
  const {
    mappingId,
    project,
    updates,
    towers,
    settings,
    permissions,
    actor,
    towerById,
    reload,
  } = useTowerProgress();
  const { toast } = useToast();

  const tower = towerById(towerId);
  const [updateActivity, setUpdateActivity] = useState<TowerActivity | null>(null);
  /** A span activity on a tower stringing to several: which span the update is for. */
  const [updateSpanTo, setUpdateSpanTo] = useState<string | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<TowerProgressUpdate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [planned, setPlanned] = useState<Record<string, string>>({});
  const [isSavingPlan, setIsSavingPlan] = useState(false);

  const timeline = useMemo(() => buildTowerTimeline(updates, towerId), [updates, towerId]);
  const photos = useMemo(() => towerPhotos(updates, towerId), [updates, towerId]);
  // Files under the activities' document slots (Settings › Activities › Documents).
  const documents = useMemo(() => towerDocuments(updates, towerId), [updates, towerId]);
  const updatesById = useMemo(() => new Map(updates.map((update) => [update.id, update])), [updates]);

  const registerHref = towerProgressHref(mappingId, "towers");

  if (!tower) {
    return (
      <TowerProgressShell>
        <TowerProgressHero title="Tower not found" icon={RadioTower} backTo={registerHref} />
        <TpCard icon={RadioTower} title="Nothing here">
          <EmptyState
            title="This tower is not in the register"
            description="It may have been removed from this project's register."
            action={
              <Button asChild>
                <Link href={registerHref}>Back to the register</Link>
              </Button>
            }
          />
        </TpCard>
      </TowerProgressShell>
    );
  }

  // The built-in details as the project names and shows them (Settings › Field control).
  const field = (key: string) => towerFieldSetting(settings.fieldControl, "tower", key);
  const details = (
    [
      ["towerType", tower.towerType],
      ["section", tower.section],
      ["location", tower.location],
      ["contractor", tower.contractor],
      [
        "spanToNextM",
        tower.spanToNextM !== undefined ? `${tower.spanToNextM.toLocaleString("en-IN")} m` : undefined,
      ],
    ] as Array<[string, string | undefined]>
  )
    .map(([key, value]) => ({ key, setting: field(key), value }))
    .filter((entry) => entry.setting.visible);
  const showGps = field("latitude").visible || field("longitude").visible;
  const towerFields = settings.towerFields.filter((entry) => entry.enabled);

  const plannedValue = (activity: TowerActivity, key: "plannedStartDate" | "plannedEndDate") =>
    planned[`${activity}.${key}`] ?? tower.activities[activity]?.[key] ?? "";

  const handleSavePlan = async () => {
    if (!project || !actor) return;
    setIsSavingPlan(true);
    try {
      await saveTowerPlannedDates(
        project,
        tower,
        Object.fromEntries(
          TOWER_ACTIVITY_LIST.map((definition) => [
            definition.key,
            {
              plannedStartDate: plannedValue(definition.key, "plannedStartDate"),
              plannedEndDate: plannedValue(definition.key, "plannedEndDate"),
            },
          ]),
        ),
        actor,
      );
      toast({ title: "Planned dates saved" });
      setPlanned({});
      await reload();
    } catch (error) {
      console.error("Failed to save planned dates:", error);
      toast({ title: "Could not save the planned dates", variant: "destructive" });
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleDeleteUpdate = async () => {
    if (!project || !actor || !deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteTowerProgressUpdate(project, deleteTarget, settings, actor);
      toast({ title: "Progress update removed" });
      setDeleteTarget(null);
      await reload();
    } catch (error) {
      console.error("Failed to remove the progress update:", error);
      toast({ title: "Could not remove the update", variant: "destructive" });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSetReportPhoto = async (update: TowerProgressUpdate, photoId: string) => {
    if (!project || !actor) return;
    try {
      await setReportPhoto(project, update, photoId, settings, actor);
      toast({ title: "Report photograph set" });
      await reload();
    } catch (error) {
      console.error("Failed to set the report photograph:", error);
      toast({ title: "Could not set the report photograph", variant: "destructive" });
    }
  };

  // One row per activity; a span activity on a tower stringing to several, one per span — "→ 16",
  // "→ 17" — each with its own state (2026-12-15). A bay takes no work, so it has none.
  const ownSpans = buildTowerSpans(towers).filter((span) => span.from.id === tower.id);
  const activityRows = isBay(tower)
    ? []
    : TOWER_ACTIVITY_LIST.filter((definition) => tower.activities[definition.key]).flatMap((definition) =>
        definition.measure === "span" && ownSpans.length > 1
          ? ownSpans.map((span) => ({
              id: `${definition.key}>${span.to.id}`,
              definition,
              spanTo: span.to as ProjectTower | undefined,
              state: spanActivityState(span, definition.key),
            }))
          : [{ id: definition.key, definition, spanTo: undefined as ProjectTower | undefined, state: tower.activities[definition.key] }],
      );

  const completedActivities = activityRows.filter(({ state }) => isActivityComplete(state.status)).length;
  const evidenceGaps = activityRows.filter(
    ({ definition, state }) =>
      isActivityComplete(state.status) && !hasCompleteEvidence(definition.key, state),
  );
  const planDirty = Object.keys(planned).length > 0;

  type ActivityTableRow = (typeof activityRows)[number];
  // The activity's own progress fields with a value, as of their latest recorded values.
  const hasFieldValues = ({ definition, state }: ActivityTableRow) =>
    definition.fields.some(
      (entry) => entry.enabled && formatCustomFieldValue(entry, state.customFields?.[entry.id]),
    );
  // Columns only some activities fill are shown when one does, so the table carries no column of dashes.
  const showLength = activityRows.some(({ definition }) => definition.measure === "span");
  const showReason = activityRows.some(({ state }) => Boolean(state.reason));
  const showDetails = activityRows.some(hasFieldValues);
  const showDocuments =
    documents.length > 0 ||
    activityRows.some(
      ({ definition }) => (definition.documentSlots ?? []).length > 0 || definition.otherDocuments === true,
    );

  // One value per column — nothing stacked under the activity, its status or its evidence (the
  // user, 2026-12-05: "keep it complete column format", "overall remove this").
  const activityColumns: PmListColumn<ActivityTableRow>[] = [
    {
      header: "Activity",
      mobile: "title",
      className: "whitespace-nowrap font-medium",
      cell: ({ definition, spanTo }) => (spanTo ? `${definition.label} → ${spanTo.towerNo}` : definition.label),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: ({ state }) => <StatusBadge status={state.status} tone={ACTIVITY_STATUS_TONE[state.status]} />,
    },
    {
      header: "Days in status",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: ({ state }) => {
        const days = daysInCurrentStatus(state);
        return !isActivityComplete(state.status) && days !== undefined ? days : "—";
      },
    },
    ...(showReason
      ? [
          {
            header: "Reason",
            className: "max-w-56",
            cell: ({ state }: ActivityTableRow) =>
              state.reason ? (
                <span className="block truncate font-medium text-red-700" title={state.reason}>
                  {state.reason}
                </span>
              ) : (
                "—"
              ),
          },
        ]
      : []),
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
    ...(showLength
      ? [
          {
            header: "Length",
            align: "right" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: ({ definition, state }: ActivityTableRow) =>
              definition.measure === "span" && state.quantityM ? formatKm(state.quantityM) : "—",
          },
        ]
      : []),
    ...(showDetails
      ? [
          {
            header: "Details",
            cell: (row: ActivityTableRow) =>
              hasFieldValues(row) ? (
                <ProgressFieldChips
                  fields={row.definition.fields}
                  values={row.state.customFields}
                  className="sm:max-w-64"
                />
              ) : (
                "—"
              ),
          },
        ]
      : []),
    {
      header: "Planned start",
      cell: ({ definition }) => (
        <Input
          type="date"
          className="h-9 w-full text-xs sm:h-8 sm:w-36"
          disabled={!permissions.updateProgress}
          aria-label={`${definition.label} planned start`}
          value={plannedValue(definition.key, "plannedStartDate")}
          onChange={(event) =>
            setPlanned((current) => ({
              ...current,
              [`${definition.key}.plannedStartDate`]: event.target.value,
            }))
          }
        />
      ),
    },
    {
      header: "Planned end",
      cell: ({ definition }) => (
        <Input
          type="date"
          className="h-9 w-full text-xs sm:h-8 sm:w-36"
          disabled={!permissions.updateProgress}
          aria-label={`${definition.label} planned end`}
          value={plannedValue(definition.key, "plannedEndDate")}
          onChange={(event) =>
            setPlanned((current) => ({
              ...current,
              [`${definition.key}.plannedEndDate`]: event.target.value,
            }))
          }
        />
      ),
    },
    {
      header: "Evidence",
      cell: ({ definition, state }) => {
        const missing = missingRequiredPhotoKinds(definition.key, state.presentPhotoKinds);
        const required = definition.requiredPhotoKinds.length;
        return (
          <StatusBadge
            tone={missing.length ? "danger" : "success"}
            title={
              missing.length
                ? `Missing: ${missing.map((kind) => photoKindLabel(kind)).join(", ")}`
                : "Minimum set complete"
            }
          >
            {required - missing.length}/{required} required
          </StatusBadge>
        );
      },
    },
    {
      header: "Photos",
      align: "right",
      className: "tabular-nums",
      cell: ({ state }) => state.photoCount,
    },
    ...(showDocuments
      ? [
          {
            header: "Documents",
            cell: ({ definition }: ActivityTableRow) => (
              <TowerDocumentsCell
                entries={documents.filter((entry) => entry.activity === definition.key)}
                title={`${definition.label} · ${tower.towerNo}`}
              />
            ),
          },
        ]
      : []),
    {
      header: "Report photo",
      cell: ({ definition, state }) =>
        state.reportPhotoUrl ? (
          <TowerReportPhoto
            compact
            url={state.reportPhotoUrl}
            towerNo={tower.towerNo}
            activity={definition.key}
            progressDate={state.reportPhotoDate ?? ""}
          />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    ...(permissions.updateProgress
      ? [
          {
            header: "",
            align: "right" as const,
            mobile: "footer" as const,
            cell: ({ definition, spanTo }: (typeof activityRows)[number]) => (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setUpdateSpanTo(spanTo?.id);
                  setUpdateActivity(definition.key);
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

  // The Documents tab: one file per row, one value per column.
  type DocumentRow = TowerDocumentEntry & { id: string };
  const documentRows: DocumentRow[] = documents.map((entry) => ({
    ...entry,
    id: `${entry.updateId}-${entry.document.id}`,
  }));
  const documentColumns: PmListColumn<DocumentRow>[] = [
    {
      header: "File",
      mobile: "title",
      className: "max-w-72",
      cell: ({ document }) => (
        <a
          href={document.url}
          target="_blank"
          rel="noopener noreferrer"
          title={document.fileName}
          className="flex min-w-0 items-center gap-1.5 font-medium hover:underline"
        >
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{document.fileName}</span>
        </a>
      ),
    },
    { header: "Document", className: "whitespace-nowrap", cell: ({ document }) => document.slotLabel },
    {
      header: "Activity",
      className: "whitespace-nowrap",
      cell: ({ activity }) => activityDefinition(activity).label,
    },
    {
      header: "Date",
      className: "whitespace-nowrap",
      cell: ({ progressDate }) => formatTowerDate(progressDate),
    },
    { header: "Uploaded by", cell: ({ uploadedByName }) => uploadedByName || "—" },
    {
      header: "Size",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: ({ document }) => formatFileSize(document.fileSize),
    },
  ];

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title={towerLabel(tower)}
        icon={RadioTower}
        backTo={registerHref}
        crumbs={[
          ...(project ? [{ label: project.projectName }] : []),
          { label: "Tower register", href: registerHref },
        ]}
        inlineActions
        actions={
          <>
            {permissions.viewReports ? (
              <Button variant="outline" asChild className={cn(HERO_SECONDARY_BUTTON, "max-sm:px-3")}>
                <Link
                  href={towerProgressHref(mappingId, `towers/${tower.id}/print`)}
                  target="_blank"
                  aria-label="Generate tower report"
                  title="Generate tower report"
                >
                  <Printer className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Tower report</span>
                </Link>
              </Button>
            ) : null}
            {permissions.editTower ? (
              <Button variant="outline" asChild className={cn(HERO_SECONDARY_BUTTON, "max-sm:px-3")}>
                <Link
                  href={towerProgressHref(mappingId, `towers/${tower.id}/edit`)}
                  aria-label="Edit tower"
                  title="Edit tower"
                >
                  <Pencil className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Edit</span>
                </Link>
              </Button>
            ) : null}
            {permissions.updateProgress && TOWER_ACTIVITY_LIST.length ? (
              <Button
                className={cn(HERO_PRIMARY_BUTTON, "max-sm:px-3")}
                onClick={() => setUpdateActivity(defaultTowerActivity())}
                aria-label="Update progress"
              >
                <Camera className="h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Update progress</span>
              </Button>
            ) : null}
          </>
        }
      />

      <TpFigureRow count={4}>
        <TpFigureTile
          icon={Gauge}
          colours={TP_COLOURS.violet}
          label="Overall progress"
          value={`${tower.overallProgressPct}%`}
          detail={`${completedActivities} of ${TOWER_ACTIVITY_LIST.length} activities complete`}
        />
        <TpFigureTile
          icon={Images}
          colours={TP_COLOURS.sky}
          label="Photographs"
          value={photos.length}
          detail={`${timeline.length} update${timeline.length === 1 ? "" : "s"}`}
        />
        <TpFigureTile
          icon={AlertTriangle}
          colours={TP_COLOURS.amber}
          label="Evidence gaps"
          value={evidenceGaps.length}
          detail={evidenceGaps.map((entry) => entry.definition.shortLabel).join(", ") || "None"}
          alert={evidenceGaps.length ? "warning" : undefined}
        />
        <TpFigureTile
          icon={Crosshair}
          colours={TP_COLOURS.teal}
          label="GPS"
          value={
            showGps && tower.latitude !== undefined && tower.longitude !== undefined
              ? formatGps({ latitude: tower.latitude, longitude: tower.longitude })
              : "—"
          }
          valueClassName="sm:text-lg"
          detail={
            field("spanToNextM").visible && tower.spanToNextM
              ? `${field("spanToNextM").label}: ${tower.spanToNextM} m`
              : "No span recorded"
          }
        />
      </TpFigureRow>

      {evidenceGaps.length ? (
        <TpCallout
          tone="warning"
          title={`${evidenceGaps.length} completed activit${evidenceGaps.length === 1 ? "y" : "ies"} without full photographic evidence`}
        >
          {evidenceGaps
            .map(
              ({ definition, state }) =>
                `${definition.label}: missing ${missingRequiredPhotoKinds(
                  definition.key,
                  state.presentPhotoKinds,
                )
                  .map((kind) => photoKindLabel(kind))
                  .join(", ")}`,
            )
            .join(" · ")}
          . These stay out of client-facing reports until the photographs are uploaded.
        </TpCallout>
      ) : null}

      {/* ── Tower details: the built-in fields and the project's own ────────────────────────── */}
      <TpCard
        icon={ClipboardList}
        colours={TP_COLOURS.ember}
        title="Tower details"
        pill={towerFields.length ? <TpPill tone="neutral">{towerFields.length} own fields</TpPill> : undefined}
        aside={
          permissions.editTower ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={towerProgressHref(mappingId, `towers/${tower.id}/edit`)}>
                <Pencil className="mr-1.5 h-3.5 w-3.5" />
                Edit
              </Link>
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4 p-4 sm:p-5">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {field("locationNo").visible ? (
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{field("locationNo").label}</dt>
                <dd className="break-words font-medium">{tower.locationNo || "—"}</dd>
              </div>
            ) : null}
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{field("towerNo").label}</dt>
              <dd className="break-words font-medium">{tower.towerNo}</dd>
            </div>
            {details.map((entry) => (
              <div key={entry.key} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{entry.setting.label}</dt>
                <dd className="break-words font-medium">{entry.value || "—"}</dd>
              </div>
            ))}
            {showGps ? (
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">
                  {field("latitude").label} / {field("longitude").label}
                </dt>
                <dd className="break-words font-medium">
                  {tower.latitude !== undefined && tower.longitude !== undefined
                    ? formatGps({ latitude: tower.latitude, longitude: tower.longitude })
                    : "—"}
                </dd>
              </div>
            ) : null}
          </dl>
          {towerFields.length ? (
            <div className="border-t border-border/60 pt-4">
              <CustomFieldsDisplay
                fields={towerFields}
                values={tower.customFields}
                className="lg:grid-cols-3"
              />
            </div>
          ) : null}
        </div>
      </TpCard>

      <Tabs defaultValue={defaultTab} className="space-y-4">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="progress">Progress</TabsTrigger>
          <TabsTrigger value="photos">Photographs ({photos.length})</TabsTrigger>
          {showDocuments ? <TabsTrigger value="documents">Documents ({documents.length})</TabsTrigger> : null}
          <TabsTrigger value="timeline">Timeline ({timeline.length})</TabsTrigger>
        </TabsList>

        {/* ── Progress ─────────────────────────────────────────────────────────────────────── */}
        <TabsContent value="progress" className="mt-0 space-y-3">
          <TpSectionHeading
            icon={CalendarClock}
            colours={TP_COLOURS.violet}
            title="Activity status"
            pill={<TpPill tone="neutral">{activityRows.length}</TpPill>}
            tip="Planned dates are what the Delayed report measures against. Progress-field values shown under each activity are the latest recorded."
            aside={
              permissions.updateProgress && planDirty ? (
                <Button size="sm" onClick={() => void handleSavePlan()} disabled={isSavingPlan}>
                  <Save className="mr-2 h-4 w-4" />
                  Save planned dates
                </Button>
              ) : undefined
            }
          />
          <PmDataList
            rows={activityRows}
            columns={activityColumns}
            empty={
              <EmptyState
                title="No activities"
                description="This project has no activities switched on. Settings › Activities sets them up."
              />
            }
          />
        </TabsContent>

        {/* ── Photographs ──────────────────────────────────────────────────────────────────── */}
        <TabsContent value="photos" className="mt-0">
          <TpCard
            icon={Images}
            colours={TP_COLOURS.sky}
            title="Every photograph on this tower"
            pill={<TpPill tone="neutral">{photos.length}</TpPill>}
            tip="Grouped by activity, newest first. The report photograph is the one that reaches official reports."
          >
            <div className="p-4 sm:p-5">
              {!photos.length ? (
                <EmptyState
                  title="No photographs yet"
                  description="Photographs are attached when progress is recorded against an activity."
                />
              ) : (
                <div className="space-y-6">
                  {[
                    ...TOWER_ACTIVITY_LIST.map((definition) => definition.key),
                    // Photographs of an activity the project has since switched off still belong here.
                    ...Array.from(new Set(photos.map((entry) => entry.activity))).filter(
                      (key) => !TOWER_ACTIVITY_LIST.some((definition) => definition.key === key),
                    ),
                  ].map((key) => {
                    const group = photos.filter((entry) => entry.activity === key);
                    if (!group.length) return null;
                    return (
                      <div key={key} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold">{activityDefinition(key).label}</h3>
                          <TpPill tone="neutral">{group.length}</TpPill>
                        </div>
                        {/* One plate per row on a phone: each carries its evidence caption over the
                            image, and at half a phone's width that caption covers the photograph. */}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                          {group.map((entry) => {
                            const update = updatesById.get(entry.updateId);
                            return (
                              <div key={`${entry.updateId}-${entry.photo.id}`} className="space-y-1.5">
                                <TowerReportPhoto
                                  url={entry.photo.url}
                                  towerNo={tower.towerNo}
                                  activity={entry.activity}
                                  progressDate={entry.progressDate}
                                  gps={entry.photo.gps}
                                  uploadedByName={entry.uploadedByName}
                                  verified={entry.verified}
                                />
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate text-[11px] text-muted-foreground">
                                    {photoKindLabel(entry.photo.kind)}
                                  </span>
                                  {entry.photo.isReportPhoto ? (
                                    <Badge variant="info">Report photo</Badge>
                                  ) : permissions.updateProgress && update ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 px-2 text-xs sm:h-6 sm:px-1.5 sm:text-[10px]"
                                      onClick={() =>
                                        void handleSetReportPhoto(update, entry.photo.id)
                                      }
                                    >
                                      Use in reports
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </TpCard>
        </TabsContent>

        {/* ── Documents ────────────────────────────────────────────────────────────────────── */}
        {showDocuments ? (
          <TabsContent value="documents" className="mt-0 space-y-3">
            <TpSectionHeading
              icon={Paperclip}
              colours={TP_COLOURS.sky}
              title="Every document on this tower"
              pill={<TpPill tone="neutral">{documents.length}</TpPill>}
              tip="Files attached under the activities' document slots, newest first. Each opens in a new tab."
            />
            <PmDataList
              rows={documentRows}
              columns={documentColumns}
              empty={
                <EmptyState
                  title="No documents yet"
                  description="Files are attached when progress is recorded against an activity that asks for them (Settings › Activities › Documents)."
                />
              }
            />
          </TabsContent>
        ) : null}

        {/* ── Timeline ─────────────────────────────────────────────────────────────────────── */}
        <TabsContent value="timeline" className="mt-0">
          <TpCard
            icon={History}
            colours={TP_COLOURS.indigo}
            title="Photo timeline"
            pill={<TpPill tone="neutral">{timeline.length}</TpPill>}
            tip="Visual proof of construction from the first activity to the last — who recorded what, when, and from where."
          >
            <div className="p-4 sm:p-5">
              {!timeline.length ? (
                <EmptyState
                  title="Nothing recorded yet"
                  description="The first progress update against this tower will appear here."
                />
              ) : (
                <ol className="relative space-y-6 border-l pl-6">
                  {timeline.map((entry) => {
                    const update = updatesById.get(entry.updateId);
                    return (
                      <li key={entry.updateId} className="relative">
                        <span className="absolute -left-[1.6875rem] top-1.5 flex h-3 w-3 rounded-full border-2 border-background bg-orange-500" />
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold">{formatTowerDate(entry.progressDate)}</span>
                          <span className="text-sm">{entry.activityLabel}</span>
                          <StatusBadge status={entry.status} tone={ACTIVITY_STATUS_TONE[entry.status]} />
                          <StatusBadge status={entry.verificationState} />
                          {entry.quantityM ? (
                            <Badge variant="outline" className="text-[10px]">
                              {formatKm(entry.quantityM)}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <FileText className="h-3 w-3" />
                            {entry.uploadedByName || "Unknown"}
                          </span>
                          {entry.gps ? (
                            <span className="inline-flex items-center gap-1">
                              <Crosshair className="h-3 w-3" />
                              {formatGps(entry.gps)}
                              {entry.gps.accuracyM ? ` ±${entry.gps.accuracyM}m` : ""}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700">
                              <MapPin className="h-3 w-3" />
                              No GPS
                            </span>
                          )}
                          {entry.verifiedByName ? (
                            <span className="inline-flex items-center gap-1">
                              <CalendarClock className="h-3 w-3" />
                              Verified by {entry.verifiedByName}
                            </span>
                          ) : null}
                        </div>
                        {entry.reason ? (
                          <p className="mt-1 break-words text-xs font-medium text-red-700">
                            {entry.reason}
                          </p>
                        ) : null}
                        {entry.remarks ? (
                          <p className="mt-1 break-words text-xs">{entry.remarks}</p>
                        ) : null}
                        <ProgressFieldChips
                          fields={activityDefinition(entry.activity).fields}
                          values={update?.customFields}
                          className="mt-1.5"
                        />
                        {entry.photos.length ? (
                          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {entry.photos.map((photo) => (
                              <TowerReportPhoto
                                key={photo.id}
                                url={photo.url}
                                towerNo={tower.towerNo}
                                activity={entry.activity}
                                progressDate={entry.progressDate}
                                gps={photo.gps}
                                uploadedByName={entry.uploadedByName}
                                verified={entry.verificationState === "Approved"}
                              />
                            ))}
                          </div>
                        ) : null}
                        <TowerDocumentLinks documents={entry.documents} className="mt-2" />
                        {permissions.updateProgress && update ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mt-2 h-9 px-2 text-xs text-destructive sm:h-7"
                            onClick={() => setDeleteTarget(update)}
                          >
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                            Remove this entry
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </TpCard>
        </TabsContent>
      </Tabs>

      <ProgressUpdateDialog
        tower={tower}
        activity={updateActivity ?? defaultTowerActivity()}
        initialSpanTo={updateSpanTo}
        open={Boolean(updateActivity)}
        onOpenChange={(open) => !open && setUpdateActivity(null)}
      />

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this progress entry?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `${towerLabel(deleteTarget)} · ${activityDefinition(deleteTarget.activity).label} · ${formatTowerDate(deleteTarget.progressDate)}. Its ${deleteTarget.photos.length} photograph${deleteTarget.photos.length === 1 ? "" : "s"} will be deleted and the tower's status recalculated from what remains. The audit-log entry stays.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleDeleteUpdate();
              }}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TowerProgressShell>
  );
}
