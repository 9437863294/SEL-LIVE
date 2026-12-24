"use client";

/**
 * One stage of the manufacturing clearance approval: the clearances waiting at it and the actions it
 * allows. The last approval does what Approve on the MC register does: the quantity counts as
 * cleared, and can be called for inspection.
 *
 * The screen itself is `components/mc/approval-stage.tsx`; this says what a clearance request holds.
 */

import { useCallback, useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApprovalStage, type StageEffects } from "@/components/mc/approval-stage";
import { ClearanceDetails, isUndecided, linesToClear } from "@/components/mc/clearance-details";
import { DrawingLoadError } from "@/components/mc/drawing-concerns";
import { MC_GRADIENT } from "@/components/mc/mc-page-shell";
import { RegisterSkeleton, pageGate } from "@/components/mc/page-gate";
import { FactList } from "@/components/mc/register-parts";
import { checkDrawingsNow, useDrawingWatch } from "@/components/mc/use-drawing-check";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { loadMcApprovals } from "@/components/mc/use-mc-workspace";
import { useProjectLoad } from "@/components/mc/use-project-load";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import {
  drawingConcerns,
  drawingRefusal,
  drawingWarning,
  type DrawingCheck,
} from "@/lib/project-management-drawing-check";
import { actOnMcApproval } from "@/lib/project-management-mc-approval";
import { actOnMcClearance } from "@/lib/project-management-mc-entries";
import {
  buildMcRegister,
  stampDayText,
  unitTotalText,
  type McRegisterRecord,
} from "@/lib/project-management-mc-register";
import { loadMcWorkspace } from "@/lib/project-management-mc-service";
import {
  MC_CLEARANCE_APPROVAL_COLLECTION,
  canActOnMcApproval,
  mcApprovalsForStep,
  type McClearanceApproval,
} from "@/lib/project-management-mc-workflow";
import { PO_PERMISSION_RESOURCE, formatCurrency } from "@/lib/purchase-orders";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

const clearanceDay = (request: McClearanceApproval) =>
  request.clearedDate ? formatIsoDate(request.clearedDate) : "—";

/** On the phone's card always; in the table from these widths up. */
const FROM_WIDE = "whitespace-nowrap min-[640px]:max-[1535px]:hidden";
const FROM_FULL = "whitespace-nowrap min-[640px]:max-[1899px]:hidden";

const COLUMNS: readonly PmListColumn<McClearanceApproval>[] = [
  {
    header: "Vendor",
    cell: (request) => (
      <span className="block truncate sm:max-w-[10rem] min-[1700px]:max-w-[14rem]" title={request.vendorName || undefined}>
        {request.vendorName || "—"}
      </span>
    ),
  },
  // Each column that gives way on a narrower screen is under the row as well.
  { header: "Purchase order", className: FROM_WIDE, cell: (request) => request.poNumber || "—" },
  { header: "Clearance date", className: FROM_FULL, cell: clearanceDay },
  {
    header: "Requested by",
    className: FROM_FULL,
    cell: (request) => (
      <span className="block truncate sm:max-w-[9rem]" title={request.requestedByName || undefined}>
        {request.requestedByName || "—"}
      </span>
    ),
  },
];

const NO_RECORDS: McRegisterRecord[] = [];

/** `isDocument` is false for a request about one BOQ item, from before clearances had quantities. */
const effectsOf = (isDocument: boolean): StageEffects =>
  isDocument
    ? {
        approveLast:
          "is the last approval. The quantity counts as cleared, so the vendor may start making it and it can be called for inspection. It cannot be taken back here.",
        reject: "refuses the clearance. The quantity it holds goes back to the balance and can go on another clearance.",
        sendBack:
          "returns it to whoever submitted it, to be corrected and submitted again. The quantity it holds is free meanwhile.",
        approved: "Its quantity is cleared and can now be called for inspection.",
        rejected: "Its quantity is free again and can go on another clearance.",
      }
    : {
        approveLast:
          "marks the item cleared for manufacture. Before it can be called for inspection, its quantity has to be cleared on the MC register too.",
        reject: "refuses the request. The item stays uncleared until a new request is approved.",
        sendBack: "returns it to the first stage, marked as needing correction.",
        approved:
          "It is marked cleared for manufacture. Clear its quantity on the MC register too, so that it can be called for inspection.",
        rejected: "The item stays uncleared.",
      };

export default function McClearanceStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", MC_PERMISSION_RESOURCE);
  const back = useBackNavigation(context.mcHref(), { fallbackLabel: "Back to Manufacturing Clearance" });

  const read = useCallback(async () => {
    const [approvals, workspace] = await Promise.all([
      loadMcApprovals({ globalProjectId, mappingId }),
      loadMcWorkspace(globalProjectId),
    ]);
    return { ...approvals, workspace };
  }, [globalProjectId, mappingId]);
  const load = useProjectLoad(!isAuthLoading && canView ? globalProjectId : "", read);
  const workspace = load.data?.workspace ?? null;
  const records = useMemo(
    () => (workspace ? buildMcRegister(workspace.headers, workspace.items) : NO_RECORDS),
    [workspace],
  );
  const drawingWatch = useDrawingWatch(globalProjectId, records.some(isUndecided) ? workspace : null);
  const { openOf } = drawingWatch;

  const gate = pageGate({
    header: (
      <PageHeader
        title="Approval stage"
        icon={GitMerge}
        breadcrumbs={[
          { label: projectName || "Project" },
          { label: "Manufacturing Clearance", href: context.mcHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
    ),
    isAuthLoading,
    allowed: canView,
    permission: "view manufacturing clearances",
    project,
    purpose: "see the clearances waiting for approval",
    skeleton: <RegisterSkeleton rows={4} />,
  });
  if (gate) return gate;

  /** The clearance a request is about. */
  const recordOf = (request: McClearanceApproval) => records.find((record) => record.id === request.mcId);
  const isStaged = load.data?.route === "stages";
  /** What is known about its drawings from when the page was read. */
  const drawingsOf = (record: McRegisterRecord): DrawingCheck => ({
    level: drawingWatch.level,
    concerns: drawingConcerns(linesToClear(record), openOf),
    isUnread: Boolean(drawingWatch.error),
  });
  // Rates belong to the purchase orders: they are shown to who may see those, and to who decides by them.
  const canSeeValue = (request: McClearanceApproval) =>
    can("View", PO_PERMISSION_RESOURCE) || request.assignees.includes(user?.id ?? "");
  const factsOf = (request: McClearanceApproval) => {
    const record = recordOf(request);
    return [
      { label: "Vendor", value: request.vendorName || "—" },
      { label: "Purchase order", value: request.poNumber || "—" },
      ...(record ? [{ label: "Quantity", value: unitTotalText(record.totals) }] : []),
      ...(request.totalAmount && canSeeValue(request)
        ? [{ label: "Order value", value: formatCurrency(request.totalAmount) }]
        : []),
      { label: "Clearance date", value: clearanceDay(request) },
      { label: "Requested by", value: request.requestedByName || "—" },
    ];
  };

  return (
    <ApprovalStage
      key={`${globalProjectId}/${stageId}`}
      context={{
        globalProjectId,
        activityModule: context.activityModule,
        stageHref: (id) => context.mcHref(`stage/${id}`),
        hubHref: context.mcHref(),
        registerHref: context.mcHref("documents"),
      }}
      projectName={projectName}
      back={back}
      stageId={stageId}
      load={load}
      atStage={mcApprovalsForStep}
      mayAct={canActOnMcApproval}
      words={{
        module: "Manufacturing Clearance",
        stages: "Clearance approval",
        gradient: MC_GRADIENT,
        register: "MC register",
        noun: "clearance",
        number: "MC no.",
        logged: "MC Clearance",
        brief: "Check the items, their quantities and the vendor, then choose an action.",
        afterLast: "The quantity is cleared",
        empty: isStaged
          ? "A clearance comes here once it is submitted and every stage before this one has approved it."
          : "Clearances are decided on the MC register, so nothing new comes here. That is chosen under Settings, Approval workflow.",
      }}
      isDocument={(request) => Boolean(request.mcId)}
      numberOf={(request) => request.mcNumber || (request.boqSlNo ? `Item ${request.boqSlNo}` : "")}
      effectsOf={effectsOf}
      assigning={{
        collection: MC_CLEARANCE_APPROVAL_COLLECTION,
        mayAssign: can("Edit Settings", MC_PERMISSION_RESOURCE),
      }}
      notice={<DrawingLoadError watch={drawingWatch} action="approved" />}
      columns={COLUMNS}
      facts={factsOf}
      warnings={(request) => {
        const record = recordOf(request);
        return record ? drawingsOf(record).concerns.map((concern) => `${concern.item}: ${concern.text}`) : [];
      }}
      checkApproval={async (request, isLast) => {
        const record = recordOf(request);
        // The stages before the last only pass it on: they are shown the drawings, not held up by them.
        if (!record || !isLast) return;
        const found = await checkDrawingsNow(globalProjectId, linesToClear(record));
        const refusal = drawingRefusal(found);
        const isNews = drawingWarning(found) !== "" && drawingWarning(found) !== drawingWarning(drawingsOf(record));
        if (refusal || isNews) drawingWatch.reload();
        if (refusal) throw new Error(refusal);
        if (isNews) throw new Error("The drawings have changed since this page was read. Read the question again, then approve.");
      }}
      details={(request) => {
        const record = recordOf(request);
        return record && workspace ? (
          <ClearanceDetails record={record} workspace={workspace} openOf={openOf} />
        ) : (
          <FactList
            facts={[
              { label: "Requested on", value: stampDayText(request.createdAt) },
              { label: "Item", value: request.description, wide: true },
              { label: "Remarks", value: request.remarks?.trim(), wide: true },
            ]}
          />
        );
      }}
      onAct={async (request, { resolvers, ...input }) => {
        if (request.mcId) return actOnMcApproval({ globalProjectId, request, resolvers, ...input });
        const { status, cleared } = await actOnMcClearance({
          globalProjectId,
          approvalId: request.id,
          ...input,
          ...resolvers,
        });
        const outcome = cleared
          ? ({ kind: "approved" } as const)
          : status === "Rejected"
            ? ({ kind: "rejected" } as const)
            : { kind: "next" as const, index: input.action === "Approve" ? request.currentStepIndex + 1 : 0 };
        return { outcome, itemsPending: false };
      }}
    />
  );
}
