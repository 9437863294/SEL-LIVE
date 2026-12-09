"use client";

/**
 * One access entry on Settings › Access › person: where it applies (All projects, or a chosen list)
 * and the Project Management rights it gives there.
 *
 * The rights are grouped the way the module is (Getting in, Planning, Procurement, Site execution,
 * Administration). Each group folds, showing how many of its rights are ticked, so a long list
 * reads as five short ones; each right is a toggle chip.
 *
 * Props-only: the page owns the entries and the save.
 */

import { useMemo, useState } from "react";
import { Check, ChevronDown, Globe, ListChecks, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/shared/info-tip";
import { cn } from "@/lib/utils";
import {
  countPairs,
  isAppWideOnly,
  type PmAccessEntry,
  type PmAccessGroup,
} from "@/lib/project-management-access";
import type { PermissionMap } from "@/lib/access-control";
import type { PmAccessProject } from "@/components/project-management/access/use-pm-access";

/** The "can see it" actions, for the View only shortcut. */
const VIEW_ACTIONS = new Set(["View", "View Module"]);

/** Drop the rights a chosen-projects entry cannot carry. */
export function withoutAppWideOnly(permissions: PermissionMap): PermissionMap {
  const out: PermissionMap = {};
  for (const [resource, actions] of Object.entries(permissions)) {
    const kept = actions.filter((action) => !isAppWideOnly(resource, action));
    if (kept.length) out[resource] = kept;
  }
  return out;
}

const setActions = (permissions: PermissionMap, resource: string, actions: string[]): PermissionMap => {
  const next = { ...permissions };
  if (actions.length) next[resource] = [...new Set(actions)].sort();
  else delete next[resource];
  return next;
};

const SECTION_LABEL = "text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground";

export function PmAccessEntryCard({
  index,
  entry,
  catalogue,
  projects,
  takenProjectIds,
  allTaken,
  readOnly,
  onChange,
  onRemove,
}: {
  index: number;
  entry: PmAccessEntry;
  catalogue: PmAccessGroup[];
  projects: PmAccessProject[];
  /** Projects already in another of this person's entries. */
  takenProjectIds: ReadonlySet<string>;
  /** Another entry is already All projects. */
  allTaken: boolean;
  readOnly: boolean;
  onChange: (entry: PmAccessEntry) => void;
  onRemove: () => void;
}) {
  const isProjects = entry.scope === "projects";
  const chosen = useMemo(() => new Set(entry.projectIds), [entry.projectIds]);
  const [projectQuery, setProjectQuery] = useState("");
  // Groups that already hold a right start open; a new entry opens its first group.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const ticked = catalogue
      .filter((group) => group.resources.some((resource) => (entry.permissions[resource.resource] ?? []).length))
      .map((group) => group.key);
    return new Set(ticked.length ? ticked : catalogue.slice(0, 1).map((group) => group.key));
  });

  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id;
  const offeredProjects = useMemo(() => {
    const needle = projectQuery.trim().toLowerCase();
    return projects
      .filter((project) => !takenProjectIds.has(project.id) || chosen.has(project.id))
      .filter((project) => (needle ? project.name.toLowerCase().includes(needle) : true));
  }, [projects, takenProjectIds, chosen, projectQuery]);

  /** The actions this entry may carry on a resource — all of them, or those that work per project. */
  const offeredFor = (resource: string, actions: readonly string[]) =>
    actions.filter((action) => !(isProjects && isAppWideOnly(resource, action)));

  const setScope = (scope: "all" | "projects") => {
    if (readOnly || scope === entry.scope || (scope === "all" && allTaken)) return;
    onChange({
      ...entry,
      scope,
      projectIds: scope === "all" ? [] : entry.projectIds,
      permissions: scope === "projects" ? withoutAppWideOnly(entry.permissions) : entry.permissions,
    });
  };
  const setPermissions = (permissions: PermissionMap) =>
    onChange({ ...entry, permissions: isProjects ? withoutAppWideOnly(permissions) : permissions });

  const preset = (pick: (action: string) => boolean) => {
    const permissions: PermissionMap = {};
    for (const group of catalogue) {
      for (const resource of group.resources) {
        const actions = offeredFor(resource.resource, resource.actions).filter(pick);
        if (actions.length) permissions[resource.resource] = actions;
      }
    }
    setPermissions(permissions);
    setOpenGroups(new Set(catalogue.map((group) => group.key)));
  };

  const toggleGroup = (key: string) =>
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allOpen = openGroups.size === catalogue.length;

  const rights = countPairs(entry.permissions);
  const title = isProjects
    ? entry.projectIds.length === 0
      ? "Choose projects"
      : entry.projectIds.length === 1
        ? projectName(entry.projectIds[0]!)
        : `${entry.projectIds.length} projects`
    : "All projects";

  return (
    <section className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      {/* ── Header ─────────────────────────────────────────────────────────────────────── */}
      <header className="flex items-center gap-3 border-b border-border/60 bg-muted/30 px-4 py-3">
        <span
          className="keep-light flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
          style={{
            backgroundImage: isProjects
              ? "linear-gradient(135deg, #60a5fa, #2563eb)"
              : "linear-gradient(135deg, #fcd34d, #d97706)",
          }}
          aria-hidden="true"
        >
          {isProjects ? <ListChecks className="h-5 w-5" /> : <Globe className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={SECTION_LABEL}>Entry {index + 1}</p>
          <h3 className="truncate text-[15px] font-bold tracking-tight">{title}</h3>
        </div>
        <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold tabular-nums text-primary">
          {rights} right{rights === 1 ? "" : "s"}
        </span>
        {!readOnly ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRemove}
            className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Remove entry ${index + 1}`}
          >
            <Trash2 className="h-4 w-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Remove</span>
          </Button>
        ) : null}
      </header>

      <div className="space-y-5 p-4">
        {/* ── Where ───────────────────────────────────────────────────────────────────── */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5">
            <span className={SECTION_LABEL}>Where</span>
            <InfoTip>
              All projects covers every project, including ones added later. Chosen projects cover only those
              picked. For different rights on another project, add a second entry for it.
            </InfoTip>
          </div>
          <div role="radiogroup" aria-label="Where" className="grid grid-cols-2 gap-2 sm:inline-grid sm:w-[24rem]">
            {(
              [
                { scope: "all", label: "All projects", icon: Globe, disabled: allTaken && entry.scope !== "all" },
                { scope: "projects", label: "Chosen projects", icon: ListChecks, disabled: false },
              ] as const
            ).map((option) => {
              const active = entry.scope === option.scope;
              return (
                <button
                  key={option.scope}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={readOnly || option.disabled}
                  title={option.disabled ? "Another entry already covers All projects" : undefined}
                  onClick={() => setScope(option.scope)}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                    active
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <option.icon className="h-4 w-4" />
                  {option.label}
                </button>
              );
            })}
          </div>

          {isProjects ? (
            <div className="space-y-2">
              {entry.projectIds.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {entry.projectIds.map((id) => (
                    <span
                      key={id}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/30 bg-primary/10 py-1 pl-3 pr-1 text-xs font-semibold text-primary"
                    >
                      <span className="truncate">{projectName(id)}</span>
                      {!readOnly ? (
                        <button
                          type="button"
                          onClick={() => onChange({ ...entry, projectIds: entry.projectIds.filter((other) => other !== id) })}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-primary/15"
                          aria-label={`Remove ${projectName(id)}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : null}
              {!readOnly ? (
                <div className="overflow-hidden rounded-xl border border-border/60">
                  <label className="relative block border-b border-border/60">
                    <span className="sr-only">Find a project</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={projectQuery}
                      onChange={(event) => setProjectQuery(event.target.value)}
                      placeholder="Find a project…"
                      className="h-10 rounded-none border-0 pl-9 focus-visible:ring-0"
                    />
                  </label>
                  <div className="grid max-h-52 grid-cols-1 gap-0.5 overflow-y-auto p-1.5 sm:grid-cols-2">
                    {offeredProjects.length === 0 ? (
                      <p className="px-2 py-3 text-xs text-muted-foreground">No project to choose.</p>
                    ) : (
                      offeredProjects.map((project) => (
                        <label
                          key={project.id}
                          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/60"
                        >
                          <Checkbox
                            checked={chosen.has(project.id)}
                            onCheckedChange={(checked) =>
                              onChange({
                                ...entry,
                                projectIds: checked
                                  ? [...entry.projectIds, project.id]
                                  : entry.projectIds.filter((id) => id !== project.id),
                              })
                            }
                          />
                          <span className="min-w-0 truncate">{project.name}</span>
                          {!project.active ? <span className="shrink-0 text-xs text-muted-foreground">inactive</span> : null}
                        </label>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* ── What they can do ────────────────────────────────────────────────────────── */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 items-center gap-1.5">
              <span className={SECTION_LABEL}>What they can do</span>
              {isProjects ? (
                <InfoTip>
                  Faded rights apply to every project at once (the client list, project mappings, module settings and
                  the approval workflows), so they can only be given on an All projects entry.
                </InfoTip>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {!readOnly ? (
                <>
                  <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => preset((action) => VIEW_ACTIONS.has(action))}>
                    View only
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => preset(() => true)}>
                    Everything
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setPermissions({})}>
                    Clear
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={() => setOpenGroups(allOpen ? new Set() : new Set(catalogue.map((group) => group.key)))}
              >
                {allOpen ? "Collapse all" : "Expand all"}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            {catalogue.map((group) => {
              const open = openGroups.has(group.key);
              const total = group.resources.reduce((sum, resource) => sum + offeredFor(resource.resource, resource.actions).length, 0);
              const ticked = group.resources.reduce((sum, resource) => sum + (entry.permissions[resource.resource] ?? []).length, 0);
              return (
                <div key={group.key} className="overflow-hidden rounded-xl border border-border/60">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={open}
                    className="flex w-full items-center gap-3 bg-muted/40 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{group.title}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums",
                        ticked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {ticked} / {total}
                    </span>
                    <ChevronDown
                      className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
                    />
                  </button>
                  {open ? (
                    <ul className="divide-y divide-border/50">
                      {group.resources.map((resource) => {
                        const held = new Set(entry.permissions[resource.resource] ?? []);
                        const offered = offeredFor(resource.resource, resource.actions);
                        const allOn = offered.length > 0 && offered.every((action) => held.has(action));
                        return (
                          <li
                            key={resource.resource}
                            className="grid grid-cols-1 gap-2 px-3.5 py-3 md:grid-cols-[13rem_minmax(0,1fr)_auto] md:items-center md:gap-4"
                          >
                            <span className="text-sm font-medium">{resource.label}</span>
                            <div className="flex flex-wrap gap-1.5">
                              {resource.actions.map((action) => {
                                const blocked = isProjects && isAppWideOnly(resource.resource, action);
                                const on = held.has(action);
                                return (
                                  <button
                                    key={action}
                                    type="button"
                                    aria-pressed={on}
                                    disabled={readOnly || blocked}
                                    title={blocked ? "Only on an All projects entry" : undefined}
                                    onClick={() =>
                                      setPermissions(
                                        setActions(
                                          entry.permissions,
                                          resource.resource,
                                          on ? [...held].filter((other) => other !== action) : [...held, action],
                                        ),
                                      )
                                    }
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      on
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-border bg-card text-foreground hover:border-primary hover:text-primary",
                                      blocked && "cursor-not-allowed border-dashed opacity-40 hover:border-border hover:text-foreground",
                                      readOnly && !blocked && "cursor-default",
                                    )}
                                  >
                                    {on ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                                    {action}
                                  </button>
                                );
                              })}
                            </div>
                            {!readOnly && offered.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => setPermissions(setActions(entry.permissions, resource.resource, allOn ? [] : offered))}
                                className="justify-self-start text-xs font-semibold text-primary hover:underline md:justify-self-end"
                              >
                                {allOn ? "None" : "All"}
                              </button>
                            ) : (
                              <span className="hidden md:block" />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
