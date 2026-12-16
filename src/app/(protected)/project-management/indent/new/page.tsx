"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Library, ListChecks, Loader2, PackagePlus, Plus, Save, ShieldAlert, Trash2 } from "lucide-react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { ControlledField } from "@/components/project-management/controlled-field";
import { useFieldControl, validateFieldControlRequirements } from "@/components/project-management/use-field-control";
import { DEFAULT_VARIATION_TOLERANCE_PCT, computeAvailableQty } from "@/lib/project-management-variations";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  PmContent,
  PmDataList,
  PmShell,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { BoqItemSelector } from "@/components/billing-recon/BoqItemSelector";
import { BoqMultiSelectDialog } from "@/components/billing-recon/BoqMultiSelectDialog";
import type { BoqItem } from "@/lib/types";
import {
  indentReservesQuantity,
  newIndentLineId,
  type IndentLike,
} from "@/lib/project-management-indent-workflow";
import { todayIso } from "@/lib/iso-date";

const PERMISSION_RESOURCE = "Project Management.Indent";

type ProjectMapping = {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
};

type IndentRow = {
  rowId: string;
  /**
   * A line against a BOQ item, or an item the BOQ does not list (consumables, tools, a spare). A
   * non-BOQ item is typed in — description, unit, an estimated rate — and reserves no BOQ quantity.
   */
  kind: "boq" | "free";
  /** Non-BOQ items: the estimated rate, as typed. */
  rateInput: string;
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  boqQty: number;
  budgetPrice: number;
  requestedQty: string;
};

/** A row as the line-item list keys it — `PmDataList` needs an `id`. */
type IndentListRow = IndentRow & { id: string };

const emptyRow = (kind: IndentRow["kind"] = "boq"): IndentRow => ({
  rowId: Math.random().toString(36).slice(2),
  kind,
  rateInput: "",
  boqItemId: "",
  boqSlNo: "",
  description: "",
  unit: "",
  boqQty: 0,
  budgetPrice: 0,
  requestedQty: "",
});


const toNumber = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

/** A non-BOQ item is priced at the rate typed for it; a BOQ line at its budget price. */
const rateOf = (row: IndentRow) => (row.kind === "free" ? toNumber(row.rateInput) : row.budgetPrice);
const lineTotal = (row: IndentRow) => Math.round(rateOf(row) * toNumber(row.requestedQty) * 100) / 100;

const compositeKey = (scope1: string, scope2: string, boqSlNo: string) =>
  `${scope1.trim().toLowerCase()}__${scope2.trim().toLowerCase()}__${boqSlNo.trim().toLowerCase()}`;

const formatQuantity = (value: number) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(value);

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

export default function NewIndentPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const deepLinkBoqItemIds = useMemo(
    () => (searchParams?.get("boqItemIds") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
    [searchParams],
  );
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();

  // Raising an indent is Indent Add — no longer also anybody who may import a BOQ.
  const canAdd = can("Add", PERMISSION_RESOURCE);
  const { field: fieldControl } = useFieldControl("indentNew");

  const [mapping, setMapping] = useState<ProjectMapping | null>(null);
  const [boqItems, setBoqItems] = useState<BoqItem[]>([]);
  const [usedQtyByBoqItem, setUsedQtyByBoqItem] = useState<Map<string, number>>(new Map());
  const [variationTolerancePct, setVariationTolerancePct] = useState(DEFAULT_VARIATION_TOLERANCE_PCT);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isMultiSelectOpen, setIsMultiSelectOpen] = useState(false);

  const [indentDate, setIndentDate] = useState(todayIso());
  const [requiredDate, setRequiredDate] = useState("");
  const [remarks, setRemarks] = useState("");
  const [rows, setRows] = useState<IndentRow[]>([emptyRow()]);

  useEffect(() => {
    if (isAuthLoading || !canAdd || !mappingId) {
      setIsLoading(false);
      return;
    }

    const load = async () => {
      setIsLoading(true);
      try {
        const mappingSnapshot = await getDoc(doc(db, "projectManagementProjects", mappingId));
        if (!mappingSnapshot.exists()) throw new Error("Project mapping not found");
        const mappingData = { id: mappingSnapshot.id, ...mappingSnapshot.data() } as ProjectMapping;
        if (!mappingData.globalProjectId) throw new Error("Global project is not mapped");

        const [projectSnapshot, boqSnapshot, indentSnapshot, settingsSnapshot] = await Promise.all([
          getDoc(doc(db, "projects", mappingData.globalProjectId)),
          getDocs(collection(db, "projects", mappingData.globalProjectId, "boqItems")),
          getDocs(collection(db, "projects", mappingData.globalProjectId, "indents")),
          getDoc(doc(db, "projectManagementSettings", "general")),
        ]);
        // Parent document optional: the name already falls back to the mapping, and everything else
        // this screen reads is in subcollections.
        const globalProjectName =
          (projectSnapshot.data()?.projectName as string | undefined) ?? mappingData.globalProjectName;

        setMapping({ ...mappingData, globalProjectName });
        const loadedBoqItems = boqSnapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as BoqItem);
        setBoqItems(loadedBoqItems);
        const storedTolerance = settingsSnapshot.data()?.variationTolerancePct;
        setVariationTolerancePct(typeof storedTolerance === "number" ? storedTolerance : DEFAULT_VARIATION_TOLERANCE_PCT);

        // Arriving from the Requirement Planner with ?boqItemIds= — pre-populate rows instead of
        // making the user re-pick what they just selected there.
        if (deepLinkBoqItemIds.length) {
          const matches = loadedBoqItems.filter((item) => deepLinkBoqItemIds.includes(item.id));
          if (matches.length) {
            setRows(
              matches.map((item) => ({
                rowId: Math.random().toString(36).slice(2),
                kind: "boq",
                rateInput: "",
                boqItemId: item.id,
                boqSlNo: String(item["BOQ SL No"] ?? item["SL. No."] ?? ""),
                description: String(item["Description"] ?? ""),
                unit: String(item["Unit"] ?? ""),
                boqQty: toNumber(item["QTY"]),
                budgetPrice: toNumber(item["Budget Price"]),
                requestedQty: "",
              })),
            );
          }
        }

        const used = new Map<string, number>();
        indentSnapshot.docs.forEach((indentDoc) => {
          const data = indentDoc.data() as IndentLike & { items?: any[] };
          // Available quantity is only consumed by indents that actually reserve — a draft
          // sitting in someone's review queue no longer blocks raising another.
          if (!indentReservesQuantity(data)) return;
          (Array.isArray(data.items) ? data.items : []).forEach((item) => {
            const id = String(item.boqItemId ?? "");
            if (!id) return;
            used.set(id, (used.get(id) ?? 0) + toNumber(item.requestedQty));
          });
        });
        setUsedQtyByBoqItem(used);
      } catch (error) {
        console.error("Failed to load project for indent creation:", error);
        toast({
          title: "Unable to load project",
          description: error instanceof Error ? error.message : "The mapped project could not be loaded.",
          variant: "destructive",
        });
      } finally {
        setIsLoading(false);
      }
    };

    void load();
  }, [canAdd, isAuthLoading, mappingId, toast, deepLinkBoqItemIds]);

  const usedBoqItemIds = useMemo(
    () => new Set(rows.map((row) => row.boqItemId).filter(Boolean)),
    [rows],
  );

  // Approved variation orders raise a BOQ item's effective allowance above its stated quantity —
  // see project-management-variations.ts. Read directly off the already-loaded BOQ item docs.
  const variationApprovedQtyByBoqItem = useMemo(() => {
    const map = new Map<string, number>();
    boqItems.forEach((item) => map.set(item.id, toNumber(item.variationApprovedQty)));
    return map;
  }, [boqItems]);

  // A recorded survey (see project-management-survey.ts) reflects actual site reality and
  // supersedes the raw BOQ tender quantity as the base for availability, once one exists.
  const surveyedQtyByBoqItem = useMemo(() => {
    const map = new Map<string, number>();
    boqItems.forEach((item) => {
      if (typeof item.surveyedQty === "number") map.set(item.id, item.surveyedQty);
    });
    return map;
  }, [boqItems]);

  const availableFor = (boqItemId: string, boqQty: number) =>
    computeAvailableQty(
      surveyedQtyByBoqItem.get(boqItemId) ?? boqQty,
      variationTolerancePct,
      variationApprovedQtyByBoqItem.get(boqItemId) ?? 0,
      usedQtyByBoqItem.get(boqItemId) ?? 0,
    );

  const handleBoqSelect = (rowId: string, boqItem: BoqItem | null) => {
    setRows((current) =>
      current.map((row) => {
        if (row.rowId !== rowId) return row;
        if (!boqItem) return { ...emptyRow(), rowId };

        if (usedBoqItemIds.has(boqItem.id) && boqItem.id !== row.boqItemId) {
          toast({ title: "This BOQ item is already added to this indent.", variant: "destructive" });
          return row;
        }

        return {
          rowId,
          kind: "boq",
          rateInput: "",
          boqItemId: boqItem.id,
          boqSlNo: String(boqItem["BOQ SL No"] ?? boqItem["SL. No."] ?? ""),
          description: String(boqItem["Description"] ?? ""),
          unit: String(boqItem["Unit"] ?? ""),
          boqQty: toNumber(boqItem["QTY"]),
          budgetPrice: toNumber(boqItem["Budget Price"]),
          requestedQty: "",
        };
      }),
    );
  };

  const handleMultiBoqSelect = (selected: BoqItem[]) => {
    const newRows: IndentRow[] = selected
      .filter((item) => !usedBoqItemIds.has(item.id))
      .map((item) => ({
        rowId: Math.random().toString(36).slice(2),
        kind: "boq",
                rateInput: "",
                boqItemId: item.id,
        boqSlNo: String(item["BOQ SL No"] ?? item["SL. No."] ?? ""),
        description: String(item["Description"] ?? ""),
        unit: String(item["Unit"] ?? ""),
        boqQty: toNumber(item["QTY"]),
        budgetPrice: toNumber(item["Budget Price"]),
        requestedQty: "",
      }));

    const existing = rows.length === 1 && rows[0].kind === "boq" && !rows[0].boqItemId ? [] : rows;
    setRows([...existing, ...newRows]);
  };

  const handleQtyChange = (rowId: string, value: string) => {
    setRows((current) => current.map((row) => (row.rowId === rowId ? { ...row, requestedQty: value } : row)));
  };

  const addRow = () => setRows((current) => [...current, emptyRow()]);
  /** A non-BOQ item; replaces the untouched first row rather than leaving an empty BOQ row above it. */
  const addFreeRow = () =>
    setRows((current) => {
      const keep = current.length === 1 && current[0].kind === "boq" && !current[0].boqItemId ? [] : current;
      return [...keep, emptyRow("free")];
    });
  const handleFreeChange = (rowId: string, patch: Partial<Pick<IndentRow, "description" | "unit" | "rateInput">>) => {
    setRows((current) => current.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
  };
  const removeRow = (rowId: string) => {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.rowId !== rowId) : [emptyRow()]));
  };


  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => ({
          qty: acc.qty + toNumber(row.requestedQty),
          amount: acc.amount + lineTotal(row),
        }),
        { qty: 0, amount: 0 },
      ),
    [rows],
  );

  const handleSave = async () => {
    if (!mapping || !user) return;

    const freeComplete = (row: IndentRow) =>
      Boolean(row.description.trim() && row.unit.trim() && toNumber(row.requestedQty) > 0);
    // A non-BOQ item half filled in is a mistake to point out, not a row to drop silently.
    const incompleteFree = rows.find(
      (row) =>
        row.kind === "free" &&
        Boolean(row.description.trim() || row.unit.trim() || row.requestedQty || row.rateInput) &&
        !freeComplete(row),
    );
    if (incompleteFree) {
      toast({
        title: "Complete the non-BOQ item",
        description: "Give it a description, a unit and a quantity.",
        variant: "destructive",
      });
      return;
    }
    const validRows = rows.filter((row) =>
      row.kind === "free" ? freeComplete(row) : Boolean(row.boqItemId) && toNumber(row.requestedQty) > 0,
    );
    if (!validRows.length) {
      toast({ title: "Add at least one item with a quantity", variant: "destructive" });
      return;
    }
    if (!indentDate) {
      toast({ title: "Select the indent date", variant: "destructive" });
      return;
    }
    const missingLabel = validateFieldControlRequirements(
      "indentNew",
      { indentDate, requiredDate, remarks },
      fieldControl,
    );
    if (missingLabel) {
      toast({ title: `${missingLabel} is required`, variant: "destructive" });
      return;
    }
    if (requiredDate && requiredDate < indentDate) {
      toast({
        title: "Invalid required date",
        description: "Required date cannot be before the indent date.",
        variant: "destructive",
      });
      return;
    }

    for (const row of validRows) {
      // A non-BOQ item has no BOQ quantity to stay within.
      if (row.kind === "free") continue;
      const available = availableFor(row.boqItemId, row.boqQty);
      if (toNumber(row.requestedQty) > available) {
        toast({
          title: "Quantity exceeds BOQ availability",
          description: `${row.description || row.boqSlNo}: only ${formatQuantity(available)} ${row.unit} remain available. If the site actually needs more, request a Variation Order from Project Management → Settings first.`,
          variant: "destructive",
        });
        return;
      }
    }

    setIsSaving(true);
    try {
      const indentReference = doc(collection(db, "projects", mapping.globalProjectId, "indents"));
      const dateCode = indentDate.replace(/-/g, "");
      const indentNumber = `IND-${dateCode}-${indentReference.id.slice(0, 5).toUpperCase()}`;

      // Every line gets its own id, so RFQ and PO can tell two non-BOQ lines apart.
      const items = validRows.map((row) =>
        row.kind === "free"
          ? {
              lineId: newIndentLineId(),
              nonBoq: true,
              boqItemId: "",
              boqSlNo: "",
              description: row.description.trim(),
              unit: row.unit.trim(),
              boqQty: 0,
              requestedQty: toNumber(row.requestedQty),
              budgetPrice: rateOf(row),
              lineTotal: lineTotal(row),
            }
          : {
              lineId: newIndentLineId(),
              boqItemId: row.boqItemId,
              boqSlNo: row.boqSlNo,
              description: row.description,
              unit: row.unit,
              boqQty: row.boqQty,
              requestedQty: toNumber(row.requestedQty),
              budgetPrice: row.budgetPrice,
              lineTotal: lineTotal(row),
            },
      );
      const totalAmount = items.reduce((sum, item) => sum + item.lineTotal, 0);

      await setDoc(indentReference, {
        indentNumber,
        projectMappingId: mapping.id,
        projectManagementProjectName: mapping.projectName,
        globalProjectId: mapping.globalProjectId,
        items,
        totalAmount,
        indentDate,
        requiredDate,
        remarks: remarks.trim(),
        status: "Draft",
        // Marks this indent as workflow-aware. Its absence is what grandfathers indents raised
        // before the approval workflow existed — see indentReservesQuantity. A new draft reserves
        // nothing until it has been submitted and approved.
        workflowEnrolled: true,
        currentStepIndex: -1,
        currentStepName: "",
        assignees: [],
        actionLogs: [],
        createdAt: serverTimestamp(),
        createdBy: user.id,
        createdByName: user.name ?? "",
        updatedAt: serverTimestamp(),
      });

      toast({
        title: "Indent created",
        description: `${indentNumber} — submit it from the register to start approval.`,
      });
      router.push(`/project-management/indent/register?project=${encodeURIComponent(mappingId)}`);
    } catch (error) {
      console.error("Failed to create indent:", error);
      toast({ title: "Unable to create indent", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  const columns: PmListColumn<IndentListRow>[] = [
    {
      header: "BOQ Sl. No.",
      className: "min-w-[200px]",
      mobile: "title",
      cell: (row) =>
        row.kind === "free" ? (
          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
            Non-BOQ item
          </span>
        ) : (
          <div className="min-w-0">
            <BoqItemSelector
              boqItems={boqItems}
              selectedSlNo={row.boqSlNo || null}
              onSelect={(item) => handleBoqSelect(row.rowId, item)}
              isLoading={isLoading}
            />
          </div>
        ),
    },
    {
      header: "Description",
      className: "max-w-xs truncate",
      mobile: "title",
      cell: (row) =>
        row.kind === "free" ? (
          <Input
            value={row.description}
            onChange={(event) => handleFreeChange(row.rowId, { description: event.target.value })}
            placeholder="What is needed"
            aria-label="Description"
            className="h-8 w-full min-w-[12rem]"
          />
        ) : (
          <span title={row.description}>{row.description || "—"}</span>
        ),
    },
    {
      header: "Unit",
      cell: (row) =>
        row.kind === "free" ? (
          <Input
            value={row.unit}
            onChange={(event) => handleFreeChange(row.rowId, { unit: event.target.value })}
            placeholder="Nos"
            aria-label="Unit"
            className="h-8 w-full sm:w-20"
          />
        ) : (
          row.unit || "—"
        ),
    },
    {
      header: "BOQ Qty",
      className: "whitespace-nowrap",
      cell: (row) => {
        if (!row.boqItemId) return "—";
        const surveyed = surveyedQtyByBoqItem.get(row.boqItemId);
        // The surveyed figure on the same line, so the row stays one line high.
        return surveyed != null && surveyed !== row.boqQty ? (
          <span title={`BOQ ${formatQuantity(row.boqQty)}, surveyed ${formatQuantity(surveyed)}`}>
            {formatQuantity(surveyed)} <span className="text-xs text-muted-foreground">surveyed</span>
          </span>
        ) : (
          formatQuantity(row.boqQty)
        );
      },
    },
    {
      header: "Rate",
      className: "whitespace-nowrap",
      cell: (row) =>
        row.kind === "free" ? (
          <Input
            type="number"
            step="0.01"
            min="0"
            value={row.rateInput}
            onChange={(event) => handleFreeChange(row.rowId, { rateInput: event.target.value })}
            placeholder="Estimate"
            aria-label="Estimated rate"
            className="h-8 w-full sm:w-28"
          />
        ) : row.boqItemId ? (
          formatCurrency(row.budgetPrice)
        ) : (
          "—"
        ),
    },
    {
      header: "Available",
      className: "whitespace-nowrap",
      cell: (row) => {
        if (!row.boqItemId) return "—";
        const available = availableFor(row.boqItemId, row.boqQty);
        return (
          <span className={available <= 0 ? "text-destructive" : "text-emerald-700"}>{formatQuantity(available)}</span>
        );
      },
    },
    {
      header: "Requested Qty",
      cell: (row) => (
        <Input
          type="number"
          step="0.001"
          min="0"
          max={row.boqItemId ? availableFor(row.boqItemId, row.boqQty) : undefined}
          value={row.requestedQty}
          onChange={(e) => handleQtyChange(row.rowId, e.target.value)}
          disabled={row.kind === "boq" && !row.boqItemId}
          aria-label="Requested quantity"
          className="h-8 w-full sm:w-28"
        />
      ),
    },
    {
      header: "Line Total",
      className: "whitespace-nowrap",
      cell: (row) => (
        <span className="font-medium">{row.boqItemId || row.kind === "free" ? formatCurrency(lineTotal(row)) : "—"}</span>
      ),
    },
    {
      header: "Action",
      mobile: "footer",
      cell: (row) => (
        <Button variant="ghost" size="icon" className="h-7 w-7 max-sm:h-9 max-sm:w-auto max-sm:px-3" onClick={() => removeRow(row.rowId)} aria-label="Remove row">
          <Trash2 className="h-4 w-4 text-destructive" />
          <span className="ml-2 text-destructive sm:hidden">Remove</span>
        </Button>
      ),
    },
  ];

  if (isAuthLoading || isLoading) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </main>
    );
  }

  if (!canAdd) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <PageHeader title="Create Indent" />
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to create indents.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!mappingId || !mapping) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Select a project first</CardTitle>
            <CardDescription>Return to Project Management and choose a project before creating an indent.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild><Link href="/project-management">Select Project</Link></Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    // No sidebar: a create form has no views, and a nav rail beside it would compete with the
    // thing you came here to fill in.
    <PmShell>
      <PageHeader sticky
        title="Create indent"
        breadcrumbs={[
          { label: mapping.projectName, href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "Indent", href: `/project-management/indent?project=${encodeURIComponent(mappingId)}` },
        ]}
        backHref={`/project-management/indent?project=${encodeURIComponent(mappingId)}`}
        backLabel="Back to Indents"
        actions={
          <Button size="sm" onClick={() => void handleSave()} disabled={isSaving}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save indent
          </Button>
        }
      />

      <PmContent className="space-y-4">
        {/* Both cards used to carry a CardHeader with a title and a sentence of instruction —
            about 130px between them to label two sections whose fields say what they are. */}
        <Card className="overflow-hidden border-border/60">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-2.5">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ListChecks className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span className="font-medium text-foreground">Indent details</span>
            </p>
          </div>
          <CardContent className="p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="project" className="text-xs">Project</Label>
                <Input id="project" value={mapping.projectName} readOnly className="h-9 bg-muted/50" />
              </div>
              <ControlledField setting={fieldControl("indentDate")} className="space-y-1.5">
                <Input id="indent-date" type="date" className="h-9" value={indentDate} max={requiredDate || undefined} onChange={(e) => setIndentDate(e.target.value)} />
              </ControlledField>
              <ControlledField setting={fieldControl("requiredDate")} className="space-y-1.5">
                <Input id="required-date" type="date" className="h-9" value={requiredDate} min={indentDate || undefined} onChange={(e) => setRequiredDate(e.target.value)} />
              </ControlledField>
              <ControlledField setting={fieldControl("remarks")} className="space-y-1.5">
                <Input id="remarks" placeholder="Optional" className="h-9" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </ControlledField>
            </div>
          </CardContent>
        </Card>

      {/* A card on a desktop, where the table sits under the bar. On a phone the line items are
          cards themselves, so this one drops its frame and the bar becomes a plain heading row —
          a card of cards is only a thicker border. */}
      <TableCard
        title="Indent items"
        icon={Library}
        count={rows.length}
        noun="row"
        // The form's line items: the card grows with them rather than scrolling inside itself.
        scroll="natural"
        className="max-sm:overflow-visible max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
        actions={
          <>
            <Button variant="outline" size="sm" className="h-9 px-2 text-xs max-sm:flex-1 sm:h-7" onClick={addRow}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add row
            </Button>
            <Button variant="outline" size="sm" className="h-9 px-2 text-xs max-sm:flex-1 sm:h-7" onClick={() => setIsMultiSelectOpen(true)}>
              <Library className="mr-1.5 h-3.5 w-3.5" /> Add from BOQ
            </Button>
            <Button variant="outline" size="sm" className="h-9 px-2 text-xs max-sm:flex-1 sm:h-7" onClick={addFreeRow}>
              <PackagePlus className="mr-1.5 h-3.5 w-3.5" /> Add non-BOQ item
            </Button>
          </>
        }
      >
        <PmDataList
          dense
          rows={rows.map((row) => ({ ...row, id: row.rowId }))}
          columns={columns}
          className="sm:rounded-none sm:border-0 sm:shadow-none"
          foot={
            <PmTableFoot
              left={
                <>
                  Total qty{" "}
                  <b className="font-semibold tabular-nums text-foreground">{formatQuantity(totals.qty)}</b>
                </>
              }
              right={
                <>
                  Total amount{" "}
                  <b className="font-semibold tabular-nums text-foreground">{formatCurrency(totals.amount)}</b>
                </>
              }
            />
          }
        />
      </TableCard>
      </PmContent>

      <BoqMultiSelectDialog
        isOpen={isMultiSelectOpen}
        onOpenChange={setIsMultiSelectOpen}
        boqItems={boqItems}
        onConfirm={handleMultiBoqSelect}
        alreadyAddedItems={rows.filter((row) => row.boqItemId).map((row) => ({ id: row.boqItemId }))}
      />
    </PmShell>
  );
}
