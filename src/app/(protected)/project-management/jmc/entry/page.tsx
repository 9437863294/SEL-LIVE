"use client";

/**
 * Raising a JMC. This file owns the reading, the rules and the save; `JmcCreateView` is the screen.
 *
 * Saving also starts the configured workflow: first stage, its people, its deadline. The number is
 * taken from the scope's series in the same transaction that writes the certificate, so no two
 * certificates ever share one; when somebody else has just taken the number on the screen, the save
 * is refused and the next number is shown.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Timestamp, collection, doc, getDoc } from "firebase/firestore";
import { FilePlus } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { todayIso } from "@/lib/iso-date";
import { jmcSlugify, type PmJmcContext } from "@/lib/jmc-module";
import { readableFailure } from "@/lib/project-management-jmc-desk";
import {
  jmcBoqLines,
  jmcFormTotals,
  jmcNumberOf,
  jmcPrintHref,
  jmcRowProblem,
  jmcScopeKey,
  jmcScopeText,
  jmcStoredItem,
  sortJmcRows,
  type JmcBoqLine,
  type JmcFormRow,
} from "@/lib/project-management-jmc-register";
import { parseQtyInput, plural } from "@/lib/project-management-mc-register";
import type { ActionLog, SerialNumberConfig, WorkflowStep } from "@/lib/types";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";
import { FormNotice, useFirstProblem } from "@/components/jmc/certificate-form";
import { JmcCreateView, JmcRaisedCard } from "@/components/jmc/jmc-create-view";
import {
  JmcAccessDenied,
  JmcLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import {
  jmcSeriesOf,
  readJmcEntries,
  useJmcEntryData,
  useJmcNumber,
  useJmcProjects,
} from "@/components/jmc/use-jmc-entry-data";
import { useAttemptToast } from "@/components/jmc/use-attempt-toast";
import { jmcTrail, useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";

const INLINE_LINK = "font-semibold underline underline-offset-2";

/** Another certificate took the number while this one was being filled in. */
class NumberTakenError extends Error {}

/** What the certificate just raised came to. */
interface Raised {
  id: string;
  jmcNo: string;
  projectId: string;
  projectName: string;
  itemCount: number;
  amount: number;
  stage: string;
}

export default function JmcEntryPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  // Another project in the address is another form.
  return <EntryScreen key={mappingId} mappingId={mappingId} />;
}

function EntryScreen({ mappingId }: { mappingId: string }) {
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementJmcContext(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(context.jmcHref(), { fallbackLabel: "Back to JMC" });

  if (isAuthLoading || isResolving) return <JmcLoadingState blocks={2} />;
  if (!can("Create JMC Entry", context.permissionResource)) {
    return (
      <JmcAccessDenied title="Create JMC" description="You do not have permission to raise a JMC. Ask an administrator to give you access." />
    );
  }
  if (failed) {
    return (
      <JmcPageShell>
        <PageHeader
          title="Create JMC"
          icon={FilePlus}
          breadcrumbs={jmcTrail({ context, projectName })}
          backHref={back.href}
          backLabel={back.label}
          onBackClick={back.onClick}
        />
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      </JmcPageShell>
    );
  }
  if (notFound) {
    return <JmcProjectNotFound description="Choose a project to raise a JMC on it." href="/project-management" />;
  }
  return <JmcForm context={context} openProjectName={projectName} />;
}

function JmcForm({ context, openProjectName }: { context: PmJmcContext; openProjectName: string }) {
  const { toast, startAttempt, fail } = useAttemptToast();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const register = useJmcRegister();
  const list = useJmcProjects();

  const [projectId, setProjectId] = useState(context.globalProjectId);
  const [jmcDate, setJmcDate] = useState(todayIso);
  const [rows, setRows] = useState<JmcFormRow[]>([]);
  const [showProblems, setShowProblems] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const isBusy = useRef(false);
  const [raised, setRaised] = useState<Raised | null>(null);
  const [nextProjectId, setNextProjectId] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const { formRef, showFirstProblem, refusals } = useFirstProblem();

  const chosen = useJmcEntryData(projectId);
  const { data } = chosen;
  const lines = useMemo(() => (data ? jmcBoqLines(data.boqItems, data.entries) : null), [data]);
  const lineById = useMemo(() => new Map((lines ?? []).map((line) => [line.id, line])), [lines]);
  const firstLine = rows.length ? lineById.get(rows[0].id) : undefined;
  const number = useJmcNumber(data?.project ?? null, firstLine);
  const totals = jmcFormTotals(rows, lineById);

  const isOpenProject = projectId === context.globalProjectId;
  const projectName =
    data?.project.projectName ||
    list.projects.find((project) => project.id === projectId)?.projectName ||
    (isOpenProject ? openProjectName : "") ||
    "this project";
  const projects = useMemo(() => {
    const allowed = list.projects.filter((project) =>
      can("Create JMC Entry", context.permissionResource, project.id),
    );
    // The one chosen is always there, also while the others are still being read.
    return allowed.some((project) => project.id === projectId)
      ? allowed
      : [{ id: projectId, projectName }, ...allowed];
  }, [list.projects, can, context.permissionResource, projectId, projectName]);

  const isDirty = rows.length > 0;
  useUnsavedGuard(isDirty && !isSaving);
  const back = useBackNavigation(context.jmcHref(), { fallbackLabel: "Back to JMC" });
  const handleBack = (event: MouseEvent<HTMLAnchorElement>) => {
    const opensAnotherTab = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey;
    if (isDirty && !isSaving && !opensAnotherTab) {
      event.preventDefault();
      setConfirmLeave(true);
      return;
    }
    back.onClick(event);
  };
  const switchProject = (id: string) => {
    setProjectId(id);
    setRows([]);
    setShowProblems(false);
  };

  /* ── What is wrong with it ── */

  const rowProblems = new Map<string, string>();
  for (const row of lines ? rows : []) {
    const line = lineById.get(row.id);
    // A box still empty is not a mistake until somebody tries to save it.
    if (line && !row.qty.trim() && !showProblems) continue;
    const problem = jmcRowProblem(row, line);
    if (problem) rowProblems.set(row.id, problem);
  }
  const itemsProblem = !showProblems
    ? undefined
    : !rows.length
      ? "Add at least one BOQ item."
      : !totals.measured && !rowProblems.size
        ? "Nothing is measured yet. Enter more than 0 on at least one item."
        : undefined;

  const woNo = data?.project.woNo || "";
  const firstScope = firstLine ? jmcScopeText(firstLine) : "";
  const scopeCount = new Set(
    rows.flatMap((row) => {
      const line = lineById.get(row.id);
      return line ? [jmcScopeKey(line)] : [];
    }),
  ).size;
  const canSetUpSeries =
    isOpenProject &&
    (can("Edit Serial Nos", context.permissionResource) || can("View Settings", context.permissionResource));
  const numberProblem =
    number.state === "missing" ? (
      <>
        No number series is set up for {firstScope}.{" "}
        {canSetUpSeries ? (
          <Link
            href={context.jmcHref("settings/serial-numbers")}
            target="_blank"
            rel="noopener noreferrer"
            className={INLINE_LINK}
          >
            Set it up
          </Link>
        ) : (
          "Ask an administrator to set it up."
        )}{" "}
        <button type="button" className={INLINE_LINK} onClick={number.reload}>
          Check again
        </button>
      </>
    ) : number.state === "failed" ? (
      <>
        The number could not be read.{" "}
        <button type="button" className={INLINE_LINK} onClick={number.reload}>
          Try again
        </button>
      </>
    ) : number.state === "none" && firstLine ? (
      `Item ${firstLine.boqSlNo} has no ${firstLine.scope1 ? "Scope 2" : "Scope 1"} in the BOQ, so no number series fits it.`
    ) : number.state === "reading" && showProblems ? (
      "The number is still being read. Try again in a moment."
    ) : undefined;

  /* ── Saving ── */

  const handleSave = async () => {
    if (isBusy.current || !user || !data) return;
    if (!can("Create JMC Entry", context.permissionResource, projectId)) {
      toast({ title: "You may not raise a JMC on this project", variant: "destructive" });
      return;
    }
    if (
      !woNo.trim() ||
      !jmcDate ||
      !totals.measured ||
      number.state !== "ready" ||
      rows.some((row) => jmcRowProblem(row, lineById.get(row.id)))
    ) {
      setShowProblems(true);
      showFirstProblem();
      return;
    }

    isBusy.current = true;
    setIsSaving(true);
    startAttempt();
    try {
      // What is left to certify, as it stands now rather than when the form was opened: the figures
      // are kept on the certificate and printed on it.
      const entries = await readJmcEntries(projectId);
      const current = new Map(jmcBoqLines(data.boqItems, entries).map((line) => [line.id, line]));
      if (rows.some((row) => jmcRowProblem(row, current.get(row.id)))) {
        chosen.setEntries(entries);
        setShowProblems(true);
        showFirstProblem();
        fail(
          "Some of this has been certified meanwhile",
          "What is left has been read again. Correct the marked items, then raise it once more.",
        );
        return;
      }

      const workflow = await getDoc(doc(db, "workflows", "jmc-workflow"));
      const firstStep = ((workflow.data()?.steps as WorkflowStep[] | undefined) ?? [])[0];
      if (!firstStep) {
        throw new Error("No approval stage is set up for JMC. Set them in Settings, under Approval workflow.");
      }

      const details = { jmcNo: number.number, woNo, jmcDate };
      const items = rows.map((row) =>
        jmcStoredItem(current.get(row.id) as JmcBoqLine, parseQtyInput(row.qty) ?? 0),
      );
      const assignees = await getAssigneeForStep(firstStep, { ...details, items, projectId });
      if (!assignees?.length) {
        throw new Error(`No one is assigned to ${firstStep.name}. Set its people in Settings, under Approval workflow.`);
      }
      const deadline = await calculateDeadline(new Date(), firstStep.tat);

      const projectSlug = jmcSlugify(data.project.projectName ?? "");
      const series = jmcSeriesOf(data.project, items[0]);
      const jmcRef = doc(collection(db, "projects", projectId, "jmcEntries"));
      await runTransaction(db, async (transaction) => {
        const seriesRef = doc(db, series.collection, series.id);
        const snapshot = await transaction.get(seriesRef);
        if (!snapshot.exists()) throw new Error(`The number series of ${firstScope} is no longer there.`);
        const config = snapshot.data() as SerialNumberConfig;
        if (jmcNumberOf(config) !== details.jmcNo) throw new NumberTakenError();

        const now = Timestamp.now();
        const created: ActionLog = {
          action: "Created",
          comment: "JMC created.",
          userId: user.id,
          userName: user.name,
          timestamp: now,
          stepName: "Creation",
        };
        transaction.set(jmcRef, {
          ...details,
          items,
          projectSlug,
          projectId,
          createdAt: now,
          status: "Pending",
          stage: firstStep.name,
          currentStepId: firstStep.id,
          assignees,
          deadline: Timestamp.fromDate(deadline),
          history: [created],
        });
        transaction.update(seriesRef, { startingIndex: config.startingIndex + 1 });
      });

      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: context.activityModule,
        action: "Create JMC Entry",
        details: {
          project: projectSlug,
          jmcNo: details.jmcNo,
          workOrderNo: details.woNo,
          itemCount: items.length,
        },
        recordId: jmcRef.id,
        recordRef: details.jmcNo,
      });
      toast({ title: `${details.jmcNo} raised`, description: `It is now with ${firstStep.name}.` });
      setRaised({
        id: jmcRef.id,
        jmcNo: details.jmcNo,
        projectId,
        projectName,
        itemCount: items.length,
        amount: totals.amount,
        stage: firstStep.name,
      });
      setRows([]);
      setShowProblems(false);
      // The series has moved on: the number on the screen is the one just given.
      number.reload();
      chosen.reload();
      void register.reload();
    } catch (error) {
      console.error("The JMC could not be raised:", error);
      if (error instanceof NumberTakenError) {
        number.reload();
        fail(
          `${number.number} has just been given to another JMC`,
          "The next number is shown now. What you entered is still here; raise it once more.",
        );
      } else {
        fail(
          "The JMC was not raised",
          `${readableFailure(error, "Check your connection, then try again.")} What you entered is still here.`,
        );
      }
    } finally {
      isBusy.current = false;
      setIsSaving(false);
    }
  };

  const crumbs = jmcTrail({ context, projectName: openProjectName });

  if (raised) {
    return (
      <JmcPageShell>
        <PageHeader
          title="Create JMC"
          icon={FilePlus}
          breadcrumbs={crumbs}
          backHref={back.href}
          backLabel={back.label}
          onBackClick={back.onClick}
        />
        <JmcRaisedCard
          jmcNo={raised.jmcNo}
          projectName={raised.projectName}
          itemCount={raised.itemCount}
          amount={raised.amount}
          stage={raised.stage}
          printHref={jmcPrintHref(raised.projectName, raised.id)}
          logHref={
            raised.projectId === context.globalProjectId && can("View Log", context.permissionResource)
              ? context.jmcHref("log")
              : ""
          }
          onAnother={() => {
            setJmcDate(todayIso());
            setRaised(null);
          }}
        />
      </JmcPageShell>
    );
  }

  return (
    <>
      <JmcCreateView
        crumbs={crumbs}
        back={{ href: back.href, label: back.label, onClick: handleBack }}
        notices={
          <>
            {chosen.failed ? (
              <PmLoadError
                message={
                  data
                    ? "What is left to certify could not be read again, so it may be out of date."
                    : "The BOQ and the certificates of this project could not be read. Check your connection and try again."
                }
                onRetry={chosen.reload}
              />
            ) : null}
            {list.failed ? (
              <PmLoadError
                message="The other projects could not be read, so only this one can be chosen."
                onRetry={list.retry}
              />
            ) : null}
            {register.isReady && !register.steps.length ? (
              <FormNotice>
                No approval stage is set up for JMC, so one cannot be raised yet. An administrator sets them in
                Settings, under Approval workflow.
              </FormNotice>
            ) : null}
          </>
        }
        formRef={formRef}
        refusals={refusals}
        steps={register.isReady ? register.steps.map((step) => step.name) : null}
        projectId={projectId}
        projects={projects}
        onProject={(id) => {
          if (!id || id === projectId) return;
          if (rows.length) setNextProjectId(id);
          else switchProject(id);
        }}
        number={{
          value: number.number,
          placeholder:
            number.state === "reading" ? "Reading…" : number.state === "none" ? "Shown once an item is added" : undefined,
          problem: numberProblem,
          note:
            scopeCount > 1
              ? `The items are from ${plural(scopeCount, "scope")}. The number is from the series of ${firstScope}, the first item's.`
              : undefined,
        }}
        order={{
          value: woNo,
          placeholder: data ? "Not entered" : undefined,
          problem:
            data && !woNo.trim()
              ? "This project has no work order number. It is entered in Billing Recon, under Settings, Billing Status."
              : undefined,
        }}
        date={{
          value: jmcDate,
          problem: showProblems && !jmcDate ? "Choose the date." : undefined,
          note: jmcDate > todayIso() ? "This date is still to come." : undefined,
        }}
        onDate={setJmcDate}
        lines={lines}
        isReading={chosen.isReading}
        rows={rows}
        onRows={(next) => setRows(sortJmcRows(next, lineById))}
        rowProblems={rowProblems}
        itemsProblem={itemsProblem}
        isSaving={isSaving}
        onSave={() => void handleSave()}
      />

      <ConfirmDialog
        open={Boolean(nextProjectId)}
        onOpenChange={(open) => (open ? undefined : setNextProjectId(""))}
        title="Change the project?"
        description={`${plural(rows.length, "item")} from the BOQ of ${projectName} will be taken off this JMC.`}
        confirmLabel="Change project"
        cancelLabel="Keep it"
        destructive
        onConfirm={() => {
          switchProject(nextProjectId);
          setNextProjectId("");
        }}
      />
      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="Leave without raising it?"
        description="The items and quantities you have entered will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => back.go()}
      />
    </>
  );
}
