"use client";

/**
 * One stage in the workflow editor: closed, a line saying who acts and how long they have, with a
 * warning when nobody would; open, everything about it.
 */

import { useRef } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, Trash2 } from "lucide-react";
import { Segmented } from "@/components/project-management/controls/controls-ui";
import { INVALID_CONTROL, SettingsField, SettingsFieldError } from "@/components/project-management/settings-form-kit";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  PeopleByProject,
  PeopleByValue,
  SamePeople,
  type ChangeStage,
  type StagePeople,
  type StageProjectRow,
} from "@/components/workflow/stage-approvers";
import type { WorkflowStep } from "@/lib/types";
import {
  needsComment,
  stageActionNames,
  withAction,
  withAssignmentWay,
  withCommentRule,
  type AssignmentWay,
  type StageProblem,
} from "@/lib/workflow-editor";
import { cn } from "@/lib/utils";

/** What is the same for every stage of the workflow. */
export interface StageSetup {
  actions: readonly string[];
  /** The ones that move a document on. */
  advancing: readonly string[];
  /** The ones a comment cannot be asked for with. */
  withoutComment: readonly string[];
  ways: readonly AssignmentWay[];
  /** What "By value" goes by: "the indent's total". */
  valueName?: string;
  canAskForFile: boolean;
  people: StagePeople;
  projects: readonly StageProjectRow[];
  canEdit: boolean;
}

export type StageControl = "toggle" | "name" | "hours" | "instructions" | "approvers" | "actions" | "up" | "down";
export const stageControlId = (stageId: string, control: StageControl): string => `stage-${stageId}-${control}`;

/** The (i) beside a heading: a 36px target that takes no more room in the row than the icon. */
const TIP_TARGET = "hr-inline-action -m-2.5 h-9 w-9";

const WAY_LABELS: Partial<Record<AssignmentWay, string>> = {
  "User-based": "Same people",
  "Project-based": "By project",
  "Amount-based": "By value",
};

export function WorkflowStageCard({
  step,
  index,
  count,
  summary,
  gap,
  problems,
  setup,
  isOpen,
  onToggle,
  onChange,
  onMove,
  onRemove,
}: {
  step: WorkflowStep;
  index: number;
  count: number;
  /** Who acts and by when, in one line. */
  summary: string;
  /** Who is missing, in words. */
  gap: string | null;
  /** What has to be put right, once saving has been tried. */
  problems: readonly StageProblem[];
  setup: StageSetup;
  isOpen: boolean;
  onToggle: () => void;
  onChange: ChangeStage;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { canEdit, ways } = setup;
  const bodyId = `stage-${step.id}-body`;
  const approversId = stageControlId(step.id, "approvers");
  const actionsId = stageControlId(step.id, "actions");
  const problemOf = (field: StageProblem["field"]) => problems.find((problem) => problem.field === field)?.text;
  const actionNames = stageActionNames(step);
  const name = step.name.trim() || `Stage ${index + 1}`;

  /** What was chosen under each way, so looking at another one and coming back loses nothing. */
  const chosenUnder = useRef<Partial<Record<AssignmentWay, WorkflowStep["assignedTo"]>>>({});
  const chooseWay = (way: AssignmentWay) => {
    if (way === step.assignmentType) return;
    chosenUnder.current[step.assignmentType] = step.assignedTo;
    const before = chosenUnder.current[way];
    onChange((current) =>
      before ? ({ ...current, assignmentType: way, assignedTo: before } as WorkflowStep) : withAssignmentWay(current, way),
    );
  };

  return (
    <li className="min-w-0 rounded-2xl border border-border/60 bg-card shadow-sm">
      <h3 className="px-4 py-3 sm:px-5">
        <button
          id={stageControlId(step.id, "toggle")}
          type="button"
          aria-expanded={isOpen}
          aria-controls={isOpen ? bodyId : undefined}
          onClick={onToggle}
          className="flex w-full min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-sm font-bold tabular-nums text-violet-700"
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-snug tracking-tight [overflow-wrap:anywhere]">{name}</span>
            <span className="block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{summary}</span>
            {gap ? (
              <span className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-800">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{gap}</span>
              </span>
            ) : null}
          </span>
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </h3>

      {isOpen ? (
        <div id={bodyId} className="space-y-6 border-t border-border/60 px-4 py-4 sm:px-5">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
              <SettingsField id={stageControlId(step.id, "name")} label="Stage name" required error={problemOf("name")}>
                {(control) => (
                  <Input
                    {...control}
                    value={step.name}
                    maxLength={80}
                    autoComplete="off"
                    disabled={!canEdit}
                    placeholder="e.g. Verification"
                    className={cn(problemOf("name") && INVALID_CONTROL)}
                    onChange={(event) => onChange((current) => ({ ...current, name: event.target.value }))}
                  />
                )}
              </SettingsField>
              <SettingsField
                id={stageControlId(step.id, "hours")}
                label="Time allowed"
                required
                error={problemOf("tat")}
                info="Only working hours count: nights, weekly offs and holidays are left out. Past it, the approval shows as overdue."
              >
                {(control) => (
                  <div className="flex items-center gap-2">
                    <Input
                      {...control}
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      value={Number.isFinite(step.tat) ? step.tat : ""}
                      disabled={!canEdit}
                      className={cn("w-24 text-right tabular-nums", problemOf("tat") && INVALID_CONTROL)}
                      onChange={(event) => {
                        const { value } = event.target;
                        onChange((current) => ({ ...current, tat: value === "" ? Number.NaN : Number(value) }));
                      }}
                    />
                    <span className="whitespace-nowrap text-sm text-muted-foreground">working hours</span>
                  </div>
                )}
              </SettingsField>
            </div>
            <SettingsField
              id={stageControlId(step.id, "instructions")}
              label="Instructions"
              info="What to check here. The approvers read it at the top of the stage’s page."
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={2}
                  maxLength={600}
                  value={step.description ?? ""}
                  disabled={!canEdit}
                  placeholder="e.g. Check the quantities against the drawing"
                  onChange={(event) => onChange((current) => ({ ...current, description: event.target.value }))}
                />
              )}
            </SettingsField>
          </div>

          <div role="group" aria-labelledby={`${approversId}-title`} className="space-y-3">
            <div className="flex items-center gap-2">
              <h4 id={`${approversId}-title`} className="text-sm font-semibold">
                Who approves
              </h4>
              <InfoTip label="About who approves" className={TIP_TARGET}>
                <span className="block">
                  Where two people are set, both are asked at the same time and either of them can act.
                </span>
                {setup.valueName ? (
                  <span className="mt-1.5 block">
                    “By value” goes by {setup.valueName}. A value of exactly a limit belongs to the lower one.
                  </span>
                ) : null}
              </InfoTip>
            </div>
            <Segmented
              labelledBy={`${approversId}-title`}
              value={ways.includes(step.assignmentType) ? step.assignmentType : ""}
              options={ways.map((way) => ({ value: way, label: WAY_LABELS[way] ?? way }))}
              onChange={chooseWay}
              disabled={!canEdit}
              className="w-full sm:w-fit"
              itemClassName="px-2 sm:px-4"
            />
            {step.assignmentType === "User-based" ? (
              <SamePeople id={approversId} step={step} people={setup.people} canEdit={canEdit} onChange={onChange} />
            ) : step.assignmentType === "Project-based" ? (
              <PeopleByProject
                id={approversId}
                step={step}
                projects={setup.projects}
                people={setup.people}
                canEdit={canEdit}
                onChange={onChange}
              />
            ) : ways.includes(step.assignmentType) ? (
              <PeopleByValue
                id={approversId}
                step={step}
                people={setup.people}
                problem={problemOf("limits")}
                canEdit={canEdit}
                onChange={onChange}
              />
            ) : null}
          </div>

          <div role="group" aria-labelledby={`${actionsId}-title`} className="space-y-2">
            <h4 id={`${actionsId}-title`} className="text-sm font-semibold">
              What they can do
            </h4>
            <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
              {setup.actions.map((action, position) => {
                const isOn = actionNames.includes(action);
                const boxId = position === 0 ? actionsId : `${actionsId}-${position}`;
                return (
                  <li key={action} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 px-3">
                    <label htmlFor={boxId} className="flex min-h-11 min-w-0 items-center gap-2.5 text-sm font-medium">
                      <Checkbox
                        id={boxId}
                        checked={isOn}
                        disabled={!canEdit}
                        onCheckedChange={(checked) =>
                          onChange((current) => withAction(current, action, checked === true, setup.actions))
                        }
                      />
                      <span className="min-w-0">
                        {action}
                        {setup.advancing.includes(action) ? (
                          <span className="font-normal text-muted-foreground max-sm:sr-only"> (moves it on)</span>
                        ) : null}
                      </span>
                    </label>
                    {isOn && !setup.withoutComment.includes(action) ? (
                      <label className="flex min-h-11 items-center gap-2 text-[13px] text-muted-foreground">
                        <Checkbox
                          checked={needsComment(step, action)}
                          disabled={!canEdit}
                          aria-label={`A comment is needed to ${action}`}
                          onCheckedChange={(checked) =>
                            onChange((current) => withCommentRule(current, action, checked === true))
                          }
                        />
                        Comment needed
                      </label>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {problemOf("actions") ? (
              <SettingsFieldError id={`${actionsId}-problem`}>{problemOf("actions")}</SettingsFieldError>
            ) : null}
            {setup.canAskForFile ? (
              <label className="flex min-h-11 w-fit items-center gap-2.5 text-sm font-medium">
                <Checkbox
                  checked={step.upload === "Required"}
                  disabled={!canEdit}
                  onCheckedChange={(checked) =>
                    onChange((current) => ({ ...current, upload: checked === true ? "Required" : "Optional" }))
                  }
                />
                A file has to be attached with the decision
              </label>
            ) : null}
          </div>

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
              <Button
                id={stageControlId(step.id, "up")}
                type="button"
                variant="outline"
                size="sm"
                className="h-9 max-sm:flex-1"
                disabled={index === 0}
                onClick={() => onMove(-1)}
              >
                <ArrowUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Move up
              </Button>
              <Button
                id={stageControlId(step.id, "down")}
                type="button"
                variant="outline"
                size="sm"
                className="h-9 max-sm:flex-1"
                disabled={index === count - 1}
                onClick={() => onMove(1)}
              >
                <ArrowDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Move down
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-destructive hover:text-destructive max-sm:w-full sm:ml-auto"
                onClick={onRemove}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Remove stage
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
