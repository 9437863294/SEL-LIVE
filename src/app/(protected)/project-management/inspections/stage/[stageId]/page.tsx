"use client";

/**
 * One stage of the inspection result approval: the results waiting at it and the actions it allows.
 * The last approval does what recording a result on the register does at once elsewhere: what was
 * accepted counts, and can go on to its MDCC.
 *
 * The screen itself is `components/mc/approval-stage.tsx`; this says what a result request holds.
 * What a reviewer has to notice (material rejected, punch items open) comes from
 * `inspectionResultConcerns`, so the list and the question cannot say different things.
 */

import { useCallback, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { AlertTriangle, GitMerge } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { shownCallFile } from "@/components/inspection/call-files";
import { INSPECTION_GRADIENT } from "@/components/inspection/inspection-page-shell";
import { ProposedResult } from "@/components/inspection/proposed-result";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import { loadResultApprovals } from "@/components/inspection/use-inspection-workspace";
import { ApprovalStage, type StageEffects } from "@/components/mc/approval-stage";
import { RegisterSkeleton, pageGate } from "@/components/mc/page-gate";
import { FactList } from "@/components/mc/register-parts";
import { useProjectLoad } from "@/components/mc/use-project-load";
import {
  FileFamilyIcon,
  MdlFileDialog,
  type ShownFile,
} from "@/components/project-management/mdl-file-preview";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import { isRequestOpen } from "@/lib/project-management-decision-stages";
import { actOnResultApproval } from "@/lib/project-management-inspection-approval";
import { actOnInspectionResult } from "@/lib/project-management-inspection-entries";
import { readCalls } from "@/lib/project-management-inspection-records";
import { callFiles, punchText, type CallFile } from "@/lib/project-management-inspection-register";
import {
  INSPECTION_RESULT_APPROVAL_COLLECTION,
  canActOnInspectionApproval,
  inspectionApprovalsForStep,
  inspectionResultConcerns,
  type InspectionResultApproval,
} from "@/lib/project-management-inspection-workflow";
import { plural, stampDayText, sumByUnit, unitTotalText } from "@/lib/project-management-mc-register";
import { PO_PERMISSION_RESOURCE, formatCurrency } from "@/lib/purchase-orders";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";
import { cn } from "@/lib/utils";

/** What the lines come to, by unit; one figure without a unit on a request about one BOQ item. */
function quantityOf(request: InspectionResultApproval, which: "offered" | "accepted" | "rejected"): string {
  if (!request.results) {
    const qty = { offered: request.qtyOffered, accepted: request.qtyAccepted, rejected: request.qtyRejected }[which];
    return formatQuantity(toNumber(qty));
  }
  return unitTotalText(
    sumByUnit(
      request.results.map((line) => {
        const offered = toNumber(line.offeredQty);
        const accepted = toNumber(line.acceptedQty);
        return { unit: line.unit, qty: { offered, accepted, rejected: offered - accepted }[which] };
      }),
    ),
  );
}

const COLUMNS: readonly PmListColumn<InspectionResultApproval>[] = [
  {
    header: "Result",
    cell: (request) => <StatusBadge status={request.result} tone={pmStatusTone(request.result)} />,
  },
  {
    header: "Offered",
    align: "right",
    className: "tabular-nums",
    cell: (request) => quantityOf(request, "offered"),
  },
  {
    header: "Accepted",
    align: "right",
    className: "font-semibold tabular-nums",
    cell: (request) => quantityOf(request, "accepted"),
  },
  {
    header: "Rejected",
    align: "right",
    className: "tabular-nums",
    cell: (request) => (
      <span className={cn(toNumber(request.qtyRejected) > 0 && "font-semibold text-rose-700")}>
        {quantityOf(request, "rejected")}
      </span>
    ),
  },
  {
    header: "To check",
    className: "whitespace-nowrap",
    cell: (request) => {
      const concerns = inspectionResultConcerns(request);
      return concerns.length ? (
        <span className="inline-flex items-center gap-1 font-medium text-amber-800" title={concerns.join(", ")}>
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {plural(concerns.length, "point")}
        </span>
      ) : (
        "Nothing"
      );
    },
  },
  {
    header: "Inspector",
    cell: (request) => (
      <span className="block truncate sm:max-w-[9rem]" title={request.inspectorName || undefined}>
        {request.inspectorName || "—"}
      </span>
    ),
  },
];

/** `isDocument` is false for a request about one BOQ item, from before calls had quantities. */
const effectsOf = (isDocument: boolean): StageEffects =>
  isDocument
    ? {
        approveLast:
          "is the last approval. The result is recorded: what was accepted can go on to its MDCC, and what was rejected goes back to the balance to be offered again. It cannot be taken back here.",
        reject:
          "refuses the result. Nothing is recorded: the lines wait for a new result, and the material counts as neither accepted nor rejected.",
        sendBack: "returns it to whoever recorded it, to be corrected and sent again from the first stage.",
        approved: "Its result is recorded, and what was accepted can go on to its MDCC.",
        rejected: "Its lines wait for a new result.",
      }
    : {
        approveLast:
          "records the result on the item. Before it can go on an MDCC, what was accepted has to be recorded on an inspection call too.",
        reject: "refuses the result. The inspection stays open until a result is approved; it is not recorded as failed.",
        sendBack: "returns it to the first stage, marked as needing correction.",
        approved:
          "Its result is recorded. Record what was accepted on an inspection call too, so that it can go on an MDCC.",
        rejected: "The inspection stays open until a result is approved.",
      };

function FileButton({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-11 max-w-full items-center gap-2 rounded-md border border-border/60 bg-card px-3 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:max-w-sm"
    >
      <FileFamilyIcon name={name} className="shrink-0 text-violet-700" />
      <span className="min-w-0 truncate" title={name}>
        {name}
      </span>
    </button>
  );
}

/** Drawn twice, in the card and under the row: nothing in it has state or an `id`. */
function ResultDetails({
  request,
  files,
  onOpenReport,
}: {
  request: InspectionResultApproval;
  /** The reports and photographs on its call now. */
  files: readonly CallFile[];
  onOpenReport: (file: ShownFile) => void;
}) {
  const concerns = inspectionResultConcerns(request);
  const punchItems = request.punchItems ?? [];
  const reportName = request.reportFileName || "Inspection report";
  return (
    <>
      <FactList
        facts={[
          { label: "Vendor", value: request.vendorName },
          { label: "Purchase order", value: request.poNumber },
          { label: "Inspected on", value: request.inspectionDate ? formatIsoDate(request.inspectionDate) : "" },
          { label: "Recorded by", value: request.requestedByName },
          { label: "Sent on", value: stampDayText(request.createdAt) },
          { label: "Item", value: request.results ? "" : request.description, wide: true },
          { label: "Remarks", value: request.remarks?.trim(), wide: true },
          { label: "Serial numbers", value: (request.serials ?? []).join(", "), wide: true },
        ]}
      />
      {concerns.length ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-medium">Check before approving</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {concerns.map((concern) => (
              <li key={concern}>{concern}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <ProposedResult request={request} />
      {punchItems.length && !request.results ? (
        <section className="space-y-1">
          <h3 className="text-xs font-semibold text-muted-foreground">Punch items</h3>
          <ul className="space-y-1 text-sm">
            {punchItems.map((punch) => (
              <li key={punch.punchId} className="break-words">
                {punchText(punch)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {files.length ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.documentId} className="min-w-0 max-w-full">
              <FileButton
                name={file.fileName}
                onOpen={() => onOpenReport(shownCallFile(file, request.callNumber ?? ""))}
              />
            </li>
          ))}
        </ul>
      ) : request.reportFileUrl ? (
        <FileButton
          name={reportName}
          onOpen={() =>
            onOpenReport({
              name: reportName,
              url: request.reportFileUrl ?? "",
              path: "",
              caption: request.boqSlNo ? `Item ${request.boqSlNo}` : request.description,
            })
          }
        />
      ) : (
        <p className="text-sm text-muted-foreground">No report or photo was attached.</p>
      )}
    </>
  );
}

export default function InspectionResultStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", INSPECTION_PERMISSION_RESOURCE);
  const back = useBackNavigation(context.inspectionHref(), { fallbackLabel: "Back to Inspections" });
  const [report, setReport] = useState<ShownFile | null>(null);

  const read = useCallback(async () => {
    const approvals = await loadResultApprovals({ globalProjectId, mappingId });
    const calls = await readCalls(
      globalProjectId,
      approvals.requests.flatMap((request) => (isRequestOpen(request) ? (request.callId ?? []) : [])),
    );
    return { ...approvals, calls };
  }, [globalProjectId, mappingId]);
  const load = useProjectLoad(!isAuthLoading && canView ? globalProjectId : "", read);

  const gate = pageGate({
    header: (
      <PageHeader
        title="Approval stage"
        icon={GitMerge}
        breadcrumbs={[{ label: projectName || "Project" }, { label: "Inspections", href: context.inspectionHref() }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
    ),
    isAuthLoading,
    allowed: canView,
    permission: "view inspection calls",
    project,
    purpose: "see the inspection results waiting for approval",
    skeleton: <RegisterSkeleton rows={4} />,
  });
  if (gate) return gate;

  const isStaged = load.data?.route === "stages";
  // Rates belong to the purchase orders: they are shown to who may see those, and to who decides by them.
  const canSeeValue = (request: InspectionResultApproval) =>
    can("View", PO_PERMISSION_RESOURCE) || request.assignees.includes(user?.id ?? "");
  const factsOf = (request: InspectionResultApproval) => [
    { label: "Offered", value: quantityOf(request, "offered") },
    { label: "Accepted", value: quantityOf(request, "accepted") },
    { label: "Rejected", value: quantityOf(request, "rejected") },
    ...(request.totalAmount && canSeeValue(request)
      ? [{ label: "Accepted at the order's rates", value: formatCurrency(request.totalAmount) }]
      : []),
    ...(request.vendorName ? [{ label: "Vendor", value: request.vendorName }] : []),
    { label: "Purchase order", value: request.poNumber || "—" },
    { label: "Inspector", value: request.inspectorName || "—" },
  ];

  return (
    <>
      <ApprovalStage
        key={`${globalProjectId}/${stageId}`}
        context={{
          globalProjectId,
          activityModule: context.activityModule,
          stageHref: (id) => context.inspectionHref(`stage/${id}`),
          hubHref: context.inspectionHref(),
          registerHref: context.inspectionHref("calls"),
        }}
        projectName={projectName}
        back={back}
        stageId={stageId}
        load={load}
        atStage={inspectionApprovalsForStep}
        mayAct={canActOnInspectionApproval}
        words={{
          module: "Inspections",
          stages: "Result approval",
          gradient: INSPECTION_GRADIENT,
          register: "Inspection register",
          noun: "inspection result",
          number: "Call no.",
          logged: "Inspection Result",
          brief: "Read the report, compare what was accepted with what was offered, then choose an action.",
          afterLast: "The result is recorded",
          empty: isStaged
            ? "A result that accepts something comes here once it is recorded and every stage before this one has approved it."
            : "Results take effect as soon as they are recorded on the inspection register, so nothing new comes here. That is chosen under Settings, Approval workflow.",
        }}
        isDocument={(request) => Boolean(request.callId)}
        numberOf={(request) => request.callNumber || (request.boqSlNo ? `Item ${request.boqSlNo}` : "")}
        recordIdOf={(request) => request.callId || request.id}
        effectsOf={effectsOf}
        assigning={{
          collection: INSPECTION_RESULT_APPROVAL_COLLECTION,
          mayAssign: can("Edit Settings", INSPECTION_PERMISSION_RESOURCE),
        }}
        columns={COLUMNS}
        facts={factsOf}
        warnings={inspectionResultConcerns}
        logDetails={(request) => ({ result: request.result })}
        details={(request) => (
          <ResultDetails
            request={request}
            files={callFiles(load.data?.calls.get(request.callId ?? ""))}
            onOpenReport={setReport}
          />
        )}
        onAct={async (request, { resolvers, ...input }) => {
          if (request.callId) return actOnResultApproval({ globalProjectId, request, resolvers, ...input });
          const { status, recorded } = await actOnInspectionResult({
            globalProjectId,
            approvalId: request.id,
            ...input,
            ...resolvers,
          });
          const outcome = recorded
            ? ({ kind: "approved" } as const)
            : status === "Rejected"
              ? ({ kind: "rejected" } as const)
              : { kind: "next" as const, index: input.action === "Approve" ? request.currentStepIndex + 1 : 0 };
          return { outcome, itemsPending: false };
        }}
      />
      <MdlFileDialog file={report} onClose={() => setReport(null)} />
    </>
  );
}
