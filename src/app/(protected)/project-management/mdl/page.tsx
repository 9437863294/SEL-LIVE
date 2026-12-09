"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpDown,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Download,
  FileBarChart2,
  FileStack,
  GanttChart,
  Layers,
  ListPlus,
  ListTodo,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  ShieldAlert,
  ShoppingCart,
  Table2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { db } from "@/lib/firebase";
import { personOptionLabel } from "@/lib/people-directory";
import { storage } from "@/lib/firebase-storage";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CheckedState } from "@radix-ui/react-checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  MDL_COLLECTION,
  MDL_OVERALL_STATUSES,
  MDL_PERMISSION_RESOURCE,
  MDL_REVISION_ROUNDS,
  MDL_REVISION_STATUSES,
  canEditMdlSubDrawing,
  computeMdlCycleAgeDays,
  computeMdlDrawingStage,
  countVisibleRevisions,
  earliestSubmissionDate,
  emptyRevisions,
  emptySubDrawing,
  formatMdlDate,
  getLatestRevision,
  getLatestRevisionAcrossItem,
  getMdlRollup,
  getMdlSubDrawings,
  groupMdlRowsByPo,
  isMdlApproved,
  isMdlOverdue,
  isMdlPendingTask,
  isRevisionRejected,
  mdlOutlineNo,
  summariseMdlRows,
  type MdlDrawing,
  type MdlOverallStatus,
  type MdlRevision,
  type MdlRollup,
  type MdlRevisionRound,
  type MdlRevisionStatus,
  type MdlRow,
  type MdlSubDrawing,
} from "@/lib/mdl";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import MdlWorkplanCalendar from "@/components/project-management/mdl-calendar";
import MdlReports from "@/components/project-management/mdl-reports";
import MdlGanttChart from "@/components/project-management/mdl-gantt";
import MdlPendingTasks from "@/components/project-management/mdl-pending-tasks";
import SidebarTabsList from "@/components/project-management/sidebar-tabs-list";
import { PM_DIALOG, PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import {
  JMC_MAIN_CLASS,
} from "@/components/jmc/jmc-page-shell";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-card";
import { FilterBar } from "@/components/shared/filter-bar";
import { StatusBadge } from "@/components/shared/status-badge";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { Badge } from "@/components/ui/badge";
import { CourtBadge, CourtChips } from "@/components/master-drawing-list/mdl-ui";
import { courtCounts, inCourt, isCourtFilter, matchesSearch, type CourtFilter } from "@/lib/master-drawing-list/register";
import { localToday, pmMdlFileName, pmRegisterSheet, toDrawingItems } from "@/lib/mdl-drawing-items";
import { exportWorkbook } from "@/lib/report-excel";

type ProjectMapping = {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
};

type BoqItem = {
  id: string;
  "BOQ SL No"?: string | number;
  "ERP SL NO"?: string | number;
  Description?: string;
  "Scope 1"?: string;
  MDL?: string;
  [key: string]: unknown;
};

type EditForm = {
  // Used only when the dialog is editing a sub-drawing, ignored for the parent item's own record.
  title: string;
  assignedToId: string;
  // Whether the client's rejection needs a fresh drawing from the vendor rather than a
  // resubmission of the copy we already hold.
  recollectFromVendor: boolean;
  recollectReason: string;
  docNo: string;
  drawingNo: string;
  plannedStartDate: string;
  plannedEndDate: string;
  revisions: MdlRevision[];
  approveDate: string;
  status: MdlOverallStatus;
  remark: string;
};

const emptyForm = (): EditForm => ({
  title: "",
  assignedToId: "",
  recollectFromVendor: false,
  recollectReason: "",
  docNo: "",
  drawingNo: "",
  plannedStartDate: "",
  plannedEndDate: "",
  revisions: emptyRevisions(),
  approveDate: "",
  status: "Pending",
  remark: "",
});

// The dialog edits either a BOQ item's own drawing (sub === null) or one of its sub-drawings.
// A brand-new sub-drawing is carried here too, with an id minted up front so its uploads can
// be filed under it before it has ever been saved. `isNew` keeps the add form down to just
// naming the drawing — the vendor collection, client submission and verdict all come later.
type EditTarget = { item: BoqItem; sub: MdlSubDrawing | null; isNew: boolean };

// A specific sub-drawing on a specific item, for the delete confirmation.
type SubDrawingRef = { item: BoqItem; sub: MdlSubDrawing };

// MdlRow with this page's own concrete BOQ item shape, so grouping and the shared table renderer
// keep access to fields like "BOQ SL No" that MdlBoqItem only exposes as unknown.
type MdlItemRow = { item: BoqItem; drawing?: MdlDrawing };

// Purchase orders placed against a BOQ item, flattened. The views group by individual PO, but a
// plain "is this item under any live PO?" lookup is still what decides a drawing's stage.
type PoPlacement = { poNumbers: string[]; vendorNames: string[]; latestPoDate: string };

// Sentinel for "nobody assigned" — Radix Select cannot hold an empty string value.
const UNASSIGNED = "none";

// The register as a phone renders it: a card per BOQ item, its sub-drawings as cards nested inside.
type RegisterCardRow = MdlItemRow & {
  id: string;
  outline: number[];
  rollup: MdlRollup;
  subDrawings: MdlSubDrawing[];
};
type RegisterSubCardRow = { id: string; item: BoqItem; sub: MdlSubDrawing; outline: number[] };

// Lighter nested cards, so a sub-drawing reads as part of its item's card rather than a second one.
const NESTED_CARD_CLASS = "border-border bg-muted/30 p-2.5 shadow-none";

/** Enter/Space on a `role="button"` strip — but not when the key was meant for a link inside it. */
const onStripKey = (event: KeyboardEvent, action: () => void) => {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
};

// The views, in the Master Drawing List's order and tones: Reports first — the page opens on the
// register's figures, as the module does — then the worklists and the two plan views.
type MdlView = "reports" | "pending" | "register" | "calendar" | "gantt";
const DEFAULT_VIEW: MdlView = "reports";
const VIEWS: Record<MdlView, { label: string; icon: LucideIcon; color: string; bg: string }> = {
  reports: { label: "Reports", icon: FileBarChart2, color: "text-blue-600", bg: "bg-blue-100" },
  pending: { label: "Pending Tasks", icon: ListTodo, color: "text-rose-600", bg: "bg-rose-100" },
  register: { label: "Register", icon: Table2, color: "text-sky-600", bg: "bg-sky-100" },
  calendar: { label: "Workplan Calendar", icon: CalendarDays, color: "text-violet-600", bg: "bg-violet-100" },
  gantt: { label: "Gantt Chart", icon: GanttChart, color: "text-orange-600", bg: "bg-orange-100" },
};
const isMdlView = (value: string | null | undefined): value is MdlView => Boolean(value && Object.prototype.hasOwnProperty.call(VIEWS, value));

// Sentinel for "no filter" in the register's selects — Radix Select cannot hold an empty string.
const ALL = "all";

export default function MdlPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const canView = can("View", MDL_PERMISSION_RESOURCE);
  const canEdit = can("Edit", MDL_PERMISSION_RESOURCE);

  const assignableUsers = useMemo(
    () => users.filter((candidate) => candidate.status === "Active").sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );

  // The active view is kept in the URL (`?view=`) so refreshing, sharing a link, or navigating
  // back doesn't silently reset you to Reports.
  const viewParam = searchParams?.get("view");
  const activeTab: MdlView = isMdlView(viewParam) ? viewParam : DEFAULT_VIEW;
  const setActiveTab = (value: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (value === DEFAULT_VIEW) params.delete("view");
    else params.set("view", value);
    router.replace(`/project-management/mdl?${params.toString()}`);
  };

  // The register's filters, as on the Master Drawing List's register. They only narrow what is shown.
  const [registerCourt, setRegisterCourt] = useState<CourtFilter | null>(null);
  const [registerSearch, setRegisterSearch] = useState("");
  const [registerScope, setRegisterScope] = useState<string>(ALL);
  const [registerStatus, setRegisterStatus] = useState<string>(ALL);

  const [mapping, setMapping] = useState<ProjectMapping | null>(null);
  const [allBoqItems, setAllBoqItems] = useState<BoqItem[]>([]);
  const [drawings, setDrawings] = useState<Record<string, MdlDrawing>>({});
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [form, setForm] = useState<EditForm>(emptyForm());
  const [pendingFiles, setPendingFiles] = useState<Partial<Record<MdlRevisionRound, File>>>({});
  const [visibleRounds, setVisibleRounds] = useState(1);
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  // Purchase-order / scope groups start closed, so the register opens as a list of orders rather
  // than every drawing on the project at once. Keyed `po:{id}` / `scope:{name}` so the two
  // namespaces cannot collide.
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [subToDelete, setSubToDelete] = useState<SubDrawingRef | null>(null);
  const [isDeletingSub, setIsDeletingSub] = useState(false);
  const [itemToRemove, setItemToRemove] = useState<BoqItem | null>(null);
  const [isRemovingItem, setIsRemovingItem] = useState(false);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [selectedToAdd, setSelectedToAdd] = useState<Set<string>>(new Set());
  const [isAddingToMdl, setIsAddingToMdl] = useState(false);
  const [addFilters, setAddFilters] = useState<{ "Scope 1": string; "Scope 2": string; "Category 1": string }>({
    "Scope 1": "all",
    "Scope 2": "all",
    "Category 1": "all",
  });
  const [addSortKey, setAddSortKey] = useState<"boqSlNo" | "erpSlNo" | "description" | null>(null);
  const [addSortDirection, setAddSortDirection] = useState<"asc" | "desc">("asc");

  const loadData = useCallback(async () => {
    if (!mappingId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const mappingSnapshot = await getDoc(doc(db, "projectManagementProjects", mappingId));
      if (!mappingSnapshot.exists()) throw new Error("Project mapping not found");
      const mappingData = { id: mappingSnapshot.id, ...mappingSnapshot.data() } as ProjectMapping;
      if (!mappingData.globalProjectId) throw new Error("Global project is not mapped");

      const [boqSnapshot, drawingSnapshot, poSnapshot] = await Promise.all([
        getDocs(collection(db, "projects", mappingData.globalProjectId, "boqItems")),
        getDocs(collection(db, "projects", mappingData.globalProjectId, MDL_COLLECTION)),
        getDocs(collection(db, "projects", mappingData.globalProjectId, PO_COLLECTION)),
      ]);

      setMapping(mappingData);
      setAllBoqItems(boqSnapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as BoqItem));
      setDrawings(
        Object.fromEntries(drawingSnapshot.docs.map((d) => [d.id, { id: d.id, ...d.data() } as MdlDrawing])),
      );
      setPurchaseOrders(poSnapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as PurchaseOrder));
    } catch (error) {
      console.error("Failed to load MDL drawings:", error);
      toast({
        title: "Unable to load MDL register",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, [mappingId, toast]);

  useEffect(() => {
    if (isAuthLoading) return;
    if (!canView) {
      setIsLoading(false);
      return;
    }
    void loadData();
  }, [canView, isAuthLoading, loadData]);

  const sortByBoqSlNo = (a: BoqItem, b: BoqItem) =>
    String(a["BOQ SL No"] ?? "").localeCompare(String(b["BOQ SL No"] ?? ""), undefined, { numeric: true });

  const boqItems = useMemo(
    () => allBoqItems.filter((item) => String(item.MDL ?? "").trim().toLowerCase() === "yes").sort(sortByBoqSlNo),
    [allBoqItems],
  );

  const availableBoqItems = useMemo(
    () => allBoqItems.filter((item) => String(item.MDL ?? "").trim().toLowerCase() !== "yes").sort(sortByBoqSlNo),
    [allBoqItems],
  );

  const addFilterOptions = useMemo(() => {
    let base = [...availableBoqItems];
    const scope1Options = [...new Set(base.map((i) => String(i["Scope 1"] ?? "")).filter(Boolean))];
    if (addFilters["Scope 1"] !== "all") base = base.filter((i) => String(i["Scope 1"] ?? "") === addFilters["Scope 1"]);
    const scope2Options = [...new Set(base.map((i) => String(i["Scope 2"] ?? "")).filter(Boolean))];
    if (addFilters["Scope 2"] !== "all") base = base.filter((i) => String(i["Scope 2"] ?? "") === addFilters["Scope 2"]);
    const category1Options = [...new Set(base.map((i) => String(i["Category 1"] ?? "")).filter(Boolean))];
    return { "Scope 1": scope1Options, "Scope 2": scope2Options, "Category 1": category1Options };
  }, [availableBoqItems, addFilters]);

  const handleAddFilterChange = (key: keyof typeof addFilters, value: string) => {
    setAddFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === "Scope 1") {
        next["Scope 2"] = "all";
        next["Category 1"] = "all";
      }
      if (key === "Scope 2") next["Category 1"] = "all";
      return next;
    });
    setSelectedToAdd(new Set());
  };

  const filteredAvailableBoqItems = useMemo(() => {
    const query = addSearch.trim().toLowerCase();
    let items = availableBoqItems.filter((item) => {
      const scope1Match = addFilters["Scope 1"] === "all" || String(item["Scope 1"] ?? "") === addFilters["Scope 1"];
      const scope2Match = addFilters["Scope 2"] === "all" || String(item["Scope 2"] ?? "") === addFilters["Scope 2"];
      const category1Match = addFilters["Category 1"] === "all" || String(item["Category 1"] ?? "") === addFilters["Category 1"];
      if (!(scope1Match && scope2Match && category1Match)) return false;
      if (!query) return true;
      return [item["BOQ SL No"], item["ERP SL NO"], item.Description, item["Scope 1"]].some((value) =>
        String(value ?? "").toLowerCase().includes(query),
      );
    });

    if (addSortKey) {
      const dir = addSortDirection === "asc" ? 1 : -1;
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
      const valueFor = (item: BoqItem) => {
        if (addSortKey === "boqSlNo") return item["BOQ SL No"];
        if (addSortKey === "erpSlNo") return item["ERP SL NO"];
        return item.Description;
      };
      items = [...items].sort((a, b) => collator.compare(String(valueFor(a) ?? ""), String(valueFor(b) ?? "")) * dir);
    }

    return items;
  }, [availableBoqItems, addSearch, addFilters, addSortKey, addSortDirection]);

  const addAllVisibleSelected = filteredAvailableBoqItems.length > 0 && filteredAvailableBoqItems.every((item) => selectedToAdd.has(item.id));
  const addNoneVisibleSelected = filteredAvailableBoqItems.every((item) => !selectedToAdd.has(item.id));
  const addSelectAllState: CheckedState = addAllVisibleSelected ? true : addNoneVisibleSelected ? false : "indeterminate";

  const handleSelectAllToAdd = (checked: CheckedState) => {
    setSelectedToAdd((current) => {
      const next = new Set(current);
      if (checked) filteredAvailableBoqItems.forEach((item) => next.add(item.id));
      else filteredAvailableBoqItems.forEach((item) => next.delete(item.id));
      return next;
    });
  };

  const toggleAddSort = (key: "erpSlNo" | "boqSlNo" | "description") => {
    if (addSortKey === key) {
      setAddSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setAddSortKey(key);
      setAddSortDirection("asc");
    }
  };

  const mdlRows = useMemo<MdlItemRow[]>(
    () => boqItems.map((item) => ({ item, drawing: drawings[item.id] })),
    [boqItems, drawings],
  );

  // The same rows read as the Master Drawing List's drawing items, for its figures and its ball in
  // court. Read-only: every action below still works on the BOQ item and its drawing record.
  const today = localToday();
  const drawingItems = useMemo(() => toDrawingItems(mdlRows, mappingId), [mdlRows, mappingId]);
  const drawingItemById = useMemo(() => new Map(drawingItems.map((entry) => [entry.id, entry])), [drawingItems]);

  const registerScopes = useMemo(() => [...new Set(drawingItems.map((entry) => entry.scope))], [drawingItems]);
  const registerFiltering = Boolean(registerCourt || registerSearch.trim() || registerScope !== ALL || registerStatus !== ALL);
  const registerRows = useMemo(() => {
    if (!registerFiltering) return mdlRows;
    return mdlRows.filter((row) => {
      const entry = drawingItemById.get(row.item.id);
      if (!entry) return false;
      if (registerScope !== ALL && entry.scope !== registerScope) return false;
      if (registerStatus !== ALL && getMdlRollup(row.drawing).status !== registerStatus) return false;
      if (registerCourt && !inCourt(entry, registerCourt, today)) return false;
      return matchesSearch(entry, registerSearch);
    });
  }, [registerFiltering, mdlRows, drawingItemById, registerScope, registerStatus, registerCourt, registerSearch, today]);
  const clearRegisterFilters = () => {
    setRegisterCourt(null);
    setRegisterSearch("");
    setRegisterScope(ALL);
    setRegisterStatus(ALL);
  };

  // Purchase order → BOQ item → sub-drawing. Items not on any live PO fall back to the Scope 1
  // grouping the register has always used, so nothing marked MDL = Yes disappears from view.
  const { groups: poGroups, ungrouped: unorderedRows } = useMemo(
    () => groupMdlRowsByPo(registerRows, purchaseOrders),
    [registerRows, purchaseOrders],
  );

  const scopeGroups = useMemo(() => {
    const map = new Map<string, MdlRow[]>();
    for (const row of unorderedRows) {
      const scope = String(row.item["Scope 1"] ?? "").trim() || "Ungrouped";
      map.set(scope, [...(map.get(scope) ?? []), row]);
    }
    return Array.from(map.entries());
  }, [unorderedRows]);

  // Every collapsible group key, so Expand all can open them in one state write and the buttons
  // know when they are already at their limit.
  const allGroupKeys = useMemo(
    () => [
      ...poGroups.map((group) => `po:${group.po.poId}`),
      ...scopeGroups.map(([scope]) => `scope:${scope}`),
    ],
    [poGroups, scopeGroups],
  );

  // Which BOQ items have an active (non-cancelled) purchase order placed against them —
  // that's the trigger for a drawing becoming a "pending task".
  const poInfoByBoqItemId = useMemo(() => {
    const map = new Map<string, PoPlacement>();
    for (const po of purchaseOrders) {
      if (po.status === "Cancelled") continue;
      for (const item of po.items ?? []) {
        if (!item.boqItemId) continue;
        const entry = map.get(item.boqItemId) ?? { poNumbers: [], vendorNames: [], latestPoDate: "" };
        if (!entry.poNumbers.includes(po.poNumber)) entry.poNumbers.push(po.poNumber);
        if (po.vendorName && !entry.vendorNames.includes(po.vendorName)) entry.vendorNames.push(po.vendorName);
        if (po.poDate > entry.latestPoDate) entry.latestPoDate = po.poDate;
        map.set(item.boqItemId, entry);
      }
    }
    return map;
  }, [purchaseOrders]);

  // Shares isMdlPendingTask with the Pending Tasks tab, so the badge always matches the list.
  const pendingTaskCount = useMemo(
    () => mdlRows.filter((row) => isMdlPendingTask(row.drawing, poInfoByBoqItemId.has(row.item.id))).length,
    [mdlRows, poInfoByBoqItemId],
  );
  const poItemIds = useMemo(() => new Set(poInfoByBoqItemId.keys()), [poInfoByBoqItemId]);

  /** A group strip is open when it was opened, or while a filter is on — as the module's register does. */
  const isGroupOpen = (key: string) => registerFiltering || expandedGroups.has(key);

  /** The register as on screen (filters applied), one row per BOQ item and sub-drawing. */
  const exportRegister = async () => {
    if (!mapping) return;
    try {
      const entries = registerRows.flatMap((row) => {
        const entry = drawingItemById.get(row.item.id);
        return entry ? [{ row, item: entry, poNumbers: poInfoByBoqItemId.get(row.item.id)?.poNumbers ?? [] }] : [];
      });
      await exportWorkbook(pmMdlFileName(mapping.projectName, today), [pmRegisterSheet(entries, mapping.projectName, today)]);
    } catch (error) {
      toast({ variant: "destructive", title: "Export failed", description: error instanceof Error ? error.message : "The workbook could not be built." });
    }
  };

  const toggleExpanded = (itemId: string) => {
    setExpandedItems((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const toggleGroup = (key: string) => {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Opens the shared drawing dialog on either a BOQ item's own record (sub === null) or one of
  // its sub-drawings, seeding the form from whichever of the two is being edited.
  const openDrawingDialog = (item: BoqItem, sub: MdlSubDrawing | null, isNew = false) => {
    const source = sub ?? drawings[item.id];
    const revisions =
      source?.revisions?.length === MDL_REVISION_ROUNDS.length ? source.revisions : emptyRevisions();
    setForm(
      source
        ? {
            title: sub?.title ?? "",
            assignedToId: sub?.assignedToId ?? "",
            recollectFromVendor: Boolean(sub?.recollectionRequested),
            recollectReason: sub?.recollectionRequested?.reason ?? "",
            docNo: source.docNo ?? "",
            drawingNo: source.drawingNo ?? "",
            plannedStartDate: source.plannedStartDate ?? "",
            plannedEndDate: source.plannedEndDate ?? "",
            revisions,
            approveDate: source.approveDate ?? "",
            status: source.status ?? "Pending",
            remark: source.remark ?? "",
          }
        : emptyForm(),
    );
    setVisibleRounds(countVisibleRevisions(revisions));
    setPendingFiles({});
    setEditTarget({ item, sub, isNew });
  };

  // Only active users can be picked, but a sub-drawing assigned before someone was deactivated
  // keeps them in the list — dropping them would silently unassign the drawing the next time
  // anyone saved an unrelated field on it.
  const assigneeOptions = useMemo(() => {
    const options = assignableUsers.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      // Carried so the dropdown can say "Ramesh Kumar — Site Engineer"; the inactive placeholder
      // pushed on below has no HR record to read and keeps showing just the name.
      designation: candidate.designation ?? null,
      role: candidate.role,
      email: candidate.email,
    }));
    const assigned = editTarget?.sub;
    if (assigned?.assignedToId && !options.some((option) => option.id === assigned.assignedToId)) {
      options.unshift({
        id: assigned.assignedToId,
        name: `${assigned.assignedToName || "Unknown user"} (inactive)`,
        // No HR record to read for somebody who has left, so the option stays a bare name.
        designation: null,
        role: "",
        email: "",
      });
    }
    return options;
  }, [assignableUsers, editTarget]);

  const openNewSubDrawing = (item: BoqItem) => {
    setExpandedItems((current) => new Set(current).add(item.id));
    openDrawingDialog(item, emptySubDrawing(crypto.randomUUID()), true);
  };

  /**
   * Whether this person may save the drawing (or sub-drawing) the dialog would open on — the same
   * rule as the register’s edit buttons: MDL Edit, or being the sub-drawing’s assignee.
   */
  const mayEditDrawing = (sub: MdlSubDrawing | null, isNew = false) =>
    sub && !isNew ? canEditMdlSubDrawing(sub, user?.id, canEdit) : canEdit;

  // The Reports, Pending, Calendar and Gantt tabs open the editor from a row click. They used to
  // open it for anybody with View, and the dialog saved without checking Edit.
  const refuseViewOnly = () =>
    toast({ title: "View only", description: "You may view the drawing list but not edit it." });

  const handleSelectMdlItem = (boqItemId: string, subDrawingId?: string) => {
    const item = allBoqItems.find((candidate) => candidate.id === boqItemId);
    if (!item) return;
    if (!subDrawingId) {
      if (!mayEditDrawing(null)) return refuseViewOnly();
      openDrawingDialog(item, null);
      return;
    }
    const sub = getMdlSubDrawings(drawings[boqItemId]).find((candidate) => candidate.id === subDrawingId);
    if (!sub) return;
    if (!mayEditDrawing(sub)) return refuseViewOnly();
    openDrawingDialog(item, sub);
  };

  const toggleSelectedToAdd = (itemId: string, checked: boolean) => {
    setSelectedToAdd((current) => {
      const next = new Set(current);
      if (checked) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  };

  const handleMarkSelectedAsMdl = async () => {
    if (!mapping || !selectedToAdd.size) return;
    setIsAddingToMdl(true);
    try {
      await Promise.all(
        Array.from(selectedToAdd).map((itemId) =>
          updateDoc(doc(db, "projects", mapping.globalProjectId, "boqItems", itemId), { MDL: "Yes" }),
        ),
      );
      toast({ title: `Marked ${selectedToAdd.size} item${selectedToAdd.size === 1 ? "" : "s"} as MDL required` });
      setSelectedToAdd(new Set());
      setAddSearch("");
      setIsAddDialogOpen(false);
      await loadData();
    } catch (error) {
      console.error("Failed to mark BOQ items for MDL:", error);
      toast({ title: "Unable to update items", variant: "destructive" });
    } finally {
      setIsAddingToMdl(false);
    }
  };

  const updateRevision = (round: MdlRevisionRound, changes: Partial<MdlRevision>) => {
    setForm((current) => ({
      ...current,
      revisions: current.revisions.map((rev) => (rev.round === round ? { ...rev, ...changes } : rev)),
    }));
  };

  const handleSave = async () => {
    if (!mapping || !user || !editTarget) return;
    const { item: editingBoqItem, sub: editingSub } = editTarget;
    if (!mayEditDrawing(editingSub, editTarget.isNew)) return refuseViewOnly();

    if (editingSub && !form.title.trim()) {
      toast({
        title: "Name the sub-drawing",
        description: "Give it a title such as “GA Drawing” or “Foundation Drawing” before saving.",
        variant: "destructive",
      });
      return;
    }

    // Sub-drawings are planned as a checklist first: a name is enough to create one, and the
    // dates, the vendor's drawing and the client submission all follow later. Only the item's
    // own record still insists on a planned window up front.
    if (!editingSub && (!form.plannedStartDate || !form.plannedEndDate)) {
      toast({
        title: "Planned dates are required",
        description: "Set both the planned start and end date before saving.",
        variant: "destructive",
      });
      return;
    }
    if (form.plannedStartDate && form.plannedEndDate && form.plannedEndDate < form.plannedStartDate) {
      toast({
        title: "Check the planned dates",
        description: "Planned end date cannot be before the planned start date.",
        variant: "destructive",
      });
      return;
    }

    const missingUpload = form.revisions
      .slice(0, visibleRounds)
      .find((rev) => (rev.submissionDate || rev.status) && !rev.fileUrl && !pendingFiles[rev.round]);
    if (missingUpload) {
      toast({
        title: `Upload the drawing for ${missingUpload.round}`,
        description: "Every submission requires the drawing file to be attached.",
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);
    try {
      const parentRef = doc(db, "projects", mapping.globalProjectId, MDL_COLLECTION, editingBoqItem.id);
      const existingParent = drawings[editingBoqItem.id];
      const existingSubs = getMdlSubDrawings(existingParent);
      // Sub-drawing uploads are filed under their own id so two sub-drawings on the same item
      // can each hold an R0 without colliding.
      const uploadPrefix = `project-management/mdl/${mapping.globalProjectId}/${editingBoqItem.id}${editingSub ? `/${editingSub.id}` : ""}`;

      const revisions = await Promise.all(
        form.revisions.map(async (rev) => {
          const file = pendingFiles[rev.round];
          if (!file) return rev;
          const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
          const path = `${uploadPrefix}/${rev.round}-${Date.now()}-${safeName}`;
          const target = storageRef(storage, path);
          await uploadBytes(target, file);
          const fileUrl = await getDownloadURL(target);
          return { ...rev, fileUrl, fileName: file.name, filePath: path };
        }),
      );

      if (editingSub) {
        const previous = existingSubs.find((candidate) => candidate.id === editingSub.id);
        // Same never-reset rule as the parent record — see computeMdlCycleAgeDays in mdl.ts.
        const firstSubmittedOn = previous?.firstSubmittedOn ?? earliestSubmissionDate(revisions);
        // Resolved from the full directory, not just the active users, and falling back to the
        // stored name so a deactivated assignee is preserved rather than blanked.
        const assignee = form.assignedToId
          ? {
              assignedToId: form.assignedToId,
              assignedToName:
                users.find((candidate) => candidate.id === form.assignedToId)?.name ?? previous?.assignedToName ?? "",
            }
          : null;
        // Sentinel timestamps are illegal inside array elements, so these are plain ISO strings.
        const nowIso = new Date().toISOString();

        // Approving the drawing settles the vendor's obligation for good, so it always clears any
        // outstanding request for a replacement — an approved drawing must never reappear in the
        // Drawing page's collection queue.
        const wantsRecollection = form.recollectFromVendor && !isMdlApproved(form.status);
        const recollectionRequested = wantsRecollection
          ? {
              // Preserved across edits so the age of the request doesn't reset every save.
              requestedOn: previous?.recollectionRequested?.requestedOn ?? nowIso.slice(0, 10),
              ...(form.recollectReason.trim() ? { reason: form.recollectReason.trim() } : {}),
              ...(getLatestRevision(revisions)?.round ? { afterRound: getLatestRevision(revisions)!.round } : {}),
              requestedBy: previous?.recollectionRequested?.requestedBy ?? user.id,
              requestedByName: previous?.recollectionRequested?.requestedByName ?? user.name ?? "",
            }
          : null;
        const nextSub: MdlSubDrawing = {
          id: editingSub.id,
          title: form.title.trim(),
          docNo: form.docNo.trim(),
          drawingNo: form.drawingNo.trim(),
          plannedStartDate: form.plannedStartDate,
          plannedEndDate: form.plannedEndDate,
          revisions,
          approveDate: form.approveDate,
          status: form.status,
          remark: form.remark.trim(),
          ...(firstSubmittedOn ? { firstSubmittedOn } : {}),
          ...(assignee ?? {}),
          // Carried through explicitly: this rebuilds the sub-drawing from scratch, so anything
          // the Drawing page owns has to be copied over or saving here would wipe it.
          ...(previous?.collection ? { collection: previous.collection } : {}),
          ...(previous?.previousCollections?.length ? { previousCollections: previous.previousCollections } : {}),
          ...(recollectionRequested ? { recollectionRequested } : {}),
          createdAt: previous?.createdAt ?? nowIso,
          createdBy: previous?.createdBy ?? user.id,
          createdByName: previous?.createdByName ?? user.name ?? "",
          updatedAt: nowIso,
          updatedBy: user.id,
          updatedByName: user.name ?? "",
        };
        const nextSubs = previous
          ? existingSubs.map((candidate) => (candidate.id === nextSub.id ? nextSub : candidate))
          : [...existingSubs, nextSub];

        if (existingParent) {
          await updateDoc(parentRef, { subDrawings: nextSubs, updatedAt: serverTimestamp() });
        } else {
          // First sub-drawing on an item that has no record of its own yet — create the parent
          // as a container. Its dates and status stay empty and get rolled up from its children.
          await setDoc(parentRef, {
            boqItemId: editingBoqItem.id,
            boqSlNo: String(editingBoqItem["BOQ SL No"] ?? ""),
            docNo: "",
            drawingNo: "",
            plannedStartDate: "",
            plannedEndDate: "",
            revisions: emptyRevisions(),
            approveDate: "",
            status: "Pending" satisfies MdlOverallStatus,
            remark: "",
            subDrawings: nextSubs,
            createdAt: serverTimestamp(),
            createdBy: user.id,
            createdByName: user.name ?? "",
            updatedAt: serverTimestamp(),
          });
        }
        toast({ title: previous ? "Sub-drawing updated" : "Sub-drawing added" });
      } else {
        // Set once, from the earliest submission across all revisions, and never moved afterward —
        // see computeMdlCycleAgeDays in mdl.ts for why this must never reset on a later revision.
        const firstSubmittedOn = existingParent?.firstSubmittedOn ?? earliestSubmissionDate(revisions);

        await setDoc(parentRef, {
          boqItemId: editingBoqItem.id,
          boqSlNo: String(editingBoqItem["BOQ SL No"] ?? ""),
          docNo: form.docNo.trim(),
          drawingNo: form.drawingNo.trim(),
          plannedStartDate: form.plannedStartDate,
          plannedEndDate: form.plannedEndDate,
          revisions,
          approveDate: form.approveDate,
          status: form.status,
          remark: form.remark.trim(),
          // This is a full overwrite, so the item's sub-drawings have to be carried through
          // explicitly or saving the parent would silently delete every one of them.
          subDrawings: existingSubs,
          ...(firstSubmittedOn ? { firstSubmittedOn } : {}),
          createdAt: existingParent?.createdAt ?? serverTimestamp(),
          createdBy: existingParent?.createdBy ?? user.id,
          createdByName: existingParent?.createdByName ?? user.name ?? "",
          updatedAt: serverTimestamp(),
        });
        toast({ title: "Drawing record saved" });
      }

      setEditTarget(null);
      setPendingFiles({});
      await loadData();
    } catch (error) {
      console.error("Failed to save MDL drawing record:", error);
      toast({ title: "Unable to save drawing record", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSubDrawing = async () => {
    if (!mapping || !subToDelete?.sub) return;
    const { item, sub } = subToDelete;
    setIsDeletingSub(true);
    try {
      const remaining = getMdlSubDrawings(drawings[item.id]).filter((candidate) => candidate.id !== sub.id);
      await updateDoc(doc(db, "projects", mapping.globalProjectId, MDL_COLLECTION, item.id), {
        subDrawings: remaining,
        updatedAt: serverTimestamp(),
      });
      toast({ title: "Sub-drawing removed" });
      setSubToDelete(null);
      await loadData();
    } catch (error) {
      console.error("Failed to delete MDL sub-drawing:", error);
      toast({ title: "Unable to remove sub-drawing", variant: "destructive" });
    } finally {
      setIsDeletingSub(false);
    }
  };

  // The reverse of "Add BOQ Item": clears the MDL flag so the item leaves this register and
  // becomes available to add again. The mdlDrawings record is deliberately left in place — every
  // downstream consumer (Manufacturing Clearance, supply gates, BOQ traceability) checks the
  // MDL flag before it looks at the drawing, so a lingering record changes nothing, and keeping
  // it means re-adding an item restores its drawings instead of losing the history.
  const handleRemoveFromRegister = async () => {
    if (!mapping || !itemToRemove) return;
    setIsRemovingItem(true);
    try {
      await updateDoc(doc(db, "projects", mapping.globalProjectId, "boqItems", itemToRemove.id), { MDL: "No" });
      toast({ title: "Item removed from the MDL register" });
      setItemToRemove(null);
      await loadData();
    } catch (error) {
      console.error("Failed to remove BOQ item from MDL:", error);
      toast({ title: "Unable to remove item", variant: "destructive" });
    } finally {
      setIsRemovingItem(false);
    }
  };

  // The register is one table, not one per group: a purchase order is a single collapsible row,
  // so twenty POs read as twenty lines rather than twenty stacked tables, and the item columns
  // stay aligned across every group.
  // Every cell holds one line. What used to sit stacked under the description — the drawing
  // roll-up bar, and a sub-drawing's assignee and vendor link — now has its own column, so a row
  // is one line tall and the eye can scan down a column instead of re-reading a block per row.
  const REGISTER_COLUMN_COUNT = 17;

  /**
   * Who has to act next: on a sub-drawing (`subIndex`), or on an item's own drawing when it has no
   * sub-drawings — an item with them has no single court, as it has no single stage.
   */
  const registerCourtCell = (itemId: string, subIndex?: number) => {
    const entry = drawingItemById.get(itemId);
    const record = subIndex === undefined ? (entry && !entry.subDrawings.length ? entry : undefined) : entry?.subDrawings[subIndex];
    return record ? <CourtBadge record={record} today={today} /> : <span className="text-muted-foreground">—</span>;
  };

  const registerHead = (
    <TableHeader>
      <TableRow>
        <TableHead className="w-16">SL NO</TableHead>
        <TableHead>BOQ SL No</TableHead>
        <TableHead className="min-w-[200px]">Item Description</TableHead>
        <TableHead>Drawings</TableHead>
        <TableHead>Stage</TableHead>
        {/* Who has to act next, and for how long — the Master Drawing List's column, beside PM's
            stage, which also covers the vendor's side of the chain. */}
        <TableHead>Ball in Court</TableHead>
        <TableHead>Assigned To</TableHead>
        <TableHead>Doc No.</TableHead>
        <TableHead>Drawing No.</TableHead>
        <TableHead>Planned Start</TableHead>
        <TableHead>Planned End</TableHead>
        {/* Was "Current Stage", which collided with the new drawing-stage column. It has always
            shown the revision round and its status, so it is named for that. */}
        <TableHead>Revision</TableHead>
        <TableHead>Cycle Age</TableHead>
        <TableHead>Approve Date</TableHead>
        <TableHead>Status</TableHead>
        <TableHead>Remark</TableHead>
        <TableHead className="w-24" />
      </TableRow>
    </TableHeader>
  );

  // Shared by the purchase-order groups and the Scope 1 groups beneath them: the rows are
  // identical, only the outline numbering differs. `prefix` carries the enclosing group’s index
  // so a PO’s items read 1.1, 1.2 and their sub-drawings 1.1.1, 1.1.2.
  const itemRows = (rows: MdlItemRow[], prefix: number[]) =>
    rows.map(({ item, drawing }, index) => {
      // Everything on the parent row reads from the roll-up, so an item with
      // sub-drawings summarises them instead of showing an empty container.
      const rollup = getMdlRollup(drawing);
      const latest = getLatestRevisionAcrossItem(drawing);
      const overdue = rollup.overdue;
      const cycleAgeDays = computeMdlCycleAgeDays(rollup);
      const subDrawings = getMdlSubDrawings(drawing);
      const isExpanded = expandedItems.has(item.id);
      const approvedPct = rollup.subTotal
        ? Math.round((rollup.subApproved / rollup.subTotal) * 100)
        : 0;
      const collectedPct = rollup.subTotal
        ? Math.round((rollup.subCollected / rollup.subTotal) * 100)
        : 0;
      return [
        <TableRow
          key={item.id}
          className={cn(
            subDrawings.length && "cursor-pointer",
            subDrawings.length && isExpanded && "border-b-0 bg-muted/30",
          )}
          // Clicking anywhere on an item with sub-drawings opens its list; the
          // action buttons stop propagation so they still do their own thing.
          onClick={subDrawings.length ? () => toggleExpanded(item.id) : undefined}
        >
          <TableCell className="whitespace-nowrap font-medium">{mdlOutlineNo(...prefix, index)}.</TableCell>
          <TableCell className="whitespace-nowrap">{String(item["BOQ SL No"] ?? "—")}</TableCell>
          <TableCell className="max-w-[220px]">
            <div className="flex items-center gap-1">
              {subDrawings.length ? (
                <ChevronRight
                  aria-hidden
                  className={cn("h-4 w-4 shrink-0 transition-transform", isExpanded && "rotate-90")}
                />
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <span className="truncate" title={String(item.Description ?? "")}>
                {String(item.Description ?? "—")}
              </span>
            </div>
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {subDrawings.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <div
                  className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted"
                  role="img"
                  aria-label={`${rollup.subApproved} of ${rollup.subTotal} drawings approved, ${rollup.subCollected} collected`}
                >
                  {/* Collected sits behind approved, so the bar reads as
                      progress along the vendor → client chain. */}
                  <div className="relative h-full w-full">
                    <div className="absolute inset-y-0 left-0 bg-sky-300" style={{ width: `${collectedPct}%` }} />
                    <div className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${approvedPct}%` }} />
                  </div>
                </div>
                <span className="flex items-center gap-1 whitespace-nowrap text-[10px] font-medium text-muted-foreground">
                  <Layers className="h-2.5 w-2.5" />
                  {rollup.subApproved}/{rollup.subTotal}
                  {rollup.subCollected > rollup.subApproved && ` · ${rollup.subCollected}c`}
                </span>
              </div>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {/* An item with sub-drawings has no single stage of its own — each sub-drawing carries
                one, and they show on the expanded rows. */}
            {subDrawings.length === 0 && drawing ? (
              <StatusBadge
                status={computeMdlDrawingStage(drawing, poInfoByBoqItemId.has(item.id))}
                tone={pmStatusTone(computeMdlDrawingStage(drawing, poInfoByBoqItemId.has(item.id)))}
              />
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </TableCell>
          <TableCell className="whitespace-nowrap">{registerCourtCell(item.id)}</TableCell>
          {/* Assignment is a property of a sub-drawing, not of the BOQ item's own record, so this
              column is only ever filled on the expanded rows. */}
          <TableCell>—</TableCell>
          <TableCell className="whitespace-nowrap">{drawing?.docNo || "—"}</TableCell>
          <TableCell className="max-w-xs truncate" title={drawing?.drawingNo}>{drawing?.drawingNo || "—"}</TableCell>
          <TableCell className="whitespace-nowrap">{formatMdlDate(rollup.plannedStartDate)}</TableCell>
          <TableCell className="whitespace-nowrap">
            <span className={overdue ? "font-medium text-red-600" : ""}>
              {formatMdlDate(rollup.plannedEndDate)}
            </span>
            {overdue && (
              <StatusBadge
                status="Overdue"
                className="ml-1.5"
                title={
                  rollup.subTotal
                    ? "This item has a drawing past its planned end date — expand to see which"
                    : undefined
                }
              />
            )}
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {latest ? (
              <StatusBadge status={latest.status} tone={latest.status ? pmStatusTone(latest.status) : "neutral"}>
                {latest.round}{latest.status ? ` · ${latest.status}` : ""}
              </StatusBadge>
            ) : "—"}
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {cycleAgeDays != null ? (
              <span className={cycleAgeDays > 30 ? "font-medium text-amber-600" : ""}>
                {cycleAgeDays}d
              </span>
            ) : "—"}
          </TableCell>
          <TableCell className="whitespace-nowrap">{formatMdlDate(rollup.approveDate)}</TableCell>
          <TableCell className="whitespace-nowrap">
            <StatusBadge status={rollup.status} tone={pmStatusTone(rollup.status)} />
          </TableCell>
          <TableCell className="max-w-xs truncate" title={drawing?.remark}>{drawing?.remark || "—"}</TableCell>
          <TableCell onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center">
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openDrawingDialog(item, null)} disabled={!canEdit} aria-label={`Edit ${item.Description}`}>
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              {canEdit && (
                <>
                  <Button
                    variant="ghost"
                    size="icon" className="h-7 w-7"
                    onClick={() => openNewSubDrawing(item)}
                    aria-label={`Add a sub-drawing to ${item.Description}`}
                    title="Add sub-drawing"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon" className="h-7 w-7"
                    onClick={() => setItemToRemove(item)}
                    aria-label={`Remove ${item.Description} from the MDL register`}
                    title="Remove from MDL register"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                  </Button>
                </>
              )}
            </div>
          </TableCell>
        </TableRow>,
        ...(isExpanded
          ? subDrawings.map((sub, subIndex) => {
              const subLatest = getLatestRevision(sub.revisions ?? []);
              const subOverdue = isMdlOverdue(sub);
              const subCycleAgeDays = computeMdlCycleAgeDays(sub);
              const subStage = computeMdlDrawingStage(sub, poInfoByBoqItemId.has(item.id));
              // Being the assignee is itself the authority to edit this
              // drawing, whether or not the role carries Edit on the register.
              const canEditThisSub = canEditMdlSubDrawing(sub, user?.id, canEdit);
              return (
                <TableRow key={`${item.id}-${sub.id}`} className="border-b-0 last:border-b">
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {/* Indent lives on an inner span, so the cell keeps the table's own padding. */}
                    <span className="pl-3">{mdlOutlineNo(...prefix, index, subIndex)}.</span>
                  </TableCell>
                  <TableCell />
                  <TableCell className="max-w-[220px]">
                    <div className="flex items-center gap-1.5 border-l-2 border-muted pl-3">
                      {isMdlApproved(sub.status) && (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      )}
                      <span className="truncate text-sm" title={sub.title}>
                        {sub.title || "Untitled drawing"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>—</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusBadge status={subStage} tone={pmStatusTone(subStage)} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{registerCourtCell(item.id, subIndex)}</TableCell>
                  <TableCell className="max-w-[140px] whitespace-nowrap">
                    <span className="flex items-center gap-1 truncate text-xs">
                      <span className={cn("truncate", !sub.assignedToName && "text-muted-foreground")}>
                        {sub.assignedToName || "Unassigned"}
                      </span>
                      {sub.collection?.fileUrl && (
                        <a
                          href={sub.collection.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="shrink-0 text-primary underline underline-offset-2"
                          title="Open the drawing collected from the vendor"
                        >
                          · Vendor
                        </a>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{sub.docNo || "—"}</TableCell>
                  <TableCell className="max-w-xs truncate" title={sub.drawingNo}>{sub.drawingNo || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMdlDate(sub.plannedStartDate)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className={subOverdue ? "font-medium text-red-600" : ""}>
                      {formatMdlDate(sub.plannedEndDate)}
                    </span>
                    {subOverdue && <StatusBadge status="Overdue" className="ml-1.5" />}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {subLatest ? (
                      <StatusBadge status={subLatest.status} tone={subLatest.status ? pmStatusTone(subLatest.status) : "neutral"}>
                        {subLatest.round}{subLatest.status ? ` · ${subLatest.status}` : ""}
                      </StatusBadge>
                    ) : "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {subCycleAgeDays != null ? (
                      <span className={subCycleAgeDays > 30 ? "font-medium text-amber-600" : ""}>
                        {subCycleAgeDays}d
                      </span>
                    ) : "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatMdlDate(sub.approveDate)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusBadge status={sub.status} tone={pmStatusTone(sub.status)} />
                  </TableCell>
                  <TableCell className="max-w-xs truncate" title={sub.remark}>{sub.remark || "—"}</TableCell>
                  <TableCell>
                    <div className="flex items-center">
                      <Button
                        variant="ghost"
                        size="icon" className="h-7 w-7"
                        onClick={() => openDrawingDialog(item, sub)}
                        disabled={!canEditThisSub}
                        aria-label={`Edit sub-drawing ${sub.title || "untitled"}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon" className="h-7 w-7"
                          onClick={() => setSubToDelete({ item, sub })}
                          aria-label={`Remove sub-drawing ${sub.title || "untitled"}`}
                          title="Remove sub-drawing"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })
          : []),
      ];
    });

  /** A purchase order's group-row contents — the desktop table's full-width cell and the phone strip. */
  const poGroupHeading = (group: (typeof poGroups)[number], groupIndex: number, isOpen: boolean) => {
    const summary = summariseMdlRows(group.rows);
    const approvedPct = summary.drawings
      ? Math.round((summary.approved / summary.drawings) * 100)
      : 0;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ChevronRight
          aria-hidden
          className={cn(
            "h-4 w-4 shrink-0 transition-transform",
            isOpen && "rotate-90",
          )}
        />
        <span className="text-xs font-medium tabular-nums text-muted-foreground">
          {mdlOutlineNo(groupIndex)}.
        </span>
        <ShoppingCart className="h-4 w-4 shrink-0 text-emerald-600" />
        {/* The PO number is a link, so it must not also toggle the row. */}
        <Link
          href={`/project-management/purchase-orders/${group.po.poId}?project=${encodeURIComponent(mappingId)}`}
          className="font-semibold hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {group.po.poNumber}
        </Link>
        {group.po.vendorName && (
          <span className="text-sm text-muted-foreground">
            {group.po.vendorName}
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          Ordered {formatMdlDate(group.po.poDate)}
        </span>
        <span className="text-xs text-muted-foreground">
          {group.rows.length} item{group.rows.length === 1 ? "" : "s"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div
            className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={`${summary.approved} of ${summary.drawings} drawings approved`}
          >
            <div
              className="h-full bg-emerald-500"
              style={{ width: `${approvedPct}%` }}
            />
          </div>
          <span className="whitespace-nowrap text-[10px] font-medium text-muted-foreground">
            {summary.approved}/{summary.drawings} approved
          </span>
        </div>
      </div>
    );
  };

  const scopeGroupHeading = (scope: string, rows: MdlRow[], isOpen: boolean) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ChevronRight
        aria-hidden
        className={cn(
          "h-4 w-4 shrink-0 transition-transform",
          isOpen && "rotate-90",
        )}
      />
      <Layers className="h-4 w-4 shrink-0 text-sky-600" />
      <span className="font-semibold">{scope}</span>
      <span className="text-xs text-muted-foreground">
        Not on a purchase order yet · {rows.length} item
        {rows.length === 1 ? "" : "s"}
      </span>
    </div>
  );

  /* ── Phone ──────────────────────────────────────────────────────────────────────────────────
     The desktop register is one table across every group, with full-width group rows — which
     PmDataList cannot draw — so below `sm` the same groups become tappable strips, and an open
     group lists its items as PmDataList cards, each with its sub-drawings nested inside. */

  const registerCardColumns: PmListColumn<RegisterCardRow>[] = [
    {
      header: "Item Description",
      mobile: "title",
      cell: ({ item, outline }) => (
        <>
          <span className="mr-1 tabular-nums text-muted-foreground">{mdlOutlineNo(...outline)}.</span>
          {String(item.Description ?? "—")}
        </>
      ),
    },
    { header: "BOQ SL No", mobile: "title", cell: ({ item }) => `BOQ SL No ${String(item["BOQ SL No"] ?? "—")}` },
    { header: "Remark", mobile: "title", cell: ({ drawing }) => drawing?.remark || null },
    {
      header: "Status",
      mobile: "aside",
      cell: ({ rollup }) => <StatusBadge status={rollup.status} tone={pmStatusTone(rollup.status)} />,
    },
    {
      header: "Overdue",
      mobile: "aside",
      cell: ({ rollup }) => (rollup.overdue ? <StatusBadge status="Overdue" /> : null),
    },
    {
      header: "Drawings",
      cell: ({ rollup, subDrawings }) =>
        subDrawings.length > 0 ? (
          <span className="flex items-center gap-1 whitespace-nowrap text-xs font-medium text-muted-foreground">
            <Layers className="h-3 w-3" />
            {rollup.subApproved}/{rollup.subTotal} approved
            {rollup.subCollected > rollup.subApproved && ` · ${rollup.subCollected}c`}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      header: "Stage",
      cell: ({ item, drawing, subDrawings }) => {
        // As on the desktop: an item with sub-drawings has no single stage of its own.
        if (subDrawings.length || !drawing) return <span className="text-muted-foreground">—</span>;
        const stage = computeMdlDrawingStage(drawing, poInfoByBoqItemId.has(item.id));
        return <StatusBadge status={stage} tone={pmStatusTone(stage)} />;
      },
    },
    { header: "Ball in Court", cell: ({ item }) => registerCourtCell(item.id) },
    { header: "Doc No.", cell: ({ drawing }) => drawing?.docNo || "—" },
    { header: "Drawing No.", cell: ({ drawing }) => <span title={drawing?.drawingNo}>{drawing?.drawingNo || "—"}</span> },
    { header: "Planned Start", cell: ({ rollup }) => formatMdlDate(rollup.plannedStartDate) },
    {
      header: "Planned End",
      cell: ({ rollup }) => (
        <span className={rollup.overdue ? "font-medium text-red-600" : ""}>{formatMdlDate(rollup.plannedEndDate)}</span>
      ),
    },
    {
      header: "Revision",
      cell: ({ drawing }) => {
        const latest = getLatestRevisionAcrossItem(drawing);
        return latest ? (
          <StatusBadge status={latest.status} tone={latest.status ? pmStatusTone(latest.status) : "neutral"}>
            {latest.round}{latest.status ? ` · ${latest.status}` : ""}
          </StatusBadge>
        ) : "—";
      },
    },
    {
      header: "Cycle Age",
      cell: ({ rollup }) => {
        const cycleAgeDays = computeMdlCycleAgeDays(rollup);
        return cycleAgeDays != null ? (
          <span className={cycleAgeDays > 30 ? "font-medium text-amber-600" : ""}>{cycleAgeDays}d</span>
        ) : "—";
      },
    },
    { header: "Approve Date", cell: ({ rollup }) => formatMdlDate(rollup.approveDate) },
    {
      header: "Actions",
      mobile: "footer",
      cell: ({ item, subDrawings }) => {
        const isExpanded = expandedItems.has(item.id);
        return (
          <div className="flex w-full flex-col gap-2">
            {/* A card with actions is not itself a tap target, so the sub-drawings open from here. */}
            {subDrawings.length > 0 && (
              <div className="flex">
                <Button variant="outline" size="sm" onClick={() => toggleExpanded(item.id)} aria-expanded={isExpanded}>
                  <ChevronRight className={cn("mr-1.5 h-4 w-4 transition-transform", isExpanded && "rotate-90")} />
                  {isExpanded ? "Hide" : "Show"} {subDrawings.length} drawing{subDrawings.length === 1 ? "" : "s"}
                </Button>
              </div>
            )}
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openDrawingDialog(item, null)}
                disabled={!canEdit}
                aria-label={`Edit ${item.Description}`}
              >
                <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
              </Button>
              {canEdit && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openNewSubDrawing(item)}
                    aria-label={`Add a sub-drawing to ${item.Description}`}
                  >
                    <Plus className="mr-1.5 h-3.5 w-3.5" /> Sub-drawing
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setItemToRemove(item)}
                    aria-label={`Remove ${item.Description} from the MDL register`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                  </Button>
                </>
              )}
            </div>
          </div>
        );
      },
    },
  ];

  const registerSubCardColumns: PmListColumn<RegisterSubCardRow>[] = [
    {
      header: "Drawing",
      mobile: "title",
      cell: ({ sub, outline }) => (
        <span className="flex items-start gap-1.5">
          <span className="text-xs tabular-nums text-muted-foreground">{mdlOutlineNo(...outline)}.</span>
          {isMdlApproved(sub.status) && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />}
          <span className="min-w-0 break-words">{sub.title || "Untitled drawing"}</span>
        </span>
      ),
    },
    {
      // Stage and status sit on this wrapping line rather than as asides: two pills as long as
      // "Re-collect from Vendor" beside the title would leave it a word wide.
      header: "Stage",
      mobile: "title",
      cell: ({ item, sub, outline }) => {
        const subStage = computeMdlDrawingStage(sub, poInfoByBoqItemId.has(item.id));
        return (
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={subStage} tone={pmStatusTone(subStage)} />
            {registerCourtCell(item.id, outline[outline.length - 1])}
            <StatusBadge status={sub.status} tone={pmStatusTone(sub.status)} />
            <span className={cn(sub.assignedToName && "text-foreground")}>{sub.assignedToName || "Unassigned"}</span>
            {sub.collection?.fileUrl && (
              <a
                href={sub.collection.fileUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-primary underline underline-offset-2"
                title="Open the drawing collected from the vendor"
              >
                · Vendor
              </a>
            )}
          </span>
        );
      },
    },
    { header: "Remark", mobile: "title", cell: ({ sub }) => sub.remark || null },
    { header: "Doc No.", cell: ({ sub }) => sub.docNo || "—" },
    { header: "Drawing No.", cell: ({ sub }) => <span title={sub.drawingNo}>{sub.drawingNo || "—"}</span> },
    { header: "Planned Start", cell: ({ sub }) => formatMdlDate(sub.plannedStartDate) },
    {
      header: "Planned End",
      cell: ({ sub }) => {
        const subOverdue = isMdlOverdue(sub);
        return (
          <>
            <span className={subOverdue ? "font-medium text-red-600" : ""}>{formatMdlDate(sub.plannedEndDate)}</span>
            {subOverdue && <StatusBadge status="Overdue" className="ml-1.5" />}
          </>
        );
      },
    },
    {
      header: "Revision",
      cell: ({ sub }) => {
        const subLatest = getLatestRevision(sub.revisions ?? []);
        return subLatest ? (
          <StatusBadge status={subLatest.status} tone={subLatest.status ? pmStatusTone(subLatest.status) : "neutral"}>
            {subLatest.round}{subLatest.status ? ` · ${subLatest.status}` : ""}
          </StatusBadge>
        ) : "—";
      },
    },
    {
      header: "Cycle Age",
      cell: ({ sub }) => {
        const subCycleAgeDays = computeMdlCycleAgeDays(sub);
        return subCycleAgeDays != null ? (
          <span className={subCycleAgeDays > 30 ? "font-medium text-amber-600" : ""}>{subCycleAgeDays}d</span>
        ) : "—";
      },
    },
    { header: "Approve Date", cell: ({ sub }) => formatMdlDate(sub.approveDate) },
    {
      header: "Actions",
      mobile: "footer",
      cell: ({ item, sub }) => (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openDrawingDialog(item, sub)}
            // Being the assignee is itself the authority to edit this drawing, whether or not the
            // role carries Edit on the register.
            disabled={!canEditMdlSubDrawing(sub, user?.id, canEdit)}
            aria-label={`Edit sub-drawing ${sub.title || "untitled"}`}
          >
            <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
          </Button>
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSubToDelete({ item, sub })}
              aria-label={`Remove sub-drawing ${sub.title || "untitled"}`}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5 text-destructive" /> Remove
            </Button>
          )}
        </>
      ),
    },
  ];

  const registerPhoneCards = (rows: MdlItemRow[], prefix: number[]) => {
    const cardRows: RegisterCardRow[] = rows.map((row, index) => ({
      ...row,
      id: row.item.id,
      outline: [...prefix, index],
      rollup: getMdlRollup(row.drawing),
      subDrawings: getMdlSubDrawings(row.drawing),
    }));
    return (
      <PmDataList
        cardsOnly
        rows={cardRows}
        columns={registerCardColumns}
        // Only items that have sub-drawings to show: "Add sub-drawing" opens its item before the
        // first one exists, and an empty nested list would draw an empty-state box.
        expandedIds={new Set(cardRows.filter((row) => row.subDrawings.length && expandedItems.has(row.id)).map((row) => row.id))}
        renderExpanded={(row) => (
          <PmDataList
            cardsOnly
            rows={row.subDrawings.map((sub, subIndex) => ({
              id: sub.id,
              item: row.item,
              sub,
              outline: [...row.outline, subIndex],
            }))}
            columns={registerSubCardColumns}
            rowClassName={() => NESTED_CARD_CLASS}
          />
        )}
      />
    );
  };

  /** A collapsible group strip, and its cards when open. */
  const phoneGroup = (key: string, heading: ReactNode, cards: () => ReactNode) => {
    const isOpen = isGroupOpen(key);
    return (
      <div key={key}>
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          onClick={() => toggleGroup(key)}
          onKeyDown={(event) => onStripKey(event, () => toggleGroup(key))}
          className="cursor-pointer bg-muted/40 px-3 py-3"
        >
          {heading}
        </div>
        {isOpen && <div className="border-t bg-muted/30 p-2.5">{cards()}</div>}
      </div>
    );
  };

  if (isAuthLoading || isLoading) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-80 w-full" />
      </main>
    );
  }

  if (!canView) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view the MDL register.</CardDescription>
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
            <CardDescription>Return to Project Management and choose a project before opening the MDL register.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild><Link href="/project-management">Select Project</Link></Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className={cn(JMC_MAIN_CLASS, "max-sm:[--card-pad:1rem]")}>
      {/* The shared Project Management header — the module's own furniture, which happens to live
          in jmc-page-shell.tsx because that is where it was first factored out. */}
      {/* As on the Master Drawing List: the header names the view on screen, under the module's
          name, with the view's own action (Export on the Register) beside Add BOQ Item. */}
      <PageHeader
        eyebrow="Design & Engineering"
        title={VIEWS[activeTab].label}
        description={`Drawing submission and approval for every BOQ item marked MDL = Yes in ${mapping.projectName}.`}
        icon={VIEWS[activeTab].icon}
        backHref={`/project-management?project=${encodeURIComponent(mappingId)}`}
        backLabel="Back to Project Management"
        actions={
          activeTab === "register" || canEdit ? (
            <>
              {activeTab === "register" && (
                <Button size="sm" variant="outline" onClick={() => void exportRegister()} disabled={!registerRows.length}>
                  <Download className="mr-2 h-4 w-4" /> Export
                </Button>
              )}
              {canEdit && (
                <Button size="sm" onClick={() => setIsAddDialogOpen(true)}>
                  <ListPlus className="mr-2 h-4 w-4" /> Add BOQ Item
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:gap-6">
        <SidebarTabsList
          items={(Object.keys(VIEWS) as MdlView[]).map((value) => ({
            value,
            ...VIEWS[value],
            ...(value === "pending" ? { count: pendingTaskCount } : {}),
          }))}
          activeValue={activeTab}
          onChange={setActiveTab}
          title="MDL Views"
          description="Reports, pending tasks, register, calendar & Gantt"
          icon={FileStack}
          gradient="from-sky-500 to-blue-600"
        />

        <div className="min-w-0 flex-1 space-y-4">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsContent value="reports" className="mt-0">
          <MdlReports
            items={drawingItems}
            rows={mdlRows}
            poItemIds={poItemIds}
            today={today}
            projectName={mapping.projectName}
            mappingId={mappingId}
            onSelectItem={handleSelectMdlItem}
          />
        </TabsContent>

        <TabsContent value="pending" className="mt-0">
          <MdlPendingTasks
            rows={mdlRows}
            purchaseOrders={purchaseOrders}
            mappingId={mappingId}
            drawingItems={drawingItemById}
            today={today}
            onSelectItem={handleSelectMdlItem}
          />
        </TabsContent>

        <TabsContent value="register" className="mt-0 space-y-5">
          {mdlRows.length ? (
            <TableCard
              description={
                <>
                  {poGroups.length} purchase order{poGroups.length === 1 ? "" : "s"}
                  {scopeGroups.length
                    ? ` · ${scopeGroups.length} group${scopeGroups.length === 1 ? "" : "s"} not yet ordered`
                    : ""}
                  {` · ${registerRows.length} of ${mdlRows.length} item${mdlRows.length === 1 ? "" : "s"}`}
                </>
              }
              // The Master Drawing List's register filters: where the ball is, then search, Scope 1
              // and status. They narrow what is shown; the groups and every action are unchanged.
              toolbar={
                <div className="space-y-3">
                  <CourtChips
                    counts={courtCounts(drawingItems, today)}
                    total={drawingItems.length}
                    value={registerCourt}
                    onChange={(value) => setRegisterCourt(isCourtFilter(value) ? value : null)}
                  />
                  <FilterBar
                    search={{
                      value: registerSearch,
                      onChange: setRegisterSearch,
                      placeholder: "Search description, numbers, category, remark…",
                      label: "Search the register",
                    }}
                    activeCount={[registerScope, registerStatus].filter((value) => value !== ALL).length}
                    onClear={clearRegisterFilters}
                  >
                    <Select value={registerScope} onValueChange={setRegisterScope}>
                      <SelectTrigger aria-label="Scope 1" className="text-left">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All Scope 1</SelectItem>
                        {registerScopes.map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={registerStatus} onValueChange={setRegisterStatus}>
                      <SelectTrigger aria-label="Status" className="text-left">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All statuses</SelectItem>
                        {MDL_OVERALL_STATUSES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FilterBar>
                </div>
              }
              // With every group closed by default, there has to be a way back to the full view
              // in one action rather than N clicks. A filter opens every group, so they step aside.
              actions={
                registerFiltering || !(poGroups.length || scopeGroups.length) ? undefined : <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 px-2 text-xs sm:h-7"
                    onClick={() => setExpandedGroups(new Set(allGroupKeys))}
                    // Checked per key, not by size: a reload that removes a PO would otherwise
                    // leave a stale key making the count match while a group is still closed.
                    disabled={allGroupKeys.every((key) => expandedGroups.has(key))}
                  >
                    Expand all
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 px-2 text-xs sm:h-7"
                    onClick={() => setExpandedGroups(new Set())}
                    disabled={expandedGroups.size === 0}
                  >
                    Collapse all
                  </Button>
                </>
              }
            >
              {!(poGroups.length || scopeGroups.length) ? (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <FileStack className="h-9 w-9 text-muted-foreground/60" />
                  <p className="font-medium">No item matches these filters</p>
                  <p className="text-sm text-muted-foreground">Clear a filter or the search to see more.</p>
                  <Button variant="outline" size="sm" className="mt-2" onClick={clearRegisterFilters}>
                    Clear filters
                  </Button>
                </div>
              ) : (
                <>
                  <Table containerClassName="hidden sm:block">
                    {registerHead}
                    <TableBody>
                      {poGroups.map((group, groupIndex) => {
                        const key = `po:${group.po.poId}`;
                        const isOpen = isGroupOpen(key);
                        return [
                          <TableRow
                            key={key}
                            className={cn(
                              "cursor-pointer bg-muted/40",
                              isOpen && "border-b-0",
                            )}
                            onClick={() => toggleGroup(key)}
                          >
                            <TableCell colSpan={REGISTER_COLUMN_COUNT}>
                              {poGroupHeading(group, groupIndex, isOpen)}
                            </TableCell>
                          </TableRow>,
                          ...(isOpen ? itemRows(group.rows, [groupIndex]) : []),
                        ];
                      })}

                      {scopeGroups.map(([scope, rows]) => {
                        const key = `scope:${scope}`;
                        const isOpen = isGroupOpen(key);
                        return [
                          <TableRow
                            key={key}
                            className={cn(
                              "cursor-pointer bg-muted/40",
                              isOpen && "border-b-0",
                            )}
                            onClick={() => toggleGroup(key)}
                          >
                            <TableCell colSpan={REGISTER_COLUMN_COUNT}>
                              {scopeGroupHeading(scope, rows, isOpen)}
                            </TableCell>
                          </TableRow>,
                          ...(isOpen ? itemRows(rows, []) : []),
                        ];
                      })}
                    </TableBody>
                  </Table>

                <div className="divide-y sm:hidden">
                  {poGroups.map((group, groupIndex) => {
                    const key = `po:${group.po.poId}`;
                    return phoneGroup(key, poGroupHeading(group, groupIndex, isGroupOpen(key)), () =>
                      registerPhoneCards(group.rows, [groupIndex]),
                    );
                  })}
                  {scopeGroups.map(([scope, rows]) => {
                    const key = `scope:${scope}`;
                    return phoneGroup(key, scopeGroupHeading(scope, rows, isGroupOpen(key)), () =>
                      registerPhoneCards(rows, []),
                    );
                  })}
                </div>
                </>
              )}
            </TableCard>
          ) : (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
                <FileStack className="h-10 w-10 text-muted-foreground" />
                <div>
                  <p className="font-medium">No MDL items yet</p>
                  <p className="text-sm text-muted-foreground">
                    Mark a BOQ item&apos;s MDL field as &quot;Yes&quot; and it will appear here automatically.
                  </p>
                </div>
                <Button variant="outline" asChild>
                  <Link href={`/project-management/boq/costing?project=${encodeURIComponent(mappingId)}`}>Open BOQ</Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="calendar" className="mt-0">
          {mdlRows.length ? (
            <MdlWorkplanCalendar rows={mdlRows} onSelectItem={handleSelectMdlItem} />
          ) : (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
                <CalendarDays className="h-10 w-10 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">Add drawings to the register to see them on the workplan calendar.</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="gantt" className="mt-0">
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Drawing Gantt Chart</CardTitle>
              <CardDescription>Each row is a drawing; the bar spans its planned start to end date.</CardDescription>
            </CardHeader>
            <CardContent>
              <MdlGanttChart rows={mdlRows} onSelectItem={handleSelectMdlItem} />
            </CardContent>
          </Card>
        </TabsContent>

        </Tabs>
        </div>
      </div>

      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className={cn(PM_DIALOG.content, "sm:max-h-[90dvh] sm:max-w-3xl sm:overflow-y-auto")}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>
              {editTarget?.isNew ? "Add Sub-drawing" : editTarget?.sub ? "Sub-drawing Details" : "Drawing Details"}
            </DialogTitle>
            <DialogDescription>
              {editTarget?.item["BOQ SL No"] ? `BOQ SL No ${editTarget.item["BOQ SL No"]} · ` : ""}
              {editTarget?.item.Description}
            </DialogDescription>
          </DialogHeader>

          {/* `content-start`: on a phone the body fills the sheet, and a grid would otherwise stretch
              its rows apart to fill it. */}
          <div className={cn(PM_DIALOG.body, "grid grid-cols-1 content-start gap-4 space-y-0 py-2")}>
            {editTarget?.sub && (
              <div className="grid grid-cols-1 gap-4 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="sub-title">
                    Sub-drawing Title <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="sub-title"
                    value={form.title}
                    onChange={(e) => setForm((c) => ({ ...c, title: e.target.value }))}
                    placeholder="e.g. GA Drawing, Foundation Drawing"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sub-assignee">Assigned To</Label>
                  <Select
                    value={form.assignedToId || UNASSIGNED}
                    onValueChange={(value) =>
                      setForm((c) => ({ ...c, assignedToId: value === UNASSIGNED ? "" : value }))
                    }
                  >
                    <SelectTrigger id="sub-assignee"><SelectValue placeholder="Unassigned" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
                      {assigneeOptions.map((candidate) => (
                        <SelectItem key={candidate.id} value={candidate.id}>{personOptionLabel(candidate)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    The assignee can update this sub-drawing even without Edit rights on the register.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="doc-no">Doc No.</Label>
                <Input id="doc-no" value={form.docNo} onChange={(e) => setForm((c) => ({ ...c, docNo: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="drawing-no">Drawing No.</Label>
                <Input id="drawing-no" value={form.drawingNo} onChange={(e) => setForm((c) => ({ ...c, drawingNo: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="planned-start-date">
                  Planned Start Date {editTarget?.sub ? <span className="text-muted-foreground">(optional)</span> : <span className="text-destructive">*</span>}
                </Label>
                <Input
                  id="planned-start-date"
                  type="date"
                  required={!editTarget?.sub}
                  value={form.plannedStartDate}
                  onChange={(e) => setForm((c) => ({ ...c, plannedStartDate: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="planned-end-date">
                  Planned End Date {editTarget?.sub ? <span className="text-muted-foreground">(optional)</span> : <span className="text-destructive">*</span>}
                </Label>
                <Input
                  id="planned-end-date"
                  type="date"
                  required={!editTarget?.sub}
                  min={form.plannedStartDate || undefined}
                  value={form.plannedEndDate}
                  onChange={(e) => setForm((c) => ({ ...c, plannedEndDate: e.target.value }))}
                />
              </div>
            </div>

            {editTarget?.sub && !editTarget.isNew && (
              <div className="rounded-lg border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">Collected from Vendor</p>
                  <StatusBadge
                    status={computeMdlDrawingStage(editTarget.sub, poInfoByBoqItemId.has(editTarget.item.id))}
                    tone={pmStatusTone(computeMdlDrawingStage(editTarget.sub, poInfoByBoqItemId.has(editTarget.item.id)))}
                  />
                </div>
                {editTarget.sub.collection?.receivedOn ? (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <p>
                      Received {formatMdlDate(editTarget.sub.collection.receivedOn)}
                      {editTarget.sub.collection.vendorName ? ` from ${editTarget.sub.collection.vendorName}` : ""}
                      {editTarget.sub.collection.receivedByName ? ` · recorded by ${editTarget.sub.collection.receivedByName}` : ""}
                    </p>
                    {editTarget.sub.collection.remark && <p>{editTarget.sub.collection.remark}</p>}
                    {editTarget.sub.collection.fileUrl && (
                      <a
                        href={editTarget.sub.collection.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2"
                      >
                        <Paperclip className="h-3 w-3" />
                        {editTarget.sub.collection.fileName || "Open vendor drawing"}
                      </a>
                    )}
                    <p className="pt-1">Review it, then record the client submission below.</p>

                    {isMdlApproved(form.status) ? (
                      <p className="mt-2 rounded-md bg-emerald-50 p-2 text-emerald-800">
                        Approved — the vendor has nothing further to supply for this drawing. It stays approved for any
                        later purchase order on this item, so it will not be asked for again.
                      </p>
                    ) : (
                      <div className="mt-2 space-y-2 rounded-md border border-rose-200 bg-rose-50 p-2">
                        <label className="flex items-start gap-2 text-rose-900">
                          <Checkbox
                            className="mt-0.5"
                            checked={form.recollectFromVendor}
                            onCheckedChange={(state) =>
                              setForm((c) => ({ ...c, recollectFromVendor: state === true }))
                            }
                          />
                          <span>
                            <span className="font-medium">Needs a fresh drawing from the vendor</span>
                            <span className="block text-[11px]">
                              Tick this when the rejection can&apos;t be answered with the copy we already hold. It puts
                              the drawing back on the Drawing page to collect again.
                            </span>
                          </span>
                        </label>
                        {form.recollectFromVendor && (
                          <Input
                            value={form.recollectReason}
                            onChange={(e) => setForm((c) => ({ ...c, recollectReason: e.target.value }))}
                            placeholder="What the vendor needs to correct (optional)"
                            className="h-8 bg-white text-xs"
                          />
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Not collected yet. Vendor drawings are received on the{" "}
                    <Link
                      href={`/project-management/drawing?project=${encodeURIComponent(mappingId)}`}
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      Drawing page
                    </Link>
                    , then reviewed and submitted to the client here.
                  </p>
                )}
              </div>
            )}

            {editTarget?.isNew ? (
              // Adding a sub-drawing is pure planning: name it and move on. The vendor collection,
              // the client submission rounds and the verdict all get filled in later, from the
              // Drawing page and from this same dialog once the drawing exists.
              <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
                Just name the drawing for now. Once a purchase order is placed for this item it appears on the{" "}
                <Link
                  href={`/project-management/drawing?project=${encodeURIComponent(mappingId)}`}
                  className="font-medium text-primary underline underline-offset-2"
                >
                  Drawing page
                </Link>{" "}
                to collect from the vendor — then come back here to review it, submit it to the client and set its
                status.
              </p>
            ) : (
              <>
            <div className="h-px bg-border" />

            <div className="space-y-3">
              <div>
                <p className="text-sm font-medium">Submission to Client</p>
                <p className="text-xs text-muted-foreground">
                  Optional while planning. Once you submit a round to the client, attach the drawing that went with it.
                </p>
              </div>
              {form.revisions.slice(0, visibleRounds).map((revision) => {
                const pendingFile = pendingFiles[revision.round];
                return (
                  <div key={revision.round} className="rounded-lg border p-3">
                    <div className="mb-2 flex items-center gap-2">
                      <Badge variant="neutral">{revision.round}</Badge>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Submission Date</Label>
                        <Input
                          type="date"
                          value={revision.submissionDate ?? ""}
                          onChange={(e) => updateRevision(revision.round, { submissionDate: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Status</Label>
                        <Select
                          value={revision.status ?? ""}
                          onValueChange={(status: MdlRevisionStatus) => updateRevision(revision.round, { status })}
                        >
                          <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                          <SelectContent>
                            {MDL_REVISION_STATUSES.map((status) => (
                              <SelectItem key={status} value={status}>{status}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Comments Date</Label>
                        <Input
                          type="date"
                          value={revision.commentsDate ?? ""}
                          onChange={(e) => updateRevision(revision.round, { commentsDate: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Drawing File</Label>
                        <Input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.dwg,.dxf"
                          onChange={(e) =>
                            setPendingFiles((current) => ({ ...current, [revision.round]: e.target.files?.[0] ?? undefined }))
                          }
                        />
                        {(pendingFile || revision.fileUrl) && (
                          <p className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                            <Paperclip className="h-3 w-3 shrink-0" />
                            {pendingFile ? (
                              pendingFile.name
                            ) : (
                              <a href={revision.fileUrl} target="_blank" rel="noreferrer" className="truncate underline underline-offset-2">
                                {revision.fileName || "View drawing"}
                              </a>
                            )}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                        <Label className="text-xs">Comments</Label>
                        <Input
                          value={revision.comments ?? ""}
                          onChange={(e) => updateRevision(revision.round, { comments: e.target.value })}
                          placeholder="Optional"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
              {visibleRounds < MDL_REVISION_ROUNDS.length && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!isRevisionRejected(form.revisions[visibleRounds - 1])}
                  onClick={() => setVisibleRounds((count) => Math.min(count + 1, MDL_REVISION_ROUNDS.length))}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Add Revision ({MDL_REVISION_ROUNDS[visibleRounds]})
                </Button>
              )}
              {visibleRounds < MDL_REVISION_ROUNDS.length && !isRevisionRejected(form.revisions[visibleRounds - 1]) && (
                <p className="text-xs text-muted-foreground">
                  Mark {form.revisions[visibleRounds - 1]?.round} as Rejected or Resubmission Required to add the next revision.
                </p>
              )}
            </div>

            <div className="h-px bg-border" />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="approve-date">Approve Date</Label>
                <Input id="approve-date" type="date" value={form.approveDate} onChange={(e) => setForm((c) => ({ ...c, approveDate: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="overall-status">Overall Status</Label>
                <Select value={form.status} onValueChange={(status: MdlOverallStatus) => setForm((c) => ({ ...c, status }))}>
                  <SelectTrigger id="overall-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MDL_OVERALL_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>{status}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="remark">Remark</Label>
              <Textarea id="remark" value={form.remark} onChange={(e) => setForm((c) => ({ ...c, remark: e.target.value }))} placeholder="Optional" />
            </div>
              </>
            )}
          </div>

          <DialogFooter className={PM_DIALOG.footer}>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button
              onClick={() => void handleSave()}
              disabled={isSaving || !editTarget || !mayEditDrawing(editTarget.sub, editTarget.isNew)}
            >
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : editTarget?.isNew ? (
                <Plus className="mr-2 h-4 w-4" />
              ) : (
                <Pencil className="mr-2 h-4 w-4" />
              )}
              {editTarget?.isNew ? "Add Sub-drawing" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isAddDialogOpen}
        onOpenChange={(open) => {
          setIsAddDialogOpen(open);
          if (!open) {
            setSelectedToAdd(new Set());
            setAddSearch("");
            setAddFilters({ "Scope 1": "all", "Scope 2": "all", "Category 1": "all" });
            setAddSortKey(null);
          }
        }}
      >
        <DialogContent className={cn(PM_DIALOG.contentWide, "sm:max-w-4xl")}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Add BOQ Item to MDL</DialogTitle>
            <DialogDescription>
              Select BOQ items to mark as MDL required. This only flips the MDL flag — no other item data is changed.
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.body, "space-y-0 py-4")}>
            <FilterBar
              className="mb-4"
              search={{
                value: addSearch,
                onChange: setAddSearch,
                placeholder: "Search by BOQ SL No, ERP SL No, or description...",
                label: "Search BOQ items",
              }}
              activeCount={Object.values(addFilters).filter((value) => value !== "all").length}
              onClear={() => {
                setAddSearch("");
                setAddFilters({ "Scope 1": "all", "Scope 2": "all", "Category 1": "all" });
                setSelectedToAdd(new Set());
              }}
            >
              {(["Scope 1", "Scope 2", "Category 1"] as const).map((key) => {
                const options = addFilterOptions[key];
                if (!options.length) return null;
                return (
                  <Select key={key} value={addFilters[key]} onValueChange={(value) => handleAddFilterChange(key, value)}>
                    <SelectTrigger>
                      <SelectValue placeholder={`Filter by ${key}`} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All {key}s</SelectItem>
                      {options.map((opt) => (
                        <SelectItem key={`${key}-${opt}`} value={opt}>
                          {opt}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              })}
            </FilterBar>

            <ScrollArea className="h-[50dvh] rounded-md border sm:h-96">
              <div className="p-1">
                {/* On a phone the three values stack beside the checkbox, description first; from
                    `sm` their wrapper dissolves (`contents`) and they are the grid's columns again. */}
                <div className="grid grid-cols-[auto_1fr] items-center bg-muted px-2 py-1.5 text-xs font-medium text-muted-foreground sm:grid-cols-[auto_1fr_1fr_2fr]">
                  <div className="flex w-[50px] justify-center">
                    <Checkbox aria-label="Select all" checked={addSelectAllState} onCheckedChange={handleSelectAllToAdd} />
                  </div>
                  <div className="flex flex-wrap gap-x-3 sm:contents">
                    <button type="button" className="flex cursor-pointer items-center text-left" onClick={() => toggleAddSort("erpSlNo")}>
                      ERP Sl.No.{addSortKey === "erpSlNo" && <ArrowUpDown className="ml-1 h-3 w-3" />}
                    </button>
                    <button type="button" className="flex cursor-pointer items-center text-left" onClick={() => toggleAddSort("boqSlNo")}>
                      BOQ Sl.No.{addSortKey === "boqSlNo" && <ArrowUpDown className="ml-1 h-3 w-3" />}
                    </button>
                    <button type="button" className="flex cursor-pointer items-center text-left max-sm:order-first" onClick={() => toggleAddSort("description")}>
                      Description{addSortKey === "description" && <ArrowUpDown className="ml-1 h-3 w-3" />}
                    </button>
                  </div>
                </div>

                {filteredAvailableBoqItems.length ? (
                  filteredAvailableBoqItems.map((item) => {
                    const rowChecked = selectedToAdd.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          "grid grid-cols-[auto_1fr] items-center border-b p-2 last:border-b-0 sm:grid-cols-[auto_1fr_1fr_2fr]",
                          rowChecked ? "bg-muted" : "hover:bg-muted/50",
                        )}
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleSelectedToAdd(item.id, !rowChecked)}
                        onKeyDown={(e) => {
                          if (e.key === " " || e.key === "Enter") {
                            e.preventDefault();
                            toggleSelectedToAdd(item.id, !rowChecked);
                          }
                        }}
                      >
                        <div className="flex w-[50px] justify-center">
                          <Checkbox
                            aria-label={`Select ${String(item.Description ?? item["BOQ SL No"] ?? "item")}`}
                            checked={rowChecked}
                            onCheckedChange={(state) => toggleSelectedToAdd(item.id, state === true)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </div>
                        <div className="flex min-w-0 flex-wrap gap-x-3 sm:contents">
                          <div className="truncate pr-2 max-sm:text-xs max-sm:text-muted-foreground">
                            <span className="sm:hidden">ERP </span>
                            {String(item["ERP SL NO"] ?? "—")}
                          </div>
                          <div className="truncate pr-2 max-sm:text-xs max-sm:text-muted-foreground">
                            <span className="sm:hidden">BOQ </span>
                            {String(item["BOQ SL No"] ?? "—")}
                          </div>
                          <div className="truncate pr-2 max-sm:order-first max-sm:line-clamp-2 max-sm:w-full max-sm:whitespace-normal">
                            {String(item.Description ?? "Untitled item")}
                          </div>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="p-8 text-center text-muted-foreground">
                    {availableBoqItems.length ? "No matching BOQ items." : "Every BOQ item is already marked MDL required."}
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>

          <DialogFooter className={PM_DIALOG.footer}>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button onClick={() => void handleMarkSelectedAsMdl()} disabled={!selectedToAdd.size || isAddingToMdl}>
              {isAddingToMdl ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ListPlus className="mr-2 h-4 w-4" />}
              Mark {selectedToAdd.size} Selected Item{selectedToAdd.size === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!subToDelete} onOpenChange={(open) => !open && setSubToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this sub-drawing?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{subToDelete?.sub?.title || "Untitled drawing"}&rdquo; will be removed from{" "}
              {String(subToDelete?.item.Description ?? "this item")}, along with its revision history. Uploaded files
              stay in storage but will no longer be linked. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingSub}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleDeleteSubDrawing();
              }}
              disabled={isDeletingSub}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeletingSub ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!itemToRemove} onOpenChange={(open) => !open && setItemToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this item from the MDL register?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {String(itemToRemove?.Description ?? "This item")} will no longer be tracked for drawing submission,
                  and will stop requiring drawing approval before Manufacturing Clearance.
                </p>
                {itemToRemove && drawings[itemToRemove.id] && (
                  <p className="rounded-md bg-muted p-2 text-xs">
                    Its drawing record
                    {getMdlSubDrawings(drawings[itemToRemove.id]).length
                      ? ` and ${getMdlSubDrawings(drawings[itemToRemove.id]).length} sub-drawing${
                          getMdlSubDrawings(drawings[itemToRemove.id]).length === 1 ? "" : "s"
                        }`
                      : ""}{" "}
                    is kept, so adding the item back later restores everything as it is now.
                  </p>
                )}
                <p className="text-xs">You can add it again at any time with “Add BOQ Item”.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRemovingItem}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleRemoveFromRegister();
              }}
              disabled={isRemovingItem}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isRemovingItem ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Remove from Register
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
