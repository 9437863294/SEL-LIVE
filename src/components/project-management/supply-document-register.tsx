"use client";

/**
 * The register of one supply stage's documents — MDCC, Dispatch Instructions, GRN, and MVAC's inside
 * its own module: finding a document, reading its lines, recording its outcome, printing it.
 *
 * Quantities are added up by unit, never across units, and cover every document the filters leave —
 * all pages of them, and the Excel file the same.
 */

import { useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  History,
  Hourglass,
  Layers,
  MessageSquareWarning,
  PackageCheck,
  Paperclip,
  PencilLine,
  Plus,
  Printer,
  Scale,
  Trash2,
  Undo2,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  canEditSupplyDraft,
  isDecidedSupplyItem,
  supplyStage,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import {
  NO_REGISTER_FILTERS,
  SUPPLY_REGISTER_SORTS,
  SUPPLY_REGISTER_VIEWS,
  addUnitTotals,
  buildSupplyRegister,
  filterSupplyRegister,
  isAwaitingDecision,
  matchesSupplyView,
  openDispatches,
  parseSupplyView,
  queryWithFilters,
  sortSupplyRegister,
  supplyDaysWaiting,
  supplyRegisterAsked,
  supplyRegisterOptions,
  supplyRegisterQuery,
  supplyRegisterSheets,
  supplyTotalText,
  type SupplyRegisterRecord,
  type SupplyRegisterSort,
  type SupplyRegisterView,
  type SupplyTotalField,
} from "@/lib/project-management-supply-register";
import { deleteSupplyDraft } from "@/lib/project-management-supply-service";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import {
  ActivityDialog,
  ExpandButton,
  RowMenu,
  type RowMenuAction,
} from "@/components/mc/register-parts";
import { replaceQuery } from "@/components/po/po-address";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import {
  PmContent,
  PmDataList,
  PmEmptyState,
  PmRailHostContext,
  PmShell,
  PmSidebar,
  pmAccent,
  usePmInModuleShell,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { SupplyBalancesDialog } from "@/components/project-management/supply-document-balances-dialog";
import {
  SupplyChangeDialog,
  type SupplyChange,
} from "@/components/project-management/supply-document-change-dialog";
import { SupplyDecisionDialog } from "@/components/project-management/supply-document-decision-dialog";
import { SupplyDocumentDetails } from "@/components/project-management/supply-document-details";
import { SupplyFilesDialog } from "@/components/project-management/supply-document-files";
import {
  SUPPLY_SELECT,
  SUPPLY_STAGE_CHROME,
  SupplyAsOf,
  SupplyListSkeleton,
  SupplyOptionFilter,
  hrefWith,
  supplyFailure,
  supplyGate,
  useAskedList,
  useSupplyChain,
  useSupplyProject,
} from "@/components/project-management/supply-document-shared";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const VIEW_ICON: Record<SupplyRegisterView, LucideIcon> = {
  all: Layers,
  Draft: PencilLine,
  Open: Hourglass,
  Completed: CheckCircle2,
  rejected: Wrench,
  observations: MessageSquareWarning,
  Cancelled: Ban,
};

/** Pages are worth offering once a list outgrows the shortest of them. */
const SHORTEST_PAGE = 25;

const count = (value: number) => value.toLocaleString("en-IN");
const documents = (value: number) => `${count(value)} ${value === 1 ? "document" : "documents"}`;

/* ── One document's actions ─────────────────────────────────────────────────────────────────── */

/** The next step as a button, the rest behind "⋯". */
function DocumentActions({
  record,
  editHref,
  canRaise,
  canComplete,
  menu,
  isOpen,
  onToggle,
  onDecide,
  onAsk,
}: {
  record: SupplyRegisterRecord;
  editHref: string;
  canRaise: boolean;
  canComplete: boolean;
  /** What else can be done with it; cancelling it comes last. */
  menu: readonly RowMenuAction[];
  isOpen: boolean;
  onToggle: () => void;
  onDecide: () => void;
  onAsk: (kind: "cancel" | "delete") => void;
}) {
  const isDraft = canEditSupplyDraft(record.status);
  const isLive = isAwaitingDecision(record.status);
  const removal = !canRaise
    ? null
    : isLive
      ? ({
          kind: "cancel",
          label: record.status === "Partially Completed" ? "Cancel the open lines" : "Cancel document",
          icon: Ban,
        } as const)
      : isDraft
        ? ({ kind: "delete", label: "Delete draft", icon: Trash2 } as const)
        : null;

  return (
    <div
      className="flex w-full items-center justify-end gap-2 sm:w-auto sm:gap-1"
      onClick={(event) => event.stopPropagation()}
    >
      {isLive && canComplete ? (
        <Button type="button" variant="outline" size="sm" className="h-8 px-2.5" onClick={onDecide}>
          <ClipboardCheck className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
          Record
        </Button>
      ) : null}
      {isDraft && canRaise ? (
        <Button asChild variant="outline" size="sm" className="h-8 px-2.5 max-sm:min-h-11 max-sm:flex-1">
          <Link href={editHref} aria-label={`Edit ${record.docNumber}`}>
            <PencilLine className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
            Edit
          </Link>
        </Button>
      ) : null}
      {/* A phone card with actions on it does not open on a tap, as the table's row does. */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="sm:hidden"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        {isOpen ? "Hide lines" : "Show lines"}
      </Button>
      <RowMenu
        label={`More for ${record.docNumber}`}
        actions={[
          ...menu,
          ...(removal
            ? [
                {
                  key: removal.kind,
                  label: removal.label,
                  icon: removal.icon,
                  danger: true,
                  onSelect: () => onAsk(removal.kind),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

export function SupplyDocumentRegister({ stage }: { stage: SupplyLedgerStage }) {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // Another project starts with no filters and nothing open.
  return <RegisterScreen key={mappingId} stage={stage} mappingId={mappingId} />;
}

function RegisterScreen({ stage, mappingId }: { stage: SupplyLedgerStage; mappingId: string }) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const { label, presentedLabel, acceptedLabel } = definition;
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", definition.permissionResource);
  const canRaise = can(definition.raiseAction, definition.permissionResource);
  const canComplete = can(definition.completeAction, definition.permissionResource);
  /** Whoever verifies an MVAC may close what the client found on it, as well as whoever signs it. */
  const canCloseObservations =
    canComplete || (stage === "mvac" && can("Verify", definition.permissionResource));

  const project = useSupplyProject(mappingId);
  const { globalProjectId, projectName } = project;
  const supply = useSupplyChain(project, !isAuthLoading && canView);
  const state = supply.chain?.stages[stage] ?? null;
  const today = todayIso();

  const view = parseSupplyView(searchParams?.get("view"));
  const { filters, sort, ...list } = useAskedList(
    () => supplyRegisterAsked(searchParams ?? new URLSearchParams()),
    supplyRegisterQuery,
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [decidingId, setDecidingId] = useState("");
  const [filesForId, setFilesForId] = useState("");
  const [historyForId, setHistoryForId] = useState("");
  const [change, setChange] = useState<SupplyChange | null>(null);
  const [isCheckingBalances, setIsCheckingBalances] = useState(false);
  const [draftToDelete, setDraftToDelete] = useState<SupplyRegisterRecord | null>(null);
  /** Apart from the draft, so its number stays on the dialog while that closes. */
  const [isAskingToDelete, setIsAskingToDelete] = useState(false);

  const records = useMemo(
    () => (state ? buildSupplyRegister(state.docs, state.items) : []),
    [state],
  );
  const options = useMemo(() => supplyRegisterOptions(records), [records]);
  const shown = useMemo(
    () => sortSupplyRegister(filterSupplyRegister(records, { view, ...filters }), sort),
    [records, view, filters, sort],
  );
  const paging = usePaging(shown);
  const { onPage, pageSize } = paging.pager;

  /** Dispatches with something still to be received, offered to whoever may receive it. */
  const grn = supplyStage("grn");
  const canReceive =
    stage === "di" &&
    can("View", grn.permissionResource) &&
    can(grn.raiseAction, grn.permissionResource);
  const stages = supply.chain?.stages;
  const receivable = useMemo(
    () =>
      new Set(canReceive && stages ? openDispatches(stages.di, stages.grn).map((entry) => entry.docId) : []),
    [canReceive, stages],
  );

  /*
   * Arriving with one document in mind: after raising it, or from an MVAC stage page. `?focus=` opens
   * its lines, `?decide=` its outcome as well. Once only, so closing it does not open it again.
   */
  const decideId = searchParams?.get("decide") ?? "";
  const requestedId = decideId || (searchParams?.get("focus") ?? "");
  const [arrivedAtId, setArrivedAtId] = useState("");
  if (state && requestedId && requestedId !== arrivedAtId) {
    setArrivedAtId(requestedId);
    const record = records.find((entry) => entry.id === requestedId);
    if (record) {
      setExpanded((current) => new Set(current).add(requestedId));
      if (decideId && isAwaitingDecision(record.status)) setDecidingId(decideId);
      const position = shown.indexOf(record);
      if (position >= 0) onPage(Math.floor(position / pageSize) + 1);
    }
  }
  useEffect(() => {
    if (!arrivedAtId) return;
    // Every document is drawn twice, as a card and as a row; only one of the two is on screen.
    for (const element of document.querySelectorAll<HTMLElement>("[data-supply-doc]")) {
      if (element.dataset.supplyDoc === arrivedAtId && element.offsetParent) {
        element.scrollIntoView({ block: "center" });
        return;
      }
    }
  }, [arrivedAtId]);

  // Inside MVAC the views are a row of chips on the page; elsewhere they are in the sidebar, which a
  // phone does not have, so the filters carry them as well.
  const railHost = useContext(PmRailHostContext);
  const inModuleShell = usePmInModuleShell();
  const viewsAreChips = inModuleShell && railHost === null;

  const setView = (next: string) => {
    replaceQuery(queryWithFilters(window.location.search, { view: next === "all" ? "" : next }));
    onPage(1);
  };
  const setFilter = (patch: Partial<typeof filters>) => {
    list.setFilters(patch);
    onPage(1);
  };
  const clearFilters = () => {
    list.ask({ filters: NO_REGISTER_FILTERS });
    setView("all");
  };
  const activeFilters =
    [filters.vendor, filters.po, filters.from, filters.to].filter(Boolean).length +
    Number(view !== "all" && !viewsAreChips);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const log = (action: string, record: SupplyRegisterRecord | null, details: Record<string, unknown>) => {
    if (!user) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: "Project Management",
      action,
      details: { project: projectName, ...(record ? { docNumber: record.docNumber } : {}), ...details },
      ...(record ? { recordId: record.id, recordRef: record.docNumber } : {}),
    });
  };

  const handleDeleteDraft = async () => {
    if (!draftToDelete) return;
    try {
      await deleteSupplyDraft(globalProjectId, stage, draftToDelete.id);
      log(`Delete ${label} Draft`, draftToDelete, {
        vendor: draftToDelete.vendorName,
        lines: draftToDelete.itemCount,
      });
      toast({ title: `${draftToDelete.docNumber} deleted` });
      supply.reload();
    } catch (error) {
      console.error(`A ${definition.docNoun} draft could not be deleted:`, error);
      toast({
        title: "The draft was not deleted",
        description: supplyFailure(error, "Check the internet, then try again.").text,
        variant: "destructive",
      });
      // Leaves the question open, so it can be tried again.
      throw error;
    }
  };

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: `see ${label} documents`,
    purpose: `see its ${label} documents`,
    skeleton: <SupplyListSkeleton />,
  });
  const newHref = hrefWith(`${chrome.basePath}/new`, mappingId);
  const back = useBackNavigation(hrefWith(chrome.basePath, mappingId), {
    fallbackLabel: `Back to ${label}`,
  });

  /**
   * A register has more to say than a laptop is wide. What each view is for always shows; the rest
   * comes in as the screen allows, and is under the row (and in the Excel file) on every screen.
   */
  const onWide = "hidden min-[1700px]:table-cell";
  const hasNotAccepted = shown.some((record) => record.rejectedQty > 0);
  const hasObservations = shown.some((record) => record.openObservationCount > 0);
  const quantity = (
    header: string,
    field: SupplyTotalField,
    tone?: string,
    className?: string,
  ): PmListColumn<SupplyRegisterRecord> => ({
    header,
    className: cn("text-right", className),
    cell: (record) => {
      const [first, ...more] = supplyTotalText(record.totals, field, 1).split(" + ");
      return (
        <span
          className={cn(
            "tabular-nums max-sm:block max-sm:whitespace-normal",
            record.totals.some((total) => total[field] > 0) && tone,
          )}
          title={supplyTotalText(record.totals, field)}
        >
          <span className="whitespace-nowrap">{first}</span>
          {more.length ? (
            <>
              {" "}
              <span className="whitespace-nowrap">+ {more.join(" + ")}</span>
            </>
          ) : null}
        </span>
      );
    },
  });

  const menuFor = (record: SupplyRegisterRecord): RowMenuAction[] => {
    const id = encodeURIComponent(record.id);
    return [
      ...(receivable.has(record.id)
        ? [
            {
              key: "receive",
              label: "Receive on a GRN",
              icon: PackageCheck,
              href: hrefWith(`${SUPPLY_STAGE_CHROME.grn.basePath}/new`, mappingId, `&dispatch=${id}`),
            },
          ]
        : []),
      {
        key: "print",
        label: "Print",
        icon: Printer,
        href: hrefWith(`${chrome.basePath}/documents/${id}/print`, mappingId),
        newTab: true,
      },
      ...(record.status !== "Cancelled" && (canRaise || canComplete)
        ? [
            {
              key: "files",
              label: "Add files",
              icon: Paperclip,
              onSelect: () => setFilesForId(record.id),
            },
          ]
        : []),
      // MVAC tells a certificate's history on its own screens.
      ...(stage === "mvac"
        ? []
        : [
            {
              key: "activity",
              label: "Activity",
              icon: History,
              onSelect: () => setHistoryForId(record.id),
            },
          ]),
      ...(stage === "mdcc" && canComplete && record.status !== "Draft" && record.status !== "Cancelled"
        ? [
            {
              key: "validity",
              label: "Change valid-until date",
              icon: CalendarClock,
              onSelect: () => setChange({ kind: "validity", record }),
            },
          ]
        : []),
      ...(canComplete && record.items.some(isDecidedSupplyItem)
        ? [
            {
              key: "takeBack",
              label: "Take back the outcome",
              icon: Undo2,
              onSelect: () => setChange({ kind: "takeBack", record }),
            },
          ]
        : []),
    ];
  };

  const columns: PmListColumn<SupplyRegisterRecord>[] = [
    {
      header: "Lines",
      className: "w-10",
      mobile: "omit",
      cell: (record) => (
        <ExpandButton
          isOpen={expanded.has(record.id)}
          label={`the lines of ${record.docNumber}`}
          onToggle={() => toggle(record.id)}
        />
      ),
    },
    {
      header: "Number",
      className: "font-medium",
      mobile: "title",
      cell: (record) => (
        <span className="whitespace-nowrap" data-supply-doc={record.id}>
          {record.docNumber}
        </span>
      ),
    },
    {
      header: "Item",
      className: "min-w-[10rem] max-w-[20rem]",
      mobile: "title",
      cell: (record) => (
        <span className="sm:line-clamp-2" title={record.itemLabel}>
          {record.itemLabel || "—"}
        </span>
      ),
    },
    quantity(presentedLabel, "presentedQty"),
    quantity(
      acceptedLabel,
      "acceptedQty",
      "font-semibold text-emerald-700",
      view === "Open" || view === "rejected" || view === "observations" ? onWide : undefined,
    ),
    ...(hasNotAccepted
      ? [
          quantity(
            "Not accepted",
            "notAcceptedQty",
            "text-rose-700",
            view === "rejected" ? undefined : onWide,
          ),
        ]
      : []),
    {
      header: "Vendor",
      className: "hidden min-w-[9rem] max-w-[16rem] 2xl:table-cell",
      cell: (record) => (
        <span className="sm:line-clamp-2" title={record.vendorName || undefined}>
          {record.vendorName || "—"}
        </span>
      ),
    },
    { header: "Date", className: "whitespace-nowrap", cell: (record) => formatIsoDate(record.docDate) },
    view === "Open"
      ? {
          header: "Days waiting",
          className: "text-right tabular-nums",
          cell: (record) => supplyDaysWaiting(record, today)?.toLocaleString("en-IN") ?? "—",
        }
      : {
          header: "Decided on",
          className: "hidden whitespace-nowrap min-[1900px]:table-cell",
          mobile: "omit",
          cell: (record) => formatIsoDate(record.decidedDate),
        },
    // Where the certificate has got to: MVAC alone is raised into a configured run of desks.
    ...(stage === "mvac"
      ? [
          {
            header: "Stage",
            cell: (record) => {
              const { workflowStage, workflowStatus } = record.doc as {
                workflowStage?: unknown;
                workflowStatus?: unknown;
              };
              if (!workflowStage) return <span className="text-muted-foreground">Not in a workflow</span>;
              return (
                <span
                  className={cn(
                    "whitespace-nowrap",
                    workflowStatus === "Rejected" && "font-semibold text-red-700",
                    workflowStatus === "Completed" && "font-semibold text-emerald-700",
                  )}
                >
                  {String(workflowStage)}
                </span>
              );
            },
          } satisfies PmListColumn<SupplyRegisterRecord>,
        ]
      : []),
    ...(hasObservations
      ? [
          {
            header: "Open observations",
            className: cn("text-right", view !== "observations" && "hidden min-[1900px]:table-cell"),
            mobile: view === "observations" ? undefined : "omit",
            cell: (record) => (
              <span className={cn("tabular-nums", record.openObservationCount > 0 && "font-semibold text-amber-700")}>
                {record.openObservationCount || "—"}
              </span>
            ),
          } satisfies PmListColumn<SupplyRegisterRecord>,
        ]
      : []),
    {
      header: "Status",
      mobile: "aside",
      cell: (record) => (
        <StatusBadge
          status={record.status}
          tone={isAwaitingDecision(record.status) ? "warning" : undefined}
        />
      ),
    },
    {
      header: "Action",
      className: cn("text-right", PINNED_COLUMN),
      mobile: "footer",
      cell: (record) => (
        <DocumentActions
          record={record}
          editHref={`${newHref}&draft=${encodeURIComponent(record.id)}`}
          canRaise={canRaise}
          canComplete={canComplete}
          menu={menuFor(record)}
          isOpen={expanded.has(record.id)}
          onToggle={() => toggle(record.id)}
          onDecide={() => setDecidingId(record.id)}
          onAsk={(kind) => {
            if (kind === "cancel") {
              setChange({ kind, record });
              return;
            }
            setDraftToDelete(record);
            setIsAskingToDelete(true);
          }}
        />
      ),
    },
  ];

  /** The figures over the list: a draft has not been raised, and a cancelled document is void. */
  const counted = shown.filter((record) => record.status !== "Draft" && record.status !== "Cancelled");
  const totals = addUnitTotals(counted.map((record) => record.totals));
  const waiting = shown.filter((record) => isAwaitingDecision(record.status));
  const oldestWait = Math.max(-1, ...waiting.map((record) => supplyDaysWaiting(record, today) ?? -1));
  const drafts = shown.filter((record) => record.status === "Draft").length;
  const shortAndDamaged = (["shortQty", "damagedQty"] as const)
    .filter((field) => totals.some((total) => total[field] > 0))
    .map((field) => `${supplyTotalText(totals, field, 1)} ${field === "shortQty" ? "short" : "damaged"}`)
    .join(", ");
  // Two units fit across a tile; past that, one and how many more there are.
  const unitsShown = totals.length > 2 ? 1 : 2;
  const total = (field: SupplyTotalField) => (
    <span title={supplyTotalText(totals, field)}>{supplyTotalText(totals, field, unitsShown)}</span>
  );

  const deciding = records.find((record) => record.id === decidingId);
  const filesFor = records.find((record) => record.id === filesForId);
  const historyFor = records.find((record) => record.id === historyForId);
  const isFiltered = shown.length !== records.length;

  return (
    <PmShell
      sidebar={
        gate ? undefined : (
          <PmSidebar
            title={chrome.registerTitle}
            subtitle={projectName}
            icon={chrome.icon}
            gradient={chrome.gradient}
            activeValue={view}
            onChange={setView}
            groups={[
              {
                label: "Views",
                views: SUPPLY_REGISTER_VIEWS.map((entry, index) => ({
                  value: entry.key,
                  label: entry.label,
                  icon: VIEW_ICON[entry.key],
                  color: pmAccent(index).color,
                  bg: pmAccent(index).bg,
                  // No count until there is one: a "0" that means "not read yet" would mislead.
                  count: state
                    ? records.filter((record) => matchesSupplyView(record, entry.key)).length
                    : undefined,
                })),
              },
            ]}
          />
        )
      }
    >
      <PageHeader
        sticky
        title={chrome.registerTitle}
        icon={chrome.icon}
        breadcrumbs={[
          {
            label: projectName || "Project",
            href: `/project-management?project=${encodeURIComponent(mappingId)}`,
          },
          { label, href: hrefWith(chrome.basePath, mappingId) },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          gate ? undefined : (
            <>
              {canComplete ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!globalProjectId}
                  onClick={() => setIsCheckingBalances(true)}
                >
                  <Scale className="mr-2 h-4 w-4" aria-hidden="true" />
                  Check<span className="hidden sm:inline">&nbsp;balances</span>
                </Button>
              ) : null}
              {canRaise ? (
                <Button asChild>
                  <Link href={newHref}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    New {label === "Dispatch Instruction" ? "DI" : label}
                  </Link>
                </Button>
              ) : null}
            </>
          )
        }
      />

      <PmContent className="space-y-4">
        {gate ??
          (supply.failed ? (
            <PmLoadError
              message={
                supply.chain
                  ? "The register could not be updated, so what you see may be out of date. Check the internet, then try again."
                  : "The documents could not be loaded. Check the internet, then try again."
              }
              onRetry={supply.reload}
              retrying={supply.isRefreshing}
            />
          ) : null)}
        {gate || supply.failed || !supply.isLoading ? null : <SupplyListSkeleton />}

        {!gate && state ? (
          <>
            <DprStatStrip label={`${label} figures`}>
              <DprStat
                label="Documents"
                value={count(shown.length)}
                detail={
                  drafts
                    ? `${count(drafts)} still in draft`
                    : isFiltered
                      ? `of ${count(records.length)} on the register`
                      : "none in draft"
                }
                accent="#7c3aed"
              />
              <DprStat
                label="Awaiting decision"
                value={count(waiting.length)}
                detail={
                  !waiting.length
                    ? "nothing waiting"
                    : oldestWait >= 0
                      ? `oldest ${count(oldestWait)} ${oldestWait === 1 ? "day" : "days"}`
                      : undefined
                }
                accent="#d97706"
              />
              <DprStat
                label={acceptedLabel}
                value={total("acceptedQty")}
                valueClassName="text-clip text-base sm:text-lg"
                detail={
                  <span className="whitespace-normal">
                    {totals.length
                      ? `of ${supplyTotalText(totals, "presentedQty", unitsShown)} ${presentedLabel.toLowerCase()}`
                      : "nothing raised yet"}
                  </span>
                }
                accent="#059669"
              />
              <DprStat
                label="Not accepted"
                value={total("notAcceptedQty")}
                valueClassName="text-clip text-base sm:text-lg"
                detail={
                  <span className="whitespace-normal">
                    {shortAndDamaged ||
                      (totals.some((entry) => entry.notAcceptedQty > 0) ? "back in the balance" : "none")}
                  </span>
                }
                accent="#e11d48"
              />
            </DprStatStrip>

            <div onBlur={list.keepInAddress}>
              <FilterBar
                search={{
                  value: filters.search,
                  onChange: (value) => setFilter({ search: value }),
                  placeholder: "Number, item, vendor…",
                  label: `Search ${label} documents by number, item, vendor, purchase order, vehicle or person`,
                }}
                activeCount={activeFilters}
                onClear={clearFilters}
                summary={
                  <span className="flex flex-wrap items-center gap-x-2" role="status">
                    {supply.isRefreshing
                      ? "Updating…"
                      : isFiltered
                        ? `${count(shown.length)} of ${documents(records.length)}`
                        : documents(records.length)}
                    <SupplyAsOf at={supply.loadedAt} />
                    <InfoTip label="Who can do what here">
                      {definition.raiseAction === definition.completeAction ? (
                        <>Everything here needs the {definition.raiseAction} right on {label}.</>
                      ) : (
                        <>
                          Raising, editing and cancelling need the {definition.raiseAction} right on {label}.
                          Recording an outcome, taking it back, closing an observation
                          {stage === "mdcc" ? ", changing the valid-until date" : ""} and checking the
                          balances need the {definition.completeAction} right.
                          {stage === "mvac" ? " The Verify right closes observations too." : ""}
                        </>
                      )}
                    </InfoTip>
                  </span>
                }
                actions={
                  <WorkbookExportButton
                    filename={`${chrome.registerTitle} ${projectName} ${today}`}
                    build={() => supplyRegisterSheets(stage, shown, today)}
                    disabled={!shown.length}
                    size="default"
                  />
                }
              >
                {viewsAreChips ? null : (
                  <Select value={view} onValueChange={setView}>
                    <SelectTrigger aria-label="Status" className={SUPPLY_SELECT}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPLY_REGISTER_VIEWS.map((entry) => (
                        <SelectItem key={entry.key} value={entry.key}>
                          {entry.key === "all" ? "All statuses" : entry.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <SupplyOptionFilter
                  label="Vendor"
                  everything="All vendors"
                  value={filters.vendor}
                  options={options.vendors}
                  onChange={(value) => setFilter({ vendor: value })}
                />
                <SupplyOptionFilter
                  label="Purchase order"
                  everything="All purchase orders"
                  value={filters.po}
                  options={options.purchaseOrders}
                  onChange={(value) => setFilter({ po: value })}
                />
                <FilterDates
                  what={`${label} date`}
                  from={filters.from}
                  to={filters.to}
                  onFrom={(value) => setFilter({ from: value })}
                  onTo={(value) => setFilter({ to: value })}
                />
                <Select
                  value={sort}
                  onValueChange={(value) => {
                    list.ask({ sort: value as SupplyRegisterSort });
                    onPage(1);
                  }}
                >
                  <SelectTrigger aria-label="Sort by" className={SUPPLY_SELECT}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPLY_REGISTER_SORTS.map((entry) => (
                      <SelectItem key={entry.key} value={entry.key}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterBar>
            </div>

            <PmDataList
              rows={paging.rows}
              columns={columns}
              onRowClick={(record) => toggle(record.id)}
              rowClassName={(record) => (record.id === arrivedAtId ? "bg-violet-50" : undefined)}
              expandedIds={expanded}
              renderExpanded={(record) => (
                <SupplyDocumentDetails
                  stage={stage}
                  record={record}
                  ledgers={state.ledgers}
                  boqSlNoByBoqItemId={supply.chain!.boqSlNoByBoqItemId}
                  onCloseObservation={
                    canCloseObservations
                      ? (item, observation) => setChange({ kind: "observation", record, item, observation })
                      : undefined
                  }
                />
              )}
              empty={
                records.length === 0 ? (
                  <PmEmptyState
                    icon={chrome.icon}
                    title={`Nothing raised yet on ${projectName || "this project"}`}
                    description={
                      canRaise
                        ? `The first ${definition.docNoun} will show here once it is saved.`
                        : `A ${definition.docNoun} shows here once somebody raises it.`
                    }
                    action={
                      canRaise ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={newHref}>
                            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            Raise the first one
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <PmEmptyState
                    title="No document matches"
                    description="Nothing on the register fits this search and these filters."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Clear filters
                      </Button>
                    }
                  />
                )
              }
            />
            {shown.length > SHORTEST_PAGE ? <Pager {...paging.pager} /> : null}
          </>
        ) : null}
      </PmContent>

      {deciding ? (
        <SupplyDecisionDialog
          key={deciding.id}
          stage={stage}
          globalProjectId={globalProjectId}
          projectName={projectName}
          record={deciding}
          canComplete={canComplete}
          onClose={() => setDecidingId("")}
          onRecorded={() => {
            setDecidingId("");
            supply.reload();
          }}
        />
      ) : null}
      {filesFor && user ? (
        <SupplyFilesDialog
          key={filesFor.id}
          stage={stage}
          globalProjectId={globalProjectId}
          record={filesFor}
          actor={{ id: user.id, name: user.name }}
          onClose={() => setFilesForId("")}
          onSaved={(added) => {
            log(`Add ${label} Files`, filesFor, { files: added });
            toast({ title: `${added === 1 ? "1 file" : `${count(added)} files`} added to ${filesFor.docNumber}` });
            setFilesForId("");
            supply.reload();
          }}
        />
      ) : null}
      {historyFor ? (
        <ActivityDialog
          recordId={historyFor.id}
          number={historyFor.docNumber}
          vendorName={historyFor.vendorName}
          onClose={() => setHistoryForId("")}
        />
      ) : null}
      {change && supply.chain && user ? (
        <SupplyChangeDialog
          stage={stage}
          globalProjectId={globalProjectId}
          chain={supply.chain}
          change={change}
          actor={{ id: user.id, name: user.name }}
          onClose={(wasRefused) => {
            setChange(null);
            if (wasRefused) supply.reload();
          }}
          onSaved={({ action, details, title, description }) => {
            log(action, change.record, details);
            toast({ title, description });
            setChange(null);
            supply.reload();
          }}
        />
      ) : null}
      {isCheckingBalances ? (
        <SupplyBalancesDialog
          stage={stage}
          globalProjectId={globalProjectId}
          onClose={() => setIsCheckingBalances(false)}
          onCorrected={(corrected) => {
            log(`Correct ${label} Balances`, null, corrected);
            toast({ title: "Balances corrected", description: "They now agree with the documents." });
            setIsCheckingBalances(false);
            supply.reload();
          }}
        />
      ) : null}
      {draftToDelete ? (
        <ConfirmDialog
          open={isAskingToDelete}
          onOpenChange={setIsAskingToDelete}
          title={`Delete the draft ${draftToDelete.docNumber}?`}
          description="The draft and its lines are removed for good. A draft holds no quantity, so no balance changes."
          confirmLabel="Delete draft"
          cancelLabel="Keep it"
          destructive
          onConfirm={handleDeleteDraft}
        />
      ) : null}
    </PmShell>
  );
}
