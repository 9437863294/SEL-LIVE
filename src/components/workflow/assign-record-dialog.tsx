"use client";

/**
 * Gives a record that is stuck in a workflow to somebody: one waiting with nobody, or one at a stage
 * that was taken out, which first needs a stage to go to.
 *
 * Props only. The module decides who may do this, says where the record is, and writes the answer in
 * a transaction of its own (`lib/workflow-assign-desk.ts` finds the people and the deadline,
 * `lib/workflow-assign.ts` words the history line). When `onAssign` throws, the dialog stays open with
 * everything still in it and says why.
 */

import { useId, useMemo, useRef, useState } from "react";
import { Loader2, UserCheck } from "lucide-react";
import { DialogFailure } from "@/components/jmc/dialog-failure";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { SettingsPicker, personLine } from "@/components/project-management/settings-form-kit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { readableFailure } from "@/lib/project-management-jmc-desk";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface AssignRecordChoice {
  /** The stage it is at, or the one chosen for it when its own is gone. */
  stageId: string;
  /** Empty for the people the workflow sets for that stage. */
  personId: string;
  reason: string;
}

export interface AssignRecordDialogProps {
  /** What it is called: "JMC 12", "the survey of 4.2". */
  record: string;
  /** What it is about, under the title. */
  description?: string;
  /** The stages the workflow has now, in order. */
  stages: ReadonlyArray<{ id: string; name: string }>;
  /** The stage it waits at; "" when that one is no longer in the workflow. */
  stageId: string;
  /** The name of the stage it waits at, or waited at; "" when that is not known. */
  stageName: string;
  /** The directory; somebody who has left is not offered. */
  people: readonly User[];
  /** Saves it. The dialog is closed by the caller; when this throws it stays and says why. */
  onAssign: (choice: AssignRecordChoice) => Promise<void>;
  onClose: () => void;
}

const Required = () => (
  <span className="text-rose-600" aria-hidden="true">
    {" "}
    *
  </span>
);

export function AssignRecordDialog({
  record,
  description,
  stages,
  stageId,
  stageName,
  people,
  onAssign,
  onClose,
}: AssignRecordDialogProps) {
  const id = useId();
  const [target, setTarget] = useState(stageId);
  const [who, setWho] = useState<"stage" | "person">("stage");
  const [personId, setPersonId] = useState("");
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);

  const options = useMemo(
    () =>
      people
        .filter((person) => person.status !== "Inactive")
        .map((person) => ({ value: person.id, label: personLine(person), search: person.email }))
        .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })),
    [people],
  );

  const save = async () => {
    if (busyRef.current) return;
    const problem = !target
      ? "Choose the stage it goes to."
      : who === "person" && !personId
        ? "Choose the person."
        : !reason.trim()
          ? "Write the reason: it is kept in the history."
          : "";
    setFailure(problem);
    if (problem) return;
    busyRef.current = true;
    setIsBusy(true);
    try {
      await onAssign({ stageId: target, personId: who === "person" ? personId : "", reason: reason.trim() });
    } catch (error) {
      console.error("The record could not be assigned:", error);
      setFailure(readableFailure(error, "It could not be saved. Try again."));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  const change = <Value,>(set: (value: Value) => void) => (value: Value) => {
    set(value);
    setFailure("");
  };
  const chooseWho = change(setWho);
  const choices = [
    {
      value: "stage" as const,
      label: "The people set for the stage",
      detail: "As Settings has them now, under Approval workflow.",
    },
    { value: "person" as const, label: "One person", detail: "For this record only. The workflow stays as it is." },
  ];

  return (
    <Dialog open onOpenChange={(open) => (!open && !busyRef.current ? onClose() : undefined)}>
      <DialogContent
        className={PM_DIALOG.content}
        onInteractOutside={(event) => {
          if (isBusy || reason.trim() || personId) event.preventDefault();
        }}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">Assign {record}</DialogTitle>
          <DialogDescription className={cn("line-clamp-2", !description && "sr-only")} title={description}>
            {description || "Choose who acts on it next."}
          </DialogDescription>
        </DialogHeader>

        <div className={cn(PM_DIALOG.body, "relative space-y-5")}>
          {stageId ? (
            <p className="text-sm">
              It waits at <b className="font-semibold">{stageName || "its stage"}</b>.
            </p>
          ) : (
            <>
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {stageName ? `It waits at ${stageName}, which` : "It waits at a stage that"} is no longer in the
                workflow.{stages.length ? "" : " There is no stage left to send it to: add one in Settings first."}
              </p>
              {stages.length ? (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-stage`}>
                    Send it to
                    <Required />
                  </Label>
                  <Select value={target} onValueChange={change(setTarget)} disabled={isBusy}>
                    <SelectTrigger id={`${id}-stage`} className="text-left">
                      <SelectValue placeholder="Choose a stage" />
                    </SelectTrigger>
                    <SelectContent>
                      {stages.map((stage, index) => (
                        <SelectItem key={stage.id} value={stage.id}>
                          {index + 1}. {stage.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
            </>
          )}

          <fieldset disabled={isBusy} className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Who acts on it</legend>
            {choices.map((choice) => (
              <label
                key={choice.value}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                  who === choice.value ? "border-violet-600 bg-violet-50" : "border-border/60 hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-who`}
                  checked={who === choice.value}
                  onChange={() => chooseWho(choice.value)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
                />
                <span className="min-w-0 text-sm">
                  <span className="block font-medium">{choice.label}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{choice.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {who === "person" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-person`}>
                Person
                <Required />
              </Label>
              <SettingsPicker
                control={{ id: `${id}-person` }}
                value={personId}
                onChange={change(setPersonId)}
                options={options}
                placeholder="Choose a person"
                searchLabel="Search people"
                disabled={isBusy}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-reason`}>
              Reason
              <Required />
            </Label>
            <Textarea
              id={`${id}-reason`}
              rows={3}
              value={reason}
              disabled={isBusy}
              required
              onChange={(event) => change(setReason)(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Kept in the history. The time allowed at the stage starts again now.
            </p>
          </div>
        </div>

        {failure ? <DialogFailure>{failure}</DialogFailure> : null}
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isBusy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={isBusy || !stages.length} onClick={() => void save()}>
            {isBusy ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <UserCheck className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {isBusy ? "Saving…" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
