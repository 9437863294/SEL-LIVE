"use client";

/**
 * Site progress › Daily entry — laid out as Record progress (the user, 2026-11-26: "keep log page like
 * this" for this page).
 *
 * The page lands on **Site entries**: every day the site entered, newest first, with the BOQ items
 * on it (`SiteEntryRecordList`, `site-entry-records.tsx`). A day opens to show its work, manpower,
 * plant and diary (`SiteEntryRecordView`); Edit opens a draft in the daily entry form
 * (`DprSiteEntryView`, `site-entry-view.tsx`), and someone with the Reopen action reopens a
 * submitted day. **Enter site progress** opens the form for a new day, with a way back to the list.
 * Everything is recorded against the site's own items and projections (`useDprSiteRegister`). A link that names a
 * scope or a date (another screen's) opens that day's form straight away, as does `view=entry`.
 *
 * The view, the form's scope and date, and the open day (`entry`) live in the URL, so a refresh or a
 * shared link lands in the same place. This page resolves the project and the Site Progress
 * permissions — its own, so a site employee needs no DPR rights — and does the writes
 * (`useDprSiteActions`).
 */

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SCOPES, parseIsoDate, type DprScope } from "@/lib/project-management-dpr";
import { dprSiteEntryId, type DprSiteEntry } from "@/lib/project-management-dpr-site";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import {
  useDprSiteActions,
  type DprSiteEntrySaveRequest,
} from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, DPR_SITE_STATUS_TEXT, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteEntryView } from "@/components/project-management/dpr/site-entry-view";
import { SiteEntryRecordList, SiteEntryRecordView } from "@/components/project-management/dpr/site-entry-records";
import {
  DPR_TABS,
  DprAccessDenied,
  DprLoadingState,
  DprPageShell,
  DprProjectNotFound,
  dprHref,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { DprCommandHeader } from "@/components/project-management/dpr/sheet-parts";
import { Card, CardContent } from "@/components/ui/card";

type ViewId = "records" | "entry";

const SITE_ENTRY_TAB = DPR_TABS.find((tab) => tab.key === "siteEntry")!;

export default function SiteDailyEntryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const perms = useDprSitePermissions();

  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, perms.canView);
  const site = useDprSiteData(data.globalProjectId, perms.canView);
  // The site's own items and projections, shaped as the register every DPR screen reads.
  const register = useDprSiteRegister(data, site);
  const { saveEntry, deleteEntry, reopenEntry } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    access: {
      canRecord: perms.canRecord,
      canBreakDown: perms.canBreakDown,
      canReopen: perms.canReopen,
    },
  });
  const { mappingId } = data;

  // Fixed for the life of the screen, so the day, the list and the recent-days strip agree across midnight.
  const [today] = useState(todayIso);
  const [scope, setScope] = useState<DprScope>(() => {
    const fromUrl = searchParams?.get("scope");
    return DPR_SCOPES.includes(fromUrl as DprScope) ? (fromUrl as DprScope) : "Civil";
  });
  const [date, setDate] = useState(() => {
    const fromUrl = searchParams?.get("date") ?? "";
    return parseIsoDate(fromUrl) ? fromUrl : todayIso();
  });
  // Site entries is the landing view; a link naming a scope or a day opens that day's form.
  const [view, setView] = useState<ViewId>(() => {
    if (searchParams?.get("entry")) return "records";
    const wantsForm = searchParams?.get("view") === "entry" || searchParams?.get("scope") || searchParams?.get("date");
    return wantsForm ? "entry" : "records";
  });
  /** The open day (a site entry's id). */
  const [recordId, setRecordId] = useState<string | null>(searchParams?.get("entry") || null);
  /** The day whose record the form was opened from: Back and a save return to it. */
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);

  const openRecord = useMemo(
    () => (recordId ? (site.entries.find((entry) => entry.id === recordId) ?? null) : null),
    [site.entries, recordId],
  );

  /** The list, or one day of it, kept in the URL. */
  const showRecord = useCallback(
    (id: string | null) => {
      setView("records");
      setRecordId(id);
      setOpenedFrom(null);
      router.replace(dprHref(DPR_SITE_PATHS.entry, mappingId, id ? { entry: id } : {}), { scroll: true });
    },
    [router, mappingId],
  );

  /** The daily form for a scope and day; `from` is the record it was opened from, if any. */
  const openForm = (next: { scope: DprScope; date: string }, from: string | null) => {
    setScope(next.scope);
    setDate(next.date);
    setView("entry");
    setRecordId(null);
    setOpenedFrom(from);
    router.replace(dprHref(DPR_SITE_PATHS.entry, mappingId, { scope: next.scope, date: next.date }), { scroll: true });
  };

  /** The form's scope and day live in the URL too. A half-typed date stays out of it. */
  const changeSheet = (next: { scope?: DprScope; date?: string }) => {
    const nextScope = next.scope ?? scope;
    const nextDate = next.date !== undefined ? next.date : date;
    if (next.scope) setScope(next.scope);
    if (next.date !== undefined) setDate(next.date);
    // Picking another day or scope leaves the record the form was opened from.
    setOpenedFrom(null);
    if (mappingId && parseIsoDate(nextDate)) {
      router.replace(dprHref(DPR_SITE_PATHS.entry, mappingId, { scope: nextScope, date: nextDate }), { scroll: false });
    }
  };

  const handleSave = async (request: DprSiteEntrySaveRequest): Promise<boolean> => {
    const saved = await saveEntry(request);
    // Edited from a day's record: back to the record, showing what was saved.
    if (saved && openedFrom) showRecord(request.existing?.id ?? dprSiteEntryId(request.scope, request.date));
    return saved;
  };

  const handleDelete = async (entry: DprSiteEntry): Promise<boolean> => {
    const deleted = await deleteEntry(entry);
    if (deleted && entry.id === recordId) showRecord(null);
    return deleted;
  };

  if (perms.isLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!perms.canView) {
    return <DprAccessDenied description="You do not have permission to view site progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before entering site progress."
        href="/project-management"
      />
    );
  }

  if (view === "records") {
    return (
      <DprPageShell>
        {/* The list draws its own compact header (scope pills, Enter site progress); a day open
            has this one over its own way back. */}
        {recordId ? (
          <DprCommandHeader
            mappingId={mappingId}
            icon={SITE_ENTRY_TAB.icon}
            projectName={data.projectName}
            pill={
              openRecord
                ? { text: `${openRecord.scope} · ${DPR_SITE_STATUS_TEXT[openRecord.status]}`, className: "bg-sky-100 text-sky-800" }
                : null
            }
            title={SITE_ENTRY_TAB.label}
          />
        ) : null}
        {register.loadError || data.loadError ? (
          <Card className="border-destructive/40">
            <CardContent className="p-4 text-sm text-destructive">{register.loadError || data.loadError}</CardContent>
          </Card>
        ) : null}
        {recordId ? (
          <SiteEntryRecordView
            key={recordId}
            data={register}
            site={site}
            entry={openRecord}
            access={{ canRecord: perms.canRecord, canReopen: perms.canReopen }}
            onBack={() => showRecord(null)}
            onEdit={(entry) => openForm({ scope: entry.scope, date: entry.date }, entry.id)}
            onDelete={handleDelete}
            onReopen={reopenEntry}
            today={today}
          />
        ) : (
          <SiteEntryRecordList
            data={register}
            site={site}
            mappingId={mappingId}
            access={{ canRecord: perms.canRecord, canReopen: perms.canReopen }}
            onOpen={(entry) => showRecord(entry.id)}
            onEdit={(entry) => openForm({ scope: entry.scope, date: entry.date }, entry.id)}
            onDelete={handleDelete}
            onEnterDay={() => openForm({ scope, date: today }, null)}
            today={today}
          />
        )}
      </DprPageShell>
    );
  }

  return (
    <DprSiteEntryView
      data={register}
      site={site}
      mappingId={mappingId}
      scope={scope}
      date={date}
      onSheetChange={changeSheet}
      canRecord={perms.canRecord}
      canReopen={perms.canReopen}
      canBreakDown={perms.canBreakDown}
      onSave={handleSave}
      onDiscard={handleDelete}
      onReopen={reopenEntry}
      onBack={() => showRecord(openedFrom)}
      backLabel={openedFrom ? "Back to the entry" : "All site entries"}
      today={today}
    />
  );
}
