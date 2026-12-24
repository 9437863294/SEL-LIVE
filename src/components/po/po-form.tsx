"use client";

/**
 * Writing a purchase order: raising a new one, or changing a draft (`po`). It is saved as a draft;
 * sending it for issue is done from its own page.
 *
 * The page loads what an order is made from and mounts this with a `key`, so another project, or
 * another order, starts a fresh form. A new order is also kept on this computer while it is typed, so
 * a closed tab or a dropped connection does not cost the work. A change to a stored one is not: by
 * the time it is taken up again the order may have moved on.
 */

import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Info, Loader2, Save, ShoppingCart, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FormField, focusField } from "@/components/indent/form-field";
import type { PoFormSources } from "@/components/po/load-po-sources";
import { PoAddItemsDialog, type PoOfferTab } from "@/components/po/po-add-items-dialog";
import {
  PoBillingFields,
  PoKeptDraftOffer,
  PoOrderValueSection,
  PoTermsSection,
  poHeaderFieldId,
} from "@/components/po/po-form-sections";
import { PO_ADD_ITEMS_ID, PoLineEditor, poLineFieldId } from "@/components/po/po-line-editor";
import { PoSection } from "@/components/po/po-section";
import { PoVendorPicker } from "@/components/po/po-vendor-picker";
import { poTrail } from "@/components/po/use-po-host-context";
import { PmContent, PmFormActions, PmShell } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useToast } from "@/hooks/use-toast";
import { todayIso } from "@/lib/iso-date";
import { markNextNavigationAsReplace } from "@/lib/navigation-history";
import { poValue, termsFromQuotes } from "@/lib/project-management-po-commercial";
import {
  IndentsEndedError,
  PurchaseOrderAlreadySavedError,
  RfqItemsTakenError,
  createPurchaseOrder,
  newPurchaseOrderId,
  type SavedPurchaseOrder,
} from "@/lib/project-management-po-create";
import { linesOfPo } from "@/lib/project-management-po-edit";
import {
  EMPTY_PO_HEADER,
  PO_DETAIL_FIELDS,
  PO_TERM_FIELDS,
  PO_VALUE_FIELDS,
  buildPoItems,
  changedPoHeader,
  checkPoHeader,
  checkPoLines,
  firstPoLineError,
  headerOfPo,
  headerOfQuote,
  isBlankPoLine,
  manualLine,
  orderedFromIndents,
  poDraftKey,
  poFormContent,
  poOrderBreakdown,
  poQuoteTerms,
  readPoDraft,
  storedPoHeader,
  withoutQuoted,
  withoutTerms,
  writePoDraft,
  type PoFormHeader,
  type PoFormLine,
  type PoHeaderField,
  type PoKeptDraft,
} from "@/lib/project-management-po-form";
import { gstinsForOrder, projectGstin } from "@/lib/project-management-po-print";
import { formatMoney, orderedQtyByBoqItem } from "@/lib/project-management-po-register";
import { rfqPartsOf } from "@/lib/project-management-po-release";
import {
  drawingBoqItemIds,
  indentedQtyByBoqItem,
  ownRfqOffers,
  poBoqOffers,
  poIndentOffers,
  poRfqOffers,
  quotedItemCounts,
  quotesOnOrder,
  revivePoDraft,
} from "@/lib/project-management-po-sources";
import { IndentTakenError, updatePurchaseOrder } from "@/lib/project-management-po-update";
import type { PmPoContext } from "@/lib/project-management-po-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import type { PurchaseOrder } from "@/lib/purchase-orders";
import { toNumber } from "@/lib/quantity-format";
import type { Client } from "@/lib/types";

const typed = (value: number | null | undefined): string => (value == null ? "" : String(value));

/**
 * A new order. Its terms start from what the client asks of the company, so a weaker one is a choice
 * and not something forgotten.
 */
const newHeader = (client: Client | null): PoFormHeader => ({
  ...EMPTY_PO_HEADER,
  poDate: todayIso(),
  startDate: todayIso(),
  warrantyMonths: typed(client?.warrantyMonths),
  ldRatePct: typed(client?.ldRatePct),
  ldCapPct: typed(client?.ldCapPct),
  performanceSecurityPct: typed(client?.performanceSecurityPct),
});

/* The browser may refuse storage (a private window, a full disk). The form works without it. */
function storedDraft(key: string): PoKeptDraft | null {
  try {
    const draft = readPoDraft(window.localStorage.getItem(key));
    return draft && (draft.lines.length || draft.header.vendorId || draft.header.terms) ? draft : null;
  } catch {
    return null;
  }
}
function storeDraft(key: string, draft: PoKeptDraft | null): boolean {
  try {
    if (draft) window.localStorage.setItem(key, writePoDraft(draft));
    else window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** The items of an order being changed that an RFQ gets back, one line for each RFQ. */
function RfqItemsGivenBack({ po, lines }: { po: PurchaseOrder; lines: readonly PoFormLine[] }) {
  const parts = rfqPartsOf(po, new Set(lines.flatMap((line) => line.poLineId ?? [])));
  return parts
    .filter((part) => part.freed.length > 0)
    .map(({ rfqId, rfqNumber, freed }) => (
      <p key={rfqId} className="flex items-start gap-2 text-sm text-muted-foreground" title={freed.join("; ")}>
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          {freed.length === 1 ? "1 item" : `${freed.length.toLocaleString("en-IN")} items`} of {rfqNumber} taken off. Once this
          is saved, {freed.length === 1 ? "it" : "they"} can be ordered from the RFQ again.
        </span>
      </p>
    ));
}

export function PoForm({
  context,
  projectName,
  globalProjectName,
  sources,
  po,
  notice,
  startAt,
  onReload,
  back,
}: {
  context: PmPoContext;
  projectName: string;
  /** The mapped project's name, used when the project itself has none. */
  globalProjectName: string;
  sources: PoFormSources;
  /** The draft to change, with an id on every line. Left out for a new order. */
  po?: PurchaseOrder;
  /** Above the form: what a reviewer asked to have corrected. */
  notice?: ReactNode;
  /** Where the page opens. At the top, unless this says otherwise. */
  startAt?: "terms";
  /** Reads the sources again, after somebody else ordered some of them. */
  onReload: () => void;
  back: BackNavigation;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { field } = useFieldControl("poNew");
  const { profile } = useCompanyProfile();
  const draftKey = poDraftKey(user?.id ?? "", context.mappingId);

  /** The order as it was opened. Reading the sources again must not move what a change is made to. */
  const [opened] = useState(() => po ?? null);
  const [start] = useState(() =>
    opened
      ? { header: headerOfPo(opened), lines: linesOfPo(opened, sources) }
      : { header: newHeader(sources.client), lines: [] },
  );
  const [header, setHeader] = useState<PoFormHeader>(start.header);
  const [lines, setLines] = useState<PoFormLine[]>(start.lines);
  /** What the quotes behind the order put into its fields the last time, to tell it from what was typed. */
  const [filledIn, setFilledIn] = useState<Partial<PoFormHeader>>(() =>
    headerOfQuote(termsFromQuotes(quotesOnOrder(start.lines, sources.rfqs, start.header.vendorId), start.lines)),
  );
  const [reviewIds, setReviewIds] = useState<ReadonlySet<string>>(new Set());
  /** An order from before, until it is decided whether to go on with it. Nothing new is kept meanwhile. */
  const [kept, setKept] = useState<PoKeptDraft | null>(() => (opened ? null : storedDraft(draftKey)));
  const [canKeep, setCanKeep] = useState(true);
  const [droppedCount, setDroppedCount] = useState(0);

  /** A save has been tried, so what is missing is now worth pointing out. */
  const [wasTried, setWasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [alreadySaved, setAlreadySaved] = useState<SavedPurchaseOrder | null>(null);
  /** RFQ items a save found taken, until the sources have been read again. */
  const [takenIds, setTakenIds] = useState<ReadonlySet<string>>(new Set());
  const [openTab, setOpenTab] = useState<PoOfferTab | null>(null);
  const [nextVendorId, setNextVendorId] = useState("");
  /** The question on screen, if any. */
  const [asking, setAsking] = useState<"" | "vendor" | "continue" | "discard" | "leave">("");
  /** Set on the click itself: a second click lands before the buttons are drawn disabled. */
  const isBusy = useRef(false);
  /** Every try's id, by what it was to save: see `createPurchaseOrder` and `updatePurchaseOrder`. */
  const tries = useRef(new Map<string, string>());
  /** Where the cursor goes when the picker closes: a line just added, or the button it came from. */
  const focusNext = useRef<{ lineId: string } | { control: HTMLElement | null }>({ control: null });

  /* ── what the order is made from ─────────────────────────────────────────────────────────── */

  const boqQty = useMemo(
    () => new Map(sources.boqItems.map((item) => [item.id, toNumber(item.QTY)])),
    [sources.boqItems],
  );
  const orderedQty = useMemo(() => orderedQtyByBoqItem(sources.orders), [sources.orders]);
  const fromIndents = useMemo(() => orderedFromIndents(sources.orders), [sources.orders]);
  const heldFromIndents = useMemo(() => (opened ? orderedFromIndents([opened]) : undefined), [opened]);
  const needsDrawing = useMemo(() => drawingBoqItemIds(sources.boqItems), [sources.boqItems]);
  const quotedItems = useMemo(() => quotedItemCounts(sources.rfqs), [sources.rfqs]);
  const projectOffers = useMemo(
    () => ({
      indent: poIndentOffers(sources.indents, fromIndents, boqQty),
      boq: poBoqOffers(sources.boqItems, orderedQty, indentedQtyByBoqItem(sources.indents)),
    }),
    [sources, fromIndents, boqQty, orderedQty],
  );
  const offers = useMemo(() => {
    const { rfqs } = sources;
    const own =
      opened && opened.vendorId === header.vendorId ? ownRfqOffers(start.lines, rfqs, header.vendorId, boqQty) : [];
    return { ...projectOffers, rfq: [...own, ...poRfqOffers(rfqs, header.vendorId, boqQty)] };
  }, [projectOffers, sources, opened, start, header.vendorId, boqQty]);
  const vendor = sources.vendors.find((entry) => entry.id === header.vendorId) ?? null;

  /* ── the state of the form ───────────────────────────────────────────────────────────────── */

  const checks = useMemo(() => {
    const openRfqLines = new Set(offers.rfq.map((offer) => offer.id).filter((id) => !takenIds.has(id)));
    return checkPoLines(lines, { boqQty, orderedQty, fromIndents, heldFromIndents, openRfqLines });
  }, [lines, boqQty, orderedQty, fromIndents, heldFromIndents, offers.rfq, takenIds]);
  const breakdown = useMemo(() => poOrderBreakdown(lines), [lines]);
  const quotes = useMemo(
    () => quotesOnOrder(lines, sources.rfqs, header.vendorId),
    [lines, sources.rfqs, header.vendorId],
  );
  /** What those quotes give, for the fields that are shown. */
  const quoted: Partial<PoFormHeader> = Object.fromEntries(
    Object.entries(headerOfQuote(termsFromQuotes(quotes, lines))).filter(([name]) => field(name).visible),
  );
  const value = poValue({ ...storedPoHeader(header), totalAmount: breakdown.total });
  const onOrder = useMemo(() => new Set(lines.map((line) => line.id)), [lines]);
  const headerErrors = checkPoHeader(header, field, breakdown.total);
  /** Dates in the wrong order are worth saying at once; something still empty, only after a save was tried. */
  const errorOf = (name: PoHeaderField) => (wasTried || header[name].trim() ? headerErrors[name] : undefined);

  const startContent = useMemo(() => poFormContent(start.header, start.lines, []), [start]);
  const isDirty = poFormContent(header, lines, reviewIds) !== startContent;
  useUnsavedGuard(isDirty && !isSaving);

  const startField =
    startAt === "terms" ? poHeaderFieldId(PO_TERM_FIELDS.find((name) => field(name).visible) ?? "terms") : "";
  useEffect(() => {
    if (startField) focusField(startField);
  }, [startField]);

  const keepDraft = () => {
    const isKept = storeDraft(
      draftKey,
      isDirty
        ? { savedAt: Date.now(), header, lines: lines.filter((line) => !isBlankPoLine(line)), reviewIds: [...reviewIds] }
        : null,
    );
    setCanKeep(isKept);
  };
  const latestKeepDraft = useRef(keepDraft);
  useEffect(() => {
    latestKeepDraft.current = keepDraft;
  });
  useEffect(() => {
    if (opened || kept || isSaving) return;
    const timer = window.setTimeout(() => latestKeepDraft.current(), 600);
    return () => window.clearTimeout(timer);
  }, [header, lines, reviewIds, opened, kept, isSaving]);

  const change = (patch: Partial<PoFormHeader>) => setHeader((current) => ({ ...current, ...patch }));

  /* ── the vendor and the items ────────────────────────────────────────────────────────────── */

  const quotedLines = lines.filter((line) => line.source === "rfq").length;
  /** The RFQ gave these items of a stored order to this vendor, so they go before the vendor does. */
  const isVendorFixed = Boolean(opened) && quotedLines > 0;
  const changeVendor = (vendorId: string) => {
    // What the last vendor quoted cannot be ordered from another one, nor hold them to its terms.
    const quotedTerms = quotes.flatMap(({ rfqNumber, quote }) => [
      poQuoteTerms(rfqNumber, quote),
      poQuoteTerms(rfqNumber, quote, (name) => field(name).visible),
    ]);
    setHeader((current) => ({
      ...withoutQuoted(current, [filledIn, quoted]),
      vendorId,
      terms: quotedTerms.reduce(withoutTerms, current.terms),
    }));
    setLines((current) => current.filter((line) => line.source !== "rfq"));
  };

  const fillQuoted = () => {
    setHeader((current) => ({ ...withoutQuoted(current, [filledIn]), ...quoted }));
    setFilledIn(quoted);
  };

  const openPicker = (tab: PoOfferTab) => {
    focusNext.current = { control: document.activeElement as HTMLElement | null };
    setOpenTab(tab);
  };
  const addPicked = (picked: PoFormLine[]) => {
    setLines((current) => {
      const have = new Set(current.map((line) => line.id));
      return [...current.filter((line) => !isBlankPoLine(line)), ...picked.filter((line) => !have.has(line.id))];
    });
    const toFill = picked.find((line) => !line.qty) ?? picked[0];
    if (toFill) focusNext.current = { lineId: toFill.id };
    setOpenTab(null);
  };
  const focusAfterPicker = (event: Event) => {
    event.preventDefault();
    const next = focusNext.current;
    if ("lineId" in next) focusField(poLineFieldId(next.lineId, "qty"));
    else next.control?.focus({ preventScroll: true });
  };
  const addTyped = () => {
    const line = manualLine(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
    setLines((current) => [...current, line]);
    focusField(poLineFieldId(line.id, "description"));
  };
  const setReview = (boqItemId: string, isWanted: boolean) =>
    setReviewIds((current) => {
      const next = new Set(current);
      if (isWanted) next.add(boqItemId);
      else next.delete(boqItemId);
      return next;
    });

  const continueKept = () => {
    if (!kept) return;
    const { draft, dropped } = revivePoDraft(
      kept,
      new Set(sources.vendors.map((entry) => entry.id)),
      (vendorId) =>
        new Map(
          [...poRfqOffers(sources.rfqs, vendorId, boqQty), ...projectOffers.indent, ...projectOffers.boq].map((offer) => [
            offer.id,
            offer.line,
          ]),
        ),
    );
    setHeader(draft.header);
    setLines(draft.lines);
    setReviewIds(new Set(draft.reviewIds));
    setDroppedCount(dropped);
    setKept(null);
  };

  /* ── saving and leaving ──────────────────────────────────────────────────────────────────── */

  const save = async () => {
    if (!user || isBusy.current) return;
    if (opened && !isDirty) return back.go({ replace: true });
    setWasTried(true);
    const detailProblem = PO_DETAIL_FIELDS.find((name) => headerErrors[name]);
    const lineProblem = firstPoLineError(lines, checks);
    const termProblem = [...PO_VALUE_FIELDS, ...PO_TERM_FIELDS].find((name) => headerErrors[name]);
    const firstProblem = detailProblem
      ? poHeaderFieldId(detailProblem)
      : !breakdown.count
        ? PO_ADD_ITEMS_ID
        : lineProblem
          ? poLineFieldId(lineProblem.lineId, lineProblem.field)
          : termProblem
            ? poHeaderFieldId(termProblem)
            : "";
    if (firstProblem || !vendor) {
      focusField(firstProblem || poHeaderFieldId("vendorId"));
      return;
    }

    isBusy.current = true;
    setIsSaving(true);
    const { globalProjectId, mappingId } = context;
    const content = poFormContent(header, lines, reviewIds);
    const triedIds = [...tries.current.values()];
    const tryId = tries.current.get(content) ?? newPurchaseOrderId(globalProjectId);
    tries.current.set(content, tryId);
    const orderedIds = new Set(lines.map((line) => line.boqItemId));
    const reviewBoqItemIds = [...reviewIds].filter((boqItemId) => orderedIds.has(boqItemId));
    const nextStep = "Check it here, then send it for issue.";
    try {
      if (opened) {
        await updatePurchaseOrder({
          editId: tryId,
          triedIds,
          user,
          edit: {
            globalProjectId,
            projectName,
            po: opened,
            vendor,
            header: changedPoHeader(start.header, header),
            lines,
            boqQty,
            reviewBoqItemIds,
          },
        });
        toast({ title: `${opened.poNumber || "The order"} is changed`, description: nextStep });
        back.go({ replace: true });
        return;
      }
      const saved = await createPurchaseOrder({
        poId: tryId,
        triedIds,
        user,
        order: {
          mappingId,
          projectManagementProjectName: projectName,
          globalProjectId,
          projectName: sources.projectName || globalProjectName,
          vendor,
          header: storedPoHeader(header),
          items: buildPoItems(lines, boqQty),
          reviewBoqItemIds,
        },
      });
      // An older order still on offer is not this one, and stays.
      if (!kept) storeDraft(draftKey, null);
      toast({ title: `${saved.poNumber} is saved as a draft`, description: nextStep });
      // Replaces the form in the history, so Back from the order does not reopen it.
      markNextNavigationAsReplace();
      router.replace(context.poHref(saved.id));
    } catch (error) {
      console.error("Failed to save the purchase order:", error);
      if (error instanceof RfqItemsTakenError) {
        setTakenIds((current) => new Set([...current, ...error.lineIds]));
        onReload();
        toast({
          title: "The order was not saved",
          description: `${error.message} Remove what is marked, then save again.`,
          variant: "destructive",
        });
        focusField(poLineFieldId(error.lineIds[0], "line"));
      } else if (error instanceof IndentTakenError) {
        // Reading the sources again is what marks the lines, with the quantity that is left.
        onReload();
        toast({
          title: "The order was not saved",
          description: `${error.message} Lower the quantities that are marked, then save again.`,
          variant: "destructive",
        });
        focusField(poLineFieldId(error.lineIds[0], "qty"));
      } else if (error instanceof IndentsEndedError) {
        onReload();
        toast({ title: "The order was not saved", description: error.message, variant: "destructive" });
        const ended = lines.find((line) => line.source === "indent" && error.indentIds.includes(line.indentId));
        if (ended) focusField(poLineFieldId(ended.id, "line"));
      } else if (error instanceof PurchaseOrderAlreadySavedError) {
        // Asked for again after this warning, a second order is what is wanted.
        tries.current.clear();
        setAlreadySaved(error.saved);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        toast({
          title: "The order was not saved",
          description: `${failureMessage(error, "Check the internet and try again.")} What you typed is still here.`,
          variant: "destructive",
        });
      }
      isBusy.current = false;
      setIsSaving(false);
    }
  };

  const leave = (event: MouseEvent<HTMLElement>) => {
    if (isDirty && !isSaving && !event.ctrlKey && !event.metaKey && event.button === 0) {
      event.preventDefault();
      setAsking("leave");
      return;
    }
    back.onClick(event as MouseEvent<HTMLAnchorElement>);
  };

  const willBeKept = !opened && canKeep && !kept;
  const saveLabel = isSaving ? "Saving…" : opened ? "Save changes" : "Save as draft";
  const question = (name: typeof asking) => ({
    open: asking === name,
    onOpenChange: (open: boolean) => {
      if (!open) setAsking("");
    },
  });
  const saveIcon = isSaving ? (
    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
  ) : (
    <Save className="mr-2 h-4 w-4" aria-hidden="true" />
  );

  return (
    <PmShell>
      <PageHeader
        sticky
        title={opened ? `Edit ${opened.poNumber || "purchase order"}` : "New purchase order"}
        icon={ShoppingCart}
        breadcrumbs={[
          ...poTrail({ context, projectName }, Boolean(opened)),
          ...(opened ? [{ label: opened.poNumber || "Order", href: context.poHref(opened.id) }] : []),
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={leave}
        actions={
          <Button type="button" size="sm" onClick={() => void save()} disabled={isSaving}>
            {saveIcon}
            {saveLabel}
          </Button>
        }
      />

      <PmContent className="space-y-4">
        {notice}
        {alreadySaved ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1 break-words">
              <span className="font-semibold">An earlier try did save {alreadySaved.poNumber}</span>, as it was before your last
              changes.{" "}
              <Link href={context.poHref(alreadySaved.id)} target="_blank" className="font-medium underline underline-offset-2">
                Open it in a new tab
              </Link>{" "}
              to check it. Saving again makes a second order.
            </p>
          </div>
        ) : null}
        {kept ? (
          <PoKeptDraftOffer
            draft={kept}
            vendorName={sources.vendors.find((entry) => entry.id === kept.header.vendorId)?.vendorName ?? ""}
            onContinue={() => (isDirty ? setAsking("continue") : continueKept())}
            onDiscard={() => setAsking("discard")}
          />
        ) : null}
        {droppedCount ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              {droppedCount === 1 ? "One item was" : `${droppedCount.toLocaleString("en-IN")} items were`} left out: it can no longer
              be ordered here.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-my-1.5 h-9 w-9 shrink-0"
              onClick={() => setDroppedCount(0)}
              aria-label="Close this message"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        ) : null}

        <PoSection id="po-details-title" title="Order details">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <FormField
              id={poHeaderFieldId("vendorId")}
              setting={field("vendorId")}
              error={errorOf("vendorId")}
              info={
                isVendorFixed
                  ? "Items here come from an RFQ, which awarded them to this vendor. Take those off first to change the vendor."
                  : undefined
              }
              className="col-span-2 sm:col-span-3"
            >
              {(control) => (
                <PoVendorPicker
                  control={control}
                  vendors={sources.vendors}
                  quotedItems={quotedItems}
                  value={header.vendorId}
                  disabled={isSaving || isVendorFixed}
                  onChange={(vendorId) => {
                    if (!quotedLines) return changeVendor(vendorId);
                    setNextVendorId(vendorId);
                    setAsking("vendor");
                  }}
                />
              )}
            </FormField>
            {(["poDate", "startDate", "endDate"] as const).map((name) => (
              <FormField
                key={name}
                id={poHeaderFieldId(name)}
                setting={field(name)}
                error={errorOf(name)}
                info={opened && name === "poDate" ? "The order keeps its number, whatever its date." : undefined}
                // On a phone the two delivery dates share a line under it.
                className={name === "poDate" ? "col-span-2 sm:col-span-1" : undefined}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    min={name === "endDate" ? header.startDate || undefined : undefined}
                    value={header[name]}
                    disabled={isSaving}
                    onChange={(event) => change({ [name]: event.target.value })}
                  />
                )}
              </FormField>
            ))}
          </div>
          {vendor ? (
            <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {[
                ["GSTIN", vendor.gstin],
                ["Contact", vendor.contactPerson],
                ["Phone", vendor.phone],
                ["Email", vendor.email],
              ].map(([label, value]) =>
                value || label === "GSTIN" ? (
                  <div key={label} className="flex min-w-0 gap-1.5">
                    <dt className="shrink-0 text-muted-foreground">{label}</dt>
                    <dd className={value ? "min-w-0 break-words" : "font-medium text-amber-700"}>{value || "not on record"}</dd>
                  </div>
                ) : null,
              )}
            </dl>
          ) : !sources.vendors.length ? (
            <p className="mt-3 text-sm text-muted-foreground">
              There are no active vendors.{" "}
              <Link href="/vendor-management/vendors" className="font-medium text-violet-700 underline-offset-4 hover:underline">
                Add one first
              </Link>
              .
            </p>
          ) : null}
          <PoBillingFields
            gstins={gstinsForOrder(sources.registrations, profile, start.header.billToGstin)}
            projectGstin={projectGstin(sources.registrations, profile, context.globalProjectId)}
            site={sources.site}
            header={header}
            onChange={change}
            setting={field}
            errorOf={errorOf}
            disabled={isSaving}
          />
        </PoSection>

        <PoLineEditor
          lines={lines}
          tip={
            opened
              ? "Of an item from an RFQ, no more can be ordered than the RFQ awarded, nor at a higher rate; less of both is fine. An item from an indent can take what other orders left of it."
              : undefined
          }
          checks={checks}
          breakdown={breakdown}
          onPatch={(lineId, patch) =>
            setLines((current) => current.map((line) => (line.id === lineId ? { ...line, ...patch } : line)))
          }
          onRemove={(lineId) => setLines((current) => current.filter((line) => line.id !== lineId))}
          drawingStatusOf={(boqItemId) =>
            needsDrawing.has(boqItemId) ? (sources.drawings.get(boqItemId)?.status ?? "Pending") : null
          }
          reviewIds={reviewIds}
          onReview={setReview}
          showMissing={wasTried}
          error={wasTried && !breakdown.count ? "Add at least one item." : undefined}
          disabled={isSaving}
          onAddFrom={openPicker}
          onAddTyped={addTyped}
        />
        {opened ? <RfqItemsGivenBack po={opened} lines={lines} /> : null}

        <PoOrderValueSection
          breakdown={breakdown}
          value={value}
          quotes={quotes}
          quoted={quoted}
          onFillQuoted={fillQuoted}
          header={header}
          onChange={change}
          setting={field}
          errorOf={errorOf}
          disabled={isSaving}
        />

        <PoTermsSection
          isNew={!opened}
          header={header}
          onChange={change}
          setting={field}
          errorOf={errorOf}
          client={sources.client}
          clientFailed={sources.clientFailed}
          disabled={isSaving}
        />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            <span className="text-muted-foreground">
              {breakdown.count.toLocaleString("en-IN")} item{breakdown.count === 1 ? "" : "s"}, order value{" "}
            </span>
            <b className="tabular-nums">{formatMoney(breakdown.total)}</b>
            {value.hasTerms ? (
              <>
                <span className="text-muted-foreground">
                  {value.gstPct === null ? ", with discount and charges " : ", to pay with GST "}
                </span>
                <b className="tabular-nums">{formatMoney(value.payable)}</b>
              </>
            ) : null}
          </p>
          <PmFormActions>
            <Button type="button" variant="outline" onClick={leave} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void save()} disabled={isSaving}>
              {saveIcon}
              {saveLabel}
            </Button>
          </PmFormActions>
        </div>
      </PmContent>

      <PoAddItemsDialog
        openTab={openTab}
        onClose={() => setOpenTab(null)}
        onCloseAutoFocus={focusAfterPicker}
        offers={offers}
        poDate={header.poDate}
        vendorName={vendor?.vendorName ?? ""}
        onOrder={onOrder}
        onAdd={addPicked}
      />

      <ConfirmDialog
        {...question("vendor")}
        title="Change the vendor?"
        description={`${quotedLines === 1 ? "One item comes" : `${quotedLines} items come`} from quotes of ${vendor?.vendorName ?? "the present vendor"} and will be taken off this order, with what was filled in from the quotes. The other items stay.`}
        confirmLabel="Change vendor"
        cancelLabel="Keep the vendor"
        onConfirm={() => changeVendor(nextVendorId)}
      />
      <ConfirmDialog
        {...question("continue")}
        title="Replace what you have typed?"
        description="Going on with the kept order puts it in place of what is on this page now."
        confirmLabel="Replace it"
        onConfirm={continueKept}
      />
      <ConfirmDialog
        {...question("discard")}
        title="Discard the kept order?"
        description="It was never saved, so its items and terms will be gone."
        confirmLabel="Discard it"
        destructive
        onConfirm={() => {
          storeDraft(draftKey, null);
          setKept(null);
        }}
      />
      <ConfirmDialog
        {...question("leave")}
        title="Leave without saving?"
        description={
          opened
            ? "What you changed has not been saved and will be lost. The order stays as it was."
            : willBeKept
              ? "The order has not been saved. What you typed is kept on this computer and offered to you the next time you raise an order for this project."
              : "The order has not been saved, so what you typed will be lost."
        }
        confirmLabel="Leave"
        cancelLabel="Stay here"
        destructive={!willBeKept}
        onConfirm={() => {
          if (!opened && !kept) keepDraft();
          back.go();
        }}
      />
    </PmShell>
  );
}
