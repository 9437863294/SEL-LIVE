"use client";

/**
 * What the supply document screens (MDCC, Dispatch Instructions, GRN, MVAC) share: each stage's
 * chrome, the open project, the chain of balances they all read, and what a screen shows while it
 * cannot show its content.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { doc, getDoc, getDocFromServer } from "firebase/firestore";
import { ClipboardCheck, FileCheck2, PackageCheck, Truck, type LucideIcon } from "lucide-react";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import type { SupplyLedgerStage } from "@/lib/project-management-supply-ledger";
import {
  SUPPLY_COUNTERPARTY_LABEL,
  SUPPLY_META_FIELDS,
  type SupplyMetaField,
  type SupplyOption,
} from "@/lib/project-management-supply-register";
import {
  SUPPLY_BALANCE_CONFLICT,
  loadSupplyChain,
  type SupplyChain,
} from "@/lib/project-management-supply-service";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { replaceQuery } from "@/components/po/po-address";
import {
  PmAccessDenied,
  PmLoadError,
  PmSelectProject,
} from "@/components/project-management/pm-page-states";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Per-stage screen chrome the ledger definition does not carry. */
export interface SupplyStageChrome {
  /** Route base, e.g. `/project-management/mdcc`. */
  basePath: string;
  icon: LucideIcon;
  /** The register's title, as the sub-module's sidebar names it. */
  registerTitle: string;
  gradient: string;
  /** What the deciding party is called: "Client representative", "Transporter", … */
  counterpartyLabel: string;
  /** Extra fields on the create form, kept in the document's `meta` bag. */
  metaFields?: readonly SupplyMetaField[];
}

export const SUPPLY_STAGE_CHROME: Record<SupplyLedgerStage, SupplyStageChrome> = {
  mdcc: {
    basePath: "/project-management/mdcc",
    icon: FileCheck2,
    registerTitle: "MDCC register",
    gradient: "from-purple-500 to-fuchsia-600",
    counterpartyLabel: SUPPLY_COUNTERPARTY_LABEL.mdcc,
    metaFields: SUPPLY_META_FIELDS.mdcc,
  },
  di: {
    basePath: "/project-management/dispatch-instructions",
    icon: Truck,
    registerTitle: "DI register",
    gradient: "from-orange-500 to-amber-600",
    counterpartyLabel: SUPPLY_COUNTERPARTY_LABEL.di,
    metaFields: SUPPLY_META_FIELDS.di,
  },
  grn: {
    basePath: "/project-management/grn",
    icon: PackageCheck,
    registerTitle: "GRN register",
    gradient: "from-teal-500 to-cyan-600",
    counterpartyLabel: SUPPLY_COUNTERPARTY_LABEL.grn,
    metaFields: SUPPLY_META_FIELDS.grn,
  },
  mvac: {
    basePath: "/project-management/mvac",
    icon: ClipboardCheck,
    registerTitle: "MVAC register",
    gradient: "from-rose-500 to-pink-600",
    counterpartyLabel: SUPPLY_COUNTERPARTY_LABEL.mvac,
    metaFields: SUPPLY_META_FIELDS.mvac,
  },
};

/** A link into a supply screen, carrying the project on. Shared with the gate hubs. */
export const hrefWith = (path: string, mappingId: string, extra = "") =>
  `${path}?project=${encodeURIComponent(mappingId)}${extra}`;

/* ── The open project ───────────────────────────────────────────────────────────────────────── */

export interface SupplyProject {
  /** The Project Management project, as the address names it. */
  mappingId: string;
  /** The mapped `projects/{id}`; empty until the mapping document has been read. */
  globalProjectId: string;
  projectName: string;
  isResolving: boolean;
  /** There is no project to work on: none was named, it is not mapped, or it could not be read. */
  notFound: boolean;
  /** The project could not be read at all. Check it before `notFound`. */
  failed: boolean;
  retry: () => void;
}

/**
 * Shared project-mapping resolution, matching the other supply screens.
 *
 * Exported because MVAC's module shell resolves the same mapping for its sidebar; a second copy
 * would be a second place for the mapping's shape to be read differently.
 */
export function useSupplyProject(mappingId: string): SupplyProject {
  const [resolved, setResolved] = useState<{
    /** What was asked for, so an answer is never shown against another project or an older try. */
    mappingId: string;
    attempt: number;
    globalProjectId: string;
    projectName: string;
    failed: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!mappingId) return;
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await getDoc(doc(db, PM_PROJECT_COLLECTION, mappingId));
        if (cancelled) return;
        const data = snapshot.exists()
          ? (snapshot.data() as { globalProjectId?: unknown; projectName?: unknown })
          : null;
        setResolved({
          mappingId,
          attempt,
          globalProjectId: String(data?.globalProjectId ?? ""),
          projectName: String(data?.projectName ?? ""),
          failed: false,
        });
      } catch (error) {
        console.error("Failed to resolve the Project Management project mapping:", error);
        if (cancelled) return;
        setResolved({ mappingId, attempt, globalProjectId: "", projectName: "", failed: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mappingId, attempt]);

  const current =
    resolved?.mappingId === mappingId && resolved.attempt === attempt ? resolved : null;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    mappingId,
    globalProjectId: current?.globalProjectId ?? "",
    projectName: current?.projectName ?? "",
    isResolving: Boolean(mappingId) && !current,
    notFound: !mappingId || Boolean(current && !current.globalProjectId),
    failed: Boolean(current?.failed),
    retry,
  };
}

/* ── What a screen reads ────────────────────────────────────────────────────────────────────── */

type ProjectIds = Pick<SupplyProject, "mappingId" | "globalProjectId">;

interface SupplyReadStatus {
  /** Nothing to show yet: the first read is still running. */
  isLoading: boolean;
  /** Reading again with the last answer still on screen. */
  isRefreshing: boolean;
  /** The last read failed. With an answer still held, what is on screen is older than it should be. */
  failed: boolean;
  loadedAt: Date | null;
  reload: () => void;
}

/**
 * One read for the open project. A refresh keeps the last answer on screen, and one that arrives after
 * the project was switched is dropped. `read` has to be the same function on every render.
 */
export function useSupplyRead<T>(
  { mappingId, globalProjectId }: ProjectIds,
  enabled: boolean,
  read: (project: ProjectIds) => Promise<T>,
): SupplyReadStatus & { data: T | null } {
  const [result, setResult] = useState<{
    projectId: string;
    attempt: number;
    data: T | null;
    failed: boolean;
    loadedAt: Date | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wanted = enabled && Boolean(globalProjectId);

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    void (async () => {
      try {
        const data = await read({ mappingId, globalProjectId });
        if (cancelled) return;
        setResult({ projectId: globalProjectId, attempt, data, failed: false, loadedAt: new Date() });
      } catch (error) {
        console.error("Failed to load the supply registers:", error);
        if (cancelled) return;
        setResult((previous) => {
          const last = previous?.projectId === globalProjectId ? previous : null;
          return {
            projectId: globalProjectId,
            attempt,
            data: last?.data ?? null,
            failed: true,
            loadedAt: last?.loadedAt ?? null,
          };
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wanted, mappingId, globalProjectId, attempt, read]);

  const current = wanted && result?.projectId === globalProjectId ? result : null;
  const isSettled = current?.attempt === attempt;
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    data: current?.data ?? null,
    isLoading: wanted && !isSettled && !current?.data,
    isRefreshing: !isSettled && Boolean(current?.data),
    failed: isSettled && Boolean(current?.failed),
    loadedAt: current?.loadedAt ?? null,
    reload,
  };
}

/* ── The chain of balances ──────────────────────────────────────────────────────────────────── */

export interface SupplyChainState extends SupplyReadStatus {
  chain: SupplyChain | null;
}

/**
 * The chain, or an error — never an empty one because nothing could be read. Offline, Firestore
 * answers a query with an empty list, so a project with no orders at all is confirmed by asking the
 * server itself for the project, which does fail.
 */
async function readSupplyChain({ mappingId, globalProjectId }: ProjectIds): Promise<SupplyChain> {
  const chain = await loadSupplyChain(globalProjectId);
  if (!chain.stages.mdcc.poLines.length) {
    await getDocFromServer(doc(db, PM_PROJECT_COLLECTION, mappingId));
  }
  return chain;
}

/** Every stage's documents and balances for the open project. */
export function useSupplyChain(project: ProjectIds, enabled: boolean): SupplyChainState {
  const { data, ...status } = useSupplyRead(project, enabled, readSupplyChain);
  return { chain: data, ...status };
}

/* ── Failures ───────────────────────────────────────────────────────────────────────────────── */

/** A save that failed, in words for a toast; `conflict` when somebody else took the balance first. */
export function supplyFailure(error: unknown, fallback: string): { conflict: boolean; text: string } {
  const text = failureMessage(error, fallback);
  return {
    conflict: text.includes(SUPPLY_BALANCE_CONFLICT),
    text: text.replace(`${SUPPLY_BALANCE_CONFLICT}: `, ""),
  };
}

/* ── Filters ────────────────────────────────────────────────────────────────────────────────── */

/**
 * The filters and the order of a list. The address keeps them as well, so coming back to the list, a
 * refresh or a shared link finds it as it was left.
 */
export function useAskedList<Asked extends { filters: { search: string } }>(
  /** What the address asks for, read once. */
  initial: () => Asked,
  /** The address's query with this in it. */
  queryWith: (query: string, asked: Asked) => string,
) {
  const [asked, setAsked] = useState(initial);
  /** The same as last asked: an event can come before the next render. */
  const latest = useRef(asked);
  const keepInAddress = () => replaceQuery(queryWith(window.location.search, latest.current));
  const ask = (patch: Partial<Asked>, isTyping = false) => {
    latest.current = { ...latest.current, ...patch };
    setAsked(latest.current);
    if (!isTyping) keepInAddress();
  };
  /**
   * Typing a search would write the address at every letter, so that waits for the box to be left:
   * give `keepInAddress` to `onBlur` around the filters.
   */
  const setFilters = (patch: Partial<Asked["filters"]>) =>
    ask({ filters: { ...latest.current.filters, ...patch } } as Partial<Asked>, Boolean(patch.search));
  return { ...asked, ask, setFilters, keepInAddress };
}

/** A closed list with a long choice in it: the words are cut, and the arrow keeps its size and its gap. */
export const SUPPLY_SELECT = "gap-2 text-left [&>span]:truncate [&>svg]:shrink-0";

/** A Radix Select has no empty value, so "all vendors" needs one of its own. */
const EVERY = "all";

/**
 * A filter over what the listed records name; not drawn while there are fewer than `atLeast` to choose
 * from. Options that name a `group` are listed under it.
 */
export function SupplyOptionFilter({
  label,
  everything,
  value,
  options,
  onChange,
  atLeast = 2,
}: {
  label: string;
  /** "All vendors". */
  everything: string;
  value: string;
  options: ReadonlyArray<SupplyOption & { group?: string }>;
  onChange: (value: string) => void;
  /** Two when every record has one of these; one when only some do, and choosing it narrows the list. */
  atLeast?: number;
}) {
  if (!value && options.length < atLeast) return null;
  const groups = new Map<string, SupplyOption[]>();
  for (const { group = "", ...option } of options) {
    const own = groups.get(group);
    if (own) own.push(option);
    else groups.set(group, [option]);
  }
  const itemOf = (option: SupplyOption) => (
    <SelectItem key={option.value} value={option.value}>
      {option.label}
    </SelectItem>
  );
  return (
    <Select value={value || EVERY} onValueChange={(next) => onChange(next === EVERY ? "" : next)}>
      <SelectTrigger aria-label={label} className={cn(SUPPLY_SELECT, "sm:max-w-[14rem]")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EVERY}>{everything}</SelectItem>
        {/* What was filtered on may have left the list since; it stays so it can be taken off. */}
        {value && !options.some((option) => option.value === value) ? (
          <SelectItem value={value}>No longer in this list</SelectItem>
        ) : null}
        {[...groups].map(([group, own]) =>
          group ? (
            <SelectGroup key={group}>
              <SelectLabel>{group}</SelectLabel>
              {own.map(itemOf)}
            </SelectGroup>
          ) : (
            own.map(itemOf)
          ),
        )}
      </SelectContent>
    </Select>
  );
}

/* ── In place of the content ────────────────────────────────────────────────────────────────── */

/** A strip of figures and a table, the shape of a register that is still loading. */
export function SupplyListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-3">
      <Skeleton className="h-9 w-full rounded-lg sm:max-w-xl" />
      <div className="space-y-2.5 rounded-lg border border-border/60 bg-card p-3 sm:space-y-0 sm:divide-y sm:divide-border/60 sm:p-0">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-4 sm:px-4 sm:py-3">
            <Skeleton className="h-4 w-32 shrink-0" />
            <Skeleton className="h-4 min-w-0 flex-1" />
            <Skeleton className="hidden h-4 w-24 sm:block" />
            <Skeleton className="h-5 w-20 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The fields and lines of a form that is still loading. */
export function SupplyFormSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-4">
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((field) => (
          <div key={field} className="space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
      <SupplyListSkeleton rows={4} />
    </div>
  );
}

/**
 * What a screen shows instead of its content, or null when it can show it: a skeleton while access
 * and the project are being worked out, then no access, a project that could not be read, none open.
 */
export function supplyGate({
  isAuthLoading,
  canView,
  project,
  permission,
  purpose,
  skeleton,
}: {
  isAuthLoading: boolean;
  canView: boolean;
  project: SupplyProject;
  /** Completes "You do not have permission to …". */
  permission: string;
  /** Completes "Choose a project to …". */
  purpose: string;
  skeleton: ReactNode;
}): ReactNode {
  if (isAuthLoading || project.isResolving) return skeleton;
  if (!canView) return <PmAccessDenied what={permission} />;
  if (project.failed) {
    return (
      <PmLoadError
        message="The project could not be opened. Check the internet, then try again."
        onRetry={project.retry}
      />
    );
  }
  if (project.notFound) return <PmSelectProject what={purpose} />;
  return null;
}

/** "Updated 14:32", for a screen whose figures were read at one moment and may have moved since. */
export function SupplyAsOf({ at, className }: { at: Date | null; className?: string }) {
  if (!at) return null;
  return (
    <span className={cn("text-xs text-muted-foreground", className)}>
      Updated{" "}
      <time dateTime={at.toISOString()} className="tabular-nums">
        {at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
      </time>
    </span>
  );
}
