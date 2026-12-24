"use client";

/**
 * Raising an RFQ: its dates, the indent items to ask for, and the vendors to ask.
 *
 * It is always saved as a draft first. "Save and send" then opens the RFQ with the question who gets
 * the email, so an address that is missing or a mail server that is down never costs the choices
 * made here.
 *
 * The page mounts this with a `key`, so another project starts a fresh form.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { FilePlus2, Loader2, Save, Send } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FormField, focusField } from "@/components/indent/form-field";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { loadPmChecks, usePmChecks } from "@/components/project-management/use-pm-checks";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { RfqSourcePicker } from "@/components/rfq/rfq-source-picker";
import { VendorPicker } from "@/components/rfq/vendor-picker";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import type { PmCheckLevel } from "@/lib/project-management-checks";
import { checkIndentApproval } from "@/lib/project-management-indent-approval";
import { createRfq } from "@/lib/project-management-rfq-entries";
import {
  onlyApproved,
  rfqItemsFrom,
  sourcesOf,
  type RfqSource,
  type RfqVendor,
} from "@/lib/project-management-rfq-form";
import { RFQ_ACTIVITY_MODULE, type PmRfqContext } from "@/lib/project-management-rfq-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { cn } from "@/lib/utils";

const ITEMS_HEADING = "rfq-items";
const VENDORS_HEADING = "rfq-vendors";

const without = (set: ReadonlySet<string>, keys: readonly string[]): Set<string> => {
  const next = new Set(set);
  keys.forEach((key) => next.delete(key));
  return next;
};

export function RfqForm({
  context,
  projectName,
  globalProjectName,
  back,
  sources,
  vendors,
  start,
  canSend,
  newIndentHref,
}: {
  context: PmRfqContext;
  projectName: string;
  /** The project's name as vendors know it. */
  globalProjectName: string;
  back: BackNavigation;
  sources: readonly RfqSource[];
  vendors: readonly RfqVendor[];
  start: { rfqDate: string; chosen: readonly string[] };
  canSend: boolean;
  newIndentHref: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { field } = useFieldControl("rfqNew");

  const [rfqDate, setRfqDate] = useState(start.rfqDate);
  const [dueDate, setDueDate] = useState("");
  const [remarks, setRemarks] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(start.chosen));
  const [vendorIds, setVendorIds] = useState<ReadonlySet<string>>(new Set());
  /** A save has been tried, so what is missing is now worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [saving, setSaving] = useState<"" | "draft" | "send">("");
  const [isDone, setIsDone] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);

  /* Settings › Checks, "Indent approved before it is bought": as the form opened, then as a save
     found it. */
  const { checks } = usePmChecks();
  const [levelNow, setLevelNow] = useState<PmCheckLevel | null>(null);
  const approvalLevel = levelNow ?? checks.approvedIndentBeforeBuying;
  /** What was ticked, less what may not be bought yet: the form can open with such an indent ticked. */
  const chosen = useMemo(
    () => (approvalLevel === "stop" ? onlyApproved(sources, ticked) : ticked),
    [approvalLevel, sources, ticked],
  );

  const isDirty =
    rfqDate !== start.rfqDate ||
    Boolean(dueDate || remarks.trim() || vendorIds.size) ||
    ticked.size !== start.chosen.length ||
    start.chosen.some((key) => !ticked.has(key));
  useUnsavedGuard(isDirty && !saving && !isDone);

  const settings = { rfqDate: field("rfqDate"), dueDate: field("dueDate"), remarks: field("remarks") };
  const isMissing = (key: keyof typeof settings, value: string) =>
    settings[key].visible && settings[key].required && !value.trim();
  const errors = {
    rfqDate: rfqDate ? "" : `Choose the ${settings.rfqDate.label.toLowerCase()}.`,
    dueDate: isMissing("dueDate", dueDate)
      ? `Choose the ${settings.dueDate.label.toLowerCase()}.`
      : settings.dueDate.visible && dueDate && rfqDate && dueDate < rfqDate
        ? `This is before the ${settings.rfqDate.label.toLowerCase()}.`
        : "",
    remarks: isMissing("remarks", remarks) ? `Fill in ${settings.remarks.label.toLowerCase()}.` : "",
    items: chosen.size ? "" : "Choose at least one item to ask for.",
    vendors: vendorIds.size ? "" : "Choose at least one vendor to ask.",
  };

  const save = async (then: "draft" | "send") => {
    if (!user || isBusy.current) return;
    setWasTried(true);
    const firstProblem = errors.rfqDate
      ? "rfq-date"
      : errors.dueDate
        ? "rfq-due-date"
        : errors.remarks
          ? "rfq-remarks"
          : errors.items
            ? ITEMS_HEADING
            : errors.vendors
              ? VENDORS_HEADING
              : "";
    if (firstProblem) {
      focusField(firstProblem);
      return;
    }

    isBusy.current = true;
    setSaving(then);
    let level = approvalLevel;
    try {
      level = (await loadPmChecks()).approvedIndentBeforeBuying;
      setLevelNow(level);
    } catch (error) {
      console.error("The checks could not be read again before saving an RFQ:", error);
    }
    const approval = checkIndentApproval(level, sourcesOf(sources, chosen));
    if (approval.isStopped) {
      toast({
        title: "The RFQ was not saved",
        description: `${approval.message} What else you chose is still here.`,
        variant: "destructive",
      });
      isBusy.current = false;
      setSaving("");
      focusField(ITEMS_HEADING);
      return;
    }

    const items = rfqItemsFrom(sources, chosen, () => Math.random().toString(36).slice(2));
    const asked = vendors
      .filter((vendor) => vendorIds.has(vendor.id))
      .map((vendor) => ({ id: vendor.id, name: vendor.vendorName }));
    let saved: { id: string; rfqNumber: string };
    try {
      saved = await createRfq({
        project: {
          mappingId: context.mappingId,
          projectName,
          globalProjectId: context.globalProjectId,
          globalProjectName,
        },
        input: { rfqDate, dueDate, remarks: remarks.trim(), items, vendors: asked },
        approvalLevel: level,
        actor: { id: user.id, name: user.name ?? "" },
      });
    } catch (error) {
      console.error("Failed to save the RFQ:", error);
      toast({
        title: "The RFQ was not saved",
        description: `${failureMessage(error, "Check the internet and try again.")} What you chose is still here.`,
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
      module: RFQ_ACTIVITY_MODULE,
      action: "Create RFQ",
      recordId: saved.id,
      recordRef: saved.rfqNumber,
      details: {
        rfqNumber: saved.rfqNumber,
        project: projectName,
        items: items.length,
        vendors: asked.length,
      },
    });
    toast({
      title: "RFQ saved as a draft",
      description:
        then === "send"
          ? `${saved.rfqNumber}. Check who gets the email, then send it.`
          : `${saved.rfqNumber}. Send it to its vendors when it is ready.`,
    });
    // Replaces the form in the history, so Back from the RFQ does not reopen it.
    markNextNavigationAsReplace();
    router.replace(`${context.rfqHref(saved.id)}${then === "send" ? "&send=1" : ""}`);
  };

  const leave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isDirty && !isDone && !event.ctrlKey && !event.metaKey && event.button === 0) {
      event.preventDefault();
      setIsLeaving(true);
      return;
    }
    back.onClick(event);
  };

  const isSaving = saving !== "" || isDone;

  return (
    <PmShell>
      <PageHeader
        sticky
        title="New RFQ"
        icon={FilePlus2}
        breadcrumbs={[
          { label: projectName, href: `/project-management?project=${encodeURIComponent(context.mappingId)}` },
          { label: "RFQ", href: context.rfqHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={leave}
        actions={
          <>
            <Button
              type="button"
              variant={canSend ? "outline" : "default"}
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
            {canSend ? (
              <Button type="button" size="sm" onClick={() => void save("send")} disabled={isSaving}>
                {saving === "send" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                Save and send
              </Button>
            ) : null}
          </>
        }
      />

      <PmContent className="space-y-4">
        <section
          aria-labelledby="rfq-details-title"
          className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
        >
          <h2 id="rfq-details-title" className="mb-3 text-base font-semibold">
            Details
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <FormField id="rfq-date" setting={settings.rfqDate} error={wasTried ? errors.rfqDate : ""}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={rfqDate}
                  disabled={isSaving}
                  onChange={(event) => setRfqDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField
              id="rfq-due-date"
              setting={settings.dueDate}
              info="The last day for vendors to quote. It goes into the email, and an RFQ still waiting after it is marked late."
              // A date in the wrong order is worth saying at once; an empty one, only on saving.
              error={wasTried || dueDate ? errors.dueDate : ""}
            >
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  min={rfqDate || undefined}
                  value={dueDate}
                  disabled={isSaving}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              )}
            </FormField>
            <FormField
              id="rfq-remarks"
              setting={settings.remarks}
              info="Vendors read this in the email and on the printed enquiry."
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
                  placeholder="Delivery place, make, test certificates…"
                  onChange={(event) => setRemarks(event.target.value)}
                />
              )}
            </FormField>
          </div>
        </section>

        <RfqSourcePicker
          headingId={ITEMS_HEADING}
          sources={sources}
          chosen={chosen}
          approvalLevel={approvalLevel}
          onChoose={(keys, isChosen) =>
            setTicked((current) => (isChosen ? new Set([...current, ...keys]) : without(current, keys)))
          }
          error={wasTried ? errors.items : ""}
          disabled={isSaving}
          newIndentHref={newIndentHref}
        />

        <VendorPicker
          headingId={VENDORS_HEADING}
          vendors={vendors}
          chosen={vendorIds}
          onChoose={(vendorId, isChosen) =>
            setVendorIds((current) => (isChosen ? new Set([...current, vendorId]) : without(current, [vendorId])))
          }
          error={wasTried ? errors.vendors : ""}
          disabled={isSaving}
        />
      </PmContent>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description="This RFQ has not been saved, so the items and vendors you chose will be lost."
        confirmLabel="Leave"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => back.go()}
      />
    </PmShell>
  );
}
