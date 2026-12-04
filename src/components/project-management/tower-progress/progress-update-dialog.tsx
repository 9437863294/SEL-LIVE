"use client";

/**
 * The one form a site engineer fills in: a tower's activity moved to a new status, with the
 * photographs that prove it.
 *
 * Everything else in this feature is a read of what this dialog writes, so it carries the whole
 * control surface — allowed transitions only, evidence checked against the activity's minimum set,
 * GPS captured where the project demands it, and out-of-sequence work flagged but not refused. The
 * rules themselves live in the domain library; this is the form around them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  Info,
  Loader2,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  TOWER_ACTIVITIES,
  TOWER_ACTIVITY_LIST,
  activityFormUse,
  activityDefinition,
  activityStatusNeedsReason,
  cleanCustomFieldValues,
  defaultTowerActivity,
  formatGps,
  isActivityComplete,
  missingRequiredPhotoKinds,
  nextActivityStatuses,
  photoKindLabel,
  photoKindsForActivity,
  towerFieldSetting,
  towerFieldsForActivity,
  towerLabel,
  validateCustomFieldValues,
  validateTowerProgressUpdate,
  type ProjectTower,
  type TowerActivity,
  type TowerActivityStatus,
  type TowerCustomFieldValues,
  type TowerGpsFix,
  type TowerPhotoKind,
} from "@/lib/project-management-tower-progress";
import {
  captureGpsFix,
  recordTowerProgressUpdate,
  todayKey,
  type PhotoUploadInput,
} from "@/lib/project-management-tower-service";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useTowerProgress } from "./tower-progress-provider";
import { ACTIVITY_STATUS_TONE } from "./tower-progress-ui";
import { CustomFieldsSection } from "./tower-custom-fields";
import { StatusBadge } from "@/components/shared/status-badge";
import { InfoTip } from "@/components/shared/info-tip";

/** The activity to open on: the one asked for if the project runs it, else the project's default. */
const runnableActivity = (activity: TowerActivity): TowerActivity =>
  TOWER_ACTIVITIES.includes(activity) ? activity : defaultTowerActivity();

/** A file the user has chosen, with the evidence slot they assigned it to. */
interface StagedPhoto {
  id: string;
  file: File;
  kind: TowerPhotoKind;
  isReportPhoto: boolean;
  previewUrl: string;
}

/**
 * Upload limits. A modern phone produces 4–8 MB per frame and a foundation completion carries four
 * of them, over a site link that is frequently 2G — so the cap is generous enough for a full-quality
 * camera photo but low enough that a mis-selected video or scanned PDF-as-image is refused before it
 * ties the connection up for ten minutes. Photographs are stored as uploaded, without re-encoding,
 * because a re-compressed photograph is weaker evidence than the original.
 */
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const MAX_PHOTOS_PER_UPDATE = 10;

export function ProgressUpdateDialog({
  tower,
  activity,
  open,
  onOpenChange,
  onSaved,
  initialStatus,
}: {
  tower: ProjectTower | null;
  activity: TowerActivity;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  /** The status to start on, when it is a step the activity allows from where it stands. */
  initialStatus?: TowerActivityStatus;
}) {
  const { project, settings, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedActivity, setSelectedActivity] = useState<TowerActivity>(() => runnableActivity(activity));
  const [toStatus, setToStatus] = useState<TowerActivityStatus>("In Progress");
  const [progressDate, setProgressDate] = useState(todayKey());
  const [remarks, setRemarks] = useState("");
  const [reason, setReason] = useState("");
  const [quantity, setQuantity] = useState("");
  const [gps, setGps] = useState<TowerGpsFix | null>(null);
  const [isCapturingGps, setIsCapturingGps] = useState(false);
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  /** The activity's own progress fields (Settings › Activities), as typed. */
  const [customValues, setCustomValues] = useState<TowerCustomFieldValues>({});
  /** The tower fields this activity's update asks for (Settings › Tower fields), as typed. */
  const [towerValues, setTowerValues] = useState<TowerCustomFieldValues>({});

  const state = tower?.activities[selectedActivity];
  const fromStatus = state?.status ?? "Not Started";
  const definition = activityDefinition(selectedActivity);

  // The form's built-in fields as the project labels, shows and requires them (Settings › Field control).
  const dateField = towerFieldSetting(settings.fieldControl, "update", "progressDate");
  const statusField = towerFieldSetting(settings.fieldControl, "update", "status");
  const quantityField = towerFieldSetting(settings.fieldControl, "update", "quantityM");
  const reasonField = towerFieldSetting(settings.fieldControl, "update", "reason");
  const remarksField = towerFieldSetting(settings.fieldControl, "update", "remarks");
  // Which standard parts this activity's form shows and requires (Settings › Activities › Progress
  // form), falling back to the project's own settings.
  const gpsUse = activityFormUse(definition, "gps", settings);
  const photosUse = activityFormUse(definition, "photos", settings);
  const remarksUse = activityFormUse(definition, "remarks", settings);

  /** Object URLs have to be released by hand or every dialog open leaks its previews. */
  const clearPhotos = useCallback(() => {
    setPhotos((current) => {
      current.forEach((photo) => URL.revokeObjectURL(photo.previewUrl));
      return [];
    });
  }, []);

  // Reset on open so a second update never inherits the first one's date, remarks or photographs.
  useEffect(() => {
    if (!open) return;
    setSelectedActivity(runnableActivity(activity));
    setProgressDate(todayKey());
    setRemarks("");
    setReason("");
    setQuantity("");
    setGps(null);
    clearPhotos();
  }, [open, activity, clearPhotos]);

  // The default next status is the most likely one: the first allowed transition, which for an
  // activity in progress is Completed and for a fresh one In Progress — or Completed, for an
  // activity the project records as "Completed only" (its recording style, Settings › Activities).
  const allowedStatuses = useMemo(
    () => nextActivityStatuses(fromStatus, definition.recording),
    [fromStatus, definition.recording],
  );
  // A status the caller asked for (the pictorial view's buttons) wins when the step is allowed.
  useEffect(() => {
    setToStatus(
      initialStatus && selectedActivity === activity && allowedStatuses.includes(initialStatus)
        ? initialStatus
        : allowedStatuses[0] ?? fromStatus,
    );
  }, [allowedStatuses, fromStatus, selectedActivity, initialStatus, activity]);

  useEffect(() => () => clearPhotos(), [clearPhotos]);

  // The activity's progress fields start from what was last recorded for it, so an update only
  // changes the values that moved. Re-seeded when the dialog opens or the activity changes — keyed
  // on the tower's id rather than the object, which a reload replaces, so a refresh never wipes what
  // is being typed. Done while rendering rather than in an effect, so there is no second render.
  const seedKey = open ? `${tower?.id ?? ""}:${selectedActivity}` : "";
  const [seededKey, setSeededKey] = useState("");
  if (seedKey !== seededKey) {
    setSeededKey(seedKey);
    if (seedKey) {
      setCustomValues({ ...(tower?.activities[selectedActivity]?.customFields ?? {}) });
      // Tower fields start from what the tower holds now.
      setTowerValues({ ...(tower?.customFields ?? {}) });
    }
  }

  /** The tower fields Settings › Tower fields asks for on this activity's update. */
  const towerFieldDefs = useMemo(
    () => towerFieldsForActivity(settings.towerFields, selectedActivity),
    [settings.towerFields, selectedActivity],
  );

  /** Problems with the activity's own fields, shown beside each field rather than in the summary. */
  const fieldIssues = useMemo(
    () => validateCustomFieldValues(definition.fields, customValues),
    [definition.fields, customValues],
  );
  const fieldErrors = useMemo(
    () => Object.fromEntries(fieldIssues.map((issue) => [issue.fieldId, issue.message])),
    [fieldIssues],
  );
  /** The same for the tower fields. */
  const towerFieldIssues = useMemo(
    () => validateCustomFieldValues(towerFieldDefs, towerValues),
    [towerFieldDefs, towerValues],
  );
  const towerFieldErrors = useMemo(
    () => Object.fromEntries(towerFieldIssues.map((issue) => [issue.fieldId, issue.message])),
    [towerFieldIssues],
  );

  // An activity that requires GPS gets the fix requested as the dialog opens, so the engineer is not
  // left pressing a button after filling the form in.
  const gpsRequired = gpsUse === "required";
  useEffect(() => {
    if (!open || !gpsRequired || gps) return;
    let cancelled = false;
    setIsCapturingGps(true);
    void captureGpsFix().then((fix) => {
      if (cancelled) return;
      setGps(fix);
      setIsCapturingGps(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, gpsRequired, gps]);

  const stagedKinds = useMemo(() => photos.map((photo) => photo.kind), [photos]);

  const validation = useMemo(() => {
    if (!tower) return { errors: [], warnings: [], evidenceShortfall: false };
    return validateTowerProgressUpdate(
      {
        activity: selectedActivity,
        fromStatus,
        toStatus,
        progressDate,
        remarks,
        reason,
        quantityM: quantity.trim() ? Number(quantity) : undefined,
        gps,
        photoKinds: stagedKinds,
        customFields: customValues,
        towerFields: towerValues,
      },
      { tower, settings },
    );
  }, [
    tower,
    selectedActivity,
    fromStatus,
    toStatus,
    progressDate,
    remarks,
    reason,
    quantity,
    gps,
    stagedKinds,
    customValues,
    towerValues,
    settings,
  ]);

  /** The summary leaves out the field problems already shown under their fields. */
  const summaryErrors = useMemo(() => {
    const inline = new Set([...fieldIssues, ...towerFieldIssues].map((issue) => issue.message));
    return validation.errors.filter((message) => !inline.has(message));
  }, [validation.errors, fieldIssues, towerFieldIssues]);

  /** Evidence checklist: which required photographs the activity holds, will hold, or still lacks. */
  const evidence = useMemo(() => {
    const alreadyPresent = new Set(state?.presentPhotoKinds ?? []);
    const staged = new Set(stagedKinds);
    return definition.requiredPhotoKinds.map((kind) => ({
      kind,
      label: photoKindLabel(kind),
      onRecord: alreadyPresent.has(kind),
      staged: staged.has(kind),
    }));
  }, [definition.requiredPhotoKinds, state?.presentPhotoKinds, stagedKinds]);

  const nextUnfilledKind = useMemo(() => {
    const covered = new Set([...(state?.presentPhotoKinds ?? []), ...stagedKinds]);
    return definition.requiredPhotoKinds.find((kind) => !covered.has(kind)) ?? "other";
  }, [definition.requiredPhotoKinds, state?.presentPhotoKinds, stagedKinds]);

  const handleFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const accepted: StagedPhoto[] = [];
    const rejected: string[] = [];
    Array.from(files).forEach((file, index) => {
      if (photos.length + accepted.length >= MAX_PHOTOS_PER_UPDATE) {
        rejected.push(`${file.name} (limit is ${MAX_PHOTOS_PER_UPDATE} photographs per update)`);
        return;
      }
      if (!file.type.startsWith("image/")) {
        rejected.push(`${file.name} (not an image)`);
        return;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        rejected.push(`${file.name} (over ${Math.round(MAX_PHOTO_BYTES / 1024 / 1024)} MB)`);
        return;
      }
      accepted.push({
        id: `${Date.now()}-${index}-${file.name}`,
        file,
        // First file lands in the first unfilled required slot; the engineer can change any of them.
        kind: index === 0 ? nextUnfilledKind : "other",
        isReportPhoto: false,
        previewUrl: URL.createObjectURL(file),
      });
    });
    if (accepted.length) setPhotos((current) => [...current, ...accepted]);
    if (rejected.length) {
      toast({
        title: `${rejected.length} file${rejected.length === 1 ? "" : "s"} not attached`,
        description: rejected.join("; "),
        variant: "destructive",
      });
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removePhoto = (id: string) => {
    setPhotos((current) => {
      const target = current.find((photo) => photo.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return current.filter((photo) => photo.id !== id);
    });
  };

  const updatePhoto = (id: string, patch: Partial<Pick<StagedPhoto, "kind" | "isReportPhoto">>) => {
    setPhotos((current) =>
      current.map((photo) => {
        if (photo.id !== id) {
          // Only one photograph per update can be the report photo.
          return patch.isReportPhoto ? { ...photo, isReportPhoto: false } : photo;
        }
        return { ...photo, ...patch };
      }),
    );
  };

  const handleCaptureGps = async () => {
    setIsCapturingGps(true);
    const fix = await captureGpsFix();
    setIsCapturingGps(false);
    setGps(fix);
    if (!fix) {
      toast({
        title: "No GPS fix",
        description:
          "Location was refused or unavailable. Allow location access, or move into the open and try again.",
        variant: "destructive",
      });
    }
  };

  const handleSave = async () => {
    if (!tower || !project || !actor) return;
    if (validation.errors.length) {
      toast({ title: "Cannot save yet", description: validation.errors[0], variant: "destructive" });
      return;
    }
    setIsSaving(true);
    try {
      const uploads: PhotoUploadInput[] = photos.map((photo) => ({
        file: photo.file,
        kind: photo.kind,
        gps,
        isReportPhoto: photo.isReportPhoto,
      }));
      const { verificationState, towerFieldsSaved } = await recordTowerProgressUpdate(
        project,
        {
          tower,
          activity: selectedActivity,
          fromStatus,
          toStatus,
          progressDate,
          remarks,
          reason,
          quantityM: quantity.trim() ? Number(quantity) : undefined,
          gps,
          photos: uploads,
          evidenceShortfall: validation.evidenceShortfall,
          customFields: cleanCustomFieldValues(
            definition.fields,
            customValues,
            state?.customFields ?? {},
          ),
          towerFields: towerFieldDefs.length
            ? {
                ids: towerFieldDefs.map((field) => field.id),
                values: cleanCustomFieldValues(towerFieldDefs, towerValues),
              }
            : undefined,
        },
        settings,
        actor,
      );
      toast({
        title: `${towerLabel(tower)} · ${definition.label} → ${toStatus}`,
        description:
          verificationState === "Pending"
            ? "Recorded. It will appear in client reports once the site in-charge verifies it."
            : validation.evidenceShortfall
              ? "Recorded, but flagged in the No Evidence report until the photographs arrive."
              : "Recorded.",
      });
      if (!towerFieldsSaved) {
        toast({
          title: "Tower details not saved",
          description:
            "The progress was recorded, but the tower details could not be saved to the tower. Enter them on Edit tower.",
          variant: "destructive",
        });
      }
      clearPhotos();
      onOpenChange(false);
      await reload();
      onSaved?.();
    } catch (error) {
      console.error("Failed to record the tower progress update:", error);
      toast({
        title: "Could not save the update",
        description:
          "Nothing was recorded — the photographs did not upload. Check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (!tower) return null;

  const showQuantity = definition.measure === "span";
  const needsReason = activityStatusNeedsReason(toStatus);

  return (
    <Dialog open={open} onOpenChange={(next) => (isSaving ? undefined : onOpenChange(next))}>
      {/* A full-screen sheet on a phone — the site engineer's one form — with Cancel / Record
          pinned at the foot while the fields and photographs scroll. */}
      <DialogContent
        className={cn(PM_DIALOG.content, "sm:max-h-[92dvh] sm:max-w-3xl sm:overflow-y-auto")}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>
            {towerLabel(tower)} · {definition.label}
          </DialogTitle>
          <DialogDescription>
            {[tower.location, tower.towerType, tower.contractor].filter(Boolean).join(" · ") ||
              "Record progress with photographic evidence."}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Activity</Label>
              <Select
                value={selectedActivity}
                onValueChange={(value) => setSelectedActivity(value as TowerActivity)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TOWER_ACTIVITY_LIST.map((entry) => (
                    <SelectItem key={entry.key} value={entry.key}>
                      {entry.label} — {tower.activities[entry.key]?.status ?? "Not Started"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{statusField.label}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={fromStatus} tone={ACTIVITY_STATUS_TONE[fromStatus]} />
                <span className="text-muted-foreground">→</span>
                {/* Buttons, not a picker: the simple recording styles leave one or two choices. */}
                <div role="radiogroup" aria-label={statusField.label} className="flex flex-wrap gap-2">
                  {allowedStatuses.map((status) => (
                    <Button
                      key={status}
                      type="button"
                      role="radio"
                      aria-checked={toStatus === status}
                      size="sm"
                      variant={toStatus === status ? "default" : "outline"}
                      onClick={() => setToStatus(status)}
                    >
                      {status === "Not Started" && fromStatus !== "Blocked" ? "Back to Not Started" : status}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="progress-date">{dateField.label} *</Label>
              <Input
                id="progress-date"
                type="date"
                value={progressDate}
                max={todayKey()}
                onChange={(event) => setProgressDate(event.target.value)}
              />
            </div>

            {showQuantity ? (
              <div className="space-y-2">
                <Label htmlFor="progress-quantity">
                  {quantityField.label}
                  {isActivityComplete(toStatus) ? " *" : ""}
                </Label>
                <Input
                  id="progress-quantity"
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  placeholder={
                    tower.spanToNextM ? `Span to next tower: ${tower.spanToNextM}` : "e.g. 320"
                  }
                />
              </div>
            ) : null}

            {gpsUse !== "hidden" ? (
              <div className="space-y-2">
                <Label>
                  Location fix{gpsRequired ? " *" : ""}
                </Label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleCaptureGps()}
                    disabled={isCapturingGps}
                  >
                    {isCapturingGps ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Crosshair className="mr-2 h-4 w-4" />
                    )}
                    {gps ? "Recapture" : "Capture GPS"}
                  </Button>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {gps ? `${formatGps(gps)}${gps.accuracyM ? ` ±${gps.accuracyM}m` : ""}` : "Not recorded"}
                  </span>
                </div>
              </div>
            ) : null}

            {needsReason ? (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="progress-reason">{reasonField.label} *</Label>
                <Textarea
                  id="progress-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={500}
                  placeholder="Why is this on hold, blocked or rejected? This appears in the exception reports."
                />
              </div>
            ) : null}

            {remarksUse !== "hidden" ? (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="progress-remarks">
                  {remarksField.label}
                  {remarksUse === "required" ? " *" : ""}
                </Label>
                <Textarea
                  id="progress-remarks"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  maxLength={500}
                />
              </div>
            ) : null}
          </div>

          {/* Tower fields this activity's update asks for (Settings › Tower fields), prefilled from
              the tower and saved back to it. */}
          {towerFieldDefs.length ? (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-semibold">Tower details</p>
                <InfoTip label="About tower details">
                  These are the tower&apos;s own fields, asked here because Settings › Tower fields
                  lists {definition.label} for them. What you enter is saved to the tower, and kept
                  with this update.
                </InfoTip>
              </div>
              <CustomFieldsSection
                fields={towerFieldDefs}
                values={towerValues}
                onChange={setTowerValues}
                errors={towerFieldErrors}
                disabled={isSaving}
                idPrefix={`progress-tower-${selectedActivity}`}
              />
            </div>
          ) : null}

          {/* The activity's own fields (Settings › Activities), prefilled from its last update. */}
          {definition.fields.length ? (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm font-semibold">{definition.label} details</p>
              <CustomFieldsSection
                fields={definition.fields}
                values={customValues}
                onChange={setCustomValues}
                errors={fieldErrors}
                disabled={isSaving}
                idPrefix={`progress-${selectedActivity}`}
              />
            </div>
          ) : null}

          {/* ── Evidence ───────────────────────────────────────────────────────────────────── */}
          {photosUse !== "hidden" ? (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">Site photographs</p>
                  <p className="text-xs text-muted-foreground">
                    {!definition.requiredPhotoKinds.length
                      ? "Optional — add any that are useful."
                      : definition.form.photos === "required" || settings.evidenceEnforcement === "block"
                        ? "The full set is needed before this activity can be completed."
                        : "Completion is allowed without the full set, but the tower is flagged until it arrives."}
                  </p>
                </div>
                {/* Full width on a phone: the one control the engineer is on site to press. */}
                <div className="flex w-full gap-2 sm:w-auto">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    className="hidden"
                    onChange={(event) => handleFiles(event.target.files)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full border-dashed max-sm:h-12 sm:w-auto sm:border-solid"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={photos.length >= MAX_PHOTOS_PER_UPDATE}
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    Add photographs
                  </Button>
                </div>
              </div>

              {evidence.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {evidence.map((entry) => (
                    <StatusBadge
                      key={entry.kind}
                      tone={entry.onRecord ? "success" : entry.staged ? "info" : "danger"}
                    >
                      {entry.onRecord || entry.staged ? "✓" : "✗"} {entry.label}
                      {entry.staged && !entry.onRecord ? " (attaching)" : ""}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}

              {photos.length ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {photos.map((photo) => (
                    <div key={photo.id} className="flex gap-2 rounded-md border p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.previewUrl}
                        alt={photo.file.name}
                        className="h-20 w-24 shrink-0 rounded object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <Select
                          value={photo.kind}
                          onValueChange={(value) => updatePhoto(photo.id, { kind: value as TowerPhotoKind })}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {photoKindsForActivity(selectedActivity).map((kind) => (
                              <SelectItem key={kind} value={kind}>
                                <span className="block truncate">{photoKindLabel(kind)}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground max-sm:min-h-9 max-sm:pr-2 max-sm:text-xs">
                            <Checkbox
                              checked={photo.isReportPhoto}
                              onCheckedChange={(checked) =>
                                updatePhoto(photo.id, { isReportPhoto: checked === true })
                              }
                            />
                            Report photo
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="hr-inline-action h-9 w-9 sm:h-6 sm:w-6"
                            onClick={() => removePhoto(photo.id)}
                            aria-label={`Remove ${photo.file.name}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {summaryErrors.length ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Fix before saving</AlertTitle>
              <AlertDescription>
                <ul className="list-inside list-disc space-y-1">
                  {summaryErrors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}

          {validation.warnings.length ? (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>Worth knowing</AlertTitle>
              <AlertDescription>
                <ul className="list-inside list-disc space-y-1">
                  {validation.warnings.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}

          {!validation.errors.length &&
          isActivityComplete(toStatus) &&
          definition.requiredPhotoKinds.length > 0 &&
          !missingRequiredPhotoKinds(selectedActivity, [
            ...(state?.presentPhotoKinds ?? []),
            ...stagedKinds,
          ]).length ? (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Evidence set complete
              {settings.requireVerification ? " — goes to the verification queue on save." : "."}
            </p>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            className="min-w-0"
            onClick={() => void handleSave()}
            disabled={isSaving || validation.errors.length > 0}
          >
            {isSaving && <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" />}
            {/* Truncates rather than overflowing the half-width phone footer while uploading. */}
            <span className="truncate">
              {isSaving
                ? photos.length
                  ? `Uploading ${photos.length} photograph${photos.length === 1 ? "" : "s"}…`
                  : "Saving…"
                : "Record progress"}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
