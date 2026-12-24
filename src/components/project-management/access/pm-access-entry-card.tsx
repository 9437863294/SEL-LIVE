"use client";

/**
 * One access entry on Settings › Access › person: where it applies (All projects, or a chosen list)
 * and the Project Management rights it gives there.
 *
 * The rights are grouped the way the catalogue groups the module's screens. Each group folds,
 * showing how many of its rights are ticked, so a long list reads as a few short ones; each right is
 * a toggle chip. Rights the entry still holds but the module no longer has are listed on their own:
 * they have no chip, and the entry cannot be saved until they are taken off.
 *
 * Props-only: the page owns the entries and the save.
 */

import { useMemo, useState } from "react";
import { Check, ChevronDown, Globe, ListChecks, Trash2, X } from "lucide-react";
import { SettingsFieldError } from "@/components/project-management/settings-form-kit";
import type { PmAccessProject } from "@/components/project-management/access/use-pm-access";
import { SearchInput } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { PermissionMap } from "@/lib/access-control";
import {
  countPairs,
  isAppWideOnly,
  type PmAccessEntry,
  type PmAccessGroup,
} from "@/lib/project-management-access";
import {
  accessProjectName,
  unusedRights,
  withoutRights,
  type AccessProblem,
  type ProjectNames,
} from "@/lib/project-management-settings-access";
import { cn } from "@/lib/utils";

/** The "can see it" actions, for the View only shortcut. */
const VIEW_ACTIONS = new Set(["View", "View Module"]);

/** Drop the rights a chosen-projects entry cannot carry. */
function withoutAppWideOnly(permissions: PermissionMap): PermissionMap {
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

/** Where the page scrolls to when something in an entry has to be put right first. */
export const accessPartId = (entryId: string, part: AccessProblem["part"]) => `access-${entryId}-${part}`;

const PART = "scroll-mt-24 space-y-3 focus:outline-none";
/** Full size under a thumb, as low as its text under a mouse. */
const CHIP =
  "inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7 sm:px-2.5";

export function PmAccessEntryCard({
  index,
  entry,
  catalogue,
  projects,
  projectNames,
  takenBy,
  allTaken,
  readOnly,
  problems,
  onChange,
  onRemove,
}: {
  index: number;
  entry: PmAccessEntry;
  catalogue: PmAccessGroup[];
  projects: PmAccessProject[];
  projectNames: ProjectNames;
  /** Projects already in another of this person's entries, and that entry's number. */
  takenBy: ReadonlyMap<string, number>;
  /** Another entry is already All projects. */
  allTaken: boolean;
  readOnly: boolean;
  /** What stands in the way of saving; empty until somebody has tried to. */
  problems: readonly AccessProblem[];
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

  const nameOf = (id: string) => accessProjectName(projectNames, id);
  const offeredProjects = useMemo(() => {
    const words = projectQuery.toLowerCase().split(/\s+/).filter(Boolean);
    return projects.filter((project) => words.every((word) => project.name.toLowerCase().includes(word)));
  }, [projects, projectQuery]);
  const unused = unusedRights(entry, catalogue);
  const problemOf = (part: AccessProblem["part"]) => problems.find((problem) => problem.part === part)?.message;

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
      ? "Chosen projects"
      : entry.projectIds.length === 1
        ? nameOf(entry.projectIds[0])
        : `${entry.projectIds.length} projects`
    : "All projects";
  const Icon = isProjects ? ListChecks : Globe;

  return (
    <section
      aria-label={`Entry ${index + 1}: ${title}`}
      className="rounded-2xl border border-border/60 bg-card shadow-sm"
    >
      <header className="flex items-center gap-3 border-b border-border/60 px-4 py-3 sm:px-5">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700"
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">Entry {index + 1}</p>
          <h2 className="truncate text-[15px] font-semibold tracking-tight" title={title}>
            {title}
          </h2>
        </div>
        <span className="shrink-0 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-violet-700">
          {rights} {rights === 1 ? "right" : "rights"}
        </span>
        {readOnly ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemove}
            className="h-9 shrink-0 px-2.5 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
            aria-label={`Remove entry ${index + 1}, ${title}`}
          >
            <Trash2 className="h-4 w-4 sm:mr-1.5" aria-hidden="true" />
            <span className="hidden sm:inline">Remove</span>
          </Button>
        )}
      </header>

      <div className="space-y-5 p-4 sm:p-5">
        {/* ── Where ───────────────────────────────────────────────────────────────────── */}
        <div id={accessPartId(entry.id, "projects")} tabIndex={-1} className={PART}>
          <div className="flex items-center gap-2">
            <h3 id={`where-${entry.id}`} className="text-sm font-semibold">
              Where
            </h3>
            <InfoTip label="About where an entry applies" className="-m-2 h-9 w-9">
              All projects covers every project, including ones added later. Chosen projects covers only those picked.
              For different rights on another project, add a second entry for it.
            </InfoTip>
          </div>
          <RadioGroup
            value={entry.scope}
            onValueChange={(scope) => setScope(scope === "all" ? "all" : "projects")}
            aria-labelledby={`where-${entry.id}`}
            disabled={readOnly}
            className="grid-cols-1 sm:w-[26rem] sm:grid-cols-2"
          >
            {(
              [
                { scope: "all", label: "All projects", isTaken: allTaken && isProjects },
                { scope: "projects", label: "Chosen projects", isTaken: false },
              ] as const
            ).map(({ scope, label, isTaken }) => (
              <label
                key={scope}
                className={cn(
                  "flex min-h-10 items-center gap-2.5 rounded-xl border px-3 py-1.5 text-sm font-medium",
                  entry.scope === scope ? "border-violet-200 bg-violet-50 text-violet-900" : "border-border/70",
                  readOnly || isTaken ? "cursor-not-allowed" : "cursor-pointer",
                )}
              >
                <RadioGroupItem value={scope} disabled={isTaken} />
                <span className={cn("min-w-0", isTaken && "text-muted-foreground")}>
                  {label}
                  {isTaken ? <span className="block text-xs">Another entry has them</span> : null}
                </span>
              </label>
            ))}
          </RadioGroup>

          {isProjects && entry.projectIds.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Chosen projects">
              {entry.projectIds.map((id) => (
                <li
                  key={id}
                  className="inline-flex min-h-9 max-w-full items-center rounded-full border border-violet-200 bg-violet-50 text-xs font-semibold text-violet-900 sm:min-h-7"
                >
                  <span className={cn("truncate pl-3", readOnly && "pr-3")} title={nameOf(id)}>
                    {nameOf(id)}
                  </span>
                  {readOnly ? null : (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({ ...entry, projectIds: entry.projectIds.filter((other) => other !== id) })
                      }
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-7 sm:w-7"
                      aria-label={`Remove ${nameOf(id)}`}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {problemOf("projects") ? <SettingsFieldError>{problemOf("projects")}</SettingsFieldError> : null}

          {isProjects && !readOnly ? (
            <div className="rounded-xl border border-border/60">
              <div className="p-2">
                <SearchInput value={projectQuery} onChange={setProjectQuery} placeholder="Find a project" />
              </div>
              <div
                role="group"
                aria-label="Projects to choose from"
                className="grid max-h-56 grid-cols-1 gap-x-2 overflow-y-auto border-t border-border/60 p-1.5 sm:grid-cols-2"
              >
                {offeredProjects.map((project) => {
                  const taken = takenBy.get(project.id);
                  return (
                    <label
                      key={project.id}
                      className={cn(
                        "flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 text-sm",
                        taken ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer hover:bg-muted/60",
                      )}
                    >
                      <Checkbox
                        checked={chosen.has(project.id)}
                        disabled={Boolean(taken)}
                        onCheckedChange={(checked) =>
                          onChange({
                            ...entry,
                            projectIds: checked
                              ? [...entry.projectIds, project.id]
                              : entry.projectIds.filter((id) => id !== project.id),
                          })
                        }
                      />
                      <span className="min-w-0 truncate" title={project.name}>
                        {project.name}
                      </span>
                      {taken || !project.active ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {taken ? `in entry ${taken}` : "not active"}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
                {offeredProjects.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-muted-foreground">
                    {projects.length ? "No project matches." : "There are no projects in this module yet."}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* ── What they can do ────────────────────────────────────────────────────────── */}
        <div id={accessPartId(entry.id, "rights")} tabIndex={-1} className={PART}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex flex-1 items-center gap-2">
              <h3 className="whitespace-nowrap text-sm font-semibold">What they can do</h3>
              {isProjects ? (
                <InfoTip label="About the faded rights" className="-m-2 h-9 w-9">
                  Faded rights work on every project at once: the client list, the module&apos;s projects and settings,
                  and the approval workflows. They can only be given on an entry for all projects.
                </InfoTip>
              ) : null}
            </div>
            {readOnly ? null : (
              // On a phone these three stand under the heading, with Open all beside it.
              <div className="order-3 flex w-full flex-wrap gap-1.5 sm:order-none sm:w-auto">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9"
                  title="Tick only the rights to look at each screen"
                  onClick={() => preset((action) => VIEW_ACTIONS.has(action))}
                >
                  View only
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9"
                  title="Tick every right"
                  onClick={() => preset(() => true)}
                >
                  Everything
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9"
                  title="Take every tick off"
                  onClick={() => setPermissions({})}
                >
                  Clear
                </Button>
              </div>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => setOpenGroups(allOpen ? new Set() : new Set(catalogue.map((group) => group.key)))}
            >
              {allOpen ? "Close all" : "Open all"}
            </Button>
          </div>
          {problemOf("rights") ? <SettingsFieldError>{problemOf("rights")}</SettingsFieldError> : null}

          {unused.length ? (
            <div
              id={accessPartId(entry.id, "unused")}
              tabIndex={-1}
              className="scroll-mt-24 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 focus:outline-none"
            >
              <p>
                {unused.length === 1 ? "This right is" : "These rights are"} no longer used in Project Management and{" "}
                {unused.length === 1 ? "does" : "do"} nothing.
                {readOnly ? "" : ` Remove ${unused.length === 1 ? "it" : "them"} before you save anything else here.`}
              </p>
              <ul className="space-y-0.5">
                {unused.map(({ resource, action, screen }) => (
                  <li key={`${resource}:${action}`} className="[overflow-wrap:anywhere]">
                    {screen}: <b>{action}</b>
                  </li>
                ))}
              </ul>
              {problemOf("unused") ? <SettingsFieldError>{problemOf("unused")}</SettingsFieldError> : null}
              {readOnly ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 bg-card"
                  onClick={() => setPermissions(withoutRights(entry.permissions, unused))}
                >
                  Remove {unused.length === 1 ? "it" : "them"}
                </Button>
              )}
            </div>
          ) : null}

          <div className="space-y-2">
            {catalogue.map((group) => {
              const open = openGroups.has(group.key);
              const total = group.resources.reduce(
                (sum, resource) => sum + offeredFor(resource.resource, resource.actions).length,
                0,
              );
              const ticked = group.resources.reduce(
                (sum, resource) =>
                  sum +
                  resource.actions.filter((action) => entry.permissions[resource.resource]?.includes(action)).length,
                0,
              );
              return (
                <div key={group.key} className="overflow-hidden rounded-xl border border-border/60">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={open}
                    className="flex min-h-11 w-full items-center gap-3 bg-muted/40 px-3.5 py-2 text-left transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{group.title}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                        ticked ? "bg-violet-50 text-violet-700" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {total || ticked ? `${ticked} of ${total}` : "All projects only"}
                    </span>
                    <ChevronDown
                      className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
                      aria-hidden="true"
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
                            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-3.5 py-3 md:grid-cols-[13rem_minmax(0,1fr)_auto]"
                          >
                            <span className="text-sm font-medium">{resource.label}</span>
                            <div
                              role="group"
                              aria-label={resource.label}
                              // Under the name on a phone, with All beside the name; between the two on a desktop.
                              className="col-span-2 row-start-2 flex flex-wrap gap-1.5 md:col-span-1 md:col-start-2 md:row-start-1"
                            >
                              {resource.actions.map((action) => {
                                const blocked = isProjects && isAppWideOnly(resource.resource, action);
                                const on = held.has(action);
                                return (
                                  <button
                                    key={action}
                                    type="button"
                                    aria-pressed={on}
                                    // One that is on where it cannot work can still be taken off.
                                    disabled={readOnly || (blocked && !on)}
                                    title={blocked ? "Only on an entry for all projects" : undefined}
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
                                      CHIP,
                                      on
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-border bg-card text-foreground hover:border-primary hover:text-primary",
                                      blocked &&
                                        !on &&
                                        "cursor-not-allowed border-dashed opacity-40 hover:border-border hover:text-foreground",
                                      readOnly && "cursor-default",
                                      readOnly && !on && "opacity-50 hover:border-border hover:text-foreground",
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
                                onClick={() =>
                                  setPermissions(
                                    setActions(entry.permissions, resource.resource, allOn ? [] : offered),
                                  )
                                }
                                className="col-start-2 row-start-1 inline-flex min-h-9 min-w-9 items-center justify-end justify-self-end rounded-md px-1 text-xs font-semibold text-violet-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7 md:col-start-3"
                                aria-label={`${allOn ? "Untick" : "Tick"} every right on ${resource.label}`}
                              >
                                {allOn ? "None" : "All"}
                              </button>
                            ) : null}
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
