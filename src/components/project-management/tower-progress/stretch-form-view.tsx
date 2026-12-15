"use client";

/**
 * Stringing › Record stretch — "from Location No to Location No, completed" on one full page.
 *
 * Left: the stretch (activity, its two ends, the status it reached), then what the activity's progress
 * form asks for (Settings › Activities › Progress form: location fix, photographs, remarks, its own
 * fields), all once for the whole stretch. Right, sticky on a desktop: every span between the ends
 * with what will happen to it — written, or left as it is and why — and the metres. Saving writes one
 * update per span (recordTowerStretch), so the register, the reports and Verify see ordinary updates.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Cable,
  Camera,
  CheckCircle2,
  Crosshair,
  Info,
  ListChecks,
  Loader2,
  Route,
  Save,
  X,
} from "lucide-react";
import {
  activityDefinition,
  activityFormUse,
  activityStatusNeedsReason,
  cleanCustomFieldValues,
  formatGps,
  formatKm,
  isActivityComplete,
  photoKindLabel,
  photoKindsForActivity,
  towerFieldSetting,
  towerLabel,
  towerProgressHref,
  validateCustomFieldValues,
  type TowerActivityStatus,
  type TowerCustomFieldValues,
  type TowerGpsFix,
  type TowerPhotoKind,
} from "@/lib/project-management-tower-progress";
import {
  firstOpenSpan,
  lineTowers,
  planTowerStretch,
  spanActivities,
  stretchEndLabel,
  stretchTargetStatuses,
  validateTowerStretch,
} from "@/lib/project-management-tower-stretches";
import { captureGpsFix, recordTowerStretch, todayKey } from "@/lib/project-management-tower-service";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressHero, TowerProgressShell } from "./tower-progress-ui";
import { CustomFieldsSection } from "./tower-custom-fields";
import { TP_COLOURS, TpCard, TpPill } from "./pages-parts";

interface StagedPhoto {
  id: string;
  file: File;
  kind: TowerPhotoKind;
  isReportPhoto: boolean;
  previewUrl: string;
}

const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

/** A Select of towers, labelled "Loc 12 · T-37", left-aligned and truncated (long values centre). */
function TowerPicker({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ id: string; locationNo?: string; towerNo: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder: string;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label} *</Label>
      <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="text-left">
          <span className="truncate">
            <SelectValue placeholder={placeholder} />
          </span>
        </SelectTrigger>
        <SelectContent>
          {options.map((tower) => (
            <SelectItem key={tower.id} value={tower.id}>
              <span className="block truncate">{towerLabel(tower)}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function StretchFormView() {
  const { mappingId, towers, settings, project, actor, reload } = useTowerProgress();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activities = useMemo(() => spanActivities(), [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = useMemo(() => lineTowers(towers), [towers]);

  const [activity, setActivity] = useState<string>(() => {
    const requested = searchParams?.get("activity");
    return activities.find((entry) => entry.key === requested)?.key ?? activities[0]?.key ?? "";
  });
  const definition = activityDefinition(activity);
  const targets = useMemo(() => stretchTargetStatuses(definition), [definition]);

  const [chosenFromId, setFromId] = useState(() => searchParams?.get("from") ?? "");
  const [chosenToId, setToId] = useState(() => searchParams?.get("to") ?? "");
  const [chosenStatus, setToStatus] = useState<TowerActivityStatus>("Completed");
  const [progressDate, setProgressDate] = useState(todayKey());
  const [lengthText, setLengthText] = useState("");
  const [remarks, setRemarks] = useState("");
  const [reason, setReason] = useState("");
  const [gps, setGps] = useState<TowerGpsFix | null>(null);
  const [isCapturingGps, setIsCapturingGps] = useState(false);
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [customValues, setCustomValues] = useState<TowerCustomFieldValues>({});
  const [isSaving, setIsSaving] = useState(false);

  // Derived rather than corrected in an effect: a start not chosen is the first span still to do
  // (where the next stretch most likely begins); an end no longer past the start counts as none; a
  // status the activity's recording style does not offer falls back to one it does.
  const fromId = chosenFromId || (activity ? firstOpenSpan(towers, activity)?.id ?? "" : "");
  const fromIndex = line.findIndex((tower) => tower.id === fromId);
  const fromOptions = line.slice(0, -1);
  const toOptions = fromIndex >= 0 ? line.slice(fromIndex + 1) : line.slice(1);
  const toId = chosenToId && line.findIndex((tower) => tower.id === chosenToId) > fromIndex ? chosenToId : "";
  const toStatus: TowerActivityStatus = targets.includes(chosenStatus)
    ? chosenStatus
    : targets.includes("Completed")
      ? "Completed"
      : targets[0] ?? "Completed";

  const enteredLengthM = lengthText.trim() ? Number(lengthText) : undefined;
  const plan = useMemo(
    () =>
      planTowerStretch({
        towers,
        activity,
        fromTowerId: fromId,
        toTowerId: toId,
        toStatus,
        enteredLengthM: enteredLengthM !== undefined && Number.isFinite(enteredLengthM) ? enteredLengthM : undefined,
      }),
    [towers, activity, fromId, toId, toStatus, enteredLengthM],
  );

  const gpsUse = activityFormUse(definition, "gps", settings);
  const photosUse = activityFormUse(definition, "photos", settings);
  const remarksUse = activityFormUse(definition, "remarks", settings);
  const remarksField = towerFieldSetting(settings.fieldControl, "update", "remarks");
  const reasonField = towerFieldSetting(settings.fieldControl, "update", "reason");
  const dateField = towerFieldSetting(settings.fieldControl, "update", "progressDate");
  const completing = isActivityComplete(toStatus);
  const needsReason = activityStatusNeedsReason(toStatus);
  const ready = Boolean(fromId && toId);

  const stagedKinds = useMemo(() => photos.map((photo) => photo.kind), [photos]);
  const validation = useMemo(
    () =>
      validateTowerStretch(
        plan,
        { progressDate, remarks, reason, gps, photoKinds: stagedKinds, customFields: customValues },
        settings,
      ),
    [plan, progressDate, remarks, reason, gps, stagedKinds, customValues, settings],
  );
  const fieldErrors = useMemo(
    () =>
      Object.fromEntries(
        validateCustomFieldValues(definition.fields, customValues).map((issue) => [issue.fieldId, issue.message]),
      ),
    [definition.fields, customValues],
  );

  // Object URLs are released by hand, or every photograph staged leaks its preview.
  const clearPhotos = useCallback(() => {
    setPhotos((current) => {
      current.forEach((photo) => URL.revokeObjectURL(photo.previewUrl));
      return [];
    });
  }, []);
  useEffect(() => () => clearPhotos(), [clearPhotos]);

  const requiredKinds = completing && photosUse !== "hidden" ? definition.requiredPhotoKinds : [];
  const handleFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const accepted: StagedPhoto[] = [];
    const rejected: string[] = [];
    Array.from(files).forEach((file, index) => {
      if (photos.length + accepted.length >= MAX_PHOTOS) {
        rejected.push(`${file.name} (limit is ${MAX_PHOTOS})`);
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
      const taken = new Set([...stagedKinds, ...accepted.map((photo) => photo.kind)]);
      accepted.push({
        id: `${Date.now()}-${index}-${file.name}`,
        file,
        kind: requiredKinds.find((kind) => !taken.has(kind)) ?? "other",
        isReportPhoto: false,
        previewUrl: URL.createObjectURL(file),
      });
    });
    if (accepted.length) setPhotos((current) => [...current, ...accepted]);
    if (rejected.length) {
      toast({ title: "Some photographs were not added", description: rejected.join(", "), variant: "destructive" });
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const updatePhoto = (id: string, next: Partial<StagedPhoto>) =>
    setPhotos((current) => current.map((photo) => (photo.id === id ? { ...photo, ...next } : photo)));
  const removePhoto = (id: string) =>
    setPhotos((current) => {
      const target = current.find((photo) => photo.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return current.filter((photo) => photo.id !== id);
    });

  const handleCaptureGps = async () => {
    setIsCapturingGps(true);
    const fix = await captureGpsFix();
    setIsCapturingGps(false);
    if (fix) setGps(fix);
    else toast({ title: "No location", description: "This device did not give a location. Try again outdoors.", variant: "destructive" });
  };

  const backHref = `${towerProgressHref(mappingId, "stringing")}&activity=${encodeURIComponent(activity)}`;

  const handleSave = async () => {
    if (!project || !actor || !ready || validation.errors.length) return;
    const fromTower = line.find((tower) => tower.id === fromId);
    const toTower = line.find((tower) => tower.id === toId);
    if (!fromTower || !toTower) return;
    setIsSaving(true);
    try {
      const result = await recordTowerStretch(
        project,
        {
          activity,
          fromTower,
          toTower,
          spanCount: plan.spans.length,
          spans: plan.writes.map((span) => ({
            tower: span.tower,
            nextTower: span.nextTower,
            fromStatus: span.fromStatus,
            quantityM: span.quantityM,
          })),
          toStatus,
          progressDate,
          remarks: remarksUse === "hidden" ? "" : remarks,
          reason: needsReason ? reason : "",
          gps: gpsUse === "hidden" ? null : gps,
          photos: photosUse === "hidden" ? [] : photos.map((photo) => ({ file: photo.file, kind: photo.kind, isReportPhoto: photo.isReportPhoto, gps })),
          shortfallTowerIds: validation.shortfallTowerIds,
          customFields: cleanCustomFieldValues(definition.fields, customValues),
        },
        settings,
        actor,
      );
      toast({
        title: `${stretchEndLabel(fromTower)} → ${stretchEndLabel(toTower)} recorded`,
        description: `${result.written} span${result.written === 1 ? "" : "s"} set to ${toStatus}${
          result.verificationState === "Pending" ? " — waiting for verification" : ""
        }.`,
      });
      clearPhotos();
      await reload();
      router.push(backHref);
    } catch (error) {
      console.error("Failed to record the stretch:", error);
      toast({ title: "Not saved", description: "The stretch could not be recorded. Nothing was changed — try again.", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  if (!activity) {
    return (
      <TowerProgressShell>
        <TowerProgressHero title="Record stretch" icon={Cable} band="sky" backTo={towerProgressHref(mappingId, "stringing")} />
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>No activity is counted per span</AlertTitle>
          <AlertDescription>Set one to “Per span (metres)” in Settings › Activities to record stretches.</AlertDescription>
        </Alert>
      </TowerProgressShell>
    );
  }

  const canSave = ready && !validation.errors.length && !isSaving && Boolean(project && actor);

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Record stretch"
        icon={Cable}
        band="sky"
        backTo={backHref}
        crumbs={[{ label: "Stringing", href: backHref }]}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start">
        <div className="min-w-0 space-y-4">
          <TpCard icon={Route} colours={TP_COLOURS.sky} title="Stretch">
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
              {activities.length > 1 ? (
                <div className="min-w-0 space-y-1.5 sm:col-span-2">
                  <Label>Activity</Label>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Activity">
                    {activities.map((entry) => (
                      <Button
                        key={entry.key}
                        type="button"
                        role="radio"
                        aria-checked={entry.key === activity}
                        variant={entry.key === activity ? "default" : "outline"}
                        size="sm"
                        onClick={() => {
                          setActivity(entry.key);
                          setFromId("");
                          setCustomValues({});
                        }}
                      >
                        {entry.label}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
              <TowerPicker
                id="stretch-from"
                label="From Location No"
                value={fromId}
                options={fromOptions}
                onChange={setFromId}
                disabled={isSaving}
                placeholder="Where the stretch starts"
              />
              <TowerPicker
                id="stretch-to"
                label="To Location No"
                value={toId}
                options={toOptions}
                onChange={setToId}
                disabled={isSaving || !fromId}
                placeholder="Where it ends"
              />
              <div className="min-w-0 space-y-1.5 sm:col-span-2">
                <Label>Status reached</Label>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Status reached">
                  {targets.map((status) => (
                    <Button
                      key={status}
                      type="button"
                      role="radio"
                      aria-checked={status === toStatus}
                      variant={status === toStatus ? "default" : "outline"}
                      size="sm"
                      disabled={isSaving}
                      onClick={() => setToStatus(status)}
                    >
                      {status}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </TpCard>

          <TpCard icon={ListChecks} colours={TP_COLOURS.violet} title="Details">
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="stretch-date">{dateField.label} *</Label>
                <Input
                  id="stretch-date"
                  type="date"
                  value={progressDate}
                  max={todayKey()}
                  disabled={isSaving}
                  onChange={(event) => setProgressDate(event.target.value)}
                />
              </div>
              {completing ? (
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="stretch-length">
                    Stretch length (m){plan.unknownLengthSpans ? " *" : ""}
                  </Label>
                  <Input
                    id="stretch-length"
                    type="number"
                    min={0}
                    step="any"
                    inputMode="decimal"
                    value={lengthText}
                    disabled={isSaving || (ready && plan.unknownLengthSpans === 0)}
                    placeholder={ready ? String(plan.knownLengthM || "") : "Choose the ends first"}
                    onChange={(event) => setLengthText(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {!ready
                      ? "Span lengths come from the tower register."
                      : plan.unknownLengthSpans
                        ? `${plan.unknownLengthSpans} span${plan.unknownLengthSpans === 1 ? " has" : "s have"} no length in the register; they share what is left of this length.`
                        : `From the register: ${formatKm(plan.knownLengthM)}.`}
                  </p>
                </div>
              ) : null}
              {gpsUse !== "hidden" ? (
                <div className="min-w-0 space-y-1.5">
                  <Label>Location fix{gpsUse === "required" ? " *" : ""}</Label>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={isCapturingGps || isSaving} onClick={() => void handleCaptureGps()}>
                      {isCapturingGps ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Crosshair className="mr-2 h-4 w-4" />}
                      {gps ? "Recapture" : "Capture GPS"}
                    </Button>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                      {gps ? `${formatGps(gps)}${gps.accuracyM ? ` ±${gps.accuracyM}m` : ""}` : "Not recorded"}
                    </span>
                  </div>
                </div>
              ) : null}
              {needsReason ? (
                <div className="min-w-0 space-y-1.5 sm:col-span-2">
                  <Label htmlFor="stretch-reason">{reasonField.label} *</Label>
                  <Textarea
                    id="stretch-reason"
                    value={reason}
                    maxLength={500}
                    disabled={isSaving}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Why is this stretch on hold or blocked? It shows in the exception reports."
                  />
                </div>
              ) : null}
              {remarksUse !== "hidden" ? (
                <div className="min-w-0 space-y-1.5 sm:col-span-2">
                  <Label htmlFor="stretch-remarks">
                    {remarksField.label}
                    {remarksUse === "required" ? " *" : ""}
                  </Label>
                  <Textarea
                    id="stretch-remarks"
                    value={remarks}
                    maxLength={500}
                    disabled={isSaving}
                    onChange={(event) => setRemarks(event.target.value)}
                  />
                </div>
              ) : null}
            </div>
            {definition.fields.length ? (
              <div className="border-t border-border/60 p-4 sm:p-5">
                <CustomFieldsSection
                  fields={definition.fields}
                  values={customValues}
                  onChange={setCustomValues}
                  errors={fieldErrors}
                  disabled={isSaving}
                  idPrefix={`stretch-${activity}`}
                />
              </div>
            ) : null}
          </TpCard>

          {photosUse !== "hidden" ? (
            <TpCard
              icon={Camera}
              colours={TP_COLOURS.amber}
              title="Site photographs"
              pill={photos.length ? <TpPill tone="neutral">{photos.length}</TpPill> : undefined}
              tip="The photographs are attached to every span in the stretch."
              aside={
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    className="hidden"
                    onChange={(event) => handleFiles(event.target.files)}
                  />
                  <Button type="button" variant="outline" size="sm" disabled={isSaving || photos.length >= MAX_PHOTOS} onClick={() => fileInputRef.current?.click()}>
                    <Camera className="mr-2 h-4 w-4" />
                    Add photographs
                  </Button>
                </>
              }
            >
              <div className="space-y-3 p-4 sm:p-5">
                {requiredKinds.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {requiredKinds.map((kind) => (
                      <StatusBadge key={kind} tone={stagedKinds.includes(kind) ? "success" : "warning"}>
                        {stagedKinds.includes(kind) ? "✓" : "○"} {photoKindLabel(kind)}
                      </StatusBadge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Optional — add any that are useful.</p>
                )}
                {photos.length ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {photos.map((photo) => (
                      <div key={photo.id} className="flex gap-2 rounded-md border p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo.previewUrl} alt={photo.file.name} className="h-20 w-24 shrink-0 rounded object-cover" />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <Select value={photo.kind} onValueChange={(value) => updatePhoto(photo.id, { kind: value })}>
                            <SelectTrigger className="h-8 text-left text-xs">
                              <span className="truncate">
                                <SelectValue />
                              </span>
                            </SelectTrigger>
                            <SelectContent>
                              {photoKindsForActivity(activity).map((kind) => (
                                <SelectItem key={kind} value={kind}>
                                  <span className="block truncate">{photoKindLabel(kind)}</span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <Checkbox
                                checked={photo.isReportPhoto}
                                onCheckedChange={(checked) => updatePhoto(photo.id, { isReportPhoto: checked === true })}
                              />
                              Report photo
                            </label>
                            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => removePhoto(photo.id)} aria-label={`Remove ${photo.file.name}`}>
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </TpCard>
          ) : null}
        </div>

        {/* ── The spans, sticky beside the form on a desktop ──────────────────────────────────── */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-4">
          <TpCard
            icon={Cable}
            colours={TP_COLOURS.emerald}
            title="Spans in this stretch"
            pill={ready ? <TpPill tone="neutral">{plan.spans.length}</TpPill> : undefined}
          >
            {!ready ? (
              <p className="p-4 text-sm text-muted-foreground sm:p-5">Choose where the stretch starts and ends.</p>
            ) : (
              <div className="space-y-3 p-4 sm:p-5">
                <p className="text-sm">
                  <b>{plan.writes.length}</b> span{plan.writes.length === 1 ? "" : "s"} set to <b>{toStatus}</b>
                  {plan.spans.length > plan.writes.length ? `, ${plan.spans.length - plan.writes.length} left as they are` : ""}
                  {completing && plan.totalLengthM > 0 ? ` · ${formatKm(plan.totalLengthM)}` : ""}
                </p>
                <ol className="max-h-[50vh] divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/60">
                  {plan.spans.map((span) => (
                    <li key={span.tower.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm", span.skip && "bg-muted/40")}>
                      <span className="min-w-0 flex-1 basis-[8rem] truncate font-semibold">
                        {stretchEndLabel(span.tower)} → {stretchEndLabel(span.nextTower)}
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {span.quantityM ? `${span.quantityM} m` : span.spanM ? `${span.spanM} m` : "— m"}
                      </span>
                      {span.skip ? (
                        <span className="w-full text-xs text-muted-foreground">{span.skip} — left as it is</span>
                      ) : (
                        <span className="flex w-full items-center gap-1.5 text-xs">
                          <StatusBadge status={span.fromStatus} />
                          <span className="text-muted-foreground">→</span>
                          <StatusBadge status={toStatus} />
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </TpCard>

          {ready && validation.errors.length ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Fix before saving</AlertTitle>
              <AlertDescription>
                <ul className="list-inside list-disc space-y-1">
                  {validation.errors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}
          {ready && validation.warnings.length ? (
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
          {ready && !validation.errors.length ? (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Ready to record{settings.requireVerification ? " — the spans go to the verification queue." : "."}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" asChild disabled={isSaving}>
              <Link href={backHref}>Cancel</Link>
            </Button>
            <Button disabled={!canSave} onClick={() => void handleSave()}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {isSaving ? "Recording…" : "Record stretch"}
            </Button>
          </div>
        </div>
      </div>
    </TowerProgressShell>
  );
}
