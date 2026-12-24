"use client";

/**
 * Putting BOQ items on the drawing register: found by search and scope, ticked one by one or all that
 * match, and confirmed with their number, because each one then needs an approved drawing before it
 * can be released for manufacture.
 */

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ListPlus, SearchX } from "lucide-react";
import { useReturnFocus } from "@/components/project-management/mdl-form-kit";
import { PM_DIALOG, PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { saveFailure } from "@/lib/project-management-mdl-files";
import { setItemsOnRegister, type DrawingBoqItem, type DrawingProject } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

const ALL = "all";
/** Each one narrows the ones after it. */
const LEVELS = ["Scope 1", "Scope 2", "Category 1"] as const;
type Level = (typeof LEVELS)[number];
const NO_LEVELS: Record<Level, string> = { "Scope 1": ALL, "Scope 2": ALL, "Category 1": ALL };

const SORTS = [
  { key: "ERP SL NO", label: "ERP SL No" },
  { key: "BOQ SL No", label: "BOQ SL No" },
  { key: "Description", label: "Description" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

const COLUMNS = "sm:grid sm:grid-cols-[1.5rem_6rem_6rem_minmax(0,1fr)_9rem] sm:items-center sm:gap-x-3";

const text = (value: unknown) => String(value ?? "").trim();
const count = (total: number) => `${total.toLocaleString("en-IN")} item${total === 1 ? "" : "s"}`;

function AddItemsWindow({
  project,
  items,
  onAdded,
  onClose,
}: {
  project: DrawingProject;
  /** The BOQ items that are not on the register, in BOQ order. */
  items: DrawingBoqItem[];
  onAdded: (itemIds: string[]) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();
  const [search, setSearch] = useState("");
  const [levels, setLevels] = useState(NO_LEVELS);
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean } | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [isConfirming, setIsConfirming] = useState(false);

  const { options, matches } = useMemo(() => {
    const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
    let rows = items;
    const found = {} as Record<Level, string[]>;
    for (const level of LEVELS) {
      found[level] = [...new Set(rows.map((item) => text(item[level])).filter(Boolean))].sort(collator.compare);
      if (levels[level] !== ALL) rows = rows.filter((item) => text(item[level]) === levels[level]);
    }
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      rows = rows.filter((item) => {
        const hay = [item["BOQ SL No"], item["ERP SL NO"], item.Description, ...LEVELS.map((level) => item[level])]
          .map(text)
          .join(" ")
          .toLowerCase();
        return words.every((word) => hay.includes(word));
      });
    }
    if (sort) {
      const sign = sort.descending ? -1 : 1;
      rows = [...rows].sort((a, b) => collator.compare(text(a[sort.key]), text(b[sort.key])) * sign);
    }
    return { options: found, matches: rows };
  }, [items, levels, search, sort]);

  const paging = usePaging(matches, 100);
  const matchesChosen = matches.filter((item) => chosen.has(item.id)).length;
  const hiddenChosen = chosen.size - matchesChosen;
  const activeCount = LEVELS.filter((level) => levels[level] !== ALL).length;

  const setLevel = (level: Level, value: string) =>
    setLevels((current) => {
      const next = { ...current, [level]: value };
      // A narrower choice made under another scope may not exist under this one.
      for (const below of LEVELS.slice(LEVELS.indexOf(level) + 1)) next[below] = ALL;
      return next;
    });
  const choose = (ids: string[], isChosen: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (isChosen) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const clear = () => {
    setSearch("");
    setLevels(NO_LEVELS);
  };

  const add = async () => {
    const ids = items.filter((item) => chosen.has(item.id)).map((item) => item.id);
    let added: string[];
    try {
      added = await setItemsOnRegister(project.globalProjectId, ids, true);
    } catch (error) {
      console.error("Failed to add BOQ items to the drawing register:", error);
      toast({
        title: "The items were not added",
        description: saveFailure(error, "Check the internet, then try again. Your choice is still ticked."),
        variant: "destructive",
      });
      throw error;
    }
    const isAdded = new Set(added);
    const rows = items.filter((item) => isAdded.has(item.id));
    void log(
      "Add BOQ Items To Drawing Register",
      {
        project: project.projectName,
        items: rows.length,
        boqSlNos: rows.map((item) => text(item["BOQ SL No"]) || text(item.Description)).join(", ").slice(0, 1000),
        changes: { "On the drawing register": { from: "No", to: "Yes" } },
      },
      {
        recordId: rows.length === 1 ? rows[0].id : undefined,
        recordRef: rows.length === 1 ? text(rows[0]["BOQ SL No"]) || text(rows[0].Description) : count(rows.length),
        projectId: project.id,
        actionType: "UPDATE",
      },
    );
    onAdded(added);
    if (added.length < ids.length) {
      choose(added, false);
      toast({
        title: `Only ${added.length.toLocaleString("en-IN")} of ${count(ids.length)} were added`,
        description: "The connection dropped part of the way. The rest are still ticked: add them again.",
        variant: "destructive",
      });
      return;
    }
    toast({ title: `${count(added.length)} added to the register` });
    onClose();
  };

  return (
    <>
      <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-4xl")} onCloseAutoFocus={returnFocus}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Add BOQ items</DialogTitle>
          <DialogDescription>{project.projectName}</DialogDescription>
        </DialogHeader>

        {/* The space at the top is for the search box's focus ring, which the scrolling part would cut. */}
        <div className={cn(PM_DIALOG.bodyScroll, "flex flex-col gap-3 space-y-0 sm:-mt-1 sm:pt-1")}>
          <FilterBar
            search={{
              value: search,
              onChange: setSearch,
              placeholder: "SL No, description or scope",
              label: "Search BOQ items",
            }}
            activeCount={activeCount}
            onClear={clear}
          >
            {LEVELS.filter((level) => options[level].length > 0).map((level) => (
              <Select key={level} value={levels[level]} onValueChange={(value) => setLevel(level, value)}>
                <SelectTrigger aria-label={level} className="text-left sm:max-w-[14rem]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{level}: all</SelectItem>
                  {options[level].map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
          </FilterBar>

          {matches.length ? (
            <div className="rounded-xl border border-border/60">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/60 px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-foreground">
                  <Checkbox
                    checked={matchesChosen === matches.length ? true : matchesChosen > 0 ? "indeterminate" : false}
                    onCheckedChange={(state) => choose(matches.map((item) => item.id), state === true)}
                  />
                  {matches.length === items.length ? "All" : "All that match:"} {count(matches.length)}
                </label>
                <span className="flex flex-wrap items-center gap-x-1 sm:ml-auto">
                  <span className="mr-1">Sort by</span>
                  {SORTS.map(({ key, label }) => {
                    const isActive = sort?.key === key;
                    const Arrow = isActive && sort?.descending ? ArrowDown : ArrowUp;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setSort({ key, descending: isActive && !sort?.descending })}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-1 rounded-md px-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          isActive && "text-foreground",
                        )}
                      >
                        {label}
                        {isActive ? (
                          <>
                            <Arrow className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">{sort?.descending ? "largest first" : "smallest first"}</span>
                          </>
                        ) : null}
                      </button>
                    );
                  })}
                </span>
              </div>

              <div className={cn("hidden border-b px-3 py-2 text-xs font-semibold text-muted-foreground", COLUMNS)} aria-hidden="true">
                <span />
                <span>ERP SL No</span>
                <span>BOQ SL No</span>
                <span>Description</span>
                <span>Scope 1</span>
              </div>
              <ul className="divide-y">
                {paging.rows.map((item) => {
                  const isChosen = chosen.has(item.id);
                  return (
                    <li key={item.id}>
                      {/* On a phone the description leads and the numbers follow under it; from `sm` the
                          wrapper dissolves and each value is a column. */}
                      <label
                        className={cn(
                          "flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5 text-sm sm:min-h-10 sm:py-2",
                          COLUMNS,
                          isChosen ? "bg-violet-50" : "hover:bg-muted/50",
                        )}
                      >
                        <Checkbox
                          className="mt-0.5 sm:mt-0"
                          checked={isChosen}
                          onCheckedChange={(state) => choose([item.id], state === true)}
                        />
                        <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5 sm:contents">
                          <span className="tabular-nums max-sm:text-xs max-sm:text-muted-foreground">
                            <span className="sm:hidden">ERP </span>
                            {text(item["ERP SL NO"]) || "—"}
                          </span>
                          <span className="tabular-nums max-sm:text-xs max-sm:text-muted-foreground">
                            <span className="sm:hidden">BOQ </span>
                            {text(item["BOQ SL No"]) || "—"}
                          </span>
                          <span className="min-w-0 [overflow-wrap:anywhere] max-sm:order-first max-sm:w-full max-sm:font-medium">
                            {text(item.Description) || "Untitled item"}
                          </span>
                          <span className="min-w-0 truncate max-sm:text-xs max-sm:text-muted-foreground" title={text(item["Scope 1"])}>
                            {text(item["Scope 1"]) || "—"}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {matches.length > paging.rows.length ? (
                <div className="border-t px-3 py-2">
                  <Pager {...paging.pager} />
                </div>
              ) : null}
            </div>
          ) : items.length ? (
            <PmEmptyState
              icon={SearchX}
              title="No BOQ item matches"
              description="Change the search or the scope."
              action={
                <Button variant="outline" onClick={clear}>
                  Clear
                </Button>
              }
            />
          ) : (
            <PmEmptyState
              icon={ListPlus}
              title="Every BOQ item is on the register"
              description="Items added to the BOQ later will be listed here."
            />
          )}
        </div>

        <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center")}>
          <span className="flex items-center gap-1.5 text-sm max-sm:col-span-2 sm:mr-auto" role="status">
            <b className="tabular-nums">{count(chosen.size)}</b> chosen
            {hiddenChosen ? `, ${hiddenChosen.toLocaleString("en-IN")} not in the list above` : ""}
            {chosen.size ? (
              <Button type="button" variant="ghost" size="sm" className="hr-inline-action h-8" onClick={() => setChosen(new Set())}>
                Untick all
              </Button>
            ) : (
              <InfoTip label="About adding items" className="hr-inline-action">
                An item on the register has its drawings tracked, and needs them approved before Manufacturing Clearance.
                Nothing else about the BOQ item changes.
              </InfoTip>
            )}
          </span>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!chosen.size} onClick={() => setIsConfirming(true)}>
            <ListPlus className="mr-2 h-4 w-4" aria-hidden="true" />
            Add {chosen.size ? chosen.size.toLocaleString("en-IN") : ""} to register
          </Button>
        </DialogFooter>
      </DialogContent>

      <ConfirmDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={`Add ${count(chosen.size)} to the drawing register?`}
        description={`${chosen.size === 1 ? "It" : "Each of them"} will need an approved drawing before Manufacturing Clearance can be given. You can take an item off the register again at any time.`}
        confirmLabel={`Add ${count(chosen.size)}`}
        onConfirm={add}
      />
    </>
  );
}

export function MdlAddItemsDialog({
  open,
  onClose,
  ...rest
}: {
  open: boolean;
  project: DrawingProject;
  items: DrawingBoqItem[];
  onAdded: (itemIds: string[]) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <AddItemsWindow onClose={onClose} {...rest} /> : null}
    </Dialog>
  );
}
