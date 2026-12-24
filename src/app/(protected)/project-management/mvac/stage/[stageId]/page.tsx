"use client";

/**
 * An MVAC workflow stage: the certificates waiting at it, and the decision on each.
 *
 *   - **What was accepted is not entered here.** The accepted quantity of each item is written by the
 *     register's own dialog, which owns the balances; the action for it opens that dialog on the
 *     certificate.
 *   - **Rejecting is a verdict of the run, not a cancellation.** It takes the certificate off every
 *     desk, but the quantity it holds stays held until it is cancelled on the register.
 *
 * No permission is asked for beyond seeing the module: a certificate is here because the workflow
 * sent it, and being chosen for a stage is the right to act at it.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Timestamp, arrayUnion, doc } from "firebase/firestore";
import { GitMerge } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FLEXIBLE_COLUMN, PrintLink, WIDE_ONLY } from "@/components/jmc/record-table";
import { StageDesk, type StageDeskRow } from "@/components/jmc/stage-desk";
import { StageReviewDialog, type ReviewChoice } from "@/components/jmc/stage-review-dialog";
import { MvacAssign } from "@/components/mvac/mvac-assign";
import {
  MvacCertificateDetails,
  MvacCertificateDialog,
  mvacRunOf,
} from "@/components/mvac/mvac-certificate-details";
import { MvacLoadingState, MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail, useMvacRecords, useMvacRegister } from "@/components/mvac/mvac-shell";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { SupplyFilePicker, useSupplyUploads } from "@/components/project-management/supply-document-files";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { formatIsoDate } from "@/lib/iso-date";
import {
  actionPast,
  ownLastAction,
  readDate,
  readDue,
  readStageActions,
} from "@/lib/project-management-jmc-desk";
import { isMvacUnrecorded, mvacPlace } from "@/lib/project-management-mvac-dashboard";
import {
  PM_MVAC_PERMISSION_RESOURCE,
  PM_MVAC_RECORD_ACTION,
  PM_MVAC_WORKFLOW_ACTIONS,
  mvacDocumentHref,
  mvacPrintHref,
  mvacTabHref,
} from "@/lib/project-management-mvac-module";
import { supplyStage } from "@/lib/project-management-supply-ledger";
import {
  addUnitTotals,
  supplyTotalText,
  type SupplyRegisterRecord,
} from "@/lib/project-management-supply-register";
import { toNumber } from "@/lib/quantity-format";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";
import { WORKFLOW_APPROVE_ACTIONS } from "@/lib/workflow-run-position";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";

interface MvacDeskRow extends StageDeskRow {
  record: SupplyRegisterRecord;
}

const DEFINITION = supplyStage("mvac");

const itemCount = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "item" : "items"}`;

const COLUMNS: readonly PmListColumn<MvacDeskRow>[] = [
  {
    header: "MVAC No.",
    className: "whitespace-nowrap",
    mobile: "title",
    cell: ({ record }) => <span className="font-medium">{record.docNumber}</span>,
  },
  {
    header: "Acceptance",
    cell: ({ record }) =>
      !isMvacUnrecorded(mvacRunOf(record)) ? (
        <StatusBadge status={record.status} />
      ) : (
        <StatusBadge tone="warning">
          {record.status === "Partially Completed" ? "Partly recorded" : "Not recorded"}
        </StatusBadge>
      ),
  },
  {
    header: "Item",
    className: FLEXIBLE_COLUMN,
    mobile: "title",
    cell: ({ record }) => (
      <span className="line-clamp-2" title={record.itemLabel}>
        {record.itemLabel || "—"}
      </span>
    ),
  },
  {
    header: "Submitted",
    align: "right",
    cell: ({ record }) => (
      <span
        className="font-semibold tabular-nums sm:whitespace-nowrap"
        title={supplyTotalText(record.totals, "presentedQty")}
      >
        {supplyTotalText(record.totals, "presentedQty", 2)}
      </span>
    ),
  },
  {
    header: "Vendor",
    className: cn(WIDE_ONLY, "max-w-[14rem]"),
    cell: ({ record }) => (
      <span className="block truncate" title={record.vendorName}>
        {record.vendorName || "—"}
      </span>
    ),
  },
  { header: "MVAC date", className: "whitespace-nowrap", cell: ({ record }) => formatIsoDate(record.docDate) },
];

export default function MvacStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", PM_MVAC_PERMISSION_RESOURCE);
  const canRaise = can(DEFINITION.raiseAction, PM_MVAC_PERMISSION_RESOURCE);
  const canAssign = !isAuthLoading && can("Edit Settings", PM_MVAC_PERMISSION_RESOURCE);
  const project = useSupplyProject(mappingId);
  const register = useMvacRegister();
  const records = useMvacRecords();
  const { workflow, steps } = register;
  const back = useBackNavigation(mvacTabHref("", mappingId), { fallbackLabel: "Back to MVAC" });

  const [reviewing, setReviewing] = useState<SupplyRegisterRecord | null>(null);
  const [opened, setOpened] = useState<SupplyRegisterRecord | null>(null);
  const [assigning, setAssigning] = useState<SupplyRegisterRecord | null>(null);

  const userId = user?.id ?? "";
  const stageIndex = workflow.findIndex((step) => String(step.id) === stageId);
  const stage = stageIndex >= 0 ? workflow[stageIndex] : null;

  const { waiting, done } = useMemo(() => {
    const now = new Date();
    const rows = records.map((record): MvacDeskRow => {
      const run = mvacRunOf(record);
      const place = mvacPlace(run, steps);
      return {
        id: record.id,
        record,
        assignees: run.assignees ?? [],
        due: readDue(place.kind === "stage" ? run.deadline : null, now),
        raised: readDate(run.createdAt) ?? readDate(record.docDate),
        own: stage ? ownLastAction(run.history, stage.name, userId) : null,
      };
    });
    const here = rows.filter((row) => {
      const place = mvacPlace(mvacRunOf(row.record), steps);
      return place.kind === "stage" && place.index === stageIndex;
    });
    const mine = new Set(here.filter((row) => row.assignees.map(String).includes(userId)).map((row) => row.id));
    return { waiting: here, done: rows.filter((row) => row.own && !mine.has(row.id)) };
  }, [records, steps, stage, stageIndex, userId]);

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: "see MVAC certificates",
    purpose: "see the certificates waiting at its stages",
    skeleton: <MvacLoadingState />,
  });
  if (isAuthLoading || project.isResolving || (!gate && register.isLoading)) return <MvacLoadingState />;

  const loadError = register.loadError ? (
    <PmLoadError
      message={register.loadError}
      onRetry={() => void register.reload()}
      retrying={register.isRefreshing}
    />
  ) : null;

  const crumbs = mvacTrail(mappingId, project.projectName);

  if (gate || !register.isReady || !stage) {
    return (
      <MvacPageShell>
        <PageHeader
          title={stage?.name || "MVAC stage"}
          icon={GitMerge}
          breadcrumbs={crumbs}
          backHref={back.href}
          backLabel={back.label}
        />
        {gate ||
          loadError || (
            <PmStateCard
              icon={GitMerge}
              title="This stage is no longer in the workflow"
              text="It was removed from the approval workflow. The MVAC dashboard shows the stages there are now."
              action={
                <Button asChild variant="outline">
                  <Link href={mvacTabHref("", mappingId)}>Open MVAC</Link>
                </Button>
              }
            />
          )}
      </MvacPageShell>
    );
  }

  const hasActions = readStageActions(stage, PM_MVAC_WORKFLOW_ACTIONS).length > 0;

  return (
    <MvacPageShell>
      <StageDesk<MvacDeskRow>
        back={{ href: back.href, label: back.label }}
        crumbs={crumbs}
        stage={stage}
        stageIndex={stageIndex}
        steps={steps.map((step) => step.name)}
        raiseLabel="Create MVAC"
        nouns={{ one: "certificate", many: "certificates" }}
        log={{ href: mvacTabHref("documents", mappingId), label: "MVAC register" }}
        create={canRaise ? { href: mvacTabHref("new", mappingId), label: "Create an MVAC" } : undefined}
        userId={userId}
        people={users}
        waiting={waiting}
        done={done}
        columns={COLUMNS}
        searchText={({ record }) => record.searchText}
        searchPlaceholder="Search number, item, vendor"
        figure={(mine) => ({
          label: "Submitted, with you",
          value: supplyTotalText(addUnitTotals(mine.map((row) => row.record.totals)), "presentedQty", 2),
          detail: mine.length
            ? itemCount(mine.reduce((sum, row) => sum + row.record.items.length, 0))
            : undefined,
        })}
        onReview={hasActions ? ({ record }) => setReviewing(record) : undefined}
        onDetails={({ record }) => setOpened(record)}
        onAssign={canAssign ? ({ record }) => setAssigning(record) : undefined}
        rowExtra={({ record }) => (
          <PrintLink href={mvacPrintHref(mappingId, record.id)} label={`Print ${record.docNumber}`} />
        )}
        notice={loadError}
      />

      {reviewing ? (
        <MvacReview
          key={reviewing.id}
          record={reviewing}
          records={records}
          stage={stage}
          stageIndex={stageIndex}
          mappingId={mappingId}
          globalProjectId={project.globalProjectId}
          projectName={project.projectName}
          onClose={() => setReviewing(null)}
        />
      ) : null}
      {opened ? (
        <MvacCertificateDialog
          record={opened}
          records={records}
          steps={steps}
          people={users}
          mappingId={mappingId}
          onClose={() => setOpened(null)}
        />
      ) : null}
      {assigning ? (
        <MvacAssign
          key={assigning.id}
          records={[assigning]}
          globalProjectId={project.globalProjectId}
          projectName={project.projectName}
          onClose={() => setAssigning(null)}
        />
      ) : null}
    </MvacPageShell>
  );
}

/** The decision on one certificate, and the transaction that moves it on. */
function MvacReview({
  record,
  records,
  stage,
  stageIndex,
  mappingId,
  globalProjectId,
  projectName,
  onClose,
}: {
  record: SupplyRegisterRecord;
  records: readonly SupplyRegisterRecord[];
  stage: WorkflowStep;
  stageIndex: number;
  mappingId: string;
  globalProjectId: string;
  projectName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { workflow, steps, reload } = useMvacRegister();
  const uploads = useSupplyUploads(globalProjectId, "mvac");
  const isUnrecorded = isMvacUnrecorded(mvacRunOf(record));
  const nextStep = workflow[stageIndex + 1] as WorkflowStep | undefined;
  /** Set on the stage, in Settings: a file has to be attached with the decision. */
  const wantsFile = (stage as { upload?: unknown }).upload === "Required";

  const choices = readStageActions(stage, PM_MVAC_WORKFLOW_ACTIONS).flatMap(
    ({ name, requiresComment }): ReviewChoice[] => {
      if (name === PM_MVAC_RECORD_ACTION) {
        if (!isUnrecorded) return [];
        return [
          {
            name,
            opensForm: true,
            effect: can(DEFINITION.completeAction, PM_MVAC_PERMISSION_RESOURCE)
              ? "Opens the register to enter how much of each item was accepted. The certificate stays here."
              : "Opens the register, but entering quantities there needs the Sign right on MVAC. Ask an administrator for it.",
          },
        ];
      }
      if (WORKFLOW_APPROVE_ACTIONS.includes(name)) {
        const unrecorded = isUnrecorded
          ? " What was accepted is not recorded yet, and nothing can be billed until it is."
          : "";
        return [
          {
            name,
            requiresComment,
            effect: `${nextStep ? `Sends it on to ${nextStep.name}.` : "Ends its run: this is the last stage."}${unrecorded}`,
          },
        ];
      }
      if (name === "Reject") {
        return [
          {
            name,
            requiresComment,
            isStop: true,
            effect:
              "Takes it off every desk. It keeps holding its quantity until it is cancelled on the register.",
          },
        ];
      }
      return [
        {
          name,
          requiresComment,
          effect:
            "Notes what has to be put right and leaves it here. The quantities of a raised certificate cannot be changed: for that, reject it, cancel it and raise another.",
        },
      ];
    },
  );

  const decide = async (choice: ReviewChoice, comment: string) => {
    if (!user) return;
    if (choice.name === PM_MVAC_RECORD_ACTION) {
      router.push(mvacDocumentHref(mappingId, record.id, "decide"));
      return;
    }
    const isAdvance = WORKFLOW_APPROVE_ACTIONS.includes(choice.name);
    const sendTo = isAdvance ? nextStep : undefined;
    let files = 0;
    try {
      /* Both read other documents, which a transaction may not do once it has begun to write. */
      let assignees: string[] = [];
      let deadline: Timestamp | null = null;
      if (sendTo) {
        assignees = await getAssigneeForStep(sendTo, {
          projectId: globalProjectId,
          amount: record.items.reduce((sum, item) => sum + toNumber(item.presentedQty), 0),
        } as never);
        if (!assignees.length) {
          throw new Error(
            `No one is assigned to ${sendTo.name}. Set its people in Settings, under Approval workflow.`,
          );
        }
        deadline = Timestamp.fromDate(await calculateDeadline(new Date(), sendTo.tat));
      }
      const attachments = await uploads.sendAll({ id: user.id, name: user.name });
      files = attachments.length;

      const certificateRef = doc(db, "projects", globalProjectId, DEFINITION.headerCollection, record.id);
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(certificateRef);
        if (!snapshot.exists()) throw new Error("This certificate is no longer there.");
        const place = mvacPlace({ id: record.id, ...snapshot.data() }, steps);
        if (place.kind !== "stage" || place.index !== stageIndex) {
          throw new Error(
            "Somebody has already dealt with this certificate, so it is no longer at this stage. Close this and look at the list again.",
          );
        }
        const log: ActionLog = {
          action: choice.name,
          comment,
          userId: user.id,
          userName: user.name,
          timestamp: Timestamp.now(),
          stepName: stage.name,
          ...(attachments[0] ? { attachment: { name: attachments[0].name, url: attachments[0].url } } : {}),
        };
        const change: Record<string, unknown> = {
          history: arrayUnion(log),
          ...(attachments.length ? { attachments: arrayUnion(...attachments) } : {}),
        };
        if (sendTo) {
          Object.assign(change, {
            workflowStepId: sendTo.id,
            workflowStage: sendTo.name,
            workflowStatus: "In Progress",
            assignees,
            deadline,
          });
        } else if (isAdvance || choice.name === "Reject") {
          // The end of the run. What the register says of it stays as it is: the quantity accepted is
          // the register's business, not the workflow's.
          const verdict = isAdvance ? "Completed" : "Rejected";
          Object.assign(change, {
            workflowStepId: null,
            workflowStage: verdict,
            workflowStatus: verdict,
            assignees: [],
            deadline: null,
          });
        }
        // "Needs Correction" is only noted: the certificate stays with the same people.
        transaction.update(certificateRef, change);
      });
    } catch (error) {
      // Somebody else may have dealt with it: the list behind the dialog has to show that.
      void reload();
      throw error;
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: "Project Management",
      action: `MVAC ${choice.name}`,
      details: { project: projectName, docNumber: record.docNumber, step: stage.name, docId: record.id, files },
      recordId: record.id,
      recordRef: record.docNumber,
    });
    onClose();
    toast({
      title: `${record.docNumber} ${actionPast(choice.name)}`,
      description: sendTo
        ? `It is now with ${sendTo.name}.`
        : choice.name === "Reject"
          ? "To free the quantity it holds, cancel it on the register."
          : isAdvance && isUnrecorded
            ? "What was accepted is still to be recorded on the register."
            : undefined,
    });
    void reload();
  };

  return (
    <StageReviewDialog
      title={record.docNumber}
      description={record.itemLabel}
      choices={choices}
      renderFields={(_, isBusy) => (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">
            Files
            {wantsFile ? (
              <span className="text-rose-600" aria-hidden="true">
                {" "}
                *
              </span>
            ) : (
              <span className="font-normal text-muted-foreground"> (optional)</span>
            )}
          </p>
          {wantsFile ? (
            <p className="text-xs text-muted-foreground">{stage.name} needs a file with every decision.</p>
          ) : null}
          <SupplyFilePicker uploads={uploads} disabled={isBusy} />
        </div>
      )}
      fieldProblem={() =>
        uploads.hasRefused
          ? "Take the file that cannot be added off first."
          : wantsFile && !uploads.files.length
            ? `Add a file first: ${stage.name} needs one with every decision.`
            : ""
      }
      onConfirm={decide}
      isFilled={uploads.files.length > 0}
      onClose={onClose}
    >
      <MvacCertificateDetails record={record} records={records} steps={steps} people={users} />
    </StageReviewDialog>
  );
}
