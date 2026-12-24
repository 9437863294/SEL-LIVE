"use client";

/**
 * Supply: the drawings the vendors owe. Placing a purchase order for a BOQ item makes its vendor owe
 * each sub-drawing planned for it on the Master Drawing List. The vendor's copy is recorded here,
 * then reviewed and submitted to the client over there. A drawing comes back to be collected again
 * only when somebody asks for a fresh copy of it on the register.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileClock,
  FolderOpen,
  Inbox,
  PenTool,
  Table2,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { MdlCollectDialog, type CollectTarget } from "@/components/project-management/mdl-collect-dialog";
import { MdlCollectionList, type CollectionActions } from "@/components/project-management/mdl-collection-list";
import { setPageQuery, useDrawingRegister } from "@/components/project-management/mdl-data";
import { MdlDrawingDetails, type DrawingItemRow } from "@/components/project-management/mdl-drawing-details";
import { MdlFileDialog, type ShownFile } from "@/components/project-management/mdl-file-preview";
import { newListState, plural, type DrawingListLayout } from "@/components/project-management/mdl-list-parts";
import { DrawingScreen, DRAWING_PERMISSION_RESOURCE, ListSkeleton } from "@/components/project-management/mdl-screen";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { MDL_PERMISSION_RESOURCE } from "@/lib/mdl";
import { localToday } from "@/lib/mdl-drawing-items";
import { DOCUMENT_PERMISSION_RESOURCE } from "@/lib/project-management-documents";
import { buildRegister, collectionStep, ordersByItem, vendorDrawings } from "@/lib/project-management-mdl-register";
import { isOnRegister } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

const VIEWS = [
  { value: "pending", label: "To Collect", icon: Truck },
  { value: "collected", label: "Collected", icon: CheckCircle2 },
  { value: "register", label: "All Drawings", shortLabel: "All", icon: Table2 },
] as const;
type View = (typeof VIEWS)[number];

const LOADING = "Loading the vendors’ drawings…";

export default function DrawingPage() {
  const searchParams = useSearchParams();
  const { can, isLoading } = useAuthorization();
  const mappingId = searchParams?.get("project") ?? "";
  const view = VIEWS.find(({ value }) => value === searchParams?.get("view")) ?? VIEWS[0];
  const layout: DrawingListLayout = searchParams?.get("list") === "drawings" ? "drawings" : "orders";
  const canView = can("View", DRAWING_PERMISSION_RESOURCE);

  if (mappingId && canView && !isLoading) {
    // Another project has other vendors: its list and its dialogs start afresh.
    return <Collection key={mappingId} mappingId={mappingId} view={view} layout={layout} />;
  }
  return (
    <DrawingScreen screen="drawing" mappingId={mappingId} title="Drawing" icon={PenTool}>
      {isLoading ? (
        <ListSkeleton label={LOADING} />
      ) : canView ? (
        <PmSelectProject what="see the drawings its vendors owe" />
      ) : (
        <PmAccessDenied what="view the vendors’ drawings" />
      )}
    </DrawingScreen>
  );
}

/** Something about the drawings that has to be done on another page. */
function Notice({ icon: Icon, tone, action, children }: { icon: LucideIcon; tone: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-sm", tone)}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-[14rem]">{children}</div>
      {action}
    </div>
  );
}

/** The names behind a count, as many as can be read at a glance. */
function ItemNames({ items }: { items: DrawingItemRow[] }) {
  const listed = items.slice(0, 12);
  return (
    <div className="max-h-64 space-y-1 overflow-y-auto">
      {listed.map((entry) => (
        <p key={entry.id} className="line-clamp-2 [overflow-wrap:anywhere]">
          {[entry.slNo, entry.item || "Untitled item"].filter(Boolean).join(". ")}
        </p>
      ))}
      {items.length > listed.length ? <p>and {plural(items.length - listed.length, "more item")}.</p> : null}
    </div>
  );
}

function Collection({ mappingId, view, layout }: { mappingId: string; view: View; layout: DrawingListLayout }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const canCollect = can("Collect", DRAWING_PERMISSION_RESOURCE);
  const today = localToday();
  const { data, error, isFetching, reload, putDrawings } = useDrawingRegister(mappingId, true);

  const [list, setList] = useState(() => newListState());
  const [collecting, setCollecting] = useState<CollectTarget | null>(null);
  /** The drawing whose details are open, by id: what is shown follows every save. */
  const [detailsOf, setDetailsOf] = useState<string | null>(null);
  const [file, setFile] = useState<ShownFile | null>(null);

  const register = useMemo(() => {
    if (!data) return null;
    const items: DrawingItemRow[] = buildRegister(
      data.boqItems.filter(isOnRegister).map((item) => ({ item, drawing: data.drawings[item.id] })),
      ordersByItem(data.purchaseOrders),
      today,
    );
    const { all, toCollect, collected, toSubmit, unplanned } = vendorDrawings(items);
    return {
      items,
      entries: new Map(items.map((entry) => [entry.id, entry])),
      units: { pending: toCollect, collected, register: all },
      toSubmit,
      unplanned,
    };
  }, [data, today]);

  const openView = (value: string) => {
    setPageQuery({ view: value === VIEWS[0].value ? null : value });
    setList((current) => {
      const { stage, status, copy, court } = current.filters;
      return {
        ...current,
        // What was searched for stays, with the vendor, the order and the person. These mean something
        // else in the next view, and so does the order of the rows.
        filters: stage || status || copy || court ? { ...current.filters, stage: "", status: "", copy: "", court: null } : current.filters,
        sort: newListState().sort,
        page: 1,
      };
    });
    window.scrollTo({ top: 0 });
  };

  const actions: CollectionActions = {
    openDetails: (unit) => setDetailsOf(unit.id),
    openFile: setFile,
    collect: (unit) => {
      // The form can be minimised while somebody looks something up, and holds what they entered.
      if (collecting) {
        toast({
          title: "One drawing is still open",
          description: "Save or close it first. If you minimised it, it is at the bottom of the screen.",
        });
        return;
      }
      const step = collectionStep(unit);
      if (step && unit.sub) setCollecting({ unit, sub: unit.sub, step });
    },
  };

  /* ── the page ── */

  const project = encodeURIComponent(mappingId);
  const registerLink = (label: string, more = "") =>
    can("View", MDL_PERMISSION_RESOURCE) ? (
      <Button size="sm" variant="outline" className="bg-card" asChild>
        <Link href={`/project-management/mdl?project=${project}&view=register${more}`}>{label}</Link>
      </Button>
    ) : null;

  const empty = (all: number, unplanned: number) => {
    if (view.value === "collected" && all) {
      return (
        <PmEmptyState
          icon={Inbox}
          title="No drawing has been collected yet"
          description="When a vendor hands a drawing over, record it under To Collect. It is then listed here."
          action={
            <Button variant="outline" onClick={() => openView("pending")}>
              Open To Collect
            </Button>
          }
        />
      );
    }
    if (all) {
      return (
        <PmEmptyState
          icon={ClipboardCheck}
          title="Every drawing on order has been collected"
          description="More are listed here when a purchase order is placed, or when a fresh copy is asked for."
        />
      );
    }
    return (
      <PmEmptyState
        icon={ClipboardCheck}
        title="Nothing to collect yet"
        description={
          unplanned
            ? "Items are on order, but nobody has planned their drawings on the Master Drawing List yet."
            : "Drawings are listed here once a purchase order is placed for an item that has sub-drawings on the Master Drawing List."
        }
        action={registerLink("Open the register")}
      />
    );
  };

  const body = () => {
    if (!data || !register) return error ? null : <ListSkeleton label={LOADING} />;
    const { items, units, toSubmit, unplanned } = register;
    const shown = units[view.value];
    return (
      <>
        {unplanned.length ? (
          <Notice
            icon={AlertTriangle}
            tone="border-amber-200 bg-amber-50 text-amber-900"
            action={registerLink("Plan the drawings")}
          >
            <b>{plural(unplanned.length, "item")}</b> on order {unplanned.length === 1 ? "has" : "have"} no drawings planned
            yet, so nothing can be collected for {unplanned.length === 1 ? "it" : "them"}.{" "}
            <InfoTip label="Which items" className="align-text-bottom">
              <ItemNames items={unplanned} />
            </InfoTip>
          </Notice>
        ) : null}
        {toSubmit.length ? (
          <Notice
            icon={FileClock}
            tone="border-violet-200 bg-violet-50 text-violet-900"
            action={registerLink("Review them", `&list=drawings&stage=${encodeURIComponent("Ready for Review")}`)}
          >
            <b>{plural(toSubmit.length, "collected drawing")}</b> {toSubmit.length === 1 ? "is" : "are"} waiting to be reviewed
            and submitted to the client.
          </Notice>
        ) : null}
        {shown.length ? (
          <MdlCollectionList
            // Another view has other columns: its table starts from the left again.
            key={view.value}
            view={view.value}
            state={list}
            onStateChange={setList}
            layout={layout}
            onLayoutChange={(next) => setPageQuery({ list: next === "orders" ? null : next })}
            units={shown}
            all={units.register}
            items={items}
            purchaseOrders={data.purchaseOrders}
            project={data.project}
            today={today}
            userId={user?.id}
            canCollect={canCollect}
            actions={actions}
          />
        ) : (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            {empty(units.register.length, unplanned.length)}
          </section>
        )}
      </>
    );
  };

  const open = detailsOf ? register?.units.register.find((unit) => unit.id === detailsOf) : undefined;

  return (
    <DrawingScreen
      screen="drawing"
      mappingId={mappingId}
      title={view.label}
      icon={view.icon}
      views={VIEWS.map((entry) => ({ ...entry, count: register?.units[entry.value].length }))}
      activeView={view.value}
      onView={openView}
      actions={
        can("View", DOCUMENT_PERMISSION_RESOURCE) ? (
          <Button size="sm" variant="outline" asChild>
            <Link href={`/project-management/documents?project=${project}&category=Drawing`}>
              <FolderOpen className="mr-2 h-4 w-4" aria-hidden="true" /> Document library
            </Link>
          </Button>
        ) : undefined
      }
    >
      {error ? (
        <PmLoadError message={`The vendors’ drawings could not be loaded. ${error}`} onRetry={reload} retrying={isFetching} />
      ) : null}
      {body()}

      <MdlDrawingDetails
        entry={open ? (register?.entries.get(open.row.item.id) ?? null) : null}
        unit={open ?? null}
        today={today}
        mappingId={mappingId}
        projectId={data?.project.globalProjectId ?? ""}
        mayEdit={false}
        onOpenUnit={(unit) => setDetailsOf(unit.id)}
        onOpenFile={setFile}
        onClose={() => setDetailsOf(null)}
      />
      {data ? (
        <MdlCollectDialog
          target={collecting}
          project={data.project}
          today={today}
          onOpenFile={setFile}
          onSaved={(drawing) => {
            putDrawings([drawing]);
            setCollecting(null);
          }}
          onClose={() => setCollecting(null)}
        />
      ) : null}
      <MdlFileDialog file={file} onClose={() => setFile(null)} />
    </DrawingScreen>
  );
}
