"use client";

/**
 * Raising an indent, and correcting one that is still a draft.
 *
 * The page loads the data and mounts this with a `key`, so opening another project or another draft
 * starts a fresh form instead of carrying the last one's lines across.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FilePlus2, Info, Loader2, Save, SendHorizontal } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { BoqMultiSelectDialog } from "@/components/billing-recon/BoqMultiSelectDialog";
import { FormField, focusField } from "@/components/indent/form-field";
import { IndentLinesEditor, indentFieldId } from "@/components/indent/indent-lines-editor";
import { submitDraftIndent } from "@/components/indent/submit-indent";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  indentAvailability,
  indentLinesToStore,
  indentRowForBoqItem,
  indentRowProblems,
  isBlankIndentRow,
  isBoqHeading,
  type IndentAvailability,
  type IndentBoqItem,
  type IndentFormRow,
} from "@/lib/project-management-indent-form";
import { createIndentDraft, updateIndentDraft } from "@/lib/project-management-indent-entries";
import { INDENT_ACTIVITY_MODULE, type PmIndentContext } from "@/lib/project-management-indent-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import type { ActionLog, BoqItem, WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface IndentFormStart {
  indentDate: string;
  requiredDate: string;
  remarks: string;
  rows: IndentFormRow[];
}

/** The draft being edited. */
export interface EditedIndent {
  id: string;
  indentNumber: string;
  /** `updatedAt` as it was opened, so somebody else's save in between is not overwritten. */
  version: number;
  /** The reviewer's last request, on an indent that was sent back. */
  sentBack: ActionLog | null;
}

/** What makes the form different from how it was opened; row ids are the page's own. */
const contentOf = (start: IndentFormStart): string =>
  JSON.stringify([
    start.indentDate,
    start.requiredDate,
    start.remarks,
    start.rows
      .filter((row) => !isBlankIndentRow(row))
      .map((row) => [row.boqItemId, row.description, row.unit, row.requestedQty, row.rateInput]),
  ]);

export function IndentForm({
  context,
  projectName,
  back,
  boqItems,
  reservedQty,
  tolerancePct,
  steps,
  start,
  editing,
  isFromPlanner,
  variationHref,
}: {
  context: PmIndentContext;
  projectName: string;
  back: BackNavigation;
  boqItems: IndentBoqItem[];
  /** Quantity already taken per BOQ item, without the draft being edited. */
  reservedQty: ReadonlyMap<string, number>;
  tolerancePct: number;
  /** The approval stages, or null when they could not be read: then only "Save draft" is offered. */
  steps: WorkflowStep[] | null;
  start: IndentFormStart;
  editing: EditedIndent | null;
  /** The quantities were filled in from the Requirement Planner. */
  isFromPlanner: boolean;
  variationHref: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { field } = useFieldControl("indentNew");

  const [indentDate, setIndentDate] = useState(start.indentDate);
  const [requiredDate, setRequiredDate] = useState(start.requiredDate);
  const [remarks, setRemarks] = useState(start.remarks);
  const [rows, setRows] = useState<IndentFormRow[]>(start.rows);
  /** A save has been tried, so what is missing is now worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [saving, setSaving] = useState<"" | "draft" | "submit">("");
  const [isDone, setIsDone] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);

  const opened = useMemo(() => contentOf(start), [start]);
  const isDirty = contentOf({ indentDate, requiredDate, remarks, rows }) !== opened;
  useUnsavedGuard(isDirty && !saving && !isDone);

  const availability = useMemo(
    () =>
      new Map<string, IndentAvailability>(
        boqItems.map((item) => [item.id, indentAvailability(item, reservedQty.get(item.id) ?? 0, tolerancePct)]),
      ),
    [boqItems, reservedQty, tolerancePct],
  );

  const pickable = useMemo(
    () => boqItems.filter((item) => !isBoqHeading(item)) as unknown as BoqItem[],
    [boqItems],
  );

  const settings = {
    indentDate: field("indentDate"),
    requiredDate: field("requiredDate"),
    remarks: field("remarks"),
  };
  const isMissing = (key: keyof typeof settings, value: string) =>
    settings[key].visible && settings[key].required && !value.trim();
  const errors = {
    indentDate: indentDate ? "" : `Choose the ${settings.indentDate.label.toLowerCase()}.`,
    requiredDate: isMissing("requiredDate", requiredDate)
      ? `Choose the ${settings.requiredDate.label.toLowerCase()}.`
      : settings.requiredDate.visible && requiredDate && indentDate && requiredDate < indentDate
        ? `This is before the ${settings.indentDate.label.toLowerCase()}.`
        : "",
    remarks: isMissing("remarks", remarks) ? `Fill in ${settings.remarks.label.toLowerCase()}.` : "",
  };
  const rowProblems = indentRowProblems(rows, (row) => availability.get(row.boqItemId)?.available ?? null);
  const hasNoItems = rows.every(isBlankIndentRow);

  const save = async (then: "draft" | "submit") => {
    if (!user || isBusy.current) return;
    setWasTried(true);
    const firstProblem = errors.indentDate
      ? "indent-date"
      : errors.requiredDate
        ? "indent-required-date"
        : errors.remarks
          ? "indent-remarks"
          : hasNoItems
            ? indentFieldId(rows[0].rowId, rows[0].kind === "free" ? "description" : "item")
            : rowProblems.length
              ? indentFieldId(rowProblems[0].rowId, rowProblems[0].field)
              : "";
    if (firstProblem) {
      focusField(firstProblem);
      return;
    }

    isBusy.current = true;
    setSaving(then);
    const input = { indentDate, requiredDate, remarks: remarks.trim(), items: indentLinesToStore(rows) };
    const totalAmount = input.items.reduce((sum, item) => sum + item.lineTotal, 0);
    let saved: { id: string; indentNumber: string };
    try {
      const actor = { id: user.id, name: user.name ?? "" };
      if (editing) {
        await updateIndentDraft({
          projectId: context.globalProjectId,
          indentId: editing.id,
          openedVersion: editing.version,
          input,
          actor,
        });
        saved = editing;
      } else {
        saved = await createIndentDraft({
          project: { mappingId: context.mappingId, projectName, globalProjectId: context.globalProjectId },
          input,
          actor,
        });
      }
    } catch (error) {
      console.error("Failed to save the indent:", error);
      toast({
        title: "The indent was not saved",
        description: `${failureMessage(error, "Check the internet and try again.")} What you typed is still here.`,
        variant: "destructive",
      });
      isBusy.current = false;
      setSaving("");
      return;
    }

    setIsDone(true);
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: INDENT_ACTIVITY_MODULE,
      action: editing ? "Edit Draft Indent" : "Create Indent",
      recordId: saved.id,
      recordRef: saved.indentNumber,
      details: {
        indentNumber: saved.indentNumber,
        project: projectName,
        items: input.items.length,
        totalAmount,
      },
    });

    if (then === "submit" && steps) {
      try {
        const outcome = await submitDraftIndent({
          projectId: context.globalProjectId,
          projectName,
          indent: { ...saved, totalAmount },
          steps,
          user,
          users,
        });
        toast({
          title: outcome.title,
          description: outcome.description,
          variant: outcome.needsAttention ? "destructive" : undefined,
        });
      } catch (error) {
        console.error("Failed to submit the saved indent:", error);
        toast({
          title: "Saved, but not submitted",
          description: `${saved.indentNumber} is a draft in the register. ${failureMessage(error, "Try Submit there again.")}`,
          variant: "destructive",
        });
      }
    } else {
      toast({
        title: editing ? "Changes saved" : "Indent saved as a draft",
        description: `${saved.indentNumber}. Submit it from the register when it is ready for approval.`,
      });
    }
    // Replaces the form in the history, so Back from the register does not reopen it.
    markNextNavigationAsReplace();
    router.replace(context.indentHref("register"));
  };

  const addPicked = (picked: BoqItem[]) =>
    setRows((current) => {
      const used = new Set(current.map((row) => row.boqItemId).filter(Boolean));
      const added = (picked as unknown as IndentBoqItem[])
        .filter((item) => !used.has(item.id))
        .map((item) => indentRowForBoqItem(item));
      if (!added.length) return current;
      const kept = current.filter((row) => !isBlankIndentRow(row));
      return [...kept, ...added];
    });

  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isDirty && !isDone && !event.ctrlKey && !event.metaKey && event.button === 0) {
      event.preventDefault();
      setIsLeaving(true);
      return;
    }
    back.onClick(event);
  };

  const isSaving = saving !== "" || isDone;
  const canSubmit = steps !== null;

  return (
    <PmShell>
      <PageHeader
        sticky
        title={editing ? `Edit ${editing.indentNumber}` : "New indent"}
        icon={FilePlus2}
        breadcrumbs={[
          { label: projectName, href: `/project-management?project=${encodeURIComponent(context.mappingId)}` },
          { label: "Indent", href: context.indentHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={leave}
        actions={
          <>
            <Button
              type="button"
              variant={canSubmit ? "outline" : "default"}
              size="sm"
              onClick={() => void save("draft")}
              disabled={isSaving}
            >
              {saving === "draft" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Save draft
            </Button>
            {canSubmit ? (
              <Button type="button" size="sm" onClick={() => void save("submit")} disabled={isSaving}>
                {saving === "submit" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <SendHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                Save and submit
              </Button>
            ) : null}
          </>
        }
      />

      <PmContent className="space-y-4">
        {editing?.sentBack ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">
              <span className="font-semibold">
                {editing.sentBack.userName || "A reviewer"} sent this back
                {editing.sentBack.stepName ? ` at ${editing.sentBack.stepName}` : ""}.
              </span>{" "}
              {editing.sentBack.comment
                ? `“${editing.sentBack.comment}”`
                : "No comment was left; ask what should change."}
            </p>
          </div>
        ) : null}
        {isFromPlanner ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0">
              Quantities are filled in from the requirement planner. Change any you need less of now.
            </p>
          </div>
        ) : null}

        <section
          aria-labelledby="indent-details-title"
          className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
        >
          <h2 id="indent-details-title" className="mb-3 text-base font-semibold">
            Details
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <FormField id="indent-date" setting={settings.indentDate} error={wasTried ? errors.indentDate : ""}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={indentDate}
                  disabled={isSaving}
                  onChange={(event) => setIndentDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField
              id="indent-required-date"
              setting={settings.requiredDate}
              info="The day the material is needed at site. Buyers and approvers see it on the indent."
              // A date in the wrong order is worth saying at once; an empty one, only on saving.
              error={wasTried || requiredDate ? errors.requiredDate : ""}
            >
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  min={indentDate || undefined}
                  value={requiredDate}
                  disabled={isSaving}
                  onChange={(event) => setRequiredDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField
              id="indent-remarks"
              setting={settings.remarks}
              error={wasTried ? errors.remarks : ""}
              className="sm:col-span-2"
            >
              {({ className, ...control }) => (
                <Textarea
                  {...control}
                  className={cn("min-h-[2.5rem] text-sm", className)}
                  rows={2}
                  value={remarks}
                  disabled={isSaving}
                  placeholder="Anything the approver or buyer should know"
                  onChange={(event) => setRemarks(event.target.value)}
                />
              )}
            </FormField>
          </div>
        </section>

        <IndentLinesEditor
          rows={rows}
          onChange={(update) => setRows((current) => update(current))}
          boqItems={boqItems}
          availabilityOf={(boqItemId) => availability.get(boqItemId) ?? null}
          showMissing={wasTried}
          error={wasTried && hasNoItems ? "Add at least one item with a quantity." : ""}
          disabled={isSaving}
          variationHref={variationHref}
          onAddFromBoq={() => setIsPicking(true)}
        />
      </PmContent>

      <BoqMultiSelectDialog
        isOpen={isPicking}
        onOpenChange={setIsPicking}
        boqItems={pickable}
        onConfirm={addPicked}
        alreadyAddedItems={rows.filter((row) => row.boqItemId).map((row) => ({ id: row.boqItemId }))}
      />

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description={
          editing
            ? "The changes to this draft will be lost."
            : "This indent has not been saved, so its items will be lost."
        }
        confirmLabel="Leave"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => back.go()}
      />
    </PmShell>
  );
}
