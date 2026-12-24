"use client";

/**
 * The stages a JMC passes before it is certified, for every project at once: who acts at each, by
 * when, and what they can do there.
 *
 * A stage is drawn by the card every other approval workflow of the module uses. What is around it
 * is JMC's own: a JMC remembers its stage by number, and Billing Recon's editor of the same document
 * numbers the stages as well, so they are numbered again on every save.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Eye, GitMerge, Info, Plus } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { PlanLeaveGuard } from "@/components/project-management/controls/baseline-leave-guard";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { focusSettingsField, personLine } from "@/components/project-management/settings-form-kit";
import { SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { StagePeople, StageProjectRow } from "@/components/workflow/stage-approvers";
import { WorkflowStageCard, stageControlId, type StageSetup } from "@/components/workflow/workflow-stage-card";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { withDesignations } from "@/lib/people-directory-client";
import { fromServer } from "@/lib/project-management-jmc-desk";
import type { User, WorkflowStep } from "@/lib/types";
import {
  approverGap,
  changeWords,
  freshId,
  movesWhatIsWaiting,
  newStage,
  readStages,
  sameStages,
  stagePeople,
  stageProblems,
  stageProjects,
  toStoredStages,
  type AssignmentWay,
  type StageProblem,
} from "@/lib/workflow-editor";
import { WORKFLOW_APPROVE_ACTIONS } from "@/lib/workflow-run-position";

const WORKFLOW_DOC_ID = "jmc-workflow";
/** Opens the certified quantities, which ask for everything they need themselves. */
const CERTIFY = "Update Certified Qty";

const ACTION_HELP: ReadonlyArray<readonly [string, string]> = [
  ["Approve", "sends the JMC to the next stage, or certifies it at the last one."],
  ["Reject", "closes the JMC. It leaves every desk."],
  ["Needs Correction", "notes what has to be put right. The JMC stays at this stage."],
  ["Complete", "the same as Approve, with the date it was completed."],
  ["Verified", "the same as Approve, after the certified quantities are checked."],
  [CERTIFY, "opens the certified quantities to be entered. The JMC stays at this stage."],
];
const ACTIONS: readonly string[] = ACTION_HELP.map(([name]) => name);
const WITHOUT_COMMENT: readonly string[] = [CERTIFY];
/** A JMC is sent on by its project alone: chosen any other way, nobody is ever found. */
const WAYS: readonly AssignmentWay[] = ["User-based", "Project-based"];

/** What the page starts from while no workflow has been saved. */
const SUGGESTED: WorkflowStep[] = [
  {
    id: "1",
    name: "Verification",
    tat: 24,
    assignmentType: "User-based",
    assignedTo: [],
    actions: ["Approve", "Reject", "Needs Correction", CERTIFY],
    upload: "Required",
  },
  {
    id: "2",
    name: "Certification",
    tat: 16,
    assignmentType: "User-based",
    assignedTo: [],
    actions: ["Verified", "Reject"],
    upload: "Optional",
  },
];

const ADD_STAGE_ID = "jmc-workflow-add-stage";
/** The (i) beside the heading: a 36px target that takes no more room in the row than the icon. */
const TIP_TARGET = "hr-inline-action -m-2.5 h-9 w-9";

const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

const numbered = (steps: readonly WorkflowStep[]): WorkflowStep[] =>
  steps.map((step, index) => ({ ...step, id: String(index + 1) }));

const storedStages = (stored: { steps?: unknown } | undefined): WorkflowStep[] =>
  numbered(readStages({ steps: stored?.steps }, [])).map((step) => ({ ...step, tat: Number(step.tat) }));

/** Nobody in any project: no JMC could ever be sent to the stage. */
const hasNobody = (step: WorkflowStep): boolean =>
  step.assignmentType === "User-based"
    ? !stagePeople(step).some(Boolean)
    : step.assignmentType === "Project-based" &&
      !Object.values(stageProjects(step)).some((entry) => entry?.primary || entry?.alternative);

/* ── Reading ───────────────────────────────────────────────────────────────────────────────── */

interface EditorData {
  /** Empty while no workflow has been saved. */
  steps: WorkflowStep[];
  people: User[];
  projects: StageProjectRow[];
}

async function readEditorData(openProjectId: string): Promise<EditorData> {
  const [workflow, users, projects] = await Promise.all([
    getDoc(doc(db, "workflows", WORKFLOW_DOC_ID)),
    getDocs(collection(db, "users")).then(fromServer),
    getDocs(collection(db, "projects")).then(fromServer),
  ]);
  return {
    steps: storedStages(workflow.data()),
    people: await withDesignations(users.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as User)),
    projects: projects.docs
      .map((entry) => {
        const { projectName, status } = entry.data() as { projectName?: unknown; status?: unknown };
        return { id: entry.id, name: String(projectName || "Unnamed project"), isActive: status !== "Inactive" };
      })
      // The open project first: it is the one the person came from.
      .sort(
        (a, b) =>
          Number(b.id === openProjectId) - Number(a.id === openProjectId) || a.name.localeCompare(b.name),
      ),
  };
}

export interface JmcWorkflowEditorProps {
  openProject: { id: string; name: string };
  /** One workflow serves every project, so this is the right to change it for all of them. */
  canEdit: boolean;
  activityModule: string;
  onSaved: () => void;
}

export function JmcWorkflowEditor(props: JmcWorkflowEditorProps) {
  const openProjectId = props.openProject.id;
  /** How the last read ended: `data` is null when it failed. */
  const [read, setRead] = useState<{ attempt: number; data: EditorData | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isStale = false;
    readEditorData(openProjectId).then(
      (data) => {
        if (!isStale) setRead({ attempt, data });
      },
      (error: unknown) => {
        if (isStale) return;
        console.error("Failed to load the JMC workflow:", error);
        setRead({ attempt, data: null });
      },
    );
    return () => {
      isStale = true;
    };
  }, [openProjectId, attempt]);

  if (!read) {
    return (
      <div className="space-y-3" role="status">
        <span className="sr-only">Loading the stages</span>
        <Skeleton className="h-9 w-40 rounded-xl" />
        <Skeleton className="h-16 rounded-2xl" />
        <Skeleton className="h-16 rounded-2xl" />
      </div>
    );
  }
  if (!read.data) {
    // Never an empty list: saving one would take the stages of every project away.
    return (
      <PmLoadError
        message="The JMC stages could not be loaded, so they cannot be changed yet. Nothing has been altered."
        onRetry={() => setAttempt((count) => count + 1)}
        retrying={read.attempt !== attempt}
      />
    );
  }
  return <StagesEditor {...props} data={read.data} />;
}

/* ── Saving ────────────────────────────────────────────────────────────────────────────────── */

/**
 * Puts the new stages in place of the ones the editor started from. When somebody else has saved
 * since, nothing is written and theirs come back instead.
 */
function writeStages(before: readonly WorkflowStep[], next: readonly WorkflowStep[]): Promise<WorkflowStep[] | null> {
  return runTransaction(db, async (transaction) => {
    const place = doc(db, "workflows", WORKFLOW_DOC_ID);
    const current = storedStages((await transaction.get(place)).data());
    // The same as mine is no clash: a first try may have gone through with its answer lost.
    if (!sameStages(current, before) && !sameStages(current, next)) return current;
    transaction.set(place, { steps: next }, { merge: true });
    return null;
  });
}

/* ── The stages ────────────────────────────────────────────────────────────────────────────── */

function StagesEditor({
  data,
  openProject,
  canEdit,
  activityModule,
  onSaved,
}: JmcWorkflowEditorProps & { data: EditorData }) {
  const { user } = useAuth();
  const { toast } = useToast();
  /** Nothing is saved yet: what is on screen is a suggestion. */
  const [isSuggested, setIsSuggested] = useState(!data.steps.length);
  /** What Discard goes back to: the stages as stored, or the suggestion. */
  const [saved, setSaved] = useState(data.steps.length ? data.steps : SUGGESTED);
  const [steps, setSteps] = useState(saved);
  const [openIds, setOpenIds] = useState<readonly string[]>([]);
  /** Counts the times everything was put back, so nothing typed before is left in a field. */
  const [round, setRound] = useState(0);
  const [showsProblems, setShowsProblems] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** Why the last save did not go through, until something is changed again. */
  const [failure, setFailure] = useState<{ text: string; steps: readonly WorkflowStep[] } | null>(null);
  /** Read out: a stage that moved is only seen to have moved. */
  const [announcement, setAnnouncement] = useState("");

  const directory = useMemo(() => new Map(data.people.map((person) => [person.id, person])), [data.people]);
  const people = useMemo<StagePeople>(
    () => ({
      options: data.people
        .filter((person) => person.status !== "Inactive")
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
        .map((person) => ({ value: person.id, label: personLine(person), search: person.email })),
      lineOf: (id) => {
        const person = directory.get(id);
        return person ? `${personLine(person)} (no longer active)` : "Somebody who is no longer here";
      },
    }),
    [data.people, directory],
  );
  const isActive = (userId: string) => {
    const person = directory.get(userId);
    return person !== undefined && person.status !== "Inactive";
  };

  const setup: StageSetup = {
    actions: ACTIONS,
    advancing: WORKFLOW_APPROVE_ACTIONS,
    withoutComment: WITHOUT_COMMENT,
    ways: WAYS,
    canAskForFile: false,
    people,
    projects: data.projects,
    canEdit: canEdit && !isSaving,
  };

  /** Who is missing at a stage, in words. Every other project is for its own people to look after. */
  const gapOf = (step: WorkflowStep): string | null => {
    if (step.assignmentType !== "Project-based") return approverGap(step, { ways: WAYS, projects: [], isActive });
    if (hasNobody(step)) return "Nobody is set to act at this stage, for any project.";
    const isMissing = approverGap(step, { ways: WAYS, projects: [openProject], isActive }) !== null;
    return isMissing ? `Nobody is set to act here for ${openProject.name || "the open project"}.` : null;
  };

  const isChanged = canEdit && !sameStages(saved, steps);
  const gaps = steps.map(gapOf);
  const problems = steps.map((step) => stageProblems(step, steps, WORKFLOW_APPROVE_ACTIONS));
  const lacksPeople = steps.map(hasNobody);
  const problemCount = problems.reduce((sum, found) => sum + found.length, 0) + lacksPeople.filter(Boolean).length;
  const isMoving = !isSuggested && movesWhatIsWaiting(saved, steps);
  const toldAt = saved.filter((step) => step.escalationUserId || step.notifyUserIds?.length).map((step) => step.name);

  const summaryOf = (step: WorkflowStep, index: number): string => {
    const set = Object.values(stageProjects(step)).filter((entry) => entry?.primary || entry?.alternative).length;
    const who =
      step.assignmentType === "User-based"
        ? stagePeople(step)
            .filter(Boolean)
            .map((id) => directory.get(id)?.name?.trim() || "Somebody who is no longer here")
            .join(" or ")
        : step.assignmentType === "Project-based" && set
          ? `By project, set for ${set}`
          : "";
    return [
      who || "Nobody yet",
      step.tat > 0 ? counted(step.tat, "working hour") : "",
      steps.length > 1 && index === steps.length - 1 ? "last stage" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const open = (id: string) => setOpenIds((ids) => (ids.includes(id) ? ids : [...ids, id]));

  const add = () => {
    const id = freshId(
      [...saved, ...steps].map((step) => step.id),
      Date.now(),
    );
    setSteps((current) => [...current, newStage(id)]);
    open(id);
    setAnnouncement(`Stage ${steps.length + 1} added.`);
    focusSettingsField(stageControlId(id, "name"));
  };

  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    const step = steps[index];
    const other = steps[target];
    if (!step || !other) return;
    const next = [...steps];
    next[index] = other;
    next[target] = step;
    setSteps(next);
    setAnnouncement(`${step.name || "The stage"} is now stage ${target + 1} of ${next.length}.`);
    // The button that was pressed goes out of use at either end: the other one takes the focus.
    const isAtEnd = by < 0 ? target === 0 : target === next.length - 1;
    focusSettingsField(stageControlId(step.id, by < 0 === isAtEnd ? "down" : "up"));
  };

  const remove = (index: number) => {
    const step = steps[index];
    if (!step) return;
    const neighbour = steps[index + 1] ?? steps[index - 1];
    setSteps((current) => current.filter((entry) => entry.id !== step.id));
    setAnnouncement(`${step.name || "The stage"} removed.`);
    focusSettingsField(neighbour ? stageControlId(neighbour.id, "toggle") : ADD_STAGE_ID);
  };

  const discard = () => {
    setSteps(saved);
    setRound((count) => count + 1);
    setShowsProblems(false);
    setFailure(null);
  };

  /** Opens a stage and puts the cursor on what is wrong with it; `undefined` is that it has nobody. */
  const showProblem = (step: WorkflowStep, problem: StageProblem | undefined) => {
    open(step.id);
    const approvers = stageControlId(step.id, "approvers");
    focusSettingsField(
      problem
        ? stageControlId(step.id, problem.field === "name" ? "name" : problem.field === "tat" ? "hours" : "actions")
        : `${approvers}-${step.assignmentType === "User-based" ? "first" : "title"}`,
    );
  };

  const store = async () => {
    if (!user || isSaving) return;
    const typed = steps.map((step) => ({
      ...step,
      name: step.name.trim(),
      description: step.description?.trim() ?? "",
    }));
    const next = numbered(toStoredStages(typed));
    setIsSaving(true);
    setFailure(null);
    try {
      const theirs = await writeStages(isSuggested ? [] : saved, next);
      if (theirs) {
        // From here on the changes are the ones to their stages, and Discard shows theirs.
        setSaved(theirs.length ? theirs : SUGGESTED);
        setIsSuggested(!theirs.length);
        setFailure({
          steps,
          text: "Somebody else changed these stages while you were editing. Discard to see theirs, or save again to put yours in their place.",
        });
        return;
      }
      const changes = changeWords(saved, typed);
      setSaved(next);
      setSteps(next);
      setIsSuggested(false);
      setShowsProblems(false);
      // The numbers are new, and what was open stays open.
      setOpenIds(next.filter((_, index) => openIds.includes(typed[index].id)).map((step) => step.id));
      onSaved();
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: activityModule,
        action: "Update JMC Workflow",
        details: { stepCount: next.length, changes },
      });
      toast({ title: "Approval stages saved", description: "They apply to every project from now on." });
    } catch (error) {
      console.error("Failed to save the JMC workflow:", error);
      setFailure({ steps, text: "The stages were not saved. Check the internet, then try again." });
    } finally {
      setIsSaving(false);
    }
  };

  const save = () => {
    const at = steps.findIndex((_, index) => problems[index].length > 0 || lacksPeople[index]);
    if (at >= 0) {
      setShowsProblems(true);
      showProblem(steps[at], problems[at][0]);
      return;
    }
    if (isMoving || gaps.some(Boolean)) setIsAsking(true);
    else void store();
  };

  return (
    <section aria-labelledby="jmc-stages-title" className="min-w-0 space-y-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id="jmc-stages-title" className="text-base font-semibold tracking-tight">
            Stages
          </h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
            {steps.length}
          </span>
          <InfoTip label="About these stages" className={TIP_TARGET}>
            <span className="block">A new JMC goes to the first stage. What each action does:</span>
            <ul className="mt-1.5 space-y-1.5">
              {ACTION_HELP.map(([name, help]) => (
                <li key={name}>
                  <b>{name}:</b> {help}
                </li>
              ))}
            </ul>
          </InfoTip>
        </div>
        {canEdit && steps.length ? (
          <Button id={ADD_STAGE_ID} type="button" variant="outline" size="sm" className="h-9" disabled={isSaving} onClick={add}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add stage
          </Button>
        ) : null}
      </div>

      {canEdit ? null : (
        <p className="flex items-start gap-2.5 rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm sm:px-5">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          You can look at these stages, not change them. They serve every project, so changing them needs the “Edit Settings” right
          for all projects.
        </p>
      )}
      {isSuggested ? (
        <Notice>
          No JMC workflow is saved yet, so no JMC can be raised. These stages are a suggestion: choose the people and save to
          start using them.
        </Notice>
      ) : null}
      {toldAt.length ? (
        <Notice>
          People are also set to be told about the JMCs at {toldAt.join(" and ")}. No message is sent for a JMC, so nobody is
          told. What was set is kept.
        </Notice>
      ) : null}

      {steps.length ? (
        <ol className="space-y-3">
          {steps.map((step, index) => (
            <WorkflowStageCard
              key={`${round}-${step.id}`}
              step={step}
              index={index}
              count={steps.length}
              summary={summaryOf(step, index)}
              gap={gaps[index]}
              problems={showsProblems ? problems[index] : []}
              setup={setup}
              isOpen={openIds.includes(step.id)}
              onToggle={() =>
                setOpenIds((ids) => (ids.includes(step.id) ? ids.filter((id) => id !== step.id) : [...ids, step.id]))
              }
              onChange={(change) =>
                setSteps((current) => current.map((entry) => (entry.id === step.id ? change(entry) : entry)))
              }
              onMove={(by) => move(index, by)}
              onRemove={() => remove(index)}
            />
          ))}
        </ol>
      ) : (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={GitMerge}
            title="No stages"
            description="A JMC needs at least one: without it none can be raised."
            action={
              <Button id={ADD_STAGE_ID} type="button" size="sm" className="h-9" onClick={add}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Add the first stage
              </Button>
            }
          />
        </div>
      )}
      <span role="status" className="sr-only">
        {announcement}
      </span>

      {isChanged || (canEdit && isSuggested) ? (
        <SettingsSaveBar
          summary={
            !steps.length ? (
              <span className="text-rose-700">Add a stage before saving</span>
            ) : showsProblems && problemCount ? (
              <span className="text-rose-700">{counted(problemCount, "thing")} to put right before saving</span>
            ) : failure && failure.steps === steps ? (
              <span className="text-rose-700">{failure.text}</span>
            ) : (
              <span className="[overflow-wrap:anywhere]">
                Not saved yet: {isChanged ? changeWords(saved, steps) : "the suggested stages"}
              </span>
            )
          }
          isSaving={isSaving}
          isBlocked={!steps.length}
          onDiscard={discard}
          onSave={save}
        />
      ) : null}
      <PlanLeaveGuard when={isChanged} isSaving={isSaving} />

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Save these stages?"
        description="Check this first:"
        confirmLabel="Save anyway"
        cancelLabel="Keep editing"
        // The dialog closes at once: the bar beneath shows that it is saving, and why when it fails.
        onConfirm={() => void store()}
      >
        <ul className="max-h-[50vh] space-y-3 overflow-y-auto text-sm">
          {steps.map((step, index) =>
            gaps[index] ? (
              <ConfirmPoint key={step.id}>
                <span className="font-semibold">{step.name.trim()}:</span> {gaps[index]} No JMC can be sent there until that is
                put right.
              </ConfirmPoint>
            ) : null,
          )}
          {isMoving ? (
            <ConfirmPoint>
              A JMC already in approval keeps the number of its stage, in every project, so it may find itself at another one.
            </ConfirmPoint>
          ) : null}
        </ul>
      </ConfirmDialog>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:px-5">
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0">{children}</p>
    </div>
  );
}

function ConfirmPoint({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}
