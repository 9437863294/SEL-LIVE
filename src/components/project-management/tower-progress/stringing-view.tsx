"use client";

/**
 * Stringing — the line span by span for each activity counted per span (Conductor-Stringing,
 * OPGW-Stringing), and the stretches recorded on it: "Loc 1 → Loc 12 completed" (the user,
 * 2026-12-02: "we will put which location no to which location is completed, create different [page]
 * where we can manage this").
 *
 * Top to bottom: the figures, the line drawn as a strip with its runs listed beneath (each pending
 * run offers "Record" with both ends filled in), then the register of stretches with their
 * verification and, for those allowed, approve / reject / remove. Everything is derived from the
 * workspace already loaded — a stretch is just the updates that carry it (groupTowerStretches).
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  ListChecks,
  Loader2,
  PauseCircle,
  Plus,
  Route,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  formatKm,
  formatTowerDate,
  isActivityComplete,
  towerFieldSetting,
  towerProgressHref,
} from "@/lib/project-management-tower-progress";
import {
  groupTowerStretches,
  lineTowers,
  spanActivities,
  spanStatusGroup,
  spanStatusRuns,
  stretchEndLabel,
  stretchLabel,
  type SpanStatusRun,
  type TowerStretchRecord,
} from "@/lib/project-management-tower-stretches";
import { decideTowerStretch, deleteTowerStretch } from "@/lib/project-management-tower-service";
import { PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import {
  EmptyState,
  HERO_PRIMARY_BUTTON,
  TowerProgressHero,
  TowerProgressShell,
} from "./tower-progress-ui";
import {
  HeroChip,
  TP_COLOURS,
  TpCallout,
  TpCard,
  TpFigureRow,
  TpFigureTile,
  TpPill,
  TpSectionHeading,
} from "./pages-parts";

/** The strip's four colours, one per standing (spanStatusGroup). */
const GROUPS = {
  done: { label: "Done", bar: "bg-emerald-500", dot: "bg-emerald-500" },
  active: { label: "Under way", bar: "bg-sky-500", dot: "bg-sky-500" },
  stopped: { label: "Stopped", bar: "bg-rose-500", dot: "bg-rose-500" },
  todo: { label: "To do", bar: "bg-slate-200", dot: "bg-slate-300" },
} as const;

type Decision = { record: TowerStretchRecord; decision: "Approved" | "Rejected" };

export function StringingView() {
  const { mappingId, towers, updates, permissions, project, actor, settings, reload } = useTowerProgress();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();

  // The project's own span activities (Settings › Activities), refilled when its settings load.
  const activities = useMemo(() => spanActivities(), [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const requested = searchParams?.get("activity");
  const definition = activities.find((entry) => entry.key === requested) ?? activities[0];
  const activity = definition?.key;

  const line = useMemo(() => lineTowers(towers), [towers]);
  const runs = useMemo(() => (activity ? spanStatusRuns(towers, activity) : []), [towers, activity]);
  const stretches = useMemo(
    () => (activity ? groupTowerStretches(updates, towers).filter((record) => record.activity === activity) : []),
    [updates, towers, activity],
  );

  const [decision, setDecision] = useState<Decision | null>(null);
  const [decisionRemarks, setDecisionRemarks] = useState("");
  const [removing, setRemoving] = useState<TowerStretchRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const recordHref = (fromId?: string, toId?: string) => {
    const params = [`activity=${encodeURIComponent(activity ?? "")}`];
    if (fromId) params.push(`from=${encodeURIComponent(fromId)}`);
    if (toId) params.push(`to=${encodeURIComponent(toId)}`);
    return `${towerProgressHref(mappingId, "stringing/new")}&${params.join("&")}`;
  };
  const switchHref = (key: string) => `${towerProgressHref(mappingId, "stringing")}&activity=${encodeURIComponent(key)}`;

  if (!definition || !activity) {
    return (
      <TowerProgressShell>
        <TowerProgressHero title="Stringing" icon={Cable} band="sky" />
        <TpCard icon={Cable} colours={TP_COLOURS.sky} title="No activity is counted per span">
          <EmptyState
            title="Nothing to string yet"
            description="Stringing works on the activities counted per span. Set one to “Per span (metres)” in Settings › Activities."
            action={
              permissions.viewSettings ? (
                <Button variant="outline" asChild>
                  <Link href={towerProgressHref(mappingId, "settings/activities")}>Open Activities settings</Link>
                </Button>
              ) : undefined
            }
          />
        </TpCard>
      </TowerProgressShell>
    );
  }

  // ── Figures ──────────────────────────────────────────────────────────────────────────────────
  const spans = line.slice(0, -1);
  const totalSpans = spans.length;
  const count = (group: ReturnType<typeof spanStatusGroup>) =>
    spans.filter((tower) => spanStatusGroup(tower.activities[activity]?.status ?? "Not Started") === group).length;
  const doneSpans = count("done");
  const activeSpans = count("active");
  const stoppedSpans = count("stopped");
  const doneM = spans.reduce((sum, tower) => {
    const state = tower.activities[activity];
    return isActivityComplete(state?.status ?? "Not Started") ? sum + (state?.quantityM ?? tower.spanToNextM ?? 0) : sum;
  }, 0);
  const lineM = spans.reduce((sum, tower) => sum + (tower.spanToNextM ?? 0), 0);
  const withoutLocation = towers.filter((tower) => !tower.locationNo).length;
  const pendingStretches = stretches.filter((record) => record.verification.Pending > 0).length;

  // ── Actions ──────────────────────────────────────────────────────────────────────────────────
  const decide = async () => {
    if (!decision || !project || !actor) return;
    setBusy(true);
    try {
      const count = await decideTowerStretch(project, decision.record.updates, decision.decision, decisionRemarks, actor);
      toast({ title: `${decision.decision === "Approved" ? "Approved" : "Rejected"} ${count} span${count === 1 ? "" : "s"}` });
      setDecision(null);
      setDecisionRemarks("");
      await reload();
    } catch (error) {
      console.error("Failed to decide the stretch:", error);
      toast({ title: "Not saved", description: "The decision could not be saved. Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing || !project || !actor) return;
    setBusy(true);
    try {
      await deleteTowerStretch(project, removing.updates, actor);
      toast({ title: "Stretch removed", description: stretchLabel(removing.ref) });
      setRemoving(null);
      await reload();
    } catch (error) {
      console.error("Failed to remove the stretch:", error);
      toast({ title: "Not removed", description: "The stretch could not be removed. Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  // One value per column (the user, 2026-12-05: "keep it complete column format", "overall remove
  // this"): the stretch by Location No, its tower numbers beside it. A stretch with no Location No
  // is already named by its tower numbers, so the second column comes only when one has them.
  const anyLocated = stretches.some((record) => record.ref.fromLocationNo || record.ref.toLocationNo);
  const columns: Array<PmListColumn<TowerStretchRecord>> = [
    {
      header: "Stretch",
      mobile: "title",
      className: "whitespace-nowrap font-bold",
      cell: (record) => stretchLabel(record.ref),
    },
    ...(anyLocated
      ? [
          {
            header: towerFieldSetting(settings.fieldControl, "tower", "towerNo").label,
            className: "whitespace-nowrap",
            cell: (record: TowerStretchRecord) => `${record.ref.fromTowerNo} → ${record.ref.toTowerNo}`,
          },
        ]
      : []),
    {
      header: "Status",
      mobile: "aside",
      cell: (record) => <StatusBadge status={record.toStatus} />,
    },
    { header: "Date", cell: (record) => formatTowerDate(record.progressDate) },
    {
      header: "Spans",
      align: "right",
      cell: (record) => (
        <span className="tabular-nums">
          {record.updates.length}
          {record.ref.spans > record.updates.length ? (
            <span className="text-muted-foreground"> of {record.ref.spans}</span>
          ) : null}
        </span>
      ),
    },
    {
      header: "Length",
      align: "right",
      cell: (record) => <span className="tabular-nums">{record.lengthM > 0 ? formatKm(record.lengthM) : "—"}</span>,
    },
    {
      header: "Verification",
      cell: (record) => (
        <span className="flex flex-wrap gap-1">
          {record.verification.Pending ? <TpPill tone="warning">{record.verification.Pending} pending</TpPill> : null}
          {record.verification.Rejected ? <TpPill tone="danger">{record.verification.Rejected} rejected</TpPill> : null}
          {!record.verification.Pending && !record.verification.Rejected ? <TpPill tone="success">Approved</TpPill> : null}
        </span>
      ),
    },
    { header: "Recorded by", mobile: "detail", cell: (record) => record.createdByName || "—" },
    {
      header: "",
      mobile: "footer",
      align: "right",
      cell: (record) => (
        <span className="flex flex-wrap justify-end gap-1.5">
          {permissions.verifyProgress && record.verification.Pending ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setDecision({ record, decision: "Approved" })}>
                <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                Approve
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDecision({ record, decision: "Rejected" })}>
                <X className="mr-1.5 h-3.5 w-3.5" />
                Reject
              </Button>
            </>
          ) : null}
          {permissions.editTower ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              aria-label={`Remove ${stretchLabel(record.ref)}`}
              title="Remove stretch"
              onClick={() => setRemoving(record)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Stringing"
        icon={Cable}
        band="sky"
        actions={
          permissions.updateProgress && totalSpans > 0 ? (
            <Button className={HERO_PRIMARY_BUTTON} asChild>
              <Link href={recordHref()}>
                <Plus className="mr-2 h-4 w-4" />
                Record stretch
              </Link>
            </Button>
          ) : undefined
        }
      >
        {activities.length > 1 ? (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Activity">
            {activities.map((entry) => (
              <Link
                key={entry.key}
                href={switchHref(entry.key)}
                role="tab"
                aria-selected={entry.key === activity}
                onClick={(event) => {
                  event.preventDefault();
                  router.replace(switchHref(entry.key), { scroll: false });
                }}
                className="no-underline"
              >
                <HeroChip active={entry.key === activity}>{entry.label}</HeroChip>
              </Link>
            ))}
          </div>
        ) : null}
      </TowerProgressHero>

      {withoutLocation > 0 && towers.length > 0 ? (
        <TpCallout tone="warning" title={`${withoutLocation} tower${withoutLocation === 1 ? " has" : "s have"} no Location No`}>
          Stretches are named by Location No, and the line runs in Location No order. Add them on{" "}
          <Link className="font-bold underline" href={towerProgressHref(mappingId, "towers")}>
            the tower register
          </Link>
          {" "}(Edit tower), or in a tower schedule import.
        </TpCallout>
      ) : null}

      <TpFigureRow count={4}>
        <TpFigureTile
          icon={CheckCircle2}
          colours={TP_COLOURS.emerald}
          label="Spans done"
          value={`${doneSpans} / ${totalSpans}`}
          detail={totalSpans ? `${Math.round((doneSpans / totalSpans) * 100)}% of the line` : "No spans yet"}
        />
        <TpFigureTile
          icon={Route}
          colours={TP_COLOURS.sky}
          label="Length strung"
          value={formatKm(doneM)}
          detail={lineM ? `of ${formatKm(lineM)} in the register` : "Span lengths not entered"}
        />
        <TpFigureTile
          icon={Cable}
          colours={TP_COLOURS.violet}
          label="Under way"
          value={activeSpans}
          detail={`span${activeSpans === 1 ? "" : "s"} in progress`}
        />
        <TpFigureTile
          icon={stoppedSpans ? AlertTriangle : PauseCircle}
          colours={TP_COLOURS.rose}
          label="Stopped"
          value={stoppedSpans}
          detail="on hold or blocked"
          alert={stoppedSpans ? "danger" : undefined}
        />
      </TpFigureRow>

      <TpCard
        icon={Route}
        colours={TP_COLOURS.sky}
        title={`${definition.label} along the line`}
        pill={<TpPill tone="neutral">{totalSpans} spans</TpPill>}
        tip="Each block is one span, from a tower to the next in Location No order, sized by its length where the register has one. A span is recorded on the tower at its near end."
      >
        {totalSpans === 0 ? (
          <EmptyState
            title="No spans yet"
            description="A line needs at least two towers. Add towers, with their Location No, to see the spans."
          />
        ) : (
          <div className="space-y-4 p-4 sm:p-5">
            <LineStrip line={line} activity={activity} />
            <RunList
              runs={runs}
              canRecord={permissions.updateProgress}
              recordHref={(run) => recordHref(run.fromTower.id, run.toTower.id)}
            />
          </div>
        )}
      </TpCard>

      <section className="space-y-3">
        <TpSectionHeading
          icon={ListChecks}
          colours={TP_COLOURS.indigo}
          title="Stretches recorded"
          pill={<TpPill tone="neutral">{stretches.length}</TpPill>}
          tip="Each stretch wrote one progress update per span. Approving or rejecting a stretch decides all its spans still waiting; removing it removes every one of its updates and its photographs."
          aside={pendingStretches ? <TpPill tone="warning">{pendingStretches} awaiting verification</TpPill> : undefined}
        />
        <PmDataList
          rows={stretches}
          columns={columns}
          empty={
            <EmptyState
              title="No stretch recorded yet"
              description={`Record ${definition.label} from one Location No to another, and every span in between is updated at once.`}
            />
          }
        />
      </section>

      <AlertDialog
        open={Boolean(decision)}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDecision(null);
            setDecisionRemarks("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {decision?.decision === "Approved" ? "Approve" : "Reject"} {decision ? stretchLabel(decision.record.ref) : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {decision?.record.verification.Pending ?? 0} span
              {decision?.record.verification.Pending === 1 ? "" : "s"} waiting for verification will be{" "}
              {decision?.decision === "Approved" ? "approved" : "rejected"}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="stretch-decision-remarks">
              Remarks{decision?.decision === "Rejected" ? " *" : ""}
            </Label>
            <Textarea
              id="stretch-decision-remarks"
              value={decisionRemarks}
              maxLength={500}
              onChange={(event) => setDecisionRemarks(event.target.value)}
              placeholder={decision?.decision === "Rejected" ? "What the site needs to put right" : "Optional"}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || (decision?.decision === "Rejected" && !decisionRemarks.trim())}
              className={decision?.decision === "Rejected" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
              onClick={(event) => {
                event.preventDefault();
                void decide();
              }}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {decision?.decision === "Approved" ? "Approve" : "Reject"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => !open && !busy && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing ? stretchLabel(removing.ref) : "this stretch"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its {removing?.updates.length ?? 0} span update{removing?.updates.length === 1 ? "" : "s"} and their
              photographs are removed, and each tower goes back to where its other updates leave it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Remove stretch
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TowerProgressShell>
  );
}

/**
 * The line as one bar, a block per span sized by its length (spans without one take the average),
 * coloured by standing, with the first and last Location No under it.
 */
function LineStrip({ line, activity }: { line: ReturnType<typeof lineTowers>; activity: string }) {
  const spans = line.slice(0, -1);
  const known = spans.filter((tower) => tower.spanToNextM && tower.spanToNextM > 0);
  const average = known.length ? known.reduce((sum, tower) => sum + (tower.spanToNextM ?? 0), 0) / known.length : 1;
  const thin = spans.length > 60;
  const groupCounts = spans.reduce<Record<string, number>>((map, tower) => {
    const group = spanStatusGroup(tower.activities[activity]?.status ?? "Not Started");
    map[group] = (map[group] ?? 0) + 1;
    return map;
  }, {});
  return (
    <div className="space-y-2">
      <div className="flex h-9 w-full overflow-hidden rounded-xl border border-border/60 bg-muted" role="img" aria-label="Spans along the line, coloured by standing">
        {spans.map((tower, index) => {
          const status = tower.activities[activity]?.status ?? "Not Started";
          const group = spanStatusGroup(status);
          const next = line[index + 1];
          return (
            <span
              key={tower.id}
              className={cn("h-full min-w-0", GROUPS[group].bar, !thin && "border-r border-white last:border-r-0")}
              style={{ flexGrow: tower.spanToNextM && tower.spanToNextM > 0 ? tower.spanToNextM : average, flexBasis: 0 }}
              title={`${stretchEndLabel(tower)} → ${stretchEndLabel(next)} · ${status}${tower.spanToNextM ? ` · ${tower.spanToNextM} m` : ""}`}
            />
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span className="truncate">{stretchEndLabel(line[0])}</span>
        <span className="truncate">{stretchEndLabel(line[line.length - 1])}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {(Object.keys(GROUPS) as Array<keyof typeof GROUPS>).map((group) => (
          <span key={group} className="flex items-center gap-1.5">
            <span className={cn("h-2.5 w-2.5 rounded-sm", GROUPS[group].dot)} aria-hidden="true" />
            {GROUPS[group].label}
            <b className="tabular-nums">{groupCounts[group] ?? 0}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/** The runs under the strip: one line per stretch of the same standing, pending ones recordable. */
function RunList({
  runs,
  canRecord,
  recordHref,
}: {
  runs: SpanStatusRun[];
  canRecord: boolean;
  recordHref: (run: SpanStatusRun) => string;
}) {
  return (
    <ol className="divide-y divide-border/60 rounded-xl border border-border/60" aria-label="The line in runs">
      {runs.map((run) => {
        const group = spanStatusGroup(run.status);
        return (
          <li key={`${run.firstSpan}-${run.lastSpan}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", GROUPS[group].dot)} aria-hidden="true" />
            <b className="min-w-0 flex-1 basis-[10rem] truncate text-sm">
              {stretchEndLabel(run.fromTower)} → {stretchEndLabel(run.toTower)}
            </b>
            <span className="text-xs text-muted-foreground tabular-nums">
              {run.spans} span{run.spans === 1 ? "" : "s"}
              {run.lengthM > 0 ? ` · ${formatKm(run.lengthM)}` : ""}
              {run.unknownLengthSpans ? ` · ${run.unknownLengthSpans} without length` : ""}
            </span>
            <StatusBadge status={group === "todo" ? "Not Started" : group === "done" ? "Completed" : run.status} />
            {canRecord && group !== "done" ? (
              <Button size="sm" variant="outline" asChild>
                <Link href={recordHref(run)}>Record</Link>
              </Button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
