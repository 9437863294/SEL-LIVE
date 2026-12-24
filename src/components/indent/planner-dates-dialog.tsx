"use client";

/**
 * One required-at-site date for every chosen line of the planner.
 *
 * Give it a new `key` each time it is asked: it is open from the moment it is mounted.
 */

import { useState, type FormEvent } from "react";
import { CalendarCheck2, Loader2 } from "lucide-react";
import { DialogFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
import { FormField, focusField } from "@/components/indent/form-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isPlannerDate } from "@/lib/project-management-planner-register";
import { failureMessage } from "@/lib/project-management-supply-messages";

const FIELD_ID = "planner-required-date";

export function PlannerDatesDialog({
  count,
  datedCount,
  onSave,
}: {
  /** How many lines were chosen. */
  count: number;
  /** How many of them have a date already. */
  datedCount: number;
  /** Rejects with what went wrong. */
  onSave: (date: string) => Promise<void>;
}) {
  const [isOpen, setIsOpen] = useState(true);
  const [date, setDate] = useState("");
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const returnFocus = useReturnFocus();
  const items = `${count.toLocaleString("en-IN")} item${count === 1 ? "" : "s"}`;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    if (!date || !isPlannerDate(date)) {
      setProblem("Enter the full date.");
      focusField(FIELD_ID);
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      await onSave(date);
      setIsOpen(false);
    } catch (error) {
      console.error("Failed to save the required dates:", error);
      setFailure(failureMessage(error, "Check the internet and try again."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (isSaving ? undefined : setIsOpen(open))}>
      <DialogContent className={PM_DIALOG.content} onCloseAutoFocus={returnFocus}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Set the required date of {items}</DialogTitle>
          <DialogDescription>The day the material has to be at site.</DialogDescription>
        </DialogHeader>
        {/* `contents`: on a phone the dialog lays out its header, body and footer itself. */}
        <form className="contents" onSubmit={(event) => void save(event)} noValidate>
          <div className={PM_DIALOG.body}>
            <FormField id={FIELD_ID} setting={{ label: "Required at site", required: true }} error={problem}>
              {(control) => (
                <Input
                  type="date"
                  min="2000-01-01"
                  max="2099-12-31"
                  {...control}
                  value={date}
                  disabled={isSaving}
                  onChange={(event) => {
                    setDate(event.target.value);
                    setProblem("");
                  }}
                />
              )}
            </FormField>
            {datedCount ? (
              <DialogWarning>
                {datedCount === count
                  ? count === 1
                    ? "It has a date already, which this one replaces."
                    : "They all have a date already, which this one replaces."
                  : `${datedCount.toLocaleString("en-IN")} of them ${datedCount === 1 ? "has" : "have"} a date already, which this one replaces.`}
              </DialogWarning>
            ) : null}
            <DialogFailure>{failure}</DialogFailure>
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <CalendarCheck2 className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Set date
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
