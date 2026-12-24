"use client";

/**
 * The choice over a module's approval stages: whether its register decides, as it always has, or the
 * stages set up below. One workflow serves every project, so the choice does too.
 */

import { useCallback, useId, useState, type ReactNode } from "react";
import { AlertTriangle, Eye, Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { setStagesInUse } from "@/components/project-management/workflow-stage-links";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  readDecisionChoice,
  saveDecisionRoute,
  type DecisionActor,
} from "@/lib/project-management-decision-requests";
import type { DecisionRoute } from "@/lib/project-management-decision-stages";
import { failureMessage } from "@/lib/project-management-supply-messages";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";
import { approverGap } from "@/lib/workflow-editor";

const OFFLINE = "There is no internet connection, so nothing was changed. Try again once you are connected.";

/** The choice as it is stored, with the stages it would run on. `defaults` is a constant of the module. */
export function useDecisionRoute(workflowDocId: string, defaults: WorkflowStep[]) {
  const read = useCallback(() => readDecisionChoice(workflowDocId, defaults), [workflowDocId, defaults]);
  const load = useProjectLoad(workflowDocId, read);
  /** What was saved from this page since it was read. */
  const [saved, setSaved] = useState<{ route?: DecisionRoute; steps?: WorkflowStep[] }>({});

  return {
    error: load.error,
    isReloading: load.isReloading,
    reload: load.reload,
    /** Null while it is not known. */
    route: saved.route ?? load.data?.route ?? null,
    steps: saved.steps ?? load.data?.steps ?? [],
    /** For the editor below, so that the card speaks of the stages as they are now. */
    onStagesSaved: useCallback((steps: WorkflowStep[]) => setSaved((current) => ({ ...current, steps })), []),
    choose: async (route: DecisionRoute, actor: DecisionActor) => {
      await saveDecisionRoute(workflowDocId, defaults, route, actor);
      setSaved((current) => ({ ...current, route }));
      // The sidebar lists the stages only while they decide.
      setStagesInUse(workflowDocId, route === "stages");
    },
  };
}

/** Who is missing at a stage, as far as the stage itself tells. The editor below knows the projects too. */
const gapAt = (step: WorkflowStep): string | null =>
  approverGap(step, {
    ways: ["User-based", "Project-based", "Amount-based"],
    projects: [],
    isActive: () => true,
  });

export function DecisionRouteCard({
  decision,
  canEdit,
  activityModule,
  activityAction,
  projectName,
  words,
}: {
  decision: ReturnType<typeof useDecisionRoute>;
  /** One workflow serves every project, so this is the right to change it for all of them. */
  canEdit: boolean;
  activityModule: string;
  activityAction: string;
  projectName: string;
  words: {
    /** "How a clearance is decided". */
    title: string;
    /** "clearance", and "clearances". */
    one: string;
    many: string;
    /** What each way means, under its name. */
    register: string;
    stages: string;
    /** Completes "From now on …" in the question before each change. */
    toStages: string;
    toRegister: string;
  };
}) {
  const id = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  /** Kept after it is answered, so the dialog does not change its words while it closes. */
  const [asked, setAsked] = useState<DecisionRoute>("stages");
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const { route, steps } = decision;

  if (route === null) {
    return decision.error ? (
      <PmLoadError
        message={`${words.title}: this could not be read, so it cannot be changed right now. ${decision.error}`}
        onRetry={decision.reload}
        retrying={decision.isReloading}
      />
    ) : (
      <div role="status" aria-label="Loading how it is decided">
        <Skeleton className="h-40 w-full rounded-2xl lg:h-32" />
      </div>
    );
  }

  const gaps = steps.flatMap((step) => {
    const gap = gapAt(step);
    return gap ? [{ id: step.id, name: step.name, gap }] : [];
  });
  const hasStages = steps.length > 0;
  const isLocked = !canEdit || isSaving;

  const choose = async () => {
    if (!user) return;
    const fail = (text: string) => {
      toast({ title: "The choice was not saved", description: text, variant: "destructive" });
      // Leaves the question open, so it can be tried again.
      throw new Error(text);
    };
    if (!navigator.onLine) fail(OFFLINE);
    setIsSaving(true);
    try {
      await decision.choose(asked, { id: user.id, name: user.name });
    } catch (error) {
      console.error("The way of deciding could not be saved:", error);
      fail(failureMessage(error, "Check the internet, then try again."));
    } finally {
      setIsSaving(false);
    }
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: activityModule,
      action: activityAction,
      details: { project: projectName, decidedThrough: asked === "stages" ? "Approval stages" : "Register" },
    });
    toast({
      title: `${words.many.charAt(0).toUpperCase()}${words.many.slice(1)} are now decided ${
        asked === "stages" ? "through the approval stages" : "on the register"
      }`,
      description: "It holds for every project, for what is submitted from now on.",
    });
  };

  const options: Array<{ value: DecisionRoute; name: string; meaning: ReactNode }> = [
    { value: "register", name: "Decided on the register", meaning: words.register },
    { value: "stages", name: "Decided through the approval stages", meaning: words.stages },
  ];

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
    >
      <div className="mb-3 flex items-center gap-1.5">
        <h2 id={`${id}-title`} className="text-base font-semibold tracking-tight">
          {words.title}
        </h2>
        <InfoTip label="About this choice">
          It holds for every project, for every {words.one} submitted from then on. One already in approval goes on
          through its stages, and one already waiting on the register is decided there. Changing it needs the “Edit
          Settings” right for all projects.
        </InfoTip>
        {isSaving ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" /> : null}
      </div>
      <RadioGroup
        value={route}
        onValueChange={(value) => {
          setAsked(value === "stages" ? "stages" : "register");
          setIsAsking(true);
        }}
        disabled={isLocked}
        aria-labelledby={`${id}-title`}
        className="grid-cols-1 lg:grid-cols-2"
      >
        {options.map((option) => {
          const isOut = isLocked || (option.value === "stages" && !hasStages && route !== "stages");
          return (
            <Label
              key={option.value}
              htmlFor={`${id}-${option.value}`}
              className={cn(
                "flex min-h-11 items-start gap-3 rounded-xl border p-3 font-normal leading-normal",
                route === option.value ? "border-primary bg-primary/5" : "border-border/60",
                isOut ? "cursor-default" : "cursor-pointer",
              )}
            >
              <RadioGroupItem
                id={`${id}-${option.value}`}
                value={option.value}
                disabled={isOut}
                className="mt-0.5 shrink-0"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block text-sm font-semibold">{option.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {option.meaning}
                  {option.value === "stages" && !hasStages ? " Add a stage below first." : ""}
                </span>
              </span>
            </Label>
          );
        })}
      </RadioGroup>

      {route === "stages" && !hasStages ? (
        <Warning>There is no stage left, so the register decides until one is added below.</Warning>
      ) : null}
      {route === "stages" && gaps.length ? (
        <Warning>
          {gaps.map((entry) => `${entry.name}: ${entry.gap}`).join(" ")} Nothing can be sent to a stage before somebody is
          named there.
        </Warning>
      ) : null}
      {canEdit ? null : (
        <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Changing this needs the “Edit Settings” right for all projects.
        </p>
      )}

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={asked === "stages" ? "Decide through the approval stages?" : "Decide on the register?"}
        description={
          asked === "stages"
            ? `From now on ${words.toStages}. That holds for every project. A ${words.one} already waiting on the register is still decided there.`
            : `From now on ${words.toRegister}. That holds for every project. A ${words.one} already in approval goes on through its stages.`
        }
        confirmLabel={asked === "stages" ? "Use the stages" : "Use the register"}
        cancelLabel="Leave as it is"
        onConfirm={choose}
      >
        {asked === "stages" && gaps.length ? (
          <ul className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {gaps.map((entry) => (
              <li key={entry.id} className="min-w-0 break-words">
                <span className="font-medium">{entry.name}:</span> {entry.gap}
              </li>
            ))}
            <li>Name somebody there first: until then no {words.one} can be sent to that stage.</li>
          </ul>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
