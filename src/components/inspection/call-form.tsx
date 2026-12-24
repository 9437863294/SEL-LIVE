"use client";

/**
 * Raising an inspection call, finishing one that is still a draft, and offering again what an earlier
 * call rejected.
 *
 * The same shape as raising a clearance (`components/mc/clearance-form.tsx`), with one difference
 * the screen has to make plain: what can be offered is what Manufacturing Clearance has cleared, not
 * what was ordered. A line with nothing cleared stays in the list and says so; hiding it would leave
 * somebody hunting for an item that is plainly on the purchase order.
 *
 * The check that counts runs inside a transaction when the call is raised
 * (`project-management-inspection-service.ts`); what is checked here is a courtesy.
 *
 * The page loads the balances and mounts this with a `key`, so another project or another draft
 * starts a fresh form.
 */

import { useId, useMemo, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardCheck, FilePlus2, Loader2, Save, Send } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FieldError, FormField, focusField } from "@/components/indent/form-field";
import { inspectionFailure } from "@/components/inspection/use-inspection-workspace";
import {
  LinePicker,
  useLinePicker,
  type ChosenLines,
  type PickerLine,
} from "@/components/mc/line-picker";
import { Notice } from "@/components/mc/page-gate";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmShell } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ClampedText } from "@/components/shared/clamped-text";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  REWORK_KINDS,
  inspectionPoLineKey,
  type InspectionLedger,
  type InspectionRework,
  type ReworkKind,
} from "@/lib/project-management-inspection-quantity";
import { raiseCall } from "@/lib/project-management-inspection-records";
import {
  callLineAvailability,
  checkCallForm,
  outstandingRework,
  reworkText,
  type CallRegisterRecord,
} from "@/lib/project-management-inspection-register";
import {
  clearedQtyByLineKey,
  type InspectionDraftLine,
  type InspectionWorkspace,
} from "@/lib/project-management-inspection-service";
import type { PmInspectionContext } from "@/lib/project-management-inspection-workflow";
import { missingFieldText } from "@/lib/project-management-settings-fields";
import {
  cleanText,
  parseQtyInput,
  plural,
  qtyWithUnit,
  sumByUnit,
  unitTotalText,
} from "@/lib/project-management-mc-register";
import { cn } from "@/lib/utils";

interface OrderLine extends PickerLine {
  ledger: InspectionLedger;
  boqItemId?: string;
  vendorId: string;
}

interface VendorOption {
  vendorId: string;
  vendorName: string;
  /** Lines with something cleared and still to offer. */
  open: number;
}

const FIGURES = [
  { key: "ordered", header: "Ordered" },
  { key: "cleared", header: "Cleared" },
  { key: "accepted", header: "Accepted" },
  { key: "rejected", header: "Rejected" },
  { key: "held", header: "Under inspection" },
];

/** Every line of the issued orders, with what is cleared, inspected and left to offer on it. */
function orderLines(workspace: InspectionWorkspace): OrderLine[] {
  return workspace.poLines.flatMap((line) => {
    const id = inspectionPoLineKey(line.poId, line.poLineId);
    const ledger = workspace.ledgers.get(id);
    if (!ledger) return [];
    const availability = callLineAvailability(ledger);
    // Rounding must not call a line that still has something left "100% accepted".
    const percent = Math.min(99, ledger.acceptedPct);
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
              ? { text: `${percent}% accepted`, tone: "progress" as const }
              : { text: "Not inspected yet", tone: "neutral" as const }
            : {
                text: availability.label,
                tone:
                  availability.state === "done"
                    ? ("success" as const)
                    : availability.state === "held"
                      ? ("warning" as const)
                      : ("neutral" as const),
              },
        figures: {
          ordered: ledger.orderedQty,
          cleared: ledger.clearedQty,
          accepted: ledger.acceptedQty,
          rejected: ledger.rejectedQty,
          held: ledger.offeredPendingQty,
        },
        availableQty: ledger.availableQty,
        draftQty: ledger.draftQty,
        ledger,
        boqItemId: line.boqItemId,
        vendorId: workspace.vendorByPoId.get(line.poId)?.vendorId ?? "",
      },
    ];
  });
}

/** The vendors with something left to offer, and the one already chosen whatever it has left. */
function vendorOptions(
  workspace: InspectionWorkspace,
  lines: readonly OrderLine[],
  chosenId: string,
): VendorOption[] {
  const byId = new Map<string, VendorOption>();
  for (const line of lines) {
    if (!line.vendorId) continue;
    const name = workspace.vendorByPoId.get(line.poId)?.vendorName.trim() ?? "";
    const known = byId.get(line.vendorId) ?? { vendorId: line.vendorId, vendorName: name, open: 0 };
    known.vendorName ||= name;
    if (line.availability.state === "ready") known.open += 1;
    byId.set(line.vendorId, known);
  }
  return [...byId.values()]
    .filter((vendor) => vendor.open > 0 || vendor.vendorId === chosenId)
    .map((vendor) => ({ ...vendor, vendorName: vendor.vendorName || "Unnamed vendor" }))
    .sort((a, b) => a.vendorName.localeCompare(b.vendorName, "en", { sensitivity: "base" }));
}

/** A rejected quantity that a line may be offering again. */
type Rejection = Pick<InspectionRework, "itemId" | "callNumber"> & { qty: number };

/**
 * The rejection each order line would offer again: the latest that is still open, or the one a draft
 * already names.
 */
function rejectionsByLine(workspace: InspectionWorkspace, draft: CallRegisterRecord | null): Map<string, Rejection> {
  const numberOf = new Map(workspace.calls.map((call) => [call.id, call.callNumber]));
  const itemById = new Map(workspace.items.map((item) => [item.id, item]));
  const byLine = new Map<string, Rejection>();
  // In the order of the latest first, so the first one met for a line is the one.
  for (const [itemId, qty] of outstandingRework(workspace.calls, workspace.items, workspace.ledgers)) {
    const item = itemById.get(itemId);
    if (!item) continue;
    const id = inspectionPoLineKey(item.poId, item.poLineId);
    if (!byLine.has(id)) byLine.set(id, { itemId, qty, callNumber: numberOf.get(item.callId) ?? "an earlier call" });
  }
  for (const item of draft?.items ?? []) {
    const id = inspectionPoLineKey(item.poId, item.poLineId);
    if (item.rework && byLine.get(id)?.itemId !== item.rework.itemId) {
      byLine.set(id, { itemId: item.rework.itemId, callNumber: item.rework.callNumber, qty: 0 });
    }
  }
  return byLine;
}

/** What is said about each line that has a rejection behind it; "First" when it is no rework. */
type ReworkChoice = ReworkKind | "First";
type ReworkChoices = Readonly<Record<string, ReworkChoice>>;

/** Names already used on this project's calls, offered while one is typed so it is spelt the same. */
const namesUsed = (names: readonly (string | undefined)[]): string[] =>
  [...new Set(names.map(cleanText).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en"));

interface CallDetails {
  vendorId: string;
  callDate: string;
  inspectorName: string;
  agency: string;
  remarks: string;
}

/** The details a call can do without, unless an administrator made one compulsory. */
const OPTIONAL_DETAILS = ["inspectorName", "agency", "remarks"] as const;

/** What tells a changed form from the one that was opened. */
const contentOf = (details: CallDetails, chosen: ChosenLines, rework: ReworkChoices): string =>
  JSON.stringify([
    details.vendorId,
    details.callDate,
    details.inspectorName,
    details.agency,
    details.remarks,
    Object.entries(chosen).sort(([a], [b]) => a.localeCompare(b)),
    Object.entries(rework).sort(([a], [b]) => a.localeCompare(b)),
  ]);

export function InspectionCallForm({
  context,
  projectName,
  back,
  workspace,
  loadError,
  isReloading,
  onReload,
  draft,
  rejectedOn,
  canRequest,
  clearanceHref,
}: {
  context: PmInspectionContext;
  projectName: string;
  back: BackNavigation;
  /** The balances, without the draft being finished: it must not be counted against itself. */
  workspace: InspectionWorkspace;
  /** Why the balances could not be read again; what is on screen is then older than it should be. */
  loadError: string | null;
  isReloading: boolean;
  onReload: () => void;
  draft: CallRegisterRecord | null;
  /** The call whose rejected quantity is offered again: its lines are filled in beforehand. */
  rejectedOn: CallRegisterRecord | null;
  canRequest: boolean;
  /** Where a line that is not cleared yet gets its clearance; empty for somebody who may not go there. */
  clearanceHref: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const listId = useId();

  const lines = useMemo(() => orderLines(workspace), [workspace]);
  const rejections = useMemo(() => rejectionsByLine(workspace, draft), [workspace, draft]);
  /** The draft as it was opened: a save is refused when somebody else has changed it since. */
  const [draftVersion] = useState(() =>
    draft ? { callId: draft.id, updatedAt: draft.call.updatedAt } : undefined,
  );
  const [start] = useState(() => {
    const options = vendorOptions(workspace, lines, "");
    const chosen: Record<string, string> = {};
    for (const item of draft?.items ?? []) {
      chosen[inspectionPoLineKey(item.poId, item.poLineId)] = String(item.offeredQty);
    }
    const rework: Record<string, ReworkChoice> = {};
    for (const item of draft?.items ?? []) {
      const id = inspectionPoLineKey(item.poId, item.poLineId);
      if (rejections.has(id)) rework[id] = item.rework?.kind ?? "First";
    }
    for (const item of rejectedOn?.items ?? []) {
      const qty = rejectedOn?.rework.get(item.id);
      const id = inspectionPoLineKey(item.poId, item.poLineId);
      if (!qty) continue;
      chosen[id] = String(qty);
      rework[id] = "Reworked";
    }
    // The same people come again to see what they rejected.
    const before = draft ?? rejectedOn;
    const details: CallDetails = {
      // With one vendor there is nothing to choose between.
      vendorId: before?.call.vendorId ?? (options.length === 1 ? options[0].vendorId : ""),
      callDate: draft?.callDate || todayIso(),
      inspectorName: before?.call.inspectorName ?? "",
      agency: before?.call.agency ?? "",
      remarks: draft?.call.remarks ?? "",
    };
    return { details, chosen: chosen as ChosenLines, rework: rework as ReworkChoices };
  });

  const [details, setDetails] = useState(start.details);
  /** Kept for every vendor, so changing the vendor and back again loses nothing. */
  const [chosenByLine, setChosenByLine] = useState<ChosenLines>(start.chosen);
  const [reworkByLine, setReworkByLine] = useState<ReworkChoices>(start.rework);
  /** As it was when the form opened: raising this very call is what leaves nothing afterwards. */
  const [isNothingLeft] = useState(() => rejectedOn !== null && !rejectedOn.reworkLeft.length);
  /** A save has been tried, so what is missing is worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [saving, setSaving] = useState<"" | "draft" | "submit">("");
  const [isDone, setIsDone] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);

  const { vendorId, callDate } = details;
  const change = (part: Partial<CallDetails>) => setDetails((current) => ({ ...current, ...part }));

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

  const inspectors = useMemo(() => namesUsed(workspace.calls.map((call) => call.inspectorName)), [workspace]);
  const agencies = useMemo(() => namesUsed(workspace.calls.map((call) => call.agency)), [workspace]);

  const isDirty =
    contentOf(details, chosenByLine, reworkByLine) !== contentOf(start.details, start.chosen, start.rework);

  /** The chosen lines with a rejection behind them, and what is said about each. */
  const again = Object.keys(chosen).flatMap((id) => {
    const line = lineById.get(id);
    const rejection = rejections.get(id);
    if (!line || !rejection) return [];
    // With nothing else left on the line, it can only be what was rejected.
    const isAll = rejection.qty > 0 && line.ledger.availableQty <= rejection.qty;
    return [{ line, rejection, choice: reworkByLine[id] ?? (isAll ? "Reworked" : "First") }];
  });
  useUnsavedGuard(isDirty && !saving && !isDone);

  const { field } = useFieldControl("inspectionCallNew");
  const problems = [
    // What an administrator made compulsory under Settings › Field Control.
    ...OPTIONAL_DETAILS.flatMap((name) => {
      const message = missingFieldText(field(name), details[name]);
      return message ? [{ field: name, message }] : [];
    }),
    ...checkCallForm({
      vendorId,
      callDate,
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

  /** Lines of the draft whose order has since been cancelled, changed or given to another vendor. */
  const lost = (draft?.items ?? []).filter((item) => {
    const id = inspectionPoLineKey(item.poId, item.poLineId);
    return !lines.some((line) => line.id === id && line.vendorId === draft?.call.vendorId);
  });
  const uncleared = vendorLines.filter((line) => line.ledger.awaitingClearance).length;

  const showProblem = (name: string) => {
    if (name.startsWith("qty-")) picker.reveal(name.slice("qty-".length));
    else focusField(`call-${name}`);
  };

  const save = async (submit: boolean) => {
    if (!user || !canRequest || isBusy.current) return;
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

    const saved: InspectionDraftLine[] = Object.entries(chosen).flatMap(([id, typed]) => {
      const line = lineById.get(id);
      if (!line) return [];
      const offered = again.find((entry) => entry.line.id === id);
      return [
        {
          poId: line.ledger.poId,
          poNumber: line.ledger.poNumber,
          poLineId: line.ledger.poLineId,
          boqItemId: line.boqItemId,
          itemDescription: line.ledger.itemDescription,
          unit: line.ledger.unit,
          offeredQty: parseQtyInput(typed) ?? 0,
          ...(offered && offered.choice !== "First"
            ? {
                rework: {
                  itemId: offered.rejection.itemId,
                  callNumber: offered.rejection.callNumber,
                  kind: offered.choice,
                },
              }
            : {}),
        },
      ];
    });

    isBusy.current = true;
    setSaving(submit ? "submit" : "draft");
    let result: Awaited<ReturnType<typeof raiseCall>>;
    try {
      result = await raiseCall(
        {
          globalProjectId: context.globalProjectId,
          vendorId: vendor.vendorId,
          vendorName: vendor.vendorName,
          callDate,
          inspectorName: details.inspectorName.trim(),
          agency: details.agency.trim(),
          remarks: details.remarks.trim(),
          lines: saved,
          clearedQtyByLineKey: clearedQtyByLineKey(workspace.poLines),
          submit,
          draft: draftVersion,
          actor: { id: user.id, name: user.name },
        },
        new Set(workspace.calls.map((call) => call.id)),
      );
    } catch (error) {
      console.error("Failed to save the inspection call:", error);
      const failure = inspectionFailure(error, "Check the internet, then try again.");
      toast({
        title: failure.conflict ? "The balance has changed" : "The call was not saved",
        description: failure.conflict
          ? `${failure.text} Somebody else offered some of it meanwhile. The figures are being read again: check the quantities, then raise the call.`
          : `${failure.text} What you typed is still here.`,
        variant: "destructive",
      });
      if (failure.conflict) onReload();
      isBusy.current = false;
      setSaving("");
      return;
    }

    setIsDone(true);
    const totals = unitTotalText(sumByUnit(saved.map((line) => ({ unit: line.unit, qty: line.offeredQty }))));
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: submit ? "Raise Inspection Call" : "Create Inspection Call Draft",
      details: {
        project: projectName,
        callNumber: result.callNumber,
        vendor: vendor.vendorName,
        lines: saved.length,
        offeredQty: totals,
        purchaseOrders: [...new Set(saved.map((line) => line.poNumber))],
        ...(saved.some((line) => line.rework)
          ? { offeredAgain: [...new Set(saved.flatMap((line) => line.rework?.callNumber ?? []))] }
          : {}),
      },
      recordId: result.callId,
      recordRef: result.callNumber,
    });

    const note = result.itemsPending
      ? " The item statuses were not updated with it: use Rebuild balances on the register."
      : draft && draft.callNumber !== result.callNumber
        ? ` It was ${draft.callNumber} until its date was changed.`
        : "";
    toast({
      title: submit ? `${result.callNumber} raised` : `${result.callNumber} saved as a draft`,
      description: `${
        submit
          ? `${totals} is offered on ${plural(saved.length, "purchase order line")}. Record the result from the register after the visit.`
          : "It holds no quantity until it is raised. Open it from the register to finish it."
      }${note}`,
    });
    // Replaces the form in the history, so Back from the register does not reopen it.
    markNextNavigationAsReplace();
    router.replace(context.inspectionHref("calls"));
  };

  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isDirty && !isDone && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      setIsLeaving(true);
      return;
    }
    back.onClick(event);
  };

  const isLocked = !canRequest || saving !== "" || isDone;
  const nothingCleared = lines.length > 0 && lines.every((line) => line.ledger.awaitingClearance);

  return (
    <PmShell>
      <PageHeader
        sticky
        title={
          draft
            ? `Finish ${draft.callNumber}`
            : rejectedOn && !isNothingLeft
              ? `Offer again from ${rejectedOn.callNumber}`
              : "New inspection call"
        }
        icon={FilePlus2}
        breadcrumbs={[
          { label: projectName || "Project" },
          { label: "Inspections", href: context.inspectionHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={leave}
        actions={
          canRequest && vendors.length ? (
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
                {saving === "submit" ? "Raising…" : "Raise call"}
              </Button>
            </>
          ) : undefined
        }
      />

      <PmContent className="space-y-4">
        {loadError ? <PmLoadError message={loadError} onRetry={onReload} retrying={isReloading} /> : null}
        {!canRequest ? (
          <Notice>
            You can see the balances but not raise an inspection call. Ask an administrator for the Request
            right on Inspections.
          </Notice>
        ) : null}
        {isNothingLeft ? (
          <Notice>
            Nothing that {rejectedOn?.callNumber} rejected is left to offer again: it is on another call already, or
            the order lines have no balance left.
          </Notice>
        ) : null}
        {lost.length ? (
          <Notice>
            {plural(lost.length, "line")} of this draft {lost.length === 1 ? "is" : "are"} no longer on an issued
            order of this vendor and {lost.length === 1 ? "is" : "are"} left out:{" "}
            {lost.map((item) => `${item.itemDescription} (${item.poNumber})`).join(", ")}.
          </Notice>
        ) : null}

        {!lines.length || (nothingCleared && !draft) ? (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <PmEmptyState
              icon={ClipboardCheck}
              title={lines.length ? "Nothing is cleared for manufacture yet" : "No purchase order is issued on this project yet"}
              description={
                lines.length
                  ? "Only a cleared quantity can be offered for inspection. Raise a clearance and have it approved first."
                  : "Material is called for inspection against the lines of an issued order, once they are cleared for manufacture."
              }
              action={
                lines.length && clearanceHref ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={clearanceHref}>Raise a clearance</Link>
                  </Button>
                ) : undefined
              }
            />
          </section>
        ) : (
          <>
            <section
              aria-labelledby="call-details-title"
              className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
            >
              <h2 id="call-details-title" className="mb-3 text-base font-semibold">
                Details
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <FormField
                  id="call-vendor"
                  setting={field("vendorId")}
                  info="One call covers one vendor, the one offering the material. It may cover several of that vendor's purchase orders."
                  error={wasTried ? problemOf("vendor") : ""}
                >
                  {({ className, ...control }) => (
                    <Select
                      value={vendorId}
                      onValueChange={(value) => {
                        change({ vendorId: value });
                        // Its filters belong to the last vendor's orders.
                        picker.clear();
                      }}
                      disabled={isLocked || !vendors.length}
                    >
                      <SelectTrigger {...control} className={cn("text-left", className)}>
                        <SelectValue placeholder={vendors.length ? "Choose a vendor" : "Nothing is left to offer"} />
                      </SelectTrigger>
                      <SelectContent>
                        {vendors.map((option) => (
                          <SelectItem key={option.vendorId} value={option.vendorId}>
                            {option.vendorName} ({plural(option.open, "line")} to offer)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>
                <FormField
                  id="call-date"
                  setting={field("callDate")}
                  info="The day the material is ready to be inspected. A call with no result after this day shows as overdue."
                  error={wasTried ? problemOf("date") : ""}
                >
                  {(control) => (
                    <Input
                      {...control}
                      type="date"
                      value={callDate}
                      disabled={isLocked}
                      onChange={(event) => change({ callDate: event.target.value })}
                    />
                  )}
                </FormField>
                <FormField
                  id="call-inspectorName"
                  setting={field("inspectorName")}
                  error={wasTried ? problemOf("inspectorName") : ""}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={details.inspectorName}
                      list={`${listId}-inspectors`}
                      autoComplete="off"
                      disabled={isLocked}
                      placeholder="Who will inspect, if known"
                      onChange={(event) => change({ inspectorName: event.target.value })}
                    />
                  )}
                </FormField>
                <FormField id="call-agency" setting={field("agency")} error={wasTried ? problemOf("agency") : ""}>
                  {(control) => (
                    <Input
                      {...control}
                      value={details.agency}
                      list={`${listId}-agencies`}
                      autoComplete="off"
                      disabled={isLocked}
                      placeholder="Own QA, client or third party"
                      onChange={(event) => change({ agency: event.target.value })}
                    />
                  )}
                </FormField>
                <FormField
                  id="call-remarks"
                  setting={field("remarks")}
                  error={wasTried ? problemOf("remarks") : ""}
                  className="sm:col-span-2 xl:col-span-4"
                >
                  {({ className, ...control }) => (
                    <Textarea
                      {...control}
                      className={cn("min-h-[2.5rem] text-sm", className)}
                      rows={2}
                      value={details.remarks}
                      disabled={isLocked}
                      placeholder="Anything the inspector should know before the visit"
                      onChange={(event) => change({ remarks: event.target.value })}
                    />
                  )}
                </FormField>
              </div>
              <datalist id={`${listId}-inspectors`}>
                {inspectors.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <datalist id={`${listId}-agencies`}>
                {agencies.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </section>

            {uncleared ? (
              <Notice>
                {plural(uncleared, "line")} of this vendor {uncleared === 1 ? "is" : "are"} not cleared for
                manufacture yet, so {uncleared === 1 ? "it" : "they"} cannot be offered.
                {clearanceHref ? (
                  <>
                    {" "}
                    <Link href={clearanceHref} className="font-semibold underline underline-offset-2">
                      Raise a clearance
                    </Link>
                  </>
                ) : null}
              </Notice>
            ) : null}

            {/* Focused when nothing is ticked, so the message is read out and brought into view. */}
            <section
              id="call-lines"
              tabIndex={-1}
              aria-label="Lines to offer"
              className="scroll-mt-24 space-y-3 focus:outline-none"
            >
              {wasTried && problemOf("lines") && vendorId ? (
                <div role="alert">
                  <FieldError>{problemOf("lines")}</FieldError>
                </div>
              ) : null}
              {vendorId ? (
                <LinePicker
                  title="Lines to offer"
                  info="Available is what is cleared for manufacture, less what has already been accepted or is under inspection. Rejected material goes back to the balance: rework it, then offer it again under the same clearance. A draft holds nothing."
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
                  quantityLabel="Offer now"
                  tickLabel="Offer"
                  disabled={isLocked}
                  empty="This vendor has no line on an issued order"
                />
              ) : (
                <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
                  <PmEmptyState
                    icon={ClipboardCheck}
                    title={vendors.length ? "Choose a vendor first" : "Nothing is left to offer"}
                    description={
                      vendors.length
                        ? "The lines of its purchase orders are listed here, with what is cleared and left to offer on each."
                        : "Everything cleared so far has passed inspection, or is on a call awaiting its result."
                    }
                  />
                </div>
              )}
            </section>

            {again.length ? (
              <section
                aria-labelledby="call-again-title"
                className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
              >
                <div className="mb-3 flex items-center gap-2">
                  <h2 id="call-again-title" className="text-base font-semibold">
                    Rejected before
                  </h2>
                  <InfoTip label="Why this is asked">
                    These lines had material rejected that has not been offered again. Saying that this call offers it
                    takes it off “Rework pending” on the register, and the printed call names the call that rejected it.
                  </InfoTip>
                </div>
                <ul className="divide-y divide-border/60">
                  {again.map(({ line, rejection, choice }) => (
                    <li
                      key={line.id}
                      className="grid grid-cols-1 gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] sm:items-center sm:gap-4"
                    >
                      <Label htmlFor={`call-again-${line.id}`} className="min-w-0 font-normal leading-snug">
                        <ClampedText text={line.description} className="font-medium" />
                        <span className="text-muted-foreground">
                          {rejection.qty
                            ? `${qtyWithUnit(rejection.qty, line.unit)} rejected on ${rejection.callNumber}`
                            : `Rejected on ${rejection.callNumber}`}
                        </span>
                      </Label>
                      <Select
                        value={choice}
                        disabled={isLocked}
                        onValueChange={(value) =>
                          setReworkByLine((current) => ({ ...current, [line.id]: value as ReworkChoice }))
                        }
                      >
                        <SelectTrigger id={`call-again-${line.id}`} className="h-11 min-w-0 gap-2 text-left sm:h-10">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="First">Other material, offered for the first time</SelectItem>
                          {REWORK_KINDS.map((kind) => (
                            <SelectItem key={kind} value={kind}>
                              {reworkText({ ...rejection, kind })}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </PmContent>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description="What you have entered on this call will be lost. Save it as a draft to finish it later."
        confirmLabel="Leave"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => back.go()}
      />
    </PmShell>
  );
}
