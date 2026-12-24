"use client";

/**
 * A JMC workflow stage: the JMCs waiting at it, and the decision on each.
 *
 *   - **Approving does not certify.** It sends the JMC to the next stage's people, or ends its run at
 *     the last one. What the client agreed to is entered with "Update Certified Qty", which opens a
 *     form of its own and leaves the JMC here; the review says so when the last chance for it goes by.
 *   - Ending the run at the last stage with items nobody certified asks first, and says what follows.
 *   - Rejecting ends the run. Anything else is noted on the JMC, which stays with the same people.
 *
 * No permission is asked for beyond seeing the module: a JMC is here because the workflow sent it, and
 * being chosen for a stage is the right to act at it.
 */

import { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { format, subDays } from "date-fns";
import { Timestamp, arrayUnion, doc } from "firebase/firestore";
import { GitMerge } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { UpdateCertifiedQtyDialog } from "@/components/billing-recon/UpdateCertifiedQtyDialog";
import ViewJmcEntryDialog from "@/components/billing-recon/ViewJmcEntryDialog";
import { JmcAssign } from "@/components/jmc/jmc-assign";
import { JmcCertificateDetails, JmcCertificateDialog } from "@/components/jmc/jmc-certificate-details";
import {
  JmcAccessDenied,
  JmcLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { FLEXIBLE_COLUMN, NUMBER_COLUMN, PrintLink, WIDE_ONLY } from "@/components/jmc/record-table";
import { StageDesk, type StageDeskRow } from "@/components/jmc/stage-desk";
import { StageReviewDialog, type ReviewChoice } from "@/components/jmc/stage-review-dialog";
import { useJmcEntryData } from "@/components/jmc/use-jmc-entry-data";
import { jmcTrail, useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { todayIso } from "@/lib/iso-date";
import { jmcSlugify } from "@/lib/jmc-module";
import { JMC_APPROVE_ACTIONS, formatJmcAmount, jmcPlace } from "@/lib/project-management-jmc-dashboard";
import {
  actionPast,
  formatDay,
  ownLastAction,
  readDue,
  readStageActions,
  readableFailure,
} from "@/lib/project-management-jmc-desk";
import {
  JMC_CERTIFY_ACTION as CERTIFY,
  jmcMoney,
  jmcPrintHref,
  jmcRecords,
  jmcScopeText,
  type JmcRecord,
} from "@/lib/project-management-jmc-register";
import type { ActionLog, BoqItem, JmcEntry, JmcItem, WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";

interface JmcDeskRow extends StageDeskRow {
  record: JmcRecord;
}

/** "Verify", which older workflows offer, opens the items first; it is recorded as "Verified". */
const VERIFIED = "Verified";
const correctsItems = (action: string): boolean => action.toLowerCase().includes("verify");

/** A form that an action opens in place of the review. */
interface OpenForm {
  kind: "certify" | "verify";
  record: JmcRecord;
}

interface Decision {
  action: string;
  comment: string;
  /** The items as corrected on the way. */
  items?: JmcItem[];
  /** The day it was done, where the stage asks for it; otherwise it is done now. */
  on?: Date;
}

const uncertifiedOf = (record: JmcRecord): number =>
  record.lines.filter((line) => line.certifiedQty === null).length;

const certifies = (step: WorkflowStep): boolean =>
  readStageActions(step).some(({ name }) => name === CERTIFY);

/** "None of its 5 items has a certified quantity yet", or how many have none. */
const uncertifiedText = (record: JmcRecord): string => {
  const count = uncertifiedOf(record);
  const items = record.lines.length;
  if (items === 1) return "Its item has no certified quantity yet";
  return count === items
    ? `None of its ${items} items has a certified quantity yet`
    : `${count} of its ${items} items ${count === 1 ? "has" : "have"} no certified quantity yet`;
};

const COLUMNS: readonly PmListColumn<JmcDeskRow>[] = [
  {
    header: "JMC No.",
    className: NUMBER_COLUMN,
    mobile: "title",
    cell: ({ record }) => <span className="font-medium">{record.jmcNo || "—"}</span>,
  },
  { header: "Status", cell: ({ record }) => <StatusBadge status={record.status} /> },
  {
    header: "JMC date",
    className: "whitespace-nowrap",
    cell: ({ record }) => <span className="tabular-nums">{formatDay(record.date)}</span>,
  },
  {
    header: "Scope",
    className: FLEXIBLE_COLUMN,
    cell: ({ record }) => {
      const scopes = [...new Set(record.lines.map(jmcScopeText))].join("; ");
      return (
        <span className="block truncate" title={scopes}>
          {scopes || "—"}
        </span>
      );
    },
  },
  {
    header: "Items",
    align: "right",
    className: WIDE_ONLY,
    cell: ({ record }) => <span className="tabular-nums">{record.lines.length.toLocaleString("en-IN")}</span>,
  },
  {
    header: "JMC value",
    align: "right",
    className: "whitespace-nowrap",
    cell: ({ record }) => <span className="font-semibold tabular-nums">{jmcMoney(record.value)}</span>,
  },
  {
    header: "Certified value",
    align: "right",
    className: "whitespace-nowrap",
    cell: ({ record }) =>
      record.lines.length && uncertifiedOf(record) === record.lines.length ? (
        "Not yet"
      ) : (
        <span className="tabular-nums">{jmcMoney(record.certified)}</span>
      ),
  },
  {
    header: "Raised by",
    className: cn(WIDE_ONLY, "max-w-[12rem]"),
    cell: ({ record }) => (
      <span className="block truncate" title={record.raisedBy}>
        {record.raisedBy || "—"}
      </span>
    ),
  },
];

export default function JmcStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementJmcContext(mappingId);
  const canView = !isAuthLoading && can("View", context.permissionResource);
  const canCreate = !isAuthLoading && can("Create JMC Entry", context.permissionResource);
  const canAssign = !isAuthLoading && can("Edit Settings", context.permissionResource);
  const back = useBackNavigation(context.jmcHref(), { fallbackLabel: "Back to JMC" });

  const register = useJmcRegister();
  const { workflow, steps, entries, project } = register;
  const [reviewing, setReviewing] = useState<JmcRecord | null>(null);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [openedId, setOpenedId] = useState("");
  const [assigning, setAssigning] = useState<JmcRecord | null>(null);
  /** The JMC about to end its run with items nobody certified, while that is being asked. */
  const [ending, setEnding] = useState<JmcRecord | null>(null);
  const answerRef = useRef<(goesOn: boolean) => void>(() => undefined);
  // The BOQ quantities are shown beside the items somebody is correcting, so it is read only for that.
  const { data: boq } = useJmcEntryData(form?.kind === "verify" ? context.globalProjectId : "");

  const userId = user?.id ?? "";
  const stageIndex = workflow.findIndex((step) => String(step.id) === stageId);
  const stage = stageIndex >= 0 ? workflow[stageIndex] : null;

  const records = useMemo(() => jmcRecords(entries, steps), [entries, steps]);
  const { waiting, done } = useMemo(() => {
    const now = new Date();
    const rows = records.map(
      (record): JmcDeskRow => ({
        id: record.id,
        record,
        assignees: record.entry.assignees ?? [],
        due: readDue(record.deadline, now),
        raised: record.raisedAt ?? record.date,
        own: stage ? ownLastAction(record.entry.history, stage.name, userId) : null,
      }),
    );
    const here = rows.filter(({ record: { place } }) => place.kind === "stage" && place.index === stageIndex);
    const mine = new Set(here.filter((row) => row.assignees.map(String).includes(userId)).map((row) => row.id));
    return { waiting: here, done: rows.filter((row) => row.own && !mine.has(row.id)) };
  }, [records, stage, stageIndex, userId]);

  /** Whether to go on: at once, or after asking when this ends its run with items nobody certified. */
  const mayGoOn = (record: JmcRecord, action: string): Promise<boolean> => {
    const isEnd = JMC_APPROVE_ACTIONS.includes(action) && stageIndex === workflow.length - 1;
    if (!isEnd || !uncertifiedOf(record)) return Promise.resolve(true);
    return new Promise((resolve) => {
      answerRef.current = resolve;
      setEnding(record);
    });
  };
  const answerEnding = (goesOn: boolean) => {
    setEnding(null);
    answerRef.current(goesOn);
  };

  /** Records a decision and sends the JMC where it leads; throws with the reason when it cannot. */
  const decide = async (record: JmcRecord, { action, comment, items, on }: Decision) => {
    if (!user || !stage) return;
    const isAdvance = JMC_APPROVE_ACTIONS.includes(action);
    const sendTo = isAdvance ? (workflow[stageIndex + 1] as WorkflowStep | undefined) : undefined;
    try {
      /* Both read other documents, which a transaction may not do once it has begun to write. */
      let assignees: string[] = [];
      let deadline: Timestamp | null = null;
      if (sendTo) {
        const { projectId } = record.entry as { projectId?: unknown };
        assignees = await getAssigneeForStep(sendTo, {
          projectId: String(projectId || context.globalProjectId),
        });
        if (!assignees.length) {
          throw new Error(
            `No one is assigned to ${sendTo.name}. Set its people in Settings, under Approval workflow.`,
          );
        }
        deadline = Timestamp.fromDate(await calculateDeadline(new Date(), sendTo.tat));
      }

      const entryRef = doc(db, "projects", context.globalProjectId, "jmcEntries", record.id);
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(entryRef);
        if (!snapshot.exists()) throw new Error("This JMC is no longer there.");
        const stored = snapshot.data();
        const place = jmcPlace({ ...stored, id: record.id }, steps);
        if (place.kind !== "stage" || place.index !== stageIndex) {
          throw new Error(
            "Somebody has already dealt with this JMC, so it is no longer at this stage. Close this and look at the list again.",
          );
        }
        const log: ActionLog = {
          action,
          comment,
          userId: user.id,
          userName: user.name,
          timestamp: on ? Timestamp.fromDate(on) : Timestamp.now(),
          stepName: stage.name,
        };
        const change: Record<string, unknown> = {
          history: arrayUnion(log),
          version: (Number(stored.version) || 0) + 1,
        };
        if (items) change.items = items;
        if (sendTo) {
          Object.assign(change, {
            status: "In Progress",
            stage: sendTo.name,
            currentStepId: sendTo.id,
            assignees,
            deadline,
          });
        } else if (isAdvance || action === "Reject") {
          const verdict = isAdvance ? "Completed" : "Rejected";
          Object.assign(change, {
            status: verdict,
            stage: verdict,
            currentStepId: null,
            assignees: [],
            deadline: null,
          });
        }
        transaction.update(entryRef, change);
      });
    } catch (error) {
      // Somebody else may have dealt with it: the list behind the dialog has to show that.
      void register.reload();
      throw error;
    }

    logAction(record, action);
    const uncertified = uncertifiedOf(record);
    toast({
      title: `${record.jmcNo || "JMC"} ${actionPast(action)}`,
      description: sendTo
        ? `It is now with ${sendTo.name}.`
        : isAdvance
          ? uncertified
            ? `It is through every stage, with no certified quantity on ${uncertified} of its ${record.lines.length} items.`
            : "It is through every stage."
          : undefined,
    });
    void register.reload();
  };

  const logAction = (record: JmcRecord, action: string) =>
    void logUserActivity({
      userId: user?.id ?? "unknown",
      userName: user?.name,
      userEmail: user?.email,
      module: context.activityModule,
      action: `JMC ${action}`,
      details: {
        project: jmcSlugify(projectName || mappingId),
        jmcNo: record.jmcNo,
        stage: stage?.name ?? "",
        entryId: record.id,
      },
      recordId: record.id,
      recordRef: record.jmcNo,
    });

  /** "Save & Verify" on the items: they go with the decision, or stay on the screen with what is wrong. */
  const saveCorrected = async (record: JmcRecord, comment: string, items: JmcItem[]) => {
    if (isSavingForm) return;
    // A box that was emptied holds "" where the certificate keeps a number.
    if (items.some(({ executedQty }) => !String(executedQty ?? "").trim() || !(Number(executedQty) >= 0))) {
      toast({
        title: "An executed quantity is missing",
        description: "Enter what was measured of every item, or 0.",
        variant: "destructive",
      });
      return;
    }
    if (!(await mayGoOn(record, VERIFIED))) return;
    setIsSavingForm(true);
    try {
      await decide(record, { action: VERIFIED, comment, items });
      setForm(null);
    } catch (error) {
      console.error("The corrected JMC could not be saved:", error);
      toast({
        title: "It was not saved",
        description: `${readableFailure(error, "Check your connection, then try again.")} What you changed is still here.`,
        variant: "destructive",
      });
    } finally {
      setIsSavingForm(false);
    }
  };

  if (isAuthLoading || isResolving || register.isLoading) return <JmcLoadingState />;

  if (!canView) {
    return (
      <JmcAccessDenied title="JMC stage" description="You do not have permission to view JMC stages. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return (
      <JmcProjectNotFound description="Choose a project to see the JMCs waiting at its stages." href="/project-management" />
    );
  }

  const loadError = failed ? (
    <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
  ) : register.loadError ? (
    <PmLoadError
      message={register.loadError}
      onRetry={() => void register.reload()}
      retrying={register.isRefreshing}
    />
  ) : null;

  const crumbs = jmcTrail({ context, projectName });

  if (failed || !register.isReady || !stage) {
    return (
      <JmcPageShell>
        <PageHeader
          title={stage?.name || "JMC stage"}
          icon={GitMerge}
          breadcrumbs={crumbs}
          backHref={back.href}
          backLabel={back.label}
        />
        {loadError}
        {!failed && register.isReady ? (
          <PmStateCard
            icon={GitMerge}
            title="This stage is no longer in the workflow"
            text="It was removed from the approval workflow. The JMC dashboard shows the stages there are now."
            action={
              <Button asChild variant="outline">
                <Link href={context.jmcHref()}>Open JMC</Link>
              </Button>
            }
          />
        ) : null}
      </JmcPageShell>
    );
  }

  const printHref = (record: JmcRecord) => jmcPrintHref(project?.projectName, record.id);
  const opened = records.find((record) => record.id === openedId);

  return (
    <JmcPageShell>
      <StageDesk<JmcDeskRow>
        back={{ href: back.href, label: back.label }}
        crumbs={crumbs}
        stage={stage}
        stageIndex={stageIndex}
        steps={steps.map((step) => step.name)}
        raiseLabel="Create JMC"
        nouns={{ one: "JMC", many: "JMCs" }}
        log={{ href: context.jmcHref("log"), label: "JMC log" }}
        create={canCreate ? { href: context.jmcHref("entry"), label: "Create a JMC" } : undefined}
        userId={userId}
        people={users}
        waiting={waiting}
        done={done}
        columns={COLUMNS}
        searchText={({ record }) => record.searchText}
        searchPlaceholder="Search JMC No. or item"
        figure={(mine) => ({
          label: "JMC value with you",
          value: formatJmcAmount(mine.reduce((sum, { record }) => sum + record.value, 0)),
          detail: mine.length
            ? `${formatJmcAmount(mine.reduce((sum, { record }) => sum + record.certified, 0))} of it certified`
            : undefined,
        })}
        onReview={readStageActions(stage).length ? ({ record }) => setReviewing(record) : undefined}
        onDetails={({ record }) => setOpenedId(record.id)}
        onAssign={canAssign ? ({ record }) => setAssigning(record) : undefined}
        rowExtra={({ record }) => {
          const href = printHref(record);
          return href ? <PrintLink href={href} label={`Print JMC ${record.jmcNo}`} /> : null;
        }}
        notice={loadError}
      />

      {reviewing ? (
        <JmcReview
          key={reviewing.id}
          record={reviewing}
          workflow={workflow}
          stageIndex={stageIndex}
          people={users}
          projectId={context.globalProjectId}
          onDecide={async (decision) => {
            if (!(await mayGoOn(reviewing, decision.action))) return;
            await decide(reviewing, decision);
            setReviewing(null);
          }}
          onOpenForm={(kind) => {
            if (kind === "certify" && !project?.projectName) {
              // That form finds the project by its name.
              throw new Error("This project has no name in the project list, so the quantities could not be saved.");
            }
            setReviewing(null);
            setForm({ kind, record: reviewing });
          }}
          onClose={() => setReviewing(null)}
        />
      ) : null}

      {form?.kind === "verify" ? (
        <ViewJmcEntryDialog
          isOpen
          onOpenChange={(open) => (open || isSavingForm ? undefined : setForm(null))}
          jmcEntry={form.record.entry as unknown as JmcEntry}
          printRegister="project"
          boqItems={(boq?.boqItems ?? []) as unknown as BoqItem[]}
          isEditMode
          onVerify={(_id, _action, comment, items) => saveCorrected(form.record, comment, items)}
          isLoading={isSavingForm}
        />
      ) : null}
      {form?.kind === "certify" ? (
        <UpdateCertifiedQtyDialog
          isOpen
          onOpenChange={(open) => (open ? undefined : setForm(null))}
          jmcEntry={form.record.entry as unknown as JmcEntry}
          projectSlug={jmcSlugify(project?.projectName ?? "")}
          onSaveSuccess={() => {
            logAction(form.record, CERTIFY);
            void register.reload();
          }}
        />
      ) : null}

      {opened ? (
        <JmcCertificateDialog
          record={opened}
          steps={steps}
          people={users}
          projectId={context.globalProjectId}
          printHref={printHref(opened)}
          onClose={() => setOpenedId("")}
        />
      ) : null}
      {assigning ? (
        <JmcAssign
          key={assigning.id}
          record={assigning}
          context={context}
          projectName={projectName}
          onClose={() => setAssigning(null)}
        />
      ) : null}

      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => (open ? undefined : answerEnding(false))}
        title="Complete it without certified quantities?"
        description={
          ending
            ? `${uncertifiedText(ending)}. What has none counts as nothing certified: it adds nothing to the certified value or to Civil progress, and it does not use up the BOQ. ${
                workflow.some(certifies)
                  ? "It can still be entered afterwards from the JMC log, with a reason."
                  : "No stage offers “Update Certified Qty”, so nobody can enter it afterwards until one does."
              }`
            : ""
        }
        confirmLabel="Complete it"
        cancelLabel="Go back"
        onConfirm={() => answerEnding(true)}
      />
    </JmcPageShell>
  );
}

/** One JMC with everything on it, and what may be done about it here. */
function JmcReview({
  record,
  workflow,
  stageIndex,
  people,
  projectId,
  onDecide,
  onOpenForm,
  onClose,
}: {
  record: JmcRecord;
  workflow: readonly WorkflowStep[];
  stageIndex: number;
  people: ReadonlyArray<{ id: string; name?: string; email?: string }>;
  projectId: string;
  onDecide: (decision: Decision) => Promise<void>;
  onOpenForm: (kind: OpenForm["kind"]) => void;
  onClose: () => void;
}) {
  const dayId = useId();
  const today = todayIso();
  const earliest = format(subDays(new Date(), 7), "yyyy-MM-dd");
  const [completedOn, setCompletedOn] = useState(today);

  const nextStep = workflow[stageIndex + 1] as WorkflowStep | undefined;
  // Said only when no stage enters them after this; a later one may be the one that does.
  const isLastChance =
    uncertifiedOf(record) > 0 &&
    !workflow.slice(stageIndex + 1).some(certifies) &&
    (!nextStep || workflow.some(certifies));
  const warning = isLastChance
    ? ` ${uncertifiedText(record)}; afterwards it can only be entered from the JMC log, with a reason.`
    : "";

  const choices = readStageActions(workflow[stageIndex]).map(({ name, requiresComment }): ReviewChoice => {
    if (name === CERTIFY) {
      return {
        name,
        opensForm: true,
        effect:
          "Opens the items to enter how much of each the client certified, and to add the signed JMC. It stays at this stage.",
      };
    }
    if (correctsItems(name)) {
      return {
        name,
        opensForm: true,
        effect: `Opens the items so an executed quantity can be corrected, then ${
          nextStep ? `sends it on to ${nextStep.name}` : "ends its run"
        }.${warning}`,
      };
    }
    if (JMC_APPROVE_ACTIONS.includes(name)) {
      return {
        name,
        requiresComment,
        effect: `${nextStep ? `Sends it on to ${nextStep.name}.` : "Ends its run: this is the last stage."}${warning}`,
      };
    }
    if (name === "Reject") {
      return {
        name,
        requiresComment,
        isStop: true,
        effect:
          record.certified > 0
            ? `Takes it off every desk for good. The ${jmcMoney(record.certified)} certified on it no longer counts, and the work has to be measured again on a new JMC.`
            : "Takes it off every desk for good. The work has to be measured again on a new JMC.",
      };
    }
    return {
      name,
      requiresComment,
      effect: "Notes what has to be put right and leaves it here, with the same people.",
    };
  });

  return (
    <StageReviewDialog
      title={record.jmcNo || "JMC without a number"}
      choices={choices}
      renderFields={(choice, isBusy) =>
        choice.name === "Complete" ? (
          <div className="space-y-1.5">
            <Label htmlFor={dayId}>
              Completed on
              <span className="text-rose-600" aria-hidden="true">
                {" "}
                *
              </span>
            </Label>
            <Input
              id={dayId}
              type="date"
              min={earliest}
              max={today}
              value={completedOn}
              disabled={isBusy}
              required
              onChange={(event) => setCompletedOn(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">Today, or up to 7 days back.</p>
          </div>
        ) : null
      }
      fieldProblem={({ name }) =>
        name !== "Complete"
          ? ""
          : !completedOn
            ? "Choose the day it was completed."
            : completedOn < earliest || completedOn > today
              ? "The day it was completed can be today, or up to 7 days back."
              : ""
      }
      isFilled={completedOn !== today}
      onConfirm={async (choice, comment) => {
        if (choice.opensForm) {
          onOpenForm(choice.name === CERTIFY ? "certify" : "verify");
          return;
        }
        const isComplete = choice.name === "Complete";
        await onDecide({
          action: choice.name,
          comment: comment || (isComplete ? "Task marked as complete." : ""),
          on: isComplete && completedOn !== today ? new Date(`${completedOn}T00:00:00`) : undefined,
        });
      }}
      onClose={onClose}
    >
      <JmcCertificateDetails record={record} steps={workflow} people={people} projectId={projectId} />
    </StageReviewDialog>
  );
}
