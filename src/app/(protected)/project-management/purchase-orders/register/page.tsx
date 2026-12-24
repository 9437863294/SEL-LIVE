"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CalendarDays,
  FileBarChart2,
  GanttChart,
  PackageSearch,
  Plus,
  Settings,
  ShoppingCart,
  Table2,
} from "lucide-react";
import { collection, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthorization } from "@/hooks/useAuthorization";
import { Button } from "@/components/ui/button";
import { useProjectData } from "@/components/indent/use-project-data";
import { replaceQuery } from "@/components/po/po-address";
import { PO_GRADIENT } from "@/components/po/po-page-shell";
import { PoRegisterList } from "@/components/po/po-register-list";
import { PoListSkeleton, PoScreen } from "@/components/po/po-screen";
import { poTrail, useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmSectionHead, PmShell, PmSidebar } from "@/components/project-management/pm-shell";
import PoBoqItemsTable from "@/components/project-management/po-boq-items";
import PoWorkplanCalendar from "@/components/project-management/po-calendar";
import PoGanttChart from "@/components/project-management/po-gantt";
import PoReports from "@/components/project-management/po-reports";
import { PageHeader } from "@/components/shared/page-header";
import { indentReservesQuantity, storedIndentLines } from "@/lib/project-management-indent-workflow";
import {
  orderedQtyByBoqItem,
  poBoqRows,
  type PoBoqItemLite,
} from "@/lib/project-management-po-register";
import {
  PO_ISSUE_APPROVAL_COLLECTION,
  isTerminalPoIssueStatus,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import {
  PO_COLLECTION,
  PO_PERMISSION_RESOURCE,
  toNumber,
  type PurchaseOrder,
} from "@/lib/purchase-orders";

const VIEWS = [
  { value: "list", label: "List", icon: Table2, color: "text-emerald-600", bg: "bg-emerald-100" },
  { value: "boq-items", label: "BOQ items", icon: PackageSearch, color: "text-cyan-600", bg: "bg-cyan-100" },
  { value: "calendar", label: "Workplan calendar", icon: CalendarDays, color: "text-violet-600", bg: "bg-violet-100" },
  { value: "gantt", label: "Gantt chart", icon: GanttChart, color: "text-orange-600", bg: "bg-orange-100" },
  { value: "reports", label: "Reports", icon: FileBarChart2, color: "text-blue-600", bg: "bg-blue-100" },
];

interface RegisterData {
  orders: PurchaseOrder[];
  /** Each draft's issue request that is still open, by order id. */
  openRequests: Map<string, PoIssueApproval>;
  boqItemsById: Map<string, PoBoqItemLite>;
  indentQty: Map<string, number>;
}

/**
 * Read from the server, not the browser's copy: offline that copy is an empty list, which would be
 * taken for a project with no orders.
 */
async function loadRegister(projectId: string): Promise<RegisterData> {
  const read = (name: string) => getDocsFromServer(collection(db, "projects", projectId, name));
  const [orders, boqItems, indents, approvals] = await Promise.all([
    read(PO_COLLECTION),
    read("boqItems"),
    read("indents"),
    read(PO_ISSUE_APPROVAL_COLLECTION),
  ]);

  const purchaseOrders = orders.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PurchaseOrder);

  // Drafts only: an order cancelled before that closed its request can still have it open.
  const drafts = new Set(purchaseOrders.filter((po) => po.status === "Draft").map((po) => po.id));
  const openRequests = new Map<string, PoIssueApproval>();
  for (const entry of approvals.docs) {
    const approval = { ...entry.data(), id: entry.id } as PoIssueApproval;
    if (
      drafts.has(approval.poId) &&
      !isTerminalPoIssueStatus(approval.status) &&
      !openRequests.has(approval.poId)
    ) {
      openRequests.set(approval.poId, approval);
    }
  }

  // Only approved indents can be ordered against; ones from before approvals count as approved.
  const indentQty = new Map<string, number>();
  for (const entry of indents.docs) {
    const indent = entry.data() as { status: string; workflowEnrolled?: boolean };
    if (!indentReservesQuantity(indent)) continue;
    for (const line of storedIndentLines(indent)) {
      const boqItemId = String(line.boqItemId ?? "");
      if (boqItemId) indentQty.set(boqItemId, (indentQty.get(boqItemId) ?? 0) + toNumber(line.requestedQty));
    }
  }

  return {
    orders: purchaseOrders,
    openRequests,
    boqItemsById: new Map(
      boqItems.docs.map((entry) => [entry.id, { ...entry.data(), id: entry.id } as PoBoqItemLite]),
    ),
    indentQty,
  };
}

export default function PurchaseOrderRegisterPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);

  // Purchase Orders View only — RFQ View no longer opens the PO register.
  const canView = can("View", PO_PERMISSION_RESOURCE);
  const canAdd = can("Add", PO_PERMISSION_RESOURCE);

  const { context } = project;
  // Without a project there is no hub to go back to.
  const hub = mappingId ? context.poHref() : "/project-management";
  const header = (
    <PageHeader
      sticky
      title="PO register"
      icon={ShoppingCart}
      breadcrumbs={poTrail(project)}
      backHref={hub}
      backLabel={mappingId ? "Back to Purchase Orders" : "Back to Project Management"}
      actions={
        canAdd && !project.notFound && !project.isResolving ? (
          <Button size="sm" asChild>
            <Link href={context.poHref("new")}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              {/* Short on a phone, so the action stays on the title's line. */}
              <span className="sm:hidden">New PO</span>
              <span className="hidden sm:inline">New purchase order</span>
            </Link>
          </Button>
        ) : undefined
      }
    />
  );

  return (
    <PoScreen
      header={header}
      isAuthLoading={isAuthLoading}
      allowed={canView}
      what="view purchase orders"
      project={project}
      skeleton={<PoListSkeleton />}
    >
      {/* Another project is another register: its filters and its page start afresh. */}
      <Register key={mappingId} header={header} project={project} canAdd={canAdd} />
    </PoScreen>
  );
}

function Register({
  header,
  project: { context, projectName },
  canAdd,
}: {
  header: ReactNode;
  project: PmPoContextState;
  canAdd: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data, error, isReloading, reload } = useProjectData(context.globalProjectId, () =>
    loadRegister(context.globalProjectId),
  );

  // The view is kept in the address (`?view=`), so a refresh, a shared link or Back opens it again.
  const asked = searchParams?.get("view");
  const activeView = VIEWS.find((view) => view.value === asked)?.value ?? "list";
  const openView = (value: string) => {
    // From the address bar, not `searchParams`: the list may have just written its filters there.
    const params = new URLSearchParams(window.location.search);
    if (value === "list") params.delete("view");
    else params.set("view", value);
    replaceQuery(params.toString());
  };

  const boqRows = useMemo(
    () => (data ? poBoqRows(data.boqItemsById.values(), data.indentQty, orderedQtyByBoqItem(data.orders)) : []),
    [data],
  );

  const openOrder = (poId: string) => router.push(context.poHref(poId));

  const noOrders = (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
      <PmEmptyState
        icon={ShoppingCart}
        title="No purchase orders yet"
        description="Orders show here once they are raised with their delivery dates."
      />
    </section>
  );

  return (
    <PmShell
      sidebar={
        <PmSidebar
          title="PO register"
          subtitle={projectName}
          icon={ShoppingCart}
          gradient={PO_GRADIENT}
          activeValue={activeView}
          onChange={openView}
          groups={[
            {
              label: "Views",
              views: VIEWS.map((view) => (view.value === "list" ? { ...view, count: data?.orders.length } : view)),
            },
          ]}
          // Only Settings: the hub is already the back button and a breadcrumb, New PO is already
          // the header's primary action, and this screen does not need a link to itself.
          footerLinks={[
            { href: context.poHref("settings"), label: "Settings", icon: Settings, color: "text-slate-600", bg: "bg-slate-100" },
          ]}
        />
      }
    >
      {header}

      <PmContent className="space-y-4">
        {error ? (
          <PmLoadError
            message={`The purchase orders could not be loaded. ${error}`}
            onRetry={reload}
            retrying={isReloading}
          />
        ) : null}

        {data ? (
          <>
            {activeView === "list" ? (
              <PoRegisterList
                orders={data.orders}
                openRequests={data.openRequests}
                boqSlNoOf={(boqItemId) => String(data.boqItemsById.get(boqItemId)?.["BOQ SL No"] ?? "")}
                context={context}
                projectName={projectName}
                canAdd={canAdd}
              />
            ) : null}

            {activeView === "boq-items" ? <PoBoqItemsTable rows={boqRows} projectName={projectName} /> : null}

            {activeView === "calendar" ? (
              <>
                <PmSectionHead
                  title="Workplan calendar"
                  info="Each order on the day it is planned to start and the day it is due to be received."
                />
                {data.orders.length ? (
                  <PoWorkplanCalendar purchaseOrders={data.orders} onSelectPo={openOrder} />
                ) : (
                  noOrders
                )}
              </>
            ) : null}

            {activeView === "gantt" ? (
              <>
                <PmSectionHead
                  title="Order schedule"
                  info="One row for each order. Its bar runs from the start date to the end date; a diamond is an order with only one of the two. Select an order to open it."
                />
                {data.orders.length ? (
                  <section className="min-w-0 rounded-2xl border border-border/60 bg-card p-3 shadow-sm sm:p-5">
                    <PoGanttChart purchaseOrders={data.orders} onSelectPo={openOrder} />
                  </section>
                ) : (
                  noOrders
                )}
              </>
            ) : null}

            {activeView === "reports" ? (
              <PoReports
                purchaseOrders={data.orders}
                boqItemsById={data.boqItemsById}
                projectName={projectName}
                orderHref={context.poHref}
                onSelectPo={openOrder}
              />
            ) : null}
          </>
        ) : error ? null : (
          <PoListSkeleton />
        )}
      </PmContent>
    </PmShell>
  );
}
