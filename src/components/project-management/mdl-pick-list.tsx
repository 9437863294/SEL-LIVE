"use client";

/**
 * Ticking some of a long list inside a form: a search, one filter, "all that match", and pages. What
 * is ticked stays ticked whatever the search leaves in view, and can be looked over on its own.
 */

import { useMemo, useState, type ReactNode } from "react";
import { ListChecks, SearchX } from "lucide-react";
import { filterOptions, MdlFilterSelect } from "@/components/project-management/mdl-form-kit";
import { number, plural } from "@/components/project-management/mdl-list-parts";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { collator, hasWords } from "@/lib/project-management-mdl-register";
import { cn } from "@/lib/utils";

export interface PickRow {
  id: string;
  /** What a search looks in. */
  words: string;
}

export interface PickColumn<T> {
  header: string;
  /** "" for nothing: a dash on a desktop, left out on a phone. */
  cell: (row: T) => ReactNode;
  /** Its heading is said before the value on a phone, where there are no headings. */
  isNamed?: boolean;
  /** For the heading and the cells. */
  className?: string;
}

/** The name of a row: on a phone it leads, on a line of its own. */
export const PICK_NAME = "max-sm:order-first max-sm:w-full font-medium";

export function MdlPickList<T extends PickRow>({
  noun,
  placeholder,
  rows,
  chosen,
  onChoose,
  columns,
  gridClassName,
  filter,
  disabled = false,
}: {
  /** What one row is: "drawing". */
  noun: string;
  placeholder: string;
  rows: readonly T[];
  chosen: ReadonlySet<string>;
  onChoose: (ids: string[], isChosen: boolean) => void;
  columns: readonly PickColumn<T>[];
  /** The columns from `sm`, the tick box's first: `sm:grid sm:grid-cols-[…]`. */
  gridClassName: string;
  /** Beside the search: a choice of the values the rows have. */
  filter?: { label: string; of: (row: T) => string };
  disabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [filtered, setFiltered] = useState("");
  const [wantsChosen, setWantsChosen] = useState(false);

  const total = rows.filter((row) => chosen.has(row.id)).length;
  const isChosenOnly = wantsChosen && total > 0;
  const options = useMemo(
    () => (filter ? [...new Set(rows.map(filter.of).filter(Boolean))].sort(collator.compare) : []),
    [rows, filter],
  );
  const matches = rows.filter(
    (row) =>
      (!isChosenOnly || chosen.has(row.id)) &&
      (!filtered || filter?.of(row) === filtered) &&
      hasWords(row.words, search),
  );
  const paging = usePaging(matches);
  const matchesChosen = matches.filter((row) => chosen.has(row.id)).length;
  const isNarrowed = matches.length < rows.length;

  const ask = (change: () => void) => {
    change();
    paging.pager.onPage(1);
  };
  const clear = () =>
    ask(() => {
      setSearch("");
      setFiltered("");
      setWantsChosen(false);
    });

  return (
    <div className="space-y-2">
      <FilterBar
        search={{ value: search, onChange: (value) => ask(() => setSearch(value)), placeholder, label: `Search the ${noun}s` }}
        activeCount={filtered ? 1 : 0}
        onClear={clear}
      >
        {filter && options.length > 1 ? (
          <MdlFilterSelect
            label={filter.label}
            value={filtered}
            options={filterOptions(options)}
            onChange={(value) => ask(() => setFiltered(value))}
          />
        ) : null}
      </FilterBar>

      {matches.length ? (
        <div className="rounded-xl border border-border/60">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/60 px-3 py-1.5 text-xs font-semibold text-muted-foreground">
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-foreground">
              <Checkbox
                disabled={disabled}
                checked={matchesChosen === matches.length ? true : matchesChosen > 0 ? "indeterminate" : false}
                onCheckedChange={(state) => onChoose(matches.map(({ id }) => id), state === true)}
              />
              {isNarrowed ? "All that match:" : "All"} {plural(matches.length, noun)}
            </label>
            <Button
              type="button"
              size="sm"
              variant={isChosenOnly ? "secondary" : "ghost"}
              aria-pressed={isChosenOnly}
              disabled={!total}
              className="hr-inline-action ml-auto h-9"
              onClick={() => ask(() => setWantsChosen(!isChosenOnly))}
            >
              <ListChecks className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Only the {number(total)} chosen
            </Button>
          </div>

          <div
            className={cn("hidden border-b px-3 py-2 text-xs font-semibold text-muted-foreground", gridClassName)}
            aria-hidden="true"
          >
            <span />
            {columns.map((column) => (
              <span key={column.header} className={cn("min-w-0", column.className)}>
                {column.header}
              </span>
            ))}
          </div>
          <ul className="divide-y">
            {paging.rows.map((row) => {
              const isChosen = chosen.has(row.id);
              return (
                <li key={row.id}>
                  {/* On a phone the name leads and the rest follows under it; from `sm` the wrapper
                      dissolves and each value is a column. */}
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5 text-sm sm:min-h-10 sm:py-2",
                      gridClassName,
                      isChosen ? "bg-violet-50" : "hover:bg-muted/50",
                    )}
                  >
                    <Checkbox
                      className="mt-0.5 sm:mt-0"
                      disabled={disabled}
                      checked={isChosen}
                      onCheckedChange={(state) => onChoose([row.id], state === true)}
                    />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 sm:contents">
                      {columns.map((column) => {
                        const value = column.cell(row);
                        return (
                          <span
                            key={column.header}
                            className={cn(
                              "min-w-0 [overflow-wrap:anywhere]",
                              column.className !== PICK_NAME && "max-sm:text-xs max-sm:text-muted-foreground",
                              !value && "text-muted-foreground max-sm:hidden",
                              column.className,
                            )}
                          >
                            {column.isNamed ? <span className="sm:hidden">{column.header} </span> : null}
                            {value || "—"}
                          </span>
                        );
                      })}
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
      ) : (
        <div className="rounded-xl border border-border/60">
          <PmEmptyState
            icon={SearchX}
            title={`No ${noun} matches`}
            description="Change the search or the filter."
            action={
              <Button type="button" variant="outline" onClick={clear}>
                Clear
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}
