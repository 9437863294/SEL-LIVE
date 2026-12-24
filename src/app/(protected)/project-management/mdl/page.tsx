"use client";

/**
 * Design & Engineering: the project's Master Drawing List, one register seen in five views, and the
 * transmittals its drawings went out on.
 *
 * A BOQ item is on the register when its `MDL` field says Yes. Its drawing, or each of its
 * sub-drawings, goes to the client round by round until it is approved; the item cannot be released
 * for manufacture before that. This page reads the register, remembers what was asked of each list
 * while the views are switched, and holds the dialogs, one of each. The views are the `mdl-*` files.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarDays, FileBarChart2, FileStack, GanttChart, ListPlus, ListTodo, Send, Table2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { MdlAddItemsDialog } from "@/components/project-management/mdl-add-items-dialog";
import MdlWorkplanCalendar from "@/components/project-management/mdl-calendar";
import { setPageQuery, useDrawingRegister, useTransmittals } from "@/components/project-management/mdl-data";
import {
  MdlDrawingDetails,
  type DrawingItemRow,
  type DrawingUnitRow,
} from "@/components/project-management/mdl-drawing-details";
import { MdlDrawingDialog, type DrawingTarget } from "@/components/project-management/mdl-drawing-dialog";
import {
  MdlDrawingList,
  startList,
  type DrawingListActions,
  type ListMode,
  type ListPreset,
} from "@/components/project-management/mdl-drawing-list";
import { MdlFileDialog, type ShownFile } from "@/components/project-management/mdl-file-preview";
import MdlGanttChart from "@/components/project-management/mdl-gantt";
import type { DrawingListLayout } from "@/components/project-management/mdl-list-parts";
import MdlPendingTasks from "@/components/project-management/mdl-pending-tasks";
import MdlReports from "@/components/project-management/mdl-reports";
import {
  DrawingScreen,
  ListSkeleton,
  PlanSkeleton,
  ReportSkeleton,
} from "@/components/project-management/mdl-screen";
import { MdlTransmittalDetails } from "@/components/project-management/mdl-transmittal-details";
import { MdlTransmittalDialog, type TransmittalTarget } from "@/components/project-management/mdl-transmittal-dialog";
import { MdlTransmittalList, newTransmittalList } from "@/components/project-management/mdl-transmittal-list";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { emptySubDrawing, MDL_DRAWING_STAGES, MDL_PERMISSION_RESOURCE } from "@/lib/mdl";
import { localToday } from "@/lib/mdl-drawing-items";
import { DOCUMENT_PERMISSION_RESOURCE } from "@/lib/project-management-documents";
import { saveFailure } from "@/lib/project-management-mdl-files";
import { buildRegister, mayEditUnit, ordersByItem, pendingItems, unitLabel } from "@/lib/project-management-mdl-register";
import {
  isOnRegister,
  removeSubDrawing,
  setItemsOnRegister,
  type DrawingProject,
} from "@/lib/project-management-mdl-service";

const VIEWS = [
  { value: "reports", label: "Reports", icon: FileBarChart2 },
  { value: "pending", label: "Pending Tasks", shortLabel: "Pending", icon: ListTodo },
  { value: "register", label: "Register", icon: Table2 },
  { value: "transmittals", label: "Transmittals", shortLabel: "Sent", icon: Send },
  { value: "calendar", label: "Workplan Calendar", shortLabel: "Calendar", icon: CalendarDays },
  { value: "gantt", label: "Gantt Chart", shortLabel: "Gantt", icon: GanttChart },
] as const;
type View = (typeof VIEWS)[number];

const LOADING = "Loading the drawing register…";

function ViewSkeleton({ view }: { view: View }) {
  if (view.value === "reports") return <ReportSkeleton label={LOADING} />;
  if (view.value === "calendar" || view.value === "gantt") return <PlanSkeleton label={LOADING} />;
  return <ListSkeleton label={LOADING} />;
}

/** A BOQ description can run to a paragraph; a question about it needs only enough to know it by. */
const short = (text: string) => (text.length > 90 ? `${text.slice(0, 88).trimEnd()}…` : text);

/** The whole page opens on its first view, so that one is left out of the address. */
const openView = (value: string, more: Record<string, string | null> = {}) => {
  setPageQuery({ view: value === VIEWS[0].value ? null : value, stage: null, transmittal: null, ...more });
  window.scrollTo({ top: 0 });
};

export default function MdlPage() {
  const searchParams = useSearchParams();
  const { can, isLoading } = useAuthorization();
  const mappingId = searchParams?.get("project") ?? "";
  const view = VIEWS.find(({ value }) => value === searchParams?.get("view")) ?? VIEWS[0];
  const layout: DrawingListLayout = searchParams?.get("list") === "drawings" ? "drawings" : "orders";
  /** The Drawing page leads here with the drawings at one stage. */
  const stage = MDL_DRAWING_STAGES.find((name) => name === searchParams?.get("stage")) ?? "";
  /** The transmittal whose record is open. A drawing's record leads here with one. */
  const transmittalId = view.value === "transmittals" ? (searchParams?.get("transmittal") ?? "") : "";
  const canView = can("View", MDL_PERMISSION_RESOURCE);

  if (mappingId && canView && !isLoading) {
    // Another project is another register: its lists and its dialogs start afresh.
    return (
      <Register
        key={mappingId}
        mappingId={mappingId}
        view={view}
        layout={layout}
        stage={stage}
        transmittalId={transmittalId}
      />
    );
  }
  return (
    <DrawingScreen screen="mdl" mappingId={mappingId} title="Master Drawing List" icon={FileStack}>
      {isLoading ? (
        <ViewSkeleton view={view} />
      ) : canView ? (
        <PmSelectProject what="see its drawing register" />
      ) : (
        <PmAccessDenied what="view the drawing register" />
      )}
    </DrawingScreen>
  );
}

function Register({
  mappingId,
  view,
  layout,
  stage,
  transmittalId,
}: {
  mappingId: string;
  view: View;
  layout: DrawingListLayout;
  /** What the register's list opens on; "" for all of it. */
  stage: string;
  /** The transmittal whose record is open; "" for none. */
  transmittalId: string;
}) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const canEdit = can("Edit", MDL_PERMISSION_RESOURCE);
  const today = localToday();
  const { data, error, isFetching, reload, putDrawings, putOnRegister } = useDrawingRegister(mappingId, true);

  const [lists, setLists] = useState(() => ({
    register: startList("register", { filters: { stage } }),
    pending: startList("pending"),
  }));
  const [editing, setEditing] = useState<DrawingTarget | null>(null);
  /** The drawing whose details are open, by id: what is shown follows every save. */
  const [detailsOf, setDetailsOf] = useState<string | null>(null);
  const [file, setFile] = useState<ShownFile | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  /** Kept while the question closes, so its words do not vanish first. */
  const [removal, setRemoval] = useState<{ entry: DrawingItemRow; unit: DrawingUnitRow } | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const [sentList, setSentList] = useState(newTransmittalList);
  const [sending, setSending] = useState<TransmittalTarget | null>(null);
  // Read for their own view, and for the form, which offers the names written to before.
  const sent = useTransmittals(data?.project.globalProjectId ?? "", view.value === "transmittals" || sending !== null);
  const openTransmittal = sent.data?.find(({ id }) => id === transmittalId) ?? null;

  const register = useMemo(() => {
    if (!data) return null;
    const items: DrawingItemRow[] = buildRegister(
      data.boqItems.filter(isOnRegister).map((item) => ({ item, drawing: data.drawings[item.id] })),
      ordersByItem(data.purchaseOrders),
      today,
    );
    return {
      items,
      drawings: new Map(items.flatMap((entry) => [entry.own, ...entry.subs].map((unit) => [unit.id, { entry, unit }] as const))),
      pending: pendingItems(items).length,
      notOnIt: data.boqItems.filter((item) => !isOnRegister(item)),
      vendorNames: [...new Set(items.flatMap(({ own }) => own.vendorNames))].sort((a, b) => a.localeCompare(b)),
    };
  }, [data, today]);

  /* ── opening things ── */

  /** The editor can be minimised while somebody looks something up, and holds what they typed. */
  const isEditorFree = () => {
    if (!editing) return true;
    toast({
      title: "One drawing is still open",
      description: "Save or close it first. If you minimised it, it is at the bottom of the screen.",
    });
    return false;
  };
  const edit = (target: DrawingTarget) => {
    if (!isEditorFree()) return;
    setDetailsOf(null);
    setEditing(target);
  };
  const editUnit = (unit: DrawingUnitRow) => edit({ row: unit.row, sub: unit.sub, isNew: false });
  const askRemoval = (entry: DrawingItemRow, unit: DrawingUnitRow) => {
    if (!isEditorFree()) return;
    setRemoval({ entry, unit });
    setIsRemoving(true);
  };
  /** The transmittal's form can be minimised too, and holds what they typed. */
  const send = (target: TransmittalTarget) => {
    if (sending) {
      toast({
        title: "One transmittal is still open",
        description: "Save or close it first. If you minimised it, it is at the bottom of the screen.",
      });
      return;
    }
    setPageQuery({ transmittal: null });
    setSending(target);
  };
  const startTransmittal = () => send({ stored: null, drawingIds: [] });
  const actions: DrawingListActions = {
    openDetails: (unit) => setDetailsOf(unit.id),
    openFile: setFile,
    edit: editUnit,
    addSub: (entry) => edit({ row: entry.row, sub: emptySubDrawing(crypto.randomUUID()), isNew: true }),
    removeSub: (unit) => {
      const entry = register?.drawings.get(unit.id)?.entry;
      if (entry) askRemoval(entry, unit);
    },
    takeOff: (entry) => askRemoval(entry, entry.own),
    send: (units) => send({ stored: null, drawingIds: units.map(({ id }) => id) }),
  };
  /** From a bar or a day of the plan: the editor for whoever may change the drawing, else its details. */
  const openPlanned = (unitId: string) => {
    const unit = register?.drawings.get(unitId)?.unit;
    if (!unit) return;
    if (mayEditUnit(unit, user?.id, canEdit)) editUnit(unit);
    else setDetailsOf(unitId);
  };

  const showInRegister = (preset: ListPreset) => {
    setLists((current) => ({ ...current, register: startList("register", preset) }));
    openView("register", { list: "drawings" });
  };
  const showPending = () => {
    setLists((current) => ({ ...current, pending: startList("pending") }));
    openView("pending", { list: "drawings" });
  };

  /* ── removing ── */

  const remove = async () => {
    if (!removal || !data) return;
    const { entry, unit } = removal;
    const { project } = data;
    const label = unitLabel(unit);
    try {
      if (unit.sub) putDrawings([await removeSubDrawing(project.globalProjectId, entry.id, unit.sub.id)]);
      else putOnRegister(await setItemsOnRegister(project.globalProjectId, [entry.id], false), false);
    } catch (reason) {
      console.error("Failed to remove from the drawing register:", reason);
      toast({
        variant: "destructive",
        title: unit.sub ? "The sub-drawing was not removed" : "The item was not taken off the register",
        description: saveFailure(reason, "Check the internet, then try again."),
      });
      throw reason;
    }
    setDetailsOf(null);
    void log(
      unit.sub ? "Remove Drawing" : "Take BOQ Item Off Drawing Register",
      {
        project: project.projectName,
        item: entry.item,
        ...(unit.sub ? { drawing: label } : { changes: { "On the drawing register": { from: "Yes", to: "No" } } }),
      },
      {
        recordId: unit.id,
        recordRef: unit.drawingNo || unit.docNo || label,
        projectId: project.id,
        actionType: unit.sub ? "DELETE" : "UPDATE",
      },
    );
    toast({ title: unit.sub ? "Sub-drawing removed" : "Item taken off the register", description: short(label) });
  };
  const removalText = () => {
    if (!removal) return "";
    const { entry, unit } = removal;
    if (unit.sub) {
      return `“${short(unitLabel(unit))}” of ${short(entry.item || "this item")} goes, with its revision history. Its files stay in storage, but nothing will lead to them any more. This cannot be undone.`;
    }
    const subs = entry.subs.length;
    const kept = entry.row.drawing
      ? ` Its drawing record${subs ? ` and ${subs} sub-drawing${subs === 1 ? "" : "s"} are` : " is"} kept: add the item again and everything is back.`
      : "";
    return `“${short(entry.item || "This item")}” will not be tracked here any more, and will no longer need an approved drawing before Manufacturing Clearance.${kept}`;
  };

  /* ── the page ── */

  const boqLink = can("View", "Project Management.BOQ") ? (
    <Button variant="outline" asChild>
      <Link href={`/project-management/boq/costing?project=${encodeURIComponent(mappingId)}`}>Open the BOQ</Link>
    </Button>
  ) : null;

  /** They load by themselves, so the register is there even when these cannot be read. */
  const transmittals = (project: DrawingProject) => {
    const failure = sent.error ? (
      <PmLoadError
        message={`The transmittals could not be loaded. ${sent.error}`}
        onRetry={sent.reload}
        retrying={sent.isFetching}
      />
    ) : null;
    if (!sent.data) return failure ?? <ListSkeleton label="Loading the transmittals…" />;
    return (
      <>
        {failure}
        {transmittalId && !openTransmittal && !sent.isFetching ? (
          <p
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
          >
            The transmittal this link leads to is not on record for this project.
          </p>
        ) : null}
        {sent.data.length ? (
          <MdlTransmittalList
            transmittals={sent.data}
            state={sentList}
            onStateChange={setSentList}
            project={project}
            today={today}
            onOpen={({ id }) => setPageQuery({ transmittal: id })}
          />
        ) : (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <PmEmptyState
              icon={Send}
              title="No transmittals yet"
              description={
                canEdit
                  ? "Record which drawings went to the client, a vendor or anybody else, at which revision, and who confirmed them."
                  : "The drawings that went to the client, a vendor or anybody else are listed here once somebody with the right MDL › Edit has recorded it."
              }
              action={
                canEdit ? (
                  <Button onClick={startTransmittal}>
                    <Send className="mr-2 h-4 w-4" aria-hidden="true" /> New transmittal
                  </Button>
                ) : undefined
              }
            />
          </section>
        )}
      </>
    );
  };

  const body = () => {
    if (!data || !register) return error ? null : <ViewSkeleton view={view} />;
    if (view.value === "transmittals") return transmittals(data.project);
    const { items } = register;
    if (!items.length) {
      const hasBoq = data.boqItems.length > 0;
      return (
        <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={FileStack}
            title={hasBoq ? "No drawings on the register yet" : "This project has no BOQ yet"}
            description={
              !hasBoq
                ? "The register is made from the BOQ items that need a drawing. Enter or import the BOQ first."
                : canEdit
                  ? "Add the BOQ items that need a drawing approved by the client. Their drawings are then tracked here."
                  : "The BOQ items that need a drawing approved by the client are listed here once they have been added."
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {hasBoq && canEdit ? (
                  <Button onClick={() => setIsAdding(true)}>
                    <ListPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Add BOQ items
                  </Button>
                ) : null}
                {boqLink}
              </div>
            }
          />
        </section>
      );
    }
    const list = (mode: ListMode) => ({
      state: lists[mode],
      onStateChange: (state: (typeof lists)[ListMode]) => {
        setLists((current) => ({ ...current, [mode]: state }));
        // The address said what to open on. What is asked for from here on is not in it.
        if (stage) setPageQuery({ stage: null });
      },
      layout,
      onLayoutChange: (next: DrawingListLayout) => setPageQuery({ list: next === "orders" ? null : next }),
      items,
      purchaseOrders: data.purchaseOrders,
      project: data.project,
      today,
      userId: user?.id,
      canEdit,
      actions,
      onChanged: putDrawings,
    });
    switch (view.value) {
      case "reports":
        return <MdlReports items={items} today={today} project={data.project} onShow={showInRegister} onShowPending={showPending} />;
      case "pending":
        return <MdlPendingTasks {...list("pending")} />;
      case "register":
        return <MdlDrawingList mode="register" {...list("register")} />;
      case "calendar":
        return <MdlWorkplanCalendar items={items} onSelect={openPlanned} />;
      case "gantt":
        return (
          <MdlGanttChart
            items={items}
            onSelect={openPlanned}
            emptyAction={
              <Button variant="outline" onClick={() => openView("register")}>
                Open the register
              </Button>
            }
          />
        );
    }
  };

  const shown = detailsOf ? register?.drawings.get(detailsOf) : undefined;
  const headerAction = () => {
    if (!canEdit) return undefined;
    return view.value === "transmittals" ? (
      <Button size="sm" disabled={!register} onClick={startTransmittal}>
        <Send className="mr-2 h-4 w-4" aria-hidden="true" /> New transmittal
      </Button>
    ) : (
      <Button size="sm" disabled={!data?.boqItems.length} onClick={() => setIsAdding(true)}>
        <ListPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Add BOQ items
      </Button>
    );
  };

  return (
    <DrawingScreen
      screen="mdl"
      mappingId={mappingId}
      title={view.label}
      icon={view.icon}
      views={VIEWS.map((entry) => (entry.value === "pending" ? { ...entry, count: register?.pending } : entry))}
      activeView={view.value}
      onView={openView}
      actions={headerAction()}
    >
      {error ? (
        <PmLoadError message={`The drawing register could not be loaded. ${error}`} onRetry={reload} retrying={isFetching} />
      ) : null}
      {body()}

      {data && register ? (
        <>
          <MdlDrawingDetails
            entry={shown?.entry ?? null}
            unit={shown?.unit ?? null}
            today={today}
            mappingId={mappingId}
            projectId={data.project.globalProjectId}
            mayEdit={shown ? mayEditUnit(shown.unit, user?.id, canEdit) : false}
            onOpenUnit={(unit) => setDetailsOf(unit.id)}
            onOpenFile={setFile}
            onEdit={editUnit}
            onClose={() => setDetailsOf(null)}
          />
          <MdlDrawingDialog
            target={editing}
            project={data.project}
            hasPurchaseOrder={editing ? Boolean(register.drawings.get(editing.row.item.id)?.entry.poNumbers.length) : false}
            mayEditRegister={canEdit}
            today={today}
            onOpenFile={setFile}
            onSaved={(drawing) => {
              putDrawings([drawing]);
              setEditing(null);
            }}
            onClose={() => setEditing(null)}
          />
          <MdlTransmittalDetails
            transmittal={openTransmittal}
            project={data.project}
            today={today}
            mayEdit={canEdit}
            onOpenFile={setFile}
            onEdit={(transmittal) => send({ stored: transmittal, drawingIds: [] })}
            onChanged={sent.putTransmittal}
            onStale={sent.reload}
            onClose={() => setPageQuery({ transmittal: null })}
          />
          <MdlTransmittalDialog
            target={sending}
            project={data.project}
            items={register.items}
            earlier={sent.data ?? []}
            vendorNames={register.vendorNames}
            mayPickDocuments={can("View", DOCUMENT_PERMISSION_RESOURCE)}
            today={today}
            onSaved={(transmittal) => {
              sent.putTransmittal(transmittal);
              setSending(null);
              // Its record is where the cover sheet is.
              openView("transmittals", { transmittal: transmittal.id });
            }}
            onMoved={putDrawings}
            onStale={sent.reload}
            onClose={() => setSending(null)}
          />
          <MdlFileDialog file={file} onClose={() => setFile(null)} />
          <MdlAddItemsDialog
            open={isAdding}
            project={data.project}
            items={register.notOnIt}
            onAdded={(ids) => putOnRegister(ids, true)}
            onClose={() => setIsAdding(false)}
          />
        </>
      ) : null}
      <ConfirmDialog
        open={isRemoving}
        onOpenChange={setIsRemoving}
        title={removal?.unit.sub ? "Remove this sub-drawing?" : "Take this item off the register?"}
        description={removalText()}
        confirmLabel={removal?.unit.sub ? "Remove" : "Take off the register"}
        destructive
        onConfirm={remove}
      />
    </DrawingScreen>
  );
}
