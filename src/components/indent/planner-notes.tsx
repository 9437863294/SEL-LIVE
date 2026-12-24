"use client";

/** "How these figures are worked out", behind an (i): where each figure of the planner comes from. */

import { InfoTip } from "@/components/shared/info-tip";
import { DUE_SOON_WINDOW_DAYS } from "@/lib/project-management-requirement-planner";

export function PlannerNotes({ leadTimeDays }: { leadTimeDays: number }) {
  const notes: Array<[term: string, meaning: string]> = [
    ["Surveyed", "Measured on site. Once the survey is approved it replaces the BOQ quantity."],
    ["Variation", "Extra quantity on approved variation orders."],
    [
      "Indented",
      "On every indent that is not rejected or cancelled. Drafts and indents still in approval count as well.",
    ],
    [
      "To indent",
      "Surveyed, or else BOQ, plus variation, less indented. The overrun tolerance is not added: it is a limit, not a need.",
    ],
    [
      "Indent by",
      `Required at site less ${leadTimeDays} days to buy and deliver. The number of days is in the Project Management settings.`,
    ],
    [
      "Status",
      `Late is past the indent-by date, Due Soon within ${DUE_SOON_WINDOW_DAYS} days of it, and Clear further away.`,
    ],
  ];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      How these figures are worked out
      <InfoTip label="How these figures are worked out" className="h-7 w-7 sm:h-5 sm:w-5">
        <dl className="max-h-[60dvh] space-y-2 overflow-y-auto">
          {notes.map(([term, meaning]) => (
            <div key={term}>
              <dt className="font-semibold">{term}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
          <div>
            <dt className="font-semibold">Which items</dt>
            <dd>BOQ items with Supply as their Scope 2, without the section headings.</dd>
          </div>
        </dl>
      </InfoTip>
    </span>
  );
}
