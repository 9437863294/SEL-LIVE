"use client";

/**
 * Edit tower › Strings (the user, 2026-12-15, with a drawing: towers 12 → 15, then 15 to 16 and to 17,
 * each on to a bay — "from a single tower we can take to multiple tower … they both will connected
 * with the bay"): whether the structure is a tower or a bay, and where a tower's strings go — the
 * next structure on the line, as every tower does until told otherwise, or its own list, each span
 * with its length. A bay is the end of a line: strings finish on it and it takes no tower work.
 */

import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InfoTip } from "@/components/shared/info-tip";
import {
  compareTowers,
  isBay,
  towerLabel,
  type ProjectTower,
  type TowerSpanLink,
} from "@/lib/project-management-tower-progress";
import { parseTowerNumber } from "@/lib/project-management-tower-import";
import { Segmented } from "./settings-compact";

/** What the section edits, as typed. */
export interface TowerStringsValue {
  bay: boolean;
  /** "next": the next structure on the line; "own": the list below. */
  mode: "next" | "own";
  links: Array<{ towerId: string; length: string }>;
}

export function towerStringsValueOf(tower: ProjectTower): TowerStringsValue {
  return {
    bay: isBay(tower),
    mode: tower.spansTo ? "own" : "next",
    links: (tower.spansTo ?? []).map((link) => ({ towerId: link.towerId, length: link.lengthM ? String(link.lengthM) : "" })),
  };
}

/** The draft's `kind` and `spansTo` from the section, and its problems. */
export function towerStringsDraft(value: TowerStringsValue): {
  kind: "bay" | undefined;
  spansTo: TowerSpanLink[] | undefined;
  error?: string;
} {
  if (value.bay) return { kind: "bay", spansTo: undefined };
  if (value.mode === "next") return { kind: undefined, spansTo: undefined };
  const seen = new Set<string>();
  const spansTo: TowerSpanLink[] = [];
  for (const link of value.links) {
    if (!link.towerId) return { kind: undefined, spansTo: undefined, error: "Pick where each string goes, or remove the row." };
    if (seen.has(link.towerId)) return { kind: undefined, spansTo: undefined, error: "A structure is in the list twice." };
    seen.add(link.towerId);
    const length = parseTowerNumber(link.length);
    if (length === null || (typeof length === "number" && length < 0)) {
      return { kind: undefined, spansTo: undefined, error: "A span length must be a number of metres." };
    }
    spansTo.push(typeof length === "number" && length > 0 ? { towerId: link.towerId, lengthM: length } : { towerId: link.towerId });
  }
  return { kind: undefined, spansTo };
}

export function TowerStringsSection({
  tower,
  towers,
  value,
  onChange,
  disabled,
  error,
}: {
  tower: ProjectTower;
  towers: readonly ProjectTower[];
  value: TowerStringsValue;
  onChange: (value: TowerStringsValue) => void;
  disabled: boolean;
  error?: string;
}) {
  const line = [...towers].sort(compareTowers);
  const index = line.findIndex((entry) => entry.id === tower.id);
  const next = index >= 0 ? line[index + 1] : undefined;
  const others = line.filter((entry) => entry.id !== tower.id);
  const name = (entry: ProjectTower) => `${towerLabel(entry)}${isBay(entry) ? " (bay)" : ""}`;
  const set = (patch: Partial<TowerStringsValue>) => onChange({ ...value, ...patch });
  const setLink = (position: number, patch: Partial<TowerStringsValue["links"][number]>) =>
    set({ links: value.links.map((link, at) => (at === position ? { ...link, ...patch } : link)) });

  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-bold">Strings</h2>
          <InfoTip label="About strings">
            Where this tower&apos;s conductor and earth wire go. Every tower strings to the next one on
            the line until you give it a list of its own — a tower stringing to two (15 to 16 and to
            17), or to a bay. Each span is strung and recorded on its own; the first in the list is its
            main span, and progress recorded before it had a list stays with that one. A bay is where a
            line ends: strings finish on it and it takes no tower work.
          </InfoTip>
        </div>
        <Segmented
          label="Structure"
          value={value.bay ? "bay" : "tower"}
          disabled={disabled}
          onChange={(kind) => set({ bay: kind === "bay" })}
          options={[
            { value: "tower", label: "Tower" },
            { value: "bay", label: "Bay" },
          ]}
        />
      </div>

      <div className="space-y-3 p-4 sm:p-5">
        {value.bay ? (
          <p className="text-sm text-muted-foreground">
            A bay: strings finish here. It takes no survey, foundation or erection, and is not counted as
            a tower.
          </p>
        ) : value.mode === "next" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              Strings to the next on the line:{" "}
              <strong>{next ? name(next) : "none — it is the last on the line"}</strong>
              {next && tower.spanToNextM ? <span className="text-muted-foreground"> · {tower.spanToNextM} m</span> : null}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() =>
                set({
                  mode: "own",
                  links: next ? [{ towerId: next.id, length: tower.spanToNextM ? String(tower.spanToNextM) : "" }] : [{ towerId: "", length: "" }],
                })
              }
            >
              Set where they go
            </Button>
          </div>
        ) : (
          <>
            <div className="min-w-0 overflow-x-auto rounded-md border">
              <table className="w-full min-w-[420px] border-collapse text-sm">
                <thead className="bg-muted/50">
                  <tr className="text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="w-10 px-2.5 py-1.5 text-center">
                      #
                    </th>
                    <th scope="col" className="px-2.5 py-1.5">
                      Strings to
                    </th>
                    <th scope="col" className="w-36 px-2.5 py-1.5">
                      Span (m)
                    </th>
                    <th scope="col" className="w-12 px-2.5 py-1.5">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {value.links.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-2.5 py-3 text-center text-xs italic text-muted-foreground">
                        Strings to nothing — the end of a branch.
                      </td>
                    </tr>
                  ) : (
                    value.links.map((link, position) => (
                      <tr key={position} className="border-t border-border/60">
                        <td className="px-2.5 py-1.5 text-center text-xs font-bold tabular-nums text-muted-foreground">
                          {position + 1}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <Select
                            value={link.towerId}
                            disabled={disabled}
                            onValueChange={(towerId) => setLink(position, { towerId })}
                          >
                            <SelectTrigger className="h-9 text-left" aria-label={`String ${position + 1} goes to`}>
                              <SelectValue placeholder="Pick a tower or bay" />
                            </SelectTrigger>
                            <SelectContent>
                              {others.map((entry) => (
                                <SelectItem key={entry.id} value={entry.id}>
                                  <span className="block truncate">{name(entry)}</span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-2.5 py-1.5">
                          <Input
                            value={link.length}
                            disabled={disabled}
                            inputMode="decimal"
                            maxLength={12}
                            placeholder="e.g. 320"
                            aria-label={`Span ${position + 1} length in metres`}
                            onChange={(event) => setLink(position, { length: event.target.value })}
                            className="h-9 tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-center">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9"
                            disabled={disabled}
                            aria-label={`Remove string ${position + 1}`}
                            onClick={() => set({ links: value.links.filter((_, at) => at !== position) })}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => set({ links: [...value.links, { towerId: "", length: "" }] })}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Add another
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => set({ mode: "next", links: [] })}
              >
                Back to the next on the line
              </Button>
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </>
        )}
      </div>
    </section>
  );
}
