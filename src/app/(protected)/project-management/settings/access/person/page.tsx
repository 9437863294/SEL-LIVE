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
 * This file holds the permissions, the loading and the save; the screen is `PersonEditor`.
 */

import { Suspense, useMemo, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { KeyRound } from "lucide-react";
import { PersonEditor } from "@/components/project-management/access/person-editor";
import { PersonPicker } from "@/components/project-management/access/person-picker";
import { PM_ACCESS_BASE_PATH, usePmAccess } from "@/components/project-management/access/use-pm-access";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { canOpenAccessManagement } from "@/lib/access-control";
import { PM_ACCESS_RESOURCE, pmAccessCatalogue } from "@/lib/project-management-access";
import type { AccessPerson } from "@/lib/project-management-settings-access";
import { cn } from "@/lib/utils";

const PAGE = "min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6";

const SKELETON = (
  <div role="status" aria-label="Loading access" className="space-y-4">
    <Skeleton className="h-20 rounded-2xl" />
    <Skeleton className="h-40 rounded-2xl sm:h-16" />
    <Skeleton className="h-96 rounded-2xl" />
  </div>
);

export default function PmAccessPersonPage() {
  return (
    <Suspense
      fallback={
        <main className={PAGE}>
          <Skeleton className="h-20 rounded-3xl" />
          {SKELETON}
        </main>
      }
    >
      <PmAccessPerson />
    </Suspense>
  );
}

function PmAccessPerson() {
  const searchParams = useSearchParams();
  const userId = searchParams?.get("user") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(PM_ACCESS_BASE_PATH, { fallbackLabel: "Back to Access" });
  const canView = !isAuthLoading && (can("View", PM_ACCESS_RESOURCE) || can("Manage", PM_ACCESS_RESOURCE));
  const { register, projects, projectNames, failure, isFetching, retry, save } = usePmAccess(canView);
  const catalogue = useMemo(() => pmAccessCatalogue(), []);

  const page = (title: string, body: ReactNode) => (
    <main className={PAGE}>
      <PageHeader
        title={title}
        icon={KeyRound}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
          { label: "Access", href: PM_ACCESS_BASE_PATH },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {body}
    </main>
  );
  const untitled = userId ? "Access" : "Give access";

  if (!isAuthLoading && !canView) {
    return page(untitled, <PmAccessDenied what="see who has Project Management access" />);
  }
  if (!register) {
    return page(untitled, failure ? <PmLoadError message={failure} retrying={isFetching} onRetry={retry} /> : SKELETON);
  }

  const person = register.people.find((entry) => entry.userId === userId);
  if (!person) {
    return page(
      register.canManage ? "Give access" : "Access",
      <>
        {userId ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
            That person was not found. Choose someone below.
          </p>
        ) : null}
        <PersonPicker people={register.people} selfId={register.selfId} />
      </>,
    );
  }

  const isSelf = person.userId === register.selfId;
  return page(
    person.name,
    <>
      {isSelf ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          This is your own access. Another administrator has to change it.
        </p>
      ) : register.canManage ? null : (
        <p className="text-sm text-muted-foreground">You can see this access but not change it.</p>
      )}
      <PersonFacts person={person} />
      <PersonEditor
        // A fresh editor per person; for the same person what is typed outlives a new read.
        key={person.userId}
        person={person}
        catalogue={catalogue}
        projects={projects}
        projectNames={projectNames}
        readOnly={isSelf || !register.canManage}
        accessManagementHref={
          canOpenAccessManagement(can)
            ? `/settings/access-management/users/${encodeURIComponent(person.userId)}`
            : undefined
        }
        onSave={(entries, reason) => save(person, entries, reason)}
      />
    </>,
  );
}

/** Who the person is, so nobody gives access to a namesake. */
function PersonFacts({ person }: { person: AccessPerson }) {
  const facts: Array<{ label: string; value: ReactNode; isWide?: boolean }> = [
    { label: "Employee code", value: person.employeeNo },
    {
      label: "Status",
      value: <StatusBadge status={person.status} tone={person.status === "Active" ? "success" : "neutral"} />,
    },
    { label: "Designation", value: person.designation },
    { label: "Department", value: person.department },
    { label: "Email", value: person.email, isWide: true },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl border border-border/60 bg-card p-4 text-sm shadow-sm sm:grid-cols-3 lg:grid-cols-5">
      {facts
        .filter(({ value }) => value)
        .map(({ label, value, isWide }) => (
          <div key={label} className={cn("min-w-0", isWide && "col-span-2 sm:col-span-1")}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
