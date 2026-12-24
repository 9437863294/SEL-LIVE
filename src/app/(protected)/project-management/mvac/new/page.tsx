"use client";

/**
 * Raising an MVAC, and finishing a draft of one.
 *
 * MVAC does not share the form of MDCC, DI and GRN. Those put one vendor's orders forward; an MVAC is
 * the joint acceptance of what is lying at site, which crosses vendors. This file owns the data, the
 * rules and the save; `MvacCreateView` is the screen.
 *
 * Raising a certificate also starts the configured workflow, the way JMC does: first stage, its
 * people, its deadline. Where no workflow is configured the certificate opens on the register. That
 * the stages could not be *read* is not the same thing, and stops it: a certificate raised without
 * its run would wait on nobody's desk.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Timestamp } from "firebase/firestore";
import { FilePlus, FileX2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import { parseQtyInput } from "@/lib/project-management-mc-register";
import { mvacLines, mvacFormTotals, mvacRowProblem, type MvacLine } from "@/lib/project-management-mvac-lines";
import { PM_MVAC_PERMISSION_RESOURCE, mvacTabHref } from "@/lib/project-management-mvac-module";
import { missingFieldText } from "@/lib/project-management-settings-fields";
import {
  canEditSupplyDraft,
  supplyPoLineKey,
  supplyStage,
  type SupplyDoc,
  type SupplyDocItem,
} from "@/lib/project-management-supply-ledger";
import {
  sortSupplyItems,
  supplyAttachments,
  supplyTotalText,
} from "@/lib/project-management-supply-register";
import {
  createSupplyDoc,
  submitSupplyDraft,
  updateSupplyDraft,
  upstreamQtyByLineKey,
  type SupplyChain,
  type SupplyDraftLine,
} from "@/lib/project-management-supply-service";
import type { ActionLog } from "@/lib/types";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";
import { FormNotice, useFirstProblem } from "@/components/jmc/certificate-form";
import { useAttemptToast } from "@/components/jmc/use-attempt-toast";
import { MvacCreateView, type MvacFormValues } from "@/components/mvac/mvac-create-view";
import { MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail, useMvacRegister } from "@/components/mvac/mvac-shell";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { useSupplyUploads } from "@/components/project-management/supply-document-files";
import {
  SupplyFormSkeleton,
  supplyFailure,
  supplyGate,
  useSupplyChain,
  useSupplyProject,
  type SupplyChainState,
} from "@/components/project-management/supply-document-shared";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";

const lineIdOf = (item: SupplyDocItem) => supplyPoLineKey(String(item.poId), String(item.poLineId));

const documentHref = (mappingId: string, docId: string) =>
  `${mvacTabHref("documents", mappingId)}&focus=${encodeURIComponent(docId)}`;

function startingValues(draft: SupplyDoc | null, draftItems: readonly SupplyDocItem[]): MvacFormValues {
  return {
    docDate: String(draft?.docDate ?? todayIso()),
    counterparty: String(draft?.counterparty ?? ""),
    remarks: String(draft?.remarks ?? ""),
    rows: draftItems.map((item) => ({ id: lineIdOf(item), qty: String(Number(item.presentedQty ?? 0)) })),
    files: supplyAttachments(draft),
  };
}

export default function NewMvacPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const draftId = searchParams?.get("draft") ?? "";
  // Another project, or another draft, is another form.
  return <FormScreen key={`${mappingId}|${draftId}`} mappingId={mappingId} draftId={draftId} />;
}

function FormScreen({ mappingId, draftId }: { mappingId: string; draftId: string }) {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", PM_MVAC_PERMISSION_RESOURCE);
  const project = useSupplyProject(mappingId);
  const supply = useSupplyChain(project, !isAuthLoading && canView);
  const back = useBackNavigation(mvacTabHref("documents", mappingId), {
    fallbackLabel: "Back to the MVAC register",
  });

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: "see MVAC balances",
    purpose: "raise a joint acceptance on it",
    skeleton: <SupplyFormSkeleton />,
  });
  const draft = draftId
    ? (supply.chain?.stages.mvac.docs.find((entry) => entry.id === draftId) ?? null)
    : null;

  if (!gate && supply.chain && (!draftId || (draft && canEditSupplyDraft(draft.status)))) {
    return (
      <MvacForm
        mappingId={mappingId}
        globalProjectId={project.globalProjectId}
        projectName={project.projectName}
        supply={supply}
        chain={supply.chain}
        draft={draft}
      />
    );
  }

  const openRegister = (label: string, href: string) => (
    <Button asChild variant="outline">
      <Link href={href}>{label}</Link>
    </Button>
  );
  return (
    <MvacPageShell>
      <PageHeader
        title={draftId ? "Edit MVAC draft" : "Create MVAC"}
        icon={FilePlus}
        breadcrumbs={mvacTrail(mappingId, project.projectName)}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {gate ??
        (supply.failed ? (
          <PmLoadError
            message="What is available for joint acceptance could not be loaded. Check the internet, then try again."
            onRetry={supply.reload}
          />
        ) : !supply.chain ? (
          <SupplyFormSkeleton />
        ) : draft ? (
          <PmStateCard
            icon={FileX2}
            title={`${draft.docNumber} is no longer a draft`}
            text={`It is ${draft.status.toLowerCase()}, so it cannot be changed here.`}
            action={openRegister("Open it in the register", documentHref(mappingId, draft.id))}
          />
        ) : (
          <PmStateCard
            icon={FileX2}
            title="This draft is no longer there"
            text="Somebody may have deleted it since the register was opened."
            action={openRegister("Back to the register", mvacTabHref("documents", mappingId))}
          />
        ))}
    </MvacPageShell>
  );
}

function MvacForm({
  mappingId,
  globalProjectId,
  projectName,
  supply,
  chain,
  draft,
}: {
  mappingId: string;
  globalProjectId: string;
  projectName: string;
  supply: SupplyChainState;
  chain: SupplyChain;
  draft: SupplyDoc | null;
}) {
  const router = useRouter();
  const { toast, startAttempt, fail } = useAttemptToast();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const canRaise = can(supplyStage("mvac").raiseAction, PM_MVAC_PERMISSION_RESOURCE);
  const register = useMvacRegister();
  const { workflow } = register;
  const state = chain.stages.mvac;

  const draftId = draft?.id ?? "";
  const draftItems = useMemo(
    () => (draftId ? sortSupplyItems(state.items.filter((item) => item.docId === draftId)) : []),
    [state, draftId],
  );
  const lines = useMemo(
    () =>
      mvacLines({
        mvac: state,
        grn: chain.stages.grn,
        vendorByPoId: chain.vendorByPoId,
        boqSlNoByBoqItemId: chain.boqSlNoByBoqItemId,
      }),
    [state, chain],
  );
  const lineById = useMemo(() => new Map(lines.map((line) => [line.id, line])), [lines]);

  /** What the form opened with, to tell whether anything has been typed since. */
  const [opening] = useState(() => startingValues(draft, draftItems));
  const [form, setForm] = useState(opening);
  const uploads = useSupplyUploads(globalProjectId, "mvac");
  const [saving, setSaving] = useState<"draft" | "raise" | null>(null);
  const isBusy = useRef(false);
  const [showProblems, setShowProblems] = useState(false);
  const { formRef, showFirstProblem, refusals } = useFirstProblem();
  const [confirmLeave, setConfirmLeave] = useState(false);

  const isDirty = uploads.files.length > 0 || JSON.stringify(form) !== JSON.stringify(opening);
  useUnsavedGuard(isDirty && !saving);
  const back = useBackNavigation(mvacTabHref("documents", mappingId), {
    fallbackLabel: "Back to the MVAC register",
  });
  const handleBack = (event: MouseEvent<HTMLAnchorElement>) => {
    const opensAnotherTab = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey;
    if (isDirty && !saving && !opensAnotherTab) {
      event.preventDefault();
      setConfirmLeave(true);
      return;
    }
    back.onClick(event);
  };

  /* ── What is wrong with it ── */

  const { field } = useFieldControl("mvacNew");
  const fields = {
    docDate: field("docDate"),
    counterparty: field("counterparty"),
    remarks: field("remarks"),
  };
  const detailProblems = {
    docDate: form.docDate ? "" : "Choose the date.",
    counterparty: missingFieldText(fields.counterparty, form.counterparty),
    remarks: missingFieldText(fields.remarks, form.remarks),
  };
  const rowProblems = new Map<string, string>();
  for (const row of form.rows) {
    const line = lineById.get(row.id);
    // A box just emptied is not a mistake until somebody tries to save it.
    if (line && !row.qty.trim() && !showProblems) continue;
    const problem = mvacRowProblem(row, line);
    if (problem) rowProblems.set(row.id, problem);
  }
  const today = todayIso();
  /** An item every GRN brought after the date typed: the date, most likely, is a slip. */
  const notYetReceived = form.docDate
    ? form.rows
        .map((row) => lineById.get(row.id))
        .find((line) => line?.grns.length && line.grns.every((grn) => grn.date > form.docDate))
    : undefined;
  const dateNote =
    form.docDate > today
      ? "This date is still to come."
      : notYetReceived
        ? `${notYetReceived.ledger.itemDescription} was only accepted at site on ${formatIsoDate(
            notYetReceived.grns[notYetReceived.grns.length - 1].date,
          )}.`
        : undefined;

  /* ── Saving ── */

  const handleSave = async (submit: boolean) => {
    if (isBusy.current || !user || !canRaise || (submit && !register.isReady)) return;
    if (
      Object.values(detailProblems).some(Boolean) ||
      !form.rows.length ||
      form.rows.some((row) => mvacRowProblem(row, lineById.get(row.id))) ||
      uploads.hasRefused
    ) {
      setShowProblems(true);
      showFirstProblem();
      if (uploads.hasRefused) {
        toast({ title: "Take the file that cannot be added off first", variant: "destructive" });
      }
      return;
    }

    isBusy.current = true;
    setSaving(submit ? "raise" : "draft");
    startAttempt();
    try {
      const actor = { id: user.id, name: user.name };
      const chosen = form.rows.map((row) => ({ row, line: lineById.get(row.id) as MvacLine }));
      const itemIdByLine = new Map(draftItems.map((item) => [lineIdOf(item), item.id]));
      const draftLines = chosen.map(
        ({ row, line }): SupplyDraftLine => ({
          poId: line.ledger.poId,
          poNumber: line.ledger.poNumber,
          poLineId: line.ledger.poLineId,
          boqItemId: line.boqItemId,
          itemDescription: line.ledger.itemDescription,
          unit: line.ledger.unit,
          presentedQty: parseQtyInput(row.qty) ?? 0,
          // Carried so an edited line is updated where it is rather than replaced.
          itemId: itemIdByLine.get(line.id),
        }),
      );
      const totalQty = draftLines.reduce((sum, line) => sum + line.presentedQty, 0);

      /*
       * One certificate can cover several vendors, so the header names a vendor only when there is
       * genuinely one; the others are recorded on the document rather than silently dropped. Saving a
       * draft merges into what is stored, so what no longer holds is sent as empty: Firestore refuses
       * a field that is undefined, and leaving it out would keep the old value.
       */
      const vendorNames = [...new Set(chosen.map(({ line }) => line.vendorName || "Unknown vendor"))].sort();
      const isOneVendor = vendorNames.length === 1;
      const vendorFields = {
        vendorId: isOneVendor ? chosen[0].line.vendorId : "",
        vendorName: isOneVendor ? vendorNames[0] : "Several vendors",
      };
      const meta: Record<string, unknown> | undefined = !isOneVendor
        ? { vendors: vendorNames.join(", ") }
        : draft?.meta?.vendors
          ? { vendors: "" }
          : undefined;

      const attachments = [...form.files, ...(await uploads.sendAll(actor))];
      const docFields: Record<string, unknown> =
        attachments.length || opening.files.length ? { attachments } : {};

      /* The configured run, where there is one: raised already sitting at its first desk. */
      const firstStep = submit ? workflow[0] : undefined;
      if (firstStep) {
        const assignees = await getAssigneeForStep(firstStep, {
          projectId: globalProjectId,
          amount: totalQty,
        } as never);
        if (!assignees || assignees.length === 0) {
          throw new Error(
            `No one is assigned to ${firstStep.name}. Set its people in Settings, under Approval workflow.`,
          );
        }
        const deadline = await calculateDeadline(new Date(), firstStep.tat);
        const created: ActionLog = {
          action: "Created",
          comment: form.remarks.trim() || "MVAC raised for joint acceptance.",
          userId: user.id,
          userName: user.name,
          timestamp: Timestamp.now(),
          stepName: "Creation",
        };
        Object.assign(docFields, {
          workflowStepId: firstStep.id,
          workflowStage: firstStep.name,
          workflowStatus: "In Progress",
          assignees,
          deadline: Timestamp.fromDate(deadline),
          history: [created],
        });
      }

      const shared = {
        globalProjectId,
        stage: "mvac" as const,
        docDate: form.docDate,
        counterparty: form.counterparty,
        meta,
        remarks: form.remarks,
        lines: draftLines,
        actor,
      };
      let docId = draftId;
      let docNumber: string;
      if (draft) {
        const change = {
          ...shared,
          docId,
          existingItemIds: draftItems.map((item) => item.id),
          docFields: { ...vendorFields, ...docFields },
        };
        ({ docNumber } = submit
          ? await submitSupplyDraft({ ...change, upstreamQtyByLineKey: upstreamQtyByLineKey(state) })
          : await updateSupplyDraft(change));
      } else {
        ({ docId, docNumber } = await createSupplyDoc({
          ...shared,
          ...vendorFields,
          upstreamQtyByLineKey: upstreamQtyByLineKey(state),
          submit,
          docFields,
        }));
      }

      const quantity = supplyTotalText(mvacFormTotals(form.rows, lineById), "presentedQty");
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: submit ? "Raise MVAC" : draft ? "Edit MVAC Draft" : "Create MVAC Draft",
        details: {
          project: projectName,
          docNumber,
          lines: draftLines.length,
          presentedQty: quantity,
          vendors: vendorNames,
          purchaseOrders: [...new Set(draftLines.map((line) => line.poNumber))],
          files: attachments.length,
        },
        recordId: docId,
        recordRef: docNumber,
      });
      toast({
        title: submit
          ? `${docNumber} raised`
          : draft
            ? `${docNumber} updated`
            : `${docNumber} saved as a draft`,
        description: submit
          ? `${quantity} on ${draftLines.length === 1 ? "1 item" : `${draftLines.length} items`}${
              firstStep ? `, now with ${firstStep.name}` : ""
            }.`
          : "A draft holds no quantity until it is raised.",
      });
      void register.reload();

      // Back from the register must not return to a form that has been saved. The buttons stay locked:
      // the page is on its way out, and a second press would raise a second certificate.
      markNextNavigationAsReplace();
      router.replace(documentHref(mappingId, docId));
    } catch (error) {
      console.error("The joint acceptance could not be saved:", error);
      const failure = supplyFailure(error, "Check the internet, then try again.");
      fail(
        failure.conflict
          ? "Somebody else has taken some of this quantity"
          : submit
            ? "The certificate was not raised"
            : "The draft was not saved",
        failure.conflict
          ? `${failure.text} The balances are being read again; correct the marked items and save once more.`
          : `${failure.text} What you typed is still here.`,
      );
      if (failure.conflict) {
        setShowProblems(true);
        supply.reload();
      }
      isBusy.current = false;
      setSaving(null);
    }
  };

  const areStepsUnknown = canRaise && !register.isLoading && !register.isReady;

  return (
    <>
      <MvacCreateView
        title={draft ? `Edit ${draft.docNumber}` : "Create MVAC"}
        crumbs={mvacTrail(mappingId, projectName)}
        back={{ href: back.href, label: back.label, onClick: handleBack }}
        notices={
          <>
            {supply.failed ? (
              <PmLoadError
                message="The balances could not be read again, so what you see may be out of date. Check the internet, then try again."
                onRetry={supply.reload}
                retrying={supply.isRefreshing}
              />
            ) : null}
            {areStepsUnknown ? (
              <PmLoadError
                message="The approval stages could not be read, so a certificate cannot be raised yet. A draft can still be saved."
                onRetry={() => void register.reload()}
                retrying={register.isRefreshing}
              />
            ) : null}
            {!canRaise ? (
              <FormNotice>
                You can see what is available but not raise a certificate. Ask an administrator for the
                Request right on MVAC.
              </FormNotice>
            ) : null}
          </>
        }
        formRef={formRef}
        refusals={refusals}
        steps={register.isReady ? workflow.map((step) => step.name) : null}
        lines={lines}
        form={form}
        onChange={(change) => setForm((current) => ({ ...current, ...change }))}
        uploads={uploads}
        fields={fields}
        rowProblems={rowProblems}
        detailProblems={showProblems ? detailProblems : {}}
        dateNote={dateNote}
        itemsProblem={showProblems && !form.rows.length ? "Add at least one item to the certificate." : undefined}
        canRaise={canRaise}
        saving={saving}
        onSave={(submit) => void handleSave(submit)}
      />

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="Leave without saving?"
        description={
          draft
            ? `What you have changed on ${draft.docNumber} will be lost. The draft stays as it was last saved.`
            : "What you have typed for this certificate will be lost."
        }
        confirmLabel="Leave"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => back.go()}
      />
    </>
  );
}
