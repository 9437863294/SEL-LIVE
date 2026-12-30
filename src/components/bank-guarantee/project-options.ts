import type { PickOption } from "@/components/bill-tracking/bt-pickers";
import type { Project } from "@/lib/types";

/**
 * Every project, by name, for the module's pickers. A guarantee often outlives the work on site, so
 * an inactive project stays in the list and says so.
 */
export const bgProjectOptions = (projects: readonly Project[]): PickOption[] =>
  projects
    .map((project) => {
      const name = project.projectName || project.siteCode || "Unnamed project";
      return {
        value: project.id,
        label: project.status === "Inactive" ? `${name} (Inactive)` : name,
        detail: project.siteCode,
        keywords: [project.location, project.clientName].filter(
          (word): word is string => Boolean(word),
        ),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
