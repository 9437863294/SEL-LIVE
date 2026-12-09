"use client";

/**
 * Project Management › Settings › Access › one person.
 *
 * `?user=` names the person; without it the page asks who. Their Project Management rights are
 * edited as entries — All projects, or a chosen list of projects, each with one set of rights —
 * and saved through `/api/project-management/access`, which checks Access › Manage, refuses the
 * caller's own access and touches nothing outside Project Management. Rights from roles and the
 * rest are on their own tab, read-only: they belong to Access Management.
 *
 * Layout: the Access band (person and their facts), three figures, two tabs — "Given here" and
 * "From roles" — and a Save bar pinned to the bottom while there is something to save.
 */

import { Suspense, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Building2,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { HeroBand } from "@/components/project-management/hero-band";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import {
  PM_ACCESS_BASE_PATH,
  pmAccessPersonHref,
  usePmAccess,
  type PmAccessProject,
} from "@/components/project-management/access/use-pm-access";
import { PmAccessEntryCard } from "@/components/project-management/access/pm-access-entry-card";
import {
  PM_ACCESS_RESOURCE,
  countPairs,
  diffPmAccess,
  pmAccessCatalogue,
  validatePmAccessEntries,
  type PmAccessEntry,
  type PmAccessGroup,
} from "@/lib/project-management-access";
import type { PmAccessPerson, PmInheritedRight } from "@/lib/project-management-access-server";
import { cn } from "@/lib/utils";

const CRUMBS = [
  { label: "Project Management", href: "/project-management" },
  { label: "Settings", href: "/project-management/settings" },
  { label: "Access", href: PM_ACCESS_BASE_PATH },
];

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((word) => word[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();

export default function PmAccessPersonPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PmAccessPerson />
    </Suspense>
  );
}

function PageSkeleton() {
  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <Skeleton className="h-32 w-full rounded-3xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-20 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-96 w-full rounded-2xl" />
    </main>
  );
}

function PmAccessPerson() {
  const searchParams = useSearchParams();
  const userId = searchParams?.get("user") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(PM_ACCESS_BASE_PATH, { fallbackLabel: "Back to Access" });
  const canView = !isAuthLoading && (can("View", PM_ACCESS_RESOURCE) || can("Manage", PM_ACCESS_RESOURCE));
  const { register, projects, error, isLoading, reload, save } = usePmAccess(canView);
  const catalogue = useMemo(() => pmAccessCatalogue(), []);

  if (isAuthLoading || (canView && isLoading)) return <PageSkeleton />;

  if (!canView || error || !register) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
        <HeroBand band="amber" back={back} icon={KeyRound} crumbs={CRUMBS} title="Access" />
        <Card className={canView ? "border-destructive/40" : undefined}>
          <CardHeader>
            <CardTitle>{canView ? "Access could not be loaded" : "Access Denied"}</CardTitle>
            <CardDescription>
              {canView ? error : "You do not have permission to see who has Project Management access."}
            </CardDescription>
          </CardHeader>
          {!canView ? (
            <CardContent className="flex justify-center p-8">
              <ShieldAlert className="h-16 w-16 text-destructive" />
            </CardContent>
          ) : null}
        </Card>
      </main>
    );
  }

  const person = register.people.find((entry) => entry.userId === userId) ?? null;

  if (!person) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
        <HeroBand band="amber" back={back} icon={KeyRound} crumbs={CRUMBS} title="Give access" />
        <PersonPicker people={register.people} selfId={register.selfId} unknown={Boolean(userId)} />
      </main>
    );
  }

  const facts: Array<{ icon: LucideIcon; text: string }> = [
    { icon: UserCog, text: person.designation },
    { icon: Building2, text: person.department },
    { icon: Mail, text: person.email },
  ].filter((fact) => fact.text);

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <HeroBand band="amber" back={back} icon={KeyRound} crumbs={CRUMBS} title={person.name}>
        <div className="flex flex-wrap gap-2">
          {facts.map((fact) => (
            <span
              key={fact.text}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-bold text-white"
            >
              <fact.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{fact.text}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-bold text-white">
            <span
              className={cn("h-2 w-2 rounded-full", person.status === "Active" ? "bg-emerald-300" : "bg-slate-300")}
              aria-hidden="true"
            />
            {person.status}
          </span>
        </div>
      </HeroBand>

      <PersonEditor
        // A fresh editor per person and per load, so the draft starts from what is stored.
        key={`${person.userId}:${JSON.stringify(person.entries)}`}
        person={person}
        catalogue={catalogue}
        projects={projects}
        readOnly={!register.canManage || person.userId === register.selfId}
        isSelf={person.userId === register.selfId}
        onSave={async (entries, reason) => {
          const result = await save(person.userId, entries, reason);
          await reload();
          return result;
        }}
      />
    </main>
  );
}

/* ── Who gets access ─────────────────────────────────────────────────────────────────────────── */

function PersonPicker({ people, selfId, unknown }: { people: PmAccessPerson[]; selfId: string; unknown: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return people
      .filter((person) => person.userId !== selfId && person.status === "Active")
      .filter((person) =>
        needle
          ? `${person.name} ${person.email} ${person.designation} ${person.department}`.toLowerCase().includes(needle)
          : true,
      )
      .slice(0, 60);
  }, [people, selfId, query]);

  return (
    <section className="space-y-3">
      {unknown ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          That person was not found. Choose someone below.
        </p>
      ) : null}
      <label className="relative block">
        <span className="sr-only">Find a person</span>
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a person by name, email or designation…"
          className="h-11 rounded-xl pl-10"
        />
      </label>
      {shown.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card">
          <PmEmptyState title="Nobody matches" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((person) => (
            <button
              key={person.userId}
              type="button"
              onClick={() => router.replace(pmAccessPersonHref(person.userId))}
              className="group flex min-w-0 items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 text-left shadow-sm transition-[transform,box-shadow] hover:-translate-y-[2px] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className="keep-light flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white"
                style={{ backgroundImage: "linear-gradient(135deg, #fcd34d, #d97706)" }}
                aria-hidden="true"
              >
                {initials(person.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{person.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {person.designation || person.email || "—"}
                </span>
              </span>
              {person.entries.length ? (
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                  Has access
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── The editor ──────────────────────────────────────────────────────────────────────────────── */

type Tab = "given" | "inherited";

function Figure({ icon: Icon, label, value, colours }: { icon: LucideIcon; label: string; value: string; colours: [string, string] }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/60 bg-card p-3.5 shadow-sm">
      <span
        className="keep-light flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
        style={{ backgroundImage: `linear-gradient(135deg, ${colours[0]}, ${colours[1]})` }}
        aria-hidden="true"
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">{label}</span>
        <span className="block truncate text-lg font-extrabold tracking-tight">{value}</span>
      </span>
    </div>
  );
}

function PersonEditor({
  person,
  catalogue,
  projects,
  readOnly,
  isSelf,
  onSave,
}: {
  person: PmAccessPerson;
  catalogue: PmAccessGroup[];
  projects: PmAccessProject[];
  readOnly: boolean;
  isSelf: boolean;
  onSave: (entries: PmAccessEntry[], reason: string) => Promise<{ added: number; removed: number }>;
}) {
  const { toast } = useToast();
  const [entries, setEntries] = useState<PmAccessEntry[]>(person.entries);
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [tab, setTab] = useState<Tab>("given");
  const nextId = useRef(1);

  const diff = useMemo(() => diffPmAccess(person.entries, entries), [person.entries, entries]);
  const errors = useMemo(() => validatePmAccessEntries(entries), [entries]);
  const dirty = diff.added.length > 0 || diff.removed.length > 0;
  const needsReason = diff.removed.length > 0 && !reason.trim();
  const hasAll = entries.some((entry) => entry.scope === "all");

  const projectIds = [...new Set(entries.flatMap((entry) => entry.projectIds))];
  const where = hasAll ? "All projects" : projectIds.length ? `${projectIds.length} project${projectIds.length === 1 ? "" : "s"}` : "None";
  const given = entries.reduce((total, entry) => total + countPairs(entry.permissions), 0);

  const addEntry = () => {
    const id = `new-${nextId.current++}`;
    setEntries((current) => [...current, { id, scope: hasAll ? "projects" : "all", projectIds: [], permissions: {} }]);
    setTab("given");
  };

  const handleSave = async () => {
    if (errors.length) {
      toast({ title: "Check the entries", description: errors[0], variant: "destructive" });
      return;
    }
    if (needsReason) {
      toast({ title: "Say why access is being removed", variant: "destructive" });
      return;
    }
    setIsSaving(true);
    try {
      const result = await onSave(entries, reason.trim());
      toast({
        title: "Access saved",
        description: `${result.added} right${result.added === 1 ? "" : "s"} added, ${result.removed} removed.`,
      });
    } catch (saveError) {
      toast({
        title: "Not saved",
        description: saveError instanceof Error ? saveError.message : "The change could not be saved.",
        variant: "destructive",
      });
      setIsSaving(false);
    }
  };

  return (
    <>
      {isSelf ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          This is your own access. Another administrator has to change it.
        </p>
      ) : readOnly ? (
        <p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">
          View only — changing access needs Access › Manage.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Figure icon={Globe} label="Where" value={where} colours={["#fcd34d", "#d97706"]} />
        <Figure icon={KeyRound} label="Rights given here" value={String(given)} colours={["#60a5fa", "#2563eb"]} />
        <Figure icon={ShieldCheck} label="From roles" value={String(person.inherited.length)} colours={["#a78bfa", "#7c3aed"]} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Access" className="inline-flex rounded-xl border border-border/60 bg-muted/50 p-1">
          {(
            [
              { key: "given", label: "Given here", count: entries.length },
              { key: "inherited", label: "From roles", count: person.inherited.length },
            ] as const
          ).map((option) => (
            <button
              key={option.key}
              type="button"
              role="tab"
              aria-selected={tab === option.key}
              onClick={() => setTab(option.key)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === option.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
              <span className="rounded-full bg-muted px-1.5 text-[11px] font-bold tabular-nums text-muted-foreground">
                {option.count}
              </span>
            </button>
          ))}
        </div>
        {tab === "given" && !readOnly && entries.length ? (
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={addEntry}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add entry
          </Button>
        ) : null}
      </div>

      {tab === "given" ? (
        <div className="space-y-4">
          {entries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card">
              <PmEmptyState
                icon={KeyRound}
                title="No Project Management rights are given here"
                description={
                  readOnly
                    ? undefined
                    : "Add an entry, choose All projects or particular projects, then tick what this person can do."
                }
                action={
                  !readOnly ? (
                    <Button onClick={addEntry}>
                      <Plus className="mr-1.5 h-4 w-4" />
                      Add an entry
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            entries.map((entry, index) => (
              <PmAccessEntryCard
                key={entry.id}
                index={index}
                entry={entry}
                catalogue={catalogue}
                projects={projects}
                takenProjectIds={
                  new Set(entries.filter((other) => other.id !== entry.id).flatMap((other) => other.projectIds))
                }
                allTaken={entries.some((other) => other.id !== entry.id && other.scope === "all")}
                readOnly={readOnly}
                onChange={(changed) =>
                  setEntries((current) => current.map((item) => (item.id === entry.id ? changed : item)))
                }
                onRemove={() => setEntries((current) => current.filter((item) => item.id !== entry.id))}
              />
            ))
          )}
          {!readOnly && entries.length ? (
            <button
              type="button"
              onClick={addEntry}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 py-4 text-sm font-semibold text-muted-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <Plus className="h-4 w-4" />
              Add an entry for other projects
            </button>
          ) : null}
        </div>
      ) : (
        <InheritedRights rights={person.inherited} catalogue={catalogue} projects={projects} />
      )}

      {!readOnly && dirty ? (
        // Pinned while there is something to save; the phone tab bar steps aside for it.
        <div className="sticky bottom-0 z-20 pb-3 pt-2">
          <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/95 p-3 shadow-lg backdrop-blur lg:flex-row lg:items-center">
            <div className="min-w-0 lg:w-60">
              <p className="text-sm font-semibold">
                <span className="text-emerald-600">{diff.added.length} to add</span>
                <span className="text-muted-foreground"> · </span>
                <span className={diff.removed.length ? "text-destructive" : "text-muted-foreground"}>
                  {diff.removed.length} to remove
                </span>
              </p>
              {errors.length ? <p className="truncate text-xs text-destructive">{errors[0]}</p> : null}
            </div>
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={diff.removed.length ? "Why is access being removed? (needed)" : "Reason (optional) — e.g. joined the site team"}
              aria-label="Reason"
              className={cn("h-10 min-w-0 flex-1", needsReason && "border-destructive")}
            />
            <div className="flex gap-2 sm:justify-end">
              <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => setEntries(person.entries)}>
                Undo changes
              </Button>
              <Button
                className="flex-1 sm:flex-none"
                onClick={() => void handleSave()}
                disabled={isSaving || errors.length > 0 || needsReason}
              >
                {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save access
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ── From roles and elsewhere ────────────────────────────────────────────────────────────────── */

function InheritedRights({
  rights,
  catalogue,
  projects,
}: {
  rights: PmInheritedRight[];
  catalogue: PmAccessGroup[];
  projects: PmAccessProject[];
}) {
  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);
  const byResource = useMemo(() => {
    const labels = new Map<string, string>();
    const order = new Map<string, number>();
    let position = 0;
    for (const group of catalogue) {
      for (const resource of group.resources) {
        labels.set(resource.resource, resource.label);
        order.set(resource.resource, position++);
      }
    }
    const groups = new Map<string, { label: string; rights: PmInheritedRight[]; sources: Set<string> }>();
    for (const right of rights) {
      const group = groups.get(right.resource) ?? {
        label: labels.get(right.resource) ?? right.resource,
        rights: [],
        sources: new Set<string>(),
      };
      group.rights.push(right);
      right.sources.forEach((source) => group.sources.add(source));
      groups.set(right.resource, group);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999))
      .map(([resource, group]) => ({ resource, ...group }));
  }, [rights, catalogue]);

  if (!byResource.length) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card">
        <PmEmptyState icon={ShieldCheck} title="No Project Management rights from roles" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        These come from this person&rsquo;s role, an extra role, a department, a project rule or temporary access. They
        work alongside the entries and are changed in{" "}
        <Link href="/settings/access-management" className="font-semibold text-primary hover:underline">
          Access Management
        </Link>
        .
      </p>
      <ul className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
        {byResource.map((group) => (
          <li
            key={group.resource}
            className="grid grid-cols-1 gap-2 border-b border-border/50 px-4 py-3 last:border-b-0 md:grid-cols-[13rem_minmax(0,1fr)_16rem] md:items-center md:gap-4"
          >
            <span className="text-sm font-medium">{group.label}</span>
            <div className="flex flex-wrap gap-1.5">
              {group.rights.map((right) => (
                <span
                  key={`${right.action}:${right.projectId ?? "*"}`}
                  className="inline-flex items-center rounded-full border border-border bg-muted/50 px-2.5 py-1 text-xs font-semibold"
                >
                  {right.action}
                  {right.projectId ? (
                    <span className="ml-1 font-normal text-muted-foreground">
                      · {projectNames.get(right.projectId) ?? right.projectId}
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
            <span className="text-xs text-muted-foreground md:text-right">{[...group.sources].join(", ")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
