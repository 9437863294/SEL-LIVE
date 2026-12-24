import type { ReactNode } from "react";

/**
 * Civil has no sidebar (the user, 2026-12-24: "dont keep side bar in the supply, civil and erection
 * page"). Its dashboard's tiles open the civil BOQ, Daily Progress, JMC and Subcontractors, and each
 * page leads back by its arrow. The pages check their own rights.
 */
export default function CivilLayout({ children }: { children: ReactNode }) {
  return children;
}
