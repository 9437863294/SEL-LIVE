"use client";

/**
 * Daily Progress › Settings › Columns — which columns each table and report shows, per project (the
 * user, 2026-12-16: "do for the complete module keep for the reports and table which column i want
 * to show or hide in the settings").
 *
 * Every table in `DPR_TABLES`, under its group, with a chip per column: pressed shows it, unpressed
 * hides it. A locked column (the row's name, a box the site types into) always shows. Find narrows
 * the list by table, screen or column. Props only: the Settings form holds the value and saves it.
 */

import { useMemo, useState } from "react";
import { Eye, EyeOff, Lock, RotateCcw, Search } from "lucide-react";
import {
  DPR_TABLE_GROUPS,
  DPR_TABLES,
  sanitizeDprHiddenColumns,
  type DprTableDef,
} from "@/lib/project-management-dpr-columns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function DprColumnSettings({
  value,
  onChange,
  disabled,
}: {
  /** Table id → hidden column ids. */
  value: Readonly<Record<string, readonly string[]>>;
  onChange: (next: Record<string, string[]>) => void;
  disabled?: boolean;
}) {
  const [find, setFind] = useState("");
  const needle = find.trim().toLowerCase();
  const shown = useMemo(
    () =>
      needle
        ? DPR_TABLES.filter((table) =>
            [table.label, table.where, table.group, ...table.columns.map((column) => column.label)].join("\n").toLowerCase().includes(needle),
          )
        : DPR_TABLES,
    [needle],
  );
  const hiddenTotal = Object.values(value).reduce((sum, ids) => sum + ids.length, 0);

  /** The value with one table's hidden columns replaced, as stored (`sanitizeDprHiddenColumns`). */
  const setTable = (table: DprTableDef, hidden: readonly string[]) =>
    onChange(sanitizeDprHiddenColumns({ ...value, [table.id]: [...hidden] }));
  const toggle = (table: DprTableDef, columnId: string) => {
    const current = new Set(value[table.id] ?? []);
    if (current.has(columnId)) current.delete(columnId);
    else current.add(columnId);
    setTable(table, [...current]);
  };

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3 sm:px-5">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Find a table or column"
            placeholder="Find a table, screen or column…"
            className="h-9 rounded-[11px] pl-9"
            value={find}
            onChange={(event) => setFind(event.target.value)}
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {hiddenTotal === 0 ? "Every column shows." : `${hiddenTotal} column${hiddenTotal === 1 ? "" : "s"} hidden.`}
        </span>
        {hiddenTotal > 0 ? (
          <Button type="button" size="sm" variant="outline" className="ml-auto h-8 rounded-lg text-xs" disabled={disabled} onClick={() => onChange({})}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Show every column
          </Button>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">No table or column matches “{find.trim()}”.</p>
      ) : (
        DPR_TABLE_GROUPS.map((group) => {
          const tables = shown.filter((table) => table.group === group);
          if (tables.length === 0) return null;
          return (
            <section key={group} aria-label={group} className="border-b border-border/60 last:border-b-0">
              <h3 className="bg-muted/40 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground sm:px-5">{group}</h3>
              <ul className="divide-y divide-border/60">
                {tables.map((table) => {
                  const hidden = new Set(value[table.id] ?? []);
                  const optional = table.columns.filter((column) => !column.locked);
                  const showing = table.columns.length - hidden.size;
                  return (
                    <li key={table.id} className="px-4 py-2.5 sm:px-5">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-bold">{table.label}</span>
                        <span className="text-xs text-muted-foreground">{table.where}</span>
                        <span className={cn("ml-auto text-xs tabular-nums", hidden.size > 0 ? "font-semibold text-amber-700" : "text-muted-foreground")}>
                          {showing} of {table.columns.length} shown
                        </span>
                        {hidden.size > 0 ? (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => setTable(table, [])}
                            className="text-xs font-semibold text-indigo-700 underline-offset-2 hover:underline disabled:opacity-60"
                          >
                            Show all
                          </button>
                        ) : null}
                      </div>
                      <div role="group" aria-label={`${table.label} (${table.where}): columns shown`} className="mt-1.5 flex flex-wrap gap-1.5">
                        {table.columns.map((column) => {
                          if (column.locked) {
                            return (
                              <span
                                key={column.id}
                                className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground"
                                title="Always shown"
                              >
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                {column.label}
                              </span>
                            );
                          }
                          const on = !hidden.has(column.id);
                          // The last optional column can be hidden too: the locked ones still name the rows.
                          return (
                            <button
                              key={column.id}
                              type="button"
                              aria-pressed={on}
                              disabled={disabled}
                              title={on ? `Shown — hide ${column.label}` : `Hidden — show ${column.label}`}
                              onClick={() => toggle(table, column.id)}
                              className={cn(
                                "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                                on
                                  ? "border-violet-200 bg-violet-50 text-violet-800"
                                  : "border-dashed border-border bg-card text-muted-foreground line-through",
                              )}
                            >
                              {on ? <Eye className="h-3 w-3" aria-hidden="true" /> : <EyeOff className="h-3 w-3" aria-hidden="true" />}
                              {column.label}
                            </button>
                          );
                        })}
                      </div>
                      {optional.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">Every column here always shows.</p> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
