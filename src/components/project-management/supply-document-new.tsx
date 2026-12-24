"use client";

/**
 * Raising an MDCC, a dispatch instruction or a GRN, and finishing a draft of one.
 *
 * The lines are chosen with the picker the clearance and inspection forms use. Whatever is typed
 * stays through a save that fails: a balance somebody else took meanwhile is read again, and shown
 * beside the quantity it no longer covers.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, FileX2, Loader2, Save, Send } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import type { PmCheckLevel } from "@/lib/project-management-checks";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/project-management-inspection-workflow";
import { parseQtyInput, plural } from "@/lib/project-management-mc-register";
import type { PMFormKey } from "@/lib/project-management-field-registry";
import { missingFieldText } from "@/lib/project-management-settings-fields";
import {
  canEditSupplyDraft,
  supplyPoLineKey,
  supplyStage,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import {
  heldByPointsText,
  openPointsText,
  type OpenPointsByLine,
} from "@/lib/project-management-supply-points";
import {
  GRN_DISPATCH_ID,
  GRN_DISPATCH_NUMBER,
  SUPPLY_UPSTREAM_HEADING,
  addUnitTotals,
  checkSupplyLineQty,
  checkSupplyMeta,
  openDispatches,
  supplyAttachments,
  supplyLineChoices,
  supplyTotalText,
  supplyVendorChoices,
  supplyVendorKey,
  undecidedTotal,
  type SupplyAttachment,
  type SupplyLineChoice,
} from "@/lib/project-management-supply-register";
import {
  createSupplyDoc,
  loadOpenInspectionPoints,
  submitSupplyDraft,
  updateSupplyDraft,
  upstreamQtyByLineKey,
  type SupplyChain,
  type SupplyDraftLine,
} from "@/lib/project-management-supply-service";
import { toNumber } from "@/lib/quantity-format";
import { FieldError, FormField, focusField } from "@/components/indent/form-field";
import { LinePicker, useLinePicker, type ChosenLines } from "@/components/mc/line-picker";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmShell } from "@/components/project-management/pm-shell";
import { SettingsLeaveGuard } from "@/components/project-management/settings-unsaved";
import {
  SupplyFileList,
  SupplyFilePicker,
  useSupplyUploads,
} from "@/components/project-management/supply-document-files";
import {
  SUPPLY_SELECT,
  SUPPLY_STAGE_CHROME,
  SupplyFormSkeleton,
  hrefWith,
  supplyFailure,
  supplyGate,
  useSupplyChain,
  useSupplyProject,
  type SupplyChainState,
} from "@/components/project-management/supply-document-shared";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { loadPmChecks, usePmChecks } from "@/components/project-management/use-pm-checks";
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
import { cn } from "@/lib/utils";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A Radix Select has no empty value, so "from no dispatch" needs one of its own. */
const NONE = "none";
const CARD = "rounded-2xl border border-border/60 bg-card shadow-sm";

/** "Raise DI" fits a button; the whole name does not. */
const shortName = (stage: SupplyLedgerStage) => (stage === "di" ? "DI" : supplyStage(stage).label);
const lineKeyOf = (item: SupplyDocItem) => supplyPoLineKey(item.poId, item.poLineId);

/** Each stage's form under Settings › Field Control. */
const FORM_KEYS: Record<SupplyLedgerStage, PMFormKey> = {
  mdcc: "mdccNew",
  di: "diNew",
  grn: "grnNew",
  mvac: "mvacNew",
};

const LINES: Record<SupplyLedgerStage, { title: string; tick: string; info: string }> = {
  mdcc: {
    title: "Lines to submit",
    tick: "Submit",
    info: "Available is what has passed inspection, less what the client has cleared or is still to decide on. Raising the MDCC holds the quantity so another cannot take it; what the client does not clear goes back. A draft holds nothing. Critical and major inspection points still open are counted beside each line; Settings › Checks says whether they hold it back.",
  },
  di: {
    title: "Lines to dispatch",
    tick: "Dispatch",
    info: "Available is what the client has cleared, less what has gone or is on an instruction still to go. An item that needs no inspection can go once its manufacturing clearance is approved. A draft holds nothing.",
  },
  grn: {
    title: "Lines to receive",
    tick: "Receive",
    info: "Available is what was dispatched, less what has been accepted or is on a GRN still to be decided. What turns out short, damaged or rejected goes back and can be received again. A draft holds nothing.",
  },
  mvac: {
    title: "Lines to submit",
    tick: "Submit",
    info: "Available is what has been accepted at site, less what the client has verified or is still to decide on. A draft holds nothing.",
  },
};

interface FormValues {
  vendorKey: string;
  docDate: string;
  counterparty: string;
  meta: Record<string, string>;
  remarks: string;
  /** Kept for every vendor, so changing the vendor and back again loses nothing. */
  qtyByKey: ChosenLines;
  /** The files a draft already carries. */
  files: SupplyAttachment[];
}

function startingValues(
  choices: readonly SupplyLineChoice[],
  draft: SupplyDoc | null,
  draftItems: readonly SupplyDocItem[],
): FormValues {
  if (!draft) {
    const ready = supplyVendorChoices(choices).filter((vendor) => vendor.readyLines > 0);
    return {
      // With one vendor there is nothing to choose between.
      vendorKey: ready.length === 1 ? ready[0].value : "",
      docDate: todayIso(),
      counterparty: "",
      meta: {},
      remarks: "",
      qtyByKey: {},
      files: [],
    };
  }
  const keys = new Set(draftItems.map(lineKeyOf));
  return {
    // The orders say whose lines these are; the name on the draft is only a copy of it.
    vendorKey:
      choices.find((choice) => keys.has(choice.id))?.vendorKey ??
      supplyVendorKey(draft.vendorId, draft.vendorName),
    docDate: draft.docDate ?? todayIso(),
    counterparty: draft.counterparty ?? "",
    meta: Object.fromEntries(
      Object.entries(draft.meta ?? {}).map(([key, value]) => [key, String(value ?? "")]),
    ),
    remarks: draft.remarks ?? "",
    qtyByKey: Object.fromEntries(
      draftItems.map((item) => [lineKeyOf(item), String(toNumber(item.presentedQty))]),
    ),
    files: supplyAttachments(draft),
  };
}

/** "Tower Structure (PO/2026/001): 2 critical inspection points are still open on IC-1". */
const pointsOnLine = (line: SupplyLineChoice): string =>
  `${line.description} (${line.poNumber})${line.openPoints ? `: ${openPointsText(line.openPoints)}` : ""}`;

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

export function SupplyDocumentNew({ stage }: { stage: SupplyLedgerStage }) {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const draftId = searchParams?.get("draft") ?? "";
  // Another project, or another draft, is another form.
  return (
    <FormScreen key={`${mappingId}|${draftId}`} stage={stage} mappingId={mappingId} draftId={draftId} />
  );
}

function FormScreen({
  stage,
  mappingId,
  draftId,
}: {
  stage: SupplyLedgerStage;
  mappingId: string;
  draftId: string;
}) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", definition.permissionResource);
  const project = useSupplyProject(mappingId);
  const supply = useSupplyChain(project, !isAuthLoading && canView);
  const registerHref = hrefWith(`${chrome.basePath}/documents`, mappingId);
  const back = useBackNavigation(registerHref, { fallbackLabel: `Back to ${chrome.registerTitle}` });

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: `see ${definition.label} balances`,
    purpose: `raise a ${definition.docNoun} on it`,
    skeleton: <SupplyFormSkeleton />,
  });
  const state = supply.chain?.stages[stage];
  const draft = draftId ? (state?.docs.find((entry) => entry.id === draftId) ?? null) : null;

  if (!gate && supply.chain && (!draftId || (draft && canEditSupplyDraft(draft.status)))) {
    return (
      <DocumentForm
        stage={stage}
        mappingId={mappingId}
        globalProjectId={project.globalProjectId}
        projectName={project.projectName}
        supply={supply}
        chain={supply.chain}
        draft={draft}
      />
    );
  }

  const openRegister = (text: string, href: string) => (
    <Button asChild variant="outline">
      <Link href={href}>{text}</Link>
    </Button>
  );
  return (
    <PmShell>
      <PageHeader
        sticky
        title={draftId ? `Edit ${definition.label} draft` : `New ${definition.label}`}
        icon={chrome.icon}
        breadcrumbs={[
          {
            label: project.projectName || "Project",
            href: `/project-management?project=${encodeURIComponent(mappingId)}`,
          },
          { label: definition.label, href: hrefWith(chrome.basePath, mappingId) },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      <PmContent>
        {gate ??
          (supply.failed ? (
            <PmLoadError
              message="What is still available could not be loaded. Check the internet, then try again."
              onRetry={supply.reload}
            />
          ) : !supply.chain ? (
            <SupplyFormSkeleton />
          ) : draft ? (
            <PmStateCard
              icon={FileX2}
              title={`${draft.docNumber} is no longer a draft`}
              text={`It is ${draft.status.toLowerCase()}, so it cannot be changed here.`}
              action={openRegister(
                "Open it in the register",
                `${registerHref}&focus=${encodeURIComponent(draft.id)}`,
              )}
            />
          ) : (
            <PmStateCard
              icon={FileX2}
              title="This draft is no longer there"
              text="Somebody may have deleted it since the register was opened."
              action={openRegister("Back to the register", registerHref)}
            />
          ))}
      </PmContent>
    </PmShell>
  );
}

/* ── The form ───────────────────────────────────────────────────────────────────────────────── */

function DocumentForm({
  stage,
  mappingId,
  globalProjectId,
  projectName,
  supply,
  chain,
  draft,
}: {
  stage: SupplyLedgerStage;
  mappingId: string;
  globalProjectId: string;
  projectName: string;
  supply: SupplyChainState;
  chain: SupplyChain;
  draft: SupplyDoc | null;
}) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const { label, docNoun } = definition;
  const router = useRouter();
  const wantedDispatchId = useSearchParams()?.get("dispatch") ?? "";
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const canRaise = can(definition.raiseAction, definition.permissionResource);
  const canComplete = can(definition.completeAction, definition.permissionResource);
  const state = chain.stages[stage];

  const draftId = draft?.id ?? "";
  const draftItems = useMemo(
    () => (draftId ? state.items.filter((item) => item.docId === draftId) : []),
    [state, draftId],
  );
  const draftItemByKey = useMemo(
    () => new Map(draftItems.map((item) => [lineKeyOf(item), item])),
    [draftItems],
  );
  /* Open inspection points before an MDCC (Settings › Checks): as the form opened, then as a save
     found them, until the balances are read again. */
  const { checks } = usePmChecks();
  const [levelNow, setLevelNow] = useState<PmCheckLevel | null>(null);
  const [pointsNow, setPointsNow] = useState<{ chain: SupplyChain; byLine: OpenPointsByLine } | null>(null);
  const pointsLevel = stage === "mdcc" ? (levelNow ?? checks.openPointsBeforeMdcc) : "off";
  const pointsByLine = pointsNow?.chain === chain ? pointsNow.byLine : chain.openPointsByLineKey;
  /** The lines somebody is asked about; none when the points could not be read. */
  const [askedLines, setAskedLines] = useState<readonly SupplyLineChoice[]>([]);
  const [isAsking, setIsAsking] = useState(false);

  const choices = useMemo(
    () =>
      supplyLineChoices(stage, state, chain.vendorByPoId, {
        level: pointsLevel,
        byLine: pointsByLine,
      }).map((choice) => {
        // What is on this draft is not on another one.
        const own = toNumber(draftItemByKey.get(choice.id)?.presentedQty);
        return own ? { ...choice, draftQty: Math.max(0, choice.draftQty - own) } : choice;
      }),
    [stage, state, chain, draftItemByKey, pointsLevel, pointsByLine],
  );

  /** What the form opened with, to tell whether anything has been typed since. */
  const [opening] = useState(() => startingValues(choices, draft, draftItems));
  const [form, setForm] = useState(opening);
  const uploads = useSupplyUploads(globalProjectId, stage);
  /** A save has been tried, so what is missing is worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [saving, setSaving] = useState<"draft" | "raise" | null>(null);
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);
  /** Files can take a while to send, and somebody may have moved on before they are through. */
  const isStillHere = useRef(true);
  useEffect(() => {
    isStillHere.current = true;
    return () => {
      isStillHere.current = false;
    };
  }, []);

  const patch = (change: Partial<FormValues>) => setForm((current) => ({ ...current, ...change }));

  const vendors = useMemo(() => supplyVendorChoices(choices), [choices]);
  const vendor = vendors.find((entry) => entry.value === form.vendorKey);
  const vendorLines = useMemo(
    () => choices.filter((choice) => choice.vendorKey === form.vendorKey),
    [choices, form.vendorKey],
  );
  const selected = vendorLines.filter((line) => form.qtyByKey[line.id] !== undefined);
  const chosen: ChosenLines = Object.fromEntries(
    selected.map((line) => [line.id, form.qtyByKey[line.id]]),
  );
  const picker = useLinePicker(vendorLines, chosen);
  /** Lines the draft was saved with whose order has since been changed or withdrawn. */
  const lost = draftItems.filter((item) => !choices.some((choice) => choice.id === lineKeyOf(item)));

  /* ── Receiving against a dispatch instruction ── */

  const dispatches = useMemo(
    () => (stage === "grn" ? openDispatches(chain.stages.di, chain.stages.grn) : []),
    [stage, chain],
  );
  const linkedDispatchId = form.meta[GRN_DISPATCH_ID] ?? "";
  /** The lines a dispatch instruction put on the form, taken off again when another is chosen. */
  const [filledKeys, setFilledKeys] = useState<readonly string[]>(() =>
    chain.stages.di.items
      .filter((item) => item.docId === opening.meta[GRN_DISPATCH_ID])
      .map(lineKeyOf),
  );
  const fillFromDispatch = (dispatchId: string) => {
    const dispatch = dispatches.find((entry) => entry.docId === dispatchId);
    setForm((current) => {
      const meta: Record<string, string> = {
        ...current.meta,
        [GRN_DISPATCH_ID]: dispatch?.docId ?? "",
        [GRN_DISPATCH_NUMBER]: dispatch?.docNumber ?? "",
      };
      if (!dispatch) return { ...current, meta };
      if (dispatch.vehicleNo && !meta.vehicleNo?.trim()) meta.vehicleNo = dispatch.vehicleNo;
      const qtyByKey: Record<string, string> = { ...current.qtyByKey };
      for (const key of filledKeys) delete qtyByKey[key];
      for (const line of dispatch.lines) qtyByKey[line.key] = String(line.qty);
      const first = choices.find((choice) => choice.id === dispatch.lines[0].key);
      return { ...current, meta, qtyByKey, vendorKey: first?.vendorKey ?? current.vendorKey };
    });
    if (dispatch) setFilledKeys(dispatch.lines.map((line) => line.key));
    picker.clear();
  };
  // Opened from a dispatch instruction: fill from it, once.
  const [handledDispatchId, setHandledDispatchId] = useState("");
  if (wantedDispatchId && wantedDispatchId !== handledDispatchId) {
    setHandledDispatchId(wantedDispatchId);
    if (!draft && dispatches.some((entry) => entry.docId === wantedDispatchId)) {
      fillFromDispatch(wantedDispatchId);
    }
  }
  const nothingLeftOn =
    stage === "grn" && !draft && !dispatches.some((entry) => entry.docId === wantedDispatchId)
      ? chain.stages.di.docs.find((entry) => entry.id === wantedDispatchId)
      : undefined;

  const chooseVendor = (vendorKey: string) => {
    setForm((current) => ({
      ...current,
      vendorKey,
      // The instruction was the other vendor's.
      meta: { ...current.meta, [GRN_DISPATCH_ID]: "", [GRN_DISPATCH_NUMBER]: "" },
    }));
    // So were the search and the filters.
    picker.clear();
  };

  /* ── What is wrong with it ── */

  const quantityProblems = new Map<string, string>();
  for (const line of selected) {
    const problem = checkSupplyLineQty(stage, form.qtyByKey[line.id], line.ledger, {
      directPath: line.directPath,
    });
    if (problem) quantityProblems.set(line.id, problem);
  }
  const withPoints = selected.filter((line) => line.openPoints);
  /** With the lines a check holds back: a draft may keep those, an MDCC that goes out may not. */
  const lineProblems = new Map(quantityProblems);
  if (pointsLevel === "stop") {
    for (const { id, openPoints } of withPoints) {
      if (openPoints && !lineProblems.has(id)) lineProblems.set(id, heldByPointsText(openPoints));
    }
  }
  const { field } = useFieldControl(FORM_KEYS[stage]);
  const metaProblems = checkSupplyMeta(stage, form.meta, form.docDate);
  /** What an administrator made compulsory and is still empty, by field. */
  const missing = Object.fromEntries(
    ["counterparty", ...(chrome.metaFields ?? []).map(({ key }) => key), "remarks"].flatMap((key) => {
      const typed = key === "counterparty" || key === "remarks" ? form[key] : (form.meta[key] ?? "");
      const text = missingFieldText(field(key), typed);
      return text ? [[key, text]] : [];
    }),
  ) as Record<string, string>;
  const detailProblemKey = Object.keys(metaProblems)[0] ?? Object.keys(missing)[0];
  const detailProblem = (key: string) => metaProblems[key] ?? (wasTried ? (missing[key] ?? "") : "");

  /** Goes to the first thing wrong; undefined when the document can be saved. */
  const firstProblem = (submit: boolean): (() => void) | undefined => {
    if (!vendor) return () => focusField("supply-vendor");
    if (!form.docDate) return () => focusField("supply-date");
    if (detailProblemKey) return () => focusField(`supply-${detailProblemKey}`);
    if (uploads.hasRefused) return () => focusField("supply-files");
    if (!selected.length) return () => focusField("supply-lines");
    const wrong = submit ? lineProblems : quantityProblems;
    const line = picker.lines.find(({ id }) => wrong.has(id));
    return wrong.size ? () => picker.reveal(line?.id ?? "") : undefined;
  };

  const isDirty = uploads.files.length > 0 || JSON.stringify(form) !== JSON.stringify(opening);
  const isLocked = !canRaise || saving !== null;

  const registerHref = hrefWith(`${chrome.basePath}/documents`, mappingId);
  const back = useBackNavigation(registerHref, { fallbackLabel: `Back to ${chrome.registerTitle}` });

  /**
   * Settings › Checks, asked again right before an MDCC goes out: another person may have opened a
   * point, or changed the check, since the form was opened. False when it must not go out, or not
   * before somebody has said that it may.
   */
  const passesPointsCheck = async (isAccepted: boolean): Promise<boolean> => {
    let level = pointsLevel;
    try {
      level = (await loadPmChecks()).openPointsBeforeMdcc;
      setLevelNow(level);
    } catch (error) {
      console.error("The checks could not be read again before raising an MDCC:", error);
    }
    if (level === "off") return true;

    let open: SupplyLineChoice[] = [];
    try {
      const byLine = await loadOpenInspectionPoints(globalProjectId);
      setPointsNow({ chain, byLine });
      open = selected.flatMap((line) => {
        const openPoints = byLine.get(line.id);
        return openPoints ? [{ ...line, openPoints }] : [];
      });
      if (!open.length) return true;
    } catch (error) {
      console.error("The open inspection points could not be read before raising an MDCC:", error);
    }
    if (level === "warn") {
      if (isAccepted) return true;
      setAskedLines(open);
      setIsAsking(true);
      return false;
    }
    const more = open.length > 2 ? `, and ${plural(open.length - 2, "more line")}` : "";
    toast({
      title: "The MDCC was not raised",
      description: open.length
        ? `${open.slice(0, 2).map(pointsOnLine).join("; ")}${more}. Close the points on the inspection call first. What you typed is still here.`
        : "The open inspection points could not be read, and an MDCC may not go out without that check. Check the internet, then try again. What you typed is still here.",
      variant: "destructive",
    });
    if (open.length) picker.reveal(open[0].id);
    return false;
  };

  /** `isAccepted` once somebody has been asked about the points still open. */
  const save = async (submit: boolean, isAccepted = false) => {
    if (!user || !canRaise || isBusy.current) return;
    setWasTried(true);
    const showProblem = firstProblem(submit);
    if (!vendor || showProblem) {
      showProblem?.();
      return;
    }

    isBusy.current = true;
    setSaving(submit ? "raise" : "draft");
    try {
      if (submit && stage === "mdcc" && !(await passesPointsCheck(isAccepted))) {
        isBusy.current = false;
        setSaving(null);
        return;
      }
      const actor = { id: user.id, name: user.name };
      const attachments = [...form.files, ...(await uploads.sendAll(actor))];
      const lines = selected.map(
        (line): SupplyDraftLine => ({
          poId: line.poId,
          poNumber: line.poNumber,
          poLineId: line.ledger.poLineId,
          boqItemId: line.boqItemId,
          itemDescription: line.description,
          unit: line.unit,
          presentedQty: parseQtyInput(form.qtyByKey[line.id]) ?? 0,
          directPath: line.directPath,
          // Carried so an edited line is updated where it is rather than replaced.
          itemId: draftItemByKey.get(line.id)?.id,
        }),
      );
      const typedMeta = Object.fromEntries(
        Object.entries(form.meta).map(([key, value]) => [key, value.trim()]),
      );
      const shared = {
        globalProjectId,
        stage,
        docDate: form.docDate,
        counterparty: form.counterparty,
        remarks: form.remarks,
        lines,
        actor,
      };

      let docId = draftId;
      let docNumber: string;
      if (draft) {
        const change = {
          ...shared,
          docId,
          // Saving merges into the stored draft, so a field emptied here has to be sent as empty.
          meta: Object.fromEntries(
            Object.entries(typedMeta).filter(([key, value]) => value || key in (draft.meta ?? {})),
          ),
          docFields: {
            vendorId: vendor.vendorId,
            vendorName: vendor.vendorName,
            ...(attachments.length || opening.files.length ? { attachments } : {}),
          },
        };
        ({ docNumber } = submit
          ? await submitSupplyDraft({ ...change, upstreamQtyByLineKey: upstreamQtyByLineKey(state) })
          : await updateSupplyDraft(change));
      } else {
        ({ docId, docNumber } = await createSupplyDoc({
          ...shared,
          vendorId: vendor.vendorId,
          vendorName: vendor.vendorName,
          meta: Object.fromEntries(Object.entries(typedMeta).filter(([, value]) => value)),
          upstreamQtyByLineKey: upstreamQtyByLineKey(state),
          submit,
          docFields: attachments.length ? { attachments } : {},
        }));
      }

      const quantity = supplyTotalText(
        addUnitTotals(
          lines.map((line) => [undecidedTotal(line.unit, line.presentedQty)]),
        ),
        "presentedQty",
      );
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: submit
          ? `Raise ${label}`
          : draft
            ? `Edit ${label} Draft`
            : `Create ${label} Draft`,
        details: {
          project: projectName,
          docNumber,
          vendor: vendor.vendorName,
          lines: lines.length,
          presentedQty: quantity,
          purchaseOrders: [...new Set(lines.map((line) => line.poNumber))],
          files: attachments.length,
        },
        recordId: docId,
        recordRef: docNumber,
      });
      // At a store the count is usually ready with the receipt, so its outcome is asked for at once.
      const next = submit && stage === "grn" && canComplete ? "decide" : "focus";
      toast({
        title: submit
          ? `${docNumber} raised`
          : draft
            ? `${docNumber} updated`
            : `${docNumber} saved as a draft`,
        description: submit
          ? `${quantity} on ${plural(lines.length, "order line")}.`
          : "It holds no quantity until it is raised. Open it from the register to finish it.",
        // It would lie over the button that records the outcome.
        duration: next === "decide" ? 2500 : undefined,
      });

      if (!isStillHere.current) return;
      // Back from the register must not return to a form that has been saved. The buttons stay locked:
      // the page is on its way out, and a second press would raise a second document.
      markNextNavigationAsReplace();
      router.replace(`${registerHref}&${next}=${encodeURIComponent(docId)}`);
    } catch (error) {
      console.error(`The ${docNoun} could not be saved:`, error);
      const failure = supplyFailure(error, "Check the internet, then try again.");
      toast({
        title: failure.conflict
          ? "The balance has changed"
          : submit
            ? `The ${shortName(stage)} was not raised`
            : "The draft was not saved",
        description: failure.conflict
          ? `${failure.text} Somebody else took some of it meanwhile. The figures are being read again: check the quantities, then save.`
          : `${failure.text} What you typed is still here.`,
        variant: "destructive",
      });
      if (failure.conflict) supply.reload();
      isBusy.current = false;
      setSaving(null);
    }
  };

  const vendorProblem = wasTried && !vendor ? "Choose the vendor." : "";
  const isFuture = stage !== "di" && DAY.test(form.docDate) && form.docDate > todayIso();

  return (
    <PmShell>
      <PageHeader
        sticky
        title={draft ? `Edit ${draft.docNumber}` : `New ${label}`}
        icon={chrome.icon}
        breadcrumbs={[
          {
            label: projectName || "Project",
            href: `/project-management?project=${encodeURIComponent(mappingId)}`,
          },
          { label, href: hrefWith(chrome.basePath, mappingId) },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canRaise && vendors.length ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLocked}
                onClick={() => void save(false)}
              >
                {saving === "draft" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {saving === "draft" ? "Saving…" : "Save draft"}
              </Button>
              <Button type="button" size="sm" disabled={isLocked} onClick={() => void save(true)}>
                {saving === "raise" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {saving === "raise" ? "Raising…" : `Raise ${shortName(stage)}`}
              </Button>
            </>
          ) : undefined
        }
      />

      <PmContent className="space-y-4">
        {supply.failed ? (
          <PmLoadError
            message="The balances could not be read again, so what you see may be out of date. Check the internet, then try again."
            onRetry={supply.reload}
            retrying={supply.isRefreshing}
          />
        ) : null}
        {!canRaise ? (
          <Notice>
            You can see the balances but not raise a {docNoun}. Ask an administrator for the{" "}
            {definition.raiseAction} right on {label}.
          </Notice>
        ) : null}
        {nothingLeftOn ? (
          <Notice>
            Nothing is left to receive on {nothingLeftOn.docNumber}: it is already on a GRN, or it has not
            been dispatched yet.
          </Notice>
        ) : null}
        {lost.length ? (
          <Notice>
            {lost.map((item) => `${item.itemDescription} (${item.poNumber})`).join(", ")}{" "}
            {lost.length === 1 ? "is" : "are"} no longer on an issued order and will come off this draft
            when you save it.
          </Notice>
        ) : null}

        {!vendors.length ? (
          <section className={CARD}>
            <PmEmptyState
              icon={chrome.icon}
              title="No purchase order is issued on this project yet"
              description={`Lines appear here once an order is issued and they reach the ${label} stage.`}
            />
          </section>
        ) : (
          <>
            <section aria-labelledby="supply-details-title" className={cn(CARD, "p-4 sm:p-5")}>
              <h2 id="supply-details-title" className="mb-3 text-base font-semibold">
                Details
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {stage === "grn" ? (
                  <FormField
                    id="supply-dispatch"
                    setting={{ label: "Fill from a dispatch instruction" }}
                    info="Brings in the vendor, the vehicle and every line still to be received on it. You can still change the quantities."
                    className="sm:col-span-2"
                  >
                    {({ className, ...control }) => (
                      <Select
                        value={linkedDispatchId || NONE}
                        onValueChange={(value) => fillFromDispatch(value === NONE ? "" : value)}
                        disabled={isLocked}
                      >
                        <SelectTrigger {...control} className={cn(SUPPLY_SELECT, className)}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>
                            {dispatches.length ? "Not from a dispatch instruction" : "Nothing is on its way"}
                          </SelectItem>
                          {/* A draft's own instruction stays on the list after others have received it. */}
                          {linkedDispatchId && !dispatches.some((entry) => entry.docId === linkedDispatchId) ? (
                            <SelectItem value={linkedDispatchId}>
                              {form.meta[GRN_DISPATCH_NUMBER] || "Dispatch instruction"}
                            </SelectItem>
                          ) : null}
                          {dispatches.map((entry) => (
                            <SelectItem key={entry.docId} value={entry.docId}>
                              {[entry.docNumber, formatIsoDate(entry.date), entry.vendorName]
                                .filter(Boolean)
                                .join(" · ")}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </FormField>
                ) : null}

                <FormField
                  id="supply-vendor"
                  setting={field("vendorId")}
                  info={`One ${docNoun} covers one vendor. It may cover several of that vendor's purchase orders.`}
                  error={vendorProblem}
                  className="sm:col-span-2"
                >
                  {({ className, ...control }) => (
                    <Select value={form.vendorKey} onValueChange={chooseVendor} disabled={isLocked}>
                      <SelectTrigger {...control} className={cn(SUPPLY_SELECT, className)}>
                        <SelectValue placeholder="Choose a vendor" />
                      </SelectTrigger>
                      <SelectContent>
                        {vendors.map((entry) => (
                          <SelectItem key={entry.value} value={entry.value}>
                            {entry.label} (
                            {entry.readyLines ? `${plural(entry.readyLines, "line")} available` : "nothing available"})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>
                <FormField
                  id="supply-date"
                  setting={field("docDate")}
                  error={wasTried && !form.docDate ? "Choose the date." : ""}
                >
                  {(control) => (
                    <>
                      <Input
                        {...control}
                        type="date"
                        value={form.docDate}
                        disabled={isLocked}
                        onChange={(event) => patch({ docDate: event.target.value })}
                      />
                      {isFuture ? (
                        <p className="text-xs font-medium text-amber-700">This date is still to come.</p>
                      ) : null}
                    </>
                  )}
                </FormField>
                <FormField
                  id="supply-counterparty"
                  setting={field("counterparty")}
                  error={detailProblem("counterparty")}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={form.counterparty}
                      disabled={isLocked}
                      onChange={(event) => patch({ counterparty: event.target.value })}
                    />
                  )}
                </FormField>
                {(chrome.metaFields ?? []).map((extra) => {
                  const value = form.meta[extra.key] ?? "";
                  return (
                    <FormField
                      key={extra.key}
                      id={`supply-${extra.key}`}
                      setting={field(extra.key)}
                      error={detailProblem(extra.key)}
                      className={extra.wide ? "sm:col-span-2" : undefined}
                    >
                      {(control) => (
                        <Input
                          {...control}
                          // A draft from before this was a date may hold words; a date box would hide them.
                          type={extra.type === "date" && (!value || DAY.test(value)) ? "date" : "text"}
                          placeholder={extra.placeholder}
                          value={value}
                          disabled={isLocked}
                          onChange={(event) =>
                            patch({ meta: { ...form.meta, [extra.key]: event.target.value } })
                          }
                        />
                      )}
                    </FormField>
                  );
                })}
                <FormField
                  id="supply-remarks"
                  setting={field("remarks")}
                  error={detailProblem("remarks")}
                  className="sm:col-span-2 lg:col-span-4"
                >
                  {({ className, ...control }) => (
                    <Textarea
                      {...control}
                      rows={2}
                      className={cn("min-h-[2.5rem]", className)}
                      value={form.remarks}
                      disabled={isLocked}
                      onChange={(event) => patch({ remarks: event.target.value })}
                    />
                  )}
                </FormField>
                <section
                  id="supply-files"
                  tabIndex={-1}
                  aria-label="Files"
                  className="space-y-2 focus:outline-none sm:col-span-2 lg:col-span-4"
                >
                  <p className="text-sm font-medium">Files</p>
                  {form.files.length ? (
                    <SupplyFileList
                      files={form.files}
                      disabled={isLocked}
                      onRemove={(file) =>
                        patch({ files: form.files.filter((entry) => entry.storagePath !== file.storagePath) })
                      }
                    />
                  ) : null}
                  <SupplyFilePicker uploads={uploads} disabled={isLocked} />
                  {wasTried && uploads.hasRefused ? (
                    <FieldError>Take off the file that cannot be added, then save again.</FieldError>
                  ) : null}
                </section>
              </div>
            </section>

            {/* Focused when nothing is ticked, so the message is read out and brought into view. */}
            <section
              id="supply-lines"
              tabIndex={-1}
              aria-label={LINES[stage].title}
              className="scroll-mt-24 space-y-3 focus:outline-none"
            >
              {wasTried && vendor && !selected.length ? (
                <div role="alert">
                  <FieldError>Tick at least one line.</FieldError>
                </div>
              ) : null}
              {supply.isRefreshing ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Reading the balances again…
                </p>
              ) : null}
              {withPoints.length && pointsLevel === "warn" ? (
                <Notice>
                  {withPoints.map(pointsOnLine).join("; ")}. The MDCC can still be raised.
                  {can("View", INSPECTION_PERMISSION_RESOURCE) ? (
                    <>
                      {" "}
                      <Link
                        href={hrefWith("/project-management/inspections/calls", mappingId)}
                        target="_blank"
                        className="font-medium underline underline-offset-2"
                      >
                        Open the inspection calls
                      </Link>
                    </>
                  ) : null}
                </Notice>
              ) : null}
              {vendor ? (
                <LinePicker
                  title={LINES[stage].title}
                  info={LINES[stage].info}
                  picker={picker}
                  chosen={chosen}
                  onChange={(update) =>
                    setForm((current) => {
                      const isListed = ([id]: [string, string]) => vendorLines.some((line) => line.id === id);
                      const all = Object.entries(current.qtyByKey);
                      return {
                        ...current,
                        qtyByKey: {
                          ...Object.fromEntries(all.filter((entry) => !isListed(entry))),
                          ...update(Object.fromEntries(all.filter(isListed))),
                        },
                      };
                    })
                  }
                  problems={lineProblems}
                  showMissing={wasTried}
                  figures={[
                    { key: "upstream", header: SUPPLY_UPSTREAM_HEADING[stage] },
                    { key: "accepted", header: definition.acceptedLabel },
                    { key: "held", header: "Awaiting decision" },
                    { key: "points", header: "Open points", className: "text-amber-700" },
                  ]}
                  quantityLabel={`This ${shortName(stage)}`}
                  tickLabel={LINES[stage].tick}
                  disabled={isLocked}
                  empty="This vendor has no line on an issued order"
                />
              ) : (
                <div className={CARD}>
                  <PmEmptyState
                    icon={chrome.icon}
                    title="Choose a vendor first"
                    description="The lines of its purchase orders are listed here, with what is available on each."
                  />
                </div>
              )}
            </section>
          </>
        )}
      </PmContent>

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={askedLines.length ? "Raise it with inspection points open?" : "Raise it without checking the inspection points?"}
        description={
          askedLines.length
            ? "Critical and major points are normally closed before the client is asked to clear the material."
            : "The open inspection points could not be read, so a critical or major one may still be open on these lines."
        }
        confirmLabel="Raise it anyway"
        cancelLabel="Go back"
        onConfirm={() => save(true, true)}
      >
        {askedLines.length ? (
          <ul className="max-h-[40vh] space-y-1.5 overflow-y-auto text-sm">
            {askedLines.map((line) => (
              <li key={line.id} className="break-words">
                {pointsOnLine(line)}
              </li>
            ))}
          </ul>
        ) : null}
      </ConfirmDialog>

      {/* Any link in the app asks first, not the back arrow alone. */}
      <SettingsLeaveGuard when={isDirty && !saving} />
    </PmShell>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
