"use client";

/**
 * Project Management › Settings › Access — who has which Project Management rights, and on which
 * projects. Opening a person edits them on their own page (`./person`).
 *
 * Reads go through `/api/project-management/access`, which checks Access › View app-wide; see
 * `src/lib/project-management-access-server.ts`.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { KeyRound, Plus, Search, ShieldAlert } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { HERO_PRIMARY_BUTTON, HeroBand } from "@/components/project-management/hero-band";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { useInsideLink } from "@/components/shared/data-list";
import {
  pmAccessPersonHref,
  usePmAccess,
  type PmAccessProject,
} from "@/components/project-management/access/use-pm-access";
import { PM_ACCESS_RESOURCE, countPairs } from "@/lib/project-management-access";
import type { PmAccessPerson } from "@/lib/project-management-access-server";

const ALL = "__all__";
const CRUMBS = [
  { label: "Project Management", href: "/project-management" },
  { label: "Settings", href: "/project-management/settings" },
];
type Show = "with-access" | "everyone";

const projectSummary = (person: PmAccessPerson, names: Map<string, string>) => {
  if (person.entries.some((entry) => entry.scope === "all")) return "All projects";
  const ids = [...new Set(person.entries.flatMap((entry) => entry.projectIds))];
  if (!ids.length) return "—";
  if (ids.length <= 2) return ids.map((id) => names.get(id) ?? id).join(", ");
  return `${ids.length} projects`;
};

const rightsCount = (person: PmAccessPerson) =>
  person.entries.reduce((total, entry) => total + countPairs(entry.permissions), 0);

/** Whether the person can do anything in Project Management on this project (or anywhere). */
const reaches = (person: PmAccessPerson, projectId: string | null) => {
  if (!projectId) return person.entries.length > 0 || person.inherited.length > 0;
  return (
    person.entries.some((entry) => entry.scope === "all" || entry.projectIds.includes(projectId)) ||
    person.inherited.some((right) => !right.projectId || right.projectId === projectId)
  );
};

/**
 * The person's name, linking to their page on a desktop row. On a phone the whole card is
 * already that link, and a link inside a link is invalid HTML (a hydration error), so there it is
 * plain text.
 */
function PersonName({ userId, name }: { userId: string; name: string }) {
  const insideLink = useInsideLink();
  if (insideLink) return <span className="font-medium">{name}</span>;
  return (
    <Link href={pmAccessPersonHref(userId)} className="font-medium hover:underline">
      {name}
    </Link>
  );
}

export default function PmAccessRegisterPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const canView = !isAuthLoading && (can("View", PM_ACCESS_RESOURCE) || can("Manage", PM_ACCESS_RESOURCE));
  const { register, projects, error, isLoading } = usePmAccess(canView);

  const [query, setQuery] = useState("");
  const [projectId, setProjectId] = useState(ALL);
  const [show, setShow] = useState<Show>("with-access");

  const names = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const scope = projectId === ALL ? null : projectId;
    return (register?.people ?? [])
      .filter((person) => (show === "everyone" && !scope ? true : reaches(person, scope)))
      .filter((person) =>
        needle
          ? `${person.name} ${person.email} ${person.designation} ${person.department}`.toLowerCase().includes(needle)
          : true,
      )
      .map((person) => ({ ...person, id: person.userId }));
  }, [register, query, projectId, show]);

  if (isAuthLoading || (canView && isLoading)) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </main>
    );
  }

  if (!canView) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <HeroBand band="amber" back={back} icon={KeyRound} crumbs={CRUMBS} title="Access" />
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to see who has Project Management access.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </main>
    );
  }

  const columns: Array<PmListColumn<(typeof rows)[number]>> = [
    {
      header: "Person",
      mobile: "title",
      cell: (person) => <PersonName userId={person.userId} name={person.name} />,
    },
    { header: "Email", mobile: "detail", className: "hidden lg:table-cell", cell: (person) => person.email || "—" },
    { header: "Designation", mobile: "detail", className: "hidden md:table-cell", cell: (person) => person.designation || "—" },
    { header: "Projects", mobile: "detail", cell: (person) => projectSummary(person, names) },
    { header: "Rights given here", align: "right", mobile: "detail", cell: (person) => rightsCount(person) || "—" },
    {
      header: "From roles",
      align: "right",
      mobile: "detail",
      cell: (person) => (person.inherited.length ? person.inherited.length : "—"),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (person) => (
        <StatusBadge status={person.status} tone={person.status === "Active" ? "success" : "neutral"} />
      ),
    },
  ];

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <HeroBand
        band="amber"
        back={back}
        icon={KeyRound}
        crumbs={CRUMBS}
        title="Access"
        inlineActions
        actions={
          register?.canManage ? (
            <Button asChild className={cn(HERO_PRIMARY_BUTTON, "text-amber-900")}>
              <Link href={pmAccessPersonHref()}>
                <Plus className="mr-2 h-4 w-4" />
                Give access
              </Link>
            </Button>
          ) : null
        }
      />

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="py-4 text-sm text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">Find a person</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a person…"
            className="pl-9"
          />
        </label>
        <div className="flex gap-2">
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger className="min-w-0 flex-1 text-left sm:w-56" aria-label="Project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every project</SelectItem>
              {projects.map((project: PmAccessProject) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                  {project.active ? "" : " (inactive)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={show} onValueChange={(value) => setShow(value as Show)}>
            <SelectTrigger className="min-w-0 flex-1 text-left sm:w-48" aria-label="Show">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="with-access">With PM access</SelectItem>
              <SelectItem value="everyone">Everyone</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <PmDataList
        rows={rows}
        columns={columns}
        cardHref={(person) => pmAccessPersonHref(person.userId)}
        empty={
          <PmEmptyState
            icon={KeyRound}
            title={projectId === ALL ? "Nobody has Project Management access yet" : "Nobody has access on this project"}
          />
        }
      />
    </main>
  );
}
