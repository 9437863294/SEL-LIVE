"use client";

/**
 * Raising a manufacturing clearance, finishing one that is still a draft, and correcting one that its
 * approval sent back.
 *
 * It is built around the balance rather than the item list, because the balance is the thing that
 * goes wrong: every line shows what was ordered, cleared and held beside what is free, and a line
 * that cannot be chosen says why.
 *
 * What is checked here is a courtesy to the person typing. The check that counts runs inside a
 * transaction when the clearance is submitted (`project-management-mc-service.ts`), because two
 * people can pass this one at the same moment. Who decides it is worked out then too: the register,
 * or the first of the approval stages, as the workflow is set at that moment.
 *
 * The page loads the balances and mounts this with a `key`, so another project or another draft
 * starts a fresh form.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { Factory, FilePlus2, Loader2, Save, Send } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { approvalResolvers, handover } from "@/components/indent/approval-support";
import { FieldError, FormField, focusField } from "@/components/indent/form-field";
import { DrawingConcernList, DrawingLoadError, drawingQuestion } from "@/components/mc/drawing-concerns";
import {
  LinePicker,
  useLinePicker,
  type ChosenLines,
  type PickerLine,
} from "@/components/mc/line-picker";
import { Notice } from "@/components/mc/page-gate";
import { checkDrawingsNow, useDrawingWatch, type DrawingWatch } from "@/components/mc/use-drawing-check";
import { mcFailure } from "@/components/mc/use-mc-workspace";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmShell } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { todayIso } from "@/lib/iso-date";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import { orderValue } from "@/lib/project-management-decision-stages";
import {
  drawingRefusal,
  drawingWarning,
  openDrawingsText,
  type DrawingCheck,
} from "@/lib/project-management-drawing-check";
import { openMcApproval } from "@/lib/project-management-mc-approval";
import { poLineKey, validateMcGrouping, type PoLineLedger } from "@/lib/project-management-mc-quantity";
import {
  checkMcForm,
  mcLineAvailability,
  parseQtyInput,
  plural,
  sumByUnit,
  unitTotalText,
  type LineAvailability,
  type McRegisterRecord,
} from "@/lib/project-management-mc-register";
import {
  createMcDocument,
  effectiveQtyByLineKey,
  type McApprovalOpening,
  type McDraftLine,
  type McWorkspace,
} from "@/lib/project-management-mc-service";
import type { PmMcContext } from "@/lib/project-management-mc-workflow";
import { missingFieldText } from "@/lib/project-management-settings-fields";
import type { ActionLog } from "@/lib/types";
import { cn } from "@/lib/utils";

interface OrderLine extends PickerLine {
  ledger: PoLineLedger;
  boqItemId?: string;
  /** The order's rate, for the approvers who are chosen by value. */
  rate?: number;
  vendorId: string;
  /** Something is left to clear on it, whatever its drawings say. */
  hasBalance: boolean;
}

interface VendorOption {
  vendorId: string;
  vendorName: string;
  /** Lines that can go on a new clearance now. */
  open: number;
}

const FIGURES = [
  { key: "ordered", header: "Ordered" },
  { key: "cancelled", header: "Cancelled" },
  { key: "cleared", header: "Cleared" },
  { key: "held", header: "Awaiting decision" },
];

/** Settings › Checks is at "Stop" and the item's drawing is not approved; the Drawing column names it. */
const waitingForDrawing = (count: number): LineAvailability => ({
  state: "waiting",
  label: "Drawing not approved",
  reason: `Its ${count === 1 ? "drawing is" : "drawings are"} not approved yet. The line can be cleared after that.`,
});

/** Every line of the issued orders, with its balance, its vendor and its open drawings. */
function orderLines(workspace: McWorkspace, { level, openOf }: Pick<DrawingWatch, "level" | "openOf">): OrderLine[] {
  return workspace.poLines.flatMap((line) => {
    const id = poLineKey(line.poId, line.poLineId);
    const ledger = workspace.ledgers.get(id);
    if (!ledger) return [];
    const balance = mcLineAvailability(ledger);
    const hasBalance = balance.state === "ready";
    const drawings = openOf(line.boqItemId);
    const availability =
      hasBalance && drawings.length && level === "stop" ? waitingForDrawing(drawings.length) : balance;
    // Rounding must not call a line that still has something left "100% cleared".
    const percent = Math.min(99, ledger.clearedPct);
    return [
      {
        id,
        poId: line.poId,
        poNumber: ledger.poNumber,
        description: ledger.itemDescription,
        unit: ledger.unit,
        availability,
        status:
          availability.state === "ready"
            ? percent > 0
              ? { text: `${percent}% cleared`, tone: "progress" as const }
              : { text: "Not cleared yet", tone: "neutral" as const }
            : {
                text: availability.label,
                tone: ledger.fullyCleared
                  ? ("success" as const)
                  : availability.state === "done"
                    ? ("neutral" as const)
                    : ("warning" as const),
              },
        figures: {
          ordered: ledger.orderedQty,
          cancelled: ledger.cancelledQty,
          cleared: ledger.approvedQty,
          held: ledger.reservedQty,
        },
        availableQty: ledger.availableQty,
        draftQty: ledger.draftQty,
        // Said while it can still be put right, not on a line with nothing left to clear.
        drawings: hasBalance ? drawings : [],
        hasBalance,
        ledger,
        boqItemId: line.boqItemId,
        rate: line.rate,
        vendorId: workspace.vendorByPoId.get(line.poId)?.vendorId ?? "",
      },
    ];
  });
}

/** The vendors with something left to clear, and the one already chosen whatever it has left. */
function vendorOptions(workspace: McWorkspace, lines: readonly OrderLine[], chosenId: string): VendorOption[] {
  const byId = new Map<string, VendorOption>();
  for (const line of lines) {
    if (!line.vendorId) continue;
    const name = workspace.vendorByPoId.get(line.poId)?.vendorName.trim() ?? "";
    const known = byId.get(line.vendorId) ?? { vendorId: line.vendorId, vendorName: name, open: 0 };
    known.vendorName ||= name;
    if (line.hasBalance) known.open += 1;
    byId.set(line.vendorId, known);
  }
  return [...byId.values()]
    .filter((vendor) => vendor.open > 0 || vendor.vendorId === chosenId)
    .map((vendor) => ({ ...vendor, vendorName: vendor.vendorName || "Unnamed vendor" }))
    .sort((a, b) => a.vendorName.localeCompare(b.vendorName, "en", { sensitivity: "base" }));
}

/** What tells a changed form from the one that was opened. */
const contentOf = (vendorId: string, mcDate: string, remarks: string, chosen: ChosenLines): string =>
  JSON.stringify([vendorId, mcDate, remarks, Object.entries(chosen).sort(([a], [b]) => a.localeCompare(b))]);

export function ClearanceForm({
  context,
  projectName,
  back,
  workspace,
  loadError,
  isReloading,
  onReload,
  draft,
  returned,
  canCreate,
}: {
  context: PmMcContext;
  projectName: string;
  back: BackNavigation;
  /** The balances, without the draft being finished: it must not be counted against itself. */
  workspace: McWorkspace;
  /** Why the balances could not be read again; what is on screen is then older than it should be. */
  loadError: string | null;
  isReloading: boolean;
  onReload: () => void;
  draft: McRegisterRecord | null;
  /** Who sent the draft back from its approval, and why; null when that is not known. */
  returned: ActionLog | null;
  canCreate: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, users } = useAuth();

  const wasSentBack = draft?.header.decidedThrough === "stages";
  const drawingWatch = useDrawingWatch(context.globalProjectId, workspace);
  const { level: drawingLevel, openOf } = drawingWatch;
  const lines = useMemo(
    () => orderLines(workspace, { level: drawingLevel, openOf }),
    [workspace, drawingLevel, openOf],
  );
  const [start] = useState(() => {
    const options = vendorOptions(workspace, lines, "");
    const chosen: Record<string, string> = {};
    for (const item of draft?.items ?? []) chosen[poLineKey(item.poId, item.poLineId)] = String(item.currentMcQty);
    return {
      // With one vendor there is nothing to choose between.
      vendorId: draft?.header.vendorId ?? (options.length === 1 ? options[0].vendorId : ""),
      mcDate: draft?.mcDate || todayIso(),
      remarks: draft?.header.remarks ?? "",
      chosen: chosen as ChosenLines,
      // The draft as it was opened: reading the balances again must not hide what somebody else saved.
      draftVersion: draft?.header.updatedAt,
    };
  });

  const [vendorId, setVendorId] = useState(start.vendorId);
  const [mcDate, setMcDate] = useState(start.mcDate);
  const [remarks, setRemarks] = useState(start.remarks);
  /** Kept for every vendor, so changing the vendor and back again loses nothing. */
  const [chosenByLine, setChosenByLine] = useState<ChosenLines>(start.chosen);
  /** A save has been tried, so what is missing is worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [saving, setSaving] = useState<"" | "draft" | "submit">("");
  const [isDone, setIsDone] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  /** Drawings to be told about before submitting. Kept after the answer, so the dialog does not empty itself while it closes. */
  const [asked, setAsked] = useState<DrawingCheck | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);

  const vendors = vendorOptions(workspace, lines, vendorId);
  const vendor = vendors.find((option) => option.vendorId === vendorId) ?? null;
  const vendorLines = useMemo(
    () => (vendorId ? lines.filter((line) => line.vendorId === vendorId) : []),
    [lines, vendorId],
  );
  const lineById = new Map(vendorLines.map((line) => [line.id, line]));
  const chosen: ChosenLines = Object.fromEntries(
    Object.entries(chosenByLine).filter(([id]) => lineById.has(id)),
  );
  const picker = useLinePicker(vendorLines, chosen);

  const isDirty =
    contentOf(vendorId, mcDate, remarks, chosenByLine) !==
    contentOf(start.vendorId, start.mcDate, start.remarks, start.chosen);
  useUnsavedGuard(isDirty && !saving && !isDone);

  const { field } = useFieldControl("mcNew");
  const remarksMissing = missingFieldText(field("remarks"), remarks);
  const problems = [
    // What an administrator made compulsory under Settings › Field Control.
    ...(remarksMissing ? [{ field: "remarks", message: remarksMissing }] : []),
    ...checkMcForm({
      vendorId,
      mcDate,
      lines: Object.entries(chosen).map(([key, qty]) => ({ key, qty })),
      ledgers: workspace.ledgers,
    }),
  ];
  const problemOf = (name: string) => problems.find((problem) => problem.field === name)?.message ?? "";
  const lineProblems = new Map(
    problems
      .filter((problem) => problem.field.startsWith("qty-"))
      .map((problem) => [problem.field.slice("qty-".length), problem.message]),
  );
  // A line put on the draft before its drawing was asked for. It may stay on the draft.
  if (drawingLevel === "stop") {
    for (const line of vendorLines) {
      if (chosen[line.id] === undefined || !line.drawings?.length || lineProblems.has(line.id)) continue;
      lineProblems.set(line.id, `${openDrawingsText(line.drawings)} It cannot be submitted before that: untick it, or save the draft.`);
    }
  }

  /** Lines of the draft whose order has since been cancelled, changed or given to another vendor. */
  const lost = (draft?.items ?? []).filter((item) => {
    const id = poLineKey(item.poId, item.poLineId);
    return !lines.some((line) => line.id === id && line.vendorId === draft?.header.vendorId);
  });
  const withoutVendor = lines.filter((line) => !line.vendorId).length;

  const showProblem = (name: string) => {
    if (name.startsWith("qty-")) picker.reveal(name.slice("qty-".length));
    else focusField(`mc-${name}`);
  };

  /**
   * `accepted` is the warning about drawings the person has read and goes on with. Resolves to false
   * when there is something new to read first.
   */
  const save = async (submit: boolean, accepted = ""): Promise<boolean | void> => {
    if (!user || !canCreate || isBusy.current) return;
    setWasTried(true);
    if (problems.length || !vendor) {
      showProblem(!vendor ? "vendor" : problems[0].field);
      return;
    }
    if (!navigator.onLine) {
      toast({
        title: "No internet connection",
        description: "Nothing was saved. What you typed is still here: save it again once you are connected.",
        variant: "destructive",
      });
      return;
    }

    const saved: McDraftLine[] = Object.entries(chosen).flatMap(([id, typed]) => {
      const line = lineById.get(id);
      if (!line) return [];
      return [
        {
          poId: line.ledger.poId,
          poNumber: line.ledger.poNumber,
          poLineId: line.ledger.poLineId,
          boqItemId: line.boqItemId,
          itemDescription: line.ledger.itemDescription,
          unit: line.ledger.unit,
          currentMcQty: parseQtyInput(typed) ?? 0,
        },
      ];
    });
    const grouping = validateMcGrouping(
      saved.map((line) => ({
        poId: line.poId,
        poNumber: line.poNumber,
        vendorId,
        globalProjectId: context.globalProjectId,
      })),
    );
    if (grouping.length) {
      toast({ title: "These lines cannot go on one clearance", description: grouping[0].message, variant: "destructive" });
      return;
    }

    isBusy.current = true;
    setSaving(submit ? "submit" : "draft");
    const release = () => {
      isBusy.current = false;
      setSaving("");
    };
    // What the approver rules go by when they choose people by value.
    const totalAmount = orderValue(
      saved.map((line) => ({ qty: line.currentMcQty, rate: lineById.get(poLineKey(line.poId, line.poLineId))?.rate })),
    );
    let approval: McApprovalOpening | null = null;
    let result: { mcId: string; mcNumber: string };
    try {
      if (submit) {
        const found = await checkDrawingsNow(
          context.globalProjectId,
          saved.map((line) => ({ ...line, key: poLineKey(line.poId, line.poLineId) })),
        );
        const refusal = drawingRefusal(found);
        if (refusal) {
          toast({
            title: "The clearance was not submitted",
            description: `${refusal} What you typed is still here; it can be saved as a draft meanwhile.`,
            variant: "destructive",
          });
          // What the lines say is older than this answer.
          drawingWatch.reload();
          if (found.concerns.length) picker.reveal(found.concerns[0].key);
          release();
          return;
        }
        const warning = drawingWarning(found);
        if (warning && warning !== accepted) {
          setAsked(found);
          setIsAsking(true);
          release();
          return false;
        }
        approval = await openMcApproval({
          wasSentBack,
          mappingId: context.mappingId,
          totalAmount,
          resolvers: approvalResolvers(context.globalProjectId, totalAmount),
        });
      }
      result = await createMcDocument({
        globalProjectId: context.globalProjectId,
        vendorId: vendor.vendorId,
        vendorName: vendor.vendorName,
        mcDate,
        remarks,
        lines: saved,
        effectiveQtyByLineKey: effectiveQtyByLineKey(workspace.poLines),
        submit,
        draft: draft ? { mcId: draft.id, updatedAt: start.draftVersion } : undefined,
        approval,
        actor: { id: user.id, name: user.name },
      });
    } catch (error) {
      console.error("Failed to save the manufacturing clearance:", error);
      const failure = mcFailure(error, "Check the internet, then try again.");
      toast({
        title: failure.conflict ? "The balance has changed" : "The clearance was not saved",
        description: failure.conflict
          ? `${failure.text} Somebody else cleared some of it meanwhile. The figures are being read again: check the quantities, then submit.`
          : `${failure.text} What you typed is still here.`,
        variant: "destructive",
      });
      if (failure.conflict) onReload();
      release();
      return;
    }

    setIsDone(true);
    const totals = unitTotalText(sumByUnit(saved.map((line) => ({ unit: line.unit, qty: line.currentMcQty }))));
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: submit
        ? "Submit Manufacturing Clearance"
        : draft
          ? "Update Manufacturing Clearance Draft"
          : "Create Manufacturing Clearance",
      details: {
        project: projectName,
        mcNumber: result.mcNumber,
        vendor: vendor.vendorName,
        lines: saved.length,
        totalQty: totals,
        purchaseOrders: [...new Set(saved.map((line) => line.poNumber))],
        ...(approval ? { approvalStage: approval.turn.currentStepName } : {}),
      },
      recordId: result.mcId,
      recordRef: result.mcNumber,
    });

    const held = `${totals} is held on ${plural(saved.length, "purchase order line")} until the clearance is decided.`;
    toast({
      title: approval
        ? `${result.mcNumber} submitted for approval`
        : submit
          ? `${result.mcNumber} submitted`
          : `${result.mcNumber} saved as a draft`,
      description: approval
        ? `${held} ${handover(approval.turn.currentStepName, approval.turn.assignees, users).text}`
        : submit
          ? held
          : "It holds no quantity until it is submitted. Open it from the register to finish it.",
    });
    // Replaces the form in the history, so Back from the register does not reopen it.
    markNextNavigationAsReplace();
    router.replace(context.mcHref("documents"));
  };

  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isDirty && !isDone && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      setIsLeaving(true);
      return;
    }
    back.onClick(event);
  };

  const isLocked = !canCreate || saving !== "" || isDone;
  const hasLines = lines.length > 0;

  return (
    <PmShell>
      <PageHeader
        sticky
        title={draft ? `${wasSentBack ? "Correct" : "Finish"} ${draft.mcNumber}` : "New clearance"}
        icon={FilePlus2}
        breadcrumbs={[
          { label: projectName || "Project" },
          { label: "Manufacturing Clearance", href: context.mcHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={leave}
        actions={
          canCreate && vendors.length ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={isLocked} onClick={() => void save(false)}>
                {saving === "draft" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                Save draft
              </Button>
              <Button type="button" size="sm" disabled={isLocked} onClick={() => void save(true)}>
                {saving === "submit" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {saving === "submit" ? "Submitting…" : "Submit"}
              </Button>
            </>
          ) : undefined
        }
      />

      <PmContent className="space-y-4">
        {loadError ? <PmLoadError message={loadError} onRetry={onReload} retrying={isReloading} /> : null}
        <DrawingLoadError watch={drawingWatch} action="submitted" />
        {wasSentBack ? (
          <Notice>
            {returned
              ? `Sent back by ${returned.userName || "a reviewer"}${returned.stepName ? ` at ${returned.stepName}` : ""}${
                  returned.comment ? `: “${returned.comment}”` : ""
                }. `
              : "This clearance came back from its approval. "}
            Correct it and submit it again: it goes through its approval from the first stage. It holds no quantity
            meanwhile.
          </Notice>
        ) : null}
        {!canCreate ? (
          <Notice>
            You can see the balances but not raise a clearance. Ask an administrator for the Add right on
            Manufacturing Clearance.
          </Notice>
        ) : null}
        {lost.length ? (
          <Notice>
            {plural(lost.length, "line")} of this draft {lost.length === 1 ? "is" : "are"} no longer on an issued
            order of this vendor and {lost.length === 1 ? "is" : "are"} left out:{" "}
            {lost.map((item) => `${item.itemDescription} (${item.poNumber})`).join(", ")}.
          </Notice>
        ) : null}

        {!hasLines ? (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <PmEmptyState
              icon={Factory}
              title="No purchase order is issued on this project yet"
              description="A clearance is raised against the lines of an issued order. Issue the order first, then come back here."
            />
          </section>
        ) : (
          <>
            <section
              aria-labelledby="mc-details-title"
              className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
            >
              <h2 id="mc-details-title" className="mb-3 text-base font-semibold">
                Details
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)]">
                <FormField
                  id="mc-vendor"
                  setting={field("vendorId")}
                  info="One clearance covers one vendor, the one it is issued to. It may cover several of that vendor's purchase orders."
                  error={wasTried ? problemOf("vendor") : ""}
                >
                  {({ className, ...control }) => (
                    <Select
                      value={vendorId}
                      onValueChange={(value) => {
                        setVendorId(value);
                        // Its filters belong to the last vendor's orders.
                        picker.clear();
                      }}
                      disabled={isLocked || !vendors.length}
                    >
                      <SelectTrigger {...control} className={cn("text-left", className)}>
                        <SelectValue placeholder={vendors.length ? "Choose a vendor" : "Nothing is left to clear"} />
                      </SelectTrigger>
                      <SelectContent>
                        {vendors.map((option) => (
                          <SelectItem key={option.vendorId} value={option.vendorId}>
                            {option.vendorName} ({plural(option.open, "line")} to clear)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>
                <FormField
                  id="mc-date"
                  setting={field("mcDate")}
                  error={wasTried ? problemOf("date") : ""}
                >
                  {(control) => (
                    <Input
                      {...control}
                      type="date"
                      value={mcDate}
                      disabled={isLocked}
                      onChange={(event) => setMcDate(event.target.value)}
                    />
                  )}
                </FormField>
                <FormField
                  id="mc-remarks"
                  setting={field("remarks")}
                  error={wasTried ? problemOf("remarks") : ""}
                  className="sm:col-span-2 lg:col-span-1"
                >
                  {({ className, ...control }) => (
                    <Textarea
                      {...control}
                      className={cn("min-h-[2.5rem] text-sm", className)}
                      rows={2}
                      value={remarks}
                      disabled={isLocked}
                      placeholder="Anything the vendor or the person deciding should know"
                      onChange={(event) => setRemarks(event.target.value)}
                    />
                  )}
                </FormField>
              </div>
            </section>

            {withoutVendor ? (
              <Notice>
                {plural(withoutVendor, "purchase order line")} cannot be cleared because the order names no
                vendor. Choose the vendor on the purchase order first.
              </Notice>
            ) : null}

            {/* Focused when nothing is ticked, so the message is read out and brought into view. */}
            <section id="mc-lines" tabIndex={-1} aria-label="Lines to clear" className="scroll-mt-24 space-y-3 focus:outline-none">
              {wasTried && problemOf("lines") && vendorId ? (
                <div role="alert">
                  <FieldError>{problemOf("lines")}</FieldError>
                </div>
              ) : null}
              {vendorId ? (
                <LinePicker
                  title="Lines to clear"
                  info="Available is what was ordered, less what was cancelled on the order, already cleared, or on a clearance awaiting a decision. Submitting holds the quantity so another clearance cannot take it; rejecting or withdrawing lets it go again. A draft holds nothing."
                  picker={picker}
                  chosen={chosen}
                  onChange={(update) =>
                    setChosenByLine((current) => {
                      const others = Object.entries(current).filter(([id]) => !lineById.has(id));
                      const own = Object.entries(current).filter(([id]) => lineById.has(id));
                      return { ...Object.fromEntries(others), ...update(Object.fromEntries(own)) };
                    })
                  }
                  problems={lineProblems}
                  showMissing={wasTried}
                  figures={FIGURES}
                  quantityLabel="This MC"
                  tickLabel="Clear"
                  disabled={isLocked}
                  empty="This vendor has no line on an issued order"
                />
              ) : (
                <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
                  <PmEmptyState
                    icon={Factory}
                    title={vendors.length ? "Choose a vendor first" : "Nothing is left to clear"}
                    description={
                      vendors.length
                        ? "The lines of its purchase orders are listed here, with what is left to clear on each."
                        : "Every line of the issued orders is cleared, or on a clearance awaiting a decision."
                    }
                  />
                </div>
              )}
            </section>
          </>
        )}
      </PmContent>

      {asked ? (
        <ConfirmDialog
          open={isAsking}
          onOpenChange={setIsAsking}
          title={asked.isUnread ? "Submit without knowing about the drawings?" : "Submit before the drawings are approved?"}
          description={drawingQuestion(asked, "submit the clearance")}
          confirmLabel="Submit anyway"
          cancelLabel="Go back"
          onConfirm={async () => {
            // Something new to read keeps the question open.
            if ((await save(true, drawingWarning(asked))) === false) throw new Error("The drawings have changed.");
          }}
        >
          <DrawingConcernList concerns={asked.concerns} />
        </ConfirmDialog>
      ) : null}
      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description="What you have entered on this clearance will be lost. Save it as a draft to finish it later."
        confirmLabel="Leave"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => back.go()}
      />
    </PmShell>
  );
}
