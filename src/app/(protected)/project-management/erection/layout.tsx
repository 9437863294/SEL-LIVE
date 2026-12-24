import type { ReactNode } from "react";

/**
 * Erection has no sidebar (the user, 2026-12-24: "dont keep side bar in the supply, civil and erection
 * page"). Its dashboard's tiles open the erection BOQ, work packages, Tower Progress (which keeps its
 * own sidebar), Daily Progress, JMC and Subcontractors. The pages check their own rights.
 */
export default function ErectionLayout({ children }: { children: ReactNode }) {
  return children;
}
