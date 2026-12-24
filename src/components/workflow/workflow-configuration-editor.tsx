"use client";

/**
 * The editor of a `workflows/{docId}` document: the stages something passes on its way to approval,
 * who acts at each of them and by when, and what they can do there.
 *
 * Survey, Indent, RFQ awards, purchase orders, manufacturing clearances, inspection results and MVAC
 * set up the same thing, so the screen is here once. A page gives it the document, the actions its
 * own engine knows, and the words for what the stages decide. JMC keeps an editor of its own: its
 * certificates carry actions and serial numbers nothing else has.
 *
 * The rules are in `lib/workflow-editor.ts`, where they are tested.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Eye, GitMerge, Info, Plus } from "lucide-react";
import { collection, doc, getDoc, getDocs, runTransaction, serverTimestamp } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { PlanLeaveGuard } from "@/components/project-management/controls/baseline-leave-guard";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { readPmProjectList } from "@/components/project-management/pm-project-list";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { focusSettingsField, personLine } from "@/components/project-management/settings-form-kit";
import { SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { setStageLinks } from "@/components/project-management/workflow-stage-links";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { limitFieldId, type StagePeople, type StageProjectRow } from "@/components/workflow/stage-approvers";
import { WorkflowStageCard, stageControlId, type StageSetup } from "@/components/workflow/workflow-stage-card";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { withDesignations } from "@/lib/people-directory-client";
import type { User, WorkflowStep } from "@/lib/types";
import {
  approverGap,
  changeWords,
  freshId,
  isLimitWrong,
  movesWhatIsWaiting,
  newStage,
  projectsWithNobody,
  readStages,
  sameStages,
  stagePeople,
  stageProblems,
  toStoredStages,
  valueBands,
  type AssignmentWay,
  type StageProblem,
} from "@/lib/workflow-editor";

export interface WorkflowConfigurationEditorProps {
  /** The document under `workflows/`. */
  workflowDocId: string;
  /** What the workflow runs on until it is first saved. A constant of its module. */
  defaultSteps: WorkflowStep[];
  /** The actions the workflow's engine knows, in the order its buttons stand. */
  allowedActions: readonly string[];
  /** One workflow serves every project, so this is the right to change it for all of them. */
  canEdit: boolean;
  activityModule: string;
  /** How the change is named in the activity log: "Update Survey Workflow". */
  activityAction: string;
  projectName?: string;
  /** What the stages decide, behind the (i) beside their heading. */
  behaviourDescription: ReactNode;
  /** What happens when there are no stages. */
  emptyStateDescription: string;
  /** One of the documents that go through the stages: "survey", "indent". */
  subjectNoun: string;
  /** The actions that move a document on: every stage needs one. MVAC also advances on Complete and Verified. */
  advancingActions?: readonly string[];
  /** What approval by value goes by ("the indent's total"). Left out where the documents carry no value. */
  valueName?: string;
  /** Whether the stages' own screen can ask for a file with the decision (MVAC). */
  canAskForFile?: boolean;
  /** Actions that open another screen, so there is no comment to ask for with them. */
  actionsWithoutComment?: readonly string[];
  /** What people would otherwise get wrong about these stages; stays open above them. */
  notice?: ReactNode;
  /** Runs after a save, with the stages as they are now. */
  onSaved?: (steps: WorkflowStep[]) => void;
}

const ADVANCING: readonly string[] = ["Approve"];
const NO_ACTIONS: readonly string[] = [];
const WAYS: readonly AssignmentWay[] = ["User-based", "Project-based"];
const WAYS_WITH_VALUE: readonly AssignmentWay[] = [...WAYS, "Amount-based"];
const ADD_STAGE_ID = "workflow-add-stage";
/** The (i) beside the heading: a 36px target that takes no more room in the row than the icon. */
const TIP_TARGET = "hr-inline-action -m-2.5 h-9 w-9";

/* ── Reading ───────────────────────────────────────────────────────────────────────────────── */

interface EditorData {
  steps: WorkflowStep[];
  people: User[];
  projects: StageProjectRow[];
}

async function readEditorData(docId: string, defaults: WorkflowStep[]): Promise<EditorData> {
  const [workflow, users, projects] = await Promise.all([
    getDoc(doc(db, "workflows", docId)),
    getDocs(collection(db, "users")),
    readPmProjectList(),
  ]);
  return {
    steps: readStages(workflow.data(), defaults),
    people: await withDesignations(users.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as User)),
    projects: projects.map(({ id, name, active }) => ({ id, name, isActive: active })),
  };
}

export function WorkflowConfigurationEditor(props: WorkflowConfigurationEditorProps) {
  const { workflowDocId, defaultSteps } = props;
  /** How the last read ended: `data` is null when it failed. */
  const [read, setRead] = useState<{ docId: string; attempt: number; data: EditorData | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // An answer for a workflow that is no longer on screen must not fill the editor.
    let isStale = false;
    readEditorData(workflowDocId, defaultSteps).then(
      (data) => {
        if (!isStale) setRead({ docId: workflowDocId, attempt, data });
      },
      (error: unknown) => {
        if (isStale) return;
        console.error(`Failed to load the ${workflowDocId} workflow:`, error);
        setRead({ docId: workflowDocId, attempt, data: null });
      },
    );
    return () => {
      isStale = true;
    };
  }, [workflowDocId, defaultSteps, attempt]);

  if (read?.docId !== workflowDocId) {
    return (
      <div className="space-y-3" role="status">
        <span className="sr-only">Loading the approval stages</span>
        <Skeleton className="h-9 w-40 rounded-xl" />
        <Skeleton className="h-16 rounded-2xl" />
        <Skeleton className="h-16 rounded-2xl" />
      </div>
    );
  }
  if (!read.data) {
    // Never an empty list: it would read as "no stages", and saving it would erase the real ones.
    return (
      <PmLoadError
        message="The approval stages could not be loaded, so they cannot be changed right now. Nothing has been altered."
        onRetry={() => setAttempt((count) => count + 1)}
        retrying={read.attempt !== attempt}
      />
    );
  }
  return <StagesEditor key={workflowDocId} {...props} data={read.data} />;
}

/* ── Saving ────────────────────────────────────────────────────────────────────────────────── */

interface Clash {
  /** Who saved in the meantime, when that is known. */
  by: string;
  steps: WorkflowStep[];
}

/**
 * Puts the new stages in place of the ones the editor started from. When somebody else has saved
 * since, nothing is written and theirs come back instead.
 */
function writeStages(
  docId: string,
  defaults: WorkflowStep[],
  before: readonly WorkflowStep[],
  next: WorkflowStep[],
  user: Pick<User, "id" | "name">,
): Promise<Clash | null> {
  return runTransaction(db, async (transaction) => {
    const place = doc(db, "workflows", docId);
    const stored = (await transaction.get(place)).data();
    const current = readStages(stored, defaults);
    // The same as mine is no clash: a first try may have gone through with its answer lost.
    if (!sameStages(current, before) && !sameStages(current, next)) {
      return { by: String(stored?.updatedByName ?? ""), steps: current };
    }
    transaction.set(
      place,
      { steps: next, updatedAt: serverTimestamp(), updatedBy: user.id, updatedByName: user.name ?? "" },
      { merge: true },
    );
    return null;
  });
}

/* ── The stages ────────────────────────────────────────────────────────────────────────────── */

const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

function StagesEditor({
  data,
  workflowDocId,
  defaultSteps,
  allowedActions,
  canEdit,
  activityModule,
  activityAction,
  projectName,
  behaviourDescription,
  emptyStateDescription,
  subjectNoun,
  advancingActions = ADVANCING,
  valueName,
  canAskForFile = false,
  actionsWithoutComment = NO_ACTIONS,
  notice,
  onSaved,
}: WorkflowConfigurationEditorProps & { data: EditorData }) {
  const { user } = useAuth();
  const { toast } = useToast();
  /** The stages as they are stored, as far as is known here. */
  const [saved, setSaved] = useState(data.steps);
  const [steps, setSteps] = useState(data.steps);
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

  const ways = valueName ? WAYS_WITH_VALUE : WAYS;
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
  const activeProjects = useMemo(() => data.projects.filter((project) => project.isActive), [data.projects]);
  const isActive = (userId: string) => {
    const person = directory.get(userId);
    return person !== undefined && person.status !== "Inactive";
  };

  const setup: StageSetup = {
    actions: allowedActions,
    advancing: advancingActions,
    withoutComment: actionsWithoutComment,
    ways,
    valueName,
    canAskForFile,
    people,
    projects: data.projects,
    canEdit: canEdit && !isSaving,
  };

  const isChanged = canEdit && !sameStages(saved, steps);
  const problems = steps.map((step) => stageProblems(step, steps, advancingActions));
  const problemCount = problems.reduce((sum, found) => sum + found.length, 0);
  const gaps = steps.map((step) => approverGap(step, { ways, projects: activeProjects, isActive }));
  const isMoving = saved.length > 0 && movesWhatIsWaiting(saved, steps);

  const summaryOf = (step: WorkflowStep, index: number): string => {
    let who = "";
    if (step.assignmentType === "User-based") {
      who = stagePeople(step)
        .filter(Boolean)
        .map((id) => directory.get(id)?.name?.trim() || "Somebody who is no longer here")
        .join(" or ");
    } else if (step.assignmentType === "Project-based") {
      const set = activeProjects.length - projectsWithNobody(step, activeProjects).length;
      who = `By project, ${set} of ${activeProjects.length} set`;
    } else if (step.assignmentType === "Amount-based") {
      who = `By value, ${counted(valueBands(step).length, "level")}`;
    }
    return [
      who || "Nobody yet",
      Number.isFinite(step.tat) && step.tat > 0 ? counted(step.tat, "working hour") : "",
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

  /** Opens the first stage with something wrong and puts the cursor on it. */
  const showProblem = (step: WorkflowStep, problem: StageProblem) => {
    open(step.id);
    if (problem.field === "limits") {
      const bands = valueBands(step);
      const wrong = bands.find((_, position) => isLimitWrong(bands, position));
      focusSettingsField(limitFieldId(stageControlId(step.id, "approvers"), wrong?.id ?? ""));
      return;
    }
    const control = { name: "name", tat: "hours", actions: "actions" } as const;
    focusSettingsField(stageControlId(step.id, control[problem.field]));
  };

  const store = async () => {
    if (!user || isSaving) return;
    const next = toStoredStages(
      steps.map((step) => ({ ...step, name: step.name.trim(), description: step.description?.trim() ?? "" })),
    );
    setIsSaving(true);
    setFailure(null);
    try {
      const clash = await writeStages(workflowDocId, defaultSteps, saved, next, user);
      if (clash) {
        // From here on the changes are the ones to their stages, and Discard shows theirs.
        setSaved(clash.steps);
        setFailure({
          steps,
          text: `${clash.by || "Somebody else"} changed these stages while you were editing. Discard to see theirs, or save again to put yours in their place.`,
        });
        return;
      }
      const changes = changeWords(saved, next);
      setSaved(next);
      setSteps(next);
      setShowsProblems(false);
      setStageLinks(workflowDocId, next);
      onSaved?.(next);
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: activityModule,
        action: activityAction,
        details: { project: projectName ?? "", stepCount: next.length, changes },
      });
      toast({ title: "Approval stages saved", description: "They apply to every project from now on." });
    } catch (error) {
      console.error(`Failed to save the ${workflowDocId} workflow:`, error);
      setFailure({ steps, text: "The stages were not saved. Check the internet, then try again." });
    } finally {
      setIsSaving(false);
    }
  };

  const save = () => {
    const at = problems.findIndex((found) => found.length > 0);
    const problem = problems[at]?.[0];
    const step = steps[at];
    if (problem && step) {
      setShowsProblems(true);
      showProblem(step, problem);
      return;
    }
    if (!steps.length || isMoving || gaps.some(Boolean)) setIsAsking(true);
    else void store();
  };

  return (
    <section aria-labelledby="workflow-stages-title" className="min-w-0 space-y-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id="workflow-stages-title" className="text-base font-semibold tracking-tight">
            Stages
          </h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
            {steps.length}
          </span>
          <InfoTip label="About these stages" className={TIP_TARGET}>
            {behaviourDescription}
          </InfoTip>
        </div>
        {canEdit && steps.length ? (
          <Button id={ADD_STAGE_ID} type="button" variant="outline" size="sm" className="h-9" disabled={isSaving} onClick={add}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add stage
          </Button>
        ) : null}
      </div>

      {notice ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:px-5">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">{notice}</div>
        </div>
      ) : null}
      {canEdit ? null : (
        <p className="flex items-start gap-2.5 rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm sm:px-5">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          You can look at these stages, not change them. They serve every project, so changing them needs the “Edit Settings” right
          for all projects.
        </p>
      )}

      {steps.length ? (
        <ol className="space-y-3">
          {steps.map((step, index) => (
            <WorkflowStageCard
              key={`${round}-${step.id}`}
              step={step}
              index={index}
              count={steps.length}
              summary={summaryOf(step, index)}
              gap={gaps[index] ?? null}
              problems={showsProblems ? (problems[index] ?? []) : []}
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
            title="No approval stages"
            description={emptyStateDescription}
            action={
              canEdit ? (
                <Button id={ADD_STAGE_ID} type="button" size="sm" className="h-9" disabled={isSaving} onClick={add}>
                  <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Add the first stage
                </Button>
              ) : null
            }
          />
        </div>
      )}
      <span role="status" className="sr-only">
        {announcement}
      </span>

      {isChanged ? (
        <SettingsSaveBar
          summary={
            showsProblems && problemCount ? (
              <span className="text-rose-700">{counted(problemCount, "thing")} to put right before saving</span>
            ) : failure && failure.steps === steps ? (
              <span className="text-rose-700">{failure.text}</span>
            ) : (
              <span className="[overflow-wrap:anywhere]">Not saved yet: {changeWords(saved, steps)}</span>
            )
          }
          isSaving={isSaving}
          onDiscard={discard}
          onSave={save}
        />
      ) : null}
      <PlanLeaveGuard when={isChanged} isSaving={isSaving} />

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={steps.length ? "Save these stages?" : "Save with no stages?"}
        description={steps.length ? "Check this first:" : emptyStateDescription}
        confirmLabel={steps.length ? "Save anyway" : "Save with no stages"}
        cancelLabel="Keep editing"
        // The dialog closes at once: the bar beneath shows that it is saving, and why when it fails.
        onConfirm={() => void store()}
      >
        {steps.length ? (
          <ul className="max-h-[50vh] space-y-3 overflow-y-auto text-sm">
            {steps.map((step, index) =>
              gaps[index] ? (
                <ConfirmPoint key={step.id}>
                  <span className="font-semibold">{step.name.trim()}:</span> {gaps[index]} Any {subjectNoun} that gets there waits
                  until somebody is.
                </ConfirmPoint>
              ) : null,
            )}
            {isMoving ? (
              <ConfirmPoint>
                Any {subjectNoun} already in approval keeps its place in the order, so it may find itself at another stage.
              </ConfirmPoint>
            ) : null}
          </ul>
        ) : null}
      </ConfirmDialog>
    </section>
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
