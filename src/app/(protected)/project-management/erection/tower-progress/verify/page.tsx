"use client";

/**
 * The verification queue (§19).
 *
 * A site engineer records progress; whoever holds the Verify right decides whether it is evidence.
 * Until that decision an update's photographs stay out of client-facing reports, and a rejection
 * keeps them out permanently while leaving the claim and the reason on the record — which is what
 * makes the gate worth having rather than a rubber stamp.
 *
 * Each claim shows the activity’s own progress-field values (Settings › Activities) beside its
 * photographs, so the verifier checks what was recorded as well as what was photographed.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ClipboardList,
  Crosshair,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  TOWER_ACTIVITY_LIST,
  activityDefinition,
  formatGps,
  formatKm,
  formatTowerDate,
  missingRequiredPhotoKinds,
  photoKindLabel,
  towerProgressHref,
  type TowerActivity,
  type TowerProgressUpdate,
} from "@/lib/project-management-tower-progress";
import { pendingVerificationUpdates } from "@/lib/project-management-tower-reports";
import { decideTowerProgressUpdate } from "@/lib/project-management-tower-service";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { useUpdateTowerLabel } from "@/components/project-management/tower-progress/tower-labels";
import {
  ACTIVITY_STATUS_TONE,
  EmptyState,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
  TowerReportPhoto,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  ProgressFieldChips,
  TP_COLOURS,
  TpCallout,
  TpCard,
  TpFigureRow,
  TpFigureTile,
  TpPill,
} from "@/components/project-management/tower-progress/pages-parts";
import { FilterBar } from "@/components/shared/filter-bar";
import { StatusBadge } from "@/components/shared/status-badge";

export default function VerifyProgressPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.verifyProgress} requiresLabel="progress verification">
      <VerifyQueue />
    </TowerProgressGuard>
  );
}

function VerifyQueue() {
  const { mappingId, project, updates, settings, actor, reload } = useTowerProgress();
  // "Loc 12 · T-037": the tower named by its Location No.
  const labelOf = useUpdateTowerLabel();
  const approvedCount = updates.filter((update) => update.verificationState === "Approved").length;
  const rejectedCount = updates.filter((update) => update.verificationState === "Rejected").length;
  const { toast } = useToast();

  const [search, setSearch] = useState("");
  const [activity, setActivity] = useState<TowerActivity | "All">("All");
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");

  const pending = useMemo(() => {
    const queue = pendingVerificationUpdates(updates);
    const term = search.trim().toLowerCase();
    return queue.filter((update) => {
      if (activity !== "All" && update.activity !== activity) return false;
      if (!term) return true;
      return (
        labelOf(update).toLowerCase().includes(term) ||
        String(update.location ?? "").toLowerCase().includes(term) ||
        update.createdByName.toLowerCase().includes(term)
      );
    });
  }, [updates, search, activity, labelOf]);

  const decided = useMemo(
    () =>
      updates
        .filter((update) => update.verificationState !== "Pending" && update.verifiedAt)
        .sort((a, b) => String(b.verifiedAt).localeCompare(String(a.verifiedAt)))
        .slice(0, 15),
    [updates],
  );

  const decide = async (update: TowerProgressUpdate, decision: "Approved" | "Rejected") => {
    if (!project || !actor) return;
    const note = remarks[update.id] ?? "";
    if (decision === "Rejected" && !note.trim()) {
      toast({
        title: "A rejection needs a reason",
        description: "The site has to know what to re-photograph or re-do.",
        variant: "destructive",
      });
      return;
    }
    setBusyId(update.id);
    try {
      await decideTowerProgressUpdate(project, update, decision, note, settings, actor);
      toast({
        title: `${labelOf(update)} · ${activityDefinition(update.activity).label} ${decision.toLowerCase()}`,
        description:
          decision === "Approved"
            ? "Its photographs can now appear in official reports."
            : "Its photographs will not appear in client reports, and the activity is back in the No Evidence report.",
      });
      setRemarks((current) => {
        const next = { ...current };
        delete next[update.id];
        return next;
      });
      await reload();
    } catch (error) {
      console.error("Failed to record the verification decision:", error);
      toast({
        title: "Could not record the decision",
        description: "Somebody may have decided it already. Refresh and check.",
        variant: "destructive",
      });
    } finally {
      setBusyId("");
    }
  };

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Verify progress"
        icon={ShieldCheck}
        band="emerald"
        inlineActions
        actions={
          <Button
            variant="outline"
            onClick={() => void reload()}
            aria-label="Refresh"
            title="Refresh"
            className={cn(HERO_SECONDARY_BUTTON, "px-3")}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        }
      />

      {!settings.requireVerification ? (
        <TpCallout tone="info" title="Verification is switched off for this project">
          New updates are recorded as approved and reach reports immediately. Anything already in the
          queue is still shown below, and the gate can be switched back on in Settings.
        </TpCallout>
      ) : null}

      <TpFigureRow count={3}>
        <TpFigureTile
          icon={ShieldCheck}
          colours={TP_COLOURS.amber}
          label="Awaiting decision"
          value={pending.length}
          detail="Oldest shown first"
          alert={pending.length ? "warning" : undefined}
        />
        <TpFigureTile
          icon={CheckCircle2}
          colours={TP_COLOURS.emerald}
          label="Approved"
          value={approvedCount}
          detail="Cleared for client reports"
        />
        <TpFigureTile
          icon={ShieldX}
          colours={TP_COLOURS.rose}
          label="Rejected"
          value={rejectedCount}
          detail="Excluded from evidence"
          alert={rejectedCount ? "danger" : undefined}
        />
      </TpFigureRow>

      <TpCard
        icon={ClipboardList}
        colours={TP_COLOURS.emerald}
        title="Queue"
        pill={<TpPill tone={pending.length ? "warning" : "success"}>{pending.length}</TpPill>}
        tip="Check the photographs and recorded values match the tower, the activity and the date claimed."
      >
        <div className="space-y-4 p-3 sm:p-5">
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: "Tower, location or engineer..." }}
            activeCount={activity !== "All" ? 1 : 0}
            onClear={() => {
              setSearch("");
              setActivity("All");
            }}
          >
            <Select
              value={activity}
              onValueChange={(value) => setActivity(value as TowerActivity | "All")}
            >
              <SelectTrigger aria-label="Filter by activity" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All activities</SelectItem>
                {TOWER_ACTIVITY_LIST.map((definition) => (
                  <SelectItem key={definition.key} value={definition.key}>
                    {definition.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>

          {!pending.length ? (
            <EmptyState
              title="Nothing waiting"
              description="Every recorded update has been decided. New site claims will appear here."
            />
          ) : (
            pending.map((update) => {
              const definition = activityDefinition(update.activity);
              const missing = missingRequiredPhotoKinds(
                update.activity,
                update.photos.map((photo) => photo.kind),
              );
              const isBusy = busyId === update.id;
              return (
                <div
                  key={update.id}
                  className="min-w-0 space-y-3 rounded-2xl border border-border/60 bg-card p-3 shadow-sm sm:p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={towerProgressHref(mappingId, `towers/${update.towerId}`)}
                      className="text-base font-extrabold hover:underline"
                    >
                      {labelOf(update)}
                    </Link>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-sm font-semibold">{definition.label}</span>
                    <StatusBadge
                      status={update.fromStatus}
                      tone={ACTIVITY_STATUS_TONE[update.fromStatus]}
                      className="opacity-60"
                    />
                    <span className="text-muted-foreground">→</span>
                    <StatusBadge status={update.toStatus} tone={ACTIVITY_STATUS_TONE[update.toStatus]} />
                    <Badge variant="outline" className="text-[11px]">
                      {formatTowerDate(update.progressDate)}
                    </Badge>
                    {update.quantityM ? (
                      <Badge variant="outline" className="text-[11px]">
                        {formatKm(update.quantityM)}
                      </Badge>
                    ) : null}
                    {update.evidenceShortfall ? (
                      <StatusBadge status="Saved short of evidence" tone="warning" />
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Recorded by {update.createdByName || "unknown"}</span>
                    <span className="inline-flex items-center gap-1">
                      <Crosshair className="h-3 w-3" />
                      {update.gps
                        ? `${formatGps(update.gps)}${update.gps.accuracyM ? ` ±${update.gps.accuracyM}m` : ""}`
                        : "No GPS recorded"}
                    </span>
                    {update.location ? <span>{update.location}</span> : null}
                    {update.contractor ? <span>{update.contractor}</span> : null}
                  </div>

                  {update.reason ? (
                    <p className="break-words text-sm font-medium text-red-700">{update.reason}</p>
                  ) : null}
                  {update.remarks ? <p className="break-words text-sm">{update.remarks}</p> : null}

                  {/* What the site recorded in the activity's own fields. */}
                  <ProgressFieldChips fields={definition.fields} values={update.customFields} />

                  {missing.length ? (
                    <p className="text-xs text-amber-700">
                      This update does not carry the full set on its own — still missing{" "}
                      {missing.map((kind) => photoKindLabel(kind)).join(", ")}. Earlier updates on
                      this activity may cover them.
                    </p>
                  ) : null}

                  {update.photos.length ? (
                    // A swipeable strip on a phone, bled to the claim's border, so every photograph
                    // stays large enough to check and Approve / Reject stay a short scroll below.
                    <div className="no-scrollbar -mx-3 flex snap-x snap-mandatory scroll-px-3 gap-3 overflow-x-auto px-3 sm:mx-0 sm:grid sm:snap-none sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
                      {update.photos.map((photo) => (
                        <div
                          key={photo.id}
                          className={cn(
                            "shrink-0 snap-start space-y-1 sm:w-auto",
                            update.photos.length > 1 ? "w-[85%]" : "w-full",
                          )}
                        >
                          <TowerReportPhoto
                            url={photo.url}
                            towerNo={update.towerNo}
                            activity={update.activity}
                            progressDate={update.progressDate}
                            gps={photo.gps}
                            uploadedByName={update.createdByName}
                          />
                          <p className="truncate text-[11px] text-muted-foreground">
                            {photoKindLabel(photo.kind)}
                            {photo.isReportPhoto ? " · report photo" : ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No photographs on this update.</p>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor={`verify-remarks-${update.id}`} className="text-xs">
                      Decision note (required to reject)
                    </Label>
                    <Textarea
                      id={`verify-remarks-${update.id}`}
                      value={remarks[update.id] ?? ""}
                      onChange={(event) =>
                        setRemarks((current) => ({ ...current, [update.id]: event.target.value }))
                      }
                      maxLength={500}
                      rows={2}
                    />
                  </div>

                  {/* Side by side at full width and 44px tall on a phone — the two buttons a
                      verifier's thumb is here for. */}
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    <Button
                      size="sm"
                      className="bg-emerald-600 text-white hover:bg-emerald-700 max-sm:h-11"
                      onClick={() => void decide(update, "Approved")}
                      disabled={isBusy}
                    >
                      {isBusy ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <ThumbsUp className="mr-2 h-4 w-4" />
                      )}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-destructive text-destructive hover:bg-destructive/10 max-sm:h-11"
                      onClick={() => void decide(update, "Rejected")}
                      disabled={isBusy}
                    >
                      <ThumbsDown className="mr-2 h-4 w-4" />
                      Reject
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </TpCard>

      {decided.length ? (
        <TpCard
          icon={History}
          colours={TP_COLOURS.slate}
          title="Recent decisions"
          pill={<TpPill tone="neutral">{decided.length}</TpPill>}
        >
          <div className="space-y-2 p-3 sm:p-5">
            {decided.map((update) => (
              <div
                key={update.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground" />
                <Link
                  href={towerProgressHref(mappingId, `towers/${update.towerId}`)}
                  className="font-bold hover:underline"
                >
                  {labelOf(update)}
                </Link>
                <span className="text-muted-foreground">{activityDefinition(update.activity).label}</span>
                <StatusBadge status={update.verificationState} />
                <span className="text-xs text-muted-foreground">by {update.verifiedByName || "—"}</span>
                {update.verificationRemarks ? (
                  <span className="min-w-0 break-words text-xs italic text-muted-foreground">
                    “{update.verificationRemarks}”
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </TpCard>
      ) : null}
    </TowerProgressShell>
  );
}
