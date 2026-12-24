"use client";

/**
 * The Project Management Settings hub: one card per settings page the person may open, and a search
 * that also finds a page by what is set on it — "tolerance" finds General Settings.
 *
 * A settings hub is the one place link cards belong (the module's sidebar carries a single
 * Settings entry). Props only: the page checks the permissions and hands in the cards.
 */

import { useState } from "react";
import {
  Building2,
  ClipboardList,
  FolderCog,
  KeyRound,
  SearchX,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { PmLinkCard, PmLinkCardGrid } from "@/components/project-management/pm-link-card";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { FilterBar } from "@/components/shared/filter-bar";
import { Button } from "@/components/ui/button";

export interface PmSettingsSection {
  key: string;
  title: string;
  description: string;
  /** What else the search finds it by: the settings on the page itself. */
  words: string;
  href: string;
  icon: LucideIcon;
}

// Variation Orders is not here: approving one changes a BOQ quantity, so the register sits under
// BOQ (`/project-management/boq/variation-orders`). Only its tolerance is a setting, on General.
export const PM_SETTINGS_SECTIONS: readonly PmSettingsSection[] = [
  {
    key: "projects",
    title: "Manage projects",
    description: "Add a project to the module, set its dates, its status and who runs it.",
    words: "global project mapping manager site in-charge type active closed on hold",
    href: "/project-management/settings/projects",
    icon: FolderCog,
  },
  {
    key: "clients",
    title: "Clients",
    description: "Who the projects are for: contacts, tax numbers and payment terms.",
    words: "customer gstin pan address phone email flow-down retention tds warranty ld performance security inspection",
    href: "/project-management/settings/clients",
    icon: Building2,
  },
  {
    key: "general",
    title: "General settings",
    description: "The limits every project works with: BOQ tolerance, survey limit, lead time, stalled work.",
    words: "variation order tolerance percent plausibility procurement days stalled requirement planner",
    href: "/project-management/settings/general",
    icon: Settings2,
  },
  {
    key: "checks",
    title: "Checks",
    description: "What is looked at before a record moves on, and whether it warns or stops.",
    words: "gate hold point quality drawing approved submitted clearance inspection punch open critical major mdcc warn stop off",
    href: "/project-management/settings/checks",
    icon: ShieldCheck,
  },
  {
    key: "boq",
    title: "BOQ settings",
    description: "The columns of the BOQ: their names, their order and where each is shown.",
    words: "column import excel header",
    href: "/project-management/settings/boq",
    icon: ClipboardList,
  },
  {
    key: "field-control",
    title: "Field Control",
    description: "Which fields the forms show, what they are called and which must be filled in.",
    words: "hide rename required optional label boq indent rfq purchase order project client form",
    href: "/project-management/settings/field-control",
    icon: SlidersHorizontal,
  },
  {
    key: "access",
    title: "Access",
    description: "Who can do what, on every project or only on chosen ones.",
    words: "permission rights role user person people",
    href: "/project-management/settings/access",
    icon: KeyRound,
  },
];

/** From this many cards on, a search helps more than it takes room. */
const SEARCH_FROM = 4;

export function PmSettingsHubView({ sections }: { sections: readonly PmSettingsSection[] }) {
  const [search, setSearch] = useState("");
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = sections.filter((section) => {
    const haystack = `${section.title} ${section.description} ${section.words}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  return (
    <>
      {sections.length >= SEARCH_FROM ? (
        <FilterBar search={{ value: search, onChange: setSearch, placeholder: "Find a setting" }} />
      ) : null}

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={SearchX}
            title={`No setting matches “${search.trim()}”`}
            action={
              <Button type="button" variant="outline" onClick={() => setSearch("")}>
                Clear search
              </Button>
            }
          />
        </div>
      ) : (
        <PmLinkCardGrid label="Settings pages">
          {shown.map(({ key, title, description, href, icon }) => (
            <PmLinkCard key={key} title={title} description={description} href={href} icon={icon} />
          ))}
        </PmLinkCardGrid>
      )}
    </>
  );
}
