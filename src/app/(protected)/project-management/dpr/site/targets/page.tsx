"use client";

/**
 * Site progress › Site targets — the site's own items and their projections (the user, 2026-11-27: "it should not take [the main Projections] … i will give manual item
 * separately from the boq item, it should keep main item and sub item features … this projection
 * should be like [the main Projections] … just keep the manual item, this is for the site only").
 *
 * Two views, kept in the URL (`view`):
 *  - **Projections** (the landing view): the main module's Projections screens — the record list, a
 *    record read and edited (`record`, `edit=1`), Plan several lines (`mode=plan`), the six-week
 *    look-ahead (`mode=look`) — over the site register (`useDprSiteRegister`), so they plan the
 *    site's main items and write the site's projections (`dprSiteTargets`), never the main module's.
 *  - **Items** (`view=items`, `scope`): the site's own items with their sub-items beneath, to any
 *    depth (`DprSiteItemsView`; the user, 2026-11-27: "it should never stop"). Items are added on a
 *    page of their own, several at once with their sub-items (`targets/add`), and edited on one laid
 *    out the same (`targets/edit?item=`); an item's sub-items also have their own page, with the
 *    month's figures (`targets/breakdown?item=`). It replaced the month-by-month
 *    breakdown the same day; an old `view=breakdown` link lands here.
 *
 * With Site progress's projections off (Daily Progress › Settings › Site progress — the user, 2026-12-16:
 * "this site progress projection system [should] be enable and disable in this setting"), only Items
 * shows: the view switch, Add projection and the look-ahead go, and a projections link lands on Items.
 *
 * Site progress › Break Down sets all of it; View reads it. This page resolves the project and the
 * permissions and does the writes (`useDprSiteActions`, the shared Projections writes).
 */

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, CalendarRange, Plus } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/hooks/use-toast";
import { DPR_SCOPES, type DprScope, type DprTarget } from "@/lib/project-management-dpr";
import { dprSiteProjectionsOn, indexDprActuals } from "@/lib/project-management-dpr-plan";
import {
  buildDprProjectionRecords,
  dprRecordKey,
  type DprProjectionRecord,
  type DprRecordEditPlan,
} from "@/lib/project-management-dpr-records";
import { useDprData, type DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import { useDprSiteActions } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteItemsView } from "@/components/project-management/dpr/site-items-view";
import { dprSiteItemEditHref } from "@/components/project-management/dpr/site-item-edit";
import {
  DPR_TABS,
  DprAccessDenied,
  DprLoadingState,
  DprPageShell,
  DprProjectNotFound,
  dprHref,
  formatRangeCompact,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { DprCommandHeader, DprScopePills } from "@/components/project-management/dpr/sheet-parts";
import { ProjectionList } from "@/components/project-management/dpr/projections-list";
import { ProjectionPlanner } from "@/components/project-management/dpr/projections-plan";
import { ProjectionLookAhead } from "@/components/project-management/dpr/projections-look-ahead";
import {
  ProjectionRecordView,
  changeSummary,
  type ProjectionRecordMode,
} from "@/components/project-management/dpr/projections-record";
import {
  PlanWeekDialog,
  ReviseProjectionDialog,
  type PlanWeekRequest,
} from "@/components/project-management/dpr/projections-dialogs";
import {
  countLines,
  deleteProjectionRecord,
  projectionTerms,
  saveProjectionRecordEdit,
  type ProjectionsContext,
} from "@/components/project-management/dpr/projections-shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

type ViewId = "projections" | "items";
type ProjectionMode = "list" | "plan" | "look";

const VIEWS: readonly ViewId[] = ["projections", "items"];
const VIEW_LABELS: Record<ViewId, string> = { projections: "Projections", items: "Items & sub-items" };
const MODE_LABELS: Record<Exclude<ProjectionMode, "list">, string> = {
  plan: "Plan several items",
  look: "Six-week look-ahead",
};

const TARGETS_TAB = DPR_TABS.find((tab) => tab.key === "siteTargets")!;

const isView = (value: string | null | undefined): value is ViewId => VIEWS.includes(value as ViewId);
const isMode = (value: string | null | undefined): value is ProjectionMode =>
  value === "list" || value === "plan" || value === "look";

export default function SiteTargetsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const register = useDprSiteRegister(data, site);
  const { deleteItem } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    access: { canRecord: permissions.canRecord, canBreakDown: permissions.canBreakDown, canReopen: permissions.canReopen },
  });
  const canPlan = permissions.canBreakDown;

  // Fixed for the life of the screen, so every check agrees across midnight.
  const [today] = useState(todayIso);

  const [view, setView] = useState<ViewId>(() => {
    const fromUrl = searchParams?.get("view");
    // The month breakdown, and an older link with a month or a scope only, now land on Items.
    if (fromUrl === "breakdown" || (!fromUrl && (searchParams?.get("month") || searchParams?.get("scope")))) return "items";
    return isView(fromUrl) ? fromUrl : "projections";
  });
  const [mode, setMode] = useState<ProjectionMode>(() => {
    const fromUrl = searchParams?.get("mode");
    return isMode(fromUrl) ? fromUrl : "list";
  });
  const [scope, setScope] = useState<DprScope | "All">(() => {
    const fromUrl = searchParams?.get("scope") ?? "";
    return DPR_SCOPES.includes(fromUrl as DprScope) ? (fromUrl as DprScope) : "All";
  });
  /** The open projection record (its key is in the URL too), and whether it is being edited. */
  const [recordKey, setRecordKey] = useState<string | null>(searchParams?.get("record") || null);
  const [recordMode, setRecordMode] = useState<ProjectionRecordMode>(searchParams?.get("edit") === "1" ? "edit" : "view");
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [revising, setRevising] = useState<DprTarget | null>(null);
  const [planningWeek, setPlanningWeek] = useState<PlanWeekRequest | null>(null);

  const mappingId = data.mappingId || mappingIdParam;
  /** The Add items page, in the scope shown (Civil from All), with the paste dialog open or not. */
  const addItemsHref = (paste: boolean) =>
    dprHref(`${DPR_SITE_PATHS.targets}/add`, mappingId, {
      ...(scope !== "All" ? { scope } : {}),
      ...(paste ? { paste: "1" } : {}),
    });

  /** Everything shown lives in the URL; the defaults (Projections list, this month, All) are left out. */
  const navigate = useCallback(
    (next: {
      view?: ViewId;
      mode?: ProjectionMode;
      scope?: DprScope | "All";
      record?: string | null;
      recordMode?: ProjectionRecordMode;
    }) => {
      const nextView = next.view ?? view;
      const nextMode = next.mode ?? (next.view && next.view !== view ? "list" : mode);
      const nextScope = next.scope ?? scope;
      const nextRecord = next.record !== undefined ? next.record : next.view && next.view !== view ? null : recordKey;
      const nextRecordMode = next.recordMode ?? (nextRecord === recordKey ? recordMode : "view");
      setView(nextView);
      setMode(nextMode);
      setScope(nextScope);
      setRecordKey(nextRecord);
      setRecordMode(nextRecordMode);
      const query: Record<string, string> = {};
      if (nextView !== "projections") query.view = nextView;
      if (nextView === "projections" && nextMode !== "list") query.mode = nextMode;
      if (nextView === "projections" && nextRecord) query.record = nextRecord;
      if (nextView === "projections" && nextRecord && nextRecordMode === "edit") query.edit = "1";
      if (nextView !== "projections" && nextScope !== "All") query.scope = nextScope;
      // Opening or leaving a record, or another view, starts at the top; a filter stays put.
      const scroll = nextView !== view || nextRecord !== recordKey || nextMode !== mode;
      router.replace(dprHref(DPR_SITE_PATHS.targets, mappingId, query), { scroll });
    },
    [view, mode, scope, recordKey, recordMode, router, mappingId],
  );

  const actuals = useMemo(() => indexDprActuals(register.entries), [register.entries]);
  const context: ProjectionsContext = useMemo(
    () => ({ data: register, actuals, today, canEdit: canPlan, canDelete: canPlan, user }),
    [register, actuals, today, canPlan, user],
  );
  const terms = projectionTerms(register);
  const records = useMemo(() => buildDprProjectionRecords(register.targets, today), [register.targets, today]);
  const openRecord = records.find((record) => record.key === recordKey) ?? null;

  const openPlanner = () => {
    navigate({ view: "projections", mode: "plan", record: null });
    setIsPickerOpen(true);
  };

  const handleSaveRecord = async (record: DprProjectionRecord, plan: DprRecordEditPlan, reason: string): Promise<boolean> => {
    if (!register.globalProjectId || !user || !canPlan) return false;
    try {
      await saveProjectionRecordEdit(context, record, plan, reason);
      toast({
        title: plan.removesAll ? "Record removed" : plan.move ? "Record moved" : "Record saved",
        description: `${record.scope} · ${formatRangeCompact(record.startDate, record.endDate)}: ${changeSummary(plan)}.`,
      });
      await register.reload();
      // Moved, the record is found under its new dates.
      navigate({
        record: plan.removesAll ? null : plan.move ? dprRecordKey({ scope: record.scope, ...plan.move }) : record.key,
        recordMode: "view",
      });
      return true;
    } catch (error) {
      console.error("Failed to save the site projection record:", error);
      toast({ title: "Save failed", description: "The record could not be saved. Nothing was changed.", variant: "destructive" });
      return false;
    }
  };

  const handleDeleteRecord = async (record: DprProjectionRecord): Promise<boolean> => {
    if (!register.globalProjectId || !user || !canPlan) return false;
    try {
      await deleteProjectionRecord(context, record);
      toast({
        title: "Record deleted",
        description: `${record.scope} · ${formatRangeCompact(record.startDate, record.endDate)} · ${countLines(terms, record.targets.length)}.`,
      });
      if (record.key === recordKey) navigate({ record: null });
      await register.reload();
      return true;
    } catch (error) {
      console.error("Failed to delete the site projection record:", error);
      toast({ title: "Delete failed", description: "The record could not be deleted.", variant: "destructive" });
      return false;
    }
  };

  if (permissions.isLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!permissions.canView) {
    return <DprAccessDenied description="You do not have permission to view site progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before opening site progress."
        href="/project-management"
      />
    );
  }

  /** Site progress plans its items (Settings › Site progress); off, only Items shows. */
  const projectionsOn = dprSiteProjectionsOn(data.settings);
  const shownView: ViewId = projectionsOn ? view : "items";
  const pill = register.isLoading
    ? { text: "Loading…", className: "bg-muted text-muted-foreground" }
    : site.items.length === 0
      ? { text: "No items yet", className: "bg-muted text-muted-foreground" }
      : {
          text: projectionsOn
            ? `${countLines(terms, site.items.length)} · ${records.length} projection record${records.length === 1 ? "" : "s"}`
            : `${countLines(terms, site.items.length)} · projections off`,
          className: "bg-indigo-100 text-indigo-800",
        };

  const listShown = shownView === "projections" && mode === "list" && !recordKey;

  return (
    <DprPageShell>
      <DprCommandHeader
        mappingId={mappingId}
        icon={TARGETS_TAB.icon}
        projectName={data.projectName}
        pill={pill}
        title={TARGETS_TAB.label}
        controls={
          projectionsOn ? (
            <DprScopePills value={view} options={VIEWS} onChange={(next) => navigate({ view: next })} labelOf={(option) => VIEW_LABELS[option]} />
          ) : undefined
        }
        badges={
          listShown ? (
            <>
              {canPlan ? (
                <Button
                  size="sm"
                  className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
                  onClick={openPlanner}
                  disabled={site.items.length === 0}
                  title={site.items.length === 0 ? "Add the site's items first (Items & sub-items)" : undefined}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Add projection
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-lg px-3 text-xs font-semibold"
                onClick={() => navigate({ mode: "look" })}
              >
                <CalendarRange className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">Look-ahead</span>
                <span className="hidden sm:inline">Six-week look-ahead</span>
              </Button>
            </>
          ) : null
        }
      />

      {register.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{register.loadError}</CardContent>
        </Card>
      ) : null}

      {shownView === "items" ? (
        <DprSiteItemsView
          register={register}
          site={site}
          scope={scope}
          onScope={(next) => navigate({ scope: next })}
          canBreakDown={permissions.canBreakDown}
          onEditItem={(itemId) => router.push(dprSiteItemEditHref(mappingId, { itemId, ...(scope !== "All" ? { scope } : {}) }))}
          onAddItems={() => router.push(addItemsHref(false))}
          onPasteItems={() => router.push(addItemsHref(true))}
          onDeleteItem={deleteItem}
          onOpenItem={(itemId) =>
            router.push(dprHref(`${DPR_SITE_PATHS.targets}/breakdown`, data.mappingId || mappingIdParam, { item: itemId }))
          }
        />
      ) : (
        <>
          {mode !== "list" ? (
            <div className="flex min-w-0 items-center gap-2">
              <Button type="button" variant="ghost" size="sm" className="-ml-2 gap-1.5 font-bold" onClick={() => navigate({ mode: "list" })}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                All projection records
              </Button>
              <span className="truncate text-sm font-extrabold text-muted-foreground">{MODE_LABELS[mode]}</span>
            </div>
          ) : null}

          {mode === "list" && recordKey ? (
            <ProjectionRecordView
              // A fresh editor each time the record or its mode changes, so Cancel drops what was typed.
              key={`${recordKey}-${recordMode}`}
              context={context}
              record={openRecord}
              isLoading={register.isLoading}
              mode={recordMode}
              onModeChange={(next) => navigate({ recordMode: next })}
              onBack={() => navigate({ record: null })}
              onSave={handleSaveRecord}
              onDelete={handleDeleteRecord}
            />
          ) : mode === "list" ? (
            <ProjectionList
              context={context}
              onOpen={(record, next) => navigate({ record: record.key, recordMode: next })}
              onPlan={openPlanner}
              onDeleteRecord={handleDeleteRecord}
            />
          ) : null}
          {/* Kept mounted while hidden, so quantities typed into the planner survive a look at the
              list or the look-ahead. */}
          <div hidden={mode !== "plan"}>
            <ProjectionPlanner context={context} pickerOpen={isPickerOpen} onPickerOpenChange={setIsPickerOpen} />
          </div>
          {mode === "look" ? (
            <ProjectionLookAhead
              context={context}
              onRevise={setRevising}
              onPlanWeek={(item: DprBoqItem, week) => setPlanningWeek({ item, week })}
            />
          ) : null}

          <ReviseProjectionDialog target={revising} context={context} onClose={() => setRevising(null)} onSaved={register.reload} />
          <PlanWeekDialog request={planningWeek} context={context} onClose={() => setPlanningWeek(null)} onSaved={register.reload} />
        </>
      )}
    </DprPageShell>
  );
}
