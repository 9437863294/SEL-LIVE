"use client";

/**
 * Settings › Access › Give access: who it is for. Only people whose login works are offered, and
 * nobody can choose themselves — another administrator has to change their access.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight, SearchX } from "lucide-react";
import { pmAccessPersonHref } from "@/components/project-management/access/use-pm-access";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { personLine } from "@/components/project-management/settings-form-kit";
import { FilterBar } from "@/components/shared/filter-bar";
import { isPersonFound, type AccessPerson } from "@/lib/project-management-settings-access";

/** More than this is a list to search, not to scroll. */
const SHOWN = 60;

export function PersonPicker({ people, selfId }: { people: readonly AccessPerson[]; selfId: string }) {
  const [search, setSearch] = useState("");
  const offered = useMemo(
    () => people.filter((person) => person.userId !== selfId && person.status === "Active"),
    [people, selfId],
  );
  const found = useMemo(() => offered.filter((person) => isPersonFound(person, search)), [offered, search]);
  const isSelf = people.some((person) => person.userId === selfId && isPersonFound(person, search));

  return (
    <>
      <FilterBar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Find a person",
          label: "Find a person by code, name, designation, department or email",
          autoFocus: true,
          className: "sm:w-96",
        }}
        summary={
          found.length > SHOWN
            ? `${SHOWN} of ${found.length.toLocaleString("en-IN")} people shown. Type to find the others.`
            : `${found.length.toLocaleString("en-IN")} ${found.length === 1 ? "person" : "people"}`
        }
      />
      {found.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={SearchX}
            title="Nobody matches"
            description={
              isSelf
                ? "You cannot change your own access. Another administrator has to do it."
                : "Only people whose login is active are listed."
            }
          />
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3" aria-label="People">
          {found.slice(0, SHOWN).map((person) => {
            const line = personLine(person);
            return (
              <li key={person.userId} className="min-w-0">
                <Link
                  href={pmAccessPersonHref(person.userId)}
                  // The choice takes this page's place, so Back leads to the list and not to the question.
                  replace
                  title={line}
                  className="flex min-h-12 items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-2.5 text-sm no-underline shadow-sm transition-colors hover:border-violet-300 dark:hover:border-violet-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{line}</span>
                  {person.entries.length ? (
                    <span className="shrink-0 rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">
                      Has access
                    </span>
                  ) : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
