"use client";

/**
 * One RFQ, from asking the vendors to ordering: who was asked and who has quoted, the quotes side by
 * side, and the award.
 *
 * An award goes for approval first, and a draft purchase order is made when the last stage approves.
 * An RFQ from before that workflow, or a company without stages, orders at once. Either way the
 * confirmation says which it will be.
 *
 * One that nobody needs any more is closed with a reason. The page then says so and only shows what
 * was quoted and awarded.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  ChevronRight,
  FileSearch,
  FileX2,
  MoreHorizontal,
  Pencil,
  Printer,
  Send,
  SquarePen,
  Trophy,
  Users,
  WandSparkles,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  approvalResolvers,
  assigneeNames,
  handover,
  personLine,
} from "@/components/indent/approval-support";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { ACTIONS_COLUMN, CELL_LINK, ROW_DETAILS_FRAME } from "@/components/indent/table-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import {
  PmContent,
  PmDataList,
  PmEmptyState,
  PmShell,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { AwardCell } from "@/components/rfq/award-cell";
import { AwardDetails } from "@/components/rfq/award-details";
import { AwardDialog, type AwardToConfirm } from "@/components/rfq/award-dialog";
import { CloseRfqDialog } from "@/components/rfq/close-rfq-dialog";
import {
  loadAwardSteps,
  loadRfq,
  loadVendorContacts,
  type RfqWithQuotes,
  type VendorContact,
} from "@/components/rfq/load-rfqs";
import { QuoteComparison, type ComparisonShows } from "@/components/rfq/quote-comparison";
import { QuoteDialog } from "@/components/rfq/quote-dialog";
import { RfqAccessDenied, RfqProjectNotFound } from "@/components/rfq/rfq-page-shell";
import { SendRfqDialog, type RfqSent } from "@/components/rfq/send-rfq-dialog";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { ClampedText } from "@/components/shared/clamped-text";
import { PageHeader, SectionHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { PO_PERMISSION_RESOURCE } from "@/lib/project-management-po-workflow";
import { requestRfqAwardApproval } from "@/lib/project-management-rfq-award-entries";
import { createPurchaseOrderForAward, type AwardGroup } from "@/lib/project-management-rfq-awards";
import { canCloseRfq, isRfqEnded, itemsWithoutOrder, wentToVendors } from "@/lib/project-management-rfq-closing";
import {
  awardGroups,
  checkAward,
  lowestChoices,
  vendorChoices,
  type AwardChoices,
  type ComparisonVendor,
} from "@/lib/project-management-rfq-comparison";
import { saveQuote } from "@/lib/project-management-rfq-entries";
import {
  awardedItems,
  awardedValue,
  awardsWithoutOrder,
  isAwardInApproval,
  purchaseOrdersOf,
  quoteTimeLeft,
  rfqItemRef,
} from "@/lib/project-management-rfq-register";
import { awardCautions, comparisonTerms, rankLabel } from "@/lib/project-management-rfq-terms";
import {
  RFQ_ACTIVITY_MODULE,
  RFQ_PERMISSION_RESOURCE,
  isTerminalRfqAwardStatus,
  rfqAwardRequiresApproval,
  type RfqAwardApproval,
} from "@/lib/project-management-rfq-workflow";
import { comparisonSheets } from "@/lib/project-management-rfq-workbook";
import { endedLine, formatMoment } from "@/lib/project-management-supply-deadline";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import type { RfqItem, RfqQuote } from "@/lib/rfq";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DetailData {
  /** Null when the RFQ no longer exists. */
  found: RfqWithQuotes | null;
  steps: WorkflowStep[];
  today: string;
}

async function loadDetail(projectId: string, rfqId: string): Promise<DetailData> {
  const [found, steps] = await Promise.all([loadRfq(projectId, rfqId), loadAwardSteps()]);
  return { found, steps, today: todayIso() };
}

interface VendorRow {
  id: string;
  name: string;
  quote: RfqQuote | undefined;
  /** Its place in the comparison, once its quote is in. */
  compared: ComparisonVendor | undefined;
  contact: VendorContact | undefined;
}

interface OrderRow {
  id: string;
  poNumber: string;
  status: string;
  vendorName: string;
  itemCount: number;
  amount: number;
}

type ItemRow = RfqItem & { id: string };

const NO_CHOICES: AwardChoices = {};

/** A dialog that is asked for by a click: the number makes each time a new one. */
type Asked =
  | { id: number; kind: "send"; isAgain: boolean; vendors: Array<{ id: string; name: string }> }
  | { id: number; kind: "quote"; vendor: VendorRow }
  | { id: number; kind: "award"; awards: AwardToConfirm[] }
  | { id: number; kind: "close" };

export default function RfqDetailPage() {
  const rfqId = String(useParams()?.rfqId ?? "");
  const search = useSearchParams();
  const mappingId = search?.get("project") ?? "";
  // A fresh page for each RFQ: the vendors chosen on one mean nothing on another.
  return (
    <RfqDetail
      key={`${mappingId}/${rfqId}`}
      mappingId={mappingId}
      rfqId={rfqId}
      // From "Save and send" on the new RFQ: the draft opens with the question who gets it.
      opensToSend={search?.get("send") === "1"}
    />
  );
}

function RfqDetail({ mappingId, rfqId, opensToSend }: { mappingId: string; rfqId: string; opensToSend: boolean }) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName, globalProjectName } =
    useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.rfqHref("register"), { fallbackLabel: "Back to the RFQ register" });

  const canView = can("View", RFQ_PERMISSION_RESOURCE);
  const canSend = can("Send", RFQ_PERMISSION_RESOURCE);
  const canEnterQuote = can("Enter Quote", RFQ_PERMISSION_RESOURCE);
  const canAward = can("Award", RFQ_PERMISSION_RESOURCE);
  const canClose = canAward || can("Delete", RFQ_PERMISSION_RESOURCE);
  const canOpenOrders = can("View", PO_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView && projectId ? `${projectId}/${rfqId}` : "",
    () => loadDetail(projectId, rfqId),
  );
  const found = data?.found ?? null;
  const rfq = found?.rfq;
  const comparison = found?.comparison;
  const isEnded = isRfqEnded(rfq?.status);

  const invited = useMemo(() => {
    if (!found) return [];
    const names = new Map(found.quotes.map((quote) => [quote.vendorId, quote.vendorName]));
    const ids = new Set([...found.rfq.vendorIds, ...found.quotes.map((quote) => quote.vendorId)]);
    return [...ids].map((id, index) => ({
      id,
      name: names.get(id) || found.rfq.vendorNames[index] || "Vendor",
    }));
  }, [found]);
  // Only to help reach the vendors: without vendor rights the page is the same, less the contacts.
  const { data: contacts } = useProjectData(invited.map((vendor) => vendor.id).join(","), () =>
    loadVendorContacts(invited),
  );

  const [shows, setShows] = useState<ComparisonShows>("rate");
  const [picked, setPicked] = useState<AwardChoices>(NO_CHOICES);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const [asked, setAsked] = useState<Asked | null>(null);
  const nextId = (asked?.id ?? 0) + 1;

  /** Requests on their way through approval, by RFQ item. */
  const waitingFor = useMemo(() => {
    const byItem = new Map<string, RfqAwardApproval>();
    for (const award of found?.awards.filter(isAwardInApproval) ?? []) {
      award.items.forEach((item) => byItem.set(item.rfqItemId, award));
    }
    return byItem;
  }, [found]);

  /** The choices that can still be made: not for an item ordered since, nor a vendor whose rate has gone. */
  const chosen = useMemo(() => {
    const result: Record<string, string> = {};
    for (const line of comparison?.lines ?? []) {
      if (line.item.poId) continue;
      const vendorId = picked[line.item.rfqItemId] ?? line.item.awardedVendorId ?? "";
      const position = comparison?.vendors.findIndex((vendor) => vendor.vendorId === vendorId) ?? -1;
      if (line.cells[position]) result[line.item.rfqItemId] = vendorId;
    }
    return result;
  }, [comparison, picked]);
  const groups = useMemo(
    () => (found ? awardGroups(found.rfq.items, found.quotes, chosen) : []),
    [found, chosen],
  );
  const chosenItems = groups.reduce((sum, group) => sum + group.items.length, 0);
  const chosenValue = groups.reduce(
    (sum, group) => sum + group.items.reduce((total, item) => total + item.amount, 0),
    0,
  );
  useUnsavedGuard(Object.keys(picked).length > 0 && chosenItems > 0 && !isEnded);

  const terms = useMemo(
    () => (comparison && data ? comparisonTerms(comparison, data.today) : []),
    [comparison, data],
  );

  const log = (action: string, details: Record<string, unknown>) => {
    if (!user || !rfq) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: RFQ_ACTIVITY_MODULE,
      action,
      recordId: rfq.id,
      recordRef: rfq.rfqNumber,
      details: { project: projectName, rfqNumber: rfq.rfqNumber, ...details },
    });
  };

  if (!isAuthLoading && !canView) {
    return <RfqAccessDenied title="RFQ" description="You do not have permission to view RFQs. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to see its RFQs." href="/project-management" />;
  }

  const header = (actions?: React.ReactNode) => (
    <PageHeader
      sticky
      title={rfq?.rfqNumber ?? "RFQ"}
      icon={FileSearch}
      breadcrumbs={[
        { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
        { label: "RFQ", href: context.rfqHref() },
      ]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
      badge={rfq ? <StatusBadge status={rfq.status} tone={pmStatusTone(rfq.status)} /> : undefined}
      actions={actions}
    />
  );

  const loadError =
    failed || error ? (
      <PmLoadError
        message={`The RFQ could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
        onRetry={failed ? retry : reload}
        retrying={isReloading}
      />
    ) : null;

  if (!data || !found || !rfq || !comparison) {
    return (
      <PmShell>
        {header()}
        <PmContent className="space-y-4">
          {loadError}
          {data ? (
            <PmStateCard
              icon={FileX2}
              title="This RFQ does not exist"
              text="It may have been deleted, or the link belongs to another project."
              action={
                <Button asChild>
                  <Link href={context.rfqHref("register")}>Open the register</Link>
                </Button>
              }
            />
          ) : loadError ? null : (
            <RegisterSkeleton rows={5} />
          )}
        </PmContent>
      </PmShell>
    );
  }

  const { quotes, awards, orders } = found;
  const { steps, today } = data;
  const needsApproval = rfqAwardRequiresApproval(rfq, steps);
  const firstStage = needsApproval ? (steps[0]?.name ?? "") : "";
  const open = itemsWithoutOrder(rfq.items);
  const lowest = comparison.vendors.find((vendor) => vendor.rank === 1);
  const timeLeft = comparison.awaiting.length ? quoteTimeLeft(rfq, today) : null;
  const indentsOf = (items: readonly RfqItem[]) => [
    ...new Set(items.map((item) => item.sourceIndentId).filter(Boolean)),
  ];
  const indentCount = indentsOf(rfq.items).length;
  const openIndents = indentsOf(open);
  /** Nobody is waited for any more once it has ended, or everything on it is ordered. */
  const isQuoting = !isEnded && open.length > 0;
  const orderHref = (poId: string) =>
    `/project-management/purchase-orders/${encodeURIComponent(poId)}?project=${encodeURIComponent(mappingId)}`;
  const printHref = (sheet: "enquiry" | "comparison") => `${context.rfqHref(`${rfq.id}/print`)}&sheet=${sheet}`;

  const vendorRows: VendorRow[] = invited.map((vendor) => ({
    ...vendor,
    quote: quotes.find((quote) => quote.vendorId === vendor.id),
    compared: comparison.vendors.find((entry) => entry.vendorId === vendor.id),
    contact: contacts?.find((contact) => contact.id === vendor.id),
  }));
  const orderRows: OrderRow[] = purchaseOrdersOf(rfq).map(({ poId, ...order }) => ({
    ...order,
    id: poId,
    poNumber: orders.get(poId)?.poNumber || "Purchase order",
    status: orders.get(poId)?.status ?? "",
  }));

  const withoutOrder = awardsWithoutOrder(awards, [rfq]);
  const sentBack = isEnded ? [] : awards.filter((award) => award.status === "Needs Correction");

  const choose = (rfqItemId: string, vendorId: string) =>
    setPicked((current) => ({ ...current, [rfqItemId]: vendorId }));
  /** Fills in every open item at once, leaving alone the ones already waiting for approval. */
  const chooseAll = (choices: AwardChoices) =>
    setPicked(
      Object.fromEntries(
        open.map(({ rfqItemId }) => [rfqItemId, waitingFor.has(rfqItemId) ? "" : (choices[rfqItemId] ?? "")]),
      ),
    );

  const askToAward = () => {
    const toConfirm = groups.map((group): AwardToConfirm => {
      const waiting = group.items.filter((item) => waitingFor.has(item.rfqItemId)).length;
      const warnings = awardCautions({ vendorId: group.vendorId, items: group.items, quotes, today });
      if (waiting) {
        warnings.push(
          `${waiting === 1 ? "1 item is" : `${waiting} items are`} already waiting for approval in another request. Only the one approved first gets a purchase order.`,
        );
      }
      return { group, warnings, isAboveLowest: checkAward(group.items, quotes).itemsAboveLowest > 0 };
    });
    setAsked({ id: nextId, kind: "award", awards: toConfirm });
  };

  const award = async (group: AwardGroup, note: string) => {
    if (!user) throw new Error("You have been signed out. Sign in again, then retry.");
    const amount = group.items.reduce((sum, item) => sum + item.amount, 0);
    const reference = { id: rfq.id, rfqNumber: rfq.rfqNumber, rfqDate: rfq.rfqDate };
    const actor = { id: user.id, name: user.name ?? "" };
    if (needsApproval) {
      const slNoOf = new Map(rfq.items.map((item) => [item.rfqItemId, item.boqSlNo]));
      const resolvers = approvalResolvers(projectId, amount);
      await requestRfqAwardApproval({
        globalProjectId: projectId,
        mappingId,
        rfq: reference,
        vendorId: group.vendorId,
        vendorName: group.vendorName,
        items: group.items.map((item) => ({ ...item, boqSlNo: slNoOf.get(item.rfqItemId) ?? "" })),
        quoteTerms: group.terms,
        // Kept with the request, so a reviewer can see it without the quotes as they were.
        lowestLandedCost: comparison.lowestLandedCost ?? undefined,
        note,
        steps,
        requestedBy: actor,
        ...resolvers,
      });
      const next = handover(firstStage, resolvers.assigned(), users);
      toast({
        title: next.hasNobody ? "Sent, but nobody is set to approve it" : "Award sent for approval",
        description: `${group.vendorName}: ${next.text}`,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    } else {
      const order = await createPurchaseOrderForAward({
        globalProjectId: projectId,
        projectMappingId: mappingId,
        projectManagementProjectName: projectName,
        globalProjectName,
        rfq: reference,
        group,
        actor,
      });
      toast({ title: "Draft purchase order created", description: `${order.poNumber} for ${group.vendorName}.` });
    }
    log(needsApproval ? "Request RFQ Award Approval" : "Award RFQ", {
      vendor: group.vendorName,
      items: group.items.length,
      totalAmount: amount,
    });
    const done = new Set(group.items.map((item) => item.rfqItemId));
    setPicked((current) => Object.fromEntries(Object.entries(current).filter(([rfqItemId]) => !done.has(rfqItemId))));
  };

  const finishSending = (outcome: RfqSent) => {
    toast({
      title: outcome.title,
      description: outcome.description,
      variant: outcome.needsAttention ? "destructive" : undefined,
    });
    log("Send RFQ", { vendorsEmailed: outcome.emailed });
    reload();
  };

  const toggle = (id: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const vendorColumns: PmListColumn<VendorRow>[] = [
    {
      header: "Vendor",
      mobile: "title",
      className: "min-w-[12rem]",
      cell: (vendor) => <span className="break-words font-medium">{vendor.name}</span>,
    },
    {
      header: "Quote",
      mobile: "aside",
      cell: (vendor) =>
        vendor.compared ? (
          <StatusBadge tone="success">Received</StatusBadge>
        ) : !wentToVendors(rfq) ? (
          <StatusBadge tone="neutral">{isEnded ? "Not asked" : "Not asked yet"}</StatusBadge>
        ) : !isQuoting ? (
          <StatusBadge tone="neutral">No quote</StatusBadge>
        ) : timeLeft?.isLate ? (
          <StatusBadge tone="danger">Late</StatusBadge>
        ) : (
          <StatusBadge tone="warning">Waiting</StatusBadge>
        ),
    },
    {
      header: "Position",
      className: "whitespace-nowrap",
      cell: (vendor) => (vendor.compared ? rankLabel(comparison, vendor.compared) : "—"),
    },
    {
      header: "Landed cost",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (vendor) => (vendor.compared ? formatRupees(vendor.compared.landedCost) : "—"),
    },
    {
      header: "Quote date",
      className: "hidden whitespace-nowrap xl:table-cell",
      cell: (vendor) => (vendor.compared ? formatIsoDate(vendor.quote?.submittedDate) : "—"),
    },
    {
      header: "Contact",
      className: "hidden 2xl:table-cell",
      cell: (vendor) => vendor.contact?.contactPerson || "—",
    },
    {
      header: "Phone",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (vendor) =>
        vendor.contact?.phone ? (
          <a href={`tel:${vendor.contact.phone.replace(/[^\d+]/g, "")}`} className="text-primary hover:underline">
            {vendor.contact.phone}
          </a>
        ) : (
          "—"
        ),
    },
    {
      header: "Email",
      className: "hidden xl:table-cell",
      cell: (vendor) =>
        vendor.contact?.email ? (
          <a
            href={`mailto:${vendor.contact.email}`}
            className="block max-w-[11rem] truncate text-primary hover:underline"
            title={vendor.contact.email}
          >
            {vendor.contact.email}
          </a>
        ) : (
          "—"
        ),
    },
    ...(canEnterQuote && !isEnded
      ? [
          {
            header: "Actions",
            className: ACTIONS_COLUMN,
            mobile: "footer" as const,
            cell: (vendor: VendorRow) => (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="sm:h-8"
                aria-label={`${vendor.compared ? "Edit" : "Enter"} the quote from ${vendor.name}`}
                onClick={() => setAsked({ id: nextId, kind: "quote", vendor })}
              >
                {vendor.compared ? (
                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <SquarePen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                {vendor.compared ? "Edit quote" : "Enter quote"}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const itemColumns: PmListColumn<ItemRow>[] = [
    { header: "BOQ SL No", className: "whitespace-nowrap", cell: (item) => rfqItemRef(item) },
    {
      header: "Description",
      mobile: "title",
      className: "min-w-[11rem]",
      cell: (item) => (
        <ClampedText text={item.description} lines={2} />
      ),
    },
    {
      header: "Quantity",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (item) => formatQuantity(item.qty),
    },
    { header: "Unit", cell: (item) => item.unit || "—" },
    {
      header: "Indent",
      className: "whitespace-nowrap",
      cell: (item) => item.sourceIndentNumber || "—",
    },
    {
      header: "Award",
      mobile: "aside",
      cell: (item) =>
        item.poId ? (
          <StatusBadge tone="success">Awarded</StatusBadge>
        ) : waitingFor.has(item.rfqItemId) ? (
          <StatusBadge tone="warning">In approval</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">Not awarded</StatusBadge>
        ),
    },
    {
      header: "Vendor",
      cell: (item) => {
        const name = item.poId ? item.awardedVendorName : waitingFor.get(item.rfqItemId)?.vendorName;
        return (
          <span className="block max-w-[10rem] truncate" title={name}>
            {name || "—"}
          </span>
        );
      },
    },
    {
      header: "Rate",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (item) => (item.poId ? formatRate(item.awardedRate) : "—"),
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (item) => (item.poId ? formatRupees(item.awardedAmount) : "—"),
    },
  ];

  const orderColumns: PmListColumn<OrderRow>[] = [
    {
      header: "PO No.",
      mobile: "title",
      className: "whitespace-nowrap",
      cell: (order) =>
        canOpenOrders ? (
          <Link href={orderHref(order.id)} className={`${CELL_LINK} font-medium`}>
            {order.poNumber}
          </Link>
        ) : (
          <span className="font-medium">{order.poNumber}</span>
        ),
    },
    { header: "Vendor", cell: (order) => order.vendorName },
    {
      header: "Items",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (order) => order.itemCount.toLocaleString("en-IN"),
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (order) => formatRupees(order.amount),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (order) =>
        order.status ? <StatusBadge status={order.status} tone={pmStatusTone(order.status)} /> : "—",
    },
  ];

  const requestColumns: PmListColumn<RfqAwardApproval>[] = [
    {
      header: "Items",
      className: "w-16",
      // On a phone the card's own "Show items" button does this.
      mobile: "omit",
      cell: (request) => {
        const isOpen = expandedIds.has(request.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the items and history of the award to ${request.vendorName}`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(request.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {request.items.length}
          </Button>
        );
      },
    },
    {
      header: "Vendor",
      mobile: "title",
      className: "min-w-[11rem]",
      cell: (request) => <span className="break-words font-medium">{request.vendorName}</span>,
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (request) => formatRupees(request.totalAmount),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (request) => <StatusBadge status={request.status} tone={pmStatusTone(request.status)} />,
    },
    {
      header: "Stage",
      className: "whitespace-nowrap",
      cell: (request) => {
        const step = isTerminalRfqAwardStatus(request.status) ? undefined : steps[request.currentStepIndex];
        return step ? (
          <Link
            href={context.rfqHref(`stage/${step.id}`)}
            className={CELL_LINK}
            onClick={(event) => event.stopPropagation()}
          >
            {step.name}
          </Link>
        ) : (
          "—"
        );
      },
    },
    {
      header: "With",
      cell: (request) => {
        if (isTerminalRfqAwardStatus(request.status)) return "—";
        const names = users.length ? assigneeNames(request.assignees, users) : "";
        const lines = users
          .filter((person) => request.assignees.includes(person.id))
          .map(personLine)
          .join("\n");
        return request.assignees.length ? (
          <span className="block max-w-[12rem] truncate" title={lines || undefined}>
            {names || "Somebody else"}
          </span>
        ) : (
          <span className="font-medium text-amber-800">Nobody set</span>
        );
      },
    },
    { header: "Requested by", cell: (request) => request.requestedByName || "—" },
    {
      header: "Requested on",
      className: "hidden whitespace-nowrap xl:table-cell",
      cell: (request) => formatMoment(request.createdAt),
    },
    {
      header: "Details",
      // Only for the phone's cards: the table opens a row from its first column.
      className: "hidden",
      mobile: "footer",
      cell: (request) => {
        const isOpen = expandedIds.has(request.id);
        return (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={isOpen}
            onClick={(event) => {
              event.stopPropagation();
              toggle(request.id);
            }}
          >
            {isOpen ? "Hide items" : `Show items (${request.items.length})`}
          </Button>
        );
      },
    },
  ];

  const canChoose = canAward && isQuoting && comparison.vendors.length > 0;

  return (
    <PmShell>
      {header(
        <>
          <Button asChild variant="outline" size="sm">
            <Link href={printHref("enquiry")} target="_blank">
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              {/* Short on a phone, so that the buttons share a line. */}
              <span className="sm:hidden">Print</span>
              <span className="hidden sm:inline">Print enquiry</span>
            </Link>
          </Button>
          {canSend && rfq.status === "Draft" ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setAsked({ id: nextId, kind: "send", isAgain: false, vendors: invited })}
            >
              <Send className="mr-2 h-4 w-4" aria-hidden="true" />
              Send to vendors
            </Button>
          ) : canSend && rfq.status === "Sent" && comparison.awaiting.length ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setAsked({
                  id: nextId,
                  kind: "send",
                  isAgain: true,
                  vendors: comparison.awaiting.map(({ vendorId, vendorName }) => ({ id: vendorId, name: vendorName })),
                })
              }
            >
              <Send className="mr-2 h-4 w-4" aria-hidden="true" />
              Remind vendors
            </Button>
          ) : null}
          {canClose && canCloseRfq(rfq) ? (
            // Not modal: its choice opens a dialog, which must not find the page still switched off.
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-[var(--control-h-sm,2.25rem)] w-[var(--control-h-sm,2.25rem)] sm:w-auto sm:px-3"
                  aria-label="More actions"
                >
                  <MoreHorizontal className="h-4 w-4 sm:mr-2" aria-hidden="true" />
                  <span className="hidden sm:inline">More</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="[&>[role=menuitem]]:min-h-10">
                <DropdownMenuItem className="text-rose-700" onSelect={() => setAsked({ id: nextId, kind: "close" })}>
                  <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                  Close RFQ
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </>,
      )}

      <PmContent className="space-y-5">
        {loadError}

        {isEnded ? (
          <Notice
            tone="ended"
            action={
              open.length && can("Add", RFQ_PERMISSION_RESOURCE) ? (
                <Button asChild variant="outline" size="sm" className="bg-card">
                  <Link
                    href={
                      openIndents.length === 1
                        ? `${context.rfqHref("new")}&indent=${encodeURIComponent(openIndents[0])}`
                        : context.rfqHref("new")
                    }
                  >
                    New RFQ
                  </Link>
                </Button>
              ) : null
            }
          >
            <span className="font-medium">
              {endedLine(rfq.status, rfq.closedByName, rfq.closedAt)}
              {rfq.closedReason ? ": " : ""}
            </span>
            <span className="whitespace-pre-wrap">{rfq.closedReason}</span>
            {open.length ? (
              <span className="mt-0.5 block">
                {open.length === 1 ? "1 item" : `${open.length} items`} without an order can go on another RFQ.
              </span>
            ) : null}
          </Notice>
        ) : null}
        {withoutOrder.map((request) => (
          <Notice
            key={request.id}
            action={
              can("Add", PO_PERMISSION_RESOURCE) ? (
                <Button asChild variant="outline" size="sm" className="bg-card">
                  <Link href={`/project-management/purchase-orders/new?project=${encodeURIComponent(mappingId)}`}>
                    New purchase order
                  </Link>
                </Button>
              ) : null
            }
          >
            The award to {request.vendorName} is approved, but no purchase order was made for it. Raise one and choose
            its items under “From RFQ quotes”.
          </Notice>
        ))}
        {sentBack.map((request) => {
          const last = [...request.actionLogs].reverse().find((entry) => entry.action === "Needs Correction");
          return (
            <Notice key={request.id}>
              {last?.userName || "A reviewer"} sent back the award to {request.vendorName}
              {last?.comment ? `: “${last.comment}”` : ". No comment was left; ask what should change."} Choose again
              below and send a new request.
            </Notice>
          );
        })}

        <DprStatStrip label="RFQ figures" columns={6}>
          <DprStat
            label="Items"
            value={rfq.items.length.toLocaleString("en-IN")}
            detail={indentCount ? `from ${indentCount} indent${indentCount === 1 ? "" : "s"}` : "from no indent"}
            accent="#7c3aed"
          />
          <DprStat
            label="Quotes in"
            value={`${comparison.vendors.length} of ${invited.length}`}
            detail={
              !comparison.awaiting.length
                ? "every vendor has quoted"
                : !wentToVendors(rfq)
                  ? "not sent to its vendors"
                  : `${isQuoting ? "waiting for " : ""}${
                      comparison.awaiting.length === 1
                        ? comparison.awaiting[0]?.vendorName
                        : `${comparison.awaiting.length} vendors`
                    }${isQuoting ? "" : " did not quote"}`
            }
            accent="#0284c7"
          />
          <DprStat
            label="Quotes due"
            value={formatIsoDate(rfq.dueDate)}
            detail={
              timeLeft ? (
                <span className={timeLeft.isLate ? "font-medium text-rose-700" : undefined}>{timeLeft.text}</span>
              ) : rfq.dueDate ? (
                "last date to quote"
              ) : (
                "no date set"
              )
            }
            accent="#d97706"
          />
          <DprStat
            label="Lowest landed cost"
            value={lowest ? formatRupees(lowest.landedCost) : "—"}
            detail={
              lowest ? (
                // A long name gives way, not what the figure leaves out.
                <span className="flex" title={lowest.vendorName}>
                  <span className="min-w-0 truncate">{lowest.vendorName}</span>
                  <span className="shrink-0 whitespace-pre">, without GST</span>
                </span>
              ) : (
                "no vendor has quoted every item"
              )
            }
            accent="#059669"
          />
          <DprStat
            label="At BOQ rates"
            value={comparison.boq.pricedItems ? formatRupees(comparison.boq.value) : "—"}
            detail={
              comparison.boq.isComplete
                ? "for the same items"
                : comparison.boq.pricedItems
                  ? `for ${comparison.boq.pricedItems} of ${rfq.items.length} items`
                  : "the BOQ has no rates for these items"
            }
            accent="#64748b"
          />
          <DprStat
            label="Awarded"
            value={formatRupees(awardedValue(rfq))}
            detail={`${awardedItems(rfq).length} of ${rfq.items.length} items`}
            accent="#7c3aed"
          />
        </DprStatStrip>

        <section>
          <SectionHeader
            title="Vendors"
            descriptionAs="info"
            description="Everybody asked to quote. Enter a quote as it comes in, or correct one: the comparison follows at once. An item left empty counts as not quoted."
          />
          <PmDataList
            dense
            rows={vendorRows}
            columns={vendorColumns}
            empty={
              <PmEmptyState
                icon={Users}
                title="No vendors on this RFQ"
                description="It was saved without any. Raise a new RFQ and choose who should quote."
              />
            }
          />
        </section>

        {comparison.vendors.length ? (
          <section>
            <SectionHeader
              title="Comparison"
              descriptionAs="info"
              description="Vendors are placed by landed cost, L1 being the lowest: rates less discount, plus packing, freight and insurance, without GST. Only a vendor who quoted every item gets a place, because a part quote is cheaper only by leaving something out."
              actions={
                <>
                  <div role="group" aria-label="Show" className="inline-flex rounded-md border border-border p-0.5">
                    {(["rate", "amount"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={shows === value}
                        onClick={() => setShows(value)}
                        className={cn(
                          "h-9 rounded px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-7",
                          shows === value
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {value === "rate" ? "Rates" : "Amounts"}
                      </button>
                    ))}
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`${printHref("comparison")}&shows=${shows}`} target="_blank">
                      <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                      Print
                    </Link>
                  </Button>
                  <WorkbookExportButton
                    filename={`${rfq.rfqNumber}-comparison`}
                    build={() => comparisonSheets(comparison)}
                  />
                </>
              }
            />
            <QuoteComparison
              comparison={comparison}
              terms={terms}
              shows={shows}
              chosen={chosen}
              awardCell={(line) => (
                <AwardCell
                  line={line}
                  vendors={comparison.vendors}
                  choice={chosen[line.item.rfqItemId] ?? ""}
                  waiting={waitingFor.get(line.item.rfqItemId)}
                  canAward={canAward && !isEnded}
                  disabled={isReloading}
                  onChoose={(vendorId) => choose(line.item.rfqItemId, vendorId)}
                />
              )}
            />

            {canChoose ? (
              <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-border/60 bg-card p-3.5 shadow-sm sm:px-4 lg:flex-row lg:items-center lg:justify-between">
                <p className="min-w-0 text-sm" aria-live="polite">
                  {chosenItems ? (
                    <>
                      <span className="font-semibold">
                        {chosenItems} of {open.length} item{open.length === 1 ? "" : "s"} chosen
                      </span>
                      , {formatRupees(chosenValue)} from {groups.length} vendor{groups.length === 1 ? "" : "s"}
                    </>
                  ) : (
                    "Choose a vendor for each item you want to award."
                  )}
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {chosenItems ? (
                    <Button type="button" variant="ghost" disabled={isReloading} onClick={() => chooseAll(NO_CHOICES)}>
                      Clear choices
                    </Button>
                  ) : null}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="outline" disabled={isReloading}>
                        <WandSparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                        Fill in
                        <ChevronDown className="ml-2 h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-w-[calc(100vw-2rem)]">
                      <DropdownMenuItem onSelect={() => chooseAll(lowestChoices(comparison))}>
                        The lowest rate for each item
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {comparison.vendors.map((vendor) => (
                        <DropdownMenuItem
                          key={vendor.vendorId}
                          onSelect={() => chooseAll(vendorChoices(comparison, vendor.vendorId))}
                        >
                          <span className="min-w-0 break-words">
                            {vendor.isComplete ? "Everything" : "What it quoted"} to {vendor.vendorName}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button type="button" disabled={!chosenItems || isReloading} onClick={askToAward}>
                    <Trophy className="mr-2 h-4 w-4" aria-hidden="true" />
                    {needsApproval ? "Send for approval" : "Award"}
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        <section>
          <SectionHeader
            title="Items"
            descriptionAs="info"
            description="Each item goes on one purchase order. When the rest is no longer needed from these vendors, More › Close RFQ ends the RFQ with a reason and frees the items without an order for another RFQ. It needs the right RFQ › Award or RFQ › Delete."
          />
          <PmDataList dense rows={rfq.items.map((item) => ({ ...item, id: item.rfqItemId }))} columns={itemColumns} />
        </section>

        {awards.length ? (
          <section>
            <SectionHeader title="Award requests" />
            <PmDataList
              dense
              className={ROW_DETAILS_FRAME}
              rows={awards}
              columns={requestColumns}
              onRowClick={(request) => toggle(request.id)}
              expandedIds={expandedIds}
              renderExpanded={(request) => (
                <AwardDetails award={request} rfqItems={rfq.items} quotes={quotes} users={users} now={loadedAt} />
              )}
            />
          </section>
        ) : null}

        {orderRows.length ? (
          <section>
            <SectionHeader title="Purchase orders" />
            <PmDataList dense rows={orderRows} columns={orderColumns} />
          </section>
        ) : null}

        {rfq.remarks ? (
          <section>
            <SectionHeader title="Remarks" />
            <p className="whitespace-pre-wrap break-words rounded-2xl border border-border/60 bg-card p-4 text-sm shadow-sm">
              {rfq.remarks}
            </p>
          </section>
        ) : null}
      </PmContent>

      {asked?.kind === "send" || (!asked && opensToSend && canSend && rfq.status === "Draft") ? (
        <SendRfqDialog
          key={asked?.id ?? 0}
          rfq={rfq}
          projectId={projectId}
          projectName={globalProjectName || projectName}
          vendors={asked?.vendors ?? invited}
          isAgain={asked?.isAgain}
          onSent={finishSending}
          onFailed={reload}
        />
      ) : asked?.kind === "quote" ? (
        <QuoteDialog
          key={asked.id}
          rfqNumber={rfq.rfqNumber}
          vendorName={asked.vendor.name}
          lines={comparison.lines}
          quote={asked.vendor.quote}
          onSave={async (input) => {
            const vendor = { id: asked.vendor.id, name: asked.vendor.name };
            try {
              await saveQuote({ projectId, rfqId: rfq.id, vendor, items: rfq.items, input });
            } catch (error) {
              // Most likely a lost connection, but the RFQ may also have been closed meanwhile.
              reload();
              throw error;
            }
            log(asked.vendor.compared ? "Edit Vendor Quote" : "Enter Vendor Quote", { vendor: vendor.name });
            toast({ title: "Quote saved", description: `The comparison now includes ${vendor.name}.` });
            reload();
          }}
        />
      ) : asked?.kind === "award" ? (
        <AwardDialog
          key={asked.id}
          rfqNumber={rfq.rfqNumber}
          awards={asked.awards}
          firstStage={firstStage}
          onAward={award}
          // After a failure too: most likely somebody else ordered an item first.
          onFinished={reload}
        />
      ) : asked?.kind === "close" ? (
        <CloseRfqDialog
          key={asked.id}
          projectId={projectId}
          projectName={projectName}
          rfq={rfq}
          rfqHref={context.rfqHref}
          onDone={reload}
        />
      ) : null}
    </PmShell>
  );
}

/** Something about this RFQ that waits for somebody to act, or that it has ended. */
function Notice({
  tone = "waiting",
  action,
  children,
}: {
  tone?: "waiting" | "ended";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const Icon = tone === "ended" ? Ban : AlertTriangle;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 text-sm",
        tone === "ended" ? "border-slate-200 bg-slate-50 text-slate-700" : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-[14rem] break-words">{children}</p>
      {action}
    </div>
  );
}
